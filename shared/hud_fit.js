'use strict';
/**
 * hud_fit.js - a HUD layout for the HUD's real size (docs/F_SERIES_HUD.md 6). cluster-render's hello says the HUD
 * target's size: 800x480 on G-series cars, 480x240 on F-series cars with the "HUD Mid 1.5" (the F40 M135i). The
 * layouts are drawn for 800x480 (the design size); at another size the engine (hud.js) takes, in order:
 *   1. <name>@WxH.json, hand-made for that size (the data folder's, else the built-in one; layouts.js loadSized),
 *   2. else the 800x480 layout fitted: one scale k and a shift that put the X3's visible window into this HUD's
 *      (visible.js hudGeometry), every rect mapped edge by edge, px parameters scaled with it, and every font taken at
 *      its px times k as "<base>@<px>" (hud_text.js: baked, or derived on the car), never under the size whose digits
 *      are geo.minCapPx tall; a text whose font had to stay bigger than k gets a wider box, anchored by its align;
 *      texts that then overlap a neighbour are moved off it; the nav is never made smaller than 150x57 (inside the
 *      visible window, off BMW's items) and what it then covers hides near a turn ("navHide", nav "nearOnly").
 * A calibration layout (grid, wincal) is never fitted: without its own @ file it is not drawn.
 *
 *   plan(design, size) -> null (same size) | { k, ox, oy, from, to, design, size, estimated }
 *   mapRect(plan, r) -> { x, y, w, h }
 *   fitLayout(layout, plan, fonts) -> { layout, raised: [{ id, from, to }], unknown: [{ id, type }], notes: [string],
 *       moved: [id], overlapping: [[idA, idB]], navGrown: [id], navCovers: [id] }
 *       fonts: { size(name) -> px, minPx(base) -> px for the legible minimum, cell(name) -> cell height (optional) }
 *   resolve({ name, layouts, text, design, size, geo, plan, cal }) -> { layout, source: 'design'|'hand'|'fit', fit, file, notes }
 *   fontName(base, px) -> 'base@px'      parseFont(name) -> { base, px: Number | null }
 *   overlaps(widgets) -> [[idA, idB]]    image widgets that intersect, less the pairs that never show together
 *   spread(widgets, countsOf, budget, maxConn) -> n   a fitted layout over more connections when one needs too many layers
 *   PALETTE['480x240']                   the fonts the hand-made 480x240 layouts use (and nothing else)
 *
 * Plain Node 8 (the car's 8.16.2): no optional chaining, no ??, no object spread. Requires visible.js only.
 */
const visible = require('./visible');

/** The hand-made 480x240 layouts' fonts (every one has at least 11 px of ink on its digits; tools/bake_fonts.py bakes
 *  the ones whose px is not their base's own size, target hud@480x240). */
const PALETTE = {
    '480x240': ['label@15', 'mid@20', 'mid@24', 'big@26', 'big@30', 'hero@44', 'hero@56', 'd7_mid@20', 'd7_hero@48', 'np_title@18', 'np_small@16'],
};

// the widget types drawn as pixels (a copy of hud.js IMAGE_TYPES without the engine's own garland)
const IMAGE_TYPES = { text: true, scale: true, stripe: true, badge: true, gridlabels: true, icon: true, swatchimg: true, nav: true };
// px parameters per type: [key, the engine's default (null: none, left out when absent), the least value]
const PX_KEYS = {
    text: [['spacing', null, 0]],
    badge: [['spacing', null, 0]],
    arc: [['width', 7, 2]],
    meter: [['gap', 4, 0]],
    revbar: [['top', 8, 0], ['barH', null, 1], ['slant', 12, 0]],
    box: [['border', 2, 0], ['radius', null, 0], ['head', null, 0]],
    segbar: [['slant', null, 0]],
    revarc: [['r', null, 1], ['band', 40, 1]],
    tiles: [['radius', 8, 0], ['border', 1.5, 0], ['strip', 3, 0], ['barH', 6, 0]],
};
const BOX_KEYS = [['head', null, 0], ['border', 2, 0], ['radius', null, 0]];
// drawn by a shader with its own geometry in px: only the rect follows (a my_* layout of the cluster's kind)
const UNKNOWN = { sdash: true, mdash: true, mtach: true, mview: true, vdash: true, ribbon: true, deco: true, dial: true };
const FONT_TYPES = { text: true, badge: true, atext: true, scale: true, gridlabels: true };
const GROW_TYPES = { text: true, badge: true, atext: true };
const MAX_FONT_PX = 200;
// the nav's picture is 200x76 (hud_nav.js); scaled under 150x57 its street name can't be read
const NAV_MIN = [150, 57];
// effects that are a backdrop (a frame, a fill), not a reading: the nav may cover them
const BACKDROP = { fill: true, box: true, boxes: true, tiles: true, grid: true, deco: true, swatch: true };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const r2 = (v) => Math.round(v * 100) / 100;
const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

