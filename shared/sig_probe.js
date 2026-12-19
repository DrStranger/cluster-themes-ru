'use strict';
/**
 * sig_probe.js - the signal probe (Cat Clusters 0.31.0): what the car really sends, for the owner's test drive (T3) and
 * the developer details' «Сигналы» tab. One per process, made by main.js after the trip recorder, in the same
 * synchronous pass: its fields join the engines' one subscription per interface (signal_hub.js), and its handlers
 * come last there. They are cheap: a count, a compare of a few members, now and then a JSON.stringify of a short value.
 *
 *   const probe = new SigProbe({ hub, settings, dataDir, version, log, mono?, now?, setTimeout?, setInterval?,
 *       clearTimeout?, clearInterval?, fs?, modeName? });     never throws (probe.broken when it could not be made); everything
 *                       is timed by mono (process.hrtime), now is taken for the tests' sake and not needed yet;
 *                       modeName(raw) (0.36.0, main.js: hud.js driveModeLabel): the drive mode row shows the raw value
 *                       and the name the app gives it ("3 = SPORT INDIVIDUAL")
 *   probe.start()       the timers and the lazy group (lazy_watch.js); probe.stop() (the process's exit: the trip's summary)
 *   probe.drive(ev)     hud.js _trip's DriveSpan event ('start' | 'end:off' | 'end:sleep' | 'end:idle'), from both engines
 *   probe.rows()        [{ key, label, n, last, state }]: SigProbe.ROWS in order; state 'data' | 'absent' | 'waiting' |
 *                       'skipped' | 'hung' | 'none'; last: at most 40 characters, null without a value
 *   probe.newState()    { Light, VSM }: lazy_watch.js states; probe.retry() (the breaker removed); probe.diag(): a line
 *   probe.onChange(fn)  -> its removal: a row got its first value, a lazy state changed, a minute was summed up
 *   probe.fullLoadAt()  (0.34.0) the mono ms of the last torque sample in a full-load stab (its start too), or null: the
 *                       HUD's Auto layout shows its lights and gear for 6 s after it (hud.js loadPeer, hud_auto.js)
 *
 * One pass (subscribed in the constructor): FES statusFESVehicleDynamicSwitchHMI, statusFESDriveDynamics,
 * statusFESDriveStrategy, statusFESDisplay, statusDSCSwitchHMI, statusActualValueTorque2, statusVehicleDynamicEngine,
 * statusSwitchDriveDynamicSport2; MDrive dataDisplayGearbox; VehicleInformation statusGearboxDrive, DataPowerTrain2;
 * CDS statusEngineSpeed2; CDS2 statusLongitudinalAccelerationMassCenter, statusLateralAccelerationMassCenter,
 * statusYawVelocityVehicle, statusIndicate; Vehicle2 statusCarSpeed2, statusStandstillFunctions; DisplayDataServer
 * functionalLibraryData. A field is watched only when hub.loadConfig(iface) (what the installer generated for this car:
 * fit_to_unit drops what the unit's catalog lacks) has it: else its row says «нет в машине» and 'sig start' names it.
 * Lazily (lazy_watch.js, 15 s after start() and after every watch has settled, with the breaker <data>/.sig-newwatch):
 * nav's lanes joined (Guidance, ProjectedModeGuiding: only the number of lanes is read), then de.bmw.body.Light
 * (StatusFunctionsIndicators, StatusFunctionsIndicators2, IndicatorSteeringColumn) and
 * de.bmw.chassis.VehicleStabilizationManagement (StandStillFunction), both new and _optional.
 *
 * What it works out:
 *   full load: torque statusActualValueTorque2 x 0.5 - 1023.5 Nm (4095 and up: none; below 0: 0), its % (statusVehicle-
 *     DynamicEngine displaySportEngineTorque, 0..150), boost (displayBoostPressure, kPa), rpm (CDS x 0.25), the gear
 *     (DataPowerTrain2 through kit car.js selectionOf). The full-load curve learns itself: the most torque in each 500 rpm
 *     band from 1000 to 7500 (settings engineNm while a band has fewer than 3 samples). A stab: +150 Nm within 350 ms up
 *     to 85 % of the curve at that rpm, or 95 % and more; never within 1 s of a gear change, once in 3 s at most, over
 *     once the torque falls under 70 % of its peak. A lower gear within 2.5 s: a kickdown ('a->b in ms'), else 'held'.
 *   rates: the gaps between a field's notifications while moving (3 km/h and more): p50, p90, p99, max, bursts (under
 *     10 ms), repeats (the same raw value as the last), for speed, gLong, gLat, yaw, torque, tqpct and boost; the
 *     event loop's lag (a 500 ms timer). car.js's own 'signals, last minute' line stays as it is.
 *   g self-check: every 100 ms at 10 km/h and more, least squares of gLong on dv/dt (the speed's slope over 0.5 s) and
 *     of gLat on yaw x v (yaw raw x 0.005 - 163.84 deg/s): k, off, r and, for lat, the sign of k (when |r| >= 0.5).
 *
 * The log ('sig ...' lines, the contract's appendix B): limits per field (fes 20, program 30, gearbox 12 different,
 * gear dds 30, indicators 60, standstill 40, acc 60 and twice a second at most, lanes 30, full load 50, torque curve
 * 60), the event lines 64 KB a process at most, the minute lines (rates, g check, torque curve) 800 bytes a minute.
 * A trip (hud.js DriveSpan from both engines: the second one's same event is the same trip) ends with 'sig summary'
 * lines, one per row of the tab and a few more; so does the process's exit with a trip open.
 * Values go to the log through short(): members and plain values only, strings cut, cycles, functions and buffers
 * left out. Never a position: of nav's lanes only their number; no field of the probe carries a coordinate.
 * Nothing here throws to a caller, into a timer or into a SOME/IP callback. Plain Node 8 (the car's 8.16.2).
 */
const path = require('path');

let Car = null;          // kit/runtime/car.js selectionOf, gearOf, stageOf (guarded: the gear stays unknown without)
try { Car = require('./kit/car'); } catch (e) { Car = null; }
let LazyWatch = null;
try { LazyWatch = require('./lazy_watch'); } catch (e) { LazyWatch = null; }

