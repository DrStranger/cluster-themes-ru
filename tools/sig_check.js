'use strict';
/**
 * sig_check.js - checks the signal probe of Cat Clusters 0.31.0 (shared/sig_probe.js, shared/lazy_watch.js) and what it
 * asks of app.json:
 *
 *   node tools/sig_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure, on an uncaught exception or an unhandled rejection.
 * The real SignalHub (shared/signal_hub.js) over a stand-in signals.js: its loadConfig answers what a test says the
 * car's config has (by default every field app.json asks for), a watch settles when the test lets it, values come
 * through the hub's own dispatch. A virtual clock (mono, wall, timers) for the probe and its lazy group; a
 * temporary data folder for the breaker.
 *
 *   S1  the one pass: exactly the fields of the contract's 1.2, subscribed in the constructor (Light and VSM not);
 *       a field (or an interface) the config lacks is not subscribed, 'sig start' names it, its row says absent.
 *   S2  every event line of appendix B, word for word (rounding, short(): members only, strings cut, cycles,
 *       functions and buffers left out); the rows' last values; diag().
 *   S3  the limits: the first 20 / 30 / 12 / 60 / 40 / 30 / 30 / 50 per kind (fes, program, gearbox, indicators,
 *       standstill, gear dds, lanes, full load); ACC twice a second at most (the last change still written), 60 in
 *       all, and no line when only BMW's speed in the struct changes.
 *   S4  the budget: every field changing at 50 Hz for 30 minutes: the event lines 64 KB at most, the minute lines
 *       800 bytes a minute at most.
 *   S5  full load: +160 Nm in 300 ms to 90 % of the curve: a stab ('held' after 2.5 s); +140 Nm: none; 0.8 s after a
 *       gear change: none; a kickdown 3->2 in 900 ms; a lower gear after 3 s: 'held'; 96 % without a torque rise;
 *       once in 3 s at most; the curve in 'sig torque curve'; the summary's counts.
 *   S6  rates: synthetic arrival times -> n, Hz, p50 / p90 / p99 / max, bursts, repeats; nothing while standing;
 *       the event loop's lag (a stalled timer).
 *   S7  the g check: k 1, r 1 and sign '+'; the sign '-'; fewer than 100 samples: no line; nothing under 10 km/h.
 *   S8  lanes: only their number; a made-up position in the Guidance struct never reaches the log or the rows.
 *   S9  the lazy group: not before 15 s, not before every watch the hub has begun has settled (a slow one holds it, one
 *       begun meanwhile too); first nav's watch joined, then the breaker, then Light and VSM; a field the config
 *       lacks: absent, never watched.
 *   S10 the breaker: on disk before the watch is queued; an init that never settles: 'hung' after 30 s, the file
 *       stays; the next probe on the same data: 'skipped', no watch of Light or VSM; another version: the file goes
 *       and they are tried; retry() removes it; both settled: removed; a breaker that cannot be written (open, fsync
 *       or rename throws): Light and VSM never queued ('error', why), at every start while it fails.
 *   S11 drive(): start -> end:idle gives the summary once; the other engine's start and end are the same trip; stop()
 *       with a trip open: the summary; without one: none.
 *   S12 the handlers never throw on garbage (null, {}, a string, NaN, cycles, a throwing getter, buffers); the cost of
 *       a functionalLibraryData notification where only the speed changes (info; under 200 us on the host).
 *   S13 app.json: Light and VSM _optional with a text; the new fields ("rs") in place; the interfaces that are not
 *       _optional are those of 0.30.0; main.js makes the probe after the recorder, in the same pass.
 *   S14 kit/tools/build.py fit_to_unit (python3; skipped without it, as in node:8.16.2): a catalog from the whole
 *       manifest less each new interface and each new field: no throw, missing names what went (the interfaces with
 *       their _optional text), the rest stays.
 *   I3, I6 (0.31.0 integration) main.js itself (its kit and page stood in for) with both real engines, the run timer
 *       (runs.js) and the probe on the real hub, on one virtual clock: the owner's test drive of the contract's 9 (about
 *       23 minutes: a cold start in P with the modes, indicators, parking brake and Auto Hold; the city; the lever; the
 *       open road with ACC, the limiter, an 80-120 and a kickdown at full load; a 0-100; parked, switched off). I3: both
 *       engines' DriveSpan start and end it, the probe's summary comes once. I6: a summary line for every row, the
 *       event lines well within 64 KB (a field with an alive counter held by its limit), the minute lines within 800
 *       bytes a minute, each part of the drive in the log (and both runs, by the timer), a made-up position in nav's
 *       lanes in no line, no error.
 *   S15 (0.36.0) the drive mode row with modeName (main.js: hud.js driveModeLabel): the raw value and the name the app
 *       gives it ("3 = SPORT INDIVIDUAL", "SPORT_EXPERT = SPORT PLUS"), a name alone when it says it ("SPORT_INDIVIDUAL"),
 *       "= ?" for one not known, an enum as { name, value }; without modeName (or when it throws) the raw value as before.
 * Node 8 or later: ES2017 and Node 8 APIs only (meant to run under node:8.16.2 too). Data in a temporary folder.
 */
const REAL_HR = process.hrtime;        // I3 / I6 put process.hrtime on a virtual clock: the run's own time from this
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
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
const SigProbe = require(path.join(SHARED, 'sig_probe.js'));
const LazyWatch = require(path.join(SHARED, 'lazy_watch.js'));
const SignalHub = require(path.join(SHARED, 'signal_hub.js'));
const APP_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-check-'));
function rmrf(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((n) => rmrf(path.join(p, n))); try { fs.rmdirSync(p); } catch (e) { /* best effort */ } } else { try { fs.unlinkSync(p); } catch (e) { /* best effort */ } }
}
process.on('exit', () => rmrf(TMP));
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)));
const clip = (s, n) => { s = String(s); n = n || 300; return s.length > n ? s.slice(0, n - 3) + '...' : s; };

const IF = SigProbe.IF;
const WALL0 = Date.UTC(2026, 11, 17, 9, 0, 0);

/* ---------------- a virtual clock ---------------- */

function makeClock() {
    let now = 0, seq = 0;
    const q = new Map();
    const add = (fn, ms, every) => {
        const id = ++seq, d = Math.max(1, Number(ms) || 0);
        q.set(id, { at: now + d, ms: d, fn, every });
        return { id, unref() { return this; }, ref() { return this; } };
    };
    const clear = (h) => { if (h) q.delete(typeof h === 'object' ? h.id : h); };
    const c = {
        mono: () => now,
        now: () => WALL0 + now,
        setTimeout: (fn, ms) => add(fn, ms, false),
        setInterval: (fn, ms) => add(fn, ms, true),
        clearTimeout: clear,
        clearInterval: clear,
        pending: () => q.size,
        /** ms on, running what falls due in order (the promises they start settle in between). */
        async tick(ms) {
            const end = now + (ms || 0);
            for (let guard = 0; guard < 1e6; guard++) {
                let best = null, bestId = 0;
                q.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bestId))) { best = t; bestId = id; } });
                if (!best) break;
                now = Math.max(now, best.at);
                if (best.every) best.at = now + best.ms; else q.delete(bestId);
                best.fn();
                await flush();
            }
            now = end;
        },
        /** time passes and no timer runs (a busy event loop): they run late at the next tick */
        stall(ms) { now += ms; },
    };
    return c;
}

/* ---------------- a stand-in signals.js under the real hub ---------------- */

/** The config every app.json field (and access) gives: { iface: { field: { getter, notifier } } }. */
function appConfig() {
    const out = {};
    Object.keys(APP_JSON.signals).forEach((iface) => {
        const f = APP_JSON.signals[iface];
        out[iface] = {};
        Object.keys(f).filter((k) => k[0] !== '_').forEach((k) => {
            const e = {};
            if (/r/.test(f[k])) e.getter = {};
            if (/s/.test(f[k])) e.notifier = {};
            out[iface][k] = e;
        });
    });
    return out;
}

/**
 * signals.js as the hub sees it: watch() records the call and settles when gates[iface] does (at once without one);
 * loadConfig(iface) answers cfg[iface] (throws without, as the real one does); deliver(iface, field, v, inst) hands a
 * value to the real watch's handler (the hub's dispatch).
 */
function fakeSignals(clock, cfg) {
    const S = { calls: [], h: {}, gates: {}, cfg: cfg || appConfig(), ev: null };
    S.watch = (iface, inst, h) => {
        S.calls.push({ iface, inst: String(inst), fields: Object.keys(h), at: clock.mono() });
        if (S.ev) S.ev.push('native watch ' + iface.split('.').pop());
        S.h[iface + '|' + inst] = h;
        const res = { iface, available: true, proxy: { getValue: () => Promise.reject(new Error('no getter here')) }, error: null, shutdown: () => Promise.resolve() };
        const gate = S.gates[iface];
        return gate ? gate.then((r) => (r && r.error ? Object.assign(res, { error: r.error, proxy: null, available: false }) : res)) : Promise.resolve(res);
    };
    S.on = () => Promise.resolve();
    S.onAvailable = () => Promise.resolve();
    S.call = () => Promise.reject(new Error('no UDS here'));
    S.proxy = () => Promise.reject(new Error('no proxy here'));
    S.set = () => Promise.reject(new Error('no set here'));
    S.hasNative = () => false;
    S.loadConfig = (iface) => {
        const c = S.cfg[iface];
        if (!c) throw new Error('no SOME/IP config for ' + iface + ' (add it to app.json "signals")');
        return { fields: c };
    };
    S.deliver = (iface, field, v, inst) => { const h = S.h[iface + '|' + (inst || '1')]; if (h && typeof h[field] === 'function') h[field](v); };
    return S;
}
/** A gate a test opens: { p, open(result) }. */
function gate() { let open = null; const p = new Promise((r) => { open = r; }); return { p, open: (x) => open(x) }; }

/** A world: clock, signals, the real hub, a data folder, the probe; its 'sig' lines in lines (other log lines in other). */
let worldSeq = 0;
function world(o) {
    o = o || {};
    const clock = makeClock();
    const S = fakeSignals(clock, o.cfg);
    if (o.gates) Object.keys(o.gates).forEach((k) => { S.gates[k] = o.gates[k]; });
    const hubLines = [];
    const hub = new SignalHub(S, { info: (s) => hubLines.push(s), warn: (s) => hubLines.push('W ' + s), error: (s) => hubLines.push('E ' + s), debug() {} });
    const lines = [], other = [];
    const put = (lvl) => (s) => { const t = String(s); if (/^sig /.test(t) && lvl !== 'error') lines.push(t); else other.push(lvl + ' ' + t); };
    const log = { info: put('info'), warn: put('warn'), error: put('error'), debug() {} };
    const dir = o.dir || fs.mkdtempSync(path.join(TMP, 'w' + (++worldSeq) + '-'));
    const settings = { get: (k) => (o.settings || { engineNm: 450 })[k] };
    if (o.before) o.before(hub, S);
    const watchCalls = [];
    const hw = hub.watch;
    hub.watch = function (iface, inst, handlers) {
        watchCalls.push({ iface, inst: String(inst), fields: Object.keys(handlers || {}), at: clock.mono() });
        if (o.ev) o.ev.push('hub watch ' + iface.split('.').pop());
        return hw.apply(hub, arguments);
    };
    const probe = new SigProbe({ hub, settings, dataDir: dir, version: o.version || '0.31.0', log, mono: clock.mono, now: clock.now,
        setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval, fs: o.fs || fs });
    const w = { clock, S, hub, probe, lines, other, hubLines, dir, watchCalls, log };
    w.d = (iface, field, v, inst) => S.deliver(iface, field, v, inst);
    w.has = (re) => lines.some((l) => (typeof re === 'string' ? l === re : re.test(l)));
    w.grep = (re) => lines.filter((l) => re.test(l));
    w.row = (key) => probe.rows().find((r) => r.key === key);
    return w;
}

// raw encodings of the car's values
const RAW = {
    speed: (kmh) => ({ speedVehicleCentreOfGravity: Math.round(kmh * 64) }),
    gLong: (g) => ({ longitudinalAccelerationCentreOfGravity: Math.round((g * 9.80665 + 65) / 0.002) }),
    gLat: (g) => ({ lateralAccelerationCentreOfGravity: Math.round((g * 9.80665 + 65) / 0.002) }),
    yaw: (dps) => ({ yawVelocityVehicle: Math.round((dps + 163.84) / 0.005) }),
    torque: (nm) => ({ actualValueTorqueCrankshaft: Math.round((nm + 1023.5) / 0.5) }),
    pct: (p) => ({ displaySportEngineTorque: p, displaySportEnginePower: p }),
    boost: (kpa) => ({ displayBoostPressure: kpa }),
    rpm: (r) => ({ actualValueRPMEngineCrankshaft: Math.round(r * 4) }),
    gear: (g) => ({ statusGearSelectionDrive: 4 + g }),
};
const F = {
    speed: [IF.V2, 'statusCarSpeed2'], gLong: [IF.CDS2, 'statusLongitudinalAccelerationMassCenter'], gLat: [IF.CDS2, 'statusLateralAccelerationMassCenter'],
    yaw: [IF.CDS2, 'statusYawVelocityVehicle'], torque: [IF.FES, 'statusActualValueTorque2'], pct: [IF.FES, 'statusVehicleDynamicEngine'],
    boost: [IF.FES, 'statusSwitchDriveDynamicSport2'], rpm: [IF.CDS, 'statusEngineSpeed2'], gear: [IF.VI, 'DataPowerTrain2'],
};
const feed = (w, k, v) => w.d(F[k][0], F[k][1], RAW[k](v));