function fontName(base, px) { return base + '@' + px; }

function parseFont(name) {
    const m = /^([a-z0-9_]+)@(\d{1,3})$/i.exec(String(name));
    return m ? { base: m[1], px: Number(m[2]) } : { base: String(name), px: null };
}

/**
 * How a layout of `design` size goes onto a target of `size`: null when they are the same; else the scale k that puts
 * the design size's visible window into this one's (the smaller of the two axes' ratios) and the shift that centres it.
 */
function plan(design, size) {
    if (!Array.isArray(design) || !Array.isArray(size) || same(design, size)) return null;
    const gf = visible.hudGeometry(design), gt = visible.hudGeometry(size);
    const from = gf.window, to = gt.window;
    const k = Math.min(to.w / from.w, to.h / from.h);
    return {
        k,
        ox: to.x + (to.w - from.w * k) / 2 - from.x * k,
        oy: to.y + (to.h - from.h * k) / 2 - from.y * k,
        from, to, design: design.slice(), size: size.slice(), estimated: !!(gf.estimated || gt.estimated),
    };
}

/** A design-size rect { x, y, w, h } on the target: each edge mapped and rounded on its own (neighbours stay touching). */
function mapRect(p, r) {
    const x0 = Math.round(p.ox + p.k * r.x), x1 = Math.round(p.ox + p.k * (r.x + r.w));
    const y0 = Math.round(p.oy + p.k * r.y), y1 = Math.round(p.oy + p.k * (r.y + r.h));
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** Scale the px keys of o (defaults where absent and the engine has one) by k. */
function scaleKeys(o, keys, k) {
    keys.forEach((e) => {
        const key = e[0], def = e[1], least = e[2];
        const v = isNum(o[key]) ? o[key] : def;
        if (!isNum(v)) return;
        o[key] = Math.max(least, r2(v * k));
    });
}

/**
 * The design-size layout on the plan's target (a deep copy; the input is never changed): every rect and target-px
 * sub-rect mapped, px parameters scaled, fonts taken at k (never under fonts.minPx), text boxes widened where a font
 * stayed bigger than k and then moved off (or narrowed from) the neighbours they reach (separate), the nav at least
 * 150x57 where it covers least (placeNav), what it covers hidden near a turn ("navHide", nav "nearOnly"). Sets
 * layout.size, layout.k (k times its own) and layout._fit.
 */
function fitLayout(layout, p, fonts) {
    const out = JSON.parse(JSON.stringify(layout));
    const k = p.k, W = p.size[0], H = p.size[1];
    const raised = [], unknown = [], notes = [], used = [], bad = [];
    const map = (r) => mapRect(p, r);
    const sub = (b) => { const m = map(b); b.x = m.x; b.y = m.y; b.w = m.w; b.h = m.h; };
    const xy = (x, y) => [p.ox + k * x, p.oy + k * y];
    // a font at k: its px times k, never under the legible minimum of its base
    const sized = (f) => {
        const q = parseFont(f);
        let from;
        try { from = fonts.size(f); } catch (e) { bad.push(String(f)); return null; }
        if (!isNum(from) || from <= 0) { bad.push(String(f)); return null; }
        const plain = Math.max(1, Math.round(from * k));
        let least = 0;
        try { least = fonts.minPx ? fonts.minPx(q.base) || 0 : 0; } catch (e) { least = 0; }
        const px = Math.min(MAX_FONT_PX, Math.max(plain, least));
        const name = fontName(q.base, px);
        if (used.indexOf(name) < 0) used.push(name);
        return { name, px, from, plain, min: px > plain };
    };
    const cellOf = (name, f) => {
        try { if (fonts.cell) return fonts.cell(name); } catch (e) { /* estimate below */ }
        return f ? Math.round(f.px * 1.25) : 0;
    };
    (out.widgets || []).forEach((w) => {
        if (!w || !isNum(w.x) || !isNum(w.y) || !isNum(w.w) || !isNum(w.h)) return;
        const was = { x: w.x, y: w.y };
        const r = map(w);
        // revarc's centre is in layer px: keep it on the same target point
        if (w.type === 'revarc' && Array.isArray(w.center) && w.center.length >= 2) {
            const c = xy(was.x + w.center[0], was.y + w.center[1]);
            w.center = [r2(c[0] - r.x), r2(c[1] - r.y)];
        }
        w.x = r.x; w.y = r.y; w.w = r.w; w.h = r.h;
        if (Array.isArray(w.boxes)) w.boxes.forEach((b) => { if (b && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h)) { sub(b); scaleKeys(b, BOX_KEYS, k); } });
        if (Array.isArray(w.tiles)) w.tiles.forEach((b) => { if (b && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h)) sub(b); });
        if (Array.isArray(w.hole) && w.hole.length === 4 && w.hole.every(isNum)) {
            const h = map({ x: w.hole[0], y: w.hole[1], w: w.hole[2], h: w.hole[3] });
            w.hole = [h.x, h.y, h.w, h.h];
            w.holeInset = r2((isNum(w.holeInset) ? w.holeInset : 6) * k);
            w.holeRadius = r2((isNum(w.holeRadius) ? w.holeRadius : 28) * k);
        }
        if (Array.isArray(w.pill) && w.pill.length === 4 && w.pill.every(isNum)) {
            const h = map({ x: w.pill[0], y: w.pill[1], w: w.pill[2], h: w.pill[3] });
            w.pill = [h.x, h.y, h.w, h.h];
        }
        if (Array.isArray(w.keep)) {
            w.keep = w.keep.map((q) => {
                if (!Array.isArray(q) || q.length !== 4 || !q.every(isNum)) return q;
                const a = xy(q[0], q[1]), b = xy(q[2], q[3]);
                return [Math.round(a[0]), Math.round(a[1]), Math.round(b[0]), Math.round(b[1])];
            });
        }
        if (PX_KEYS[w.type]) scaleKeys(w, PX_KEYS[w.type], k);
        if (UNKNOWN[w.type]) unknown.push({ id: w.id, type: w.type });
        if (!FONT_TYPES[w.type] && !w.font) return;
        if (Array.isArray(w.fit)) w.fit = w.fit.map((f) => { const s = sized(f); return s ? s.name : f; });
        if (typeof w.font !== 'string') return;
        const f = sized(w.font);
        if (!f) return;
        const from = w.font;
        w.font = f.name;
        if (f.min) raised.push({ id: w.id, from, to: f.name });
        const g = (f.px / f.from) / k;
        if (g > 1.0001 && GROW_TYPES[w.type]) {
            // the box grows with the font, anchored by its align (a badge is centred), top kept, back inside the target
            const nw = Math.min(W, Math.round(w.w * g)), nh = Math.min(H, Math.max(w.h, cellOf(f.name, f)));
            const align = w.type === 'badge' ? 'center' : w.align;
            const nx = align === 'right' ? w.x + w.w - nw : align === 'center' ? Math.round(w.x + (w.w - nw) / 2) : w.x;
            w.w = nw; w.h = nh;
            w.x = Math.max(0, Math.min(W - nw, nx));
            w.y = Math.max(0, Math.min(H - nh, w.y));
        } else if (w.type === 'scale') {
            const nh = Math.min(H, Math.max(w.h, cellOf(f.name, f)));
            w.h = nh; w.y = Math.max(0, Math.min(H - nh, w.y));
        }
    });
    // texts that the grown fonts made overlap moved apart; the nav never under 150x57, where it covers least inside the
    // visible window and off BMW's items; then what it covers hides while it shows a turn, and only near one (hud.js
    // "nearOnly")
    const geo = visible.hudGeometry(p.size);
    const gw = geo.window, gm = isNum(geo.margin) ? geo.margin : 0;
    const sep = separate(out.widgets || [], layout.widgets || [], k, W, H, { y0: Math.max(0, gw.y + gm), y1: Math.min(H, gw.y + gw.h - gm) });
    const navs = (out.widgets || []).filter((w) => w && w.type === 'nav' && isNum(w.x) && isNum(w.y) && isNum(w.w) && isNum(w.h));
    const grown = navs.filter((n) => placeNav(n, out.widgets, geo, W, H, (layout.widgets || [])[out.widgets.indexOf(n)])).map((n) => n.id);
    const covered = [];
    navs.forEach((n) => {
        // what it lies over (a backdrop doesn't count: drawn under the nav anyway)
        const under = (out.widgets || []).filter((o) => o && o !== n && !BACKDROP[o.type] && isNum(o.x) && isNum(o.y) && isNum(o.w) && isNum(o.h) &&
            hits(o, n) && !apart(o, n));
        if (!under.length) return;
        under.forEach((o) => { if ((o.type === 'text' || o.type === 'badge') && o.navHide !== true) { o.navHide = true; covered.push(o.id); } });
        n.nearOnly = true;
    });
    out.size = [W, H];
    out.k = Math.round(k * (isNum(layout.k) && layout.k > 0 ? layout.k : 1) * 10000) / 10000;
    out._fit = { from: visible.sizeKey(p.design), k: Math.round(k * 10000) / 10000, ox: r2(p.ox), oy: r2(p.oy) };
    if (used.length) notes.push('fonts ' + used.join(' '));
    if (raised.length) notes.push(raised.length + ' text' + (raised.length > 1 ? 's' : '') + ' kept at the legible minimum (' + raised.map((x) => x.id).join(', ') + ')');
    if (unknown.length) notes.push('drawn by their own shaders, only their rects follow: ' + unknown.map((x) => x.id + ' (' + x.type + ')').join(', '));
    if (bad.length) notes.push('fonts not found: ' + bad.join(', '));
    if (grown.length) notes.push('the directions kept at ' + NAV_MIN.join('x') + ' (smaller, the street can\'t be read): ' + grown.join(', '));
    if (sep.moved.length) notes.push(sep.moved.length + ' text' + (sep.moved.length > 1 ? 's' : '') + ' moved or narrowed off a neighbour the bigger font reached (' + sep.moved.join(', ') + ')');
    if (sep.left.length) notes.push('still overlapping: ' + sep.left.map((x) => x.join(' / ')).join(', '));
    if (covered.length) notes.push('hidden while the directions show a turn near by: ' + covered.join(', '));
    return { layout: out, raised, unknown, notes, moved: sep.moved, overlapping: sep.left, navGrown: grown, navCovers: covered };
}

