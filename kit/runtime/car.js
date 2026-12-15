'use strict';
/**
 * car.js - the common driving signals, scaled, with demo fallback.
 *
 *   const car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear', 'torque'], extra);
 *   extra (optional) = { iface: { field: fn } }, more fields on the same watches (one proxy per interface);
 *   a "$pollMs" number in an interface's object re-reads its fields that often (for fields the car never notifies)
 *   car.setRedline(rpm) -> the demo drive revs to this rpm (default 7000)
 *   car.data()      -> { rpm, speed, gLong, gLat, coolant, oil, gear, torque, demo }
 *   car.onSample(fn)-> fn(data, tMs) on every new speed/rpm/accel sample (also in demo, 20 Hz)
 *   car.speedInfo() -> { v, age, a, gapMs } of the car's own speed samples (never demo): the last valid km/h, ms since
 *                      the last sample, the slope in km/h per s over at least SLOPE_MS (null without one), the median gap
 *                      between samples lately (null before a few); null before the first valid sample
 *   car.speedStale()-> true while the speed has stopped coming (none for STALE_MS after a moving one) and the rpm still
 *                      comes: the number on the cluster is old then (DEV_GUIDE 8.1: never a frozen speed)
 *
 * Scalings are BMW's own (M Laptimer TypeConverters); an app's app.json
 * "config.scaling" entries override them. The app's app.json "signals" must
 * list the interfaces (see SIGNALS below for the exact entries).
 * Demo: setting "demo" = auto (until the car answers) / on (until the car itself drives over 5 km/h) / off.
 * data().stage = the selector position 'P' / 'R' / 'N' / 'D' (gearbox signal), else undefined.
 * data().condition = BMW's vehicle state number ('condition' group; 10 = drive-ready), else undefined.
 */
const Sim = require('./sim');
// a clock the head unit's GPS time fixes never move (Date.now() jumps both ways when the time is set)
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
// a speed the car marks invalid right after a moving sample still counts as moving this long (an unknown speed is no stop)
const UNKNOWN_MOVING_MS = 10000;
// speedInfo: the slope over at least SLOPE_MS of samples (at most 3x that); speedStale: no speed sample for STALE_MS after
// one of MOVING_KMH or more, while an rpm sample came within RPM_FRESH_MS (the car's data still comes, only the speed not)
const SLOPE_MS = 200, STALE_MS = 1500, MOVING_KMH = 3, RPM_FRESH_MS = 1000;
// the once-a-minute rates: these signals' gaps between samples while moving
const RATE_KEYS = ['speed', 'rpm', 'gLong'];

const SCALE = {
    rpm: { factor: 0.25, offset: 0, invalid: 65535 },
    speed: { factor: 0.015625, offset: 0, invalid: 65535 },
    accel: { factor: 0.002, offset: -65, invalid: 65535 },
    temp: { factor: 1, offset: -48, invalid: 255 },
    // 12 bit, 0.5 Nm per bit with 0 Nm at raw 2047 (negative = engine braking), 4095 = 'no value'
    torque: { factor: 0.5, offset: -1023.5, invalid: 65535, invalidFrom: 4095 },
};
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
// the binding may hand enums over as names or as wire numbers (G1 = 3 ... G10 = 12, R = 1, N_OR_P = 2)
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
// selector position (statusActualStageDrive): names or wire numbers (P = 1, R = 2, N = 3, D = 4);
// the gear field alone can't tell P from N (both N_OR_P)
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
const stageOf = (x) => STAGES[x];
/**
 * The shifter programme (D / S / M) from the gearbox status, when the car puts one there: field names differ
 * between cars, so every selector-like field is looked at, enum names or on/off flags (after
 * cauliflowermossgrape's car_vitals, MIT). 'D' when nothing says S or M.
 */
