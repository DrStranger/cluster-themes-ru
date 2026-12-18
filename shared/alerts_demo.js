'use strict';
/**
 * alerts_demo.js - "Show BMW warnings" (the centre-screen page's More > Demo): about a minute of BMW's own warnings on
 * the cluster theme, one after another, while the car is parked, so an owner sees how the theme draws them before one
 * comes for real: the collision warnings (a car ahead, early and urgent, a pedestrian, an animal, cross traffic), the
 * driving assistant's (take the wheel, the evasive steering aid, take over) and two Check Control messages (amber, then
 * red with the amber one still listed). Our own code and script, after demo_script.js.
 *
 *   const show = new AlertsDemo(alerts, car, log, hooks);   // alerts: the cluster's BmwAlerts; car: the kit's Car (the
 *                                                           // REAL one, never the drive demo's stand-in)
 *   show.start(at) -> true, or false unless parked; show.stop(why, key); show.playing(); show.left() ms;
 *   show.step() -> { i, n, id, title } (the step on now, or the next one in a pause), null when it doesn't play;
 *   show.note() -> the notification now ({ kind, red, head, title, sub }) or null in a pause; show.ended() -> { why, at }
 *
 * The texts are not written here: each step is a signal as the car sends it, turned into the notification by
 * bmw_alerts.js's own functions (assistWarning, ccNote), so the demo shows what a real warning would. There is
 * no cyclist: BMW's warn-brake coordinator has no symbol for one (bmw_alerts.js WBK_SYMBOLS). The Check Control names
 * are plain words of ours, without a number (the car's own come from its cluster): ccNote says where to read it.
 *
 * Safety: it only starts while the car is parked by its OWN data (never the drive demo's), as the page's HUD probe
 * (hud_probe.js) asks: the lever in P (the gearbox's own stage) and under 3 km/h (a speed marked invalid right after
 * driving counts as moving, car.js moving()); it stops at once when either goes (the lever out of P, 3 km/h). A car
 * that never says where its lever is (no gearbox signal on that unit: not yet seen on a car) counts as parked on its
 * own valid speed under 3 km/h alone (and no gear in, if it says its gear), so the show still works there; no speed at
 * all is never standing. It ends by itself after
 * SHOW_MS, timed by a clock the head unit's time fixes never move (process.hrtime, as car.js), and is never resumed
 * after a restart (nothing is saved). It only puts its notification into alerts.now(), behind the car's own: a real
 * warning shows first, and stops the show for good (bmw_alerts.js stops it the moment the signal comes; the tick
 * checks again). It stops when "BMW warnings inside the theme" is switched off and when the cluster can't show it
 * (hooks.why(): the theme off, Maps on cluster / another app / BMW holding the cluster, the cluster not drawing or the
 * car switching off, a theme without the alert block, the DEMO tag not on the cluster). It reads no names, writes no
 * file, sends nothing to the car, makes no sound, and logs only "alerts demo: playing / stopped (why)". hud.js keeps
 * the DEMO tag lit while it plays.
 *
 * hooks: { why() -> null while the cluster can show it, else why not ('off', 'held', 'notready', 'noWidgets',
 *          'notag': hud.js _alertsDemoWhy; it stops the show), change() -> called when it starts, stops or moves to
 *          the next step (the status line, the page) }
 * show.parkedWhy() -> null (parked), 'moving' or 'notP'; show.ended() -> { why (the log's words), key (the page's:
 * 'moving', 'notP', 'end', 'alertsOff', 'real', a hooks.why() key, 'rebuild' (hud.js made the theme's layers anew: its
 * box would be up before its DEMO tag), 'drive', 'stop', 'app', 'error'), at (Date.now()),
 * ago (ms since, by the steady clock) }
 *
 * A second show of other steps (0.33.0, the cameras' «Показать на приборке»): new AlertsDemo(alerts, car, log, hooks, opts)
 * with opts { name (its log lines: '<name>: playing' / '<name>: stopped (why)'), steps ([{ id, from, to, note }], or a
 * function giving them at each start: ready notifications), showMs, ownSwitch (it plays with «Предупреждения BMW внутри
 * темы» off: hooks.why() says why it can't instead) }. It takes alerts.demo only while it plays (and gives it back to the
 * one before it at its stop); a refused start is not logged (the page says why). Without opts all as in 0.32.
 *
 * Plain Node 8 (the car's 8.16.2).
 */
