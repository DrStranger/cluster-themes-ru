'use strict';
/**
 * nav_check.js - checks the turn sign in Track's map window and the phone's map there (Cat Clusters 0.28.0):
 *
 *   node tools/nav_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure.
 *   1. nav.js fromWoc: Maps on cluster's status fields ("turn", "turn_exit_deg", "turn_dist", "turn_src",
 *      "turn_age_ms") as the nav widget's object: every kind of its control socket, roundabouts (exit degrees
 *      clockwise, driven anticlockwise), arrivals, the distance as shown ("200 m", "1,5 km", "½ mi"; none without a
 *      unit), a kind newer than the list as the "follow the route" dot, no street ever, nothing for "none", -1, or 3 s
 *      old by now (the file's own age counted), and hud_nav.js draws each of them.
 *   2. nav.js pick (the source): BMW's event list first, Maps on cluster's only while BMW's has none; nothing while two
 *      phones claim a route or the directions are off; 'near' only under 1 km.
 *   3. waze.js: the status file's turn fields kept (turnNow) with the file's write time; an older file without them,
 *      a stale or unreadable one: none. (0.29.1) Its "reason" starting "Stream lost" said as streamLost (the phone's
 *      map lost: reconnect the phone), no other reason or state; the HUD map's hud_state, hud_why, hud_reason kept
 *      for the developer details (hudInfo), strings only, cut short, none from an older file.
 *   4. hud.js _navUpdate on an engine with Track's nav widget: the woc turn drawn on its plate while the map window is
 *      open, nothing asked or drawn while it is shut, BMW's turn first, the HUD engine reading the cluster's file
 *      (wocPeer), one log line per change of source.
 *   5. hud.js _mapHostRect: Track's window shows the frame's 864x367 at 112,75 (the car at 49 % / 75 %); GT3, M view,
 *      Sport and Vector exactly as before 0.28.0; M (the other low window) the car whole too; every part inside the
 *      frame and of its window's shape.
 *   6. Track's nav widget: in the map window's top-left (inside its rounded inner rect), clear of the car, on the
 *      window's connection over the hosted map, shown by "showWhen" (mapLive kept), "brief" (BMW's own turn drawn
 *      with the arrow and the distance alone: no street, lanes or "then", the plate as narrow as Maps on cluster's),
 *      no toggle, the layer budget kept; and layouts/make_track.py (outside this repository) says the same, when it
 *      is there.
 *   7. Every layout's "toggle" names a key its engine sees: the real SettingsView over app.json's settings with
 *      main.js's own and shared lists (the cluster engine never sees a HUD key such as navDirections), or a state
 *      hud.js setting() answers (mapUp, alertUp, alertRed, alertAmber, ribScale).
 * Node 8 or later; loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const KIT = path.join(ROOT, 'kit', 'runtime');
const PANEL = path.join(ROOT, 'apps', 'cat_clusters', 'panel', 'layouts');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const Nav = require(path.join(SHARED, 'nav.js'));
const Pic = require(path.join(SHARED, 'hud_nav.js'));
const Waze = require(path.join(SHARED, 'waze.js'));
const HudApp = require(path.join(SHARED, 'hud.js'));
const { THEMES } = require(path.join(SHARED, 'hud_themes.js'));
const { Canvas } = require(path.join(KIT, 'canvas.js'));

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) passed++; else failed++;
    console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond && !VERBOSE ? '' : why ? ': ' + why : ''));
    return cond;
}
const J = (x) => JSON.stringify(x);
const NOW = 1000000;
const st = (turn, more) => Object.assign({ turn, turn_exit_deg: 0, turn_dist: '200 m', turn_src: 'carplay', turn_age_ms: 400 }, more || {});
/** Pixels drawn (alpha > 0) in an RGBA buffer. */
function inked(buf, x0, y0, x1, y1, W) {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (buf[(y * W + x) * 4 + 3] > 0) n++;
    return n;
}

/* ---------------- 1. fromWoc ---------------- */
const KINDS = {
    straight: ['turn', 'STRAIGHT_ON'], slight_left: ['turn', 'SLIGHT_LEFT'], left: ['turn', 'LEFT'], sharp_left: ['turn', 'HARD_LEFT'],
    slight_right: ['turn', 'SLIGHT_RIGHT'], right: ['turn', 'RIGHT'], sharp_right: ['turn', 'HARD_RIGHT'],
    uturn: ['turn', 'UTURN_LEFT'], uturn_right: ['turn', 'UTURN_RIGHT'], keep_left: ['branch', 'FORK_LEFT'], keep_right: ['branch', 'FORK_RIGHT'],
    exit_left: ['branch', 'HIGHWAY_OUT_LEFT'], exit_right: ['branch', 'HIGHWAY_OUT_RIGHT'], roundabout: ['roundabout', null],
    arrive: ['destination', 'CENTER'], arrive_left: ['destination', 'LEFT'], arrive_right: ['destination', 'RIGHT'], other: ['follow', 'other'],
};
Object.keys(KINDS).forEach((k) => {
    const m = Nav.fromWoc(st(k), NOW, NOW);
    ok(!!m && m.kind === KINDS[k][0] && m.dir === KINDS[k][1] && m.src === 'woc' && m.via === 'carplay' && m.road === '' && m.lanes === null && m.then === null,
        'fromWoc "' + k + '" -> ' + KINDS[k].join(' '), J(m));
});
ok(Nav.fromWoc(st('none'), NOW, NOW) === null && Nav.fromWoc(st(''), NOW, NOW) === null && Nav.fromWoc(null, NOW) === null && Nav.fromWoc({}, NOW) === null,
    'fromWoc: "none", "", no status, no "turn": no turn');