/** The probe's one-pass fields, as the contract's 1.2 lists them. */
const CONTRACT_PASS = {
    [IF.FES]: ['statusFESVehicleDynamicSwitchHMI', 'statusFESDriveDynamics', 'statusFESDriveStrategy', 'statusFESDisplay', 'statusDSCSwitchHMI', 'statusActualValueTorque2',
        'statusVehicleDynamicEngine', 'statusSwitchDriveDynamicSport2'],
    [IF.MDRIVE]: ['dataDisplayGearbox'],
    [IF.VI]: ['statusGearboxDrive', 'DataPowerTrain2'],
    [IF.CDS]: ['statusEngineSpeed2'],
    [IF.CDS2]: ['statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter', 'statusYawVelocityVehicle', 'statusIndicate'],
    [IF.V2]: ['statusCarSpeed2', 'statusStandstillFunctions'],
    [IF.DDS]: ['functionalLibraryData'],
};
const sortFields = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k].slice().sort()]));

/** The lazy group gone through: 15 s and the settle. */
async function pastLazy(w) { w.probe.start(); await flush(); await w.clock.tick(15001); await flush(); await flush(); await flush(); }

/* ---------------- S1 the one pass ---------------- */

async function s1() {
    const T = 'S1 one pass';
    let w = world();
    const got = {};
    w.watchCalls.forEach((c) => { got[c.iface] = (got[c.iface] || []).concat(c.fields); });
    ok(sortFields(got) === sortFields(CONTRACT_PASS), T + ': subscribed in the constructor, exactly the fields of the contract\'s 1.2 (' + Object.keys(got).length + ' interfaces)', sortFields(got));
    ok(!w.watchCalls.some((c) => c.iface === IF.LIGHT || c.iface === IF.VSM), T + ': not Light, not VSM');
    ok(w.has('sig start: 19 fields on 7 interfaces watched; not on this unit: none'), T + ': "sig start: 19 fields on 7 interfaces watched; not on this unit: none"', w.lines[0]);
    await flush();
    ok(w.S.calls.length === 7 && w.S.calls.every((c) => c.inst === '1'), T + ': one real watch per interface, instance 1', JSON.stringify(w.S.calls.map((c) => c.iface.split('.').pop())));
    w.probe.stop();
    // a field and an interface the car's config lacks (fit_to_unit took them out)
    const cfg = appConfig();
    delete cfg[IF.FES].statusFESDisplay;
    delete cfg[IF.CDS2].statusIndicate;
    delete cfg[IF.MDRIVE];
    w = world({ cfg });
    const fields = [].concat.apply([], w.watchCalls.map((c) => c.fields));
    ok(fields.indexOf('statusFESDisplay') < 0 && fields.indexOf('statusIndicate') < 0 && !w.watchCalls.some((c) => c.iface === IF.MDRIVE) && fields.length === 16,
        T + ': a field (or a whole interface) not in hub.loadConfig is not subscribed', JSON.stringify(fields));
    ok(w.has('sig start: 16 fields on 6 interfaces watched; not on this unit: FES.statusFESDisplay, MDrive.dataDisplayGearbox, CDS2.statusIndicate'),
        T + ': "sig start" names them', w.lines[0]);
    const st = (k) => (w.row(k) || {}).state;
    ok(st('fesDisp') === 'absent' && st('cds2Ind') === 'absent' && st('program') === 'absent' && st('mode') === 'none' && st('ind') === 'waiting' && st('lanes') === 'waiting',
        T + ': their rows say absent («нет в машине»); the others "—" or waiting', JSON.stringify(w.probe.rows().map((r) => r.key + ':' + r.state)));
    ok(w.probe.rows().length === 23 && SigProbe.ROWS.length === 23, T + ': 23 rows');
    w.probe.stop();
}

/* ---------------- S2 the lines ---------------- */

async function s2() {
    const T = 'S2 lines';
    const w = world();
    await pastLazy(w);
    const want = [];
    const expect = (line, what) => { want.push([line, what]); };
    // FES
    w.d(IF.FES, 'statusFESDriveDynamics', { mode: 'SPORT', level: 2 });
    expect('sig shape FES.statusFESDriveDynamics: mode level', 'sig shape: member names, never values');
    expect('sig fes statusFESDriveDynamics: {"mode":"SPORT","level":2}', 'sig fes: the JSON');
    w.d(IF.FES, 'statusFESDriveDynamics', { mode: 'SPORT', level: 2 });
    w.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 'SPORT_DYNAMIC' });
    expect('sig fes statusFESVehicleDynamicSwitchHMI: {"actualValueModeDrivingExperience":"SPORT_DYNAMIC"}', 'sig fes (the drive mode)');
    // program
    w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
    w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
    w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 2 });
    w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 0 });
    expect('sig program: S_MINUS_PROGRAMM -> S', 'sig program: S');
    expect('sig program: 2 -> M', 'sig program: M (a wire number)');
    expect('sig program: 0 -> D', 'sig program: D');
    // gearbox
    w.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G3', statusActualStageDrive: 'D', statusSportProgram: 'SPORT' });
    w.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: 'G3', statusActualStageDrive: 'D', statusSportProgram: 'SPORT' });
    expect('sig gearbox: {"statusActualGearDrive":"G3","statusActualStageDrive":"D","statusSportProgram":"SPORT"}', 'sig gearbox: once per new value');
    // DDS: gear and ACC
    const dds = (o) => Object.assign({ ldmSym: 3, ldmSymColor: 1, activeCruiseControl: { symbolACC: 2, accBarsHUD: 3, barsColorACC: 1 }, cruiseCtrlSpeedHUD: 60, statusLimiter: 0,
        speed: { kmH: 50, mlsH: 31 }, currentGear: 3 }, o || {});
    w.d(IF.DDS, 'functionalLibraryData', dds());
    expect('sig shape DisplayDataServer.functionalLibraryData: ldmSym ldmSymColor activeCruiseControl{symbolACC accBarsHUD barsColorACC} cruiseCtrlSpeedHUD statusLimiter speed{kmH mlsH} currentGear', 'sig shape: one level of members');
    expect('sig gear dds: 3', 'sig gear dds');
    expect('sig acc sym=3 color=1 car=2 bars=3/1 set=60 lim=0', 'sig acc');
    // indicators and standstill: CDS2 and Vehicle2 at once, Light and VSM after the lazy group
    w.d(IF.CDS2, 'statusIndicate', { indicate: 1 });
    expect('sig indicators lamp=- lamp2=- stalk=- cds2={"indicate":1}', 'sig indicators (CDS2 alone)');
    w.d(IF.LIGHT, 'StatusFunctionsIndicators', { controlIndicateDirection: 3, activeFunctionIndicateDirection: { name: 'LEFT' } });
    expect('sig indicators lamp=3/LEFT lamp2=- stalk=- cds2={"indicate":1}', 'sig indicators lamp=ctrl/active (an enum as { name })');
    w.d(IF.LIGHT, 'IndicatorSteeringColumn', { operationColumnStalks: 8 });
    expect('sig indicators lamp=3/LEFT lamp2=- stalk=8 cds2={"indicate":1}', 'sig indicators stalk');
    w.d(IF.V2, 'statusStandstillFunctions', { statusParkingBrake: 1 });
    expect('sig standstill autoH=- epb=- led=- v2={"statusParkingBrake":1}', 'sig standstill (Vehicle2)');
    w.d(IF.VSM, 'StandStillFunction', { statusAutoH: 2, statusParkingBrake: 0, dummy1: 1 });
    expect('sig standstill autoH=2 epb=0 led=1 v2={"statusParkingBrake":1}', 'sig standstill (VSM)');
    want.forEach((x) => ok(w.has(x[0]), T + ': ' + x[1] + ': "' + x[0] + '"', w.lines.filter((l) => l.split(' ')[1] === x[0].split(' ')[1]).slice(0, 4).join(' | ')));
    ok(w.grep(/^sig fes statusFESDriveDynamics/).length === 1 && w.grep(/^sig program/).length === 3 && w.grep(/^sig gearbox/).length === 1,
        T + ': nothing again for the same value', w.grep(/^sig (fes|program|gearbox)/).join(' | '));
    ok(w.grep(/^sig shape FES\.statusFESDriveDynamics/).length === 1, T + ': one shape per field');
    // the rows
    const last = (k) => (w.row(k) || {}).last;
    const rowsWant = { mode: 'SPORT_DYNAMIC', fesDyn: '{"mode":"SPORT","level":2}', program: 'D (0)', gearbox: 'D/3/S', ddsGear: '3', acc: 'sym 3 · set 60', ind: '3/LEFT', stalk: '8',
        cds2Ind: '{"indicate":1}', autoHold: '2/0/1', epb: '{"statusParkingBrake":1}' };
    const bad = Object.keys(rowsWant).filter((k) => last(k) !== rowsWant[k]);
    ok(!bad.length, T + ': the rows\' last values (sig_probe rows())', bad.map((k) => k + '=' + JSON.stringify(last(k))).join(', '));
    ok(w.row('fesDyn').n === 2 && w.row('program').n === 4 && w.row('acc').n === 1 && w.row('ind').n === 1, T + ': the rows count every notification',
        JSON.stringify(w.probe.rows().map((r) => r.key + ' ' + r.n)));
    ok(/^Signals: \d+ of 23 seen · Light ok · VSM ok$/.test(w.probe.diag()), T + ': diag(): "Signals: N of 23 seen · Light ok · VSM ok"', w.probe.diag());
    // short()
    const o = { a: 1, f() {}, b: Buffer.from('xx'), s: 'x'.repeat(50), n: NaN, u: undefined, arr: [1, 'y', null] };
    o.c = o;
    Object.defineProperty(o, 'g', { enumerable: true, get() { throw new Error('getter'); } });
    const sh = SigProbe.short(o, 160);
    ok(sh === '{"a":1,"s":"' + 'x'.repeat(32) + '","n":null,"u":null,"arr":[1,"y",null],"c":"~"}', T + ': short(): members and plain values, strings cut to 32, cycles "~", functions, buffers and a throwing getter left out', sh);
    const big = {};
    for (let i = 0; i < 100; i++) big['member' + i] = { x: i, y: 'abc' };
    ok(SigProbe.short(big, 160).length === 160 && SigProbe.short(big, 60).length === 60 && SigProbe.short(null) === 'null' && SigProbe.short(Buffer.from('a')) === '',
        T + ': short() stops at max; null; a buffer alone is nothing', SigProbe.short(big, 60));
    // the rounding of the numbers in a line (full load: integers; g: 3 places)
    w.probe.stop();
}

/* ---------------- S3 limits ---------------- */

async function s3() {
    const T = 'S3 limits';
    const w = world();
    await pastLazy(w);
    for (let i = 0; i < 25; i++) w.d(IF.FES, 'statusFESDisplay', { page: i });
    for (let i = 0; i < 35; i++) w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: i });
    for (let i = 0; i < 15; i++) w.d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: i });
    for (let i = 0; i < 70; i++) w.d(IF.CDS2, 'statusIndicate', { i });
    for (let i = 0; i < 45; i++) w.d(IF.V2, 'statusStandstillFunctions', { i });
    for (let i = 0; i < 35; i++) w.d(IF.DDS, 'functionalLibraryData', { currentGear: i, ldmSym: 1 });
    // nav's lanes (joined: a nav watch was there before the lazy group)
    const count = (re) => w.grep(re).length;
    ok(count(/^sig fes statusFESDisplay:/) === 20, T + ': fes: the first 20 per field', count(/^sig fes statusFESDisplay:/));
    ok(count(/^sig program:/) === 30, T + ': program: 30', count(/^sig program:/));
    ok(count(/^sig gearbox:/) === 12, T + ': gearbox: 12 different', count(/^sig gearbox:/));
    ok(count(/^sig indicators /) === 60, T + ': indicators: 60', count(/^sig indicators /));
    ok(count(/^sig standstill /) === 40, T + ': standstill: 40', count(/^sig standstill /));
    ok(count(/^sig gear dds:/) === 30, T + ': gear dds: 30', count(/^sig gear dds:/));
    ok(w.row('fesDisp').last === '{"page":24}', T + ': the row still shows the last value past the limit', w.row('fesDisp').last);
    w.probe.stop();
    // lanes: 30
    const n = world({ before: (hub) => hub.watch(IF.GUIDE, 'Main_Instance', { guidanceState() {}, currentLaneGuiding() {} }, null) });
    await pastLazy(n);
    for (let i = 0; i < 40; i++) n.d(IF.GUIDE, 'currentLaneGuiding', { rows: [{ lanes: new Array(1 + (i % 2)).fill({}) }] }, 'Main_Instance');
    ok(n.grep(/^sig lanes /).length === 30, T + ': lanes: 30', n.grep(/^sig lanes /).length);
    n.probe.stop();
    // ACC: twice a second at most, the last change written when allowed; speed alone: nothing
    const a = world();
    await flush();
    a.probe.start();
    const dds = (sym, set, kmh) => ({ ldmSym: sym, ldmSymColor: 1, activeCruiseControl: { symbolACC: 2, accBarsHUD: 3, barsColorACC: 1 }, cruiseCtrlSpeedHUD: set, statusLimiter: 0, speed: { kmH: kmh }, currentGear: 4 });
    a.d(IF.DDS, 'functionalLibraryData', dds(3, 50, 50));
    for (let i = 0; i < 200; i++) { await a.clock.tick(20); a.d(IF.DDS, 'functionalLibraryData', dds(3, 50, 50 + (i % 7))); }
    ok(a.grep(/^sig acc /).length === 1, T + ': ACC: only BMW\'s speed in the struct changes: no line', a.grep(/^sig acc /).length);
    const t0 = a.clock.mono();
    for (let i = 0; i < 100; i++) { await a.clock.tick(50); a.d(IF.DDS, 'functionalLibraryData', dds(3, 60 + i, 50)); }
    const dt = a.clock.mono() - t0;
    await a.clock.tick(1000);
    const accLines = a.grep(/^sig acc /);
    ok(accLines.length - 1 <= Math.floor(dt / 500) + 1 && accLines.length - 1 >= Math.floor(dt / 500) - 1, T + ': ACC: changes every 50 ms for ' + dt + ' ms: ' + (accLines.length - 1) + ' lines (twice a second)',
        accLines.length);
    ok(accLines[accLines.length - 1] === 'sig acc sym=3 color=1 car=2 bars=3/1 set=159 lim=0', T + ': ACC: the last change is written when allowed', accLines[accLines.length - 1]);
    for (let i = 0; i < 100; i++) { await a.clock.tick(600); a.d(IF.DDS, 'functionalLibraryData', dds(5, 200 + i, 50)); }
    ok(a.grep(/^sig acc /).length === 60, T + ': ACC: 60 in all', a.grep(/^sig acc /).length);
    a.probe.stop();
}

