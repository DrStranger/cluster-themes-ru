'use strict';
/**
 * Draws text into a widget's RGBA buffer from the pre-baked bitmap fonts in
 * panel/fonts/ (the cluster's) or hud/fonts/ (the HUD's), made on the Mac by tools/bake_fonts.py; the car does
 * no font rasterizing. Each font is JSON: glyph metrics plus the atlas as one alpha
 * byte per pixel (base64). We tint the coverage with the requested colour.
 * The two sets share names with different fonts behind them (big is 124 px on the cluster, 34 px on the HUD),
 * so an engine takes the functions of its own target:
 *
 *   const tr = require('./hud_text').of(target);       // 'panel' or 'hud'
 *   tr.drawText(boxW, boxH, text, { font, color, align, spacing, glow }) -> RGBA Buffer (boxW*boxH*4)
 *
 * align: 'left' | 'center' | 'right' within the box; x shifts the start (px). The text's cell top sits at
 * the box top (y = 0). spacing: extra px between characters. glow: 0..1, a soft
 * halo in the same colour under the text (the HUD look); 0 = none.
 * Output is straight (non-premultiplied) RGBA, as cluster-render image layers take it.
 *
 * Sized fonts (the F-series 480x240 HUD, docs/F_SERIES_HUD.md 7): a font name "<base>@<px>" (px 6..200) is the base
 * font at px. loadFont takes, in order: a baked fonts/<base>@<px>.json (tools/bake_fonts.py, target hud@480x240); the
 * base itself when px is its own size; else a font derived here from the base, once per process: every glyph
 * resampled by r = px / size (an area average when smaller, bilinear when larger), cell height round(cell * r) for
 * every glyph, widths ceil(w * r), offsets, advances and the baseline rounded (digits stay tabular), metrics.size px
 * (the glow follows), same glyph set, repacked into its own atlas. Softer than a baked one, legible from about 11 px.
 *   tr.capHeight(name)      the ink rows (alpha >= 128) of "0", else "H", else the first inked glyph
 *   tr.minPx(name, capPx)   the smallest px of name's base whose digits are capPx tall: ceil(capPx * size / capHeight)
 *   tr.isBaked(name)        a file of that name exists        tr.parseName(name) -> { base, px: Number | null }
 */
const hudData = require('./hud_data');

/** Separable box blur on a coverage mask, radius r, `passes` times (~gaussian at 3). */
function blur(src, w, h, r, passes) {
    let a = Buffer.from(src);
    let b = Buffer.alloc(a.length);
    const n = 2 * r + 1;
    for (let p = 0; p < passes; p++) {
        for (let y = 0; y < h; y++) {           // horizontal
            const row = y * w;
            let sum = 0;
            for (let x = -r; x <= r; x++) sum += a[row + Math.min(w - 1, Math.max(0, x))];
            for (let x = 0; x < w; x++) {
                b[row + x] = (sum / n) | 0;
                sum += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
            }
        }
        for (let x = 0; x < w; x++) {           // vertical
            let sum = 0;
            for (let y = -r; y <= r; y++) sum += b[Math.min(h - 1, Math.max(0, y)) * w + x];
            for (let y = 0; y < h; y++) {
                a[y * w + x] = (sum / n) | 0;
                sum += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
            }
        }
    }
    return a;
}

const SIZED = /^([a-z0-9_]+)@(\d{1,3})$/i;
const MIN_PX = 6, MAX_PX = 200;

/** { base, px } of a font name: px a Number for "<base>@<px>", null for a plain name. */
function parseName(name) {
    const m = SIZED.exec(String(name));
    return m ? { base: m[1], px: Number(m[2]) } : { base: String(name), px: null };
}

/**
 * Per destination pixel along one axis: the source pixels it covers and how much of each, for scale r (dst = src * r).
 * Smaller (r < 1): an area average over [d / r, (d + 1) / r). Larger: bilinear at the pixel's centre. The weights of a
 * destination pixel add up to at most 1; what falls outside the source counts as empty (alpha 0).
 */
function axisWeights(n, srcN, r) {
    const out = [];
    for (let d = 0; d < n; d++) {
        const taps = [];
        if (r < 1) {
            const a = d / r, b = (d + 1) / r, span = b - a;
            for (let s = Math.floor(a); s < Math.ceil(b); s++) {
                if (s < 0 || s >= srcN) continue;
                const cov = Math.min(b, s + 1) - Math.max(a, s);
                if (cov > 0) taps.push([s, cov / span]);
            }
        } else {
            const c = (d + 0.5) / r - 0.5, s0 = Math.floor(c), f = c - s0;
            if (s0 >= 0 && s0 < srcN) taps.push([s0, 1 - f]);
            if (s0 + 1 >= 0 && s0 + 1 < srcN && f > 0) taps.push([s0 + 1, f]);
        }
        out.push(taps);
    }
    return out;
}

