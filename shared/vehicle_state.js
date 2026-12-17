'use strict';
/**
 * vehicle_state.js - the switch-off guard (both apps), after cauliflowermossgrape's Redline (apps/redline/hud.js
 * holdOff / switchingOff, README "The mapping guard", MIT).
 *
 * cluster-render counts the cluster's display service going away within 10 s of a HUD layer being mapped as a
 * "strike"; two strikes turn the HUD off for good (until cluster-render is updated or its guard reset). At the car's
 * switch-off the cluster goes away, so a layer mapped just then earns a strike. So:
 *   - no NEW layer is made while BMW's vehicle state is 5 or lower (off / parked / living), 8 (drive readiness
 *     starting) or 12 (drive readiness ending), or is a state we don't know (15 "no value" among them: the last known
 *     one may be stale);
 *   - layers already up are dropped at 12 or 5 and lower, so cluster-render (and our client's replay after a
 *     reconnect) has nothing to map again as the cluster goes; at 8 or an unknown state they stay;
 *   - when the state is back to normal (7 ignition on, 10 drive-ready) the layout is built again.
 * A car (or the bench) that never sends the state is not held back at all, as before this guard; that is logged once.
 *
 * The state: de.bmw.infrastructure.VehicleCondition / VehicleCondition.statusConditionVehicle, names or wire numbers
 * (kit/runtime/car.js conditionOf: 1 PARKEN_BN_NIO, 2 PARKEN_BN_IO, 3 STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG, 5 WOHNEN,
 * 7 PRUEFEN_ANALYSE_DIAGNOSE, 8 FAHRBEREITSCHAFT_HERSTELLEN, 10 FAHREN, 12 FAHRBEREITSCHAFT_BEENDEN).
 *
 *   const vs = new VehicleState(log, onChange)   // onChange() when hold() or drop() changes
 *   extra['de.bmw.infrastructure.VehicleCondition'] = { VehicleCondition: (v) => vs.feed(v) }
 *   vs.hold()  -> true: make no new layer now          vs.drop() -> true: drop the layers that are up
 *   vs.text()  -> "vehicle state 12" for the status line
 *   vs.at      -> the monotonic ms (process.hrtime) of the last state sent, for DriveSpan
 *
 * DriveSpan (0.30.0): where one drive starts and ends, for THIS TRIP ({{tripKm}} {{tripTime}} {{avgSpeed}}, hud.js _trip),
 * by the trip recorder's own rules (shared/recorder.js, the top: carOn, its end rules and its constants; tools/rec_check.js
 * feeds both one scenario and checks that the boundaries match). The engines live through the head unit's sleeps (S3)
 * from one drive to the next, so "since the app started" added drives up.
 *   const span = new VehicleState.DriveSpan({ log })      // tests: mono(), now(), uptime() (s | null)
 *   span.tick({ state, stateAt, rpm, rpmAt, speed, speedAt, stage }) -> 'start' | 'end:off' | 'end:sleep' | 'end:idle' | null
 * Each tick, in this order:
 *   sleep    /proc/uptime went on more than SLEEP_DRIFT_MS past the monotonic clock (read every UPTIME_EVERY_MS, and at
 *            once when Date.now() - mono moved over JUMP_MS: in S3 the wall clock goes on, the monotonic one stands), or
 *            two ticks SLEEP_GAP_MS apart by mono: an open drive ends ('end:sleep'). Nothing sent before the wake counts
 *            as a sign of the car any more (a vehicle state 8 or 10 held from the drive before the sleep among them);
 *   off      a switch-off state (5 and lower, 12): the drive ends ('end:off'), and none starts while it holds;
 *   start    the car is on: the state 7, 8 or 10, or an rpm over 300 or a speed over 0.5 km/h sent within CAR_FRESH_MS
 *            (a held value alone is no sign: fields come on change) -> 'start';
 *   idle     no sign for IDLE_END_MS (MSA_END_MS while the lever is in D, R, N or M: an auto start/stop halt) ->
 *            'end:idle'.
 * state: the last known vehicle state (undefined for none or one not known); *At: monotonic ms of the value's last
 * notification (the kit's car.js rpmSampleAt / speedSampleAt, vs.at); stage: the lever, P R N D. The car's own values
 * only (the demo data never starts or ends a drive). A clock set while driving is no sleep and changes nothing. Never
 * throws: a tick that fails returns null.
 * Plain Node 8 (the car's 8.16.2). Never throws out of feed().
 */