const BmwAlerts = require('./bmw_alerts');

const START_KMH = 3;              // starts only under this (the car's own speed)
const TICK_MS = 100;
const JUMP_MS = 1000;             // a jump to a step (the bench's screenshots) lands this far into it

const wbk = (mode, symbol) => ({ warnBrakeCoordinator: { modeWBK: mode, symbolWBK: symbol } });
const PRE = 'LDM_WBK_MODE_PREWARNING', WARN = 'LDM_WBK_MODE_WARNING';
/**
 * The script: [id, from ms, to ms, the signal]. Each warning 4.5-5.5 s with 1.5 s between, but the car ahead goes from
 * the early warning straight into the urgent one, as it does on the road. signal: functionalLibraryData as the car
 * sends it, or { cc: { name, red }, more } for a Check Control message.
 */
const SCRIPT = [
    ['carEarly', 0, 5000, wbk(PRE, 'COLLISION_WARNING_VEHICLE')],
    ['car', 5000, 10000, wbk(WARN, 'COLLISION_WARNING_VEHICLE')],
    ['person', 11500, 16000, wbk(WARN, 'PERSON_MIDDLE_NEAR')],
    ['animal', 17500, 22000, wbk(PRE, 'ANIMAL_RIGHT')],
    ['cross', 23500, 28000, wbk(WARN, 'CROSSTRAFFIC_LEFT')],
    ['wheel', 29500, 34000, { trafficJamAssist: { steeringWheel: 'LDM_STW_RED' } }],
    ['evade', 35500, 40000, { trafficJamAssist: { staESA: 'LDM_ESA_WARNING_ON' } }],
    ['takeover', 41500, 46000, { ldmSymColor: 'LDM_CRITICAL' }],
    ['ccAmber', 47500, 52500, { cc: { name: 'Давление в шинах', red: false }, more: 0 }],
    ['ccRed', 52500, 58000, { cc: { name: 'Давление масла двигателя', red: true }, more: 1 }],
];
const SHOW_MS = 59000;

/** The notification a signal gives on the real path (bmw_alerts.js now()). */
function noteOf(signal) {
    if (signal.cc) return BmwAlerts.ccNote(null, signal.cc, signal.more || 0);
    const w = BmwAlerts.assistWarning(signal);
    return w ? Object.assign({ red: true }, w) : null;
}
const STEPS = SCRIPT.map((s, i) => ({ i, id: s[0], from: s[1], to: s[2], signal: s[3], note: noteOf(s[3]) }));

/**
 * The bench's fixed notifications (BENCH_FAKE_ALERT, POST /api/bench/alert: a layout's screenshot without the demo):
 * a step's id, or one of these names. cross_right: the longest title («Поперечное движение справа»), to check a fit.
 */
const FIXED = {
    prewarning: 'carEarly', collision: 'car', pedestrian: 'person', animal: 'animal', cross: 'cross', wheel: 'wheel', evade: 'evade',
    takeover: 'takeover', cc_amber: 'ccAmber', cc_red: 'ccRed',
};
function fixed(name) {
    const k = String(name || '').trim();
    if (!k || k === 'off' || k === 'none') return null;
    if (k === 'cross_right') return noteOf(wbk(WARN, 'CROSSTRAFFIC_RIGHT'));
    const id = FIXED[k] || k, s = STEPS.find((x) => x.id === id);
    return s ? Object.assign({}, s.note) : undefined;      // undefined: no such name
}

