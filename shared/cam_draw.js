'use strict';
/**
 * cam_draw.js - the speed camera's two pictures (Cat Clusters 0.33.0), drawn here (no image files):
 *
 *   signInto(buf, W, H, x0, d, lim, opts)   the speed limit sign inside the cluster's warnings box: into the RGBA
 *       picture of the box's title text (buf, W x H, straight alpha), its left edge at x0, d px across, centred on H / 2:
 *       a red rim [220, 30, 40] max(4, round(0.09 d)) wide, a white disc [244, 244, 244] (x 0.6 at night: opts.night),
 *       the limit in the theme's ink [12, 12, 14] in ru_title at the largest px from 12 to 40 whose number's ink (its
 *       pixels, not the glyphs' advance: «130» on a 44 px sign was 12 px tall by the advance) is at most 0.8 of the disc
 *       across and 0.55 of it high, its corners inside the disc (found once per d and number of digits). opts: { text:
 *       hud_text.of('panel'), night, ink }. Edges smoothed by the distance to the circle (as icons.js ring / disc).
 *   signPx(text, d, digits)                 that px (the tests)
 *   pill(cv, p, opts)                       the camera on our own HUD's directions picture (a kit Canvas, 200 x 76,
 *       hud_nav.js NW x NH): right-aligned as hud_nav.js drawNav (opts.align 'left': from the left edge), a 68 px field
 *       with a red ring [232, 36, 36] (radius 30, 6 wide) and the limit in it (bold 26 px for up to 2 digits, 22 px for
 *       3), or, without a limit, a white sign of what it is: a traffic light (red_light), a stretch of road (zone: two
 *       uprights 3 x 18 with a bar 3 px between them; never a camera there: France and Monaco), else a camera; then
 *       line 1 (the number bold 34, its unit bold 20, in the colour of the tone: opts.color for n, [255, 176, 0] for a,
 *       opts.hot for r; where opts.color is itself amber-ish (the HUD's night theme) n, the limit and the sign in
 *       NEUTRAL instead: under the limit never looks as over it) and line 2 (label 18, grey; '+N' after it in the tone's
 *       colour). opts.plate [r, g, b, a]: a
 *       rounded plate under it all, as the turn's. Black is see-through on the glass. Returns { x } where it drew.
 *       p: { lim, icon: 'camera' | 'light' | 'section', l1, u1, l2, over, code } (cams_show.js pill()).
 *   pillKey(p, opts)                        everything the picture depends on (the same key: the same picture)
 *
 * Plain Node 8 (the car's 8.16.2).
 */

const RIM = [220, 30, 40];
const DISC = [244, 244, 244];
const INK = [12, 12, 14];
const NIGHT_DIM = 0.6;
const RING = [232, 36, 36];
const AMBER = [255, 176, 0];
const GREY = [214, 220, 230];
const NEUTRAL = [240, 242, 245];
const NW = 200, NH = 76, AW = 68, GAP = 6;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const pxCache = Object.create(null);