/* ---------------- S4 the budget ---------------- */

async function s4() {
    const T = 'S4 budget';
    const w = world({ before: (hub) => hub.watch(IF.GUIDE, 'Main_Instance', { currentLaneGuiding() {} }, null) });
    await flush();
    w.probe.start();
    const minuteOf = [];          // [minute index, bytes] per minute line
    const isMinute = (l) => /^sig (rates|g check|torque curve) /.test(l);
    let seen = 0, k = 0;
    const MIN = 30;
    const t0 = Date.now();
    for (let step = 0; step < MIN * 60 * 50; step++) {
        await w.clock.tick(20);
        k++;
        const t = w.clock.mono();
        const v = 60 + 20 * Math.sin(t / 7000);
        feed(w, 'speed', v); feed(w, 'gLong', 0.1 * Math.sin(t / 900)); feed(w, 'gLat', 0.2 * Math.cos(t / 1300)); feed(w, 'yaw', 5 * Math.sin(t / 1100));
        feed(w, 'rpm', 1200 + (k * 37) % 5800); feed(w, 'torque', (k % 150) < 10 ? 440 : 120 + (k % 7)); feed(w, 'pct', (k % 200) < 5 ? 97 : 40 + (k % 9)); feed(w, 'boost', 50 + (k % 80));
        if (k % 250 === 0) feed(w, 'gear', 1 + ((k / 250) % 7));
        const long = (tag) => {
            const o = { first: tag + '_' + (k % 23) + '_ABCDEFGHIJKLMNOPQRSTUVWXYZ', second: 'abcdefghijklmnopqrstuvwxyz0123456789', third: { a: k % 7, b: 'ZYXWVUTSRQPONMLKJIHGFEDCBA' },
                fourth: 'abcdefghijklmnopqrstuvwxyz0123456789', fifth: [1, 2, 3, 'abcdefghijklmnopqrstuvwxyz'] };
            for (let j = 0; j < 12; j++) o['memberWithAVeryLongName' + j] = j;
            return o;
        };
        const word = (tag) => tag + '_' + (k % 97) + '_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';
        w.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', Object.assign({ actualValueModeDrivingExperience: k % 11 }, long('m')));
        w.d(IF.FES, 'statusFESDriveDynamics', long('d')); w.d(IF.FES, 'statusFESDriveStrategy', long('s')); w.d(IF.FES, 'statusFESDisplay', long('p'));
        w.d(IF.FES, 'statusDSCSwitchHMI', long('b'));
        w.d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: word('prog') });
        w.d(IF.VI, 'statusGearboxDrive', Object.assign(long('gb'), { statusActualGearDrive: k % 40, statusActualStageDrive: 'D' }));
        // the indicators' and standstill lines at their longest: their own fields once Light and VSM are there too
        if (t > 16000) { w.d(IF.CDS2, 'statusIndicate', long('i')); w.d(IF.V2, 'statusStandstillFunctions', long('e')); }
        w.d(IF.LIGHT, 'IndicatorSteeringColumn', { operationColumnStalks: word('s') });
        w.d(IF.DDS, 'functionalLibraryData', { ldmSym: word('sym'), ldmSymColor: word('col'), activeCruiseControl: { symbolACC: word('car'), accBarsHUD: word('bars'), barsColorACC: word('bc') },
            cruiseCtrlSpeedHUD: word('set'), statusLimiter: word('lim'), speed: { kmH: v }, currentGear: word('g') });
        w.d(IF.LIGHT, 'StatusFunctionsIndicators', { controlIndicateDirection: word('c'), activeFunctionIndicateDirection: word('a') });
        w.d(IF.LIGHT, 'StatusFunctionsIndicators2', long('x'));
        w.d(IF.VSM, 'StandStillFunction', { statusAutoH: word('h'), statusParkingBrake: word('p'), dummy1: word('d') });
        w.d(IF.GUIDE, 'currentLaneGuiding', { rows: [{ lanes: new Array(1 + (k % 5)).fill({}) }] }, 'Main_Instance');
        for (; seen < w.lines.length; seen++) if (isMinute(w.lines[seen])) minuteOf.push([Math.floor((t - 1) / 60000), Buffer.byteLength(w.lines[seen]) + 1]);
    }
    w.probe.stop();
    const ms = Date.now() - t0;
    const ev = w.lines.filter((l) => !isMinute(l) && !/^sig summary /.test(l));
    const evBytes = ev.reduce((a, l) => a + Buffer.byteLength(l) + 1, 0);
    const per = {};
    minuteOf.forEach((x) => { per[x[0]] = (per[x[0]] || 0) + x[1]; });
    const worst = Math.max.apply(null, Object.keys(per).map((m) => per[m]).concat([0]));
    const kinds = {};
    ev.forEach((l) => { const k = l.split(' ').slice(0, 2).join(' ').replace(/:$/, ''); kinds[k] = (kinds[k] || 0) + Buffer.byteLength(l) + 1; });
    if (VERBOSE) info(T + ': event bytes by kind', JSON.stringify(kinds));
    info(T + ': 30 min at 50 Hz', ev.length + ' event lines, ' + evBytes + ' bytes; minute lines ' + minuteOf.length + ' in ' + Object.keys(per).length + ' minutes, the most ' + worst + ' bytes; ' + ms + ' ms');
    ok(evBytes <= 65536 && w.has('sig budget: the event lines stop here (64 KB)'), T + ': the event lines stop at 64 KB (and say so)', evBytes + ' bytes ' + JSON.stringify(kinds));
    ok(Object.keys(per).length >= 29 && worst <= 800, T + ': the minute lines 800 bytes a minute at most (rates, g check, torque curve)', JSON.stringify(per).slice(0, 200));
    ok(w.grep(/^sig rates /).length >= 29 && w.grep(/^sig g check /).length >= 29 && w.grep(/^sig torque curve /).length >= 1, T + ': every minute its rates and g check; the curve too',
        w.grep(/^sig rates /).length + ' / ' + w.grep(/^sig g check /).length + ' / ' + w.grep(/^sig torque curve /).length);
    ok(!w.other.length, T + ': nothing else logged (no error, no warning)', clip(w.other.join(' | ')));
}

/* ---------------- S5 full load ---------------- */

async function s5() {
    const T = 'S5 full load';
    const w = world({ settings: { engineNm: 450 } });
    await flush();
    w.probe.start();
    const step = async (ms) => { await w.clock.tick(ms); };
    feed(w, 'speed', 60); feed(w, 'rpm', 3000); feed(w, 'gear', 3); feed(w, 'boost', 120); feed(w, 'pct', 80);
    // the curve learns 450 Nm in the 3000-3500 band (three samples)
    for (let i = 0; i < 3; i++) { await step(50); feed(w, 'torque', 450); }
    await step(1000);
    for (let i = 0; i < 20; i++) { await step(50); feed(w, 'torque', 245); }
    // +160 Nm in 300 ms to 405 Nm (90 % of 450)
    const ramp = async (from, to) => { for (let i = 0; i <= 6; i++) { feed(w, 'torque', from + (to - from) * i / 6); if (i < 6) await step(50); } };
    await ramp(245, 405);
    for (let i = 0; i < 60; i++) { await step(50); feed(w, 'torque', 405); }
    let fl = w.grep(/^sig fullload /);
    ok(fl.length === 1 && fl[0] === 'sig fullload rpm=3000 tq=405Nm/80% boost=120kPa v=60km/h gear 3 held', T + ': +160 Nm in 300 ms to 90 %: a stab, "gear 3 held" after 2.5 s', fl.join(' | '));
    ok(w.row('fullLoad').last === '405 Nm · 3 held' && w.row('fullLoad').n === 1, T + ': the row "405 Nm · 3 held"', JSON.stringify(w.row('fullLoad')));
    // +140 Nm: none
    for (let i = 0; i < 20; i++) { await step(50); feed(w, 'torque', 265); }
    await step(3000);
    await ramp(265, 405);
    for (let i = 0; i < 60; i++) { await step(50); feed(w, 'torque', 405); }
    ok(w.grep(/^sig fullload /).length === 1, T + ': +140 Nm: no stab', w.grep(/^sig fullload /).join(' | '));
    // 0.8 s after a gear change: none
    for (let i = 0; i < 20; i++) { await step(50); feed(w, 'torque', 245); }
    await step(3000);
    feed(w, 'gear', 4);
    await step(500);
    await ramp(245, 405);
    for (let i = 0; i < 60; i++) { await step(50); feed(w, 'torque', 405); }
    ok(w.grep(/^sig fullload /).length === 1, T + ': a rise ending 0.8 s after a gear change: no stab', w.grep(/^sig fullload /).join(' | '));
    // a kickdown 3 -> 2 in 900 ms
    feed(w, 'gear', 3);
    for (let i = 0; i < 30; i++) { await step(50); feed(w, 'torque', 245); }
    await step(3000);
    await ramp(245, 420);
    await step(900);
    feed(w, 'gear', 2);
    for (let i = 0; i < 60; i++) { await step(50); feed(w, 'torque', 430); }
    fl = w.grep(/^sig fullload /);
    ok(fl.length === 2 && fl[1] === 'sig fullload rpm=3000 tq=420Nm/80% boost=120kPa v=60km/h gear 3->2 in 900', T + ': a kickdown: "gear 3->2 in 900" (written at the downshift)', fl.slice(1).join(' | '));
    ok(w.row('fullLoad').last === '420 Nm · 3-2', T + ': the row "420 Nm · 3-2"', w.row('fullLoad').last);
    // a lower gear 3 s after the stab: held
    feed(w, 'gear', 3);
    for (let i = 0; i < 30; i++) { await step(50); feed(w, 'torque', 245); }
    await step(3000);
    await ramp(245, 420);
    await step(3000);
    feed(w, 'gear', 2);
    fl = w.grep(/^sig fullload /);
    ok(fl.length === 3 && /gear 3 held$/.test(fl[2]), T + ': a lower gear 3 s after it: "held" (written at 2.5 s)', fl.slice(2).join(' | '));
    // 96 % without a torque rise (the last stab over first: under 70 % of its peak)
    feed(w, 'gear', 3);
    for (let i = 0; i < 30; i++) { await step(50); feed(w, 'torque', 250); }
    await step(3000);
    feed(w, 'pct', 96);
    await step(2600);
    fl = w.grep(/^sig fullload /);
    ok(fl.length === 4 && fl[3] === 'sig fullload rpm=3000 tq=250Nm/96% boost=120kPa v=60km/h gear 3 held', T + ': 96 % with no torque rise: a stab', fl.slice(3).join(' | '));
    // once in 3 s at most (the stab over: torque under 70 % of its peak)
    feed(w, 'pct', 40);
    for (let i = 0; i < 30; i++) { await step(50); feed(w, 'torque', 200); }
    await step(3000);
    const n0 = w.grep(/^sig fullload /).length;
    await ramp(200, 420);
    for (let i = 0; i < 4; i++) { await step(50); feed(w, 'torque', 200); }
    await step(1500);
    await ramp(200, 420);                     // 2 s after the first: none
    for (let i = 0; i < 4; i++) { await step(50); feed(w, 'torque', 200); }
    await step(1200);
    await ramp(200, 420);                     // 3.5 s after the first: one
    await step(2600);
    ok(w.grep(/^sig fullload /).length === n0 + 2, T + ': once in 3 s at most (three stabs in 3.5 s: two lines)', w.grep(/^sig fullload /).slice(n0).join(' | '));
    // the curve, once a minute
    await step(60000);
    const curve = w.grep(/^sig torque curve /);
    ok(curve.length === 1 && curve[0] === 'sig torque curve 3000:450', T + ': "sig torque curve 3000:450" (bands with 3 samples)', curve.join(' | '));
    feed(w, 'rpm', 5200);
    for (let i = 0; i < 3; i++) { await step(50); feed(w, 'torque', 380); }
    await step(60000);
    ok(w.grep(/^sig torque curve /).length === 2 && w.has('sig torque curve 3000:450 5000:380'), T + ': a band changed: the curve again', w.grep(/^sig torque curve /).join(' | '));
    await step(60000);
    ok(w.grep(/^sig torque curve /).length === 2, T + ': unchanged: not again');
    // the summary's counts
    w.probe.drive('start');
    feed(w, 'rpm', 3000);
    feed(w, 'gear', 3);
    for (let i = 0; i < 30; i++) { await step(50); feed(w, 'torque', 245); }
    await step(3000);
    await ramp(245, 420);
    await step(900);
    feed(w, 'gear', 2);
    await step(3000);
    w.probe.drive('end:off');
    ok(w.has('sig summary fullload n=1 kickdown=1 held=0'), T + ': the trip\'s summary "sig summary fullload n=1 kickdown=1 held=0"', w.grep(/^sig summary fullload/).join(' | '));
    ok(!w.other.length, T + ': no error or warning', clip(w.other.join(' | ')));
    w.probe.stop();
}

