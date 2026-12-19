'use strict';
/**
 * replay_check.js - checks the trips' replay on the owner's server (server/replay/, server/CAMS.md «Replay»; Receiver
 * 0.33 S2a + S2): synthetic drives around 10.0 N 10.0 E written as the car's segments, a synthetic pack, in temporary
 * data folders. No real trip, no bought row, no network.
 *
 *   node tools/replay_check.js [--verbose]
 *
 * One line per check ("ok" with --verbose, "FAIL", "skip", "info"), exit 1 on any failure, an uncaught exception, an
 * unhandled rejection or the 120 s watchdog.
 *   1. The turn columns (route.js turnOf): found by the header's names in any order, with or without the car's
 *      rec_format knowing them; '' -> no data, 'none' -> null, every field of r; yaw and indicator.
 *   2. The fixes: the replay's chosen fixes = shared/position.js fed the raw notifications of the same drive (nav, gnss
 *      with its quality, the heading of nav and of the course, the fix kinds).
 *   3. base = the same fixes and speeds through shared/cams_match.js directly, with cams.js's 200 ms tick while busy:
 *      every event the same (a pass by dead reckoning in a tunnel needs the tick, an acquire the speed).
 *   4. The truth: true, false (lost after a turn), late (a camera just after the turn), a miss (too slow to warn), the
 *      ended reasons, a section's start, a camera facing the other way and a toll ticket's section (never passed);
 *      cameras of a country off or of zones only (no miss), both ways against the bearing (true), a spot passed again
 *      within 60 s (one pass); hours and km of the main drive against its time and length.
 *   5. The heading's noise (a known offset of 3 deg); tunnels with and without nav fixes inside, too short, too slow,
 *      one the drive ends in (the gap since the last nav fix runs to its end).
 *   6. The turn samples (by, exact, steps, states) and by_turn at the acquire (a route 3 s old there: none|).
 *   7. c1: without setRoute / routeOf exit 2 'no_route_gate'; with a stand-in gate, setRoute before every fix with the
 *      recorded route aged to the fix, null without one; t_err from rtInfo's T against the track's half-turn point.
 *   8. Parity (once shared/cams_match.js has setRoute and shared/nav.js routeOf): live shared/cams.js on a virtual clock,
 *      paired through a stand-in uploader (0.36 loads a base only then), with a stand-in woc (its route hook)
 *      -> rec_signals.js turnTick's columns -> replayed c1: every acquire and end
 *      the same at the same time, a route-drop among them (a camera 67 m straight on past the corner); a route handed
 *      2.5 s old (3 s at the fixes) gates nothing live and nothing in the replay.
 *   9. The command line: arguments and exit codes, the set it picks, --since / --until / --car, stdout one JSON line.
 *  10. Privacy: the output has only the keys of the schema, no number with 4 or more decimals, no id, time or
 *      coordinate; stderr counts only; the data folder byte for byte as before; under node:24-alpine when docker has
 *      it (never pulled).
 * Node 20 or later (the server runs it on Node 24).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const cp = require('child_process');

const VERBOSE = process.argv.indexOf('--verbose') >= 0;
let failed = 0, passed = 0, skipped = 0;
function ok(cond, name, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + name); } else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + String(detail).slice(0, 600) : '')); }
    return !!cond;
}
const info = (s) => console.log('info ' + s);
const skip = (s) => { skipped++; console.log('skip ' + s); };
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

const ROOT = path.resolve(__dirname, '..');
const SH = (f) => path.join(ROOT, 'shared', f);
const F = require(SH('rec_format.js'));
const P = require(SH('cams_pack.js'));
const STORE = require(SH('cams_store.js'));
const MATCH = require(SH('cams_match.js'));
const POS = require(SH('position.js'));
const RS = require(SH('rec_signals.js'));
const CCS = require(SH('cams_countries.js'));
const NAV = require(SH('nav.js'));
const G = require(path.join(ROOT, 'server', 'cams', 'geo.js'));
const RT = require(path.join(ROOT, 'server', 'replay', 'route.js'));
const Replay = require(path.join(ROOT, 'server', 'replay', 'replay.js'));
const MAIN = require(path.join(ROOT, 'server', 'replay', 'main.js'));
const MAIN_JS = path.join(ROOT, 'server', 'replay', 'main.js');

const J = (x) => JSON.stringify(x);
const TMP = [];
function tmpDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-check-')); TMP.push(d); return d; }
const RAD = Math.PI / 180;

/* ======================= the synthetic world ======================= */

const O = [10.0, 10.0];
/** n metres north and e metres east of the synthetic origin. */
const pt = (n, e) => { const p = G.dest(O[0], O[1], 0, n); const q = G.dest(p[0], p[1], 90, e); return [q[0], q[1]]; };

/** A road: legs { go: m } straight on, { turn: deg (+ right), r: m } an arc; -> { at(s) -> { lat, lon, h }, len }. */
function road(start, h0, legs) {
    const pts = [{ lat: start[0], lon: start[1], h: h0, s: 0 }];
    let cur = start, h = h0, s = 0;
    const step = (d, hh) => { const q = G.dest(cur[0], cur[1], hh, d); cur = [q[0], q[1]]; s += d; };
    legs.forEach((L) => {
        if (L.go) { const n = Math.max(1, Math.ceil(L.go / 5)); for (let i = 0; i < n; i++) { step(L.go / n, h); pts.push({ lat: cur[0], lon: cur[1], h, s }); } }
        if (L.turn) {
            const len = Math.abs(L.turn) * RAD * L.r, n = Math.max(2, Math.ceil(len / 1));
            for (let i = 0; i < n; i++) { const dh = L.turn / n; step(len / n, h + dh / 2); h = (h + dh + 360) % 360; pts.push({ lat: cur[0], lon: cur[1], h, s }); }
        }
    });
    const at = (x) => {
        if (x <= 0) return { lat: pts[0].lat, lon: pts[0].lon, h: pts[0].h };
        let lo = 0, hi = pts.length - 1;
        if (x >= pts[hi].s) return { lat: pts[hi].lat, lon: pts[hi].lon, h: pts[hi].h };
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].s <= x) lo = m; else hi = m; }
        const a = pts[lo], b = pts[hi], f = (x - a.s) / (b.s - a.s);
        return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, h: b.h };
    };
    return { at, len: s };
}

/** The recorder's 15 turn and motion columns as format 1 will have them (shared/rec_format.js once the car has them). */
const C2 = {
    turn: { type: 'text' }, turn_dist: { type: 'text' }, turn_m: { type: 'num', dec: 0 }, turn_m_exact: { type: 'int', dec: 0 }, turn_step_m: { type: 'num', dec: 1 },
    turn_age_ms: { type: 'int', dec: 0 }, turn_exit_deg: { type: 'int', dec: 0 }, turn_angle: { type: 'int', dec: 0 }, turn_side: { type: 'text' },
    route_state: { type: 'text' }, turn_src: { type: 'text' }, turn2: { type: 'text' }, turn2_gap_m: { type: 'num', dec: 0 }, yaw_dps: { type: 'num', dec: 2 },
    indicator: { type: 'text' },
};
const colDef = (k) => F.BY_KEY[k] || C2[k];
const HEADER = F.KEYS.concat(RT.COLS.filter((k) => F.KEYS.indexOf(k) < 0));

/**
 * One drive, tick by tick (100 ms, as the recorder's rows): -> { ticks: [{ t, ups: [[kind, decoded, raw]] }], len }.
 * o: { road, kmh (number or (s) -> km/h), t0, tunnels: [{ s0, s1, nav }], hdgOff, turn: (t, s) -> cells | null | undefined,
 *      noNavHeading, gnss: false to leave GPSData out, maxS }
 * The kinds in the order the replay takes a row's values: spd, turn, ext, gnss, nav.
 */
