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
 *      no toggle, the layer budget kept; and design/make_track.py (in the repository since 0.36) says the same.
 *   6b. (0.30.0) Track's warm-up line in the bottom strip (its sheet still 894x37, under the map window, so seen with it
 *      open; right of BMW's seat-belt light, no Track text under it, its longest lines in its box), no cold_note, the
 *      tyres' "tyreTone", 6 + 7 + 8 + 8 layers (7 + 7 + 8 + 8 with the map's dark layer; 0.34.0: the G-ball in the music /
 *      trip box, the tyre heads 148 px); the generator says the same.
 *   7. Every layout's "toggle" names a key its engine sees: the real SettingsView over app.json's settings with
 *      main.js's own and shared lists (the cluster engine never sees a HUD key such as navDirections), or a state
 *      hud.js setting() answers (mapUp, alertUp, alertRed, alertAmber, ribScale).
 *   8. (0.30.0) The arrival: nav.js decodeDest on the value as the car sends it (the time, the time left, the distance in
 *      km / m / miles / "4,5"; "no route", time.invalid, 0 and over 4 days: none), eta's check of the hour against the
 *      local time (agrees: its hour; off by whole quarter hours: the local time + the time left; 7 min off or no local
 *      time: none), the minutes counting down, the event list's distance as a fallback, the route's end and another phone:
 *      none, its start keeps it; the words (24 / 12 hours, MIN / H, KM / M / MI); the log gets the member names once and
 *      never a value; Track's {{mapHead}} (MAP without a route, ARRIVE ... with one, _localOffset() null: no ARRIVE) in
 *      340 px of the head font; the HUD's {{eta}} the same text, only in Daily 480x240, drawn as much of it as fits its
 *      box ("dropTail": ARRIVE and the hour kept, the parts after them dropped from the end). 8d (I2, the integration): the same
 *      on the engine's own _localOffset() over a real car_clock.js: the car's +60 (ARRIVE 12:04 with 11:47 on the screen),
 *      no clock or none said yet (--:--, no ARRIVE), the zone set by hand still leading (the arrival by it, as the screen).
 *   9. (0.30.0) "Map at night" on a real engine (Track, a stand-in cluster-render): 100 %: no layer; 80 %: map_dim under
 *      the window's frame on its connection over the whole hole, alpha 0 by day, 0.2 at night (60 %: 0.4) by the minute
 *      timer's uniform alone (no rebuild, the same layers), whatever "Darker at night" says; mapLive kept; 7 + 7 + 8 + 8
 *      layers, 8 at most with the DEMO tag; none with the map out of the theme. I4 / I6 (the integration): with a real
 *      car_clock.js, the zone set by hand (10012) or the car's +60 alone: the sun at 48, 10 (night at 21:00 local), Track
 *      30 layers, 8 a connection at most; no time known (no clock, or nothing from the car yet): no place, never night.
 *  10. (0.36) nav.js wocMetres (the shown text as metres and its display step: m, km with and without a decimal, mi with
 *      a fraction or a decimal, yd, ft, a decimal comma, none) and routeOf (the route gate's and the recorder's turn):
 *      Maps on cluster 0.19's five fields (v1) and 0.20's turn format 2 (kind from turn_kind, an LHT roundabout, the
 *      angle, side, state, the next turn), the age (turn_age_ms or turn_m_age_ms plus the file's), the exit and angle
 *      as -179..180 (none outside -360..720), its own metres only with ownM (WOC_OWN_M off in 0.36), nothing for none,
 *      -1, no turn or no object, never a throw; waze.js keeps the format 2 fields.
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
// a data folder shared/panel (shared/hud) is apps/cat_clusters/panel (hud), as the build lays it out: the fonts (0.30.0)
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(ROOT, 'apps', 'cat_clusters', path.basename(dir)) : dir);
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
    ok(said() === 'streamLost/false/false/the phone\'s map is lost: reconnect the phone', 'waze.js: reason "Stream lost" (idle): streamLost, not ok, "the phone\'s map is lost: reconnect the phone" (0.32: our own words)', said());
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
    const gen = path.join(ROOT, 'design', 'make_track.py');   // 0.36: in the repository (D10)
    if (fs.existsSync(gen)) {
        const py = fs.readFileSync(gen, 'utf8');
        ok(/'type': 'nav'/.test(py) && /'showWhen': 'mapUp'/.test(py) && /'plate': True/.test(py) && /'brief': True/.test(py) && !/navDirections/.test(py),
            'design/make_track.py makes the same nav widget (keep track.json and the script in step)');
    } else ok(false, 'design/make_track.py is in the repository (0.36)', gen);
    const dev = (() => { try { return fs.readFileSync(path.join(ROOT, 'docs', 'DEVELOPING.md'), 'utf8'); } catch (e) { return ''; } })();
    ok(/`design\/make_track\.py`, in this repository/.test(dev) && !/layouts\/make_track\.py|design\/gen_/.test(dev),
        'docs/DEVELOPING.md names design/make_track.py in the repository (0.36), no generator outside it');
})();