const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * A fitted nav smaller than NAV_MIN made that size (its design aspect kept; d: its design widget) and put where it covers least: every spot (4 px
 * apart) inside the free zones of the HUD's geometry (the 480x240 one: the top band and the right block), else inside
 * the visible window less the margin, clear of BMW's items grown by it; scored by the area it covers, times 20 for the
 * gear and the shift prompt (never hidden if it can be helped), 1 for other image widgets (they hide under it), 0.5 for
 * a gauge (drawn under it), 0.2 for a text that already hides under the nav, 0.1 for a backdrop, plus half a point per
 * px away from where the fit put it (its right edge, or "align": "left" its left one, and its bottom one). Returns
 * whether it changed.
 */
function placeNav(n, ws, geo, W, H, d) {
    if (n.w >= NAV_MIN[0] && n.h >= NAV_MIN[1]) return false;
    // the design's own aspect (the mapped rect's is rounded): 200x76 and 150x57 both give 150x57
    const dw = d && isNum(d.w) && d.w > 0 ? d.w : n.w, dh = d && isNum(d.h) && d.h > 0 ? d.h : n.h;
    const s = Math.max(NAV_MIN[0] / dw, NAV_MIN[1] / dh);
    const nw = Math.min(W, Math.round(dw * s)), nh = Math.min(H, Math.round(dh * s));
    const ax = n.align === 'left' ? n.x : n.x + n.w - nw, ay = n.y + n.h - nh;
    const g = geo && geo.window ? geo.window : { x: 0, y: 0, w: W, h: H }, m = geo && isNum(geo.margin) ? geo.margin : 0;
    const bmw = ((geo && geo.bmw) || []).map((b) => b.box);
    const others = ws.filter((o) => o && o !== n && isNum(o.x) && isNum(o.y) && isNum(o.w) && isNum(o.h) && !apart(o, n));
    const weight = (o) => (/\{\{(gear|gearnum|shiftPrompt)\}\}/.test(String(o.text || '')) ? 20 : IMAGE_TYPES[o.type] ? (o.navHide === true ? 0.2 : 1)
        : BACKDROP[o.type] ? 0.1 : 0.5);
    const area = (x, y, o) => Math.max(0, Math.min(x + nw, o.x + o.w) - Math.max(x, o.x)) * Math.max(0, Math.min(y + nh, o.y + o.h) - Math.max(y, o.y));
    const zones = ((geo && geo.free) || []).map((f) => [f.box[0], f.box[1], f.box[2], f.box[3]]);
    if (!zones.length) zones.push([g.x + m, g.y + m, g.x + g.w - m, g.y + g.h - m]);
    let best = null;
    const tryAt = (x, y) => {
        if (bmw.some((q) => x < q[2] + m && x + nw > q[0] - m && y < q[3] + m && y + nh > q[1] - m)) return;
        let cost = 0.5 * (Math.abs(x - ax) + Math.abs(y - ay));
        others.forEach((o) => { const a = area(x, y, o); if (a) cost += a * weight(o); });
        if (!best || cost < best.cost) best = { x, y, cost };
    };
    zones.forEach((z) => {
        const x0 = Math.max(0, z[0]), x1 = Math.min(W, z[2]) - nw, y0 = Math.max(0, z[1]), y1 = Math.min(H, z[3]) - nh;
        if (x1 < x0 || y1 < y0) return;
        for (let y = y0; y <= y1; y += 4) for (let x = x0; x <= x1; x += 4) tryAt(x, y);
        tryAt(x1, y1);
    });
    if (!best) best = { x: Math.max(0, Math.min(W - nw, ax)), y: Math.max(0, Math.min(H - nh, ay)) };
    n.x = Math.round(best.x); n.y = Math.round(best.y); n.w = nw; n.h = nh;
    return true;
}