function programOf(o) {
    for (const k of Object.keys(o || {})) {
        if (k === 'statusActualGearDrive' || /StageDrive/.test(k) || !/select|lever|position|program|mode|range|manual|sport|tip/i.test(k)) continue;
        const v = o[k];
        if (v === true || v === 1) { if (/manual|tip/i.test(k)) return 'M'; if (/sport/i.test(k)) return 'S'; continue; }
        const x = String(v).toUpperCase();
        if (/NOT|INACTIVE|INVALID|SIGNAL|UNKNOWN|OFF|NO_/.test(x)) continue;
        if (/MANU|TIPP|^M$|^M_|_M$|^M\d/.test(x)) return 'M';
        if (/SPORT|^S$|_S$|^DS$/.test(x)) return 'S';
    }
    return 'D';
}
// VehicleCondition.statusConditionVehicle (BMW's vehicle state): names or wire numbers -> number.
// 5 = WOHNEN (living, no ignition), 7 = PRUEFEN_ANALYSE_DIAGNOSE (ignition on), 8 = drive
// readiness starting, 10 = FAHREN (drive-ready / READY, also with the engine off on a hybrid),
// 12 = drive readiness ending; 15 = no value.
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const conditionOf = (x) => { const n = typeof x === 'number' ? x : CONDITIONS[x]; return n >= 1 && n <= 12 ? n : undefined; };
/**
 * DataPowerTrain2.statusGearSelectionDrive: P / R / N and the engaged gear in one enum, names or
 * wire numbers (N = 1, R = 2, P = 3, NP = 4, _1 = 5 ... _9 = 13) -> { stage, gear } or undefined.
 * Some cars never send statusGearboxDrive; this field comes in another event group.
 */
function selectionOf(x) {
    const n = typeof x === 'number' ? x : { N: 1, R: 2, P: 3, NP: 4 }[x] || (/^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : undefined);
    if (n === 1) return { stage: 'N', gear: 0 };
    if (n === 2) return { stage: 'R', gear: -1 };
    if (n === 3) return { stage: 'P', gear: 0 };
    if (n === 4) return { stage: undefined, gear: 0 };              // N or P, not told apart
    if (n >= 5 && n <= 13) return { stage: 'D', gear: n - 4 };
    return undefined;                                               // initialising / invalid
}

// app.json "signals" entries per group (copy into the app)
const SIGNALS = {
    rpm: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2'],
    temps: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature'],
    speed: ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    accel: ['de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter'],
    gear: ['de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', 'DataPowerTrain2'],
    torque: ['de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2'],
    condition: ['de.bmw.infrastructure.VehicleCondition', 'VehicleCondition'],
};

/**
 * Learns the gearbox from rpm/speed ratios (one cluster per gear) so a gear
 * can be shown even when the car doesn't publish statusGearboxDrive.
 */
class GearGuess {
    constructor() { this.cl = []; }
    feed(rpm, kmh) {
        if (!(rpm > 1100 && kmh > 8)) return null;
        const k = rpm / kmh;
        let c = this.cl.find((x) => Math.abs(x.k - k) / x.k < 0.05);
        if (!c) { if (this.cl.length > 24) this.cl.sort((a, b) => b.n - a.n).pop(); c = { k, n: 0 }; this.cl.push(c); }
        c.n++; c.k += (k - c.k) / Math.min(c.n, 50);
        const gears = this.cl.filter((x) => x.n > 30).sort((a, b) => b.k - a.k);
        const i = gears.findIndex((x) => Math.abs(x.k - k) / x.k < 0.05);
        return i < 0 ? null : i + 1;
    }
}