/* ---------------- S6 rates ---------------- */

async function s6() {
    const T = 'S6 rates';
    const w = world();
    await flush();
    w.probe.start();
    // one minute of speed at 50 km/h: 480 gaps of 100 ms, 20 of 50, 20 of 5 (bursts), 10 of 300, one of 1000; 30 repeats
    const gaps = [];
    for (let i = 0; i < 480; i++) gaps.push(100);
    for (let i = 0; i < 20; i++) gaps.push(50);
    for (let i = 0; i < 20; i++) gaps.push(5);
    for (let i = 0; i < 10; i++) gaps.push(300);
    gaps.push(1000);
    // spread over the minute (a fixed shuffle)
    let seed = 7;
    for (let i = gaps.length - 1; i > 0; i--) { seed = (seed * 1103515245 + 12345) % 2147483648; const j = seed % (i + 1); const x = gaps[i]; gaps[i] = gaps[j]; gaps[j] = x; }
    let raw = 3200;
    w.d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: raw });
    for (let i = 0; i < gaps.length; i++) {
        await w.clock.tick(gaps[i]);
        if (i % 17 !== 3) raw = raw === 3200 ? 3201 : 3200;          // 31 of them the same raw value as the last
        w.d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: raw });
    }
    const repeats = gaps.map((g, i) => (i % 17 === 3 ? 1 : 0)).reduce((a, b) => a + b, 0);
    await w.clock.tick(60000 - w.clock.mono() + 1);
    const want = 'sig rates speed n=531 10 Hz p50/p90/p99/max=100/100/300/1000 ms bursts=20 repeats=' + repeats + '; lag p99/max=0/0 ms';
    ok(w.has(want), T + ': "' + want + '"', w.grep(/^sig rates/).join(' | '));
    ok(w.row('speed').last === '10 Hz · p99 300 ms · bursts 4 %', T + ': the row "10 Hz · p99 300 ms · bursts 4 %"', w.row('speed').last);
    // standing: no gaps counted, no line (a minute to come to rest, then a whole one standing)
    feed(w, 'speed', 0);
    await w.clock.tick(60000 - (w.clock.mono() % 60000) + 1);
    const before = w.grep(/^sig rates/).length;
    for (let i = 0; i < 590; i++) { await w.clock.tick(100); feed(w, 'speed', 0); feed(w, 'gLong', 0); }
    await w.clock.tick(60000 - (w.clock.mono() % 60000) + 1);
    ok(w.grep(/^sig rates/).length === before, T + ': standing still a minute: no rates line', w.grep(/^sig rates/).slice(before).join(' | '));
    // several keys and a stalled loop (the lag timer runs 300 ms late once)
    for (let i = 0; i < 400; i++) {
        await w.clock.tick(100);
        feed(w, 'speed', 40); feed(w, 'gLong', 0.01 * (i % 3)); feed(w, 'gLat', 0.02 * (i % 2)); feed(w, 'yaw', i % 4); feed(w, 'boost', 30 + (i % 2));
        if (i % 4 === 0) { feed(w, 'torque', 100 + (i % 8)); feed(w, 'pct', 20 + (i % 8)); }
        if (i === 200) w.clock.stall(600);
    }
    await w.clock.tick(60000 - (w.clock.mono() % 60000) + 1);
    const line = w.grep(/^sig rates/).pop() || '';
    const keyRe = (k) => k + ' n=\\d+ \\d+(\\.\\d)? Hz p50/p90/p99/max=\\d+/\\d+/\\d+/\\d+ ms bursts=\\d+ repeats=\\d+';
    const lagM = / lag p99\/max=0\/(\d+) ms$/.exec(line);
    ok(new RegExp('^sig rates ' + ['speed', 'gLong', 'gLat', 'yaw', 'torque', 'tqpct', 'boost'].map(keyRe).join('; ') + '; lag').test(line) && lagM && +lagM[1] >= 100 && +lagM[1] <= 600,
        T + ': all seven keys in order; the stalled loop (600 ms) in "lag p99/max=0/<late> ms"', line);
    const part = (k) => line.replace(/^sig rates /, '').split('; ').find((x) => x.indexOf(k + ' ') === 0) || '';
    ok(/^gLat n=399 9\.9 Hz p50\/p90\/p99\/max=100\/100\/100\/700 ms bursts=0 repeats=0$/.test(part('gLat')), T + ': a key whose raw value changes every time: repeats=0; the stall in its max', part('gLat'));
    ok(/^torque n=99 2\.5 Hz p50\/p90\/p99\/max=400\/400\/1000\/1000 ms/.test(part('torque')) && / repeats=399$/.test(part('speed')), T + ': torque every 400 ms (2.5 Hz); the same speed every time: repeats', part('torque') + ' | ' + part('speed'));
    ok(w.row('torque').last === '2.5 Hz / 2.5 Hz' && /^(9\.9|10) Hz$/.test(w.row('yaw').last), T + ': the rows "2.5 Hz / 2.5 Hz" (torque / %) and "10 Hz" (yaw)', w.row('torque').last + ' | ' + w.row('yaw').last);
    w.probe.stop();
}

/* ---------------- S7 the g check ---------------- */

async function gDrive(w, seconds, sign, kmhFloor) {
    // speed from the integral of a varying acceleration; gLong that acceleration; yaw varying, gLat = sign * yaw * v / g
    let v = 60;
    for (let i = 0; i < seconds * 10; i++) {
        await w.clock.tick(100);
        const t = w.clock.mono() / 1000;
        const a = 0.15 * Math.sin(2 * Math.PI * t / 12);           // g
        v += a * 9.80665 * 3.6 * 0.1;
        const vv = kmhFloor !== undefined ? kmhFloor : v;
        const yaw = 6 * Math.sin(2 * Math.PI * t / 9);              // deg/s
        feed(w, 'speed', vv);
        feed(w, 'gLong', a);
        feed(w, 'yaw', yaw);
        feed(w, 'gLat', sign * (yaw * Math.PI / 180) * (vv / 3.6) / 9.80665);
    }
}
async function s7() {
    const T = 'S7 g check';
    let w = world();
    await flush();
    w.probe.start();
    await gDrive(w, 59, 1);
    await w.clock.tick(1001);
    let l = w.grep(/^sig g check /);
    let m = /^sig g check long k=([-\d.]+) off=([-\d.]+)g r=([-\d.]+) n=(\d+); lat k=([-\d.]+) r=([-\d.]+) sign=([+?-]) n=(\d+)$/.exec(l[0] || '');
    ok(l.length === 1 && m, T + ': one line a minute in the format of appendix B', l.join(' | '));
    if (m) {
        ok(Math.abs(+m[1] - 1) < 0.05 && Math.abs(+m[2]) < 0.01 && +m[3] > 0.98 && +m[4] >= 500, T + ': long: k 1, off 0, r 1 (dv/dt over 0.5 s against gLong)', l[0]);
        ok(Math.abs(+m[5] - 1) < 0.02 && +m[6] > 0.99 && m[7] === '+' && +m[8] >= 500, T + ': lat: k 1, r 1, sign "+" (yaw x v against gLat)', l[0]);
    }
    ok(/^\d+(\.\d)? Hz · k 1(\.0\d|\.\d+)? r (1|0\.9\d+) \+$/.test(w.row('gLat').last || '') && /^\d+(\.\d)? Hz · k /.test(w.row('gLong').last || ''), T + ': the rows "10 Hz · k 1 r 1 +"',
        w.row('gLong').last + ' | ' + w.row('gLat').last);
    w.probe.stop();
    w = world();
    await flush();
    w.probe.start();
    await gDrive(w, 59, -1);
    await w.clock.tick(1001);
    l = w.grep(/^sig g check /);
    m = /lat k=([-\d.]+) r=([-\d.]+) sign=([+?-])/.exec(l[0] || '');
    ok(m && Math.abs(+m[1] + 1) < 0.02 && +m[2] < -0.99 && m[3] === '-', T + ': gLat the other way round: k -1, sign "-"', l.join(' | '));
    w.probe.stop();
    // fewer than 100 samples at 10 km/h and more: no line; under 10 km/h nothing is sampled
    w = world();
    await flush();
    w.probe.start();
    await gDrive(w, 8, 1);
    await gDrive(w, 50, 1, 8);
    await w.clock.tick(2001);
    ok(!w.grep(/^sig g check /).length, T + ': 8 s at speed, then 50 s under 10 km/h: under 100 samples, no line', w.grep(/^sig g check /).join(' | '));
    w.probe.stop();
}

/* ---------------- S8 lanes ---------------- */

async function s8() {
    const T = 'S8 lanes';
    const w = world({ before: (hub) => hub.watch(IF.GUIDE, 'Main_Instance', { currentLaneGuiding() {} }, null) });
    await pastLazy(w);
    const canary = { rows: [{ lanes: [{ directionToFollow: 'STRAIGHT' }, {}, {}], recommendedCarPositionLaneIndex: 1 }],
        position: { lat: 0.000123, lon: 0.000321 }, roadName: 'Canary Lane Test', destination: { latitude: 0.000123 } };
    w.d(IF.GUIDE, 'currentLaneGuiding', canary, 'Main_Instance');
    w.d(IF.GUIDE, 'currentLaneGuiding', canary, 'Main_Instance');
    ok(w.has('sig lanes n=3 src=bmw') && w.grep(/^sig lanes/).length === 1, T + ': "sig lanes n=3 src=bmw", once for the same number', w.grep(/^sig lanes/).join(' | '));
    const all = w.lines.concat(w.other, w.hubLines).join('\n') + JSON.stringify(w.probe.rows()) + w.probe.diag();
    ok(all.indexOf('0.000123') < 0 && all.indexOf('0.000321') < 0 && all.indexOf('Canary') < 0, T + ': the made-up position and road never in the log, the rows or diag()',
        clip(w.lines.filter((l) => /0\.000|Canary/.test(l)).join(' | ')));
    ok(w.row('lanes').last === '3 (bmw)' && w.row('lanes').n === 2, T + ': the row "3 (bmw)"', JSON.stringify(w.row('lanes')));
    w.d(IF.GUIDE, 'currentLaneGuiding', { rows: [] }, 'Main_Instance');
    ok(w.has('sig lanes n=0 src=bmw'), T + ': no rows: n=0');
    w.probe.stop();
}

/* ---------------- S9 the lazy group ---------------- */