/**
 * Image widgets (but the nav) that the fit made overlap (more than their design rects did, scaled), moved apart. Two
 * side by side in the design (their centres further apart across than down, for their sizes) give up the overlap of
 * their grown boxes, each half from the side facing the other, never under the width the fit mapped (a text longer
 * than that is cut, not drawn through its neighbour). Then, from the top of the design down, a text or badge goes
 * below every one stacked over it that it now overlaps; whatever that puts under the visible window comes back up to
 * its bottom, and from the bottom up each one pushes those stacked over it up (never out of the target). ws: the
 * fitted widgets; src: the design ones, in the same order; win: { y0, y1 } the window's rows less the margin. Returns
 * { moved: [id], left: [[idA, idB]] } (pairs still overlapping).
 */
function separate(ws, src, k, W, H, win) {
    const movable = (w) => w.type === 'text' || w.type === 'badge';
    const ok = (r) => r && isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h);
    const over1 = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
    const area = (a, b) => over1(a.x, a.x + a.w, b.x, b.x + b.w) * over1(a.y, a.y + a.h, b.y, b.y + b.h);
    const img = [], moved = [];
    ws.forEach((w, i) => { if (ok(w) && IMAGE_TYPES[w.type] && w.type !== 'nav' && ok(src[i])) img.push({ w, d: src[i], minW: Math.max(1, Math.round(src[i].w * k)) }); });
    const fitMade = (A, B) => hits(A.w, B.w) && !apart(A.w, B.w) && area(A.w, B.w) > area(A.d, B.d) * k * k + 1;
    // side by side or stacked: by how far apart their design centres are, against their sizes
    const side = (A, B) => Math.abs(A.d.x + A.d.w / 2 - B.d.x - B.d.w / 2) / ((A.d.w + B.d.w) / 2) >
        Math.abs(A.d.y + A.d.h / 2 - B.d.y - B.d.h / 2) / ((A.d.h + B.d.h) / 2);
    const mark = (X) => { if (moved.indexOf(X.w.id) < 0) moved.push(X.w.id); };
    // 1. side by side: the grown boxes give the overlap back
    for (let pass = 0; pass < 4; pass++) {
        let changed = false;
        for (let i = 0; i < img.length; i++) {
            for (let j = i + 1; j < img.length; j++) {
                const A = img[i], B = img[j];
                if (!fitMade(A, B) || !side(A, B)) continue;
                const L = A.d.x <= B.d.x ? A : B, R = L === A ? B : A, over = L.w.x + L.w.w - R.w.x;
                if (over <= 0) continue;
                let gl = movable(L.w) ? Math.max(0, Math.min(Math.ceil(over / 2), L.w.w - L.minW)) : 0;
                const gr = movable(R.w) ? Math.max(0, Math.min(over - gl, R.w.w - R.minW)) : 0;
                if (gl + gr < over && movable(L.w)) gl = Math.max(0, Math.min(over - gr, L.w.w - L.minW));
                if (!gl && !gr) continue;
                if (gl) { L.w.w -= gl; mark(L); }
                if (gr) { R.w.x += gr; R.w.w -= gr; mark(R); }
                changed = true;
            }
        }
        if (!changed) break;
    }
    // 2. stacked, from the top of the design down: below every one over it that it now overlaps
    const order = img.slice().sort((a, b) => a.d.y - b.d.y || a.d.x - b.d.x);
    order.forEach((D, i) => {
        if (!movable(D.w)) return;
        for (let j = 0; j < i; j++) {
            const U = order[j];
            if (!fitMade(U, D) || side(U, D)) continue;
            const y = Math.min(H - D.w.h, U.w.y + U.w.h);
            if (y > D.w.y) { D.w.y = y; mark(D); }
        }
    });
    // 3. what went under the window comes back up to its bottom, pushing those stacked over it up
    for (let i = order.length - 1; i >= 0; i--) {
        const D = order[i];
        if (movable(D.w) && D.w.y + D.w.h > win.y1 && moved.indexOf(D.w.id) >= 0) D.w.y = Math.max(0, win.y1 - D.w.h);
        for (let j = i - 1; j >= 0; j--) {
            const U = order[j];
            if (!movable(U.w) || !fitMade(U, D) || side(U, D)) continue;
            const y = Math.max(0, D.w.y - U.w.h);
            if (y < U.w.y) { U.w.y = y; mark(U); }
        }
    }
    const left = [];
    for (let i = 0; i < img.length; i++) for (let j = i + 1; j < img.length; j++) if (fitMade(img[i], img[j])) left.push([img[i].w.id, img[j].w.id]);
    return { moved, left };
}