class Car {
    constructor(ctx, groups, extra) {
        this.ctx = ctx; this.log = ctx.log;
        const over = (ctx.spec.config && ctx.spec.config.scaling) || {};
        this.S = Object.assign({}, SCALE, over);
        this.live = {}; this.lastCar = 0; this.listeners = [];
        this.sim = new Sim(); this.simData = this.sim.sample();
        this.demoActive = false; this.guess = new GearGuess();
        const sc = (k, raw) => {
            const c = this.S[k];
            if (!c || raw === undefined || raw === null || raw === c.invalid || (c.invalidFrom !== undefined && raw >= c.invalidFrom)) return null;
            return raw * c.factor + (c.offset || 0);
        };
        const put = (k, v, tick) => {
            if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return;
            this.live[k] = v; this.lastCar = Date.now();
            if (k === 'speed') {
                const t = mono();
                this.lastSpeed = v; this.lastSpeedAt = t;
                const h = this.speedHist;
                h.push([t, v]);
                while (h.length > 2 && t - h[0][0] > 4 * SLOPE_MS) h.shift();
            }
            // learned gear while driving; nothing at a standstill - the guess can't tell P, N or D
            // there, and "N" shown in park or in D was wrong
            if (k === 'rpm' || k === 'speed') { const g = this.guess.feed(this.live.rpm, this.live.speed); if (g !== null || this.live.speed < 3) this.guessed = this.live.speed < 3 ? undefined : g; }
            if (tick && !this.demoActive) this._emit(this.live, this.lastCar);
        };
        // The car's own "no valid value" marker (raw === invalid, or past invalidFrom) is not a missing field: the
        // reading it replaces is stale, so the value goes to null ("--" on the cluster) instead of keeping the last
        // number. A field the notification leaves out changes nothing.
        const invalid = {};
        const isInvalid = (k, raw) => {
            const c = this.S[k];
            return !!c && raw !== undefined && raw !== null && (raw === c.invalid || (c.invalidFrom !== undefined && raw >= c.invalidFrom));
        };
        const putRaw = (k, scale, raw, tick) => {
            if (!isInvalid(scale, raw)) return put(k, sc(scale, raw), tick);
            invalid[k] = (invalid[k] || 0) + 1;
            this.live[k] = null; this.lastCar = Date.now();
            if (k === 'speed') { this.guessed = undefined; this.speedHist.length = 0; }    // no slope across an unknown speed
            if (tick && !this.demoActive) this._emit(this.live, this.lastCar);
        };
        // once a minute, only when there is something to say: invalid markers per field, and how often the car really
        // sends speed, rpm and g while moving (samples, median and longest gap: the speed readout's pace depends on it)
        const gaps = {}, lastAt = {};
        RATE_KEYS.forEach((k) => { gaps[k] = []; lastAt[k] = 0; });
        const sampled = (k) => {
            const now = mono();
            if (lastAt[k] && this.live.speed > MOVING_KMH && gaps[k].length < 6000) gaps[k].push(now - lastAt[k]);
            lastAt[k] = now;
        };
        this.speedHist = [];          // [mono ms, km/h] of the last valid speed samples (speedInfo's slope)
        this.speedGaps = [];          // ms between the last speed samples, valid or not (speedInfo's gapMs)
        this.speedSampleAt = 0;       // mono ms of the last speed sample, valid or not
        this.rpmSampleAt = 0;         // mono ms of the last rpm sample
        const speedSample = (v) => {
            const now = mono();
            if (this.speedSampleAt) { this.speedGaps.push(now - this.speedSampleAt); if (this.speedGaps.length > 21) this.speedGaps.shift(); }
            this.speedSampleAt = now;
            sampled('speed');
            putRaw('speed', 'speed', v && v.speedVehicleCentreOfGravity, true);
        };
        setInterval(() => {
            const keys = Object.keys(invalid);
            const rates = RATE_KEYS.filter((k) => gaps[k].length).map((k) => {
                const g = gaps[k].sort((a, b) => a - b);
                return k + ' ' + g.length + ' (p50 ' + Math.round(g[g.length >> 1]) + ' ms, max ' + Math.round(g[g.length - 1]) + ' ms)';
            });
            if (!keys.length && !rates.length) return;
            this.log.info('signals, last minute' + (rates.length ? ' while moving: ' + rates.join(', ') : ':') +
                (keys.length ? (rates.length ? ';' : '') + ' invalid ' + keys.map((k) => k + ' x' + invalid[k]).join(', ') : ''));
            keys.forEach((k) => { delete invalid[k]; });
            RATE_KEYS.forEach((k) => { gaps[k] = []; });
        }, 60000);
        const watches = {};
        const add = (iface, field, fn) => { (watches[iface] = watches[iface] || {})[field] = fn; };
        if (groups.includes('rpm')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', (v) => { this.rpmSampleAt = mono(); sampled('rpm'); putRaw('rpm', 'rpm', v.actualValueRPMEngineCrankshaft, true); });
        if (groups.includes('temps')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', (v) => { putRaw('coolant', 'temp', v.temperatureEngineDrive); putRaw('oil', 'temp', v.temperatureEngineOilDrive); });
        if (groups.includes('speed')) add('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', speedSample);
        if (groups.includes('accel')) {
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', (v) => { sampled('gLong'); const a = sc('accel', v.longitudinalAccelerationCentreOfGravity); put('gLong', a === null ? null : a / 9.80665, true); });
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', (v) => { const a = sc('accel', v.lateralAccelerationCentreOfGravity); put('gLat', a === null ? null : a / 9.80665); });
        }
        if (groups.includes('gear')) {
            add('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', (v) => {
                const g = gearOf(v.statusActualGearDrive), s = stageOf(v.statusActualStageDrive);
                if (s !== undefined) put('stage', s);
                put('program', programOf(v));
                if (g !== undefined) put('gear', g);
            });
            const selSeen = [];
            let dp2Keys = false;
            add('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', (v) => {
                // its members once (Dec 2026: whether the engine's allowed maximum, rPMEngineMaximumAllowed, is in it too)
                if (!dp2Keys && v && typeof v === 'object') { dp2Keys = true; this.log.info('DataPowerTrain2 members: ' + Object.keys(v).join(' ').slice(0, 400)); }
                const raw = v && v.statusGearSelectionDrive, sel = selectionOf(raw);
                if (selSeen.length < 12 && selSeen.indexOf(String(raw)) < 0) { selSeen.push(String(raw)); this.log.info('gear selection: ' + JSON.stringify(raw)); }
                if (!sel) return;
                if (sel.stage !== undefined) put('stage', sel.stage);
                put('gear', sel.gear);
            });
        }
        if (groups.includes('condition')) add('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', (v) => put('condition', conditionOf(v && v.statusConditionVehicle)));
        // negative torque (engine braking while the rpm falls) counts as 0
        if (groups.includes('torque')) add('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', (v) => { const tq = sc('torque', v.actualValueTorqueCrankshaft); put('torque', tq === null ? null : Math.max(0, tq)); });
        // extra[iface].$pollMs: re-read that interface's fields that often (signals.js), for fields the car never notifies
        // extra[iface].$instance: the instance to subscribe (the one its app.json "_instances" names), "1" by default
        const pollMs = {}, inst = {};
        Object.keys(extra || {}).forEach((iface) => Object.keys(extra[iface]).forEach((f) => {
            if (f === '$pollMs') pollMs[iface] = extra[iface][f];
            else if (f === '$instance') inst[iface] = extra[iface][f];
            else add(iface, f, extra[iface][f]);
        }));
        // a parked car sends nothing new for minutes (fields are notified on change), so "no data for
        // a while" doesn't mean "no car": once a signal's provider is there, stay on live data
        this.subs = [];
        this.t0 = Date.now();
        Object.keys(watches).forEach((iface) => ctx.signals.watch(iface, inst[iface] || '1', watches[iface], this.log, pollMs[iface] ? { pollMs: pollMs[iface] } : undefined)
            .then((s) => { this.subs.push(s); this.log.info('signal ' + iface.split('.').pop() + (s.error ? ' error: ' + s.error : ' subscribed')); }));

        // demo feed (20 Hz) - also keeps the sim warm so switching is seamless. On a busy or
        // slow CPU the timer fires late; replay every missed 50 ms step (up to 3 s) with its own
        // timestamp, so timers, dyno and brake maths see the same data on any machine.
        let simT = Date.now();
        setInterval(() => {
            const now = Date.now();
            if (now - simT > 3000) simT = now - 3000;
            const d = this._wantDemo();
            if (d !== this.demoActive) { this.demoActive = d; this.log.info(d ? 'demo data on' : 'live car data'); this.listeners.forEach((l) => l.reset && l.reset()); }
            while (simT + 50 <= now) {
                simT += 50;
                this.simData = this.sim.sample(simT);
                if (d) this._emit(this.simData, simT);
            }
        }, 50);
    }

    /**
     * The car's own speed says it moves at kmh or more. A speed marked invalid (null) answers by the last valid one
     * for UNKNOWN_MOVING_MS: an unknown speed right after driving is not a stop. No speed at all: not moving.
     */
    moving(kmh) {
        const v = this.live.speed;
        if (typeof v === 'number') return v >= kmh;
        return v === null && this.lastSpeed >= kmh && mono() - this.lastSpeedAt < UNKNOWN_MOVING_MS;
    }

    /** The car's own speed samples now (see the top): { v, age, a, gapMs }, or null before a valid one. */
    speedInfo() {
        const h = this.speedHist || [], n = h.length;
        if (!n) return null;
        const last = h[n - 1];
        let a = null;
        for (let i = n - 2; i >= 0; i--) {
            const dt = last[0] - h[i][0];
            if (dt >= SLOPE_MS) { if (dt <= 3 * SLOPE_MS) a = (last[1] - h[i][1]) / (dt / 1000); break; }
        }
        const g = (this.speedGaps || []).slice().sort((x, y) => x - y);
        return { v: last[1], age: mono() - (this.speedSampleAt || last[0]), a, gapMs: g.length >= 5 ? g[g.length >> 1] : null };
    }

    /** The speed stopped coming while the car moved and its rpm still comes (see the top). */
    speedStale() {
        const now = mono();
        return this.lastSpeed >= MOVING_KMH && this.speedSampleAt > 0 && now - this.speedSampleAt > STALE_MS && now - (this.rpmSampleAt || -1e9) < RPM_FRESH_MS;
    }

    /** Has the car answered: a value arrived, or a signal's provider is available. */
    carPresent() { return this.lastCar > 0 || this.subs.some((s) => s.available); }

    _wantDemo() {
        const m = this.ctx.settings.get('demo');
        // "On" gives way to the car's own data for good once the car itself drives (over 5 km/h): never a made-up
        // speed while driving, not even at the next red light. Set it again (parked) to bring the demo back.
        if (m !== this.demoMode) { this.demoMode = m; this.drove = false; }
        if (this.live.speed > 5) this.drove = true;
        return (m === 'on' && !this.drove) || (m !== 'off' && m !== 'on' && !this.carPresent() && Date.now() - this.t0 > 5000);
    }

    data() {
        const src = this.demoActive ? this.simData : this.live;
        const d = Object.assign({}, src, { demo: this.demoActive });
        if (d.gear === undefined && !this.demoActive) { d.gear = this.guessed; d.gearGuessed = true; }
        return d;
    }

    /** fn(data, tMs) per sample; fn.reset() (optional) when the source switches live<->demo. */
    onSample(fn, reset) { this.listeners.push({ fn, reset }); }
    /** The demo drive's rev limit (the app's redline). */
    setRedline(rpm) { this.sim.setRedline(rpm); }

    _emit(d, t) {
        const data = Object.assign({}, d, { demo: this.demoActive });
        this.listeners.forEach((l) => { try { l.fn(data, t); } catch (e) { this.log.warn('sample: ' + e); } });
    }
}

Car.SIGNALS = SIGNALS;
Car.SPEED = { SLOPE_MS, STALE_MS, MOVING_KMH, RPM_FRESH_MS };
Car.GearGuess = GearGuess;
Car.selectionOf = selectionOf;
Car.conditionOf = conditionOf;
// the gearbox status's gear and selector position, names or wire numbers (the trip recorder, shared/rec_signals.js)
Car.gearOf = gearOf;
Car.stageOf = stageOf;
module.exports = Car;
