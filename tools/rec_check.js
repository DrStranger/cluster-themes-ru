'use strict';
/**
 * rec_check.js - checks the trip recorder (Cat Clusters 0.29.0 «Самописец»): the segment format, the store, the signals
 * and the recorder itself.
 *
 *   node tools/rec_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure, on any uncaught exception and on any unhandled rejection.
 *   1. rec_format's columns: the pinned order of format 1 (62 data columns after utc_ms, mono_ms, fresh), types,
 *      decimals, units, the engine-unit ids and paces, the coordinates marked, everything frozen.
 *   2. Cells: decimals, "-0", |v| clamped under 1e15 (never an exponent), anything not a number empty, text cleaned
 *      (never a formula), a fuzz run.
 *   3. The fresh mask: bit i = column i, fixed width, most significant digit first, round trips.
 *   4. Lines, file names, trip and car ids (UTC dates, the clock floor, the machine id hashed).
 *   5. parseSegment: round trip, every structural error, cell and meta warnings, limits, hostile text and bytes never
 *      throw.
 *   6. rec_store: no disk in the constructor; start; the car id (machine id, car.json, random); add / list / read /
 *      markSent (deleted: no sent/) / markBad (bad/, queued again after an app update); index.json; frozen metas.
 *   7. Atomic writes: tmp 'wx' 0600 -> fsync -> close -> rename, one at a time, in order, 3 waiting at most;
 *      writeFileAtomic(Sync) leaves 0600 over an old 0644 file and no tmp behind.
 *   8. The ring: never over the cap, refused segments before unsent ones, oldest first, lost counted per trip.
 *   9. The flash full (ENOSPC / EDQUOT: smaller cap, one more try, then 'no_space'; after an ENOSPC the cap comes back
 *      10 minutes on, an EDQUOT keeps it) and other write errors ('write').
 *  10. Startup: tmp/ emptied, junk dropped, the counter, stale tmp siblings of other processes.
 *  11. A process killed (SIGKILL) at each step of a write: q/ never holds a partial file; tmp/ is emptied at the next
 *      start.
 *  12. A process exiting at each step of a write: flushSync writes the segment under the same name, the waiting ones and
 *      the open one; no partial file, no second copy, tmp/ empty; also an exit before start() finished.
 *  13. wipe.
 *  14. Never throws: throwing fs, zlib, log and listeners; callbacks called twice; garbage arguments.
 *  15. Timing (information only): a row's cells and line, gzip of a 60 s segment.
 * The recorder (shared/rec_signals.js, shared/recorder.js; a virtual clock, the real SignalHub over a stand-in signals.js):
 *  16. kit/car.js exports gearOf / stageOf.
 *  17. Decoders: every field with sample structs, "no value" markers, missing members, enum names and numbers, the car's
 *      units (psi, F), the gear sources, BasicDataSet; never writing the struct (R12, deep-frozen and trapped structs);
 *      every column has one source; a fuzz run; the log's shapes keep no value.
 *  18. Hold rules: E values kept for minutes, emptied by "no value" and by their provider going away; U values held
 *      max(10 s, 4 x pace); boost in two columns (S1); the gearbox oil rule.
 *  19. The fresh mask and meta.upd.
 *  20. Trips: the vehicle state (7 opens, 12 ends), rpm alone, the 120 s end on freshness (R7), 60 s segments, a clock
 *      set (cut, new offset), a sleep (/proc/uptime; ends, forgets, onWake, reads the getters again), no /proc/uptime, an
 *      unset clock, recOn off and on (the getters read again; the notify-only fields, app.json "s" without "r", taken
 *      back as kept since the last sleep, T2-1), never an empty segment, the exit. 20b: a provider gone (cut after 2 s,
 *      at most once in 10 s; ends standing). The stand-in signals.js has a getter only where app.json asks for one.
 *      20c (0.30.0): THIS TRIP's drives (vehicle_state.js DriveSpan) are the recorder's trips: its numbers are the
 *      recorder's, and one scenario fed to both gives the same starts and ends (a red light, an auto start/stop halt
 *      in D, parked in P, a sleep and a start right after the wake or 20 s after it, a vehicle state 10 held over a
 *      sleep, the clock set back while driving, no /proc/uptime, a switch-off state).
 *  21. Hooks: want()'s gate and paces, the boost rule, put() into the right columns, poll's wake, never a throw.
 *  22. view(): its fields, states, the uploader's view field by field, gps, onChange at most once a second.
 *  23. Privacy (R4): a key and a position canary never in the log or the view; shapes, rates, process.versions.
 *  24. The new GPS interfaces lazily (R1): never while off, after the startup watches (looked at again for later
 *      ones), once; with one native queue the engines' subscriptions come first (and a control that shows the trap); an
 *      init that never settles: the rows go on, what waits behind it (hub.call, GPSData, a later watch) is shown as it
 *      is, the watchdog flags it, and the breaker file skips them at the next start (cleared by a toggle or a new
 *      version).
 *  25. Off means idle (S4): no timer, no decoding, no folder; on at run time reads the steady values once.
 *  26. With the real store: whole segments in q/, the exit flush. 27. sendNow, wipe. 28. Never throws.
 *  29. Node 8: no newer syntax or library call in the recorder's files. 30. Timing (information only).
 *  31. The 100 ms beat (T2-2): ten rows a second with every timer late (a busy loop), no burst after a stall, and on
 *      this Node's real timers under a 30 % load (under node:8.16.2 its setInterval gave 8.4).
 *  32. The car's clock (shared/car_clock.js, 0.30.0): the offset from KombiIF statusShowTimeDate by the full date (+60,
 *      +120, -300, +330, +780 and -660 at a year's turn; the F40's own bytes of Dec 13 2026: +60), to a quarter hour;
 *      refused: an even status, 15, the head unit's clock before 2026, a field out of range, an offset past -12 / +14;
 *      the zone set by hand before 0.30.0 (10012 met by the car's +60: the car's from then on; 180 against +60: the
 *      hand-set one stays, the page's «взять их» takes the car's; 10014, the old default, and -9999: the car's at once),
 *      kept in clock.json (a broken one is none), nothing known: null; where the sun is (the zone set by hand, the one
 *      zone of the car's offset, kept over summer time); the log; never a throw. The recorder's tz_min from it: none
 *      without a clock, a new offset from the next segment on, no cut. After the review: a kept +60 whose zone has +120
 *      after the clocks went forward is none (--:--), not an hour behind; of two zones the one with summer time (a first
 *      +120 in July: Central Europe; Eastern Europe all year), less one the car's own history rules out (Kaliningrad's
 *      +120 all year); after «взять их» the sun by the car's zone, not the hand-set one; nothing known: no place.
 *  33. (0.31.0) The runs in the meta (shared/runs.js -> recorder.addRun -> meta.runs): kept while on with a trip open,
 *      the next closed segment's (its m0 may lie before the segment), parseSegment keeps them; off or no trip: nothing;
 *      a ninth pushes the first out (one log line a trip); 0-60mph never. rec_format cleanMeta: a good run as it is,
 *      every bad field dropped with a 'meta' / 'runs' warning, not a list [] and the warning, none [] and no warning,
 *      more than 8 the first 8; no prototype touched. RUN frozen, the rules runs.js times by.
 *  34. (0.33.0) The link made outside (TripRecorder.uplink, then opts.store + opts.uplink, as main.js makes it) = the link
 *      the recorder makes itself, over a whole day (start, a trip, «Отправить сейчас», the page, setHost, a sleep, a
 *      second trip, forget, reconnect, the exit): the uploader's arguments but functions, carId() and tripOpen() at each
 *      step, the uploader's calls, the segments, the view; one uploader made, not two; uplink() never throws.
 *  35. (0.33.0) The cameras' GPS watch breaker (<data>/.cams-poswatch, shared/position.js): of this version, Positioning
 *      and GPSData not watched (one line); another version's or none: watched; recording off and on removes it when it
 *      was why (K-4), never when the recorder's own was; recording off at the start: the file untouched.
 *  36. (0.36) The turn columns and the car's motion: the recorder's turn source (setTurnSource, waze.js turnNow()) read
 *      each tick, a sample only for another object (13 fresh bits) or none any more (empty once), none at the start;
 *      the cells (left 300 m, "1,5 km" 1.5km, "½ mi" 0.5mi, a v2 roundabout, 'none'); a throwing source; off: never
 *      read; after a sleep sampled again; nav.js missing: the cells stay empty; yaw_dps and indicator held (rule E);
 *      a 62-column segment of 0.35 parses with this rec_format, a 0.36 one with Receiver 0.32.0's (git show 7d1ddee,
 *      info when git is not there).
 * Node 8 or later: ES2017 and Node 8 APIs only (it is meant to run under node:8.16.2 too). Data in a temporary folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const childProcess = require('child_process');

const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
// the car's layout: a shared file's require('./kit/x') is kit/runtime/x here
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(ROOT, 'kit', 'runtime', m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const F = require(path.join(SHARED, 'rec_format.js'));
const RecStore = require(path.join(SHARED, 'rec_store.js'));
const RecSignals = require(path.join(SHARED, 'rec_signals.js'));
const TripRecorder = require(path.join(SHARED, 'recorder.js'));
const VehicleState = require(path.join(SHARED, 'vehicle_state.js'));
const SignalHub = require(path.join(SHARED, 'signal_hub.js'));
const sensors = require(path.join(SHARED, 'sensors.js'));
const Car = require(path.join(ROOT, 'kit', 'runtime', 'car.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const CHILD = process.argv[2] === '--child';

/* ---------------- helpers ---------------- */

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
}
const problems = [];
if (!CHILD) {
    process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
    process.on('unhandledRejection', (e) => { failed++; problems.push(String(e && e.stack || e)); console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, ms) {
    const until = Date.now() + (ms || 3000);
    while (Date.now() < until) {
        let v = false;
        try { v = cond(); } catch (e) { v = false; }
        if (v) return true;
        await sleep(3);
    }
    return false;
}
function rmrf(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) {
        fs.readdirSync(p).forEach((n) => rmrf(path.join(p, n)));
        try { fs.rmdirSync(p); } catch (e) { /* best effort */ }
    } else { try { fs.unlinkSync(p); } catch (e) { /* best effort */ } }
}
function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach((k) => deepFreeze(o[k])); }
    return o;
}
function prng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const ls = (d) => { try { return fs.readdirSync(d).sort(); } catch (e) { return []; } };
const modeOf = (p) => { try { return fs.statSync(p).mode & 0o777; } catch (e) { return -1; } };
const gunzipParse = (p) => { try { return F.parseSegment(zlib.gunzipSync(fs.readFileSync(p))); } catch (e) { return { ok: false, error: 'gunzip ' + e.message }; } };
const idle = (s) => waitFor(() => s.stats().pending === 0 && !s._idx.saving && !s._idx.dirty && !s._wiping);

let TMP = null;
let dirCount = 0;
const newDir = () => { const d = path.join(TMP, 'd' + (++dirCount)); fs.mkdirSync(d); return d; };
const NOW0 = 1797000000000;   // 2026-12-13, a trusted wall clock
const quietLog = () => { const lines = []; const f = (m) => lines.push(String(m)); return { lines, info: f, warn: f, error: f, debug: f }; };

function texts(c) {
    return ['D', 'S', 'M', 'P', 'R', 'N', 'COMFORT', 'SPORT_PLUS', 'ECO_PRO', 'MATCHED'][Math.floor(c * 10)];
}
function valueFor(col, rnd) {
    const r = rnd();
    if (r < 0.05) return null;
    if (col.type === 'text') return texts(rnd());
    if (col.type === 'int') return Math.floor(rnd() * 12) - 1;
    return (rnd() - 0.3) * 300;
}
/** rows rows of random values (seeded): the cells, the lines, and the body. */
function mkRows(rows, seed) {
    const rnd = prng(seed || 1);
    const lines = [], cells = [];
    for (let i = 0; i < rows; i++) {
        const c = F.COLUMNS.map((col) => F.cell(col, valueFor(col, rnd)));
        const flags = F.COLUMNS.map(() => rnd() < 0.3);
        cells.push(c);
        lines.push(F.rowLine(NOW0 + i * 100 + 0.4, 5000 + i * 100 + 0.7, F.freshHex(flags, F.COLUMNS.length), c));
    }
    return { lines, cells, body: F.segmentBody(F.KEYS, lines) };
}
const TRIP = '20261213-120000-ab12';
function mkSeg(trip, seq, rows, extra, seed) {
    const r = mkRows(rows, seed === undefined ? seq + 1 : seed);
    const meta = { v: 1, trip, seq, final: false, why: 'time', app: '0.29.0', node: 'v8.16.2', boot: '', clock: 'ok', off_ms: NOW0 - 5000,
        tz_min: 180, mono0: 5000, mono1: 5000 + rows * 100, rows, cols: F.LEAD_COLS.length + F.COLUMNS.length, upd: { speed_kmh: rows, rpm: rows - 1 } };
    if (extra) Object.keys(extra).forEach((k) => { meta[k] = extra[k]; });
    return { meta: deepFreeze(meta), body: r.body };
}

/** A real fs with every call recorded and any method replaceable: hooks[m](args, real, w). */
function wrapFs(hooks) {
    const w = { ops: [], fdPath: {} };
    const ASYNC = ['mkdir', 'readFile', 'readdir', 'stat', 'unlink', 'rename', 'open', 'write', 'fsync', 'close'];
    ASYNC.concat(ASYNC.map((m) => m + 'Sync')).forEach((m) => {
        w[m] = function () {
            const args = Array.prototype.slice.call(arguments);
            const shown = args.filter((a) => typeof a !== 'function' && !Buffer.isBuffer(a));
            w.ops.push({ m, args: shown });
            if (m === 'open' && typeof args[args.length - 1] === 'function') {
                const cb = args[args.length - 1];
                const p = args[0];
                args[args.length - 1] = (err, fd) => { if (!err) { w.fdPath[fd] = p; w.ops.push({ m: 'opened', args: [p, fd] }); } cb(err, fd); };
            }
            if (hooks && hooks[m]) return hooks[m](args, fs[m].bind(fs), w);
            const r = fs[m].apply(fs, args);
            if (m === 'openSync') { w.fdPath[r] = args[0]; w.ops.push({ m: 'opened', args: [args[0], r] }); }
            return r;
        };
    });
    return w;
}

/* ---------------- 1. columns ---------------- */

const PINNED = ['speed_kmh', 'rpm', 'g_long', 'g_lat', 'boost_fes_kpa', 'boost_dme_kpa', 'torque_nm', 'power_pct', 'torque_pct',
    'gear', 'lever', 'program', 'drive_mode', 'vstate',
    'coolant_temp_c', 'oil_temp_c', 'ambient_temp_c', 'fuel_l', 'range_km', 'odo_km', 'gearbox_oil_temp_c', 'awd_rear_pct', 'rev_max_rpm',
    'tyre_press_fl_bar', 'tyre_press_fr_bar', 'tyre_press_rl_bar', 'tyre_press_rr_bar', 'tyre_temp_fl_c', 'tyre_temp_fr_c', 'tyre_temp_rl_c', 'tyre_temp_rr_c',
    'oil_press_bar', 'boost_target_kpa', 'intake_temp_c', 'charge_air_temp_c', 'exhaust_temp_c', 'battery_v', 'radiator_out_temp_c', 'rear_axle_temp_c',
    'oil_level_l', 'fuel_pct', 'baro_kpa', 'fuel_rail_bar', 'lambda', 'ign_deg', 'knock_deg', 'brake_press_bar', 'rear_torque_nm', 'xdrive_load_pct', 'rev_limit_rpm',
    'lat', 'lon', 'alt_m', 'heading_deg', 'map_status', 'gnss_lat', 'gnss_lon', 'gps_fix', 'gps_dr', 'gnss_heading_raw', 'gnss_speed_raw', 'gnss_height_raw'];
// appended in 0.36 (format 1 grows only at its end): the route's next turn, then the car's yaw rate and indicators
const APPENDED = ['turn', 'turn_dist', 'turn_m', 'turn_m_exact', 'turn_step_m', 'turn_age_ms', 'turn_exit_deg', 'turn_angle', 'turn_side', 'route_state',
    'turn_src', 'turn2', 'turn2_gap_m', 'yaw_dps', 'indicator', 'turn_m_sent', 'turn_m_sent_exact', 'turn_m_sent_age_ms'];
const ALL_KEYS = PINNED.concat(APPENDED);
const DEC = { speed_kmh: 1, rpm: 0, g_long: 3, g_lat: 3, boost_fes_kpa: 1, boost_dme_kpa: 1, ambient_temp_c: 1, awd_rear_pct: 1, tyre_press_fl_bar: 2,
    oil_press_bar: 2, battery_v: 2, oil_level_l: 2, baro_kpa: 1, lambda: 3, ign_deg: 1, knock_deg: 1, brake_press_bar: 1, lat: 6, lon: 6, alt_m: 1,
    heading_deg: 1, gnss_lat: 6, gnss_lon: 6, turn_m: 4, turn_step_m: 4, yaw_dps: 2 };
const UDS = { boost_dme_kpa: ['boost', null], gearbox_oil_temp_c: ['gearboxOil', 5000], oil_press_bar: ['oilPressure', 2000], boost_target_kpa: ['boostTarget', 2000],
    intake_temp_c: ['intake', 2000], charge_air_temp_c: ['chargeAirTemp', 5000], exhaust_temp_c: ['exhaustTemp', 5000], battery_v: ['batteryVoltage', 10000],
    radiator_out_temp_c: ['radiatorOutTemp', 10000], rear_axle_temp_c: ['rearAxleTemp', 10000], oil_level_l: ['oilLevel', 60000], fuel_pct: ['fuelPct', 10000],
    baro_kpa: ['baro', 0], fuel_rail_bar: ['fuelRail', 0], lambda: ['lambda', 0], ign_deg: ['ignitionTiming', 0], knock_deg: ['knockRetard', 0],
    brake_press_bar: ['brakePressure', 0], rear_torque_nm: ['rearTorque', 0], xdrive_load_pct: ['xdriveClutchLoad', 0], rev_limit_rpm: ['revLimit', 0] };

function checkColumns() {
    ok(JSON.stringify(F.KEYS.slice(0, 62)) === JSON.stringify(PINNED), '1 format 1 column order is pinned (the 62 data columns of 0.29 .. 0.35 first)', F.KEYS.join(','));
    ok(JSON.stringify(F.KEYS.slice(62)) === JSON.stringify(APPENDED), '1 0.36 appends 18 columns, in this order: ' + APPENDED.join(' '), F.KEYS.slice(62).join(','));
    ok(F.COLUMNS.length === 80 && F.FRESH_LEN === 20 && JSON.stringify(F.LEAD_COLS) === '["utc_ms","mono_ms","fresh"]' && JSON.stringify(F.TIME_COLS) === '["utc_ms","mono_ms"]',
        '1 lead columns utc_ms, mono_ms, fresh; 80 data columns, the fresh mask is 20 hex digits');
    const h = F.header().split(',');
    ok(h.length === 83 && h[0] === 'utc_ms' && h[1] === 'mono_ms' && h[2] === 'fresh' && h.slice(3).join() === ALL_KEYS.join(), '1 the header is the full set (83 names)');
    const grp = { yaw_dps: 'fast', indicator: 'state' };
    const gBad = APPENDED.filter((k) => F.BY_KEY[k].group !== (grp[k] || 'gps') || F.BY_KEY[k].geo);
    ok(!gBad.length, '1 the turn columns are group gps (kept out of RaceBox files), yaw_dps fast, indicator state; none marked geo', gBad.join());
    const bad = F.COLUMNS.filter((c) => !F.COL_RE.test(c.key) || F.TYPES.indexOf(c.type) < 0 || !(c.dec >= 0 && c.dec <= 6 && Math.floor(c.dec) === c.dec) ||
        (c.type !== 'num' && c.dec !== 0) || F.GROUPS.indexOf(c.group) < 0 || typeof c.unit !== 'string' || !c.label || !/[а-яё]/i.test(c.ru));
    ok(!bad.length, '1 every column: a valid key, type, decimals (0 for int and text), group, unit, English and Russian label', bad.map((c) => c.key).join());
    ok(new Set(F.KEYS).size === F.KEYS.length, '1 keys are unique');
    const dec = F.COLUMNS.filter((c) => (DEC[c.key] !== undefined ? DEC[c.key] : (c.key.indexOf('tyre_press') === 0 ? 2 : 0)) !== c.dec);
    ok(!dec.length, '1 decimals as the contract table says', dec.map((c) => c.key + '=' + c.dec).join());
    ok(['throttle_pct', 'pedal_raw', 'boost_kpa', 'boost_src'].every((k) => !F.BY_KEY[k]) && F.BY_KEY.boost_fes_kpa && F.BY_KEY.boost_dme_kpa,
        '1 no pedal columns (AcceleratorPedal deferred), boost in two columns boost_fes_kpa / boost_dme_kpa');
    ok(F.COLUMNS.filter((c) => c.geo).map((c) => c.key).join() === 'lat,lon,gnss_lat,gnss_lon', '1 the four coordinate columns are marked geo');
    const udsBad = F.COLUMNS.filter((c) => {
        const u = UDS[c.key];
        return u ? !(c.uds === u[0] && c.pace === u[1]) : c.uds !== undefined;
    });
    ok(!udsBad.length, '1 engine-unit columns carry their hook id and the recorder\'s pace', udsBad.map((c) => c.key).join());
    const types = { gear: 'int', vstate: 'int', gps_fix: 'int', gps_dr: 'int', gnss_heading_raw: 'int', gnss_speed_raw: 'int', gnss_height_raw: 'int',
        lever: 'text', program: 'text', drive_mode: 'text', map_status: 'text',
        turn: 'text', turn_dist: 'text', turn_m_exact: 'int', turn_age_ms: 'int', turn_exit_deg: 'int', turn_angle: 'int', turn_side: 'text', route_state: 'text',
        turn_src: 'text', turn2: 'text', indicator: 'text', turn_m_sent_exact: 'int', turn_m_sent_age_ms: 'int' };
    ok(F.COLUMNS.every((c) => (types[c.key] || 'num') === c.type), '1 types: 13 int, 11 text, the rest num');
    ok(F.KEYS.every((k, i) => F.INDEX[k] === i && F.BY_KEY[k] === F.COLUMNS[i]), '1 BY_KEY / INDEX agree with COLUMNS');
    let frozen = Object.isFrozen(F.COLUMNS) && F.COLUMNS.every(Object.isFrozen) && Object.isFrozen(F.BY_KEY) && Object.isFrozen(F.KEYS) && Object.isFrozen(F.INDEX);
    try { F.COLUMNS[0].dec = 5; } catch (e) { /* strict: throws */ }
    try { F.COLUMNS.push({ key: 'x' }); } catch (e) { /* strict: throws */ }
    frozen = frozen && F.COLUMNS[0].dec === 1 && F.COLUMNS.length === 80;
    ok(frozen, '1 COLUMNS, its entries, KEYS, BY_KEY and INDEX are frozen (no one can change the contract at run time)');
    ok(F.CAR_RE.test('car-3f9a2c') && !F.CAR_RE.test('Car-1') && !F.CAR_RE.test('-car') && !F.CAR_RE.test('car_1') && !F.CAR_RE.test('a'.repeat(33)),
        '1 CAR_RE');
    ok(F.TRIP_RE.test('20261215-083012-3f9a') && F.TRIP_RE.test('t0123456789ab') && !F.TRIP_RE.test('t_123456') && !F.TRIP_RE.test('../etc') &&
        !F.TRIP_RE.test('-abcdef') && !F.TRIP_RE.test('abcde') && !F.TRIP_RE.test('a'.repeat(65)), '1 TRIP_RE');
    ok(F.COL_RE.test('speed_kmh') && !F.COL_RE.test('Speed') && !F.COL_RE.test('_x') && !F.COL_RE.test('a'.repeat(49)) && !F.COL_RE.test('a-b'), '1 COL_RE');
    ok(F.CLOCK_FLOOR_MS === Date.UTC(2026, 0, 1) && F.VERSION === 1, '1 the clock floor is 2026-01-01Z; format version 1');
}

/* ---------------- 2. cells ---------------- */

function checkCells() {
    const C = (k, v) => F.cell(k, v);
    const cases = [
        ['speed_kmh', 87.25, '87.3'], ['speed_kmh', 0, '0.0'], ['speed_kmh', -0, '0.0'], ['speed_kmh', -0.04, '0.0'], ['speed_kmh', -0.05, '-0.1'],
        ['g_lat', -0.0004, '0.000'], ['g_lat', -0.0006, '-0.001'], ['g_lat', 1.23456, '1.235'], ['rpm', 2499.5, '2500'], ['rpm', -0.4, '0'],
        ['lat', 55.7558261, '55.755826'], ['lon', -37.6173, '-37.617300'], ['gear', 3.7, '4'], ['gear', -1, '-1'], ['vstate', 10, '10'],
        ['speed_kmh', NaN, ''], ['speed_kmh', Infinity, ''], ['speed_kmh', -Infinity, ''], ['speed_kmh', null, ''], ['speed_kmh', undefined, ''],
        ['speed_kmh', '12', ''], ['speed_kmh', true, ''], ['speed_kmh', {}, ''], ['speed_kmh', [5], ''],
        ['rpm', 1e21, '999999999999999'], ['rpm', 1e300, '999999999999999'], ['rpm', -1e300, '-999999999999999'], ['lat', 5e20, '999999999999999.000000'],
        ['lever', 'D', 'D'], ['lever', 'D1', 'D1'], ['drive_mode', 'SPORT PLUS', 'SPORT_PLUS'], ['drive_mode', '=cmd|calc', '_cmd_calc'], ['drive_mode', '+1', '_1'],
        ['drive_mode', '-2', '_2'], ['drive_mode', '@SUM', '_SUM'], ['drive_mode', 'Спорт', '_____'], ['drive_mode', 'a,b\nc"d', 'a_b_c_d'], ['drive_mode', 'x'.repeat(40), 'x'.repeat(24)],
        ['map_status', 3, '3'], ['map_status', -1, '_1'], ['map_status', true, 'true'], ['map_status', null, ''], ['map_status', {}, ''], ['map_status', '', ''],
        ['map_status', 'MATCHED:1.5', 'MATCHED:1.5'], ['nope', 5, '']];
    const wrong = cases.filter((c) => C(c[0], c[1]) !== c[2]).map((c) => c[0] + '(' + String(c[1]).slice(0, 12) + ')=' + JSON.stringify(C(c[0], c[1])) + ' want ' + c[2]);
    ok(!wrong.length, '2 cells: ' + cases.length + ' cases (decimals, -0, clamp, empty for non-numbers, text cleaned)', wrong.join('; '));
    ok(F.cell(F.BY_KEY.speed_kmh, 1) === '1.0' && F.cell(deepFreeze({ type: 'num', dec: 2 }), 1) === '1.00' && F.cell({ type: 'int', dec: 3 }, 2.6) === '3' &&
        F.cell(null, 1) === '' && F.cell(42, 1) === '' && F.cell({ type: 'num', dec: 99 }, 1.6) === '2', '2 cell() takes a column object or key; garbage columns give empty cells');
    const getter = { get type() { throw new Error('boom'); } };
    ok(F.cell(getter, 1) === '', '2 cell() never throws (a throwing column object)');
    // fuzz: never throws, always matches the column's pattern
    const rnd = prng(7);
    const odd = [NaN, Infinity, -Infinity, -0, 0, 1e21, -1e21, 1e-7, -1e-7, 5e-324, Number.MAX_VALUE, -Number.MAX_VALUE, 0.5, 1.5, 2.5, -2.5, 1.005, 123456789.123456789,
        '', 'x', '=1+2', null, undefined, true, false, {}, [], () => 1, Symbol('s'), 'Ω≈ç√', '\u0000', '\ud800'];
    let bad = 0, threw = 0, sample = '';
    for (let i = 0; i < 30000; i++) {
        const col = F.COLUMNS[Math.floor(rnd() * F.COLUMNS.length)];
        const r = rnd();
        const v = r < 0.3 ? odd[Math.floor(rnd() * odd.length)] : r < 0.6 ? (rnd() - 0.5) * Math.pow(10, Math.floor(rnd() * 30) - 8) : r < 0.8 ? Math.floor((rnd() - 0.5) * 1e6) : String.fromCharCode(Math.floor(rnd() * 0xffff)).repeat(Math.floor(rnd() * 30));
        let s;
        try { s = F.cell(col, v); } catch (e) { threw++; continue; }
        const dec = col.type === 'int' ? 0 : col.dec;
        const good = s === '' || (col.type === 'text' ? F.TEXT_RE.test(s) : (F.NUM_RE.test(s) && (dec ? s.split('.')[1].length === dec : s.indexOf('.') < 0) && s !== '-0' && !/^-0\.0+$/.test(s) && s.indexOf('e') < 0));
        if (!good) { bad++; if (!sample) sample = col.key + ' ' + String(v) + ' -> ' + s; }
    }
    ok(!threw && !bad, '2 fuzz: 30000 random values never throw and every cell matches its column\'s pattern', threw + ' threw, ' + bad + ' bad: ' + sample);
    ok(['=', '+', '-', '@'].every((c) => F.textCell(c + 'x').charAt(0) === '_'), '2 a text cell never starts with = + - @ (no spreadsheet formula)');
}

/* ---------------- 3. fresh ---------------- */

function checkFresh() {
    const n = F.COLUMNS.length;
    const none = F.freshHex([], n), all = F.freshHex(F.COLUMNS.map(() => true), n);
    const only = (i) => { const f = []; f[i] = 1; return F.freshHex(f, n); };
    ok(none === '00000000000000000000' && all === 'ffffffffffffffffffff', '3 width 20: none ' + none + ', all 80 ' + all);
    ok(only(0) === '00000000000000000001' && only(1) === '00000000000000000002' && only(4) === '00000000000000000010' && only(61) === '00002000000000000000' &&
        only(79) === '80000000000000000000', '3 bit i = column i, most significant digit first (bit 0 speed_kmh is the last digit\'s 1)', only(0) + ' ' + only(61) + ' ' + only(79));
    const rnd = prng(3);
    let bad = 0;
    for (let k = 0; k < 2000; k++) {
        const f = F.COLUMNS.map(() => rnd() < 0.4);
        const hex = F.freshHex(f, n);
        const back = F.freshBits(hex, n);
        if (hex.length !== 20 || !F.FRESH_RE.test(hex) || back.some((b, i) => b !== f[i]) || parseInt(hex.slice(-7), 16) !== f.slice(0, 28).reduce((s, b, i) => s + (b ? Math.pow(2, i) : 0), 0)) bad++;
    }
    ok(!bad, '3 2000 random masks round trip (and read as a hex number, bit i is column i)', String(bad));
    ok(!F.freshHas('xyz', 0) && !F.freshHas(null, 0) && !F.freshHas('1', -1) && !F.freshHas('1', 4) && F.freshHas('1', 0) && !F.freshHas('1'.repeat(40), 0) &&
        F.freshHex(null) === '0' && F.freshHex([1, 1, 1, 1, 1]) === '1f' && F.freshHex(deepFreeze([true]), 1) === '1', '3 malformed masks read as not fresh; frozen flags; default width from flags');
}

/* ---------------- 4. lines, names, ids ---------------- */

function checkLinesNames() {
    const cells = deepFreeze(['1.0', '', 'D']);
    ok(F.rowLine(NOW0 + 0.6, 5000.9, 'a1', cells) === (NOW0 + 1) + ',5000,a1,1.0,,D', '4 rowLine: utc rounded, mono floored, the cells joined (frozen input)');
    ok(F.rowLine(null, 1, '0', []) === ',1,0' && F.rowLine(NaN, 1, 'zz', ['']) === ',1,0,' && F.rowLine(-5, -1, '0', ['x']) === ',0,0,x',
        '4 rowLine: utc empty while unset, a malformed fresh is 0');
    const meta = deepFreeze({ v: 1, car: 'car-abc123', trip: TRIP, seq: 0, s: 'a\nb\u2028c', upd: { rpm: 3 } });
    const ml = F.metaLine(meta);
    ok(ml.indexOf('#catrec {') === 0 && ml.indexOf('\n') < 0 && JSON.parse(ml.slice(8)).s === 'a\nb\u2028c', '4 metaLine: one line, JSON after "#catrec "');
    const circ = {}; circ.self = circ;
    ok(F.metaLine(circ) === '#catrec {}' && F.metaLine(null) === '#catrec {}' && F.metaLine('x') === '#catrec {}', '4 metaLine never throws (circular, null, string)');
    ok(F.header(['rpm', 'Bad', 'utc_ms', 'x_1']) === 'utc_ms,mono_ms,fresh,rpm,x_1' && F.header() === F.LEAD_COLS.concat(F.KEYS).join(','), '4 header: given keys (bad and lead names dropped) or the full set');
    const seg = F.segmentText(meta, ['rpm'], ['1,2,0,3', '4,5,0,6']);
    ok(seg === ml + '\nutc_ms,mono_ms,fresh,rpm\n1,2,0,3\n4,5,0,6\n' && F.segmentBody(['rpm'], []) === 'utc_ms,mono_ms,fresh,rpm\n', '4 segmentText / segmentBody: LF after every line');
    const nm = F.segmentName(42, TRIP, 7);
    ok(nm === '00000042_' + TRIP + '_000007.csv.gz' && F.NAME_RE.test(nm) && JSON.stringify(F.parseName(nm)) === JSON.stringify({ n: 42, trip: TRIP, seq: 7 }), '4 segmentName / parseName round trip', nm);
    const badNames = [[-1, TRIP, 0], [1e8, TRIP, 0], [1.5, TRIP, 0], [1, TRIP, 1e6], [1, TRIP, -1], [1, 't_12345678', 0], [1, '../../etc', 0], [1, 'abc', 0], [1, null, 0], ['1', TRIP, 0]];
    ok(badNames.every((a) => F.segmentName(a[0], a[1], a[2]) === null), '4 segmentName: null for a bad n, trip or seq');
    const badParse = ['../00000001_' + TRIP + '_000001.csv.gz', '00000001_' + TRIP + '_000001.csv.gz/..', '0000001_' + TRIP + '_000001.csv.gz', '00000001_' + TRIP + '_000001.csv',
        '00000001_' + TRIP + '_000001.csv.gz.tmp', '00000001_t_123456_000001.csv.gz', '00000001_../../car_000001.csv.gz', '00000001_..%2f..%2fx_000001.csv.gz', '', null, 5,
        'x'.repeat(5000), '00000001_' + TRIP + '_000001.csv.gz\n'];
    ok(badParse.every((n) => F.parseName(n) === null), '4 parseName: traversal, wrong widths, tmp names, junk -> null');
    const t1 = F.tripId(Date.UTC(2026, 11, 15, 8, 30, 12, 999), true, 'ABCDEF0123456789');
    ok(t1 === '20261215-083012-abcd', '4 tripId with the clock trusted: UTC date-time and 4 hex', t1);
    const t2 = F.tripId(Date.UTC(2023, 7, 18), true, '0123456789ab'), t3 = F.tripId(NOW0, false, '0123456789abcdef'), t4 = F.tripId(NOW0, true, 'zz'), t5 = F.tripId(1e20, true);
    ok(t2 === 't0123456789ab' && t3 === 't0123456789ab' && /^\d{8}-\d{6}-[0-9a-f]{4}$/.test(t4) && /^t[0-9a-f]{12}$/.test(t5),
        '4 tripId: "t" + 12 hex before the clock floor or with the clock unset; random hex when none given', [t2, t3, t4, t5].join(' '));
    const tr = []; for (let i = 0; i < 200; i++) tr.push(F.tripId(NOW0 + i * 7777777, i % 2 === 0));
    ok(tr.every((t) => F.TRIP_RE.test(t)), '4 every trip id matches TRIP_RE');
    const mid = '0123456789abcdef0123456789abcdef';
    const c1 = F.carIdFromMachine(mid + '\n'), c2 = F.carIdFromMachine(Buffer.from(mid)), c3 = F.carIdFromMachine('fedcba9876543210fedcba9876543210');
    ok(c1 && c1 === c2 && c1 !== c3 && /^car-[0-9a-f]{6}$/.test(c1) && F.CAR_RE.test(c1) && c1.indexOf(mid.slice(0, 6)) < 0,
        '4 carIdFromMachine: the same machine id gives the same car id (trimmed), another gives another, the id itself is not in it', c1 + ' ' + c3);
    ok([null, '', 'hello world', '0'.repeat(32), 'x'.repeat(100), {}, 42].every((v) => F.carIdFromMachine(v) === null), '4 carIdFromMachine: null for anything not a machine id');
    ok(F.carId('3F9A2C77') === 'car-3f9a2c' && /^car-[0-9a-f]{6}$/.test(F.carId('zz')) && /^car-[0-9a-f]{6}$/.test(F.carId()), '4 carId from hex, random when none');
}