function simulate(o) {
    const R = o.road, t0 = o.t0 || 5000;
    const kmhOf = typeof o.kmh === 'function' ? o.kmh : () => o.kmh;
    const end = Math.min(R.len, o.maxS || Infinity);
    const ticks = [];
    let s = 0, t = t0;
    const tun = (x) => (o.tunnels || []).find((u) => x >= u.s0 && x < u.s1) || null;
    while (s < end) {
        const kmh = kmhOf(s);
        const ups = [];
        const k = t - t0;
        if (k % 200 === 0) { const v = Math.round(kmh * 10) / 10; ups.push(['spd', { speed_kmh: v }, { speedVehicleCentreOfGravity: Math.round(v * 64) }]); }
        if (o.turn) { const c = o.turn(t, s); if (c !== undefined) ups.push(['turn', c]); }
        const u = tun(s);
        const p = R.at(s);
        if (o.gnss !== false && k % 1000 === 500) {
            const q = u ? 0 : 256;
            ups.push(['ext', { gps_fix: u ? 0 : 3, gps_dr: 0 }, { statusQualityPositionGPSCAN: q, statusHeadingGPSCAN: 0, speedGPSCAN: 0, statusHeightGPSCAN: 0 }]);
            if (!u) {
                const la = Math.round(p.lat * 3600000), lo = Math.round(p.lon * 3600000);
                ups.push(['gnss', { gnss_lat: la / 3600000, gnss_lon: lo / 3600000 }, { statusGPSLatitudeCAN: la + 2147483648, statusGPSLongitudeCAN: lo + 2147483648 }]);
            }
        }
        if (k % 1000 === 0 && !(u && !u.nav)) {
            const hd = o.noNavHeading ? null : Math.round((((p.h + (o.hdgOff || 0)) % 360) + 360) % 360 * 10) / 10;
            const st = u ? (u.map || 'DR') : 'MATCHED';
            const la = Math.round(p.lat * 1e6) / 1e6, lo = Math.round(p.lon * 1e6) / 1e6;
            ups.push(['nav', { lat: la, lon: lo, heading_deg: hd, map_status: st, alt_m: 100 },
                { latitude: la, longitude: lo, coordinatesValid: true, heading: hd === null ? undefined : hd, height: 100, heightValid: true, status: st }]);
        }
        ticks.push({ t, ups });
        s += kmh / 3.6 * 0.1;
        t += 100;
    }
    return { ticks, len: end };
}

const KEYS_OF = { spd: ['speed_kmh'], ext: ['gps_fix', 'gps_dr'], gnss: ['gnss_lat', 'gnss_lon'], nav: ['lat', 'lon', 'heading_deg', 'map_status', 'alt_m'] };

/** Ticks -> the segments' texts (rows split every `per` ticks), as the recorder writes them; header: the data columns. */
function segments(sim, o) {
    const header = (o && o.header) || HEADER;
    const per = (o && o.per) || 1e9;
    const meta0 = Object.assign({ v: 1, car: 'car-0a0a0a', trip: '20261201-080000-abcd', final: false, why: 'time', app: '0.36.0', node: 'v8.16.2', boot: 'b0',
        clock: 'ok', off_ms: 1796112000000 - 5000, tz_min: 60, lost: 0, upd: {}, runs: [] }, (o && o.meta) || {});
    const cells = header.map(() => '');
    const pos = {};
    header.forEach((k, i) => { pos[k] = i; });
    const out = [];
    let lines = [], seq = 0, first = null;
    const flush = (last) => {
        if (!lines.length) return;
        const meta = Object.assign({}, meta0, { seq, n: seq, final: !!last, mono0: first, mono1: Number(lines[lines.length - 1].split(',')[1]), rows: lines.length, cols: header.length + 3 });
        out.push(zlib.gzipSync(F.segmentText(meta, header, lines)));
        lines = []; seq++; first = null;
    };
    sim.ticks.forEach((tk, n) => {
        const flags = header.map(() => 0);
        tk.ups.forEach((u) => {
            const vals = u[0] === 'turn' ? (u[1] === null ? Object.assign({}, ...RT.TURN_COLS.map((k) => ({ [k]: null }))) : u[1]) : u[1];
            const keys = u[0] === 'turn' ? Object.keys(vals) : KEYS_OF[u[0]];
            keys.forEach((k) => {
                if (!(k in pos)) return;
                const v = vals[k];
                cells[pos[k]] = v === null || v === undefined ? '' : F.cell(colDef(k), v);
                flags[pos[k]] = 1;
            });
        });
        if (first === null) first = tk.t;
        lines.push(F.rowLine(meta0.off_ms + tk.t, tk.t, F.freshHex(flags, header.length), cells));
        if (lines.length >= per) flush(n === sim.ticks.length - 1);
    });
    flush(true);
    return out;
}

/** The synthetic pack's rows: { id, lat, lon, type, maxspeed, bearing, bidir, section } (country RS). */
function packOf(rows, extraCc) {
    const recs = rows.map((r) => Object.assign({ country: 'RS', confidence: 0.8, maxspeed: 50, bidir: false, len: 0 }, r));
    const cc = Object.assign({ RS: ['warn', 0] }, extraCc || {});
    return P.encode(recs, { set: 'europe', serial: 7, built: '2026-12-19T00:00:00.000Z', attr: 'syn', lic: [['osm', 'ODbL-1.0', 'syn']], cc });
}
const storeOf = (obj) => STORE.fromObject(JSON.parse(J(obj))).store;

/** A data folder: packs (europe, balkans) and the trips { car, trip, segs: [gz] }. */
function dataDir(packObj, trips, o) {
    const d = tmpDir();
    const pk = path.join(d, 'cams', 'out', 'packs');
    fs.mkdirSync(pk, { recursive: true });
    const sets = {};
    ((o && o.sets) || ['europe', 'balkans']).forEach((set, i) => {
        const obj = Object.assign({}, packObj, { set, serial: packObj.serial + i });
        const gz = zlib.gzipSync(J(obj));
        const file = set + '-' + obj.serial + '.json.gz';
        fs.writeFileSync(path.join(pk, file), gz, { mode: 0o600 });
        sets[set] = { serial: obj.serial, sha256: crypto.createHash('sha256').update(gz).digest('hex'), file, bytes: gz.length, count: obj.n, built: obj.built, etag: '"' + obj.serial + '-00000000"', content: 'x' };
    });
    fs.writeFileSync(path.join(pk, 'current.json'), J({ serial: 9, sets }), { mode: 0o600 });
    trips.forEach((tr) => {
        const sd = path.join(d, 'cars', tr.car, 'trips', tr.trip, 'seg');
        fs.mkdirSync(sd, { recursive: true });
        tr.segs.forEach((gz, i) => fs.writeFileSync(path.join(sd, String(i).padStart(6, '0') + '.csv.gz'), gz, { mode: 0o600 }));
        if (tr.variant) fs.writeFileSync(path.join(sd, '000000~0123abcd.csv.gz'), tr.variant, { mode: 0o600 });
        fs.writeFileSync(path.join(d, 'cars', tr.car, 'trips', tr.trip, 'trip.json'), '{}', { mode: 0o600 });
    });
    return d;
}

const parse = (gz) => F.parseSegment(zlib.gunzipSync(gz));

/** The engine over segments (the checks' entry, besides the command line): -> { res, eng }. */
function engine(store, segs, o) {
    const eng = new Replay(Object.assign({ store, Matcher: MATCH, Position: POS, RecSignals: RS, countries: CCS, variants: ['base'], keepEvents: true }, o || {}));
    (Array.isArray(segs[0]) ? segs : [segs]).forEach((trip) => { eng.trip(); trip.forEach((gz) => eng.segment(parse(gz))); });
    return { res: eng.result(), eng };
}

/* ======================= the cameras of the main drive ======================= */

// north 1500 m (a tunnel without fixes at 1100-1230), a right turn of radius 15 m, east 1600 m (a tunnel with nav at
// 500-800 of it), 50 km/h
const MAIN_ROAD = road(pt(0, 0), 0, [{ go: 1500 }, { turn: 90, r: 15 }, { go: 1600 }]);
const CORNER = pt(1515, 15);                     // the arc's end: east from here
const E0 = 1500 + 15 * Math.PI / 2;              // s at the corner's end
const east = (m) => pt(1515, 15 + m);
const CAMS = [
    { id: 'c1', p: pt(800, 0), bearing: 0, type: 'fixed' },                    // on the road: true
    { id: 'c2', p: pt(1180, 0), bearing: 0, type: 'fixed' },                   // in the tunnel: passed by dead reckoning, true
    { id: 'c3', p: pt(1600, 0), bearing: 0, type: 'fixed' },                   // straight on past the turn: lost, false
    { id: 'c4', p: east(45), bearing: 90, type: 'fixed' },                     // just after the turn: late, true
    { id: 'c5', p: east(1000), bearing: 90, bidir: true, type: 'red_light' },  // both ways: true
    { id: 'c6', p: east(1100), bearing: 270, type: 'fixed' },                  // facing the other way: neither taken nor passed
    { id: 's7', p: east(1200), bearing: 90, type: 'average_section', end: east(1550) },        // a section's start: true (sec-in)
    { id: 's8', p: east(1250), bearing: 90, type: 'average_section', end: east(1590), toll: true },   // a toll ticket's: never
    { id: 'c9', p: pt(300, -3000), bearing: 0, type: 'fixed' },                // the slow drive's: a miss
];
const TUNNELS = [{ s0: 1100, s1: 1230, nav: false }, { s0: E0 + 500, s1: E0 + 800, nav: true }];

