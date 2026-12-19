'use strict';
/**
 * cams_car_check.js - checks the car's side of the speed cameras (Cat Clusters 0.33.0): the country table
 * (shared/cams_countries.js), the streaming scanner and the store (shared/cams_store.js), the matcher
 * (shared/cams_match.js), the service and its job in the uploader (shared/cams.js over shared/rec_upload.js), and the
 * position service (shared/position.js, step P) as the cameras use it:
 *
 *   node tools/cams_car_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"; "info" for numbers), exit 1 on any failure, an uncaught exception or an unhandled
 * rejection. It starts itself again with --expose-gc when global.gc is missing (the memory checks need it), so the
 * runners need no flag. Every pack is made here (shared/cams_pack.js encode on seeded synthetic rows around the
 * countries' boxes of server/cams/countries.json, or on the built-in base's places moved by whole degrees), but
 * tools/fixtures/cams_car/europe_fixtures.json.gz (tools/fixtures/cams/SOURCES.md) and the built-in base itself
 * (apps/cat_clusters/cams/base.json: OpenStreetMap, ODbL, NOTICE item 11). Synthetic tracks start from the synthetic
 * point 10.0 N 10.0 E; no real coordinate of a car anywhere. Data in a temporary folder, removed at the end.
 *   1. Static: the new car files ES2017 with no library call newer than Node 8 (es2017_check's checker), each of their
 *      require('./x') listed in app.json "shared", the settings' defaults, es2017_check reads this file, main.js's order;
 *      base.json has keys shorter than 2, and packed by kit/tools/pack_data.py (with python3) and read by
 *      kit/runtime/pack.js it is the same object, whole (the folder read without a pack too).
 *   2. The 56 countries: order and fields as server/cams/countries.json, lht, grp, ban, one case per branch of line().
 *   3. The scanner and the store: the same columns, header and sections as cams_pack.decode(JSON.parse()) on every
 *      pack (the six rows of cams_check §2, europe_fixtures, clu60k, clu100k, uni60k, uni100k, uni160k, real60k,
 *      real100k), cut at every byte +-3 around each 16 KiB boundary and byte by byte; key columns before n (the growing
 *      path); white space, key order, an unknown key; values wider than their column; decode's every error code; cut at
 *      every byte; 2 000 random byte changes and 2 000 insertions or deletions; a gzip bomb, not gzip, 250 001 rows;
 *      the turns; the car never calls cams_pack.gunzipCapped.
 *   4. The band: band() = a full search on 10 000 random points of clu60k, uni60k and real60k.
 *   5. The synthetic tracks of CORE §T.2 (1-16) under a 15 s lead, the U-turn at a bi camera, red lights off,
 *      standing at a camera; the curves C1-C7.
 *   6. Replays on real camera places: europe_fixtures (OpenStreetMap and the official feeds of the fixtures) and the
 *      built-in base (200 with a direction, 100 without, 20 both ways, by k); the built-in base loaded by cams.start()
 *      through kit/runtime/pack.js with no server: data.src 'base', its log line.
 *   7. Sections, zones, mobile spots: a zone stretch, a circle (its approach to the edge, a circle beside the road),
 *      mobile spots on their own road only, a country without mobile spots, Serbia's toll ticket.
 *   8. Dead reckoning: a 10 s gap, a 60 s tunnel, Vehicle2 silent.
 *   9. Countries in force: the live index's off and zone over the pack's, a row of a country not in the header,
 *      Norway, left-hand traffic, Italy's mobile rows while the pack names it_bz.
 *  10. The download (a fake HTTPS receiver on 127.0.0.1, certificates of tools/lib/test_pki.js, the real uploader on a
 *      virtual clock): CORE §T.5 and the contract's K-1, K-6, the empty cc, checkNow, the cameras off.
 *  11. The files: their order, torn states at the start, ENOSPC, data/cams not a folder, the tmp files of other
 *      processes, the .loading breaker.
 *  12. The position service: its fixes, states, breakers (a snapshot at its making, any version), retry() in this run,
 *      the join to the recorder's watch, one subscription with the recorder, the shapes.
 *  13. The service: camsOn off and on, onStatus at most 4 a second with the last change, onView once a second, no
 *      timer without a capture, throwing hub / log / fs / settings / listeners.
 *  14. Time and memory (limits on Node 8; numbers on any): the worst band, a fix in a dense city, clu60k's load and
 *      its turns; the peak memory of a load (clu100k, uni160k; the body and the file) with an old base alive, each in
 *      a child of its own.
 *  15. Privacy: a car position canary and a camera key in no log line, view() or status().
 *  16. The speed of status(): none, 65535, 2 s of silence over 3 km/h, held under 3 km/h.
 *  17. The status: no dist or level, whole metres, the capture's number n, 'passed' 1.5 s, a section's 'done' 5 s.
 *  18. The review of 18.12 (CONTRACT-CAMS fixes C-1..C-4, M-1..M-9, O-2): no server pack without its .loading; the
 *      breaker keyed by the bytes' SHA-256; «Проверить снова»'s native step only parked; a retry that went through over
 *      the recorder's breaker; a zone entered after its approach was lost; no curve read from a junction's turn or a
 *      curve's end; zones as far as they reach; a camera with no direction at any fix rate; a stretch zone on a winding
 *      road by the odometer; a mobile spot not shown again past a bend; a kind or a country switched off ends what shows;
 *      slow traffic beside a plaza is no passage; Italy off while «Только зона» meets it_bz.
 *  19. (0.36) The route gate (cams_match.js setRoute, nav.js routeOf of Maps on cluster's turn, cams.js's route hook):
 *      R1 a right turn, a camera 150 m straight on past it: never taken; R2 one 60 m past with the shown distance
 *      jittering +-10 m: taken once, route-dropped once, never again while that turn is ahead; R3 30 m past (and 55 m
 *      at 30 km/h): as without a route (the 60 m floor); R4 on the new road 100 m on: taken, no later; R5 a missed turn,
 *      200 m straight on: taken 5 s ahead or more; R6 a roundabout's exit -90: the road straight through 150 m on never
 *      taken, an exit of +-20: as without; R7 slight_right, keep_right, exit_right, uturn, uturn_right, straight, other,
 *      arrive on R1's road: as without, event for event; R8 none, 3 s old, no route, turn_age_ms -1, "abc": as without;
 *      R9 rerouting, a roundabout where traffic keeps left: as without; R10 Maps on cluster 0.20's own 287 m with "300 m"
 *      (ownM): T within 3 m of the junction, tol as for "300 m"; 0.36's default: the text's 300 m; R11 cams.js: its own
 *      clock, a throwing route hook (as without, one log line), counts.routeDrop; R12 every track of 5 and 8 with
 *      setRoute(null) before each fix: the same events. The families of the route sim, 25 seeded drives each with the
 *      phone's rounding and woc's once-a-second file: F1a city turn, camera straight on (false: under the sim's rate
 *      73/493 and fewer than without), F2b the next street of a grid (18/500), F4a a roundabout's straight-through road
 *      (31/500), F9 the same left-hand traffic in yards (77/496); F1b on the approach, F3a past a motorway exit, F4c a
 *      roundabout straight on, F7a / F7b a fork's other and own branch, F10 straight / arrive / other: event for event as
 *      without; F2a the new road, F4b a roundabout's exit road: all taken, at most one more late (under 5 s); F5 a missed
 *      turn: none missed, at most 1 late; a camera route-dropped at most once a drive.
 *  20. (0.36) Cameras only after pairing (cams.js, the uploader's view its gate): A no key (no server, or not paired yet):
 *      neither the flash nor the built-in base read, the position not wanted, nothing shown; paired: the flash pack,
 *      warnings; unpaired again: out of memory, the flash stays, the toll ticket too; a load running at the unpairing
 *      not taken, one load when re-paired meanwhile, the built-in base not opened after it; the cluster's «КАМЕРЫ НЕ
 *      РАБОТАЮТ» never with no key. B paired with no set: the built-in base, replaced by the first set, never opened
 *      again. C the server refuses the key (401 bad_token, 403 revoked or wrong_car, its own code): no base in memory,
 *      pack.json.gz and pack.json deleted, data/cams/refused, still off at the next start, a new pairing or a 200
 *      ends it. D a 500, no answer, a 429, a 401 / 403 without the server's code: nothing dropped. E 403 pending: no key,
 *      the flash stays. F a pack.json write running at the refusal does not put it back.
 * Node 8 or later; ES2017 and core modules only (it runs under node:8.16.2 too: TEST_PKI_DIR for the certificates).
 */
const cp = require('child_process');
if (typeof global.gc !== 'function' && process.argv.indexOf('--child-mem') < 0) {
    const r = cp.spawnSync(process.execPath, ['--expose-gc', __filename].concat(process.argv.slice(2)), { stdio: 'inherit' });
    process.exit(r.status === null ? 1 : r.status);
}
const fs = require('fs');
const os = require('os');
const net = require('net');
const tls = require('tls');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const crypto = require('crypto');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
// the car's layout: a shared file's require('./kit/x') is kit/runtime/x here
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(ROOT, 'kit', 'runtime', m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const P = require(path.join(SHARED, 'cams_pack.js'));
const CamStore = require(path.join(SHARED, 'cams_store.js'));
const Matcher = require(path.join(SHARED, 'cams_match.js'));
const Cams = require(path.join(SHARED, 'cams.js'));
const Nav = require(path.join(SHARED, 'nav.js'));
const CC = require(path.join(SHARED, 'cams_countries.js'));
const Position = require(path.join(SHARED, 'position.js'));
const LazyWatch = require(path.join(SHARED, 'lazy_watch.js'));
const SignalHub = require(path.join(SHARED, 'signal_hub.js'));
const RecSignals = require(path.join(SHARED, 'rec_signals.js'));
const RecStore = require(path.join(SHARED, 'rec_store.js'));
const Uploader = require(path.join(SHARED, 'rec_upload.js'));
const testPki = require(path.join(__dirname, 'lib', 'test_pki.js'));
const COUNTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'cams', 'countries.json'), 'utf8')).countries;
const APP_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const FIXTURE = path.join(__dirname, 'fixtures', 'cams_car', 'europe_fixtures.json.gz');
const BASE_JSON = path.join(APP, 'cams', 'base.json');
const BASE_MANIFEST = path.join(__dirname, 'fixtures', 'cams', 'base', 'MANIFEST.json');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const NODE8 = /^v8\./.test(process.version);
const IF = RecSignals.IF;
const MIB = 1048576;

/* ---------------- helpers ---------------- */

let failed = 0, passed = 0;
const problems = [];
let MUTE = false;                                // §19 R12: the tracks run again, their own lines not printed
function ok(cond, what, why) {
    if (MUTE) return !!cond;
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why !== undefined ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why !== undefined ? ': ' + String(why).slice(0, 600) : '')); }
    return !!cond;
}
function info(what) { if (!MUTE) console.log('info ' + what); }
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { failed++; problems.push(String(e && e.stack || e)); console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); });

const J = (x) => JSON.stringify(x);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setImmediate(r));
async function waitFor(cond, ms) {
    const until = Date.now() + (ms === undefined ? 5000 : ms);
    for (;;) {
        let v = false;
        try { v = cond(); } catch (e) { v = false; }
        if (v) return true;
        if (Date.now() >= until) return false;
        await sleep(2);
    }
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hr = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };
let TMP = null;
let tmpN = 0;
function tmpDir(name) { const d = path.join(TMP, (name || 'd') + '-' + (++tmpN)); fs.mkdirSync(d); return d; }
function rmrf(p) {
    let st = null;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory() && !st.isSymbolicLink()) { fs.readdirSync(p).forEach((f) => rmrf(path.join(p, f))); try { fs.rmdirSync(p); } catch (e) { /* left */ } } else { try { fs.unlinkSync(p); } catch (e) { /* left */ } }
}
/** A log that keeps its lines. */
function mkLog() {
    const l = { lines: [] };
    ['info', 'warn', 'error', 'debug'].forEach((k) => { l[k] = (...a) => { l.lines.push(k + ' ' + a.join(' ')); }; });
    return l;
}
/** A virtual clock: now(), mono() and timers that run only when moved. */
function vclock(wall) {
    const c = { wall: typeof wall === 'number' ? wall : Date.UTC(2026, 11, 18, 10, 0, 0), mono: 1000000, timers: [], seq: 0, problems: [] };
    c.now = () => c.wall;
    c.monoFn = () => c.mono;
    c.setTimeout = (fn, ms) => { const t = { id: ++c.seq, at: c.mono + Math.max(0, Number(ms) || 0), fn, unref() {} }; c.timers.push(t); return t; };
    c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
    c.next = (end) => { let best = null; c.timers.forEach((t) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && t.id < best.id))) best = t; }); return best; };
    /** Move on to `to` (mono), firing the timers due on the way (synchronously). */
    c.runTo = (to) => {
        for (let i = 0; i < 100000; i++) {
            const t = c.next(to);
            if (!t) break;
            c.clearTimeout(t);
            if (t.at > c.mono) { c.wall += t.at - c.mono; c.mono = t.at; }
            try { t.fn(); } catch (e) { c.problems.push(String(e && e.stack || e)); }
        }
        if (to > c.mono) { c.wall += to - c.mono; c.mono = to; }
    };
    return c;
}

/* ---------------- packs ---------------- */

function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const LIMS = [0, 30, 40, 50, 50, 50, 60, 70, 80, 90, 100, 110, 130];
const BYCC = {};
COUNTRIES.forEach((c) => { BYCC[c.cc] = c; });
const ON_CC = COUNTRIES.filter((c) => c.mode !== 'off').map((c) => c.cc);
const ALL_CC = () => COUNTRIES.reduce((o, c) => { o[c.cc] = [c.mode, c.mobile === false ? 1 : 0]; return o; }, {});
const r6 = (v) => Math.round(v * 1e6) / 1e6;
/** One synthetic record (the types and fields the server's own synthetic packs have). */
function synRow(r, i, lat, lon, cc, brgIn) {
    const t = r();
    const type = t < 0.82 ? 'fixed' : t < 0.93 ? 'red_light' : t < 0.96 ? 'average_section' : t < 0.98 ? 'mobile_zone' : 'zone';
    const brg = brgIn === undefined ? (r() < 0.3 ? null : Math.floor(r() * 360)) : brgIn;
    const rec = { id: 'syn:' + cc + i, lat: r6(lat), lon: r6(lon), type, maxspeed: LIMS[Math.floor(r() * LIMS.length)], bearing: brg, bidir: r() < 0.1, country: cc,
        confidence: 0.4 + r() * 0.6, len: type === 'zone' ? 2000 : type === 'mobile_zone' ? 1000 : 0 };
    if (type === 'average_section') {
        const L = 1000 + r() * 9000, b = (rec.bearing || 0) * Math.PI / 180;
        rec.section = { end_lat: r6(lat + L * Math.cos(b) / 111195), end_lon: r6(lon + L * Math.sin(b) / (111195 * Math.cos(lat * Math.PI / 180))), len_m: Math.round(L),
            unofficial: r() < 0.2, corridor: r() < 0.2 ? 'A1-N:f' : null, ord: r() < 0.2 ? Math.floor(r() * 12) : null };
    }
    return rec;
}
const HDR = (set, extra) => Object.assign({ set, serial: 57, built: '2026-12-18T03:12:00.000Z', attr: 'OpenStreetMap contributors, ODbL', lic: [['osm', 'ODbL-1.0', 'OpenStreetMap contributors, ODbL']],
    cc: ALL_CC() }, extra || {});
/** uni*: uniform in the boxes of the countries not off (the server's own synthetic; uni160k: seed 11, just under 2 MiB of gzip). */
function uniRecs(n, seed) {
    const r = rng(seed), out = [];
    for (let i = 0; i < n; i++) { const cc = ON_CC[i % ON_CC.length], b = BYCC[cc].bbox; out.push(synRow(r, i, b[0] + r() * (b[2] - b[0]), b[1] + r() * (b[3] - b[1]), cc)); }
    return out;
}
/** clu*: 600 "towns" in the boxes of the countries not off, cameras around each (normal, sigma 3 km), straight "roads"
 * between neighbouring towns with a camera every 2-10 km, and one dense town: 600 cameras in 3 x 3 km. */