/* ---------------- 6b. Track 0.30.0: the warm-up line, the map head, the tyres, the layer budget ---------------- */
(function () {
    const L = track(), W = (id) => L.widgets.find((w) => w.id === id);
    const wl = W('warm_line'), hole = L.widgets.find((w) => w.holeWhen === 'mapUp').hole;
    ok(!!wl && wl.text === '{{warmLine}}' && wl.stripRow === 'l' && wl.font === 'head' && wl.color === 'fg' && J(wl.warmFrom) === J(['oil', 'gearboxOil']) &&
        wl.x === 634 && wl.y === 678 && wl.w === 336 && wl.h === 27 && wl.showWhen === undefined && wl.toggle === undefined,
        'Track warm_line: {{warmLine}} in the bottom strip (634,678 336x27, font head, its own colour), asking for the gearbox ("warmFrom"), always shown', J(wl));
    ok(wl.y >= hole[1] + hole[3] && wl.x >= W('strip_ampm').x + W('strip_ampm').w && wl.x + wl.w <= W('strip_range').x,
        'Track warm_line: under the map window (seen with it open), between the clock and the range');
    // BMW draws its seat-belt light over the strip (shared/visible.js BELT): no text of Track's under it (the review's
    // L-1: "WARM" read "ARM"); the longest warm-up lines fit their box in its font (°F, below zero)
    const visible = require(path.join(SHARED, 'visible.js')), pt = require(path.join(SHARED, 'hud_text.js')).of('panel');
    const belted = visible.checkItems(L.widgets.filter((w) => w.type === 'text'), 'panel').filter((x) => x.kind === 'belt').map((x) => x.id);
    const lines = ['WARM-UP · OIL 54° · GEARBOX 22°', 'WARM-UP · OIL 175° · GEARBOX 199°', 'WARM-UP · OIL -25° · GEARBOX -25°', 'WARM'];
    const lw = lines.map((t) => Math.ceil(pt.measure(t, wl.font, wl.spacing || 0)));
    ok(!belted.length && visible.BELT[0] === 587 && visible.BELT[2] === 626 && wl.x > visible.BELT[2] && lw.every((x) => x <= wl.w),
        'Track: no text under BMW\'s seat-belt light (x 587..626); the warm-up line right of it, its longest (' + lw.join(' / ') + ' px) in ' + wl.w + ' px', belted.join(' '));
    ok(!W('cold_note') && !L.widgets.some((w) => /\{\{coldNote\}\}/.test(String(w.text || ''))), 'Track: no cold_note (the warm-up line took its job)');
    ok(['FL', 'FR', 'RL', 'RR'].every((c) => W('t' + c + '_p') && W('t' + c + '_p').tyreTone === c), 'Track: each tyre\'s pressure coloured by its corner ("tyreTone")');
    // the strip row's sheet stays 894x37; the layers as before (one fewer on connection 1 without cold_note) and 7 + 7 + 8 + 8
    // with the map's dark layer (map_dim: what _rebuildInner adds at "mapNight" under 100 %)
    const best = (ws) => {
        let b = null;
        for (let ci = 0; ci < 4; ci++) {
            const list = ws.map((w) => (w.stripRow ? Object.assign({}, w, { conn: ci }) : w));
            const p = HudApp.planBudget(list, [1920, 720], L.packWaste);
            if (p.counts.some((k) => k > 8)) continue;
            if (!b || p.imageBytes < b.imageBytes) b = p;
        }
        return b;
    };
    const plain = best(L.widgets), frame = L.widgets.find((w) => w.holeWhen === 'mapUp');
    const dim = { id: 'map_dim', type: 'fill', class: 'content', z: frame.z - 1, conn: HudApp.prototype._connOf(frame), x: hole[0], y: hole[1], w: hole[2], h: hole[3], color: [0, 0, 0, 0], mapDim: true };
    const withDim = best([dim].concat(L.widgets));
    const sheet = plain.plan.find((e) => e.kind === 'sheet' && e.members.some((m) => m.id === 'warm_line'));
    ok(!!sheet && sheet.x === 185 && sheet.y === 672 && sheet.w === 894 && sheet.h === 37 && sheet.members.every((m) => m.stripRow === 'l'),
        'Track: the strip row\'s sheet with the warm-up line stays 185,672 894x37', sheet && [sheet.x, sheet.y, sheet.w, sheet.h, sheet.members.map((m) => m.id).join(' ')].join(' '));
    // 0.34.0: the G-ball (gball on connection 2, its words on 1) and the tyre heads at 148 px (their temperatures in the tyres' sheet)
    ok(plain.counts.join(' + ') === '6 + 7 + 8 + 8' && withDim.counts.join(' + ') === '7 + 7 + 8 + 8',
        'Track: 6 + 7 + 8 + 8 layers, 7 + 7 + 8 + 8 with the map\'s dark layer (one left on connection 0 and one on 1)', plain.counts.join(' + ') + ' / ' + withDim.counts.join(' + '));
    const gen = path.join(ROOT, 'design', 'make_track.py');   // 0.36: in the repository (D10)
    if (fs.existsSync(gen)) {
        const py = fs.readFileSync(gen, 'utf8');
        ok(/'warm_line', 634, 678, 336, 27, '\{\{warmLine\}\}', 'head', 'fg', 'center'/.test(py) && /warmFrom=\['oil', 'gearboxOil'\]/.test(py) && /stripRow='l'/.test(py) &&
            /'\{\{mapHead\}\}', 340/.test(py) && /'tyreTone': t/.test(py) && /if w\['id'\] == 'speed_unit' and not STOCK:/.test(py) && !/navDirections/.test(py) &&
            /TYRE_HEAD_W = 160 if STOCK else 148/.test(py) && /def gball_widgets\(\)/.test(py) && /'!gBall=never'/.test(py) &&
            /SHOW_MEDIA = 'media' if STOCK else \['media', '!gBall'\]/.test(py),
            'design/make_track.py makes the same warm_line, map_head ({{mapHead}}, 340), tyreTone, drops cold_note, and (0.34.0) the G-ball with the 148 px tyre heads (keep track.json and the script in step)');
    } else ok(false, 'design/make_track.py is in the repository (0.36)', gen);
})();

