'use strict';
/**
 * The HUD's geometry at any hello size and the visibility items of a layout's widgets, for the bench and the studio
 * (docs/F_SERIES_HUD.md §2, §11). Both come from shared/visible.js (hudGeometry, checkItems). Until every copy of that
 * file has them (the engine side of Cat Clusters 0.25.0 lands separately), a copy of the contract's numbers and rules
 * stands in here, so the bench draws the F40's window and BMW's items either way. Once visible.js has them, they win.
 * Bench only, never on the car.
 */

const DESIGN = { hud: [800, 480], panel: [1920, 720] };

/** 'WxH' of [w, h]. */
const sizeKey = (s) => (Array.isArray(s) ? s[0] + 'x' + s[1] : String(s));
/** [w, h] of 'WxH' (integers 16..4096), else null. */
function parseSize(s) {
    const m = /^(\d{2,4})x(\d{2,4})$/.exec(String(s));
    if (!m) return null;
    const w = Number(m[1]), h = Number(m[2]);
    return w >= 16 && w <= 4096 && h >= 16 && h <= 4096 ? [w, h] : null;
}
const sameSize = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

// docs/F_SERIES_HUD.md §2, '480x240' (a copy until shared/visible.js has HUD_GEOMETRY)
const FALLBACK = {
    '480x240': {
        size: [480, 240], window: { x: 22, y: 54, w: 424, h: 145 }, estimated: true, margin: 6, minCapPx: 11,
        bmw: [
            { id: 'gear', name: 'gear letter (D / M)', box: [50, 40, 92, 78] },
            { id: 'limit', name: 'speed-limit sign', box: [30, 76, 96, 138] },
            { id: 'bar', name: 'bar under the sign', box: [37, 135, 110, 172] },
            { id: 'speed', name: 'speed (3 digits and km/h)', box: [100, 140, 222, 201] },
        ],
        column: [22, 40, 222, 201],
        free: [{ id: 'top', box: [102, 60, 440, 129] }, { id: 'right', box: [228, 60, 440, 193] }],
        source: 'F40 M135i, upstream #85 and a user photo, Dec 2026; about ±15 px',
    },
};

/** The X3's (800x480) entry from the old exports of visible.js. */
function designEntry(visible) {
    const win = (visible && visible.HUD_WINDOW) || { x: 120, y: 100, w: 560, h: 280 };
    const box = (visible && visible.HUD_BMW) || [120, 235, 350, 380];
    return { size: [800, 480], window: Object.assign({}, win), estimated: false, margin: 0, minCapPx: 0,
        bmw: [{ id: 'speed', name: 'speed / Sport rev band', box: box.slice() }], column: box.slice(), free: [],
        source: "X3 G01: BMW's height-adjust frame, Nov 9 2026" };
}

/**
 * The geometry of a HUD of `size` ([w, h]): { size, window, bmw: [{ id, name, box }], column, free, margin, minCapPx,
 * estimated, source, key }. visible.hudGeometry when there is one, else the copy above, else the 800x480 entry scaled
 * per axis (an estimate). Never throws.
 */
function geometry(visible, size) {
    const s = Array.isArray(size) && size.length === 2 ? size : DESIGN.hud;
    const key = sizeKey(s);
    if (visible && typeof visible.hudGeometry === 'function') {
        try {
            const g = visible.hudGeometry(s);
            if (g && g.window) return Object.assign({}, g, { key: g.key || key });
        } catch (e) { /* the copy below */ }
    }
    const d = designEntry(visible);
    if (key === '800x480') return Object.assign(d, { key });
    if (FALLBACK[key]) return Object.assign(JSON.parse(JSON.stringify(FALLBACK[key])), { key });
    const kx = s[0] / 800, ky = s[1] / 480;
    const box = (b) => [Math.round(b[0] * kx), Math.round(b[1] * ky), Math.round(b[2] * kx), Math.round(b[3] * ky)];
    const w = d.window;
    return { size: s.slice(), key, estimated: true, margin: 6, minCapPx: 11, free: [], source: 'proportional estimate',
        // the edges scaled and rounded, as visible.hudGeometry does
        window: { x: Math.round(w.x * kx), y: Math.round(w.y * ky), w: Math.round((w.x + w.w) * kx) - Math.round(w.x * kx), h: Math.round((w.y + w.h) * ky) - Math.round(w.y * ky) },
        bmw: d.bmw.map((b) => ({ id: b.id, name: b.name, box: box(b.box) })), column: box(d.column) };
}