/** The base font resampled to px (see the header): a font object as loadFont makes them. */
function deriveFont(base, px) {
    const bm = base.metrics, r = px / bm.size;
    const h = Math.max(1, Math.round(bm.cellHeight * r));
    const chars = Object.keys(bm.glyphs);
    // pack the new glyphs in rows of cell height h, 1024 px wide (wider when one glyph is)
    const sized = chars.map((ch) => { const g = bm.glyphs[ch]; return { ch, g, w: Math.max(1, Math.ceil(g.w * r)) }; });
    const width = Math.max(1024, Math.max.apply(null, sized.map((q) => q.w + 1)));
    let x = 0, y = 0;
    sized.forEach((q) => {
        if (x + q.w > width) { x = 0; y += h; }
        q.x = x; q.y = y; x += q.w + 1;
    });
    const height = y + h, alpha = Buffer.alloc(width * height, 0), glyphs = {};
    const wy = axisWeights(h, bm.cellHeight, r);
    sized.forEach((q) => {
        const g = q.g, gh = Math.min(g.h, bm.cellHeight), wx = axisWeights(q.w, g.w, r);
        for (let dy = 0; dy < h; dy++) {
            const ty = wy[dy];
            for (let dx = 0; dx < q.w; dx++) {
                const tx = wx[dx];
                let acc = 0;
                for (let i = 0; i < ty.length; i++) {
                    const sy = ty[i][0];
                    if (sy >= gh) continue;
                    const row = (g.y + sy) * base.width + g.x;
                    let rs = 0;
                    for (let j = 0; j < tx.length; j++) rs += base.alpha[row + tx[j][0]] * tx[j][1];
                    acc += rs * ty[i][1];
                }
                alpha[(q.y + dy) * width + q.x + dx] = Math.max(0, Math.min(255, Math.round(acc)));
            }
        }
        glyphs[q.ch] = { x: q.x, y: q.y, w: q.w, h, ox: Math.round(g.ox * r), advance: Math.round(g.advance * r) };
    });
    return { width, alpha, derived: true, metrics: { size: px, cellHeight: h, baseline: Math.round(bm.baseline * r), glyphs } };
}

/**
 * The text functions over one data folder ('panel' or 'hud', hud_data.js): each has its own fonts under the same
 * names (big, small...), so each keeps its own decoded ones.
 */