function cluRecs(n, seed) {
    const r = rng(seed), out = [];
    const gauss = () => { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const towns = [];
    // a town's country by the area of its box (towns by land, not one in fifteen in the Vatican)
    const area = ON_CC.map((cc) => { const b = BYCC[cc].bbox; return (b[2] - b[0]) * (b[3] - b[1]) * Math.cos((b[0] + b[2]) / 2 * Math.PI / 180); });
    const total = area.reduce((x, y) => x + y, 0);
    const pick = () => { let u = r() * total; for (let j = 0; j < area.length; j++) { u -= area[j]; if (u <= 0) return ON_CC[j]; } return ON_CC[ON_CC.length - 1]; };
    for (let i = 0; i < 600; i++) { const cc = pick(), b = BYCC[cc].bbox; towns.push({ cc, lat: b[0] + r() * (b[2] - b[0]), lon: b[1] + r() * (b[3] - b[1]) }); }
    let i = 0;
    // the dense town: 600 in 3 x 3 km at the first town
    const d0 = towns[0];
    const dense = Math.min(600, Math.floor(n / 2));
    for (let j = 0; j < dense; j++, i++) out.push(synRow(r, i, d0.lat + (r() - 0.5) * 3000 / 111195, d0.lon + (r() - 0.5) * 3000 / (111195 * Math.cos(d0.lat * Math.PI / 180)), d0.cc, Math.floor(r() * 360)));
    // roads: each town to its nearest other town, a camera every 2-10 km
    const roads = Math.floor((n - dense) * 0.3);
    for (let k = 1; out.length < dense + roads; k++) {
        const a = towns[k % 600];
        let best = null, bd = Infinity;
        for (let q = 0; q < 600; q++) { const b = towns[q]; if (b === a) continue; const dd = (b.lat - a.lat) * (b.lat - a.lat) + (b.lon - a.lon) * (b.lon - a.lon); if (dd < bd && dd > 0) { bd = dd; best = b; } }
        const km = Math.sqrt(bd) * 111;
        const brg = (Math.atan2((best.lon - a.lon) * Math.cos(a.lat * Math.PI / 180), best.lat - a.lat) * 180 / Math.PI + 360) % 360;
        for (let s = 2 + r() * 8; s < km && out.length < dense + roads; s += 2 + r() * 8, i++) {
            const f = s / km;
            out.push(synRow(r, i, a.lat + (best.lat - a.lat) * f, a.lon + (best.lon - a.lon) * f, a.cc, Math.round(brg) % 360));
        }
    }
    while (out.length < n) {
        const t = towns[Math.floor(r() * 600)];
        out.push(synRow(r, i++, t.lat + gauss() * 3000 / 111195, t.lon + gauss() * 3000 / (111195 * Math.cos(t.lat * Math.PI / 180)), t.cc));
    }
    return out;
}
/** The built-in base as it is in the repository (an object), read once. */
let baseRaw = null;
function baseObj() {
    if (!baseRaw) baseRaw = fs.readFileSync(BASE_JSON);
    return JSON.parse(baseRaw.toString('utf8'));
}
/** real*: the built-in base's camera places (OpenStreetMap, ODbL) copied over Europe in whole-degree shifts (the real
 * clustering of towns and motorways kept), each copy in another country not off, types and limits drawn per row. */
function realRecs(n, seed) {
    const d = P.decode(baseObj());
    const r = rng(seed), out = [];
    if (!d.ok || !d.n) return out;
    const shifts = [[0, 0], [4, -10], [6, -4], [8, -16], [-4, -14], [2, -22], [10, 0], [12, 8], [14, 4], [-2, -18], [16, 10], [6, 6], [10, -8], [4, 14], [18, 6], [-6, -10], [2, 18], [8, 22], [12, 26], [14, 16]];
    let i = 0;
    for (let s = 0; i < n; s++) {
        const sh = shifts[s % shifts.length], ex = s >= shifts.length ? [0.37, 0.53] : [0, 0];
        for (let j = 0; j < d.n && i < n; j++, i++) out.push(synRow(r, i, d.lat[j] + sh[0] + ex[0], d.lon[j] + sh[1] + ex[1], ON_CC[s % ON_CC.length], d.brg[j] < 0 ? null : d.brg[j]));
    }
    return out;
}
/** The six rows of cams_check §2 (all types, a section with a corridor). */
const SIX = [
    { id: 'osm:n7777750241', lat: 44.814935, lon: 20.45028, type: 'fixed', maxspeed: 50, bearing: 86, bidir: false, country: 'RS', confidence: 0.9 },
    { id: 'osm:n7777750242', lat: 44.815034, lon: 20.450397, type: 'fixed', maxspeed: 50, bearing: 266, bidir: false, country: 'RS', confidence: 0.9 },
    { id: 'osm:n13073401985', lat: 44.816161, lon: 20.461039, type: 'red_light', maxspeed: 30, bearing: null, bidir: true, country: 'RS', confidence: 0.6 },
    { id: 'rst:A1-N-0-f', lat: 45.0065, lon: 20.2013, type: 'average_section', maxspeed: 130, bearing: 330, bidir: false, country: 'RS', confidence: 0.4,
        section: { end_lat: 45.0697, end_lon: 20.148, len_m: 8124, unofficial: true, corridor: 'A1-N:f', ord: 0 } },
    { id: 'no:78774532', lat: 61.550591, lon: 5.687338, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, country: 'NO', confidence: 0.95 },
    { id: 'fi:73', lat: 66.00431, lon: 24.700383, type: 'zone', maxspeed: 0, bearing: null, bidir: false, country: 'FI', confidence: 0.5, len: 2000 }
];
const SIX_HDR = { set: 'rs', serial: 7, built: '2026-12-16T10:00:00.000Z', attr: '© OpenStreetMap contributors, ODbL', lic: [['osm', 'ODbL-1.0', '© OpenStreetMap contributors, ODbL']],
    cc: { RS: ['warn', 0], NO: ['warn', 1], DE: ['off', 0] } };

/** A pack: { name, obj, raw (Buffer of its JSON), gz, n }; kept on disk too (the memory children read it). */
const PACKS = {};
function mkPack(name, obj, level) {
    const raw = Buffer.from(JSON.stringify(obj));
    const gz = zlib.gzipSync(raw, { level: level === undefined ? 9 : level });
    const file = path.join(TMP, name + '.json.gz');
    fs.writeFileSync(file, gz);
    PACKS[name] = { name, raw, gz, file, n: obj.n };
    return PACKS[name];
}
function fixturePack() {
    const gz = fs.readFileSync(FIXTURE);
    const raw = zlib.gunzipSync(gz);
    const obj = JSON.parse(raw.toString('utf8'));
    PACKS.europe_fixtures = { name: 'europe_fixtures', raw, gz, file: FIXTURE, n: obj.n, obj };
    return PACKS.europe_fixtures;
}

/** cams_pack.decode(JSON.parse(raw)) next to a store: every column, the header and the sections equal. -> null or what differs. */
function sameAsDecode(store, raw) {
    let d;
    try { d = P.decode(JSON.parse(raw.toString('utf8'))); } catch (e) { return 'decode threw / JSON.parse threw'; }
    if (!d.ok) return 'decode refused: ' + d.error;
    if (!store || store.n !== d.n) return 'n ' + (store && store.n) + ' vs ' + d.n;
    for (let i = 0; i < d.n; i++) {
        if (store.lat[i] !== Math.round(d.lat[i] * 1e5) || store.lon[i] !== Math.round(d.lon[i] * 1e5)) return 'row ' + i + ' lat/lon';
        if (P.TYPES[store.t[i]] !== d.type[i] || store.lim[i] !== d.lim[i] || store.brg[i] !== d.brg[i] || store.bi[i] !== d.bi[i] || store.meta.ccs[store.c[i]] !== d.cc[i] ||
            store.q[i] !== d.q[i] || store.k[i] !== d.k[i] || store.len[i] !== d.len[i]) return 'row ' + i;
    }
    if (J(store.meta) !== J(d.meta)) return 'meta ' + J(store.meta).slice(0, 200) + ' vs ' + J(d.meta).slice(0, 200);
    const rows = Object.keys(d.sec).map(Number).sort((a, b) => a - b);
    if (rows.length !== store.sec.n) return 'sections ' + store.sec.n + ' vs ' + rows.length;
    for (let j = 0; j < rows.length; j++) {
        const s = d.sec[rows[j]];
        const corr = store.sec.corr[j] >= 0 ? store.corr[store.sec.corr[j]] : null;
        if (store.sec.row[j] !== rows[j] || store.sec.endLat[j] !== Math.round(s.end_lat * 1e5) || store.sec.endLon[j] !== Math.round(s.end_lon * 1e5) || store.sec.len[j] !== s.len_m ||
            !!(store.sec.flags[j] & 1) !== s.unofficial || corr !== s.corridor || (store.sec.ord[j] >= 0 ? store.sec.ord[j] : null) !== s.ord) return 'section ' + j;
    }
    return null;
}
/** A digest of a store: every column, the header, the sections, the plazas. */
function storeHash(s) {
    if (!s) return 'none';
    const h = crypto.createHash('sha256');
    CamStore.COLS.forEach((c) => h.update(Buffer.from(s[c].buffer, s[c].byteOffset, s[c].byteLength)));
    ['row', 'endLat', 'endLon', 'len', 'flags', 'corr', 'ord'].forEach((c) => h.update(Buffer.from(s.sec[c].buffer, s.sec[c].byteOffset, s.sec[c].byteLength)));
    h.update(J([s.n, s.meta, s.corr, s.plazas.n, Array.from(s.plazas.lat), Array.from(s.plazas.lon), s.plazas.corr]));
    return h.digest('hex');
}
/** The scanner fed directly with the text cut at the given offsets. cb(err, store). */
function scanCuts(raw, cuts, cb, opts) {
    const o = opts || {};
    const sc = new CamStore.Scanner(o.maxRows || 250000);
    let at = 0;
    try {
        cuts.concat([raw.length]).forEach((c) => { if (c > at && c <= raw.length) { sc.feed(raw.slice(at, c)); at = c; } });
    } catch (e) { cb('threw: ' + e.message, null); return; }
    const e = sc.end();
    if (e) { cb(e, null); return; }
    CamStore._finish(sc, { maxRows: o.maxRows || 250000, sliceRows: 8192, later: setImmediate, turn: (fn) => fn() }, cb);
}
const scanP = (raw, cuts, opts) => new Promise((resolve) => scanCuts(raw, cuts, (err, store) => resolve({ err, store }), opts));
const gzP = (src, opts) => new Promise((resolve) => CamStore.fromGzip(src, opts || {}, (err, store) => resolve({ err, store })));

/* ---------------- 1. static ---------------- */

const NEW_FILES = ['cams_countries.js', 'cams_pack.js', 'cams_store.js', 'cams_match.js', 'cams.js'];
function checkStatic() {
    const ES = require(path.join(__dirname, 'es2017_check.js'));
    const bad = [];
    NEW_FILES.map((f) => path.join(SHARED, f)).concat([__filename]).forEach((file) => {
        const r = ES.checkSource(fs.readFileSync(file, 'utf8'), file, file !== __filename);
        if (r.compile || r.token || r.syntax.length || r.lib.length) bad.push(path.basename(file) + ' ' + J([r.compile, r.token, r.syntax, r.lib]).slice(0, 300));
    });
    ok(!bad.length, '1 the new car files and this check: ES2017, no library call newer than Node 8 (es2017_check)', bad.join(' | '));
    const shared = APP_JSON.shared || [];
    const missing = [];
    NEW_FILES.forEach((f) => {
        if (shared.indexOf(f) < 0) missing.push('not listed: ' + f);
        const src = fs.readFileSync(path.join(SHARED, f), 'utf8');
        const re = /\brequire\(\s*'\.\/([^']+)'\s*\)/g;
        let m;
        while ((m = re.exec(src))) { if (/^kit\//.test(m[1])) continue; const g = /\.js$/.test(m[1]) ? m[1] : m[1] + '.js'; if (shared.indexOf(g) < 0) missing.push(f + ' -> ' + g); }
    });
    ok(!missing.length, '1 app.json "shared" lists the five camera files and every require(\'./x\') of them', missing.join(', '));
    // the six settings of §3.2 that the core reads come with their Russian labels (kit/runtime/locales/ru.json, step V:
    // test_hmi_language and page_check L6 want a Russian line for every label); until then the defaults in the code
    const camsKeys = APP_JSON.settings.filter((x) => /^cams/.test(x.key)).map((x) => x.key);
    const d = mkCams({ base: baseRS() });
    d.cams.start();
    ok(camsKeys.every((k) => ['camsOn', 'camsWhere', 'camsFixed', 'camsRed', 'camsAvg', 'camsMobile', 'camsWarn', 'camsTol'].indexOf(k) >= 0) && d.cams.on === true &&
        J(d.cams.kinds) === J({ fixed: true, red: true, avg: true, mobile: true }) && d.cams.warn === 'auto' && J(d.pos.wants) === J([true]),
        '1 the settings the core reads, unset: camsOn on, every kind on, camsWarn auto (app.json: ' + (camsKeys.join(', ') || 'none yet') + ')', J([camsKeys, d.cams.kinds, d.cams.warn]));
    const es = fs.readFileSync(path.join(__dirname, 'es2017_check.js'), 'utf8');
    ok(/'tools\/cams_car_check\.js'/.test(es.slice(es.indexOf('const TESTS'), es.indexOf('const TESTS') + 600)), '1 es2017_check reads tools/cams_car_check.js (a car-side check)');
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = (s) => main.indexOf(s);
    ok(at('new Cams(') > at('new TripRecorder(') && at('new Cams(') > at('new Position(') && at('new Cams(') < at('new SigProbe(') && at('cams.start()') > at('en.hud.start()') &&
        at('cams.start()') > at('recorder.start()') && /cm\.stop\(\)/.test(main) && /page\.cams = cams/.test(main) && /en\.hud\.cams = cams/.test(main),
        '1 main.js: Cams after the recorder and the position, before the probe; started after the engines and the recorder; stopped at the exit; the page and the engines get it');
    // the built-in base (step D): kit/tools/pack_data.py splits a JSON object over 32 KiB by the first two letters of
    // its keys only when every key has two or more; the pack has v n t c q k, so cams.pack keeps it whole
    let obj = null;
    try { obj = baseObj(); } catch (e) { obj = null; }
    ok(!!obj && Object.keys(obj).some((k) => k.length < 2) && P.decode(obj).ok, '1 apps/cat_clusters/cams/base.json: a pack decode accepts, with keys shorter than 2 (pack_data.py keeps it whole)');
    const kitPack = require(path.join(ROOT, 'kit', 'runtime', 'pack.js'));
    const want = J(obj);
    let folder = null;
    try { folder = kitPack.open(path.join(APP, 'cams')); } catch (e) { folder = null; }
    ok(!!folder && folder.packed === false && folder.has('base.json') && J(folder.json('base.json')) === want, '1 kit/runtime/pack.js on the cams folder without a pack (the bench): base.json as it is');
    const py = cp.spawnSync('python3', ['--version'], { stdio: 'ignore' });
    if (py.error || py.status !== 0) { info('1 no python3 here: pack_data.py not tried (it is on the Mac run)'); return; }
    const dir = tmpDir('pack'), into = path.join(dir, 'cams');
    fs.mkdirSync(into);
    fs.copyFileSync(BASE_JSON, path.join(into, 'base.json'));
    const r = cp.spawnSync('python3', ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import pack_data; pack_data.pack(sys.argv[2], sys.argv[3])', path.join(ROOT, 'kit', 'tools'), into, into + '.pack'],
        { encoding: 'utf8' });
    let pk = null, index = null;
    try {
        pk = kitPack.open(into);
        const b = fs.readFileSync(into + '.pack'), il = b.readUInt32LE(8);
        index = JSON.parse(zlib.inflateRawSync(b.slice(12, 12 + il)).toString('utf8'));
    } catch (e) { pk = null; }
    ok(r.status === 0 && !!pk && pk.packed === true && !!index && J(Object.keys(index.files)) === J(['base.json']) && J(index.split) === '{}' && J(pk.json('base.json')) === want,
        '1 pack_data.py packs the cams folder into cams.pack, base.json one whole file; kit/runtime/pack.js reads the same object', (r.stderr || '') + J(index));
}

/* ---------------- 2. the countries ---------------- */

function checkCountries() {
    const R = CC.ROWS;
    const same = R.length === 56 && R.every((r, i) => { const c = COUNTRIES[i]; return c && r[0] === c.cc && r[5] === c.ru && r[1] === c.mode && r[2] === c.mobile && r[3] === c.legal && r[4] === c.fetch; });
    ok(same, '2 56 rows in the order of countries.json: cc, ru, mode, mobile, legal, fetch the same', R.length);
    const lht = R.filter((r) => r[9]).map((r) => r[0]).sort().join(' ');
    ok(lht === 'CY GB GG IE IM JE MT', '2 lht exactly at GB IE MT CY IM JE GG', lht);
    const grp = {};
    R.forEach((r) => { if (r[10]) grp[r[10]] = (grp[r[10]] || []).concat([r[0]]); });
    ok(J(grp) === J({ unclear: ['BA', 'MK', 'SK', 'CY'], de: ['DE'], ch: ['CH', 'LI'], tr: ['TR'], unstudied: ['KZ', 'FO', 'GI', 'IM', 'JE', 'GG'] }),
        '2 grp: de DE; ch CH LI; tr TR; unclear BA MK SK CY; unstudied KZ FO GI IM JE GG', J(grp));
    ok(R.filter((r) => r[11]).map((r) => r[0]).sort().join(' ') === 'CH DE FR LI MC NO TR', '2 ban exactly at DE CH LI TR FR MC NO');
    const textBad = R.filter((r) => r[7].length > 56 || (r[7] && !/^[а-яА-ЯёЁ0-9 ,.:—\-«»()]+$/.test(r[7])) || /[^\x20-\x7e]/.test(r[8] + r[6]) || /[€§Ö©]/.test(r[7] + r[8]) || !!r[7] !== !!r[8]);
    ok(!textBad.length, '2 why: Russian at most 56 characters of Cyrillic, digits and ,.:—-«»(); English ASCII; both or neither; no € § Ö ©', textBad.map((r) => r[0]).join(','));
    const L = (cc, m, lang, mob, rows) => CC.line(cc, m, lang, mob, rows);
    const cases = [
        [L('RS', 'off', 'ru'), 'Сербия', 'выключено на вашем сервере', false, '(1) off in force, warn by default'],
        [L('DE', 'warn', 'ru'), 'Германия', 'включено на вашем сервере, хотя там это запрещено', true, '(2) banned, off -> warn'],
        [L('FR', 'warn', 'en'), 'France', 'exact places on at your server, though that is banned there', true, '(2) zone -> warn (FR)'],
        [L('NO', 'warn', 'ru', true), 'Норвегия', 'мобильные включены на вашем сервере, хотя там это запрещено', true, '(2) mobile on (NO)'],
        [L('BA', 'warn', 'en'), 'Bosnia and Herzegovina', 'switched on at your server', false, '(3) freer, not banned'],
        [L('DE', 'off', 'ru'), 'Германия', 'водителю нельзя: 75 евро и балл', false, '(4) the default: why'],
        [L('RS', 'warn', 'ru', true, 0), 'Сербия', 'камер в базе нет', false, '(5) warn, no rows'],
    ];
    cases.forEach((c) => ok(c[0] && c[0].name === c[1] && c[0].text === c[2] && c[0].warn === c[3], '2 line() ' + c[4], J(c[0])));
    ok(CC.line('ZZ', 'warn', 'ru') === null && CC.byCc('RS').cc === 'RS' && CC.byCc('XX') === null && CC.line('HR', 'warn', 'ru').text === '', '2 line(): an unknown cc null; HR at its default: no line');
}

/* ---------------- 3. the scanner and the store ---------------- */

/** JSON text with ' ,\r\n\t' for every comma outside its strings and a space after every colon outside them. */
function spaced(text) {
    let out = '', str = false, esc = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (str) { out += c; if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
        if (c === '"') { str = true; out += c; continue; }
        out += c === ',' ? ' ,\r\n\t' : c === ':' ? ' : ' : c;
    }
    return out;
}

async function checkScanner() {
    const six = mkPack('six', P.encode(SIX, SIX_HDR));
    const fx = fixturePack();
    let t = hr();
    mkPack('clu60k', P.encode(cluRecs(60000, 21), HDR('europe')));
    const c100 = cluRecs(100000, 22);
    mkPack('clu100k', P.encode(c100, HDR('europe')));
    PACKS.clu100k.townLat = c100[0].lat;
    mkPack('uni60k', P.encode(uniRecs(60000, 3), HDR('europe')));
    mkPack('uni100k', P.encode(uniRecs(100000, 4), HDR('europe')));
    mkPack('uni160k', P.encode(uniRecs(160000, 11), HDR('europe')));
    // real*: the built-in base's places moved over Europe (step D)
    mkPack('real60k', P.encode(realRecs(60000, 5), HDR('europe')));
    mkPack('real100k', P.encode(realRecs(100000, 6), HDR('europe')));
    ok(PACKS.real60k.n === 60000 && PACKS.real100k.n === 100000, '3 real60k and real100k: the built-in base\'s places copied by whole degrees', PACKS.real60k.n + ' / ' + PACKS.real100k.n);
    info('3 synthetic packs made in ' + Math.round(hr() - t) + ' ms: ' + ['clu60k', 'clu100k', 'uni60k', 'uni100k', 'uni160k', 'real60k', 'real100k'].map((k) => k + ' ' + PACKS[k].raw.length + ' B JSON, ' + PACKS[k].gz.length + ' B gzip').join('; '));
    ok(PACKS.uni160k.gz.length <= 2097152 && PACKS.uni160k.gz.length > 1900000, '3 uni160k (seed 11): gzip under the server\'s 2 MiB, just', PACKS.uni160k.gz.length);
    // the car never calls cams_pack.gunzipCapped
    const gc0 = P.gunzipCapped;
    let gcCalls = 0;
    P.gunzipCapped = () => { gcCalls++; throw new Error('the car must not call gunzipCapped'); };
    const names = ['six', 'europe_fixtures', 'clu60k', 'clu100k', 'uni60k', 'uni100k', 'uni160k', 'real60k', 'real100k'];
    const REF = {};
    for (const k of names) {
        const pk = PACKS[k];
        const a = await gzP(pk.gz);
        const b = await gzP(pk.file, { sha256: true });
        const diff = a.err ? a.err : sameAsDecode(a.store, pk.raw);
        ok(!diff && !b.err && storeHash(a.store) === storeHash(b.store) && b.store.stats.sha256 === sha256(pk.gz),
            '3 ' + k + ': the scanner (a Buffer and a file) = decode(JSON.parse()): every column, the header, the sections', diff || b.err);
        REF[k] = storeHash(a.store);
        if (k === 'clu60k') {
            ok(a.store.stats.turns >= 30, '3 clu60k: loaded in turns of the event loop (one gunzip chunk each): at least 30', a.store.stats.turns);
            info('3 clu60k: ' + a.store.stats.turns + ' turns, longest ' + a.store.stats.longestMs.toFixed(1) + ' ms, ' + a.store.stats.ms + ' ms');
        }
    }
    // cut at every byte +-3 around each 16 KiB boundary (7 shifts), and byte by byte (the six rows)
    for (const k of names) {
        const pk = PACKS[k];
        const bad = [];
        for (let d = -3; d <= 3; d++) {
            const cuts = [];
            for (let c = 16384 + d; c < pk.raw.length; c += 16384) cuts.push(c);
            const r = await scanP(pk.raw, cuts);
            if (r.err || storeHash(r.store) !== REF[k]) bad.push(d + ':' + (r.err || 'differs'));
        }
        ok(!bad.length, '3 ' + k + ': cut at every byte +-3 around each 16 KiB boundary: the same store', bad.join(','));
    }
    const ones = [];
    for (let i = 1; i < six.raw.length; i++) ones.push(i);
    let r = await scanP(six.raw, ones);
    ok(!r.err && storeHash(r.store) === REF.six, '3 the six rows fed byte by byte: the same store', r.err);
    // key columns before n: the growing path (n, ccs at the end), white space, another key order, an unknown key
    const reorder = (obj, keys) => { const o = {}; keys.forEach((k) => { o[k] = obj[k]; }); Object.keys(obj).forEach((k) => { if (!(k in o)) o[k] = obj[k]; }); return o; };
    for (const k of ['six', 'clu60k']) {
        const obj = JSON.parse(PACKS[k].raw.toString('utf8'));
        const late = reorder(obj, ['v', 'set', 'serial', 'lat', 'lon', 't', 'lim', 'brg', 'bi', 'c', 'q', 'k', 'len', 'built', 'attr', 'lic', 'cc', 'sec', 'corr', 'ccs', 'n']);
        late.zz_unknown = { a: [1, 2, { b: '}' }] };
        r = await scanP(Buffer.from(JSON.stringify(late)), []);
        ok(!r.err && storeHash(r.store) === REF[k], '3 ' + k + ': the columns before n and ccs (growing at their final width), an unknown key: the same store', r.err);
        r = await scanP(Buffer.from(spaced(JSON.stringify(reorder(obj, ['corr', 'sec', 'cc', 'n', 'ccs', 'len', 'k', 'q']), null, k === 'six' ? 2 : 1))), [7, 300, 4097]);
        ok(!r.err && storeHash(r.store) === REF[k], '3 ' + k + ': white space and line breaks between the tokens, another key order: the same store', r.err);
    }
    // the store's own width: a value wider than its column is decode's code, not cut quietly
    const wide = [['t', 1, 5, 'range:t'], ['lim', 2, 70000, 'range:lim'], ['brg', 0, 400, 'range:brg'], ['c', 1, 'ccs', 'range:c']];
    for (const w of wide) {
        const o = JSON.parse(six.raw.toString('utf8'));
        o[w[0]][w[1]] = w[2] === 'ccs' ? o.ccs.length : w[2];
        const raw = Buffer.from(JSON.stringify(o));
        const d = P.decode(JSON.parse(raw.toString('utf8')));
        r = await scanP(raw, [13, 99]);
        ok(r.err === w[3] && d.error === w[3], '3 ' + w[0] + ' ' + w[2] + ' (wider than its column or its range): ' + w[3] + ', as decode', r.err + ' / ' + d.error);
    }
    // each of decode's codes reproduced
    const codes = [[(o) => { o.v = 2; }, 'version'], [(o) => { o.n = 'x'; }, 'header'], [(o) => { o.ccs = ['rs']; }, 'header'], [(o) => { o.cc = { RS: ['maybe', 0] }; }, 'header'],
        [(o) => { o.t.pop(); }, 'length:t'], [(o) => { o.k.push(1); }, 'length:k'], [(o) => { delete o.len; }, 'length:len'], [(o) => { o.brg[0] = 400; }, 'range:brg'], [(o) => { o.c[1] = 9; }, 'range:c'],
        [(o) => { o.lat[1] = -5; }, 'range:lat'], [(o) => { o.lon[0] = 99999999; }, 'range:lat'], [(o) => { o.lim[2] = 1.5; }, 'range:lim'], [(o) => { o.q[0] = null; }, 'range:q'],
        [(o) => { o.sec[0][0] = 0; }, 'sec'], [(o) => { o.sec = 'x'; }, 'sec'], [(o) => { o.sec[0][5] = 7; }, 'sec'], [(o) => { o.bi[3] = 2; }, 'range:bi']];
    const cbad = [];
    for (const c of codes) {
        const o = JSON.parse(six.raw.toString('utf8'));
        c[0](o);
        const raw = Buffer.from(JSON.stringify(o));
        const d = P.decode(JSON.parse(raw.toString('utf8')));
        r = await scanP(raw, [5, 77]);
        if (r.err !== c[1] || d.error !== c[1]) cbad.push(c[1] + ': ' + r.err + ' / ' + d.error);
    }
    ok(!cbad.length, '3 decode\'s every code (version, header, length:<col>, range:<col>, range:lat for the order and lon, sec): the same code from the scanner', cbad.join('; '));
    r = await scanP(Buffer.concat([six.raw, Buffer.from(' x')]), []);
    const r2 = await scanP(Buffer.from('[1]'), []);
    const r3 = await scanP(Buffer.from(six.raw.toString('utf8').replace('"set":', '"set":"a","set":')), []);
    ok(r.err === 'not_object' && r2.err === 'not_object' && r3.err === 'header', '3 bytes after the object, not an object: not_object; a key twice: header (stricter than JSON.parse)', [r.err, r2.err, r3.err].join(' '));
    // cut at every byte: a refusal, never an exception
    let cutBad = 0;
    for (let i = 0; i < six.raw.length; i++) {
        const x = await scanP(six.raw.slice(0, i), [Math.floor(i / 2)]);
        if (!x.err || /^threw/.test(x.err)) cutBad++;
    }
    ok(cutBad === 0, '3 the six rows cut at each of their ' + six.raw.length + ' bytes: refused every time, never a throw', cutBad);
    // 2 000 random byte changes and 2 000 insertions or deletions: taken => decode takes it and the same; no throw; each ends
    const rr = rng(77);
    const fuzz = { taken: 0, mismatch: 0, threw: 0, slow: 0 };
    for (let i = 0; i < 4000; i++) {
        let b = Buffer.from(six.raw);
        const at = Math.floor(rr() * b.length);
        if (i < 2000) b[at] = Math.floor(rr() * 256);
        else if (rr() < 0.5) b = Buffer.concat([b.slice(0, at), Buffer.from([Math.floor(rr() * 128)]), b.slice(at)]);
        else b = Buffer.concat([b.slice(0, at), b.slice(at + 1)]);
        const t0 = Date.now();
        const x = await Promise.race([scanP(b, [Math.floor(rr() * b.length)]), sleep(5000).then(() => ({ err: 'timeout' }))]);
        if (Date.now() - t0 >= 5000 || x.err === 'timeout') { fuzz.slow++; continue; }
        if (x.err && /^threw/.test(x.err)) { fuzz.threw++; continue; }
        if (!x.err) {
            fuzz.taken++;
            let d = null;
            try { d = P.decode(JSON.parse(b.toString('utf8'))); } catch (e) { d = null; }
            if (!d || !d.ok || sameAsDecode(x.store, b)) fuzz.mismatch++;
        }
    }
    ok(fuzz.mismatch === 0 && fuzz.threw === 0 && fuzz.slow === 0, '3 4 000 random changes (2 000 bytes, 2 000 insertions or deletions): whatever the scanner takes decode takes too, the same; no throw; each ended', J(fuzz));
    // gzip: a bomb, not gzip, cut gzip, 250 001 rows, the cap
    const bombText = Buffer.alloc(16 * MIB + 1, 0x20);
    bombText[0] = 0x7b;
    const bomb = zlib.gzipSync(bombText, { level: 9 });
    let destroyed = false;
    const zlib0 = { createGunzip: () => { const z = zlib.createGunzip(); const d0 = z.destroy; z.destroy = function () { destroyed = true; return d0 ? d0.apply(this, arguments) : undefined; }; return z; } };
    r = await gzP(bomb, { zlib: zlib0 });
    ok(r.err === 'too_big' && destroyed, '3 a gzip bomb (16 MiB + 1 of text, ' + bomb.length + ' B): too_big, the stream destroyed', r.err);
    r = await gzP(Buffer.from('this is not gzip at all'));
    const r4 = await gzP(six.gz.slice(0, six.gz.length - 9));
    const r5 = await gzP(zlib.gzipSync(Buffer.from('{"v":1,')));
    ok(r.err === 'not_gzip' && r4.err === 'not_gzip' && r5.err === 'not_object', '3 not gzip, a gzip cut short: not_gzip; a whole gzip of a cut object: not_object', [r.err, r4.err, r5.err].join(' '));
    const big = JSON.parse(six.raw.toString('utf8'));
    big.n = 250001;
    r = await gzP(zlib.gzipSync(Buffer.from(JSON.stringify(big))));
    ok(r.err === 'rows', '3 n 250 001: rows (bad_pack:rows), nothing of that size made', r.err);
    r = await gzP(PACKS.uni100k.gz, { maxRaw: 2 * MIB });
    ok(r.err === 'too_big', '3 uni100k under a 2 MiB cap of text (API.md:172 before S-1): too_big; under 16 MiB it loads', r.err);
    P.gunzipCapped = gc0;
    ok(gcCalls === 0, '3 the car never called cams_pack.gunzipCapped (it was made to throw)', gcCalls);
    // the plazas of the toll sections (six: one unofficial section with a corridor)
    const s6 = (await gzP(six.gz)).store;
    ok(s6.plazas.n === 2 && s6.plazas.corr.join() === 'A1-N,A1-N' && s6.plazas.lim[0] === 130 && s6.secOf(s6.sec.row[0]) === 0 && s6.secOf(0) === -1 && J(s6.rowsByCc()) === J({ FI: 1, NO: 1, RS: 4 }) &&
        s6.countries() === 3 && s6.hasLic('osm') && !s6.hasLic('it_bz'), '3 the store: plazas (start and end of the toll section, its corridor, its limit), secOf, rowsByCc, countries, hasLic',
        J([s6.plazas.n, s6.plazas.corr, s6.rowsByCc()]));
    const fo = CamStore.fromObject(JSON.parse(fx.raw.toString('utf8')));
    ok(!fo.err && storeHash(fo.store) === REF.europe_fixtures && CamStore.fromObject(null).err && CamStore.fromObject({ v: 2 }).err === 'version',
        '3 fromObject (the built-in base\'s way): the same store as the scanner; a bad object refused, never thrown', fo.err);
    return REF;
}

/* ---------------- 4. the band ---------------- */

async function checkBand() {
    for (const k of ['clu60k', 'uni60k', 'real60k']) {
        const s = (await gzP(PACKS[k].gz)).store;
        const r = rng(5);
        let bad = 0, tot = 0;
        for (let i = 0; i < 10000; i++) {
            const la = Math.round(3500000 + r() * 3600000), half = 1000;
            const b = s.band(la, half);
            let a = -1, z = -1, n = 0;
            for (let j = 0; j < s.n; j++) if (Math.abs(s.lat[j] - la) <= half) { if (a < 0) a = j; z = j; n++; }
            tot += n;
            if (n === 0 ? b[1] !== b[0] : b[0] !== a || b[1] !== z + 1 || b[1] - b[0] !== n) bad++;
        }
        ok(bad === 0, '4 ' + k + ': band() = a full search on 10 000 random points (' + tot + ' rows in their bands)', bad);
    }
}

/* ---------------- the synthetic drives ---------------- */

const D2R = Math.PI / 180, MDEG = 111195;
const BASE = [10.0, 10.0];                       // the synthetic point (10.0 N, 10.0 E): x east, y north, metres
const toLL = (x, y) => [BASE[0] + y / MDEG, BASE[1] + x / (MDEG * Math.cos(BASE[0] * D2R))];
let camN = 0;
/** A camera record at (x, y): type fixed, RS, limit 50 unless o says otherwise. */
function cam(x, y, o) {
    const p = toLL(x, y);
    return Object.assign({ id: 'syn:c' + (++camN), lat: r6(p[0]), lon: r6(p[1]), type: 'fixed', maxspeed: 50, bearing: null, bidir: false, country: 'RS', q: 3 }, o || {});
}
const CC_ALL = ALL_CC();
/** A store of records (a pack v1 through fromObject), the header's modes as given (all 56 by default). */
function storeOf(recs, hdr) {
    const obj = P.encode(recs, Object.assign({ set: 'europe', serial: 1, built: '2026-12-16T00:00:00.000Z', attr: 'syn', lic: [['osm', 'ODbL-1.0', 'syn']], cc: CC_ALL }, hdr || {}));
    const r = CamStore.fromObject(JSON.parse(JSON.stringify(obj)));
    if (r.err) throw new Error('storeOf: ' + r.err);
    return r.store;
}
/** A path: [{ line, kmh } | { arc, R, dir (+1 right), kmh } | { turn: deg } | { stop: ms }] from (x0, y0) heading h0. */
function path2(segs, h0, x0, y0) {
    const parts = [];
    let x = x0 || 0, y = y0 || 0, h = h0 === undefined ? 90 : h0, s0 = 0;
    const endOf = (p, d) => {
        if (p.g.line !== undefined || p.g.stop !== undefined) return { x: p.x + d * Math.sin(p.h * D2R), y: p.y + d * Math.cos(p.h * D2R), h: p.h };
        const R = p.g.R, dir = p.g.dir, th = d / R;
        const cx = p.x + dir * R * Math.cos(p.h * D2R), cy = p.y - dir * R * Math.sin(p.h * D2R);
        const a = Math.atan2(p.x - cx, p.y - cy) + dir * th;
        return { x: cx + R * Math.sin(a), y: cy + R * Math.cos(a), h: (p.h + dir * th / D2R + 360) % 360 };
    };
    for (const g of segs) {
        if (g.turn !== undefined) { h = (h + g.turn + 360) % 360; continue; }
        const L = g.stop !== undefined ? 0 : g.line !== undefined ? g.line : g.arc;
        const p = { s0, x, y, h, g, L };
        parts.push(p);
        const e = endOf(p, L);
        x = e.x; y = e.y; h = e.h; s0 += L;
    }
    return { parts, len: s0, endOf };
}
/**
 * Drives a path: Vehicle2 at 10 Hz, fixes at navHz (3), the 5 Hz tick while busy, as cams.js does. o: { navHz, src
 * ('nav' | 'course' | 'none': no heading), noise (m), hnoise (deg), hq (heading in whole degrees), gaps [[t0, t1]], silent
 * (t -> V2 says nothing), lht, mode(cc) -> mode, mobileOk(cc), kinds, warn, at (t -> fn(m) at that time), m (a matcher),
 * route ((t, s) -> Maps on cluster's turn as waze.js keeps it, or null: before each fix m.setRoute(nav.js routeOf(it, t)),
 * t the file clock too), routeOpts (routeOf's) }.
 * -> { m, ev (the events with s, the distance driven at each), samples [{ t, s, x, y, h, cam, sec }], sOf, tOf, endT }
 */
let TRACE = null, ROUTE_NULL = false;            // §19 R12: every drive's events kept; setRoute(null) before each fix
function drive2(st, pth, o) {
    const opt = o || {};
    const ccs = st.meta.ccs;
    const m = opt.m || new Matcher({ store: st, kinds: opt.kinds, warn: opt.warn,
        mode: (c) => (opt.mode ? opt.mode(ccs[c]) : 'warn'), mobileOk: (c) => (opt.mobileOk ? opt.mobileOk(ccs[c]) : true), lht: (c) => !!(opt.lht && opt.lht(ccs[c])) });
    const navMs = 1000 / (opt.navHz || 3);
    let t = 1000, nextFix = t, nextTick = t, s = 0, pi = 0;
    const samples = [], sAt = [];
    const total = pth.len;
    const stopLeft = new Map();
    let guard = 0;
    while (pi < pth.parts.length && guard++ < 2000000) {
        const p = pth.parts[pi];
        let kmh = p.g.stop !== undefined ? 0 : p.g.kmh;
        if (p.g.stop !== undefined) { const left = stopLeft.has(pi) ? stopLeft.get(pi) : p.g.stop; if (left <= 0) { pi++; continue; } stopLeft.set(pi, left - 100); }
        const pos = pth.endOf(p, Math.min(p.L, s - p.s0));
        if (opt.at && opt.at[t]) opt.at[t](m);
        const silent = opt.silent && opt.silent(t);
        if (!silent) m.speed(kmh, t);
        const gap = (opt.gaps || []).some((g) => t >= g[0] && t < g[1]);
        if (t >= nextFix) {
            nextFix += navMs;
            if (!gap) {
                const n = opt.noise || 0;
                const ll = toLL(pos.x + n * Math.sin(t / 377), pos.y + n * Math.cos(t / 291));
                let h = pos.h;
                if (opt.hnoise) h += opt.hnoise * Math.sin(t / 1300);
                if (opt.hq) h = Math.round(h);
                const src = opt.src || 'nav';
                if (opt.route) m.setRoute(Nav.routeOf(opt.route(t, s), t, opt.routeOpts));
                else if (ROUTE_NULL) m.setRoute(null);
                m.fix({ t, lat: ll[0], lon: ll[1], hdg: src === 'none' ? null : (h + 360) % 360, hdgSrc: src === 'none' ? null : src });
                if (opt.onFix) opt.onFix(t, m, s);
                const sn = m.state(t);
                samples.push({ t, s, x: pos.x, y: pos.y, h: pos.h, cam: sn.cam, sec: sn.sec, k: m.kNow });
            }
        }
        if (t >= nextTick) { nextTick += 200; if (m.busy(t)) m.tick(t); }
        sAt.push([t, s]);
        if (p.g.stop === undefined) {
            s += kmh / 3.6 * 0.1;
            while (pi < pth.parts.length && pth.parts[pi].g.stop === undefined && s >= pth.parts[pi].s0 + pth.parts[pi].L) pi++;
        }
        t += 100;
        if (s >= total && pi >= pth.parts.length) break;
    }
    const sOf = (tt) => { let lo = 0, hi = sAt.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sAt[mid][0] <= tt) lo = mid; else hi = mid - 1; } return sAt.length ? sAt[lo][1] : 0; };
    const tOf = (ss) => { for (let i = 0; i < sAt.length; i++) if (sAt[i][1] >= ss) return sAt[i][0]; return Infinity; };
    const ev = m.events.map((e) => Object.assign({}, e, { s: sOf(e.at) }));
    if (TRACE) TRACE.push(ev.map((e) => e.e + (e.dr ? '(dr)' : '') + '@' + e.at + ':' + e.x + ':' + e.k).join(' '));
    return { m, ev, samples, sOf, tOf, endT: t };
}
const evStr = (r) => r.ev.map((e) => e.e + (e.dr ? '(dr)' : '') + '@' + e.x).join(' ');
const names = (r) => r.ev.map((e) => e.e).join(' ');
const first = (r, e) => r.ev.find((x) => x.e === e) || null;
const line = (len, kmh) => ({ line: len, kmh });
/** A camera on a path at s (side: metres to the right), facing along it. */
function onPath(pth, s, side) {
    const p = pth.parts.filter((q) => q.s0 <= s).pop();
    const e = pth.endOf(p, s - p.s0);
    const d = side || 0;
    return { x: e.x + d * Math.cos(e.h * D2R), y: e.y - d * Math.sin(e.h * D2R), h: e.h };
}

/* ---------------- 5. the synthetic tracks ---------------- */

