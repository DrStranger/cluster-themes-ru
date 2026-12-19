'use strict';
/**
 * gball_check.js - Track's G-ball (Cat Clusters 0.34.0): the corner detector, the generated Track and the real engine.
 *
 *   node tools/gball_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure. Node 8 or later (the car's 8.16.2), core modules only;
 * every clock is virtual.
 *   A. shared/g_ball.js on a virtual clock (50 ms steps): a corner is |gLat| over 0.3 g for more than 1.5 s at 10 km/h
 *      or more; a dip shorter than 250 ms is part of it; a sign change ends it and starts the next; a hole of over 1 s in
 *      the readings, the clock going back or junk drop it; reset, save / load; word() (this drive's peaks «Пик вбок»,
 *      «Пик разгона», «Пик торможения» and the last corner, a decimal comma); the drive demo's script replayed
 *      (shared/demo_script.js at 50 ms, the engine's 150 ms mean): four corners of 0,92 g, the last before 30 s.
 *   B. apps/cat_clusters/panel/layouts/track.json as design/make_track.py (0.36.0: in this repository) makes it: the seven
 *      G widgets exactly; the music / trip texts and np_bar hidden by "gBall"; the tyre heads 148 px, clear of their
 *      temperatures; every G text apart from every music and trip text (hud_fit.apart); all of it in the box and clear
 *      of the map window, of BMW's hood and belt lights; the layer plan (6 + 7 + 8 + 8, 7 + 7 + 8 + 8 with the map's
 *      dark layer, the first sheet limit, at most 9.0 MiB; the G words on connection 1, five in a sheet of their own, the
 *      meter a layer on 2; 6 + 6 + 7 + 8 with "never"); every character the box can show in its fonts; the meter's shader
 *      at 200x200;
 *      and the generator, design/make_track.py, says the same (B9: its lines; B9b: run with --check it makes the shipped
 *      track.json byte for byte, from upstream's Track in git; python3 and git needed, a skip line without them, as in
 *      node:8.16.2).
 *   C. the real shared/hud.js on Track (a stand-in cluster-render, as tools/nav_check.js section 9): COMFORT hides the
 *      ball from its creation; SPORT shows it and its words, and hides the music / trip words, in one tick, with no
 *      rebuild, no new layer and no whole-sheet write; a hidden ball sends nothing; "always" and "never" (6 + 6 + 7 + 8);
 *      a BMW warning and a speed camera (with "BMW warnings inside the theme" off) cover it, and it comes back at the
 *      next tick without a rebuild; a corner in the box and the log; the demo keeps the drive's corners, and with
 *      "Change with the drive mode" shows the ball in its SPORT part (C8b); driveModeSeen only from the car, also while
 *      the demo plays (C9b); gBallState() for the page; the HUD engine has no ball; c_gBall sport <-> always live, into
 *      and out of "never" a rebuild at the next stop, the box as before until then (C12); shared/g_ball.js that does not
 *      load leaves the engine up (C13).
 *   D. 0.36.0, the drive modes (the real engine, the car's FES values through its own handler): c_gBall "sportplus" (the
 *      default) shows the ball in SPORT, SPORT+ (as 2 or as SPORT_EXPERT), BOOST and a plug-in hybrid's Sport Plus, never
 *      in SPORT INDIVIDUAL (3, its name, a plug-in hybrid's 16) nor COMFORT / ECO PRO; "sport" in every SPORT; always /
 *      never; M Drive's SPORT_PLUS; SPORT INDIVIDUAL -> SPORT+ -> SPORT INDIVIDUAL on the move: the ball and the music /
 *      trip words swap in one tick each, no rebuild, the log names the variant (D1-D3); the demo's SPORT shows the ball
 *      while the car is in SPORT INDIVIDUAL, the car's mode back after it (D4); modesSeen / sportIndSeen from the car
 *      (also while the demo plays), one "sig modes seen" line per new mode from the cluster's engine only (D5); {{mode}},
 *      {{modeS}}, modeText, driveModeLabel (D6); every character a {{mode}} / {{modeS}} widget of any layout can show is
 *      in its font, no folding (D7); SPORT INDIVIDUAL's own theme (c_inSportInd: its theme, "same" SPORT's, SPORT+
 *      SPORT's; the HUD has none; the BMW warnings demo judges by the car's variant) (D8); its value one of SPORT's
 *      choices, else «Как в SPORT» (D8b: its own app.json options are only "same"); gBallState().modeTheme, the theme for
 *      the car's mode now (SPORT INDIVIDUAL's own, the car's while the demo plays) for the page's note (D8c); a calibration
 *      layout dropped at 5 km/h, still dropped at the stop, back when picked again parked, never shown when picked on the
 *      move (D9).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const KIT = path.join(ROOT, 'kit', 'runtime');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const realResolve = Module._resolveFilename;
let refuseGBall = false;           // C13: require('./g_ball') from hud.js throws
Module._resolveFilename = function (req, parent, isMain, opts) {
    if (refuseGBall && req === './g_ball' && parent && parent.filename && path.basename(parent.filename) === 'hud.js') throw new Error('g_ball.js refused (C13)');
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
// a data folder shared/panel (shared/hud) is apps/cat_clusters/panel (hud), as the build lays it out: the fonts
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) passed++; else failed++;
    console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond && !VERBOSE ? '' : why ? ': ' + why : ''));
    return cond;
}
const J = (x) => JSON.stringify(x);

/* ---------------- A. shared/g_ball.js on a virtual clock ---------------- */
const GB = require(path.join(SHARED, 'g_ball.js'));
/** Readings every step ms (50) through segments [ms, lat, kmh (60)]: the corners that counted, and the detector. */
function run(segs, step) {
    const c = new GB.Corners(), out = [];
    let t = 1000;
    segs.forEach((s) => {
        const end = t + s[0];
        for (; t < end; t += step || 50) { const r = c.feed(s[1], s[2] === undefined ? 60 : s[2], t); if (r) out.push(Object.assign({}, r)); }
    });
    return { out, c };
}
(function partA() {
    let r = run([[500, 0], [2000, 0.5], [1000, 0]]);
    ok(r.out.length === 1 && J(r.out[0]) === J({ peak: 0.5, ms: 2000, side: 'left', n: 1 }), 'A1 0,5 g for 2 s: one corner {0.5, 2000 ms, left, 1}', J(r.out));
    const a = run([[500, 0], [1450, 0.5], [1000, 0]]), b = run([[500, 0], [1500, 0.5], [1000, 0]]), c = run([[500, 0], [1550, -0.5], [1000, 0]]);
    ok(!a.out.length && !b.out.length && c.out.length === 1 && c.out[0].side === 'right' && c.out[0].ms === 1550,
        'A2 1,45 s: none; exactly 1,5 s: none (more than 1,5 s counts); 1,55 s at -0,5 g: one, right', J([a.out, b.out, c.out]));
    const d = run([[500, 0], [3000, 0.3], [1000, 0]]), e = run([[500, 0], [3000, 0.31], [1000, 0]]), e2 = run([[500, 0], [3000, -0.3], [1000, 0]]);
    ok(!d.out.length && !e2.out.length && e.out.length === 1 && e.out[0].peak === 0.31, 'A3 exactly 0,30 g for 3 s (either side): none (over 0,3 g counts); 0,31 g: one', J([d.out, e.out, e2.out]));
    const f = run([[500, 0], [1000, 0.6], [200, 0.1], [1000, 0.7], [1000, 0]]), g = run([[500, 0], [1000, 0.6], [300, 0.1], [1000, 0.7], [1000, 0]]);
    ok(f.out.length === 1 && f.out[0].ms === 2200 && f.out[0].peak === 0.7 && !g.out.length,
        'A4 a 200 ms dip inside: one corner of 2200 ms, the larger peak; a 300 ms dip: two halves of 1 s, none', J([f.out, g.out]));
    // the dip's low readings at +0 .. +250 ms (a segment of 300 ms): 250 ms reached, the corner ends where the dip began
    const h = run([[500, 0], [2000, 0.5], [300, 0.1], [2000, 0.5], [1000, 0]]);
    ok(h.out.length === 2 && h.out[0].ms === 2000 && h.out[1].ms === 2000, 'A5 a dip that reaches exactly 250 ms ends the corner at its start: two corners of 2000 ms', J(h.out));
    const s = run([[500, 0], [2000, 0.6], [2000, -0.8], [1000, 0]]);
    ok(s.out.length === 2 && s.out[0].side === 'left' && s.out[0].peak === 0.6 && s.out[1].side === 'right' && s.out[1].peak === 0.8,
        'A6 an S-bend (+0,6 g 2 s, then -0,8 g 2 s, no dip): two corners, left then right, peaks 0,6 / 0,8', J(s.out));
    const p0 = run([[500, 0, 0], [10000, 0.35, 0], [1000, 0, 0]]), p9 = run([[500, 0, 9.9], [10000, 0.35, 9.9], [1000, 0, 9.9]]);
    const slow = run([[500, 0], [2000, 0.5], [500, 0.5, 5], [1000, 0]]);
    ok(!p0.out.length && !p9.out.length && slow.out.length === 1 && slow.out[0].ms === 2000,
        'A7 0,35 g for 10 s at 0 km/h (parked on a slope) and at 9,9 km/h: none; under 10 km/h after 2 s: one corner of 2000 ms', J([p0.out, p9.out, slow.out]));
    let thrown = null;
    const hole = [], back = [];
    try {
        let k = new GB.Corners(), t = 0;
        for (; t < 1000; t += 50) { const x = k.feed(0.5, 60, t); if (x) hole.push(x); }
        t += 1200;
        for (const end = t + 1000; t < end; t += 50) { const x = k.feed(0.5, 60, t); if (x) hole.push(x); }
        for (const end = t + 1000; t < end; t += 50) { const x = k.feed(0, 60, t); if (x) hole.push(x); }
        k = new GB.Corners();
        for (t = 0; t < 1000; t += 50) { const x = k.feed(0.5, 60, t); if (x) back.push(x); }
        for (t = 500; t < 1600; t += 50) { const x = k.feed(0.5, 60, t); if (x) back.push(x); }
        for (t = 1600; t < 2600; t += 50) { const x = k.feed(0, 60, t); if (x) back.push(x); }
        k = new GB.Corners();
        [null, undefined, NaN, Infinity, 'x', {}, [], true].forEach((v, i) => { k.feed(v, 60, i * 50); k.feed(0.5, v, 500 + i * 50); k.feed(0.5, 60, v); });
        if (k.last !== null || k.n !== 0) thrown = 'junk counted ' + J(k.last);
    } catch (err) { thrown = err && err.stack || String(err); }
    ok(!thrown && !hole.length && !back.length, 'A8 a 1,2 s hole: dropped; the clock going back: dropped; junk (null, NaN, a string, an object; as lat, km/h or time): nothing, no throw',
        thrown || J([hole, back]));
    r = run([[500, 0], [2000, 0.5], [1000, 0]]);
    const saved = r.c.save();
    r.c.reset();
    const cleared = r.c.last === null && r.c.n === 0;
    r.c.load(saved);
    const loaded = !!r.c.last && r.c.last.peak === 0.5 && r.c.n === 1;
    r.c.load(null);
    ok(cleared && loaded && r.c.last === null && r.c.n === 0, 'A9 reset(): no last corner; save() / load(): the corner back; load(null): none');
    // A10 the box's lines (O-6: this drive's peaks, as the page names them), widths in ru_artist / ru_title
    const k1 = run([[500, 0], [2000, 0.5], [1000, 0]]).c, none = new GB.Corners();
    const words = [
        [GB.word('lat', { left: 0.42, right: 0.92 }), 'Пик вбок 0,92 g'], [GB.word('lat', { left: 0.7, right: 0.1 }), 'Пик вбок 0,70 g'],
        [GB.word('acc', { accel: 0.62 }), 'Пик разгона 0,62 g'], [GB.word('brk', { brake: 0.86 }), 'Пик торможения 0,86 g'],
        [GB.word('corner', null, k1), '0,50 g'], [GB.word('lat', { left: 0.04, right: 0 }), 'Пик вбок —'], [GB.word('acc', {}), 'Пик разгона —'],
        [GB.word('brk', null), 'Пик торможения —'], [GB.word('corner', {}, none), '—'], [GB.word('corner'), '—'], [GB.word('x', {}), ''], [GB.word('toString', {}), ''],
    ];
    const bad = words.filter((x) => x[0] !== x[1]);
    ok(!bad.length, 'A10 word(): «Пик вбок 0,92 g», «Пик разгона 0,62 g», «Пик торможения 0,86 g», «0,50 g»; «—» under 0,05 g, for none and before the first corner; \'\' for an unknown key',
        J(bad));
    const PT = require(path.join(SHARED, 'hud_text.js')).of('panel');
    const widest = Math.ceil(PT.measure('Пик торможения 2,00 g', 'ru_artist', 0)), big = Math.ceil(PT.measure('2,00 g', 'ru_title', 0));
    ok(widest <= 292 && big <= 292, 'A10 «Пик торможения 2,00 g» in ru_artist (' + widest + ' px) and «2,00 g» in ru_title (' + big + ' px) fit the 292 px rows');
    // A11 the drive demo's script, frames every 50 ms, the engine's 150 ms mean, as hud.js feeds it
    const Demo = require(path.join(SHARED, 'demo_script.js'));
    let got = [];
    try {
        const src = fs.readFileSync(path.join(SHARED, 'demo_script.js'), 'utf8');
        const sb = { module: { exports: {} }, require: (m) => require(m.charAt(0) === '.' ? path.join(SHARED, m) : m), console };
        sb.exports = sb.module.exports;
        require('vm').runInNewContext(src + '\nmodule.exports.__plan = plan; module.exports.__frameAt = frameAt;', sb);
        const P = sb.module.exports.__plan(7000, 6700), k = new GB.Corners(), buf = [];
        for (let ms = 3300; ms <= 60000; ms += 50) {
            const fr = sb.module.exports.__frameAt(ms, P, 130);
            buf.push([ms, fr.gLat]);
            while (buf.length && ms - buf[0][0] > 150) buf.shift();
            const x = k.feed(buf.reduce((s1, b1) => s1 + b1[1], 0) / buf.length, fr.speed, ms);
            if (x) got.push({ at: ms, peak: Math.round(x.peak * 100) / 100, ms: x.ms });
        }
    } catch (err) { got = [String(err && err.stack || err)]; }
    ok(typeof Demo === 'function' && got.length === 4 && got.every((x) => x.peak === 0.92 && x.ms >= 1650 && x.ms <= 1800) && got[3].at < 30000,
        'A11 the drive demo replayed: four corners of 0,92 g, 1,65-1,8 s each, the last before the switch to SPORT at 30 s', J(got));
})();