/** fitLayout's fonts from a hud_text instance (text) and the target's geometry (its legible minimum). */
function fontsOf(text, geo) {
    const cap = geo && isNum(geo.minCapPx) && geo.minCapPx > 0 ? geo.minCapPx : 0;
    return {
        size: (n) => text.loadFont(n).metrics.size,
        minPx: (base) => (cap && text.minPx ? text.minPx(base, cap) : 0),
        cell: (n) => text.loadFont(n).metrics.cellHeight,
    };
}

/**
 * The layout to draw for `name` on a HUD of `size`: { layout, source, fit, file, notes }. No plan (the design size):
 * layouts.load, source 'design'. Else the hand-made <name>@WxH.json (source 'hand'); else a calibration layout (cal)
 * throws; else the design layout fitted (source 'fit', fit: { k, ox, oy, raised, unknown, notes }). notes: lines for
 * the log (once per run, the caller's job). Throws when the layout can't be used, as layouts.load does.
 */
function resolve(o) {
    const name = o.name, layouts = o.layouts, size = o.size, p = o.plan;
    if (!p) return { layout: layouts.load(name), source: 'design', fit: null, file: name + '.json', notes: [] };
    const key = visible.sizeKey(size), notes = [];
    const where = layouts.sizedFile ? layouts.sizedFile(name, size) : null;
    if (where) {
        const hand = layouts.loadSized(name, size);
        if (hand) {
            if (where.where === 'builtin' && layouts.ownFile && layouts.ownFile(name)) {
                notes.push('layout "' + name + '": the data folder\'s ' + name + '.json is for ' + visible.sizeKey(o.design) + '; the ' + key + ' HUD uses ' +
                    where.file + ' (a ' + name + '@' + key + '.json in the data folder overrides it)');
            }
            return { layout: hand, source: 'hand', fit: null, file: where.file, notes };
        }
    }
    if (o.cal) throw new Error('calibration layout "' + name + '" has no version for ' + key);
    const base = layouts.load(name);
    const f = fitLayout(base, p, fontsOf(o.text, o.geo));
    return {
        layout: f.layout, source: 'fit', file: name + '.json', notes: f.notes,
        fit: { k: p.k, ox: p.ox, oy: p.oy, raised: f.raised, unknown: f.unknown, notes: f.notes },
    };
}