/* ---------------- 5. parseSegment ---------------- */

function checkParse() {
    const s = mkSeg(TRIP, 3, 600, { final: true, why: 'end' }, 11);
    const meta = Object.assign({}, s.meta, { car: 'car-abc123', n: 17, lost: 2 });
    const text = F.metaLine(meta) + '\n' + s.body;
    const rows = mkRows(600, 11);
    const r = F.parseSegment(text);
    ok(r.ok && r.error === null && !r.errors.length && !r.warnings.length, '5 a 600-row segment parses with no error or warning', JSON.stringify(r.errors.concat(r.warnings)).slice(0, 200));
    ok(r.ok && r.cols.join() === F.LEAD_COLS.concat(F.KEYS).join() && r.rows.length === 600 && r.rows.every((row, i) => row.slice(3).join() === rows.cells[i].join() && row.join() === rows.lines[i]),
        '5 round trip: header and every cell as written');
    ok(r.ok && r.meta.car === 'car-abc123' && r.meta.trip === TRIP && r.meta.seq === 3 && r.meta.n === 17 && r.meta.final === true && r.meta.why === 'end' && r.meta.lost === 2 &&
        r.meta.clock === 'ok' && r.meta.tz_min === 180 && r.meta.rows === 600 && r.meta.upd.speed_kmh === 600, '5 the meta comes back');
    const rb = F.parseSegment(Buffer.from(text, 'utf8'));
    ok(rb.ok && rb.rows.length === 600, '5 a Buffer parses the same');
    ok(r.ok && F.cellNumber(r.rows[0][1]) === 5000 && F.cellNumber('') === null && F.cellNumber('1e5') === null && F.cellNumber('-1.25') === -1.25 && F.cellNumber(null) === null,
        '5 cellNumber');

    const ml = (m) => '#catrec ' + JSON.stringify(m);
    const good = { v: 1, car: 'car-abc123', trip: TRIP, seq: 0 };
    const H = 'utc_ms,mono_ms,fresh,rpm,lever';
    const okBody = H + '\n1,2,0,3,D\n';
    const big = 'x'.repeat(17 * 1048576);
    const errs = [
        ['not_text', 42], ['not_text', null], ['not_text', { length: 3 }], ['too_big', big], ['too_big', Buffer.alloc(17 * 1048576)],
        ['no_meta', ''], ['no_meta', 'utc_ms,mono_ms\n'], ['no_meta', '#catrec\n' + okBody], ['meta_json', '#catrec {bad\n' + okBody], ['meta_json', '#catrec [1,2]\n' + okBody],
        ['meta_json', '#catrec null\n' + okBody], ['format_unsupported', ml(Object.assign({}, good, { v: 2 })) + '\n' + okBody], ['format_unsupported', ml({ car: 'car-a', trip: TRIP, seq: 0 }) + '\n' + okBody],
        ['meta_field', ml(Object.assign({}, good, { car: '../x' })) + '\n' + okBody], ['meta_field', ml(Object.assign({}, good, { trip: 'a/b/c/d' })) + '\n' + okBody],
        ['meta_field', ml(Object.assign({}, good, { seq: -1 })) + '\n' + okBody], ['meta_field', ml(Object.assign({}, good, { seq: '1' })) + '\n' + okBody],
        ['no_header', ml(good)], ['no_header', ml(good) + '\n'], ['lead_cols', ml(good) + '\nrpm,utc_ms\n1,2\n'], ['lead_cols', ml(good) + '\nutc_ms,mono_ms,rpm\n1,2,3\n'],
        ['bad_column', ml(good) + '\nutc_ms,mono_ms,fresh,Rpm\n1,2,0,3\n'], ['bad_column', ml(good) + '\nutc_ms,mono_ms,fresh,\n1,2,0,\n'],
        ['dup_column', ml(good) + '\nutc_ms,mono_ms,fresh,rpm,rpm\n1,2,0,3,3\n'], ['too_many_cols', ml(good) + '\n' + F.LEAD_COLS.concat(Array.from({ length: 126 }, (x, i) => 'c' + i)).join() + '\n'],
        ['no_rows', ml(good) + '\n' + H + '\n'], ['row_width', ml(good) + '\n' + H + '\n1,2,0,3\n'], ['row_width', ml(good) + '\n' + H + '\n1,2,0,3,D,9\n'],
        ['row_width', ml(good) + '\n' + H + '\n1,2,0,3,D\n\n1,2,0,3,D\n'], ['line_too_long', ml(good) + '\n' + H + '\n1,2,0,3,' + 'D'.repeat(9000) + '\n'],
        ['line_too_long', '#catrec ' + JSON.stringify(Object.assign({}, good, { pad: 'x'.repeat(9000) })) + '\n' + okBody],
        ['too_many_rows', ml(good) + '\n' + H + '\n' + '1,2,0,3,D\n'.repeat(36001)], ['too_many_rows', ml(good) + '\n' + H + '\n' + '1,2,0,3,D\n'.repeat(36000) + '1,2,0,3,D']];
    const wrong = [];
    let threw = 0;
    errs.forEach((c) => {
        let x;
        try { x = F.parseSegment(c[1]); } catch (e) { threw++; return; }
        if (!x || x.ok !== false || x.error !== c[0] || !x.errors.length || x.errors[0].code !== c[0] || x.rows.length) wrong.push(c[0] + ' got ' + (x && x.error));
    });
    ok(!threw && !wrong.length, '5 ' + errs.length + ' structural errors: ok false, the right code, no rows, never a throw', threw + ' threw; ' + wrong.join('; '));
    const exact = F.parseSegment(ml(good) + '\n' + H + '\n' + '1,2,0,3,D\n'.repeat(36000));
    ok(exact.ok && exact.rows.length === 36000, '5 exactly 36000 rows (an hour at 10 Hz) is fine');
    const small = F.parseSegment(ml(good) + '\n' + H + '\n1,2,0,3,D\n1,2,0,3,D\n1,2,0,3,D\n', deepFreeze({ maxRows: 2, maxCols: 10, maxLine: 100 }));
    const narrow = F.parseSegment(ml(good) + '\n' + H + '\n1,2,0,3,D\n', { maxCols: 4 });
    const garbageOpts = F.parseSegment(ml(good) + '\n' + okBody, { maxRows: -5, maxCols: 'x', maxLine: NaN });
    ok(small.error === 'too_many_rows' && narrow.error === 'too_many_cols' && garbageOpts.ok, '5 limits come from (frozen) opts; garbage opts fall back to the defaults');
    const fm = F.parseSegment(ml(good) + '\n' + okBody);
    ok(fm.ok && fm.meta.final === false && fm.meta.clock === 'unset' && fm.meta.lost === 0 && fm.meta.n === null && fm.meta.why === null, '5 a minimal meta gets its defaults');

    // warnings: cells blanked and counted, meta fields dropped
    const hostileMeta = '#catrec {"v":1,"car":"car-abc123","trip":"' + TRIP + '","seq":0,"__proto__":{"polluted":1},"constructor":{"x":1},"why":"<script>","clock":"ok","off_ms":null,' +
        '"app":"0.29.0;rm -rf","tz_min":5000,"rows":7,"cols":3,"upd":{"rpm":3,"__proto__":5,"Bad":1,"lever":-1,"nothere":2},"final":"yes","extra":"x"}';
    const wbody = 'utc_ms,mono_ms,fresh,rpm,lever,future_col\n' + [
        '1,100,0,3,D,1.5', 'x,101,0,3,D,abc', '2,102,zz,3.5,D,', '3,103,0,=1+2,D,', '4,104,0,1e5,=cmd,@x', '5,105,0,-0x1,D_1,', '6,99,0,4,D:1.2,',
        '7,106,0,-5,' + 'L'.repeat(25) + ',', '8,abc,0,1,D,'].join('\r\n') + '\r\n';
    const w = F.parseSegment(hostileMeta + '\n' + wbody);
    const wc = (code, c) => (w.warnings.find((x) => x.code === code && (c === undefined || x.col === c)) || { n: 0 }).n;
    ok(w.ok && w.rows.length === 9, '5 hostile cells and meta: still ok (warnings only)', w.error);
    ok(w.ok && wc('cell', 'utc_ms') === 1 && wc('cell', 'fresh') === 1 && wc('cell', 'rpm') === 4 && wc('cell', 'lever') === 2 && wc('cell', 'future_col') === 1 && wc('cell', 'mono_ms') === 1,
        '5 malformed cells counted per column (utc 1, fresh 1, rpm 4: 3.5 / =1+2 / 1e5 / -0x1, lever 2, unknown column 1, mono 1)', JSON.stringify(w.warnings));
    ok(w.ok && w.rows[3][3] === '' && w.rows[4][4] === '' && w.rows[4][5] === '' && w.rows[2][2] === '' && w.rows[1][0] === '' && w.rows[8][1] === '106' &&
        w.rows[0][5] === '1.5' && w.rows[5][4] === 'D_1' && w.rows[6][4] === 'D:1.2' && w.rows[7][3] === '-5',
        '5 malformed cells come back empty (a formula never reaches the receiver; a bad mono_ms is the row before\'s), good ones as they are');
    ok(w.ok && wc('crlf') === 9 && wc('mono_order') === 1 && wc('rows') === 1 && wc('cols') === 1, '5 CRLF, mono_ms going back, rows / cols not as counted are warnings');
    ok(w.ok && w.meta.why === null && w.meta.app === null && w.meta.tz_min === null && w.meta.final === false && w.meta.clock === 'unset' &&
        !Object.prototype.hasOwnProperty.call(w.meta, 'extra') && !Object.prototype.hasOwnProperty.call(w.meta, 'constructor') && !Object.prototype.hasOwnProperty.call(w.meta, '__proto__') &&
        JSON.stringify(w.meta.upd) === '{"rpm":3}' && ({}).polluted === undefined && Object.getPrototypeOf(w.meta) === Object.prototype,
        '5 the meta keeps only known fields of the right type (no __proto__ pollution, upd only for columns of this file)', JSON.stringify(w.meta));
    ok(w.ok && w.warnings.every((x) => typeof x.code === 'string' && x.n >= 1) && JSON.stringify(w.warnings).indexOf('script') < 0 && JSON.stringify(w.warnings).indexOf('=1+2') < 0,
        '5 warnings carry codes and column names, never the hostile text');
    const many = F.parseSegment(ml(good) + '\nutc_ms,mono_ms,fresh,' + Array.from({ length: 100 }, (x, i) => 'c' + i).join() + '\n1,2,0,' + Array.from({ length: 100 }, () => '=x').join() + '\n');
    ok(many.ok && many.warnings.length <= 64, '5 at most 64 warnings', String(many.warnings.length));

    // fuzz: mutations of a good segment and random bytes never throw; an ok result is always well formed
    const base = F.metaLine(Object.assign({}, s.meta, { car: 'car-abc123' })) + '\n' + mkRows(40, 5).body;
    const rnd = prng(99);
    const pieces = [',', '\n', '\r', '"', '=', '-', '.', 'e', '9', '\u0000', '\u2028', 'я', '#catrec ', '{', '}', 'utc_ms', ',,,,', '\n\n'];
    let threw2 = 0, malformed = 0, oks = 0, sample = '';
    for (let i = 0; i < 4000; i++) {
        let t = base;
        const k = 1 + Math.floor(rnd() * 6);
        for (let j = 0; j < k; j++) {
            const at = Math.floor(rnd() * t.length);
            const op = rnd();
            if (op < 0.3) t = t.slice(0, at) + t.slice(at + 1 + Math.floor(rnd() * 20));
            else if (op < 0.7) t = t.slice(0, at) + pieces[Math.floor(rnd() * pieces.length)] + t.slice(at);
            else if (op < 0.85) t = t.slice(0, at);
            else t = t.slice(0, at) + String.fromCharCode(Math.floor(rnd() * 0xffff)) + t.slice(at + 1);
        }
        let x;
        try { x = F.parseSegment(rnd() < 0.5 ? t : Buffer.from(t, 'utf8')); } catch (e) { threw2++; continue; }
        if (typeof x.ok !== 'boolean') { malformed++; continue; }
        if (x.ok) {
            oks++;
            const again = F.parseSegment(F.metaLine(x.meta) + '\n' + x.cols.join(',') + '\n' + x.rows.map((rw) => rw.join(',')).join('\n') + '\n');
            const cellWarn = again.ok ? again.warnings.filter((wn) => wn.code === 'cell').length : 1;
            if (x.rows.some((rw) => rw.length !== x.cols.length) || !again.ok || cellWarn) { malformed++; if (!sample) sample = JSON.stringify(again.warnings).slice(0, 200) + ' ' + again.error; }
        } else if (!x.error || x.rows.length) malformed++;
    }
    for (let i = 0; i < 400; i++) {
        const b = Buffer.alloc(Math.floor(rnd() * 3000));
        for (let j = 0; j < b.length; j++) b[j] = Math.floor(rnd() * 256);
        if (rnd() < 0.5) Buffer.from('#catrec {"v":1}\n').copy(b, 0);
        try { const x = F.parseSegment(b); if (typeof x.ok !== 'boolean') malformed++; } catch (e) { threw2++; }
    }
    ok(!threw2 && !malformed, '5 fuzz: 4000 mutated segments and 400 random byte strings never throw; every ok result re-parses clean (' + oks + ' stayed ok)', threw2 + ' threw, ' + malformed + ' malformed ' + sample);
    const pm = F.parseMeta('#catrec ' + JSON.stringify(good));
    ok(pm.ok && pm.meta.car === 'car-abc123' && F.parseMeta('nope').error === 'no_meta' && F.parseMeta(null).error === 'no_meta' && F.parseMeta('#catrec {"v":3}').error === 'format_unsupported',
        '5 parseMeta for one meta line');
}

/* ---------------- 6. store basics ---------------- */

async function checkStoreBasics() {
    {
        const d = newDir();
        const w = wrapFs();
        const s = new RecStore({ dataDir: d, fs: w, version: '0.29.0' });
        s.add(mkSeg(TRIP, 0, 3));
        ok(w.ops.length === 0 && !fs.existsSync(path.join(d, 'rec')) && s.stats().state === 'off' && s.list().length === 0,
            '6 the constructor and add() before start() touch no disk', JSON.stringify(w.ops.slice(0, 3)));
    }
    const d = newDir();
    const mid = path.join(TMP, 'machine-id');
    fs.writeFileSync(mid, '0123456789abcdef0123456789abcdef\n');
    const log = quietLog();
    let now = NOW0;
    const mk = (extra) => new RecStore(Object.assign({ dataDir: d, version: '0.29.0', machineIdPaths: [path.join(TMP, 'none'), mid], log, now: () => now }, extra || {}));
    const s = mk();
    const started = s.start();
    ok(s.start() === started && started === s.ready, '6 start() twice gives the same ready promise');
    await started;
    const rec = path.join(d, 'rec');
    ok(['bad', 'car.json', 'index.json', 'q', 'tmp'].every((n) => ls(rec).indexOf(n) >= 0) && ls(rec).indexOf('sent') < 0, '6 start makes tmp/, q/, bad/ (no sent/), car.json, index.json', ls(rec).join());
    ok(['q', 'bad', 'tmp'].every((x) => modeOf(path.join(rec, x)) === 0o700) && modeOf(path.join(rec, 'car.json')) === 0o600 && modeOf(path.join(rec, 'index.json')) === 0o600,
        '6 folders 0700, car.json and index.json 0600');
    const want = F.carIdFromMachine('0123456789abcdef0123456789abcdef');
    ok(s.car === want && s.carFrom === 'machine' && JSON.parse(fs.readFileSync(path.join(rec, 'car.json'), 'utf8')).car === want && s.stats().car === want,
        '6 the car id comes from the machine id (hashed) and is kept in car.json', s.car + ' ' + s.carFrom);
    ok(log.lines.join('\n').indexOf('0123456789abcdef') < 0, '6 the machine id itself is never logged');
    ok(s.stats().state === 'ok' && s.stats().ready === true && s.stats().segs === 0, '6 state ok, ready, empty');

    let queued = 0, changed = 0;
    const offQ = s.onQueue(() => { queued++; });
    s.onChange(() => { changed++; });
    const m0 = mkSeg(TRIP, 0, 50);
    const m1 = mkSeg(TRIP, 1, 50, { final: true, why: 'end' });
    const before = JSON.stringify(m0.meta);
    ok(s.add(m0) === true && s.add(m1) === true, '6 add() takes deep-frozen metas');
    await idle(s);
    ok(JSON.stringify(m0.meta) === before && m0.meta.n === undefined && m0.meta.car === undefined, '6 the caller\'s meta is never written (n, car, lost go into a copy)');
    const names = ls(path.join(rec, 'q'));
    const n0 = '00000000_' + TRIP + '_000000.csv.gz', n1 = '00000001_' + TRIP + '_000001.csv.gz';
    ok(names.join() === [n0, n1].join(), '6 two segments in q/, numbered in order', names.join());
    ok(modeOf(path.join(rec, 'q', n0)) === 0o600, '6 a segment file is 0600');
    const p0 = gunzipParse(path.join(rec, 'q', n0)), p1 = gunzipParse(path.join(rec, 'q', n1));
    ok(p0.ok && p0.meta.n === 0 && p0.meta.car === want && p0.meta.lost === 0 && p0.meta.seq === 0 && p0.rows.length === 50 && p1.ok && p1.meta.n === 1 && p1.meta.final === true,
        '6 the written meta has the store\'s n, car id and lost; rows intact', JSON.stringify(p0.meta));
    const l = s.list();
    ok(l.length === 2 && l[0].name === n0 && l[1].name === n1 && l[0].bytes === fs.statSync(path.join(rec, 'q', n0)).size && l[0].final === false && l[1].final === true &&
        l[0].trip === TRIP && l[1].seq === 1 && l[1].n === 1, '6 list(): oldest first, bytes on disk, final flags', JSON.stringify(l));
    l[0].bytes = -1;
    ok(s.list()[0].bytes > 0, '6 list() gives copies');
    ok(queued === 2 && changed >= 2, '6 onQueue once per segment, onChange on changes', queued + ' ' + changed);
    const st = s.stats();
    ok(st.segs === 2 && st.trips === 1 && st.unsentSegs === 2 && st.unsentBytes === st.bytes && st.bytes === l.reduce((a, e) => a + fs.statSync(path.join(rec, 'q', e.name)).size, 0) &&
        st.cap === 33554432 && st.lostSegs === 0 && st.sentSegs === 0 && st.lastSentAt === null && st.pending === 0, '6 stats()', JSON.stringify(st));

    // malformed segments
    const qBefore = ls(path.join(rec, 'q')).length;
    const badSegs = [null, 'x', {}, { meta: { trip: TRIP, seq: 0 } }, { meta: { trip: 'a/b', seq: 0 }, body: m0.body }, { meta: { trip: TRIP, seq: -1 }, body: m0.body },
        { meta: { trip: TRIP, seq: 0 }, body: 'rpm\n1\n' }, { meta: { trip: TRIP, seq: 0 }, body: F.header() + '\n' }, { meta: { trip: TRIP, seq: 0 }, body: 42 },
        { meta: null, body: m0.body }, { meta: { trip: TRIP, seq: 1e6 }, body: m0.body }];
    ok(badSegs.every((b) => s.add(b) === false), '6 add() refuses malformed segments (bad trip / seq, no header, no row, no body)');
    await idle(s);
    ok(ls(path.join(rec, 'q')).length === qBefore && s.stats().state === 'ok', '6 ... and writes nothing for them');

    // read
    const rd = await s.read(n0);
    let cbArgs = null;
    await s.read(n0, (err, buf) => { cbArgs = [err, buf]; });
    ok(!rd.err && Buffer.isBuffer(rd.buf) && rd.buf.equals(fs.readFileSync(path.join(rec, 'q', n0))) && cbArgs && cbArgs[0] === null && cbArgs[1].equals(rd.buf),
        '6 read(): the gzip bytes, as a promise and through the callback');
    const w = wrapFs();
    const s2 = new RecStore({ dataDir: d, fs: w, version: '0.29.0', machineIdPaths: [mid] });
    await s2.start();
    w.ops.length = 0;
    const r1 = await s2.read('../car.json'), r2 = await s2.read('00000099_' + TRIP + '_000099.csv.gz'), r3 = await s2.read(42), r4 = await s2.read('00000001_../../xx_000001.csv.gz');
    ok(r1.err && r1.err.code === 'EINVAL' && r2.err && r2.err.code === 'ENOENT' && r3.err && r3.err.code === 'EINVAL' && r4.err && r4.err.code === 'EINVAL' && !w.ops.some((o) => o.m === 'readFile'),
        '6 read(): EINVAL for a name that is not a segment\'s (no traversal), ENOENT for one not waiting; the disk is not touched', JSON.stringify(w.ops));
    await idle(s2);

    // markSent: deleted at once from the list, then from the disk; no sent/
    now = NOW0 + 1234;
    const sentP = s.markSent(n0);
    ok(s.list().length === 1 && s.list()[0].name === n1, '6 markSent: out of list() at once (the uploader never sends it twice)');
    ok(await sentP === true && !fs.existsSync(path.join(rec, 'q', n0)) && !fs.existsSync(path.join(rec, 'sent')), '6 markSent deletes the file (no sent/ folder)');
    ok(s.stats().sentSegs === 1 && s.stats().lastSentAt === NOW0 + 1234, '6 markSent counts it and sets lastSentAt');
    ok(await s.markSent(n0) === false && await s.markSent('../x') === false && await s.markSent(null) === false, '6 markSent of a name not waiting: no error');
    // markBad
    const qb = s.markBad(n1, 'bad_csv<script>');
    ok(s.list().length === 0 && s.stats().badSegs === 1, '6 markBad: out of list() at once, counted');
    ok(await qb === true && fs.existsSync(path.join(rec, 'bad', n1)) && !fs.existsSync(path.join(rec, 'q', n1)), '6 markBad moves it to bad/');
    ok(log.lines.some((x) => /refused segment 1 for good \(bad_csvscript\)/.test(x)), '6 the reason is logged as a code only');
    ok(await s.markBad(n1, 'x') === false, '6 markBad of a name not waiting: false');
    offQ();
    s.add(mkSeg(TRIP, 2, 20));
    await idle(s);
    ok(queued === 2, '6 onQueue unsubscribes');
    await idle(s);
    const idx = JSON.parse(fs.readFileSync(path.join(rec, 'index.json'), 'utf8'));
    ok(idx.v === 1 && idx.next === 3 && idx.sent === 1 && idx.lastSentAt === NOW0 + 1234 && idx.badVer === '0.29.0' && JSON.stringify(idx.fin) === '[1]' && idx.lost.segs === 0,
        '6 index.json: next, sent, lastSentAt, badVer, the final flags', JSON.stringify(idx));

    // restart: the same app version keeps bad/; a new one sends it again once; the car id comes from car.json
    const s3 = mk();
    await s3.start();
    ok(s3.car === want && s3.carFrom === 'file' && s3.list().length === 1 && s3.stats().badSegs === 1 && s3.stats().sentSegs === 1, '6 restart: car.json, the counters, bad/ kept for the same version');
    await idle(s3);
    const s4 = mk({ version: '0.29.1' });
    let q4 = 0;
    s4.onQueue(() => { q4++; });
    await s4.start();
    const l4 = s4.list();
    ok(l4.length === 2 && l4[0].name === n1 && l4[0].final === true && s4.stats().badSegs === 0 && ls(path.join(rec, 'bad')).length === 0 && q4 === 1,
        '6 a new app version sends refused segments again (bad/ -> q/, in order, final flag kept, onQueue once)', JSON.stringify(l4));
    await idle(s4);
    ok(JSON.parse(fs.readFileSync(path.join(rec, 'index.json'), 'utf8')).badVer === '0.29.1', '6 ... once: index.json remembers the version');
    await s4.markBad(n1, 'bad_csv');
    await idle(s4);
    const s5 = mk({ version: '0.29.1' });
    await s5.start();
    ok(s5.stats().badSegs === 1 && s5.list().length === 1, '6 ... and with the same version again, bad/ stays');
    await idle(s5);
    const s6 = mk();
    s6.add(mkSeg(TRIP, 9, 5));
    await s6.start();
    await idle(s6);
    ok(ls(path.join(rec, 'q')).indexOf('00000003_' + TRIP + '_000009.csv.gz') >= 0, '6 the counter continues after a restart (n 3)', ls(path.join(rec, 'q')).join());

    // the car id: a data wipe keeps it (machine id); no machine id -> random, kept in car.json; a broken car.json is made again
    rmrf(rec);
    const s7 = mk();
    await s7.start();
    ok(s7.car === want && s7.carFrom === 'machine', '6 after data/ is wiped the car id is the same (machine id)');
    await idle(s7);
    const d2 = newDir();
    const s8 = new RecStore({ dataDir: d2, version: '0.29.0', machineIdPaths: [path.join(TMP, 'none')], randomHex: () => 'a1b2c3' });
    await s8.start();
    await idle(s8);
    const s9 = new RecStore({ dataDir: d2, version: '0.29.0', machineIdPaths: [path.join(TMP, 'none')], randomHex: () => 'ffffff' });
    await s9.start();
    ok(s8.car === 'car-a1b2c3' && s8.carFrom === 'random' && s9.car === 'car-a1b2c3' && s9.carFrom === 'file', '6 no machine id: a random car id, kept across restarts in car.json');
    await idle(s9);
    fs.writeFileSync(path.join(d2, 'rec', 'car.json'), '{"car":"BAD ID"}');
    const s10 = new RecStore({ dataDir: d2, version: '0.29.0', machineIdPaths: [mid] });
    await s10.start();
    ok(s10.car === want && s10.carFrom === 'machine' && JSON.parse(fs.readFileSync(path.join(d2, 'rec', 'car.json'), 'utf8')).car === want, '6 a broken car.json is made again');
    await idle(s10);
    // a broken or missing index.json is rebuilt
    fs.writeFileSync(path.join(d2, 'rec', 'index.json'), '{"v":1,"next":');
    const s11 = new RecStore({ dataDir: d2, version: '0.29.0', machineIdPaths: [mid] });
    s11.add(mkSeg(TRIP, 0, 3));
    await s11.start();
    await idle(s11);
    const idx11 = JSON.parse(fs.readFileSync(path.join(d2, 'rec', 'index.json'), 'utf8'));
    ok(s11.stats().state === 'ok' && idx11.next === 1 && s11.list().length === 1, '6 a broken index.json is rebuilt');
    fs.writeFileSync(path.join(d2, 'rec', 'index.json'), JSON.stringify({ v: 1, next: 500, fin: [0, 'x', -1], lost: { segs: 4, bytes: 10 }, sent: 9, lastSentAt: 77 }));
    const s12 = new RecStore({ dataDir: d2, version: '0.29.0', machineIdPaths: [mid] });
    s12.add(mkSeg(TRIP, 1, 3));
    await s12.start();
    await idle(s12);
    ok(s12.list().map((e) => e.n).join() === '0,500' && s12.list()[0].final === true && s12.stats().lostSegs === 4 && s12.stats().sentSegs === 9 && s12.stats().lastSentAt === 77,
        '6 index.json\'s counter wins when it is ahead; its final flags, lost and sent counts are taken', JSON.stringify(s12.list()));
}

/** flushSync before start() finished, and the process goes on: the counters are read once, the queue has the segment. */
async function checkEarlyFlush() {
    const d = newDir();
    const rec = path.join(d, 'rec');
    fs.mkdirSync(rec);
    fs.writeFileSync(path.join(rec, 'index.json'), JSON.stringify({ v: 1, next: 40, sent: 5, lastSentAt: 99, lost: { segs: 2, bytes: 10 }, badVer: '0.29.0', fin: [] }));
    const s = new RecStore({ dataDir: d, version: '0.29.0', machineIdPaths: [] });
    const ready = s.start();
    const f = s.flushSync(mkSeg(TRIP, 3, 5, { final: true, why: 'exit' }));
    await ready;
    await idle(s);
    const st = s.stats();
    ok(f.written === 1 && f.error === null && s.list().length === 1 && s.list()[0].n === 40 && s.list()[0].final === true && st.sentSegs === 5 && st.lostSegs === 2 &&
        st.lastSentAt === 99 && st.state === 'ok', '6 flushSync before start() finished: n from index.json, its counters taken once, the segment queued', JSON.stringify([f, st]));
    s.add(mkSeg(TRIP, 4, 5));
    await idle(s);
    ok(s.list().map((e) => e.n).join() === '40,41' && JSON.parse(fs.readFileSync(path.join(rec, 'index.json'), 'utf8')).badVer === '0.29.0', '6 ... and writing goes on after it');
}

/* ---------------- 7. atomic writes ---------------- */

async function checkAtomic() {
    const d = newDir();
    const w = wrapFs();
    const s = new RecStore({ dataDir: d, fs: w, version: '0.29.0', machineIdPaths: [], pid: 4242 });
    await s.start();
    await idle(s);
    w.ops.length = 0;
    s.add(mkSeg(TRIP, 0, 30));
    await idle(s);
    const rec = path.join(d, 'rec');
    const name = '00000000_' + TRIP + '_000000.csv.gz';
    const tmp = path.join(rec, 'tmp', name + '.4242');
    const final = path.join(rec, 'q', name);
    const ops = w.ops;
    // fd numbers are reused: follow the one this open gave, from the open to its close
    const fdOps = (p) => {
        const at = ops.findIndex((o) => o.m === 'opened' && o.args[0] === p);
        if (at < 0) return { at: -1 };
        const fd = ops[at].args[1];
        const close = ops.findIndex((o, i) => i > at && o.m === 'close' && o.args[0] === fd);
        const find = (m) => ops.findIndex((o, i) => i > at && i <= close && o.m === m && o.args[0] === fd);
        return { at, write: find('write'), fsync: find('fsync'), close };
    };
    const iOpen = ops.findIndex((o) => o.m === 'open' && o.args[0] === tmp);
    const sf = fdOps(tmp);
    const iWrite = sf.write, iFsync = sf.fsync, iClose = sf.close;
    const iRename = ops.findIndex((o) => o.m === 'rename' && o.args[0] === tmp && o.args[1] === final);
    const iDirSync = ops.findIndex((o, i) => i > iRename && o.m === 'open' && o.args[0] === path.join(rec, 'q'));
    ok(iOpen >= 0 && ops[iOpen].args[1] === 'wx' && ops[iOpen].args[2] === 0o600, '7 a segment is opened in tmp/ with \'wx\' and 0600', JSON.stringify(ops[iOpen]));
    ok(iOpen < iWrite && iWrite < iFsync && iFsync < iClose && iClose < iRename && iRename < iDirSync, '7 open -> write -> fsync -> close -> rename into q/ -> fsync q/',
        [iOpen, iWrite, iFsync, iClose, iRename, iDirSync].join());
    ok(!ops.some((o, i) => i < iRename && o.args.some((a) => typeof a === 'string' && a.indexOf(path.join(rec, 'q') + path.sep) === 0)), '7 nothing touches q/ before the rename');
    const idxOpen = ops.findIndex((o) => o.m === 'open' && typeof o.args[0] === 'string' && /\/\.index\.json\.4242\.\d+\.tmp$/.test(o.args[0]));
    const idxTmp = idxOpen >= 0 ? ops[idxOpen].args[0] : null;
    const iiF = fdOps(idxTmp).fsync;
    const iiR = ops.findIndex((o) => o.m === 'rename' && o.args[0] === idxTmp && o.args[1] === path.join(rec, 'index.json'));
    ok(idxOpen >= 0 && ops[idxOpen].args[1] === 'wx' && ops[idxOpen].args[2] === 0o600 && iiF > idxOpen && iiR > iiF && !ops.some((o) => o.m === 'open' && o.args[0] === path.join(rec, 'index.json')),
        '7 index.json: a hidden tmp sibling (wx, 0600) -> fsync -> rename; never opened in place');
    ok(ls(path.join(rec, 'tmp')).length === 0 && ls(rec).filter((n) => /\.tmp$/.test(n)).length === 0, '7 no tmp file left behind');

    // one write at a time, in order; three wait at most, a fourth drops the oldest
    const hold = [];
    let busy = 0, maxBusy = 0;
    const w2 = wrapFs({
        open: (args, real) => {
            if (/\/tmp\/\d{8}_/.test(String(args[0]))) {
                busy++; maxBusy = Math.max(maxBusy, busy);
                const cb = args[args.length - 1];
                hold.push(() => real.apply(null, args.slice(0, -1).concat([cb])));
                return undefined;
            }
            return real.apply(null, args);
        },
        rename: (args, real) => { if (/\/tmp\/\d{8}_/.test(String(args[0]))) busy--; return real.apply(null, args); }
    });
    const d2 = newDir();
    const log = quietLog();
    const s2 = new RecStore({ dataDir: d2, fs: w2, version: '0.29.0', machineIdPaths: [], log });
    await s2.start();
    for (let i = 0; i < 6; i++) s2.add(mkSeg('t00000000000a', i, 10));
    await waitFor(() => hold.length === 1);
    ok(s2.stats().pending === 4 && s2.stats().lostSegs === 2, '7 one write in progress, three waiting; the 4th and 5th drop the oldest waiting ones (lost 2)', JSON.stringify(s2.stats()));
    ok(log.lines.some((x) => /writer is behind/.test(x)), '7 dropping a waiting segment is logged');
    for (let k = 0; k < 20 && (hold.length || s2.stats().pending); k++) {
        await waitFor(() => hold.length > 0 || s2.stats().pending === 0, 500);
        while (hold.length) hold.shift()();
        await sleep(5);
    }
    await idle(s2);
    const seqs = s2.list().map((e) => e.seq);
    ok(seqs.join() === '0,3,4,5' && maxBusy === 1, '7 written in order, one at a time (seq ' + seqs.join() + ', at most ' + maxBusy + ' open)');
    const lostIn = s2.list().map((e) => gunzipParse(path.join(d2, 'rec', 'q', e.name)).meta.lost);
    ok(lostIn.join() === '0,2,2,2', '7 later segments of the trip carry lost 2', lostIn.join());
    await idle(s2);

    // writeFileAtomic / Sync
    const f = path.join(TMP, 'srv.json');
    fs.writeFileSync(f, 'old', { mode: 0o644 });
    fs.chmodSync(f, 0o644);
    const e1 = await RecStore.writeFileAtomic(f, JSON.stringify({ key: 'k' }));
    ok(e1 === null && fs.readFileSync(f, 'utf8') === '{"key":"k"}' && modeOf(f) === 0o600 && ls(TMP).filter((n) => /\.tmp$/.test(n)).length === 0,
        '7 writeFileAtomic replaces a 0644 file with a 0600 one, no tmp left');
    fs.chmodSync(f, 0o644);
    const e2 = RecStore.writeFileAtomicSync(f, Buffer.from('sync'));
    ok(e2 === null && fs.readFileSync(f, 'utf8') === 'sync' && modeOf(f) === 0o600, '7 writeFileAtomicSync too');
    let cbErr = 'unset';
    const e3 = await RecStore.writeFileAtomic(path.join(TMP, 'no', 'such', 'x.json'), 'x', { mode: 0o600 }, (err) => { cbErr = err; });
    const e4 = RecStore.writeFileAtomicSync(path.join(TMP, 'no', 'such', 'x.json'), 'x');
    ok(e3 && e3.code === 'ENOENT' && cbErr === e3 && e4 && e4.code === 'ENOENT', '7 a missing folder: the error returned (and to the callback), nothing thrown');
    const throwing = { open() { throw new Error('boom'); }, openSync() { throw new Error('boom'); }, unlink(p, cb) { cb(null); }, unlinkSync() {} };
    const e5 = await RecStore.writeFileAtomic(f, 'x', { fs: throwing }, () => { throw new Error('caller'); });
    const e6 = RecStore.writeFileAtomicSync(f, 'x', { fs: throwing });
    ok(e5 && e6 && fs.readFileSync(f, 'utf8') === 'sync', '7 a throwing fs and a throwing callback stay inside (the old file is untouched)');
    const failFsync = wrapFs({ fsync: (args) => { args[args.length - 1](Object.assign(new Error('EIO'), { code: 'EIO' })); } });
    const e7 = await RecStore.writeFileAtomic(f, 'new', { fs: failFsync });
    ok(e7 && e7.code === 'EIO' && fs.readFileSync(f, 'utf8') === 'sync' && ls(TMP).filter((n) => /\.tmp$/.test(n)).length === 0, '7 a failed fsync leaves the old file and no tmp');
}