/* ---------------- B. the generated Track ---------------- */
const HudApp = require(path.join(SHARED, 'hud.js'));
const hudFit = require(path.join(SHARED, 'hud_fit.js'));
const TRACK = path.join(APP, 'panel', 'layouts', 'track.json');
const L = JSON.parse(fs.readFileSync(TRACK, 'utf8'));
const W = (id) => L.widgets.find((w) => w.id === id);
const GIDS = ['gball', 'gb_head', 'gb_lat', 'gb_acc', 'gb_brk', 'gb_corner_l', 'gb_corner'];
const BOX = { x: 130, y: 414, w: 550, h: 242 };
const ON = { showWhen: 'gBall', toggle: '!gBall=never', conn: 1 };
const txt = (id, x, y, w, h, text, font, color, more) => Object.assign({ id, type: 'text', z: 5, x, y, w, h, text, font, color, align: 'left' }, more || {}, ON);
const WANT = [
    { id: 'gball', type: 'gmeter', class: 'content', z: 2, conn: 2, x: 150, y: 453, w: 200, h: 200, showWhen: ['gBall', '!alertUp'], toggle: '!gBall=never' },
    txt('gb_head', 146, 417, 300, 32, 'ПЕРЕГРУЗКИ', 'ru_artist', 'ink'),
    txt('gb_lat', 372, 456, 292, 35, '{{gBall:lat}}', 'ru_artist', 'dim', { rate: 500 }),
    txt('gb_acc', 372, 492, 292, 35, '{{gBall:acc}}', 'ru_artist', 'dim', { rate: 500 }),
    txt('gb_brk', 372, 528, 292, 35, '{{gBall:brk}}', 'ru_artist', 'dim', { rate: 500 }),
    txt('gb_corner_l', 372, 568, 292, 35, 'Последний поворот', 'ru_artist', 'dim'),
    txt('gb_corner', 372, 603, 292, 48, '{{gBall:corner}}', 'ru_title', 'fg'),
];
/** A widget's own keys sorted, to compare whatever order the generator writes them in. */
const norm = (w) => { const o = {}; Object.keys(w || {}).sort().forEach((k) => { o[k] = w[k]; }); return J(o); };
/** The layer plan as the engine makes it: the strip row on the connection that costs least (nav_check.js 6b). */
function best(ws) {
    let b = null;
    for (let ci = 0; ci < 4; ci++) {
        const list = ws.map((w) => (w.stripRow ? Object.assign({}, w, { conn: ci }) : w));
        const p = HudApp.planBudget(list, [1920, 720], L.packWaste);
        if (p.counts.some((k) => k > 8)) continue;
        if (!b || p.imageBytes < b.imageBytes) b = p;
    }
    return b;
}
(function partB() {
    const bad1 = WANT.filter((w) => norm(W(w.id)) !== norm(w)).map((w) => w.id + ' ' + J(W(w.id)));
    const order = L.widgets.map((w) => w.id), gi = order.indexOf('gball'), last = Math.max.apply(null, order.filter((id) => /^(np_|trip_)/.test(id)).map((id) => order.indexOf(id)));
    ok(!bad1.length && GIDS.every((id, i) => order[gi + i] === id) && gi > last && order[gi + 7] === 'gear_head',
        'B1 the seven G widgets exactly (gball gmeter 150,453 200x200 content z 2 conn 2 ["gBall","!alertUp"]; gb_* texts conn 1, ru_artist / ru_title), after the music and trip, before gear_head',
        bad1.join(' | ') || order.slice(gi - 1, gi + 9).join(' '));
    const np = L.widgets.filter((w) => /^np_/.test(w.id) && w.type === 'text'), tr = L.widgets.filter((w) => /^trip_/.test(w.id));
    const heads = ['FL', 'FR', 'RL', 'RR'].map((c) => [W('t' + c + '_head'), W('t' + c + '_t')]);
    ok(np.length === 5 && np.every((w) => J(w.showWhen) === J(['media', '!gBall'])) && tr.length === 7 && tr.every((w) => J(w.showWhen) === J(['!media', '!gBall'])) &&
        W('np_bar').showWhen === '!gBall' && heads.every((h) => h[0].w === 148 && h[0].x + h[0].w <= h[1].x),
        'B2 the music texts ["media","!gBall"], the trip texts ["!media","!gBall"], np_bar "!gBall"; the tyre heads 148 px, clear of their temperatures',
        J([np.map((w) => w.showWhen), tr.map((w) => w.showWhen), W('np_bar').showWhen, heads.map((h) => [h[0].x, h[0].w, h[1].x])]));
    const gt = GIDS.map(W), mt = np.concat(tr, [W('np_bar')]);
    const together = [];
    gt.forEach((g) => mt.forEach((m) => { if (!hudFit.apart(g, m)) together.push(g.id + '/' + m.id); }));
    const inBox = gt.every((w) => w.x >= BOX.x && w.y >= BOX.y && w.x + w.w <= BOX.x + BOX.w && w.y + w.h <= BOX.y + BOX.h);
    const hole = L.widgets.find((w) => w.holeWhen === 'mapUp').hole;
    const clear = gt.every((w) => w.x + w.w <= hole[0] || w.x >= hole[0] + hole[2] || w.y + w.h <= hole[1] || w.y >= hole[1] + hole[3]);
    ok(!together.length && inBox && clear, 'B3 every G widget apart from every music / trip text and np_bar (hud_fit.apart), inside the box 130,414 550x242, clear of the map window',
        together.slice(0, 6).join(' ') + ' inBox ' + inBox + ' clear ' + clear);
    const visible = require(path.join(SHARED, 'visible.js'));
    const hit = visible.checkItems(gt, 'panel').map((x) => x.id + ' ' + x.kind);
    ok(!hit.length, 'B4 no G widget under BMW\'s own lights (visible.checkItems: hood, belt)', hit.join(', '));
    const frame = L.widgets.find((w) => w.holeWhen === 'mapUp');
    const dim = { id: 'map_dim', type: 'fill', class: 'content', z: frame.z - 1, conn: HudApp.prototype._connOf(frame), x: hole[0], y: hole[1], w: hole[2], h: hole[3], color: [0, 0, 0, 0], mapDim: true };
    const plain = best(L.widgets), withDim = best([dim].concat(L.widgets));
    // the G words: one sheet of their own on connection 1 (gb_corner_l, clear of every music text, joins the tyres' and
    // music's sheet there: the planner packs a widget into its group's first sheet it does not overlap; never shown together)
    const gSheet = plain ? plain.plan.filter((e) => e.kind === 'sheet' && e.members.some((m) => /^gb_/.test(m.id))) : [];
    const own = gSheet.filter((e) => e.members.every((m) => /^gb_/.test(m.id))), shared = gSheet.filter((e) => e.members.some((m) => !/^gb_/.test(m.id)));
    const meter = plain ? plain.plan.filter((e) => e.kind === 'layer' && e.w && e.w.id === 'gball') : [];
    ok(!!plain && !!withDim && plain.counts.join(' + ') === '6 + 7 + 8 + 8' && withDim.counts.join(' + ') === '7 + 7 + 8 + 8' && plain.maxPx === 345600 && withDim.maxPx === 345600 &&
        plain.imageBytes <= 9.0 * 1048576 && withDim.imageBytes <= 9.0 * 1048576,
        'B5 the layer plan: 6 + 7 + 8 + 8, 7 + 7 + 8 + 8 with the map\'s dark layer, the first sheet limit (345 600 px), at most 9,0 MiB (' + (plain ? (plain.imageBytes / 1048576).toFixed(2) : '?') + ')',
        plain ? [plain.counts.join(' + '), withDim && withDim.counts.join(' + '), plain.maxPx, (plain.imageBytes / 1048576).toFixed(2)].join(' / ') : 'over budget');
    ok(gSheet.length === 2 && gSheet.every((e) => e.conn === 1) && own.length === 1 && J(own[0].members.map((m) => m.id)) === J(['gb_head', 'gb_lat', 'gb_acc', 'gb_brk', 'gb_corner']) &&
        shared.length === 1 && J(shared[0].members.filter((m) => /^gb_/.test(m.id)).map((m) => m.id)) === J(['gb_corner_l']) && shared[0].members.some((m) => m.id === 'np_title') &&
        meter.length === 1 && meter[0].conn === 2,
        'B5 the G words on connection 1: five in one sheet of their own, «Последний поворот» in the tyres\' and music\'s sheet (never shown with them); gball a layer of its own on connection 2',
        J(gSheet.map((e) => [e.conn, e.members.map((m) => m.id)])) + ' meter ' + J(meter.map((e) => e.conn)));
    const never = best(L.widgets.filter((w) => w.toggle !== '!gBall=never'));
    ok(!!never && never.counts.join(' + ') === '6 + 6 + 7 + 8' && L.widgets.filter((w) => w.toggle === '!gBall=never').length === 7,
        'B6 with "never" (the seven "!gBall=never" widgets not built): 6 + 6 + 7 + 8', never && never.counts.join(' + '));
    // B7 every character the box can show: the words, digits with a comma, g, the dash
    const lines = ['ПЕРЕГРУЗКИ', 'Последний поворот', 'Пик вбок —', 'Пик разгона —', 'Пик торможения —', 'Пик вбок 0123456789,g'];
    const font = (n) => PTF.loadFont(n).metrics.glyphs;
    const PTF = require(path.join(SHARED, 'hud_text.js')).of('panel');
    const miss = [];
    lines.forEach((s) => s.split('').forEach((ch) => { if (ch !== ' ' && !font('ru_artist')[ch]) miss.push('ru_artist ' + ch); }));
    '0123456789, g—'.split('').forEach((ch) => { if (ch !== ' ' && !font('ru_title')[ch]) miss.push('ru_title ' + ch); });
    ok(!miss.length, 'B7 every character of the box\'s lines is in ru_artist / ru_title (no folding)', miss.join(' '));
    const SB = require(path.join(ROOT, 'tools', 'shader_budget.js')), shaders = require(path.join(SHARED, 'shaders.js'));
    const lay = SB.layer(shaders.gmeter, 200, 200, 'panel');
    ok(!!lay && lay.level === 'ok', 'B8 the meter\'s shader at 200x200 on the panel: level ok', J(lay && { level: lay.level, reads: lay.reads, tokens: lay.tokens }));
    // B9 the generator, in this repository since 0.36.0 (design/make_track.py)
    const gen = path.join(ROOT, 'design', 'make_track.py');
    let py = null;
    try { py = fs.readFileSync(gen, 'utf8'); } catch (err) { py = null; }
    ok(py !== null && /TYRE_HEAD_W = 160 if STOCK else 148/.test(py) && /def gball_widgets\(\)/.test(py) && /'!gBall=never'/.test(py) &&
        /SHOW_MEDIA = 'media' if STOCK else \['media', '!gBall'\]/.test(py) && /c_gBall "sportplus"/.test(py) && /design\/make_track\.py/.test(L._about),
        'B9 design/make_track.py makes the same: TYRE_HEAD_W, gball_widgets(), "!gBall=never", SHOW_MEDIA, the "sportplus" rule; track.json\'s _about names it', py === null ? 'not found: ' + gen : 'a pattern missing');
    // B9b the generator run (python3 and git: on the Mac; node:8.16.2 has neither): the shipped track.json byte for byte
    const cp = require('child_process');
    let have = null;
    try { have = cp.spawnSync('python3', ['--version'], { encoding: 'utf8' }); } catch (err) { have = null; }
    if (!have || have.status !== 0) console.log('skip B9b design/make_track.py --check: no python3 here');
    else {
        const r = cp.spawnSync('python3', ['-I', gen, '--check'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
        const why = String(r.stdout || '') + String(r.stderr || '');
        if (r.status !== 0 && /git|upstream|fatal|CalledProcessError/.test(why) && !/differs:/.test(why)) console.log('skip B9b design/make_track.py --check: no upstream Track in git here (' + why.trim().split('\n').pop().slice(0, 120) + ')');
        else ok(r.status === 0 && /^same: /.test(why), 'B9b design/make_track.py --check: it makes apps/cat_clusters/panel/layouts/track.json byte for byte', why.trim().slice(0, 300));
    }
})();

/* ---------------- C. the real engine on Track ---------------- */
const APPJ = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
function fromMain(name) {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), at = src.indexOf('const ' + name + ' =');
    let j = src.indexOf('=', at) + 1;
    while (/\s/.test(src[j])) j++;
    const open = src[j], close = open === '{' ? '}' : ']';
    let depth = 0, k = j;
    for (; k < src.length; k++) {
        if (src[k] === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
        if (src[k] === open) depth++; else if (src[k] === close && --depth === 0) break;
    }
    return require('vm').runInNewContext('(' + src.slice(j, k + 1) + ')');
}
const ENG = fromMain('ENGINES'), SK = fromMain('SHARED');
const SettingsView = require(path.join(SHARED, 'settings_view.js'));
const crc = require(path.join(SHARED, 'cluster_render_client.js')), CR = crc.ClusterRender || crc;
CR.prototype._open = function () {
    if (this.closed || this.sock) return;
    this.sock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
    this.connected = true;
    setImmediate(() => this._event({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:480x240', host_layers: 1, text: 1, canvas: 1, values: 1 }));
};
CR.prototype._write = function () {};
class Store {
    constructor(schema, values) { this.byKey = new Map(); schema.forEach((s) => { if (!this.byKey.has(s.key)) this.byKey.set(s.key, s); }); this.values = {}; schema.forEach((s) => { this.values[s.key] = s.default; }); Object.assign(this.values, values || {}); this.l = []; }
    get(k) { return this.values[k]; }
    set(k, v) { this.values[k] = v; this.l.forEach((fn) => fn(k, v)); }
    onChange(fn) { this.l.push(fn); }
    item(k) { return this.byKey.get(k); }
    display(k) { return String(this.values[k]); }
}
const settle = () => new Promise((res) => setImmediate(() => setImmediate(() => setImmediate(res))));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'gballchk-'));
const REAL_NOW = Date.now;
let T = 5e6;                       // the virtual clock (Date.now and the drive's monotonic ms)
const made = [];
/**
 * An engine on Track (the cluster's, or with hud: true the HUD's on Daily) over app.json's settings and main.js's lists;
 * the car's speed, motion and g are the test's: E.kmh, E.g = { gLat, gLong } (the car's own last reading), samples by E.feed().
 */
async function engine(values, o) {
    o = o || {};
    const App = o.App || HudApp, hud = !!o.hud, eng = hud ? ENG.hud : ENG.cluster;
    const store = new Store(APPJ.settings, Object.assign(hud ? { h_hudLayout: 'daily', h_on: true, h_byMode: false } :
        { c_hudLayout: 'track', c_on: true, c_byMode: false, c_mapInTheme: true, c_mapNight: 100 }, { demo: 'off' }, values));
    const settings = new SettingsView(store, { prefix: eng.prefix, own: eng.own, shared: SK });
    const all = APPJ.config || {}, config = {};
    Object.keys(all).forEach((k) => { if (!ENG[k]) config[k] = all[k]; });
    Object.assign(config, all[hud ? 'hud' : 'cluster']);
    const handlers = {};               // 0.36.0 (D): the car's own handlers, to feed FES / M Drive values through them
    const signals = { watch: (iface, inst, hs) => { handlers[iface] = Object.assign(handlers[iface] || {}, hs || {}); return Promise.resolve({ available: false, proxy: null, error: null, shutdown: () => Promise.resolve() }); },
        proxy: () => Promise.reject(new Error('none')),
        call: () => Promise.reject(new Error('none')), set: () => Promise.reject(new Error('none')), on: () => Promise.resolve(), onAvailable: () => Promise.resolve(), hasNative: () => false };
    const lines = [];
    const h = new App({ log: { info: (s) => lines.push(s), warn: (s) => lines.push('W ' + s), error: (s) => lines.push('E ' + s), debug() {} }, settings, signals,
        spec: Object.assign({}, APPJ, { id: hud ? 'cat_clusters_hud' : 'cat_clusters', config }), dataDir: fs.mkdtempSync(path.join(TMP, 'd')), clock: null });
    const E = { h, store, lines, kmh: 0, g: { gLat: null, gLong: null }, calls: [], rebuilds: 0, handlers };
    E.fes = (raw) => handlers['de.bmw.infotainment.drivingexcitement.FES'].statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: raw });
    E.mdrive = (n) => handlers['de.bmw.infotainment.misc.MDrive'].controlDisplayMSystems({ controlDisplayEngineMode: n });
    const data0 = h.car.data.bind(h.car);
    h.car.data = () => Object.assign({}, data0(), { gLat: E.g.gLat, gLong: E.g.gLong });
    h._speedKmh = () => E.kmh;
    h._moving = () => E.kmh >= 3;
    h.drive.mono = () => T;
    const at = h._clientAt.bind(h);
    h._clientAt = (i) => { const c = at(i); h.clients.forEach((x) => { if (!x.sock) { x.closed = false; x._open(); } }); return c; };
    h.client.closed = false; h.client._open();
    const want = hud ? 'daily' : 'track';
    for (let i = 0; i < 20 && h.activeName !== want; i++) await settle();
    await settle();
    const rb = h._rebuildInner.bind(h);
    h._rebuildInner = function () { E.rebuilds++; return rb.apply(null, arguments); };
    E.wrap = () => {
        h.clients.forEach((c) => {
            if (c.__wrapped) return;
            c.__wrapped = true;
            ['image', 'effect', 'drop', 'set', 'uniform', 'pixels'].forEach((m) => {
                const f = c[m];
                c[m] = function () { E.calls.push({ c, m, a: Array.prototype.slice.call(arguments) }); return f.apply(c, arguments); };
            });
        });
    };
    E.wrap();
    E.x = (id) => h.widgets.get(id);
    E.feed = (lat, long) => { h._gSample({ gLat: lat, gLong: long === undefined ? 0 : long }, T); };
    /** n ticks 50 ms apart (a sample of g before each when lat is given). */
    E.tick = (n, lat, long) => { for (let i = 0; i < (n || 1); i++) { T += 50; if (lat !== undefined && lat !== null) E.feed(lat, long); h._tick(); } };
    /** The calls to widget id's own layer since mark (method m, or all). */
    E.to = (id, m, from) => { const x = E.x(id); return x ? E.calls.slice(from || 0).filter((k) => k.c === x.c && k.a[0] === x.ref && (!m || k.m === m)) : []; };
    E.mark = () => E.calls.length;
    E.counts = () => { const per = {}; h._layerRefs().forEach((r) => { per[r.ci] = (per[r.ci] || 0) + 1; }); return [0, 1, 2, 3].map((i) => per[i] || 0).join(' + '); };
    E.errors = () => lines.filter((l) => /^E /.test(l));
    made.push(E);
    return E;
}
/** The texts' state now: { id: [shown text, painted at] } (x.last is "<text>|<role>..."). */
function texts(E, ids) { const o = {}; ids.forEach((id) => { const x = E.x(id); o[id] = x ? [String(x.last === null || x.last === undefined ? '' : x.last).split('|')[0], x.lastPaint] : null; }); return o; }
const G_TEXTS = GIDS.slice(1);
const MUSIC = () => L.widgets.filter((w) => /^(np_|trip_)/.test(w.id) && w.type === 'text').map((w) => w.id);
/** The music / trip texts that show words now (ids). */
const shownWords = (E) => { const t = texts(E, MUSIC()); return Object.keys(t).filter((k) => t[k] && t[k][0] !== ''); };

async function partC() {
    Date.now = () => T;
    // C1 COMFORT with "in SPORT" (the default): the ball built hidden, its words empty, the music / trip drawn
    let E = await engine({});
    let h = E.h;
    E.tick(10, 0.1);
    const gx = E.x('gball'), made0 = E.calls.length;
    const tx1 = texts(E, G_TEXTS), mus = texts(E, MUSIC());
    const tripShown = MUSIC().filter((id) => /^trip_/.test(id) && mus[id] && mus[id][0] !== '');
    ok(h.setting('gBall') === 'sportplus' && !!gx && !gx.sheet && gx.vis === false && h._gBallOn() === false && G_TEXTS.every((id) => tx1[id] && tx1[id][0] === '') && tripShown.length >= 4,
        'C1 COMFORT, «SPORT и SPORT+» (0.36.0 default): gball built, hidden from its creation; the G words empty; THIS TRIP drawn', J([gx && gx.vis, tx1, tripShown]));
    // C2 SPORT: one set(visible) for the ball, its words and the emptied music / trip words in the same tick, nothing rebuilt
    const sheetOf = (id) => { const x = E.x(id); return x && x.sheet ? x.sheet : null; }, hero = sheetOf('speed_hero');
    let m = E.mark(), rb = E.rebuilds;
    h._driveMode('sport', null, 1);
    E.tick(1, 0.1);
    let now = T;
    let calls = E.calls.slice(m);
    const vis = E.to('gball', 'set', m), bar = E.to('np_bar', 'set', m);
    const tx2 = texts(E, G_TEXTS), mu2 = texts(E, MUSIC());
    const wrongG = G_TEXTS.filter((id) => !tx2[id] || tx2[id][0] === '' || tx2[id][1] !== now);
    const wrongM = MUSIC().filter((id) => !mu2[id] || mu2[id][0] !== '' || (tripShown.indexOf(id) >= 0 && mu2[id][1] !== now));
    // (the meter's own 48-sector envelope texture goes whole when it shows again: not a sheet)
    const whole = (k) => k.m === 'pixels' && k.a[1] === null && k.a[0] !== gx.gEnv;
    const heavy = calls.filter((k) => ['image', 'effect', 'drop'].indexOf(k.m) >= 0 || whole(k) || (k.m === 'pixels' && hero && k.c === hero.c && k.a[0] === hero.ref));
    ok(vis.length === 1 && vis[0].a[1].visible === true && bar.length === 1 && bar[0].a[1].visible === false && !wrongG.length && !wrongM.length && E.rebuilds === rb && !heavy.length,
        'C2 SPORT: one set(gball, visible) and np_bar hidden, the six G words and the emptied music / trip words in the same tick; no rebuild, no layer made or dropped, no whole-sheet write, nothing to the speed\'s sheet',
        J({ vis: vis.map((k) => k.a[1]), bar: bar.map((k) => k.a[1]), wrongG, wrongM, rebuilds: E.rebuilds - rb, heavy: heavy.map((k) => k.m) }));
    ok(tx2.gb_head[0] === 'ПЕРЕГРУЗКИ' && tx2.gb_lat[0] === 'Пик вбок 0,10 g' && tx2.gb_corner_l[0] === 'Последний поворот' && tx2.gb_corner[0] === '—' && tx2.gb_brk[0] === 'Пик торможения —',
        'C2 the box\'s words: ПЕРЕГРУЗКИ, «Пик вбок 0,10 g» (this drive\'s peak), «Пик торможения —», «Последний поворот» / «—»', J(tx2));
    // C3 back to COMFORT: the mirror
    E.tick(5, 0.1);
    m = E.mark(); rb = E.rebuilds;
    h._driveMode('comfort', null, 0);
    E.tick(1, 0.1);
    now = T;
    calls = E.calls.slice(m);
    const vis3 = E.to('gball', 'set', m), bar3 = E.to('np_bar', 'set', m), tx3 = texts(E, G_TEXTS), mu3 = texts(E, MUSIC());
    const back3 = tripShown.filter((id) => !mu3[id] || mu3[id][0] === '' || mu3[id][1] !== now), left3 = G_TEXTS.filter((id) => tx3[id][0] !== '' || tx3[id][1] !== now);
    ok(vis3.length === 1 && vis3[0].a[1].visible === false && bar3.length === 1 && bar3[0].a[1].visible === true && !back3.length && !left3.length && E.rebuilds === rb &&
        !calls.some((k) => ['image', 'effect', 'drop'].indexOf(k.m) >= 0 || whole(k)),
        'C3 back to COMFORT: the mirror (the ball hidden, np_bar and THIS TRIP back, the G words emptied, in one tick, no rebuild)', J({ vis3: vis3.map((k) => k.a[1]), back3, left3 }));
    // C4 hidden: ten ticks of moving g send the ball nothing; shown again: its dot once
    m = E.mark();
    for (let i = 0; i < 10; i++) E.tick(1, 0.05 * i, -0.03 * i);
    const hid = E.to('gball', 'uniform', m).length + E.to('gball', 'pixels', m).length;
    m = E.mark();
    h._driveMode('sport', null, 1);
    E.tick(1, 0.2, 0.1);
    const dots = E.to('gball', 'uniform', m).filter((k) => k.a[1] === 'u_dot').length, trs = E.to('gball', 'uniform', m).filter((k) => k.a[1] === 'u_trail').length;
    ok(hid === 0 && dots === 1 && trs === 1, 'C4 the hidden ball: 10 ticks of moving g, nothing sent to it; shown: one u_dot and one u_trail', J({ hidden: hid, dots, trs }));
    // C6 a BMW warning (the box over the ball): hidden; gone: back at the next tick
    let note = { red: false, kind: 'own', head: 'TEST', title: 'TEST', sub: '' };
    const own0 = h.alerts.own;
    h.alerts.own = () => note;
    m = E.mark(); rb = E.rebuilds;
    E.tick(1, 0.1);
    const up = E.to('gball', 'set', m).map((k) => k.a[1].visible);
    note = null;
    E.tick(1, 0.1);
    const down = E.to('gball', 'set', m).map((k) => k.a[1].visible);
    h.alerts.own = own0;
    ok(J(up) === J([false]) && J(down) === J([false, true]) && E.rebuilds === rb, 'C6 a BMW / own note in the box: the ball hidden ("!alertUp"); gone: shown at the next tick, no rebuild', J([up, down]));
    // C7 a corner: 2 s of 0,6 g at 60 km/h, then 0,1 g: «0,60 g» and one log line; a drive start (resetG): «—»
    E.kmh = 60;
    E.tick(10, 0.1);
    E.tick(40, 0.6);
    E.tick(10, 0.1);
    const lines7 = E.lines.filter((l) => /^G-ball corner /.test(l));
    const word = (tok) => h._resolve('{{gBall:' + tok + '}}');
    const c7 = [word('corner'), word('lat'), lines7.slice()];
    h.resetG();
    const r7 = [word('corner'), word('lat')];
    ok(c7[0] === '0,60 g' && /^Пик вбок 0,6\d g$/.test(c7[1]) && lines7.length === 1 && /^G-ball corner 0\.60 g, 2\.\d s, left \(1 this drive\)$/.test(lines7[0]) &&
        r7[0] === '—' && r7[1] === 'Пик вбок —', 'C7 a corner of 2 s at 0,6 g: «0,60 g» and one log line «G-ball corner 0.60 g, 2.x s, left (1 this drive)»; resetG(): «—», «Пик вбок —»', J([c7, r7]));
    // C7b the samples stop (the car's own reading still says 0,6 g): never a corner from the held reading
    E.tick(10, 0.1);
    const n7 = h.gCorners.n;
    E.g = { gLat: 0.6, gLong: 0 };
    E.tick(20, 0.6);
    E.tick(60);                    // 3 s without a sample; the car's data holds 0,6 g
    E.tick(20, 0.1);
    E.g = { gLat: null, gLong: null };
    ok(h.gCorners.n === n7 && word('corner') === '—', 'C7b the samples stop (the car\'s last reading held at 0,6 g for 3 s): no corner counted', J([h.gCorners.n, n7, word('corner')]));
    // C8 the demo keeps the drive's corners: begin with «0,60 g», a demo corner of 0,92 g, end: «0,60 g»; driveModeSeen stays false
    const E8 = await engine({});
    const h8 = E8.h;
    E8.kmh = 60;
    E8.tick(10, 0.1); E8.tick(40, 0.6); E8.tick(10, 0.1);
    const w8 = () => h8._resolve('{{gBall:corner}}');
    const before = w8();
    const hk = h8._demoHooks();
    hk.begin();
    hk.drive('sport');
    const seenIn = h8.driveModeSeen;
    E8.tick(40, 0.92); E8.tick(10, 0.1);
    const during = w8();
    hk.drive(null);
    hk.end();
    ok(before === '0,60 g' && during === '0,92 g' && w8() === '0,60 g' && seenIn === false && h8.driveModeSeen === false,
        'C8 the drive demo puts the drive\'s corners aside and back («0,60 g», the demo\'s 0,92 g, «0,60 g»); its SPORT never sets driveModeSeen', J([before, during, w8(), seenIn, h8.driveModeSeen]));
    // C9 driveModeSeen from the car; gBallState() for the page
    const s0 = h8.gBallState();
    h8.driveRaw = 'X9';
    const s1 = h8.gBallState();
    h8.driveRaw = null;
    h8._driveMode('sport', null, 1);
    const s2 = h8.gBallState();
    h8._driveMode('comfort', null, 0);
    const s3 = h8.gBallState();
    E8.store.set('c_byMode', true); E8.store.set('c_inSport', 'm');
    await settle();
    const s4 = h8.gBallState();
    E8.store.set('c_inSport', 'track'); E8.store.set('c_byMode', false);
    await settle();
    ok(s0.seen === false && s0.set === 'sportplus' && s0.on === false && s0.raw === null && s0.theme === 'track' && s0.sportTheme === 'track' && s1.raw === 'X9' && s1.seen === false &&
        s2.seen === true && s2.mode === 'sport' && s2.on === true && s3.mode === 'comfort' && s3.on === false && s4.sportTheme === 'm',
        'C9 gBallState(): unseen; an unknown raw mode; SPORT from the car (seen, on); COMFORT; «Темы по режимам» with M in SPORT', J([s0, s1, s2, s3, s4]));
    // C8b the drive demo with «Темы по режимам» (Track in COMFORT and in SPORT; the car has said no mode): music / trip in its
    // COMFORT part, the ball in its SPORT part (the demo's mode, not the car's) in one tick; the show over: the trip back
    const D = await engine({ c_byMode: true, c_inComfort: 'track', c_inSport: 'track' });
    const hd = D.h, hkd = hd._demoHooks();
    D.tick(3, 0.1);
    const modesD = hd._demoModes(), rbd = D.rebuilds;
    hkd.begin();
    hkd.drive('comfort');
    D.tick(2, 0.1);
    const tripD0 = shownWords(D), visD0 = D.x('gball').vis;
    let md = D.mark();
    hkd.drive('sport');
    D.tick(1, 0.1);
    const setD1 = D.to('gball', 'set', md).map((k) => k.a[1].visible), barD1 = D.to('np_bar', 'set', md).map((k) => k.a[1].visible), tripD1 = shownWords(D);
    const gD1 = texts(D, ['gb_corner_l']).gb_corner_l[0];
    md = D.mark();
    hkd.end();
    hkd.drive(null);
    D.tick(1, 0.1);
    const setD2 = D.to('gball', 'set', md).map((k) => k.a[1].visible), tripD2 = shownWords(D);
    ok(J(modesD) === J(['comfort', 'sport']) && tripD0.length >= 4 && visD0 === false && J(setD1) === J([true]) && J(barD1) === J([false]) && !tripD1.length &&
        gD1 === 'Последний поворот' && J(setD2) === J([false]) && J(tripD2) === J(tripD0) && D.rebuilds === rbd && hd.driveModeSeen === false,
        'C8b the drive demo with «Темы по режимам» (Track in COMFORT and SPORT): its COMFORT part music / trip; its SPORT part one set(gball, visible), np_bar hidden and the music / trip words empty in one tick; the show over: the ball hidden, the trip back; no rebuild',
        J({ modesD, tripD0, visD0, setD1, barD1, tripD1, gD1, setD2, tripD2, rebuilds: D.rebuilds - rbd, seen: hd.driveModeSeen }));
    // C9b the car says COMFORT while the demo plays its SPORT: driveModeSeen at once (before the demo keeps the mode aside),
    // the page's mode the car's, the ball the demo's; the show over: COMFORT, still seen, no ball
    const S9 = await engine({});
    const h9 = S9.h, hk9 = h9._demoHooks();
    S9.tick(2, 0.1);
    hk9.begin();
    hk9.drive('sport');
    h9._driveMode('comfort', null, 0);
    const st9 = h9.gBallState(), in9 = [h9.driveModeSeen, st9.seen, st9.mode, h9._gBallOn(), h9.driveMode];
    hk9.end();
    hk9.drive(null);
    const st9b = h9.gBallState(), out9 = [h9.driveModeSeen, st9b.seen, st9b.mode, h9.driveMode, h9._gBallOn()];
    ok(J(in9) === J([true, true, 'comfort', true, 'sport']) && J(out9) === J([true, true, 'comfort', 'comfort', false]),
        'C9b COMFORT from the car while the demo plays SPORT: driveModeSeen at once, gBallState() mode «comfort», the ball the demo\'s; the show over: COMFORT, still seen, no ball',
        J([in9, out9]));
    // C5 "always" in COMFORT: shown; "never": the seven not built, 6 + 6 + 7 + 8
    const A = await engine({ c_gBall: 'always' });
    A.tick(3, 0.1);
    const N = await engine({ c_gBall: 'never' });
    N.tick(3, 0.1);
    ok(A.h._gBallOn() === true && A.x('gball').vis === true && texts(A, ['gb_head']).gb_head[0] === 'ПЕРЕГРУЗКИ' && GIDS.every((id) => !N.h.widgets.has(id)) && N.counts() === '6 + 6 + 7 + 8',
        'C5 «всегда» in COMFORT: the ball shown; «никогда»: no gball / gb_* built, 6 + 6 + 7 + 8', J([A.x('gball') && A.x('gball').vis, N.counts(), GIDS.filter((id) => N.h.widgets.has(id))]));
    // C6 (0.33 cameras) a camera note with "BMW warnings inside the theme" off, in SPORT at 50 km/h: the box covers the ball,
    // the ball sends nothing under it; the note gone, the ball back at the next tick without a rebuild
    const K = await engine({ c_bmwAlerts: false });
    const hk6 = K.h;
    K.kmh = 50;
    hk6._driveMode('sport', null, 1);
    K.tick(5, 0.1);
    let cam = { kind: 'cam', code: 'n', red: false, head: 'CAMERA', title: '300 M', sub: 'LIMIT 60', sign: 60, bar: 0.7 };
    hk6.cams = { note: () => cam, mapHead: () => null };
    m = K.mark(); rb = K.rebuilds;
    K.tick(1, 0.1);
    const camSet = K.to('gball', 'set', m).map((k) => k.a[1].visible), amber = K.to('alert_amber', 'set', m).map((k) => k.a[1].visible);
    const m2 = K.mark();
    for (let i = 0; i < 10; i++) K.tick(1, 0.05 * i, 0.02 * i);
    const under = K.to('gball', 'uniform', m2).length;
    cam = null;
    const m3 = K.mark();
    K.tick(1, 0.1);
    const backSet = K.to('gball', 'set', m3).map((k) => k.a[1].visible), heavy6 = K.calls.slice(m).filter((k) => ['image', 'effect', 'drop'].indexOf(k.m) >= 0);
    ok(hk6.alerts.enabled() === false && J(camSet) === J([false]) && J(amber) === J([true]) && under === 0 && J(backSet) === J([true]) && K.rebuilds === rb && !heavy6.length,
        'C6 a speed camera in the box (BMW warnings off, SPORT, 50 km/h): the ball hidden and alert_amber shown in one tick; 10 ticks: nothing sent to the ball; the camera gone: the ball back at the next tick, no rebuild, no layer made or dropped',
        J({ camSet, amber, under, backSet, rebuilds: K.rebuilds - rb, heavy: heavy6.map((k) => k.m) }));
    // C10 the HUD's engine: no ball, no corners, no words, whatever its drive mode
    const H = await engine({}, { hud: true });
    H.h._driveMode('sport', null, 1);
    H.tick(2, 0.1);
    ok(H.h.target === 'hud' && ENG.hud.own.indexOf('gBall') < 0 && ENG.cluster.own.indexOf('gBall') >= 0 && H.h.setting('gBall') === undefined &&
        H.h._shownNow({ showWhen: 'gBall' }) === false && H.h._shownNow({ showWhen: '!gBall' }) === true &&
        H.h.gCorners === undefined && H.h._resolve('{{gBall:lat}}') === '' && H.h._resolve('{{gBall:corner}}') === '',
        'C10 the HUD engine (Daily, SPORT): "gBall" not among its keys (main.js), no such setting, _shownNow gBall false, no gCorners, {{gBall:lat}} and {{gBall:corner}} empty',
        J([H.h.target, ENG.hud.own.indexOf('gBall'), H.h.setting('gBall'), H.h.gCorners === undefined, H.h._resolve('{{gBall:lat}}')]));
    // C12 (K-3) c_gBall on the move: sport <-> always live; into "never" at the next stop; out of it at once when parked
    const R = await engine({});
    const hr = R.h;
    R.kmh = 50;
    R.tick(5, 0.1);
    m = R.mark(); rb = R.rebuilds;
    R.store.set('c_gBall', 'always');
    await settle();
    const live0 = R.calls.slice(m).filter((k) => ['image', 'effect', 'drop'].indexOf(k.m) >= 0).length, rbA = R.rebuilds - rb;
    R.tick(1, 0.1);
    const shownA = R.to('gball', 'set', m).map((k) => k.a[1].visible);
    m = R.mark(); rb = R.rebuilds;
    R.store.set('c_gBall', 'never');
    await settle();
    R.tick(1, 0.1);
    const hidN = R.to('gball', 'set', m).map((k) => k.a[1].visible), waits = R.lines.filter((l) => l === 'G-ball setting waits for a stop').length;
    const stillBuilt = hr.widgets.has('gball'), rbN = R.rebuilds - rb, atStop = hr.rebuildAtStop === true;
    R.kmh = 0;
    R.tick(1, 0.1);
    await settle();
    const rbStop = R.rebuilds - rb, goneN = GIDS.every((id) => !hr.widgets.has(id)), countsN = R.counts();
    R.wrap();
    rb = R.rebuilds;
    R.store.set('c_gBall', 'sport');
    await settle();
    const rbBack = R.rebuilds - rb, backN = GIDS.every((id) => hr.widgets.has(id));
    ok(live0 === 0 && rbA === 0 && J(shownA) === J([true]), 'C12 «в SPORT» -> «всегда» at 50 km/h: no rebuild, no layer made or dropped; the ball shown after one tick', J({ live0, rbA, shownA }));
    ok(rbN === 0 && stillBuilt && J(hidN) === J([false]) && atStop && waits === 1 && rbStop === 1 && goneN && countsN === '6 + 6 + 7 + 8',
        'C12 «всегда» -> «никогда» at 50 km/h: no rebuild, the ball hidden at the next tick, rebuildAtStop, «G-ball setting waits for a stop»; stopped: one rebuild, the seven not built, 6 + 6 + 7 + 8',
        J({ rbN, stillBuilt, hidN, atStop, waits, rbStop, goneN, countsN }));
    ok(rbBack === 1 && backN, 'C12 «никогда» -> «в SPORT» parked: one rebuild at once, the seven built again', J({ rbBack, backN }));
    // out of «никогда» at 50 km/h in SPORT: the ball is not built yet, so the box stays as before (THIS TRIP, np_bar) for as
    // long as the drive goes on; at the stop one rebuild, then the ball and its words, the trip gone
    const held = [];
    for (const to of ['always', 'sport']) {
        const V = await engine({ c_gBall: 'never' });
        const hv = V.h;
        V.kmh = 50;
        hv._driveMode('sport', null, 1);
        V.tick(5, 0.1);
        const trip0 = shownWords(V), mv = V.mark(), rbv = V.rebuilds;
        V.store.set('c_gBall', to);
        await settle();
        V.tick(1, 0.1);
        const trip1 = shownWords(V), on1 = hv._gBallOn(), wait1 = hv.rebuildAtStop === true, rb1 = V.rebuilds - rbv;
        V.tick(200, 0.1);                // 10 s more at 50 km/h
        const trip2 = shownWords(V), bar2 = V.to('np_bar', 'set', mv).map((k) => k.a[1].visible), rb2 = V.rebuilds - rbv;
        V.kmh = 0;
        V.tick(1, 0.1);
        await settle();
        V.wrap();
        V.tick(1, 0.1);
        const gv = V.x('gball'), nb = V.x('np_bar');
        const r = { to, trip0, trip1, on1, wait1, rb1, trip2, bar2, rb2, rbStop: V.rebuilds - rbv, built: GIDS.every((id) => hv.widgets.has(id)),
            ball: !!gv && gv.vis, bar: !!nb && nb.vis, trip3: shownWords(V), head: texts(V, ['gb_head']).gb_head };
        r.ok = r.trip0.length >= 4 && J(r.trip1) === J(r.trip0) && J(r.trip2) === J(r.trip0) && !r.bar2.length && r.on1 === false && r.wait1 && r.rb1 === 0 && r.rb2 === 0 &&
            r.rbStop === 1 && r.built && r.ball === true && r.bar === false && !r.trip3.length && !!r.head && r.head[0] === 'ПЕРЕГРУЗКИ';
        held.push(r);
    }
    ok(held.length === 2 && held.every((r) => r.ok),
        'C12 «никогда» -> «всегда» / «в SPORT» at 50 km/h in SPORT: THIS TRIP and np_bar stay (10 s on, no rebuild, rebuildAtStop); stopped: one rebuild, the ball and ПЕРЕГРУЗКИ shown, the trip and np_bar hidden',
        J(held.filter((r) => !r.ok)));
    // C11 the log: "G-ball shown (setting sport, drive mode sport)" once a change, no errors anywhere
    const shownLines = E.lines.filter((l) => /^G-ball (shown|hidden) /.test(l));
    const errs = made.reduce((a, x) => a.concat(x.errors()), []);
    ok(shownLines[0] === 'G-ball shown (setting sportplus, drive mode sport)' && shownLines[1] === 'G-ball hidden (setting sportplus, drive mode comfort)' && shownLines.length <= 20 && !errs.length,
        'C11 the log: «G-ball shown (setting sportplus, drive mode sport)» / «hidden (…comfort)» once a change; no error logged by any engine', J([shownLines.slice(0, 4), errs.slice(0, 3)]));
    // C13 shared/g_ball.js does not load: Track still builds with the ball's widgets, its words empty, no corners, ticks go
    let C13 = null, why = '';
    try {
        Object.keys(require.cache).forEach((k) => { if (/[\\/]shared[\\/](hud|g_ball)\.js$/.test(k)) delete require.cache[k]; });
        refuseGBall = true;
        const Fresh = require(path.join(SHARED, 'hud.js'));
        C13 = await engine({ c_gBall: 'always' }, { App: Fresh });
        C13.kmh = 60;
        C13.tick(10, 0.6);
        C13.tick(40, 0.6);
        C13.tick(10, 0.1);
    } catch (err) { why = String(err && err.stack || err).split('\n').slice(0, 3).join(' | '); }
    refuseGBall = false;
    const h13 = C13 && C13.h;
    ok(!!h13 && h13.activeName === 'track' && GIDS.every((id) => h13.widgets.has(id)) && h13.gCorners === undefined && h13._resolve('{{gBall:lat}}') === '' &&
        h13._resolve('{{gBall:corner}}') === '' && !C13.errors().length,
        'C13 shared/g_ball.js that does not load: hud.js loads, Track builds with gball and gb_*, {{gBall:*}} empty, no gCorners, 60 ticks, no error', why || J(h13 && [h13.activeName, h13.gCorners, C13.errors().slice(0, 2)]));
}

/* ---------------- D. 0.36.0: the drive modes ---------------- */
async function partD() {
    // D1 c_gBall by the car's own FES values (through the engine's handler), on Track at 50 km/h
    const table = [
        // raw, sportplus, sport, always, never
        [1, true, true, true, false], [2, true, true, true, false], ['SPORT_EXPERT', true, true, true, false], [3, false, true, true, false],
        ['SPORT_INDIVIDUAL', false, true, true, false], [16, false, true, true, false], [23, true, true, true, false], [28, true, true, true, false],
        [4, false, false, true, false], [6, false, false, true, false], [7, false, false, true, false], [10, false, false, true, false],
    ];
    const sets = ['sportplus', 'sport', 'always', 'never'], wrong = [];
    for (let k = 0; k < sets.length; k++) {
        const E = await engine({ c_gBall: sets[k] });
        E.kmh = 50;
        table.forEach((row) => {
            E.fes(4); E.tick(1, 0.1);
            E.fes(row[0]); E.tick(1, 0.1);
            const on = E.h._gBallOn(), shown = E.x('gball') ? E.x('gball').vis === true : false;
            if (on !== row[k + 1] || (sets[k] !== 'never' && shown !== row[k + 1])) wrong.push(sets[k] + ' ' + J(row[0]) + ' on ' + on + ' shown ' + shown);
        });
    }
    const M = await engine({});
    M.mdrive(3); M.tick(1, 0.1);
    const mPlus = [M.h.driveMode, M.h.driveVariant, M.h._gBallOn()];
    ok(!wrong.length && J(mPlus) === J(['sport', 'plus', true]),
        'D1 «SPORT и SPORT+» (the default): the ball in SPORT (1), SPORT+ (2, SPORT_EXPERT), a plug-in hybrid\'s Sport Plus (23), BOOST (28), M Drive\'s SPORT_PLUS; none in SPORT INDIVIDUAL (3, its name, 16), COMFORT, ECO PRO, ADAPTIVE; «любой SPORT» every SPORT; always; never',
        J(wrong.slice(0, 8)) + ' ' + J(mPlus));
    // D2 SPORT INDIVIDUAL -> SPORT+ -> SPORT INDIVIDUAL at 50 km/h: one set(gball) a step, the trip words back, no rebuild
    const E = await engine({ c_byMode: true, c_inComfort: 'track', c_inSport: 'track' });
    const h = E.h;
    E.kmh = 50;
    E.fes('SPORT_INDIVIDUAL'); E.tick(3, 0.1);
    const trip0 = shownWords(E), vis0 = E.x('gball') ? E.x('gball').vis : 'no gball', rb = E.rebuilds;
    let m = E.mark();
    E.fes('SPORT_EXPERT'); E.tick(1, 0.1);
    const up = E.to('gball', 'set', m).map((k) => k.a[1].visible), trip1 = shownWords(E);
    m = E.mark();
    E.fes(3); E.tick(1, 0.1);
    const down = E.to('gball', 'set', m).map((k) => k.a[1].visible), trip2 = shownWords(E);
    ok(vis0 === false && trip0.length >= 4 && J(up) === J([true]) && !trip1.length && J(down) === J([false]) && J(trip2) === J(trip0) && E.rebuilds === rb,
        'D2 SPORT INDIVIDUAL -> SPORT+ -> SPORT INDIVIDUAL at 50 km/h («Темы по режимам», Track in SPORT): the ball shown, then hidden, the trip words gone and back, each in one tick, no rebuild',
        J({ vis0, trip0: trip0.length, up, trip1, down, trip2: trip2.length, rebuilds: E.rebuilds - rb }));
    // D3 the log names the variant
    const gl = E.lines.filter((l) => /^G-ball (shown|hidden) /.test(l));
    ok(gl[0] === 'G-ball shown (setting sportplus, drive mode sport plus)' && gl[1] === 'G-ball hidden (setting sportplus, drive mode sport individual)',
        'D3 the log: «G-ball shown (setting sportplus, drive mode sport plus)», «hidden (… sport individual)»', J(gl.slice(0, 3)));
    // D4 the drive demo's SPORT (no variant) shows the ball while the car is in SPORT INDIVIDUAL; after it the car's mode
    const D = await engine({ c_byMode: true, c_inComfort: 'track', c_inSport: 'track' });
    D.fes(3); D.tick(2, 0.1);
    const hk = D.h._demoHooks();
    hk.begin(); hk.drive('sport'); D.tick(1, 0.1);
    const inDemo = [D.h._gBallOn(), D.h.gBallState().variant, D.h.gBallState().name];
    D.fes(16); D.tick(1, 0.1);
    hk.end(); hk.drive(null); D.tick(1, 0.1);
    const after = [D.h._gBallOn(), D.h.driveVariant, D.h.drivePhev];
    ok(J(inDemo) === J([true, 'individual', 'SPORT INDIVIDUAL']) && J(after) === J([false, 'individual', null]),
        'D4 the demo\'s SPORT shows the ball with the car in SPORT INDIVIDUAL (the page\'s state the car\'s: individual); the car says 16 meanwhile; the show over: SPORT INDIVIDUAL, no ball',
        J([inDemo, after]));
    // D5 modesSeen, sportIndSeen, "sig modes seen" (the cluster's engine only); the demo's mode never counts, the car's
    // said while the demo plays does
    const S = await engine({ c_byMode: false });
    const H = await engine({}, { hud: true });
    [4, 3, 3, 'SPORT_INDIVIDUAL', 2].forEach((v) => { S.fes(v); H.fes(v); });
    const s5 = S.h._demoHooks();
    s5.begin(); s5.drive('eco');
    const eDemo = S.h.modesSeen.slice();
    S.fes(7);
    s5.end(); s5.drive(null);
    const seenLines = S.lines.filter((l) => /^sig modes seen /.test(l)), hudLines = H.lines.filter((l) => /^sig modes seen /.test(l));
    ok(J(eDemo) === J(['COMFORT', 'SPORT INDIVIDUAL', 'SPORT PLUS']) && J(S.h.modesSeen) === J(['COMFORT', 'SPORT INDIVIDUAL', 'SPORT PLUS', 'ECO PRO']) &&
        S.h.sportIndSeen === true && J(H.h.modesSeen) === J(['COMFORT', 'SPORT INDIVIDUAL', 'SPORT PLUS']) && H.h.sportIndSeen === true &&
        J(seenLines) === J(['sig modes seen 4=COMFORT (1 distinct)', 'sig modes seen 3=SPORT INDIVIDUAL (2 distinct)', 'sig modes seen 2=SPORT PLUS (3 distinct)', 'sig modes seen 7=ECO PRO (4 distinct)']) &&
        !hudLines.length && J(S.h.gBallState().modes) === J(S.h.modesSeen) && S.h.gBallState().ind === true,
        'D5 modesSeen / sportIndSeen from the car (byMode off too; the demo\'s ECO PRO not, the car\'s said during the demo yes); «sig modes seen 3=SPORT INDIVIDUAL (2 distinct)» once a new mode, from the cluster\'s engine only',
        J([eDemo, S.h.modesSeen, seenLines, hudLines, H.h.modesSeen]));
    // D6 the names: {{mode}} / {{modeS}}, modeText, driveModeLabel
    const N = [[null, null, '', ''], ['sport', null, 'SPORT', 'SPORT'], ['sport', 'plus', 'SPORT PLUS', 'SPORT+'], ['sport', 'individual', 'SPORT INDIVIDUAL', 'SPORT IND'],
        ['comfort', null, 'COMFORT', 'COMFORT'], ['comfort', 'plus', 'COMFORT PLUS', 'COMFORT+'], ['comfort', 'individual', 'COMFORT INDIVIDUAL', 'COMFORT IND'],
        ['comfort', 'adaptive', 'ADAPTIVE', 'ADAPTIVE'], ['eco', null, 'ECO PRO', 'ECO PRO'], ['eco', 'plus', 'ECO PRO PLUS', 'ECO PRO+'], ['eco', 'individual', 'ECO PRO INDIVIDUAL', 'ECO PRO IND']];
    const badN = [];
    N.forEach((n) => {
        S.h.driveMode = n[0]; S.h.driveVariant = n[1];
        const got = [S.h._resolve('{{mode}}'), S.h._resolve('{{modeS}}'), HudApp.modeText(n[0], n[1]), HudApp.modeText(n[0], n[1], true)];
        if (J(got) !== J([n[2], n[3], n[2], n[3]])) badN.push(J(n) + ' -> ' + J(got));
    });
    const labels = [3, 'SPORT_EXPERT', '2', 16, 'COMFORT_PLUS', 28, 99, 'X', null].map((v) => HudApp.driveModeLabel(v));
    ok(!badN.length && J(labels) === J(['SPORT INDIVIDUAL', 'SPORT PLUS', 'SPORT PLUS', 'SPORT INDIVIDUAL', 'COMFORT PLUS', 'SPORT', null, null, null]),
        'D6 {{mode}} SPORT INDIVIDUAL / {{modeS}} SPORT IND (SPORT+, COMFORT+, COMFORT IND, ECO PRO+, ECO PRO IND, ADAPTIVE); driveModeLabel(3) SPORT INDIVIDUAL, (99) null', badN.join(' | ') + ' ' + J(labels));
    // D7 every character of every mode name in every {{mode}} / {{modeS}} widget's font (no folding: «SPORT+» never «SPORT-»)
    const longs = N.map((n) => n[2]).filter((x) => x), shorts = N.map((n) => n[3]).filter((x) => x), missing = [];
    let slots = 0;
    ['panel', 'hud'].forEach((target) => {
        const dir = path.join(APP, target, 'layouts'), TX = require(path.join(SHARED, 'hud_text.js')).of(target);
        fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).forEach((f) => {
            let lay = null;
            try { lay = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (err) { missing.push(f + ' unreadable'); return; }
            (lay.widgets || []).forEach((w) => {
                const t = String(w.text || ''), names = (/\{\{mode\}\}/.test(t) ? longs : []).concat(/\{\{modeS\}\}/.test(t) ? shorts : []);
                if (!names.length) return;
                slots++;
                names.forEach((n) => { let folded = null; try { folded = TX.fold(n, w.font); } catch (err) { folded = 'font ' + w.font + ': ' + err.message; } if (folded !== n) missing.push(target + '/' + f + ' ' + w.id + ' (' + w.font + '): ' + n + ' -> ' + folded); });
            });
        });
    });
    ok(slots >= 17 && !missing.length, 'D7 every {{mode}} / {{modeS}} widget (' + slots + ', panel and HUD layouts) has every character of every mode name in its font: nothing folded', missing.slice(0, 6).join(' | '));
    // D8 SPORT INDIVIDUAL's own theme (c_inSportInd): its theme in SPORT INDIVIDUAL, SPORT's in SPORT and SPORT+, "same": SPORT's;
    // the HUD has no such setting; the BMW warnings demo judges by the car's variant while the drive demo plays
    const P = await engine({ c_byMode: true, c_inSport: 'track', c_inSportInd: 'cruise' });
    const names = [];
    for (const v of [3, 2, 1, 'SPORT_INDIVIDUAL']) { P.fes(v); await settle(); names.push(P.h.activeName); }
    P.store.set('c_inSportInd', 'same');
    await settle();
    names.push(P.h.activeName);
    P.store.set('c_inSportInd', 'off');
    await settle();
    const ph = P.h._demoHooks();
    const playing0 = P.h.demo.playing;
    P.h.demo.playing = () => true;     // the show's own timer stands aside: its hooks and playing() as while it plays
    ph.begin(); ph.drive('sport');
    const why = P.h._alertsDemoWhy(), chosenDemo = P.h._chosenName({ mode: 'sport', variant: null, phev: null });
    ph.end(); ph.drive(null);
    P.h.demo.playing = playing0;
    const HB = await engine({ h_byMode: true, h_inSport: 'daily', h_inSportInd: 'off' }, { hud: true });
    HB.fes(3); await settle();
    ok(J(names) === J(['cruise', 'track', 'track', 'cruise', 'track']) && why === 'off' && chosenDemo === 'track' && HB.h.setting('inSportInd') === undefined && HB.h.activeName === 'daily',
        'D8 c_inSportInd Cruise: Cruise in SPORT INDIVIDUAL (3, its name), Track in SPORT+ and SPORT; «Как в SPORT»: Track; set to off, the BMW warnings demo (the drive demo in SPORT) is off by the car\'s SPORT INDIVIDUAL; the HUD has no such setting',
        J([names, why, chosenDemo, HB.h.setting('inSportInd'), HB.h.activeName]));
    // D8b c_inSportInd has one option of its own ("same"): a theme is checked against SPORT's choices, so a calibration
    // («Сетка», not among them) or a name no theme has counts as «Как в SPORT»
    const J8 = [];
    for (const v of ['grid', 'nope', 'rally']) {
        const Q = await engine({ c_byMode: true, c_inSport: 'track', c_inSportInd: v });
        Q.fes(3); await settle();
        J8.push([v, Q.h.setting('inSportInd'), Q.h.activeName]);
    }
    ok(J(J8) === J([['grid', 'same', 'track'], ['nope', 'same', 'track'], ['rally', 'rally', 'rally']]),
        'D8b c_inSportInd «Сетка» (a calibration) or an unknown name: «Как в SPORT» (Track); Rally (one of SPORT\'s choices): Rally', J(J8));
    // D8c gBallState().modeTheme for the page's note (R-B2-1): the theme for the car's mode now, at 50 km/h through FES:
    // SPORT INDIVIDUAL's own (Cruise: no ball whatever c_gBall says), SPORT+'s SPORT's (Track); Track in SPORT INDIVIDUAL
    // with M in SPORT under «любой SPORT»: the ball; the car's mode, not the demo's, while the drive demo plays SPORT
    const mt = [];
    for (const gb of ['sportplus', 'sport']) {
        const R = await engine({ c_byMode: true, c_inSport: 'track', c_inSportInd: 'cruise', c_gBall: gb });
        R.kmh = 50;
        R.fes(3); await settle(); R.tick(1, 0.1);
        const st = R.h.gBallState();
        mt.push([gb, 3, st.modeTheme, st.sportTheme, R.h.activeName, !!R.x('gball'), R.h._gBallOn()]);
        R.fes(2); await settle(); R.tick(1, 0.1);
        mt.push([gb, 2, R.h.gBallState().modeTheme, R.h.activeName, !!(R.x('gball') && R.x('gball').vis)]);
        if (gb !== 'sportplus') continue;
        R.fes(3); await settle(); R.tick(1, 0.1);
        const hr = R.h._demoHooks();
        hr.begin(); hr.drive('sport'); await settle(); R.tick(1, 0.1);
        mt.push(['demo', R.h.gBallState().modeTheme, R.h.gBallState().variant, R.h._chosenName()]);
        hr.end(); hr.drive(null); await settle();
    }
    const R3 = await engine({ c_byMode: true, c_inSport: 'm', c_inSportInd: 'track', c_gBall: 'sport' });
    R3.kmh = 50;
    R3.fes(3); await settle(); R3.tick(1, 0.1);
    const s3c = R3.h.gBallState();
    mt.push([3, s3c.modeTheme, s3c.sportTheme, R3.h.activeName, !!(R3.x('gball') && R3.x('gball').vis)]);
    ok(J(mt) === J([['sportplus', 3, 'cruise', 'track', 'cruise', false, false], ['sportplus', 2, 'track', 'track', true], ['demo', 'cruise', 'individual', 'track'],
        ['sport', 3, 'cruise', 'track', 'cruise', false, true], ['sport', 2, 'track', 'track', true], [3, 'track', 'm', 'track', true]]),
        'D8c gBallState().modeTheme: SPORT INDIVIDUAL (3) with its own Cruise: cruise (sportTheme still track, Cruise shown, no ball widget, under «SPORT и SPORT+» and «любой SPORT»); SPORT+ (2): track and the ball; the drive demo\'s SPORT: the car\'s Cruise; M in SPORT, Track in SPORT INDIVIDUAL, «любой SPORT»: track and the ball',
        J(mt));
    // D9 a calibration layout: dropped at 5 km/h (the car's own speed), still dropped at the stop, back when picked again
    // parked; picked on the move it never shows; 4.9 km/h keeps it
    const C = await engine({ c_hudLayout: 'grid', c_byMode: false });
    const hc = C.h;
    hc.car.moving = (k) => C.kmh >= k;
    for (let i = 0; i < 10 && hc.activeName !== 'grid'; i++) await settle();
    const cal = [hc.activeName];
    C.kmh = 4.9; C.tick(2); await settle(); cal.push(hc.activeName);
    let rbc = C.rebuilds;
    C.kmh = 5; C.tick(1); await settle(); cal.push(hc.activeName); const rb1 = C.rebuilds - rbc;
    C.tick(5); await settle();         // still moving: no second drop, no second line
    const status = hc.statusText();
    C.kmh = 0; C.tick(5); await settle();
    hc._rebuild(); await settle(); cal.push(hc.activeName);   // a rebuild at the stop for another reason: still dropped
    C.store.set('c_hudLayout', 'mapcal'); await settle(); cal.push(hc.activeName);
    C.kmh = 30; C.tick(1); await settle(); cal.push(hc.activeName);
    C.store.set('c_hudLayout', 'grid'); await settle(); C.tick(1); await settle(); cal.push(hc.activeName);
    C.kmh = 0; C.tick(3); await settle(); cal.push(hc.activeName);
    const dropLines = C.lines.filter((l) => /^calibration \w+ dropped/.test(l));
    ok(J(cal) === J(['grid', 'grid', 'off', 'off', 'mapcal', 'off', 'off', 'off']) && rb1 === 1 && /shows only while parked/.test(status) && dropLines.length === 3 &&
        dropLines[0] === 'calibration grid dropped: the car moves; it shows again when picked while parked',
        'D9 a calibration (grid): kept at 4,9 km/h, dropped at 5 (one rebuild, BMW\'s own, the status says why, one log line a drop), still off at the stop (also through another rebuild); picked again parked (mapcal): shown; dropped at 30; picked on the move: never shown, also at the next stop',
        J([cal, rb1, status, dropLines]));
}

partC().catch((e) => { ok(false, 'C: the engine checks ran to the end', e && e.stack || String(e)); })
    .then(() => partD()).catch((e) => { ok(false, 'D: the drive mode checks ran to the end', e && e.stack || String(e)); }).then(() => {
    Date.now = REAL_NOW;
    made.forEach((E) => { try { E.h.stop(); } catch (e) { /* stopped */ } });
    try { fs.rmdirSync(TMP); } catch (e) { /* the engines' folders stay in the system's temporary folder */ }
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
});