const fs = require('fs');
const Car = require('./kit/car');

const NOT_SEEN_LOG_MS = 30000;   // no state by then: say once that nothing is held back
const isNum = (v) => typeof v === 'number' && isFinite(v);
function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }
function readUptime() {
    try {
        const s = parseFloat(String(fs.readFileSync('/proc/uptime', 'utf8')).split(' ')[0]);
        return isNum(s) && s >= 0 ? s : null;
    } catch (e) { return null; }
}
// DriveSpan: the trip recorder's numbers (recorder.js; tools/rec_check.js checks they stay the same)
const IDLE_END_MS = 120000;       // no sign of the car this long: the drive ended
const MSA_END_MS = 600000;        // ... this long while the lever is held in a drive position (auto start/stop)
const MSA_LEVERS = ['D', 'R', 'N', 'M'];
const CAR_FRESH_MS = 5000;        // a sign: an rpm or speed notification at most this old
const JUMP_MS = 1000;             // Date.now() - mono moved more than this between two ticks: look at /proc/uptime now
const SLEEP_DRIFT_MS = 5000;      // /proc/uptime went on this much more than mono: a sleep
const SLEEP_GAP_MS = 60000;       // two ticks this far apart by mono: a sleep too
const UPTIME_EVERY_MS = 10000;

class VehicleState {
    constructor(log, onChange) {
        this.log = log;
        this.onChange = onChange || (() => {});
        this.state = undefined;      // the last KNOWN state (number)
        this.at = 0;                 // monotonic ms of the last state sent (DriveSpan: one sent before a sleep is no sign)
        this.known = null;           // null: nothing sent yet; false: the last one sent isn't a state we know
        this.raw = null;
        this.seen = [];              // raw values logged so far (each once)
        this.was = this._key();
        this.timer = setTimeout(() => {
            if (this.known === null) this.log.info('vehicle state: not seen (bench, or a car that does not send it); layers are not held back at switch-off');
        }, NOT_SEEN_LOG_MS);
        if (this.timer.unref) this.timer.unref();
    }

    /** One VehicleCondition notification. */
    feed(v) {
        try {
            const raw = v && v.statusConditionVehicle;
            if (raw === undefined || raw === null) return;
            const n = Car.conditionOf ? Car.conditionOf(raw) : (isNum(raw) ? raw : undefined);
            if (this.seen.length < 16 && this.seen.indexOf(String(raw)) < 0) {
                this.seen.push(String(raw));
                this.log.info('vehicle state: ' + JSON.stringify(raw) + (n === undefined ? ' (not known: no new layer while it lasts)' : ''));
            }
            this.raw = raw;
            this.at = hrMono();
            this.known = n !== undefined;
            if (n !== undefined) this.state = n;
            const k = this._key();
            if (k !== this.was) {
                const before = this.was;
                this.was = k;
                this.log.info('vehicle state ' + this.text() + ': ' + (this.drop() ? 'layers dropped (the car is switching off)'
                    : this.hold() ? 'no new layer until the car is on' : 'layers allowed') + ' (was ' + before + ')');
                this.onChange();
            }
        } catch (e) { this.log.warn('vehicle state: ' + (e && e.message || e)); }
    }

    /** No new layer now: off / parked (5 and lower), drive readiness starting (8) or ending (12), or a state we don't know. */
    hold() {
        const c = this.state;
        return this.known === false || (isNum(c) && (c <= 5 || c === 8 || c === 12));
    }
    /** Drop what is up: drive readiness ending (12) or off (5 and lower), by the last known state (as Redline). */
    drop() {
        const c = this.state;
        return isNum(c) && (c <= 5 || c === 12);
    }
    text() { return this.known === false ? JSON.stringify(this.raw) + ' (not known)' : isNum(this.state) ? String(this.state) : 'not seen'; }
    _key() { return this.drop() ? 'drop' : this.hold() ? 'hold' : 'free'; }
    stop() { clearTimeout(this.timer); }
}