function mainPack(cams) {
    return packOf((cams || CAMS).map((c) => {
        const r = { id: 'syn:' + c.id, lat: c.p[0], lon: c.p[1], type: c.type, bearing: c.bearing, bidir: !!c.bidir };
        if (c.end) r.section = { end_lat: c.end[0], end_lon: c.end[1], len_m: Math.round(G.dist(c.p[0], c.p[1], c.end[0], c.end[1])), unofficial: !!c.toll, corridor: c.toll ? 'A1-N:f' : null, ord: c.toll ? 1 : null };
        return r;
    }));
}
const rowOf = (store, id) => { const k = P.key31('syn:' + id); for (let i = 0; i < store.n; i++) if (store.k[i] === k) return i; return -1; };

/* ======================= 1. the turn columns ======================= */

function checkTurnColumns() {
    const full = { turn: 'right', turn_dist: '300m', turn_m: '287', turn_m_exact: '1', turn_step_m: '50.0', turn_age_ms: '420', turn_exit_deg: '', turn_angle: '-92',
        turn_side: 'right', route_state: 'guiding', turn_src: 'carplay', turn2: 'left', turn2_gap_m: '140', yaw_dps: '-3.25', indicator: '1:0' };
    const shuffled = ['utc_ms', 'mono_ms', 'fresh', 'speed_kmh'].concat(RT.COLS.slice().reverse());
    const row = shuffled.map((k) => (k in full ? full[k] : k === 'mono_ms' ? '1000' : ''));
    const r = RT.turnOf(shuffled, row);
    ok(r && r.kind === 'right' && r.str === '300m' && r.m === 287 && r.exact === true && r.step === 50 && r.age === 420 && r.exitDeg === null && r.angle === -92 &&
        r.side === 'right' && r.state === 'guiding' && r.src === 'carplay' && J(r.next) === J({ kind: 'left', gap: 140 }),
        '1 turnOf: every field by the header\'s names, in reverse order: kind, str, m, exact, step, age, exitDeg (empty -> null), angle, side, state, src, next', J(r));
    ok(RT.yawOf(shuffled, row) === -3.25 && RT.indicatorOf(shuffled, row) === '1:0', '1 yaw_dps and indicator by name');
    const rowNone = shuffled.map((k) => (k === 'turn' ? 'none' : k === 'mono_ms' ? '1000' : ''));
    const rowEmpty = shuffled.map((k) => (k === 'mono_ms' ? '1000' : ''));
    const old = F.KEYS.slice(0, 62);
    ok(RT.turnOf(shuffled, rowNone) === null && RT.turnOf(shuffled, rowEmpty) === undefined && RT.turnOf(['utc_ms', 'mono_ms', 'fresh'].concat(old), ['1', '2', '0'].concat(old.map(() => ''))) === undefined,
        '1 turnOf: \'none\' -> null (no manoeuvre), an empty cell -> undefined (no data), a 62-column segment of 0.35 -> undefined');
    const r2 = RT.turnOf(shuffled, shuffled.map((k) => ({ turn: 'Slight-Left', turn_m: '', turn_m_exact: '', turn2: 'none', turn_side: 'up', route_state: 'x', turn_src: 'CarPlay1', mono_ms: '1' })[k] || ''));
    ok(r2 && r2.kind === 'slightleft' && r2.m === null && r2.exact === false && r2.next === null && r2.side === null && r2.state === null && r2.src === 'carplay',
        '1 turnOf: kind and src to their letters, no metres -> exact false, turn2 none -> next null, unknown side / state -> null', J(r2));
    // a segment with the columns, parsed by this repo's rec_format (known or "added later" alike)
    const sim = { ticks: [{ t: 1000, ups: [['turn', { turn: 'left', turn_dist: '1.5km', turn_m: 1530, turn_m_exact: 0, turn_step_m: 100, turn_age_ms: 900, turn_side: 'right', route_state: 'rerouting', turn_src: 'bmw', turn2: 'none' }]] },
        { t: 1100, ups: [] }] };
    const p = parse(segments(sim)[0]);
    const tr = p.ok ? RT.turnOf(p.cols, p.rows[0]) : null;
    ok(p.ok && !p.warnings.some((w) => w.code === 'cell') && tr && tr.kind === 'left' && tr.str === '1.5km' && tr.m === 1530 && tr.exact === false && tr.step === 100 && tr.state === 'rerouting' && tr.src === 'bmw',
        '1 a segment with the 15 columns (' + (F.KEYS.indexOf('turn') >= 0 ? 'known to rec_format' : 'added later for this rec_format') + ') parses with no cell warning; turnOf reads its row', J([p.ok && p.warnings, tr]));
    ok(p.ok && F.freshHas(p.rows[0][2], p.cols.indexOf('turn') - 3) && !F.freshHas(p.rows[1][2], p.cols.indexOf('turn') - 3), '1 the turn\'s fresh bit only on the sample row');
}

/* ======================= 2. the fixes = position.js ======================= */

/** The real position service on the raw notifications of a drive. -> [fix] */
function positionOn(sim) {
    let now = 0, lw = null;
    class LW { constructor(o) { lw = o; this.joined = {}; } start() {} stop() {} joinNow() {} }
    const pos = new POS({ RecSignals: RS, LazyWatch: LW, mono: () => now, setTimeout: () => null, clearTimeout: () => {} });
    pos.want(true);
    const fixes = [];
    pos.onFix((f) => fixes.push(f));
    const h = (name, f) => lw.list.find((w) => w.name === name).handlers[f];
    const spd = lw.joins[0].handlers.statusCarSpeed2;
    sim.ticks.forEach((tk) => {
        now = tk.t;
        tk.ups.forEach((u) => {
            if (u[0] === 'spd') spd(u[2]);
            else if (u[0] === 'ext') h('GPSData', 'GPSPositionExtendedCAN')(u[2]);
            else if (u[0] === 'gnss') h('GPSData', 'GPSPositionCAN')(u[2]);
            else if (u[0] === 'nav') h('Positioning', 'currentLocation')(u[2]);
        });
    });
    return fixes;
}

function checkFixes() {
    // a drive whose nav stops for 30 s (gnss with a 3d fix takes over), then nav again; a stretch without nav headings
    const R = road(pt(-5000, 0), 0, [{ go: 1200 }, { turn: -90, r: 30 }, { go: 800 }]);
    const sim = simulate({ road: R, kmh: (s) => (s < 100 ? 20 : 54), tunnels: [{ s0: 300, s1: 750, nav: false }] });
    // in 300..750: no nav, gps_fix 0 -> no gnss fix either: make a second drive with gnss alone (fix 3)
    const sim2 = simulate({ road: R, kmh: 54, t0: 900000, noNavHeading: true });
    sim2.ticks.forEach((tk) => { if (tk.t >= 910000 && tk.t < 940000) tk.ups = tk.ups.filter((u) => u[0] !== 'nav'); });
    const runs = [sim, sim2].map((s) => {
        const want = positionOn(s);
        const got = [];
        engine(storeOf(packOf([])), segments(s), { onFix: (f) => got.push(f) });
        return { want, got };
    });
    const same = (a, b) => a.length === b.length && a.every((f, i) => {
        const g = b[i];
        return g.t === f.t && g.src === f.src && g.q === f.q && g.hdgSrc === f.hdgSrc && Math.abs(g.lat - f.lat) < 2e-6 && Math.abs(g.lon - f.lon) < 2e-6 &&
            ((g.hdg === null && f.hdg === null) || (g.hdg !== null && f.hdg !== null && Math.abs(G.angDiff(g.hdg, f.hdg)) < 0.06));
    });
    const kinds = (l) => { const k = {}; l.forEach((f) => { const x = f.src + '/' + f.q + '/' + f.hdgSrc; k[x] = (k[x] || 0) + 1; }); return k; };
    ok(runs[0].want.length > 100 && same(runs[0].want, runs[0].got), '2 the replay\'s fixes = shared/position.js on the raw stream (nav at 1 Hz with its heading, nav gone for 450 m)',
        J([runs[0].want.length, runs[0].got.length, kinds(runs[0].want), kinds(runs[0].got)]));
    const k2 = kinds(runs[1].want);
    ok(same(runs[1].want, runs[1].got) && Object.keys(k2).some((k) => /^gnss\/3d\/course$/.test(k)) && Object.keys(k2).some((k) => /^nav\/map\/course$/.test(k)),
        '2 ... nav without a heading (the course of 15 m at 10 km/h) and 30 s of gnss alone (3d): the same fixes, kinds and headings', J([kinds(runs[1].want), kinds(runs[1].got)]));
}