/** The ink box of s in font name: { w, h } (its pixels with alpha >= 128). */
function inkOf(text, s, name) {
    const W = Math.ceil(text.measure(s, name)) + 8, H = Math.ceil(text.loadFont(name).metrics.lineHeight || text.loadFont(name).metrics.size * 1.6) + 8;
    const m = text.mask(W, H, s, { font: name, align: 'left', x: 4, offsetY: 4 });
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? { w: 0, h: 0 } : { w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The ru_title px for a number of `digits` in a sign `d` across (see the top); text: hud_text.of('panel'). */
function signPx(text, d, digits) {
    const k = d + '|' + digits;
    if (pxCache[k] !== undefined) return pxCache[k];
    const rim = Math.max(4, Math.round(0.09 * d)), inner = d - 2 * rim;
    const sample = '8888'.slice(0, Math.max(1, digits));
    const fits = (px) => {
        try {
            const ink = inkOf(text, sample, 'ru_title@' + px), cap = text.capHeight('ru_title@' + px);
            // its corners inside the disc too (with a pixel to spare)
            return ink.w <= 0.8 * inner && cap <= 0.55 * inner && Math.hypot(ink.w / 2, cap / 2) <= inner / 2 - 1;
        } catch (e) { return false; }
    };
    // the base font's own numbers scale with px: the guess first, then a step at a time (each px is a font derived
    // once per process: a few, never all 29)
    let best = 12;
    try {
        const base = text.loadFont('ru_title').metrics.size;
        const w0 = text.measure(sample, 'ru_title'), h0 = text.capHeight('ru_title');
        best = Math.floor(Math.min(0.8 * inner / Math.max(1, w0), 0.55 * inner / Math.max(1, h0)) * base);
    } catch (e) { best = 12; }
    best = Math.max(12, Math.min(40, best));
    while (best > 12 && !fits(best)) best--;
    while (best < 40 && fits(best + 1)) best++;
    pxCache[k] = best;
    return best;
}

/** The sign into buf (see the top). */
function signInto(buf, W, H, x0, d, lim, opts) {
    const o = opts || {};
    const dim = o.night ? NIGHT_DIM : 1;
    const disc = DISC.map((v) => Math.round(v * dim));
    const ink = Array.isArray(o.ink) ? o.ink : INK;
    const R = d / 2, cx = x0 + R, cy = H / 2;
    const rim = Math.max(4, Math.round(0.09 * d)), Ri = R - rim;
    const y0 = Math.max(0, Math.floor(cy - R - 1)), y1 = Math.min(H, Math.ceil(cy + R + 1));
    const xa = Math.max(0, Math.floor(cx - R - 1)), xb = Math.min(W, Math.ceil(cx + R + 1));
    for (let y = y0; y < y1; y++) {
        for (let x = xa; x < xb; x++) {
            const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
            const a = clamp01(R - r + 0.5);
            if (a <= 0) continue;
            const f = clamp01(Ri - r + 0.5);          // 1: in the disc, 0: on the rim
            const o4 = (y * W + x) * 4;
            buf[o4] = Math.round(RIM[0] + (disc[0] - RIM[0]) * f);
            buf[o4 + 1] = Math.round(RIM[1] + (disc[1] - RIM[1]) * f);
            buf[o4 + 2] = Math.round(RIM[2] + (disc[2] - RIM[2]) * f);
            buf[o4 + 3] = Math.round(255 * a);
        }
    }
    const s = String(Math.max(0, Math.round(Number(lim) || 0)));
    const T = o.text;
    if (!T || !s || s === '0') return buf;
    const px = signPx(T, d, s.length), name = 'ru_title@' + px;
    let m, font;
    try {
        font = T.loadFont(name);
        const cap = T.capHeight(name), base = font.metrics.baseline;
        // the digits' ink (baseline - cap .. baseline) in the middle of the sign
        const top = Math.round(cy - cap / 2) - (base - cap);
        m = T.mask(W, H, s, { font: name, align: 'left', x: Math.round(cx - T.measure(s, name) / 2), offsetY: top });
    } catch (e) { return buf; }
    for (let i = 0; i < m.length; i++) {
        if (!m[i]) continue;
        const a = m[i] / 255, o4 = i * 4;
        if (buf[o4 + 3] === 0) continue;               // only on the sign
        buf[o4] = Math.round(ink[0] * a + buf[o4] * (1 - a));
        buf[o4 + 1] = Math.round(ink[1] * a + buf[o4 + 1] * (1 - a));
        buf[o4 + 2] = Math.round(ink[2] * a + buf[o4 + 2] * (1 - a));
    }
    return buf;
}

/* ---------------- our own HUD's picture ---------------- */

const DOPTS = { font: 'bold', literal: true }, LOPTS = { font: 'label', literal: true };
const rgbOf = (c, d) => (Array.isArray(c) ? [c[0], c[1], c[2], 255] : d);

/** Everything pill() draws by (see the top). */
function pillKey(p, opts) {
    if (!p) return '';
    const o = opts || {};
    return ['cam', p.lim || 0, p.icon || '', p.l1 || '', p.u1 || '', p.l2 || '', p.over || '', p.code || 'n', rgbOf(o.color, [255, 255, 255, 255]).join(','),
        rgbOf(o.hot, [255, 72, 56, 255]).join(','), o.align || '', Array.isArray(o.plate) ? o.plate.join(',') : ''].join('|');
}

/** The sign without a limit: white strokes in a box of 0..1 at (cx, cy), s px across. */
function icon(cv, kind, cx, cy, s, col) {
    if (kind === 'light') {
        cv.strokeRoundRect(cx - 0.22 * s, cy - 0.46 * s, 0.44 * s, 0.92 * s, 0.12 * s, 2, col);
        [-0.28, 0, 0.28].forEach((dy) => cv.arc(cx, cy + dy * s, 0.08 * s, 0.13 * s, 0, 360, col));
    } else if (kind === 'section') {
        // a stretch of road: two uprights 3 x 18 and a bar 3 px between them
        cv.fillRect(Math.round(cx - 13), Math.round(cy - 9), 3, 18, col);
        cv.fillRect(Math.round(cx + 10), Math.round(cy - 9), 3, 18, col);
        cv.fillRect(Math.round(cx - 10), Math.round(cy - 1.5), 20, 3, col);
    } else {
        // a camera: its body and its lens
        cv.strokeRoundRect(cx - 0.36 * s, cy - 0.22 * s, 0.6 * s, 0.44 * s, 0.06 * s, 2, col);
        cv.arc(cx - 0.06 * s, cy, 0.1 * s, 0.15 * s, 0, 360, col);
        cv.convex([[cx + 0.24 * s, cy - 0.08 * s], [cx + 0.38 * s, cy - 0.18 * s], [cx + 0.38 * s, cy + 0.18 * s], [cx + 0.24 * s, cy + 0.08 * s]], col);
    }
}

/** The camera on our own HUD's picture (see the top); cv cleared here. */
function pill(cv, p, opts) {
    cv.clear();
    if (!p) return null;
    const o = opts || {};
    const fg0 = rgbOf(o.color, [255, 255, 255, 255]), hot = rgbOf(o.hot, [255, 72, 56, 255]);
    // an amber-ish theme colour (the HUD's night: [255, 179, 71]) would make under the limit look as over it (L-3)
    const amberish = fg0[0] >= 200 && fg0[1] >= 110 && fg0[1] <= 215 && fg0[2] <= 150 && fg0[0] - fg0[2] >= 100;
    const fg = amberish ? NEUTRAL.concat([255]) : fg0;
    const tone = p.code === 'r' ? hot : p.code === 'a' ? AMBER.concat([255]) : fg;
    const l1 = String(p.l1 || ''), u1 = String(p.u1 || ''), l2 = String(p.l2 || ''), over = String(p.over || '');
    const w1 = l1 ? cv.textWidth(l1, 34, DOPTS) + (u1 ? 4 + cv.textWidth(u1, 20, DOPTS) : 0) : 0;
    const w2 = (l2 ? cv.textWidth(l2, 18, LOPTS) : 0) + (over ? (l2 ? 6 : 0) + cv.textWidth(over, 18, DOPTS) : 0);
    const tw = Math.min(NW - AW - GAP - 2, Math.max(w1, w2));
    let x = o.align === 'left' ? 2 : Math.round(NW - 2 - tw - (tw ? GAP : 0) - AW);
    if (Array.isArray(o.plate)) {
        const x0 = Math.max(0, x - 2), x1 = Math.min(NW, x + AW + (tw ? GAP + tw : 0) + 6);
        cv.roundRect(x0, 0, x1 - x0, NH, 10, o.plate);
    }
    const out = { x };
    const cx = x + AW / 2, cy = NH / 2;
    cv.arc(cx, cy, 24, 30, 0, 360, RING.concat([255]));
    const lim = Math.round(Number(p.lim) || 0);
    if (lim > 0) {
        const s = String(lim), size = s.length >= 3 ? 22 : 26;
        cv.text(s, cx, cy + size * 0.36, size, fg, { font: 'bold', literal: true, align: 'center' });
    } else icon(cv, p.icon || 'camera', cx, cy, 40, fg);
    x += AW + GAP;
    const under = !!(l2 || over);
    if (l1) {
        const y = under ? 32 : 50;
        const dw = cv.text(l1, x, y, 34, tone, DOPTS);
        if (u1) cv.text(u1, x + dw + 4, y, 20, tone, DOPTS);
    }
    if (under) {
        const y = l1 ? 60 : 46;
        const lw = l2 ? cv.text(l2, x, y, 18, GREY.concat([255]), LOPTS) : 0;
        if (over) cv.text(over, x + lw + (l2 ? 6 : 0), y, 18, tone, DOPTS);
    }
    return out;
}

module.exports = { signInto, signPx, pill, pillKey, inkOf, RIM, DISC, INK, RING, AMBER, NEUTRAL, NW, NH };