/* ---------------- 8. the ring ---------------- */

function du(rec) {
    let total = 0;
    ['q', 'bad', 'tmp'].forEach((sub) => ls(path.join(rec, sub)).forEach((n) => { try { total += fs.statSync(path.join(rec, sub, n)).size; } catch (e) { /* gone */ } }));
    return total;
}

async function checkRing() {
    const d = newDir();
    const rec = path.join(d, 'rec');
    const CAP = 120 * 1024;
    let worst = 0;
    const w = wrapFs({
        write: (args, real) => {
            const cb = args[args.length - 1];
            return real.apply(null, args.slice(0, -1).concat([(err, n) => { worst = Math.max(worst, du(rec) + RecStore.RESERVE); cb(err, n); }]));
        },
        rename: (args, real) => {
            const cb = args[args.length - 1];
            return real.apply(null, args.slice(0, -1).concat([(err) => { worst = Math.max(worst, du(rec) + RecStore.RESERVE); cb(err); }]));
        }
    });
    const s = new RecStore({ dataDir: d, fs: w, capBytes: CAP, version: '0.29.0', machineIdPaths: [] });
    await s.start();
    // a few segments, then two of them refused
    for (let i = 0; i < 4; i++) s.add(mkSeg('tAAAAAAAAAAAA', i, 120, null, 100 + i));
    await idle(s);
    const first = s.list();
    const size = first[0].bytes;
    await s.markBad(first[1].name, 'x');
    await s.markBad(first[2].name, 'x');
    ok(size > 8000 && size < 30000, '8 test segments are about ' + Math.round(size / 1024) + ' KB of gzip');
    const gone = [];
    let prev = new Set(s.list().concat(ls(path.join(rec, 'bad')).map((n) => ({ name: n }))).map((e) => e.name));
    let lostBBefore = -1;
    for (let i = 0; i < 20; i++) {
        if (i === 19) lostBBefore = gone.filter((n) => F.parseName(n).trip === 'tBBBBBBBBBBBB').length;
        s.add(mkSeg('tBBBBBBBBBBBB', i, 120, null, 200 + i));
        await idle(s);
        const nowSet = new Set(s.list().map((e) => e.name).concat(ls(path.join(rec, 'bad'))));
        prev.forEach((n) => { if (!nowSet.has(n)) gone.push(n); });
        prev = nowSet;
        worst = Math.max(worst, du(rec) + RecStore.RESERVE);
    }
    ok(worst <= CAP, '8 data/rec never goes over the cap at any write step (worst ' + worst + ' of ' + CAP + ')');
    const order = gone.slice(0, 4).map((n) => F.parseName(n));
    ok(gone.length >= 4 && gone[0] === first[1].name && gone[1] === first[2].name && gone[2] === first[0].name && gone[3] === first[3].name,
        '8 eviction: the refused segments first (oldest first), then the oldest unsent', JSON.stringify(order));
    const later = gone.slice(2).map((n) => F.parseName(n).n);
    ok(later.every((n, i) => i === 0 || n > later[i - 1]), '8 unsent segments go oldest first');
    const st = s.stats();
    ok(st.lostSegs === gone.length - 2 && st.lostBytes > 0 && st.badSegs === 0, '8 lost counts only unsent segments the ring dropped (' + st.lostSegs + '), not refused ones', JSON.stringify(st));
    const metas = s.list().map((e) => gunzipParse(path.join(rec, 'q', e.name)).meta);
    const lastB = metas.filter((m) => m.trip === 'tBBBBBBBBBBBB').pop();
    ok(lastB && lostBBefore > 0 && lastB.lost === lostBBefore, '8 a trip\'s next segment says how many of it the ring dropped before it (' + (lastB && lastB.lost) + ')');
    ok(s.stats().state === 'ok', '8 state stays ok while the ring turns');
    await idle(s);
    // a restart with a smaller cap trims to it
    const s2 = new RecStore({ dataDir: d, capBytes: 50 * 1024, version: '0.29.0', machineIdPaths: [] });
    await s2.start();
    await idle(s2);
    ok(du(rec) + RecStore.RESERVE <= 50 * 1024 && s2.list().length >= 1, '8 a restart with a smaller cap trims to it', String(du(rec)));
    // a segment bigger than the cap: dropped, error no_space, counted
    const d3 = newDir();
    const s3 = new RecStore({ dataDir: d3, capBytes: 12 * 1024, version: '0.29.0', machineIdPaths: [] });
    await s3.start();
    s3.add(mkSeg('tCCCCCCCCCCCC', 0, 120));
    await idle(s3);
    ok(s3.list().length === 0 && s3.stats().state === 'error' && s3.stats().why === 'no_space' && s3.stats().lostSegs === 1 && ls(path.join(d3, 'rec', 'tmp')).length === 0,
        '8 a segment bigger than the cap is dropped: error no_space, lost 1', JSON.stringify(s3.stats()));
    s3.add(mkSeg('tCCCCCCCCCCCC', 1, 2));
    await idle(s3);
    ok(s3.list().length === 1 && s3.stats().state === 'ok' && s3.stats().why === null, '8 the next segment that fits clears the error');
}

/* ---------------- 9. the flash full and other errors ---------------- */

async function checkErrors() {
    const fail = (code) => Object.assign(new Error(code), { code });
    const mkFs = (plan) => wrapFs({
        write: (args, real, w) => {
            const tmpFd = /\/tmp\/\d{8}_/.test(String(w.fdPath[args[0]]));
            if (tmpFd && plan.length) {
                const code = plan.shift();
                if (code) { args[args.length - 1](fail(code)); return undefined; }
            }
            return real.apply(null, args);
        }
    });
    {
        const d = newDir();
        const plan = [];
        const log = quietLog();
        const s = new RecStore({ dataDir: d, fs: mkFs(plan), capBytes: 200 * 1024, minCapBytes: 30 * 1024, shrinkBytes: 20 * 1024, version: '0.29.0', machineIdPaths: [], log });
        await s.start();
        for (let i = 0; i < 6; i++) s.add(mkSeg('tAAAAAAAAAAAA', i, 120, null, 300 + i));
        await idle(s);
        const before = s.stats();
        plan.push('ENOSPC');
        s.add(mkSeg('tAAAAAAAAAAAA', 6, 120, null, 306));
        await idle(s);
        const after = s.stats();
        const wantCap = Math.min(200 * 1024, Math.max(30 * 1024, before.bytes + RecStore.RESERVE - 20 * 1024));
        ok(after.capEff === wantCap && after.state === 'ok' && s.list().some((e) => e.seq === 6) && after.bytes + RecStore.RESERVE <= wantCap && after.lostSegs > 0,
            '9 ENOSPC: the cap drops to max(min, used - 1 MiB), room is made, the write is tried once more and lands', JSON.stringify([before.bytes, wantCap, after]));
        ok(log.lines.some((x) => /the flash is full \(ENOSPC\)/.test(x)) && ls(path.join(d, 'rec', 'tmp')).length === 0, '9 ... logged; no tmp left');
        plan.push('EDQUOT', 'ENOSPC');
        const lost0 = s.stats().lostSegs;
        s.add(mkSeg('tAAAAAAAAAAAA', 7, 120, null, 307));
        await idle(s);
        ok(s.stats().state === 'error' && s.stats().why === 'no_space' && !s.list().some((e) => e.seq === 7) && s.stats().lostSegs >= lost0 + 1 && ls(path.join(d, 'rec', 'tmp')).length === 0,
            '9 EDQUOT then ENOSPC again: error no_space, the segment counted lost, no tmp left', JSON.stringify(s.stats()));
        s.add(mkSeg('tAAAAAAAAAAAA', 8, 10));
        await idle(s);
        ok(s.stats().state === 'ok' && s.stats().why === null && s.list().some((e) => e.seq === 8), '9 the next good write clears the error');
    }
    {
        // CAR5: one ENOSPC (another app filled the partition for a moment): the lower cap comes back 10 min on, so
        // the ring does not go on erasing unsent trips for days; an EDQUOT (a fixed quota) keeps it low
        const d = newDir();
        const plan = [];
        const log = quietLog();
        let T = NOW0;
        const s = new RecStore({ dataDir: d, fs: mkFs(plan), capBytes: 200 * 1024, minCapBytes: 30 * 1024, shrinkBytes: 20 * 1024, version: '0.29.0', machineIdPaths: [], log, now: () => T });
        await s.start();
        for (let i = 0; i < 6; i++) s.add(mkSeg('tBBBBBBBBBBBB', i, 120, null, 400 + i));
        await idle(s);
        plan.push('ENOSPC');
        s.add(mkSeg('tBBBBBBBBBBBB', 6, 120, null, 406));
        await idle(s);
        const low = s.stats().capEff;
        T += 5 * 60000;
        s.add(mkSeg('tBBBBBBBBBBBB', 7, 120, null, 407));
        await idle(s);
        const at5 = s.stats().capEff;
        T += 5 * 60000;
        s.add(mkSeg('tBBBBBBBBBBBB', 8, 120, null, 408));
        await idle(s);
        const back = s.stats();
        for (let i = 9; i < 12; i++) { T += 60000; s.add(mkSeg('tBBBBBBBBBBBB', i, 120, null, 400 + i)); }
        await idle(s);
        const after = s.stats();
        ok(low < 200 * 1024 && at5 === low && back.capEff === 200 * 1024 && after.capEff === 200 * 1024 && after.lostSegs === back.lostSegs &&
            log.lines.some((x) => /the cap is back to 200 KB/.test(x)),
            '9 one ENOSPC: the lower cap stays 10 min, then is back at the next write; nothing more erased after that (CAR5)', JSON.stringify([low, at5, back.capEff, back.lostSegs, after.lostSegs]));
        plan.push('ENOSPC');
        T += 60000;
        s.add(mkSeg('tBBBBBBBBBBBB', 12, 120, null, 412));
        await idle(s);
        ok(s.stats().capEff < 200 * 1024 && s.list().some((e) => e.seq === 12), '9 ... the next ENOSPC lowers it again', String(s.stats().capEff));
        plan.push('EDQUOT');
        T += 60000;
        s.add(mkSeg('tBBBBBBBBBBBB', 13, 120, null, 413));
        await idle(s);
        const q = s.stats().capEff;
        T += 3600000;
        s.add(mkSeg('tBBBBBBBBBBBB', 14, 120, null, 414));
        await idle(s);
        ok(q < 200 * 1024 && s.stats().capEff === q, '9 ... an EDQUOT (a fixed quota) keeps it low', JSON.stringify([q, s.stats().capEff]));
    }
    {
        const d = newDir();
        const plan = ['EIO'];
        const s = new RecStore({ dataDir: d, fs: mkFs(plan), version: '0.29.0', machineIdPaths: [] });
        await s.start();
        s.add(mkSeg('tAAAAAAAAAAAA', 0, 10));
        await idle(s);
        ok(s.stats().state === 'error' && s.stats().why === 'write' && s.stats().lostSegs === 1 && s.list().length === 0 && ls(path.join(d, 'rec', 'tmp')).length === 0,
            '9 another write error (EIO): error write, no retry, lost 1, no tmp left', JSON.stringify(s.stats()));
    }
    {
        const d = newDir();
        const w = wrapFs({
            fsync: (args, real, ww) => /\/tmp\/\d{8}_/.test(String(ww.fdPath[args[0]])) ? args[args.length - 1](fail('EIO')) : real.apply(null, args),
            rename: (args, real) => /\/tmp\/\d{8}_/.test(String(args[0])) && /_000001\./.test(String(args[0])) ? args[args.length - 1](fail('EXDEV')) : real.apply(null, args)
        });
        const s = new RecStore({ dataDir: d, fs: w, version: '0.29.0', machineIdPaths: [] });
        await s.start();
        s.add(mkSeg('tAAAAAAAAAAAA', 0, 10));
        await idle(s);
        ok(s.stats().why === 'write' && ls(path.join(d, 'rec', 'q')).length === 0 && ls(path.join(d, 'rec', 'tmp')).length === 0, '9 a failed fsync: nothing renamed into q/, tmp removed');
    }
    {
        const d = newDir();
        const w = wrapFs({ mkdir: (args) => { args[args.length - 1](fail('EACCES')); } });
        const s = new RecStore({ dataDir: d, fs: w, version: '0.29.0', machineIdPaths: [] });
        await s.start();
        ok(s.stats().state === 'error' && s.stats().why === 'write' && s.stats().ready === true, '9 folders that cannot be made: ready anyway, error write');
        s.add(mkSeg('tAAAAAAAAAAAA', 0, 10));
        await idle(s);
        ok(s.stats().state === 'error' && s.list().length === 0, '9 ... writes fail quietly');
    }
}

/* ---------------- 10. startup ---------------- */

async function checkStartup() {
    const d = newDir();
    const rec = path.join(d, 'rec');
    fs.mkdirSync(rec);
    ['tmp', 'q', 'bad'].forEach((x) => fs.mkdirSync(path.join(rec, x)));
    const seg = (n, seq) => {
        const s = mkSeg('t0123456789ab', seq, 5);
        const name = F.segmentName(n, 't0123456789ab', seq);
        fs.writeFileSync(path.join(rec, 'q', name), zlib.gzipSync(F.metaLine(Object.assign({}, s.meta, { n, car: 'car-000001' })) + '\n' + s.body));
        return name;
    };
    const a = seg(5, 0), b = seg(9, 1);
    fs.writeFileSync(path.join(rec, 'tmp', '00000010_t0123456789ab_000002.csv.gz.999'), 'partial');
    fs.writeFileSync(path.join(rec, 'tmp', 'junk'), 'x');
    fs.writeFileSync(path.join(rec, 'tmp', '00000011_t0123456789ab_000003.csv.gz.4343'), 'mine');
    fs.writeFileSync(path.join(rec, 'q', 'notes.txt'), 'x');
    fs.writeFileSync(path.join(rec, 'q', '00000007_t0123456789ab_000009.csv.gz'), '');
    fs.mkdirSync(path.join(rec, 'q', '00000008_t0123456789ab_000008.csv.gz'));
    fs.writeFileSync(path.join(rec, 'bad', 'x.csv.gz'), 'x');
    fs.writeFileSync(path.join(rec, '.server.json.999.3.tmp'), 'stale');
    fs.writeFileSync(path.join(rec, '.index.json.4343.999999.tmp'), 'mine');
    fs.writeFileSync(path.join(rec, 'server.json'), '{"host":"x"}');
    const s = new RecStore({ dataDir: d, version: '0.29.0', machineIdPaths: [], pid: 4343 });
    await s.start();
    ok(ls(path.join(rec, 'tmp')).join() === '00000011_t0123456789ab_000003.csv.gz.4343', '10 tmp/ emptied of other processes\' files', ls(path.join(rec, 'tmp')).join());
    ok(ls(path.join(rec, 'q')).join() === [a, '00000008_t0123456789ab_000008.csv.gz', b].join() && ls(path.join(rec, 'bad')).length === 0,
        '10 junk and empty files in q/ and bad/ deleted (a folder left alone)', ls(path.join(rec, 'q')).join());
    ok(s.list().map((e) => e.n).join() === '5,9', '10 the queue is the segments on disk, oldest first');
    ok(ls(rec).indexOf('.server.json.999.3.tmp') < 0 && ls(rec).indexOf('.index.json.4343.999999.tmp') >= 0 && ls(rec).indexOf('server.json') >= 0,
        '10 stale tmp siblings of other processes removed; this process\'s own and server.json kept');
    s.add(mkSeg('t0123456789ab', 5, 3));
    await idle(s);
    ok(s.list().map((e) => e.n).join() === '5,9,10', '10 the counter goes on from the highest n on disk', s.list().map((e) => e.n).join());
}

/* ---------------- 11 / 12. killed or exiting in the middle of a write (child processes) ---------------- */

const STEPS = ['open', 'write', 'fsync', 'close', 'rename'];
const CTRIP = '20261213-120000-c0c0';

function runChild(cfg) {
    const segPath = (p) => /\/tmp\/\d{8}_.*\.csv\.gz\.\d+$/.test(String(p));
    let armed = false;
    const fds = {};
    const die = () => { if (cfg.kind === 'kill') process.kill(process.pid, 'SIGKILL'); else process.exit(0); };
    const hook = (m) => (args, real) => {
        const isSeg = m === 'open' || m === 'rename' ? segPath(args[0]) : fds[args[0]];
        if (m === 'open' && segPath(args[0])) {
            const cb = args[args.length - 1];
            args[args.length - 1] = (err, fd) => { if (!err) fds[fd] = true; cb(err, fd); };
        }
        if (!armed || !isSeg || m !== cfg.step) return real.apply(null, args);
        if (cfg.when === 'before') { die(); return undefined; }
        // the step done, the process ends in its callback (the store never hears back)
        return real.apply(null, args.slice(0, -1).concat([() => die()]));
    };
    const hooks = {};
    STEPS.forEach((m) => { hooks[m] = hook(m); });
    const store = new RecStore({ dir: cfg.dir, version: '0.29.0', machineIdPaths: [cfg.machine], fs: wrapFs(hooks), log: null });
    const open = mkSeg(CTRIP, 50, 30, { why: 'exit', final: true });
    process.on('exit', () => {
        if (cfg.kind !== 'exit') return;
        const r = store.flushSync(open);
        fs.writeFileSync(cfg.out, JSON.stringify(r));
    });
    const go = () => {
        armed = true;
        for (let i = 0; i < cfg.pending; i++) store.add(mkSeg(CTRIP, i, 200, null, 40 + i));
        if (cfg.step === 'gzip' || cfg.step === 'now') die();
    };
    // (after start, once its own index.json write is done: then the only write in flight is the segment's)
    const whenQuiet = () => { if (store._idx.saving) setTimeout(whenQuiet, 2); else go(); };
    if (cfg.step === 'now') { store.start(); go(); return; }
    store.start().then(whenQuiet);
    setTimeout(() => process.exit(3), 5000);
}

async function checkCrashAndExit() {
    const mid = path.join(TMP, 'machine-id-c');
    fs.writeFileSync(mid, 'fedcba9876543210fedcba9876543210');
    const child = (cfg) => childProcess.spawnSync(process.execPath, [__filename, '--child', JSON.stringify(cfg)], { encoding: 'utf8', timeout: 20000 });
    const qFiles = (rec) => ls(path.join(rec, 'q'));
    // 11: SIGKILL at each step
    const killed = [];
    const killBad = [];
    const cases = [['gzip', 'before']].concat(STEPS.reduce((a, s) => a.concat([[s, 'before'], [s, 'after']]), []));
    for (const c of cases) {
        const d = newDir();
        const rec = path.join(d, 'rec');
        const r = child({ dir: rec, step: c[0], when: c[1], kind: 'kill', pending: 1, machine: mid });
        const files = qFiles(rec);
        const landed = c[0] === 'rename' && c[1] === 'after';
        const parsed = files.map((n) => gunzipParse(path.join(rec, 'q', n)));
        const whole = parsed.every((p) => p.ok && p.rows.length === 200);
        const s = new RecStore({ dir: rec, version: '0.29.0', machineIdPaths: [mid] });
        await s.start();
        await idle(s);
        const tmpAfter = ls(path.join(rec, 'tmp'));
        const good = r.signal === 'SIGKILL' && whole && files.length === (landed ? 1 : 0) && tmpAfter.length === 0 && s.list().length === files.length;
        killed.push(c.join(':') + (good ? '' : '!'));
        if (!good) killBad.push(c.join(':') + ' signal ' + r.signal + ' status ' + r.status + ' q ' + files.join('|') + ' whole ' + whole + ' tmp ' + tmpAfter.join('|') + ' ' + (r.stderr || '').slice(0, 300));
    }
    ok(!killBad.length, '11 killed (SIGKILL) at each of ' + cases.length + ' steps of a write: q/ holds the whole segment or none, never a partial one; the next start empties tmp/',
        killBad.join(' || '));
    // 12: process.exit at each step, with flushSync on 'exit'
    const exitBad = [];
    for (const c of cases) {
        const d = newDir();
        const rec = path.join(d, 'rec');
        const out = path.join(d, 'flush.json');
        const r = child({ dir: rec, step: c[0], when: c[1], kind: 'exit', pending: 1, machine: mid, out });
        let res = null;
        try { res = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { res = null; }
        const files = qFiles(rec);
        const parsed = files.map((n) => gunzipParse(path.join(rec, 'q', n)));
        const want = ['00000000_' + CTRIP + '_000000.csv.gz', '00000001_' + CTRIP + '_000050.csv.gz'];
        const seqs = parsed.map((p) => p.ok ? p.meta.seq : -1);
        const tmpNow = ls(path.join(rec, 'tmp'));
        const good = r.status === 0 && res && res.written === 2 && res.error === null && files.join() === want.join() && parsed.every((p) => p.ok) &&
            parsed[0].rows.length === 200 && parsed[1].meta.final === true && parsed[1].meta.why === 'exit' && seqs.join() === '0,50' &&
            parsed.every((p) => p.meta.car === F.carIdFromMachine('fedcba9876543210fedcba9876543210')) && tmpNow.length === 0 &&
            ls(rec).filter((n) => /\.tmp$/.test(n)).length === 0 && JSON.parse(fs.readFileSync(path.join(rec, 'index.json'), 'utf8')).next === 2;
        if (!good) exitBad.push(c.join(':') + ' status ' + r.status + ' ' + JSON.stringify(res) + ' q ' + files.join('|') + ' tmp ' + tmpNow.join('|') + ' ' + (r.stderr || '').slice(0, 300));
    }
    ok(!exitBad.length, '12 exit at each of ' + cases.length + ' steps of a write: flushSync writes it under the same name plus the open segment, whole, once; tmp/ empty; index.json next 2',
        exitBad.join(' || '));
    {
        // three waiting behind the one being written, then the open one: all five, in order
        const d = newDir();
        const rec = path.join(d, 'rec');
        const out = path.join(d, 'flush.json');
        const r = child({ dir: rec, step: 'write', when: 'before', kind: 'exit', pending: 4, machine: mid, out });
        const files = qFiles(rec);
        const metas = files.map((n) => gunzipParse(path.join(rec, 'q', n)).meta);
        ok(r.status === 0 && files.length === 5 && metas.map((m) => m.seq).join() === '0,1,2,3,50' && metas.map((m) => m.n).join() === '0,1,2,3,4',
            '12 the segment being written, three waiting and the open one: all five, in order', files.join(' ') + ' ' + (r.stderr || '').slice(0, 200));
    }
    {
        // an exit before start() finished: the counter from the disk, the car id from car.json
        const d = newDir();
        const rec = path.join(d, 'rec');
        fs.mkdirSync(rec);
        ['tmp', 'q', 'bad'].forEach((x) => fs.mkdirSync(path.join(rec, x)));
        const pre = mkSeg('t0123456789ab', 0, 5);
        fs.writeFileSync(path.join(rec, 'q', F.segmentName(6, 't0123456789ab', 0)), zlib.gzipSync(F.metaLine(Object.assign({}, pre.meta, { n: 6, car: 'car-00beef' })) + '\n' + pre.body));
        fs.writeFileSync(path.join(rec, 'car.json'), '{"car":"car-00beef"}');
        const out = path.join(d, 'flush.json');
        const r = child({ dir: rec, step: 'now', when: 'before', kind: 'exit', pending: 1, machine: mid, out });
        const files = qFiles(rec);
        const metas = files.map((n) => gunzipParse(path.join(rec, 'q', n)).meta);
        ok(r.status === 0 && files.length === 3 && metas.map((m) => m.n).join() === '6,7,8' && metas[1].car === 'car-00beef' && metas[2].car === 'car-00beef' && metas[2].seq === 50,
            '12 an exit before start() finished: written after the segments on disk (n 7, 8), car id from car.json', files.join(' ') + ' ' + (r.stderr || '').slice(0, 200));
    }
}

/* ---------------- 13. wipe ---------------- */

async function checkWipe() {
    const d = newDir();
    const rec = path.join(d, 'rec');
    const hold = [];
    let holding = false;
    const w = wrapFs({
        rename: (args, real) => {
            if (holding && /\/tmp\/\d{8}_/.test(String(args[0]))) { hold.push(() => real.apply(null, args)); return undefined; }
            return real.apply(null, args);
        }
    });
    const s = new RecStore({ dataDir: d, fs: w, version: '0.29.0', machineIdPaths: [] });
    await s.start();
    for (let i = 0; i < 4; i++) s.add(mkSeg('tAAAAAAAAAAAA', i, 20));
    await idle(s);
    await s.markBad(s.list()[0].name, 'x');
    fs.writeFileSync(path.join(rec, 'server.json'), '{"host":"example.org"}');
    const nBefore = s.list().map((e) => e.n).pop();
    holding = true;
    s.add(mkSeg('tAAAAAAAAAAAA', 10, 20));
    s.add(mkSeg('tAAAAAAAAAAAA', 11, 20));
    await waitFor(() => hold.length === 1);
    const p1 = s.wipe(), p2 = s.wipe();
    ok(p1 === p2 && s.stats().pending === 1, '13 wipe twice at once is one wipe; what waited in memory is dropped');
    hold.shift()();
    const res = await p1;
    holding = false;
    await idle(s);
    ok(res.ok === true && ls(path.join(rec, 'q')).length === 0 && ls(path.join(rec, 'bad')).length === 0 && ls(path.join(rec, 'tmp')).length === 0 && s.list().length === 0,
        '13 wipe empties q/, bad/ and tmp/, the write that was in progress included', ls(path.join(rec, 'q')).join());
    const st = s.stats();
    ok(st.segs === 0 && st.bytes === 0 && st.lostSegs === 0 && st.badSegs === 0 && fs.existsSync(path.join(rec, 'car.json')) && fs.existsSync(path.join(rec, 'server.json')),
        '13 stats zero, lost reset; car.json and server.json stay', JSON.stringify(st));
    s.add(mkSeg('tAAAAAAAAAAAA', 12, 20));
    await idle(s);
    ok(s.list().length === 1 && s.list()[0].n > nBefore && s.list()[0].seq === 12, '13 writing goes on after a wipe; the counter never goes back');
    const s2 = new RecStore({ dataDir: newDir(), version: '0.29.0' });
    const r2 = await s2.wipe();
    ok(r2.ok === true, '13 wipe before start() is harmless');
}

/* ---------------- 14. never throws ---------------- */

async function checkNeverThrows() {
    const boom = () => { throw new Error('boom'); };
    const all = {};
    ['mkdir', 'readFile', 'readdir', 'stat', 'unlink', 'rename', 'open', 'write', 'fsync', 'close'].forEach((m) => { all[m] = boom; all[m + 'Sync'] = boom; });
    const throwingLog = { info: boom, warn: boom, error: boom };
    let threw = null;
    try {
        const s = new RecStore({ dataDir: newDir(), fs: all, log: throwingLog, version: '0.29.0' });
        s.onChange(boom);
        s.onQueue(boom);
        await s.start();
        s.add(mkSeg(TRIP, 0, 3));
        await sleep(20);
        const st = s.stats();
        const r = await s.read('00000000_' + TRIP + '_000000.csv.gz');
        const f = s.flushSync(mkSeg(TRIP, 1, 3));
        const ms = await s.markSent('00000000_' + TRIP + '_000000.csv.gz');
        const mb = await s.markBad('00000000_' + TRIP + '_000000.csv.gz');
        const wp = await s.wipe();
        ok(st.state === 'error' && st.ready === true && r.err && f.error && ms === false && mb === false && wp.ok === false,
            '14 an fs that throws on every call: ready, error state, every call answers', JSON.stringify([st.state, f, wp]));
    } catch (e) { threw = e; }
    ok(!threw, '14 ... and nothing throws', threw && threw.stack);
    // callbacks called twice, readdir giving null, stat giving junk
    const twice = wrapFs({
        unlink: (args, real) => { const cb = args[args.length - 1]; real.apply(null, args.slice(0, -1).concat([(e) => { cb(e); cb(e); }])); },
        readdir: (args, real) => { const cb = args[args.length - 1]; if (/\/rec(\/(q|bad|tmp))?$/.test(args[0])) { cb(null, null); return undefined; } return real.apply(null, args); },
        close: (args, real) => { const cb = args[args.length - 1]; real.apply(null, args.slice(0, -1).concat([(e) => { cb(e); cb(e); }])); }
    });
    threw = null;
    try {
        const dd = newDir();
        const s = new RecStore({ dataDir: dd, fs: twice, version: '0.29.0', machineIdPaths: [] });
        await s.start();
        const st0 = s.stats().state;
        ok(st0 === 'ok' && fs.existsSync(path.join(dd, 'rec', 'index.json')), '14 readdir giving null instead of a list: start finishes, state ok', st0);
        s.add(mkSeg(TRIP, 0, 3));
        s.add(mkSeg(TRIP, 1, 3));
        await idle(s);
        await s.markSent(s.list()[0].name);
        await sleep(10);
        ok(s.list().length === 1 && s.stats().state === 'ok', '14 callbacks called twice and readdir giving null change nothing');
    } catch (e) { threw = e; }
    ok(!threw, '14 ... nothing throws', threw && threw.stack);
    // zlib that throws, or fails
    const s3 = new RecStore({ dataDir: newDir(), version: '0.29.0', machineIdPaths: [], zlib: { gzip: boom, gzipSync: boom } });
    await s3.start();
    s3.add(mkSeg(TRIP, 0, 3));
    await idle(s3);
    const f3 = s3.flushSync(mkSeg(TRIP, 1, 3));
    ok(s3.stats().state === 'error' && s3.stats().why === 'write' && s3.list().length === 0 && f3.error === 'write' && s3.stats().lostSegs === 2, '14 a throwing gzip: error write, segments counted lost');
    const s4 = new RecStore({ dataDir: newDir(), version: '0.29.0', machineIdPaths: [], zlib: { gzip: (b, o, cb) => cb(new Error('z')), gzipSync: zlib.gzipSync } });
    await s4.start();
    s4.add(mkSeg(TRIP, 0, 3));
    await idle(s4);
    ok(s4.stats().why === 'write', '14 a failing gzip: error write');
    // garbage everywhere
    threw = null;
    try {
        [null, undefined, 'x', 5, [], { dataDir: 5, capBytes: 'x', log: 'y', fs: null }].forEach((o) => {
            const s = new RecStore(o);
            s.stats(); s.list(); s.onQueue(5)(); s.onChange(null)();
        });
        const s = new RecStore({ dataDir: newDir(), version: '0.29.0', machineIdPaths: [] });
        await s.start();
        [undefined, null, 42, {}, [], 'x', '../../etc/passwd', '0'.repeat(1e5)].forEach((x) => { s.add(x); s.markSent(x); s.markBad(x, x); s.read(x); s.read(x, boom); });
        s.flushSync('nope');
        s.flushSync(null);
        await idle(s);
        await sleep(10);
        ok(s.stats().state === 'ok' && s.list().length === 0, '14 garbage arguments to every call: no effect');
    } catch (e) { threw = e; }
    ok(!threw, '14 ... nothing throws', threw && threw.stack);
}

/* ================= the recorder (part A): rec_signals.js, recorder.js, the hooks ================= */

const KEY = 'K9vQz7XcRtPw3LmN5bHs2DfJ8gYa4UeQ1iOo6Wk0Tn';    // a server key canary: never in a log or the view
const LAT = 55.7558261, LON = 37.6173004;                     // a position canary
const PLACE = 'Tverskaya Moskva';
const IF = RecSignals.IF;
const noop = () => {};
const APP_SIGNALS = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8')).signals || {};

/**
 * A virtual clock for the recorder: mono, wall and /proc/uptime move together; sleep() moves wall and uptime only.
 * o.lag: every timer fires that many ms after it is due (a loop kept busy by the engines' frames), and a repeating one
 * is re-armed from the moment it fired, as Node 8's setInterval is (so its lateness adds up).
 */
function vclock(o) {
    const c = { mono: 5000000, wall: (o && o.wall) || NOW0, upt: 3600, noUptime: !!(o && o.noUptime), timers: new Map(), seq: 0, lag: (o && o.lag) || 0 };
    const add = (fn, ms, every) => {
        const id = ++c.seq;
        c.timers.set(id, { at: c.mono + Math.max(0, Number(ms) || 0), ms: Math.max(1, Number(ms) || 0), fn, every });
        return { id, unref() { return this; }, ref() { return this; } };
    };
    c.setInterval = (fn, ms) => add(fn, ms, true);
    c.setTimeout = (fn, ms) => add(fn, ms, false);
    c.clearInterval = (h) => { if (h) c.timers.delete(h.id); };
    c.clearTimeout = c.clearInterval;
    c.now = () => c.wall;
    c.monoFn = () => c.mono;
    c.uptime = () => (c.noUptime ? null : c.upt);
    const step = (d) => { c.mono += d; c.wall += d; c.upt += d / 1000; };
    c.go = (ms) => {
        const end = c.mono + ms;
        for (let g = 0; g < 1e7; g++) {
            let best = null, bid = 0;
            c.timers.forEach((t, id) => { if (t.at + c.lag <= end && (!best || t.at < best.at || (t.at === best.at && id < bid))) { best = t; bid = id; } });
            if (!best) break;
            if (best.at + c.lag > c.mono) step(best.at + c.lag - c.mono);
            if (best.every) best.at = c.mono + best.ms; else c.timers.delete(bid);
            best.fn();
        }
        if (end > c.mono) step(end - c.mono);
    };
    /** the recorder's 100 ms beat (a timer of at most TICK_MS, repeating or not): 1 while on, 0 while off */
    c.beats = () => Array.from(c.timers.values()).filter((t) => t.ms <= TripRecorder.TICK_MS).length;
    c.sleep = (ms) => { c.wall += ms; c.upt += ms / 1000; };
    return c;
}
const settle = async (n) => { for (let i = 0; i < (n || 8); i++) await new Promise((r) => setImmediate(r)); };

/**
 * A stand-in for kit/runtime/signals.js under the real SignalHub: behave[iface] 'ok' | 'error' (no config: no native
 * step, as loadConfig throwing) | 'never' (its init never settles) | 'throw'; fifo: every native step through one queue
 * as signals.js does (build+init, availability, one subscribe per field). deliver() reaches only subscribed fields.
 */
function fakeSignals(behave, fifo) {
    const S = { h: {}, res: {}, subscribed: {}, watched: [], calls: 0, answered: 0, values: {}, getters: {}, chain: Promise.resolve(), fifo: !!fifo };
    const native = (fn) => {
        if (!S.fifo) return new Promise((res, rej) => setImmediate(() => { try { Promise.resolve(fn()).then(res, rej); } catch (e) { rej(e); } }));
        const run = () => new Promise((res, rej) => setImmediate(() => { try { Promise.resolve(fn()).then(res, rej); } catch (e) { rej(e); } }));
        const p = S.chain.then(run, run);
        S.chain = p.catch(noop);
        return p;
    };
    S.watch = async (iface, inst, h) => {
        S.watched.push(iface);
        const b = (behave && behave[iface]) || 'ok';
        if (b === 'throw') throw new Error('watch boom');
        const res = { iface, available: false, proxy: null, error: null, shutdown: () => Promise.resolve() };
        S.res[iface] = res;
        if (b === 'error') { res.error = 'Error: no SOME/IP config for ' + iface; return res; }
        const proxy = await native(() => (b === 'never' ? new Promise(noop) : { getValue: (f) => { S.getters[iface + '.' + f] = (S.getters[iface + '.' + f] || 0) + 1; return Promise.resolve(S.values[iface + '.' + f]); } }));
        res.proxy = proxy;
        await native(noop);
        for (const f of Object.keys(h)) await native(() => { S.subscribed[iface + '.' + f] = true; });
        S.h[iface] = h;
        res.available = true;
        return res;
    };
    S.deliver = (iface, field, v) => { if (S.subscribed[iface + '.' + field] && S.h[iface] && typeof S.h[iface][field] === 'function') S.h[iface][field](v); };
    S.call = () => { S.calls++; return native(() => { S.answered++; return 'answer'; }); };
    S.proxy = () => Promise.reject(new Error('none'));
    S.set = () => Promise.reject(new Error('none'));
    S.on = () => Promise.resolve();
    S.onAvailable = () => Promise.resolve();
    // a field has a getter only when app.json asks for one ("r"): the build keeps no other access (T2-1)
    S.loadConfig = (iface) => {
        const want = APP_SIGNALS[iface] || {}, fields = {};
        Object.keys(want).forEach((f) => { if (f[0] !== '_' && typeof want[f] === 'string') fields[f] = want[f].indexOf('r') >= 0 ? { getter: true, notifier: true } : { notifier: true }; });
        return { fields };
    };
    S.hasNative = () => true;
    return S;
}

/** The recorder's own fake store (sync): what it was given. Its dir is its own (the GPS watch breaker lives there). */
let fakeStores = 0;
function fakeStore(dir) {
    const s = { added: [], flushed: [], starts: 0, wipes: 0, lost: 0, state: 'ok', why: null, car: 'car-abc123', dir: dir || path.join(TMP || os.tmpdir(), 'no-such-rec-' + (++fakeStores)), fns: [] };
    s.start = () => { s.starts++; return Promise.resolve(); };
    s.add = (seg) => { s.added.push(seg); return true; };
    s.flushSync = (seg) => { if (seg) s.flushed.push(seg); return { written: seg ? 1 : 0, error: null }; };
    s.stats = () => ({ state: s.state, why: s.why, ready: true, bytes: 4096, cap: 33554432, capEff: 33554432, segs: s.added.length, trips: 1, unsentSegs: s.added.length,
        unsentBytes: 4096, sentSegs: 0, badSegs: 0, badBytes: 0, lostSegs: s.lost, lostBytes: 0, lastSentAt: null, pending: 0, car: s.car });
    s.wipe = () => { s.wipes++; s.lost = 0; return Promise.resolve({ ok: true, error: null }); };
    s.onChange = (fn) => { s.fns.push(fn); return noop; };
    s.onQueue = () => noop;
    return s;
}
class FakeUp {
    constructor(o) {
        FakeUp.last = this;
        this.o = o; this.calls = []; this.fns = [];
        this.secret = { key: KEY, host: 'rec.example.org' };
        this.v = { state: 'noserver', host: null, code: null, sent: 0, total: 0, http: null, lastAt: null, nextMs: null, key: KEY, headers: { authorization: 'Bearer ' + KEY } };
    }
    start() { this.calls.push('start'); }
    stop() { this.calls.push('stop'); }
    kick() { this.calls.push('kick'); }
    view() { return this.v; }
    setHost(t) { this.calls.push('setHost'); return Promise.resolve(/[^\x20-\x7e]/.test(t) ? { ok: false, why: 'latin', key: KEY } : { ok: true, key: KEY }); }
    forget() { this.calls.push('forget'); return Promise.resolve({ ok: true }); }
    reconnect() { this.calls.push('reconnect'); return Promise.resolve({ ok: true }); }
    pageOpen(b) { this.calls.push('pageOpen ' + b); }
    onWake() { this.calls.push('onWake'); }
    onTrip(b) { this.calls.push('onTrip ' + b); }
    onChange(fn) { this.fns.push(fn); }
}
function fakeSettings(v) {
    const s = { v: Object.assign({ recOn: true, autoStart: true }, v || {}), fns: [] };
    s.get = (k) => s.v[k];
    s.set = (k, x) => { s.v[k] = x; s.fns.forEach((fn) => fn(k, x)); };
    s.onChange = (fn) => { s.fns.push(fn); };
    return s;
}

/**
 * A recorder on the real SignalHub over fakeSignals, a virtual clock and (unless real: true) the fake store. An engine
 * stand-in watches CDS and Vehicle2 in the same pass first (what hud.js's Car does).
 */
async function mkRec(o) {
    o = o || {};
    const c = vclock(o.clock);
    const S = fakeSignals(o.behave, o.fifo);
    const log = quietLog();
    const hub = new SignalHub(S, log);
    const eng = { rpm: [], speed: [] };
    hub.watch(IF.CDS, '1', { statusEngineSpeed2: (v) => eng.rpm.push(v.actualValueRPMEngineCrankshaft) }, log);
    hub.watch(IF.V2, '1', { statusCarSpeed2: (v) => eng.speed.push(v.speedVehicleCentreOfGravity) }, log);
    if (o.eagerGps) hub.watch(IF.POS, 'Main_Instance', { currentLocation: noop }, log);
    const settings = o.settings || fakeSettings(o.values);
    const store = o.store || (o.real ? undefined : fakeStore());
    // the car's clock (car_clock.js): by default a stand-in for a car whose cluster says UTC+3; carClock: null for none
    const carClock = o.carClock === undefined ? { offset: () => 180 } : o.carClock;
    const rec = new TripRecorder(Object.assign({
        hub, settings, log, dataDir: o.dataDir || path.join(TMP, 'never'), spec: { version: '0.29.0', config: { recorder: o.cfg || {} } }, Uploader: o.Uploader === undefined ? FakeUp : o.Uploader,
        clock: carClock,
        now: c.now, mono: c.monoFn, setInterval: c.setInterval, clearInterval: c.clearInterval, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
        uptime: c.uptime, bootId: '6f1c0a52-8d1e-4c33-9a43-1b2e3f4a5b6c', random: () => 'a1b2c3d4e5f6',
    }, store ? { store } : {}, o.extra || {}));
    const X = { c, S, hub, log, eng, settings, store: store || rec.store, rec, up: FakeUp.last };
    X.d = (iface, field, v) => S.deliver(iface, field, deepFreeze(v));
    X.rpm = (r) => X.d(IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(r * 4) });
    X.speed = (k) => X.d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(k * 64) });
    X.vs = (n) => X.d(IF.VC, 'VehicleCondition', { statusConditionVehicle: n });
    /** ms of driving: rpm and speed notified every tick (rpm wobbling), the clock moved */
    X.drive = (ms, kmh, rpm) => { for (let t = 0; t < ms; t += 100) { X.rpm((rpm || 2000) + (t % 300) / 10); if (kmh !== undefined) X.speed(kmh + (t % 200) / 1000); c.go(100); } };
    X.metas = () => X.store.added.map((s) => s.meta);
    X.parse = (s) => F.parseSegment(F.metaLine(Object.assign({ car: 'car-abc123' }, s.meta)) + '\n' + s.body);
    if (o.start !== false) rec.start();
    await settle(o.fifo ? 400 : 12);
    // the lazy GPS watches (recording on): settled before the test drives, as on the car (a fixed number of event-loop
    // turns is not enough on every Node: 8's microtasks run between its immediates differently); bounded
    const hangs = !!o.behave && RecSignals.NEW.some((w) => o.behave[w[0]] === 'never');
    const busy = () => RecSignals.NEW.some((w) => rec.sig.newState[w[0]] === 'waiting' || rec.sig.newState[w[0]] === 'pending');
    for (let i = 0; i < 2000 && !hangs && rec.started && busy(); i++) await settle(1);
    return X;
}
const lastSeg = (X) => X.store.added[X.store.added.length - 1];
const colOf = (p, key) => p.cols.indexOf(key);
const cellAt = (p, row, key) => (p.rows[row] || [])[colOf(p, key)];