const IF = Object.freeze({
    FES: 'de.bmw.infotainment.drivingexcitement.FES',
    MDRIVE: 'de.bmw.infotainment.misc.MDrive',
    VI: 'de.bmw.infrastructure.VehicleInformation',
    CDS: 'de.bmw.infotainment.vehicle.CDS',
    CDS2: 'de.bmw.infotainment.vehicle.CDS2',
    V2: 'de.bmw.infotainment.vehicle.Vehicle2',
    DDS: 'de.bmw.infotainment.displaydataserver.DisplayDataServer',
    LIGHT: 'de.bmw.body.Light',
    VSM: 'de.bmw.chassis.VehicleStabilizationManagement',
    GUIDE: 'de.bmw.infotainment.navigation.guiding.Guidance',
    PMG: 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding',
});
/** [iface, instance, fields]: subscribed in the constructor (the same pass as the engines). */
const PASS = Object.freeze([
    [IF.FES, '1', ['statusFESVehicleDynamicSwitchHMI', 'statusFESDriveDynamics', 'statusFESDriveStrategy', 'statusFESDisplay', 'statusDSCSwitchHMI',
        'statusActualValueTorque2', 'statusVehicleDynamicEngine', 'statusSwitchDriveDynamicSport2']],
    [IF.MDRIVE, '1', ['dataDisplayGearbox']],
    [IF.VI, '1', ['statusGearboxDrive', 'DataPowerTrain2']],
    [IF.CDS, '1', ['statusEngineSpeed2']],
    [IF.CDS2, '1', ['statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter', 'statusYawVelocityVehicle', 'statusIndicate']],
    [IF.V2, '1', ['statusCarSpeed2', 'statusStandstillFunctions']],
    [IF.DDS, '1', ['functionalLibraryData']],
].map((x) => Object.freeze([x[0], x[1], Object.freeze(x[2])])));
/** The new interfaces, lazily (lazy_watch.js list) and the watches of nav.js joined (lazy_watch.js joins). */
const NEW = Object.freeze([
    Object.freeze({ name: 'Light', iface: IF.LIGHT, inst: '1', fields: Object.freeze(['StatusFunctionsIndicators', 'StatusFunctionsIndicators2', 'IndicatorSteeringColumn']) }),
    Object.freeze({ name: 'VSM', iface: IF.VSM, inst: '1', fields: Object.freeze(['StandStillFunction']) }),
]);
const JOINS = Object.freeze([
    Object.freeze({ name: 'bmw', iface: IF.GUIDE, inst: 'Main_Instance', fields: Object.freeze(['currentLaneGuiding']) }),
    Object.freeze({ name: 'phone', iface: IF.PMG, inst: 'Main_Instance', fields: Object.freeze(['currentLaneGuiding']) }),
]);
/** The tab's rows, in order: key, the English label (the page has its own words), the field that feeds it. */
const ROWS = Object.freeze([
    ['mode', 'Drive mode (FES HMI)', IF.FES, 'statusFESVehicleDynamicSwitchHMI'],
    ['fesDyn', 'FES drive dynamics', IF.FES, 'statusFESDriveDynamics'],
    ['fesStrat', 'FES drive strategy', IF.FES, 'statusFESDriveStrategy'],
    ['fesDisp', 'FES display', IF.FES, 'statusFESDisplay'],
    ['dsc', 'DSC button', IF.FES, 'statusDSCSwitchHMI'],
    ['program', 'Gear program', IF.MDRIVE, 'dataDisplayGearbox'],
    ['gearbox', 'Gearbox status', IF.VI, 'statusGearboxDrive'],
    ['ddsGear', 'Gear on BMW\'s HUD', IF.DDS, 'functionalLibraryData'],
    ['ind', 'Indicators (lamps)', IF.LIGHT, 'StatusFunctionsIndicators'],
    ['ind2', 'Indicators 2', IF.LIGHT, 'StatusFunctionsIndicators2'],
    ['stalk', 'Indicator stalk', IF.LIGHT, 'IndicatorSteeringColumn'],
    ['cds2Ind', 'Indicators (CDS2)', IF.CDS2, 'statusIndicate'],
    ['autoHold', 'Auto Hold', IF.VSM, 'StandStillFunction'],
    ['epb', 'Parking brake (Vehicle2)', IF.V2, 'statusStandstillFunctions'],
    ['acc', 'Cruise / ACC', IF.DDS, 'functionalLibraryData'],
    ['fullLoad', 'Full load', IF.FES, 'statusActualValueTorque2'],
    ['speed', 'Speed rate', IF.V2, 'statusCarSpeed2'],
    ['gLong', 'Longitudinal g', IF.CDS2, 'statusLongitudinalAccelerationMassCenter'],
    ['gLat', 'Lateral g', IF.CDS2, 'statusLateralAccelerationMassCenter'],
    ['yaw', 'Yaw rate', IF.CDS2, 'statusYawVelocityVehicle'],
    ['torque', 'Torque rate', IF.FES, 'statusActualValueTorque2'],
    ['lanes', 'Lanes', null, null],
    ['newIf', 'New interfaces', null, null],
].map((r) => Object.freeze({ key: r[0], label: r[1], iface: r[2], field: r[3] })));
const ROW_KEYS = ROWS.map((r) => r.key);

// the log's limits (appendix B)
const LIMIT = Object.freeze({ fes: 20, program: 30, gearbox: 12, gearDds: 30, indicators: 60, standstill: 40, acc: 60, lanes: 30, fullload: 50, curve: 60 });
const EVENT_BYTES = 65536, MINUTE_BYTES = 800, ACC_GAP_MS = 500;
// rates and the g check
const RATE_KEYS = Object.freeze(['speed', 'gLong', 'gLat', 'yaw', 'torque', 'tqpct', 'boost']);
const MOVING_KMH = 3, BURST_MS = 10, GAPS_MAX = 6000, LAG_MS = 500;
const G = 9.80665, G_KMH = 10, G_EVERY_MS = 100, G_SLOPE_MS = 500, G_FRESH_MS = 500, G_MIN_N = 100;
// full load (the contract's 1.2; our own code)
const FL = Object.freeze({ RISE_NM: 150, RISE_MS: 350, CURVE_SHARE: 0.85, PCT: 95, GEAR_GUARD_MS: 1000, EVERY_MS: 3000, END_SHARE: 0.7,
    KICK_MS: 2500, BAND_RPM: 500, RPM_FROM: 1000, RPM_TO: 7500, BAND_MIN_N: 3, NM_DEFAULT: 450 });
const BANDS = (FL.RPM_TO - FL.RPM_FROM) / FL.BAND_RPM;
// MDrive dataDisplayGearbox.displayProgramGearbox (as hud.js reads it)
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const isObj = (v) => !!v && typeof v === 'object';
const shortIf = (iface) => String(iface).split('.').pop();
const member = (v, k) => (isObj(v) ? v[k] : undefined);
const hrMono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
const r0 = (v) => (isNum(v) ? String(Math.round(v)) : '-');
const r2 = (v) => (isNum(v) ? String(Math.round(v * 100) / 100) : '-');
const r3 = (v) => (isNum(v) ? String(Math.round(v * 1000) / 1000) : '-');
const hz1 = (v) => (isNum(v) ? String(Math.round(v * 10) / 10) : '-');

/**
 * A value for the log: members and plain values only (own enumerable members), strings cut to 32 characters, cycles
 * marked "~", functions, symbols and buffers left out, at most max characters (stops walking there). Never throws.
 */
function short(v, max) {
    const lim = isNum(max) && max > 0 ? max : 160;
    let out = '';
    const seen = [];
    const isBuf = (x) => (typeof Buffer !== 'undefined' && Buffer.isBuffer(x)) || (typeof ArrayBuffer !== 'undefined' && (x instanceof ArrayBuffer || ArrayBuffer.isView(x)));
    const skip = (x) => typeof x === 'function' || typeof x === 'symbol' || (isObj(x) && isBuf(x));
    const walk = (x, depth) => {
        if (out.length >= lim) return;
        if (x === null || x === undefined) { out += 'null'; return; }
        const t = typeof x;
        if (t === 'number') { out += isFinite(x) ? String(x) : 'null'; return; }
        if (t === 'boolean') { out += String(x); return; }
        if (t === 'string') { out += JSON.stringify(x.length > 32 ? x.slice(0, 32) : x); return; }
        if (t !== 'object') { out += 'null'; return; }
        if (seen.indexOf(x) >= 0) { out += '"~"'; return; }
        if (depth > 5) { out += '"..."'; return; }
        seen.push(x);
        if (Array.isArray(x)) {
            out += '[';
            let first = true;
            for (let i = 0; i < x.length && i < 24 && out.length < lim; i++) {
                if (skip(x[i])) continue;
                if (!first) out += ',';
                first = false;
                walk(x[i], depth + 1);
            }
            out += ']';
        } else {
            out += '{';
            let first = true;
            let keys = [];
            try { keys = Object.keys(x); } catch (e) { keys = []; }
            for (let i = 0; i < keys.length && out.length < lim; i++) {
                let y;
                try { y = x[keys[i]]; } catch (e) { continue; }
                if (skip(y)) continue;
                if (!first) out += ',';
                first = false;
                out += JSON.stringify(keys[i]) + ':';
                walk(y, depth + 1);
            }
            out += '}';
        }
        seen.pop();
    };
    try {
        if (skip(v)) return '';
        walk(v, 0);
    } catch (e) { /* what was made so far */ }
    return out.length > lim ? out.slice(0, lim) : out;
}