async function s9() {
    const T = 'S9 lazy group';
    const ev = [];
    const slow = gate();
    const w = world({ gates: { [IF.CDS]: slow.p }, ev, before: (hub) => hub.watch(IF.GUIDE, 'Main_Instance', { currentLaneGuiding() {} }, null) });
    const bf = path.join(w.dir, '.sig-newwatch');
    w.S.ev = ev;
    // the breaker as it is written: in the same order list
    const realRename = fs.renameSync;
    fs.renameSync = function (a, b) { if (b === bf) ev.push('breaker'); return realRename.apply(fs, arguments); };
    try {
        w.probe.start();
        await flush();
        ok(w.probe.newState().Light === 'waiting' && w.probe.newState().VSM === 'waiting', T + ': at start: waiting', JSON.stringify(w.probe.newState()));
        await w.clock.tick(14900);
        ok(!w.watchCalls.some((c) => c.iface === IF.LIGHT || c.iface === IF.VSM) && !fs.existsSync(bf), T + ': not before 15 s');
        await w.clock.tick(15000);
        await flush();
        ok(!w.watchCalls.some((c) => c.iface === IF.LIGHT || c.iface === IF.VSM) && w.probe.newState().Light === 'waiting', T + ': at 30 s a main watch (CDS) still not settled: still waiting');
        // a watch begun meanwhile (nav's next one), settled later
        const later = gate();
        w.S.gates[IF.PMG] = later.p;
        w.hub.watch(IF.PMG, 'Main_Instance', { currentLaneGuiding() {} }, null);
        await flush();
        slow.open();
        await flush(); await flush();
        await w.clock.tick(1000);
        ok(!w.watchCalls.some((c) => c.iface === IF.LIGHT), T + ': one begun meanwhile holds it too (looked at again)');
        later.open();
        for (let i = 0; i < 6; i++) await flush();
        const lw = w.watchCalls.filter((c) => c.iface === IF.LIGHT || c.iface === IF.VSM);
        ok(lw.length === 2 && JSON.stringify(lw.map((c) => c.fields)) === JSON.stringify([SigProbe.NEW[0].fields, SigProbe.NEW[1].fields]), T + ': then Light and VSM, their fields',
            JSON.stringify(lw));
        const order = ev.filter((e) => /^hub watch (Guidance|ProjectedModeGuiding|Light|VehicleStabilizationManagement)$|^breaker$/.test(e));
        ok(JSON.stringify(order.slice(-5)) === JSON.stringify(['hub watch Guidance', 'hub watch ProjectedModeGuiding', 'breaker', 'hub watch Light', 'hub watch VehicleStabilizationManagement']),
            T + ': first nav\'s watches joined, then the breaker, then Light and VSM', JSON.stringify(order));
        ok(w.S.calls.filter((c) => c.iface === IF.GUIDE || c.iface === IF.PMG).length === 2, T + ': a join begins no new native watch (one each, nav\'s)',
            JSON.stringify(w.S.calls.map((c) => c.iface.split('.').pop())));
        for (let i = 0; i < 4; i++) await flush();
        ok(w.probe.newState().Light === 'ok' && w.probe.newState().VSM === 'ok' && !fs.existsSync(bf), T + ': both settled: ok, the breaker removed', JSON.stringify(w.probe.newState()));
        ok(w.has('sig new Light waiting') && w.has('sig new Light pending') && w.has('sig new Light ok') && w.has('sig new VSM ok'), T + ': "sig new Light waiting / pending / ok"', w.grep(/^sig new/).join(' | '));
        w.probe.stop();
    } finally { fs.renameSync = realRename; }
    // every watch settled at once: still not before 15 s after start()
    const q = world();
    q.probe.start();
    for (let i = 0; i < 6; i++) await flush();
    await q.clock.tick(14990);
    for (let i = 0; i < 6; i++) await flush();
    const early = q.watchCalls.filter((c) => c.iface === IF.LIGHT || c.iface === IF.VSM).length;
    await q.clock.tick(20);
    for (let i = 0; i < 6; i++) await flush();
    ok(early === 0 && q.watchCalls.filter((c) => c.iface === IF.LIGHT || c.iface === IF.VSM).length === 2, T + ': every watch settled at once: Light and VSM 15 s after start(), not before',
        early + ' before, ' + q.watchCalls.filter((c) => c.iface === IF.LIGHT || c.iface === IF.VSM).length + ' after');
    q.probe.stop();
    // no nav watch: nothing joined (a join never begins one); a field the config lacks: absent, never watched
    const cfg = appConfig();
    delete cfg[IF.LIGHT].StatusFunctionsIndicators2;
    delete cfg[IF.VSM];
    const x = world({ cfg });
    await pastLazy(x);
    const lw = x.watchCalls.filter((c) => c.iface === IF.LIGHT || c.iface === IF.VSM || c.iface === IF.GUIDE || c.iface === IF.PMG);
    ok(lw.length === 1 && lw[0].iface === IF.LIGHT && lw[0].fields.join(',') === 'StatusFunctionsIndicators,IndicatorSteeringColumn', T + ': only what the config has: Light without the field it lacks; VSM absent; no nav watch, no join',
        JSON.stringify(lw));
    const st = (k) => x.row(k).state;
    ok(x.probe.newState().VSM === 'absent' && st('autoHold') === 'absent' && st('ind2') === 'absent' && st('ind') === 'none' && st('lanes') === 'none' && x.has('sig new VSM absent'),
        T + ': the rows: «нет в машине» for VSM and the missing field, "—" for the others', JSON.stringify(x.probe.rows().filter((r) => /ind|autoHold|lanes/.test(r.key))));
    x.probe.stop();
    // a nav watch begun after the lazy group: joined at the next minute
    const y = world();
    await pastLazy(y);
    y.hub.watch(IF.GUIDE, 'Main_Instance', { currentLaneGuiding() {} }, null);
    await flush();
    const guides = () => y.watchCalls.filter((c) => c.iface === IF.GUIDE).length;
    ok(guides() === 1, T + ': nav\'s watch begun later: not joined at once (only nav\'s own watch)', guides());
    await y.clock.tick(60000);
    await flush();
    y.d(IF.GUIDE, 'currentLaneGuiding', { rows: [{ lanes: [{}, {}] }] }, 'Main_Instance');
    ok(guides() === 2 && y.has('sig lanes n=2 src=bmw'), T + ': joined at the next minute', guides() + ' ' + y.grep(/^sig lanes/).join(' | '));
    y.probe.stop();
}

/* ---------------- S10 the breaker ---------------- */

async function s10() {
    const T = 'S10 breaker';
    const never = gate();
    const w = world({ gates: { [IF.LIGHT]: never.p } });
    const bf = path.join(w.dir, '.sig-newwatch');
    let atQueue = null;
    const hw = w.hub.watch;
    w.hub.watch = function (iface) { if (iface === IF.LIGHT) atQueue = fs.existsSync(bf) ? fs.readFileSync(bf, 'utf8') : null; return hw.apply(this, arguments); };
    await pastLazy(w);
    ok(atQueue === '0.31.0', T + ': on disk, with the version, before Light is queued', JSON.stringify(atQueue));
    ok(!fs.readdirSync(w.dir).some((f) => /\.tmp$/.test(f)), T + ': no tmp file left', fs.readdirSync(w.dir).join(' '));
    await w.clock.tick(29000);
    ok(w.probe.newState().Light === 'pending', T + ': queued and not settled: pending');
    await w.clock.tick(1500);
    ok(w.probe.newState().Light === 'hung' && w.has('sig new Light hung') && fs.existsSync(bf), T + ': 30 s later: hung, "sig new Light hung", the file stays', JSON.stringify(w.probe.newState()));
    ok(w.row('ind').state === 'hung' && w.row('autoHold').state !== 'hung', T + ': Light\'s rows say hung («зависло»)', JSON.stringify(w.probe.rows().filter((r) => /ind|stalk|autoHold/.test(r.key)).map((r) => r.key + ':' + r.state)));
    w.probe.stop();
    // the next start on the same data, same version: skipped, no watch
    const s = world({ dir: w.dir });
    await pastLazy(s);
    await s.clock.tick(60000);
    ok(s.probe.newState().Light === 'skipped' && s.probe.newState().VSM === 'skipped' && !s.watchCalls.some((c) => c.iface === IF.LIGHT || c.iface === IF.VSM) && fs.existsSync(bf),
        T + ': the next start: skipped, Light and VSM never watched, the file stays', JSON.stringify(s.probe.newState()));
    ok(s.row('ind').state === 'skipped' && s.row('autoHold').state === 'skipped' && s.has('sig new Light skipped'), T + ': their rows: skipped («пропущено: зависло в прошлый раз»)');
    // retry(): the file goes
    ok(s.probe.retry() === true && !fs.existsSync(bf) && s.probe.retried(), T + ': retry() removes the breaker');
    s.probe.stop();
    // another version's breaker: removed at start, tried
    fs.writeFileSync(bf, '0.30.0');
    const v = world({ dir: w.dir });
    v.probe.start();
    await flush();
    ok(!fs.existsSync(bf), T + ': another version\'s breaker: removed at start');
    await v.clock.tick(15001);
    for (let i = 0; i < 4; i++) await flush();
    ok(v.watchCalls.some((c) => c.iface === IF.LIGHT) && v.probe.newState().Light === 'ok', T + ': and Light and VSM tried', JSON.stringify(v.probe.newState()));
    v.probe.stop();
    // an error answer: settled all the same, the breaker removed
    const e = world({ gates: { [IF.VSM]: Promise.resolve({ error: 'Error: init refused' }) } });
    await pastLazy(e);
    for (let i = 0; i < 4; i++) await flush();
    ok(e.probe.newState().VSM === 'error' && e.has('sig new VSM error: Error: init refused') && !fs.existsSync(path.join(e.dir, '.sig-newwatch')), T + ': an init refused: error (its text), the breaker removed',
        e.grep(/^sig new VSM/).join(' | '));
    e.probe.stop();
    // the writes: tmp, fsync, rename (a stand-in fs that records them)
    const ops = [];
    const spy = Object.assign({}, fs, {
        openSync: function (f) { ops.push('open ' + path.basename(f)); return fs.openSync.apply(fs, arguments); },
        writeSync: function () { ops.push('write'); return fs.writeSync.apply(fs, arguments); },
        fsyncSync: function () { ops.push('fsync'); return fs.fsyncSync.apply(fs, arguments); },
        closeSync: function () { ops.push('close'); return fs.closeSync.apply(fs, arguments); },
        renameSync: function (a, b) { ops.push('rename ' + path.basename(b)); return fs.renameSync(a, b); },
    });
    const z = world({ fs: spy, gates: { [IF.LIGHT]: gate().p } });
    await pastLazy(z);
    const seq = ops.filter((o) => /^(open|write|fsync|close|rename)/.test(o)).map((o) => o.replace(/ \.+sig-newwatch\.\d+\.tmp$/, ' TMP'));
    ok(JSON.stringify(seq) === JSON.stringify(['open TMP', 'write', 'fsync', 'close', 'rename .sig-newwatch']), T + ': written tmp -> fsync -> close -> rename', JSON.stringify(ops));
    z.probe.stop();
    // the breaker not written (data/ full or read-only): Light and VSM not queued at all, 'error' with why, no file and
    // no tmp left; every later start the same while the write fails, tried again once it works
    for (const bad of [['openSync', 'ENOSPC'], ['fsyncSync', 'EIO'], ['renameSync', 'EROFS']]) {
        const failing = Object.assign({}, fs, {
            [bad[0]]: function (f, g) {
                if (/sig-newwatch/.test(String(bad[0] === 'renameSync' ? g : f)) || bad[0] === 'fsyncSync') {
                    const err = new Error(bad[1] + ': no room'); err.code = bad[1]; throw err;
                }
                return fs[bad[0]].apply(fs, arguments);
            },
        });
        const nb = world({ fs: failing, gates: { [IF.LIGHT]: gate().p, [IF.VSM]: gate().p } });
        const nbf = path.join(nb.dir, '.sig-newwatch');
        await pastLazy(nb);
        await nb.clock.tick(60000);
        const st = nb.probe.newState();
        ok(st.Light === 'error' && st.VSM === 'error' && !nb.watchCalls.some((c) => c.iface === IF.LIGHT || c.iface === IF.VSM) && !nb.probe.lazy.hung &&
            nb.has('sig new Light error: not watched: breaker not written (' + bad[1] + ')') && !fs.existsSync(nbf) && !fs.readdirSync(nb.dir).some((f) => /\.tmp$/.test(f)),
            T + ': the breaker not written (' + bad[0] + ' ' + bad[1] + '): Light and VSM never queued, error with why, no file, no tmp',
            JSON.stringify({ st, calls: nb.watchCalls.filter((c) => /Light|Stabil/.test(c.iface)).length, lines: nb.grep(/^sig new/), files: fs.readdirSync(nb.dir) }));
        nb.probe.stop();
        if (bad[0] !== 'openSync') continue;
        const again = world({ dir: nb.dir, fs: failing });
        await pastLazy(again);
        ok(again.probe.newState().Light === 'error' && !again.watchCalls.some((c) => c.iface === IF.LIGHT), T + ': the next start, the write failing still: not queued again', JSON.stringify(again.probe.newState()));
        again.probe.stop();
        const well = world({ dir: nb.dir });
        await pastLazy(well);
        for (let i = 0; i < 4; i++) await flush();
        ok(well.watchCalls.some((c) => c.iface === IF.LIGHT) && well.probe.newState().Light === 'ok', T + ': a start with the write working: tried', JSON.stringify(well.probe.newState()));
        well.probe.stop();
    }
    // LazyWatch alone: never throws on a hub without watches or loadConfig
    let threw = null;
    try {
        const lz = new LazyWatch({ hub: {}, list: [{ name: 'X', iface: 'a.b.X', inst: '1', handlers: { f() {} } }], setTimeout: () => null });
        lz.start(); lz.start(); lz.retry(); lz.joinNow(); lz.stop();
        ok(lz.state('X') === 'absent' && lz.state('a.b.X') === 'absent', T + ': LazyWatch on a hub without loadConfig: absent');
    } catch (err) { threw = err; }
    ok(!threw, T + ': LazyWatch never throws', threw && threw.stack);
}

/* ---------------- S11 trips ---------------- */

async function s11() {
    const T = 'S11 drive';
    const w = world();
    await flush();
    w.probe.start();
    const sums = () => w.grep(/^sig summary /);
    w.probe.drive('start');
    w.probe.drive('start');                    // the other engine
    for (let i = 0; i < 5; i++) { await w.clock.tick(100); feed(w, 'speed', 30 + i); }
    w.probe.drive('end:idle');
    const n1 = sums().length;
    ok(n1 === 27, T + ': start -> end:idle: the summary, 23 rows and 4 more lines', n1 + ': ' + clip(sums().join(' | '), 400));
    ok(w.has('sig summary speed n=5 last=none') && w.has('sig summary mode n=0 last=none') && w.has('sig summary ind n=0 last=waiting'), T + ': "sig summary <row> n=<this trip> last=<value or state>"',
        clip(sums().slice(0, 23).join(' | '), 600));
    ok(/^sig summary rates speed n=4 10 Hz p99<=0 max=100 ms bursts=0 repeats=0; lag max=0 ms \(idle\)$/.test(sums()[23] || '') && /^sig summary g long k=- /.test(sums()[24] || '') &&
        sums()[25] === 'sig summary fullload n=0 kickdown=0 held=0' && sums()[26] === 'sig summary new Light=waiting VSM=waiting', T + ': rates (why: idle), g, fullload, new', clip(sums().slice(23).join(' | '), 400));
    w.probe.drive('end:idle');                 // the other engine's end
    ok(sums().length === n1, T + ': the other engine\'s end: ignored');
    w.probe.drive('start');
    for (let i = 0; i < 3; i++) { await w.clock.tick(100); feed(w, 'speed', 40); }
    w.probe.drive('start');
    w.probe.stop();
    ok(sums().length === 2 * n1 && w.has('sig summary speed n=3 last=none') && /\(exit\)$/.test(sums()[n1 + 23]), T + ': stop() with a trip open: its summary (n of this trip; why: exit)', clip(sums().slice(n1, n1 + 24).join(' | '), 300));
    w.probe.stop();
    ok(sums().length === 2 * n1, T + ': stop() twice: once');
    const z = world();
    z.probe.start();
    z.probe.drive('end:off');
    z.probe.stop();
    ok(!z.grep(/^sig summary /).length, T + ': no trip open: no summary at end or exit');
}