/* ---------------- 16. car.js exports ---------------- */

function checkCarExports() {
    ok(typeof Car.gearOf === 'function' && typeof Car.stageOf === 'function', '16 car.js exports gearOf and stageOf');
    ok(Car.gearOf('G3') === 3 && Car.gearOf(5) === 3 && Car.gearOf('R') === -1 && Car.gearOf(1) === -1 && Car.gearOf('N_OR_P') === 0 && Car.gearOf(2) === 0 && Car.gearOf('X') === undefined &&
        Car.stageOf('D') === 'D' && Car.stageOf(1) === 'P' && Car.stageOf(4) === 'D' && Car.stageOf(9) === undefined, '16 gearOf / stageOf: names and wire numbers');
    ok(RecSignals.hasCar(), '16 rec_signals loads kit/car through ./kit/car (guarded)');
}

/* ---------------- 17. decoders ---------------- */

function checkDecoders() {
    const near = (a, b) => (a === null || b === null ? a === b : typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)) + 1e-9);
    const same = (got, want) => Object.keys(want).every((k) => (typeof want[k] === 'string' ? got[k] === want[k] : near(got[k], want[k])));
    const st = RecSignals.newState();
    const g = (raw) => 32500 + raw / 0.002 * 9.80665;
    const C = [
        [IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: 6400 }, { speed_kmh: 100 }], [IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: 65535 }, { speed_kmh: null }],
        [IF.V2, 'statusCarSpeed2', {}, { speed_kmh: null }], [IF.V2, 'statusCarSpeed2', null, { speed_kmh: null }], [IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: '64' }, { speed_kmh: null }],
        [IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 12000 }, { rpm: 3000 }], [IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 65535 }, { rpm: null }],
        [IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 255 }, { coolant_temp_c: 90, oil_temp_c: null }],
        [IF.CDS, 'statusEngineTemperature', { temperatureEngineOilDrive: 148 }, { coolant_temp_c: null, oil_temp_c: 100 }],
        [IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: g(0.5) }, { g_long: 0.5 }],
        [IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: g(-0.25) }, { g_lat: -0.25 }],
        [IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: 65535 }, { g_long: null }],
        [IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 32768 }, { yaw_dps: 0 }], [IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 34768 }, { yaw_dps: 10 }],
        [IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 30768 }, { yaw_dps: -10 }], [IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 65535 }, { yaw_dps: null }],
        [IF.CDS2, 'statusYawVelocityVehicle', {}, { yaw_dps: null }],
        [IF.CDS2, 'statusIndicate', 2, { indicator: 2 }], [IF.CDS2, 'statusIndicate', { indicateLeft: 1, indicateRight: 0 }, { indicator: '1:0' }],
        [IF.CDS2, 'statusIndicate', { on: true, side: { left: false, right: 2.6, name: 'RIGHT' }, deep: { a: { b: 7 } }, txt: 'x' }, { indicator: '1:0:3' }],
        [IF.CDS2, 'statusIndicate', { name: 'OFF' }, { indicator: null }], [IF.CDS2, 'statusIndicate', null, { indicator: null }],
        [IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 120 }, { boost_fes_kpa: 120 }], [IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 255 }, { boost_fes_kpa: null }],
        [IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: 2847 }, { torque_nm: 400 }], [IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: 1047 }, { torque_nm: -500 }],
        [IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: 4095 }, { torque_nm: null }],
        [IF.FES, 'statusVehicleDynamicEngine', { displaySportEnginePower: 80, displaySportEngineTorque: 255 }, { power_pct: 80, torque_pct: null }],
        [IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 'SPORT_DYNAMIC' }, { drive_mode: 'SPORT_DYNAMIC' }],
        [IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 4 }, { drive_mode: 4 }],
        [IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: { name: 'COMFORT', value: 4 } }, { drive_mode: 'COMFORT' }],
        [IF.FES, 'statusFESVehicleDynamicSwitchHMI', {}, { drive_mode: null }],
        [IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 130 }, { rev_max_rpm: 6500 }], [IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 255 }, { rev_max_rpm: null }],
        [IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 10 }, { rev_max_rpm: null }],
        [IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41, range: 452, mileageKilometre: 23817 }, { fuel_l: 41, range_km: 452, odo_km: 23817 }],
        [IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 255, range: 4095, mileageKilometre: 16777215 }, { fuel_l: null, range_km: null, odo_km: null }],
        [IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 30, range: 300 }, { fuel_l: 30, range_km: 300, odo_km: null }],
        [IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' }, { program: 'S' }], [IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 2 }, { program: 'M' }],
        [IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 0 }, { program: 'D' }], [IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'D_PROGRAMM' }, { program: 'D' }],
        [IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 7 }, { program: null }],
        [IF.ENV, 'ExteriorTemperature', { temperatureExterior: 130 }, { ambient_temp_c: 25 }], [IF.ENV, 'ExteriorTemperature', { temperatureExterior: 255 }, { ambient_temp_c: null }],
        [IF.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' }, { vstate: 10 }], [IF.VC, 'VehicleCondition', { statusConditionVehicle: 12 }, { vstate: 12 }],
        [IF.VC, 'VehicleCondition', { statusConditionVehicle: 15 }, { vstate: null }],
        [IF.POS, 'currentLocation', { coordinatesValid: true, heightValid: true, latitude: LAT, longitude: LON, height: { unit: 'METER', displayLength: 150, rawLengthMeter: 151.5 }, heading: 271.5, status: 'ON_ROAD', city: PLACE },
            { lat: LAT, lon: LON, alt_m: 151.5, heading_deg: 271.5, map_status: 'ON_ROAD' }],
        [IF.POS, 'currentLocation', { coordinatesValid: false, heightValid: false, latitude: LAT, longitude: LON, height: { rawLengthMeter: 151.5 }, heading: 90, status: 1 },
            { lat: null, lon: null, alt_m: null, heading_deg: 90, map_status: 1 }],
        [IF.POS, 'currentLocation', { latitude: 0, longitude: 0, heading: 400 }, { lat: null, lon: null, heading_deg: null }],
        [IF.POS, 'currentLocation', { latitude: 91, longitude: 10, height: 40 }, { lat: null, lon: null, alt_m: 40 }],
        [IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: 2323529010, statusGPSLongitudeCAN: 2156016555 }, { gnss_lat: 48.901489444, gnss_lon: 2.370251944 }],
        [IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: 4294967295, statusGPSLongitudeCAN: 2147483647 }, { gnss_lat: null, gnss_lon: null }],
        [IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: 2147483648, statusGPSLongitudeCAN: 2147483648 }, { gnss_lat: null, gnss_lon: null }],
        [IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 256 | 32, statusHeadingGPSCAN: 1234, speedGPSCAN: 17500, statusHeightGPSCAN: 32900 },
            { gps_fix: 3, gps_dr: 1, gnss_heading_raw: 1234, gnss_speed_raw: 17500, gnss_height_raw: 32900 }],
        [IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 128 }, { gps_fix: 2, gps_dr: 0, gnss_heading_raw: null }],
        [IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 4095 }, { gps_fix: null, gps_dr: null }],
    ];
    const wrong = [];
    C.forEach((c) => {
        const got = RecSignals.decode(c[0], c[1], deepFreeze(c[2]), st);
        if (!same(got, c[3])) wrong.push(c[1] + ' ' + JSON.stringify(c[2]).slice(0, 60) + ' -> ' + JSON.stringify(got));
    });
    ok(!wrong.length, '17 decoders: ' + C.length + ' cases (scalings, "no value" markers, missing members, enum names and numbers), from deep-frozen structs', wrong.join(' | '));
    // the units the car is set to
    const u = RecSignals.newState();
    RecSignals.decode(IF.VEH, 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 3, unitOfMeasurementTemperature: 'F' }, u);
    const bp = RecSignals.decode(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 150 }, u);
    const tp = RecSignals.decode(IF.TPMS, 'statusTyrePressure', { actualValuePressureTyreFLH: 464, actualValuePressureTyreFRH: 65532, actualValuePressureTyreRLH: 464, actualValuePressureTyreRRH: 464 }, u);
    const tt = RecSignals.decode(IF.TPMS, 'statusTyreTemperature', { actualValueTemperatureTyreFLH: 139, actualValueTemperatureTyreFRH: 65535 }, u);
    ok(near(bp.boost_fes_kpa, 103.4214) && near(tp.tyre_press_fl_bar, 46.4 / 14.5038) && tp.tyre_press_fr_bar === null && near(tt.tyre_temp_fl_c, 37.2222222) && tt.tyre_temp_fr_c === null &&
        tt.tyre_temp_rl_c === null, '17 a car set to psi and F: FES boost 0.1 psi per step, tyres in bar and C', JSON.stringify([bp, tp.tyre_press_fl_bar, tt.tyre_temp_fl_c]));
    const b = RecSignals.newState();
    RecSignals.decode(IF.VEH, 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 'BAR', unitOfMeasurementTemperature: 1 }, b);
    const tb = RecSignals.decode(IF.TPMS, 'statusTyrePressure', { actualValuePressureTyreFLH: 25 }, b), tc = RecSignals.decode(IF.TPMS, 'statusTyreTemperature', { actualValueTemperatureTyreFLH: 65 }, b);
    ok(near(tb.tyre_press_fl_bar, 2.5) && near(tc.tyre_temp_fl_c, 25), '17 a car set to bar and C: 25 -> 2.50 bar, 65 -> 25 C');
    // the gear: the gearbox status has the column once it gave a gear; DataPowerTrain2's selection until then
    const s1 = RecSignals.newState();
    const a = RecSignals.decode(IF.VI, 'DataPowerTrain2', { statusGearSelectionDrive: '_4' }, s1);
    const a2 = RecSignals.decode(IF.VI, 'DataPowerTrain2', { statusGearSelectionDrive: 'NP' }, s1);
    const a3 = RecSignals.decode(IF.VI, 'DataPowerTrain2', { statusGearSelectionDrive: 2 }, s1);
    const gb0 = RecSignals.decode(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'INIT', statusActualStageDrive: 'X' }, s1);
    const gb = RecSignals.decode(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 5, statusActualStageDrive: 4 }, s1);
    const a4 = RecSignals.decode(IF.VI, 'DataPowerTrain2', { statusGearSelectionDrive: 3 }, s1);
    const gb2 = RecSignals.decode(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G9', statusActualStageDrive: 'UNKNOWN' }, s1);
    ok(a.gear === 4 && a.lever === 'D' && a2.gear === 0 && a2.lever === null && a3.gear === -1 && a3.lever === 'R' && JSON.stringify(gb0) === '{}' &&
        gb.gear === 3 && gb.lever === 'D' && JSON.stringify(a4) === '{}' && gb2.gear === 9 && gb2.lever === null,
        '17 gear and lever: DataPowerTrain2 until the gearbox status gives one, then the gearbox status alone (its "no value" empties)', JSON.stringify([a, a2, a3, gb0, gb, a4, gb2]));
    // BasicDataSet: the gearbox oil only once it moved by 1 C since the start; the xDrive split while its qualifier is valid
    const s2 = RecSignals.newState();
    const o1 = RecSignals.decode(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 98, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 2500, qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 'SIGNALWERT_IST_GUELTIG' }, s2);
    const o2 = RecSignals.decode(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 99, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 2500, qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 'SIGNALWERT_IST_UNGUELTIG' }, s2);
    const o3 = RecSignals.decode(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 255, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 65535 }, s2);
    const o4 = RecSignals.decode(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 98, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 3000 }, s2);
    ok(o1._bdsOil === null && o1.awd_rear_pct === 25 && o2._bdsOil === 51 && o2.awd_rear_pct === null && o3._bdsOil === null && o3.awd_rear_pct === null && o4._bdsOil === 50 && o4.awd_rear_pct === 30,
        '17 BasicDataSet: gearbox oil only once it moved 1 C (then kept), the split while valid (no qualifier: valid)', JSON.stringify([o1, o2, o3, o4]));
    // never written: a struct whose every property set throws, and frozen nested members
    let wrote = 0;
    const trap = (obj) => new Proxy(obj, { set() { wrote++; return false; }, defineProperty() { wrote++; return false; }, deleteProperty() { wrote++; return false; },
        get(t, k) { const v = t[k]; return v && typeof v === 'object' ? trap(v) : v; } });
    const sw = RecSignals.newState();
    C.forEach((c) => { if (c[2] && typeof c[2] === 'object') RecSignals.decode(c[0], c[1], trap(JSON.parse(JSON.stringify(c[2]))), sw); });
    ok(wrote === 0, '17 decoders never write the struct the hub hands every watcher (R12)', wrote + ' writes');
    // every column has a source; every decoder fills only its interface's columns
    const filled = {};
    Object.keys(RecSignals.IFACE_COLS).forEach((i) => RecSignals.IFACE_COLS[i].forEach((c) => { filled[c] = (filled[c] || 0) + 1; }));
    // the turn and sent columns (0.36) come from the recorder's turn source (turnTick), not an interface
    const TS = RecSignals.TURN_KEYS.concat(RecSignals.SENT_KEYS || []);
    const noSource = F.COLUMNS.filter((c, i) => !filled[i] && !c.uds && TS.indexOf(c.key) < 0);
    const twice = F.COLUMNS.filter((c, i) => filled[i] > 1);
    ok(!noSource.length && !twice.length && TS.every((k) => !filled[F.INDEX[k]] && !F.BY_KEY[k].uds),
        '17 every column has one interface, an engine-unit hook or (the 13 turn and 3 sent columns) the turn source as its source', noSource.map((c) => c.key).concat(twice.map((c) => c.key + 'x2')).join());
    // fuzz: random structs never throw, give only their interface's columns, values of the column's type
    const rnd = prng(17);
    const odd = [NaN, Infinity, -Infinity, -0, 0, 1, 255, 4095, 65535, 65532, 2147483647, 4294967295, 1e300, -1e300, 0.5, '', 'x', 'SPORT', '=1+2', null, undefined, true, false, {}, [], [1, 2], { name: 'X' }, { value: 3 }];
    const members = ['speedVehicleCentreOfGravity', 'actualValueRPMEngineCrankshaft', 'temperatureEngineDrive', 'temperatureEngineOilDrive', 'longitudinalAccelerationCentreOfGravity',
        'lateralAccelerationCentreOfGravity', 'displayBoostPressure', 'actualValueTorqueCrankshaft', 'displaySportEnginePower', 'displaySportEngineTorque', 'actualValueModeDrivingExperience',
        'statusActualGearDrive', 'statusActualStageDrive', 'statusGearSelectionDrive', 'rPMEngineMaximumAllowed', 'valueTemperatureTransmissionOil',
        'valueDistributionLongitudinalTorqueRearAxisFrontAxis', 'qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis', 'fluidLevelFuelTank', 'range', 'mileageKilometre',
        'unitOfMeasurementAirPressure', 'unitOfMeasurementTemperature', 'displayProgramGearbox', 'actualValuePressureTyreFLH', 'actualValueTemperatureTyreRRH', 'temperatureExterior',
        'statusConditionVehicle', 'coordinatesValid', 'heightValid', 'latitude', 'longitude', 'height', 'heading', 'status', 'statusGPSLatitudeCAN', 'statusGPSLongitudeCAN',
        'statusQualityPositionGPSCAN', 'statusHeadingGPSCAN', 'speedGPSCAN', 'statusHeightGPSCAN', 'yawVelocityVehicle', 'indicateLeft'];
    let threw = 0, bad = 0, sample = '';
    const fs0 = RecSignals.newState();
    for (let k = 0; k < 20000; k++) {
        const key = RecSignals.DECODED[Math.floor(rnd() * RecSignals.DECODED.length)];
        const iface = key.split('|')[0], field = key.split('|')[1];
        let v;
        const r = rnd();
        if (r < 0.1) v = odd[Math.floor(rnd() * odd.length)];
        else {
            v = {};
            const n = Math.floor(rnd() * 6);
            for (let j = 0; j < n; j++) v[members[Math.floor(rnd() * members.length)]] = rnd() < 0.5 ? odd[Math.floor(rnd() * odd.length)] : Math.floor((rnd() - 0.2) * Math.pow(10, Math.floor(rnd() * 11)));
            if (rnd() < 0.3) v.height = { rawLengthMeter: odd[Math.floor(rnd() * odd.length)] };
        }
        let out;
        try { out = RecSignals.decode(iface, field, deepFreeze(v), fs0); } catch (e) { threw++; continue; }
        const allowed = RecSignals.IFACE_COLS[iface];
        Object.keys(out).forEach((ck) => {
            if (ck === '_bdsOil') { if (!(out[ck] === null || isFinite(out[ck]))) bad++; return; }
            const i = F.INDEX[ck], col = F.COLUMNS[i];
            const x = out[ck];
            const typed = x === null || (col && (col.type === 'text' ? typeof x === 'string' || (typeof x === 'number' && isFinite(x)) : typeof x === 'number' && isFinite(x)));
            if (i === undefined || allowed.indexOf(i) < 0 || !typed) { bad++; if (!sample) sample = key + ' ' + ck + '=' + String(x); }
        });
    }
    ok(!threw && !bad, '17 fuzz: 20000 random structs never throw; only the interface\'s columns, finite numbers or text', threw + ' threw, ' + bad + ' bad ' + sample);
    // the log's shapes: member names and types, never a value but the kept flags
    const sh = RecSignals.shape(deepFreeze({ coordinatesValid: true, heightValid: false, latitude: LAT, longitude: LON, height: { unit: 'METER', rawLengthMeter: 151.5 }, heading: 271.5,
        status: 'ON_ROAD', city: PLACE, district: 'Tverskoy', country: 'Russia', countryCode: 'RU', statusQualityPositionGPSCAN: 256 | 32, list: [1, 2], fn: 'x\u0000' }));
    ok(sh.indexOf('coordinatesValid: true') >= 0 && sh.indexOf('status: ON_ROAD') >= 0 && sh.indexOf('latitude: number') >= 0 && sh.indexOf('city: string') >= 0 &&
        sh.indexOf('dr 1 2d 0 3d 1') >= 0 && !/55\.7|37\.6|Tver|Russia|RU\b|151/.test(sh), '17 a shape: names, types, the validity flags, status and fix bits; no number, no place name', sh);
}

/* ---------------- 18. hold rules ---------------- */

async function checkHold() {
    const X = await mkRec();
    const p = (key) => X.rec.sig.cell[F.INDEX[key]];
    X.vs(10);
    X.speed(100);
    X.d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 140 });
    X.drive(300000, undefined);           // 5 min: rpm notified, speed and coolant never again
    ok(p('speed_kmh') === '100.0' && p('coolant_temp_c') === '90' && X.rec.trip, '18 E: a steady speed and coolant are still there after 5 min without a notification', p('speed_kmh') + ' ' + p('coolant_temp_c'));
    X.speed(1023.984375);          // raw 65535: the car's "no value"
    ok(p('speed_kmh') === '', '18 E: the car\'s "no value" marker empties the cell at once (no last value kept)');
    X.d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: 32600 });
    X.d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: 65535 });
    ok(p('g_long') === '', '18 E: an invalid G empties it (car.js keeps the last one for the theme; the recorder does not)');
    // UDS: held max(10 s, 4 x pace)
    const H = X.rec.hooks();
    H.put('oilPressure', 3.5); H.put('batteryVoltage', 14.31); H.put('boost', 0.85); H.put('boostTarget', 1.287); H.put('baro', 101.3);
    X.drive(9000);
    const at9 = [p('oil_press_bar'), p('battery_v'), p('boost_dme_kpa'), p('boost_target_kpa'), p('baro_kpa')].join(' ');
    X.drive(1100);
    const at10 = [p('oil_press_bar'), p('battery_v'), p('boost_dme_kpa')].join(' ');
    X.drive(30000);
    const at41 = [p('battery_v'), p('baro_kpa')].join(' ');
    ok(at9 === '3.50 14.31 85.0 129 101.3' && at10 === ' 14.31 ' && at41 === ' 101.3' && RecSignals.UDS_STALE.oilPressure === 10000 && RecSignals.UDS_STALE.batteryVoltage === 40000,
        '18 U: an engine-unit value is held max(10 s, 4 x its pace), then empty (oil pressure 10 s, battery 40 s, baro 240 s)', at9 + ' | ' + at10 + ' | ' + at41);
    // boost: two columns (S1): the sport display's is E-held, the engine unit's U-held
    X.d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 95 });
    H.put('boost', 0.9);
    X.drive(15000);
    ok(p('boost_fes_kpa') === '95.0' && p('boost_dme_kpa') === '', '18 boost: the sport display\'s column held (E), the engine unit\'s gone after 10 s (U): two sensors, two columns', p('boost_fes_kpa') + '|' + p('boost_dme_kpa'));
    // provider loss: that interface's cells empty, the others stay
    X.d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41, range: 452, mileageKilometre: 23817 });
    X.c.go(100);
    X.S.res[IF.KOMBI].available = false;
    X.c.go(100);
    ok(p('fuel_l') === '' && p('odo_km') === '' && p('boost_fes_kpa') === '95.0' && p('coolant_temp_c') === '90', '18 a provider going away empties its interface\'s cells only');
    X.S.res[IF.KOMBI].available = true;
    X.rec.stop();
    // the gearbox oil: the engine units' while 15 s old, else BasicDataSet's once it moved, else empty
    const Y = await mkRec();
    const q = () => Y.rec.sig.cell[F.INDEX.gearbox_oil_temp_c];
    Y.vs(10);
    Y.drive(500);
    Y.d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 120 });
    const unmoved = q();
    Y.d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 121 });
    const moved = q();
    Y.rec.hooks().put('gearboxOil', 75.4);
    const uds = q();
    Y.d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 125 });
    const still = q();
    Y.drive(16000);
    const back = q();
    Y.d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 255 });
    ok(unmoved === '' && moved === '73' && uds === '75' && still === '75' && back === '77' && q() === '',
        '18 gearbox oil: the engine units\' (75) while at most 15 s old, then BasicDataSet\'s once it moved (73, 77), its 255 empties', [unmoved, moved, uds, still, back, q()].join(' '));
    Y.rec.stop();
}

/* ---------------- 19. the fresh mask, the update counts ---------------- */

async function checkFresh2() {
    const X = await mkRec();
    X.d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 140 });   // before the trip: held, not fresh
    X.c.go(100);                         // a tick without a trip: the bits and counts start again
    X.c.go(70);
    X.vs(10);                            // 30 ms before the tick that opens the trip (DATA4): row 0 must have them
    X.d(IF.POS, 'currentLocation', { coordinatesValid: true, latitude: LAT, longitude: LON, heading: 10, status: 'ON_ROAD' });
    X.c.go(30);                          // the trip starts, row 0
    X.rpm(2000); X.c.go(100);            // row 1: rpm fresh
    X.c.go(100);                         // row 2: nothing new
    X.speed(50); X.speed(65535 / 64); X.c.go(100);   // row 3: speed twice (a value, then "no value"): fresh, empty
    X.rec.hooks().put('oilPressure', 3); X.c.go(100);  // row 4: an engine-unit value
    X.rec.sendNow();
    const s = lastSeg(X);
    const pp = X.parse(s);
    const bit = (row, key) => F.freshHas(pp.rows[row][2], F.INDEX[key]);
    ok(pp.ok && pp.rows.length === 5, '19 five rows', pp.error);
    ok(pp.ok && !bit(0, 'coolant_temp_c') && cellAt(pp, 0, 'coolant_temp_c') === '90', '19 the trip\'s first row: a value held from before the tick before it is there but not fresh');
    ok(pp.ok && bit(0, 'vstate') && bit(0, 'lat') && bit(0, 'lon') && !bit(1, 'vstate') && cellAt(pp, 0, 'vstate') === '10',
        '19 ... the samples that came since the tick before (the one that opened the trip, a GPS fix) are fresh in row 0 (DATA4)', pp.rows[0] && pp.rows[0][2]);
    ok(pp.ok && bit(1, 'rpm') && !bit(2, 'rpm') && !bit(1, 'speed_kmh') && bit(3, 'speed_kmh') && cellAt(pp, 3, 'speed_kmh') === '' && bit(4, 'oil_press_bar') && !bit(4, 'rpm'),
        '19 fresh bit i = column i got an update since the row before ("no value" too); held values are not fresh', pp.rows.map((r) => r[2]).join(' '));
    ok(s.meta.upd.rpm === 1 && s.meta.upd.speed_kmh === 2 && s.meta.upd.oil_press_bar === 1 && s.meta.upd.vstate === 1 && s.meta.upd.lat === 1 && s.meta.upd.coolant_temp_c === undefined,
        '19 meta.upd: the segment\'s updates per column (zeros left out; from the tick before the trip\'s first row)', JSON.stringify(s.meta.upd));
    X.rec.stop();
}

/* ---------------- 20. trips and segments ---------------- */

