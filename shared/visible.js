'use strict';
/**
 * What the driver can actually see of each target, measured from car photos (Nov 5 2026,
 * design/photos/calibration-2026-11-05.json next to the pictures). The renderer draws 1:1,
 * but parts of the panel are hidden by the car and parts of the HUD fall outside the
 * windshield window. Used by layouts.js (a warning per widget) and the bench (the car view).
 *
 * The HUD target's size comes from cluster-render's hello (hud.js): 800x480 on G-series cars (slot 0x323), 480x240 on
 * F-series cars with the "HUD Mid 1.5" (slot 0x373; the F40 M135i). HUD_GEOMETRY holds what the driver sees of each:
 *
 *   sizeKey([480, 240]) -> '480x240'          parseSize('480x240') -> [480, 240] | null (W, H integers 16..4096)
 *   hudGeometry(size) -> { key, size, window, bmw: [{ id, name, box }], column, free, margin, minCapPx, estimated, source }
 *                        (a copy of the measured entry; any other size: the 800x480 one scaled per axis, estimated)
 *   check(widgets, target, size?)   warning strings (size: the HUD's, default its design size 800x480)
 *   checkItems(widgets, target, size?) -> [{ id, kind: 'hood'|'belt'|'window'|'bmw'|'near', d, item, text }]
 *
 * Boxes are [x0, y0, x1, y1], y from the top. Every 480x240 number is ESTIMATED (about ±15 px, upstream issue #85 and a
 * user photo) until a calibration photo (wincal@480x240): estimated true, and the warnings end " (approximate)".
 *
 * Plain Node 8 (the car's 8.16.2): no optional chaining, no ??, no dependencies.
 */

/** Cluster (1920x720): the first visible y along each vertical line [x, y]; the hood hides
 *  everything above it. Linear between points; x 1920 is taken as y 240. Bottom and sides
 *  are fully visible. */
const HOOD = [
    [0, 273], [100, 138], [200, 85], [300, 57], [400, 36], [500, 21], [600, 18], [700, 12], [800, 3], [900, 2],
    [1000, 1], [1100, 2], [1200, 5], [1300, 10], [1400, 19], [1500, 37], [1600, 67], [1700, 84], [1800, 128], [1900, 196],
    [1920, 240],
];
/* BMW's black box over x 1406..1597, y 342..419 (Nov 5 2026 photos) is not checked any more (Nov 15 2026): BMW draws it only
 * while a theme covers its gear letter in the bottom strip, and every theme leaves that letter uncovered (genlib GEAR_WIN). */
/** BMW's seat-belt warning light is drawn over us here: [x0, y0, x1, y1]. */
const BELT = [587, 663, 626, 700];
/** The part of the 800x480 HUD target seen through the windshield: BMW's own height-adjust frame (car photo Nov 7,
 *  measured Nov 9 2026) spans x 117..681, y ~85..395. The Nov 5 grid photo's right edge (x 600) was the phone's angle. */
const HUD_WINDOW = { x: 120, y: 100, w: 560, h: 280 };
/** BMW's own HUD items that draw over ours, bottom left: its speed and speed-limit sign (Comfort), and in Sport also
 *  its segmented rev band (x ~125..335, y ~245..280, Nov 9 photos). Every layout keeps it clear: [x0, y0, x1, y1]. */
const HUD_BMW = [120, 235, 350, 380];

/**
 * What the driver sees of the HUD target, per size ('WxH'). window: the part seen through the windshield; bmw: BMW's
 * own items drawn OVER our scene (KOMBI's own layer, maybe with a black backing), each kept clear; column: their union
 * (for drawing only); free: the zones a hand-made layout uses (docs/F_SERIES_HUD.md 10.3); margin: px to keep from
 * every BMW item (a "near" warning; 0 = none); minCapPx: the smallest legible digit height (a guess until a photo).
 * BMW's pop-ups (calls, lists; slots 0x371 / 0x372) are not here: cluster-render yields our HUD to them. A Sport rev
 * band on the F40 is not measured yet: when a photo shows one it becomes a bmw entry.
 */