/* ======================= 3. base = the matcher driven directly ======================= */

/** The fixes and speeds through cams_match as cams.js drives it (tick 200 ms on while busy). -> events [[e, row, t]] */
function direct(store, sim, fixes) {
    const m = new MATCH({ store, kinds: { fixed: true, red: true, avg: true, mobile: true }, warn: 'auto', mode: () => 'warn', mobileOk: () => true, lht: () => false });
    const log = [];
    const ev0 = m._ev;
    m._ev = function (e, who, x, dr) { ev0.call(this, e, who, x, dr); if (who && typeof who.row === 'number' && e !== 'zone-in') log.push([e === 'sec-in' ? 'passed' : e, who.row, m.lastT]); };
    let next = null;
    const after = (t) => { if (m.busy(t)) { if (next === null) next = t + 200; } else next = null; };
    const ticks = (t) => { while (next !== null && next <= t) { const tt = next; next = null; m.tick(tt); after(tt); } };
    const byT = new Map();
    fixes.forEach((f) => { (byT.get(f.t) || byT.set(f.t, []).get(f.t)).push(f); });
    sim.ticks.forEach((tk) => {
        ticks(tk.t);
        tk.ups.forEach((u) => { if (u[0] === 'spd') { m.speed(u[1].speed_kmh, tk.t); after(tk.t); } });
        (byT.get(tk.t) || []).forEach((f) => { m.fix(f); after(f.t); });
    });
    return log.filter((x) => ['acquire', 'passed', 'lost', 'parallel', 'lost-nofix', 'switch', 'route-drop'].indexOf(x[0]) >= 0);
}

function checkBase(store, sim, segs) {
    const fixes = [];
    const { res, eng } = engine(store, segs, { onFix: (f) => fixes.push(f) });
    const want = direct(store, sim, fixes);
    const got = eng.events.base;
    ok(want.length >= 8 && J(got) === J(want), '3 base: every acquire and end the same as the same fixes and speeds through cams_match with cams.js\'s tick', J([want.length, got.length, want.slice(0, 12), got.slice(0, 12)]));
    const dr = want.some((x) => x[0] === 'passed' && x[1] === rowOf(store, 'c2'));
    ok(dr, '3 ... the camera in the tunnel without fixes is passed (by dead reckoning: the tick)', J(want));
    return { res, eng, fixes };
}

/* ======================= 4. the truth ======================= */

function checkTruth(store, base, slow) {
    const V = base.res.variants.base;
    const ev = base.eng.events.base;
    const evOf = (id) => ev.filter((x) => x[1] === rowOf(store, id)).map((x) => x[0]);
    ok(J(evOf('c1')) === J(['acquire', 'passed']) && J(evOf('c2')) === J(['acquire', 'passed']) && J(evOf('c3')) === J(['acquire', 'lost']) &&
        J(evOf('c4')) === J(['acquire', 'passed']) && J(evOf('c5')) === J(['acquire', 'passed']) && J(evOf('s7')) === J(['acquire', 'passed']) && !evOf('c6').length && !evOf('s8').length,
        '4 the main drive: c1 c2 c4 c5 passed, c3 lost after the turn, the section s7 taken at its start, c6 (facing the other way) and s8 (a toll ticket\'s) never taken',
        J(CAMS.map((c) => c.id + ':' + evOf(c.id).join('/'))));
    ok(V.captures === 6 && V.true === 5 && V.false === 1 && V.miss === 0 && V.late === 1 && V.ended.passed === 5 && V.ended.lost === 1 && V.ended.parallel === 0 &&
        V.ended['route-drop'] === 0 && V.route_drop_true === 0,
        '4 the main drive: 6 captures, 5 true (c4 late: taken just after the turn), 1 false (c3), no miss; ended passed 5, lost 1', J(V));
    ok(typeof V.lead_p10_s === 'number' && V.lead_p10_s > 0 && V.lead_p10_s < LATE && Math.round(V.lead_p10_s * 10) === V.lead_p10_s * 10, '4 lead_p10_s: the late one\'s lead (under 5 s), one decimal', V.lead_p10_s);
    const S = slow.res.variants.base;
    ok(S.captures === 0 && S.miss === 1 && S.true === 0 && S.false === 0, '4 at 8 km/h (the car never warns under 10): the camera passed is a miss', J(S));
}
const LATE = 5;

/** hours and km of the main drive: its known time and length (the engine's sums before rounding, and as rounded). */
function checkTotals(base, sim) {
    const A = base.eng.A, res = base.res;
    const ms = sim.ticks[sim.ticks.length - 1].t - sim.ticks[0].t, km = MAIN_ROAD.len / 1000;
    ok(Math.abs(A.hoursMs - ms) <= 0.02 * ms && res.hours === Math.round(A.hoursMs / 360000) / 10,
        '4 hours: the main drive\'s time (' + (ms / 1000).toFixed(1) + ' s) within 2%, rounded to 0.1 h in the output', J([A.hoursMs, res.hours]));
    ok(Math.abs(A.km - km) <= 0.02 * km && res.km === Math.round(A.km * 10) / 10,
        '4 km: the main drive\'s length (' + km.toFixed(3) + ' km) within 2%, rounded to 0.1 km in the output', J([A.km, res.km]));
}

/** The truth's rules on drives of their own: a country not warned of, both ways, a row passed again within 60 s. */
function checkTruthRules() {
    const V = (store, sim) => engine(store, segments(sim)).res.variants.base;
    // east 1500 m at 50 km/h: a camera of a country off, one of a country of zones only, then one of RS
    const RE = road(pt(-12000, 0), 90, [{ go: 1500 }]);
    const at = (m) => G.dest(pt(-12000, 0)[0], pt(-12000, 0)[1], 90, m);
    const fixed = (id, m, cc, o) => Object.assign({ id: 'syn:' + id, lat: at(m)[0], lon: at(m)[1], type: 'fixed', bearing: 90, country: cc }, o || {});
    const md = V(storeOf(packOf([fixed('h1', 400, 'HU'), fixed('a1', 800, 'AT'), fixed('r1', 1200, 'RS')], { HU: ['off', 0], AT: ['zone', 0] })), simulate({ road: RE, kmh: 50 }));
    ok(md.captures === 1 && md.true === 1 && md.false === 0 && md.miss === 0,
        '4 cameras of a country off and of one with zones only, driven past: no capture and no miss (the RS one after them: true)', J(md));
    // a camera for both ways facing west, driven past eastbound: taken and passed
    const bi = V(storeOf(packOf([fixed('b1', 700, 'RS', { bearing: 270, bidir: true })])), simulate({ road: RE, kmh: 50 }));
    ok(bi.captures === 1 && bi.true === 1 && bi.false === 0 && bi.miss === 0, '4 a camera for both ways driven past against its bearing: a true capture', J(bi));
    // a loop at walking pace (no warning under 10 km/h): north past a camera of no known direction, a right turn of 270
    // deg (radius 8 m), west across the same spot 24 s later
    const RL = road(pt(-14000, 0), 0, [{ go: 300 }, { turn: 270, r: 8 }, { go: 60 }]);
    const x = RL.at(292);
    const lp = V(storeOf(packOf([{ id: 'syn:l1', lat: x.lat, lon: x.lon, type: 'fixed', bearing: null }])), simulate({ road: RL, kmh: 8 }));
    ok(lp.captures === 0 && lp.miss === 1, '4 one spot passed again within 60 s (a loop at 8 km/h back across it): one pass, one miss', J(lp));
}

/* ======================= 5. heading, tunnels ======================= */