/** The ms a jump to step `which` (its index, or its id) starts at, or null for no such step. */
function stepAt(which) {
    const s = typeof which === 'number' ? STEPS[which] : STEPS.find((x) => x.id === which);
    return s ? s.from + Math.min(JUMP_MS, (s.to - s.from) / 2) : null;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// a clock the head unit's time fixes never move (Date.now() jumps both ways when GPS or the network sets the time): a
// jump back would keep the show "playing" for as long, one forward would skip steps (car.js mono)
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
// the page's key for each stop (ended().key) by the words the log says
const STOP = {
    moving: 'the car moved', notP: 'the lever left P', end: 'the end', alertsOff: 'BMW warnings switched off', real: 'a real BMW warning',
    off: 'the cluster theme is off', held: 'another app or BMW holds the cluster', notready: 'the cluster is not drawing',
    noWidgets: 'the theme draws no BMW warnings', notag: 'the DEMO tag is not on the cluster', rebuild: 'the theme was rebuilt',
    error: 'error',
    // 0.33.0, the cameras' show (opts.ownSwitch): its own switch and «Показывать на»
    camsOff: 'the cameras switched off', notCluster: 'the cameras are not shown on the cluster',
};

class AlertsDemo {
    constructor(alerts, car, log, hooks, opts) {
        this.alerts = alerts; this.car = car; this.log = log; this.hooks = hooks || {};
        this.on = false; this.t0 = 0; this.timer = null; this.at = -1; this.last = null;
        // 0.33.0: another show (opts, see the top); without opts this one is BMW's, as in 0.32
        this.opts = opts && typeof opts === 'object' ? opts : null;
        this.name = this.opts && this.opts.name ? String(this.opts.name) : 'alerts demo';
        this.ownSwitch = !!(this.opts && this.opts.ownSwitch);
        this.steps = STEPS;
        this.showMs = this.opts && typeof this.opts.showMs === 'number' && this.opts.showMs > 0 ? this.opts.showMs : SHOW_MS;
        this.prev = null;
        if (this.opts) this._steps(); else alerts.demo = this;
    }

    /** The steps of an opts show (at its start: a function gives them in the page's language then). */
    _steps() {
        try {
            const s = typeof this.opts.steps === 'function' ? this.opts.steps() : this.opts.steps;
            this.steps = Array.isArray(s) ? s.map((x, i) => ({ i, id: x.id, from: x.from, to: x.to, note: x.note || null })) : [];
        } catch (e) { this.steps = []; }
    }

    /**
     * Why the car doesn't count as parked now, by its own data: 'moving' (3 km/h or more, or a speed marked invalid
     * right after driving: car.js moving()), 'notP' (the lever in D, N or R; or the car has said nothing of its lever
     * and has no valid speed either: no speed at all is no proof of standing); null: parked (the lever in P, or no
     * lever from the car at all and its own valid speed under 3 km/h).
     */
    parkedWhy() {
        if (this.car.moving(START_KMH)) return 'moving';
        const live = this.car.live || {};
        if (live.stage === 'P') return null;
        if (live.stage !== undefined) return 'notP';
        // no lever from the car: its own valid speed under 3 km/h, and no gear in (a gear without a stage: in drive)
        if (typeof live.gear === 'number' && live.gear !== 0) return 'notP';
        return typeof live.speed === 'number' && live.speed < START_KMH ? null : 'notP';
    }
    standing() { return this.parkedWhy() === null; }
    playing() { return this.on; }
    /** ms into the show (the steady clock) */
    _ms() { return mono() - this.t0; }
    /** ms left, or 0 */
    left() { return this.on ? Math.max(0, this.showMs - this._ms()) : 0; }
    /** The last stop: { why, key, at, ago } (see the top), or null. */
    ended() { return this.last ? Object.assign({ ago: mono() - this.last.mono }, this.last) : null; }

    /** The step on now, else the next one (in a pause), else the last: { i, n, id, title }; null when it doesn't play. */
    step() {
        if (!this.on) return null;
        const ms = this._ms(), steps = this.steps;
        const s = steps.find((x) => ms < x.to) || steps[steps.length - 1];
        if (!s) return null;
        return { i: s.i, n: steps.length, id: s.id, title: s.note ? s.note.title : '' };
    }

    /** The notification now, or null between steps (a copy: nobody changes the script's). */
    note() {
        if (!this.on) return null;
        const ms = this._ms();
        const s = this.steps.find((x) => ms >= x.from && ms < x.to);
        return s && s.note ? Object.assign({}, s.note) : null;
    }

    /** at: ms into the show to start at (the bench's screenshots), else from the beginning (clamped: AlertsDemo.clampAt). */
    start(at) {
        if (this.on) return true;
        const why = this.parkedWhy();
        if (why) {
            if (!this.opts) this.log.info(why === 'moving' ? 'alerts demo: not while the car moves' : 'alerts demo: not unless the lever is in P');
            return false;
        }
        if (this.opts) {
            this._steps();
            if (!this.steps.length) return false;
            this.t0 = mono() - clamp(Number(at) || 0, 0, Math.max(0, this.showMs - 1000));
            // it takes the box's demo place while it plays (BMW's show gets it back at the stop)
            if (this.alerts.demo !== this) { this.prev = this.alerts.demo; this.alerts.demo = this; }
        } else {
            this.t0 = mono() - AlertsDemo.clampAt(at);
            this.alerts.demo = this;
        }
        this.on = true; this.at = -1; this.last = null;
        this.log.info(this.opts ? this.name + ': playing' : 'alerts demo: playing (' + SHOW_MS / 1000 + ' s, ' + STEPS.length + ' warnings)');
        clearInterval(this.timer);
        this.timer = setInterval(() => { try { this._tick(); } catch (e) { this.log.warn(this.name + ': ' + e); this.stop(STOP.error, 'error'); } }, TICK_MS);
        this._changed();
        return true;
    }

    /** why: the log's words; key: the page's (ended().key; by default the one STOP names with these words, else 'stop'). */
    stop(why, key) {
        if (!this.on) return;
        this.on = false;
        clearInterval(this.timer); this.timer = null;
        const words = why || 'stop';
        const k = key || Object.keys(STOP).find((x) => STOP[x] === words) || 'stop';
        this.last = { why: words, key: k, at: Date.now(), mono: mono() };
        if (this.opts && this.alerts.demo === this) { this.alerts.demo = this.prev; this.prev = null; }
        this.log.info(this.name + ': stopped (' + words + ')');
        this._changed();
    }

    _changed() { try { if (this.hooks.change) this.hooks.change(); } catch (e) { this.log.warn(this.name + ' change: ' + e); } }

    _tick() {
        const ms = this._ms();
        // the real car leaving P or moving ends it at once (a warning that isn't real must never show on the road)
        const parked = this.parkedWhy();
        if (parked) return this.stop(STOP[parked], parked);
        if (ms >= this.showMs) return this.stop(STOP.end, 'end');
        if (!this.ownSwitch && !this.alerts.enabled()) return this.stop(STOP.alertsOff, 'alertsOff');
        // a real one, even with «Предупреждения BMW внутри темы» off for the cameras' own show (BMW always first)
        if (this.ownSwitch ? this.alerts._real() : this.alerts.realNow()) return this.stop(STOP.real, 'real');
        const away = this.hooks.why ? this.hooks.why() : null;
        if (away) return this.stop(STOP[away] || String(away), String(away));
        const st = this.step(), i = st ? st.i : -1;
        if (i !== this.at) { this.at = i; this._changed(); }
    }
}

/** A start point (ms; the bench's "at") as start() takes it: 0 .. SHOW_MS - 1000. */
AlertsDemo.clampAt = (at) => clamp(Number(at) || 0, 0, SHOW_MS - 1000);
AlertsDemo.SHOW_MS = SHOW_MS;
AlertsDemo.START_KMH = START_KMH;
AlertsDemo.STOP = STOP;
AlertsDemo.STEPS = STEPS;
AlertsDemo.SCRIPT = SCRIPT;
AlertsDemo.fixed = fixed;
AlertsDemo.FIXED = FIXED;
AlertsDemo.stepAt = stepAt;
module.exports = AlertsDemo;