/* ---------------- 9. "Map at night" (0.30.0): map_dim on Track, its alpha by night and day ---------------- */
async function mapNight() {
    const sun = require(path.join(SHARED, 'sun.js'));
    const APP = path.join(ROOT, 'apps', 'cat_clusters'), APPJ = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const fromMain = (name) => {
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
    };
    const ENG = fromMain('ENGINES'), SK = fromMain('SHARED');
    ok(ENG.cluster.own.indexOf('mapNight') >= 0 && ENG.hud.own.indexOf('mapNight') < 0, 'main.js: "mapNight" is the cluster\'s own setting');
    const item = APPJ.settings.find((s) => s.key === 'c_mapNight'), mi = APPJ.settings.findIndex((s) => s.key === 'c_mapInTheme');
    ok(item && item.type === 'choice' && item.default === 100 && J(item.options) === J([[100, '100 %'], [80, '80 %'], [60, '60 %']]) && item.label === 'Cluster: Map at night' &&
        APPJ.settings[mi + 1] === item, 'app.json c_mapNight: 100 % / 80 % / 60 %, 100 by default, "Cluster: Map at night", right after c_mapInTheme', J(item));
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    const crc = require(path.join(SHARED, 'cluster_render_client.js')), CR = crc.ClusterRender || crc;
    const open0 = CR.prototype._open, write0 = CR.prototype._write, realNow = Date.now;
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
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navchk-dim-'));
    const made = [];
    const engine = async (values, clock) => {
        const store = new Store(APPJ.settings, Object.assign({ c_hudLayout: 'track', c_on: true, c_byMode: false, c_mapInTheme: true, demo: 'off' }, values));
        const settings = new SettingsView(store, { prefix: 'c_', own: ENG.cluster.own, shared: SK });
        const all = APPJ.config || {}, config = {};
        Object.keys(all).forEach((k) => { if (!ENG[k]) config[k] = all[k]; });
        Object.assign(config, all.cluster);
        const signals = { watch: () => Promise.resolve({ available: false, proxy: null, error: null, shutdown: () => Promise.resolve() }), proxy: () => Promise.reject(new Error('none')),
            call: () => Promise.reject(new Error('none')), set: () => Promise.reject(new Error('none')), on: () => Promise.resolve(), onAvailable: () => Promise.resolve(), hasNative: () => false };
        const lines = [];
        const h = new HudApp({ log: { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('E ' + s), debug() {} }, settings, signals,
            spec: Object.assign({}, APPJ, { id: 'cat_clusters', config }), dataDir: fs.mkdtempSync(path.join(tmp, 'd')), clock: clock || null });
        const at = h._clientAt.bind(h);
        h._clientAt = (i) => { const c = at(i); h.clients.forEach((x) => { if (!x.sock) { x.closed = false; x._open(); } }); return c; };
        h.client.closed = false; h.client._open();
        for (let i = 0; i < 20 && h.activeName !== 'track'; i++) await settle();
        await settle();
        made.push(h);
        return { h, store, lines };
    };
    try {
        // a day and a night at the engine's own place (its _sunPlace: a clock that knows the car's zone)
        const known = { offset: () => 60, source: () => 'car', place: () => ({ lat: 48, lon: 10 }), carNow: () => null, mismatch: () => null, onChange: () => () => {} };
        const probe = await engine({ c_mapNight: 100 }, known);
        const place = probe.h._sunPlace();
        let day = null, night = null;
        for (let t = Date.UTC(2026, 11, 16, 0, 0); t < Date.UTC(2026, 11, 17, 0, 0) && (day === null || night === null); t += 15 * 60000) {
            if (sun.isNight(t, place[0], place[1])) { if (night === null && day !== null) night = t; } else if (day === null) day = t;
        }
        ok(day !== null && night !== null && night > day, '9: a day and a night (by sun.js at ' + place.map((v) => v.toFixed(1)).join(', ') + ')', [day, night].map((t) => t && new Date(t).toISOString()).join(' '));
        ok(!probe.h.shown.some((w) => w.id === 'map_dim') && !probe.h.widgets.has('map_dim') && probe.h._mapNight() === 0, '9: 100 %: no dark layer at all (the map as it was)');
        Date.now = () => day;
        const X = await engine({ c_mapNight: 80 }, known);
        const h = X.h, frame = h.shown.find((w) => w.holeWhen === 'mapUp'), dw = h.shown.find((w) => w.id === 'map_dim'), x = h.widgets.get('map_dim');
        ok(!!dw && dw.type === 'fill' && dw.class === 'content' && dw.z === frame.z - 1 && h._connOf(dw) === h._connOf(frame) &&
            J([dw.x, dw.y, dw.w, dw.h]) === J(frame.hole) && J(dw.color) === J([0, 0, 0, 0]) && !!x && !!x.ref,
            '9: 80 %: map_dim, a fill under the window\'s frame (z ' + dw.z + '), on its connection (' + h._connOf(dw) + '), over the whole hole', J(dw));
        ok(h.mapLive === true && !h.shown.some((w) => typeof w.toggle === 'string' && /mapUp/.test(w.toggle)), '9: Track still opens its window without a rebuild (mapLive)');
        const sent = [];
        const u0 = x.c.uniform;
        x.c.uniform = function (ref, name, v, o) { if (ref === x.ref && name === 'u_color') sent.push(v.slice()); return u0.call(this, ref, name, v, o); };
        ok(x.dimA === 0 && h._mapNight() === 0, '9: by day: alpha 0', String(x.dimA));
        let rebuilds = 0;
        const rb = h._rebuildInner.bind(h);
        h._rebuildInner = () => { rebuilds++; return rb(); };
        const refs0 = h._layerRefs().map((r) => r.key).join(' ');
        Date.now = () => night;
        h._mapDimTick(); h._mapDimTick();
        const atNight = J(sent);
        Date.now = () => day + 86400000;
        h._mapDimTick();
        ok(atNight === J([[0, 0, 0, 0.2]]) && J(sent[sent.length - 1]) === J([0, 0, 0, 0]) && sent.length === 2 && rebuilds === 0 && h.widgets.get('map_dim') === x &&
            h._layerRefs().map((r) => r.key).join(' ') === refs0, '9: sunset: alpha 0.2 (80 %) by the uniform alone, once; sunrise: 0; no rebuild, the same layers', J(sent) + ' rebuilds ' + rebuilds);
        h._rebuildInner = rb;
        Date.now = () => night;
        X.store.set('c_nightDim', 'off');
        await settle();
        ok(h._mapNight() === 0.2 && h.widgets.get('map_dim').dimA === 0.2, '9: "Darker at night" off: the map still dims (its own setting)', String(h._mapNight()));
        X.store.set('c_mapNight', 60);
        await settle();
        ok(h.widgets.get('map_dim').dimA === 0.4 && h._mapNight() === 0.4, '9: 60 %: alpha 0.4 at night');
        // the layers: 7 + 7 + 8 + 8 with the DEMO tag (the engine puts the strip row and the tag where they cost least; 0.34.0: the G-ball)
        const counts = {};
        h._layerRefs().forEach((r) => { counts[r.ci] = (counts[r.ci] || 0) + 1; });
        const tag = h.widgets.get('demo_tag'), list = [0, 1, 2, 3].map((i) => counts[i] || 0);
        ok(list.join(' + ') === '7 + 7 + 8 + 8' && !!tag, '9: Track with the dark layer and the DEMO tag: 7 + 7 + 8 + 8 (8 at most a connection)',
            J([counts, tag && tag.ci, h.shown.filter((w) => w.stripRow).map((w) => w.conn)[0]]));
        X.store.set('c_mapInTheme', false);
        await settle();
        ok(!h.widgets.has('map_dim'), '9: the map not in the theme: no dark layer');
        ok(/this\._mapDimTick\(\)/.test(HudApp.prototype.start.toString().split('theme check')[1] || ''), '9: the minute timer (theme check) sets the alpha, before its wait for a stop');
        ok(!X.lines.some((l) => /^E /.test(l)) && !probe.lines.some((l) => /^E /.test(l)), '9: no errors logged', X.lines.filter((l) => /^E /.test(l)).slice(0, 2).join(' | '));
        // I4 / I6 (0.30.0 integration): the night by the car's clock (car_clock.js place(), as main.js hands it to the
        // engines). The zone set by hand before 0.30.0 (10012, Central Europe) and the car's +60 alone both put the sun at
        // 48, 10: 21:00 there on Dec 16 is night (alpha 0.2 at 80 %), 12:00 day (0); an engine with no time known has no
        // place and no night (not the middle of the US). Track with it: 30 layers, 8 a connection at most, the DEMO tag.
        const CarClock = require(path.join(SHARED, 'car_clock.js'));
        const clockOf = (raw, car) => {
            const hooks = {};
            const hub = { watch: (iface, inst, hs) => { if (iface === 'de.bmw.infotainment.KombiIF' && inst === '1') Object.assign(hooks, hs); return Promise.resolve({}); } };
            const kc = new CarClock({ hub, settings: { get: (k) => raw[k] }, dataDir: fs.mkdtempSync(path.join(tmp, 'k')), log: { info() {}, warn() {}, error() {} } });
            if (typeof car === 'number') {
                const d = new Date(Date.now() - 4000 + car * 60000);
                hooks.statusShowTimeDate({ displayHour: d.getUTCHours(), displayMinute: d.getUTCMinutes(), displaySecond: d.getUTCSeconds(), displayDateDay: d.getUTCDate(),
                    displayDateWeekDay: 3, displayDateMonth: d.getUTCMonth() + 1, displayDateYear: d.getUTCFullYear(), statusDisplayClockTimeDate: 1 });
            }
            return kc;
        };
        const EVE = Date.UTC(2026, 11, 16, 20, 0), NOON = Date.UTC(2026, 11, 16, 11, 0);
        Date.now = () => EVE;
        const cases = [['the zone set by hand (10012), the car silent', { timeZone: 10012 }, null, 'manual'], ['the car\'s +60 alone', {}, 60, 'car']];
        for (const k of cases) {
            const kc = clockOf(k[1], k[2]);
            const E = await engine(Object.assign({ c_mapNight: 80 }, k[1]), kc);
            const sp = E.h._sunPlace(), night = E.h._mapNight(), x = E.h.widgets.get('map_dim');
            Date.now = () => NOON;
            const day = E.h._mapNight();
            Date.now = () => EVE;
            const per = {};
            E.h._layerRefs().forEach((r) => { per[r.ci] = (per[r.ci] || 0) + 1; });
            const counts = [0, 1, 2, 3].map((i) => per[i] || 0), sum = counts.reduce((a, b) => a + b, 0);
            ok(kc.source() === k[3] && kc.offset() === 60 && sp[0] === 48 && sp[1] === 10 && night === 0.2 && day === 0 && !!x && x.dimA === 0.2,
                'I4 map at night by the car\'s clock, ' + k[0] + ': the sun at 48, 10, 21:00 local night (0.2 at 80 %), noon day (0)', J([kc.source(), kc.offset(), sp, night, day, x && x.dimA]));
            ok(sum === 30 && Math.max.apply(null, counts) <= 8 && !!E.h.widgets.get('demo_tag') && E.h.activeName === 'track',
                'I6 Track with the car\'s clock and the map\'s dark layer at 80 %: 30 layers, ' + counts.join(' + ') + ', 8 a connection at most, the DEMO tag', J(per));
            ok(!E.lines.some((l) => /^E /.test(l)), 'I4 ' + k[0] + ': no errors logged', E.lines.filter((l) => /^E /.test(l)).slice(0, 2).join(' | '));
        }
        // no time known (no clock, or one the car has not spoken to and nothing kept): no place, day; at 07:30 and 11:00
        // UTC too, night in the middle of the US (the old guess) and morning in Europe (the review's C-3)
        const N = await engine({ c_mapNight: 80, c_nightDim: 'auto' }), Q = await engine({ c_mapNight: 80, c_nightDim: 'auto' }, clockOf({}, null));
        const seen = [];
        [EVE, Date.UTC(2026, 11, 17, 7, 30), Date.UTC(2026, 11, 17, 11, 0), Date.UTC(2027, 5, 17, 9, 0)].forEach((t) => {
            Date.now = () => t;
            [N, Q].forEach((E) => seen.push([E.h._sunPlace(), E.h._mapNight(), E.h._nightDim(), E.h._sunNight()].map(String).join(' ')));
        });
        Date.now = () => EVE;
        ok(seen.length === 8 && seen.every((x) => x === 'null 0 false false') && sun.isNight(Date.UTC(2026, 11, 17, 7, 30), 39.8, -98.6) && Q.h.ctx.clock.place() === null,
            'I4 no time known (no clock; a clock with nothing from the car): no place, never night: the map not dimmed at 07:30 or 11:00 UTC (night in the middle of the US), nor in June', seen.join(' | '));
    } finally {
        Date.now = realNow;
        made.forEach((h) => { try { h.stop(); } catch (e) { /* stopped */ } });
        CR.prototype._open = open0; CR.prototype._write = write0;
    }
}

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