function checkTracks() {
    const T = (name, recs, segs, o) => drive2(storeOf(recs), path2(segs), o);
    let r = T('1', [cam(2000, 0, { bearing: 90 })], [line(3000, 50)]);
    let a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x <= 300 && a.x > 294, '5 track 1, 50 km/h: captured at about 296 m (L 300), passed', evStr(r));
    r = T('2', [cam(2000, 0, { bearing: 90 })], [line(3000, 130)]);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x <= 542 && a.x > 529, '5 track 2, 130 km/h: captured at about 541 m (L 542: 15 s), passed', evStr(r));
    r = T('3', [cam(2000, 50, { bearing: 90 })], [line(3000, 50)]);
    ok(names(r) === '', '5 track 3: a parallel road 50 m away: nothing', evStr(r));
    r = T('3b', [cam(2000, 35, { bearing: 90 })], [line(3000, 110)]);
    ok(names(r) === '', '5 track 3b: a parallel road 35 m away at 110 km/h: nothing (R8)', evStr(r));
    r = T('4', [cam(2000, 20, { bearing: 270 })], [line(3000, 130)]);
    ok(names(r) === '', '5 track 4: the opposite carriageway (west, 20 m left): nothing', evStr(r));
    r = T('4b', [cam(2000, 20, { bearing: 270, bidir: true })], [line(3000, 130)]);
    ok(names(r) === 'acquire passed', '5 track 4b: the same, both ways: captured, passed', evStr(r));
    r = T('4c', [cam(2000, 20)], [line(3000, 130)]);
    ok(names(r) === '', '5 track 4c: no direction, 20 m left: nothing (R9)', evStr(r));
    r = T('4d', [cam(2000, -8)], [line(3000, 130)]);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 515 && a.x <= 542, '5 track 4d: no direction, 8 m right: captured at about 530 m, passed', evStr(r));
    r = T('5', [cam(2000, 0, { bearing: 0 })], [line(3000, 100)]);
    ok(names(r) === '', '5 track 5: an overpass (north over the road): nothing', evStr(r));
    r = T('5b', [cam(2000, 0)], [line(3000, 100)]);
    ok(names(r) === 'acquire passed', '5 track 5b: an overpass with no direction: captured, passed (the rest risk, §R)', evStr(r));
    r = T('6', [cam(2000, 0, { bearing: 90 })], [line(1800, 50), { turn: 180 }, line(1800, 50)]);
    const r6b = T('6b', [cam(2000, 0, { bearing: 90 })], [line(1800, 50), { turn: 90 }, line(10, 10), { turn: 90 }, line(1800, 50)]);
    ok(names(r) === 'acquire lost' && names(r6b) === 'acquire lost', '5 track 6: a U-turn 200 m before (in place, and over 10 m): captured, lost (not passed)', evStr(r) + ' | ' + evStr(r6b));
    const e7 = toLL(6000, 0);
    // its length the straight 4 800 m (as rs_toll's: shorter than the 5 km of road): the average by the odometer, not by len
    r = T('7', [cam(1000, 0, { type: 'average_section', bearing: 90, maxspeed: 130, section: { end_lat: r6(e7[0]), end_lon: r6(e7[1]), len_m: 4800 } })], [line(3000, 120), line(4000, 140)]);
    let d = first(r, 'sec-done');
    ok(names(r) === 'acquire sec-in sec-done' && d && Math.abs(d.x - 131) <= 1, '5 track 7: a 5 km section, 2 km at 120 and 3 km at 140: its start captured, in, done, average 131 (by the odometer)', evStr(r));
    const e7b = toLL(6000, 3000);
    r = T('7b', [cam(1000, 0, { type: 'average_section', bearing: 90, maxspeed: 130, section: { end_lat: r6(e7b[0]), end_lon: r6(e7b[1]), len_m: 5000 } })], [line(9000, 130)]);
    d = first(r, 'sec-noend');
    ok(names(r) === 'acquire sec-in sec-noend' && d && Math.abs(d.x - 130) <= 1 && Math.abs(d.s - first(r, 'sec-in').s - 7500) < 60,
        '5 track 7b: a section whose end is never reached, 130 km/h: in, no end after 1.5 times its length, average 130', evStr(r));
    r = T('8', [cam(2000, 0, { bearing: 90 })], [line(3000, 72)], { gaps: [[91000, 101000]] });
    ok(names(r) === 'acquire passed' && first(r, 'passed').dr === true, '5 track 8: no GPS for 10 s before the camera, 72 km/h: captured, passed by dead reckoning', evStr(r));
    r = T('9', [cam(2000, 0, { bearing: 90 })], [line(4000, 80)], { gaps: [[71000, 131000]] });
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 310 && a.x <= 334 && first(r, 'passed').dr === true, '5 track 9: a 60 s tunnel, the camera inside, 80 km/h: captured by dead reckoning at about 333 m, passed', evStr(r));
    r = T('10', [cam(2000, 0, { bearing: 90 }), cam(2300, 0, { bearing: 90 })], [line(3000, 50)]);
    ok(names(r) === 'acquire passed acquire passed' && r.ev[0].k !== r.ev[2].k, '5 track 10: two cameras 300 m apart: 1 captured, passed, 2 captured, passed', evStr(r));
    r = T('11', [cam(2000, 12, { bearing: 0 })], [line(3000, 50)]);
    ok(names(r) === '', '5 track 11: a crossing street\'s camera (north, 12 m aside): nothing', evStr(r));
    r = T('12', [cam(2000, 0, { bearing: 90 })], [line(3000, 50)], { noise: 8 });
    ok(names(r) === 'acquire passed', '5 track 12: fixes with 8 m noise: captured and passed once (no flicker)', evStr(r));
    r = T('13', [cam(2000, 0, { bearing: 90 })], [line(3000, 130)], { navHz: 1, src: 'course' });
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 500 && a.x <= 542, '5 track 13: GPS only at 1 Hz, 130 km/h: captured at about 519 m, passed', evStr(r));
    let pth = path2([line(1000, 90), { arc: 600, R: 500, dir: 1, kmh: 90 }]);
    let c = onPath(pth, 1300);
    r = drive2(storeOf([cam(c.x, c.y, { bearing: Math.round(c.h) })]), pth);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 150 && a.x <= 260, '5 track 14: R 500 m, the camera 300 m into the curve, 90 km/h (L 375): captured late (the bend starts past the lead point: the rest risk)', evStr(r));
    info('5 track 14 captured at ' + a.x + ' m (CORE\'s estimate about 164; L 375)');
    {
        // one fix ahead in the window (along 294 m, 5 m right), the next ones after a 90 deg turn to the left
        const st15 = storeOf([cam(2000, -5)]);
        const m = new Matcher({ store: st15, mode: () => 'warn', mobileOk: () => true, lht: () => false });
        const fx15 = [[1690, 0, 90], [1705.6, 0, 90], [1705.6, 5.6, 0], [1705.6, 11.2, 0], [1705.6, 16.8, 0], [1705.6, 22.4, 0]];
        fx15.forEach((f, i) => { const t = 1000 + i * 333; m.speed(60, t); const ll = toLL(f[0], f[1]); m.fix({ t, lat: ll[0], lon: ll[1], hdg: f[2], hdgSrc: 'nav' }); });
        ok(m.events.length === 0 && m.pend.size === 0, '5 track 15: no direction, one fix ahead in the window, then a 90 deg turn away: nothing', J(m.events));
    }
    r = T('16', [cam(2000, -20, { bearing: 90 })], [line(1850, 50), { turn: -15 }, line(1000, 50)]);
    const pe = first(r, 'parallel');
    ok(names(r) === 'acquire parallel' && pe.x >= 100, '5 track 16: a fork 15 deg left 150 m before the camera (20 m right, east): captured, then parallel before along < 100 m', evStr(r));
    r = T('16b', [cam(2000, -20, { bearing: 90 })], [line(1700, 50), { turn: -15 }, line(1000, 50)]);
    ok(names(r) === '', '5 track 16 at 300 m: the camera is 97 m aside from the fork on: never captured', evStr(r));
    r = T('U', [cam(2000, 0, { bearing: 90, bidir: true })], [line(2100, 50), { turn: 180 }, line(600, 50)]);
    ok(names(r) === 'acquire passed acquire passed' && r.ev[0].k === r.ev[2].k, '5 a U-turn after passing a camera both ways: captured again', evStr(r));
    r = T('red', [cam(2000, 0, { bearing: 90, type: 'red_light' })], [line(3000, 50)], { kinds: { fixed: true, red: false, avg: true, mobile: true } });
    const r2 = T('red2', [cam(2000, 0, { bearing: 90, type: 'red_light' })], [line(3000, 50)]);
    ok(names(r) === '' && names(r2) === 'acquire passed' && r2.ev[0].kind === 'red', '5 red lights off (camsRed): a red-light camera says nothing; on: kind red', evStr(r) + ' | ' + evStr(r2));
    r = T('stand', [cam(2000, 0, { bearing: 90 }), cam(2200, 0, { bearing: 90 })], [line(1900, 50), { stop: 60000 }, line(5, 5), { stop: 30000 }, line(1000, 50)]);
    const atStop = r.samples.filter((x) => x.s > 1899 && x.s < 1906);
    ok(names(r) === 'acquire passed acquire passed' && atStop.every((x) => x.cam && x.cam.phase === 'ahead' && x.cam.m <= 102 && x.cam.m >= 94) && r.ev[2].s > 1906,
        '5 standing at a camera (90 s under 10 km/h): the capture held, no new one until the car moves on', evStr(r));
    // the curves (D-1): navigation's heading, no noise; on the arc at least 600 m before the lead point
    const curve = (R, dir, kmh, s, side, extra) => {
        const p = path2([{ arc: s + 600, R, dir, kmh }]);
        const q = onPath(p, s, side || 0);
        return drive2(storeOf([cam(q.x, q.y, Object.assign({ bearing: Math.round(q.h) % 360 }, extra || {}))]), p, extra && extra.drive);
    };
    r = curve(1000, 1, 130, 1500);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 400 && a.x <= 424, '5 C1: right R 1 000 m, 130 km/h, the camera on the road facing along: captured between 400 and 424 m, passed', evStr(r));
    r = curve(1000, -1, 130, 1500);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 400 && a.x <= 424, '5 C2: the same to the left: between 400 and 424 m, passed', evStr(r));
    r = curve(2000, 1, 130, 1500);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 542 - 60 && a.x <= 542, '5 C3: right R 2 000 m: captured between L - 60 and L', evStr(r));
    pth = path2([{ arc: 1500, R: 500, dir: -1, kmh: 90 }]);
    c = onPath(pth, 1000, 4);
    r = drive2(storeOf([cam(c.x, c.y)]), pth);
    a = first(r, 'acquire');
    ok(names(r) === 'acquire passed' && a.x >= 280, '5 C4: left R 500 m, 90 km/h, a camera with no direction on the car\'s side: captured at 280 m or more', evStr(r));
    const c5 = [];
    [[1000, 1, 130], [500, 1, 90], [1000, -1, 130], [500, -1, 90]].forEach((x) => {
        const p = path2([{ arc: 2100, R: x[0], dir: x[1], kmh: x[2] }]);
        const q = onPath(p, 1500, -50 * x[1]);
        const rr = drive2(storeOf([cam(q.x, q.y, { bearing: Math.round(q.h) % 360 })]), p, { hq: true });
        if (names(rr) !== '') c5.push(x.join('/') + ': ' + evStr(rr));
    });
    ok(!c5.length, '5 C5: a concentric road 50 m outside (R 1 000 and R 500, both ways), heading in whole degrees: nothing', c5.join(' | '));
    const c6 = [];
    [50, 70, 90, 110, 130].forEach((v) => {
        const p = path2([line(700, v), { arc: 300, R: 500, dir: -1, kmh: v }, { arc: 600, R: 500, dir: 1, kmh: v }]);
        const q = onPath(p, 1200);
        const rr = drive2(storeOf([cam(q.x, q.y, { bearing: Math.round(q.h) % 360 })]), p);
        if (names(rr) !== 'acquire passed') c6.push(v + ': ' + evStr(rr));
    });
    ok(!c6.length, '5 C6: an S (R 500 left 300 m, then right), the camera 200 m past the turn over, 50..130 km/h: exactly captured, passed', c6.join(' | '));
    const c7 = [];
    let kMax = 0;
    [[cam(2000, 0, { bearing: 90 }), 50, 'acquire passed'], [cam(2000, 0, { bearing: 90 }), 130, 'acquire passed'], [cam(2000, 50, { bearing: 90 }), 50, '']].forEach((x, i) => {
        const rr = T('C7', [x[0]], [line(3000, x[1])], { src: 'course', hnoise: 3 });
        rr.samples.forEach((sm) => { kMax = Math.max(kMax, Math.abs(sm.k)); });
        if (names(rr) !== x[2]) c7.push((i + 1) + ': ' + evStr(rr));
    });
    const r3b = T('C7', [cam(2000, 35, { bearing: 90 })], [line(3000, 110)], { src: 'course', hnoise: 3 });
    r3b.samples.forEach((sm) => { kMax = Math.max(kMax, Math.abs(sm.k)); });
    ok(!c7.length && kMax === 0 && !/passed/.test(names(r3b)), '5 C7: straight, a course with +-3 deg noise: k = 0 at every fix; tracks 1-3 the same; 3b never passed', c7.join(' | ') + ' k ' + kMax + ' 3b ' + evStr(r3b));
    info('5 C7 3b with a +-3 deg course: ' + (evStr(r3b) || 'nothing') + ' (the noise moves cross by up to 24 m at L 458: geometry, not a curve)');
}

/* ---------------- 6. replays on real camera places ---------------- */

/** CORE §T.3 on one store of real places; label: what it is in the check lines. */
function replayOn(st, label) {
    const mode = (cc) => (st.meta.cc[cc] ? st.meta.cc[cc].mode : 'off');
    const rows = [];
    for (let i = 0; i < st.n; i++) {
        const t = st.t[i];
        if (t > 2 || mode(st.meta.ccs[st.c[i]]) !== 'warn') continue;
        const si = st.secOf(i);
        if (t === 2 && si >= 0 && (st.sec.flags[si] & 1) && st.sec.corr[si] >= 0) continue;          // a toll ticket's section
        rows.push(i);
    }
    rows.sort((x, y) => st.k[x] - st.k[y]);
    const dird = rows.filter((i) => st.brg[i] >= 0 && !st.bi[i]).slice(0, 200), none = rows.filter((i) => st.brg[i] < 0).slice(0, 100), bi = rows.filter((i) => st.brg[i] >= 0 && st.bi[i]).slice(0, 20);
    // a straight track of 2 km through the camera (its place as the frame's origin: x east, y north, metres); side: where
    // the camera is from the car's line (+ right)
    const run = (i, hdg, side, kmh) => {
        const la = st.lat[i] / 1e5, lo = st.lon[i] / 1e5;
        const kx = MDEG * Math.cos(la * D2R);
        const m = new Matcher({ store: st, mode: (c) => mode(st.meta.ccs[c]), mobileOk: () => true, lht: () => false });
        const v = kmh || 90, L = 2000;
        const ev = [];
        let t = 1000;
        for (let s = -L / 2 - 500; s <= L / 2; s += v / 3.6 * 0.1, t += 100) {
            m.speed(v, t);
            if (t % 300 === 100) {
                const x = s * Math.sin(hdg * D2R) - side * Math.cos(hdg * D2R), y = s * Math.cos(hdg * D2R) + side * Math.sin(hdg * D2R);
                m.fix({ t, lat: la + y / MDEG, lon: lo + x / kx, hdg, hdgSrc: 'nav' });
            }
            if (t % 200 === 0 && m.busy(t)) m.tick(t);
        }
        return m.events.slice();
    };
    const L90 = 375;
    let good = 0, other = 0, otherAt = [], bad = [];
    dird.concat(bi).forEach((i) => {
        const ev = run(i, st.brg[i], 0);
        const mine = ev.filter((e) => e.k === st.k[i]);
        const acq = mine.find((e) => e.e === 'acquire');
        if (acq && acq.x >= L90 - 60 && acq.x <= L90 && mine.some((e) => e.e === 'passed' || e.e === 'sec-in')) good++;
        else if (ev.length && ev[0].k !== st.k[i]) { other++; otherAt.push(ev[0].x); } else bad.push(st.k[i] + ':' + ev.map((e) => e.e + '@' + e.x).join(','));
    });
    const nDir = dird.length + bi.length;
    ok(nDir >= 10 && good >= Math.ceil(0.95 * (nDir - other)) && bad.length <= Math.floor(0.05 * nDir), '6 ' + label + ': ' + nDir + ' cameras with a direction, driven along it at 90 km/h: captured between L - 60 and L, passed (' + good + '; a nearer one ahead first: ' + other + ')', bad.slice(0, 5).join(' | '));
    if (other) info('6 ' + label + ': another camera captured first ' + other + ' times, at ' + otherAt.join(', ') + ' m (real neighbours)');
    let against = 0, across = 0, par = 0, unkLeft = 0, unkOn = 0, unkOther = 0;
    dird.forEach((i) => {
        if (run(i, (st.brg[i] + 180) % 360, 0).some((e) => e.k === st.k[i] && e.e === 'acquire')) against++;
        if (run(i, (st.brg[i] + 90) % 360, 0).some((e) => e.k === st.k[i] && e.e === 'acquire')) across++;
        if (run(i, st.brg[i], -50).some((e) => e.k === st.k[i] && e.e === 'acquire')) par++;
    });
    none.forEach((i) => {
        if (run(i, 90, -20).some((e) => e.k === st.k[i] && e.e === 'acquire')) unkLeft++;
        const ev = run(i, 90, 0);
        if (ev.some((e) => e.k === st.k[i] && e.e === 'acquire')) unkOn++;
        else if (ev.length && ev[0].k !== st.k[i]) unkOther++;          // a neighbour a few metres off held first (real data)
    });
    ok(against === 0 && across === 0 && par === 0, '6 ' + label + ': against their direction, across them (90 deg), on a parallel 50 m away: never captured', J({ against, across, par }));
    ok(unkLeft === 0 && unkOn >= Math.ceil(0.95 * (none.length - unkOther)) && unkOther <= Math.floor(0.15 * none.length), '6 ' + label + ': ' + none.length + ' without a direction: from 20 m left never, through them captured (' + unkOn + '; a neighbour held first: ' + unkOther + ')', J({ unkLeft, unkOn, unkOther }));
    return { dird: dird.length, none: none.length, bi: bi.length };
}

function checkReplays() {
    replayOn(CamStore.fromObject(JSON.parse(PACKS.europe_fixtures.raw.toString('utf8'))).store, 'europe_fixtures');
    // the built-in base (step D): only its countries that warn, 200 with a direction, 100 without, 20 both ways
    let st = null;
    try { st = CamStore.fromObject(baseObj()).store; } catch (e) { st = null; }
    if (!ok(!!st && st.n > 0, '6 the built-in base: CamStore.fromObject takes base.json', st ? st.n : 'none')) return;
    const notWarn = {};
    for (let i = 0; i < st.n; i++) { const cc = st.meta.ccs[st.c[i]]; if (!st.meta.cc[cc] || st.meta.cc[cc].mode !== 'warn') notWarn[cc] = (notWarn[cc] || 0) + 1; }
    ok(!Object.keys(notWarn).length, '6 the built-in base: every row in a country that warns by its own header (no Bosnia, no North Macedonia)', J(notWarn));
    const n = replayOn(st, 'the built-in base');
    ok(n.dird === 200 && n.none === 100 && n.bi === 20, '6 the built-in base: 200 cameras with a direction, 100 without, 20 both ways, picked by k', J(n));
}

/** The built-in base through the service as the car has it: kit/runtime/pack.js on apps/cat_clusters/cams, no server. */
async function checkBaseLoad() {
    let man = null;
    try { man = JSON.parse(fs.readFileSync(BASE_MANIFEST, 'utf8')); } catch (e) { man = null; }
    const rows = man && man.base ? man.base.rows : -1;
    const ccs = man && man.files ? Object.keys(man.files).filter((cc) => man.files[cc].rows > 0).length : -1;
    const m = mkCams({ realPack: true });
    m.cams.start();
    await waitFor(() => !m.cams.loading && !m.cams.serverLoading, 8000);
    const v = m.cams.view();
    const line = m.log.lines.filter((l) => /cams: base built-in/.test(l));
    ok(v.data.src === 'base' && v.data.rows === rows && v.data.set === 'base' && v.data.serial === 0 && /^© OpenStreetMap contributors, ODbL/.test(v.data.attr) && v.dl.state === 'due',
        '6 cams.start() paired, no pack on the flash yet: the built-in base through kit/runtime/pack.js (data.src base, ' + rows + ' rows; the server\'s first pack due)', J([v.data.src, v.data.rows, v.data.set, v.data.serial, v.dl.state]));
    ok(line.length === 1 && new RegExp('^info cams: base built-in: ' + rows + ' rows, ' + ccs + ' countries, loaded in \\d+ ms$').test(line[0]),
        '6 its log line: cams: base built-in: ' + rows + ' rows, ' + ccs + ' countries (as MANIFEST.json counts them), loaded in <ms> ms', J(line));
    m.cams.stop();
}

/* ---------------- 7. sections, zones, mobile spots, the toll ticket ---------------- */

function checkZones() {
    // a zone stretch with a direction (2 km), 90 km/h
    let r = drive2(storeOf([cam(2000, 0, { type: 'zone', bearing: 90, maxspeed: 90, len: 2000 })]), path2([line(6000, 90)]));
    const zin = r.samples.filter((x) => x.cam && x.cam.kind === 'zone' && x.cam.phase === 'in');
    const zah = r.samples.filter((x) => x.cam && x.cam.kind === 'zone' && x.cam.phase === 'ahead');
    const out = first(r, 'zone-out');
    ok(names(r) === 'zone-ahead zone-in zone-out' && first(r, 'zone-ahead').x <= 375 && zah.length && zah.every((x) => Math.abs(x.cam.m - (2000 - x.s)) <= 3 && x.cam.warn === 375) &&
        zin.length && zin.every((x) => x.cam.m === Math.max(0, Math.round(4000 - x.s)) || Math.abs(x.cam.m - (4000 - x.s)) <= 3) && out.s > 4050 && out.s < 4070,
        '7 a zone stretch (2 km, with a direction): ahead from the lead (m to its start, warn L), in (m what is left), out 50 m past its end', evStr(r));
    // a zone circle, no heading (the old circle): in within R, out past R + 50
    r = drive2(storeOf([cam(2000, 0, { type: 'zone', bearing: null, len: 2000 })]), path2([line(4000, 60)]), { src: 'none' });
    let zi = first(r, 'zone-in');
    ok(names(r) === 'zone-in zone-out' && zi.s >= 1000 && zi.s < 1010 && first(r, 'zone-out').s > 3050 && first(r, 'zone-out').s < 3060 &&
        r.samples.filter((x) => x.cam && x.cam.phase === 'in').every((x) => x.cam.m === null),
        '7 a zone circle (R 1 km) with no heading: in inside it (no distance), out past R + 50', evStr(r));
    // D-7: a town's circle (L 300, R 150) with the camera at its near edge: ahead from the lead (300 m at 50 km/h) to the edge, then in
    r = drive2(storeOf([cam(2150, 0, { type: 'zone', bearing: null, len: 300 })]), path2([line(3000, 50)]));
    const ah = r.samples.filter((x) => x.cam && x.cam.phase === 'ahead');
    zi = first(r, 'zone-in');
    ok(names(r) === 'zone-ahead zone-in zone-out' && first(r, 'zone-ahead').x <= 300 && first(r, 'zone-ahead').x >= 294 && ah.every((x) => Math.abs(x.cam.m - (2000 - x.s)) <= 3) &&
        zi.s >= 2000 && zi.s < 2006, '7 D-7: a town\'s zone circle (R 150 m): ahead from 300 m to its edge (m to the edge), then in', evStr(r));
    r = drive2(storeOf([cam(2150, 200, { type: 'zone', bearing: null, len: 300 })]), path2([line(3000, 50)]));
    ok(names(r) === '', '7 a circle beside the road (|r_c| >= R): nothing', evStr(r));
    // D-6: mobile spots on their own road only
    const mob = () => [cam(3000, 0, { type: 'mobile_zone', bearing: 90, maxspeed: 80, len: 1000 })];
    r = drive2(storeOf(mob()), path2([line(6000, 60)], 90, 0, -300));
    ok(names(r) === '', '7 D-6: a road 300 m beside a mobile spot: nothing', evStr(r));
    r = drive2(storeOf(mob()), path2([line(6000, 60)], 270, 6000, 0));
    ok(names(r) === '', '7 D-6: the opposite way of a spot whose direction is known: nothing', evStr(r));
    r = drive2(storeOf(mob()), path2([line(6000, 60)]));
    const vis = r.samples.filter((x) => x.cam && x.cam.kind === 'mobile');
    ok(/^mobile-in mobile-out$/.test(names(r)) && vis.length && Math.abs(vis[0].s - 2500) <= 7 && Math.abs(vis[vis.length - 1].s - 3500) <= 7 && vis.every((x) => x.cam.phase === 'in' && x.cam.m === null && x.cam.len === 1000),
        '7 D-6: along the spot\'s road: in from 500 m before it to 500 m after it (one fix either way), no distance', evStr(r) + ' ' + (vis.length ? vis[0].s.toFixed(0) + '..' + vis[vis.length - 1].s.toFixed(0) : ''));
    r = drive2(storeOf(mob()), path2([line(6000, 60)], 90, 0, -300), { src: 'none' });
    const r2 = drive2(storeOf(mob()), path2([line(6000, 60)]), { src: 'none' });
    const v2 = r2.samples.filter((x) => x.cam && x.cam.kind === 'mobile');
    ok(names(r) === 'mobile-in mobile-out' && names(r2) === 'mobile-in mobile-out' && Math.abs(v2[0].s - 2500) <= 7 && first(r2, 'mobile-out').s > 3550,
        '7 no heading: the old circle (R 500: the road 300 m aside too; out past R + 50)', evStr(r) + ' | ' + evStr(r2));
    r = drive2(storeOf([cam(3000, 0, { type: 'mobile_zone', bearing: 90, len: 1000, country: 'NO' })]), path2([line(6000, 60)]), { mobileOk: (cc) => cc !== 'NO' });
    ok(names(r) === '', '7 a country without mobile spots (Norway\'s flag): its spot never shown', evStr(r));
    const rOff = drive2(storeOf(mob()), path2([line(6000, 60)]), { kinds: { fixed: true, red: true, avg: true, mobile: false } });
    ok(names(rOff) === '', '7 camsMobile off: no spot', evStr(rOff));
    checkTicket();
}

/** Serbia's toll ticket (D-4): 4 plazas, 6 unofficial sections of a corridor between neighbours (T:f east, T:b west). */
function ticketStore(extra) {
    const P4 = [[1000, 300], [7000, 300], [13000, 300], [19000, 300]];
    const recs = [];
    const sec = (a, b, corr, brg) => {
        const e = toLL(b[0], b[1]);
        recs.push(cam(a[0], a[1], { type: 'average_section', bearing: brg, maxspeed: 130, q: 1, section: { end_lat: r6(e[0]), end_lon: r6(e[1]), len_m: 6000, unofficial: true, corridor: corr, ord: 0 } }));
    };
    for (let i = 0; i < 3; i++) { sec(P4[i], P4[i + 1], 'T:f', 90); sec(P4[i + 1], P4[i], 'T:b', 270); }
    return storeOf(recs.concat(extra || []));
}
function ticketRoute(stopMs) {
    const main = stopMs ? [line(8700, 135), { stop: stopMs }, line(8000, 140)] : [line(8700, 135), line(8000, 140)];
    // in through plaza 1 at 40 km/h (the booth), down to the main road, 130-150 past plazas 2 and 3 (300 m aside), up and
    // out through plaza 4 with a stop at the booth
    return path2([line(1300, 40), { turn: 90 }, line(300, 60), { turn: -90 }].concat(main, [{ turn: -90 }, line(300, 60), { turn: 90 }, line(1000, 40), { stop: 10000 }, line(800, 40)]), 90, 0, 300);
}
function checkTicket() {
    const st = ticketStore();
    ok(st.plazas.n === 4 && st.plazas.corr.every((c) => c === 'T') && Array.from(st.plazas.lim).every((x) => x === 130), '7 the store\'s plazas: the 12 ends of 6 sections merged within 50 m into 4, corridor T, 130', J([st.plazas.n, st.plazas.corr]));
    let r = drive2(st, ticketRoute(0));
    const sin = r.ev.filter((e) => e.e === 'sec-in'), sdone = r.ev.filter((e) => e.e === 'sec-done');
    const want = sin.length && sdone.length ? (sdone[0].s - sin[0].s) / ((sdone[0].at - sin[0].at) / 1000) * 3.6 : -1;
    const shown = r.samples.filter((x) => x.sec && x.sec.ticket && x.sec.phase === 'in');
    ok(sin.length === 1 && sdone.length === 1 && Math.abs(sdone[0].x - want) <= 1 && !r.ev.some((e) => e.e === 'acquire') && r.m.counts.sections === 2,
        '7 D-4 the ticket: in through plaza 1 (40 km/h), the main road past 2 and 3, out through 4 (a stop): one sec-in, one sec-done, the average = odometer / time (+-1), no capture of the pairs',
        evStr(r) + ' want ' + want.toFixed(1));
    ok(shown.length && shown.every((x) => x.sec.phase === 'in' && x.sec.left === null && x.sec.len === 0 && x.sec.unofficial && x.sec.corridor === 'T' && x.sec.lim === 130) &&
        Math.abs(shown[0].s - sin[0].s - 2000) <= 45, '7 the ticket in status().sec from 2 km on: ticket, no left, len 0, corridor, limit',
        shown.length ? J(shown[0].sec) + ' at ' + (shown[0].s - sin[0].s).toFixed(0) : 'none');
    r = drive2(st, path2([line(2000, 70)], 90, 6000, 220));
    ok(names(r) === '', '7 a local road 80 m from plaza 2 at 70 km/h: no passage', evStr(r));
    r = drive2(st, ticketRoute(600000));
    const a2 = r.ev.filter((e) => e.e === 'sec-in'), d2 = r.ev.filter((e) => e.e === 'sec-done');
    const want2 = a2.length && d2.length ? (d2[0].s - a2[0].s) / ((d2[0].at - a2[0].at) / 1000) * 3.6 : -1;
    ok(a2.length === 1 && d2.length === 1 && Math.abs(d2[0].x - want2) <= 1 && d2[0].x < sdone[0].x - 20, '7 a 10 minute stop inside the ticket: its average counts it', evStr(r) + ' want ' + want2.toFixed(1));
    let swapped = false;
    r = drive2(st, ticketRoute(0), { onFix: (t, m, s) => { if (!swapped && s > 8000) { swapped = true; m.setStore(ticketStore()); } } });
    ok(swapped && r.ev.filter((e) => e.e === 'sec-in').length === 1 && r.ev.filter((e) => e.e === 'sec-done').length === 1, '7 the ticket lives through a new base (it holds no row)', evStr(r));
    // a point inside the ticket is warned as usual
    r = drive2(ticketStore([cam(10000, 0, { bearing: 90, maxspeed: 130 })]), ticketRoute(0));
    ok(/sec-in acquire passed sec-done/.test(names(r)), '7 a camera inside the ticket: warned as usual', evStr(r));
}

/* ---------------- 8. dead reckoning ---------------- */

function checkDeadReckoning() {
    // Vehicle2 silent and no fixes after the capture: the distance holds (no 'passed' by reckoning), lost after 120 s
    const r = drive2(storeOf([cam(2000, 0, { bearing: 90 })]), path2([line(1760, 72), { stop: 200000 }]), { gaps: [[89000, 1e9]], silent: (t) => t >= 89000 });
    const held = r.samples.length ? r.samples[r.samples.length - 1] : null;
    ok(names(r) === 'acquire lost-nofix' && r.ev[1].at - 88800 >= 119000 && r.ev[1].at - 88800 <= 122000, '8 Vehicle2 silent and no fix after the capture: the distance stands, lost-nofix 120 s after the last fix',
        evStr(r) + ' at ' + (r.ev[1] ? r.ev[1].at : ''));
    const m = r.m;
    const sm = m.state(r.ev[1].at + 1000);
    ok(held && sm.cam === null, '8 ... and nothing shown once lost', J(sm));
    // drS: the seconds since the last fix, the distance meanwhile by Vehicle2
    const mm = new Matcher({ store: storeOf([cam(2000, 0, { bearing: 90 })]), mode: () => 'warn', mobileOk: () => true, lht: () => false });
    let s1 = null, s2 = null;
    for (let t = 1000; t <= 92000; t += 100) {
        mm.speed(72, t);
        if (t <= 87000 && t % 300 === 100) { const ll = toLL((t - 1000) / 1000 * 20, 0); mm.fix({ t, lat: ll[0], lon: ll[1], hdg: 90, hdgSrc: 'nav' }); }
        if (t % 200 === 0 && mm.busy(t)) mm.tick(t);
        if (t === 87000) s1 = mm.state(t);
        if (t === 92000) s2 = mm.state(t);
    }
    ok(s1.cam && s1.cam.drS === 0 && s2.cam && s2.cam.drS === 5 && s1.cam.m - s2.cam.m >= 95 && s1.cam.m - s2.cam.m <= 101,
        '8 drS: 0 with fresh fixes, 5 after 5 s without one; m shrinks by Vehicle2 meanwhile (20 m/s: 100 m)', J([s1.cam, s2.cam]));
}

/* ---------------- the service on a stand-in car ---------------- */

function fakeHub() {
    const h = { watches: [], v2: [] };
    h.watch = (iface, inst, handlers) => { h.watches.push({ iface, inst, fields: Object.keys(handlers || {}) }); if (iface === IF.V2 && handlers.statusCarSpeed2) h.v2.push(handlers.statusCarSpeed2); return Promise.resolve({ iface, available: true }); };
    h.speedRaw = (raw) => h.v2.forEach((fn) => fn({ speedVehicleCentreOfGravity: raw }));
    h.speed = (kmh) => h.speedRaw(kmh === null ? 65535 : Math.round(kmh * 64));
    return h;
}
function fakePos() {
    const p = { wants: [], fns: [], st: 'off', retries: 0 };
    p.want = (on) => { p.wants.push(!!on); p.st = on ? 'waiting' : 'off'; };
    p.onFix = (fn) => { p.fns.push(fn); return () => { const i = p.fns.indexOf(fn); if (i >= 0) p.fns.splice(i, 1); }; };
    p.view = () => ({ state: p.st, src: p.st === 'ok' ? 'nav' : null, hz: { nav: 3, gnss: 0 }, q: p.st === 'ok' ? 'map' : null, ageS: 0, hdg: 'nav', retried: false, joined: false });
    p.retry = () => { p.retries++; return true; };
    p.fix = (f) => { p.st = 'ok'; p.fns.slice().forEach((fn) => fn(f)); };
    return p;
}
function fakeSettings(v) {
    const s = { v: Object.assign({}, v || {}), fns: [] };
    s.get = (k) => s.v[k];
    s.set = (k, x) => { s.v[k] = x; s.fns.forEach((fn) => fn(k, x)); };
    s.onChange = (fn) => { s.fns.push(fn); };
    return s;
}
/**
 * A stand-in uploader (0.36: the cameras only after pairing, its view the gate): view() a server set and this car paired
 * unless o says otherwise; addJob keeps the job (never run here); onChange listeners; set(x) changes the view and tells
 * them, as the uploader's _emit does.
 */
function fakeUp(o) {
    const u = { v: Object.assign({ state: 'idle', host: 'rec.example.test', paired: true }, o || {}), fns: [], jobs: [] };
    u.view = () => Object.assign({}, u.v);
    u.addJob = (j) => { u.jobs.push(j); return () => { const i = u.jobs.indexOf(j); if (i >= 0) u.jobs.splice(i, 1); }; };
    u.nudge = () => {};
    u.onChange = (fn) => { u.fns.push(fn); return () => { const i = u.fns.indexOf(fn); if (i >= 0) u.fns.splice(i, 1); }; };
    u.set = (x) => { Object.assign(u.v, x); u.fns.slice().forEach((fn) => fn(u.view())); };
    return u;
}
const NOKEY = { state: 'noserver', host: null, paired: false };
/** A Cams on a virtual clock, a stand-in hub, position and settings; o.base: the built-in base (an object); o.realPack:
 * the app's own cams folder through kit/runtime/pack.js (apps/cat_clusters/cams/base.json); o.up: the uploader (none
 * given: fakeUp(), paired; null: none at all); o.pos: the position (none given: fakePos(); null: none, as main.js gives
 * when position.js did not start). */