/** A scalar of a member as the binding hands it: a number, a name, { name } / { value }; else short() of it. */
function sc(x) {
    if (x === undefined) return '-';
    if (x === null) return 'null';
    if (typeof x === 'number' || typeof x === 'boolean') return String(x);
    if (typeof x === 'string') return x.length > 32 ? x.slice(0, 32) : x;
    if (isObj(x) && (typeof x.name === 'string' || isNum(x.name))) return String(x.name).slice(0, 32);
    if (isObj(x) && (typeof x.value === 'string' || isNum(x.value))) return String(x.value).slice(0, 32);
    return short(x, 40);
}

/** Member names (and one level below), never a value: the first notification of each field. */
function shapeOf(v) {
    if (!isObj(v)) return '(' + (v === null ? 'null' : typeof v) + ')';
    let keys = [];
    try { keys = Object.keys(v); } catch (e) { keys = []; }
    const out = keys.map((k) => {
        let y;
        try { y = v[k]; } catch (e) { return k; }
        if (Array.isArray(y)) return k + '[' + y.length + ']';
        if (isObj(y)) { let s = []; try { s = Object.keys(y).slice(0, 12); } catch (e) { s = []; } return k + '{' + s.join(' ') + '}'; }
        return k;
    }).join(' ');
    return out.length > 300 ? out.slice(0, 300) : out;
}