ok(Nav.fromWoc(st('right', { turn_age_ms: -1 }), NOW, NOW) === null, 'fromWoc: turn_age_ms -1 (none): no turn');
ok(!!Nav.fromWoc(st('right', { turn_age_ms: 2999 }), NOW, NOW) && Nav.fromWoc(st('right', { turn_age_ms: 3000 }), NOW, NOW) === null, 'fromWoc: 2999 ms old shown, 3000 ms not (Redline\'s STALE_MS)');
ok(Nav.fromWoc(st('right', { turn_age_ms: 1600 }), NOW, NOW - 1500) === null && !!Nav.fromWoc(st('right', { turn_age_ms: 1400 }), NOW, NOW - 1500),
    'fromWoc: the status file\'s own age counts (written 1.5 s ago: 1.6 s old there is too old)');
ok(!!Nav.fromWoc(st('right', { turn_age_ms: 100 }), NOW, NOW + 5000), 'fromWoc: a file time ahead of now (the clock set back) adds nothing');
ok(Nav.fromWoc(st('right', { turn_age_ms: 'x' }), NOW, NOW) === null && Nav.fromWoc(st('right', { turn_age_ms: null }), NOW, NOW) === null, 'fromWoc: an age that is no number: no turn');
const t0 = Nav.fromWoc(st('right', { turn_age_ms: 700 }), NOW, NOW - 200);
ok(t0 && t0.t === NOW - 900, 'fromWoc: t is when it was last confirmed (now less both ages)', t0 && t0.t);
[[-90, 270], [90, 90], [180, 180], [0, 0], [-45, 315], [270, 270], [360, 0], ['x', null]].forEach((c) => {
    const m = Nav.fromWoc(st('roundabout', { turn_exit_deg: c[0] }), NOW, NOW);
    ok(m && m.exitAngle === c[1] && m.side === 'right' && m.exit === null, 'fromWoc roundabout: exit ' + c[0] + ' deg -> exitAngle ' + c[1] + ', anticlockwise (side right), no exit number', J(m && [m.exitAngle, m.side, m.exit]));
});
ok(Pic.roundaboutPlan(Nav.fromWoc(st('roundabout', { turn_exit_deg: -90 }), NOW, NOW)).tOut > Pic.roundaboutPlan(Nav.fromWoc(st('roundabout', { turn_exit_deg: 90 }), NOW, NOW)).tOut,
    'fromWoc roundabout: a left exit (-90) goes further round the island than a right one (90), as when traffic keeps right');
ok(Nav.fromWoc(st('arrive'), NOW, NOW).flag === true && Nav.fromWoc(st('arrive'), NOW, NOW).stop === null, 'fromWoc arrive: the chequered flag (not a stopover)');
const unk = Nav.fromWoc(st('Sharp-Merge!'), NOW, NOW);
ok(unk && unk.kind === 'follow' && unk.dir === 'sharpmerge', 'fromWoc: a kind newer than the list is the "follow the route" dot, never a guessed arrow', J(unk));
ok(Pic.shapeOf(unk).path === null, 'hud_nav: the follow kind draws no arrow (the dot)');
[['200 m', '200', 'm'], ['1,5 km', '1,5', 'km'], ['1.5 km', '1.5', 'km'], ['0.3 mi', '0.3', 'mi'], ['500 ft', '500', 'ft'], ['300 yd', '300', 'yd'],
    ['½ mi', '0.5', 'mi'], ['1 234 m', '1 234', 'm'], ['200 m', '200', 'm'], ['1,2KM', '1,2', 'km'],
    ['200', null, null], ['', null, null], ['m', null, null], ['abc m', null, null], [12, null, null], ['12345678901234 m', null, null]].forEach((c) => {
    const m = Nav.fromWoc(st('left', { turn_dist: c[0] }), NOW, NOW);
    ok(m && m.dist === c[1] && m.unit === c[2], 'fromWoc distance ' + J(c[0]) + ' -> ' + J([c[1], c[2]]), J(m && [m.dist, m.unit]));
});
ok(Nav.fromWoc(st('left', { turn_dist: '300 yd' }), NOW, NOW).uk === true && Nav.fromWoc(st('left'), NOW, NOW).uk === false, 'fromWoc: yards are UK units (the "then" gap\'s unit)');
ok(Nav.fromWoc(st('left', { turn_src: 'aa' }), NOW, NOW).via === 'aa' && Nav.fromWoc(st('left', { turn_src: 'bmw' }), NOW, NOW).via === 'bmw' && Nav.fromWoc(st('left', { turn_src: 5 }), NOW, NOW).via === '',
    'fromWoc: via says whose turn it was (carplay, aa, bmw)');