/** Two conditions ("showWhen" or "toggle" strings) that never hold together: x and !x, k=a and k=b. */
function opposite(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const na = a.charAt(0) === '!', nb = b.charAt(0) === '!';
    const A = na ? a.slice(1) : a, B = nb ? b.slice(1) : b;
    if (A === B) return na !== nb;
    if (na || nb) return false;
    const ea = A.indexOf('='), eb = B.indexOf('=');
    return ea > 0 && eb > 0 && A.slice(0, ea) === B.slice(0, eb) && A.slice(ea + 1) !== B.slice(eb + 1);
}

/** Two widgets that never show at once: opposite showWhen (any of a list against any) or toggles, or themes apart. */
function apart(a, b) {
    const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
    if (list(a.showWhen).some((x) => list(b.showWhen).some((y) => opposite(x, y)))) return true;
    if (opposite(a.toggle, b.toggle)) return true;
    return Array.isArray(a.themes) && Array.isArray(b.themes) && !a.themes.some((t) => b.themes.indexOf(t) >= 0);
}

/**
 * Image widgets that intersect ([[idA, idB]]), less the pairs that are fine: a nav over a text or badge with
 * "navHide": true (empty while the nav shows a turn), and pairs that never show at once (apart). Effects may sit
 * under images and are not looked at.
 */