async function checkTrips() {
    {
        // the vehicle state: 7 opens (no rpm needed), 12 ends at once
        const X = await mkRec();
        X.vs('PRUEFEN_ANALYSE_DIAGNOSE');
        X.c.go(100);
        const open7 = !!X.rec.trip;
        X.vs(10); X.drive(30000, 30);
        X.vs(12);
        X.c.go(100);
        const m = X.metas();
        ok(open7 && !X.rec.trip && m.length === 1 && m[0].final === true && m[0].why === 'end' && m[0].seq === 0 && X.log.lines.some((l) => /trip \S+ started \(vehicle state 7\)/.test(l)),
            '20 vehicle state 7 opens a trip, 12 ends it at once (final, why end)', JSON.stringify(m.map((x) => [x.seq, x.why, x.final])));
        const pe = X.parse(lastSeg(X));
        const lastRow = pe.rows[pe.rows.length - 1] || [];
        ok(pe.ok && lastRow[colOf(pe, 'vstate')] === '12' && pe.rows[pe.rows.length - 2][colOf(pe, 'vstate')] === '10' && F.freshHas(lastRow[2], F.INDEX.vstate),
            '20 ... and the trip\'s last row holds the switch-off state (fresh): the data shows how it ended', JSON.stringify(lastRow.slice(0, 4)));
        X.drive(5000, 0, 800);
        ok(!X.rec.trip, '20 ... and no new trip while the state says switch-off, even with the engine still turning');
        X.rec.stop();
    }
    {
        // no vehicle state: rpm opens it; rpm stops coming (held at 800) -> carOn false after 5 s -> ends 120 s later
        const X = await mkRec();
        X.drive(1000, undefined, 800);
        const opened = !!X.rec.trip;
        const id = X.rec.trip && X.rec.trip.id;
        X.c.go(120000);
        const at120 = !!X.rec.trip;
        X.c.go(6000);
        const m = X.metas();
        ok(opened && /^20261211-\d{6}-a1b2$/.test(id), '20 rpm alone opens a trip; its id is the UTC date-time and 4 hex', id);
        ok(at120 && !X.rec.trip && m.length && m[m.length - 1].final === true && m[m.length - 1].why === 'end' && m.slice(0, -1).every((x) => x.final === false),
            '20 the rpm held but no longer notified: no carOn after 5 s, the trip ends 120 s later (R7: a held value never keeps a trip open)', JSON.stringify(m.map((x) => [x.seq, x.why, x.final])));
        ok(m.map((x) => x.seq).join() === m.map((x, i) => i).join() && m.slice(0, -1).every((x) => x.why === 'time' && x.rows === 600), '20 60 s segments of 600 rows, seq 0, 1, 2, ...',
            JSON.stringify(m.map((x) => [x.seq, x.rows])));
        const all = X.store.added.map(X.parse);
        ok(all.every((pp) => pp.ok && pp.cols.length === 83 && pp.rows.length === pp.meta.rows && pp.meta.cols === 83 && Number(pp.rows[0][1]) === pp.meta.mono0 &&
            Number(pp.rows[pp.rows.length - 1][1]) === pp.meta.mono1 && pp.meta.app === '0.29.0' && pp.meta.node === process.version && pp.meta.boot === '6f1c0a52-8d1e-4c33-9a43-1b2e3f4a5b6c' &&
            pp.meta.tz_min === 180 && pp.meta.clock === 'ok') && !all.some((pp) => pp.warnings.length),
            '20 every segment parses clean: 83 columns, rows, mono0 / mono1, app, node, boot, tz_min', JSON.stringify(all.map((pp) => pp.error || pp.warnings)).slice(0, 300));
        ok(all.every((pp) => pp.rows.every((r) => Number(r[0]) - Number(r[1]) === pp.meta.off_ms)), '20 utc_ms = mono_ms + off_ms on every row');
        X.rec.stop();
    }
    {
        // the wall clock slewed by 0.5 s inside a segment (under the 1 s jump): no cut, and utc keeps following mono
        const X = await mkRec();
        X.drive(3000, 50);
        X.c.wall += 500;
        X.drive(3000, 50);
        X.rec.sendNow();
        const pp = X.parse(lastSeg(X));
        const steps = pp.rows.slice(1).map((r, i) => Number(r[0]) - Number(pp.rows[i][0]));
        ok(X.metas().length === 1 && X.metas()[0].why === 'cut' && pp.rows.length === 60 && steps.every((x) => x === 100),
            '20 a wall clock step under 1 s: no cut, and utc_ms = mono_ms + the segment\'s offset (no step in utc; never Date.now() per row)', steps.filter((x) => x !== 100).join());
        X.rec.stop();
    }
    {
        // the wall clock set while driving: the segment is cut ('clock'), the next one has the new offset; no sleep
        const X = await mkRec();
        X.drive(5000, 50);
        X.c.wall += 7200000;
        X.drive(1000, 50);
        const m = X.metas();
        ok(m.length === 1 && m[0].why === 'clock' && m[0].final === false && !!X.rec.trip && X.log.lines.some((l) => /wall \+72\d\d(\.\d)? s, uptime \+[\d.]+ s, mono \+[\d.]+ s -> clock/.test(l)),
            '20 a wall clock jump with /proc/uptime in step: a clock set: the segment is cut (why clock), the trip goes on', JSON.stringify(m.map((x) => x.why)) + ' ' + X.log.lines.filter((l) => /wall/.test(l)).join());
        X.rec.sendNow();
        const m2 = X.metas();
        ok(m2.length === 2 && m2[1].off_ms - m2[0].off_ms > 7199000 && m2[1].off_ms - m2[0].off_ms < 7201000 && m2[1].trip === m2[0].trip && m2[1].seq === 1,
            '20 ... the next segment takes the new offset (+7200 s), same trip', JSON.stringify(m2.map((x) => [x.off_ms, x.seq])));
        X.rec.stop();
    }
    {
        // a sleep: wall and /proc/uptime went on, mono did not -> the trip ends (sleep, final), values forgotten, onWake
        const X = await mkRec();
        X.vs(10);
        X.d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 140 });
        X.drive(5000, 40);
        X.c.sleep(3600000);
        X.c.go(100);
        const m = X.metas();
        ok(m.length === 1 && m[0].why === 'sleep' && m[0].final === true && X.log.lines.some((l) => /wall \+36\d\d(\.\d)? s, uptime \+36\d\d(\.\d)? s, mono \+[\d.]+ s -> sleep/.test(l)) &&
            X.up.calls.indexOf('onWake') >= 0, '20 a sleep (S3): the trip ends (why sleep, final), the uploader is told (onWake)', JSON.stringify(m.map((x) => x.why)));
        const pp = X.parse(X.store.added[0]);
        const lastUtc = Number(pp.rows[pp.rows.length - 1][0]);
        ok(pp.ok && lastUtc < X.c.wall - 3500000, '20 ... its rows keep the time before the sleep');
        ok(!X.rec.trip && X.rec.sig.cell.every((c) => c === ''), '20 ... nothing held from before the sleep is trusted: every cell empty, no new trip from old values');
        X.rec.stop();
    }
    {
        // without /proc/uptime (the Mac): a jump is always a clock set; a tick a minute after the last one is a sleep
        const X = await mkRec({ clock: { noUptime: true } });
        X.drive(2000, 40);
        X.c.sleep(600000);
        X.drive(500, 40);
        const m = X.metas();
        ok(m.length === 1 && m[0].why === 'clock' && !!X.rec.trip, '20 no /proc/uptime: a wall jump is a clock set', JSON.stringify(m.map((x) => x.why)));
        const tm = Array.from(X.c.timers.values()).find((t) => t.ms <= TripRecorder.TICK_MS);   // the beat
        tm.at += 90000;
        X.c.mono += 90000; X.c.wall += 90000;
        X.c.go(200);
        const m2 = X.metas();
        ok(m2.length === 2 && m2[1].why === 'sleep' && m2[1].final === true, '20 ticks 90 s apart by mono: a sleep too (a stalled loop never stalls that long)', JSON.stringify(m2.map((x) => x.why)));
        X.rec.stop();
    }
    {
        // a wall clock before 2026: utc empty, clock unset, a 't' trip id; when it is set: cut 'clock', then clock ok
        const X = await mkRec({ clock: { wall: Date.UTC(2023, 7, 18, 8, 0, 0) } });
        X.drive(3000, 20);
        const id = X.rec.trip && X.rec.trip.id;
        X.c.wall = NOW0;
        X.drive(2000, 20);
        X.rec.sendNow();
        const m = X.metas(), p0 = X.parse(X.store.added[0]), p1 = X.parse(X.store.added[1]);
        ok(/^t[0-9a-f]{12}$/.test(id) && m[0].clock === 'unset' && m[0].off_ms === null && p0.rows.every((r) => r[0] === '') && m[0].why === 'clock' &&
            m[1].clock === 'ok' && p1.rows.every((r) => r[0] !== '') && m[1].trip === id, '20 the clock unset: utc empty, a "t" trip id; once set, cut (clock) and the next segment has utc',
            JSON.stringify(m.map((x) => [x.clock, x.off_ms, x.why])));
        X.rec.stop();
    }
    {
        // the setting turned off: the trip ends 'off', the timer goes, handlers return at once
        const X = await mkRec();
        X.drive(3000, 30);
        X.settings.set('recOn', false);
        const m = X.metas();
        const before = X.rec.sig.val.slice();
        X.drive(1000, 99);
        ok(m.length === 1 && m[0].why === 'off' && m[0].final === true && !X.rec.trip && X.c.beats() === 0, '20 recOn off: the trip ends (why off, final), no timer left');
        ok(JSON.stringify(X.rec.sig.val) === JSON.stringify(before) && X.rec.hooks().want('oilPressure') === 0, '20 ... handlers and hooks return at once (S4)');
        X.rec.stop();
    }
    {
        // CAR2 / DATA1: recOn off and on again: nothing held from before the off is trusted (the handlers returned at
        // once while off: a switch-off, a lever, a sleep went unseen); the getter fields are read again
        const X = await mkRec();
        X.vs(10);
        X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G3', statusActualStageDrive: 'D' });
        X.d(IF.ENV, 'ExteriorTemperature', { temperatureExterior: 140 });            // 30.0 C
        X.drive(5000, 30);
        const held = [X.rec.sig.cell[F.INDEX.lever], X.rec.sig.cell[F.INDEX.ambient_temp_c]].join(' ');
        X.settings.set('recOn', false);
        const n0 = X.metas().length;
        X.vs(5);                                                                        // parked: unseen while off
        X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'N_OR_P', statusActualStageDrive: 'P' });
        X.c.sleep(8 * 3600000);
        X.S.values[IF.CDS + '.statusEngineTemperature'] = { temperatureEngineDrive: 58, temperatureEngineOilDrive: 60 };    // 10 / 12 C now: their getter says so
        X.settings.set('recOn', true);
        await settle(10);
        X.c.go(600000);                                                                 // 10 min parked, no rpm
        ok(held === 'D 30.0' && !X.rec.trip && X.metas().length === n0 && X.rec.sig.value('vstate') === null && X.rec.sig.cell[F.INDEX.lever] === '' &&
            X.rec.sig.cell[F.INDEX.ambient_temp_c] === '' && X.rec.sig.cell[F.INDEX.coolant_temp_c] === '10',
            '20 recOn off, parked, a sleep, on again: the vehicle state, lever and outside temperature from before the sleep are gone (no phantom trip in 10 min), the getter fields read again (CAR2)',
            JSON.stringify([held, !!X.rec.trip, X.metas().length - n0, X.rec.sig.value('vstate'), X.rec.sig.cell[F.INDEX.lever], X.rec.sig.cell[F.INDEX.ambient_temp_c], X.rec.sig.cell[F.INDEX.coolant_temp_c]]));
        X.rec.stop();
        // a held switch-off state (5), off, the car started (10 unseen), on mid-drive: the trip opens from the fresh rpm
        const Y = await mkRec();
        Y.vs(10); Y.drive(3000, 20); Y.vs(5); Y.c.go(100);
        const ended = Y.metas().length === 1 && Y.metas()[0].why === 'end';
        Y.settings.set('recOn', false);
        Y.vs(10);
        Y.settings.set('recOn', true);
        await settle(10);
        Y.drive(60000, 50);
        ok(ended && !!Y.rec.trip && Y.rec.hooks().want('oilPressure') > 0 && Y.log.lines.some((l) => /trip \S+ started \(vehicle state 10\)/.test(l)),
            '20 ... a held switch-off state (5), off, the car started (10 notified while off), on mid-drive: the trip opens from the state taken back, the engine units asked (CAR2)',
            JSON.stringify(Y.metas().map((x) => x.why)));
        Y.rec.stop();
    }
    {
        // T2-1: the fields with no getter (app.json "s" only) are notified on change only, so emptied at on they would
        // stay empty for a whole drive; their handlers keep the last struct even while off, and it is taken back when it
        // came since the last sleep and the provider is there; not as an update (no fresh bit, no count)
        const rows = (X) => X.parse(lastSeg(X));
        const last = (p, key) => cellAt(p, p.rows.length - 1, key);
        const notify = (X) => {
            X.vs(10);
            X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G4', statusActualStageDrive: 'D' });
            X.d(IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 130 });                   // 6500
            X.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
            X.d(IF.ENV, 'ExteriorTemperature', { temperatureExterior: 90 });                       // 5.0 C
        };
        const cells = (p) => ['ambient_temp_c', 'gear', 'lever', 'program', 'rev_max_rpm', 'vstate'].map((k) => last(p, k)).join(' ');
        // the first time on, mid-drive (4th gear, S, 5 C: none of them changes for the rest of the drive)
        const A = await mkRec({ values: { recOn: false } });
        notify(A);
        A.drive(30000, 50);
        A.settings.set('recOn', true);
        await settle(10);
        A.drive(70000, 50);
        A.rec.sendNow();
        const pa = rows(A), first = A.parse(A.store.added[0]);
        ok(cells(pa) === '5.0 4 D S 6500 10' && !first.meta.upd.ambient_temp_c && !first.meta.upd.program && !F.freshHas(first.rows[0][2], F.INDEX.ambient_temp_c) &&
            A.log.lines.some((l) => /rec: on: \d notify-only value\(s\) taken back/.test(l)),
            '20 T2-1 on for the first time mid-drive: outside temperature, gear, lever, program, allowed revs, vehicle state there from the first row (kept while off, taken back; not counted as updates)',
            cells(pa) + ' upd ' + JSON.stringify(first.meta.upd));
        A.rec.stop();
        // on, off, on again: the values known before the off come back
        const B = await mkRec();
        notify(B);
        B.drive(10000, 50);
        B.settings.set('recOn', false);
        B.drive(5000, 50);
        B.settings.set('recOn', true);
        await settle(10);
        B.drive(70000, 50);
        B.rec.sendNow();
        ok(cells(rows(B)) === '5.0 4 D S 6500 10', '20 T2-1 on, off, on again mid-drive: they come back', cells(rows(B)));
        B.rec.stop();
        // a sleep while off: what came before it is dropped; a provider not there now: its values too
        const C = await mkRec({ values: { recOn: false } });
        notify(C);
        C.c.sleep(3600000);
        C.settings.set('recOn', true);
        await settle(10);
        const afterSleep = ['ambient_temp_c', 'program', 'vstate'].map((k) => C.rec.sig.cell[F.INDEX[k]]).join('|');
        C.rec.stop();
        const D = await mkRec({ values: { recOn: false } });
        notify(D);
        D.S.res[IF.ENV].available = false;
        D.settings.set('recOn', true);
        await settle(10);
        const gone = D.rec.sig.cell[F.INDEX.ambient_temp_c], kept = D.rec.sig.cell[F.INDEX.program];
        D.rec.stop();
        // a provider gone while on (its cells emptied: E) and back with nothing sent again: what it sent before is gone too
        const G = await mkRec();
        notify(G);
        G.c.go(200);
        G.S.res[IF.ENV].available = false;
        G.c.go(200);
        G.S.res[IF.ENV].available = true;
        G.c.go(200);
        G.settings.set('recOn', false);
        G.settings.set('recOn', true);
        await settle(10);
        const lostThen = G.rec.sig.cell[F.INDEX.ambient_temp_c], stillS = G.rec.sig.cell[F.INDEX.program];
        G.rec.stop();
        ok(afterSleep === '||' && gone === '' && kept === 'S' && lostThen === '' && stillS === 'S',
            '20 T2-1 ... not after a sleep (Date.now() - mono moved: S3), nor from a provider gone now, nor from before its provider went away and came back',
            JSON.stringify([afterSleep, gone, kept, lostThen, stillS]));
        // a sleep with the recorder on, the providers there all along (nothing new notified): the getter fields are read
        // again at the wake; a notify-only value from before the sleep stays empty, one notified after it is there
        const E = await mkRec();
        notify(E);
        E.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 'SPORT' });
        E.d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 140 });
        E.drive(20000, 50);
        E.S.values[IF.FES + '.statusFESVehicleDynamicSwitchHMI'] = { actualValueModeDrivingExperience: 'COMFORT' };
        E.S.values[IF.CDS + '.statusEngineTemperature'] = { temperatureEngineDrive: 98, temperatureEngineOilDrive: 100 };
        E.S.values[IF.KOMBI + '.statusRangeTankStatus'] = { fluidLevelFuelTank: 33, range: 410, mileageKilometre: 23900 };
        const reads0 = E.S.getters[IF.CDS + '.statusEngineTemperature'] || 0;
        E.c.sleep(8 * 3600000);
        E.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'M_MINUS_PROGRAMM' });       // after the wake, before the tick that sees the sleep
        E.c.go(100);                                     // the first tick after the wake: a sleep
        await settle(10);
        const wake = ['drive_mode', 'coolant_temp_c', 'fuel_l', 'ambient_temp_c', 'program', 'gear'].map((k) => E.rec.sig.cell[F.INDEX[k]]).join('|');
        E.d(IF.ENV, 'ExteriorTemperature', { temperatureExterior: 80 });                          // 0.0 C, after the wake
        E.c.go(100);
        ok(E.metas().some((m) => m.why === 'sleep') && (E.S.getters[IF.CDS + '.statusEngineTemperature'] || 0) > reads0 && wake === 'COMFORT|50|33||M|' &&
            E.rec.sig.cell[F.INDEX.ambient_temp_c] === '0.0',
            '20 T2-1 a sleep with the recorder on, the providers there through S3: the getter fields read again at the wake (drive mode, coolant, fuel); the notify-only ones from before it empty, one notified after it kept',
            wake + ' then ambient ' + E.rec.sig.cell[F.INDEX.ambient_temp_c]);
        E.rec.stop();
    }
    {
        // T2-1: rec_signals' NO_GETTER is exactly app.json's fields of the core interfaces asked without "r"
        const want = [];
        RecSignals.CORE.forEach((w) => w[2].forEach((f) => { const m = (APP_SIGNALS[w[0]] || {})[f]; if (typeof m === 'string' && m.indexOf('r') < 0) want.push(w[0] + '|' + f); }));
        const have = Object.keys(RecSignals.NO_GETTER);
        ok(want.length === 7 && want.sort().join() === have.sort().join(), '20 T2-1 the notify-only list is app.json\'s fields with no getter (' + want.length + ')',
            have.map((k) => k.split('.').pop()).join(', '));
    }
    {
        // CAR4: an auto start/stop halt (the engine stops, the lever stays in D, VehicleInformation there): one trip
        const X = await mkRec();
        X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G2', statusActualStageDrive: 'D' });
        X.drive(60000, 40);
        X.rpm(0); X.speed(0);
        X.c.go(130000);
        const during = !!X.rec.trip;
        X.drive(30000, 30);
        const started = X.log.lines.filter((l) => /trip \S+ started/.test(l)).length;
        ok(during && !!X.rec.trip && started === 1 && X.metas().every((x) => x.final === false),
            '20 an auto start/stop halt of 130 s in D: one trip, not two (CAR4)', started + ' trips started; ' + JSON.stringify(X.metas().map((x) => x.why)));
        // parked: P, the engine off: the trip ends 120 s later as before
        X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'N_OR_P', statusActualStageDrive: 'P' });
        X.rpm(0); X.speed(0);
        X.c.go(110000);
        const still = !!X.rec.trip;
        X.c.go(20000);
        const m = X.metas();
        ok(still && !X.rec.trip && m[m.length - 1].why === 'end' && m[m.length - 1].final === true, '20 ... the lever in P, the engine off: ends 120 s later (why end, final)');
        X.rec.stop();
        // the lever held in D but the engine off for 10 min: ends then (a bound)
        const Y = await mkRec();
        Y.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G1', statusActualStageDrive: 'D' });
        Y.drive(10000, 20);
        Y.rpm(0); Y.speed(0);
        Y.c.go(TripRecorder.MSA_END_MS - 10000);
        const open10 = !!Y.rec.trip;
        Y.c.go(20000);
        ok(open10 && !Y.rec.trip && Y.metas()[Y.metas().length - 1].why === 'end', '20 ... in D with the engine off 10 min: ends then');
        // VehicleInformation gone: its lever is gone with it, the 120 s end again
        const Z = await mkRec();
        Z.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G1', statusActualStageDrive: 'D' });
        Z.drive(10000, 20);
        Z.S.res[IF.VI].available = false;
        Z.rpm(0); Z.speed(0);
        Z.c.go(130000);
        ok(!Z.rec.trip && Z.metas()[Z.metas().length - 1].why === 'end', '20 ... VehicleInformation gone (no lever): the 120 s end');
        Y.rec.stop(); Z.rec.stop();
    }
    {
        // a cut right before the end: the final segment still exists (one row at the end); never an empty segment
        const X = await mkRec();
        X.vs(10);
        X.drive(2000, 10);
        X.rec.sendNow();
        X.vs(12);
        X.c.go(100);
        const m = X.metas();
        ok(m.length === 2 && m[0].why === 'cut' && m[1].why === 'end' && m[1].final === true && m[1].rows === 1 && m.every((x) => x.rows >= 1),
            '20 a trip ending right after a cut: a final segment of one row; no segment is ever empty', JSON.stringify(m.map((x) => [x.why, x.rows])));
        X.rec.sendNow();
        ok(X.metas().length === 2 && X.up.calls.filter((c) => c === 'kick').length === 2, '20 sendNow with nothing open writes nothing, still kicks the uploader');
        X.rec.stop();
    }
    {
        // the exit: the open segment written synchronously, final, why exit
        const X = await mkRec();
        X.drive(4000, 60);
        X.rec.stop();
        X.rec.stop();
        ok(X.store.flushed.length === 1 && X.store.flushed[0].meta.why === 'exit' && X.store.flushed[0].meta.final === true && X.store.flushed[0].meta.rows === 40 &&
            X.up.calls.filter((c) => c === 'stop').length === 1 && X.c.beats() === 0, '20 stop(): the open segment to flushSync (final, why exit), once; the uploader stopped');
    }
}

/* ---------------- 20c. THIS TRIP's drives are the recorder's trips (vehicle_state.js DriveSpan) ---------------- */

async function checkDriveSpan() {
    const D = VehicleState.DriveSpan;
    const names = ['IDLE_END_MS', 'MSA_END_MS', 'CAR_FRESH_MS', 'JUMP_MS', 'SLEEP_DRIFT_MS', 'SLEEP_GAP_MS', 'UPTIME_EVERY_MS'];
    const diff = names.filter((k) => !(typeof D[k] === 'number' && D[k] === TripRecorder[k]));
    ok(!diff.length && JSON.stringify(D.MSA_LEVERS) === JSON.stringify(TripRecorder.MSA_LEVERS),
        '20c DriveSpan\'s numbers are the recorder\'s (' + names.join(', ') + ', the levers)', diff.map((k) => k + ' ' + D[k] + ' / ' + TripRecorder[k]).join(', '));
    /**
     * A recorder and a DriveSpan on one virtual clock, fed the same values (the span as hud.js _trip feeds it: the last
     * value of each and the monotonic time it came), the span ticked every 100 ms as the engine ticks. Their starts
     * and ends: [['start', mono], ['end', mono, why]], the recorder's read off its trip at each of the span's ticks.
     */
    async function both(o) {
        const X = await mkRec(o);
        const inp = { state: undefined, stateAt: 0, rpm: undefined, rpmAt: 0, speed: undefined, speedAt: 0, stage: undefined };
        const span = new D({ mono: X.c.monoFn, now: X.c.now, uptime: X.c.uptime, log: X.log });
        const rpm0 = X.rpm, speed0 = X.speed, vs0 = X.vs;
        X.rpm = (r) => { rpm0(r); inp.rpm = r; inp.rpmAt = X.c.mono; };
        X.speed = (k) => { speed0(k); inp.speed = k; inp.speedAt = X.c.mono; };
        X.vs = (n) => { vs0(n); inp.state = Car.conditionOf ? Car.conditionOf(n) : n; inp.stateAt = X.c.mono; };
        X.lever = (st) => { X.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: st === 'P' ? 'N_OR_P' : 'G2', statusActualStageDrive: st }); inp.stage = st; };
        X.rEv = []; X.sEv = [];
        let was = !!X.rec.trip;
        X.c.setInterval(() => {
            const e = span.tick(inp);
            if (e) X.sEv.push(e === 'start' ? ['start', X.c.mono] : ['end', X.c.mono, e.slice(4)]);
            const is = !!X.rec.trip;
            if (is !== was) {
                const m = X.metas(), last = m[m.length - 1];
                X.rEv.push(is ? ['start', X.c.mono] : ['end', X.c.mono, last ? last.why : '?']);
                was = is;
            }
        }, 100);
        X.span = span;
        return X;
    }
    // the span's reasons as the recorder's: 'off' and 'idle' are its 'end', 'sleep' its 'sleep'
    const same = (X) => X.rEv.length === X.sEv.length && X.rEv.every((r, i) => {
        const s1 = X.sEv[i];
        return r[0] === s1[0] && Math.abs(r[1] - s1[1]) <= 200 && (r[0] === 'start' || (r[2] === 'sleep') === (s1[2] === 'sleep'));
    });
    const show = (X) => 'recorder ' + JSON.stringify(X.rEv.map((e) => [e[0], Math.round((e[1] - 5000000) / 100) / 10].concat(e[2] ? [e[2]] : []))) +
        ' · span ' + JSON.stringify(X.sEv.map((e) => [e[0], Math.round((e[1] - 5000000) / 100) / 10].concat(e[2] ? [e[2]] : [])));
    const starts = (X) => X.sEv.filter((e) => e[0] === 'start').length;
    {
        // a red light of 90 s (the engine off, nothing sent), then on: one drive
        const X = await both();
        X.drive(60000, 50);
        X.rpm(0); X.speed(0);
        X.c.go(90000);
        X.drive(30000, 40);
        ok(same(X) && starts(X) === 1 && X.span.on, '20c a red light of 90 s: one drive, as the recorder\'s trip', show(X));
        X.rec.stop();
    }
    {
        // an auto start/stop halt of 5 min with the lever in D: one drive; then parked in P, the engine off 3 min: it
        // ends 120 s in, and the next drive is a new one
        const X = await both();
        X.lever('D');
        X.drive(60000, 50);
        X.rpm(0); X.speed(0);
        X.c.go(300000);
        const held = X.span.on;
        X.drive(30000, 40);
        X.lever('P');
        X.rpm(0); X.speed(0);
        X.c.go(180000);
        X.lever('D');
        X.drive(30000, 30);
        ok(held && same(X) && starts(X) === 2 && X.sEv[1][2] === 'idle', '20c auto start/stop 5 min in D: the same drive; 3 min parked in P: it ended after 120 s, the next is new', show(X));
        X.rec.stop();
    }
    {
        // parked 26 s, the head unit sleeps 30 s, the car started 20 s after the wake: the drive ended at the sleep, a new one
        const X = await both();
        X.drive(60000, 50);
        X.rpm(0); X.speed(0);
        X.c.go(26000);
        X.c.sleep(30000);
        X.c.go(20000);
        X.drive(30000, 30);
        ok(same(X) && starts(X) === 2 && X.sEv[1][2] === 'sleep', '20c a sleep of 30 s, started 20 s after the wake: the drive ended at the sleep (S3), the next is new', show(X));
        X.rec.stop();
    }
    {
        // the car started at once after the wake (an rpm sent before the first tick): still a new drive
        const X = await both();
        X.drive(60000, 50);
        X.rpm(0); X.speed(0);
        X.c.go(26000);
        X.c.sleep(30000);
        X.drive(30000, 30);
        ok(same(X) && starts(X) === 2 && X.sEv[1][2] === 'sleep', '20c a sleep, the car driven right at the wake: the drive ended at the sleep, the next is new', show(X));
        X.rec.stop();
    }
    {
        // a vehicle state 10 held over a sleep (no switch-off state sent): no drive after the wake from it alone
        const X = await both();
        X.vs(10);
        X.drive(30000, 40);
        X.rpm(0); X.speed(0);
        X.c.go(30000);
        X.c.sleep(3600000);
        X.c.go(600000);
        ok(same(X) && starts(X) === 1 && !X.span.on && X.sEv[1] && X.sEv[1][2] === 'sleep', '20c a vehicle state 10 held over a sleep: no new drive from it in 10 min after the wake', show(X));
        X.rec.stop();
    }
    {
        // the wall clock set back an hour while driving: no end, no new drive
        const X = await both();
        X.drive(30000, 50);
        X.c.wall -= 3600000;
        X.drive(30000, 50);
        ok(same(X) && starts(X) === 1 && X.sEv.length === 1 && X.span.on, '20c the clock set back 1 h while driving: the same drive', show(X));
        X.rec.stop();
    }
    {
        // no /proc/uptime (the Mac): a wall jump is a clock set, not a sleep; parked, the drive ends 120 s later
        const X = await both({ clock: { noUptime: true } });
        X.drive(20000, 40);
        X.c.sleep(600000);
        X.drive(20000, 40);
        const one = X.sEv.length === 1;
        X.rpm(0); X.speed(0);
        X.c.go(130000);
        ok(one && same(X) && starts(X) === 1 && X.sEv[1] && X.sEv[1][2] === 'idle', '20c no /proc/uptime: a wall jump is no sleep; the idle end still ends it', show(X));
        X.rec.stop();
    }
    {
        // a switch-off state (5): the drive ends at once, and none starts while it holds, the engine still turning
        const X = await both();
        X.vs(10);
        X.drive(20000, 30);
        X.vs(5);
        X.c.go(200);
        X.drive(5000, 0, 800);
        ok(same(X) && starts(X) === 1 && X.sEv[1] && X.sEv[1][2] === 'off' && !X.span.on, '20c vehicle state 5: the drive ends at once; no new one while it holds', show(X));
        X.rec.stop();
    }
    {
        // never a throw: garbage in, a clock that throws
        const sp = new D({ mono: () => { throw new Error('boom'); }, log: quietLog() });
        const sp2 = new D({ mono: () => 1000, now: () => NaN, uptime: () => { throw new Error('x'); } });
        let threw = false, r1, r2;
        try { r1 = sp.tick({ rpm: 900, rpmAt: 1000 }); r2 = [sp2.tick(null), sp2.tick('x'), sp2.tick({ rpm: 'fast', state: {}, stage: 5 })]; } catch (e) { threw = true; }
        ok(!threw && r1 === null && r2.every((x) => x === null), '20c DriveSpan never throws (a clock that throws, garbage values)', JSON.stringify([r1, r2]));
    }
}

/* ---------------- 32. the car's clock (car_clock.js) and the recorder's tz_min ---------------- */

const CarClock = require(path.join(SHARED, 'car_clock.js'));
const TZ = require(path.join(SHARED, 'tz.js'));

/** statusShowTimeDate as the cluster sends it: the local time of UTC ms `utc` at `min` minutes east, status st. */
function showOf(utc, min, st, extra) {
    const d = new Date(utc + min * 60000);
    return Object.assign({ displayHour: d.getUTCHours(), displayMinute: d.getUTCMinutes(), displaySecond: d.getUTCSeconds(), displayDateDay: d.getUTCDate(),
        displayDateWeekDay: 'SONNTAG', displayDateMonth: d.getUTCMonth() + 1, displayDateYear: d.getUTCFullYear(), statusDisplayClockTimeDate: st === undefined ? 1 : st }, extra || {});
}

/** A CarClock on a stand-in hub: { c, feed(v), log, dir, file, now(t) }; values: the raw store's. */
function mkClock(values, o) {
    o = o || {};
    const h = {}, log = quietLog(), wall = { t: o.at || Date.UTC(2026, 11, 13, 12, 57, 6, 800) };
    const hub = { watch: (iface, inst, handlers) => { h.iface = iface + '|' + inst; Object.assign(h, handlers); return Promise.resolve({ iface, available: true }); } };
    const dir = o.dir || newDir();
    const settings = { get: (k) => (values || {})[k] };
    const c = new CarClock({ hub, settings, dataDir: dir, log, now: () => wall.t, fs: o.fs });
    return { c, h, log, dir, file: path.join(dir, 'clock.json'), wall, feed: (v) => h.statusShowTimeDate(v), car: (min, st) => h.statusShowTimeDate(showOf(wall.t - 4000, min, st)),
        kept: () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'clock.json'), 'utf8')); } catch (e) { return null; } } };
}

/** A clock's sun place as "lat,lon" ("null" when none). */
function P2(c) { const p = c.place(); return p ? p.lat + ',' + p.lon : String(p); }