const HUD_GEOMETRY = {
    '800x480': {
        size: [800, 480], window: { x: HUD_WINDOW.x, y: HUD_WINDOW.y, w: HUD_WINDOW.w, h: HUD_WINDOW.h }, estimated: false, margin: 0, minCapPx: 0,
        bmw: [{ id: 'speed', name: 'speed / Sport rev band', box: HUD_BMW.slice() }], column: HUD_BMW.slice(), free: [],
        source: "X3 G01: BMW's height-adjust frame, Nov 9 2026",
    },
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
const DESIGN_HUD = [800, 480];

/** 'WxH' of a [w, h] size ('' when it is not one). */
function sizeKey(size) {
    return Array.isArray(size) && size.length >= 2 && isFinite(size[0]) && isFinite(size[1]) ? Math.round(size[0]) + 'x' + Math.round(size[1]) : '';
}

/** [W, H] from 'WxH' (integers 16..4096), else null. */
function parseSize(s) {
    const m = /^(\d{2,4})x(\d{2,4})$/.exec(String(s));
    if (!m) return null;
    const w = Number(m[1]), h = Number(m[2]);
    return w >= 16 && w <= 4096 && h >= 16 && h <= 4096 ? [w, h] : null;
}

function copyGeo(g, key) {
    const out = JSON.parse(JSON.stringify(g));
    out.key = key;
    return out;
}

/**
 * What the driver sees of a HUD of `size` ([w, h]; default 800x480): a copy of the measured entry, or for any other size
 * the 800x480 one scaled per axis (rounded), marked estimated, with the 480x240 margin and legibility guesses.
 */
function hudGeometry(size) {
    const sz = Array.isArray(size) && size.length >= 2 ? size : DESIGN_HUD;
    const key = sizeKey(sz);
    if (HUD_GEOMETRY[key]) return copyGeo(HUD_GEOMETRY[key], key);
    const base = HUD_GEOMETRY['800x480'], sx = sz[0] / base.size[0], sy = sz[1] / base.size[1];
    const box = (b) => [Math.round(b[0] * sx), Math.round(b[1] * sy), Math.round(b[2] * sx), Math.round(b[3] * sy)];
    const win = box([base.window.x, base.window.y, base.window.x + base.window.w, base.window.y + base.window.h]);
    return {
        key, size: [sz[0], sz[1]], window: { x: win[0], y: win[1], w: win[2] - win[0], h: win[3] - win[1] }, estimated: true, margin: 6, minCapPx: 11,
        bmw: base.bmw.map((b) => ({ id: b.id, name: b.name, box: box(b.box) })), column: box(base.column), free: [],
        source: 'proportional estimate',
    };
}

/** Newer cars (driver attention camera): the camera sits in the top middle of the cluster, where cars without it show
 *  the model badge (x ~800..1060, y ~55..105 on our X3, Nov 6 grid photo), and the badge moves under it. Seen on one
 *  owner's car hiding GT3's middle shift lights (estimate x 740..1160, y 0..100 from an angled photo). Not measured on a
 *  camera car: the setting "cameraNotch" leaves this gap in the shift lights and rev bars. [x0, y0, x1, y1] */
const CAMERA = [760, 0, 1160, 110];

/** The first visible y at x on the panel (interpolated along HOOD). */
function hoodY(x) {
    if (x <= HOOD[0][0]) return HOOD[0][1];
    const last = HOOD[HOOD.length - 1];
    if (x >= last[0]) return last[1];
    for (let i = 1; i < HOOD.length; i++) {
        const a = HOOD[i - 1], b = HOOD[i];
        if (x <= b[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
    }
    return last[1];
}

function overlaps(w, box) {
    return w.x < box[2] && w.x + w.w > box[0] && w.y < box[3] && w.y + w.h > box[1];
}

/**
 * The problems (one per item) of the widgets ({ id, x, y, w, h }) of a layout on `target` ('panel' or 'hud'; size: the
 * HUD's [w, h], default 800x480): [{ id, kind, d, item, text }]. kind: 'hood' (d px under the hood line), 'belt' (over
 * BMW's seat-belt light), 'window' (d px outside the visible HUD window), 'bmw' (under one of BMW's own HUD items,
 * item: that { id, name, box }), 'near' (closer than the geometry's margin to one: d px away). text: the warning line.
 * Never throws; a widget without numeric x/y/w/h is skipped.
 */
function checkItems(widgets, target, size) {
    const out = [];
    if (!Array.isArray(widgets)) return out;
    // a frame drawn in one layer (GT3's "boxes", Dyno's "tiles"): check each box, not the full-panel layer
    const all = [];
    widgets.forEach((w) => {
        const sub = w && (w.boxes || w.tiles);
        if (Array.isArray(sub)) sub.forEach((b) => { if (b) all.push(Object.assign({}, b, { id: w.id + '.' + b.id })); });
        else all.push(w);
    });
    const g = target === 'hud' ? hudGeometry(size) : null;
    const approx = g && g.estimated ? ' (approximate)' : '';
    all.forEach((w) => {
        if (!w || typeof w.x !== 'number' || typeof w.y !== 'number' || typeof w.w !== 'number' || typeof w.h !== 'number') return;
        const id = String(w.id);
        if (target === 'panel') {
            // the top edge: both corners, then a few samples along it (the hood curve is not straight)
            const under = [];
            const tryX = (x, what) => {
                const d = Math.ceil(hoodY(x) - w.y);
                if (d > 0) under.push({ d, what });
            };
            tryX(w.x, 'top-left corner');
            tryX(w.x + w.w, 'top-right corner');
            const steps = 4;
            for (let i = 1; i < steps; i++) tryX(w.x + w.w * i / steps, 'top edge at x ' + Math.round(w.x + w.w * i / steps));
            if (under.length) {
                const worst = under.reduce((a, b) => (b.d > a.d ? b : a));
                out.push({ id, kind: 'hood', d: worst.d, item: { what: worst.what }, text: id + ': ' + worst.what + ' ' + worst.d + ' px under the hood' });
            }
            if (overlaps(w, BELT)) {
                out.push({ id, kind: 'belt', d: 0, item: { box: BELT.slice() },
                    text: id + ': overlaps BMW\'s seat-belt light x' + BELT[0] + '-' + BELT[2] + ' y' + BELT[1] + '-' + BELT[3] });
            }
        } else if (target === 'hud') {
            const win = g.window;
            const d = Math.max(
                win.x - w.x, win.y - w.y,
                (w.x + w.w) - (win.x + win.w), (w.y + w.h) - (win.y + win.h));
            if (d > 0) {
                out.push({ id, kind: 'window', d: Math.ceil(d), item: win,
                    text: id + ': ' + Math.ceil(d) + ' px outside the visible HUD window ' + win.x + ',' + win.y + ' ' + win.w + 'x' + win.h + approx });
            }
            g.bmw.forEach((b) => {
                const B = b.box;
                if (overlaps(w, B)) {
                    out.push({ id, kind: 'bmw', d: 0, item: b, text: id + ': under BMW\'s own ' + b.name + ' x' + B[0] + '-' + B[2] + ' y' + B[1] + '-' + B[3] + approx });
                    return;
                }
                const m = g.margin;
                if (!(m > 0) || !overlaps(w, [B[0] - m, B[1] - m, B[2] + m, B[3] + m])) return;
                // the gap to the box (the larger of the two axes' gaps: one of them is 0 beside it, both below a corner)
                const gx = Math.max(B[0] - (w.x + w.w), w.x - B[2], 0), gy = Math.max(B[1] - (w.y + w.h), w.y - B[3], 0);
                const dd = Math.floor(Math.max(gx, gy));
                out.push({ id, kind: 'near', d: dd, item: b, text: id + ': ' + dd + ' px from BMW\'s own ' + b.name + ' (keep ' + m + ')' + approx });
            });
        }
    });
    return out;
}

/**
 * Warnings (strings, one per problem) for the widgets ({ id, x, y, w, h }) of a layout on `target` ('panel' or 'hud'; size:
 * the HUD's [w, h], default 800x480). Never throws; a widget without numeric x/y/w/h is skipped.
 */
function check(widgets, target, size) {
    return checkItems(widgets, target, size).map((x) => x.text);
}

module.exports = { HOOD, BELT, HUD_WINDOW, HUD_BMW, CAMERA, HUD_GEOMETRY, hoodY, check, checkItems, sizeKey, parseSize, hudGeometry };