/** Where one drive starts and ends (see the top). */
class DriveSpan {
    constructor(o) {
        o = o && typeof o === 'object' ? o : {};
        this.log = o.log || null;
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.uptime = typeof o.uptime === 'function' ? o.uptime : readUptime;
        this.on = false;             // a drive is open
        this.offSince = null;        // mono ms the signs stopped in the open drive
        this.wake = -Infinity;       // mono ms of the last tick before a sleep: what came before it is no sign
        this.jump = null;            // { off, tick, upVal, upMono, upAt }: the sleep watch
        this.warned = false;
    }

    /** One tick (see the top): 'start' | 'end:off' | 'end:sleep' | 'end:idle' | null. Never throws. */
    tick(input) {
        try { return this._tick(input && typeof input === 'object' ? input : {}); } catch (e) {
            if (!this.warned && this.log) { this.warned = true; try { this.log.warn('drive span: ' + (e && e.message || e)); } catch (x) { /* a log never stops it */ } }
            return null;
        }
    }

    _tick(x) {
        const t = this.mono(), wall = this.now();
        if (!isNum(t)) return null;
        if (this._slept(t, wall) && this.on) { this.on = false; this.offSince = null; return 'end:sleep'; }
        const fresh = (v, min, at) => isNum(v) && v > min && isNum(at) && at > this.wake && t - at <= CAR_FRESH_MS;
        const st = isNum(x.state) && isNum(x.stateAt) && x.stateAt > this.wake ? x.state : undefined;
        const off = isNum(st) && (st <= 5 || st === 12);
        if (this.on && off) { this.on = false; this.offSince = null; return 'end:off'; }
        const carOn = !off && (st === 7 || st === 8 || st === 10 || fresh(x.rpm, 300, x.rpmAt) || fresh(x.speed, 0.5, x.speedAt));
        if (!this.on) {
            if (!carOn) return null;
            this.on = true; this.offSince = null;
            return 'start';
        }
        if (carOn) { this.offSince = null; return null; }
        if (this.offSince === null) { this.offSince = t; return null; }
        const limit = MSA_LEVERS.indexOf(x.stage) >= 0 ? MSA_END_MS : IDLE_END_MS;
        if (t - this.offSince >= limit) { this.on = false; this.offSince = null; return 'end:idle'; }
        return null;
    }

    /** The head unit slept since the last tick (recorder.js _jumps, the same rule): the wall clock jumped or a minute
     *  went by between ticks, and /proc/uptime went on past mono. */
    _slept(t, wall) {
        const off = wall - t;
        const j = this.jump;
        if (!j) { this.jump = { off, tick: t, upVal: this._up(), upMono: t, upAt: t }; return false; }
        const offBefore = j.off, before = j.tick, gap = t - before;
        j.off = off; j.tick = t;
        const jumped = !isNum(off) || !isNum(offBefore) || Math.abs(off - offBefore) > JUMP_MS || gap > SLEEP_GAP_MS;
        if (!jumped && t - j.upAt < UPTIME_EVERY_MS) return false;
        const up = this._up();
        const dMono = t - j.upMono;
        const dUp = up !== null && j.upVal !== null ? (up - j.upVal) * 1000 : null;
        const sleep = (dUp !== null && dUp - dMono > SLEEP_DRIFT_MS) || gap > SLEEP_GAP_MS;
        j.upVal = up; j.upMono = t; j.upAt = t;
        if (sleep) this.wake = before;
        return sleep;
    }

    _up() {
        try { const s = this.uptime(); return isNum(s) ? s : null; } catch (e) { return null; }
    }
}
DriveSpan.IDLE_END_MS = IDLE_END_MS;
DriveSpan.MSA_END_MS = MSA_END_MS;
DriveSpan.MSA_LEVERS = MSA_LEVERS;
DriveSpan.CAR_FRESH_MS = CAR_FRESH_MS;
DriveSpan.JUMP_MS = JUMP_MS;
DriveSpan.SLEEP_DRIFT_MS = SLEEP_DRIFT_MS;
DriveSpan.SLEEP_GAP_MS = SLEEP_GAP_MS;
DriveSpan.UPTIME_EVERY_MS = UPTIME_EVERY_MS;

VehicleState.DriveSpan = DriveSpan;
module.exports = VehicleState;