function mkCams(o) {
    const x = o || {};
    const c = x.clock || vclock();
    const log = mkLog();
    const hub = fakeHub(), pos = x.pos === undefined ? fakePos() : x.pos, settings = fakeSettings(x.values);
    const up = x.up === undefined ? fakeUp() : x.up;
    const cams = new Cams({ hub, settings, dataDir: x.dataDir === undefined ? tmpDir('cams') : x.dataDir, appDir: x.realPack ? APP : '/the/app', version: x.version || '0.33.0', log, position: pos,
        uplink: up, countries: CC, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, now: c.now, mono: c.monoFn, fs: x.fs, pid: x.pid, route: x.route,
        memoryUsage: x.mem || (() => ({ rss: 64 * MIB, heapUsed: 0, external: 0 })),        // this process holds every pack: the car's rss is another
        packOpen: x.realPack ? undefined : x.packOpen || (x.base ? () => ({ has: () => true, json: () => x.base }) : () => ({ has: () => false, json: () => ({}) })) });
    return { cams, c, log, hub, pos, settings, up };
}
/** Drives a path through a Cams: Vehicle2 10 Hz, fixes 3 Hz, its own timers on the virtual clock. -> samples of status(). */
function driveCams(x, pth, o) {
    const opt = o || {};
    const samples = [];
    let s = 0, pi = 0, nextFix = x.c.mono;
    const stopLeft = new Map();
    for (let guard = 0; pi < pth.parts.length && guard < 2000000; guard++) {
        const p = pth.parts[pi];
        const stop = p.g.stop !== undefined;
        if (stop) { const left = stopLeft.has(pi) ? stopLeft.get(pi) : p.g.stop; if (left <= 0) { pi++; continue; } stopLeft.set(pi, left - 100); }
        const kmh = stop ? 0 : p.g.kmh;
        const pos = pth.endOf(p, Math.min(p.L, s - p.s0));
        x.hub.speed(kmh);
        if (x.c.mono >= nextFix) {
            nextFix += 1000 / 3;
            const ll = toLL(pos.x, pos.y);
            x.pos.fix({ t: x.c.mono, lat: ll[0], lon: ll[1], hdg: pos.h, hdgSrc: 'nav', src: 'nav', q: 'map' });
            samples.push({ t: x.c.mono, s, st: x.cams.status() });
            if (opt.onFix) opt.onFix(s);
        }
        x.c.runTo(x.c.mono + 100);
        if (!stop) { s += kmh / 3.6 * 0.1; while (pi < pth.parts.length && pth.parts[pi].g.stop === undefined && s >= pth.parts[pi].s0 + pth.parts[pi].L) pi++; }
    }
    return samples;
}
const baseOf = (recs, hdr) => JSON.parse(JSON.stringify(P.encode(recs, Object.assign({ set: 'europe', serial: 3, built: '2026-12-16T00:00:00.000Z', attr: 'syn', lic: [['osm', 'ODbL-1.0', 'syn']], cc: CC_ALL }, hdr || {}))));
const camsSeen = (samples) => samples.filter((x) => x.st.cam && x.st.cam.phase === 'ahead').length;

/* ---------------- 9. countries in force ---------------- */

function checkCountryRules() {
    const run = (recs, hdr, live, segs, values) => {
        const x = mkCams({ base: baseOf(recs, hdr), values });
        x.cams.start();
        if (live) { x.cams.live = live; x.cams._modes(); }
        const sm = driveCams(x, path2(segs || [line(3000, 50)]));
        return { x, sm, n: camsSeen(sm), ev: x.cams.matcher.events.map((e) => e.e).join(' ') };
    };
    let r = run([cam(2000, 0, { bearing: 90 })]);
    ok(r.n > 0 && r.ev === 'acquire passed' && r.x.cams.view().data.src === 'base', '9 the built-in base, RS warn in its header: warned', r.ev);
    r = run([cam(2000, 0, { bearing: 90 })], null, { RS: { mode: 'off', mobile: true } });
    ok(r.n === 0 && r.ev === '' && r.x.cams.view().countries.find((c) => c.cc === 'RS').mode === 'off', '9 the live index\'s RS off over the header\'s warn: nothing (view: off)', r.ev);
    r = run([cam(2000, 0, { bearing: 90 }), cam(5000, 0, { type: 'zone', bearing: 90, len: 300 })], null, { RS: { mode: 'zone', mobile: true } }, [line(6000, 50)]);
    ok(r.ev === 'zone-ahead zone-in zone-out', '9 the live index\'s RS zone over warn: the point not taken, only the zone', r.ev);
    const hdrNoSE = {};
    Object.keys(CC_ALL).filter((k) => k !== 'SE').forEach((k) => { hdrNoSE[k] = CC_ALL[k]; });
    r = run([cam(2000, 0, { bearing: 90, country: 'SE' })], { cc: hdrNoSE }, { SE: { mode: 'warn', mobile: true } });
    ok(r.n === 0 && r.ev === '' && r.x.cams.view().countries.find((c) => c.cc === 'SE').mode === 'off', '9 a row of a country not in the pack\'s header (live warn or not): never taken, off', r.ev);
    r = run([cam(3000, 0, { type: 'mobile_zone', bearing: 90, len: 1000, country: 'NO' })], null, null, [line(5000, 60)]);
    const r2 = run([cam(3000, 0, { type: 'mobile_zone', bearing: 90, len: 1000, country: 'SE' })], null, null, [line(5000, 60)]);
    ok(r.ev === '' && r2.ev === 'mobile-in mobile-out', '9 Norway (mobile: false in the header): its mobile spot never shown; Sweden\'s is', r.ev + ' | ' + r2.ev);
    r = run([cam(2000, -20, { country: 'GB' })]);
    const rl = run([cam(2000, 8, { country: 'GB' })]);
    const rr = run([cam(2000, -20, { country: 'IE' })]);
    const rs = run([cam(2000, 10, { country: 'SE' })]);
    ok(r.ev === '' && rl.ev === 'acquire passed' && rr.ev === '' && rs.ev === '', '9 left-hand traffic (GB, IE): no direction 20 m right not taken, 8 m left taken; Sweden: 10 m left not taken',
        [r.ev, rl.ev, rr.ev, rs.ev].join(' | '));
    // D-2: Italy's mobile rows while the pack's sources name it_bz
    const fx = JSON.parse(PACKS.europe_fixtures.raw.toString('utf8'));
    const fxs = CamStore.fromObject(JSON.parse(JSON.stringify(fx))).store;
    const itMob = [];
    for (let i = 0; i < fxs.n; i++) if (fxs.t[i] === 3 && fxs.meta.ccs[fxs.c[i]] === 'IT') itMob.push(i);
    const through = (obj) => {
        const x = mkCams({ base: obj });
        x.cams.start();
        let ins = 0;
        itMob.forEach((i) => {
            const la = fxs.lat[i] / 1e5, lo = fxs.lon[i] / 1e5, kx = MDEG * Math.cos(la * D2R);
            for (let d = -1500; d <= 1500; d += 50 / 3.6 / 3) {
                x.hub.speed(50);
                x.pos.fix({ t: x.c.mono, lat: la, lon: lo + d / kx, hdg: 90, hdgSrc: 'nav' });
                x.c.runTo(x.c.mono + 333);
            }
            x.c.runTo(x.c.mono + 200000);
        });
        ins = x.cams.matcher.events.filter((e) => e.e === 'mobile-in').length;
        return { ins, note: x.cams.view().data.note };
    };
    const withBz = through(fx);
    const noBz = through(Object.assign({}, fx, { lic: fx.lic.filter((l) => l[0] !== 'it_bz') }));
    ok(itMob.length === 2 && withBz.ins === 0 && withBz.note === 'it_bz' && noBz.ins >= 1 && noBz.note === null,
        '9 D-2: europe_fixtures names it_bz: Italy\'s ' + itMob.length + ' mobile rows never shown, view().data.note it_bz; the same pack without it_bz: shown, note null', J([withBz, noBz]));
}

/* ---------------- 10. the download: a fake receiver, the real uploader on a virtual clock ---------------- */

const HOST = 'rec.test';                         // the host of tools/lib/test_pki.js's certificates (TEST_PKI_DIR has them made for it)
const CAR = 'car-abc123';
const F = require(path.join(SHARED, 'rec_format.js'));
const KEY_BYTES = Buffer.from('d0c5a7e1f00dd15ea5e5c0ffee0123456789abcdef00112233445566778899aa', 'hex');
const KEY = Uploader.urlB64(KEY_BYTES);              // a canary: never in a log line or a view
let PKI = null;

function answerJ(res, status, obj, headers) {
    const body = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json', 'Content-Length': body.length }, headers || {}));
    res.end(body);
}
const packAns = (name, obj, serial) => {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 });
    const sha = sha256(gz);
    return { name, gz, sha, serial, etag: '"' + serial + '-' + sha.slice(0, 8) + '"', count: obj.n, obj };
};
const indexOf = (srv) => ({ ok: true, format: 1, on: srv.on, sets: Object.keys(srv.packs).map((k) => ({ set: k, serial: srv.packs[k].serial, etag: srv.packs[k].idxEtag || srv.packs[k].etag,
    count: srv.packs[k].count, bytes: srv.packs[k].idxBytes || srv.packs[k].gz.length, built: '2026-12-18T03:12:00.000Z' })), cc: srv.cc });

/** The receiver's camera routes (server/API.md) and enough of the rest (ping, segments, healthz). */
function receiver(srv, r, res) {
    const p = r.path.split('?')[0], q = r.path.indexOf('?') >= 0 ? r.path.slice(r.path.indexOf('?') + 1) : '';
    const auth = /^Bearer (.+)$/.exec(r.headers.authorization || '');
    if (r.method === 'GET' && p === '/healthz') return answerJ(res, 200, { ok: true });
    if (!auth || auth[1] !== KEY) return answerJ(res, 401, { ok: false, error: 'bad_token', retry: 'later' });
    if (r.method === 'GET' && p === '/api/v1/ping') return answerJ(res, 200, { ok: true, time: Date.now(), car: CAR, format: 1 });
    if (r.method === 'POST' && p === '/api/v1/segments') { srv.segs.push(r.at); return answerJ(res, 201, { ok: true, stored: 'new', rows: 3, warnings: [] }); }
    if (r.method === 'GET' && p === '/api/v1/cams/index') return answerJ(res, 200, indexOf(srv));
    if (r.method === 'GET' && p === '/api/v1/cams') {
        const set = (/(?:^|&)set=([a-z]+)/.exec(q) || [])[1];
        const pk = srv.packs[set];
        if (!pk) return answerJ(res, 400, { ok: false, error: 'bad_set', retry: 'never' });
        if (r.headers['if-none-match'] === pk.etag) { res.writeHead(304, { ETag: pk.etag }); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': pk.gz.length, ETag: pk.etag, 'X-Sha256': pk.badSha || pk.sha, 'X-Cams-Serial': String(pk.serial), 'X-Cams-Count': String(pk.count) });
        res.end(pk.gz);
        return;
    }
    return answerJ(res, 404, { ok: false, error: 'not_found', retry: 'later' });
}

function makeServer() {
    return new Promise((resolve) => {
        const srv = { prefix: '/rx', reqs: [], script: [], segs: [], inflight: 0, maxInflight: 0, packs: {}, on: true, cc: { RS: ['warn', 0] }, clock: null, sockets: new Set() };
        srv.ctx = tls.createSecureContext(PKI.ok);
        srv.use = (w) => { srv.ctx = tls.createSecureContext(PKI[w]); };
        const server = https.createServer({ cert: PKI.ok.cert, key: PKI.ok.key, SNICallback: (n, cb) => cb(null, srv.ctx) }, (req, res) => {
            const rec = { method: req.method, path: req.url.indexOf(srv.prefix) === 0 ? req.url.slice(srv.prefix.length) : req.url, headers: req.headers, at: srv.clock ? srv.clock.mono : 0, res };
            srv.reqs.push(rec);
            srv.inflight++;
            srv.maxInflight = Math.max(srv.maxInflight, srv.inflight);
            let done = false;
            const end = () => { if (!done) { done = true; srv.inflight--; } };
            res.on('finish', end);
            res.on('close', end);
            req.on('error', () => {});
            req.on('data', () => {});
            req.on('end', () => {
                const i = srv.script.findIndex((s) => !s.path || s.path === rec.path.split('?')[0]);
                const fn = i >= 0 ? srv.script.splice(i, 1)[0].fn : receiver;
                try { fn(srv, rec, res, req); } catch (e) { problems.push('server: ' + e.stack); res.destroy(); }
            });
        });
        server.keepAliveTimeout = 120000;
        server.on('connection', (s) => { srv.sockets.add(s); s.on('close', () => srv.sockets.delete(s)); s.on('error', () => {}); });
        server.on('tlsClientError', () => {});
        server.on('clientError', () => {});
        srv.close = () => new Promise((r) => { srv.sockets.forEach((s) => s.destroy()); server.close(() => r()); });
        srv.once = (p, fn) => srv.script.push({ path: p, fn });
        srv.camsReqs = () => srv.reqs.filter((r) => /^\/api\/v1\/cams/.test(r.path));
        srv.reset = () => { srv.reqs = []; srv.script = []; srv.segs = []; srv.maxInflight = 0; srv.packs = {}; srv.on = true; srv.cc = { RS: ['warn', 0] }; srv.use('ok'); };
        server.listen(0, '127.0.0.1', () => { srv.port = server.address().port; resolve(srv); });
    });
}

/** The uploader's store, as rec_store.js offers it to the uploader: segments in memory. */
function segStore(dir) {
    const s = { dir, car: CAR, ready: Promise.resolve(), q: [], files: {}, qfns: [], n: 0 };
    s.add = () => {
        s.n++;
        const trip = '20261218-083012-3f9a', name = F.segmentName(s.n, trip, s.n);
        s.files[name] = zlib.gzipSync(Buffer.from('seg ' + s.n));
        s.q.push({ name, n: s.n, trip, seq: s.n, bytes: s.files[name].length, final: false });
        s.qfns.slice().forEach((f) => f());
    };
    s.list = () => s.q.map((e) => Object.assign({}, e));
    s.read = (name, cb) => new Promise((resolve) => setImmediate(() => { const b = s.files[name]; const err = b ? null : Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); if (typeof cb === 'function') cb(err, b); resolve({ err, buf: b }); }));
    const take = (name) => { const i = s.q.findIndex((e) => e.name === name); if (i < 0) return false; s.q.splice(i, 1); return true; };
    s.markSent = (name) => Promise.resolve(take(name));
    s.markBad = (name) => Promise.resolve(take(name));
    s.onQueue = (fn) => { s.qfns.push(fn); return () => {}; };
    s.onChange = () => () => {};
    s.stats = () => ({ lastSentAt: null, unsentSegs: s.q.length });
    return s;
}

/**
 * A link and the cameras on one virtual clock: the real uploader (o.paired: server.json paired; o.server false: none),
 * a Cams over it (o.cams false: none) with a stand-in hub, position and settings. -> h
 */
async function camsLink(srv, o) {
    const x = o || {};
    const dir = tmpDir('link');
    const recDir = path.join(dir, 'rec'), runDir = path.join(dir, 'run');
    fs.mkdirSync(recDir); fs.mkdirSync(runDir);
    const clock = x.clock || vclock();
    if (srv) { srv.clock = clock; srv.reset(); if (x.prep) x.prep(srv); }
    fs.writeFileSync(path.join(dir, 'uplink.json'), JSON.stringify({ interface: 'vethuplink', ip: '127.0.0.1', prefix: 28, router: '127.0.0.1', dns: ['10.9.9.9'], leaseSeconds: 3600, updated: 1 }));
    if (x.server !== false) fs.writeFileSync(path.join(recDir, 'server.json'), JSON.stringify({ v: 1, host: HOST, port: srv.port, prefix: srv.prefix, key: KEY, paired: x.paired !== false, ip: null }));
    const h = { dir, clock, c: clock, srv, upLog: mkLog(), dns: 0 };
    h.store = segStore(recDir);
    const resolve4 = (servers, host, cb) => { h.dns++; setImmediate(() => (servers[0] === '10.9.9.9' ? cb(null, ['127.0.0.1']) : cb(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })))); return () => {}; };
    h.up = new Uploader({ store: h.store, dataDir: dir, dir: recDir, log: h.upLog, version: '0.33.0', now: clock.now, mono: clock.monoFn, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        ca: PKI.ca, globalLeasePath: path.join(runDir, 'lease.json'), statusPath: path.join(runDir, 'status.json'), resolve4, randomBytes: () => Buffer.from(KEY_BYTES) });
    h.addJobs = 0;
    const add0 = h.up.addJob.bind(h.up);
    h.up.addJob = (j) => { h.addJobs++; return add0(j); };
    if (x.cams !== false) {
        const m = mkCams({ clock, up: h.up, dataDir: dir, base: x.base, values: x.values, mem: x.mem, fs: x.fs, version: x.version });
        Object.assign(h, { cams: m.cams, log: m.log, hub: m.hub, pos: m.pos, settings: m.settings });
    }
    h.up.start();
    await waitFor(() => h.up._ready);
    if (h.cams && x.start !== false) h.cams.start();
    await run(h, 0);
    return h;
}
async function settle(h, wait) {
    await tick();
    const r = await waitFor(() => !h.up._busy && !(h.cams && (h.cams.serverLoading || h.cams.reqBusy || h.cams.loading || h.cams.saving)), wait === undefined ? 8000 : wait);
    await tick();
    return r;
}
/** Move the virtual clock on by ms, firing the timers in order and letting each step finish. */
async function run(h, ms, wait) {
    const end = h.clock.mono + (ms || 0);
    for (let i = 0; i < 20000; i++) {
        await settle(h, wait);
        const t = h.clock.next(end);
        if (!t) break;
        h.clock.clearTimeout(t);
        if (t.at > h.clock.mono) { h.clock.wall += t.at - h.clock.mono; h.clock.mono = t.at; }
        try { t.fn(); } catch (e) { problems.push('timer: ' + (e && e.stack || e)); }
    }
    if (end > h.clock.mono) { h.clock.wall += end - h.clock.mono; h.clock.mono = end; }
    await settle(h, wait);
}
const HOURS = 3600000;
const camsPaths = (srv) => srv.camsReqs().map((r) => r.path.replace('/api/v1/cams', '').replace('?set=', ':').replace('&f=1', '') || 'pack');
const baseRS = () => baseOf([cam(2000, 0, { bearing: 90 })], { serial: 3 });
const srvPack = (n, serial, extra) => packAns('p', P.encode(cluRecs(n, 31 + serial), Object.assign(HDR('europe', { serial }), extra || {})), serial);

async function checkDownload(srv) {
    // no server / not paired: no request; the built-in base
    let h = await camsLink(srv, { server: false, base: baseRS() });
    await run(h, 3 * HOURS);
    ok(srv.camsReqs().length === 0 && h.cams.view().dl.state === 'noserver' && h.cams.view().data.src === 'nokey' && h.addJobs === 1, '10 no server: no request, dl noserver, no base (0.36: cameras only after pairing)', J(h.cams.view().dl));
    h.up.stop();
    h = await camsLink(srv, { paired: false, base: baseRS() });
    await run(h, 3 * HOURS);
    ok(srv.camsReqs().length === 0 && h.cams.view().dl.state === 'pairing' && h.cams.view().data.src === 'nokey', '10 not paired: no request, dl pairing, no base', J(h.cams.view().dl));
    h.up.stop();
    // index 200, europe new: index, then the pack; files; the base replaced; the headers
    // clu60k (2.4 MB of text: over API.md:172's old 2 MiB, under 16 MiB)
    const pk1 = { gz: PACKS.clu60k.gz, sha: sha256(PACKS.clu60k.gz), serial: 57, etag: '"57-' + sha256(PACKS.clu60k.gz).slice(0, 8) + '"', count: 60000 };
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: pk1 }; } });
    await run(h, 1000);
    let v = h.cams.view();
    const files = fs.readdirSync(path.join(h.dir, 'cams')).sort();
    const pj = JSON.parse(fs.readFileSync(path.join(h.dir, 'cams', 'pack.json'), 'utf8'));
    const hdrs = srv.camsReqs().map((r) => Object.keys(r.headers).sort().join(','));
    ok(J(camsPaths(srv)) === J(['/index', ':europe']) && v.data.src === 'server' && v.data.rows === 60000 && v.data.serial === 57 && v.dl.state === 'ok' && !v.dl.why,
        '10 index 200, europe new: index, then the pack; the base replaced by the server\'s', J([camsPaths(srv), v.data.src, v.data.rows, v.dl]));
    ok(J(files) === J(['pack.json', 'pack.json.gz']) && fs.readFileSync(path.join(h.dir, 'cams', 'pack.json.gz')).equals(pk1.gz) && pj.v === 1 && pj.set === 'europe' && pj.etag === pk1.etag &&
        pj.serial === 57 && pj.sha256 === pk1.sha && pj.bytes === pk1.gz.length && pj.count === 60000 && pj.got === pj.checked && pj.on === true && pj.cc.RS.mode === 'warn' &&
        (fs.statSync(path.join(h.dir, 'cams')).mode & 0o777) === 0o700 && (fs.statSync(path.join(h.dir, 'cams', 'pack.json.gz')).mode & 0o777) === 0o600,
        '10 the files: data/cams 0700, pack.json.gz byte for byte 0600, pack.json { v, set, etag, serial, sha256, bytes, count, built, got, checked, on, cc }', J([files, pj]).slice(0, 300));
    ok(hdrs.every((x) => x === 'authorization,connection,host,user-agent' || x === 'authorization,connection,host,if-none-match,user-agent') && srv.camsReqs().every((r) => /^cat-clusters\/0\.33\.0 /.test(r.headers['user-agent']) || /0\.33\.0/.test(r.headers['user-agent'])),
        '10 the requests\' headers: Host, User-Agent, Authorization, If-None-Match, Connection only', J(hdrs));
    // a new pack later: index, then the pack with If-None-Match of the last one
    const pk2 = srvPack(500, 58);
    srv.packs = { europe: pk2 };
    srv.reqs = [];
    await run(h, 24 * HOURS + 1000);
    v = h.cams.view();
    const inm = srv.camsReqs().filter((r) => /set=europe/.test(r.path)).map((r) => r.headers['if-none-match']);
    ok(J(camsPaths(srv)) === J(['/index', ':europe']) && J(inm) === J([pk1.etag]) && v.data.serial === 58 && v.data.rows === 500, '10 a day later, a new pack: index, then the pack with If-None-Match of the last one', J([camsPaths(srv), inm, v.data.serial]));
    // the same ETag: only the index; checked moves
    srv.reqs = [];
    const chk0 = h.cams.view().data.checked;
    await run(h, 24 * HOURS + 1000);
    v = h.cams.view();
    ok(J(camsPaths(srv)) === J(['/index']) && v.data.checked > chk0 && JSON.parse(fs.readFileSync(path.join(h.dir, 'cams', 'pack.json'), 'utf8')).checked === v.data.checked,
        '10 the same ETag a day later: the index only; checked (and pack.json) moved on', J(camsPaths(srv)));
    // 304: the index says another ETag, the pack's is ours
    srv.reqs = [];
    pk2.idxEtag = '"59-0badc0de"';
    const chk1 = v.data.checked;
    await run(h, 24 * HOURS + 1000);
    v = h.cams.view();
    ok(J(camsPaths(srv)) === J(['/index', ':europe']) && srv.reqs.filter((r) => /set=europe/.test(r.path))[0].headers['if-none-match'] === pk2.etag && v.data.serial === 58 && v.data.checked > chk1 && !v.dl.why,
        '10 the pack answers 304: checked, nothing loaded', J([camsPaths(srv), v.dl]));
    h.up.stop();
    // no europe, balkans there
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { balkans: packAns('b', P.encode(cluRecs(300, 5), HDR('balkans', { serial: 9 })), 9) }; } });
    await run(h, 1000);
    v = h.cams.view();
    ok(J(camsPaths(srv)) === J(['/index', ':balkans']) && v.data.set === 'balkans' && v.data.src === 'server', '10 no europe on the server, balkans there: balkans taken', J([camsPaths(srv), v.data.set]));
    h.up.stop();
    // on: false; no set; none_yet with Retry-After; the old receiver; 422; 400
    const waitCase = async (label, setup, why, hours, more) => {
        const hh = await camsLink(srv, { base: baseRS(), prep: setup });
        await run(hh, 1000);
        const n1 = srv.camsReqs().length;
        const w1 = hh.cams.view().dl;
        await run(hh, hours * HOURS - 60000);
        const n2 = srv.camsReqs().length;
        await run(hh, 120000);
        const n3 = srv.camsReqs().length;
        ok(w1.why === why && w1.state === 'wait' && n2 === n1 && n3 > n2 && (!more || more(hh)), '10 ' + label + ': why ' + why + ', the next request after ' + hours + ' h', J([w1, n1, n2, n3]));
        hh.up.stop();
        return hh;
    };
    await waitCase('index on: false', (s) => { s.on = false; s.packs = { europe: srvPack(10, 3) }; }, 'server_off', 24);
    await waitCase('no europe, no balkans', (s) => { s.packs = { hr: srvPack(10, 4) }; }, 'no_set', 6);
    await waitCase('pack 404 none_yet, Retry-After 3600', (s) => { s.packs = { europe: srvPack(10, 5) }; s.once('/api/v1/cams', (sv, r, res) => answerJ(res, 404, { ok: false, error: 'none_yet', retry: 'later' }, { 'Retry-After': '3600' })); }, 'none_yet', 1);
    await waitCase('pack 404 none_yet, Retry-After 7200 (K)', (s) => { s.packs = { europe: srvPack(10, 5) }; s.once('/api/v1/cams', (sv, r, res) => answerJ(res, 404, { ok: false, error: 'none_yet', retry: 'later' }, { 'Retry-After': '7200' })); }, 'none_yet', 2);
    await waitCase('the index 404 not_found (a receiver before 0.31)', (s) => { s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 404, { ok: false, error: 'not_found', retry: 'later' })); }, 'server_old', 24);
    await waitCase('pack 422 format_unsupported', (s) => { s.packs = { europe: srvPack(10, 5) }; s.once('/api/v1/cams', (sv, r, res) => answerJ(res, 422, { ok: false, error: 'format_unsupported', retry: 'later' })); }, 'format', 24);
    await waitCase('pack 400 bad_set', (s) => { s.packs = { europe: srvPack(10, 5) }; s.once('/api/v1/cams', (sv, r, res) => answerJ(res, 400, { ok: false, error: 'bad_set', retry: 'never' })); }, 'bad_request', 24);
    // none_yet: the segments go meanwhile (no block on the link)
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: srvPack(10, 6) }; s.once('/api/v1/cams', (sv, r, res) => answerJ(res, 404, { ok: false, error: 'none_yet', retry: 'later' }, { 'Retry-After': '3600' })); } });
    await run(h, 1000);
    h.store.add(); h.store.add();
    await run(h, 60000);
    ok(srv.segs.length === 2 && h.cams.view().dl.why === 'none_yet' && h.up.view().state !== 'retry', '10 none_yet: the segments go on meanwhile (the link not blocked)', J([srv.segs.length, h.up.view().state]));
    h.up.stop();
    // the pack refused: too big (Content-Length, cut before the body; a chunked one cut on the way), a wrong X-Sha256, not gzip, a broken pack, another set, no country
    const refuse = async (label, setup, why, hours, extra) => {
        const hh = await camsLink(srv, { base: baseRS(), prep: setup });
        await run(hh, 1000);
        const w = hh.cams.view();
        const n1 = srv.camsReqs().length;
        await run(hh, hours * HOURS - 60000);
        const n2 = srv.camsReqs().length;
        await run(hh, 120000);
        ok(w.dl.why === why && w.data.src === 'base' && n2 === n1 && srv.camsReqs().length > n2 && (!extra || extra(hh)), '10 ' + label + ': ' + why + ', the built-in base serves, again after ' + hours + ' h',
            J([w.dl, w.data.src, n1, n2]));
        hh.up.stop();
        return hh;
    };
    let cut = null;
    await refuse('Content-Length 3 MiB', (s) => { s.packs = { europe: srvPack(10, 7) }; s.once('/api/v1/cams', (sv, r, res) => { cut = 'open'; res.on('close', () => { cut = 'closed'; }); res.writeHead(200, { 'Content-Length': 3 * MIB }); res.write(Buffer.alloc(1000)); }); },
        'too_big', 24, () => cut === 'closed');
    await refuse('a chunked body over 2 MiB', (s) => { s.packs = { europe: srvPack(10, 7) }; s.once('/api/v1/cams', (sv, r, res) => { res.writeHead(200, { 'Transfer-Encoding': 'chunked' }); for (let i = 0; i < 9; i++) res.write(Buffer.alloc(262144)); res.end(); }); },
        'too_big', 24);
    await refuse('a wrong X-Sha256', (s) => { const pk = srvPack(10, 7); pk.badSha = 'ab'.repeat(32); s.packs = { europe: pk }; }, 'bad_sha', 1);
    await refuse('not gzip', (s) => { const pk = srvPack(10, 7); pk.gz = Buffer.from('not gzip, though the sha is right'); pk.sha = sha256(pk.gz); s.packs = { europe: pk }; }, 'not_gzip', 1);
    await refuse('a broken pack (a column short)', (s) => { const o = P.encode(cluRecs(10, 3), HDR('europe', { serial: 8 })); o.t.pop(); s.packs = { europe: packAns('x', o, 8) }; }, 'bad_pack:length:t', 24);
    await refuse('another set than asked', (s) => { s.packs = { europe: packAns('x', P.encode(cluRecs(10, 3), HDR('balkans', { serial: 8 })), 8) }; }, 'bad_pack:set', 24);
    await refuse('no country in the pack\'s cc (DATA §D.5)', (s) => { s.packs = { europe: packAns('x', P.encode([], HDR('europe', { serial: 8, cc: {} })), 8) }; }, 'bad_pack:cc', 24);
    await refuse('the index names a europe over 2 MiB', (s) => { const pk = srvPack(10, 7); pk.idxBytes = 2097153; s.packs = { europe: pk }; }, 'too_big', 24, () => srv.camsReqs().every((r) => /index/.test(r.path)));
    // the job's own deadline: 170 s of a slow body pass, 181 s do not
    for (const secs of [170, 181]) {
        const pk = srvPack(50, 11);
        let held = null;
        h = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pk }; s.once('/api/v1/cams', (sv, r, res) => { res.writeHead(200, { 'Content-Length': pk.gz.length, ETag: pk.etag, 'X-Sha256': pk.sha }); res.write(pk.gz.slice(0, 100)); held = res; }); } });
        h.cams.start();
        await run(h, 0, 300);
        await waitFor(() => held !== null, 4000);
        h.clock.runTo(h.clock.mono + secs * 1000);
        await sleep(30);
        try { if (held) held.end(pk.gz.slice(100)); } catch (e) { /* cut */ }
        await run(h, 1000);
        const vv = h.cams.view();
        ok(secs === 170 ? vv.data.src === 'server' : vv.data.src === 'base' && vv.dl.why === 'net', '10 a slow body: ' + secs + ' s ' + (secs === 170 ? 'pass' : 'do not (the job\'s own 180 s)'), J([vv.data.src, vv.dl]));
        h.up.stop();
    }
    // the link's answers: 401, 403 pending, 429, 500, no connection, a certificate: the uploader's block, the job waits for it
    const linkCase = async (label, setup, why, upState) => {
        const hh = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: srvPack(10, 12) }; setup(s); } });
        await run(hh, 1000);
        const vv = hh.cams.view();
        ok(vv.dl.why === why && hh.up.view().state === upState, '10 ' + label + ': the uploader ' + upState + ', the job waits (' + why + ')', J([vv.dl, hh.up.view().state]));
        hh.up.stop();
    };
    await linkCase('401', (s) => s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 401, { ok: false, error: 'bad_token', retry: 'later' })), 'refused', 'refused');
    await linkCase('403 pending', (s) => s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 403, { ok: false, error: 'pending', retry: 'later' })), 'refused', 'pairing');
    await linkCase('429', (s) => s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 429, { ok: false, error: 'slow_down', retry: 'backoff' }, { 'Retry-After': '30' })), 'net', 'retry');
    await linkCase('500', (s) => s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 500, { ok: false, error: 'oops', retry: 'backoff' })), 'net', 'retry');
    await linkCase('no answer (the socket cut)', (s) => s.once('/api/v1/cams/index', (sv, r, res) => { r.res.socket.destroy(); }), 'net', 'retry');
    await linkCase('a certificate for another name', (s) => s.use('wrongName'), 'tls', 'tls');
    // six failures of the link in a row: an hour's pause
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: srvPack(10, 13) }; for (let i = 0; i < 12; i++) s.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 500, { ok: false, error: 'oops', retry: 'backoff' })); } });
    await run(h, 20 * 60000);
    const n6 = srv.camsReqs().length;
    const due6 = h.cams._dueIn();
    await run(h, 30 * 60000);
    const n6b = srv.camsReqs().length;
    await run(h, 45 * 60000);
    ok(n6 === 6 && due6 > 30 * 60000 && n6b === 6 && srv.camsReqs().length > 6, '10 six failures of the link in a row: an hour\'s pause, then again', J([n6, due6, n6b, srv.camsReqs().length]));
    h.up.stop();
    // segments waiting and the job: segment, job, segment; never two requests at once
    h = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: srvPack(200, 14) }; } });
    for (let i = 0; i < 4; i++) h.store.add();
    h.cams.start();
    await run(h, 60000);
    const order = srv.reqs.filter((r) => /segments|cams/.test(r.path)).map((r) => (/segments/.test(r.path) ? 's' : 'j')).join('');
    ok(/^s?jsjs/.test(order) && srv.maxInflight === 1 && h.cams.view().data.src === 'server', '10 segments waiting and the job: segment, job, segment... (one request at a time); no recorder needed', order + ' max ' + srv.maxInflight);
    h.up.stop();
    // a job due later: the uploader wakes at least hourly, then asks at its time (no_set: 6 h)
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { hr: srvPack(10, 15) }; } });
    await run(h, 1000);
    const t5 = h.clock.timers.filter((t) => t.at - h.clock.mono > 0).map((t) => t.at - h.clock.mono);
    await run(h, 5 * HOURS);
    const n5 = srv.camsReqs().length;
    await run(h, HOURS + 1000);
    ok(t5.length && Math.min.apply(null, t5) <= HOURS && n5 === 1 && srv.camsReqs().length === 2, '10 a job due in 6 h: the uploader\'s timer at most an hour ahead, it wakes and waits again, asks at 6 h', J([t5, n5, srv.camsReqs().length]));
    h.up.stop();
    // checkNow: twice in 60 s
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: srvPack(10, 16) }; } });
    await run(h, 1000);
    const c1 = h.cams.checkNow();
    await run(h, 1000);
    const c2 = h.cams.checkNow();
    await run(h, 60000);
    const c3 = h.cams.checkNow();
    h.settings.set('camsOn', false);
    const c4 = h.cams.checkNow();
    ok(c1 === 'ok' && c2 === 'wait' && c3 === 'ok' && c4 === 'off', '10 checkNow: ok, within 60 s wait, after it ok; cameras off: off', [c1, c2, c3, c4].join(' '));
    h.up.stop();
    // the cameras off: no job added, no request, the uploader as without them (Z-15)
    const snap = async (withCams) => {
        const clk = vclock();
        const hh = await camsLink(srv, { base: baseRS(), clock: clk, cams: withCams, values: { camsOn: false }, prep: (s) => { s.packs = { europe: srvPack(10, 17) }; } });
        hh.store.add();
        await run(hh, 2 * HOURS);
        hh.store.add();
        await run(hh, 26 * HOURS);
        const out = { reqs: srv.reqs.map((r) => r.method + ' ' + r.path + ' ' + r.at), view: hh.up.view(), timers: hh.clock.timers.map((t) => t.at), addJobs: hh.addJobs };
        hh.up.stop();
        return out;
    };
    const a1 = await snap(true), a2 = await snap(false);
    ok(a1.addJobs === 0 && !a1.reqs.some((x) => /cams/.test(x)) && J(a1) === J(a2), '10 camsOn off: addJob never called, no camera request, the uploader\'s requests, view and timers as with no cameras at all', J(a1).slice(0, 300));
    // K-6: S3 (the monotonic clock stands, the wall clock goes on 30 h): asked within an hour awake; the wall clock back: by the monotonic one
    h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = { europe: srvPack(10, 18) }; } });
    await run(h, 1000);
    srv.reqs = [];
    h.clock.wall += 30 * HOURS;
    await run(h, HOURS);
    ok(J(camsPaths(srv)) === J(['/index']), '10 K-6: asleep 30 h (the monotonic clock stood): the index asked within an hour awake', J(camsPaths(srv)));
    srv.reqs = [];
    h.clock.wall -= 2 * HOURS;
    await run(h, 23 * HOURS);
    const k6a = srv.camsReqs().length;
    await run(h, HOURS + 60000);
    ok(k6a === 0 && J(camsPaths(srv)) === J(['/index']), '10 K-6: the wall clock 2 h back: the next check by the monotonic clock, 24 h on', J([k6a, camsPaths(srv)]));
    h.up.stop();
    // K-1: the memory check before a load
    const u160 = { gz: PACKS.uni160k.gz, sha: sha256(PACKS.uni160k.gz), serial: 57, etag: '"57-' + sha256(PACKS.uni160k.gz).slice(0, 8) + '"', count: 160000 };
    h = await camsLink(srv, { base: baseRS(), mem: () => ({ rss: 170 * MIB, heapUsed: 0, external: 0 }), prep: (s) => { s.packs = { europe: u160 }; } });
    await run(h, 2000);
    v = h.cams.view();
    const ml = h.log.lines.filter((l) => /cams: pack refused: memory \(rss 170 MB, needs \d+ MB\)/.test(l));
    ok(v.dl.why === 'memory' && v.data.src === 'base' && v.data.rows === 1 && ml.length === 1 && !fs.existsSync(path.join(h.dir, 'cams', 'pack.json.gz')),
        '10 K-1: rss 170 MiB and uni160k (2 gz + 64 n + 1 MiB over 176): memory, not loaded (not written), the old base serves, one line', J([v.dl, v.data.src, ml]));
    h.up.stop();
}