const overlaps = (r, b) => r.x < b[2] && r.x + r.w > b[0] && r.y < b[3] && r.y + r.h > b[1];

/** Every rect a check looks at: each widget, and each box of a "boxes" / "tiles" widget as "<id>.<box>". */
function rects(widgets) {
    const all = [];
    (Array.isArray(widgets) ? widgets : []).forEach((w) => {
        const sub = w && (w.boxes || w.tiles);
        if (Array.isArray(sub)) sub.forEach((b) => { if (b) all.push(Object.assign({}, b, { id: w.id + '.' + b.id })); });
        else if (w) all.push(w);
    });
    return all.filter((w) => w && typeof w.x === 'number' && typeof w.y === 'number' && typeof w.w === 'number' && typeof w.h === 'number');
}

/** The HUD items by the contract's rules (§2), the strings as visible.check words them. */
function hudItems(widgets, g) {
    const out = [], win = g.window, tail = g.estimated ? ' (approximate)' : '';
    rects(widgets).forEach((w) => {
        const id = String(w.id);
        const d = Math.max(win.x - w.x, win.y - w.y, (w.x + w.w) - (win.x + win.w), (w.y + w.h) - (win.y + win.h));
        if (d > 0) {
            out.push({ id, kind: 'window', d: Math.ceil(d), item: null,
                text: id + ': ' + Math.ceil(d) + ' px outside the visible HUD window ' + win.x + ',' + win.y + ' ' + win.w + 'x' + win.h + tail });
        }
        (g.bmw || []).forEach((b) => {
            const x = b.box;
            if (overlaps(w, x)) {
                out.push({ id, kind: 'bmw', d: 0, item: b,
                    text: id + ': under BMW\'s own ' + b.name + ' x' + x[0] + '-' + x[2] + ' y' + x[1] + '-' + x[3] + tail });
                return;
            }
            const m = g.margin || 0;
            if (m > 0 && overlaps(w, [x[0] - m, x[1] - m, x[2] + m, x[3] + m])) {
                const gap = Math.max(0, Math.ceil(Math.max(x[0] - (w.x + w.w), w.x - x[2], x[1] - (w.y + w.h), w.y - x[3])));
                out.push({ id, kind: 'near', d: gap, item: b,
                    text: id + ': ' + gap + ' px from BMW\'s own ' + b.name + ' (keep ' + m + ')' + tail });
            }
        });
    });
    return out;
}

/** The panel's items, from visible.check's strings. */
function panelItems(visible, widgets) {
    let lines = [];
    try { lines = visible.check(widgets, 'panel'); } catch (e) { return []; }
    const out = [];
    lines.forEach((line) => {
        const i = line.indexOf(': ');
        if (i < 0) return;
        const what = line.slice(i + 2);
        const kind = /under the hood/.test(what) ? 'hood' : /seat-belt/.test(what) ? 'belt' : null;
        if (!kind) return;
        const m = /(\d+) px/.exec(what);
        out.push({ id: line.slice(0, i), kind, d: m ? Number(m[1]) : 0, item: null, text: line });
    });
    return out;
}

/**
 * The visibility items of widgets on target at size: [{ id, kind: 'hood'|'belt'|'window'|'bmw'|'near', d, item, text }].
 * visible.checkItems when there is one. Never throws.
 */
function items(visible, widgets, target, size) {
    if (visible && typeof visible.checkItems === 'function') {
        try { return visible.checkItems(widgets, target, size) || []; } catch (e) { return []; }
    }
    if (target === 'panel') return panelItems(visible, widgets);
    return hudItems(widgets, geometry(visible, size));
}

module.exports = { DESIGN, FALLBACK, sizeKey, parseSize, sameSize, geometry, items };