/* ---------------- S12 garbage and cost ---------------- */

async function s12() {
    const T = 'S12 never throws';
    const w = world({ before: (hub) => hub.watch(IF.GUIDE, 'Main_Instance', { currentLaneGuiding() {} }, null) });
    await pastLazy(w);
    const cyc = { a: 1 }; cyc.self = cyc;
    const getter = {}; Object.defineProperty(getter, 'speedVehicleCentreOfGravity', { enumerable: true, get() { throw new Error('boom'); } });
    const junk = [null, undefined, {}, 'text', NaN, 42, true, [], [1, 2], cyc, getter, Buffer.from('abc'), { rows: 'x' }, { rows: [null] }, { activeCruiseControl: null },
        { speedVehicleCentreOfGravity: 'fast' }, { actualValueTorqueCrankshaft: Infinity }, function () {}];
    let n = 0;
    const all = Object.keys(w.S.h);
    junk.forEach((v) => all.forEach((key) => { const h = w.S.h[key]; Object.keys(h).forEach((f) => { n++; h[f](v); }); }));
    await w.clock.tick(61000);
    w.probe.drive('start'); w.probe.drive('end:off'); w.probe.rows(); w.probe.diag();
    const warns = w.other.concat(w.hubLines).filter((l) => /^(warn|error) |^W |^E |logged once|sig error/.test(l));
    ok(n > 400 && !warns.length, T + ': ' + n + ' garbage notifications to every handler: no throw, no error logged', clip(warns.join(' | ')));
    let threw = null;
    try {
        const p = new SigProbe(null); p.start(); p.drive(); p.rows(); p.diag(); p.retry(); p.stop();
        const q = new SigProbe({ hub: { watch() { throw new Error('no'); }, loadConfig() { return { fields: { statusCarSpeed2: {} } }; } } }); q.start(); q.stop();
    } catch (e) { threw = e; }
    ok(!threw, T + ': no hub, or a hub whose watch throws: no throw', threw && threw.stack);
    w.probe.stop();
    // the cost: functionalLibraryData where only BMW's speed changes, through the hub's dispatch
    const c = world();
    await flush();
    c.probe.start();
    const h = c.S.h[IF.DDS + '|1'].functionalLibraryData;
    const base = { ldmSym: 3, ldmSymColor: 1, activeCruiseControl: { symbolACC: 2, accBarsHUD: 3, barsColorACC: 1 }, cruiseCtrlSpeedHUD: 60, statusLimiter: 0, currentGear: 4 };
    const vals = [];
    for (let i = 0; i < 1000; i++) vals.push(Object.assign({ speed: { kmH: 50 + i % 50, mlsH: 31 } }, base));
    for (let i = 0; i < 200; i++) h(vals[i]);
    const t0 = process.hrtime();
    for (let i = 0; i < 1000; i++) h(vals[i]);
    const d = process.hrtime(t0), us = (d[0] * 1e9 + d[1]) / 1000 / 1000;
    info(T + ': functionalLibraryData x 1000 (only the speed changes)', us.toFixed(2) + ' us a notification on average (' + process.version + ')');
    ok(us < 200, T + ': under 200 us a notification', us.toFixed(2) + ' us');
    c.probe.stop();
}

/* ---------------- S13 app.json, main.js ---------------- */

function s13() {
    const T = 'S13 app.json';
    const sig = APP_JSON.signals;
    const light = sig[IF.LIGHT], vsm = sig[IF.VSM];
    ok(light && typeof light._optional === 'string' && light._optional.length > 20 && light.StatusFunctionsIndicators === 's' && light.StatusFunctionsIndicators2 === 's' &&
        light.IndicatorSteeringColumn === 's' && !light._instances, T + ': de.bmw.body.Light: _optional with a text, its three fields "s" (instance 1)', JSON.stringify(light));
    ok(vsm && typeof vsm._optional === 'string' && vsm._optional.length > 20 && vsm.StandStillFunction === 's' && Object.keys(vsm).length === 2,
        T + ': de.bmw.chassis.VehicleStabilizationManagement: _optional with a text, StandStillFunction "s"', JSON.stringify(vsm));
    const newFields = [[IF.FES, 'statusFESDriveDynamics'], [IF.FES, 'statusFESDriveStrategy'], [IF.FES, 'statusFESDisplay'], [IF.FES, 'statusDSCSwitchHMI'],
        [IF.CDS2, 'statusYawVelocityVehicle'], [IF.CDS2, 'statusIndicate'], [IF.V2, 'statusStandstillFunctions']];
    const lost = newFields.filter((x) => !sig[x[0]] || sig[x[0]][x[1]] !== 'rs');
    ok(!lost.length, T + ': the seven new fields, "rs"', lost.map((x) => x[1]).join(', '));
    // every field the probe watches is in app.json (else the installer leaves it out)
    const missing = [];
    SigProbe.PASS.forEach((w) => w[2].forEach((f) => { if (!sig[w[0]] || !sig[w[0]][f]) missing.push(w[0] + '.' + f); }));
    SigProbe.NEW.forEach((x) => x.fields.forEach((f) => { if (!sig[x.iface] || !sig[x.iface][f]) missing.push(x.iface + '.' + f); }));
    SigProbe.JOINS.forEach((x) => x.fields.forEach((f) => { if (!sig[x.iface] || !sig[x.iface][f]) missing.push(x.iface + '.' + f); }));
    ok(!missing.length, T + ': every field the probe watches or joins is in app.json "signals"', missing.join(', '));
    const required = Object.keys(sig).filter((k) => !sig[k]._optional).sort();
    const v030 = ['com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', 'de.bmw.infotainment.KombiIF', 'de.bmw.infotainment.drivingexcitement.FES',
        'de.bmw.infotainment.vehicle.CDS', 'de.bmw.infotainment.vehicle.CDS2', 'de.bmw.infotainment.vehicle.Vehicle2', 'de.bmw.infrastructure.EnvironmentalInformation',
        'de.bmw.infrastructure.VehicleInformation'].sort();
    ok(JSON.stringify(required) === JSON.stringify(v030), T + ': the interfaces that are not _optional are those of 0.30.0 (a new required one would stop the install)', required.join(', '));
    const shared = APP_JSON.shared || [];
    ok(shared.indexOf('lazy_watch.js') >= 0 && shared.indexOf('sig_probe.js') >= 0 && shared.indexOf('lazy_watch.js') === shared.indexOf('tyres.js') + 1, T + ': "shared" lists lazy_watch.js, sig_probe.js after tyres.js',
        shared.slice(-3).join(', '));
    // main.js: the probe after the recorder, before the engines are told about each other, in startEngines' one pass
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = (s) => src.indexOf(s);
    ok(at('new TripRecorder(') > 0 && at('new SigProbe(') > at('new TripRecorder(') && at('new SigProbe(') < at('const cluster = engines[0].hud') && at('probe.start()') > at('en.hud.start()') &&
        /new Page\(ctx, list, \{ recorder, clock, sig: probe(, woc)? \}\)/.test(src) && /en\.hud\.onDrive = /.test(src), T + ': main.js: the probe after the recorder in the same pass, started after the engines, onDrive, the page gets it');
    const hud = fs.readFileSync(path.join(SHARED, 'hud.js'), 'utf8');
    ok(/if \(ev\) this\.log\.info\('drive ' [^\n]*\n\s*if \(ev && typeof this\.onDrive === 'function'\) \{ try \{ this\.onDrive\(ev\); \} catch/.test(hud), T + ': hud.js _trip hands each DriveSpan event to onDrive (in a try)');
}

/* ---------------- S14 fit_to_unit ---------------- */

function s14() {
    const T = 'S14 fit_to_unit';
    const py = childProcess.spawnSync('python3', ['--version'], { encoding: 'utf8' });
    if (py.error || py.status !== 0) { info(T + ' skipped (no python3)', py.error ? py.error.code : String(py.status)); return; }
    const script = [
        'import json, sys, copy, os, tempfile',
        'sys.path.insert(0, os.path.join(sys.argv[1], "kit", "tools"))',
        'import build',
        'spec = json.load(open(os.path.join(sys.argv[1], "apps", "cat_clusters", "app.json")))',
        'full = build.manifest_for(json.loads(json.dumps(spec)))',
        'def catalog(drop_if=None, drop_field=None):',
        '    db = {"interfaces": {}, "instanceIDs": {}}',
        '    for iface, f in spec["signals"].items():',
        '        if iface == drop_if: continue',
        '        e = full["proxies"][iface]',
        '        fields = {}',
        '        for n, mode in (e.get("attributes") or {}).items():',
        '            if drop_field == (iface, n): continue',
        '            fields[n] = {k: {} for c, k in (("r", "getter"), ("s", "notifier"), ("w", "setter")) if c in mode}',
        '        db["interfaces"][iface] = {"fields": fields, "methods": [{"name": m} for m in e.get("methods") or []], "events": [{"name": m} for m in e.get("broadcasts") or []]}',
        '        inst = e.get("instances")',
        '        db["instanceIDs"][iface] = {str(i): 1 for i in (inst if isinstance(inst, list) else [inst])}',
        '    return db',
        'out = []',
        'cases = [("if", "de.bmw.body.Light", None), ("if", "de.bmw.chassis.VehicleStabilizationManagement", None)] + [("field", i, n) for i, n in json.loads(sys.argv[2])]',
        'for kind, iface, field in cases:',
        '    db = catalog(iface if kind == "if" else None, (iface, field) if kind == "field" else None)',
        '    fd, p = tempfile.mkstemp(suffix=".json"); os.write(fd, json.dumps(db).encode()); os.close(fd)',
        '    m = copy.deepcopy(full)',
        '    try:',
        '        missing = build.fit_to_unit(m, spec, p); err = None',
        '    except Exception as e:',
        '        missing = {}; err = repr(e)',
        '    os.unlink(p)',
        '    left = {k: sorted((v.get("attributes") or {}).keys()) if isinstance(v, dict) else v for k, v in m["proxies"].items()}',
        '    out.append({"kind": kind, "iface": iface, "field": field, "missing": missing, "err": err, "left": left})',
        'base = {k: sorted((v.get("attributes") or {}).keys()) if isinstance(v, dict) else v for k, v in full["proxies"].items()}',
        'print(json.dumps({"cases": out, "full": base}))',
    ].join('\n');
    const fields = [[IF.FES, 'statusFESDriveDynamics'], [IF.FES, 'statusFESDriveStrategy'], [IF.FES, 'statusFESDisplay'], [IF.FES, 'statusDSCSwitchHMI'],
        [IF.CDS2, 'statusYawVelocityVehicle'], [IF.CDS2, 'statusIndicate'], [IF.V2, 'statusStandstillFunctions']];
    const r = childProcess.spawnSync('python3', ['-I', '-c', script, ROOT, JSON.stringify(fields)], { encoding: 'utf8', maxBuffer: 1 << 24 });
    let res = null;
    try { res = JSON.parse(r.stdout); } catch (e) { res = null; }
    if (!ok(res && Array.isArray(res.cases) && res.cases.length === 9, T + ': fit_to_unit ran for the two interfaces and the seven fields', clip((r.stderr || '') + (r.stdout || ''), 400))) return;
    const full = res.full;
    res.cases.forEach((c) => {
        const what = c.kind === 'if' ? c.iface.split('.').pop() : c.iface.split('.').pop() + '.' + c.field;
        const keys = Object.keys(c.missing);
        let good = !c.err;
        let why = '';
        if (c.kind === 'if') {
            good = good && keys.length === 1 && keys[0] === c.iface && c.missing[c.iface] === APP_JSON.signals[c.iface]._optional && !(c.iface in c.left);
            why = 'missing ' + JSON.stringify(c.missing);
        } else {
            const k = c.iface + ': ' + c.field;
            good = good && keys.length === 1 && keys[0] === k && c.missing[k] === (APP_JSON.signals[c.iface]._optional || 'these signals') && c.left[c.iface].indexOf(c.field) < 0 &&
                c.left[c.iface].length === full[c.iface].length - 1;
            why = 'missing ' + JSON.stringify(c.missing);
        }
        // the rest as it was
        const rest = Object.keys(full).filter((k) => k !== c.iface && JSON.stringify(full[k]) !== JSON.stringify(c.left[k]));
        good = good && !rest.length;
        ok(good, T + ': without ' + what + ': no throw; missing names it' + (c.kind === 'if' ? ' with its _optional text' : '') + '; the rest stays', c.err || why + (rest.length ? ' changed: ' + rest.join(', ') : ''));
    });
}

/* ---------------- main ---------------- */

/* ---------------- I3, I6 (0.31.0 integration): main.js, both real engines, the run timer and the probe ---------------- */

/**
 * The car as main.js makes it, everything real but the kit (mgu.run, the page) and SOME/IP: main.js's startEngines on
 * the real SignalHub over the stand-in signals.js (loadConfig: every field app.json asks for), both real engines
 * (hud.js on a stand-in cluster-render that says hello and takes every write), the car's clock, the run timer
 * (runs.js), the trip recorder (off) and the probe, wired as main.js wires them (onDrive, conditions, onRun). Timers,
 * Date.now and process.hrtime on one virtual clock (installed here, once: S1-S14 have run by then).
 * -> { C, S, store, list, probe, runs, lines (every log line 'lvl text'), d(iface, field, v, inst), exit() }
 */
let VCLOCK = null;
function virtualGlobalClock() {
    if (VCLOCK) return VCLOCK;
    const REAL = Date.now();
    let now = REAL, seq = 0;
    const q = new Map(), problems = [];
    const add = (fn, ms, args, every) => { const id = ++seq, d = Math.max(1, Number(ms) || 0); q.set(id, { at: now + d, ms: d, fn, args, every }); return { id, ref() { return this; }, unref() { return this; } }; };
    const clear = (h) => { if (h) q.delete(typeof h === 'object' ? h.id : Number(h)); };
    global.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false);
    global.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
    global.clearTimeout = clear; global.clearInterval = clear;
    Date.now = () => now;
    process.hrtime = (prev) => {
        const ms = now - REAL + 1e6, s = Math.floor(ms / 1000), ns = Math.round((ms - s * 1000) * 1e6);
        if (!prev) return [s, ns];
        let ds = s - prev[0], dns = ns - prev[1];
        if (dns < 0) { ds--; dns += 1e9; }
        return [ds, dns];
    };
    VCLOCK = {
        now: () => now, mono: () => now - REAL, problems,
        async tick(ms) {
            const end = now + (ms || 0);
            for (let guard = 0; guard < 1e6; guard++) {
                let best = null, bestId = 0;
                q.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bestId))) { best = t; bestId = id; } });
                if (!best) break;
                now = Math.max(now, best.at);
                if (best.every) best.at = now + best.ms; else q.delete(bestId);
                try { best.fn.apply(null, best.args); } catch (e) { problems.push('timer: ' + (e && e.stack || e)); }
                if (guard % 8 === 7) await flush();
            }
            now = end;
            await flush();
        },
    };
    return VCLOCK;
}