/* a new base during a capture: the swap waits for the matcher (10 minutes at most) */
async function checkSwap(srv) {
    const hh = await camsLink(srv, { base: baseOf([cam(2000, 0, { bearing: 90 })]), prep: (s) => { s.packs = { hr: srvPack(10, 19) }; } });
    await run(hh, 1000);
    srv.packs = { europe: srvPack(100, 19) };
    driveCams(hh, path2([line(1900, 50)]));
    const cap = hh.cams.status().cam;
    hh.cams.checkNow();
    await run(hh, 1000);
    const during = hh.cams.view().data.src;
    const still = hh.cams.status().cam;
    driveCams(hh, path2([line(200, 50)], 90, 1900, 0));
    for (let i = 0; i < 20; i++) { hh.hub.speed(50); hh.clock.runTo(hh.clock.mono + 100); }
    const after = hh.cams.view().data.src;
    const waited = hh.log.lines.filter((l) => /cams: swap waited \d+ s/.test(l)).map((l) => Number(/waited (\d+) s/.exec(l)[1]));
    ok(cap && cap.phase === 'ahead' && during === 'base' && still && still.phase === 'ahead' && after === 'server' && waited.length === 1 && waited[0] > 0 && waited[0] < 60,
        '10 a new base during a capture: it waits (the capture lives); once passed, the swap (cams: swap waited <s> s)', J([cap, during, still, after, waited]));
    // a capture over 10 minutes (standing at a camera): the swap anyway, 'swap waited 600 s'
    const h2 = await camsLink(srv, { base: baseOf([cam(2000, 0, { bearing: 90 })]), prep: (s) => { s.packs = { hr: srvPack(10, 20) }; } });
    await run(h2, 1000);
    srv.packs = { europe: srvPack(100, 20) };
    driveCams(h2, path2([line(1800, 50)]));
    h2.cams.checkNow();
    await run(h2, 1000);
    const d1 = h2.cams.view().data.src;
    for (let i = 0; i < 6100; i++) { h2.hub.speed(0); if (i % 3 === 0) { const ll = toLL(1800, 0); h2.pos.fix({ t: h2.clock.mono, lat: ll[0], lon: ll[1], hdg: 90, hdgSrc: 'nav' }); } h2.clock.runTo(h2.clock.mono + 100); }
    const d2 = h2.cams.view().data.src;
    ok(d1 === 'base' && d2 === 'server' && h2.log.lines.some((l) => /cams: swap waited 60\d s/.test(l)) && h2.cams.status().cam === null, '10 a capture held over 10 minutes: the swap anyway (cams: swap waited 600 s), the capture dropped',
        J([d1, d2, h2.log.lines.filter((l) => /swap/.test(l))]));
    hh.up.stop(); h2.up.stop();
}

/* ---------------- 11. the files ---------------- */

/** A Cams started on a data folder prepared by prep(dir/cams); waits for its first load. */
async function camsOn(prep, o) {
    const x = o || {};
    const dataDir = tmpDir('files');
    const cdir = path.join(dataDir, 'cams');
    if (prep) prep(cdir, dataDir);
    const m = mkCams(Object.assign({ dataDir, base: baseRS() }, x));
    m.cams.start();
    await waitFor(() => !m.cams.loading && !m.cams.serverLoading, 8000);
    await sleep(20);
    return Object.assign(m, { dataDir, cdir });
}
const PJ = (pk, extra) => JSON.stringify(Object.assign({ v: 1, set: 'europe', etag: pk.etag, serial: pk.serial, sha256: pk.sha, bytes: pk.gz.length, count: pk.count, built: '2026-12-18T03:12:00.000Z',
    got: Date.UTC(2026, 11, 18, 9), checked: Date.UTC(2026, 11, 18, 9), on: true, cc: { RS: { mode: 'warn', mobile: true } } }, extra || {}));

async function checkFiles(srv) {
    // the order: pack.json.gz first, then pack.json (renames into place)
    const renames = [];
    const fsr = Object.assign({}, fs, { rename: (a, b, cb) => { renames.push(path.basename(b)); return fs.rename(a, b, cb); } });
    let h = await camsLink(srv, { base: baseRS(), fs: fsr, prep: (s) => { s.packs = { europe: srvPack(50, 21) }; } });
    await run(h, 1000);
    ok(J(renames.filter((n) => /^pack/.test(n))) === J(['pack.json.gz', 'pack.json']) && h.cams.view().data.src === 'server', '11 written in order: pack.json.gz, then pack.json (each tmp, fsync, rename)', J(renames));
    h.up.stop();
    const pk = srvPack(60, 22), pkB = srvPack(70, 23);
    // the start: both there and matching
    let x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); });
    let v = x.cams.view();
    ok(v.data.src === 'server' && v.data.rows === 60 && x.cams.meta.etag === pk.etag && v.data.checked === Date.UTC(2026, 11, 18, 9) && !fs.existsSync(path.join(x.cdir, '.loading')) &&
        x.log.lines.some((l) => /^info cams: pack europe #22: 60 rows, \d+ countries, \d+ KB, loaded in \d+ ms \(\d+ turns, longest \d+ ms\)$/.test(l)),
        '11 the start: the flash pack loaded (its ETag and checked kept), the log line, no .loading left', J([v.data, x.log.lines]).slice(0, 400));
    // cut between the two writes: a newer pack.json.gz under an older pack.json (another sha256): loaded if the scanner takes it, pack.json from its header with etag null
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pkB.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); });
    await sleep(50);
    let pj = JSON.parse(fs.readFileSync(path.join(x.cdir, 'pack.json'), 'utf8'));
    ok(x.cams.view().data.rows === 70 && pj.etag === null && pj.serial === 23 && pj.sha256 === pkB.sha && pj.count === 70, '11 a newer pack.json.gz than pack.json (cut between the writes): loaded, pack.json from its header, etag null (fetched anew)', J(pj));
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pkB)); });
    ok(x.cams.view().data.rows === 60 && x.cams.meta.etag === null, '11 a newer pack.json than the pack (sha256 differs): the pack loaded, its ETag forgotten', J(x.cams.meta));
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); });
    await sleep(50);
    ok(x.cams.view().data.rows === 60 && fs.existsSync(path.join(x.cdir, 'pack.json')) && JSON.parse(fs.readFileSync(path.join(x.cdir, 'pack.json'), 'utf8')).etag === null && x.cams._dueIn() === 0,
        '11 pack.json missing: the pack loaded, pack.json made from its header (etag null, never checked: due at once, paired)', J(x.cams.meta));
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); });
    ok(x.cams.view().data.src === 'base' && x.cams.meta === null && x.cams.checked === null, '11 pack.json.gz missing: the built-in base, pack.json forgotten (due at once)', J(x.cams.view().data));
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), Buffer.from('rubbish')); fs.writeFileSync(path.join(d, 'pack.json'), '{rubbish'); });
    ok(x.cams.view().data.src === 'base' && x.cams.view().dl.why === 'not_gzip' && x.log.lines.some((l) => /cams: pack refused: not_gzip/.test(l)), '11 rubbish in both: the built-in base, refused not_gzip', J(x.cams.view().dl));
    x = await camsOn((d) => { fs.mkdirSync(d); fs.mkdirSync(path.join(d, 'pack.json.gz')); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); });
    ok(x.cams.view().data.src === 'base', '11 a folder where pack.json.gz should be: the built-in base', J(x.cams.view().data.src));
    const other = tmpDir('elsewhere');
    x = await camsOn((d) => { fs.symlinkSync(other, d); });
    const x2 = await camsOn((d) => { fs.writeFileSync(d, 'a file'); });
    ok(x.cams.view().dl.why === 'disk' && x.cams.view().data.src === 'base' && fs.readdirSync(other).length === 0 && x2.cams.view().dl.why === 'disk' && x2.cams._dueIn() === null,
        '11 data/cams a link or a file: nothing read or written there (why disk), the built-in base', J([x.cams.view().dl, x2.cams.view().dl]));
    // ENOSPC: the base in memory works
    const fsFull = Object.assign({}, fs, { open: (p, f, m, cb) => { if (/pack\.json/.test(path.basename(p))) { const e = Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return (typeof m === 'function' ? m : cb)(e); } return fs.open(p, f, m, cb); } });
    h = await camsLink(srv, { base: baseRS(), fs: fsFull, prep: (s) => { s.packs = { europe: srvPack(50, 24) }; } });
    await run(h, 1000);
    v = h.cams.view();
    // C-1 (over CORE §D.2's «the base in memory works»): never loaded without its breaker on the flash: the base in use stays
    ok(v.data.src === 'base' && v.data.rows === 1 && v.dl.why === 'disk' && v.dl.nextMs >= 23 * HOURS && !fs.existsSync(path.join(h.dir, 'cams', 'pack.json.gz')) &&
        !h.log.lines.some((l) => /cams: pack europe #24/.test(l)), '11 ENOSPC: the pack not loaded (no .loading on the flash: C-1), the built-in base stays, why disk, a day\'s wait', J([v.data.src, v.dl]));
    h.up.stop();
    // K-13: the tmp files other processes left in data/cams
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, '.pack.json.gz.999999.3.tmp'), Buffer.alloc(2 * MIB)); fs.writeFileSync(path.join(d, '.pack.json.' + 4242 + '.1.tmp'), 'mine'); }, { pid: 4242 });
    ok(!fs.existsSync(path.join(x.cdir, '.pack.json.gz.999999.3.tmp')) && fs.existsSync(path.join(x.cdir, '.pack.json.4242.1.tmp')) && x.log.lines.filter((l) => /^info cams: tmp: 1 removed$/.test(l)).length === 1,
        '11 K-13: another process\'s tmp (2 MiB) gone at the start, this one\'s kept, cams: tmp: 1 removed', J(fs.readdirSync(x.cdir)));
    // K-1: .loading of this version and pack.json's serial: not loaded (the built-in base), why crashed, the file stays
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); fs.writeFileSync(path.join(d, '.loading'), '0.33.0 22'); });
    v = x.cams.view();
    ok(v.data.src === 'base' && v.dl.why === 'crashed' && fs.existsSync(path.join(x.cdir, '.loading')) && x.log.lines.filter((l) => /^warn cams: pack #22 not loaded: the last load did not finish$/.test(l)).length === 1,
        '11 K-1: .loading of this version and serial: the server\'s pack not loaded, the built-in base, why crashed, the file stays', J([v.data.src, v.dl]));
    const x3 = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); fs.writeFileSync(path.join(d, '.loading'), '0.33.0 21'); });
    const x4 = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk)); fs.writeFileSync(path.join(d, '.loading'), '0.32.9 22'); });
    ok(x3.cams.view().data.src === 'server' && x4.cams.view().data.src === 'server' && !fs.existsSync(path.join(x3.cdir, '.loading')) && !fs.existsSync(path.join(x4.cdir, '.loading')),
        '11 K-1: .loading of another serial or another version: the usual load (and the file gone after it)');
    // .loading there during the turns, gone after; a crashed pack stays out until the server gives another serial
    let seen = false;
    const memSpy = () => { try { if (fs.existsSync(path.join(x5dir, 'cams', '.loading'))) seen = true; } catch (e) { /* none */ } return { rss: 64 * MIB, heapUsed: 0, external: 0 }; };
    const x5dir = tmpDir('loading');
    fs.mkdirSync(path.join(x5dir, 'cams'));
    fs.writeFileSync(path.join(x5dir, 'cams', 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(x5dir, 'cams', 'pack.json'), PJ(pk));
    const x5 = mkCams({ dataDir: x5dir, base: baseRS(), mem: memSpy });
    x5.cams.start();
    await waitFor(() => !x5.cams.loading && !x5.cams.serverLoading, 8000);
    ok(seen && !fs.existsSync(path.join(x5dir, 'cams', '.loading')) && x5.cams.view().data.src === 'server', '11 .loading there during the load\'s turns, gone after it');
    h = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pk }; } });
    fs.mkdirSync(path.join(h.dir, 'cams'));
    fs.writeFileSync(path.join(h.dir, 'cams', 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(h.dir, 'cams', 'pack.json'), PJ(pk, { checked: Date.UTC(2026, 11, 16) }));
    fs.writeFileSync(path.join(h.dir, 'cams', '.loading'), '0.33.0 22');
    h.cams.start();
    await run(h, 1000);
    const w1 = h.cams.view();
    srv.packs = { europe: srvPack(80, 25) };
    h.cams.checkNow();
    await run(h, 1000);
    const w2 = h.cams.view();
    ok(w1.data.src === 'base' && w1.dl.why === 'crashed' && J(camsPaths(srv).slice(0, 1)) === J(['/index']) && w2.data.src === 'server' && w2.data.serial === 25 && !w2.dl.why &&
        !fs.existsSync(path.join(h.dir, 'cams', '.loading')), '11 K-1: the crashed pack\'s ETag unchanged on the server: not fetched again; another serial: fetched, loaded, the breaker gone',
        J([w1.dl, camsPaths(srv), w2.data.serial, w2.dl]));
    h.up.stop();
}

/* ---------------- 12. the position service ---------------- */

const APP_SIGNALS = APP_JSON.signals || {};
/** kit/runtime/signals.js under the real SignalHub: behave[iface] 'ok' | 'error' | 'never' | 'none' (no config); one native queue. */
function fakeSignals(behave) {
    const S = { h: {}, watched: [], inits: {}, subs: {}, chain: Promise.resolve() };
    const native = (fn) => {
        const go = () => new Promise((res, rej) => setImmediate(() => { try { Promise.resolve(fn()).then(res, rej); } catch (e) { rej(e); } }));
        const p = S.chain.then(go, go);
        S.chain = p.catch(() => {});
        return p;
    };
    S.watch = async (iface, inst, h) => {
        S.watched.push(iface);
        const b = (behave && behave[iface]) || 'ok';
        const res = { iface, available: false, proxy: null, error: null, shutdown: () => Promise.resolve() };
        if (b === 'error') { res.error = 'Error: no SOME/IP config for ' + iface; return res; }
        S.inits[iface] = (S.inits[iface] || 0) + 1;
        const proxy = await native(() => (b === 'never' ? new Promise(() => {}) : { getValue: () => Promise.resolve(undefined) }));
        res.proxy = proxy;
        for (const f of Object.keys(h)) await native(() => { S.subs[iface + '.' + f] = (S.subs[iface + '.' + f] || 0) + 1; });
        S.h[iface] = Object.assign(S.h[iface] || {}, h);
        res.available = true;
        return res;
    };
    S.deliver = (iface, field, v) => { if (S.h[iface] && typeof S.h[iface][field] === 'function') S.h[iface][field](v); };
    S.on = () => Promise.resolve();
    S.onAvailable = () => Promise.resolve();
    S.proxy = () => Promise.reject(new Error('none'));
    S.call = () => native(() => 'answer');
    S.set = () => Promise.reject(new Error('none'));
    S.loadConfig = (iface) => {
        if (behave && behave[iface] === 'none') return { fields: {} };
        const want = APP_SIGNALS[iface] || {}, fields = {};
        Object.keys(want).forEach((f) => { if (f[0] !== '_' && typeof want[f] === 'string') fields[f] = { notifier: true }; });
        return { fields };
    };
    S.hasNative = () => true;
    return S;
}
const settleP = async (n) => { for (let i = 0; i < (n || 20); i++) await tick(); };
/** A Position on the real hub over fakeSignals and a virtual clock; the engines' Vehicle2 watch first (same pass). */
function mkPos(o) {
    const x = o || {};
    const c = x.clock || vclock();
    const S = x.S || fakeSignals(x.behave);
    const log = mkLog();
    const hub = x.hub || new SignalHub(S, log);
    if (!x.hub) hub.watch(IF.V2, '1', { statusCarSpeed2: () => {} }, log);
    const dataDir = x.dataDir || tmpDir('pos');
    const pos = new Position({ hub, dataDir, version: x.version || '0.33.0', log, mono: c.monoFn, now: c.now, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, LazyWatch, RecSignals,
        parked: x.parked });
    return { pos, c, S, hub, log, dataDir };
}
async function advance(p, ms) {
    const end = p.c.mono + ms;
    for (let i = 0; i < 2000 && p.c.mono < end; i++) { await settleP(6); p.c.runTo(Math.min(end, p.c.mono + 1000)); }
    await settleP(30);
}
const posV = (kmh) => ({ speedVehicleCentreOfGravity: Math.round(kmh * 64) });
const nav = (lat, lon, hdg, street) => ({ latitude: lat, longitude: lon, coordinatesValid: true, heading: hdg, status: 1, address: { street: street || '', city: '' } });
const canRaw = (d) => Math.round(d * 3600000 + 2147483648);