ok(Nav.describe(Nav.fromWoc(st('right'), NOW, NOW)) === 'turn RIGHT 200 m', 'describe: one log line, no street', Nav.describe(Nav.fromWoc(st('right'), NOW, NOW)));
// every kind drawn: something on the picture, inside it, the key the same for the same turn
(function () {
    const cv = new Canvas(Pic.NW, Pic.NH);
    const bad = [];
    Object.keys(KINDS).concat(['zzz']).forEach((k) => {
        [{}, { plate: [0, 0, 0, 217] }].forEach((o) => {
            const m = Nav.fromWoc(st(k, { turn_exit_deg: -90 }), NOW, NOW);
            const opts = Object.assign({ color: [244, 244, 244], align: 'left' }, o);
            let r = null;
            try { r = Pic.drawNav(cv, m, opts); } catch (e) { bad.push(k + ': ' + e.message); return; }
            const n = inked(cv.d, 0, 0, Pic.NW, Pic.NH, Pic.NW);
            if (!r || n < 200) bad.push(k + (o.plate ? ' (plate)' : '') + ': ' + n + ' px');
            if (o.plate && !(r.plate && r.plate[0] === 0 && cv.d[(38 * Pic.NW) * 4 + 3] > 150)) bad.push(k + ': no plate at the left edge');
            if (Pic.navKey(m, opts) !== Pic.navKey(Nav.fromWoc(st(k, { turn_exit_deg: -90, turn_age_ms: 50 }), NOW, NOW), opts)) bad.push(k + ': key changes with the age');
        });
    });
    ok(!bad.length, 'hud_nav draws every woc kind, with and without the plate (align left: the plate from the left edge)', bad.join('; '));
    const a = Pic.navKey(Nav.fromWoc(st('right'), NOW, NOW), { align: 'left' }), b = Pic.navKey(Nav.fromWoc(st('right'), NOW, NOW), { align: 'left', plate: [0, 0, 0, 217] });
    ok(a !== b, 'hud_nav: the plate is part of the picture\'s key (a change redraws)');
    // the plate ends after the distance: the rest of the picture stays see-through (the map shows there)
    const m = Nav.fromWoc(st('right', { turn_dist: '50 m' }), NOW, NOW);
    const r = Pic.drawNav(cv, m, { color: [244, 244, 244], align: 'left', plate: [0, 0, 0, 217] });
    ok(r.plate[2] < Pic.NW - 20 && inked(cv.d, r.plate[2] + 2, 0, Pic.NW, Pic.NH, Pic.NW) === 0, 'hud_nav: the plate only as wide as the arrow and the distance, see-through after it', J(r.plate));
})();

/* ---------------- 2. pick: which source ---------------- */
const bmwTurn = { kind: 'turn', dir: 'LEFT', dist: '300', unit: 'm', src: 'events' };
const woc = Nav.fromWoc(st('right', { turn_dist: '800 m' }), NOW, NOW), far = Nav.fromWoc(st('right', { turn_dist: '1,2 km' }), NOW, NOW), noDist = Nav.fromWoc(st('right', { turn_dist: '' }), NOW, NOW);
const P = (v, w, mode) => { const p = Nav.pick(v, w, mode); return (p.show ? p.show.src : 'none') + '/' + p.from; };
ok(P({ show: bmwTurn, giveWay: false }, woc, 'route') === 'events/bmw', 'pick: BMW\'s event list first, Maps on cluster\'s fresh turn or not', P({ show: bmwTurn }, woc, 'route'));
ok(P({ show: null, giveWay: false }, woc, 'route') === 'woc/woc', 'pick: BMW\'s has none: Maps on cluster\'s', P({ show: null }, woc, 'route'));
ok(P({ show: null, giveWay: true }, woc, 'route') === 'woc/woc', 'pick: BMW\'s would give way (none readable): Maps on cluster\'s');
ok(P({ show: null }, null, 'route') === 'none/', 'pick: neither (Maps on cluster\'s too old, or none): nothing');
ok(P(null, woc, 'route') === 'woc/woc', 'pick: no answer from BMW\'s at all: Maps on cluster\'s');
ok(P({ show: null, giveWay: false, mismatch: true }, woc, 'route') === 'none/', 'pick: two phones claim a route: nothing (whose turn is it?)');
ok(P({ show: null }, woc, 'off') === 'none/' && P({ show: bmwTurn }, woc, 'off') === 'events/bmw', 'pick: directions off: never Maps on cluster\'s (view() itself answers none then)');
ok(P({ show: null }, woc, 'near') === 'woc/woc' && P({ show: null }, far, 'near') === 'none/' && P({ show: null }, noDist, 'near') === 'none/',
    'pick near: 800 m shown, 1,2 km and no distance not (as nav.js view near)');