async function checkCarClock() {
    const off = CarClock.offsetOf;
    {
        // the offset by the full date, around a year's turn (UTC-11 and UTC+13 show the same time of day, a day apart)
        const turn = Date.UTC(2026, 11, 31, 23, 50, 0);
        const mins = [60, 120, -300, 330, 780, -660, 0, 840, -720];
        const got = mins.map((m) => off(showOf(turn - 5000, m), turn));
        ok(JSON.stringify(got) === JSON.stringify(mins), '32 the offset by the full date at a year\'s turn: +60, +120, -300, +330, +780, -660 (and 0, +14, -12), the cluster 5 s behind',
            JSON.stringify(got));
        // the F40's own: 0d 39 02 0d 07 0c 07ea 01 (13:57:02, Sunday 13.12.2026, shown) at 12:57:06.8 UTC
        const at = Date.UTC(2026, 11, 13, 12, 57, 6, 800);
        const bytes = [0x0d, 0x39, 0x02, 0x0d, 0x07, 0x0c, 0x07, 0xea, 0x01];
        ok(off(bytes, at) === 60 && off(Buffer.from(bytes), at) === 60 && off(new Uint8Array(bytes), at) === 60 &&
            off({ displayHour: 13, displayMinute: 57, displaySecond: 2, displayDateDay: 13, displayDateWeekDay: 7, displayDateMonth: 12, displayDateYear: 2026, statusDisplayClockTimeDate: 1 }, at) === 60,
            '32 the F40\'s value of Dec 13 (0d39020d070c07ea01 at 12:57:06.8 UTC): +60, as bytes or as the struct');
        ok(off(showOf(at, 67), at) === 60 && off(showOf(at, 68), at) === 75 && off(showOf(at, 52), at) === 45 && off(showOf(at, -7), at) === 0 && 1 / off(showOf(at, -7), at) > 0,
            '32 to the nearest quarter hour (+67 min: +60, +68: +75, +52: +45, -7: 0, not -0)');
        const bad = [
            ['status 2 (--:--)', showOf(at, 60, 2)], ['status 0', showOf(at, 60, 0)], ['status 15 (not filled in)', showOf(at, 60, 15)], ['status missing', showOf(at, 60, undefined, { statusDisplayClockTimeDate: undefined })],
            ['hour 24', showOf(at, 60, 1, { displayHour: 24 })], ['minute 60', showOf(at, 60, 1, { displayMinute: 60 })], ['month 13', showOf(at, 60, 1, { displayDateMonth: 13 })],
            ['day 0', showOf(at, 60, 1, { displayDateDay: 0 })], ['31 February', showOf(at, 60, 1, { displayDateMonth: 2, displayDateDay: 31 })], ['year 1999', showOf(at, 60, 1, { displayDateYear: 1999 })],
            ['an hour as text', showOf(at, 60, 1, { displayHour: '13' })], ['+15 h', showOf(at, 900)], ['-12:15', showOf(at, -735)], ['8 bytes', bytes.slice(0, 8)], ['null', null], ['a string', '13:57'],
        ].filter((x) => off(x[1], at) !== null).map((x) => x[0]);
        ok(!bad.length, '32 refused: an even status, 15, a field missing or out of range (31.02 too), an offset past -12 / +14, garbage', bad.join(', '));
        const before = Date.UTC(2025, 5, 1, 10, 0, 0);
        ok(off(showOf(before, 60), before) === null && off(showOf(CarClock.CLOCK_FLOOR_MS, 60), CarClock.CLOCK_FLOOR_MS) === 60 && CarClock.CLOCK_FLOOR_MS === F.CLOCK_FLOOR_MS,
            '32 refused while the head unit\'s clock is before 2026 (its build time after a cold start), from 2026-01-01 on taken (rec_format CLOCK_FLOOR_MS)');
    }
    {
        // nothing known: null everywhere; a value: the car's, kept
        const K = mkClock({});
        const none = [K.c.offset(), K.c.source(), K.c.carNow(), K.c.mismatch()];
        ok(none.every((x) => x === null) && K.h.iface === 'de.bmw.infotainment.KombiIF|1' && typeof K.h.statusShowTimeDate === 'function',
            '32 no car value and nothing kept: offset null (the clock shows --:--), source null; it watches KombiIF 1 statusShowTimeDate', JSON.stringify(none));
        K.car(60);
        const kept = K.kept();
        ok(K.c.offset() === 60 && K.c.source() === 'car' && kept && kept.offset === 60 && kept.legacyDone === false && !fs.existsSync(K.file + '.tmp') &&
            K.log.lines.some((l) => l === 'clock: UTC+1 from the car (was unknown, the clock shows --:--)'),
            '32 the car\'s +60: from the car, kept in clock.json (through a temporary file), one log line', JSON.stringify(kept) + ' ' + K.log.lines.join(' | '));
        const now = K.c.carNow();
        ok(now && now.h === 13 && now.m === 57, '32 carNow(): the car\'s time now (13:57)', JSON.stringify(now));
        K.car(60, 2); K.car(60, 15);
        ok(K.c.offset() === 60 && K.log.lines.filter((l) => /not taken/.test(l)).length === 2, '32 a --:-- or an unfilled value after a good one: the good one stays; each kind said once');
        // the next start: the kept value until the car speaks
        const K2 = mkClock({}, { dir: K.dir });
        ok(K2.c.offset() === 60 && K2.c.source() === 'saved', '32 the next start: the kept +60 ("saved") until the car speaks', K2.c.source());
        K2.car(120);
        ok(K2.c.offset() === 120 && K2.c.source() === 'car' && K2.kept().offset === 120 && K2.log.lines.some((l) => l === 'clock: UTC+2 from the car (was UTC+1 as last seen from the car)'),
            '32 the car says +120 (summer time): taken at once, kept, said in the log', K2.log.lines.join(' | '));
        // a broken clock.json is none
        fs.writeFileSync(K.file, '{"offset": 60, "legacyDone": tr');
        const K3 = mkClock({}, { dir: K.dir });
        ok(K3.c.offset() === null && K3.log.lines.some((l) => /clock\.json unreadable/.test(l)), '32 a broken clock.json counts as none (logged)', K3.log.lines.join(' | '));
        fs.writeFileSync(K.file, JSON.stringify({ offset: 61, legacyDone: 'yes', zone: 99999 }));
        const K4 = mkClock({ timeZone: 180 }, { dir: K.dir });
        ok(K4.c.offset() === 180 && K4.c.source() === 'manual', '32 clock.json with values out of place: offset 61, legacyDone "yes", an unknown zone: none of them taken', K4.c.source());
    }
    {
        // the zone set by hand: 10012 (Central Europe) met by the car's +60 in December: the car's from then on
        const A = mkClock({ timeZone: 10012 });
        const before = [A.c.offset(), A.c.source()].join(' ');
        A.car(60);
        ok(before === '60 manual' && A.c.source() === 'car' && A.kept().legacyDone === true && A.c.mismatch() === null &&
            A.log.lines.some((l) => /agrees with the zone set by hand \(UTC\+1\)/.test(l)), '32 a hand-set 10012 met by the car\'s +60: the car\'s from then on (legacyDone kept)', before + ' -> ' + A.c.source());
        const A2 = mkClock({ timeZone: 10012 }, { dir: A.dir, at: Date.UTC(2026, 11, 20, 9, 0) });
        const A3 = mkClock({ timeZone: 10012 }, { dir: A.dir, at: Date.UTC(2027, 6, 1, 9, 0) });
        ok(A2.c.source() === 'saved' && A2.c.offset() === 60 && A3.c.source() === null && A3.c.offset() === null,
            '32 ... and at the next start too (the car\'s kept value, not the hand-set zone); in July, summer time come since: none until the car speaks', [A2.c.source(), A3.c.source()].join(' '));
        // 180 against the car's +60: the hand-set one stays; the page's button takes the car's
        const B = mkClock({ timeZone: 180 });
        B.car(60);
        const mm = B.c.mismatch();
        ok(B.c.offset() === 180 && B.c.source() === 'manual' && mm && mm.car === 60 && mm.manual === 180 && B.kept().legacyDone === false,
            '32 a hand-set UTC+3 against the car\'s +60: the hand-set one stays (the clock does not jump), mismatch { car 60, manual 180 }', JSON.stringify(mm));
        B.car(60); B.car(60);
        ok(B.log.lines.filter((l) => /the car shows UTC\+1, the zone set by hand UTC\+3/.test(l)).length === 1, '32 ... said in the log once for the pair');
        let changed = 0;
        B.c.onChange(() => { changed++; });
        B.c.adopt();
        ok(B.c.offset() === 60 && B.c.source() === 'car' && B.c.mismatch() === null && B.kept().legacyDone === true && changed >= 1,
            '32 ... the page\'s «взять их» (adopt): the car\'s +60, kept, listeners told', [B.c.offset(), B.c.source(), changed].join(' '));
        // 10014 (the old default, Moscow) and -9999 ("Not set"): the car's at once
        const C = mkClock({ timeZone: 10014 }), D0 = mkClock({ timeZone: -9999 });
        const c0 = C.c.offset();
        C.car(60); D0.car(60);
        ok(c0 === null && C.c.source() === 'car' && C.c.offset() === 60 && C.c.mismatch() === null && D0.c.source() === 'car' && D0.c.offset() === 60,
            '32 10014 (the old default: never told from one left alone) and -9999 ("Not set"): not a hand-set zone, the car\'s at once', [c0, C.c.source(), D0.c.source()].join(' '));
        // a zone set by hand, the car never answering: it works as before (summer time by itself)
        const E = mkClock({ timeZone: 10012 }, { at: Date.UTC(2026, 6, 1, 12, 0) });
        ok(E.c.offset() === 120 && E.c.source() === 'manual' && E.c.offset(Date.UTC(2026, 11, 1)) === 60, '32 a hand-set 10012, no car: +120 in July, +60 in December (its own summer time)');
    }
    {
        // where the sun is
        const P = (c) => { const p = c.place(); return p ? p.lat + ',' + p.lon : String(p); };
        const A = mkClock({ timeZone: 10012 });
        A.car(60);
        const a = P(A.c);
        const B = mkClock({}, { at: Date.UTC(2026, 11, 16, 12, 0) });
        B.car(60);
        const b = P(B.c), bz = B.kept().zone;
        B.wall.t = Date.UTC(2027, 6, 1, 12, 0);
        B.car(120);
        const b2 = P(B.c);
        const C = mkClock({}, { at: Date.UTC(2027, 6, 1, 12, 0) });
        C.car(120);
        const c = P(C.c), cz = C.kept().zone;
        const N = mkClock({});
        const n = P(N.c);
        const S = mkClock({ timeZone: 60 });
        ok(a === '48,10' && b === '48,10' && bz === 10012 && b2 === '48,10' && c === '48,10' && cz === 10012 && n === 'null' && P(S.c) === '40,15',
            '32 the sun\'s place: a hand-set 10012: its middle (48, 10); no zone set, +60 in December: the one zone, Central Europe (kept); +120 in July with it kept: still (48, 10), not 30 E; +120 in July and nothing kept: Central Europe too (the zone with summer time, not Kaliningrad), kept; nothing known: none (day, not the middle of the US); a hand-set +60: (40, 15)',
            [a, b, bz, b2, c, cz, n, P(S.c)].join(' | '));
        // Eastern Europe: +120 in winter, +180 in summer, each shared with a zone without summer time: Eastern Europe
        const E1 = mkClock({}, { at: Date.UTC(2026, 11, 16, 12, 0) }), E2 = mkClock({}, { at: Date.UTC(2027, 6, 1, 12, 0) });
        E1.car(120); E2.car(180);
        ok(P(E1.c) === '46,25' && E1.kept().zone === 10013 && P(E2.c) === '46,25' && E2.kept().zone === 10013,
            '32 Eastern Europe: +120 in December, +180 in July: its own middle (46, 25), kept, not 30 or 45 E', [P(E1.c), E1.kept().zone, P(E2.c), E2.kept().zone].join(' | '));
        // the car's own history: +120 since December, still +120 in July: not Central Europe's summer, Kaliningrad
        const K = mkClock({}, { at: Date.UTC(2026, 11, 16, 12, 0) });
        K.car(120);
        const k1 = K.kept().zone;
        K.wall.t = Date.UTC(2027, 6, 1, 12, 0);
        K.car(120);
        ok(k1 === 10013 && P(K.c) === '54.7,21' && K.kept().zone === 10015,
            '32 +120 in December (Eastern Europe), +120 still in July: the car has no summer time: Kaliningrad (54.7, 21), not Central Europe', [k1, P(K.c), K.kept().zone].join(' | '));
        // «взять их»: the hand-set UTC+3 the owner turned down no longer places the sun
        const H = mkClock({ timeZone: 180 }, { at: Date.UTC(2026, 11, 16, 12, 0) });
        H.car(60);
        const h0 = P(H.c);
        H.c.adopt();
        ok(h0 === '40,45' && H.c.source() === 'car' && P(H.c) === '48,10',
            '32 a hand-set UTC+3 leading: its middle (40, 45); after «взять их» (the car\'s +60): Central Europe (48, 10), not 45 E', [h0, H.c.source(), P(H.c)].join(' | '));
        // a hand-set 10012 the car agreed with: still its middle in summer (the owner's choice)
        const G = mkClock({ timeZone: 10012 }, { at: Date.UTC(2027, 6, 1, 12, 0) });
        G.car(120);
        ok(G.c.source() === 'car' && P(G.c) === '48,10', '32 a hand-set 10012 met by the car\'s +120 in July: (48, 10)', P(G.c));
    }
    {
        // a cold start after the clocks went forward: the kept +60 (zone 10012) is an hour behind, so none until the car
        const W = mkClock({}, { at: Date.UTC(2027, 2, 26, 12, 0) });
        W.car(60);
        const kept = W.kept();
        // the same file the day before the change (Saturday the 27th): still the kept +60
        const W3 = mkClock({}, { dir: W.dir, at: Date.UTC(2027, 2, 27, 7, 0) });
        const sat = [W3.c.offset(), W3.c.source()].map(String).join(' ');
        const W2 = mkClock({}, { dir: W.dir, at: Date.UTC(2027, 2, 29, 7, 0) });
        const cold = [W2.c.offset(), W2.c.source(), P2(W2.c), W2.c.offset(Date.UTC(2027, 2, 29, 7, 0))].map(String).join(' ');
        W2.car(120);
        const after = [W2.c.offset(), W2.c.source(), W2.kept().zone].map(String).join(' ');
        ok(kept && kept.offset === 60 && kept.zone === 10012 && sat === '60 saved' && cold === 'null null null null' && after === '120 car 10012',
            '32 kept +60 with Central Europe: the day before the clocks go forward the kept +60; a cold start on Monday after: none (--:--; offset(t), the recorder\'s tz_min, none too), not 8:00 for 9:00; the car\'s +120 taken',
            [JSON.stringify(kept), sat, cold, after].join(' | '));
        // a kept offset with no zone (+330: none of tz.ZONES): kept as it is
        const I = mkClock({}, { at: Date.UTC(2026, 11, 16, 12, 0) });
        I.car(330);
        const I2 = mkClock({}, { dir: I.dir, at: Date.UTC(2027, 6, 1, 12, 0) });
        ok(I.kept().zone === null && I2.c.offset() === 330 && I2.c.source() === 'saved' && P2(I2.c) === '40,82.5',
            '32 a kept +330 (no zone of ours): the kept one until the car speaks, the sun by the offset', [I.kept().zone, I2.c.offset(), I2.c.source(), P2(I2.c)].join(' | '));
        // the car moved from Central Europe to +330: the old zone goes with it, so the next start keeps +330
        const Z = mkClock({}, { at: Date.UTC(2026, 11, 16, 12, 0) });
        Z.car(60);
        const z1 = Z.kept().zone;
        Z.wall.t = Date.UTC(2026, 11, 20, 12, 0);
        Z.car(330);
        const Z2 = mkClock({}, { dir: Z.dir, at: Date.UTC(2026, 11, 21, 12, 0) });
        ok(z1 === 10012 && Z.kept().zone === null && Z2.c.offset() === 330 && Z2.c.source() === 'saved',
            '32 Central Europe kept, then the car at +330: the old zone dropped, the next start keeps +330 (not --:-- for a zone left behind)', [z1, Z.kept().zone, Z2.c.offset(), Z2.c.source()].join(' | '));
    }
    {
        // never a throw: a hub that throws, writes that fail, listeners that throw, garbage
        const throwing = new CarClock({ hub: { watch: () => { throw new Error('watch boom'); } }, settings: { get: () => { throw new Error('get boom'); } }, dataDir: newDir(), log: quietLog() });
        const badFs = { readFileSync: () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); }, writeFileSync: () => { throw new Error('EROFS'); }, renameSync: () => {}, unlinkSync: () => {} };
        const K = mkClock({}, { fs: badFs });
        let threw = false;
        try {
            K.c.onChange(() => { throw new Error('listener boom'); });
            K.car(60); K.feed(undefined); K.feed({ statusDisplayClockTimeDate: 'x' }); K.feed([1, 2]);
            throwing.offset(); throwing.place(); throwing.diag(); throwing.adopt(); throwing.carNow(); throwing.mismatch();
            new CarClock(null).offset(); new CarClock({ now: () => { throw new Error('now boom'); } }).place();
        } catch (e) { threw = String(e && e.stack || e); }
        ok(threw === false && K.c.offset() === 60 && throwing.broken === true && throwing.offset() === null && typeof K.c.diag() === 'string' && /Clock: UTC\+1 from the car/.test(K.c.diag()),
            '32 never a throw: a hub that throws (no clock: null), a flash that refuses writes (the value still used), a listener that throws, garbage values', threw || K.c.diag());
    }
    {
        // the recorder's tz_min: the clock's offset as each segment opens; none without a clock; no cut for a new one
        let m = 60;
        const X = await mkRec({ carClock: { offset: () => m } });
        X.drive(30000, 50);
        X.rec.sendNow();
        m = 120;
        X.drive(30000, 50);
        X.rec.sendNow();
        const tz = X.metas().map((x) => x.tz_min + ' ' + x.why);
        ok(tz.join(',') === '60 cut,120 cut', '32 tz_min: the clock\'s offset as each segment opens; a new one from the next segment on, no cut of its own', tz.join(','));
        X.rec.stop();
        const Y = await mkRec({ carClock: null });
        Y.drive(5000, 50);
        Y.rec.sendNow();
        const Z = await mkRec({ carClock: { offset: () => { throw new Error('clock boom'); } } });
        Z.drive(5000, 50);
        Z.rec.sendNow();
        const W = await mkRec({ carClock: { offset: () => null } });
        W.drive(5000, 50);
        W.rec.sendNow();
        ok(Y.metas()[0].tz_min === null && Z.metas()[0].tz_min === null && W.metas()[0].tz_min === null && Y.parse(Y.store.added[0]).ok,
            '32 tz_min null without a clock, with one that throws or does not know yet (never the head unit\'s own UTC as if it were local)',
            [Y.metas()[0].tz_min, Z.metas()[0].tz_min, W.metas()[0].tz_min].join(' '));
        Y.rec.stop(); Z.rec.stop(); W.rec.stop();
    }
}

/* ---------------- 20b. a provider gone (R7, S7) ---------------- */

async function checkProviders() {
    {
        const X = await mkRec();
        X.drive(5000, 80);
        X.S.res[IF.CDS].available = false;
        X.drive(1900, 80);
        const early = X.metas().length;
        X.drive(300, 80);
        const m = X.metas();
        ok(early === 0 && m.length === 1 && m[0].why === 'provider' && m[0].final === false && !!X.rec.trip, '20b CDS gone while moving: the segment is cut (why provider) after 2 s, not before; the trip goes on',
            early + ' ' + JSON.stringify(m.map((x) => x.why)));
        X.S.res[IF.CDS].available = true; X.drive(500, 80);
        for (let k = 0; k < 4; k++) { X.S.res[IF.CDS].available = false; X.drive(2500, 80); X.S.res[IF.CDS].available = true; X.drive(500, 80); }
        const cuts = X.metas().filter((x) => x.why === 'provider').length;
        ok(cuts === 2, '20b a flapping provider cuts at most once in 10 s (S7)', cuts + ' provider cuts in ~12 s');
        X.S.res[IF.CDS].available = false; X.drive(1500, 80); X.S.res[IF.CDS].available = true; X.drive(15000, 80);
        ok(X.metas().filter((x) => x.why === 'provider').length === cuts, '20b ... and one gone under 2 s cuts nothing');
        X.rec.stop();
    }
    {
        // KombiIF gone with the car standing and nothing saying it is on: the trip ends (provider, final), no new one
        const X = await mkRec();
        X.drive(5000, 30);
        for (let i = 0; i < 70; i++) { X.speed(0); X.c.go(100); }   // stopped, rpm no longer notified (> 5 s)
        X.S.res[IF.KOMBI].available = false;
        X.c.go(2100);
        const m = X.metas();
        X.c.go(10000);
        ok(m.length === 1 && m[0].why === 'provider' && m[0].final === true && !X.rec.trip && X.metas().length === 1,
            '20b KombiIF gone, the speed 0 and no fresh rpm: the trip ends (why provider, final), none starts again (R7)', JSON.stringify(m.map((x) => [x.why, x.final])));
        X.rec.stop();
    }
    {
        // CAR3 / DATA2: switched off at idle with no final 0: the last rpm (700) fresh when KombiIF goes 0.2 s later.
        // Looked at once (at +2 s) it only cut and the trip stayed open into S3 (26-32 s); looked at each tick for
        // 20 s it ends about 5 s after the last rpm
        const X = await mkRec();
        X.drive(20000, 40);
        X.speed(0);
        X.drive(3000, undefined, 700);
        const tLast = X.c.mono - 100;
        X.c.go(200);
        X.S.res[IF.KOMBI].available = false;
        let endAt = null;
        for (let i = 0; i < 260 && endAt === null; i++) { X.c.go(100); if (!X.rec.trip) endAt = X.c.mono - tLast; }
        const m = X.metas();
        const prov = m.filter((x) => x.why === 'provider');
        ok(endAt !== null && endAt >= 5000 && endAt <= 6000 && prov.length === 2 && prov[0].final === false && prov[1].final === true && m[m.length - 1] === prov[1],
            '20b KombiIF gone 0.2 s after the last idle rpm: a cut at +2 s, then the trip ends (provider, final) once the rpm is 5 s old, long before S3', endAt + ' ms; ' + JSON.stringify(m.map((x) => [x.why, x.final])));
        X.rec.stop();
        // a held speed (3 km/h, no last 0), nothing fresh: the provider's loss ends the trip (the held value is not moving)
        const Y = await mkRec();
        Y.drive(20000, 3);
        Y.c.go(4000);
        Y.S.res[IF.KOMBI].available = false;
        Y.c.go(2500);
        const my = Y.metas();
        ok(!Y.rec.trip && my[my.length - 1].why === 'provider' && my[my.length - 1].final === true, '20b ... a held speed of 3 km/h and nothing fresh: ends (provider), not only cut', JSON.stringify(my.map((x) => [x.why, x.final])));
        Y.rec.stop();
        // KombiIF gone while driving and still gone: a halt 2 min later (rpm 0, 30 s) does not end the trip (20 s window)
        const Z = await mkRec();
        Z.drive(10000, 50);
        Z.S.res[IF.KOMBI].available = false;
        Z.drive(120000, 50);
        Z.rpm(0); Z.speed(0);
        Z.c.go(30000);
        Z.drive(10000, 30);
        const mz = Z.metas();
        ok(!!Z.rec.trip && mz.every((x) => x.final === false) && Z.log.lines.filter((l) => /trip \S+ started/.test(l)).length === 1,
            '20b ... gone while driving and still gone: a 30 s halt 2 min later ends nothing (the loss counts for 20 s)', JSON.stringify(mz.map((x) => [x.why, x.final])));
        Z.rec.stop();
    }
    {
        // the same with the vehicle state saying 10: only a cut (the car says it is on)
        const X = await mkRec();
        X.vs(10);
        X.drive(5000, 0);
        for (let i = 0; i < 70; i++) X.c.go(100);
        X.S.res[IF.V2].available = false;
        X.c.go(2100);
        ok(X.metas().length === 1 && X.metas()[0].why === 'provider' && X.metas()[0].final === false && !!X.rec.trip, '20b Vehicle2 gone while the vehicle state says 10: a cut, the trip goes on');
        X.rec.stop();
    }
}

/* ---------------- 21. the hooks (want / put / poll) ---------------- */

async function checkHooks() {
    const X = await mkRec();
    const H = X.rec.hooks();
    ok(X.rec.hooks() === H && typeof H.want === 'function' && typeof H.put === 'function' && typeof H.poll === 'function' && Object.isFrozen(H), '21 hooks(): one frozen { want, put, poll }');
    let woken = 0;
    H.poll({ wake: () => { woken++; } });
    const ids = Object.keys(sensors.POLL).concat(['boost', 'intake', 'fuelPct', 'baro']);
    const noTrip = ids.filter((id) => H.want(id) !== 0);
    X.drive(1000, 0, 900);
    const paces = {};
    ids.forEach((id) => { paces[id] = H.want(id); });
    const want = { oilPressure: 2000, boostTarget: 2000, intake: 2000, chargeAirTemp: 5000, exhaustTemp: 5000, gearboxOil: 5000, batteryVoltage: 10000, radiatorOutTemp: 10000,
        rearAxleTemp: 10000, oilLevel: 60000, fuelPct: 10000, baro: 0, fuelRail: 0, lambda: 0, ignitionTiming: 0, knockRetard: 0, brakePressure: 0, rearTorque: 0, xdriveClutchLoad: 0,
        revLimit: 0, boost: 400 };
    const wrong = ids.filter((id) => paces[id] !== want[id]);
    ok(!noTrip.length && woken === 1, '21 want() is 0 without a trip; the poller is woken at the trip\'s start', noTrip.join() + ' woken ' + woken);
    ok(!wrong.length, '21 want(id): the recorder\'s paces (oil pressure 2 s ... oil level 60 s; brake pressure never), boost 400 ms while the sport display\'s is stale',
        wrong.map((id) => id + '=' + paces[id]).join(' '));
    const sum = Object.keys(paces).filter((id) => id !== 'boost' && id !== 'intake' && id !== 'fuelPct' && paces[id] > 0).reduce((s, id) => s + 1000 / paces[id], 0);
    ok(sum < 2.5, '21 the recorder\'s readouts add up to ' + sum.toFixed(2) + ' asks a second (under the 2.5 of one ask a 400 ms tick)');
    X.d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 80 });
    const fesFresh = H.want('boost');
    X.drive(2900, 0, 900);
    const fes29 = H.want('boost');
    X.drive(200, 0, 900);
    const fes31 = H.want('boost');
    X.d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 255 });
    const fesNone = H.want('boost');
    ok(fesFresh === 0 && fes29 === 0 && fes31 === 400 && fesNone === 400, '21 boost asked only while the sport display\'s boost is 3 s old or more (its "no value" is no value)',
        [fesFresh, fes29, fes31, fesNone].join());
    // the gate: the engine running (an rpm over 300 within 2 s), not a switch-off state
    for (let i = 0; i < 21; i++) X.c.go(100);
    const stale = H.want('oilPressure');
    X.rpm(250); X.c.go(100);
    const low = H.want('oilPressure');
    X.rpm(900); X.c.go(100);
    const back = H.want('oilPressure');
    X.vs(12);
    const off = H.want('oilPressure');
    ok(stale === 0 && low === 0 && back === 2000 && off === 0, '21 the gate: 0 with the rpm 2 s old, at 300 or less, or at a switch-off state', [stale, low, back, off].join());
    // put: the right columns and units
    const Y = await mkRec();
    const Hy = Y.rec.hooks();
    Y.drive(500, 0, 900);
    const vals = { boost: 0.853, boostTarget: 1.287, intake: 35.4, fuelPct: 55.3, baro: 101.34, oilPressure: 3.456, gearboxOil: 81.2, chargeAirTemp: 40.6, exhaustTemp: 650.2,
        batteryVoltage: 14.316, radiatorOutTemp: 72.4, rearAxleTemp: 50.5, oilLevel: 1.1, fuelRail: 200.4, lambda: 0.9876, ignitionTiming: 15.25, knockRetard: 1.5, brakePressure: 50.06,
        rearTorque: 500.4, xdriveClutchLoad: 50.4, revLimit: 6500 };
    Object.keys(vals).forEach((id) => Hy.put(id, vals[id]));
    Hy.put('oilPressure', 'x'); Hy.put('nope', 5); Hy.put(null, 5); Hy.put('lambda', NaN);
    const cells = {};
    F.COLUMNS.forEach((c, i) => { if (c.uds) cells[c.key] = Y.rec.sig.cell[i]; });
    const expect = { boost_dme_kpa: '85.3', boost_target_kpa: '129', intake_temp_c: '35', fuel_pct: '55', baro_kpa: '101.3', oil_press_bar: '3.46', gearbox_oil_temp_c: '81',
        charge_air_temp_c: '41', exhaust_temp_c: '650', battery_v: '14.32', radiator_out_temp_c: '72', rear_axle_temp_c: '51', oil_level_l: '1.10', fuel_rail_bar: '200', lambda: '0.988',
        ign_deg: '15.3', knock_deg: '1.5', brake_press_bar: '50.1', rear_torque_nm: '500', xdrive_load_pct: '50', rev_limit_rpm: '6500' };
    const diff = Object.keys(expect).filter((k) => cells[k] !== expect[k]);
    ok(!diff.length, '21 put(id, v): every hook id lands in its column, bar -> kPa for boost and its target; non-numbers ignored', diff.map((k) => k + '=' + cells[k]).join(' '));
    Y.settings.set('recOn', false);
    Hy.put('oilPressure', 9.9);
    ok(Y.rec.sig.cell[F.INDEX.oil_press_bar] === '3.46' && Hy.want('oilPressure') === 0, '21 off: put ignored, want 0');
    let threw = null;
    try { [undefined, null, 5, {}, 'constructor', '__proto__'].forEach((x) => { Hy.want(x); Hy.put(x, x); Hy.poll(x); }); } catch (e) { threw = e; }
    ok(!threw, '21 hooks never throw on garbage', threw && threw.stack);
    X.rec.stop(); Y.rec.stop();
}

/* ---------------- 22. view() and onChange ---------------- */

async function checkView() {
    const X = await mkRec({ values: { recOn: false } });
    const keys = (o) => Object.keys(o).sort().join();
    const v0 = X.rec.view();
    ok(keys(v0) === 'autoStart,full,gps,on,rec,started,store,trip,up,watch,why' && keys(v0.store) === 'bytes,cap,lastSentAt,lostSegs,segs,trips,unsentBytes,unsentSegs' &&
        keys(v0.up) === 'code,host,http,lastAt,nextMs,paired,sent,state,total,url,why', '22 view(): the fields the page reads (recorder.js view()), nothing else', JSON.stringify(v0));
    ok(v0.started === true && v0.on === false && v0.rec === 'off' && v0.trip === null && v0.gps === 'unknown' && v0.up.state === 'noserver' && v0.why === null, '22 off: rec off');
    // never on, no data/rec: the uploader has not started, and there is no server.json to have a server in
    const upWas = X.up.v;
    X.up.v = { state: 'sending', host: 'rec.example.org', sent: 1, total: 2 };
    const vn = X.rec.view().up;
    ok(X.rec.storeOn === false && vn.state === 'noserver' && vn.host === null && X.up.calls.indexOf('start') < 0, '22 store not started yet: up noserver, the uploader not started', JSON.stringify(vn));
    X.up.v = upWas;
    const RC = { upBytesPerMin: 123456, publicDns: false };
    const R2 = new TripRecorder({ settings: fakeSettings({ recOn: false }), dataDir: path.join(TMP, 'never'), spec: { version: '0.29.0', config: { recorder: RC } }, Uploader: FakeUp });
    ok(FakeUp.last.o.config === RC && typeof FakeUp.last.o.tripOpen === 'function' && FakeUp.last.o.tripOpen() === false && R2.broken === false,
        '22 the uploader gets app.json config.recorder and tripOpen()');
    FakeUp.last = X.up;
    let fired = 0;
    const off = X.rec.onChange(() => { fired++; });
    X.rec.onChange(() => { throw new Error('listener'); });
    X.settings.set('recOn', true);
    X.c.go(50);
    const v1 = X.rec.view();
    ok(v1.on === true && v1.rec === 'wait' && fired === 1, '22 on, no trip: wait; onChange fired', JSON.stringify([v1.rec, fired]));
    X.drive(65000, 50);
    const v2 = X.rec.view();
    ok(v2.rec === 'rec' && v2.trip && v2.trip.id === X.rec.trip.id && v2.trip.secs === 64 && v2.trip.startUtc > NOW0 && v2.store.unsentSegs === 1,
        '22 a trip: rec, its id, start (UTC) and seconds', JSON.stringify(v2.trip));
    ok(fired >= 60 && fired <= 67, '22 onChange about once a second while a trip runs, never more', String(fired));
    X.store.lost = 2;
    ok(X.rec.view().full === true, '22 full: the ring dropped unsent segments since the trip started');
    X.store.state = 'error'; X.store.why = 'no_space';
    const ve = X.rec.view();
    ok(ve.rec === 'error' && ve.why === 'no_space', '22 the store\'s error: rec error, why no_space');
    X.store.state = 'ok'; X.store.why = null;
    X.settings.set('autoStart', false);
    ok(X.rec.view().autoStart === false, '22 autoStart follows the setting');
    // the uploader's view, field by field: never its key or headers; unknown states none
    X.up.v = { state: 'pairing', host: 'rec.example.org', url: 'rec.example.org:8443/rec', paired: false, why: 'closed', code: 48219, sent: 3, total: 9, http: 403,
        lastAt: NOW0, nextMs: 10000, key: KEY, headers: { authorization: KEY }, server: { key: KEY } };
    const vu = X.rec.view().up;
    ok(JSON.stringify(vu) === JSON.stringify({ state: 'pairing', host: 'rec.example.org', url: 'rec.example.org:8443/rec', paired: false, why: 'closed', code: '048219',
        sent: 3, total: 9, http: 403, lastAt: NOW0, nextMs: 10000 }),
        '22 up: the uploader\'s state, host, url, paired, why, code (6 digits), counts, http, times; its key and headers never pass', JSON.stringify(vu));
    X.up.v = { state: 'hacked', host: 'a b', url: 'u:' + KEY + '@rec.example.org', paired: 'yes', why: 'Closed ' + KEY, code: 'x', sent: -1, http: 999 };
    const vb = X.rec.view().up;
    ok(vb.state === 'none' && vb.host === null && vb.url === null && vb.paired === null && vb.why === null && vb.code === null && vb.sent === 0 && vb.http === null,
        '22 up: malformed fields dropped', JSON.stringify(vb));
    X.up.view = () => { throw new Error('up view'); };
    ok(X.rec.view().up.state === 'none', '22 an uploader whose view throws: none');
    off();
    const was = fired;
    X.drive(3000, 50);
    ok(fired === was, '22 onChange unsubscribes');
    X.rec.stop();
    const N = await mkRec({ Uploader: null });
    ok(N.rec.view().up.state === 'none' && (await N.rec.setHost('rec.example.org')).why === 'none', '22 no uploader: up none, setHost none');
    N.rec.stop();
    // gps: unknown before, ok with a position, none when the interfaces are not there or nothing comes for 60 s of a trip
    const G = await mkRec();
    G.drive(1000, 30);
    const g0 = G.rec.view().gps;
    G.d(IF.POS, 'currentLocation', { coordinatesValid: true, latitude: LAT, longitude: LON, heading: 10, status: 'ON_ROAD' });
    G.c.go(100);
    const g1 = G.rec.view().gps;
    G.drive(61000, 30);
    const g2 = G.rec.view().gps;
    ok(g0 === 'unknown' && g1 === 'ok' && g2 === 'none', '22 gps: unknown, ok with a position, none after 60 s of a trip without one', [g0, g1, g2].join());
    G.rec.stop();
    const E = await mkRec({ behave: { [IF.POS]: 'error', [IF.GPS]: 'error' } });
    ok(E.rec.view().gps === 'none', '22 gps none when neither GPS interface is there');
    E.rec.stop();
    // the page's calls
    const P = await mkRec();
    const r1 = await P.rec.setHost('rec.example.org'), r2 = await P.rec.setHost('сервер.рф');
    P.rec.pageOpen(true); P.rec.pageOpen(false);
    await P.rec.forget();
    await P.rec.reconnect();
    ok(JSON.stringify(r1) === '{"ok":true}' && JSON.stringify(r2) === '{"ok":false,"why":"latin"}' && P.up.calls.join() === 'start,setHost,setHost,pageOpen true,pageOpen false,forget,reconnect',
        '22 setHost / pageOpen / forget / reconnect go to the uploader; answers carry only ok and why', JSON.stringify([r1, r2, P.up.calls]));
    ok(typeof P.up.o.carId === 'function' && P.up.o.carId() === 'car-abc123' && P.up.o.store === P.store && P.up.o.version === '0.29.0' && P.up.o.tripOpen() === false,
        '22 the uploader gets the store, carId(), the version and tripOpen()');
    P.rec.stop();
}

/* ---------------- 23. privacy (R4) ---------------- */

async function checkPrivacy() {
    const X = await mkRec();
    X.vs(10);
    for (let i = 0; i < 1300; i++) {
        X.rpm(2000 + i % 50); X.speed(60);
        if (i % 3 === 0) X.d(IF.POS, 'currentLocation', { coordinatesValid: true, heightValid: true, latitude: LAT + i * 1e-6, longitude: LON, height: { unit: 'METER', rawLengthMeter: 151.5 },
            heading: 271.5, status: 'ON_ROAD', city: PLACE, country: 'Russia', countryCode: 'RU' });
        if (i % 10 === 0) X.d(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: Math.round(LAT * 3600000) + 2147483648, statusGPSLongitudeCAN: Math.round(LON * 3600000) + 2147483648 });
        if (i % 10 === 0) X.d(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 256, statusHeadingGPSCAN: 5, speedGPSCAN: 17000, statusHeightGPSCAN: 32900 });
        X.c.go(100);
    }
    await X.rec.setHost('rec.example.org');
    X.rec.stop();
    const text = X.log.lines.join('\n') + '\n' + JSON.stringify(X.rec.view());
    const leaks = ['55.75', '55,75', '37.61', '37,61', 'Tverskaya', 'Moskva', 'Russia', KEY, KEY.slice(0, 12), 'Bearer'].filter((s) => text.indexOf(s) >= 0);
    ok(!leaks.length, '23 no coordinate, place name, key or header in the log or the view (R4 canary)', leaks.join(', '));
    ok(X.log.lines.some((l) => /^rec: first Positioning\.currentLocation: \{coordinatesValid: true, heightValid: true, latitude: number/.test(l)) &&
        X.log.lines.some((l) => /^rec: first GPSData\.GPSPositionExtendedCAN: .*statusQualityPositionGPSCAN: dr 0 2d 0 3d 1/.test(l)) &&
        X.log.lines.filter((l) => /first Positioning/.test(l)).length === 1, '23 the first value of each new field is logged once, as its shape');
    ok(X.log.lines.some((l) => /^rec rates: .*speed_kmh 6\d\d.*\blat 2\d\d.*gnss_lat 60/.test(l)), '23 the rates line: updates per minute, counts only', X.log.lines.filter((l) => /rates/.test(l))[0]);
    ok(X.log.lines.some((l) => /^rec: node \d+\.\d+\.\d+, openssl [^,]+, v8 /.test(l)), '23 process.versions logged once at the start (node, openssl, ...)');
    const pp = X.parse(X.store.flushed[0] || lastSeg(X));
    ok(pp.ok && cellAt(pp, pp.rows.length - 1, 'lat') !== '' && cellAt(pp, pp.rows.length - 1, 'gnss_lat') !== '' && cellAt(pp, pp.rows.length - 1, 'map_status') === 'ON_ROAD',
        '23 ... while the segments themselves carry the position (for the owner\'s server only)');
}