function checkHeadingTunnels(main) {
    const H = main.res.heading;
    ok(H.pairs > 100 && H.p50 <= 0.3 && H.p90 <= 0.5 && H.p99 > 2, '5 the heading on a clean drive: nav = course (p50 ' + H.p50 + ', p90 ' + H.p90 + '); the pairs across the corner are the p99 (' + H.p99 + ')', J(H));
    const R = road(pt(5000, 5000), 30, [{ go: 3000 }]);
    const off = engine(storeOf(packOf([])), segments(simulate({ road: R, kmh: 60, hdgOff: 3 })));
    const H3 = off.res.heading;
    ok(H3.pairs > 100 && Math.abs(H3.p50 - 3) <= 0.15 && Math.abs(H3.p90 - 3) <= 0.3, '5 nav\'s heading 3 deg off the course: p50 3, p90 3', J(H3));
    const T = main.res.tunnels;
    ok(T.spans === 2 && Math.abs(T.seconds - (130 + 300) / (50 / 3.6)) <= 2.5 && T.nav_gap_max_s >= 9 && T.nav_gap_max_s <= 10.5 && T.nav_hz > 0.6 && T.nav_hz < 0.8 &&
        T.gnss_hz === 0 && T.map_status.DR >= 20 && (T.map_status.MATCHED || 0) <= 2,
        '5 tunnels: 2 spans (130 m without fixes, 300 m with nav), their seconds, nav 1 Hz in one and none in the other (gap ~9.4 s), no gnss, map_status DR', J(T));
    // too short (3 s), too slow (15 km/h): no span
    const R2 = road(pt(-8000, 0), 0, [{ go: 2000 }]);
    const t2 = engine(storeOf(packOf([])), [segments(simulate({ road: R2, kmh: 50, tunnels: [{ s0: 200, s1: 240, nav: true }] })),
        segments(simulate({ road: R2, kmh: 15, maxS: 400, tunnels: [{ s0: 100, s1: 300, nav: true }] }))]);
    ok(t2.res.tunnels.spans === 0 && t2.res.tunnels.seconds === 0, '5 a 3 s span and one at 15 km/h: no tunnel', J(t2.res.tunnels));
    const noGps = engine(storeOf(packOf([])), segments(simulate({ road: R2, kmh: 50, gnss: false })));
    ok(noGps.res.tunnels.spans === 0, '5 a car without GPSData at all: no tunnel (not one long span)', J(noGps.res.tunnels));
    // the drive ends 300 m into a tunnel without nav fixes: the gap since the last one runs to the span's end
    const tail = engine(storeOf(packOf([])), segments(simulate({ road: R2, kmh: 50, maxS: 1300, tunnels: [{ s0: 1000, s1: 3000, nav: false }] }))).res.tunnels;
    ok(tail.spans === 1 && tail.seconds >= 19 && tail.seconds <= 22 && tail.nav_gap_max_s === tail.seconds && tail.nav_hz === 0,
        '5 a drive that ends in a tunnel without nav fixes: nav_gap_max_s is the whole span (no fix after the last one)', J(tail));
    const odd = engine(storeOf(packOf([])), segments(simulate({ road: R2, kmh: 50, maxS: 600, tunnels: [{ s0: 100, s1: 300, nav: true, map: '10.12345' }] })));
    ok(odd.res.tunnels.spans === 1 && J(Object.keys(odd.res.tunnels.map_status).sort()) === J(['MATCHED', 'other']), '5 a map_status with a group of figures (it could read as a place): counted as other', J(odd.res.tunnels));
}

/* ======================= 6. turns ======================= */

/** The route cells of a sample (as the car writes them) for the main drive: a right turn ahead until the corner. */
function mainTurn(src, exact, age) {
    return (t, s) => {
        if (t % 1000 !== 300) return undefined;            // a sample 300 ms after each nav fix: its age grows by 700 ms to the next fix
        if (s > E0 + 50) return { turn: 'none' };
        const m = Math.max(0, 1500 - s);
        const shown = m >= 1000 ? (Math.round(m / 100) / 10) + 'km' : (m >= 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10) + 'm';
        const step = m >= 1000 ? 100 : m >= 100 ? 50 : 10;
        return { turn: 'right', turn_dist: shown, turn_m: exact ? Math.round(m) : Math.round(m / step) * step, turn_m_exact: exact ? 1 : 0, turn_step_m: step, turn_age_ms: age === undefined ? 300 : age,
            turn_exit_deg: null, turn_angle: exact ? 90 : null, turn_side: exact ? 'right' : null, route_state: 'guiding', turn_src: src, turn2: 'none', turn2_gap_m: null };
    };
}

function checkTurns(store) {
    const simR = simulate({ road: MAIN_ROAD, kmh: 50, tunnels: TUNNELS, turn: mainTurn('carplay', true) });
    const hdr = HEADER.filter((k) => RT.COLS.indexOf(k) < 0).concat(RT.COLS.slice().reverse());          // the 15 in another order
    const r = engine(store, segments(simR, { header: hdr, per: 3000 }));
    const T = r.res.turns, V = r.res.variants.base;
    const nS = simR.ticks.filter((tk) => tk.ups.some((u) => u[0] === 'turn' && u[1] !== null)).length;
    const nNone = simR.ticks.filter((tk) => tk.ups.some((u) => u[0] === 'turn' && u[1] && u[1].turn === 'none')).length;
    ok(T.samples === nS && T.by['right|carplay'] === nS - nNone && T.by['none|'] === nNone && T.exact === nS - nNone && T.states.guiding === nS - nNone,
        '6 turns: every sample counted by kind|src (none|), exact, states (the 15 columns in reverse order, the drive in segments of 300 s)', J(T));
    ok(J(Object.keys(T.steps)) === J(['carplay']) && T.steps.carplay['100'] > 0 && T.steps.carplay['50'] > 0 && T.steps.carplay['10'] > 0, '6 turns: steps per source', J(T.steps));
    ok(nNone > 50 && V.by_turn['right|carplay'] && V.by_turn['right|carplay'].captures === 4 && V.by_turn['right|carplay'].false === 1 && V.by_turn['right|carplay'].late === 1 &&
        V.by_turn['none|'] && V.by_turn['none|'].captures === 2 && V.by_turn['none|'].false === 0 && V.by_turn['none|'].late === 0,
        '6 by_turn: the kind at the acquire (c1-c4 while the right turn is the next one, c3 false, c4 late; c5 and s7 after it: none|)', J(V.by_turn));
    const simB = simulate({ road: MAIN_ROAD, kmh: 50, tunnels: TUNNELS, turn: mainTurn('bmw', false), maxS: 1400 });
    const rb = engine(store, segments(simB));
    ok(rb.res.turns.exact === 0 && rb.res.turns.by['right|bmw'] > 0 && rb.res.turns.steps.bmw && rb.res.variants.base.by_turn['right|bmw'],
        '6 a bmw route (parsed metres): exact 0, by right|bmw, steps of bmw', J(rb.res.turns));
    // the same turn handed 2.5 s old: 3.2 s old at the fixes (the matcher's 3 s) -> no route at any acquire
    const rs = engine(store, segments(simulate({ road: MAIN_ROAD, kmh: 50, tunnels: TUNNELS, turn: mainTurn('carplay', true, 2500) })));
    ok(rs.res.turns.by['right|carplay'] > 0 && J(Object.keys(rs.res.variants.base.by_turn)) === J(['none|']) && rs.res.variants.base.by_turn['none|'].captures === 6,
        '6 by_turn: a route 3 s old or more at the acquire counts as none|', J([rs.res.turns.by, rs.res.variants.base.by_turn]));
    return { simR };
}

/* ======================= 7. c1 ======================= */