/* ---------------- 3. waze.js keeps the status file's turn ---------------- */
async function wazeFile() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'navchk-'));
    const file = path.join(dir, 'status.json');
    const log = { info() {}, warn() {} };
    const wz = new Waze({ status: file, control: path.join(dir, 'ctl.sock') }, log, () => {});
    const poll = () => new Promise((res) => { wz._poll(); setTimeout(res, 80); });
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', turn: 'roundabout', turn_exit_deg: -90, turn_dist: '150 m', turn_src: 'carplay', turn_age_ms: 300, turn_road: 'never kept' }));
    await poll();
    const t = wz.turnNow(), mt = fs.statSync(file).mtime.getTime();
    ok(t && t.turn === 'roundabout' && t.turn_exit_deg === -90 && t.turn_dist === '150 m' && t.turn_src === 'carplay' && t.turn_age_ms === 300 && t.at === mt && !('turn_road' in t),
        'waze.js: the turn fields of the status file kept, with the file\'s write time (and nothing else of it)', J(t));
    const m = Nav.fromWoc(t, mt + 500, t.at);
    ok(m && m.kind === 'roundabout' && m.exitAngle === 270 && m.dist === '150', 'waze.js -> fromWoc: the roundabout, its exit, its distance', J(m));
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map' }));
    await poll();
    ok(wz.turnNow() === null, 'waze.js: a status file without the fields (an older Maps on cluster): no turn');
    fs.writeFileSync(file, '{"state": "show');
    await poll();
    ok(wz.turnNow() === null, 'waze.js: an unreadable status file: no turn');
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', turn: 'left', turn_age_ms: 10 }));
    const old = new Date(Date.now() - 20000);
    fs.utimesSync(file, old, old);
    await poll();
    ok(wz.turnNow() === null, 'waze.js: a stale status file (Maps on cluster not running): no turn');
    await wazeReason(wz, file, poll);
    try { fs.unlinkSync(file); } catch (e) { /* gone (wazeReason ends without it) */ }
    try { fs.rmdirSync(dir); } catch (e) { /* left */ }
}

/**
 * 3b (0.29.1). waze.js: the status's "reason" starting "Stream lost" (waze-on-cluster's stream_health.cpp: its one
 * keyframe missed) is said as streamLost, not as waiting; the HUD map's "hud_state", "hud_why", "hud_reason" kept
 * for the developer details (hudInfo), strings only and cut short; an older file without them: none.
 */
async function wazeReason(wz, file, poll) {
    wz.hosting(true);
    wz.want(true);
    const said = () => { const i = wz.info(); return i.code + '/' + i.ok + '/' + i.up + '/' + i.text; };
    const night = { state: 'idle', target: 'map', reason: 'Stream lost', hud: 1, hud_state: 'idle', hud_why: 'stream_lost',
        hud_reason: 'Stream lost: the stream arrives with nothing decoded since 00:18:22' };
    fs.writeFileSync(file, JSON.stringify(night));
    await poll();
    ok(said() === 'streamLost/false/false/Phone\'s map lost — reconnect the phone', 'waze.js: reason "Stream lost" (idle): streamLost, not ok, "Phone\'s map lost — reconnect the phone"', said());
    ok(J(wz.hudInfo()) === J({ state: 'idle', why: 'stream_lost', reason: night.hud_reason }), 'waze.js: the HUD map\'s hud_state, hud_why, hud_reason kept (hudInfo)', J(wz.hudInfo()));
    fs.writeFileSync(file, JSON.stringify({ state: 'idle', target: 'map', reason: 'Stream lost: the decoder gave up its sequence at 00:18:22 and waits for a keyframe' }));
    await poll();
    ok(wz.info().code === 'streamLost', 'waze.js: a reason that starts "Stream lost" with a detail: streamLost too', said());
    const others = [['idle', ''], ['idle', 'waiting for the phone'], ['idle', 'the stream: stream lost'], ['idle', ' Stream lost'], ['frozen', 'Stream lost'], ['error', 'Stream lost'], ['showing', 'Stream lost']];
    const bad = [];
    for (const o of others) {
        fs.writeFileSync(file, JSON.stringify({ state: o[0], target: 'map', hosted: 1, reason: o[1] }));
        await poll();
        if (wz.info().code === 'streamLost') bad.push(J(o) + ' -> ' + said());
    }
    ok(!bad.length, 'waze.js: no other reason or state gives streamLost (idle without it waits; frozen, error, showing keep theirs)', bad.join('; '));
    fs.writeFileSync(file, JSON.stringify({ state: 'idle', target: 'map', reason: ['Stream lost'], hud_state: 'showing', hud_why: 3, hud_reason: { x: 1 } }));
    await poll();
    ok(wz.info().code === 'waitMap' && J(wz.hudInfo()) === J({ state: 'showing', why: '', reason: '' }), 'waze.js: a reason or HUD field that is no string: none (waitMap; hud_why and hud_reason \'\')', said() + ' ' + J(wz.hudInfo()));
    fs.writeFileSync(file, JSON.stringify({ state: 'idle', target: 'map', hud_state: 'x'.repeat(100), hud_why: 'y'.repeat(100), hud_reason: 'z'.repeat(400) }));
    await poll();
    const h = wz.hudInfo() || {};
    ok(h.state && h.state.length === 24 && h.why.length === 24 && h.reason.length === 160, 'waze.js: the HUD fields cut short (24, 24, 160 characters)', J([h.state && h.state.length, h.why && h.why.length, h.reason && h.reason.length]));
    fs.writeFileSync(file, JSON.stringify({ state: 'idle', target: 'map', hud: 0 }));
    await poll();
    ok(wz.hudInfo() === null && wz.info().code === 'waitMap', 'waze.js: a status without hud_state (an older Maps on cluster): no HUD map, waitMap', J(wz.hudInfo()) + ' ' + said());
    fs.unlinkSync(file);
    await poll();
    ok(wz.hudInfo() === null && wz.info().code === 'notRunning', 'waze.js: no status file: no HUD map, notRunning', said());
    wz.stop();
}