/* ---------------- 8. the arrival (0.30.0): finalDestinationInfo, eta, etaText ---------------- */
// as the car decodes it: waze-on-cluster's fixed part (Dec 13 2026: 1020 s left, 12:04:30 local) and the distance
const DEST = (o) => Object.assign({ delayTime: 0, delayStatus: 0, travelTime: 1020, timeOffset: { valid: false, timeZoneOffset: 60, daylightSavingOffset: 0 },
    date: { invalid: false, year: 2026, month: 12, day: 13 }, time: { invalid: false, hour: 12, minute: 4, seconds: 30 },
    formattedDistance: { distance: '12', unit: 'KM', rawDistance: 12000 } }, o || {});
// 10:47:30 UTC on Dec 13 2026 (11:47:30 at UTC+1): 1020 s on is 12:04:30
const WALL = Date.UTC(2026, 11, 13, 10, 47, 30);
function withWall(ms, fn) { const real = Date.now; Date.now = () => ms; try { return fn(); } finally { Date.now = real; } }
(function () {
    const d = Nav.decodeDest(DEST());
    ok(d && d.travel === 1020 && J(d.hm) === J({ h: 12, m: 4, s: 30 }) && d.dist && d.dist.dist === '12' && d.dist.unit === 'km',
        'decodeDest: the value as the car sends it: 1020 s, 12:04:30, 12 km', J(d));
    const nested = Nav.decodeDest({ travelTime: 600, estimatedArrivalTime: { date: { invalid: 0, year: 2026, month: 12, day: 13 }, time: { invalid: 0, hour: 9, minute: 5 } },
        formattedDistance: { distance: '850', unit: 'METER' } });
    ok(nested && J(nested.hm) === J({ h: 9, m: 5, s: 0 }) && Nav.metres(nested.dist) === 850, 'decodeDest: the time nested deeper (estimatedArrivalTime), no seconds, 850 m', J(nested));
    const m = (fd) => { const x = Nav.decodeDest(DEST({ formattedDistance: fd })); return x && x.dist ? Math.round(Nav.metres(x.dist)) : null; };
    ok(m({ distance: '12', unit: 'KM' }) === 12000 && m({ distance: '850', unit: 4 }) === 850 && m({ distance: '4,5', unit: 'KM' }) === 4500 &&
        m({ distance: '7.5', unit: 'MILE_UK' }) === 12070 && m({ distance: '7.5', unit: 'MILE_US' }) === 12070 && m({ distance: '12', unit: 'NONE' }) === null && m(undefined) === null,
        'decodeDest distance: KM, METER (by number), "4,5" km, miles; unit NONE or none: no distance');
    ok(Nav.decodeDest(DEST({ travelTime: 0xffffffff, time: { invalid: true, hour: 0, minute: 0, seconds: 0 } })) === null, 'decodeDest: "no route" (ffffffff, time invalid): none');
    ok(Nav.decodeDest(DEST({ time: { invalid: true, hour: 12, minute: 4, seconds: 30 } })) === null && Nav.decodeDest(DEST({ time: { invalid: 1, hour: 12, minute: 4 } })) === null,
        'decodeDest: time.invalid set (true or 1): none');
    ok(Nav.decodeDest(DEST({ travelTime: 0 })) === null && Nav.decodeDest(DEST({ travelTime: 4 * 86400 + 1 })) === null && !!Nav.decodeDest(DEST({ travelTime: 4 * 86400 })) &&
        Nav.decodeDest(DEST({ travelTime: 'x' })) === null, 'decodeDest: travelTime 0 or over 4 days: none (4 days still)');
    ok(Nav.decodeDest(DEST({ time: { invalid: false, hour: 24, minute: 0 } })) === null && Nav.decodeDest(null) === null && Nav.decodeDest('x') === null && Nav.decodeDest({}) === null,
        'decodeDest: an hour out of range, nothing, a string: none');

    // the tracker: a CarPlay route, the value, the local time's offset
    const T = Nav.Tracker();
    const carplay = (on, t) => T.field('carplay', 'projectedGuidanceActive', on, t);
    const feed = (v, t, wall) => withWall(wall === undefined ? WALL : wall, () => T.field('guidance', 'finalDestinationInfo', v, t));
    feed(DEST(), 1000);
    carplay(true, 1500);
    let e = T.eta(2000, 60);
    ok(e && e.arrive === 12 * 60 + 4 && e.left === 17 && e.dist === 12000, 'eta: the hour agrees with the local time + the time left: ARRIVE 12:04, 17 min, 12 km (kept over the route\'s start)', J(e));
    e = T.eta(2000 + 5 * 60000, 60);
    ok(e.left === 12 && e.arrive === 724, 'eta: the minutes count down between values by the steady clock (5 min later: 12)', J(e));
    feed(DEST({ time: { invalid: false, hour: 13, minute: 4, seconds: 30 } }), 3000);
    e = T.eta(3000, 60);
    ok(e.arrive === 724, 'eta: the value an hour off (another time zone): the local time + the time left (12:04)', J(e));
    feed(DEST({ time: { invalid: false, hour: 12, minute: 11, seconds: 30 } }), 4000);
    e = T.eta(4000, 60);
    ok(e && e.arrive === null && e.left === 17 && e.dist === 12000, 'eta: 7 min off: no arrival time (the minutes and the distance still)', J(e));
    feed(DEST(), 5000);
    e = T.eta(5000, null);
    ok(e && e.arrive === null && e.left === 17, 'eta: the local time not known: no arrival time', J(e));
    feed(DEST({ formattedDistance: undefined }), 6000);
    T.events({ viewContent: [{ eventsInView: [{ intersection: { direction: 'LEFT', distanceToDestination: 9300, formattedDistance: { distance: '300', unit: 'METER' } } }] }] }, 6000, 5900);
    ok(T.eta(6500, 60).dist === 9300 && T.eta(6000 + Nav.STALE_MS + 1, 60).dist === null, 'eta: no distance in the value: the event list\'s distance to the destination while its turn is fresh, then none');
    carplay(false, 7000);
    ok(T.eta(7000, 60) === null, 'eta: the route ended: none');
    carplay(true, 8000);
    ok(T.eta(8000, 60) === null, 'eta: a new route: nothing old until its own value comes');
    feed(DEST(), 9000);
    T.field('guidance', 'guidingProvider', 'CAR_PLAY', 9100);
    const before = T.eta(9200, 60);
    T.field('androidauto', 'projectedGuidanceActive', true, 9300); carplay(false, 9300);
    T.field('guidance', 'guidingProvider', 'ANDROID_AUTO', 9400);
    ok(!!before && T.eta(9500, 60) === null, 'eta: another phone takes the route over: none', J(before));
    const N = Nav.Tracker();
    withWall(WALL, () => N.field('guidance', 'finalDestinationInfo', DEST(), 0));
    ok(N.eta(0, 60) === null, 'eta: no route (routing() false): none');
    withWall(WALL, () => N.field('carplay', 'projectedGuidanceActive', true, 10));
    withWall(WALL, () => N.field('guidance', 'finalDestinationInfo', DEST({ travelTime: 0xffffffff, time: { invalid: true, hour: 0, minute: 0, seconds: 0 } }), 20));
    ok(N.eta(30, 60) === null, 'eta: "no route" after an arrival: none');

    // the words
    const E = (arrive, left, dist) => ({ arrive, left, dist });
    const tx = (e2, h12, us) => { const t = Nav.etaText(e2, h12, us); return [t.at, t.left, t.dist].join('|'); };
    ok(tx(E(18 * 60 + 42, 23, 12000)) === '18:42|23 MIN|12 KM' && tx(E(18 * 60 + 42, 23, 12000), true) === '6:42 PM|23 MIN|12 KM' &&
        tx(E(42, 5, 850), true) === '12:42 AM|5 MIN|850 M' && tx(E(7 * 60, 65, 4500)) === '07:00|1 H 05|4.5 KM' && tx(E(null, 1, 9960)) === '|1 MIN|10 KM' &&
        tx(E(600, 130, 12070), false, true) === '10:00|2 H 10|7.5 MI' && tx(E(600, 3, 26000), false, true) === '10:00|3 MIN|16 MI' && tx(E(600, 3, null)) === '10:00|3 MIN|',
        'etaText: 18:42 / 6:42 PM, MIN / H, km from 10 whole, under 10 with a point, under 1 km in m (to 10), miles in us');
})();