function checkC1(store, simR, dataWithTurns) {
    const r = MAIN.run(['--data', dataWithTurns, '--variants', 'base,c1'], { Matcher: MATCH, Nav: NAV });
    const real = typeof MATCH.prototype.setRoute === 'function' && typeof NAV.routeOf === 'function';
    if (!real) ok(r.code === 2 && r.out === null && r.err === 'replay: no_route_gate', '7 c1 without setRoute in cams_match.js or routeOf in nav.js: exit 2, no_route_gate', J(r));
    else ok(r.code === 0 && r.out && r.out.variants.c1, '7 c1 with the car\'s route gate: it runs', J(r.err));
    ok(MAIN.run(['--data', dataWithTurns, '--variants', 'base,c1'], { Matcher: MATCH, Nav: { routeOf: () => null } }).code === (real ? 0 : 2) &&
        MAIN.run(['--data', dataWithTurns, '--variants', 'c1'], { Matcher: MATCH, Nav: null }).code === 2, '7 c1 needs both: setRoute and routeOf');
    // a stand-in gate: records what it is given; rtInfo: 'done' 50 m after the corner, T 10 m before the corner's middle
    const calls = [];
    const mid = road(pt(0, 0), 0, [{ go: 1500 }, { turn: 45, r: 15 }]).at(1500 + 15 * Math.PI / 4);
    const Tpt = G.dest(mid.lat, mid.lon, 225, 10);
    class Gate extends MATCH {
        setRoute(rr) { this.routed = true; calls.push({ t: null, r: rr }); }
        fix(f) { if (this.routed) calls[calls.length - 1].t = f.t; this.ft = f; return super.fix(f); }
        rtInfo() {
            const f = this.ft, done = f && G.dist(f.lat, f.lon, CORNER[0], CORNER[1]) < 120 && f.hdg > 60;
            return { state: done ? 'done' : 'ahead', kind: 'right', src: 'carplay', exact: true, tol: 30, left: 0, T: [Tpt[0], Tpt[1]] };
        }
    }
    const fixes = [];
    const segs = segments(simR, { per: 3000 });
    const out = engine(store, segs, { Matcher: Gate, variants: ['base', 'c1'], onFix: (f) => fixes.push(f) });
    // the recorded route as the replay should give it at each fix
    const samples = [];
    simR.ticks.forEach((tk) => tk.ups.forEach((u) => { if (u[0] === 'turn') samples.push({ t: tk.t, c: u[1] }); }));
    const at = (t) => { let s = null; samples.forEach((x) => { if (x.t <= t) s = x; }); return s; };
    const bad = [];
    fixes.forEach((f, i) => {
        const c = calls[i];
        const s = at(f.t);
        if (!c || c.t !== f.t) { bad.push('call ' + i); return; }
        if (!s || s.c === null || s.c.turn === 'none') { if (c.r !== null) bad.push('not null at ' + i); return; }
        const rr = c.r;
        if (!rr || rr.kind !== 'right' || rr.str !== s.c.turn_dist || rr.m !== s.c.turn_m || rr.exact !== true || rr.step !== s.c.turn_step_m || rr.age !== 300 + (f.t - s.t) ||
            rr.angle !== 90 || rr.side !== 'right' || rr.state !== 'guiding' || rr.src !== 'carplay' || rr.next !== null) bad.push(i + ' ' + J([rr, s]));
    });
    ok(calls.length === fixes.length && fixes.length > 200 && !bad.length, '7 c1: setRoute before every fix with the recorded route, its age grown to the fix, null once the turn is none',
        J([calls.length, fixes.length, bad.slice(0, 3)]));
    const te = out.res.turns.t_err;
    ok(J(Object.keys(te)) === J(['carplay|exact']) && te['carplay|exact'].n === 1 && Math.abs(te['carplay|exact'].p50 - 10) <= 4,
        '7 t_err: one turn done, T 10 m before the half-turn point -> about 10 m, keyed by its source and exact', J(te));
    ok(J(out.res.variants.base) === J(out.res.variants.c1), '7 a stand-in gate that blocks nothing: c1 = base, number for number', J([out.res.variants.base.captures, out.res.variants.c1.captures]));
}

/* ======================= 8. parity ======================= */

/** A virtual clock for shared/cams.js's timers: mono and wall move on together, the timers fire on the way. */
function vclock(mono, wall) {
    const c = { mono, wall, timers: [], seq: 0 };
    c.now = () => c.wall;
    c.monoFn = () => c.mono;
    c.setTimeout = (fn, ms) => { const x = { id: ++c.seq, at: c.mono + Math.max(0, Number(ms) || 0), fn, unref() {} }; c.timers.push(x); return x; };
    c.clearTimeout = (x) => { const i = c.timers.indexOf(x); if (i >= 0) c.timers.splice(i, 1); };
    c.runTo = (to) => {
        for (let n = 0; n < 100000; n++) {
            let best = null;
            c.timers.forEach((x) => { if (x.at <= to && (!best || x.at < best.at || (x.at === best.at && x.id < best.id))) best = x; });
            if (!best) break;
            c.clearTimeout(best);
            if (best.at > c.mono) { c.wall += best.at - c.mono; c.mono = best.at; }
            best.fn();
        }
        if (to > c.mono) { c.wall += to - c.mono; c.mono = to; }
    };
    return c;
}

// the parity drive's cameras: the main drive's and one 67 m straight on past the corner, on the right edge (taken on the
// way in, then dropped by the route's gate). Not at the gate's 60 m floor, where a metre of the anchor decides: it has to
// be inside the tolerance while the text's step is 50 m (86 m at 50 km/h) and past the floor once it is 10 m, whichever
// metres the anchor comes from. The shown text puts the anchor up to 30 m early, woc's own metres (WOC_OWN_M) do not:
// 61..72 m pass both ways, 60 m fails with woc's metres, 73 m and more with the text's (never taken).
const CAMS_PAR = CAMS.concat([{ id: 'c10', p: pt(1582, 3), bearing: 0, type: 'fixed' }]);
const PAR_EV = ['acquire', 'passed', 'lost', 'parallel', 'lost-nofix', 'route-drop', 'switch'];

/**
 * One parity drive: the main road with woc's turn (handed ageMs old), live through shared/cams.js and recorded through
 * shared/rec_signals.js turnTick, then replayed as c1. -> { wired, colOk, warns, live, got, rep, samples, wocExact, diag }
 */
function parityRun(store, parObj, ageMs) {
    const Cams = require(SH('cams.js'));
    // woc's status object (v2): a right turn at the junction of the two roads (s 1515), then none; written once a second
    const SJ = 1515;
    const woc = (at, s) => {
        if (s > SJ + 15) return { turn: 'none', turn_dist: '', turn_src: 'carplay', turn_age_ms: -1, turn_exit_deg: 0, at };
        const m = Math.max(0, SJ - s);
        const shown = m >= 1000 ? (Math.round(m / 100) / 10).toString().replace('.', ',') + ' km' : (m >= 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10) + ' m';
        return { turn: 'right', turn_exit_deg: 0, turn_dist: shown, turn_src: 'carplay', turn_age_ms: ageMs, turn_v: 2, turn_kind: 'right', turn_m: Math.round(m), turn_m_exact: 1,
            turn_m_age_ms: ageMs, turn_angle: 90, turn_side: 'right', route_state: 'guiding', turn2: 'none', turn2_gap_m: -1, at };
    };
    const sim = simulate({ road: MAIN_ROAD, kmh: 50, tunnels: TUNNELS });
    const fixes = positionOn(sim);
    const byT = new Map();
    fixes.forEach((f) => byT.set(f.t, f));
    // live: shared/cams.js's Cams on a virtual clock (its own matcher, timers and route hook: setRoute(routeOf(route(),
    // now())) before each fix), a stand-in hub, position and settings; the base its built-in one
    const t0 = sim.ticks[0].t, OFF = 1796112000000 - 5000;           // the segments' off_ms: wall = OFF + mono
    const c = vclock(t0 - 1000, OFF + t0 - 1000);
    let w = null;
    const v2 = [], fixFns = [], warns = [];
    const hub = { watch: (iface, inst, h) => { if (h && typeof h.statusCarSpeed2 === 'function') v2.push(h.statusCarSpeed2); return Promise.resolve({ iface, available: true }); } };
    const pos = { want() {}, onFix: (fn) => { fixFns.push(fn); return () => {}; }, retry: () => true,
        view: () => ({ state: 'ok', src: 'nav', hz: { nav: 1, gnss: 1 }, q: 'map', ageS: 0, hdg: 'nav', retried: false, joined: false }) };
    const log = { info() {}, warn: (x) => warns.push(String(x)), error: (x) => warns.push(String(x)) };
    // 0.36: Cams loads a base only once the car is paired (the uploader's view: a server set and paired), so the live
    // side gets an uploader stand-in that is paired and idle; without it cams.store stays null and nothing is matched
    const uplink = { addJob: () => () => {}, view: () => ({ host: 'h', paired: true, state: 'idle' }), onChange: () => () => {} };
    const cams = new Cams({ hub, settings: { get: () => undefined, onChange() {} }, dataDir: tmpDir(), appDir: '/the/app', version: '0.36.0', log, position: pos, countries: CCS, uplink,
        setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, now: c.now, mono: c.monoFn, route: () => w, Nav: NAV,
        memoryUsage: () => ({ rss: 64 * 1048576, heapUsed: 0, external: 0 }), packOpen: () => ({ has: () => true, json: () => JSON.parse(J(parObj)) }) });
    const live = [];
    const lm = cams.matcher;
    const ev0 = lm && lm._ev;
    if (typeof ev0 === 'function') {
        lm._ev = function (e, who, x, dr) {
            const r = ev0.call(this, e, who, x, dr);
            const end = e === 'sec-in' ? 'passed' : e;
            if (who && typeof who.row === 'number' && PAR_EV.indexOf(end) >= 0) live.push([end, who.row, lm.lastT]);
            return r;
        };
    }
    cams.start();
    const out = { wired: !cams.broken && typeof cams.route === 'function' && !!cams.store && cams.store.n === store.n && v2.length === 1 && fixFns.length === 1 && typeof ev0 === 'function',
        colOk: false, warns, live, got: null, rep: null, samples: 0, wocExact: 0 };
    out.diag = J([cams.broken, typeof cams.route, cams.store && cams.store.n, v2.length, fixFns.length, warns, 'keyed ' + cams.keyed]);
    // the recorder's side: shared/rec_signals.js turnTick each tick (a sample when the status object is a new one)
    const sig = new RS({ mono: c.monoFn, now: c.now });
    const TK = RS.TURN_KEYS || [];
    out.colOk = typeof sig.turnTick === 'function' && TK.length === 13 && TK.every((k) => F.INDEX && typeof F.INDEX[k] === 'number');
    if (!out.wired || !out.colOk) { cams.stop(); return out; }
    const turnUps = new Map();
    sim.ticks.forEach((tk, i) => {
        c.runTo(tk.t);
        if ((tk.t - t0) % 1000 === 300) w = woc(c.wall, i * 50 / 3.6 * 0.1);       // written 300 ms after each nav fix
        if (sig.turnTick(w, c.wall, tk.t)) {
            const vals = {};
            TK.forEach((k) => { vals[k] = sig.val[F.INDEX[k]]; });
            if (vals.turn_m_exact === 1) out.wocExact++;
            turnUps.set(i, vals);
        }
        tk.ups.forEach((u) => { if (u[0] === 'spd') v2.forEach((fn) => fn(u[2])); });
        const f = byT.get(tk.t);
        if (f) fixFns.forEach((fn) => fn(f));
    });
    cams.stop();
    turnUps.forEach((v, i) => { sim.ticks[i].ups.splice(1, 0, ['turn', v]); });
    out.samples = turnUps.size;
    out.rep = engine(store, segments(sim, { per: 1500 }), { variants: ['c1'] });
    out.got = out.rep.eng.events.c1;
    return out;
}