/* ---------------- 4. hud.js _navUpdate ---------------- */
function navEngine(o) {
    const h = Object.create(HudApp.prototype);
    h.lines = [];
    h.log = { info: (s) => h.lines.push(s), warn: (s) => h.lines.push(s), error: (s) => h.lines.push(s) };
    h.theme = THEMES.track;
    h.mapOn = o.mapUp;
    h.setting = (k) => (k === 'mapUp' ? h.mapOn : k === 'navDirections' ? o.mode : undefined);
    h.asked = 0;
    h.bmw = null;
    h.directions = { view: () => { h.asked++; return { show: h.bmw, giveWay: false }; }, routing: () => true, stop() {} };
    if (o.turn !== undefined) h.waze = { turnNow: () => h.turn };
    h.turn = o.turn;
    h.widgets = new Map();
    return h;
}
function navWidget(h, w) {
    const sent = [];
    const x = { w, ref: 1, c: { pixels: (ref, rects, px) => sent.push({ rects, px: Buffer.from(px) }) }, last: null, lastPaint: 0, px: null };
    h._navCreate(x);
    h.widgets.set(1, x);
    return { x, sent };
}
function track() { return JSON.parse(fs.readFileSync(path.join(PANEL, 'track.json'), 'utf8')); }
(function () {
    const NW = track().widgets.find((w) => w.type === 'nav');
    if (!ok(!!NW, 'Track has a nav widget')) return;
    const fresh = () => Object.assign(st('left', { turn_dist: '200 m', turn_age_ms: 100 }), { at: Date.now() });
    const h = navEngine({ mapUp: false, mode: undefined, turn: fresh() });
    const { x, sent } = navWidget(h, NW);
    h._navUpdate(x, Date.now(), true);
    const blank = (b) => inked(b, 0, 0, Pic.NW, Pic.NH, Pic.NW) === 0;
    ok(h.asked === 0 && sent.length === 1 && blank(sent[0].px) && h.navShown === false, 'Track nav: the map window shut: BMW\'s list not asked, the picture see-through', 'asked ' + h.asked + ', sent ' + sent.length);
    h.mapOn = true;
    h._navUpdate(x, Date.now(), true);
    let px = sent[sent.length - 1].px;
    ok(h.asked === 1 && !blank(px) && h.navShown === true && h.navFrom === 'woc', 'Track nav: the window open, BMW\'s list has none: Maps on cluster\'s turn drawn', 'asked ' + h.asked + ', from ' + h.navFrom);
    const at = (60 * Pic.NW + 1) * 4;
    ok(px[at + 3] > 150 && px[at] < 40 && px[3] === 0, 'Track nav: on its dark plate from the left edge (its corners rounded)', 'rgba ' + [px[at], px[at + 1], px[at + 2], px[at + 3]].join(','));
    ok(h.lines.filter((l) => /Maps on cluster's own \(carplay\): turn LEFT$/.test(l)).length === 1, 'Track nav: one log line for the source, without the distance or a street', J(h.lines));
    const keyWoc = x.last;
    h.turn = Object.assign(st('left', { turn_dist: '190 m', turn_age_ms: 100 }), { at: Date.now() });
    h._navUpdate(x, Date.now() + 300, false);
    ok(x.last !== keyWoc && h.lines.length === 1, 'Track nav: the distance counting down redraws, no new log line', h.lines.length + ' lines');
    h.bmw = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: '', src: 'events' };
    h._navUpdate(x, Date.now() + 600, false);
    ok(h.navFrom === 'bmw' && /RIGHT/.test(x.last) && /from BMW's guidance again/.test(h.lines[h.lines.length - 1]), 'Track nav: BMW\'s own turn back: it wins', x.last);
    // "brief": BMW's turn with its street, lanes and "then" drawn as the arrow and the distance alone
    const bare = Buffer.from(x.px), bareKey = x.last;
    const lane = (f, hi) => ({ follow: f, follows: [f], others: [], hi: hi, info: '' });
    h.bmw = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'Leninsky Prospekt, 32', src: 'events',
        lanes: { lanes: [lane('STRAIGHT_ON', false), lane('RIGHT', true)], rec: 1, markers: [] },
        then: { kind: 'turn', dir: 'LEFT', gap: 120 } };
    h._navUpdate(x, Date.now() + 600, true);
    ok(x.last === bareKey && Buffer.compare(x.px, bare) === 0, 'Track nav ("brief"): BMW\'s turn with a street, lanes and "then": the arrow and the distance alone, the plate no wider', x.last);
    const wide = navEngine({ mapUp: true, mode: undefined });
    wide.bmw = h.bmw;
    const ww = navWidget(wide, Object.assign({}, NW, { brief: false }));
    wide._navUpdate(ww.x, Date.now(), true);
    const plateW = (b) => { let n = 0; for (let i = 0; i < Pic.NW; i++) if (b[(2 * Pic.NW + i) * 4 + 3] > 0) n++; return n; };
    ok(ww.x.last !== bareKey && plateW(ww.x.px) > plateW(bare), 'Track nav without "brief": the same turn with its lanes and "then", a wider plate (' + plateW(ww.x.px) + ' px against ' + plateW(bare) + ')');
    h.bmw = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: '', src: 'events' };
    h._navUpdate(x, Date.now() + 600, true);
    h.bmw = null;
    h.turn = Object.assign(st('left', { turn_age_ms: 3200 }), { at: Date.now() });
    h._navUpdate(x, Date.now() + 900, false);
    px = sent[sent.length - 1].px;
    ok(h.navShown === false && x.last === '' && h.navFrom === '', 'Track nav: Maps on cluster\'s turn 3.2 s old: nothing (no old arrow)', x.last);
    h.turn = fresh();
    h._navUpdate(x, Date.now() + 1200, false);
    h.mapOn = false;
    h._navUpdate(x, Date.now() + 1500, false);
    ok(x.last === '' && h.navShown === false, 'Track nav: the window shuts: the picture cleared at once (nothing old when it opens)');
    // the HUD engine: no waze of its own, the cluster's through wocPeer
    const hud = navEngine({ mapUp: false, mode: 'route' });
    hud.wocPeer = { waze: { turnNow: () => fresh() } };
    const hw = navWidget(hud, { id: 'nav', type: 'nav', x: 0, y: 0, w: 200, h: 76 });
    hud._navUpdate(hw.x, Date.now(), true);
    ok(hud.navShown === true && hud.navFrom === 'woc', 'HUD nav: no waze.js of its own: the cluster engine\'s (wocPeer) turn shows');
    hud.wocPeer = null;
    hud._navUpdate(hw.x, Date.now() + 300, false);
    ok(hud.navShown === false, 'HUD nav: no cluster engine (it failed to start): nothing');
    const near = navEngine({ mapUp: true, mode: 'near', turn: Object.assign(st('left', { turn_dist: '1,4 km' }), { at: Date.now() }) });
    const nw = navWidget(near, NW);
    near._navUpdate(nw.x, Date.now(), true);
    ok(near.navShown === false, 'nav "near": Maps on cluster\'s turn 1,4 km away not shown');
    const off = navEngine({ mapUp: true, mode: 'off', turn: fresh() });
    const ow = navWidget(off, NW);
    off._navUpdate(ow.x, Date.now(), true);
    ok(off.navShown === false, 'nav "off": nothing, Maps on cluster\'s turn neither');
})();