async function checkPosition() {
    // the way to 'ok': waiting (15 s, the hub settled), pending, ok
    let p = mkPos();
    p.pos.want(true);
    const s0 = p.pos.view().state;
    await advance(p, 5000);
    const s1 = p.pos.view().state;
    await advance(p, 11000);
    const s2 = p.pos.view().state;
    p.S.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    await advance(p, 1000);
    ok(s0 === 'waiting' && s1 === 'waiting' && (s2 === 'quiet' || s2 === 'pending') && p.S.watched.indexOf(IF.POS) >= 0 && fs.readdirSync(p.dataDir).indexOf('.cams-poswatch') < 0,
        '12 wanted: waiting 15 s, then the watch (the breaker written and gone once both settled), quiet until a fix', J([s0, s1, s2, p.S.watched]));
    // decoding: the recorder's decoders, the same numbers
    const v = nav(10.0012345, 10.0023456, 91.5, 'CANARY STREET 7');
    for (let i = 0; i < 9; i++) { p.S.deliver(IF.POS, 'currentLocation', nav(10.0012345 - (9 - i) * 1e-5, 10.0023456, 91.5)); p.c.runTo(p.c.mono + 300); }
    p.S.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    p.S.deliver(IF.POS, 'currentLocation', v);
    const d = RecSignals.decode(IF.POS, 'currentLocation', v, RecSignals.newState());
    let f = p.pos.fix();
    ok(f && f.lat === d.lat && f.lon === d.lon && f.src === 'nav' && f.q === 'map' && f.hdg === 91.5 && f.hdgSrc === 'nav' && p.pos.view().state === 'ok',
        '12 a Positioning fix: the recorder\'s decoder\'s lat / lon, nav, map, its heading at 5 km/h and more; state ok', J(f));
    p.S.deliver(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 256 });
    p.S.deliver(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(10.002), statusGPSLongitudeCAN: canRaw(10.003) });
    f = p.pos.fix();
    ok(f.src === 'nav' && f.lat === d.lat, '12 a GPS fix within 1.5 s of navigation\'s: navigation stays chosen', J(f));
    await advance(p, 2000);
    p.S.deliver(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 128 });
    p.S.deliver(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(10.002), statusGPSLongitudeCAN: canRaw(10.003) });
    f = p.pos.fix();
    const gd = RecSignals.decode(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(10.002), statusGPSLongitudeCAN: canRaw(10.003) }, RecSignals.newState());
    ok(f.src === 'gnss' && f.q === '2d' && f.lat === gd.gnss_lat && f.lon === gd.gnss_lon, '12 navigation over 1.5 s old: GPS chosen (its decoder\'s numbers), quality 2d from the bits', J(f));
    p.S.deliver(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 32 });
    await advance(p, 600);
    p.S.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    p.S.deliver(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(10.0022), statusGPSLongitudeCAN: canRaw(10.003) });
    f = p.pos.fix();
    ok(f.q === 'dr' && f.hdgSrc === 'course' && Math.abs(f.hdg - 0) < 1, '12 dead reckoning\'s bit: dr; the course from two fixes 22 m apart at 50 km/h (north)', J(f));
    const vw = p.pos.view();
    ok(vw.hz.nav > 0 && vw.hz.gnss > 0 && !/10\.00/.test(J(vw)), '12 view(): the rates over 60 s, never a coordinate', J(vw));
    const shapes = p.log.lines.filter((l) => /cams pos: first /.test(l));
    ok(shapes.length === 3 && !shapes.some((l) => /CANARY|10\.0|91\.5/.test(l)) && shapes.some((l) => /Positioning\.currentLocation: .*street/.test(l)),
        '12 each field\'s first value once, as a shape: no number, no street (the canary in address.street)', J(shapes).slice(0, 400));
    p.pos.stop();
    // absent and error
    p = mkPos({ behave: { [IF.POS]: 'none', [IF.GPS]: 'none' } });
    p.pos.want(true);
    await advance(p, 20000);
    const pe = mkPos({ behave: { [IF.POS]: 'error', [IF.GPS]: 'error' } });
    pe.pos.want(true);
    await advance(pe, 20000);
    ok(p.pos.view().state === 'absent' && pe.pos.view().state === 'error', '12 neither interface in the unit\'s config: absent; both failing: error', p.pos.view().state + ' ' + pe.pos.view().state);
    // hung: the breaker stays; the next start (any version) skips
    p = mkPos({ behave: { [IF.POS]: 'never' } });
    p.pos.want(true);
    await advance(p, 50000);
    const hungFile = fs.existsSync(path.join(p.dataDir, '.cams-poswatch'));
    const hv = p.pos.view().state;
    const r0 = p.pos.retry();
    ok(hv === 'hung' && hungFile && r0 === false && p.log.lines.filter((l) => /cams pos: Positioning watch hung: engine-unit values, nav and the warnings watch wait until iDrive restarts/.test(l)).length === 1,
        '12 an init that never settles: hung at 30 s (one line), the breaker left; retry() in hung does nothing', J([hv, hungFile, r0]));
    for (const ver of ['0.33.0', '0.34.0']) {
        const p2 = mkPos({ dataDir: p.dataDir, version: ver });
        p2.pos.want(true);
        await advance(p2, 40000);
        ok(p2.pos.view().state === 'skipped' && p2.S.watched.indexOf(IF.POS) < 0 && p2.log.lines.some((l) => /cams pos: watch skipped: a hang was seen \(cameras' 0\.33\.0\)/.test(l)),
            '12 the next start (' + ver + '): the cameras\' breaker of any version: skipped, nothing watched', p2.pos.view().state);
    }
    // D-12: the recorder's breaker of another version at the making: skipped
    let dd = tmpDir('pos');
    fs.mkdirSync(path.join(dd, 'rec'));
    fs.writeFileSync(path.join(dd, 'rec', '.newwatch'), '0.31.0');
    p = mkPos({ dataDir: dd });
    fs.unlinkSync(path.join(dd, 'rec', '.newwatch'));          // the recorder removes another version's file at its start: the snapshot saw it
    p.pos.want(true);
    await advance(p, 40000);
    ok(p.pos.view().state === 'skipped' && p.S.watched.indexOf(IF.POS) < 0, '12 D-12: data/rec/.newwatch of another version at the making (gone since): skipped, nothing watched', p.pos.view().state);
    // K-2: retry() in skipped: the cameras' file gone, the watch queued in this process, waiting -> pending -> ok
    const fileBefore = fs.writeFileSync(path.join(dd, '.cams-poswatch'), '0.30.0');
    void fileBefore;
    const rt = p.pos.retry();
    const st0 = p.pos.view().state;
    await advance(p, 15500);
    const st1 = p.pos.view().state;
    await advance(p, 2000);
    p.S.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    p.S.deliver(IF.POS, 'currentLocation', nav(10.001, 10.001, 90));
    const st2 = p.pos.view().state;
    ok(rt === true && !fs.existsSync(path.join(dd, '.cams-poswatch')) && p.pos.view().retried === true && st0 === 'waiting' && p.S.watched.indexOf(IF.POS) >= 0 && p.S.inits[IF.POS] === 1 && st2 === 'ok',
        '12 K-2: retry() in skipped: the cameras\' breaker removed, Positioning queued in this process (its init made), waiting -> ok', J([rt, st0, st1, st2, p.S.inits]));
    // K-5: the recorder's file made in this run after the snapshot: want(true) waits, retry() leaves it
    dd = tmpDir('pos');
    p = mkPos({ dataDir: dd });
    fs.mkdirSync(path.join(dd, 'rec'));
    fs.writeFileSync(path.join(dd, 'rec', '.newwatch'), '0.33.0');
    p.pos.want(true);
    const k5 = p.pos.view().state;
    const k5r = p.pos.retry();
    ok(k5 === 'waiting' && k5r === false && fs.existsSync(path.join(dd, 'rec', '.newwatch')), '12 K-5: the recorder\'s breaker made after the snapshot: want(true) waits (not skipped), retry() leaves it', J([k5, k5r]));
    // the join: skipped, the recorder's watch running in this run: joined within 30 s, fixes come, no init of ours
    dd = tmpDir('pos');
    fs.writeFileSync(path.join(dd, '.cams-poswatch'), '0.33.0');
    const S = fakeSignals();
    const clk = vclock();
    const log0 = mkLog();
    const hub = new SignalHub(S, log0);
    hub.watch(IF.V2, '1', { statusCarSpeed2: () => {} }, log0);
    p = mkPos({ dataDir: dd, S, hub, clock: clk });
    p.pos.want(true);
    await advance(p, 20000);
    const recVals = [];
    hub.watch(IF.POS, 'Main_Instance', { currentLocation: (x2) => recVals.push(x2) }, log0);          // the recorder's watch, begun now
    await advance(p, 31000);
    S.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    S.deliver(IF.POS, 'currentLocation', nav(10.001, 10.001, 90));
    ok(p.pos.view().joined === true && p.pos.view().state === 'ok' && p.pos.fix() && S.inits[IF.POS] === 1 && recVals.length === 1 && p.log.lines.some((l) => /cams pos: joined the recorder's watch/.test(l)),
        '12 skipped, the recorder watching in this run: joined within 30 s (no init of ours), its fixes ours too', J([p.pos.view(), S.inits]));
    // one real subscription with the recorder: both get the values
    const S2 = fakeSignals();
    const hub2 = new SignalHub(S2, log0);
    hub2.watch(IF.V2, '1', { statusCarSpeed2: () => {} }, log0);
    const p2 = mkPos({ S: S2, hub: hub2 });
    const rv = [];
    hub2.watch(IF.POS, 'Main_Instance', { currentLocation: (x2) => rv.push(x2) }, log0);
    p2.pos.want(true);
    await advance(p2, 20000);
    S2.deliver(IF.V2, 'statusCarSpeed2', posV(50));
    S2.deliver(IF.POS, 'currentLocation', nav(10.001, 10.001, 90));
    ok(S2.watched.filter((i) => i === IF.POS).length === 1 && rv.length === 1 && p2.pos.fix() !== null, '12 with the recorder: one real Positioning watch, both get the value', J(S2.watched));
}

/* ---------------- 13. the service ---------------- */

function checkService() {
    // off: no timer, nothing processed, the position not wanted, no job
    let x = mkCams({ base: baseRS(), values: { camsOn: false } });
    x.cams.start();
    driveCams(x, path2([line(3000, 50)]));
    ok(x.c.timers.length === 0 && x.cams.status().cam === null && x.cams.matcher.events.length === 0 && J(x.pos.wants) === J([false]) && x.log.lines.some((l) => /^info cams: off$/.test(l)) &&
        x.cams.view().on === false && x.cams.view().dl.state === 'off', '13 camsOn off: no timer, nothing processed, the position not wanted, dl off, cams: off', J([x.c.timers.length, x.pos.wants]));
    x.settings.set('camsOn', true);
    const fixes0 = x.cams.matcher.events.length;
    driveCams(x, path2([line(3000, 50)]));
    ok(J(x.pos.wants) === J([false, true]) && x.cams.matcher.events.length > fixes0 && x.log.lines.some((l) => /^info cams: on$/.test(l)), '13 camsOn on: the position wanted (once), the matcher works, cams: on', J(x.pos.wants));
    x.settings.set('camsOn', false);
    ok(x.cams.status().cam === null && x.c.timers.length === 0, '13 off again: no camera, no timer');
    // onStatus at most 4 a second, the last change always; onView once a second; no timer without a capture
    x = mkCams({ base: baseOf([cam(2000, 0, { bearing: 90 })]) });
    const got = [], views = [];
    x.cams.onStatus((s) => got.push([x.c.mono, s.seq, s.cam ? s.cam.m : null]));
    x.cams.onView((vv) => views.push(x.c.mono));
    x.cams.start();
    let timersFree = [];
    const sm = driveCams(x, path2([line(1500, 50), line(1500, 50)]), { onFix: (s) => { if (s < 1500 && !x.cams.matcher.busy(x.c.mono)) timersFree.push(x.c.timers.filter((t) => t.at > x.c.mono).length); } });
    x.c.runTo(x.c.mono + 5000);
    x.cams.status();
    x.c.runTo(x.c.mono + 1000);
    let worst = 0;
    got.forEach((g, i) => { let n = 0; for (let j = i; j < got.length && got[j][0] < g[0] + 1000; j++) n++; worst = Math.max(worst, n); });
    const last = got[got.length - 1];
    ok(got.length > 10 && worst <= 4 && last && last[1] === x.cams.status().seq, '13 onStatus: at most 4 a second (' + worst + '), the last change delivered', J([got.length, worst, last, x.cams.status().seq]));
    let vworst = 0;
    views.forEach((t, i) => { if (i && t - views[i - 1] < 1000) vworst++; });
    ok(views.length >= 1 && vworst === 0, '13 onView: at most once a second', J(views.slice(0, 10)));
    ok(timersFree.length > 10 && timersFree.slice(6).every((n) => n === 0), '13 without a capture: no timer of the service (but a listener\'s held-back delivery for a moment at the start)', J(timersFree.slice(0, 12)));
    void sm;
    // nothing throws out: a throwing hub, log, fs, settings, listeners
    const bad = () => { throw new Error('boom'); };
    let threw = null;
    try {
        const y = new Cams({ hub: { watch: bad }, settings: { get: bad, onChange: bad }, dataDir: tmpDir('throw'), appDir: '/x', version: '0.33.0', log: { info: bad, warn: bad, error: bad },
            position: { want: bad, onFix: bad, view: bad, retry: bad }, uplink: { addJob: bad, view: bad, nudge: bad }, countries: CC, fs: { lstatSync: bad, readdirSync: bad, openSync: bad, mkdirSync: bad, unlinkSync: bad, readFileSync: bad },
            packOpen: bad, setTimeout: bad, clearTimeout: bad, memoryUsage: bad });
        y.start(); y.onStatus(bad); y.onView(bad);
        y.status(); y.view(); y.checkNow(); y.retryPos(); y._fix({ t: 1, lat: 10, lon: 10, hdg: 90, hdgSrc: 'nav' }); y._v2({ speedVehicleCentreOfGravity: 3200 }); y.lastShown(); y.stop();
        const z = mkCams({ base: baseOf([cam(2000, 0, { bearing: 90 })]) });
        z.cams.onStatus(bad); z.cams.onView(bad);
        z.cams.start();
        driveCams(z, path2([line(2500, 50)]));
    } catch (e) { threw = e; }
    ok(threw === null, '13 a throwing hub, log, fs, settings, position, uploader, timers and listeners: nothing thrown out', threw && threw.stack);
    // lastShown: the camera shown last, in memory only
    x = mkCams({ base: baseOf([cam(2000, 0, { bearing: 90 })]) });
    x.cams.start();
    driveCams(x, path2([line(2500, 50)]));
    const ls = x.cams.lastShown();
    ok(ls && ls.k === P.key31('syn:c' + camN) || (ls && typeof ls.k === 'number'), '13 lastShown(): { k, t } of the camera shown last', J(ls));
    const rp = x.cams.retryPos();
    ok(rp === true && x.pos.retries === 1, '13 retryPos(): position.retry()');
}

/* ---------------- 14. time and memory ---------------- */

/** A child of its own: an old base of the same n alive, gc'd base line, the load (body or file), its peak, the swap. */
function childMem() {
    const file = process.argv[process.argv.indexOf('--child-mem') + 1], mode = process.argv[process.argv.indexOf('--child-mem') + 2], n = Number(process.argv[process.argv.indexOf('--child-mem') + 3]);
    const W = { lat: Int32Array, lon: Int32Array, t: Uint8Array, lim: Uint16Array, brg: Int16Array, bi: Uint8Array, c: Uint8Array, q: Uint8Array, k: Uint32Array, len: Uint32Array };
    let old = {};
    Object.keys(W).forEach((c) => { old[c] = new W[c](n); for (let i = 0; i < n; i++) old[c][i] = i & 0x7f; });
    let body = mode === 'body' ? fs.readFileSync(file) : null;
    global.gc(); global.gc();
    const base = process.memoryUsage();
    const peak = { rss: base.rss, external: base.external, heapUsed: base.heapUsed };
    const sample = () => { const m = process.memoryUsage(); ['rss', 'external', 'heapUsed'].forEach((k) => { if (m[k] > peak[k]) peak[k] = m[k]; }); };
    const zl = { createGunzip: () => { const z = zlib.createGunzip(); z.on('data', sample); return z; } };
    const t0 = hr();
    CamStore.fromGzip(mode === 'body' ? body : file, { onTurn: sample, zlib: zl }, (err, store) => {
        sample();
        const ms = hr() - t0;
        body = null;
        old = store;
        setImmediate(() => setImmediate(() => {
            global.gc(); global.gc();
            const a = process.memoryUsage();
            console.log(JSON.stringify({ err, n: store && store.n, ms: Math.round(ms), turns: store && store.stats.turns, peak: { rss: peak.rss - base.rss, external: peak.external - base.external, heap: peak.heapUsed - base.heapUsed },
                after: { rss: a.rss - base.rss, external: a.external - base.external, heap: a.heapUsed - base.heapUsed }, node: process.version }));
            void old;
        }));
    });
}

async function checkTimeMemory() {
    const mb = (b) => (b / MIB).toFixed(2);
    // the worst band of clu100k (its dense town)
    const s100 = (await gzP(PACKS.clu100k.gz)).store;
    let worstAt = 0, worstN = 0;
    for (let la = 3500000; la <= 7100000; la += 500) { const b = s100.band(la, 1000); if (b[1] - b[0] > worstN) { worstN = b[1] - b[0]; worstAt = la; } }
    const town = s100.band(Math.round(PACKS.clu100k.townLat * 1e5), 1000);
    info('14 clu100k: the dense town\'s band ' + (town[1] - town[0]) + ' rows, the worst band ' + worstN + ' rows');
    const N = 100000;
    let hits = 0;
    let t = hr();
    for (let i = 0; i < N; i++) {
        const la = worstAt + (i % 200) - 100, lo = s100.lon[s100.lower(worstAt)] + ((i * 7919) % 2000) - 1000;
        const b = s100.band(la, 1000);
        const dLon = 1000 / Math.cos(la / 1e5 * D2R);
        for (let j = b[0]; j < b[1]; j++) { const dl = s100.lon[j] - lo; if (dl <= dLon && dl >= -dLon) hits++; }
    }
    const usBand = (hr() - t) * 1000 / N;
    info('14 the worst band of clu100k: ' + worstN + ' rows; a search ' + usBand.toFixed(2) + ' us (' + process.version + ')');
    if (NODE8) ok(usBand <= 2, '14 Node 8: a search in clu100k\'s worst band (the dense town, ' + worstN + ' rows) at most 2 us', usBand.toFixed(2));
    // a fix in the dense town
    const m = new Matcher({ store: s100, mode: () => 'warn', mobileOk: () => true, lht: () => false });
    const d0 = s100.lat[s100.lower(worstAt)] / 1e5, l0 = s100.lon[s100.lower(worstAt)] / 1e5;
    m.speed(50, 0);
    const M = 50000;
    t = hr();
    for (let i = 0; i < M; i++) m.fix({ t: i * 100, lat: d0 + ((i * 13) % 2000) / 1e5 - 0.01, lon: l0 + ((i * 29) % 2000) / 1e5 - 0.01, hdg: (i * 7) % 360, hdgSrc: 'nav' });
    const usFix = (hr() - t) * 1000 / M;
    info('14 a fix in the dense town: ' + usFix.toFixed(1) + ' us (' + process.version + ')');
    if (NODE8) ok(usFix <= 40, '14 Node 8: a fix in a dense town (600 cameras in 3 x 3 km) at most 40 us', usFix.toFixed(1));
    // clu60k's load and its turns
    const l60 = await gzP(PACKS.clu60k.gz);
    const fx = await gzP(PACKS.europe_fixtures.gz);
    info('14 load: clu60k ' + l60.store.stats.ms + ' ms in ' + l60.store.stats.turns + ' turns, longest ' + l60.store.stats.longestMs.toFixed(1) + ' ms; europe_fixtures ' + fx.store.stats.ms + ' ms');
    let longest = 0;
    {
        // the turns without the first (JIT): measured again with every turn timed
        const turns = [];
        let last = hr();
        await gzP(PACKS.clu60k.gz, { onTurn: () => { const now = hr(); turns.push(now - last); last = now; } });
        longest = Math.max.apply(null, turns.slice(1).concat([0]));
    }
    if (NODE8) ok(l60.store.stats.ms <= 300 && l60.store.stats.longestMs <= 30 && longest <= 15, '14 Node 8: clu60k loaded in at most 300 ms, its longest turn but the first at most 15 ms',
        J([l60.store.stats.ms, l60.store.stats.longestMs, longest]));
    // a header value cut by chunks is joined once, at its end (never by a growing concat): every Buffer.concat of a load
    // of uni160k (its sections: about 200 KB over a dozen chunks) adds up to its header's bytes at most
    {
        const o = JSON.parse(PACKS.uni160k.raw.toString('utf8'));
        CamStore.COLS.forEach((c) => { delete o[c]; });
        const hdrBytes = JSON.stringify(o).length;
        const cat0 = Buffer.concat;
        let catBytes = 0;
        Buffer.concat = function (list, len) { const b = cat0.apply(Buffer, arguments); catBytes += b.length; return b; };
        let lr;
        try { lr = await gzP(PACKS.uni160k.file); } finally { Buffer.concat = cat0; }
        ok(!lr.err && catBytes <= hdrBytes && catBytes > 0, '14 uni160k: the header\'s values cut by chunks joined once each (Buffer.concat ' + catBytes + ' B, the header ' + hdrBytes + ' B)', catBytes + ' > ' + hdrBytes);
    }
    // memory: clu100k and uni160k, the body and the file, each in a child
    const rows = [];
    for (const k of ['clu100k', 'uni160k']) {
        for (const mode of ['body', 'file']) {
            const pk = PACKS[k];
            // the rss kept after the swap is musl's malloc (pages it does not give back), not the load: it varies run to run
            // by several MB with the same code (2.0 to 7.9 MB at 0.33.0's step I), so up to 3 children, the least kept
            let o = null, r = null, tries = 0;
            for (; tries < 3 && (!o || (NODE8 && o.after.rss > 8 * MIB)); tries++) {
                const r1 = cp.spawnSync(process.execPath, ['--expose-gc', __filename, '--child-mem', pk.file, mode, String(pk.n)], { encoding: 'utf8', timeout: 120000 });
                let o1 = null;
                try { o1 = JSON.parse(String(r1.stdout).trim().split('\n').pop()); } catch (e) { o1 = null; }
                if (!r) r = r1;
                if (o1 && (!o || o1.after.rss < o.after.rss)) { o = o1; r = r1; }
                if (!o1) break;
            }
            if (tries > 1) info('14 memory ' + k + ' ' + mode + ': ' + tries + ' children (the rss kept after the swap over 8 MB in the first)');
            const f = pk.raw.length + 2 * pk.gz.length + 24 * pk.n;
            if (!o) { ok(false, '14 memory ' + k + ' ' + mode + ': the child answered', (r.stdout || '') + (r.stderr || '').slice(-300)); continue; }
            rows.push(k + ' ' + mode + ': peak external +' + mb(o.peak.external) + ' rss +' + mb(o.peak.rss) + ' heap +' + mb(o.peak.heap) + ' (formula raw + 2 gz + 24 n ' + mb(f) + '); after the swap and gc external +' +
                mb(o.after.external) + ' heap +' + mb(o.after.heap) + ' rss +' + mb(o.after.rss) + '; ' + o.ms + ' ms, ' + o.turns + ' turns');
            if (NODE8) {
                ok(!o.err && o.n === pk.n && o.peak.external <= f + MIB && o.peak.rss <= f + 4 * MIB, '14 Node 8 memory ' + k + ' ' + mode + ': the peak external <= raw + 2 gz + 24 n + 1 MiB, rss + 4 MiB',
                    'external ' + mb(o.peak.external) + ' rss ' + mb(o.peak.rss) + ' formula ' + mb(f));
                ok(o.after.external <= 0.5 * MIB && o.after.heap <= MIB && o.after.rss <= 8 * MIB, '14 Node 8 memory ' + k + ' ' + mode + ': after the swap and gc external <= +0.5 MB, heap <= +1 MB, rss <= +8 MB',
                    J(o.after));
            } else ok(!o.err && o.n === pk.n, '14 memory ' + k + ' ' + mode + ': loaded in a child (the limits are Node 8\'s)', o.err);
        }
    }
    rows.forEach((x) => info('14 ' + x + ' (' + process.version + ')'));
}

/* ---------------- 15-17. privacy, speed, the status ---------------- */

function checkPrivacyStatus() {
    // a car fix at the canary 12.345678, 9.876543, a camera key: never in a log line, view() or status()
    const recs = [{ id: 'canary-cam', lat: 12.3456, lon: 9.8806, type: 'fixed', maxspeed: 50, bearing: 90, bidir: false, country: 'RS', q: 3 }];
    const kc = P.key31('canary-cam');
    const x = mkCams({ base: baseOf(recs) });
    x.cams.start();
    const kx = MDEG * Math.cos(12.345678 * D2R);
    const outs = [];
    for (let i = 0; i < 1200; i++) {
        x.hub.speed(50);
        if (i % 3 === 0) x.pos.fix({ t: x.c.mono, lat: 12.345678, lon: 9.876543 + (i * 1.39) / kx, hdg: 90, hdgSrc: 'nav' });
        x.c.runTo(x.c.mono + 100);
        if (i % 50 === 0) outs.push(J(x.cams.status()), J(x.cams.view()));
    }
    const all = x.log.lines.concat(outs).join('\n');
    ok(x.cams.matcher.events.some((e) => e.e === 'acquire') && !/12\.345|9\.876|12\.3456|9\.8806/.test(all) && all.indexOf(String(kc)) < 0, '15 the car\'s canary position and the camera\'s key k: in no log line, view() or status()',
        all.slice(0, 200));
    // 16. the speed of status()
    const y = mkCams({ base: baseRS() });
    y.cams.start();
    const sp = [];
    sp.push(y.cams.status().speed);
    y.hub.speedRaw(65535); sp.push(y.cams.status().speed);
    y.hub.speed(50); y.c.runTo(y.c.mono + 1900); sp.push(y.cams.status().speed);
    y.c.runTo(y.c.mono + 101); sp.push(y.cams.status().speed);
    y.hub.speed(2); y.c.runTo(y.c.mono + 600000); sp.push(y.cams.status().speed);
    y.hub.speed(49.6); sp.push(y.cams.status().speed);
    ok(J(sp) === J([null, null, 50, null, 2, 50]), '16 status().speed: none null, 65535 null, 50 for 1.9 s then null at 2 s of silence, 2 km/h held 10 minutes, rounded', J(sp));
    ok(y.cams.view().pos.still === false && (y.hub.speed(2), y.cams.view().pos.still === true), '16 view().pos.still: under 3 km/h or unknown');
    // 17. the status: no dist or level, whole metres, passed 1.5 s, a section's done 5 s
    const z = mkCams({ base: baseOf([cam(2000, 0, { bearing: 90 })]) });
    z.cams.start();
    const sm = driveCams(z, path2([line(3000, 50)]));
    const ahead = sm.filter((q) => q.st.cam && q.st.cam.phase === 'ahead');
    const passed = sm.filter((q) => q.st.cam && q.st.cam.phase === 'passed');
    const fields = ahead.length ? Object.keys(ahead[0].st.cam).sort().join() : '';
    ok(fields === 'cc,dir,drS,kind,len,lim,m,n,phase,q,unofficial,warn' && Object.keys(ahead[0].st).sort().join() === 'cam,on,sec,seq,speed,v' && ahead.some((q) => q.st.cam.m % 10 !== 0) &&
        ahead.every((q) => q.st.cam.m === Math.round(q.st.cam.m) && q.st.cam.warn === 300 && q.st.cam.kind === 'fixed' && q.st.cam.cc === 'RS' && q.st.cam.lim === 50 && q.st.on === true &&
            q.st.cam.n === ahead[0].st.cam.n && q.st.cam.n >= 1),
        '17 status(): cam { kind, phase, m, warn, len, drS, lim, q, dir, unofficial, cc, n (the capture\'s number) }, no dist or level; m whole metres, not stepped', fields);
    ok(passed.length && passed[passed.length - 1].t - passed[0].t <= 1500 && passed[passed.length - 1].t - passed[0].t >= 1000, '17 passed shown 1.5 s', J(passed.map((q) => q.t - passed[0].t)));
    const e7 = toLL(6000, 0);
    const w = mkCams({ base: baseOf([cam(1000, 0, { type: 'average_section', bearing: 90, maxspeed: 130, section: { end_lat: r6(e7[0]), end_lon: r6(e7[1]), len_m: 5000 } })]) });
    w.cams.start();
    const ss = driveCams(w, path2([line(7000, 120)]));
    const ins = ss.filter((q) => q.st.sec && q.st.sec.phase === 'in'), dn = ss.filter((q) => q.st.sec && q.st.sec.phase === 'done');
    ok(ins.length && ins.some((q) => q.st.sec.avg === null) && ins.some((q) => q.st.sec.avg === 120) && ins.every((q) => q.st.sec.left === null || q.st.sec.left % 1 === 0) && dn.length &&
        dn[dn.length - 1].t - dn[0].t >= 4500 && dn[dn.length - 1].t - dn[0].t <= 5000 && dn[0].st.sec.ticket === false && ss[ss.length - 1].st.sec === null,
        '17 sec: in (no average for 5 s and 100 m, then 120; left whole metres), done shown 5 s, then null', J([ins[0] && ins[0].st.sec, dn[0] && dn[0].st.sec]));
}


/* ---------------- 18. the review of 18.12: the fixes ---------------- */

const FRZ = (cc) => (cc === 'FR' ? 'zone' : 'warn');
const inFix = (r, kind) => r.samples.filter((x) => x.cam && x.cam.kind === kind && x.cam.phase === 'in');
const turnArc = (deg, kmh) => ({ arc: Math.abs(deg) * Math.PI / 180 * 12, R: 12, dir: Math.sign(deg), kmh: kmh || 25 });

function checkReviewMatch() {
    // M-1: a zone's approach lost (the heading's line off the circle for 2 fixes), then the car inside: 'in' all the same
    let r = drive2(storeOf([cam(2000, 0, { type: 'zone', len: 300, country: 'FR', maxspeed: 50 })]), path2([line(1560, 50), { turn: -90 }, line(15, 50), { turn: 90 }, line(1500, 50)]), { mode: FRZ });
    ok(/zone-ahead lost zone-in zone-out/.test(names(r)) && inFix(r, 'zone').length >= 50, '18 M-1: a zone circle\'s approach lost (2 fixes off its line), then the car inside: in all the same (only the approach muted)',
        evStr(r) + ' in ' + inFix(r, 'zone').length);
    // M-1 with M-2: a town circle 200 m past a junction's 90 deg turn
    let pth = path2([line(1500, 50), turnArc(-90), line(1500, 50)]);
    let q = onPath(pth, 1500 + 18.85 + 200 + 150);
    r = drive2(storeOf([cam(q.x, q.y, { type: 'zone', len: 300, country: 'FR', maxspeed: 50 })]), pth, { mode: FRZ });
    ok(/zone-in/.test(names(r)) && !/lost/.test(names(r)) && inFix(r, 'zone').length >= 50, '18 M-1: a town zone circle 200 m past a junction\'s 90 deg turn: ahead, in (not lost and muted)', evStr(r));
    // M-2: no curve read from a junction's turn or a curve's end
    const caps = [];
    [[-90, 50], [60, 70], [-45, 90]].forEach((x) => {
        const L = Math.max(300, Math.min(1000, x[1] / 3.6 * 15));
        const p = path2([line(1500, x[1]), turnArc(x[0]), line(L + 50 + 600, x[1])]);
        const c = onPath(p, 1500 + Math.abs(x[0]) * Math.PI / 180 * 12 + L + 50);
        const rr = drive2(storeOf([cam(c.x, c.y, { bearing: Math.round(c.h) % 360 })]), p);
        const a = first(rr, 'acquire');
        const kAfter = rr.samples.filter((sm) => sm.s > 1500 + 40).reduce((m, sm) => Math.max(m, Math.abs(sm.k)), 0);
        caps.push([x[0], x[1], Math.round(L), a ? a.x : null, kAfter]);
    });
    ok(caps.every((x) => x[3] !== null && x[3] >= x[2] - 60 && x[3] <= x[2] && x[4] === 0), '18 M-2: a camera L + 50 m past a junction\'s turn (-90 at 50, 60 at 70, -45 at 90 km/h): captured between L - 60 and L; k 0 after the turn',
        J(caps));
    const ends = [];
    [[300, 50], [500, 90], [1000, 130]].forEach((x) => {
        const L = Math.max(300, Math.min(1000, x[1] / 3.6 * 15));
        const arc = Math.min(Math.PI * x[0] / 2, 1200);
        const p = path2([line(800, x[1]), { arc, R: x[0], dir: 1, kmh: x[1] }, line(L + 600, x[1])]);
        const c = onPath(p, 800 + arc + L);
        const a = first(drive2(storeOf([cam(c.x, c.y, { bearing: Math.round(c.h) % 360 })]), p), 'acquire');
        ends.push([x[0], Math.round(L), a ? a.x : null]);
    });
    // the curve's k is gone within about 60 m of its end (the window's newest third straight): was 173, 234, 362 m
    ok(ends.every((x) => x[2] !== null && x[2] >= x[1] - 75), '18 M-2: a camera L past a curve\'s end (R 300 at 50, R 500 at 90, R 1 000 at 130): captured at L - 75 or more', J(ends));
    // M-3: zones as far as they reach
    r = drive2(storeOf([cam(5000, 0, { type: 'zone', len: 4000, country: 'FR', maxspeed: 130 })]), path2([line(8000, 130)]), { mode: FRZ });
    const za = first(r, 'zone-ahead'), zi = first(r, 'zone-in');
    ok(za && za.x >= 500 && za.x <= 542 && zi && Math.abs(zi.s - 3000) <= 40, '18 M-3: a French circle of R 2 km centred on the road, 130 km/h: ahead from L (542 m) before its edge, in at the edge', evStr(r) + ' in at ' + (zi && zi.s.toFixed(0)));
    r = drive2(storeOf([cam(5000, 1300, { type: 'zone', len: 4000, country: 'FR', maxspeed: 130 })]), path2([line(8000, 130)]), { mode: FRZ });
    ok(/zone-in/.test(names(r)) && inFix(r, 'zone').length >= 50, '18 M-3: the road 1 300 m from that circle\'s centre (3 km of it inside): in', evStr(r));
    r = drive2(storeOf([cam(1000, 0, { type: 'zone', bearing: 90, len: 4000, country: 'FR', maxspeed: 130 })]), path2([line(3000, 110)], 90, 3500, 0), { mode: FRZ });
    const j0 = inFix(r, 'zone')[0];
    ok(j0 && j0.s < 40 && Math.abs(j0.cam.m - 1500) <= 40 && /zone-out/.test(names(r)), '18 M-3: a 4 km stretch zone joined 2 500 m in: in at once, 1 500 m left', evStr(r) + ' ' + J(j0 && j0.cam));
    // M-4: a camera with no direction at any fix rate
    const unk = [];
    [[10, 30], [10, 50], [5, 25], [3, 22]].forEach((x) => {
        const rr = drive2(storeOf([cam(2000, -4)]), path2([line(2600, x[1])]), { navHz: x[0] });
        if (!/acquire/.test(names(rr))) unk.push(x.join(' Hz / ') + ' km/h: ' + evStr(rr));
    });
    ok(!unk.length, '18 M-4: no direction, 4 m right: captured at 10 Hz (30 and 50 km/h), 5 Hz (25), 3 Hz (22)', unk.join(' | '));
    // M-5: a stretch zone on a winding road, by the odometer
    const zoneOn = (segs, len, v) => {
        const p = path2([line(1500, v)].concat(segs.map((g) => Object.assign({ kmh: v }, g)), [line(1500, v)]));
        const c = onPath(p, 1500);
        const rr = drive2(storeOf([cam(c.x, c.y, { type: 'zone', len, bearing: Math.round(c.h) % 360, country: 'FR', maxspeed: 80 })]), p, { mode: FRZ });
        const ins = inFix(rr, 'zone');
        return { last: ins.length ? Math.round(ins[ins.length - 1].s - 1500) : -1, ev: evStr(rr) };
    };
    const zs = zoneOn([{ line: 500 }, { arc: 600, R: 400, dir: 1 }, { line: 400 }, { arc: 600, R: 400, dir: -1 }, { line: 600 }], 2000, 70);
    const zm = zoneOn([{ line: 1000 }, { arc: 1200, R: 1500, dir: -1 }, { line: 1000 }, { arc: 1200, R: 1500, dir: 1 }], 4000, 110);
    const za2 = zoneOn([{ arc: 2600, R: 1000, dir: 1 }], 2000, 90);
    ok(zs.last >= 1950 && zs.last <= 2060 && zm.last >= 3950 && zm.last <= 4060 && za2.last >= 1950 && za2.last <= 2060,
        '18 M-5: a stretch zone through S-bends (R 400, 2 km), a motorway S (R 1 500, 4 km), a steady arc (R 1 000, 2 km): in to its end by the odometer, not further', J([zs.last, zm.last, za2.last]));
    pth = path2([line(2500, 70), turnArc(-90), line(1500, 50)]);
    r = drive2(storeOf([cam(1500, 0, { type: 'zone', bearing: 90, len: 4000, country: 'FR', maxspeed: 80 })]), pth, { mode: FRZ });
    const zo = first(r, 'zone-out');
    ok(zo && zo.s > 2500 && zo.s < 2500 + 19 + 60, '18 M-5: turned off at a junction 1 km into a 4 km stretch zone: out within 60 m of the turn', evStr(r) + ' out at ' + (zo && zo.s.toFixed(0)));
    // M-6: a mobile spot is not shown again past a bend (its road left behind)
    pth = path2([line(2400, 60), { arc: 900, R: 300, dir: -1, kmh: 60 }]);
    r = drive2(storeOf([cam(2300, 0, { type: 'mobile_zone', bearing: 90, len: 1000, maxspeed: 60 })]), pth);
    const mv = r.samples.filter((x) => x.cam && x.cam.kind === 'mobile');
    const lastM = mv.length ? mv[mv.length - 1].s : -1;
    ok(mv.length && lastM <= 2300 + 550 && mv.every((x) => x.s >= 1790), '18 M-6: a mobile spot 100 m before a steady left curve (R 300): shown on its road only, gone within len / 2 + 50 m of it', evStr(r) + ' last at ' + lastM.toFixed(0));
    {
        // M-6 itself (a phantom curve: a junction's turn read as one before M-2, kept as a guard): the arc only ahead of the
        // car (behind it r = cross and the heading as it is), and a mobile spot past the bend we trust is not shown, out on 2 fixes
        const st6 = storeOf([cam(2000, 0, { type: 'mobile_zone', bearing: 90, len: 1000, maxspeed: 60 })]);
        const m6 = new Matcher({ store: st6, mode: () => 'warn', mobileOk: () => true, lht: () => false });
        m6.kNow = 1 / 191;
        const e5 = (x, y) => { const ll = toLL(x, y); return [ll[0] * 1e5, ll[1] * 1e5]; };
        const pb = e5(2300, 0), gb = m6._geo(st6.lat[0], st6.lon[0], pb[0], pb[1], 90, {});
        m6.mob = { row: 0, k: st6.k[0], kind: 'mobile', n: 1, circle: false, phase: 'in', m: null, warn: null, len: 1000, lim: 60, q: 3, dir: true, cc: 'RS', miss: 0, seen: true, unofficial: false };
        const pa = e5(1700, 0);
        m6._mobStep(1000, pa[0], pa[1], 90);
        const seen1 = m6.mob ? m6.mob.seen : null;
        m6._mobStep(1333, pa[0], pa[1], 90);
        ok(gb.along < -290 && gb.bend === 0 && gb.r === gb.cross && gb.hp === 90 && seen1 === false && m6.mob === null,
            '18 M-6: k 1/191 (a phantom curve): a point 300 m behind keeps r = cross and the heading; a mobile spot 300 m ahead past the bend we trust: not shown, out on 2 fixes',
            J([gb.along, gb.bend, gb.r - gb.cross, gb.hp, seen1, !!m6.mob]));
    }
    // M-8: a kind switched off or a country no longer warned of ends what shows at once
    const e8 = toLL(9000, 0);
    let cut = null;
    r = drive2(storeOf([cam(1000, 0, { type: 'average_section', bearing: 90, maxspeed: 130, section: { end_lat: r6(e8[0]), end_lon: r6(e8[1]), len_m: 8000 } })]), path2([line(9500, 120)]),
        { onFix: (t, m, s) => { if (cut === null && s > 3000) { cut = s; m.setOptions({ kinds: { fixed: true, red: true, avg: false, mobile: true } }); } } });
    const after = r.samples.filter((x) => x.s > cut + 1 && x.sec);
    ok(cut !== null && !after.length && !/sec-done|sec-left|sec-noend/.test(names(r)), '18 M-8: «Камеры: участки средней скорости» off 2 km into a section: gone at once (no end counted)', evStr(r) + ' ' + after.length);
    let cut2 = null;
    r = drive2(storeOf([cam(1000, 0, { type: 'zone', bearing: 90, len: 4000, country: 'FI', maxspeed: 80 })]), path2([line(6000, 90)]),
        { onFix: (t, m, s) => { if (cut2 === null && s > 2000) { cut2 = s; m.setOptions({ mode: (c) => (m.store.meta.ccs[c] === 'FI' ? 'off' : 'warn') }); } } });
    ok(cut2 !== null && !r.samples.some((x) => x.s > cut2 + 1 && x.cam), '18 M-8: Finland off (a new index) 1 km into its zone: gone at once', evStr(r));
    // M-9: slow traffic on the main road beside an interchange's plaza (80 m off) is no passage
    const P4 = [[1000, 300], [7000, 80], [13000, 300], [19000, 300]];
    const recs = [];
    const sec = (a, b, corr, brg) => { const e = toLL(b[0], b[1]); recs.push(cam(a[0], a[1], { type: 'average_section', bearing: brg, maxspeed: 130, q: 1, section: { end_lat: r6(e[0]), end_lon: r6(e[1]), len_m: 6000, unofficial: true, corridor: corr, ord: 0 } })); };
    for (let i = 0; i < 3; i++) { sec(P4[i], P4[i + 1], 'T:f', 90); sec(P4[i + 1], P4[i], 'T:b', 270); }
    const main = [line(5200, 135), line(1000, 60), line(2500, 135), line(8000, 140)];
    r = drive2(storeOf(recs), path2([line(1300, 40), { turn: 90 }, line(300, 60), { turn: -90 }].concat(main, [{ turn: -90 }, line(300, 60), { turn: 90 }, line(1000, 40), { stop: 10000 }, line(800, 40)]), 90, 0, 300));
    const d9 = r.ev.filter((e) => e.e === 'sec-done');
    ok(r.ev.filter((e) => e.e === 'sec-in').length === 1 && d9.length === 1 && d9[0].s > 18000,
        '18 M-9: 60 km/h roadworks on the main road past a plaza 80 m off it: no passage there (one ticket, in at plaza 1, out at plaza 4)', evStr(r) + ' done at ' + (d9[0] && d9[0].s.toFixed(0)));
}

/* ---------------- 20. (0.36) cameras only after pairing (the owner's decision; shared/cams.js, its gate) ---------------- */

/** data/cams with the server's pack pk on it (pack.json.gz and its pack.json). */
const flashWith = (pk, extra) => (d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk, extra)); };
/** The flash of a data folder: { gz (the same bytes as pk's), json, refused (its text or null), loading }. */
function flashOf(dataDir, pk) {
    const f = (n) => path.join(dataDir, 'cams', n);
    let gz = null, refused = null;
    try { gz = fs.readFileSync(f('pack.json.gz')); } catch (e) { gz = null; }
    try { refused = fs.readFileSync(f('refused'), 'utf8'); } catch (e) { refused = null; }
    return { gz: !!gz && (!pk || gz.equals(pk.gz)), json: fs.existsSync(f('pack.json')), refused, loading: fs.existsSync(f('.loading')) };
}
/** Cameras seen on a straight 3 km past the camera at 2000 m (pkOn's and baseRS()'s). */
const seenOn = (x) => camsSeen(driveCams(x, path2([line(3000, 50)])));