/* ---------------- 8b. the arrival's log: member names once, never a value ---------------- */
(function () {
    const lines = [], handlers = {};
    const ctx = { signals: { watch: (iface, inst, hs) => { Object.assign(handlers, hs); return Promise.resolve({ available: true, shutdown() {} }); } } };
    const S = Nav.start(ctx, { info: (s) => lines.push(s) }, { wanted: () => false });
    // a made-up value with a canary in every member a destination could have
    const canary = DEST({ destinationName: 'Canary Lane 77', position: { latitude: 0.000123, longitude: 0.000456 }, formattedDistance: { distance: '987654', unit: 'METER' } });
    setImmediate(() => {});
    Promise.resolve().then(() => {
        handlers.finalDestinationInfo(canary);
        handlers.finalDestinationInfo(canary);
        const all = lines.join('\n');
        ok(lines.filter((l) => /arrival \(finalDestinationInfo\) members: .*travelTime.*time\.hour/.test(l)).length === 1 && !/0\.000123|0\.000456|Canary|987654|1020|12:04/.test(all),
            'the arrival in the log: its member names once, never a value (no place, name, distance or time)', all.slice(0, 300));
        S.stop();
    });
})();

/* ---------------- 8c. the tokens: Track's {{mapHead}}, the HUD's {{eta}} ---------------- */
(function () {
    const h = Object.create(HudApp.prototype);
    const set = { clock: '24h', units: 'metric' };
    h.setting = (k) => set[k];
    let off = 60, e = null;
    h._localOffset = () => off;
    h.directions = { eta: (o) => (typeof e === 'function' ? e(o) : e) };
    const tok = (t) => h._token(t);
    ok(tok('mapHead') === 'MAP' && tok('eta') === '', 'Track {{mapHead}}: MAP without a route; the HUD\'s {{eta}}: nothing');
    e = { arrive: 18 * 60 + 42, left: 23, dist: 12000 };
    ok(tok('mapHead') === 'ARRIVE 18:42 · 23 MIN · 12 KM' && tok('eta') === tok('mapHead'), '{{mapHead}}: ARRIVE 18:42 · 23 MIN · 12 KM; {{eta}} the same (the HUD marks its arrival too)', tok('mapHead') + ' / ' + tok('eta'));
    set.clock = '12h';
    ok(tok('mapHead') === 'ARRIVE 6:42 PM · 23 MIN · 12 KM', '{{mapHead}} on the 12-hour clock: 6:42 PM', tok('mapHead'));
    set.clock = '24h'; set.units = 'us';
    ok(tok('mapHead') === 'ARRIVE 18:42 · 23 MIN · 7.5 MI', '{{mapHead}} in us units: miles', tok('mapHead'));
    set.units = 'metric';
    e = { arrive: 18 * 60 + 42, left: 23, dist: null };
    ok(tok('mapHead') === 'ARRIVE 18:42 · 23 MIN', '{{mapHead}} without a distance: ARRIVE 18:42 · 23 MIN', tok('mapHead'));
    e = { arrive: null, left: 23, dist: 12000 };
    ok(tok('mapHead') === '23 MIN · 12 KM', '{{mapHead}} without the local time: 23 MIN · 12 KM', tok('mapHead'));
    // the real tracker behind it: the engine's own local time decides (null: no ARRIVE), routing() gates it
    const T = Nav.Tracker();
    let routeOn = true;
    T.field('carplay', 'projectedGuidanceActive', true, 0);
    withWall(WALL, () => T.field('guidance', 'finalDestinationInfo', DEST(), 0));
    e = (o) => (routeOn ? T.eta(0, o) : null);
    ok(tok('mapHead') === 'ARRIVE 12:04 · 17 MIN · 12 KM', '{{mapHead}} from the tracker at UTC+1: ARRIVE 12:04 · 17 MIN · 12 KM', tok('mapHead'));
    off = null;
    ok(tok('mapHead') === '17 MIN · 12 KM', '{{mapHead}}: _localOffset() null (the local time not known): no ARRIVE', tok('mapHead'));
    off = 60;
    T.field('carplay', 'projectedGuidanceActive', false, 10);
    ok(tok('mapHead') === 'MAP', '{{mapHead}}: the route over: MAP', tok('mapHead'));
    routeOn = false;
    h.directions = null;
    ok(tok('mapHead') === 'MAP' && tok('eta') === '', '{{mapHead}} / {{eta}} with no directions source at all (no nav widget): MAP / nothing');
    // the head font: the longest arrival in Track's 340 px, every character in it; the HUD's in its 200 px label@15
    const tr = require(path.join(SHARED, 'hud_text.js')).of('panel'), hr = require(path.join(SHARED, 'hud_text.js')).of('hud');
    const longest = ['ARRIVE 18:42 · 23 MIN · 12 KM', 'ARRIVE 12:42 PM · 1 H 05 · 12.4 MI', 'ARRIVE 10:59 PM · 59 MIN · 850 M', 'ARRIVE 23:59 · 4 H 59 · 999 KM'];
    const L = track(), mh = L.widgets.find((w) => w.id === 'map_head'), gm = L.widgets.find((w) => w.id === 'gear_mode');
    const g = tr.loadFont(mh.font).metrics.glyphs, wide = longest.filter((s) => tr.measure(s, mh.font) > mh.w), lack = longest.join('').split('').filter((ch) => ch !== ' ' && !g[ch]);
    ok(mh.text === '{{mapHead}}' && mh.w === 340 && mh.font === 'head' && mh.showWhen === 'mapUp' && mh.x + mh.w <= gm.x && !wide.length && !lack.length,
        'Track map_head: {{mapHead}}, 340 px (clear of the drive mode at ' + gm.x + '), the longest arrival fits in the head font, every character in it (' +
        longest.map((s) => Math.round(tr.measure(s, mh.font))).join(' / ') + ' px)', J({ wide, lack }));
    const daily = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'hud', 'layouts', 'daily@480x240.json'), 'utf8'));
    const ew = daily.widgets.find((w) => w.text === '{{eta}}'), hg = ew ? hr.loadFont(ew.font).metrics.glyphs : {};
    // what the HUD draws of it ("dropTail"): whole parts from the end, ARRIVE and its hour kept (the review's L-2, L-5)
    const hm = (s) => hr.measure(s, ew.font, ew.spacing || 0);
    const hudTexts = ew ? longest.concat(['ARRIVE 10:13 AM · 11 H 05 · 1050 KM']).map((s) => HudApp.dropTail(s, ew, hm)) : [], hwide = ew ? hudTexts.filter((s) => hm(s) > ew.w) : [];
    ok(!!ew && ew.toggle === '!navDirections=off' && ew.color === 'dim' && ew.align === 'right' && !hwide.length && hudTexts.every((s) => /^ARRIVE \d{1,2}:\d\d/.test(s)) &&
        hudTexts[0] === 'ARRIVE 18:42 · 23 MIN' && hudTexts[4] === 'ARRIVE 10:13 AM' && !hudTexts.join('').split('').some((ch) => ch !== ' ' && !hg[ch]),
        'HUD Daily (480x240): {{eta}} over the directions, off with them, dim, right, ARRIVE kept, the longest as drawn in its ' + (ew && ew.w) + ' px (' + (ew ? hudTexts.map((s) => s + ' ' + Math.round(hm(s))).join(' / ') : '') + ' px)', J(hwide));
    const others = fs.readdirSync(path.join(ROOT, 'apps', 'cat_clusters', 'hud', 'layouts')).filter((f) => f !== 'daily@480x240.json' && /\.json$/.test(f) &&
        /\{\{eta\}\}/.test(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'hud', 'layouts', f), 'utf8')));
    ok(!others.length, 'the HUD\'s {{eta}} only in Daily 480x240 (the owner\'s F40)', others.join(' '));
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8')), gd = app.signals['de.bmw.infotainment.navigation.guiding.Guidance'];
    ok(gd && gd.finalDestinationInfo === 'rs' && /finalDestinationInfo/.test(gd._optional || '') && /finalDestinationInfo/.test(fs.readFileSync(path.join(SHARED, 'nav.js'), 'utf8').match(/fields: \[[^\]]*\]/)[0]),
        'app.json Guidance: finalDestinationInfo (optional, said why), watched by nav.js');
})();