/* ---------------- 5. _mapHostRect ---------------- */
const MAP_SLOT = [416, 120, 1088, 480];
/** The part as before 0.28.0 (1:1 under the window, or scaled down where the window is bigger). */
function oldRect(layout) {
    const w = layout.widgets.find((x) => x.holeWhen === 'mapUp' && Array.isArray(x.hole));
    const inset = typeof w.holeInset === 'number' ? w.holeInset : 6;
    const r = { x: Math.round(w.hole[0] + inset), y: Math.round(w.hole[1] + inset), w: Math.round(w.hole[2] - 2 * inset), h: Math.round(w.hole[3] - 2 * inset) };
    const k = Math.max(1, r.w / MAP_SLOT[2], r.h / MAP_SLOT[3]);
    r.src_w = Math.min(MAP_SLOT[2], Math.round(r.w / k)); r.src_h = Math.min(MAP_SLOT[3], Math.round(r.h / k));
    const clamp = (v, hi) => Math.max(0, Math.min(hi, Math.round(v)));
    r.src_x = clamp(r.x + r.w / 2 - MAP_SLOT[0] - r.src_w / 2, MAP_SLOT[2] - r.src_w);
    r.src_y = clamp(r.y + r.h / 2 - MAP_SLOT[1] - r.src_h / 2, MAP_SLOT[3] - r.src_h);
    return r;
}
const self = { _connOf: HudApp.prototype._connOf };
const hostRect = (layout) => HudApp.prototype._mapHostRect.call(self, layout);
const S = (r) => [r.src_x, r.src_y, r.src_w, r.src_h].join(',');
const CAR = [535, 350];
(function () {
    const tr = hostRect(track());
    ok(tr && [tr.x, tr.y, tr.w, tr.h].join(',') === '706,186,678,288' && S(tr) === '112,75,864,367' && tr.conn === 0,
        'Track: the window 706,186 678x288 shows the frame\'s 864x367 at 112,75 (src 112,75,864,367)', tr && [tr.x, tr.y, tr.w, tr.h, S(tr)].join(' '));
    const fx = (CAR[0] - tr.src_x) / tr.src_w, fy = (CAR[1] - tr.src_y) / tr.src_h;
    ok(Math.abs(fx - 0.49) < 0.01 && Math.abs(fy - 0.75) < 0.01, 'Track: the car at 49 % across and 75 % down the window (was cut at the bottom edge)', (fx * 100).toFixed(1) + ' % / ' + (fy * 100).toFixed(1) + ' %');
    ok(Math.abs(tr.w / tr.h - tr.src_w / tr.src_h) / (tr.w / tr.h) < 0.005 && Math.abs(tr.w / tr.src_w - 0.785) < 0.001, 'Track: the part has the window\'s shape, at 0.785 (one scale both ways)', (tr.w / tr.src_w).toFixed(4) + ' / ' + (tr.h / tr.src_h).toFixed(4));
    const files = fs.readdirSync(PANEL).filter((f) => /\.json$/.test(f));
    const withMap = files.map((f) => ({ f, l: JSON.parse(fs.readFileSync(path.join(PANEL, f), 'utf8')) })).filter((o) => o.l.widgets.some((w) => w.holeWhen === 'mapUp' && Array.isArray(w.hole)));
    ok(withMap.length === 6, 'six panel layouts have a map window (GT3, M, M view, Sport, Track, Vector)', withMap.map((o) => o.f).join(' '));
    withMap.forEach((o) => {
        const r = hostRect(o.l), was = oldRect(o.l);
        const inside = r.src_x >= 0 && r.src_y >= 0 && r.src_x + r.src_w <= MAP_SLOT[2] && r.src_y + r.src_h <= MAP_SLOT[3];
        const shape = Math.abs(r.w / r.h - r.src_w / r.src_h) / (r.w / r.h);
        ok(inside && shape < 0.01, o.f + ': the part inside the 1088x480 frame, the window\'s shape (' + (shape * 100).toFixed(2) + ' % off)', S(r));
        const carIn = CAR[0] > r.src_x && CAR[0] < r.src_x + r.src_w && CAR[1] + 25 <= r.src_y + r.src_h && CAR[1] - 28 >= r.src_y;
        ok(carIn, o.f + ': the phone\'s car (its arrow about y 322..375) whole in the window', S(r));
        if (['gt3.json', 'mview.json', 'sport.json', 'vector.json'].indexOf(o.f) >= 0) ok(S(r) === S(was) && r.x === was.x && r.w === was.w, o.f + ': as before 0.28.0 (' + S(was) + ')', S(r));
        else ok(S(r) !== S(was), o.f + ': a low window: the frame scaled now (was ' + S(was) + ')', S(r));
    });
    // a window wider than the frame's at 0.785, as low: as wide as the frame, the car still at 75 %
    const wide = hostRect({ widgets: [{ holeWhen: 'mapUp', hole: [400, 200, 912, 312], holeInset: 6 }] });
    ok(wide.src_w === 1088 && wide.src_x === 0 && Math.abs((CAR[1] - wide.src_y) / wide.src_h - 0.75) < 0.01, 'a low window wider than 854 px: the frame\'s whole width, the car at 75 %', S(wide));
    ok(hostRect({ widgets: [{ holeWhen: 'mapUp', hole: [0, 0, 60, 30] }] }) === null, 'a window under 64x32: no host');
})();