function checkParity() {
    if (!(typeof MATCH.prototype.setRoute === 'function' && typeof NAV.routeOf === 'function')) {
        info('8 parity live -> recorded -> replayed: skipped until shared/cams_match.js has setRoute and shared/nav.js routeOf (Cat Clusters 0.36)');
        return;
    }
    const parObj = mainPack(CAMS_PAR);
    const store = storeOf(parObj);
    const A = parityRun(store, parObj, 4);
    ok(A.wired, '8 the live side: shared/cams.js with its route hook, its built-in base the parity pack, its Vehicle2 watch and fix listener', A.diag);
    ok(A.colOk, '8 the recorder\'s turn columns: rec_signals turnTick and the 13 columns in rec_format', J(RS.TURN_KEYS));
    if (!A.wired || !A.colOk) return;
    ok(!A.warns.length, '8 the live side logged no error', A.warns.slice(0, 3).join(' | '));
    const live = A.live;
    const nAcq = live.filter((x) => x[0] === 'acquire').length, nDrop = live.filter((x) => x[0] === 'route-drop').length;
    const c10 = live.filter((x) => x[1] === rowOf(store, 'c10')).map((x) => x[0]);
    ok(nDrop >= 1 && J(c10) === J(['acquire', 'route-drop']) && nAcq >= 5,
        '8 the live drive has a route-drop: the camera 67 m straight on past the corner, taken on the way in, dropped by the route', J(live));
    ok(J(A.got) === J(live), '8 parity: live Cams (routeOf before each fix) -> the recorder\'s turn columns -> replayed c1: every acquire and end the same, at the same time', J([live, A.got]));
    const V1 = A.rep.res.variants.c1, T1 = A.rep.res.turns;
    const btDrop = Object.keys(V1.by_turn).reduce((n, k) => n + V1.by_turn[k].route_drop, 0);
    ok(V1.ended['route-drop'] === nDrop && btDrop === nDrop && V1.route_drop_true === 0 && V1.captures === nAcq && T1.samples === A.samples && T1.exact === A.wocExact,
        '8 ... and the c1 counts: route-drops (by_turn too; none of a camera passed after all) and captures as live, every turn sample, exact as the recorder wrote it (' +
        A.wocExact + ': routeOf ' + (NAV.WOC_OWN_M ? 'takes' : 'leaves') + ' woc\'s own metres)', J([V1.ended, V1.by_turn, V1.captures, T1.samples, A.samples, T1.exact]));
    // the same turn handed 2.5 s old: 3.2 s old at each fix (the gate's 3 s): live never gates; the replay must age it alike
    const B = parityRun(store, parObj, 2500);
    ok(B.wired && !B.warns.length && !B.live.some((x) => x[0] === 'route-drop') && J(B.live) !== J(live) && J(B.got) === J(B.live),
        '8 parity with a route 2.5 s old when handed (3 s old at the fixes): live gates nothing (no route-drop), replayed c1 the same', J([B.live, B.got]));
}

/* ======================= 9. the command line ======================= */

function sh(args, env) {
    return cp.spawnSync(process.execPath, [MAIN_JS].concat(args), { encoding: 'utf8', env: Object.assign({}, process.env, env || {}), timeout: 60000 });
}

function checkCli(d, store) {
    const r0 = sh(['--data', d]);
    let out = null;
    try { out = JSON.parse(r0.stdout); } catch (e) { out = null; }
    ok(r0.status === 0 && out && r0.stdout.split('\n').filter(Boolean).length === 1 && out.set === 'europe' && out.pack.serial === 7 && out.pack.rows === store.n &&
        J(Object.keys(out.variants)) === J(['base']) && /^[0-9a-f]{12}$/.test(out.matcher),
        '9 node server/replay/main.js --data <dir>: exit 0, one JSON line on stdout, europe (serial 7, its rows), base, the matcher\'s sha256', r0.status + ' ' + String(r0.stderr).slice(0, 200));
    const sha = crypto.createHash('sha256').update(fs.readFileSync(SH('cams_match.js'))).digest('hex').slice(0, 12);
    ok(out && out.matcher === sha, '9 matcher: the first 12 hex of sha256(shared/cams_match.js)');
    ok(/^replay: \d+ trips, \d+ segments \(\d+ bad\), set europe \d+ rows, variants base\n$/.test(r0.stderr), '9 stderr: counts only', r0.stderr);
    const rb = sh(['--data', d, '--set', 'balkans']);
    ok(rb.status === 0 && JSON.parse(rb.stdout).set === 'balkans' && JSON.parse(rb.stdout).pack.serial === 8, '9 --set balkans: that pack', rb.stderr);
    const dB = dataDir(mainPack(), [], { sets: ['rs', 'balkans'] }), dR = dataDir(mainPack(), [], { sets: ['rs'] });
    ok(JSON.parse(sh(['--data', dB]).stdout).set === 'balkans' && JSON.parse(sh(['--data', dR]).stdout).set === 'rs', '9 no europe: balkans; neither: the first set');
    const bad = [[], ['--data'], ['--data', d, '--set', 'Europe'], ['--data', d, '--variants', 'base,x'], ['--data', d, '--variants', 'base,base'], ['--data', d, '--since', '2026-13-01'],
        ['--data', d, '--since', '2026-12-02', '--until', '2026-12-01'], ['--data', d, '--car', '../x'], ['--data', d, '--bogus', '1'], ['--data', d, '--data', d], ['--help']];
    const codes = bad.map((a) => (a.length ? sh(a).status : null));
    ok(codes.slice(1).every((c) => c === 2), '9 bad arguments: exit 2 (no value, a bad set, variant or day, since after until, a bad car, an unknown or repeated flag, --help)', J(codes));
    const rd = sh([]);
    ok(rd.status === 1 && /^replay: error no_data\n$/.test(rd.stderr) && rd.stdout === '', '9 no --data and no /data here: exit 1 (no_data), nothing on stdout', rd.status + ' ' + rd.stderr);
    ok(sh(['--data', d, '--set', 'fr']).status === 1 && sh(['--data', tmpDir()]).status === 1, '9 a set not in current.json, a data folder without packs: exit 1');
    class Throws extends MATCH { fix() { throw new Error('a fault inside the matcher at 10.123456 10.654321'); } }
    const rt = MAIN.run(['--data', d], { Matcher: Throws });
    ok(rt.code === 1 && rt.out === null && rt.err === 'replay: error internal', '9 an error inside a fix (position.js would swallow it): exit 1, internal, never its text', J(rt));
    const n = (a) => { const x = sh(['--data', d].concat(a)); try { return JSON.parse(x.stdout).trips; } catch (e) { return -1; } };
    ok(n([]) === 4 && n(['--since', '2026-12-02']) === 2 && n(['--until', '2026-12-01']) === 2 && n(['--since', '2026-12-02', '--until', '2026-12-02']) === 2 && n(['--since', '2026-12-03']) === 0 &&
        n(['--car', 'car-0b0b0b']) === 1 && n(['--car', 'car-0c0c0c']) === 0,
        '9 --since / --until (UTC days of the trips\' starts, from the id or the first segment\'s clock), --car', J([n([]), n(['--since', '2026-12-02']), n(['--until', '2026-12-01']), n(['--car', 'car-0b0b0b'])]));
    return out;
}

/* ======================= 10. privacy ======================= */