const MAIN = path.join(APP, 'main.js');
const KIT = path.join(ROOT, 'kit', 'runtime');
const STUBS = {};
let carSeq = 0;
function mainCar(values) {
    const C = virtualGlobalClock();
    const T0 = path.join(TMP, 'car' + (++carSeq));
    fs.mkdirSync(T0);
    ['claims', 'screen', 'share', 'data', 'virtual'].forEach((d) => fs.mkdirSync(path.join(T0, d)));
    Object.assign(process.env, {
        HUD_CLUSTER_SOCKET: path.join(T0, 'render.sock'), MGU_RENDERD_SOCKET: path.join(T0, 'no-renderd.sock'), WAZE_STATUS: path.join(T0, 'waze.json'),
        WAZE_CTL: path.join(T0, 'waze.sock'), MIRROR_STATUS: path.join(T0, 'mirror.json'), MIRROR_CTL: path.join(T0, 'mirror.sock'),
        MGU_HUD_CLAIMS: path.join(T0, 'claims'), SCREEN_DIR: path.join(T0, 'screen'), REDLINE_SHARE_DIR: path.join(T0, 'share'),
    });
    // the car's module layout for main.js (./kit/x is kit/runtime/x, ./x is shared/x), the kit and the page stand-ins
    if (!mainCar.patched) {
        mainCar.patched = true;
        const before = Module._resolveFilename;
        Module._resolveFilename = function (req, parent, isMain, opts) {
            if (parent && parent.filename === MAIN) {
                if (Object.prototype.hasOwnProperty.call(STUBS, req)) return STUBS[req];
                const m = /^\.\/kit\/(.+)$/.exec(req);
                if (m) return before.call(this, path.join(KIT, m[1]), parent, isMain, opts);
                if (/^\.\/[a-z_]+$/.test(req)) return before.call(this, path.join(SHARED, req.slice(2)), parent, isMain, opts);
            }
            return before.call(this, req, parent, isMain, opts);
        };
        const pack = require(path.join(KIT, 'pack.js'));
        const packOpen = pack.open;
        pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);
        const crc = require(path.join(SHARED, 'cluster_render_client.js'));
        const CR = crc.ClusterRender || crc;
        CR.prototype._open = function () {
            if (this.closed || this.sock) return;
            this.sock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
            this.connected = true;
            setImmediate(() => this._event({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:480x240', host_layers: 1, text: 1, canvas: 1, values: 1 }));
        };
        CR.prototype._write = function () {};
    }
    const stub = (req, exp) => {
        const id = path.join(T0, 'virtual', req.slice(2) + '.js');
        const m = new Module(id, null);
        m.filename = id; m.loaded = true; m.exports = exp;
        require.cache[id] = m;
        STUBS[req] = id;
    };
    let impl = null;
    const pages = [];
    stub('./kit/mgu', { run: (x) => { impl = x; } });
    stub('./page', class StubPage { constructor(ctx, list, o) { pages.push(o); } start() {} });
    delete require.cache[MAIN];
    require(MAIN);
    const lines = [];
    const log = {};
    ['error', 'warn', 'info', 'debug'].forEach((l) => { log[l] = function () { if (l !== 'debug') lines.push(l + ' ' + Array.prototype.map.call(arguments, (x) => (x && x.stack) || String(x)).join(' ')); }; });
    const store = (() => {
        const byKey = new Map(), v = {}, fns = [];
        APP_JSON.settings.forEach((s) => { if (!byKey.has(s.key)) byKey.set(s.key, s); v[s.key] = s.default; });
        Object.assign(v, values || {});
        return { schema: APP_JSON.settings, values: v, get: (k) => v[k], set: (k, x) => { v[k] = x; fns.slice().forEach((fn) => fn(k, x)); }, onChange: (fn) => { fns.push(fn); },
            item: (k) => byKey.get(k), display: (k) => String(v[k]) };
    })();
    const S = fakeSignals({ mono: C.mono }, appConfig());
    const dataDir = path.join(T0, 'data');
    const exitsBefore = process.listeners('exit').slice();
    const base = { log, settings: store, signals: S, dataDir, spec: APP_JSON };
    const list = impl.background(base);
    impl.start({ background: list, log });
    const exits = process.listeners('exit').filter((f) => exitsBefore.indexOf(f) < 0);
    exits.forEach((f) => process.removeListener('exit', f));
    const o = pages[0] || {};
    return { C, S, store, list, probe: o.sig || null, runs: (list[0] && list[0].hud && list[0].hud.runs) || null, lines, log,
        d: (iface, field, v, inst) => S.deliver(iface, field, v, inst), exit: () => exits.forEach((f) => { try { f(0); } catch (e) { lines.push('error exit: ' + e); } }) };
}

/**
 * I6: the owner's test drive (the contract's 9, about 23 minutes) on mainCar(): a cold start in P (the modes, the
 * indicators, the parking brake, Auto Hold), the city (stop and go to 50, Auto Hold holding once, a lane change), the
 * lever (S, M, D), the open road (cruise and ACC, +10, the gap, off and resume, the limiter, an 80-120 at full load
 * with a kickdown, one from 50, three quarters), a 0-100 from standing, parked and switched off. Every field at its
 * pace (speed, rpm, g, yaw, torque 10 Hz; the sport display 5 Hz; DisplayDataServer 2 Hz; FES drive dynamics with an
 * alive counter 2 Hz), nav's lanes with a made-up position in their struct. I3: both engines' DriveSpan (the same
 * rpm, speed and vehicle state) hand the probe their start and end.
 */
async function tripDrive(car) {
    const C = car.C;
    const t0 = C.mono();
    const stamped = [];                                  // [ms into the trip, line] of every 'sig ' line, as it came
    const lines = car.lines;
    let seen = 0;
    const take = () => { for (; seen < lines.length; seen++) stamped.push([C.mono() - t0, lines[seen]]); };
    const VC = 'de.bmw.infrastructure.VehicleCondition', TEMP = IF.CDS;
    const d = car.d;
    const gRaw = (g) => Math.round((g * 9.80665 + 65) / 0.002);
    const st = { v: 0, rpm: 0, gear: 0, stage: 'P', tq: 0, pct: 0, boost: 20, mode: 4, prog: 0, acc: { sym: 0, set: 0, bars: 3, lim: 0 }, dyn: 0 };
    const ev = [];
    const at = (sec, fn) => ev.push([Math.round(sec * 1000), fn]);
    // the speed (km/h) by the second, piecewise; the torque, gear and throttle by the phase
    const P = [];
    const seg = (a, b, v0, v1) => P.push([a, b, v0, v1]);
    // 1. cold start, P, 3 min
    seg(0, 180, 0, 0);
    at(1, () => { d(VC, 'VehicleCondition', { statusConditionVehicle: 10 }); });
    at(2, () => { st.rpm = 750; });
    at(30, () => { st.mode = 1; }); at(35, () => { st.mode = 4; }); at(40, () => { st.mode = 7; }); at(45, () => { st.mode = 4; });
    const ind = (ctrl, dir, stalk) => {
        d(IF.LIGHT, 'StatusFunctionsIndicators', { controlIndicateDirection: ctrl, activeFunctionIndicateDirection: dir });
        d(IF.LIGHT, 'IndicatorSteeringColumn', { operationColumnStalks: stalk });
        d(IF.LIGHT, 'StatusFunctionsIndicators2', { indicatorLeft: dir === 'LEFT' || dir === 'BOTH' ? 1 : 0, indicatorRight: dir === 'RIGHT' || dir === 'BOTH' ? 1 : 0 });
        d(IF.CDS2, 'statusIndicate', { indicateLeft: dir === 'LEFT' || dir === 'BOTH' ? 1 : 0, indicateRight: dir === 'RIGHT' || dir === 'BOTH' ? 1 : 0 });
    };
    at(50, () => ind(1, 'LEFT', 1)); at(55, () => ind(2, 'RIGHT', 2)); at(60, () => ind(3, 'BOTH', 0)); at(65, () => ind(0, 'OFF', 0));
    const hold = (autoH, epb, led) => { d(IF.VSM, 'StandStillFunction', { statusAutoH: autoH, statusParkingBrake: epb, dummy1: led }); d(IF.V2, 'statusStandstillFunctions', { statusParkingBrake: epb, statusAutoHold: autoH }); };
    at(70, () => hold(0, 1, 0)); at(75, () => hold(0, 0, 0)); at(80, () => hold(1, 0, 1));
    at(175, () => { st.stage = 'D'; st.gear = 1; });
    // 2. the city, 8 min: eight lights, 0-50-0; Auto Hold holding at the second; off at the fourth; a lane change
    for (let i = 0; i < 8; i++) {
        const a = 180 + i * 60;
        seg(a, a + 8, 0, 50); seg(a + 8, a + 38, 50, 50); seg(a + 38, a + 45, 50, 0); seg(a + 45, a + 60, 0, 0);
    }
    at(285, () => hold(2, 0, 1)); at(290, () => hold(1, 0, 1)); at(400, () => hold(0, 0, 0));
    at(330, () => ind(1, 'LEFT', 1)); at(332, () => ind(0, 'OFF', 0)); at(450, () => ind(2, 'RIGHT', 2)); at(451.5, () => ind(0, 'OFF', 0));
    // 3. the lever, 1 min at 40: S, M (a paddle), D
    seg(660, 665, 0, 40); seg(665, 720, 40, 40);
    at(670, () => { st.prog = 'S_MINUS_PROGRAMM'; }); at(676, () => { st.prog = 'M_MINUS_PROGRAMM'; }); at(682, () => { st.prog = 0; });
    // 4. the open road, 10 min
    seg(720, 740, 40, 100); seg(740, 780, 100, 100); seg(780, 795, 100, 110); seg(795, 940, 110, 110); seg(940, 960, 110, 75); seg(960, 980, 75, 75);
    const accSet = (o) => { Object.assign(st.acc, o); };
    at(760, () => accSet({ sym: 2, set: 100 })); at(780, () => accSet({ set: 110 })); at(800, () => accSet({ bars: 2 })); at(820, () => accSet({ sym: 0 }));
    at(840, () => accSet({ sym: 2 })); at(860, () => accSet({ sym: 0 })); at(880, () => accSet({ lim: 1 })); at(900, () => accSet({ lim: 0 }));
    at(970, () => { st.mode = 1; });
    // 80-120 at full load from 75: the torque up 290 Nm in 300 ms, a kickdown 5 -> 4, 0.35 g
    seg(980, 984.05, 75, 125); seg(984.05, 1000, 125, 100); seg(1000, 1050, 100, 100); seg(1050, 1080, 100, 50); seg(1080, 1100, 50, 50);
    at(980, () => { st.full = { from: 980, to: 984.05 }; }); at(980.6, () => { st.gear = 4; });
    // from 50 "into the floor" through the kickdown: 3 -> 2, 2 s
    seg(1100, 1104, 50, 90); seg(1104, 1130, 90, 90);
    at(1100, () => { st.full = { from: 1100, to: 1102 }; }); at(1100.9, () => { st.gear = 2; });
    // three quarters: the torque up slowly (no stab)
    seg(1130, 1150, 90, 110); seg(1150, 1250, 110, 110); seg(1250, 1290, 110, 0);
    at(1130, () => { st.three = { from: 1130, to: 1150 }; });
    // 5. a 0-100 from standing: stood 12 s, full load at 0.5 g
    seg(1290, 1302, 0, 0); seg(1302, 1307.66, 0, 100); seg(1307.66, 1310, 100, 110); seg(1310, 1340, 110, 0); seg(1340, 1370, 0, 0);
    at(1300, () => { st.mode = 1; });
    at(1302, () => { st.full = { from: 1302, to: 1307.66 }; });
    // 6. parked: P, 10 s, switched off
    at(1342, () => { st.stage = 'P'; st.gear = 0; }); at(1352, () => { st.rpm = 0; }); at(1355, () => { d(VC, 'VehicleCondition', { statusConditionVehicle: 5 }); });
    ev.sort((a, b) => a[0] - b[0]);
    const speedAt = (t) => { const p = P.find((x) => t >= x[0] && t < x[1]); return p ? p[2] + (p[3] - p[2]) * (t - p[0]) / (p[1] - p[0]) : 0; };
    const END = 1370000;
    let k = 0, ei = 0, lastV = 0;
    for (let ms = 0; ms < END; ms += 100, k++) {
        const t = ms / 1000;
        while (ei < ev.length && ev[ei][0] <= ms) { ev[ei][1](); ei++; }
        const v = speedAt(t), acc = (v - lastV) / 3.6 / 0.1 / 9.80665;
        lastV = v;
        // the drive's gear and rpm from the speed, unless a phase holds them
        if (st.stage === 'D' && !st.full) st.gear = v < 1 ? 1 : Math.min(8, 1 + Math.floor(v / 18));
        const rpm = st.rpm === 0 ? 0 : v < 1 ? st.rpm : Math.min(6500, 800 + v * 60 / Math.max(1, st.gear));
        let tq = rpm ? 60 + Math.max(0, acc) * 600 : 0, pct = rpm ? Math.round(tq / 4.5) : 0;
        if (st.full && t >= st.full.from && t < st.full.to) { const x = Math.min(1, (t - st.full.from) / 0.3); tq = 150 + 290 * x; pct = Math.round(40 + 58 * x); }
        else if (st.full && t >= st.full.to) st.full = null;
        if (st.three && t >= st.three.from && t < st.three.to) { tq = 150 + 150 * Math.min(1, (t - st.three.from) / 3); pct = Math.round(tq / 4.5); } else if (st.three && t >= st.three.to) st.three = null;
        const gLat = v > 10 ? 0.15 * Math.sin(t / 9) : 0, yaw = v > 10 ? gLat * 9.80665 / (v / 3.6) * 180 / Math.PI : 0;
        d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(v * 64) });
        d(IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(rpm * 4) });
        d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: gRaw(acc) });
        d(IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: gRaw(gLat) });
        d(IF.CDS2, 'statusYawVelocityVehicle', { yawVelocityVehicle: Math.round((yaw + 163.84) / 0.005) });
        d(IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: Math.round((tq + 1023.5) / 0.5) });
        if (k % 2 === 0) {
            d(IF.FES, 'statusVehicleDynamicEngine', { displaySportEngineTorque: pct, displaySportEnginePower: pct });
            d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: Math.round(20 + tq / 3) });
        }
        if (k % 5 === 0) {
            st.dyn = (st.dyn + 1) % 256;               // a struct with an alive counter: it changes every time
            d(IF.FES, 'statusFESDriveDynamics', { mode: st.mode === 1 ? 'SPORT' : st.mode === 7 ? 'ECO' : 'COMFORT', alive: st.dyn });
            d(IF.DDS, 'functionalLibraryData', { ldmSym: st.acc.sym ? 3 : 0, ldmSymColor: 1, activeCruiseControl: { symbolACC: st.acc.sym, accBarsHUD: st.acc.bars, barsColorACC: 1 },
                cruiseCtrlSpeedHUD: st.acc.set, statusLimiter: st.acc.lim, speed: { kmH: Math.round(v), mlsH: Math.round(v / 1.609) }, currentGear: st.gear });
            d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: st.mode });
            d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: st.prog });
        }
        if (k % 10 === 0) {
            d(IF.VI, 'DataPowerTrain2', { statusGearSelectionDrive: st.stage === 'P' ? 3 : 4 + st.gear });
            d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: st.stage === 'P' ? 'N_OR_P' : 'G' + st.gear, statusActualStageDrive: st.stage });
            d(IF.GUIDE, 'currentLaneGuiding', { rows: [{ lanes: [{}, {}, {}] }], position: { latitude: 0.000123, longitude: 0.000456 } }, 'Main_Instance');
        }
        if (k % 50 === 0) d(TEMP, 'statusEngineTemperature', { temperatureEngineDrive: 48 + Math.min(90, 20 + t / 10), temperatureEngineOilDrive: 48 + Math.min(95, 20 + t / 9) });
        await C.tick(100);
        take();
    }
    take();
    return stamped;
}