/* ---------------- 8d. (0.30.0 integration, I2) the arrival by the car's clock (shared/car_clock.js as ctx.clock) ---------------- */
// The engine's own _localOffset() over a real CarClock: the cluster showing +60 at 10:47:30 UTC gives ARRIVE 12:04, as the
// clock on the screen says 11:47; no clock, or none said yet: no ARRIVE (the minutes and the distance stay); the zone set
// by hand before 0.30.0 (+180) still leading while the car says +60: the arrival by it (14:04), as the screen's 13:47.
(function () {
    const CarClock = require(path.join(SHARED, 'car_clock.js'));
    const clockOf = (raw, car) => {
        const hooks = {};
        const hub = { watch: (iface, inst, hs) => { if (iface === 'de.bmw.infotainment.KombiIF' && inst === '1') Object.assign(hooks, hs); return Promise.resolve({}); } };
        const kc = new CarClock({ hub, settings: { get: (k) => raw[k] }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'navchk-clock-')), log: { info() {}, warn() {}, error() {} } });
        if (typeof car === 'number') {
            const d = new Date(Date.now() - 4000 + car * 60000);
            hooks.statusShowTimeDate({ displayHour: d.getUTCHours(), displayMinute: d.getUTCMinutes(), displaySecond: d.getUTCSeconds(), displayDateDay: d.getUTCDate(),
                displayDateWeekDay: 7, displayDateMonth: d.getUTCMonth() + 1, displayDateYear: d.getUTCFullYear(), statusDisplayClockTimeDate: 1 });
        }
        return kc;
    };
    const T = Nav.Tracker();
    T.field('carplay', 'projectedGuidanceActive', true, 0);
    withWall(WALL, () => T.field('guidance', 'finalDestinationInfo', DEST(), 0));
    const engine = (clock) => {
        const h = Object.create(HudApp.prototype);
        const set = { clock: '24h', units: 'metric' };
        h.setting = (k) => set[k];
        h.ctx = { clock };
        h.directions = { eta: (o) => T.eta(0, o) };
        return h;
    };
    const show = (h) => [h._token('time'), h._token('mapHead'), h._token('eta')].join(' | ');
    withWall(WALL, () => {
        const car = clockOf({}, 60), C = engine(car);
        ok(car.source() === 'car' && show(C) === '11:47 | ARRIVE 12:04 · 17 MIN · 12 KM | ARRIVE 12:04 · 17 MIN · 12 KM',
            'I2 the arrival by the car\'s clock (+60 at 10:47:30 UTC): the screen 11:47, ARRIVE 12:04 · 17 MIN · 12 KM, the HUD\'s token the same', show(C));
        const N = engine(null), Q = engine(clockOf({}, null));
        ok(show(N) === '--:-- | 17 MIN · 12 KM | 17 MIN · 12 KM' && show(Q) === show(N),
            'I2 no car clock, or the car has not said its time: --:-- and no ARRIVE (17 MIN · 12 KM stay)', show(N) + ' / ' + show(Q));
        const man = clockOf({ timeZone: 180 }, 60), M = engine(man);
        ok(man.source() === 'manual' && !!man.mismatch() && show(M) === '13:47 | ARRIVE 14:04 · 17 MIN · 12 KM | ARRIVE 14:04 · 17 MIN · 12 KM',
            'I2 the zone set by hand (+180) still leading, the car saying +60: the arrival by the screen\'s clock (13:47: ARRIVE 14:04)', show(M));
        const agreed = clockOf({ timeZone: 10012 }, 60), A = engine(agreed);
        ok(agreed.source() === 'car' && show(A) === show(C), 'I2 the zone set by hand agreeing with the car (10012, +60): the car\'s, the same arrival', show(A));
    });
})();