async function checkPairing(srv) {
    const pkOn = packAns('p', P.encode([cam(2000, 0, { bearing: 90 })], HDR('europe', { serial: 30 })), 30);
    const W = (h) => waitFor(() => !h.cams.loading && !h.cams.serverLoading && !h.cams.saving, 8000);
    // ---- no key: nothing read, nothing shown ----
    for (const nk of [['no server set', NOKEY, 'noserver'], ['set, not paired yet', { state: 'pairing', host: 'rec.example.test', paired: false }, 'pairing']]) {
        let opened = 0;
        const reads = [];
        const fsSpy = Object.assign({}, fs, { openSync: (f, a, b) => { reads.push(path.basename(String(f))); return fs.openSync(f, a, b); },
            createReadStream: (f, o) => { reads.push(path.basename(String(f))); return fs.createReadStream(f, o); } });
        const x = await camsOn(flashWith(pkOn), { up: fakeUp(nk[1]), fs: fsSpy, packOpen: () => { opened++; return { has: () => true, json: () => baseRS() }; } });
        const v = x.cams.view(), n = seenOn(x);
        ok(v.data.src === 'nokey' && v.dl.state === nk[2] && x.cams.store === null && opened === 0 && !reads.some((r) => /^pack\.json/.test(r)) && J(x.pos.wants) === J([false]) &&
            n === 0 && x.cams.matcher.events.length === 0 && x.cams.status().on === false && flashOf(x.dataDir, pkOn).gz && !flashOf(x.dataDir).loading,
            '20 A1 no key (' + nk[0] + '): no base read (neither the flash nor the built-in), the position not wanted, nothing shown on a drive past a camera; the flash as it was',
            J([v.data.src, v.dl.state, opened, reads, x.pos.wants, n]));
        if (nk[2] !== 'pairing') continue;
        // the owner presses «Принять»: the uploader's view says paired: the flash pack loads, the position wanted, warnings
        x.up.set({ paired: true, state: 'idle' });
        await W(x);
        const v2 = x.cams.view(), n2 = seenOn(x);
        ok(v2.data.src === 'server' && v2.data.serial === 30 && J(x.pos.wants) === J([false, true]) && n2 > 0 && x.log.lines.some((l) => /^info cams: paired: the base loads$/.test(l)),
            '20 A2 paired (the uploader\'s view changes): the flash pack loads, the position wanted, the camera warned of; cams: paired', J([v2.data.src, x.pos.wants, n2]));
        // unpaired again (403 pending, «Отключить», «Подключить заново»): out of memory, the flash stays
        x.up.set({ paired: false, state: 'pairing' });
        const v3 = x.cams.view(), n3 = seenOn(x), fl = flashOf(x.dataDir, pkOn);
        ok(v3.data.src === 'nokey' && x.cams.store === null && n3 === 0 && J(x.pos.wants) === J([false, true, false]) && fl.gz && fl.json && fl.refused === null,
            '20 A3 unpaired again: no base in memory, nothing shown, the position not wanted; the flash pack stays (no refusal)', J([v3.data.src, x.pos.wants, n3, fl]));
        // the toll ticket (it holds no row) goes too: re-paired, no old average comes back
        x.cams.matcher.ticket = { cc: 'RS', odo0: 0, t0: 0, fake: true };
        x.up.set({ paired: true, state: 'idle' });
        x.up.set({ paired: false, state: 'pairing' });
        ok(x.cams.matcher.ticket === null, '20 A4 unpaired: the matcher\'s toll ticket dropped too (its average is a warning)', J(x.cams.matcher.ticket));
    }
    // a load still running when the car is unpaired: its base not taken; re-paired meanwhile: one load, not two
    {
        const x = mkCams({ dataDir: tmpDir('inflight') });
        flashWith(pkOn)(path.join(x.cams.dataDir, 'cams'));
        x.cams.start();
        x.up.set({ paired: false, state: 'pairing' });
        await waitFor(() => !x.cams.loading && !x.cams.serverLoading, 8000);
        const a = x.cams.view().data.src, st = x.cams.store;
        x.up.set({ paired: true, state: 'idle' });
        await waitFor(() => !x.cams.loading && !x.cams.serverLoading, 8000);
        const b = x.cams.view().data.src;
        ok(a === 'nokey' && st === null && b === 'server', '20 A5 unpaired while the flash pack loads: not taken when it ends; paired again: it loads', J([a, b]));
        const y = mkCams({ dataDir: tmpDir('inflight2') });
        flashWith(pkOn)(path.join(y.cams.dataDir, 'cams'));
        y.cams.start();
        y.up.set({ paired: false, state: 'pairing' });
        y.up.set({ paired: true, state: 'idle' });
        await waitFor(() => !y.cams.loading && !y.cams.serverLoading, 8000);
        y.up.set({ state: 'sending' });
        await waitFor(() => !y.cams.loading && !y.cams.serverLoading, 8000);
        await sleep(20);
        const loads = y.log.lines.filter((l) => /cams: pack europe #30/.test(l)).length;
        // (a second load beside the first would meet the first's .loading and call the pack crashed)
        const crashed = y.log.lines.filter((l) => /not loaded: the last load did not finish/.test(l)).length;
        ok(y.cams.view().data.src === 'server' && loads === 1 && crashed === 0 && y.cams.view().dl.why === null,
            '20 A6 unpaired and paired again while the flash pack loads: one load (taken, never called crashed), and none more at the uploader\'s next change', J({ loads, crashed, why: y.cams.view().dl.why }));
        // a broken flash pack (its scan fails, then the built-in base): unpaired during the scan: the built-in base is not opened either
        let opened = 0;
        const z = mkCams({ dataDir: tmpDir('inflight3'), packOpen: () => { opened++; return { has: () => true, json: () => baseRS() }; } });
        fs.mkdirSync(path.join(z.cams.dataDir, 'cams'));
        fs.writeFileSync(path.join(z.cams.dataDir, 'cams', 'pack.json.gz'), Buffer.from('not gzip at all'));
        z.cams.start();
        z.up.set({ paired: false, state: 'pairing' });
        await waitFor(() => !z.cams.loading && !z.cams.serverLoading, 8000);
        ok(opened === 0 && z.cams.view().data.src === 'nokey', '20 A7 unpaired while a broken flash pack is scanned: the built-in base not opened after it', 'opened ' + opened);
    }
    // the card «КАМЕРЫ НЕ РАБОТАЮТ» (cams_show.js): never for a car with no key; for a paired car with no base, as before
    {
        const CamsShow = require(path.join(SHARED, 'cams_show.js'));
        const due = (x) => { const sh = new CamsShow({ cams: x.cams, settings: x.settings, log: mkLog(), extras: null, hooks: {} }); sh.trip = { fast: 10 * 60000 }; return sh._faultDue({ on: true, where: 'both' }, x.c.mono); };
        const a = mkCams({ up: fakeUp(NOKEY) }); a.cams.start();
        const b = mkCams({ packOpen: () => ({ has: () => false, json: () => ({}) }) }); b.cams.start();
        b.pos.st = 'ok';
        ok(due(a) === null && due(b) === 'base', '20 A8 the cluster\'s card «КАМЕРЫ НЕ РАБОТАЮТ»: never with no key (nokey, the position not asked); paired and no base: due (base)', J([due(a), due(b)]));
        // no position service at all (main.js gives null when position.js did not start): no key, no fault either
        const c = mkCams({ up: fakeUp(NOKEY), pos: null }); c.cams.start();
        const d = mkCams({ up: fakeUp({ state: 'pairing', host: 'rec.example.test', paired: false }), pos: null }); d.cams.start();
        const e = mkCams({ pos: null, packOpen: () => ({ has: () => true, json: () => baseRS() }) }); e.cams.start();
        await waitFor(() => !e.cams.loading, 8000);
        const pc = c.cams.view().pos.state, pd = d.cams.view().pos.state, pe = e.cams.view().pos.state;
        ok(pc === 'off' && pd === 'off' && due(c) === null && due(d) === null && pe === 'error' && due(e) === 'pos',
            '20 A9 no position service (null): no key (no server, not paired yet): the position off, no card; paired: the position error, the card due (pos)', J([pc, pd, due(c), due(d), pe, due(e)]));
        [a, b, c, d, e].forEach((m) => m.cams.stop());
    }
    // ---- paired: the built-in base until the server's first set ----
    let h = await camsLink(srv, { base: baseRS(), prep: (s) => { s.packs = {}; } });
    await run(h, 1000);
    let v = h.cams.view();
    const base0 = v.data.src, why0 = v.dl.why;
    srv.packs = { europe: pkOn };
    const c0 = h.cams.checkNow();
    await run(h, 1000);
    v = h.cams.view();
    ok(base0 === 'base' && why0 === 'no_set' && c0 === 'ok' && v.data.src === 'server' && v.data.serial === 30, '20 B1 paired, no set on the server yet: the built-in base; the first set replaces it',
        J([base0, why0, c0, v.data.src, v.data.serial]));
    h.up.stop();
    {
        let opened = 0;
        const x = mkCams({ dataDir: h.dir, packOpen: () => { opened++; return { has: () => true, json: () => baseRS() }; } });
        x.cams.start();
        await W(x);
        ok(x.cams.view().data.src === 'server' && opened === 0, '20 B2 the next start, paired: the server\'s set from the flash; the built-in base never opened again', 'opened ' + opened);
    }
    // ---- the server refuses the key: the base out of memory and off the flash, the refusal kept over restarts ----
    const refusedCase = async (label, path0, answer, code) => {
        const hh = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pkOn }; } });
        flashWith(pkOn, { etag: path0 === '/api/v1/cams' ? '"29-0badc0de"' : pkOn.etag })(path.join(hh.dir, 'cams'));
        hh.cams.start();
        await run(hh, 1000);
        const before = hh.cams.view().data.src;
        srv.once(path0, answer);
        hh.cams.checkNow();
        await run(hh, 1000);
        const vv = hh.cams.view(), fl = flashOf(hh.dir), n = seenOn(hh);
        ok(before === 'server' && vv.data.src === 'nokey' && vv.dl.state === 'refused' && vv.dl.canCheck === false && hh.cams.store === null && n === 0 && !fl.gz && !fl.json && fl.refused === 'refused ' + code &&
            hh.log.lines.filter((l) => l === 'warn cams: the server refused the car (' + code + '): its base deleted, no warnings until paired again').length === 1 && hh.pos.wants[hh.pos.wants.length - 1] === false,
            '20 C1 ' + label + ': no base in memory, nothing shown, pack.json.gz and pack.json deleted, data/cams/refused, one log line, dl refused', J([before, vv.data.src, vv.dl, fl, n]));
        return hh;
    };
    h = await refusedCase('the index 401 bad_token (the key revoked or rejected)', '/api/v1/cams/index', (sv, r, res) => answerJ(res, 401, { ok: false, error: 'bad_token', retry: 'later' }), 'bad_token');
    const dir1 = h.dir;
    {
        // the next start: still off (no built-in base either), until a new pairing; that clears it, and pairing loads the built-in base
        let opened = 0;
        const x = mkCams({ dataDir: dir1, packOpen: () => { opened++; return { has: () => true, json: () => baseRS() }; } });
        x.cams.start();
        await W(x);
        const v1 = x.cams.view();
        ok(v1.data.src === 'nokey' && v1.dl.state === 'refused' && opened === 0 && seenOn(x) === 0 && x.log.lines.some((l) => /^info cams: refused: no base, no warnings$/.test(l)),
            '20 C2 the next start after a refusal: no base at all (the built-in not opened), nothing shown, dl refused', J([v1.data.src, v1.dl.state, opened]));
        x.up.set({ paired: false, state: 'pairing' });
        const fl = flashOf(dir1);
        x.up.set({ paired: true, state: 'idle' });
        await W(x);
        ok(fl.refused === null && !x.cams.refused && x.cams.view().data.src === 'base' && opened === 1 && x.log.lines.some((l) => /^info cams: refusal over \(pairing\)$/.test(l)),
            '20 C3 a new pairing («Подключить заново»: set, not paired) ends the refusal (its file gone); paired: the built-in base until the server\'s set', J([fl, x.cams.view().data.src, opened]));
    }
    // the server takes the key again (200): the refusal over, the built-in base, then its set
    await run(h, 31 * 60000);
    v = h.cams.view();
    ok(!h.cams.refused && flashOf(dir1).refused === null && v.data.src === 'server' && v.data.serial === 30 && flashOf(dir1, pkOn).gz && h.log.lines.some((l) => /^info cams: refusal over \(accepted\)$/.test(l)),
        '20 C4 the server answers 200 again (after the uploader\'s pause): the refusal over, its set downloaded and loaded', J([v.data.src, v.dl, flashOf(dir1)]));
    h.up.stop();
    h = await refusedCase('the pack 403 revoked (a code of the server\'s own)', '/api/v1/cams', (sv, r, res) => answerJ(res, 403, { ok: false, error: 'revoked', retry: 'later' }), 'revoked');
    h.up.stop();
    h = await refusedCase('the index 403 wrong_car', '/api/v1/cams/index', (sv, r, res) => answerJ(res, 403, { ok: false, error: 'wrong_car', retry: 'later' }), 'wrong_car');
    h.up.stop();
    // ---- the link's own failures drop nothing ----
    const keepCase = async (label, answer, upState) => {
        const hh = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pkOn }; } });
        flashWith(pkOn)(path.join(hh.dir, 'cams'));
        hh.cams.start();
        await run(hh, 1000);
        srv.once('/api/v1/cams/index', answer);
        hh.cams.checkNow();
        await run(hh, 1000);
        const vv = hh.cams.view(), fl = flashOf(hh.dir, pkOn), us = hh.up.view().state, n = seenOn(hh);
        ok(vv.data.src === 'server' && vv.dl.state !== 'refused' && !hh.cams.refused && fl.gz && fl.json && fl.refused === null && n > 0 && (!upState || us === upState),
            '20 D ' + label + ': nothing dropped (the base in use, the flash as it was, no refusal), still warned', J([vv.data.src, vv.dl, fl, n, us]));
        hh.up.stop();
    };
    await keepCase('a 500', (sv, r, res) => answerJ(res, 500, { ok: false, error: 'oops', retry: 'backoff' }), 'retry');
    await keepCase('no answer (the socket cut)', (sv, r, res) => { r.res.socket.destroy(); }, 'retry');
    await keepCase('a 429', (sv, r, res) => answerJ(res, 429, { ok: false, error: 'slow_down', retry: 'backoff' }, { 'Retry-After': '30' }), 'retry');
    await keepCase('a 401 with no code of the server (a proxy\'s page)', (sv, r, res) => { res.writeHead(401, { 'Content-Type': 'text/html' }); res.end('<html>401</html>'); }, null);
    await keepCase('a 403 with an empty JSON (a proxy)', (sv, r, res) => answerJ(res, 403, {}), null);
    // 403 pending: the uploader's (pair again): no key now, nothing in memory; the flash stays (no refusal)
    {
        const hh = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pkOn }; } });
        flashWith(pkOn)(path.join(hh.dir, 'cams'));
        hh.cams.start();
        await run(hh, 1000);
        srv.once('/api/v1/cams/index', (sv, r, res) => answerJ(res, 403, { ok: false, error: 'pending', retry: 'later' }));
        hh.cams.checkNow();
        await run(hh, 1000);
        const vv = hh.cams.view(), fl = flashOf(hh.dir, pkOn);
        ok(vv.data.src === 'nokey' && vv.dl.state === 'pairing' && !hh.cams.refused && fl.gz && fl.json && fl.refused === null,
            '20 E 403 pending (the uploader pairs again): no key, no base in memory; the flash stays, no refusal', J([vv.data.src, vv.dl.state, fl]));
        hh.up.stop();
    }
    // a pack.json write still running at the refusal: it does not put the file back
    {
        const slow = Object.assign({}, fs, { rename: (a, b, cb) => { if (/pack\.json$/.test(String(b))) setTimeout(() => fs.rename(a, b, cb), 40); else fs.rename(a, b, cb); } });
        const x = await camsOn(flashWith(pkOn), { fs: slow });
        x.cams._saveMeta();
        x.cams._refusedBy('bad_token');
        await sleep(120);
        await waitFor(() => !x.cams.saving, 2000);
        const fl = flashOf(x.dataDir);
        ok(!fl.json && !fl.gz && fl.refused === 'refused bad_token', '20 F a pack.json write still running at the refusal: the file it puts back goes again', J(fl));
    }
}

async function checkReviewService(srv) {
    const pk41 = srvPack(41, 41), pk42 = srvPack(42, 42), pk43 = srvPack(43, 43);
    const enospc = (re) => Object.assign({}, fs, { openSync: (p, f, m) => { if (re.test(path.basename(String(p)))) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return fs.openSync(p, f, m); } });
    // C-1: no .loading on the flash, no server pack loaded (the download and the flash)
    let h = await camsLink(srv, { base: baseRS(), fs: enospc(/loading/), prep: (s) => { s.packs = { europe: pk42 }; } });
    await run(h, 1000);
    let v = h.cams.view();
    ok(v.data.src === 'base' && v.dl.why === 'disk' && v.dl.nextMs >= 23 * HOURS && camsPaths(srv).indexOf(':europe') >= 0 && fs.existsSync(path.join(h.dir, 'cams', 'pack.json.gz')) &&
        !fs.existsSync(path.join(h.dir, 'cams', '.loading')) && !h.log.lines.some((l) => /cams: pack europe #42/.test(l)),
        '18 C-1: a pack downloaded and written, its .loading not (ENOSPC): not loaded, the built-in base stays, why disk, a day\'s wait', J([v.data.src, v.dl, camsPaths(srv)]));
    h.up.stop();
    let x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk41.gz); fs.writeFileSync(path.join(d, 'pack.json'), PJ(pk41)); },
        { fs: Object.assign({}, fs, { openSync: (p, f, m) => { if (/loading/.test(path.basename(String(p)))) throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return fs.openSync(p, f, m); } }) });
    v = x.cams.view();
    ok(v.data.src === 'base' && v.dl.why === 'disk' && !x.log.lines.some((l) => /cams: pack europe #41/.test(l)), '18 C-1: the flash pack at the start, its .loading not written (read-only): not loaded, the built-in base, why disk',
        J([v.data.src, v.dl]));
    // C-2: the breaker by the bytes: pack.json gone, a mark with the gz's SHA-256 (or none): not loaded again
    x = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk41.gz); fs.writeFileSync(path.join(d, '.loading'), '0.33.0 ? ' + pk41.sha); });
    const x2 = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk41.gz); fs.writeFileSync(path.join(d, '.loading'), '0.33.0 ?'); });
    const x3 = await camsOn((d) => { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'pack.json.gz'), pk41.gz); fs.writeFileSync(path.join(d, '.loading'), '0.33.0 ? ' + pk42.sha); });
    ok(x.cams.view().data.src === 'base' && x.cams.view().dl.why === 'crashed' && x2.cams.view().data.src === 'base' && x3.cams.view().data.src === 'server' && !fs.existsSync(path.join(x3.cdir, '.loading')),
        '18 C-2: pack.json gone, .loading of this version with the gz\'s SHA-256 (or without one): not loaded again (crashed); with other bytes\' SHA-256: loaded',
        J([x.cams.view().data.src, x2.cams.view().data.src, x3.cams.view().data.src]));
    // C-2: cut between the two renames (pack.json #41, the gz #42), its load crashed: the same bytes downloaded are not loaded either
    h = await camsLink(srv, { base: baseRS(), start: false, prep: (s) => { s.packs = { europe: pk42 }; } });
    fs.mkdirSync(path.join(h.dir, 'cams'));
    fs.writeFileSync(path.join(h.dir, 'cams', 'pack.json.gz'), pk42.gz); fs.writeFileSync(path.join(h.dir, 'cams', 'pack.json'), PJ(pk41, { checked: Date.UTC(2026, 11, 16) }));
    fs.writeFileSync(path.join(h.dir, 'cams', '.loading'), '0.33.0 41 ' + pk42.sha);
    h.cams.start();
    await run(h, 1000);
    const w1 = h.cams.view(), p1 = camsPaths(srv).slice();
    srv.packs = { europe: pk43 };
    h.cams.checkNow();
    await run(h, 1000);
    const w2 = h.cams.view();
    ok(w1.data.src === 'base' && w1.dl.why === 'crashed' && p1.indexOf(':europe') >= 0 && !h.log.lines.some((l) => /cams: pack europe #42/.test(l)) && w2.data.src === 'server' && w2.data.serial === 43 &&
        !fs.existsSync(path.join(h.dir, 'cams', '.loading')), '18 C-2: the crashed bytes (#42 under pack.json #41) downloaded again: not loaded (crashed); other bytes (#43): loaded, the breaker gone',
        J([w1.data.src, w1.dl.why, p1, w2.data.serial]));
    h.up.stop();
    // O-2: Italy «Только зона» at the server while the pack names it_bz: Italy off in the car (its posts of the day came as zones)
    const itZ = (lic) => {
        const m = mkCams({ base: baseOf([cam(2000, 0, { type: 'zone', bearing: 90, len: 2000, country: 'IT', maxspeed: 50 })], { lic }) });
        m.cams.start();
        m.cams.live = { IT: { mode: 'zone', mobile: true } };
        m.cams._modes();
        const sm = driveCams(m, path2([line(5000, 50)]));
        return { n: sm.filter((y) => y.st.cam).length, note: m.cams.view().data.note, mode: m.cams.view().countries.find((c) => c.cc === 'IT').mode };
    };
    const withBz = itZ([['osm', 'ODbL-1.0', 'syn'], ['it_bz', 'CC0', 'syn']]), noBz = itZ([['osm', 'ODbL-1.0', 'syn']]);
    ok(withBz.n === 0 && withBz.note === 'it_bz_zone' && withBz.mode === 'off' && noBz.n > 0 && noBz.note === null && noBz.mode === 'zone',
        '18 O-2: Italy «Только зона» and it_bz in the pack: Italy off in the car (note it_bz_zone); without it_bz: its zones shown', J([withBz, noBz]));
    // M-8 through the service: «Камеры: участки средней скорости» off mid-section
    const e8 = toLL(9000, 0);
    const m8 = mkCams({ base: baseOf([cam(1000, 0, { type: 'average_section', bearing: 90, maxspeed: 130, section: { end_lat: r6(e8[0]), end_lon: r6(e8[1]), len_m: 8000 } })]) });
    m8.cams.start();
    let off8 = false;
    const s8 = driveCams(m8, path2([line(9500, 120)]), { onFix: (s) => { if (!off8 && s > 3000) { off8 = true; m8.settings.set('camsAvg', false); } } });
    ok(s8.some((y) => y.s < 3000 && y.st.sec) && !s8.some((y) => y.s > 3050 && y.st.sec), '18 M-8: the setting off mid-section through the service: status().sec null at once', String(s8.filter((y) => y.s > 3050 && y.st.sec).length));
}

async function checkReviewPos() {
    // C-3: a retry's native step waits for the car parked (15 s after the press it may have driven off)
    let dd = tmpDir('pos');
    fs.writeFileSync(path.join(dd, '.cams-poswatch'), '0.33.0');
    let parked = false;
    let p = mkPos({ dataDir: dd, parked: () => parked });
    p.pos.want(true);
    await advance(p, 20000);
    const rt = p.pos.retry();
    await advance(p, 40000);
    const held = [p.pos.view().state, p.S.inits[IF.POS] || 0];
    parked = true;
    await advance(p, 3000);
    ok(rt === true && held[0] === 'waiting' && held[1] === 0 && p.S.inits[IF.POS] === 1 && !fs.existsSync(path.join(dd, '.cams-poswatch')),
        '18 C-3: «Проверить снова» on the move: its native step waits (40 s, no init) until the car is parked, then goes', J([rt, held, p.S.inits]));
    p.pos.stop();
    // RT-2 (0.36.0): the first want(true) at the app's start watches at once, parked or not (0.35's start); one that comes
    // later (the server accepted the car mid-drive, camsOn turned on) has its native step wait for the car parked, as a
    // retry's; without a parked hook as before
    parked = false;
    p = mkPos({ parked: () => parked });
    p.pos.want(true);
    await advance(p, 20000);
    const atStart = p.S.inits[IF.POS] || 0;
    p.pos.stop();
    p = mkPos({ parked: () => parked });
    await advance(p, 120000);
    p.pos.want(true);
    await advance(p, 40000);
    const late = [p.pos.view().state, p.S.inits[IF.POS] || 0, p.log.lines.some((l) => /cams pos: asked after the start: the watch waits for the car parked/.test(l))];
    parked = true;
    await advance(p, 3000);
    const lateParked = p.S.inits[IF.POS] || 0;
    p.pos.stop();
    p = mkPos({});
    await advance(p, 120000);
    p.pos.want(true);
    await advance(p, 20000);
    const lateNoHook = p.S.inits[IF.POS] || 0;
    p.pos.stop();
    ok(atStart === 1 && late[0] === 'waiting' && late[1] === 0 && late[2] && lateParked === 1 && lateNoHook === 1,
        '18 RT-2: want(true) at the start, on the move: the watch at once; first asked 2 min later, on the move: waits (40 s, no init) until parked, then goes; no parked hook: at once',
        J([atStart, late, lateParked, lateNoHook]));
    // C-4: a retry that went through over the recorder's breaker: that file no reason to skip at the next start
    dd = tmpDir('pos');
    fs.mkdirSync(path.join(dd, 'rec'));
    fs.writeFileSync(path.join(dd, 'rec', '.newwatch'), '0.33.0');
    p = mkPos({ dataDir: dd });
    p.pos.want(true);
    await advance(p, 20000);
    const s0 = p.pos.view().state;
    p.pos.retry();
    await advance(p, 20000);
    const ok1 = fs.existsSync(path.join(dd, '.cams-posok'));
    p.pos.stop();
    const p2 = mkPos({ dataDir: dd });
    p2.pos.want(true);
    const s2 = p2.pos.view().state;
    await advance(p2, 20000);
    const i2 = p2.S.inits[IF.POS] || 0;
    p2.pos.stop();
    const later = new Date(Date.now() + 60000);
    fs.writeFileSync(path.join(dd, 'rec', '.newwatch'), '0.33.0');
    fs.utimesSync(path.join(dd, 'rec', '.newwatch'), later, later);
    const p3 = mkPos({ dataDir: dd });
    p3.pos.want(true);
    const s3 = p3.pos.view().state;
    p3.pos.stop();
    ok(s0 === 'skipped' && ok1 && s2 === 'waiting' && i2 === 1 && s3 === 'skipped' && fs.existsSync(path.join(dd, 'rec', '.newwatch')),
        '18 C-4: the recorder\'s breaker of this version; «Проверить снова» went through: the next start watches (not skipped), the recorder\'s file left; that file written anew: skipped again',
        J([s0, ok1, s2, i2, s3]));
}