async function i3i6() {
    const T = 'I6 the test drive';
    let car = null;
    try { car = mainCar({ c_on: true, h_on: true, demo: 'off', autoStart: true, units: 'metric', recOn: false }); } catch (e) { ok(false, 'I3/I6 main.js made the car', e && e.stack || e); return; }
    const probe = car.probe, runs = car.runs;
    ok(probe && typeof probe.drive === 'function' && runs && typeof runs.card === 'function' && car.list.length === 2 && car.list.every((e) => e.hud && e.hud.runs === runs && typeof e.hud.onDrive === 'function'),
        'I3/I6 main.js: both real engines (ctx.runs the one timer, onDrive set), the run timer and the probe, as on the car', JSON.stringify(car.lines.filter((l) => /^error/.test(l)).slice(0, 2)));
    if (!probe || !runs) return;
    const wall0 = process.hrtime === REAL_HR ? 0 : Date.now();
    const realT = REAL_HR();
    const stamped = await tripDrive(car);
    const took = REAL_HR(realT);
    void wall0;
    const sig = stamped.filter((x) => /^info sig /.test(x[1])).map((x) => [x[0], x[1].slice(5)]);
    const has = (re) => sig.some((x) => re.test(x[1]));
    const sums = sig.filter((x) => /^sig summary /.test(x[1]));
    const drives = car.lines.filter((l) => /drive (started|ended)/.test(l));
    // I3: two engines, one trip, one summary
    const started = drives.filter((l) => /drive started/.test(l)), ended = drives.filter((l) => /drive ended \(off\)/.test(l));
    ok(started.length === 2 && ended.length === 2 && /\[cluster\]/.test(started.join(' ')) && /\[hud\]/.test(started.join(' ')) && sums.length === 27,
        'I3 both engines\' DriveSpan (the same rpm, speed and vehicle state): two starts and two ends (off), the probe\'s summary once (27 lines)',
        JSON.stringify({ drives, sums: sums.length }));
    car.exit();
    const after = car.lines.filter((l) => /^info sig summary /.test(l)).length;
    ok(after === 27, 'I3 the process\'s exit after the trip ended: no summary again', String(after));
    // I6: every row's summary, the budget, the story in the log, no position
    const keys = SigProbe.ROWS.map((r) => r.key);
    const missing = keys.filter((kk) => sums.filter((x) => x[1].indexOf('sig summary ' + kk + ' n=') === 0).length !== 1);
    ok(!missing.length && ['rates', 'g', 'fullload', 'new'].every((kk) => sums.some((x) => x[1].indexOf('sig summary ' + kk + ' ') === 0)),
        T + ': at the switch-off, a "sig summary" line for each of the 23 rows (and rates, g, full load, new)', missing.join(', ') + ' | ' + clip(sums.map((x) => x[1]).join(' | '), 400));
    const isMinute = (l) => /^sig (rates|g check|torque curve) /.test(l);
    const evl = sig.filter((x) => !isMinute(x[1]) && !/^sig summary /.test(x[1]) && !/^sig run /.test(x[1]));
    const evBytes = evl.reduce((a, x) => a + Buffer.byteLength(x[1]) + 1, 0);
    const per = {};
    sig.filter((x) => isMinute(x[1])).forEach((x) => { const m = Math.floor(Math.max(0, x[0] - 1) / 60000); per[m] = (per[m] || 0) + Buffer.byteLength(x[1]) + 1; });
    const worst = Math.max.apply(null, Object.keys(per).map((m) => per[m]).concat([0]));
    const kinds = {};
    evl.forEach((x) => { const kk = x[1].split(' ').slice(0, 2).join(' ').replace(/:$/, ''); kinds[kk] = (kinds[kk] || 0) + 1; });
    info(T + ': ' + Math.round(stamped.length ? stamped[stamped.length - 1][0] / 1000 : 0) + ' s driven in ' + (took[0] + took[1] / 1e9).toFixed(1) + ' s', evl.length + ' event lines, ' + evBytes +
        ' bytes ' + JSON.stringify(kinds) + '; minute lines in ' + Object.keys(per).length + ' minutes, the most ' + worst + ' bytes');
    ok(evBytes <= 32768 && !has(/^sig budget/) && worst <= 800 && Object.keys(per).length >= 15,
        T + ': the event lines well within the budget (no "sig budget" line: the limits per field hold a chatty one), the minute lines 800 bytes a minute at most',
        evBytes + ' bytes, the most ' + worst + ' a minute ' + JSON.stringify(kinds));
    const story = [
        ['sig start: 19 fields on 7 interfaces watched; not on this unit: none', /^sig start: 19 fields on 7 interfaces watched; not on this unit: none$/],
        ['the modes', /^sig fes statusFESVehicleDynamicSwitchHMI: \{"actualValueModeDrivingExperience":7\}$/],
        ['Light and VSM ok', /^sig new Light ok$/], ['', /^sig new VSM ok$/],
        ['the indicators', /^sig indicators lamp=3\/BOTH /], ['Auto Hold holding', /^sig standstill autoH=2 epb=0 led=1 /], ['the parking brake', /^sig standstill autoH=0 epb=1 /],
        ['the lever', /^sig program: S_MINUS_PROGRAMM -> S$/], ['', /^sig program: M_MINUS_PROGRAMM -> M$/],
        ['ACC', /^sig acc sym=3 color=1 car=2 bars=2\/1 set=110 lim=0$/], ['the limiter', /^sig acc sym=0 color=1 car=0 bars=2\/1 set=110 lim=1$/],
        ['the kickdowns', /^sig fullload .* gear 5->4 in \d+$/], ['', /^sig fullload .* gear 3->2 in \d+$/],
        ['the runs', /^sig run 0-100 \d\.\d\d s q=ok .* mode=sport .* best=first$/], ['', /^sig run 80-120 \d\.\d\d s q=ok .* mode=sport /],
        ['rates and the g check', /^sig rates speed n=\d+ 10 Hz /], ['', /^sig g check long k=/], ['the curve', /^sig torque curve /],
    ];
    const lost = story.filter((x) => !has(x[1])).map((x) => String(x[1]));
    ok(!lost.length, T + ': the drive in the log: the modes, Light and VSM, indicators, Auto Hold and the parking brake, the lever, ACC and the limiter, both kickdowns, the 0-100 and the 80-120, rates, g, the curve',
        lost.join(' ; ') + ' | ' + clip(sig.filter((x) => /^sig (fullload|run|acc|standstill|indicators|program)/.test(x[1])).map((x) => x[1]).join(' | '), 600));
    ok(!sig.some((x) => /^sig run aborted/.test(x[1]) && x[0] > 180000 && x[0] < 660000), T + ': the city\'s eight lights: no "sig run aborted" line',
        sig.filter((x) => /^sig run/.test(x[1])).map((x) => x[1]).join(' | '));
    const leak = car.lines.filter((l) => /0\.000123|0\.000456/.test(l));
    ok(!leak.length, T + ': the made-up position in nav\'s lanes struct is in no log line', clip(leak.join(' | ')));
    const errs = car.lines.filter((l) => /^error /.test(l)).concat(VCLOCK.problems);
    ok(!errs.length, T + ': no error logged, no timer threw', clip(errs.join(' | '), 400));
    probe.stop();
}

/* ---------------- S15 (0.36.0) the drive mode row: the raw value and its name ---------------- */

async function s15() {
    const T = 'S15 the drive mode row';
    const Hud = require(path.join(SHARED, 'hud.js'));
    const w = world();
    await pastLazy(w);
    w.probe.modeName = Hud.driveModeLabel;
    const seen = [];
    [3, 'SPORT_INDIVIDUAL', 'SPORT_EXPERT', 1, 16, 99, { name: 'SPORT_INDIVIDUAL', value: 3 }, null].forEach((v) => {
        w.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: v });
        seen.push((w.row('mode') || {}).last);
    });
    const want = ['3 = SPORT INDIVIDUAL', 'SPORT_INDIVIDUAL', 'SPORT_EXPERT = SPORT PLUS', '1 = SPORT', '16 = SPORT INDIVIDUAL', '99 = ?', 'SPORT_INDIVIDUAL', 'null'];
    ok(JSON.stringify(seen) === JSON.stringify(want), T + ': with modeName: ' + want.join(' / '), JSON.stringify(seen));
    const plain = world();
    await pastLazy(plain);
    plain.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 3 });
    const a = (plain.row('mode') || {}).last;
    plain.probe.modeName = () => { throw new Error('no'); };
    plain.d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 2 });
    const b = (plain.row('mode') || {}).last;
    ok(a === '3' && b === '2 = ?' && !plain.other.some((l) => /^error/.test(l)), T + ': without modeName the raw value ("3"); a modeName that throws: "2 = ?", nothing logged as an error', JSON.stringify([a, b]));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    ok(/new SigProbe\(\{[^}]*modeName: HudApp\.driveModeLabel/.test(main.replace(/\n\s*/g, ' ')), T + ': main.js gives the probe hud.js driveModeLabel as modeName');
}

async function main() {
    const t0 = REAL_HR();
    const parts = [['S1', s1], ['S2', s2], ['S3', s3], ['S4', s4], ['S5', s5], ['S6', s6], ['S7', s7], ['S8', s8], ['S9', s9], ['S10', s10], ['S11', s11], ['S12', s12], ['S13', s13], ['S14', s14], ['I3/I6', i3i6],
        ['S15', s15]];
    for (const p of parts) {
        try { await p[1](); } catch (e) { ok(false, p[0] + ' ran to its end', e && e.stack || e); }
    }
    const d = REAL_HR(t0);
    console.log('\n' + passed + ' ok, ' + failed + ' failed (' + (d[0] + d[1] / 1e9).toFixed(1) + ' s)');
    return failed ? 1 : 0;
}
main().then((code) => process.exit(code), (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