function overlaps(widgets) {
    const img = (widgets || []).filter((w) => w && IMAGE_TYPES[w.type] && isNum(w.x) && isNum(w.y) && isNum(w.w) && isNum(w.h));
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const hidden = (nav, o) => nav.type === 'nav' && (o.type === 'text' || o.type === 'badge') && o.navHide === true;
    const out = [];
    for (let i = 0; i < img.length; i++) {
        for (let j = i + 1; j < img.length; j++) {
            const a = img[i], b = img[j];
            if (!hit(a, b) || hidden(a, b) || hidden(b, a) || apart(a, b)) continue;
            out.push([a.id, b.id]);
        }
    }
    return out;
}

/**
 * A fitted layout's widgets over more connections when one would need more than `budget` layers: its text boxes, grown
 * to the legible minimum, overlap, and image widgets that overlap never share a sheet. From the last widget in file
 * order, image widgets first, then effects, each moves to the next connection ("conn") until every connection is within
 * the budget or there is none left. countsOf(widgets) -> layers per connection (the engine's planner, hud.js
 * planBudget). Changes the widgets' "conn" (a fitted layout is the caller's own copy); returns how many moved.
 */
function spread(widgets, countsOf, budget, maxConn) {
    let counts = countsOf(widgets), moved = 0;
    const connOf = (w) => (isNum(w.conn) ? Math.max(0, Math.min(maxConn - 1, Math.floor(w.conn))) : 0);
    for (let c = 0; c < maxConn - 1; c++) {
        [true, false].forEach((images) => {
            for (let i = widgets.length - 1; i >= 0 && (counts[c] || 0) > budget; i--) {
                const w = widgets[i];
                if (!w || connOf(w) !== c || !!IMAGE_TYPES[w.type] !== images) continue;
                w.conn = c + 1;
                moved++;
                counts = countsOf(widgets);
            }
        });
    }
    return moved;
}

module.exports = { plan, mapRect, fitLayout, resolve, fontName, parseFont, overlaps, apart, fontsOf, spread, PALETTE, IMAGE_TYPES };