/* ---------------- 10. the route's turn: wocMetres, routeOf (0.36) ---------------- */
(function routeTurn() {
    const W = (t) => { const r = Nav.wocMetres(t); return r ? Math.round(r.m * 10) / 10 + '/' + Math.round(r.step * 10) / 10 : 'null'; };
    const tab = [['287 m', '287/1'], ['300 m', '300/50'], ['280 m', '280/10'], ['50 m', '50/10'], ['5 m', '5/10'], ['0 m', '0/10'], ['1,5 km', '1500/100'], ['1.5 km', '1500/100'],
        ['2 km', '2000/500'], ['12 km', '12000/1000'], ['0.3 mi', '482.8/160.9'], ['½ mi', '804.7/402.3'], ['1½ mi', '2414/402.3'], ['2 mi', '3218.7/804.7'],
        ['300 yd', '274.3/45.7'], ['320 yd', '292.6/9.1'], ['500 ft', '152.4/30.5'], ['600 ft', '182.9/30.5'], ['250 ft', '76.2/15.2'], [' 200 M ', '200/50'], ['200m', '200/50'],
        ['abc', 'null'], ['', 'null'], ['200', 'null'], ['-5 m', 'null'], ['1 234 m', 'null'], [null, 'null'], [5, 'null']];
    const bad = tab.filter((x) => W(x[0]) !== x[1]).map((x) => J(x[0]) + ' -> ' + W(x[0]) + ' want ' + x[1]);
    ok(!bad.length, 'wocMetres: ' + tab.length + ' shown texts as metres and display step (m, km, mi, yd, ft, decimal comma, fractions; none)', bad.join('; '));
    const AT = 1.8e12;
    const v1 = { turn: 'left', turn_exit_deg: NaN, turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 40, at: AT };
    let r = Nav.routeOf(v1, AT + 500);
    ok(r && r.kind === 'left' && r.str === '300 m' && r.exact === false && r.m === 300 && r.step === 50 && r.age === 540 && r.exitDeg === null && r.angle === null && r.side === null &&
        r.state === null && r.src === 'carplay' && r.next === null, 'routeOf v1 (0.19): left 300 m: m 300, step 50, age 40 + the file\'s 500 ms, nothing of format 2', J(r));
    r = Nav.routeOf(Object.assign({}, v1, { turn: 'roundabout', turn_exit_deg: 270 }), AT - 50);
    ok(r && r.kind === 'roundabout' && r.exitDeg === -90 && r.age === 40, 'routeOf v1: a roundabout\'s exit 270 as -90; a clock behind the file: no negative age', J(r));
    const deg = [[180, 180], [-180, 180], [181, -179], [359, -1], [720, 0], [-360, 0], [721, null], [-361, null], [NaN, null], ['90', null], [null, null]];
    const dbad = deg.filter((x) => { const q = Nav.routeOf(Object.assign({}, v1, { turn: 'roundabout', turn_exit_deg: x[0] }), AT); return (q && q.exitDeg) !== x[1]; });
    ok(!dbad.length, 'routeOf: exit degrees as -179..180, none outside -360..720 or not a number', J(dbad));
    const v2 = { turn: 'other', turn_exit_deg: 0, turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 4, at: AT, turn_v: 2, turn_kind: 'roundabout', turn_m: 287, turn_m_exact: 1,
        turn_m_age_ms: 420, turn_angle: -92, turn_side: 'left', route_state: 'guiding', turn2: 'right', turn2_gap_m: 140 };
    r = Nav.routeOf(v2, AT + 100);
    ok(r && r.kind === 'roundabout' && r.m === 300 && r.exact === false && r.step === 50 && r.age === 104 && r.exitDeg === -92 && r.angle === -92 && r.side === 'left' && r.state === 'guiding' &&
        r.next && r.next.kind === 'right' && r.next.gap === 140 && Nav.WOC_OWN_M === false,
        'routeOf v2 (0.20): turn_kind (an LHT roundabout, turn other), angle, side, state, the next turn; 0.36 keeps the shown text\'s metres and turn_age_ms (WOC_OWN_M off)', J(r));
    r = Nav.routeOf(v2, AT + 100, { ownM: true });
    ok(r && r.m === 287 && r.exact === true && r.step === 50 && r.age === 520, 'routeOf ownM: Maps on cluster\'s own 287 m, exact, its age 420 + 100; the step still the text\'s', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_dist: '', turn_m_age_ms: -1 }), AT, { ownM: true });
    ok(r && r.m === 287 && r.step === 10 && r.age === 4, 'routeOf ownM, no text: exact metres with a 10 m step; no value age: turn_age_ms', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_dist: '', turn_m_exact: 0 }), AT, { ownM: true });
    ok(r && r.m === 287 && r.exact === false && r.step === null, 'routeOf ownM, worked out from a text it no longer has: no step (not gated)', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_m: -1 }), AT, { ownM: true });
    ok(r && r.m === 300 && r.exact === false && r.age === 4, 'routeOf ownM, turn_m -1: the text\'s metres and turn_age_ms', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_kind: 'left', turn_angle: null, turn_side: 'x', route_state: 'rerouting', turn2: 'none', turn2_gap_m: -1, turn_src: 'Car-Play!' }), AT);
    ok(r && r.kind === 'left' && r.exitDeg === null && r.angle === null && r.side === null && r.state === 'rerouting' && r.next === null && r.src === 'carplay',
        'routeOf v2: a left (no exit), side unknown, rerouting, no next turn; the source letters only', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_kind: 'roundabout', turn_angle: null, turn_exit_deg: 90 }), AT);
    ok(r && r.exitDeg === 90 && r.angle === null, 'routeOf v2: a roundabout without an angle: turn_exit_deg', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn2: 'keep_left', turn2_gap_m: NaN }), AT);
    ok(r && r.next && r.next.kind === 'keep_left' && r.next.gap === null, 'routeOf v2: a next turn without its gap', J(r));
    r = Nav.routeOf(Object.assign({}, v2, { turn_v: 1, turn_kind: 'left' }), AT);
    ok(r && r.kind === 'other' && r.angle === null && r.side === null && r.next === null, 'routeOf: turn_v under 2: the format 2 fields not read (kind from turn)', J(r));
    r = Nav.routeOf(Object.assign({}, v1, { turn: '  Sharp_Right ' }), AT);
    ok(r && r.kind === 'sharp_right', 'routeOf: the kind trimmed, lower case', J(r));
    const nones = [null, undefined, 5, 'left', [], {}, { turn: 5 }, Object.assign({}, v1, { turn: 'none' }), Object.assign({}, v1, { turn: '' }), Object.assign({}, v1, { turn_age_ms: -1 }),
        Object.assign({}, v1, { turn_age_ms: NaN }), Object.assign({}, v1, { turn_age_ms: '40' }), Object.assign({}, v2, { turn_kind: 'none' }), Object.assign({}, v1, { turn: '!!!' })];
    ok(nones.every((x) => Nav.routeOf(x, AT) === null), 'routeOf: nothing for no object, no turn, none, an empty kind or turn_age_ms not 0 or more');
    const evil = { get turn() { throw new Error('boom'); } };
    let threw = false;
    try { r = Nav.routeOf(evil, AT); } catch (e) { threw = true; }
    ok(!threw && r === null, 'routeOf never throws (a throwing getter: null)');
    r = Nav.routeOf(Object.assign({}, v1, { at: undefined }), undefined);
    ok(r && r.age === 40, 'routeOf without a clock or a file time: the value\'s own age only', J(r));
    const q4 = ['0.3 mi', '16,1 km', '1.23 mi', '320 yd'].map((t) => { const x = Nav.routeOf(Object.assign({}, v1, { turn_dist: t }), AT); return x ? x.m + '/' + x.step : 'null'; });
    ok(q4.join() === '482.8032/160.9344,16100/100,1979.4931/160.9344,292.608/9.144', 'routeOf: the text\'s metres to 4 decimals, the recorder\'s cell (16,1 km is 16100.000000000002 m before it); the steps as they are', q4.join());
    const own = [v2, Object.assign({}, v2, { turn_m: 0 }), Object.assign({}, v2, { turn_m: -1 }), Object.assign({}, v2, { turn_m: NaN }), Object.assign({}, v2, { turn_m: null }),
        Object.assign({}, v2, { turn_m: Infinity }), Object.assign({}, v2, { turn_v: 1 }), Object.assign({}, v2, { turn_v: NaN }), v1, null, 5].map((x) => (Nav.wocOwnM(x) ? 1 : 0));
    ok(own.join('') === '11000000000', 'wocOwnM: Maps on cluster\'s own metres only in turn format 2 with turn_m 0 or more (not -1, NaN, null, Infinity, v1)', own.join(''));
})();