/* ---------------- 24. the new GPS interfaces, lazily (R1) ---------------- */

async function checkLazy() {
    {
        // off: never watched, whatever happens
        const X = await mkRec({ values: { recOn: false } });
        X.c.go(120000);
        await settle(20);
        ok(X.S.watched.indexOf(IF.POS) < 0 && X.S.watched.indexOf(IF.GPS) < 0 && X.S.watched.indexOf(IF.CDS) >= 0, '24 recOn off: Positioning and GPSData are never watched');
        X.settings.set('recOn', true);
        await settle(20);
        X.settings.set('recOn', false);
        X.settings.set('recOn', true);
        await settle(20);
        ok(X.S.watched.filter((i) => i === IF.POS).length === 1 && X.S.watched.filter((i) => i === IF.GPS).length === 1, '24 turned on: watched, once per process (off and on again: not again)');
        X.rec.stop();
    }
    {
        // a startup watch slow to settle: the new ones wait for it
        const S0 = fakeSignals({});
        let release = null;
        const slow = new Promise((r) => { release = r; });
        const w0 = S0.watch;
        S0.watch = (iface, inst, h) => (iface === IF.KOMBI ? slow.then(() => w0(iface, inst, h)) : w0(iface, inst, h));
        const c = vclock();
        const hub = new SignalHub(S0, quietLog());
        const rec = new TripRecorder({ hub, settings: fakeSettings(), log: quietLog(), dataDir: path.join(TMP, 'never'), spec: { version: '0.29.0' }, store: fakeStore(), now: c.now, mono: c.monoFn,
            setInterval: c.setInterval, clearInterval: c.clearInterval, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, uptime: c.uptime });
        rec.start();
        await settle(30);
        const early = S0.watched.indexOf(IF.POS);
        release();
        await settle(30);
        ok(early < 0 && S0.watched.indexOf(IF.POS) > S0.watched.indexOf(IF.KOMBI), '24 the new interfaces wait until every startup watch has settled');
        rec.stop();
        // ... and every proxy the engines had begun (the diagnostic link's, nav's)
        const S1 = fakeSignals({});
        let free = null;
        S1.proxy = () => new Promise((r) => { free = r; });
        const hub1 = new SignalHub(S1, quietLog());
        hub1.proxy('com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', '1');
        const rec1 = new TripRecorder({ hub: hub1, settings: fakeSettings(), log: quietLog(), dataDir: path.join(TMP, 'never'), spec: { version: '0.29.0' }, store: fakeStore(), now: c.now,
            mono: c.monoFn, setInterval: c.setInterval, clearInterval: c.clearInterval, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, uptime: c.uptime });
        rec1.start();
        await settle(30);
        const before = S1.watched.indexOf(IF.POS);
        free({});
        await settle(30);
        ok(before < 0 && S1.watched.indexOf(IF.POS) >= 0, '24 ... and every proxy begun by then (the diagnostic link\'s)');
        rec1.stop();
    }
    {
        // CAR1: a Positioning init that never settles, on the native queue as signals.js has it (one step at a time).
        // What really happens (R1's residual risk): the engines' subscriptions, made before, go on and so do the rows;
        // every native step queued after it waits until the app restarts: GPSData's init, hub.call (the engine units'
        // values), a watch begun later (the cluster's on-demand warnings). So the watchdog says so (view().watch
        // 'hung'), and the breaker written just before they were queued skips them at the next start.
        const d = newDir();
        const mark = path.join(d, '.newwatch');
        const X = await mkRec({ behave: { [IF.POS]: 'never' }, fifo: true, store: fakeStore(d) });
        const marked = fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === '0.29.0';
        X.drive(40000, 50);
        await settle(20);
        const calls = await Promise.race([X.hub.call({}, 'm', {}), new Promise((r) => setTimeout(() => r('timeout'), 300))]);
        const K2 = 'de.bmw.infotainment.KombiInterface_2';
        X.hub.watch(K2, '1', { statusWarnings: noop }, X.log);
        await settle(40);
        X.rec.sendNow();
        const pp = X.parse(lastSeg(X));
        ok(marked, '24 the GPS watch breaker (data/rec/.newwatch, the app\'s version) is written before Positioning and GPSData are queued');
        ok(X.eng.rpm.length >= 400 && X.eng.speed.length >= 400 && pp.ok && cellAt(pp, 100, 'rpm') !== '' && cellAt(pp, 100, 'speed_kmh') !== '',
            '24 Positioning never settles (one native queue): the engines\' fields still come and the rows go on', X.eng.rpm.length + ' rpm values');
        ok(calls === 'timeout' && !X.S.subscribed[K2 + '.statusWarnings'] && X.rec.sig.newState[IF.GPS] === 'pending',
            '24 ... the residual risk, as it is: hub.call (the engine units), GPSData\'s init and a watch begun later wait behind it until a restart', String(calls));
        ok(X.log.lines.filter((l) => /rec: Positioning watch still pending$/.test(l)).length === 1 && X.log.lines.filter((l) => /rec: GPSData watch still pending$/.test(l)).length === 1 &&
            X.log.lines.filter((l) => /native queue is held/.test(l)).length === 1 && X.rec.view().watch === 'hung' && X.rec.view().gps === 'unknown',
            '24 ... logged once at 30 s (both pending, the queue held); view().watch hung (the developer line)', X.log.lines.filter((l) => /pending|held/.test(l)).join(' | '));
        X.rec.stop();
        ok(fs.existsSync(mark), '24 ... the breaker stays (the watch never settled)');
        // the next start: the breaker is there, so Positioning and GPSData are not watched; hub.call answers
        const Y = await mkRec({ behave: { [IF.POS]: 'never' }, fifo: true, store: fakeStore(d) });
        Y.drive(35000, 50);
        await settle(20);
        const yc = await Promise.race([Y.hub.call({}, 'm', {}), new Promise((r) => setTimeout(() => r('timeout'), 300))]);
        const vy = Y.rec.view();
        ok(Y.S.watched.indexOf(IF.POS) < 0 && Y.S.watched.indexOf(IF.GPS) < 0 && yc === 'answer' && vy.watch === 'skipped' && vy.gps === 'none' && !!Y.rec.trip &&
            Y.log.lines.filter((l) => /GPS watches hung in the last run/.test(l)).length === 1 && !Y.log.lines.some((l) => /still pending/.test(l)),
            '24 the next start with the breaker there: Positioning and GPSData not watched, hub.call answers, watch skipped, gps none, logged once', JSON.stringify([yc, vy.watch, vy.gps]));
        // the owner's toggle clears it (tried again at the next start), not in this run
        Y.settings.set('recOn', false);
        Y.settings.set('recOn', true);
        await settle(20);
        ok(!fs.existsSync(mark) && Y.S.watched.indexOf(IF.POS) < 0 && Y.rec.view().watch === 'skipped' && Y.log.lines.some((l) => /tried again at the next start/.test(l)),
            '24 ... recording off and on: the breaker removed (the next start tries again), this run still without them');
        Y.rec.stop();
        // the next start: watched again; once both settled the breaker is gone
        const Z = await mkRec({ store: fakeStore(d) });
        ok(Z.S.watched.indexOf(IF.POS) >= 0 && Z.S.watched.indexOf(IF.GPS) >= 0 && !fs.existsSync(mark) && Z.rec.view().watch === null,
            '24 ... the start after: watched; settled, so no breaker left');
        Z.rec.stop();
        // another app version's breaker: removed, the interfaces watched
        fs.writeFileSync(mark, '0.28.9');
        const V = await mkRec({ store: fakeStore(d) });
        ok(V.S.watched.indexOf(IF.POS) >= 0 && !fs.existsSync(mark) && V.rec.view().watch === null, '24 ... a breaker another app version left: removed, watched as usual');
        V.rec.stop();
    }
    {
        // a watch begun after the first look (nav's first ones come a moment after the engines'): looked at again
        const NAV = 'de.bmw.infotainment.navigation.guidance.Guidance';
        const S2 = fakeSignals({});
        let releaseNav = null;
        const navSlow = new Promise((r) => { releaseNav = r; });
        const w2 = S2.watch;
        S2.watch = (iface, inst, h) => (iface === NAV ? navSlow.then(() => w2(iface, inst, h)) : w2(iface, inst, h));
        const c2 = vclock();
        const hub2 = new SignalHub(S2, quietLog());
        const rec2 = new TripRecorder({ hub: hub2, settings: fakeSettings(), log: quietLog(), dataDir: path.join(TMP, 'never'), spec: { version: '0.29.0' }, store: fakeStore(), now: c2.now,
            mono: c2.monoFn, setInterval: c2.setInterval, clearInterval: c2.clearInterval, setTimeout: c2.setTimeout, clearTimeout: c2.clearTimeout, uptime: c2.uptime });
        rec2.start();
        Promise.resolve().then(() => hub2.watch(NAV, '1', { statusGuidance: noop }, quietLog()));
        await settle(30);
        const before2 = S2.watched.indexOf(IF.POS);
        releaseNav();
        await settle(30);
        ok(before2 < 0 && S2.watched.indexOf(IF.POS) > S2.watched.indexOf(NAV), '24 ... and a watch begun meanwhile (nav\'s, a moment after the engines\'): looked at again until none is new',
            S2.watched.map((x) => x.split('.').pop()).join(' '));
        rec2.stop();
    }
    {
        // the native queue as signals.js has it (one step at a time): lazily, every engine subscription is done before
        const X = await mkRec({ behave: { [IF.POS]: 'never' }, fifo: true });
        for (let i = 0; i < 20; i++) { X.rpm(2000 + i); X.speed(50); X.c.go(100); }
        ok(X.eng.rpm.length === 20 && X.S.watched.indexOf(IF.POS) >= 0 && X.S.subscribed[IF.CDS + '.statusEngineSpeed2'], '24 one native queue: the startup subscriptions are all done before Positioning\'s init is queued',
            X.eng.rpm.length + ' rpm values');
        X.rec.stop();
        // the control: Positioning watched in the same pass as the engines (what R1 forbids) holds every subscription behind it
        const Y = await mkRec({ behave: { [IF.POS]: 'never' }, fifo: true, eagerGps: true });
        for (let i = 0; i < 20; i++) { Y.rpm(2000 + i); Y.c.go(100); }
        ok(Y.eng.rpm.length === 0, '24 (control: Positioning watched at once with the engines blocks their subscriptions: ' + Y.eng.rpm.length + ' values)');
        Y.rec.stop();
    }
}

/* ---------------- 25. off means idle (S4) ---------------- */

async function checkIdle() {
    const d = newDir();
    const X = await mkRec({ values: { recOn: false }, real: true, dataDir: d });
    X.c.go(30000);
    X.rpm(3000); X.speed(50); X.vs(10);
    X.d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41, range: 452, mileageKilometre: 23817 });
    ok(X.c.beats() === 0 && X.c.timers.size === 0, '25 off: no timer at all', String(X.c.timers.size));
    ok(X.rec.sig.val.every((v) => v === null), '25 off: SOME/IP handlers return at once (nothing decoded)');
    X.rec.sendNow(); await X.rec.forget(); await X.rec.reconnect(); await X.rec.wipe(); X.rec.pageOpen(true); X.rec.view();
    await settle(10);
    ok(!fs.existsSync(path.join(d, 'rec')) && X.up.calls.indexOf('start') < 0, '25 off on a car that never had it on: no data/rec (not even after the page\'s buttons), the uploader not started',
        X.up.calls.join());
    // on while the engines run: the timer, the store, the steady values read once (their getters)
    X.S.values[IF.KOMBI + '.statusRangeTankStatus'] = { fluidLevelFuelTank: 41, range: 452, mileageKilometre: 23817 };
    X.settings.set('recOn', true);
    await settle(10);
    await X.store.ready;
    ok(X.c.beats() === 1 && fs.existsSync(path.join(d, 'rec', 'q')) && X.up.calls.indexOf('start') >= 0 && X.rec.sig.cell[F.INDEX.odo_km] === '23817' &&
        RecSignals.CORE.every((w) => w[2].every((f) => (RecSignals.NO_GETTER[w[0] + '|' + f] ? !X.S.getters[w[0] + '.' + f] : X.S.getters[w[0] + '.' + f] === 1))),
        '25 on: one 100 ms timer, the store and uploader start, the steady values read once from their getters (app.json "r"; no getter, no read)', JSON.stringify(X.S.getters));
    X.settings.set('recOn', false);
    X.rec.stop();
    // data/rec from before and the recorder off: the store starts (the queue still goes out), no timer
    const Y = await mkRec({ values: { recOn: false }, real: true, dataDir: d });
    await Y.store.ready;
    await settle(10);
    ok(Y.store.stats().ready === true && Y.c.beats() === 0 && Y.up.calls.indexOf('start') >= 0, '25 off, data/rec there from before: the store and uploader start (the queue still goes), no timer');
    Y.rec.stop();
}

/* ---------------- 26. with the real store ---------------- */

async function checkRealStore() {
    const d = newDir();
    const X = await mkRec({ real: true, dataDir: d });
    X.vs(10);
    X.d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 140 });
    for (let i = 0; i < 1500; i++) {
        X.rpm(1500 + (i * 37) % 4000); X.speed((i % 900) / 10);
        if (i % 10 === 0) X.d(IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: 32500 + (i % 300) });
        if (i % 20 === 0) X.rec.hooks().put('oilPressure', 2 + (i % 30) / 10);
        X.c.go(100);
    }
    await idle(X.store);
    const q = ls(path.join(d, 'rec', 'q'));
    const parsed = q.map((n) => gunzipParse(path.join(d, 'rec', 'q', n)));
    ok(q.length === 2 && parsed.every((pp) => pp.ok && !pp.warnings.length && pp.meta.car === X.store.car && pp.meta.rows === 600) && parsed[0].meta.seq === 0 && parsed[1].meta.seq === 1,
        '26 the real store: two 60 s segments in q/, whole, the store\'s car id in their meta', q.join(' '));
    X.rec.stop();
    const after = ls(path.join(d, 'rec', 'q'));
    const last = after.length ? gunzipParse(path.join(d, 'rec', 'q', after[after.length - 1])) : null;
    ok(after.length === 3 && last && last.ok && last.meta.final === true && last.meta.why === 'exit' && last.meta.rows === 300 && last.meta.seq === 2,
        '26 stop(): the open segment is on the flash when stop() returns (synchronous; final, why exit)', after.join(' '));
    // (the second segment: in the first, the value put before the trip's first row is not fresh there)
    const cells = parsed[1].rows.map((r) => r[colOf(parsed[1], 'oil_press_bar')]);
    const freshN = parsed[1].rows.filter((r) => F.freshHas(r[2], F.INDEX.oil_press_bar)).length;
    ok(cells.filter((c) => c !== '').length > 500 && freshN === 30,
        '26 an engine-unit value every 2 s: held between (U), fresh only on its 30 arrivals a minute', cells.filter((c) => c !== '').length + ' held, ' + freshN + ' fresh');
}

/* ---------------- 27. sendNow, wipe ---------------- */

async function checkSendWipe() {
    const X = await mkRec();
    X.drive(5000, 40);
    X.rec.sendNow();
    const m = X.metas();
    ok(m.length === 1 && m[0].why === 'cut' && m[0].final === false && X.up.calls.indexOf('kick') >= 0 && !!X.rec.trip, '27 sendNow: the open segment cut (why cut), the uploader kicked, the trip goes on');
    X.drive(3000, 40);
    X.store.lost = 3;
    const r = await X.rec.wipe();
    X.drive(2000, 40);
    X.rec.sendNow();
    const m2 = X.metas();
    ok(r.ok === true && X.store.wipes === 1 && m2.length === 2 && m2[1].seq === 2 && m2[1].rows === 20 && X.rec.view().full === false,
        '27 wipe: the open segment\'s rows dropped (not written), the store wiped, the trip goes on with the next seq', JSON.stringify(m2.map((x) => [x.seq, x.rows])));
    X.rec.stop();
}

/* ---------------- 28. never throws ---------------- */

async function checkRecNeverThrows() {
    const boom = () => { throw new Error('boom'); };
    let threw = null;
    const cwdRec = fs.existsSync(path.join(process.cwd(), 'rec'));
    try {
        [undefined, null, 5, 'x', {}, { hub: {}, settings: {}, log: 5, spec: 'x', Uploader: 5 }, { settings: fakeSettings(), Uploader: FakeUp }].forEach((o) => {
            const r = new TripRecorder(o);
            r.hooks().want('oilPressure'); r.hooks().put('boost', 1); r.start(); r.view(); r.sendNow(); r.wipe(); r.pageOpen(true); r.setHost('x'); r.stop();
        });
        // everything around it throws: the hub, settings, the log, the uploader, the store
        const S = fakeSignals({}, false);
        const hub = { watch: boom, call: boom, loadConfig: boom, watches: { forEach: boom } };
        class BadUp { constructor() { throw new Error('up ctor'); } }
        const r1 = new TripRecorder({ hub, settings: { get: boom, onChange: boom }, log: { info: boom, warn: boom, error: boom }, Uploader: BadUp, spec: { version: '0.29.0' } });
        r1.start(); r1.view(); r1.stop();
        class ThrowUp { constructor() {} }
        ['start', 'stop', 'kick', 'view', 'setHost', 'forget', 'reconnect', 'pageOpen', 'onWake', 'onTrip', 'onChange'].forEach((m) => { ThrowUp.prototype[m] = boom; });
        const st = fakeStore();
        ['start', 'add', 'flushSync', 'stats', 'wipe', 'onChange'].forEach((m) => { st[m] = boom; });
        const X = await mkRec({ store: st, Uploader: ThrowUp, extra: { log: { info: boom, warn: boom, error: boom } } });
        X.drive(70000, 30);
        X.c.sleep(1e6); X.c.go(200);
        X.rec.view(); X.rec.sendNow(); await X.rec.wipe(); await X.rec.setHost('a.b'); await X.rec.forget(); X.rec.pageOpen(true);
        X.settings.set('recOn', false);
        X.rec.stop();
        // a struct whose members throw when read, through the real hub
        const Y = await mkRec();
        const evil = {};
        ['actualValueRPMEngineCrankshaft', 'latitude'].forEach((k) => Object.defineProperty(evil, k, { get: boom, enumerable: true }));
        Y.S.deliver(IF.CDS, 'statusEngineSpeed2', evil);
        Y.c.go(500);
        ok(Y.log.lines.some((l) => /rec: decode CDS\.statusEngineSpeed2: boom/.test(l)), '28 a struct that throws when read: caught, logged once by kind');
        Y.rec.stop();
        void S;
    } catch (e) { threw = e; }
    ok(!threw, '28 the recorder never throws: garbage options, a throwing hub, settings, log, uploader and store', threw && threw.stack);
    await settle(10);
    ok(cwdRec || !fs.existsSync(path.join(process.cwd(), 'rec')), '28 no data folder given: nothing is written anywhere (not even with recOn on)');
    // ... nor through the real uploader: none is made (it would keep server.json in the cwd's rec/)
    const cwd0 = process.cwd(), here = newDir();
    let noDir = null;
    try {
        process.chdir(here);
        const RealUp = require(path.join(SHARED, 'rec_upload.js'));
        const R = new TripRecorder({ settings: fakeSettings(), log: quietLog(), spec: { version: '0.29.0' }, Uploader: RealUp });
        R.start();
        noDir = [await R.setHost('rec.example.org'), await R.forget(), await R.reconnect(), R.view().up.state, R.up];
        R.stop();
        await settle(20);
        await sleep(50);
    } finally { process.chdir(cwd0); }
    ok(noDir && noDir[0].ok === false && noDir[0].why === 'none' && noDir[3] === 'none' && noDir[4] === null && ls(here).length === 0,
        '28 no data folder given and a real uploader: none made, setHost / forget / reconnect write nothing (not in the cwd either)', JSON.stringify([noDir && noDir.slice(0, 4), ls(here)]));
}

/* ---------------- 29. Node 8 (the car) ---------------- */