const NUM_KEY = /^\d{1,4}(\.\d)?$/;
const TURN_KEY = /^([a-z_]{1,24}|other)\|[a-z]{0,12}$/;
const SCHEMA = {
    v: 'n', matcher: /^[0-9a-f]{0,12}$/, set: /^[a-z]{2}$|^(balkans|europe)$/, pack: { serial: 'n', rows: 'n' }, trips: 'n', segments: 'n', bad_segments: 'n', hours: 'n', km: 'n',
    fixes: { nav: 'n', gnss: 'n' }, heading: { pairs: 'n', p50: 'n?', p90: 'n?', p99: 'n?' },
    tunnels: { spans: 'n', seconds: 'n', nav_hz: 'n', nav_gap_max_s: 'n', gnss_hz: 'n', map_status: { '*': [/^[A-Za-z0-9_]{1,24}$/, 'n'] } },
    variants: { '*': [/^(base|c1)$/, { captures: 'n', true: 'n', false: 'n', late: 'n', miss: 'n', lead_p10_s: 'n?', ended: { passed: 'n', lost: 'n', parallel: 'n', 'lost-nofix': 'n', 'route-drop': 'n', switch: 'n' },
        route_drop_true: 'n', by_turn: { '*': [TURN_KEY, { captures: 'n', false: 'n', late: 'n', route_drop: 'n', route_drop_true: 'n' }] } }] },
    turns: { samples: 'n', by: { '*': [TURN_KEY, 'n'] }, exact: 'n', steps: { '*': [/^[a-z]{0,12}$/, { '*': [NUM_KEY, 'n'] }] }, states: { '*': [/^(guiding|rerouting|none|other)$/, 'n'] },
        t_err: { '*': [/^[a-z]{0,12}\|(exact|parsed)$|^other\|parsed$/, { n: 'n', p10: 'n?', p50: 'n?', p90: 'n?' }] } },
};
/** The problems of x against the schema (keys, types, decimals). */
function schemaProblems(x, s, at, out) {
    if (s === 'n' || s === 'n?') {
        if (s === 'n?' && x === null) return out;
        if (typeof x !== 'number' || !isFinite(x)) out.push(at + ': not a number');
        else if (/\.\d{4,}/.test(String(x)) || /e/i.test(String(x))) out.push(at + ': 4 or more decimals');
        return out;
    }
    if (s instanceof RegExp) { if (typeof x !== 'string' || !s.test(x)) out.push(at + ': string ' + J(x)); return out; }
    if (!x || typeof x !== 'object' || Array.isArray(x)) { out.push(at + ': not an object'); return out; }
    if (s['*']) {
        Object.keys(x).forEach((k) => { if (!s['*'][0].test(k)) out.push(at + ': key ' + J(k)); schemaProblems(x[k], s['*'][1], at + '.' + k, out); });
        return out;
    }
    const want = Object.keys(s), have = Object.keys(x);
    if (J(want) !== J(have)) out.push(at + ': keys ' + J(have) + ' not ' + J(want));
    want.forEach((k) => { if (k in x) schemaProblems(x[k], s[k], at + '.' + k, out); });
    return out;
}

function hashTree(d) {
    const h = crypto.createHash('sha256');
    const walk = (x) => fs.readdirSync(x, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).forEach((e) => {
        const p = path.join(x, e.name);
        const st = fs.statSync(p);
        h.update(path.relative(d, p) + ' ' + st.mode + ' ' + st.mtimeMs + '\n');
        if (e.isDirectory()) walk(p); else h.update(fs.readFileSync(p));
    });
    walk(d);
    return h.digest('hex');
}

function checkPrivacy(d, ids) {
    const before = hashTree(d);
    const r = sh(['--data', d]);
    const after = hashTree(d);
    let out = null;
    try { out = JSON.parse(r.stdout); } catch (e) { out = null; }
    const probs = out ? schemaProblems(out, SCHEMA, '', []) : ['no JSON'];
    ok(out && !probs.length, '10 the output: only the schema\'s keys, numbers with 3 decimals at most, the keys of its tables as the schema allows', probs.slice(0, 6).join('; '));
    const text = r.stdout + r.stderr;
    const found = ids.filter((x) => text.indexOf(x) >= 0);
    ok(!found.length && !/\d{4}-\d{2}-\d{2}|\d{8}|car-[0-9a-f]{6}|syn:|10\.\d{3}/.test(text), '10 no trip or car id, no camera id, no date, no coordinate in stdout or stderr', found.join(' ') + ' ' + text.slice(0, 200));
    ok(before === after, '10 the data folder byte for byte (and mode, mtime) as before: the replay writes nothing');
    // the receiver's image's Node, when docker has it here (never pulled): the repo and the data read-only, no network
    const img = 'node:24-alpine';
    const have = cp.spawnSync('docker', ['image', 'inspect', img], { encoding: 'utf8' });
    if (have.status !== 0) { skip('10 under ' + img + ' (not on this machine; never pulled)'); return; }
    const dk = cp.spawnSync('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--user', process.getuid() + ':' + process.getgid(), '-v', ROOT + ':/src:ro',
        '-v', d + ':/data:ro', '-w', '/src', img, 'node', 'server/replay/main.js', '--data', '/data'], { encoding: 'utf8', timeout: 120000 });
    ok(dk.status === 0 && dk.stdout === r.stdout, '10 under ' + img + ' (read-only, no network): the same JSON', dk.status + ' ' + String(dk.stderr).slice(0, 200));
}

/* ======================= main ======================= */

function main() {
    const t0 = Date.now();
    const watchdog = setTimeout(() => { console.log('FAIL replay_check did not finish in 120 s'); process.exit(1); }, 120000);
    watchdog.unref();
    try {
        checkTurnColumns();
        checkFixes();
        const packObj = mainPack();
        const store = storeOf(packObj);
        const sim = simulate({ road: MAIN_ROAD, kmh: 50, tunnels: TUNNELS });
        const segs = segments(sim, { per: 1500 });
        const base = checkBase(store, sim, segs);
        const slowRoad = road(pt(-200, -3000), 0, [{ go: 1000 }]);
        const slowSim = simulate({ road: slowRoad, kmh: 8, maxS: 800 });
        const slow = engine(store, segments(slowSim));
        checkTruth(store, base, slow);
        checkTotals(base, sim);
        checkTruthRules();
        checkHeadingTunnels(base);
        const tt = checkTurns(store);
        // the command line's data: the main drive with its turns (2026-12-01), the slow one (another car, 2026-12-02), a trip without a
        // dated id (its first segment's clock: 2026-12-02), one of 2026-12-01 with a broken second segment and a variant file
        const segsT = segments(tt.simR, { per: 3000 });
        const slowSegs = segments(slowSim, { meta: { car: 'car-0b0b0b', trip: '20261202-070000-beef' } });
        const undated = segments(simulate({ road: slowRoad, kmh: 30, maxS: 300 }), { meta: { trip: 't0123456789ab', off_ms: 1796169600000 - 5000 } });
        const brokenTrip = [segments(simulate({ road: slowRoad, kmh: 30, maxS: 200 }), { meta: { trip: '20261201-090000-cafe' } })[0], Buffer.from('not gzip')];
        const d = dataDir(packObj, [
            { car: 'car-0a0a0a', trip: '20261201-080000-abcd', segs: segsT, variant: zlib.gzipSync('#catrec {}\n') },
            { car: 'car-0b0b0b', trip: '20261202-070000-beef', segs: slowSegs },
            { car: 'car-0a0a0a', trip: 't0123456789ab', segs: undated },
            { car: 'car-0a0a0a', trip: '20261201-090000-cafe', segs: brokenTrip },
        ]);
        checkC1(store, tt.simR, d);
        checkParity();
        const out = checkCli(d, store);
        ok(out && out.trips === 4 && out.segments === segsT.length + slowSegs.length + undated.length + 1 && out.bad_segments === 1,
            '9 trips 4, every segment read once (the variant file ~xxxxxxxx left out), the broken one counted bad', J(out && [out.trips, out.segments, out.bad_segments]));
        checkPrivacy(d, ['20261201-080000-abcd', '20261202-070000-beef', 't0123456789ab', '20261201-090000-cafe', 'car-0a0a0a', 'car-0b0b0b', 'abcd', 'beef', 'cafe']);
    } finally {
        TMP.forEach((x) => { try { fs.rmSync(x, { recursive: true, force: true }); } catch (e) { /* left */ } });
    }
    console.log((failed ? 'FAIL' : 'ok') + ' replay_check: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

module.exports = { pt, road, simulate, segments, packOf, storeOf, dataDir, HEADER };

if (require.main === module) main();