function make(dir, data) {
    const loadedFonts = new Map();
    const warnedMissing = new Set();

    /** A baked font file, decoded; null when there is no such file. */
    function readFile(name) {
        const metrics = data.json('fonts/' + name + '.json');
        if (!metrics || !metrics.glyphs || !metrics.alpha) return null;
        const alpha = Buffer.from(metrics.alpha, 'base64');
        if (alpha.length !== metrics.width * metrics.height) throw new Error('font "' + name + '": atlas size does not match');
        return { width: metrics.width, alpha, metrics: { size: metrics.size, cellHeight: metrics.cellHeight, baseline: metrics.baseline, glyphs: metrics.glyphs } };
    }

    function loadFont(name) {
        if (loadedFonts.has(name)) return loadedFonts.get(name);
        const p = parseName(name);
        let font;
        if (p.px === null) {
            if (String(name).indexOf('@') >= 0) throw new Error('font "' + name + '": a sized font is <base>@<px> with px ' + MIN_PX + '..' + MAX_PX);
            font = readFile(name);
            if (!font) throw new Error('font "' + name + '" is missing from ' + dir + '/fonts');
        } else {
            if (p.px < MIN_PX || p.px > MAX_PX) throw new Error('font "' + name + '": px must be ' + MIN_PX + '..' + MAX_PX);
            font = readFile(name);                       // a baked one wins
            if (!font) {
                const base = loadFont(p.base);
                font = p.px === base.metrics.size ? base : deriveFont(base, p.px);
            }
        }
        loadedFonts.set(name, font);
        return font;
    }

    /** Whether fonts/<name>.json exists (a baked font; for a plain name, the font itself). */
    function isBaked(name) {
        try { return data.has ? !!data.has('fonts/' + name + '.json') : !!readFile(name); } catch (e) { return false; }
    }

    const caps = new Map();
    /** Ink rows (alpha >= 128) of "0", else "H", else the first glyph with ink. */
    function capHeight(name) {
        if (caps.has(name)) return caps.get(name);
        const font = loadFont(name), gs = font.metrics.glyphs;
        const rows = (g) => {
            let n = 0;
            for (let y = 0; y < g.h; y++) {
                const row = (g.y + y) * font.width + g.x;
                for (let x = 0; x < g.w; x++) if (font.alpha[row + x] >= 128) { n++; break; }
            }
            return n;
        };
        let cap = 0;
        ['0', 'H'].forEach((ch) => { if (!cap && gs[ch]) cap = rows(gs[ch]); });
        Object.keys(gs).forEach((ch) => { if (!cap) cap = rows(gs[ch]); });
        caps.set(name, cap);
        return cap;
    }

    /** The smallest px of name's base font whose digits are capPx tall. */
    function minPx(name, capPx) {
        const base = parseName(name).base, size = loadFont(base).metrics.size, cap = capHeight(base);
        return cap > 0 ? Math.ceil(capPx * size / cap) : size;
    }

    function glyphOf(font, ch) {
        const g = font.metrics.glyphs[ch];
        if (g) return g;
        if (!warnedMissing.has(ch)) { warnedMissing.add(ch); console.warn('[hud_text] a ' + dir + ' font has no glyph for ' + JSON.stringify(ch)); }
        return font.metrics.glyphs[' '] || { x: 0, y: 0, w: 0, h: 0, ox: 0, advance: 0 };
    }

    /** Width in px of `text` in `fontName` with `spacing`. */
    function measure(text, fontName, spacing) {
        const font = loadFont(fontName);
        const chars = String(text).split('');
        let w = 0;
        chars.forEach((ch, i) => { w += glyphOf(font, ch).advance + (i < chars.length - 1 ? (spacing || 0) : 0); });
        return w;
    }

    /** Coverage mask (boxW*boxH bytes) of the text laid out in the box. */
    function mask(boxW, boxH, text, opts) {
        const font = loadFont(opts.font);
        const spacing = opts.spacing || 0;
        const out = Buffer.alloc(boxW * boxH, 0);
        const width = measure(text, opts.font, spacing);
        let pen = (opts.x || 0) + (opts.align === 'right' ? boxW - width : opts.align === 'center' ? Math.round((boxW - width) / 2) : 0);
        const offY = opts.offsetY || 0;
        for (const ch of String(text)) {
            const g = glyphOf(font, ch);
            const x0 = Math.round(pen + g.ox);       // spacing can be fractional: snap each glyph to a pixel
            for (let y = 0; y < g.h; y++) {
                const dy = y + offY;
                if (dy < 0 || dy >= boxH) continue;
                const srcRow = (g.y + y) * font.width + g.x;
                const dstRow = dy * boxW;
                for (let x = 0; x < g.w; x++) {
                    const dx = x0 + x;
                    if (dx < 0 || dx >= boxW) continue;
                    const a = font.alpha[srcRow + x];
                    if (a > out[dstRow + dx]) out[dstRow + dx] = a; // overlapping cells: keep the stronger ink
                }
            }
            pen += g.advance + spacing;
        }
        return out;
    }

    function drawText(boxW, boxH, text, opts) {
        return tint(mask(boxW, boxH, text, opts), boxW, boxH, opts);
    }

    /** Colour a coverage mask (plus optional glow) into straight RGBA. opts: color, color2 (bottom, for a gradient), glow, font. */
    function tint(m, boxW, boxH, opts) {
        const color = opts.color || [255, 255, 255, 255];
        let halo = null;
        const glow = opts.glow || 0;
        if (glow > 0) {
            const r = Math.max(2, Math.round(loadFont(opts.font).metrics.size / 24));
            halo = blur(m, boxW, boxH, r, 2);
        }
        const out = Buffer.alloc(boxW * boxH * 4, 0);
        const ca = color[3] / 255;
        const c2 = opts.color2;          // optional: the colour at the bottom of the box (a top-to-bottom gradient)
        let rowC = color, row = -1;
        for (let i = 0; i < m.length; i++) {
            let a = m[i] / 255;
            if (halo) a = a + (1 - a) * (halo[i] / 255) * glow; // glyph over its own halo
            if (a <= 0) continue;
            if (c2) {
                const y = Math.floor(i / boxW);
                if (y !== row) { row = y; const f = boxH > 1 ? y / (boxH - 1) : 0; rowC = [0, 1, 2].map((j) => Math.round(color[j] + (c2[j] - color[j]) * f)); }
            }
            const o = i * 4;
            out[o] = rowC[0]; out[o + 1] = rowC[1]; out[o + 2] = rowC[2];
            out[o + 3] = Math.round(a * ca * 255);
        }
        return out;
    }

    return { drawText, mask, tint, measure, loadFont, capHeight, minPx, isBaked, parseName };
}

const made = Object.create(null);

/** The text functions with `target`'s fonts ('panel': the cluster's, any other: the HUD's), made once per process. */
function of(target) {
    const dir = hudData.dirOf(target);
    if (!made[dir]) made[dir] = make(dir, hudData.of(dir));
    return made[dir];
}

module.exports = { of, parseName, deriveFont };