function checkNode8() {
    const files = ['shared/rec_format.js', 'shared/rec_store.js', 'shared/rec_signals.js', 'shared/recorder.js', 'kit/runtime/dids.js', 'kit/runtime/car.js', 'tools/rec_check.js'];
    const NEW = [[/\.flat(Map)?\(/, 'flat / flatMap'], [/Object\.fromEntries/, 'Object.fromEntries'], [/\.finally\(/, 'Promise finally'], [/\.trim(Start|End)\(/, 'trimStart / trimEnd'],
        [/\.matchAll\(/, 'matchAll'], [/\.replaceAll\(/, 'replaceAll'], [/\bglobalThis\b/, 'globalThis'], [/Promise\.(allSettled|any)\b/, 'allSettled / any'], [/\.at\(-?\d/, 'at()'],
        [/recursive\s*:\s*true/, 'recursive fs'], [/fs\.promises|fs\/promises/, 'fs.promises'], [/structuredClone/, 'structuredClone'], [/\bIntl\./, 'Intl'], [/Object\.hasOwn\(/, 'Object.hasOwn'],
        [/\bnew URL\(|\bURLSearchParams\b/, 'global URL'], [/\\p\{/, 'RegExp \\p{}'], [/require\(['"]node:/, 'node: requires'], [/hrtime\.bigint/, 'hrtime.bigint'], [/\bfs\.rm(Sync)?\(/, 'fs.rm'],
        [/withFileTypes/, 'readdir withFileTypes'], [/dns\.promises/, 'dns.promises'], [/stream\.pipeline|\bpipeline\(/, 'stream.pipeline'], [/events\.once|\bonce\(\s*[a-z]+\s*,\s*['"]/, 'events.once'],
        [/randomUUID|AbortController|\bTextEncoder\b|queueMicrotask|\.description\b/, 'newer globals'], [/base64url/, "'base64url'"], [/toLocale\w*String\(\s*[^)]/, 'toLocale*String with locales'],
        [/\?\.|\?\?/, '?. / ??'], [/catch\s*\{/, 'catch without a binding'], [/\.\.\.\s*[a-zA-Z_$][\w$]*\s*[,}]\s*$|\{\s*\.\.\./, 'object spread / rest'], [/\bfor\s+await\b/, 'for await'],
        [/\d_\d/, 'numeric separators'], [/\b\d+n\b/, 'BigInt literal'], [/\(\?<[=!a-zA-Z]/, 'lookbehind / named groups'], [/padStart\(|padEnd\(/, 'padStart (fine in 8, kept out anyway)']];
    const bad = [];
    files.forEach((f) => {
        const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1')
            .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
        src.split('\n').forEach((ln, i) => NEW.forEach((n) => {
            if (n[0].test(ln) && !(f === 'tools/rec_check.js' && /NEW = |\[\/|, '/.test(ln))) bad.push(f + ':' + (i + 1) + ' ' + n[1]);
        }));
    });
    ok(!bad.length, '29 Node 8.16.2 (the car): no syntax or library call newer than Node 8 in the recorder\'s ' + files.length + ' files (a scan; the real parse is es2017_check)', bad.join(', '));
    let acorn = null;
    try { acorn = process.env.ACORN ? require(process.env.ACORN) : null; } catch (e) { acorn = null; }
    if (acorn) {
        const errs = [];
        files.forEach((f) => { try { acorn.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'), { ecmaVersion: 2017, sourceType: 'script' }); } catch (e) { errs.push(f + ' ' + e.message); } });
        ok(!errs.length, '29 acorn (ACORN=' + process.env.ACORN + ') parses them as ES2017', errs.join('; '));
    } else console.log('info no ACORN set: the ES2017 parse is left to es2017_check');
}

/* ---------------- 31. the 100 ms beat (T2-2) ---------------- */

async function checkBeat() {
    const monos = (X) => {
        const out = [];
        X.store.added.forEach((sg) => { const pp = X.parse(sg); pp.rows.forEach((r) => out.push(Number(r[1]))); });
        return out;
    };
    {
        // every timer 12 ms late (the engines' frames on the one loop): a setInterval re-armed from its firing (Node 8)
        // would give a row every 112 ms (8.9 a second); the beat planned by mono stays at 10 a second
        const X = await mkRec({ clock: { lag: 12 } });
        X.drive(61000, 40);
        X.rec.sendNow();
        const ms = monos(X), from = ms[0], n = ms.filter((t) => t >= from && t < from + 60000).length;
        ok(n >= 599 && n <= 601, '31 every timer 12 ms late: still ' + (n / 60).toFixed(2) + ' rows a second (10: the beat is planned by mono, its lateness does not add up)',
            n + ' rows in 60 s');
        X.rec.stop();
    }
    {
        // a stalled loop (one beat 450 ms late): a gap, then 100 ms again; the missed rows are never made up for (no burst)
        const X = await mkRec();
        X.drive(5000, 40);
        X.c.lag = 450;
        X.rpm(2000); X.c.go(500);
        X.c.lag = 0;
        X.drive(5000, 40);
        X.rec.sendNow();
        const ms = monos(X), gaps = [];
        for (let i = 1; i < ms.length; i++) gaps.push(ms[i] - ms[i - 1]);
        const big = gaps.filter((g) => g > 150);
        ok(Math.min.apply(null, gaps) >= 99 && big.length === 1 && big[0] >= 450 && big[0] <= 600, '31 a stalled loop: one gap, then a row every 100 ms; nothing made up for (no rows closer than 99 ms)',
            'min ' + Math.min.apply(null, gaps) + ', gaps over 150: ' + big.join());
        X.rec.stop();
    }
    {
        // the real timers of this Node (meant for node:8.16.2 too), the loop about 30 % busy in 8 and 15 ms pieces (the
        // engines' frames): the beat still comes 10 times a second (Node 8's setInterval gave 8.4)
        const S = fakeSignals();
        const log = quietLog();
        const rec = new TripRecorder({ hub: new SignalHub(S, log), settings: fakeSettings(), log, dataDir: path.join(TMP, 'beat'), spec: { version: '0.29.0' }, Uploader: null, store: fakeStore() });
        const at = [];
        const hr = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
        const tick = rec._tick;
        rec._tick = function () { at.push(hr()); return tick.apply(this, arguments); };
        const busy = (ms) => { const end = hr() + ms; while (hr() < end) { /* a frame */ } };
        const loads = [setInterval(() => busy(8), 50), setInterval(() => busy(15), 100)];
        rec.start();
        await sleep(5400);
        loads.forEach((l) => clearInterval(l));
        rec.stop();
        const from = (at[0] || 0) + 200, n = at.filter((t) => t >= from && t < from + 5000).length;
        ok(n >= 48 && n <= 51, '31 the real timers of node ' + process.version + ', the loop about 30 % busy: ' + (n / 5).toFixed(2) + ' beats a second (at least 9.6)', n + ' in 5 s');
    }
}

/* ---------------- 30. timing (information only) ---------------- */

async function timingRec() {
    const X = await mkRec();
    X.drive(1000, 50);
    const ticks = [];
    for (let i = 0; i < 3000; i++) {
        X.rpm(2000 + i); X.speed(50 + (i % 30) / 10);
        X.d(IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: 32500 + i % 200 });
        X.d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: 32500 + i % 100 });
        const t = process.hrtime();
        X.c.go(100);
        const dd = process.hrtime(t);
        ticks.push(dd[0] * 1e6 + dd[1] / 1e3);
    }
    ticks.sort((a, b) => a - b);
    const avg = ticks.reduce((s, x) => s + x, 0) / ticks.length;
    console.log('info timing: a recorder tick (4 values decoded, a 62-cell row, a segment closed every 600) avg ' + avg.toFixed(1) + ' us, p99 ' + ticks[Math.floor(ticks.length * 0.99)].toFixed(1) +
        ' us, max ' + (ticks[ticks.length - 1] / 1000).toFixed(2) + ' ms');
    X.rec.stop();
}

/* ---------------- 33. the runs in the meta (0.31.0) ---------------- */

const RUN_OK = Object.freeze({ k: '0-100', t: 4.93, m0: 5001200, m1: 5006130, n: 52, hz: 10.3, gap: 131, q: 'ok', mode: 'sport', g0: 1, g1: 2 });
async function checkRuns() {
    // cleanMeta through parseMeta (the meta line as the receiver reads it)
    const meta = (runs) => {
        const m = { v: 1, car: 'car-abc123', trip: TRIP, seq: 0 };
        if (runs !== undefined) m.runs = runs;
        return F.parseMeta('#catrec ' + JSON.stringify(m));
    };
    const warned = (r) => r.warnings.some((w) => w.code === 'meta' && w.col === 'runs');
    const good = meta([RUN_OK, Object.assign({}, RUN_OK, { k: '80-120', t: 2.81, m1: 5004010, q: 'low', mode: 'other', g0: null, g1: null })]);
    ok(good.ok && JSON.stringify(good.meta.runs[0]) === JSON.stringify(RUN_OK) && good.meta.runs.length === 2 && good.meta.runs[1].g0 === null && !warned(good),
        '33 cleanMeta: good runs as they are (both kinds, q low, mode other, gears null), no warning', JSON.stringify(good.meta.runs));
    const none = meta(undefined), notList = meta({ k: '0-100' }), str = meta('[]');
    ok(JSON.stringify(none.meta.runs) === '[]' && !warned(none) && JSON.stringify(notList.meta.runs) === '[]' && warned(notList) && JSON.stringify(str.meta.runs) === '[]' && warned(str),
        '33 cleanMeta: no runs -> [] and no warning; not a list -> [] and the meta/runs warning');
    const bad = {
        k: ['0-60mph', '0-200', null], t: [-0.01, 60.01, '4.93', null], m0: [-1, 1.5, '5001200', F.NUM_LIMIT + 1], m1: [5001200, 5001199, 5006131.5],
        n: [1, 100001, 2.5], hz: [-0.1, 500.1, '10'], gap: [-1, 60001, 1.5], q: ['good', null], mode: ['sport+', 'hybrid', null], g0: [-2, 11, 1.5, '1'], g1: [-2, 11, 'N'],
        extra: [], k2: [],
    };
    const slipped = [];
    Object.keys(bad).forEach((f) => bad[f].forEach((v) => {
        const one = Object.assign({}, RUN_OK);
        one[f] = v;
        const r = meta([one, RUN_OK]);
        if (!(r.ok && r.meta.runs.length === 1 && JSON.stringify(r.meta.runs[0]) === JSON.stringify(RUN_OK) && warned(r))) slipped.push(f + '=' + JSON.stringify(v));
    }));
    // t and m1 - m0 must agree to 10 ms
    const off = meta([Object.assign({}, RUN_OK, { m1: RUN_OK.m1 + 11 })]), on = meta([Object.assign({}, RUN_OK, { m1: RUN_OK.m1 + 10 })]);
    ok(!slipped.length && off.meta.runs.length === 0 && warned(off) && on.meta.runs.length === 1 && !warned(on),
        '33 cleanMeta: every bad field (k, t, m0, m1, n, hz, gap, q, mode, g0, g1; m1 - m0 more than 10 ms from t) drops the run with the meta/runs warning', slipped.join(', '));
    ok(F.cleanRun(Object.assign({}, RUN_OK, { t: NaN })) === null && F.cleanRun(Object.assign({}, RUN_OK, { hz: Infinity })) === null && F.cleanRun([RUN_OK]) === null &&
        F.cleanRun(Object.assign({}, RUN_OK, { k: '0-60mph' })) === null && F.cleanRun(null) === null && F.cleanRun(Object.create(RUN_OK)) === null,
        '33 cleanRun: NaN, Infinity, a list, 0-60mph, null, inherited fields: none');
    const nine = meta(Array.from({ length: 10 }, (x, i) => Object.assign({}, RUN_OK, { m0: RUN_OK.m0 + i, m1: RUN_OK.m1 + i })));
    ok(nine.meta.runs.length === 8 && nine.meta.runs[0].m0 === RUN_OK.m0 && nine.meta.runs[7].m0 === RUN_OK.m0 + 7 && warned(nine), '33 cleanMeta: 10 runs -> the first 8 and the warning');
    const evil = F.parseMeta('#catrec {"v":1,"car":"car-abc123","trip":"' + TRIP + '","seq":0,"runs":[{"__proto__":{"polluted":1},"k":"0-100","t":4.93,"m0":5001200,"m1":5006130,"n":52,"hz":10.3,"gap":131,"q":"ok","mode":"sport","g0":1,"g1":2,"constructor":{"x":1}}]}');
    ok(evil.ok && evil.meta.runs.length === 1 && ({}).polluted === undefined && Object.getPrototypeOf(evil.meta.runs[0]) === Object.prototype &&
        JSON.stringify(Object.keys(evil.meta.runs[0])) === JSON.stringify(['k', 't', 'm0', 'm1', 'n', 'hz', 'gap', 'q', 'mode', 'g0', 'g1']),
        '33 cleanMeta: a run with __proto__ and constructor keys: only its own fields kept, no prototype touched', JSON.stringify(evil.meta.runs));
    // RUN: frozen, the rules runs.js times by
    const src = fs.readFileSync(path.join(ROOT, 'shared', 'runs.js'), 'utf8');
    const R = F.RUN;
    ok(Object.isFrozen(R) && ['KINDS', 'FROM', 'TO', 'MIN_S', 'MODES'].every((k) => Object.isFrozen(R[k])) && JSON.stringify(R.KINDS) === '["0-100","80-120"]' &&
        R.STILL_KMH === 0.5 && R.STILL_MS === 1000 && R.START_KMH === 1 && R.DROP_KMH === 3 && R.MAX_MS === 20000 && R.GAP_MS === 500 && R.OK_HZ === 8 && R.OK_GAP_MS === 250 &&
        R.MIN_S['0-100'] === 3 && R.MIN_S['80-120'] === 1.5 && R.MAX_IN_META === 8 && JSON.stringify(R.MODES) === '["sport","comfort","eco","other"]' &&
        /const RUN = F\.RUN;/.test(src) && ['STILL_KMH', 'STILL_MS', 'START_KMH', 'DROP_KMH', 'MAX_MS', 'GAP_MS', 'OK_HZ', 'OK_GAP_MS'].every((k) => src.indexOf('RUN.' + k) >= 0 && !new RegExp('const ' + k + '\\b').test(src)),
        '33 rec_format RUN: frozen, the contract\'s values; shared/runs.js takes its thresholds from it (none of its own)');
    // the recorder: addRun -> the next closed segment's meta.runs
    {
        const X = await mkRec();
        X.drive(2000, 30);
        const seg0 = X.rec.seg && X.rec.seg.mono0;
        X.rec.addRun(Object.assign({}, RUN_OK, { m0: seg0 - 5000, m1: seg0 - 5000 + 4930, extra: 'x', best: 'new', card: true, at: 1767225600001 }));
        X.rec.addRun(Object.assign({}, RUN_OK, { k: '0-60mph' }));
        X.rec.addRun(Object.assign({}, RUN_OK, { k: '80-120', t: 2.5, m1: RUN_OK.m0 + 2500 }));
        X.drive(60000, 30);
        const first = X.store.added[0], p = first && X.parse(first);
        const want = [{ k: '0-100', t: 4.93, m0: seg0 - 5000, m1: seg0 - 70, n: 52, hz: 10.3, gap: 131, q: 'ok', mode: 'sport', g0: 1, g1: 2 },
            { k: '80-120', t: 2.5, m0: RUN_OK.m0, m1: RUN_OK.m0 + 2500, n: 52, hz: 10.3, gap: 131, q: 'ok', mode: 'sport', g0: 1, g1: 2 }];
        ok(first && JSON.stringify(first.meta.runs) === JSON.stringify(want) && p.ok && JSON.stringify(p.meta.runs) === JSON.stringify(want) && !p.warnings.some((w) => w.col === 'runs') &&
            first.meta.runs[0].m0 < first.meta.mono0,
            '33 addRun while on with a trip open: the next closed segment\'s meta.runs (its fields only, 0-60mph never, m0 before the segment\'s mono0 fine); parseSegment keeps them',
            JSON.stringify(first && first.meta.runs));
        X.drive(60000, 30);
        ok(X.store.added.length >= 2 && JSON.stringify(X.store.added[1].meta.runs) === '[]', '33 ... and only that one: the segment after carries none', JSON.stringify(X.store.added[1] && X.store.added[1].meta.runs));
        for (let i = 0; i < 10; i++) X.rec.addRun(Object.assign({}, RUN_OK, { m0: RUN_OK.m0 + i, m1: RUN_OK.m1 + i }));
        X.drive(60000, 30);
        const last = X.store.added[X.store.added.length - 1];
        const cut = X.log.lines.filter((l) => /more than 8 runs/.test(l));
        ok(last.meta.runs.length === 8 && last.meta.runs[0].m0 === RUN_OK.m0 + 2 && last.meta.runs[7].m0 === RUN_OK.m0 + 9 && cut.length === 1,
            '33 ten runs in one segment: the last 8 kept (the ninth pushes the first out), one log line a trip', JSON.stringify(last.meta.runs.map((r) => r.m0 - RUN_OK.m0)) + ' ' + cut.join(' | '));
        let threw = null;
        try { [null, undefined, 'x', 5, [], {}, { k: '0-100' }].forEach((r) => X.rec.addRun(r)); } catch (e) { threw = e; }
        X.drive(60000, 30);
        const junk = X.store.added[X.store.added.length - 1], pj = X.parse(junk);
        ok(!threw && pj.ok && JSON.stringify(junk.meta.runs) === '[]' && !pj.warnings.some((w) => w.col === 'runs') && X.log.lines.some((l) => /run left out of the meta/.test(l)),
            '33 addRun(rubbish): never throws; a run the receiver would refuse (no fields) is never written (a warning)', JSON.stringify(junk.meta.runs));
        X.rec.stop();
    }
    {
        const off = await mkRec({ values: { recOn: false } });
        off.rec.addRun(RUN_OK);
        off.drive(70000, 30);
        const idle = await mkRec();
        idle.rec.addRun(RUN_OK);
        const noTrip = !idle.rec.trip;
        idle.drive(70000, 30);
        ok(!off.store.added.length && !off.rec.trip && noTrip && idle.store.added.length && idle.store.added.every((sg) => JSON.stringify(sg.meta.runs) === '[]'),
            '33 off, or no trip open: addRun keeps nothing (a later trip\'s segments carry no runs)', JSON.stringify(idle.store.added.map((sg) => sg.meta.runs)));
        off.rec.stop(); idle.rec.stop();
    }
}

/* ---------------- 34. the link made outside = the link made inside (0.33.0) ---------------- */

/**
 * One day of the recorder, made A: as before (Uploader: FakeUp, the recorder makes the link) or B: as main.js makes it
 * now (TripRecorder.uplink, then opts.store + opts.uplink). -> { snaps, made, X, link }: what the uploader was given
 * and asked, carId() and tripOpen(), the segments and the view at each step.
 */
async function linkDay(viaLink) {
    const made = [];
    class CountUp extends FakeUp { constructor(o) { super(o); made.push(this); } }
    const dataDir = path.join(TMP, 'never');
    const log = quietLog();
    const store = fakeStore();
    store.car = null;                                  // no car id before the store's start
    const holder = {};
    let link = null;
    const extra = { log };
    if (viaLink) {
        link = TripRecorder.uplink({ dataDir, spec: { version: '0.29.0', config: { recorder: {} } }, log, Uploader: CountUp, store, tripOpen: () => !!(holder.rec && holder.rec.trip) });
        extra.uplink = link.up;
    }
    const X = await mkRec({ dataDir, store: viaLink ? link.store : store, Uploader: CountUp, extra, start: false });
    holder.rec = X.rec;
    const snaps = [];
    const snap = (label) => {
        const up = X.rec.up, o = up ? up.o : {};
        const args = {};
        Object.keys(o).sort().forEach((k) => {
            const v = o[k];
            args[k] = typeof v === 'function' ? 'function' : v === X.rec.store ? 'the store' : v === X.rec.log ? 'the log' : v;
        });
        snaps.push(label + ' ' + JSON.stringify({ args, carId: o.carId ? o.carId() : 'none', tripOpen: o.tripOpen ? o.tripOpen() : 'none', calls: up ? up.calls.slice() : null,
            segs: X.store.added.map((s) => [s.meta, s.body]), view: X.rec.view() }));
    };
    snap('made');
    X.rec.start();
    await settle(12);
    for (let i = 0; i < 2000 && RecSignals.NEW.some((w) => X.rec.sig.newState[w[0]] === 'waiting' || X.rec.sig.newState[w[0]] === 'pending'); i++) await settle(1);
    snap('started');
    store.car = 'car-abc123';
    snap('the store has its car id');
    X.drive(65000, 50);
    snap('a trip, one segment closed');
    X.rec.sendNow();
    snap('«Отправить сейчас»');
    X.rec.pageOpen(true);
    snap('the page open');
    X.rec.pageOpen(false);
    snap('the page closed');
    await X.rec.setHost('rec.example.org');
    await settle(4);
    snap('setHost');
    X.c.sleep(300000);
    X.c.go(1000);
    await settle(4);
    snap('a sleep (the trip ends, onWake)');
    X.drive(8000, 30);
    snap('a second trip');
    await X.rec.forget();
    await settle(4);
    snap('forget');
    await X.rec.reconnect();
    await settle(4);
    snap('reconnect');
    X.rec.stop();
    snap('the exit');
    return { snaps, made, X, link };
}

async function checkLinkOutside() {
    const A = await linkDay(false);
    const B = await linkDay(true);
    const first = A.snaps.findIndex((s, i) => s !== B.snaps[i]);
    ok(A.made.length === 1 && B.made.length === 1 && B.X.rec.up === B.link.up && B.X.rec.store === B.link.store && A.X.rec.up === A.made[0],
        '34 the link from TripRecorder.uplink: the recorder takes opts.store with opts.uplink (one uploader made, not a second)',
        JSON.stringify([A.made.length, B.made.length, B.X.rec.up === B.link.up]));
    ok(A.snaps.length === 13 && first < 0 && B.snaps.length === A.snaps.length,
        '34 the link made outside = made inside, a whole day (start, a trip, «Отправить сейчас», the page, setHost, a sleep, a second trip, forget, reconnect, the exit): ' +
        'the uploader\'s arguments (but functions), carId() and tripOpen() at each step, its calls, the segments, the view',
        first < 0 ? '' : A.snaps[first].slice(0, 300) + ' /// ' + String(B.snaps[first]).slice(0, 300));
    const day = A.snaps.map((s) => JSON.parse(s.slice(s.indexOf(' {') + 1)));
    ok(day[0].carId === null && day[2].carId === 'car-abc123' && day[3].tripOpen === true && day[1].tripOpen === false && day[8].tripOpen === false &&
        day[3].segs.length >= 1 && day[12].calls.indexOf('stop') >= 0 && ['kick', 'pageOpen true', 'setHost', 'onWake', 'forget', 'reconnect'].every((c) => day[12].calls.indexOf(c) >= 0) &&
        JSON.stringify(Object.keys(day[0].args)) === JSON.stringify(['carId', 'config', 'dataDir', 'log', 'store', 'tripOpen', 'version']) && day[0].args.store === 'the store' && day[0].args.log === 'the log',
        '34 ... and the day did what it says: the car id once the store has it, a trip open while driving (not after the sleep), every call made; the arguments: store, carId, dataDir, log, version, config, tripOpen',
        JSON.stringify([day[0].carId, day[2].carId, day[3].tripOpen, day[8].tripOpen, day[12].calls, Object.keys(day[0].args)]));
    // uplink() itself: never throws, no uploader without a data folder, a throwing uploader logged
    const lg = quietLog();
    class Boom { constructor() { throw new Error('boom'); } }
    const a = TripRecorder.uplink(null), b = TripRecorder.uplink({ Uploader: FakeUp, spec: { version: '0.33.0' } }), c = TripRecorder.uplink({ dataDir: path.join(TMP, 'never'), Uploader: Boom, log: lg });
    ok(a.store && a.up === null && b.store && b.up === null && c.store && c.up === null && lg.lines.filter((l) => l === 'rec: uploader: boom').length === 1,
        '34 uplink(): never throws; no data folder -> no uploader; an uploader that throws -> none, one line', lg.lines.join(' | '));
}

/* ---------------- 35. the cameras' GPS watch breaker (0.33.0) ---------------- */

async function checkCamsBreaker() {
    const V = '0.29.0';                                      // mkRec's app version
    const LINE = /^rec: the cameras' GPS watch hung in the last run: Positioning and GPSData are not watched this time$/;
    const AGAIN = /^rec: the GPS watches are tried again at the next start$/;
    const setUp = (cams, own) => {
        const d = newDir();
        fs.mkdirSync(path.join(d, 'rec'));
        if (cams !== null) fs.writeFileSync(path.join(d, '.cams-poswatch'), cams);
        if (own !== null) fs.writeFileSync(path.join(d, 'rec', '.newwatch'), own);
        return { d, cams: path.join(d, '.cams-poswatch'), own: path.join(d, 'rec', '.newwatch') };
    };
    const watched = (X) => X.S.watched.indexOf(IF.POS) >= 0 || X.S.watched.indexOf(IF.GPS) >= 0;
    {
        // this version's: not watched, one line; the file stays
        const f = setUp(V, null);
        const X = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        X.drive(5000, 50);
        await settle(20);
        const v = X.rec.view();
        ok(!watched(X) && v.watch === 'skipped' && v.gps === 'none' && X.log.lines.filter((l) => LINE.test(l)).length === 1 && fs.readFileSync(f.cams, 'utf8') === V &&
            !fs.existsSync(f.own), '35 <data>/.cams-poswatch of this version: Positioning and GPSData not watched, watch skipped, gps none, one line; the file stays',
            JSON.stringify([watched(X), v.watch, v.gps, X.log.lines.filter((l) => /cameras/.test(l))]));
        // K-4: recording off and on removes it (one line), not watched in this run
        X.settings.set('recOn', false);
        X.settings.set('recOn', true);
        await settle(20);
        ok(!fs.existsSync(f.cams) && X.log.lines.filter((l) => AGAIN.test(l)).length === 1 && !watched(X) && X.rec.view().watch === 'skipped',
            '35 K-4: skipped for the cameras\' breaker, recording off and on removes it (one line: tried again at the next start), this run still without them',
            JSON.stringify([fs.existsSync(f.cams), X.log.lines.filter((l) => AGAIN.test(l)).length]));
        X.rec.stop();
        const Y = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        ok(watched(Y) && Y.rec.view().watch === null && !Y.log.lines.some((l) => LINE.test(l)), '35 ... the start after: watched as usual');
        Y.rec.stop();
    }
    {
        // another version's: watched, the file left for the cameras (any version is theirs to remove)
        const f = setUp('0.28.9', null);
        const X = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        ok(watched(X) && X.rec.view().watch === null && fs.readFileSync(f.cams, 'utf8') === '0.28.9' && !X.log.lines.some((l) => /cameras/.test(l)),
            '35 the cameras\' breaker of another version: watched, the file left as it is, no line');
        X.rec.stop();
    }
    {
        // none: as before
        const f = setUp(null, null);
        const X = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        ok(watched(X) && X.rec.view().watch === null && !X.log.lines.some((l) => /cameras|hung in the last run/.test(l)), '35 no breaker: watched, as before');
        X.rec.stop();
    }
    {
        // the recorder's own breaker there too: its own rules; the toggle removes its own, never the cameras'
        const f = setUp(V, V);
        const X = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        const lines0 = X.log.lines.slice();
        X.settings.set('recOn', false);
        X.settings.set('recOn', true);
        await settle(20);
        ok(!watched(X) && lines0.filter((l) => /GPS watches hung in the last run/.test(l)).length === 1 && !lines0.some((l) => LINE.test(l)) && !fs.existsSync(f.own) &&
            fs.readFileSync(f.cams, 'utf8') === V && X.log.lines.filter((l) => AGAIN.test(l)).length === 1,
            '35 skipped for the recorder\'s own breaker: its line, not the cameras\'; recording off and on removes its own, the cameras\' stays',
            JSON.stringify([fs.existsSync(f.own), fs.existsSync(f.cams), X.log.lines.filter((l) => AGAIN.test(l) || LINE.test(l))]));
        X.rec.stop();
    }
    {
        // the recorder's own of another version (removed) and the cameras' of this one: skipped for the cameras'
        const f = setUp(V, '0.28.9');
        const X = await mkRec({ dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        ok(!watched(X) && !fs.existsSync(f.own) && fs.readFileSync(f.cams, 'utf8') === V && X.log.lines.filter((l) => LINE.test(l)).length === 1 && X.rec.view().watch === 'skipped',
            '35 the recorder\'s own breaker of another version (removed) with the cameras\' of this one: not watched, the cameras\' line');
        X.rec.stop();
    }
    {
        // recording off at the start with the cameras' breaker: nothing watched anyway, the file untouched until a toggle
        const f = setUp(V, null);
        const X = await mkRec({ values: { recOn: false }, dataDir: f.d, store: fakeStore(path.join(f.d, 'rec')) });
        X.c.go(60000);
        await settle(20);
        ok(!watched(X) && fs.readFileSync(f.cams, 'utf8') === V && X.log.lines.filter((l) => LINE.test(l)).length === 1,
            '35 recording off at the start: nothing watched, the cameras\' file untouched (read, one line)');
        X.rec.stop();
    }
}

/* ---------------- 15. timing ---------------- */

function timing() {
    const rnd = prng(5);
    const vals = F.COLUMNS.map((c) => valueFor(c, rnd));
    const flags = F.COLUMNS.map(() => true);
    const N = 6000;
    let t = process.hrtime();
    let line = '';
    for (let i = 0; i < N; i++) {
        const cells = F.COLUMNS.map((c, j) => F.cell(c, vals[j] === null ? null : vals[j] + i * 0.01));
        line = F.rowLine(NOW0 + i * 100, 5000 + i * 100, F.freshHex(flags, 62), cells);
    }
    let d = process.hrtime(t);
    const rowUs = (d[0] * 1e9 + d[1]) / 1e3 / N;
    const body = mkRows(600, 3).body;
    t = process.hrtime();
    const gz = zlib.gzipSync(Buffer.from(F.metaLine({ v: 1, car: 'car-abc123', trip: TRIP, seq: 0 }) + '\n' + body), { level: 6 });
    d = process.hrtime(t);
    const t2 = process.hrtime();
    const p = F.parseSegment(zlib.gunzipSync(gz));
    const d2 = process.hrtime(t2);
    console.log('info timing: a row (62 cells, every one re-formatted) ' + rowUs.toFixed(1) + ' us (' + line.length + ' chars); gzip of 600 random rows ' +
        ((d[0] * 1e9 + d[1]) / 1e6).toFixed(1) + ' ms -> ' + Math.round(gz.length / 1024) + ' KB; parse ' + ((d2[0] * 1e9 + d2[1]) / 1e6).toFixed(1) + ' ms (' + p.rows.length + ' rows)');
}

/* ---------------- 36. the turn columns, yaw and indicators (0.36) ---------------- */

async function checkTurn() {
    const TK = RecSignals.TURN_KEYS, SK = RecSignals.SENT_KEYS || [];
    const Nav = require(path.join(SHARED, 'nav.js'));
    ok(TK.join() === APPENDED.slice(0, 13).join() && RecSignals.hasNav(), '36 the 13 turn columns in the file\'s order; rec_signals has nav.js (./nav, guarded)', TK.join());
    ok(SK.join() === APPENDED.slice(15).join(), '36 the 3 sent columns (Maps on cluster 0.20\'s own metres as sent) last, in the file\'s order', SK.join());
    let cur = null, calls = 0;
    const X = await mkRec();
    X.rec.setTurnSource(() => { calls++; if (cur === 'throw') throw new Error('turn source broke'); return cur; });
    X.drive(3000, 50);                                   // a trip open, no turn yet
    const rowsOf = () => { X.rec._cut('cut'); const p = X.parse(lastSeg(X)); return p; };
    const bitsAt = (p, row) => F.freshBits(p.rows[row][2], F.COLUMNS.length);
    const turnBits = (p, row) => TK.filter((k) => bitsAt(p, row)[F.INDEX[k]]).length;
    const sentBits = (p, row) => SK.filter((k) => bitsAt(p, row)[F.INDEX[k]]).length;
    const cells = (p, row) => TK.map((k) => k + '=' + cellAt(p, row, k)).join(' ');
    const sent = (p, row) => SK.map((k) => k + '=' + cellAt(p, row, k)).join(' ');
    let p = rowsOf();
    ok(calls >= 25 && p.rows.every((r, i) => turnBits(p, i) === 0 && TK.every((k) => cellAt(p, i, k) === '')), '36 the source read each tick; null from the start: no sample, empty cells, no fresh bit', calls + ' calls');
    // a v1 left in 300 m (Maps on cluster 0.19): one sample, then held without bits while it is the same object
    const at0 = X.c.now();
    cur = { turn: 'left', turn_exit_deg: NaN, turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 40, at: at0 - 500 };
    X.drive(1000, 50);
    p = rowsOf();
    const first = p.rows.findIndex((r, i) => turnBits(p, i) > 0);
    ok(first === 0 && turnBits(p, 0) === 13 && sentBits(p, 0) === 3 && p.rows.slice(1).every((r, i) => turnBits(p, i + 1) === 0 && sentBits(p, i + 1) === 0),
        '36 a new object: one sample, all 13 + 3 fresh bits; the same object on the next ticks: no bit', p.rows.map((r, i) => turnBits(p, i) + sentBits(p, i)).join(' '));
    ok(cells(p, 0) === 'turn=left turn_dist=300m turn_m=300.0000 turn_m_exact=0 turn_step_m=50.0000 turn_age_ms=640 turn_exit_deg= turn_angle= turn_side= route_state= turn_src=carplay turn2= turn2_gap_m=' &&
        p.rows.every((r, i) => cells(p, i) === cells(p, 0)), '36 the left: kind, text 300m, 300 m, not exact, step 50, age 40 + the file\'s 600 ms at the next tick, carplay; held on every row', cells(p, 0));
    ok(sent(p, 0) === SK.map((k) => k + '=').join(' '), '36 Maps on cluster 0.19 (no own metres): the sent columns empty', sent(p, 0));
    // the shown texts as cells; a v2 roundabout where traffic keeps left, its next turn
    const sample = (w) => { cur = w; X.drive(200, 50); const q = rowsOf(); return q; };
    const forms = [['1,5 km', '1.5km', '1500.0000', '100.0000'], ['\u00bd mi', '0.5mi', '804.6720', '402.3360'], ['1\u00bd mi', '1.5mi', '2414.0160', '402.3360'],
        ['300 yd', '300yd', '274.3200', '45.7200'], ['200\u00a0m', '200m', '200.0000', '50.0000'], ['abc', 'abc', '', ''], ['', '', '', '']];
    const fw = [];
    forms.forEach((f) => {
        const q = sample({ turn: 'right', turn_dist: f[0], turn_src: 'bmw', turn_age_ms: 0, at: X.c.now() });
        const got = [cellAt(q, 0, 'turn_dist'), cellAt(q, 0, 'turn_m'), cellAt(q, 0, 'turn_step_m'), cellAt(q, 0, 'turn_m_exact')];
        if (got.join('|') !== [f[1], f[2], f[3], f[2] ? '0' : ''].join('|')) fw.push(f[0] + ' -> ' + got.join('|'));
    });
    ok(!fw.length, '36 the shown text as a cell (no spaces, 1,5 -> 1.5, \u00bd -> 0.5, 1\u00bd -> 1.5), its metres and step; no number: empty metres, step and exact', fw.join('; '));
    let q = sample({ turn: 'other', turn_exit_deg: 0, turn_dist: '80 m', turn_src: 'carplay', turn_age_ms: 10, at: X.c.now(), turn_v: 2, turn_kind: 'roundabout', turn_m: 77,
        turn_m_exact: 1, turn_m_age_ms: 300, turn_angle: -90, turn_side: 'left', route_state: 'guiding', turn2: 'right', turn2_gap_m: 140 });
    ok(cells(q, 0) === 'turn=roundabout turn_dist=80m turn_m=80.0000 turn_m_exact=0 turn_step_m=10.0000 turn_age_ms=110 turn_exit_deg=-90 turn_angle=-90 turn_side=left route_state=guiding turn_src=carplay turn2=right turn2_gap_m=140',
        '36 Maps on cluster 0.20 (turn format 2): its kind, angle, side, state and next turn; the metres the shown text\'s (WOC_OWN_M off)', cells(q, 0));
    ok(sent(q, 0) === 'turn_m_sent=77 turn_m_sent_exact=1 turn_m_sent_age_ms=400' && sentBits(q, 0) === 3,
        '36 ... and its own metres as sent, whatever the gate takes: 77 m, exact, 300 ms + the file\'s 100 (the server\'s replay measures them)', sent(q, 0));
    const sentOf = (x) => sent(sample(Object.assign({ turn: 'right', turn_exit_deg: 0, turn_dist: '300 m', turn_src: 'bmw', turn_age_ms: 20, at: X.c.now(), turn_v: 2, turn_kind: 'right',
        turn_m: 287, turn_m_exact: 0, turn_m_age_ms: -1, turn_angle: 90, turn_side: 'right', route_state: 'guiding', turn2: 'none', turn2_gap_m: -1 }, x)), 0);
    const sv = [sentOf({}), sentOf({ turn_m: -1 }), sentOf({ turn_v: 1 })];
    ok(sv[0] === 'turn_m_sent=287 turn_m_sent_exact=0 turn_m_sent_age_ms=120' && sv[1] === SK.map((k) => k + '=').join(' ') && sv[2] === sv[1],
        '36 the sent columns: worked out from the shown value (exact 0), no value age: turn_age_ms; turn_m -1 or turn_v under 2: empty', sv.join(' | '));
    {
        // the gate's m and step back from the cells to the bit (the server's replay reads them with cellNumber)
        const texts = [];
        for (let i = 0; i <= 1000; i += 7) texts.push(i + ' m');
        for (let i = 1; i <= 999; i += 3) texts.push((i / 10).toFixed(1).replace('.', ',') + ' km', (i / 10).toFixed(1) + ' mi', (i / 100).toFixed(2) + ' km', (i / 100).toFixed(2) + ' mi');
        for (let i = 1; i <= 120; i++) texts.push(i + ' km', i + ' mi', (i * 10) + ' yd', (i * 50) + ' ft');
        ['\u00bd', '\u00bc', '\u00be'].forEach((fr) => { for (let i = 0; i < 12; i++) texts.push((i || '') + fr + ' mi'); });
        texts.push('16,1 km', '0.3 mi', '320 yd', '250 ft');
        const rs = new RecSignals({});
        const bad = [];
        texts.forEach((t, i) => {
            const w = { turn: 'left', turn_dist: t, turn_src: 'carplay', turn_age_ms: 0, at: 1000 };
            rs.turnTick(w, 1000 + i, i);
            const r = Nav.routeOf(w, 1000 + i);
            const m = F.cellNumber(rs.cell[F.INDEX.turn_m]), st = F.cellNumber(rs.cell[F.INDEX.turn_step_m]);
            if (!r || m !== r.m || st !== r.step) bad.push(t + ': ' + (r && r.m) + '/' + (r && r.step) + ' -> ' + m + '/' + st);
        });
        ok(texts.length > 1500 && !bad.length, '36 the gate\'s metres and step back from the turn_m / turn_step_m cells to the bit (' + texts.length +
            ' texts: m, km and mi with 1 or 2 decimals, yd, ft, fractions; 0.3 mi = 482.8032 m): the server\'s replay gives the gate what it had', bad.slice(0, 4).join('; '));
    }
    q = sample({ turn: 'none', turn_dist: '', turn_exit_deg: 0, turn_age_ms: -1, turn_src: '', at: X.c.now() });
    ok(cells(q, 0) === 'turn=none ' + TK.slice(1).map((k) => k + '=').join(' ') && turnBits(q, 0) === 13 && sent(q, 0) === SK.map((k) => k + '=').join(' ') && sentBits(q, 0) === 3,
        '36 the status says no turn: \'none\', the rest empty', cells(q, 0) + ' ' + sent(q, 0));
    // gone: one empty sample, then nothing; a throwing source: the same, one log line
    cur = { turn: 'left', turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 0, at: X.c.now() };
    X.drive(300, 50);
    cur = null;
    X.drive(500, 50);
    q = rowsOf();
    const goneRow = q.rows.findIndex((r, i) => i > 0 && turnBits(q, i) > 0);
    ok(goneRow > 0 && turnBits(q, goneRow) === 13 && sentBits(q, goneRow) === 3 && TK.concat(SK).every((k) => cellAt(q, goneRow, k) === '') &&
        q.rows.slice(goneRow + 1).every((r, i) => turnBits(q, goneRow + 1 + i) === 0),
        '36 the source gives null: one sample, every turn cell empty, then no bit', q.rows.map((r, i) => turnBits(q, i)).join(''));
    cur = { turn: 'left', turn_dist: '300 m', turn_src: 'carplay', turn_age_ms: 0, at: X.c.now() };
    X.drive(300, 50);
    cur = 'throw';
    const before = X.log.lines ? X.log.lines.length : 0;
    X.drive(500, 50);
    q = rowsOf();
    const thr = q.rows.findIndex((r, i) => i > 0 && turnBits(q, i) > 0);
    const lines = (X.log.lines || []).slice(before).filter((l) => /turn/.test(l));
    ok(thr > 0 && TK.every((k) => cellAt(q, thr, k) === '') && !q.rows.slice(thr + 1).some((r, i) => turnBits(q, thr + 1 + i)) && X.rec.trip && lines.length <= 1,
        '36 a throwing source: as none (one empty sample), the recorder goes on, at most one log line', JSON.stringify(lines));
    // yaw and the indicators (CDS2, rule E): notified -> fresh and held
    X.d(IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 32768 + 2468 });
    X.d(IF.CDS2, 'statusIndicate', { indicateLeft: 1, indicateRight: 0 });
    X.drive(500, 50);
    q = rowsOf();
    const yi = q.rows.findIndex((r, i) => bitsAt(q, i)[F.INDEX.yaw_dps]);
    ok(yi >= 0 && cellAt(q, yi, 'yaw_dps') === '12.34' && cellAt(q, yi, 'indicator') === '1:0' && bitsAt(q, yi)[F.INDEX.indicator] &&
        q.rows.every((r, i) => i < yi || (cellAt(q, i, 'yaw_dps') === '12.34' && cellAt(q, i, 'indicator') === '1:0')), '36 yaw_dps (x 0.005 - 163.84, 12.34) and indicator (1:0): fresh once, held after (rule E)',
        cellAt(q, Math.max(0, yi), 'yaw_dps') + ' ' + cellAt(q, Math.max(0, yi), 'indicator'));
    X.d(IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: 65535 });
    X.drive(300, 50);
    q = rowsOf();
    ok(cellAt(q, q.rows.length - 1, 'yaw_dps') === '' && cellAt(q, q.rows.length - 1, 'indicator') === '1:0', '36 yaw 65535: no value (empty); the indicators still held');
    ok(RecSignals.CORE.some((w) => w[0] === IF.CDS2 && w[2].indexOf('statusYawVelocityVehicle') >= 0 && w[2].indexOf('statusIndicate') >= 0) &&
        typeof APP_SIGNALS[IF.CDS2] === 'object' && /s/.test(APP_SIGNALS[IF.CDS2].statusYawVelocityVehicle) && /s/.test(APP_SIGNALS[IF.CDS2].statusIndicate),
        '36 CDS2 statusYawVelocityVehicle and statusIndicate in the recorder\'s CDS2 watch, both in app.json (the probe asks for them too: no new subscription)');
    X.rec.stop();
    // off: the source never read; a sleep (clearAll): sampled again
    {
        let n = 0;
        const Y = await mkRec({ values: { recOn: false } });
        Y.rec.setTurnSource(() => { n++; return null; });
        Y.drive(2000, 50);
        ok(n === 0, '36 recording off: the turn source never read', String(n));
        Y.rec.stop();
        const Z = await mkRec();
        const w = { turn: 'right', turn_dist: '200 m', turn_src: 'bmw', turn_age_ms: 0, at: Z.c.now() };
        Z.rec.setTurnSource(() => w);
        Z.drive(1000, 50);
        Z.rec.sig.clearAll();
        Z.drive(300, 50);
        Z.rec._cut('cut');
        const pz = Z.parse(lastSeg(Z));
        const ns = pz.rows.filter((r, i) => TK.filter((k) => F.freshBits(r[2], F.COLUMNS.length)[F.INDEX[k]]).length === 13).length;
        ok(ns === 2 && cellAt(pz, pz.rows.length - 1, 'turn') === 'right', '36 after everything was emptied (a sleep, back on): the same object sampled again', String(ns));
        Z.rec.stop();
    }
    // recorder.js: each method under its own doc (setTurnSource's line above it, addRun's block above addRun)
    {
        const src = fs.readFileSync(path.join(SHARED, 'recorder.js'), 'utf8');
        ok(/\/\*\* The route's next turn[^\n]*\*\/\n\s*setTurnSource\(fn\)/.test(src) && /\/\*\*\n\s*\* A finished run \(shared\/runs\.js onRun\)[^/]*\*\/\n\s*addRun\(run\) \{/.test(src),
            '36 recorder.js: setTurnSource\'s doc right above it, addRun\'s doc block right above addRun');
    }
    // no nav.js: the turn columns stay empty (the recorder goes on)
    {
        // a fresh rec_signals whose require('./nav') throws (nav.js's cache entry a module that cannot be read)
        const rsPath = require.resolve(path.join(SHARED, 'rec_signals.js')), navPath = require.resolve(path.join(SHARED, 'nav.js'));
        const saved = require.cache[rsPath], navSaved = require.cache[navPath];
        const broken = { id: navPath, filename: navPath, loaded: true, children: [], paths: [] };
        Object.defineProperty(broken, 'exports', { get() { throw new Error('no nav'); } });
        delete require.cache[rsPath];
        require.cache[navPath] = broken;
        let RS2 = null, why = '';
        try { RS2 = require(rsPath); } catch (e) { why = String(e && e.message || e); } finally {
            require.cache[rsPath] = saved;
            if (navSaved) require.cache[navPath] = navSaved; else delete require.cache[navPath];
        }
        const r2 = RS2 ? new RS2({}) : null;
        const got = r2 ? r2.turnTick({ turn: 'left', turn_dist: '300 m', turn_age_ms: 0, at: 0 }, 0, 0) : null;
        ok(RS2 && !RS2.hasNav() && got === false && TK.every((k) => r2.cell[F.INDEX[k]] === '') && r2.takeFresh() === F.freshHex([], F.COLUMNS.length),
            '36 nav.js missing: rec_signals loads, the turn cells stay empty, no bit', why);
    }
    // a 0.35 segment (62 columns) parses with this file; a 0.36 one with Receiver 0.32.0's parser
    {
        const line62 = F.rowLine(1765800000000, 5000, F.freshHex([1], 62), PINNED.map((k, i) => (i === 0 ? '50.0' : '')));
        const t62 = F.metaLine({ v: 1, car: 'car-abc123', trip: TRIP, seq: 0 }) + '\n' + F.segmentBody(PINNED, [line62]);
        const p62 = F.parseSegment(t62);
        ok(p62.ok && p62.cols.length === 65 && !p62.warnings.length && p62.rows[0][3] === '50.0', '36 a 0.35 segment (62 data columns) parses clean with 0.36\'s rec_format', JSON.stringify(p62.errors));
        let Old = null, why = '';
        try {
            const src = childProcess.execFileSync('git', ['-C', ROOT, 'show', '7d1ddee:shared/rec_format.js'], { stdio: ['ignore', 'pipe', 'ignore'] });
            const f = path.join(TMP, 'rec_format_0320.js');
            fs.writeFileSync(f, src);
            Old = require(f);
        } catch (e) { why = String(e && e.code || e && e.message || e).slice(0, 60); }
        if (!Old) console.log('info 36 Receiver 0.32.0\'s parser: git show 7d1ddee not here (' + why + '): skipped');
        else {
            const ex = { turn: 'left', turn_dist: '1.5km', turn_m: '1500.0000', turn_step_m: '100.0000', yaw_dps: '-1.25', indicator: '1:0', speed_kmh: '50.0', turn_m_sent: '1497',
                turn_m_sent_exact: '1', turn_m_sent_age_ms: '420' };
            const cellsAll = F.COLUMNS.map((c) => ex[c.key] || '');
            const t80 = F.metaLine({ v: 1, car: 'car-abc123', trip: TRIP, seq: 0, cols: 83, rows: 1 }) + '\n' + F.segmentBody(F.KEYS, [F.rowLine(1765800000000, 5000, F.freshHex(F.COLUMNS.map(() => 1), 80), cellsAll)]);
            const po = Old.parseSegment(t80);
            ok(Old.COLUMNS.length === 62 && po.ok && po.cols.length === 83 && !po.warnings.length && po.rows[0].slice(3).join() === cellsAll.join(),
                '36 a 0.36 segment (80 data columns) parses clean with Receiver 0.32.0\'s rec_format (the 18 as columns added later)', JSON.stringify(po.errors.concat(po.warnings)));
        }
    }
}

/* ---------------- main ---------------- */

async function main() {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rec_check-'));
    try {
        checkColumns();
        checkCells();
        checkFresh();
        checkLinesNames();
        checkParse();
        await checkStoreBasics();
        await checkEarlyFlush();
        await checkAtomic();
        await checkRing();
        await checkErrors();
        await checkStartup();
        await checkCrashAndExit();
        await checkWipe();
        await checkNeverThrows();
        checkCarExports();
        checkDecoders();
        await checkHold();
        await checkFresh2();
        await checkTrips();
        await checkDriveSpan();
        await checkProviders();
        await checkHooks();
        await checkView();
        await checkPrivacy();
        await checkLazy();
        await checkIdle();
        await checkRealStore();
        await checkSendWipe();
        await checkRecNeverThrows();
        await checkBeat();
        await checkCarClock();
        await checkRuns();
        await checkLinkOutside();
        await checkCamsBreaker();
        await checkTurn();
        checkNode8();
        timing();
        await timingRec();
        await sleep(50);
        ok(!problems.length, 'no uncaught exception or unhandled rejection', problems.slice(0, 3).join(' | '));
    } finally {
        rmrf(TMP);
    }
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}

if (CHILD) {
    try { runChild(JSON.parse(process.argv[3])); } catch (e) { console.error(e && e.stack || e); process.exit(2); }
} else {
    main().catch((e) => { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); });
}