async function wazeV2() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'navchk-v2-'));
    const file = path.join(dir, 'status.json');
    const wz = new Waze({ status: file, control: path.join(dir, 'ctl.sock') }, { info() {}, warn() {} }, () => {});
    const poll = () => new Promise((res) => { wz._poll(); setTimeout(res, 80); });
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', turn: 'left', turn_exit_deg: 0, turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 4, turn_v: 2,
        turn_kind: 'left', turn_m: 287, turn_m_exact: 1, turn_m_age_ms: 420, turn_angle: -92, turn_side: 'right', route_state: 'guiding', turn2: 'right', turn2_gap_m: 140, turn_road: 'never kept' }));
    await poll();
    const t = wz.turnNow();
    ok(t && t.turn_v === 2 && t.turn_kind === 'left' && t.turn_m === 287 && t.turn_m_exact === 1 && t.turn_m_age_ms === 420 && t.turn_angle === -92 && t.turn_side === 'right' &&
        t.route_state === 'guiding' && t.turn2 === 'right' && t.turn2_gap_m === 140 && !('turn_road' in t), 'waze.js: Maps on cluster 0.20\'s turn format 2 fields kept (nothing else)', J(t));
    const r = Nav.routeOf(t, t.at + 10, { ownM: true });
    ok(r && r.m === 287 && r.exact && r.angle === -92 && r.next.gap === 140, 'waze.js -> routeOf: the same turn', J(r));
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', turn: 'left', turn_dist: '300 m', turn_age_ms: 4, turn_v: '2', turn_m: '287', turn_angle: 'x', turn_side: 7 }));
    await poll();
    const u = wz.turnNow();
    ok(u && isNaN(u.turn_v) && isNaN(u.turn_m) && u.turn_angle === null && u.turn_side === '' && u.turn_kind === '' && u.route_state === '' && u.turn2 === '' && isNaN(u.turn2_gap_m),
        'waze.js: format 2 fields of the wrong type (or none) as NaN, null or \'\'', J(u));
    try { fs.unlinkSync(file); fs.rmdirSync(dir); } catch (e) { /* left */ }
}

wazeFile().then(mapNight).then(wazeV2).then(() => {
    console.log((failed ? 'FAILED ' : 'all ok ') + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}, (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