/* ---------------- 6. Track's nav widget ---------------- */
(function () {
    const L = track();
    const nav = L.widgets.find((w) => w.type === 'nav'), frame = L.widgets.find((w) => w.holeWhen === 'mapUp');
    const r = hostRect(L);
    const rad = Math.max(0, (frame.holeRadius || 0) - 0);
    const cornerIn = (px, py) => {
        // the window's rounded corners: a point is inside when it is inside the rect less the corner circles
        const cx = Math.min(Math.max(px, r.x + rad), r.x + r.w - rad), cy = Math.min(Math.max(py, r.y + rad), r.y + r.h - rad);
        return Math.hypot(px - cx, py - cy) <= rad;
    };
    const inside = nav.x >= r.x && nav.y >= r.y && nav.x + nav.w <= r.x + r.w && nav.y + nav.h <= r.y + r.h && cornerIn(nav.x, nav.y);
    ok(inside && nav.x - r.x <= 8 && nav.y - r.y <= 8, 'Track nav: in the map window\'s top-left corner, inside its rounded inner rect', [nav.x, nav.y, nav.w, nav.h].join(','));
    ok(nav.w === 200 && nav.h === 76, 'Track nav: the picture\'s own size (200x76: no scaling)');
    // the car in the window: (535, 350) of the frame through the part
    const carX = r.x + (CAR[0] - r.src_x) * r.w / r.src_w, carY = r.y + (CAR[1] - r.src_y) * r.h / r.src_h;
    ok(!(carX + 30 > nav.x && carX - 30 < nav.x + nav.w && carY + 30 > nav.y && carY - 30 < nav.y + nav.h), 'Track nav: clear of the car (at ' + Math.round(carX) + ',' + Math.round(carY) + ' in the window)');
    ok(HudApp.prototype._connOf(nav) === HudApp.prototype._connOf(frame) && nav.class === 'overlay' && nav.z >= 20, 'Track nav: on the map window\'s connection, class overlay: over the hosted map');
    ok(nav.showWhen === 'mapUp' && nav.toggle === undefined && nav.align === 'left' && nav.plate === true && nav.brief === true,
        'Track nav: showWhen mapUp, no toggle (the directions setting is the HUD\'s), from the left, on a plate, brief', J(nav));
    ok(L.mapLive === true && !L.widgets.some((w) => typeof w.toggle === 'string' && w.toggle.indexOf('mapUp') >= 0), 'Track: still mapLive (no widget toggled on mapUp: the window opens without a rebuild)');
    // the strip row goes where the engine puts it (the rebuild: the connection with the fewest pixels not over 8 layers)
    const budgetOf = (ws) => {
        let best = null;
        for (let ci = 0; ci < 4; ci++) {
            const list = ws.map((w) => (w.stripRow ? Object.assign({}, w, { conn: ci }) : w));
            const b = HudApp.planBudget(list, [1920, 720], L.packWaste);
            if (b.counts.some((k) => k > 8)) continue;
            if (!best || b.imageBytes < best.imageBytes) best = b;
        }
        return best;
    };
    const was = budgetOf(L.widgets.filter((w) => w.type !== 'nav')), now = budgetOf(L.widgets);
    ok(!!now && now.counts.every((k) => k <= 8) && now.counts[0] === was.counts[0] + 1 && now.counts.slice(1).join() === was.counts.slice(1).join(),
        'Track: at most 8 layers on each connection with the nav, one more on the window\'s connection (' + (was && was.counts.join(' + ')) + ' -> ' + (now && now.counts.join(' + ')) + ')');
    ok(now.imageBytes - was.imageBytes === 200 * 76 * 8 && now.imageBytes < 16 * 1024 * 1024 * 0.6, 'Track: the nav costs 119 KiB of pixel memory (' + (now.imageBytes / 1048576).toFixed(1) + ' MiB in all)');
    const gen = path.resolve(ROOT, '..', 'layouts', 'make_track.py');
    if (fs.existsSync(gen)) {
        const py = fs.readFileSync(gen, 'utf8');
        ok(/'type': 'nav'/.test(py) && /'showWhen': 'mapUp'/.test(py) && /'plate': True/.test(py) && /'brief': True/.test(py) && !/navDirections/.test(py),
            'layouts/make_track.py makes the same nav widget (keep track.json and the script in step)');
    } else console.log('skip layouts/make_track.py: not next to this repository');
})();