/* ---------------- 19. the route gate (0.36) ---------------- */

/**
 * The distance as the phone shows it: under 100 m by 10 m, under 1 km by 50 m (fine: by 10 m too), then km with a decimal
 * (rnd: round / floor / ceil); yd: yards, then miles.
 */
function shownDist(d, rnd, yd, fine) {
    const f = rnd || Math.round;
    if (yd) { const y = d / 0.9144; if (y < 500) { const st = y < 100 ? 10 : 50; return f(y / st) * st + ' yd'; } return (f(d / 160.9344) / 10).toFixed(1) + ' mi'; }
    if (d < 1000) { const st = d < 100 || fine ? 10 : 50; const v = f(d / st) * st; if (v < 1000) return v + ' m'; }
    return (f(d / 100) / 10).toFixed(1) + ' km';
}
/**
 * Maps on cluster's turn as waze.js keeps it (turnNow), for drive2's route: turns [{ kind, sAt, exit, until, grow }] by the
 * distance driven s (the phone moves on at until, default sAt + 15 m; kind 'none': the none line; grow: past sAt the
 * distance grows back), written once a second from phase (at: then; the distance as the phone shows it then, jitter m
 * added and taken away on alternate writes); extra(turn, d) -> fields added (format 2).
 */
function wocFeed(o) {
    let w = null, next = o.phase || 0, n = 0;
    return (t, s) => {
        if (t < next) return w;
        while (next <= t) next += 1000;
        let x = null;
        for (let i = 0; i < o.turns.length; i++) { const q = o.turns[i]; if (s <= (q.until !== undefined ? q.until : q.sAt + 15)) { x = q; break; } }
        if (!x || x.kind === 'none') w = { turn: 'none', turn_dist: '', turn_exit_deg: 0, turn_age_ms: -1, turn_src: '', at: t };
        else {
            let d = x.grow ? Math.abs(x.sAt - s) : Math.max(0, x.sAt - s);
            if (o.jitter) d = Math.max(0, d + (n % 2 ? o.jitter : -o.jitter));
            w = Object.assign({ turn: x.kind, turn_exit_deg: x.exit || 0, turn_dist: shownDist(d, o.rnd, o.yd, o.fine), turn_src: o.src || 'carplay', turn_age_ms: 10, at: t }, o.extra ? o.extra(x, d) : {});
        }
        n++;
        return w;
    };
}
const R12 = 12;                                  // the corner's radius in the synthetic city
/** A city turn: 900 m east at v1, an arc of mag deg (side +1 right) at v2, then 600 m; sJ where the two roads' lines meet. */
function cityTurn(side, mag, v1, v2, R) {
    const r = R || R12;
    const pth = path2([line(900, v1), { arc: mag * D2R * r, R: r, dir: side, kmh: v2 }, line(600, v1)]);
    return { pth, sJ: 900 + r * Math.tan(mag / 2 * D2R), sOut: 900 + mag * D2R * r, kind: side > 0 ? 'right' : 'left' };
}
/** A roundabout of radius Rr with the exit delta deg from straight on (anticlockwise, as where traffic keeps right; lht: clockwise). */
function ringPath(delta, Rr, v1, lht) {
    const sg = lht ? -1 : 1;
    const th = sg > 0 ? 90 - delta : 90 + delta;
    const segs = [line(800, v1), { arc: 45 * D2R * 15, R: 15, dir: sg, kmh: 25 }];
    if (th > 0) segs.push({ arc: th * D2R * Rr, R: Rr, dir: -sg, kmh: 25 });
    segs.push({ arc: 45 * D2R * 15, R: 15, dir: sg, kmh: 25 }, line(600, v1));
    const pth = path2(segs);
    return { pth, exitEnd: pth.parts[pth.parts.length - 1].s0, out: 800 + 2 * (Rr + 10) };
}
const rdrops = (r) => r.ev.filter((e) => e.e === 'route-drop');
const acqs = (r) => r.ev.filter((e) => e.e === 'acquire');

function checkRouteGate() {
    const v1 = 50;
    // R1: a right turn, a camera 150 m straight on past the junction (on the right edge, facing east)
    const ct = cityTurn(1, 90, v1, 20);
    const st1 = storeOf([cam(ct.sJ + 150, -3, { bearing: 90 })]);
    const feed = (o) => wocFeed(Object.assign({ turns: [{ kind: 'right', sAt: ct.sJ }], phase: 333 }, o || {}));
    const base1 = drive2(st1, ct.pth);
    let r = drive2(st1, ct.pth, { route: feed() });
    ok(acqs(base1).length >= 1 && names(r) === '', '19 R1 a right turn, a camera 150 m straight on past it: never taken (without a route: taken)', evStr(base1) + ' | ' + evStr(r));
    // R2: 60 m past, the shown distance jittering by 10 m either way: taken once, dropped once, never again (sticky)
    const st2 = storeOf([cam(ct.sJ + 60, -3, { bearing: 90 })]);
    r = drive2(st2, ct.pth, { route: feed({ jitter: 10 }) });
    ok(acqs(r).length === 1 && rdrops(r).length === 1 && names(r) === 'acquire route-drop' && r.m.counts.routeDrop === 1 && r.m.counts.lost === 0,
        '19 R2 60 m past, the anchor jittering +-10 m: one acquire, one route-drop (no mute, no lost), no acquire after it', evStr(r));
    // R3: 30 m past (inside the 60 m floor): as without; 45 m past at 30 km/h, the phone in 10 m steps (T within 5 m, tol
    // 38 m: only the floor keeps it): as without too
    const st3 = storeOf([cam(ct.sJ + 30, -3, { bearing: 90 })]);
    const ct30 = cityTurn(1, 90, 30, 15);
    const st3b = storeOf([cam(ct30.sJ + 45, -3, { bearing: 90 })]);
    const b3 = drive2(st3, ct.pth), r3 = drive2(st3, ct.pth, { route: feed() });
    const b3b = drive2(st3b, ct30.pth), r3b = drive2(st3b, ct30.pth, { route: wocFeed({ turns: [{ kind: 'right', sAt: ct30.sJ }], phase: 333, fine: true }) });
    ok(evStr(b3) === evStr(r3) && acqs(b3).length && evStr(b3b) === evStr(r3b) && acqs(b3b).length,
        '19 R3 30 m past at 50 km/h, 45 m past at 30 km/h: the same events as without a route (never gated inside 60 m)', evStr(b3) + ' | ' + evStr(r3) + ' || ' + evStr(b3b) + ' | ' + evStr(r3b));
    // R4: on the new road 100 m after the turn (facing south): taken, not later than without
    const q4 = onPath(ct.pth, ct.sOut + 100, 3);
    const st4 = storeOf([cam(q4.x, q4.y, { bearing: 180 })]);
    const b4 = drive2(st4, ct.pth), r4 = drive2(st4, ct.pth, { route: feed() });
    const a4 = first(r4, 'acquire'), ab4 = first(b4, 'acquire');
    ok(a4 && ab4 && a4.s <= ab4.s && /passed/.test(names(r4)) && !rdrops(r4).length, '19 R4 on the new road 100 m on: taken (no later than without), passed', evStr(b4) + ' | ' + evStr(r4));
    // R5: a missed right turn (the driver goes on; 2 s of none, then a new right 400 m on), a camera 200 m straight on
    const p5 = path2([line(2200, v1)]);
    const st5 = storeOf([cam(1000, -3, { bearing: 90 })]);
    const f5 = wocFeed({ turns: [{ kind: 'right', sAt: 800, until: 840 }, { kind: 'none', until: 870 }, { kind: 'right', sAt: 1270, until: 1300 }], phase: 333 });
    r = drive2(st5, p5, { route: f5 });
    const a5 = first(r, 'acquire');
    const lead5 = a5 ? (r.tOf(1000) - a5.at) / 1000 : 0;
    ok(a5 && lead5 >= 5 && /passed/.test(names(r)) && !rdrops(r).length, '19 R5 a missed turn, the camera 200 m straight on: taken ' + lead5.toFixed(1) + ' s ahead (5 s or more), passed', evStr(r));
    // R6: a roundabout, exit -90 (left): the road straight through, 150 m past the ring: never taken; exit +20 / -20: as without
    const rg = ringPath(-90, 18, v1);
    const st6 = storeOf([cam(rg.out + 150, -3, { bearing: 90 })]);
    const b6 = drive2(st6, rg.pth), r6 = drive2(st6, rg.pth, { route: wocFeed({ turns: [{ kind: 'roundabout', sAt: 800, exit: -90 }], phase: 333 }) });
    const same20 = [20, -20].map((e) => { const g = ringPath(e, 18, v1); const sx = storeOf([cam(g.out + 150, -3, { bearing: 90 })]); return [evStr(drive2(sx, g.pth)), evStr(drive2(sx, g.pth, { route: wocFeed({ turns: [{ kind: 'roundabout', sAt: 800, exit: e }], phase: 333 }) }))]; });
    ok(acqs(b6).length >= 1 && names(r6) === '' && same20.every((x) => x[0] === x[1]), '19 R6 a roundabout\'s exit -90: the straight-through road 150 m on never taken; exits +20 and -20: as without',
        evStr(b6) + ' | ' + evStr(r6) + ' | ' + J(same20));
    // R7: the kinds never gated, on R1's road: as without, event for event
    const kinds7 = ['slight_right', 'slight_left', 'keep_right', 'exit_right', 'uturn', 'uturn_right', 'straight', 'other', 'arrive', 'arrive_right', 'turn_left_soon', 'constructor', '__proto__'];
    const bad7 = kinds7.filter((k) => evStr(drive2(st1, ct.pth, { route: wocFeed({ turns: [{ kind: k, sAt: ct.sJ }], phase: 333 }) })) !== evStr(base1));
    ok(!bad7.length, '19 R7 ' + kinds7.join(', ') + ' on R1\'s road: the same events as without a route', bad7.join(' '));
    // R8: none, 3 s old, no route, turn_age_ms -1, a distance that is no distance: as without
    const r8 = [
        ['none', () => ({ turn: 'none', turn_dist: '', turn_exit_deg: 0, turn_age_ms: -1, turn_src: '', at: 0 })],
        ['3 s old', (t, s) => ({ turn: 'right', turn_dist: shownDist(ct.sJ - s), turn_src: 'carplay', turn_age_ms: 2600, at: t - 400 })],
        ['no route', () => null],
        ['turn_age_ms -1', (t, s) => ({ turn: 'right', turn_dist: shownDist(ct.sJ - s), turn_src: 'carplay', turn_age_ms: -1, at: t })],
        ['"abc"', (t) => ({ turn: 'right', turn_dist: 'abc', turn_src: 'carplay', turn_age_ms: 0, at: t })],
    ].filter((x) => evStr(drive2(st1, ct.pth, { route: x[1] })) !== evStr(base1)).map((x) => x[0]);
    // a value 2.9 s old: measured 2.9 s back (40 m farther at 50 km/h), still fresh: gated
    const fresh8 = drive2(st1, ct.pth, { route: (t, s) => ({ turn: 'right', turn_dist: shownDist(ct.sJ - s + 50 / 3.6 * 2.9), turn_src: 'carplay', turn_age_ms: 2500, at: t - 400 }) });
    ok(!r8.length && names(fresh8) === '', '19 R8 none, 3 s old (2.6 s + the file\'s 0.4), no route, turn_age_ms -1, "abc": as without; 2.9 s old: still gated', r8.join(', ') + ' | ' + evStr(fresh8));
    // R9: the route being recomputed; a roundabout where traffic keeps left (format 2: kind roundabout, side left)
    const v2x = (extra) => (x, d) => Object.assign({ turn_v: 2, turn_kind: x.kind, turn_m: Math.round(d), turn_m_exact: 1, turn_m_age_ms: 0, route_state: 'guiding' }, extra);
    const reroute = drive2(st1, ct.pth, { route: feed({ extra: v2x({ route_state: 'rerouting' }) }) });
    const guiding = drive2(st1, ct.pth, { route: feed({ extra: v2x({}) }) });
    const st9 = storeOf([cam(rg.out + 150, -3, { bearing: 90 })]);
    const lhtRing = drive2(st9, rg.pth, { route: wocFeed({ turns: [{ kind: 'other', sAt: 800 }], phase: 333, extra: (x, d) => ({ turn_v: 2, turn_kind: 'roundabout', turn_angle: -90, turn_side: 'left', turn_m: Math.round(d), turn_m_exact: 1, turn_m_age_ms: 0 }) }) });
    const rhtRing = drive2(st9, rg.pth, { route: wocFeed({ turns: [{ kind: 'roundabout', sAt: 800, exit: 0 }], phase: 333, extra: (x, d) => ({ turn_v: 2, turn_kind: 'roundabout', turn_angle: -90, turn_side: 'right' }) }) });
    ok(evStr(reroute) === evStr(base1) && names(guiding) === '' && evStr(lhtRing) === evStr(b6) && names(rhtRing) === '',
        '19 R9 route_state rerouting: as without (guiding: gated); a roundabout with turn_side left: as without (right, its angle -90 over turn_exit_deg 0: gated)',
        [evStr(reroute), evStr(guiding), evStr(lhtRing), evStr(rhtRing)].join(' | '));
    // R10: Maps on cluster's own metres (format 2, ownM): T where the turn is; 0.36's default: the shown text's 300 m
    const tAt = (opts) => {
        const m = new Matcher({ store: null });
        const ll = toLL(ct.sJ - 287, 0);
        m.speed(50, 5000);
        m.setRoute(Nav.routeOf({ turn: 'right', turn_exit_deg: 0, turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 0, at: 5000, turn_v: 2, turn_kind: 'right', turn_m: 287, turn_m_exact: 1,
            turn_m_age_ms: 0, turn_angle: 90, turn_side: 'right', route_state: 'guiding' }, 5000, opts));
        m.fix({ t: 5000, lat: ll[0], lon: ll[1], hdg: 90, hdgSrc: 'nav' });
        const i = m.rtInfo();
        const T = i.T ? [(i.T[1] - BASE[1]) * MDEG * Math.cos(BASE[0] * D2R), (i.T[0] - BASE[0]) * MDEG] : null;
        return { i, err: T ? Math.hypot(T[0] - ct.sJ, T[1]) : Infinity };
    };
    const own = tAt({ ownM: true }), dflt = tAt();
    const tol300 = 15 + 50 + 50 / 3.6 * 1.5;
    ok(own.i.state === 'ahead' && own.err <= 3 && own.i.exact === true && Math.abs(own.i.tol - tol300) < 0.01 && dflt.err > 10 && dflt.err < 16 && dflt.i.exact === false &&
        Math.abs(dflt.i.tol - tol300) < 0.01, '19 R10 format 2\'s own 287 m with "300 m" (ownM): T ' + own.err.toFixed(1) + ' m from the junction, tol ' + own.i.tol.toFixed(1) +
        ' as for "300 m"; 0.36 (WOC_OWN_M off): the text\'s, T ' + dflt.err.toFixed(1) + ' m on', J([own.i, dflt.i]));
    // R12: every track of 5 and 8 with setRoute(null) before each fix: the same events
    const camN0 = camN;                          // the same camera ids (keys) in both runs
    MUTE = true; TRACE = [];
    try { checkTracks(); checkDeadReckoning(); } finally { MUTE = false; }
    const plain = TRACE;
    camN = camN0;
    MUTE = true; TRACE = []; ROUTE_NULL = true;
    try { checkTracks(); checkDeadReckoning(); } finally { MUTE = false; ROUTE_NULL = false; }
    const nulled = TRACE;
    TRACE = null;
    const diff = plain.map((x, i) => (x !== nulled[i] ? i : -1)).filter((i) => i >= 0);
    ok(plain.length >= 40 && plain.length === nulled.length && !diff.length, '19 R12 the ' + plain.length + ' drives of 5 and 8 with setRoute(null) before each fix: the same events', J(diff.slice(0, 5)));
    checkRouteFamilies();
}

/** The route sim's families on drive2 (seeded): per family { base, route } counts. */
function checkRouteFamilies() {
    const N = 25;
    const U = (r, a, b) => a + (b - a) * r();
    const pick = (r, a) => a[Math.floor(r() * a.length)];
    const fams = {};
    const nearPath = (pth, x, y) => { let d = Infinity; for (let s0 = 0; s0 <= pth.len; s0 += 2) { const e = onPath(pth, Math.min(s0, pth.len - 0.01)); d = Math.min(d, Math.hypot(e.x - x, e.y - y)); } return d; };
    const scen = (fam, i) => {
        let seed = 2166136261;
        for (const ch of fam + '#' + i) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
        const r = rng(seed);
        const lht = /lht/.test(fam), cc = lht ? 'GB' : 'RS', sd = lht ? -1 : 1;
        const dir = r() < 0.5;
        const sc = { r, cams: [], route: null, lht };
        const add = (pth, sX, label, sCam, brgH) => {
            const q = onPath(pth, sX, sd * U(r, 0, 5));
            const rec = cam(q.x, q.y, { country: cc, bearing: dir ? Math.round(((brgH === undefined ? q.h : brgH) % 360 + 360) % 360) : null });
            sc.cams.push({ rec, label: label === 'false' && nearPath(sc.pth, q.x, q.y) < 25 ? 'ambig' : label, sCam });
        };
        const feedOf = (turns, yd) => wocFeed({ turns, phase: 100 * Math.floor(U(r, 0, 10)), rnd: pick(r, [Math.round, Math.floor, Math.ceil]), src: pick(r, ['carplay', 'bmw']), yd });
        if (/^F1|^F2|^F9/.test(fam)) {
            const side = r() < 0.5 ? 1 : -1, mag = U(r, 60, 115), v1 = U(r, 40, 60);
            const ct = cityTurn(side, mag, v1, U(r, 15, 25), U(r, 9, 15));
            sc.pth = ct.pth;
            const other = path2([line(2100, v1)]);
            sc.route = feedOf([{ kind: mag > 135 ? 'sharp_' + ct.kind : ct.kind, sAt: ct.sJ }], lht);
            if (/F1a/.test(fam)) add(other, ct.sJ + U(r, 15, 450), 'false');
            if (/F1b/.test(fam)) { const u = U(r, 20, 300); add(ct.pth, 900 - u, 'true', 900 - u); }
            if (/F2a/.test(fam)) { const u = ct.sOut + U(r, 10, 300); add(ct.pth, u, 'true', u); }
            if (/F2b/.test(fam)) {
                // the next crossing street 80-160 m on, a camera on it on the turn's side, facing as the new road
                const b = onPath(other, ct.sJ + U(r, 80, 160), 0), c = U(r, 20, 200), hN = (90 + side * mag + 360) % 360;
                const x = b.x + c * Math.sin(hN * D2R) + 4 * Math.cos(hN * D2R), y = b.y + c * Math.cos(hN * D2R) - 4 * Math.sin(hN * D2R);
                sc.cams.push({ rec: cam(x, y, { country: cc, bearing: dir ? Math.round(hN) : null }), label: nearPath(sc.pth, x, y) < 25 ? 'ambig' : 'false' });
            }
        } else if (/^F3/.test(fam)) {
            const v = U(r, 110, 130), R1 = U(r, 800, 1500), R2 = U(r, 150, 250);
            sc.pth = path2([line(2500, v), { arc: 150, R: R1, dir: 1, kmh: U(r, 90, 110) }, { arc: 70 * D2R * R2, R: R2, dir: 1, kmh: 70 }, line(600, 60)]);
            sc.route = feedOf([{ kind: r() < 0.6 ? 'exit_right' : 'keep_right', sAt: 2500 }]);
            add(path2([line(4000, v)]), 2500 + U(r, 60, 900), 'false');
        } else if (/^F4/.test(fam)) {
            const delta = /F4c/.test(fam) ? 0 : pick(r, [90, -90, -180, 60, -45]), Rr = U(r, 12, 30), v1 = U(r, 40, 55);
            const g = ringPath(delta, Rr, v1);
            sc.pth = g.pth;
            sc.route = feedOf([{ kind: 'roundabout', sAt: 800, exit: delta === -180 ? 180 : Math.round(delta + U(r, -10, 10)) }]);
            if (/F4a/.test(fam)) add(path2([line(2000, v1)]), g.out + U(r, 20, 300), 'false');
            else { const u = g.exitEnd + U(r, 10, 280); add(g.pth, u, 'true', u); }
        } else if (/^F5/.test(fam)) {
            sc.pth = path2([line(2200, U(r, 40, 60))]);
            const k = pick(r, ['right', 'left', 'sharp_left']), ahead = U(r, 150, 400), style = pick(r, ['none', 'grow', 'stuck']);
            const turns = style === 'grow' ? [{ kind: k, sAt: 800, until: 860, grow: true }] : style === 'stuck' ? [{ kind: k, sAt: 800, until: 800 }, { kind: k, sAt: 860, until: 860 }] : [{ kind: k, sAt: 800, until: 840 }, { kind: 'none', until: 870 }];
            turns.push({ kind: pick(r, ['right', 'left']), sAt: 870 + ahead, until: 900 + ahead }, { kind: 'none', until: 99999 });
            sc.route = feedOf(turns);
            const u = 800 + U(r, 20, 500);
            add(sc.pth, u, 'true', u);
        } else if (/^F7/.test(fam)) {
            const v = U(r, 100, 130), R = U(r, 1200, 2500);
            sc.pth = path2([line(2500, v), { arc: 300, R, dir: 1, kmh: v }, line(1200, v)]);
            sc.route = feedOf([{ kind: 'keep_right', sAt: 2500 }]);
            const u = 2500 + U(r, 100, 900);
            if (/F7a/.test(fam)) add(path2([line(2500, v), { arc: 300, R, dir: -1, kmh: v }, line(1200, v)]), u, 'false');
            else add(sc.pth, u, 'true', u);
        } else {
            sc.pth = path2([line(1800, U(r, 40, 60))]);
            sc.route = feedOf([{ kind: pick(r, ['arrive', 'straight', 'other', 'arrive_right']), sAt: 800 }]);
            const u = 800 + U(r, -200, 400);
            add(sc.pth, u, 'true', u);
        }
        return sc;
    };
    ['F1a', 'F1b', 'F2a', 'F2b', 'F3a', 'F4a', 'F4b', 'F4c', 'F5', 'F7a', 'F7b', 'F9lhtF1a', 'F10'].forEach((fam) => {
        const a = { base: { fp: 0, ok: 0, late: 0, miss: 0 }, route: { fp: 0, ok: 0, late: 0, miss: 0 }, nFalse: 0, nTrue: 0, differ: 0, flicker: 0, drops: 0 };
        for (let i = 0; i < N; i++) {
            const sc = scen(fam, i);
            const st = storeOf(sc.cams.map((c) => c.rec));
            const lht = sc.lht ? () => true : undefined;
            const runs = { base: drive2(st, sc.pth, { lht }), route: drive2(st, sc.pth, { lht, route: sc.route }) };
            if (evStr(runs.base) !== evStr(runs.route)) a.differ++;
            const keys = {};
            rdrops(runs.route).forEach((e) => { keys[e.k] = (keys[e.k] || 0) + 1; a.drops++; });
            if (Object.keys(keys).some((k) => keys[k] > 1)) a.flicker++;
            sc.cams.forEach((c) => {
                const k = P.key31(c.rec.id);
                if (c.label === 'false') a.nFalse++;
                if (c.label === 'true') a.nTrue++;
                ['base', 'route'].forEach((v) => {
                    const run = runs[v], ac = run.ev.filter((e) => e.k === k && e.e === 'acquire');
                    if (c.label === 'false' && ac.length) a[v].fp++;
                    if (c.label === 'true') {
                        const x = ac.find((e) => e.s < c.sCam - 1);
                        if (!x) a[v].miss++; else { a[v].ok++; if ((run.tOf(c.sCam) - x.at) / 1000 < 5) a[v].late++; }
                    }
                });
            });
        }
        fams[fam] = a;
    });
    const f = fams;
    const line19 = (k) => k + ' ' + J(f[k]);
    // the sim's rate over these n drives, with two standard deviations of a count that rare (25 drives are few)
    const allow = (n, rate) => Math.ceil(n * rate + 2 * Math.sqrt(n * rate));
    const cap = (k, rate) => f[k].route.fp <= allow(f[k].nFalse, rate) && f[k].route.fp < f[k].base.fp;
    ok(cap('F1a', 73 / 493) && cap('F2b', 18 / 500) && cap('F4a', 31 / 500) && cap('F9lhtF1a', 77 / 496) && ['F1a', 'F2b', 'F4a', 'F9lhtF1a'].every((k) => f[k].nFalse >= 20),
        '19 families, false: F1a ' + f.F1a.base.fp + ' -> ' + f.F1a.route.fp + '/' + f.F1a.nFalse + ', F2b ' + f.F2b.base.fp + ' -> ' + f.F2b.route.fp + '/' + f.F2b.nFalse + ', F4a ' + f.F4a.base.fp + ' -> ' +
        f.F4a.route.fp + '/' + f.F4a.nFalse + ', F9 ' + f.F9lhtF1a.base.fp + ' -> ' + f.F9lhtF1a.route.fp + '/' + f.F9lhtF1a.nFalse + ' (within the sim\'s 73/493, 18/500, 31/500, 77/496)',
        ['F1a', 'F2b', 'F4a', 'F9lhtF1a'].map(line19).join(' | '));
    const same = ['F1b', 'F3a', 'F4c', 'F7a', 'F7b', 'F10'];
    ok(same.every((k) => f[k].differ === 0) && f.F1b.route.ok === N && f.F4c.route.ok === N && f.F7b.route.ok === N && f.F1b.route.late === 0 && f.F4c.route.late === 0 && f.F7b.route.late === 0,
        '19 families, not gated or before the turn: ' + same.join(', ') + ': event for event as without a route; F1b, F4c, F7b all taken, none late', same.map(line19).join(' | '));
    ok(['F2a', 'F4b'].every((k) => f[k].route.ok === f[k].nTrue && f[k].route.late <= f[k].base.late + 1) && f.F5.route.miss === 0 && f.F5.route.late <= allow(f.F5.nTrue, 16 / 500),
        '19 families, the camera on the way taken: F2a late ' + f.F2a.base.late + ' -> ' + f.F2a.route.late + ', F4b ' + f.F4b.base.late + ' -> ' + f.F4b.route.late + ' (all taken, at most 1 more); F5 missed turn: miss ' +
        f.F5.route.miss + ', late ' + f.F5.route.late + ' (the sim\'s 16/500)', ['F2a', 'F4b', 'F5'].map(line19).join(' | '));
    const fl = Object.keys(f).filter((k) => f[k].flicker);
    ok(!fl.length, '19 families: a camera route-dropped at most once a drive (' + Object.keys(f).reduce((n, k) => n + f[k].drops, 0) + ' route-drops in all)', fl.map(line19).join(' | '));
}

/** R11: cams.js gives the matcher the route of its route hook by its own clock; a throwing hook; counts.routeDrop. */
function checkRouteCams() {
    const ct = cityTurn(1, 90, 50, 20);
    // the hook as main.js's: waze.js turnNow() of the cluster's engine, its file written once a second (at: Cams' wall
    // clock); the distance from the fix before (driveCams hands no s to the hook)
    const runS = (recs, o) => {
        const opt = o || {};
        let w = null, next = 0, n = 0, sNow = 0, x = null;
        const hook = () => {
            if (x.c.mono >= next) {
                next = x.c.mono + 1000;
                n++;
                w = { turn: 'right', turn_exit_deg: 0, turn_dist: shownDist(Math.max(0, ct.sJ - sNow + (opt.jitter ? (n % 2 ? 10 : -10) : 0))), turn_src: 'carplay', turn_age_ms: 10, at: x.c.now() };
            }
            if (opt.throws) throw new Error('waze gone');
            return w;
        };
        x = mkCams({ base: baseOf(recs), route: opt.none ? undefined : hook });
        x.cams.start();
        const sm = driveCams(x, ct.pth, { onFix: (s) => { sNow = s; } });
        return { x, sm, n: camsSeen(sm), ev: x.cams.matcher.events.map((e) => e.e).join(' ') };
    };
    const recs1 = [cam(ct.sJ + 150, -3, { bearing: 90 })];
    const none = runS(recs1, { none: true });
    const gated = runS(recs1);
    ok(none.n > 0 && gated.n === 0 && gated.ev === '', '19 R11 Cams with the route hook: the camera 150 m straight on past the turn never shown (by Cams\' own clock: Date.now() is a day later; without the hook: shown)',
        none.ev + ' | ' + gated.ev);
    const thr = runS(recs1, { throws: true });
    const logs = thr.x.log.lines.filter((l) => /route/.test(l));
    ok(thr.ev === none.ev && thr.n === none.n && logs.length === 1 && /^warn cams: route: waze gone$/.test(logs[0]), '19 R11 a throwing route hook: as without a route, one log line', thr.ev + ' ' + J(logs));
    // main.js: the cluster engine's waze.js turnNow() to the cameras (route) and to the recorder's turn columns
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const hookSrc = 'const h = engines[0] && engines[0].hud; return h && h.waze ? h.waze.turnNow() : null;';
    const camsAt = src.indexOf('cams = new Cams('), recAt = src.indexOf('recorder.setTurnSource(');
    ok(camsAt > 0 && src.indexOf('route: () => { ' + hookSrc + ' }', camsAt) > camsAt && src.indexOf('route: () => { ' + hookSrc + ' }', camsAt) < src.indexOf('});', camsAt) + 3 &&
        recAt > 0 && src.indexOf(hookSrc, recAt) > recAt && src.indexOf(hookSrc, recAt) < recAt + 200, '19 R11 main.js: Cams gets route() and the recorder setTurnSource(), both the cluster engine\'s waze.js turnNow() (guarded)');
    const drop = runS([cam(ct.sJ + 60, -3, { bearing: 90 })], { jitter: true });
    const v = drop.x.cams.view();
    ok(v.counts.routeDrop >= 1 && /route-drop/.test(drop.ev) && drop.x.cams.matcher.counts.routeDrop === v.counts.routeDrop, '19 R11 a route-drop through Cams: view().counts.routeDrop ' + v.counts.routeDrop, drop.ev + ' ' + J(v.counts));
}

/* ---------------- main ---------------- */

async function main() {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cams_car_check-'));
    let srv = null;
    const t0 = Date.now();
    try {
        checkStatic();
        checkCountries();
        await checkScanner();
        await checkBand();
        checkTracks();
        checkReplays();
        await checkBaseLoad();
        checkZones();
        checkDeadReckoning();
        checkCountryRules();
        checkReviewMatch();
        checkRouteGate();
        checkRouteCams();
        PKI = testPki.make({ host: HOST });
        if (!PKI) ok(false, '10 the certificates (tools/lib/test_pki.js): ' + testPki.why + ' (TEST_PKI_DIR=DIR made by node tools/lib/test_pki.js --out DIR)');
        else {
            srv = await makeServer();
            if (process.env.ONLY !== 'pos') { await checkDownload(srv);
            await checkSwap(srv);
            await checkFiles(srv);
            await checkReviewService(srv);
            await checkPairing(srv); }
        }
        await checkPosition();
        await checkReviewPos();
        checkService();
        await checkTimeMemory();
        checkPrivacyStatus();
        await sleep(50);
        ok(!problems.length, 'no uncaught exception, unhandled rejection or throwing timer', problems.slice(0, 3).join(' | '));
    } finally {
        if (srv) await srv.close();
        if (PKI) testPki.cleanup(PKI);
        rmrf(TMP);
    }
    console.log('\n' + passed + ' ok, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, ' + process.version + ')');
    process.exit(failed ? 1 : 0);
}

if (process.argv.indexOf('--child-mem') >= 0) childMem();
else main().catch((e) => { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); });