/** Nearest rank of a sorted list (q: 0..1). */
function pct(sorted, q) {
    if (!sorted.length) return null;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

/** Least squares of y on x: { k, off, r, n } (k, off, r null without spread). */
function fit(s) {
    const n = s.n;
    if (!n) return { k: null, off: null, r: null, n: 0 };
    const dx = n * s.xx - s.x * s.x, dy = n * s.yy - s.y * s.y, dxy = n * s.xy - s.x * s.y;
    const k = dx > 0 ? dxy / dx : null;
    const off = k === null ? null : (s.y - k * s.x) / n;
    const r = dx > 0 && dy > 0 ? dxy / Math.sqrt(dx * dy) : null;
    return { k, off, r, n };
}
const sums = () => ({ n: 0, x: 0, y: 0, xx: 0, yy: 0, xy: 0 });
const addSum = (s, x, y) => { s.n++; s.x += x; s.y += y; s.xx += x * x; s.yy += y * y; s.xy += x * y; };
const signOf = (f) => (f.k === null || f.r === null || Math.abs(f.r) < 0.5 ? '?' : f.k > 0 ? '+' : '-');

/** The gearbox program letter from statusGearboxDrive (its selector-like members), D when none says S or M. */
function progOf(o) {
    if (!isObj(o)) return '?';
    for (const k of Object.keys(o)) {
        if (k === 'statusActualGearDrive' || /StageDrive/.test(k) || !/program|sport|manual|tip/i.test(k)) continue;
        const x = String(sc(o[k])).toUpperCase();
        if (/NOT|INACTIVE|INVALID|UNKNOWN|OFF|NO_/.test(x)) continue;
        if (o[k] === true || o[k] === 1) { if (/manual|tip/i.test(k)) return 'M'; if (/sport/i.test(k)) return 'S'; continue; }
        if (/MANU|TIPP|^M$/.test(x)) return 'M';
        if (/SPORT|^S$/.test(x)) return 'S';
    }
    return 'D';
}
const enumNum = (x) => (isObj(x) ? (isNum(x.value) ? x.value : x.name) : x);

class SigProbe {
    constructor(opts) {
        this.broken = false;
        this.stopped = false;
        this.started = false;
        try { this._init(opts); } catch (e) {
            this.broken = true;
            this._say('warn', 'sig probe did not start: ' + String(e && e.stack || e).slice(0, 300));
        }
    }

    _init(opts) {
        const o = isObj(opts) ? opts : {};
        this.hub = o.hub || null;
        this.settings = o.settings || null;
        this.log = o.log || QUIET;
        this.version = String(o.version || '');
        this.modeName = typeof o.modeName === 'function' ? o.modeName : null;   // 0.36.0: the drive mode row's name
        this.dataDir = typeof o.dataDir === 'string' ? o.dataDir : null;
        this.fs = o.fs || require('fs');
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.setInterval = typeof o.setInterval === 'function' ? o.setInterval : setInterval;
        this.clearInterval = typeof o.clearInterval === 'function' ? o.clearInterval : clearInterval;
        this.listeners = [];
        this.timers = [];
        // the log's budgets
        this.evBytes = 0; this.evFull = false; this.lim = {};
        this.minBytes = 0;
        // the rows: n since the process started, the last value as shown (null: none), the trip's start counts
        this.n = {}; this.last = {}; this.tripN0 = {};
        ROW_KEYS.forEach((k) => { this.n[k] = 0; this.last[k] = null; this.tripN0[k] = 0; });
        this.absent = {};                  // 'iface|field' the unit's config lacks
        this.shaped = {};
        this.trip = false;                 // a drive is open (hud.js DriveSpan, either engine)
        // the car's values the probe keeps
        this.v = null; this.vAt = -Infinity; this.moved = false;
        this.speedHist = [];               // [mono ms, km/h] of the last ~1.5 s
        this.rpm = null; this.gear = null; this.gearAt = -Infinity;
        this.tq = null; this.tqPct = null; this.boost = null;
        this.gLong = null; this.gLongAt = -Infinity; this.gLat = null; this.gLatAt = -Infinity; this.yaw = null; this.yawAt = -Infinity;
        // rates: per key the last notification, the minute's gaps, the trip's totals
        this.rate = {};
        RATE_KEYS.forEach((k) => { this.rate[k] = { at: null, raw: undefined, gaps: [], bursts: 0, repeats: 0, trip: this._tripRate() }; });
        this.lags = []; this.lagAt = null; this.lagTrip = { max: 0 };
        this.lastRates = {};               // key -> { hz, p99, bursts% } of the last minute with data
        // the g check
        this.gMin = { long: sums(), lat: sums() }; this.gTrip = { long: sums(), lat: sums() }; this.gLast = null;
        // full load
        this.bands = []; for (let i = 0; i < BANDS; i++) this.bands.push({ n: 0, max: 0 });
        this.curveDirty = false;
        this.tqHist = [];                  // [mono ms, Nm] of the last RISE_MS
        this.stab = null;                  // { at, a, rpm, v, peak, peakPct, peakBoost, active, timer }
        this.stabAt = -Infinity;
        this.loadAt = null;                // 0.34.0: the monotonic ms of the last full-load sample (fullLoadAt, the HUD's Auto)
        this.fl = { n: 0, kick: 0, held: 0 }; this.flTrip = { n: 0, kick: 0, held: 0 };
        // the compared members
        this.fes = {}; this.prog = undefined; this.gbSeen = []; this.ddsGear = undefined;
        this.ind = { lamp: '-', lamp2: '-', stalk: '-', cds2: '-' }; this.indLine = null;
        this.still = { autoH: '-', epb: '-', led: '-', v2: '-' }; this.stillLine = null;
        this.acc = { cur: null, logged: null, at: -Infinity, timer: null };
        this.lanes = { n: null };
        // the lazy group
        this.lazy = null;
        // the one pass: subscribed now, in the engines' pass
        const watched = [], absent = [];
        let ifaces = 0;
        PASS.forEach((w) => {
            const have = this._configFields(w[0]);
            const handlers = {};
            w[2].forEach((f) => {
                if (have && have(f)) { handlers[f] = this._handler(w[0], f); watched.push(f); } else { this.absent[w[0] + '|' + f] = true; absent.push(shortIf(w[0]) + '.' + f); }
            });
            if (!Object.keys(handlers).length) return;
            ifaces++;
            try {
                Promise.resolve(this.hub.watch(w[0], w[1], handlers, this.log)).then((res) => {
                    if (isObj(res) && res.error) this._event('sig watch ' + shortIf(w[0]) + ' error: ' + String(res.error).slice(0, 120));
                }, (e) => this._event('sig watch ' + shortIf(w[0]) + ' error: ' + String(e && e.message || e).slice(0, 120))).catch(() => {});
            } catch (e) {
                this._event('sig watch ' + shortIf(w[0]) + ' error: ' + String(e && e.message || e).slice(0, 120));
            }
        });
        this._event('sig start: ' + watched.length + ' fields on ' + ifaces + ' interfaces watched; not on this unit: ' + (absent.length ? absent.join(', ') : 'none'));
        // the lazy group, made now, started by start()
        if (LazyWatch) {
            const list = NEW.map((x) => ({ name: x.name, iface: x.iface, inst: x.inst, handlers: this._handlers(x.iface, x.fields) }));
            const joins = JOINS.map((j) => ({ name: j.name, iface: j.iface, inst: j.inst, handlers: this._handlers(j.iface, j.fields, j.name) }));
            this.lazy = new LazyWatch({
                hub: this.hub, joins, list, version: this.version, log: this.log, mono: this.mono, fs: this.fs,
                breaker: this.dataDir ? path.join(this.dataDir, '.sig-newwatch') : null,
                setTimeout: this.setTimeout, clearTimeout: this.clearTimeout, minDelayMs: 15000, watchdogMs: 30000,
                onChange: (name, state, why) => {
                    this._event('sig new ' + name + ' ' + state + (why ? ': ' + why : ''));
                    this._changed();
                },
            });
        }
    }

    /* ---------------- the API ---------------- */

    /** The timers (minute, lag, the g samples) and the lazy group. Once. */
    start() {
        if (this.broken || this.started || this.stopped) return;
        this.started = true;
        try {
            this._every(60000, () => this._minute());
            this.lagAt = this.mono();
            this._every(LAG_MS, () => this._lag());
            this._every(G_EVERY_MS, () => this._gSample());
            if (this.lazy) this.lazy.start();
        } catch (e) { this._err('start', e); }
    }

    /** hud.js _trip's DriveSpan event, from either engine: one trip open at a time. */
    drive(ev) {
        try {
            if (this.broken || this.stopped) return;
            const e = String(ev || '');
            if (e === 'start') {
                if (this.trip) return;            // the other engine's start of the same drive
                this.trip = true;
                ROW_KEYS.forEach((k) => { this.tripN0[k] = this.n[k]; });
                RATE_KEYS.forEach((k) => { this.rate[k].trip = this._tripRate(); });
                this.lagTrip = { max: 0 };
                this.gTrip = { long: sums(), lat: sums() };
                this.flTrip = { n: 0, kick: 0, held: 0 };
            } else if (/^end(:|$)/.test(e)) {
                if (!this.trip) return;           // the other engine's end of it
                this.trip = false;
                this._summary(e.slice(4) || 'end');
            }
        } catch (x) { this._err('drive', x); }
    }

    /** The process's exit: a trip still open gets its summary; the timers go. Twice is once. */
    stop() {
        if (this.stopped) return;
        this.stopped = true;
        try {
            if (this.trip) { this.trip = false; this._summary('exit'); }
        } catch (e) { this._err('stop', e); }
        this.timers.forEach((t) => { try { if (t.every) this.clearInterval(t.h); else this.clearTimeout(t.h); } catch (e) { /* gone */ } });
        this.timers = [];
        if (this.acc.timer) { try { this.clearTimeout(this.acc.timer); } catch (e) { /* gone */ } this.acc.timer = null; }
        if (this.stab && this.stab.timer) { try { this.clearTimeout(this.stab.timer); } catch (e) { /* gone */ } this.stab.timer = null; }
        if (this.lazy) { try { this.lazy.stop(); } catch (e) { /* gone */ } }
    }

    /** The tab's rows (see the top). */
    rows() {
        const ns = this.newState();
        return ROWS.map((r) => {
            let last = this.last[r.key];
            if (r.key === 'newIf') last = 'Light ' + ns.Light + ' · VSM ' + ns.VSM;
            const state = last !== null && last !== '' ? 'data' : this._rowState(r, ns);
            return { key: r.key, label: r.label, n: this.n[r.key], last: last === null ? null : String(last).slice(0, 40), state };
        });
    }

    /** { Light, VSM }: their lazy_watch.js states ('off' before start(); 'absent' without a lazy group). */
    newState() {
        const out = {};
        NEW.forEach((x) => { out[x.name] = this.lazy ? this.lazy.state(x.name) || 'off' : 'absent'; });
        return out;
    }

    /** «Проверить снова»: the breaker removed (the next start tries Light and VSM again). */
    retry() {
        let done = false;
        try { done = !!(this.lazy && this.lazy.retry()); } catch (e) { this._err('retry', e); }
        this._event('sig new retry: Light and VSM are tried again at the next start' + (done ? '' : ' (the breaker was not removed)'));
        this._changed();
        return done;
    }

    /** The retry was asked for in this run. */
    retried() { return !!(this.lazy && this.lazy.retried); }

    /** The monotonic ms of the last torque sample in a full-load stab (its start too), or null: the HUD's Auto layout (hud_auto.js). */
    fullLoadAt() { return isNum(this.loadAt) ? this.loadAt : null; }

    /** The developer details' line (Latin). */
    diag() {
        const rows = this.rows(), ns = this.newState();
        const seen = rows.filter((r) => r.n > 0).length;
        return 'Signals: ' + seen + ' of ' + rows.length + ' seen · Light ' + ns.Light + ' · VSM ' + ns.VSM;
    }

    /** fn() when the tab should be drawn again; -> its removal. */
    onChange(fn) {
        if (typeof fn !== 'function') return () => {};
        this.listeners.push(fn);
        return () => { this.listeners = this.listeners.filter((x) => x !== fn); };
    }

    /* ---------------- the handlers ---------------- */

    /** The fields of iface this unit has (hub.loadConfig), as a test; null: no config at all (nothing watched). */
    _configFields(iface) {
        let cfg = null;
        try { cfg = this.hub && typeof this.hub.loadConfig === 'function' ? this.hub.loadConfig(iface) : null; } catch (e) { cfg = null; }
        const f = isObj(cfg) ? cfg.fields : null;
        if (!isObj(f)) return null;
        if (Array.isArray(f)) return (n) => f.some((e) => e === n || (isObj(e) && e.name === n));
        return (n) => Object.prototype.hasOwnProperty.call(f, n);
    }

    _handlers(iface, fields, src) {
        const h = {};
        fields.forEach((f) => { h[f] = this._handler(iface, f, src); });
        return h;
    }

    /** One field's handler: never throws (the hub logs a throw once; this one keeps none). */
    _handler(iface, field, src) {
        const key = iface + '|' + field;
        const fn = this._decoder(iface, field, src);
        return (v) => {
            if (this.stopped || this.broken) return;
            try {
                if (!this.shaped[key]) {
                    this.shaped[key] = true;
                    this._event('sig shape ' + shortIf(iface) + '.' + field + ': ' + shapeOf(v));
                }
                fn(v, this.mono());
            } catch (e) { this._err(shortIf(iface) + '.' + field, e); }
        };
    }

    _decoder(iface, field, src) {
        const F = {
            [IF.FES + '|statusFESVehicleDynamicSwitchHMI']: (v) => {
                this._count('mode');
                const raw = member(v, 'actualValueModeDrivingExperience');
                this._fesLog(field, v, 'mode', raw);
                this._setLast('mode', this._modeRow(raw));
            },
            [IF.FES + '|statusFESDriveDynamics']: (v) => { this._count('fesDyn'); this._fesLog(field, v, 'fesDyn'); },
            [IF.FES + '|statusFESDriveStrategy']: (v) => { this._count('fesStrat'); this._fesLog(field, v, 'fesStrat'); },
            [IF.FES + '|statusFESDisplay']: (v) => { this._count('fesDisp'); this._fesLog(field, v, 'fesDisp'); },
            [IF.FES + '|statusDSCSwitchHMI']: (v) => { this._count('dsc'); this._fesLog(field, v, 'dsc'); },
            [IF.FES + '|statusActualValueTorque2']: (v, t) => {
                this._count('torque');
                const raw = member(v, 'actualValueTorqueCrankshaft');
                this._rate('torque', raw, t);
                this.tq = isNum(raw) && raw < 4095 ? Math.max(0, raw * 0.5 - 1023.5) : null;
                this._torque(t);
            },
            [IF.FES + '|statusVehicleDynamicEngine']: (v, t) => {
                const raw = member(v, 'displaySportEngineTorque');
                this._rate('tqpct', raw, t);
                this.tqPct = isNum(raw) && raw >= 0 && raw <= 150 ? raw : null;
                this._fullLoad(t);
            },
            [IF.FES + '|statusSwitchDriveDynamicSport2']: (v, t) => {
                const raw = member(v, 'displayBoostPressure');
                this._rate('boost', raw, t);
                this.boost = isNum(raw) && raw !== 255 ? raw : null;
                if (this.stab && this.stab.active && isNum(this.boost) && (this.stab.peakBoost === null || this.boost > this.stab.peakBoost)) this.stab.peakBoost = this.boost;
            },
            [IF.MDRIVE + '|dataDisplayGearbox']: (v) => {
                this._count('program');
                const raw = enumNum(member(v, 'displayProgramGearbox'));
                const k = sc(raw);
                if (k === this.prog) return;
                this.prog = k;
                const letter = PROGRAMS[raw] || (raw === 0 || /^D/i.test(String(raw)) ? 'D' : '?');
                this._setLast('program', letter + ' (' + k + ')');
                if (this._limit('program', LIMIT.program)) this._event('sig program: ' + k + ' -> ' + letter);
            },
            [IF.VI + '|statusGearboxDrive']: (v) => {
                this._count('gearbox');
                const j = short(v, 160);
                const stage = Car && Car.stageOf ? Car.stageOf(enumNum(member(v, 'statusActualStageDrive'))) : undefined;
                const gear = Car && Car.gearOf ? Car.gearOf(enumNum(member(v, 'statusActualGearDrive'))) : undefined;
                this._setLast('gearbox', (stage || '?') + '/' + (isNum(gear) ? gear : '?') + '/' + progOf(v));
                if (this.gbSeen.indexOf(j) >= 0) return;
                if (this.gbSeen.length < LIMIT.gearbox) { this.gbSeen.push(j); this._event('sig gearbox: ' + j); }
            },
            [IF.VI + '|DataPowerTrain2']: (v, t) => {
                const sel = Car && Car.selectionOf ? Car.selectionOf(enumNum(member(v, 'statusGearSelectionDrive'))) : undefined;
                const g = sel && isNum(sel.gear) ? sel.gear : null;
                if (g === this.gear) return;
                if (isNum(g) && isNum(this.gear)) this.gearAt = t;
                const was = this.gear;
                this.gear = g;
                if (isNum(g) && isNum(was)) this._gearChange(was, g, t);
            },
            [IF.CDS + '|statusEngineSpeed2']: (v) => {
                const raw = member(v, 'actualValueRPMEngineCrankshaft');
                this.rpm = isNum(raw) && raw !== 65535 ? raw * 0.25 : null;
            },
            [IF.CDS2 + '|statusLongitudinalAccelerationMassCenter']: (v, t) => {
                this._count('gLong');
                const raw = member(v, 'longitudinalAccelerationCentreOfGravity');
                this._rate('gLong', raw, t);
                this.gLong = isNum(raw) && raw !== 65535 ? (raw * 0.002 - 65) / G : null; this.gLongAt = t;
            },
            [IF.CDS2 + '|statusLateralAccelerationMassCenter']: (v, t) => {
                this._count('gLat');
                const raw = member(v, 'lateralAccelerationCentreOfGravity');
                this._rate('gLat', raw, t);
                this.gLat = isNum(raw) && raw !== 65535 ? (raw * 0.002 - 65) / G : null; this.gLatAt = t;
            },
            [IF.CDS2 + '|statusYawVelocityVehicle']: (v, t) => {
                this._count('yaw');
                const raw = member(v, 'yawVelocityVehicle');
                this._rate('yaw', raw, t);
                this.yaw = isNum(raw) && raw !== 65535 ? raw * 0.005 - 163.84 : null; this.yawAt = t;
            },
            [IF.CDS2 + '|statusIndicate']: (v) => { this._count('cds2Ind'); const j = short(v, 60); this._setLast('cds2Ind', j); this._indicators('cds2', j); },
            [IF.V2 + '|statusCarSpeed2']: (v, t) => {
                this._count('speed');
                const raw = member(v, 'speedVehicleCentreOfGravity');
                this._rate('speed', raw, t);
                const kmh = isNum(raw) && raw !== 65535 ? raw / 64 : null;
                this.v = kmh; this.vAt = t;
                if (kmh === null) { this.speedHist.length = 0; return; }
                if (kmh >= MOVING_KMH) this.moved = true;
                const h = this.speedHist;
                h.push([t, kmh]);
                while (h.length > 2 && t - h[0][0] > 1500) h.shift();
            },
            [IF.V2 + '|statusStandstillFunctions']: (v) => { this._count('epb'); const j = short(v, 60); this._setLast('epb', j); this._standstill({ v2: j }); },
            [IF.DDS + '|functionalLibraryData']: (v, t) => this._dds(v, t),
            [IF.LIGHT + '|StatusFunctionsIndicators']: (v) => {
                this._count('ind'); this._count('newIf');
                const s = sc(member(v, 'controlIndicateDirection')) + '/' + sc(member(v, 'activeFunctionIndicateDirection'));
                this._setLast('ind', s);
                this._indicators('lamp', s);
            },
            [IF.LIGHT + '|StatusFunctionsIndicators2']: (v) => { this._count('ind2'); this._count('newIf'); const j = short(v, 60); this._setLast('ind2', j); this._indicators('lamp2', j); },
            [IF.LIGHT + '|IndicatorSteeringColumn']: (v) => {
                this._count('stalk'); this._count('newIf');
                const s = isObj(v) && v.operationColumnStalks !== undefined ? sc(v.operationColumnStalks) : short(v, 40);
                this._setLast('stalk', s);
                this._indicators('stalk', s);
            },
            [IF.VSM + '|StandStillFunction']: (v) => {
                this._count('autoHold'); this._count('newIf');
                const s = { autoH: sc(member(v, 'statusAutoH')), epb: sc(member(v, 'statusParkingBrake')), led: sc(member(v, 'dummy1')) };
                this._setLast('autoHold', s.autoH + '/' + s.epb + '/' + s.led);
                this._standstill(s);
            },
            [IF.GUIDE + '|currentLaneGuiding']: (v) => this._lanes(v, src || 'bmw'),
            [IF.PMG + '|currentLaneGuiding']: (v) => this._lanes(v, src || 'phone'),
        };
        return F[iface + '|' + field] || (() => {});
    }

    _count(key) {
        if (this.n[key]++ === 0) this._changed();
    }

    _setLast(key, s) { this.last[key] = s; }

    /** 0.36.0: the drive mode row: the raw value, and " = <name>" (modeName) when the name says more than the raw
     *  value with its underscores as spaces ("3 = SPORT INDIVIDUAL", "SPORT_EXPERT = SPORT PLUS", "SPORT_INDIVIDUAL");
     *  " = ?" for a value the app does not know. Never throws. */
    _modeRow(raw) {
        const r = sc(raw);
        if (!this.modeName || raw === undefined || raw === null) return r;
        let name = null;
        try { name = this.modeName(isObj(raw) ? enumNum(raw) : raw); } catch (e) { name = null; }
        if (!name) return r + ' = ?';
        return String(r).replace(/_/g, ' ').toUpperCase() === name ? r : r + ' = ' + name;
    }

    /** 'sig fes <field>: <json>' on a change, the first 20 per field; the row's last value. */
    _fesLog(field, v, row, raw) {
        const j = short(v, 160);
        this._setLast(row, raw !== undefined ? sc(raw) : short(v, 40));
        if (this.fes[field] === j) return;
        this.fes[field] = j;
        if (this._limit('fes:' + field, LIMIT.fes)) this._event('sig fes ' + field + ': ' + j);
    }

    _indicators(part, s) {
        this.ind[part] = s;
        const line = 'sig indicators lamp=' + this.ind.lamp + ' lamp2=' + this.ind.lamp2 + ' stalk=' + this.ind.stalk + ' cds2=' + this.ind.cds2;
        if (line === this.indLine) return;
        this.indLine = line;
        if (this._limit('indicators', LIMIT.indicators)) this._event(line);
    }

    _standstill(part) {
        Object.keys(part).forEach((k) => { this.still[k] = part[k]; });
        const line = 'sig standstill autoH=' + this.still.autoH + ' epb=' + this.still.epb + ' led=' + this.still.led + ' v2=' + this.still.v2;
        if (line === this.stillLine) return;
        this.stillLine = line;
        if (this._limit('standstill', LIMIT.standstill)) this._event(line);
    }

    /** DisplayDataServer: BMW's HUD gear and the cruise / ACC members, compared one by one (the struct comes often). */
    _dds(v, t) {
        this._count('ddsGear'); this._count('acc');
        if (!isObj(v)) return;
        const g = sc(v.currentGear);
        if (g !== this.ddsGear) {
            this.ddsGear = g;
            this._setLast('ddsGear', g);
            if (this._limit('gearDds', LIMIT.gearDds)) this._event('sig gear dds: ' + g);
        }
        const a = isObj(v.activeCruiseControl) ? v.activeCruiseControl : {};
        const sym = sc(v.ldmSym), set = sc(v.cruiseCtrlSpeedHUD);
        const cur = 'sym=' + sym + ' color=' + sc(v.ldmSymColor) + ' car=' + sc(a.symbolACC) + ' bars=' + sc(a.accBarsHUD) + '/' + sc(a.barsColorACC) +
            ' set=' + set + ' lim=' + sc(v.statusLimiter);
        if (cur === this.acc.cur) return;
        this.acc.cur = cur;
        this._setLast('acc', 'sym ' + sym + ' · set ' + (set === '65535' ? '-' : set));
        this._accLog(t);
    }

    /** The ACC line: on a change of its members, twice a second at most (a change in between: written when allowed). */
    _accLog(t) {
        if (this.acc.cur === this.acc.logged || (this.lim.acc || 0) >= LIMIT.acc) return;
        const wait = this.acc.at + ACC_GAP_MS - t;
        if (wait > 0) {
            if (!this.acc.timer) {
                this.acc.timer = this.setTimeout(() => { this.acc.timer = null; try { this._accLog(this.mono()); } catch (e) { this._err('acc', e); } }, wait);
                if (this.acc.timer && typeof this.acc.timer.unref === 'function') this.acc.timer.unref();
            }
            return;
        }
        this.acc.at = t;
        this.acc.logged = this.acc.cur;
        if (this._limit('acc', LIMIT.acc)) this._event('sig acc ' + this.acc.cur);
    }

    /** nav's lanes: only how many there are (never anything else of the struct). */
    _lanes(v, src) {
        this._count('lanes');
        const rows = isObj(v) && Array.isArray(v.rows) ? v.rows : null;
        const row = rows && isObj(rows[0]) ? rows[0] : null;
        const n = row && Array.isArray(row.lanes) ? row.lanes.length : 0;
        if (n === this.lanes.n && src === this.lanes.src) return;
        const changed = n !== this.lanes.n;
        this.lanes.n = n; this.lanes.src = src;
        this._setLast('lanes', n + ' (' + src + ')');
        if (changed && this._limit('lanes', LIMIT.lanes)) this._event('sig lanes n=' + n + ' src=' + src);
    }

    /* ---------------- rates ---------------- */

    _tripRate() { return { n: 0, sum: 0, max: 0, bursts: 0, repeats: 0, p99: 0 }; }

    /** A notification of a rate key at t: its gap counted while moving, a burst, a repeat. */
    _rate(key, raw, t) {
        const r = this.rate[key];
        const moving = isNum(this.v) && this.v >= MOVING_KMH;
        if (r.at !== null && moving) {
            const gap = t - r.at;
            if (r.gaps.length < GAPS_MAX) r.gaps.push(gap);
            const tr = r.trip;
            tr.n++; tr.sum += gap; if (gap > tr.max) tr.max = gap;
            if (gap < BURST_MS) { r.bursts++; tr.bursts++; }
            if (raw === r.raw) { r.repeats++; tr.repeats++; }
        }
        r.at = t;
        r.raw = raw;
    }

    _lag() {
        const t = this.mono();
        if (this.lagAt !== null) {
            const lag = Math.max(0, t - this.lagAt - LAG_MS);
            if (this.lags.length < 1000) this.lags.push(lag);
            if (lag > this.lagTrip.max) this.lagTrip.max = lag;
        }
        this.lagAt = t;
    }

    /** One key's minute: { n, hz, p50, p90, p99, max, bursts, repeats } or null without gaps. */
    _rateOf(key) {
        const r = this.rate[key];
        if (!r.gaps.length) return null;
        const g = r.gaps.slice().sort((a, b) => a - b);
        const sum = g.reduce((a, b) => a + b, 0);
        return { n: g.length, hz: sum > 0 ? g.length / (sum / 1000) : null, p50: pct(g, 0.5), p90: pct(g, 0.9), p99: pct(g, 0.99), max: g[g.length - 1], bursts: r.bursts, repeats: r.repeats };
    }

    /* ---------------- the g check ---------------- */

    /** Every 100 ms: nothing under 10 km/h; else one sample of each fit whose values are fresh. */
    _gSample() {
        if (!(isNum(this.v) && this.v >= G_KMH)) return;
        const t = this.mono();
        if (t - this.vAt > G_FRESH_MS) return;
        const h = this.speedHist;
        if (h.length >= 2 && isNum(this.gLong) && t - this.gLongAt <= G_FRESH_MS) {
            const last = h[h.length - 1];
            let i = h.length - 2;
            while (i > 0 && last[0] - h[i][0] < G_SLOPE_MS) i--;
            const dt = last[0] - h[i][0];
            if (dt >= G_SLOPE_MS * 0.8 && dt <= G_SLOPE_MS * 2) {
                const x = (last[1] - h[i][1]) / (dt / 1000) / 3.6 / G;
                addSum(this.gMin.long, x, this.gLong);
                addSum(this.gTrip.long, x, this.gLong);
            }
        }
        if (isNum(this.yaw) && t - this.yawAt <= G_FRESH_MS && isNum(this.gLat) && t - this.gLatAt <= G_FRESH_MS) {
            const x = (this.yaw * Math.PI / 180) * (this.v / 3.6) / G;
            addSum(this.gMin.lat, x, this.gLat);
            addSum(this.gTrip.lat, x, this.gLat);
        }
    }

    _gText(long, lat) {
        return 'long k=' + r3(long.k) + ' off=' + r3(long.off) + 'g r=' + r3(long.r) + ' n=' + long.n + '; lat k=' + r3(lat.k) + ' r=' + r3(lat.r) +
            ' sign=' + signOf(lat) + ' n=' + lat.n;
    }

    /* ---------------- full load ---------------- */

    /** A torque sample: the curve learnt, the stab looked for. */
    _torque(t) {
        const tq = this.tq;
        if (!isNum(tq)) return;
        if (isNum(this.rpm) && this.rpm >= FL.RPM_FROM && this.rpm < FL.RPM_TO) {
            const b = this.bands[Math.floor((this.rpm - FL.RPM_FROM) / FL.BAND_RPM)];
            b.n++;
            if (tq > b.max) { b.max = tq; if (b.n >= FL.BAND_MIN_N) this.curveDirty = true; } else if (b.n === FL.BAND_MIN_N) this.curveDirty = true;
        }
        const h = this.tqHist;
        h.push([t, tq]);
        while (h.length && t - h[0][0] > FL.RISE_MS) h.shift();
        this._fullLoad(t);
    }

    /** The curve at rpm: the band's most when it has 3 samples, else the engine's peak torque (setting engineNm). */
    _curveAt(rpm) {
        if (isNum(rpm) && rpm >= FL.RPM_FROM && rpm < FL.RPM_TO) {
            const b = this.bands[Math.floor((rpm - FL.RPM_FROM) / FL.BAND_RPM)];
            if (b.n >= FL.BAND_MIN_N) return b.max;
        }
        let nm = null;
        try { nm = this.settings && typeof this.settings.get === 'function' ? Number(this.settings.get('engineNm')) : null; } catch (e) { nm = null; }
        return isNum(nm) && nm > 0 ? nm : FL.NM_DEFAULT;
    }

    _fullLoad(t) {
        const s = this.stab, tq = this.tq, p = this.tqPct;
        if (s && s.active) {
            this.loadAt = t;
            if (isNum(tq) && (s.peak === null || tq > s.peak)) s.peak = tq;
            if (isNum(p) && (s.peakPct === null || p > s.peakPct)) s.peakPct = p;
            if (isNum(this.boost) && (s.peakBoost === null || this.boost > s.peakBoost)) s.peakBoost = this.boost;
            // over once the torque falls under 70 % of its peak (in Nm, or in % of the engine's most)
            const end = (isNum(s.peak) && s.peak > 0 && isNum(tq) && tq < FL.END_SHARE * s.peak) || (isNum(s.peakPct) && s.peakPct > 0 && isNum(p) && p < FL.END_SHARE * s.peakPct);
            if (end) s.active = false;
            return;
        }
        if (t - this.gearAt < FL.GEAR_GUARD_MS || t - this.stabAt < FL.EVERY_MS) return;
        let rise = 0;
        if (isNum(tq) && this.tqHist.length) {
            let lo = tq;
            this.tqHist.forEach((x) => { if (x[1] < lo) lo = x[1]; });
            rise = tq - lo;
        }
        const byTorque = isNum(tq) && rise >= FL.RISE_NM && tq >= FL.CURVE_SHARE * this._curveAt(this.rpm);
        const byPct = isNum(p) && p >= FL.PCT;
        if (!byTorque && !byPct) return;
        this.stabAt = t;
        this.loadAt = t;
        this.stab = { at: t, a: this.gear, rpm: this.rpm, v: this.v, peak: isNum(tq) ? tq : null, peakPct: isNum(p) ? p : null, peakBoost: isNum(this.boost) ? this.boost : null,
            active: true, timer: null, done: false };
        const st = this.stab;
        st.timer = this.setTimeout(() => { st.timer = null; try { this._stabDone(st, null, this.mono()); } catch (e) { this._err('full load', e); } }, FL.KICK_MS);
        if (st.timer && typeof st.timer.unref === 'function') st.timer.unref();
    }

    /** A gear change: within 2.5 s of a stab, a lower one is its kickdown. */
    _gearChange(a, b, t) {
        const s = this.stab;
        if (s && !s.done && isNum(s.a) && b >= 1 && b < s.a && t - s.at <= FL.KICK_MS) this._stabDone(s, b, t);
    }

    /** The stab's line: 'gear a->b in ms' (a kickdown) or 'gear a held'. */
    _stabDone(s, b, t) {
        if (s.done) return;
        s.done = true;
        if (s.timer) { try { this.clearTimeout(s.timer); } catch (e) { /* gone */ } s.timer = null; }
        const kick = isNum(b);
        this.fl.n++; this.flTrip.n++;
        if (kick) { this.fl.kick++; this.flTrip.kick++; } else { this.fl.held++; this.flTrip.held++; }
        this.n.fullLoad++;
        if (this.n.fullLoad === 1) this._changed();
        const a = isNum(s.a) ? String(s.a) : '?';
        this._setLast('fullLoad', r0(s.peak) + ' Nm · ' + (kick ? a + '-' + b : a + ' held'));
        if (this._limit('fullload', LIMIT.fullload)) {
            this._event('sig fullload rpm=' + r0(s.rpm) + ' tq=' + r0(s.peak) + 'Nm/' + r0(s.peakPct) + '% boost=' + r0(s.peakBoost) + 'kPa v=' + r0(s.v) + 'km/h gear ' +
                (kick ? a + '->' + b + ' in ' + Math.round(t - s.at) : a + ' held'));
        }
    }

    _curveText() {
        const out = [];
        this.bands.forEach((b, i) => { if (b.n >= FL.BAND_MIN_N) out.push((FL.RPM_FROM + i * FL.BAND_RPM) + ':' + Math.round(b.max)); });
        return out.join(' ');
    }

    /* ---------------- the minute ---------------- */

    _minute() {
        try {
            this.minBytes = 0;
            const parts = [];
            RATE_KEYS.forEach((k) => {
                const q = this._rateOf(k);
                if (!q) return;
                const tr = this.rate[k].trip;
                if (q.p99 > tr.p99) tr.p99 = q.p99;
                this.lastRates[k] = q;
                parts.push(k + ' n=' + q.n + ' ' + hz1(q.hz) + ' Hz p50/p90/p99/max=' + r0(q.p50) + '/' + r0(q.p90) + '/' + r0(q.p99) + '/' + r0(q.max) + ' ms bursts=' + q.bursts + ' repeats=' + q.repeats);
            });
            if (this.moved && parts.length) {
                const lg = this.lags.slice().sort((a, b) => a - b);
                this._minuteLine('sig rates ' + parts.join('; ') + '; lag p99/max=' + r0(pct(lg, 0.99)) + '/' + r0(lg.length ? lg[lg.length - 1] : null) + ' ms');
            }
            const long = fit(this.gMin.long), lat = fit(this.gMin.lat);
            if (long.n >= G_MIN_N || lat.n >= G_MIN_N) {
                this.gLast = { long, lat };
                this._minuteLine('sig g check ' + this._gText(long, lat));
            }
            if (this.curveDirty && (this.lim.curve || 0) < LIMIT.curve) {
                const line = 'sig torque curve ' + this._curveText();
                if (this._minuteLine(line, true)) { this.curveDirty = false; this.lim.curve = (this.lim.curve || 0) + 1; }
            }
            // the rows' values from this minute
            const lr = this.lastRates;
            if (lr.speed) this._setLast('speed', hz1(lr.speed.hz) + ' Hz · p99 ' + r0(lr.speed.p99) + ' ms · bursts ' + Math.round(100 * lr.speed.bursts / lr.speed.n) + ' %');
            const gk = (f, s) => (f && f.n >= G_MIN_N ? ' · k ' + r2(f.k) + ' r ' + r2(f.r) + (s ? ' ' + signOf(f) : '') : '');
            if (lr.gLong) this._setLast('gLong', hz1(lr.gLong.hz) + ' Hz' + gk(this.gLast && this.gLast.long));
            if (lr.gLat) this._setLast('gLat', hz1(lr.gLat.hz) + ' Hz' + gk(this.gLast && this.gLast.lat, true));
            if (lr.yaw) this._setLast('yaw', hz1(lr.yaw.hz) + ' Hz');
            if (lr.torque || lr.tqpct) this._setLast('torque', (lr.torque ? hz1(lr.torque.hz) : '-') + ' Hz / ' + (lr.tqpct ? hz1(lr.tqpct.hz) : '-') + ' Hz');
            // the next minute
            RATE_KEYS.forEach((k) => { const r = this.rate[k]; r.gaps = []; r.bursts = 0; r.repeats = 0; });
            this.lags = [];
            this.gMin = { long: sums(), lat: sums() };
            this.moved = isNum(this.v) && this.v >= MOVING_KMH;
            if (this.lazy) this.lazy.joinNow();
            this._changed();
        } catch (e) { this._err('minute', e); }
    }

    /** A minute line within 800 bytes a minute; optional ones wait for a minute with room. -> written. */
    _minuteLine(line, optional) {
        const b = Buffer.byteLength(line, 'utf8') + 1;
        if (this.minBytes + b > MINUTE_BYTES) {
            if (optional) return false;
            const room = MINUTE_BYTES - this.minBytes - 1;
            if (room < 40) return false;
            line = line.slice(0, room);
        }
        this.minBytes += Math.min(b, MINUTE_BYTES - this.minBytes);
        this._say('info', line);
        return true;
    }

    /* ---------------- the trip's summary ---------------- */

    _summary(why) {
        const rows = this.rows();
        rows.forEach((r) => {
            // the value as kept (60 characters here, 40 on the page), else the row's state
            const full = r.key === 'newIf' ? r.last : this.last[r.key];
            const last = r.state === 'data' && full !== null ? String(full).slice(0, 60) : r.state;
            this._say('info', 'sig summary ' + r.key + ' n=' + (this.n[r.key] - this.tripN0[r.key]) + ' last=' + last);
        });
        const parts = [];
        RATE_KEYS.forEach((k) => {
            const tr = this.rate[k].trip;
            if (!tr.n) return;
            parts.push(k + ' n=' + tr.n + ' ' + hz1(tr.sum > 0 ? tr.n / (tr.sum / 1000) : null) + ' Hz p99<=' + r0(tr.p99) + ' max=' + r0(tr.max) + ' ms bursts=' + tr.bursts + ' repeats=' + tr.repeats);
        });
        this._say('info', 'sig summary rates ' + (parts.length ? parts.join('; ') + '; lag max=' + r0(this.lagTrip.max) + ' ms' : 'none') + ' (' + why + ')');
        this._say('info', 'sig summary g ' + this._gText(fit(this.gTrip.long), fit(this.gTrip.lat)));
        this._say('info', 'sig summary fullload n=' + this.flTrip.n + ' kickdown=' + this.flTrip.kick + ' held=' + this.flTrip.held);
        const ns = this.newState();
        this._say('info', 'sig summary new Light=' + ns.Light + ' VSM=' + ns.VSM);
    }

    /* ---------------- small things ---------------- */

    _rowState(r, ns) {
        // the lanes: joined once the lazy group went (none to join: nav.js has no directions source running)
        if (r.key === 'lanes') return this.lazy && this.lazy.went ? 'none' : 'waiting';
        if (r.iface === IF.LIGHT || r.iface === IF.VSM) {
            const s = r.iface === IF.LIGHT ? ns.Light : ns.VSM;
            const x = this.lazy && this.lazy.todo ? this.lazy.todo.find((e) => e.iface === r.iface) : null;
            if (s === 'absent' || (x && x.use && x.use.indexOf(r.field) < 0)) return 'absent';      // the interface, or this field of it
            if (s === 'skipped' || s === 'hung') return s;
            if (s === 'off' || s === 'waiting' || s === 'pending') return 'waiting';
            return 'none';
        }
        if (r.iface && this.absent[r.iface + '|' + r.field]) return 'absent';
        return 'none';
    }

    /** At most n lines of this kind. */
    _limit(kind, n) {
        const c = this.lim[kind] || 0;
        if (c >= n) return false;
        this.lim[kind] = c + 1;
        return true;
    }

    /** An event line within the process's 64 KB (the last 100 bytes keep room for the line that says it stopped). */
    _event(line) {
        if (this.evFull) return false;
        const b = Buffer.byteLength(line, 'utf8') + 1;
        if (this.evBytes + b > EVENT_BYTES - 100) {
            this.evFull = true;
            const note = 'sig budget: the event lines stop here (64 KB)';
            this.evBytes += note.length + 1;
            this._say('info', note);
            return false;
        }
        this.evBytes += b;
        this._say('info', line);
        return true;
    }

    _every(ms, fn) {
        const h = this.setInterval(() => { if (this.stopped) return; try { fn(); } catch (e) { this._err('timer', e); } }, ms);
        if (h && typeof h.unref === 'function') h.unref();
        this.timers.push({ h, every: true });
    }

    _changed() {
        this.listeners.slice().forEach((fn) => { try { fn(); } catch (e) { this._err('onChange', e); } });
    }

    _say(level, line) {
        try { const l = this.log || QUIET; (l[level] || l.info).call(l, line); } catch (e) { /* a log never stops the probe */ }
    }

    /** A throw inside: one line per place a process (they do not count against the budget: they should never come). */
    _err(where, e) {
        if (!this.errs) this.errs = {};
        if (this.errs[where]) return;
        this.errs[where] = true;
        this._say('warn', 'sig error ' + where + ': ' + String(e && e.message || e).slice(0, 160));
    }
}

SigProbe.ROWS = ROWS;
SigProbe.NEW = NEW;
SigProbe.PASS = PASS;
SigProbe.JOINS = JOINS;
SigProbe.IF = IF;
SigProbe.LIMIT = LIMIT;
SigProbe.FL = FL;
SigProbe.RATE_KEYS = RATE_KEYS;
SigProbe.BUDGET = Object.freeze({ EVENT_BYTES, MINUTE_BYTES, ACC_GAP_MS });
SigProbe.short = short;
SigProbe.shapeOf = shapeOf;
module.exports = SigProbe;