/* ---------------- 7. every toggle names a key its engine sees ---------------- */
(function () {
    const APP = path.join(ROOT, 'apps', 'cat_clusters');
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    // main.js's constants, read from its source (requiring it would start the kit)
    const fromMain = (name) => {
        const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), at = src.indexOf('const ' + name + ' =');
        if (at < 0) return undefined;
        let j = src.indexOf('=', at) + 1;
        while (/\s/.test(src[j])) j++;
        const open = src[j], close = open === '{' ? '}' : ']';
        let depth = 0, k = j;
        for (; k < src.length; k++) {
            if (src[k] === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
            if (src[k] === open) depth++;
            else if (src[k] === close && --depth === 0) break;
        }
        try { return require('vm').runInNewContext('(' + src.slice(j, k + 1) + ')'); } catch (e) { return undefined; }
    };
    const ENGINES = fromMain('ENGINES'), SHARED_KEYS = fromMain('SHARED');
    if (!ok(!!ENGINES && Array.isArray(SHARED_KEYS), 'main.js: ENGINES and SHARED read')) return;
    const schema = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).settings;
    const store = { schema, get: (k) => { const it = schema.find((x) => x.key === k); return it ? it.default : undefined; },
        item: (k) => schema.find((x) => x.key === k), onChange() {} };
    const STATES = ['mapUp', 'alertUp', 'alertRed', 'alertAmber', 'ribScale'];   // hud.js setting() answers them itself
    [['cluster', 'panel'], ['hud', 'hud']].forEach((e) => {
        const view = new SettingsView(store, { prefix: ENGINES[e[0]].prefix, own: ENGINES[e[0]].own, shared: SHARED_KEYS });
        const dir = path.join(APP, e[1], 'layouts'), bad = [];
        let n = 0;
        fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).forEach((f) => {
            (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).widgets || []).forEach((w) => {
                if (typeof w.toggle !== 'string') return;
                n++;
                const k = w.toggle.replace(/^!/, '').split('=')[0];
                if (!view.item(k) && STATES.indexOf(k) < 0) bad.push(f + ' ' + w.id + ': ' + w.toggle);
            });
        });
        ok(!bad.length && n > 0, 'every ' + e[0] + ' layout\'s toggle names a key the ' + e[0] + ' engine sees (' + n + ' toggles)', bad.join('; '));
    });
    const cv = new SettingsView(store, { prefix: ENGINES.cluster.prefix, own: ENGINES.cluster.own, shared: SHARED_KEYS });
    ok(cv.item('navDirections') === undefined && cv.get('navDirections') === undefined, 'the cluster engine does not see navDirections (the HUD\'s setting): a toggle on it would always be on');
})();

wazeFile().then(() => {
    console.log((failed ? 'FAILED ' : 'all ok ') + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}, (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
