'use strict';
/**
 * recorder.js - Cat Clusters 0.29.0 «Самописец», the trip recorder: every ~100 ms of a trip one row of the car's values
 * (rec_signals.js), 60 s to a segment (rec_format.js), segments queued on the flash (rec_store.js) and sent to the
 * owner's server by the uploader (rec_upload.js, given to the constructor).
 *
 *   const link = TripRecorder.uplink({ dataDir, spec, log, Uploader, tripOpen });   // { store, up }: never throws, no disk
 *   const rec = new TripRecorder({ hub, settings, log, dataDir, spec, Uploader, clock, store: link.store, uplink: link.up });
 *                                           // never throws, touches no disk (without store + uplink: made as uplink() does)
 *   en.hud.recHooks = rec.hooks();          // { want(id), put(id, v), poll(poller) }: hud.js _startDme
 *   rec.start();                            // after the engines' start
 *   process.on('exit', () => rec.stop());   // the open segment, written synchronously
 *   rec.view(); rec.onChange(fn);           // the page (shared/page_recorder.js; the shape: view() below)
 *   rec.setHost(text); rec.forget(); rec.reconnect(); rec.sendNow(); rec.wipe(); rec.pageOpen(bool); rec.carId; rec.store
 *   rec.addRun(run);                        // a finished run (shared/runs.js, main.js runs.onRun): meta.runs
 *   rec.setTurnSource(fn);                  // 0.36: fn() -> the route's next turn (waze.js turnNow()) or null, read each
 *                                           // tick while on: the turn columns (rec_signals.js turnTick)
 *
 * The setting "recOn" (off by default): off, the recorder is idle: no timer, every SOME/IP handler and hook returns at
 * once (the seven notify-only fields' handlers keep the struct first: one assignment), the new GPS interfaces are never
 * watched. The store starts when the recorder is first on (or at start when
 * data/rec is there from before, or when a server is set), so a car that never had it on keeps no folder.
 *
 * Trips. carOn: the vehicle state 7, 8 or 10, or an rpm over 300 or a speed over 0.5 km/h notified within the last 5 s
 * (a held value alone never keeps a trip open: fields are notified on change, and a car switched off may send no
 * last 0). A known switch-off state (5 and lower, 12) is never carOn. A trip starts when carOn; it ends
 *   'end'      at a switch-off state, or after 120 s without carOn (10 min while the lever is held in D, R, N or M and
 *              VehicleInformation is there: an auto start/stop halt at a crossing must not split the drive);
 *   'sleep'    when the head unit slept (S3): /proc/uptime went on, the process's monotonic clock did not;
 *   'provider' when CDS, Vehicle2 or KombiIF is gone: from 2 s after the loss and for 20 s (S3 follows 26-32 s after
 *              KombiIF goes at a switch-off), as soon as no fresh speed and nothing else says the car is on; while
 *              something does, the segment is cut (once per loss, at most once in 10 s);
 *   'off'      the setting turned off;  'exit' the process ends.
 * Back on after off, nothing held from before is trusted (the handlers returned at once, so a provider gone or a sleep
 * in between went unseen): every cell empties, the fields with a getter are read again, and those with
 * none (notified on change only: gear, lever, program, allowed revs, outside temperature, vehicle state) take back
 * their last notification when it came since the last sleep and their provider is there (their handlers keep it even
 * while off). After a sleep the same, but only what came after the wake.
 * A segment is cut ('time') after 60 s, at a wall clock set ('clock': the next one takes the new offset; also when the
 * clock becomes trusted), at sendNow() ('cut') and at a provider's loss while moving ('provider'). The trip's last
 * segment says final; a segment with no row is never written (a trip ending right after a cut gets one row at its end).
 * Time: utc_ms = mono_ms + the segment's off_ms (Date.now() - mono at its start, while the clock is at or past
 * 2026-01-01), empty before; tz_min: the car's local time (opts.clock, shared/car_clock.js) as each segment opens, null
 * while it is not known (no clock, or the car has not said its time yet): a new offset is the next segment's, no cut.
 *
 * The GPS watch breaker (R1's residual risk, rec_signals.js): data/rec/.newwatch (the app's version) is written just
 * before Positioning and GPSData are queued and removed once both settled. Still there at the next start (an init
 * that never settled holds kit/runtime/signals.js's one native queue: the engine units, nav, the warnings watch, until
 * the app restarts): they are not watched in that run (view().watch 'skipped', gps 'none'); turning recording off or
 * on then removes it (tried again at the next start), as does another app version. A watch queued and not settled
 * after 30 s: view().watch 'hung' (the developer line says what waits).
 * The cameras' breaker (0.33.0, shared/position.js: <data>/.cams-poswatch, the same kind of file for the same two
 * interfaces): when the recorder's own is not there and that one has this version, they are not watched either (a hang
 * of theirs must not come back through the recorder); turning recording off or on then removes it too.
 *
 * The link (0.33.0): TripRecorder.uplink(opts) makes the store and the uploader with exactly the arguments the recorder
 * always gave them; main.js makes them so, hands them to the recorder (opts.store + opts.uplink) and to the cameras.
 * Without both the recorder makes them the same way itself.
 *
 * Runs (0.31.0): the process's run timer (shared/runs.js) hands every finished 0-100 and 80-120 to addRun (main.js);
 * while recording is on and a trip is open each is kept (only rec_format RUN.KINDS, only its meta fields) for the next
 * segment that closes, whose meta carries them as "runs" (rec_format cleanMeta), at most RUN.MAX_IN_META: a ninth one
 * pushes the oldest out (one log line a trip); one the receiver would refuse (rec_format cleanRun) is left out with a
 * warning. Its m0 may lie in an earlier segment of the same boot: the receiver matches runs by mono_ms. Off, or no trip
 * open: nothing is kept. addRun never throws, writes nothing, and is quick.
 *
 * Privacy: no coordinate, place name, server key, server.json or request header ever reaches a log line, the view or
 * the page; the log gets shapes and counts (rec_signals.js), and process.versions once.
 * Every handler, hook and timer body sits in a try: an uncaught throw ends the app, and on the car that wipes data/.
 * Plain Node 8 (the car's 8.16.2); core modules only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./rec_format');
const RecStore = require('./rec_store');
const RecSignals = require('./rec_signals');

const TICK_MS = 100;
const SEGMENT_MS = 60000;
const IDLE_END_MS = 120000;
const CAR_FRESH_MS = 5000;        // carOn: an rpm or speed notification at most this old
const GATE_RPM_MS = 2000;         // want(): the engine runs (an rpm over 300 at most this old)
const FES_STALE_MS = 3000;        // want('boost'): the sport display's boost this old or none
const BOOST_ASK_MS = 400;         // ... then asked at each of hud.js's 400 ms ticks
const JUMP_MS = 1000;             // Date.now() - mono moved more than this between two ticks: the wall clock jumped
const SLEEP_DRIFT_MS = 5000;      // /proc/uptime went on this much more than mono: a sleep
const SLEEP_GAP_MS = 60000;       // two ticks this far apart by mono: a sleep too (a stalled loop never stalls this long)
const UPTIME_EVERY_MS = 10000;
const PROVIDER_MS = 2000;         // a provider gone this long counts (S7)
const PROVIDER_CUT_MS = 10000;    // ... and cuts at most once in this
const PROVIDER_END_MS = 20000;    // ... and ends the trip (car off) up to this long after the loss: before S3 (26-32 s)
const MSA_END_MS = 600000;        // the idle end while the lever is held in a drive position (auto start/stop)
const MSA_LEVERS = ['D', 'R', 'N', 'M'];
const GPS_MS = 60000;             // view().gps: a position within this is 'ok'; none for this long of a trip is 'none'
const RATES_MS = 60000;
const CPU_MS = 600000;
const LOG_EVERY_MS = 600000;
const CHANGE_MS = 1000;           // onChange at most once a second
const COLS = F.LEAD_COLS.length + F.COLUMNS.length;
const UP_STATES = ['none', 'noserver', 'offline', 'hotspot', 'notrouted', 'clock', 'dns', 'tls', 'pairing', 'refused', 'sending', 'idle', 'retry', 'full'];
const HOST_WHY = ['latin', 'format', 'https', 'none'];
const NEW_MARK = '.newwatch';     // the GPS watch breaker in data/rec (see the top)
const CAMS_MARK = '.cams-poswatch';   // the cameras' GPS watch breaker in data/ (shared/position.js)
/** The recorder's own pace of each engine-unit value (rec_format COLUMNS: uds / pace); 0: it never asks. */
const PACE = {};
F.COLUMNS.forEach((c) => { if (c.uds && c.uds !== 'boost') PACE[c.uds] = c.pace > 0 ? c.pace : 0; });

const isNum = (v) => typeof v === 'number' && isFinite(v);
const intIn = (v, lo, hi) => (typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi ? v : null);
const short = (iface) => String(iface).split('.').pop();
const signed = (x) => (x >= 0 ? '+' : '') + (Math.round(x * 10) / 10);
const NOOP_HOOKS = Object.freeze({ want: () => 0, put: () => {}, poll: () => {} });

function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }
function hrUs(t0) { const d = process.hrtime(t0); return d[0] * 1e6 + d[1] / 1e3; }
function readUptime() {
    try {
        const s = parseFloat(String(fs.readFileSync('/proc/uptime', 'utf8')).split(' ')[0]);
        return isNum(s) && s >= 0 ? s : null;
    } catch (e) { return null; }
}
function readBootId() {
    try { return String(fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8')); } catch (e) { return ''; }
}

class TripRecorder {
    /**
     * The link (0.33.0): the store (data/rec) and the uploader, made with exactly the arguments the recorder gives them
     * (opts as the constructor's: dataDir, spec, log, Uploader, fs, store; tripOpen: () -> bool, whether the recorder's
     * trip is open). -> { store, up } (up null without an Uploader, a data folder, or when its constructor threw; store
     * null only when it could not be made). Never throws; touches no disk.
     */
    static uplink(opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        const log = o.log && typeof o.log === 'object' ? o.log : null;
        const err = typeof o.err === 'function' ? o.err : (kind, e) => {
            try {
                const what = e && e.code ? e.code : e && e.message ? String(e.message).split('\n')[0].slice(0, 160) : String(e).slice(0, 160);
                if (log && typeof log.warn === 'function') log.warn('rec: ' + kind + ': ' + what);
            } catch (x) { /* the log never stops it */ }
        };
        const out = { store: null, up: null };
        try {
            const dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : null;
            const diskOk = !!o.store || dataDir !== null;
            const spec = o.spec && typeof o.spec === 'object' ? o.spec : {};
            const version = typeof spec.version === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(spec.version) ? spec.version : '0';
            const cfg = (spec.config && spec.config.recorder) || {};
            const cap = intIn(cfg.capBytes, RecStore.MIN_CAP, 1e10) || RecStore.DEFAULT_CAP;
            const store = o.store || new RecStore({ dataDir: dataDir || '.', capBytes: cap, version, log, fs: o.fs });
            out.store = store;
            // no data folder: nothing is ever written, so nothing to send either (server.json would land in the cwd)
            if (typeof o.Uploader === 'function' && diskOk) {
                try {
                    out.up = new o.Uploader({ store, carId: () => (store && store.car) || null, dataDir, log, version, config: cfg, tripOpen: o.tripOpen });
                } catch (e) { out.up = null; err('uploader', e); }
            }
        } catch (e) { err('uplink', e); }
        return out;
    }

    /**
     * opts: hub (shared/signal_hub.js), settings (the kit's store: recOn, autoStart), log (tagged '[rec]'),
     * dataDir (the app's data folder), spec (app.json: version, config.recorder { capBytes, segmentMs, idleEndMs }),
     * Uploader (require('./rec_upload') or null), clock (shared/car_clock.js: tz_min; null or none: tz_min null). Tests only: now, mono, setTimeout, clearTimeout, uptime() (s | null),
     * bootId (text or a function), random(bytes) -> hex, fs, store (a RecStore-like object). store + uplink (0.33.0):
     * the link TripRecorder.uplink() made (main.js); uplink alone is not taken. Never throws; touches no disk; its
     * hub.watch calls are made here, at once.
     */
    constructor(opts) {
        this.broken = false;
        this.started = false;
        this.stopped = false;
        this._logged = Object.create(null);
        try { this._init(opts && typeof opts === 'object' ? opts : {}); } catch (e) {
            this.broken = true;
            this._err('constructor', e);
        }
    }

    _init(o) {
        this.hub = o.hub || null;
        this.settings = o.settings && typeof o.settings.get === 'function' ? o.settings : null;
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.clock = o.clock && typeof o.clock.offset === 'function' ? o.clock : null;
        this.dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : null;
        // no data folder (and no store given): nothing is ever written (the store is never started)
        this.diskOk = !!o.store || this.dataDir !== null;
        const spec = o.spec && typeof o.spec === 'object' ? o.spec : {};
        this.version = typeof spec.version === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(spec.version) ? spec.version : '0';
        const cfg = (spec.config && spec.config.recorder) || {};
        this.segmentMs = intIn(cfg.segmentMs, 5000, 600000) || SEGMENT_MS;
        this.idleEndMs = intIn(cfg.idleEndMs, 10000, 3600000) || IDLE_END_MS;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.uptime = typeof o.uptime === 'function' ? o.uptime : readUptime;
        this.bootIdFn = typeof o.bootId === 'function' ? o.bootId : typeof o.bootId === 'string' ? () => o.bootId : readBootId;
        this.random = typeof o.random === 'function' ? o.random : (n) => crypto.randomBytes(n).toString('hex');
        this.fs = o.fs || fs;
        // the link: main.js's (opts.store with opts.uplink), else made here as TripRecorder.uplink makes it
        const link = o.uplink && o.store ? { store: o.store, up: o.uplink }
            : TripRecorder.uplink({ dataDir: this.dataDir, spec, log: this.log, fs: o.fs, store: o.store, Uploader: o.Uploader, tripOpen: () => !!this.trip,
                err: (kind, e) => this._err(kind, e) });
        if (!link.store) throw new Error('no store');
        this.store = link.store;
        this.on = this._recOn();
        this.boot = '';
        this.trip = null;                 // { id, seq, startMono, startUtc, offSince, segs }
        this.seg = null;                  // { seq, mono0, mono1, off, clock, tz, lines }
        this.timer = null;                // the 100 ms beat (a setTimeout re-armed each time: _beat)
        this.due = NaN;                   // mono ms the next beat is planned for
        this.jump = null;                 // the jump watch: { off, tick, upVal, upMono, upWall, upAt }
        this.prov = {};                   // a trip provider gone: iface -> { lostAt, cut, done }
        this.provCutAt = -Infinity;
        this.lostMark = 0;                // the store's lostSegs at the trip's start (view().full)
        this.storeOn = false;
        this.poller = null;               // hud.js's DidPoller (hooks.poll): woken at each trip's start
        this.listeners = [];
        this.chTimer = null;
        this.chLast = -Infinity;
        this.viewAt = -Infinity;
        this.ratesAt = -Infinity;
        this.cpu = { at: -Infinity, n: 0, us: 0, maxUs: 0, segN: 0, segUs: 0 };
        this.gpsWas = null;
        this.turnFn = null;               // setTurnSource: the route's next turn (the turn columns)
        this.newSkipped = false;          // the breaker: Positioning and GPSData not watched this run
        this.camsSkip = false;            // ... because of the cameras' breaker (<data>/.cams-poswatch)
        this.sig = new RecSignals({
            hub: this.hub, log: this.log, mono: this.mono, now: this.now, active: () => this.on,
            err: (kind, e) => this._err(kind, e), setTimeout: this.setTimeout, clearTimeout: this.clearTimeout,
            onLost: (iface, t) => this._lost(iface, t), onBack: (iface) => { delete this.prov[iface]; },
            newQueue: () => this._mark(true), newDone: () => { this._mark(false); this._changed(); }, newHung: () => this._changed(),
        });
        this._hooks = Object.freeze({
            want: (id) => { try { return this._want(id); } catch (e) { this._err('want', e); return 0; } },
            put: (id, v) => {
                if (!this.on) return;
                try { this.sig.put(id, v, this.mono()); } catch (e) { this._err('put', e); }
            },
            poll: (p) => { this.poller = p && typeof p === 'object' ? p : null; },
        });
        // the link's uploader (none without a data folder: server.json would land in the cwd)
        this.up = link.up || null;
        try { if (this.up && typeof this.up.onChange === 'function') this.up.onChange(() => this._changed()); } catch (e) { this._err('uploader onChange', e); }
        try {
            if (this.settings && typeof this.settings.onChange === 'function') {
                this.settings.onChange((key) => {
                    try {
                        if (key === 'recOn') this._recOnChanged();
                        else if (key === 'autoStart') this._changed();
                    } catch (e) { this._err('setting', e); }
                });
            }
        } catch (e) { this._err('settings onChange', e); }
        // the existing interfaces at once, in the engines' pass: their fields join the one subscription per interface
        if (this.hub && typeof this.hub.watch === 'function') this.sig.watchCore();
    }

    /* ---------------- the outside ---------------- */

    /** The hooks hud.js's _startDme uses: { want(id) -> ms | 0, put(id, v), poll(poller) }. Never throw. */
    hooks() { return this._hooks || NOOP_HOOKS; }

    /** The route's next turn for the turn columns (0.36): fn() -> waze.js turnNow() or null, read each tick while on. */
    setTurnSource(fn) { this.turnFn = typeof fn === 'function' ? fn : null; }

    /**
     * A finished run (shared/runs.js onRun): kept for the meta of the open trip's next closed segment, while recording
     * is on and a trip is open (RUN.KINDS only, its meta fields only; the ninth pushes the oldest out, one log line a
     * trip). Never throws, synchronous, writes nothing.
     */
    addRun(run) {
        try {
            if (this.broken || this.stopped || !this.on || !this.trip) return;
            if (!run || typeof run !== 'object' || F.RUN.KINDS.indexOf(run.k) < 0) return;
            // its meta fields only, as the receiver checks them (rec_format cleanRun): a bad one is never written
            const item = F.cleanRun({ k: run.k, t: run.t, m0: run.m0, m1: run.m1, n: run.n, hz: run.hz, gap: run.gap, q: run.q, mode: run.mode,
                g0: run.g0 === undefined ? null : run.g0, g1: run.g1 === undefined ? null : run.g1 });
            if (!item) { this._say('warn', 'rec: a ' + run.k + ' run left out of the meta (not as rec_format RUN wants it)'); return; }
            const list = Array.isArray(this.trip.runs) ? this.trip.runs : (this.trip.runs = []);
            list.push(item);
            if (list.length > F.RUN.MAX_IN_META) {
                list.shift();
                if (!this.trip.runsCut) {
                    this.trip.runsCut = true;
                    this._say('info', 'rec: more than ' + F.RUN.MAX_IN_META + ' runs for one segment: the oldest left out');
                }
            }
        } catch (e) { this._err('addRun', e); }
    }

    /** After the engines' start: process.versions once, the boot id, the store (when on or used before), the timer. */
    start() {
        if (this.started || this.broken) return;
        this.started = true;
        try {
            const v = process.versions || {};
            this._say('info', 'rec: node ' + (v.node || '?') + ', openssl ' + (v.openssl || '?') + ', v8 ' + (v.v8 || '?') + ', uv ' + (v.uv || '?') + ', zlib ' + (v.zlib || '?'));
            let b = '';
            try { b = String(this.bootIdFn() || '').trim().toLowerCase(); } catch (e) { b = ''; }
            this.boot = /^[0-9a-f-]{1,64}$/.test(b) ? b : '';
            let had = false;
            try { had = this.diskOk && !!this.store.dir && this.fs.existsSync(this.store.dir); } catch (e) { had = false; }
            if (this.on || had) this._startStore();
            this._readMark();
            if (this.on) this._goOn(false);
            this._say('info', 'rec: ' + (this.on ? 'on' : 'off') + (this.up ? '' : ', no uploader'));
        } catch (e) { this._err('start', e); }
    }

    /** At the process's exit: the open trip's segment (final, 'exit') and everything waiting, written synchronously. */
    stop() {
        if (this.stopped || this.broken) return;
        this.stopped = true;
        try {
            if (this.timer) { this.clearTimeout(this.timer); this.timer = null; }
            if (this.chTimer) { this.clearTimeout(this.chTimer); this.chTimer = null; }
            let seg = null;
            if (this.trip) {
                const t = this.mono(), wall = this.now();
                if (!this.seg) this._row(t, wall);
                seg = this._closeSeg('exit', true);
                this.trip = null;
            }
            if (this.storeOn) {
                const r = this.store.flushSync(seg);
                if (r && r.error) this._err('exit flush', null, 'the exit flush: ' + r.error);
            }
        } catch (e) { this._err('stop', e); }
        try { if (this.up && typeof this.up.stop === 'function') this.up.stop(); } catch (e) { this._err('uploader stop', e); }
    }

    /** The car id the store writes into every segment (car-xxxxxx), null before the store has started. */
    get carId() { return (this.store && this.store.car) || null; }

    /** fn() when view() changed; at most once a second (also once a second while a trip runs). Returns an unsubscribe. */
    onChange(fn) {
        if (typeof fn !== 'function' || !this.listeners) return () => {};
        this.listeners.push(fn);
        return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); };
    }

    /** The page's server address: { ok: true } or { ok: false, why: 'latin' | 'format' | 'https' | 'none' }. */
    setHost(text) {
        try {
            if (!this.up || typeof this.up.setHost !== 'function') return Promise.resolve({ ok: false, why: 'none' });
            this._startStore();          // server.json lives in data/rec
            return Promise.resolve(this.up.setHost(text)).then((r) => {
                if (r && r.ok === true) return { ok: true };
                return { ok: false, why: r && HOST_WHY.indexOf(r.why) >= 0 ? r.why : 'none' };
            }, (e) => { this._err('setHost', e); return { ok: false, why: 'none' }; });
        } catch (e) { this._err('setHost', e); return Promise.resolve({ ok: false, why: 'none' }); }
    }

    /** «Отключить от сервера»: the uploader forgets the server; the queue stays. */
    forget() { return this._upCall('forget'); }

    /** «Подключить заново» (refused): a new key, the same server, a new code (the uploader's reconnect). */
    reconnect() { return this._upCall('reconnect'); }

    /** «Отправить сейчас»: the open segment is closed now ('cut') and the uploader tries at once. */
    sendNow() {
        try {
            if (this.trip && this.seg && this.seg.lines.length) this._cut('cut');
            if (this.up && typeof this.up.kick === 'function') this.up.kick();
            this._changed();
        } catch (e) { this._err('sendNow', e); }
    }

    /** «Стереть всё»: the open segment's rows are dropped (the trip goes on), then everything on the flash. */
    wipe() {
        try {
            this.seg = null;
            this.sig.takeUpd();
            if (!this.storeOn) return Promise.resolve({ ok: true, error: null });      // nothing on the flash
            return Promise.resolve(this.store.wipe()).then((r) => {
                this.lostMark = 0;
                this._changed();
                return r && typeof r === 'object' ? { ok: r.ok === true, error: r.ok === true ? null : r.error || 'write' } : { ok: false, error: 'write' };
            }, (e) => { this._err('wipe', e); return { ok: false, error: 'write' }; });
        } catch (e) { this._err('wipe', e); return Promise.resolve({ ok: false, error: 'write' }); }
    }

    /** The page opened or left the view (the uploader polls pairing faster while it is open). Writes nothing. */
    pageOpen(open) {
        try { if (this.up && typeof this.up.pageOpen === 'function') this.up.pageOpen(!!open); } catch (e) { this._err('pageOpen', e); }
        this._changed();
    }

    /**
     * What the page shows: { started, on, autoStart, rec: 'off'|'wait'|'rec'|'error', why, full, trip: null|{ id,
     * startUtc, secs }, gps: 'ok'|'none'|'unknown', watch: null|'hung'|'skipped' (the GPS watch breaker: the developer
     * line), store: { bytes, cap, trips, segs, unsentSegs, unsentBytes, lostSegs, lastSentAt }, up: { state, host, url,
     * paired, why, code, sent, total, http, lastAt, nextMs } }. A new object each time. Never a coordinate, a key or a
     * header. Never throws.
     */
    view() {
        try {
            const st = this.store.stats();
            const on = !!this.on && !this.broken;
            const rec = !on ? 'off' : st.state === 'error' ? 'error' : this.trip ? 'rec' : 'wait';
            if (st.lostSegs < this.lostMark) this.lostMark = st.lostSegs;
            const t = this.mono();
            return {
                started: !this.broken,
                on,
                autoStart: this._setting('autoStart') !== false,
                rec,
                why: rec === 'error' ? (st.why === 'no_space' ? 'no_space' : 'write') : null,
                full: st.lostSegs > this.lostMark,
                trip: this.trip ? { id: this.trip.id, startUtc: this.trip.startUtc, secs: Math.max(0, Math.floor((t - this.trip.startMono) / 1000)) } : null,
                gps: this._gps(t),
                watch: this.sig.newHung ? 'hung' : this.newSkipped ? 'skipped' : null,
                store: { bytes: st.bytes, cap: st.cap, trips: st.trips, segs: st.segs, unsentSegs: st.unsentSegs, unsentBytes: st.unsentBytes,
                    lostSegs: st.lostSegs, lastSentAt: st.lastSentAt },
                up: this._upView(),
            };
        } catch (e) {
            this._err('view', e);
            return { started: false, on: false, autoStart: true, rec: 'off', why: null, full: false, trip: null, gps: 'unknown', watch: null,
                store: { bytes: 0, cap: 0, trips: 0, segs: 0, unsentSegs: 0, unsentBytes: 0, lostSegs: 0, lastSentAt: null }, up: this._upNone() };
        }
    }

    /* ---------------- on and off ---------------- */

    _setting(key) {
        try { return this.settings ? this.settings.get(key) : undefined; } catch (e) { return undefined; }
    }
    _recOn() { return this._setting('recOn') === true; }

    _recOnChanged() {
        const on = this._recOn();
        if (on === this.on) return;
        this.on = on;
        if (!this.started || this.stopped || this.broken) return;
        this._say('info', 'rec: ' + (on ? 'on' : 'off'));
        // the owner's toggle clears the breaker of the last run: the GPS interfaces are tried again at the next start
        if (this.newSkipped && this._mark(false)) this._say('info', 'rec: the GPS watches are tried again at the next start');
        // ... and the cameras' one, when that was why (else the recorder's GPS would stay off for the whole version)
        if (this.newSkipped && this.camsSkip) {
            try { this.fs.unlinkSync(path.join(this.dataDir, CAMS_MARK)); this._say('info', 'rec: the GPS watches are tried again at the next start'); } catch (e) { /* gone */ }
        }
        if (on) { this._startStore(); this._goOn(true); } else this._goOff();
        this._changed();
    }

    _startStore() {
        if (this.storeOn || !this.diskOk) return;
        this.storeOn = true;
        try { this.store.start(); } catch (e) { this._err('store start', e); }
        try { if (typeof this.store.onChange === 'function') this.store.onChange(() => this._changed()); } catch (e) { this._err('store', e); }
        try { if (this.up && typeof this.up.start === 'function') this.up.start(); } catch (e) { this._err('uploader start', e); }
    }

    /**
     * On: the 100 ms timer, the new GPS interfaces (once per process); at run time (back from off) every held value is
     * dropped first (the handlers returned at once while off: a provider gone, a sleep went unseen), the notify-only
     * fields take back their last notification when it came since the last sleep and their provider is there
     * (rec_signals replay: a vehicle state, a lever, the outside temperature seen while off), and the steady values are
     * read again from their getters.
     */
    _goOn(runtime) {
        if (this.timer) return;
        this.jump = null;
        this.prov = {};
        this.sig.avail = {};
        this.lostMark = this._lostSegs();
        if (runtime) { this.sig.clearAll(); this.sig.takeUpd(); this._replay('on'); }
        this._arm();
        this.sig.watchNew();
        if (runtime) this.sig.refetch();
    }

    /** rec_signals replay(), logged with its count. */
    _replay(why) {
        let n = 0;
        try { n = this.sig.replay(); } catch (e) { this._err('replay', e); }
        if (n) this._say('info', 'rec: ' + why + ': ' + n + ' notify-only value(s) taken back');
    }

    /**
     * The 100 ms beat, planned by mono: each beat re-arms a setTimeout for the next planned moment (due + 100 ms), before
     * the tick's body. Not a setInterval: Node 8 re-arms a repeating timer from the moment it fired, so every tick the
     * engines' frames made late made all later ones late too (8.4-9.2 rows a second under the app's own load, T2-2). A
     * beat a whole period late (a stalled loop) plans again from now: rows are never made up for.
     */
    _arm() {
        let t = NaN;
        try { t = this.mono(); } catch (e) { t = NaN; }
        this.due = isNum(t) ? t + TICK_MS : NaN;
        this.timer = this.setTimeout(() => this._beat(), TICK_MS);
    }

    _beat() {
        this.timer = null;
        if (!this.on || this.stopped) return;
        let wait = TICK_MS;
        try {
            const t = this.mono();
            if (isNum(t) && isNum(this.due) && t - this.due < TICK_MS) { this.due += TICK_MS; wait = Math.max(0, this.due - t); } else this.due = isNum(t) ? t + TICK_MS : NaN;
        } catch (e) { this.due = NaN; }
        try { this.timer = this.setTimeout(() => this._beat(), wait); } catch (e) { this._err('beat', e); }
        this._tick();
    }

    /** Off: the open trip ends ('off'), the timer goes. */
    _goOff() {
        if (this.trip) this._endTrip('off', this.mono(), this.now());
        if (this.timer) { this.clearTimeout(this.timer); this.timer = null; }
        this.jump = null;
        this.prov = {};
    }

    _lostSegs() { try { return this.store.stats().lostSegs || 0; } catch (e) { return 0; } }

    /* ---------------- the GPS watch breaker ---------------- */

    _markFile() {
        const d = this.diskOk && this.store && typeof this.store.dir === 'string' && this.store.dir ? this.store.dir : null;
        return d ? path.join(d, NEW_MARK) : null;
    }

    /**
     * At start: the breaker from the last run, if it is this version's (another version's is removed). Without one of
     * this version, the cameras' (<data>/.cams-poswatch, shared/position.js) of this version skips them too (another
     * version's is the cameras' to remove).
     */
    _readMark() {
        const f = this._markFile();
        if (!f) return;
        let v = null;
        try { v = String(this.fs.readFileSync(f, 'utf8')).trim(); } catch (e) { this._readCamsMark(); return; }      // none: the usual case
        if (v === this.version) {
            this.newSkipped = true;
            this.sig.skipNew = true;
            this._say('warn', 'rec: the GPS watches hung in the last run: Positioning and GPSData are not watched this time');
        } else {
            this._mark(false);
            this._readCamsMark();
        }
    }

    /** The cameras' breaker of this version: Positioning and GPSData not watched in this run (never written here; recording off and on removes it). */
    _readCamsMark() {
        if (!this.dataDir) return;
        let v = null;
        try { v = String(this.fs.readFileSync(path.join(this.dataDir, CAMS_MARK), 'utf8')).trim(); } catch (e) { return; }      // none: the usual case
        if (v !== this.version) return;
        this.newSkipped = true;
        this.camsSkip = true;
        this.sig.skipNew = true;
        this._say('warn', 'rec: the cameras\' GPS watch hung in the last run: Positioning and GPSData are not watched this time');
    }

    /**
     * on: write the breaker synchronously (tmp, fsync, rename: RecStore.writeFileAtomicSync; the folder made when it
     * is not there yet). off: remove it. -> true when done. Never throws.
     */
    _mark(on) {
        const f = this._markFile();
        if (!f) return false;
        try {
            if (!on) { this.fs.unlinkSync(f); return true; }
            let err = RecStore.writeFileAtomicSync(f, this.version, { fs: this.fs });
            if (err && err.code === 'ENOENT') {
                try { this.fs.mkdirSync(path.dirname(f), 0o700); } catch (e) { /* EEXIST or not makeable */ }
                err = RecStore.writeFileAtomicSync(f, this.version, { fs: this.fs });
            }
            if (err) { this._err('breaker', err); return false; }
            return true;
        } catch (e) {
            if (!on && e && e.code === 'ENOENT') return false;
            this._err('breaker', e);
            return false;
        }
    }

    /* ---------------- the tick ---------------- */

    _tick() {
        const h0 = process.hrtime();
        try {
            if (!this.on || this.stopped) return;
            const t = this.mono(), wall = this.now();
            this._jumps(t, wall);
            this.sig.refresh(t);
            this.sig.providers(t);
            if (this.turnFn) this._turn(t, wall);
            this._providerRule(t, wall);
            this._tripRule(t, wall);
            if (this.trip) {
                if (this.seg && t - this.seg.mono0 >= this.segmentMs) this._cut('time');
                this._row(t, wall);
            } else {
                // no trip: the bits and counts start again each tick, so a trip's first row carries exactly the
                // updates since the tick before (the sample that opened it among them)
                this.sig.clearFresh();
                this.sig.takeUpd();
            }
            this._periodic(t);
        } catch (e) { this._err('tick', e); }
        try {
            const us = hrUs(h0);
            this.cpu.n++; this.cpu.us += us; if (us > this.cpu.maxUs) this.cpu.maxUs = us;
        } catch (e) { /* timing only */ }
    }

    /** The turn source's object this tick into the turn columns (a new one, or none any more: a sample). */
    _turn(t, wall) {
        let w = null;
        try { w = this.turnFn(); } catch (e) { this._err('turn', e); w = null; }
        this.sig.turnTick(w, wall, t);
    }

    /**
     * A wall clock jump between two ticks (Date.now() - mono moved over 1 s), or ticks a minute apart: /proc/uptime
     * (read every 10 s and at a jump) tells a sleep (it went on, mono did not) from a clock set.
     */
    _jumps(t, wall) {
        const off = wall - t;
        if (!this.jump) {
            this.jump = { off, tick: t, upVal: this._up(), upMono: t, upWall: wall, upAt: t };
            return;
        }
        const j = this.jump;
        const offBefore = j.off, gap = t - j.tick;
        j.off = off; j.tick = t;
        const jumped = Math.abs(off - offBefore) > JUMP_MS || gap > SLEEP_GAP_MS;
        if (!jumped && t - j.upAt < UPTIME_EVERY_MS) return;
        const up = this._up();
        const dMono = t - j.upMono, dWall = wall - j.upWall;
        const dUp = up !== null && j.upVal !== null ? (up - j.upVal) * 1000 : null;
        const sleep = (dUp !== null && dUp - dMono > SLEEP_DRIFT_MS) || gap > SLEEP_GAP_MS;
        j.upVal = up; j.upMono = t; j.upWall = wall; j.upAt = t;
        if (!jumped && !sleep) return;
        this._say('info', 'rec: wall ' + signed(dWall / 1000) + ' s, uptime ' + (dUp === null ? '?' : signed(dUp / 1000)) + ' s, mono ' + signed(dMono / 1000) +
            ' s -> ' + (sleep ? 'sleep' : 'clock'));
        if (sleep) this._sleep(t, t + offBefore);
        else if (this.seg) this._cut('clock');
    }

    _up() {
        try { const s = this.uptime(); return isNum(s) ? s : null; } catch (e) { return null; }
    }

    /**
     * The head unit slept: the trip ends at its last values (before the sleep's wall time), then nothing from before is
     * known: the fields with a getter are read again (a provider that stayed there through S3 sends nothing new), and a
     * notify-only one that came after the wake is taken back.
     */
    _sleep(t, wallBefore) {
        if (this.trip) this._endTrip('sleep', t, wallBefore);
        this.sig.clearAll();
        this._replay('wake');
        try { this.sig.refetch(); } catch (e) { this._err('refetch', e); }
        this.prov = {};
        try { if (this.up && typeof this.up.onWake === 'function') this.up.onWake(); } catch (e) { this._err('uploader onWake', e); }
        this._changed();
    }

    _lost(iface, t) {
        if (RecSignals.TRIP_PROVIDERS.indexOf(iface) >= 0) this.prov[iface] = { lostAt: t, cut: false, done: false };
    }

    /**
     * A trip provider gone: from 2 s after the loss, each tick for 20 s, the trip ends as soon as no fresh speed and
     * nothing else says the car is on (an idle rpm notified just before the loss is fresh for 5 s: looked at once only,
     * the trip would stay open into S3); while something does, the segment is cut, once per loss and at most once in
     * 10 s. After 20 s the loss ends nothing (a halt much later, the provider still gone, must not split the drive).
     */
    _providerRule(t, wall) {
        RecSignals.TRIP_PROVIDERS.forEach((iface) => {
            const p = this.prov[iface];
            if (!p || p.done || t - p.lostAt < PROVIDER_MS) return;
            if (t - p.lostAt > PROVIDER_END_MS) { p.done = true; return; }
            if (!this.trip) return;
            const moving = this._fresh('speed_kmh', 0.5, CAR_FRESH_MS, t);
            if (!moving && !this._carOn(t)) {
                p.done = true;
                this._say('info', 'rec: ' + short(iface) + ' gone with the car standing: the trip ends');
                this._endTrip('provider', t, wall);
            } else if (!p.cut) {
                p.cut = true;
                if (t - this.provCutAt >= PROVIDER_CUT_MS) {
                    this.provCutAt = t;
                    if (this.seg) this._cut('provider');
                }
            }
        });
    }

    /** A value at most ms old and over min (a held one alone is not enough). */
    _fresh(key, min, ms, t) {
        const v = this.sig.value(key);
        return isNum(v) && v > min && t - this.sig.lastAt(key) <= ms;
    }
    _offState() { const vs = this.sig.value('vstate'); return isNum(vs) && (vs <= 5 || vs === 12); }
    _carOn(t) {
        if (this._offState()) return false;
        const vs = this.sig.value('vstate');
        if (vs === 7 || vs === 8 || vs === 10) return true;
        return this._fresh('rpm', 300, CAR_FRESH_MS, t) || this._fresh('speed_kmh', 0.5, CAR_FRESH_MS, t);
    }

    /** The lever held in a drive position with VehicleInformation there: an engine stopped by auto start/stop (MSA). */
    _msaHold() {
        const lever = this.sig.value('lever');
        return MSA_LEVERS.indexOf(lever) >= 0 && this.sig.avail[RecSignals.IF.VI] === true;
    }

    _tripRule(t, wall) {
        if (this.trip) {
            // the switch-off state goes into the trip's last row (the vehicle state is still unseen on the F40: P1 reads it)
            if (this._offState()) { this._row(t, wall); this._endTrip('end', t, wall); return; }
            if (this._carOn(t)) this.trip.offSince = null;
            else if (this.trip.offSince === null) this.trip.offSince = t;
            else if (t - this.trip.offSince >= (this._msaHold() ? Math.max(this.idleEndMs, MSA_END_MS) : this.idleEndMs)) this._endTrip('end', t, wall);
        } else if (this._carOn(t)) this._startTrip(t, wall);
    }

    _startTrip(t, wall) {
        const clockOk = isNum(wall) && wall >= F.CLOCK_FLOOR_MS;
        let hex = '';
        try { hex = String(this.random(6)); } catch (e) { hex = ''; }
        const id = F.tripId(wall, clockOk, hex);
        this.trip = { id, seq: 0, startMono: t, startUtc: clockOk ? Math.round(wall) : null, offSince: null, segs: 0 };
        this.lostMark = this._lostSegs();
        // (the fresh bits and update counts are not cleared here: they started again at the last tick without a trip)
        this.sig.takeMinute();
        this.ratesAt = t;
        const vs = this.sig.value('vstate');
        this._say('info', 'rec: trip ' + id + ' started (' + (vs === 7 || vs === 8 || vs === 10 ? 'vehicle state ' + vs : this._fresh('rpm', 300, CAR_FRESH_MS, t) ? 'rpm' : 'speed') +
            (clockOk ? '' : ', clock unset') + ')');
        try { if (this.poller && typeof this.poller.wake === 'function') this.poller.wake(); } catch (e) { this._err('poller wake', e); }
        try { if (this.up && typeof this.up.onTrip === 'function') this.up.onTrip(true); } catch (e) { this._err('uploader onTrip', e); }
        this._changed();
    }

    _endTrip(why, t, wall) {
        const trip = this.trip;
        if (!trip) return;
        // the trip's last segment says final, and a segment is never empty: one row at the end when a cut just closed one
        if (!this.seg) this._row(t, wall);
        const s = this._closeSeg(why, true);
        if (s) this._add(s);
        this._say('info', 'rec: trip ' + trip.id + ' ended (' + why + '), ' + trip.segs + ' segment' + (trip.segs === 1 ? '' : 's') + ', ' +
            Math.round((t - trip.startMono) / 1000) + ' s');
        this.trip = null;
        try { if (this.up && typeof this.up.onTrip === 'function') this.up.onTrip(false); } catch (e) { this._err('uploader onTrip', e); }
        this._changed();
    }

    /* ---------------- rows and segments ---------------- */

    _openSeg(t, wall) {
        const clockOk = isNum(wall) && wall >= F.CLOCK_FLOOR_MS;
        this.seg = { seq: this.trip.seq++, mono0: null, mono1: null, off: clockOk ? Math.round(wall - Math.floor(t)) : null,
            clock: clockOk ? 'ok' : 'unset', tz: this._tzMin(wall), lines: [] };
        return this.seg;
    }

    /** One row at mono t: utc (mono + the segment's offset, empty while the clock is unset), mono, fresh, the cells. */
    _row(t, wall) {
        let seg = this.seg;
        if (seg && seg.clock === 'unset' && isNum(wall) && wall >= F.CLOCK_FLOOR_MS) { this._cut('clock'); seg = null; }
        if (!seg) seg = this._openSeg(t, wall);
        const m = Math.floor(t);
        seg.lines.push(F.rowLine(seg.off === null ? null : m + seg.off, m, this.sig.takeFresh(), this.sig.cell));
        if (seg.mono0 === null) seg.mono0 = m;
        seg.mono1 = m;
    }

    /** The open segment as { meta, body } for the store (null for none or no row); it is closed. */
    _closeSeg(why, final) {
        const seg = this.seg;
        this.seg = null;
        if (!seg || !seg.lines.length || !this.trip) return null;
        const h0 = process.hrtime();
        const meta = {
            v: F.VERSION, trip: this.trip.id, seq: seg.seq, final: !!final, why, app: this.version, node: process.version, boot: this.boot,
            clock: seg.clock, off_ms: seg.off, tz_min: seg.tz, mono0: seg.mono0, mono1: seg.mono1, rows: seg.lines.length, cols: COLS,
            upd: this.sig.takeUpd(),
            runs: Array.isArray(this.trip.runs) && this.trip.runs.length ? this.trip.runs.splice(0) : [],
        };
        const body = F.segmentBody(F.KEYS, seg.lines);
        this.trip.segs++;
        try { this.cpu.segN++; this.cpu.segUs += hrUs(h0); } catch (e) { /* timing only */ }
        return { meta, body };
    }

    _cut(why) {
        const s = this._closeSeg(why, false);
        if (s) this._add(s);
    }

    _add(s) {
        try {
            if (!this.storeOn) this._startStore();
            if (!this.storeOn) return;
            if (!this.store.add(s)) this._err('add', null, 'a segment the store refused');
        } catch (e) { this._err('add', e); }
    }

    /** Minutes east of UTC of the car's local time (opts.clock), or null: never the head unit's own zone (UTC on the car). */
    _tzMin(wall) {
        try {
            const m = this.clock ? this.clock.offset(isNum(wall) ? wall : undefined) : null;
            return intIn(m, -840, 840);
        } catch (e) { return null; }
    }

    /* ---------------- the engine units (hooks.want) ---------------- */

    /**
     * The recorder's pace for an engine-unit value now, 0 for none: only while on, a trip is open, the engine runs (an
     * rpm over 300 within 2 s: the units are awake) and the vehicle state is not a switch-off one. 'boost' only while
     * the sport display's boost is 3 s old or more (as the themes ask it); brakePressure never (a safety unit).
     */
    _want(id) {
        if (!this.on || !this.trip || this.stopped) return 0;
        const t = this.mono();
        if (!this._fresh('rpm', 300, GATE_RPM_MS, t) || this._offState()) return 0;
        if (id === 'boost') return t - this.sig.fesValAt >= FES_STALE_MS ? BOOST_ASK_MS : 0;
        const p = PACE[id];
        return p > 0 ? p : 0;
    }

    /* ---------------- the view ---------------- */

    _gps(t) {
        if (!this.on) return 'unknown';
        if (t - this.sig.geoAt <= GPS_MS) return 'ok';
        if (this.newSkipped) return 'none';
        const states = RecSignals.NEW.map((w) => this.sig.newState[w[0]]);
        if (states.every((s) => s === 'error')) return 'none';
        const done = states.every((s) => s === 'ok' || s === 'error');
        if (done && this.trip && isNum(this.sig.newDoneAt) && t - Math.max(this.trip.startMono, this.sig.newDoneAt) >= GPS_MS) return 'none';
        return 'unknown';
    }

    _upNone(state) {
        return { state: state || 'none', host: null, url: null, paired: null, code: null, why: null, sent: 0, total: 0, http: null, lastAt: null, nextMs: null };
    }

    /**
     * The uploader's view, field by field (nothing else of it reaches the page: never a key or a header). Before the
     * store has started (the recorder never on, no data/rec yet) there is no server.json either: 'noserver'.
     */
    _upView() {
        if (!this.up || typeof this.up.view !== 'function') return this._upNone();
        if (!this.storeOn && this.diskOk) return this._upNone('noserver');
        let u = null;
        try { u = this.up.view(); } catch (e) { this._err('uploader view', e); u = null; }
        if (!u || typeof u !== 'object') return this._upNone();
        const n0 = (x) => (intIn(x, 0, 1e9) === null ? 0 : x);
        const code = typeof u.code === 'string' && /^\d{6}$/.test(u.code) ? u.code : intIn(u.code, 0, 999999) !== null ? ('00000' + u.code).slice(-6) : null;
        const host = typeof u.host === 'string' && u.host.length > 0 && u.host.length <= 300 && !/[\s@/?#]/.test(u.host.split('/')[0]) ? u.host : null;
        return {
            state: UP_STATES.indexOf(u.state) >= 0 ? u.state : 'none',
            host,
            // host[:port][/prefix] for «Откройте {url} на телефоне…»; paired and why for the pairing notes (page_recorder.js)
            url: host && typeof u.url === 'string' && u.url.length > 0 && u.url.length <= 300 && !/[\s@?#\\]/.test(u.url) ? u.url : null,
            paired: typeof u.paired === 'boolean' ? u.paired : null,
            why: typeof u.why === 'string' && /^[a-z_]{1,16}$/.test(u.why) ? u.why : null,
            code,
            sent: n0(u.sent),
            total: n0(u.total),
            http: intIn(u.http, 100, 599),
            lastAt: isNum(u.lastAt) ? u.lastAt : null,
            nextMs: isNum(u.nextMs) && u.nextMs >= 0 ? u.nextMs : null,
        };
    }

    /* ---------------- onChange, logs ---------------- */

    /** Each tick: the rates line (a minute of a trip), the cpu line (10 min), the view once a second while a trip runs. */
    _periodic(t) {
        if (this.trip && t - this.ratesAt >= RATES_MS) {
            this.ratesAt = t;
            const r = this.sig.takeMinute();
            this._say('info', 'rec rates: ' + (r || 'nothing'));
        }
        if (this.cpu.at === -Infinity) this.cpu.at = t;
        if (t - this.cpu.at >= CPU_MS) {
            const c = this.cpu;
            this._say('info', 'rec cpu: tick avg ' + (c.n ? Math.round(c.us / c.n) : 0) + ' us max ' + (Math.round(c.maxUs / 100) / 10) + ' ms, segment text avg ' +
                (c.segN ? Math.round(c.segUs / c.segN / 100) / 10 : 0) + ' ms (' + c.segN + '; gzip runs in the store, off this thread)');
            this.cpu = { at: t, n: 0, us: 0, maxUs: 0, segN: 0, segUs: 0 };
        }
        const g = this._gps(t);
        if (g !== this.gpsWas) { this.gpsWas = g; this._changed(); }
        if (this.trip && t - this.viewAt >= CHANGE_MS) { this.viewAt = t; this._changed(); }
    }

    /** The listeners, at most once a second (never inline: from a timer). */
    _changed() {
        try {
            if (this.chTimer || !this.listeners || !this.listeners.length || this.stopped) return;
            const wait = Math.max(0, CHANGE_MS - (this.mono() - this.chLast));
            this.chTimer = this.setTimeout(() => {
                this.chTimer = null;
                this.chLast = this.mono();
                this.listeners.slice().forEach((fn) => { try { fn(); } catch (e) { this._err('onChange listener', e); } });
            }, wait);
        } catch (e) { this._err('onChange', e); }
    }

    _upCall(name) {
        try {
            if (!this.up || typeof this.up[name] !== 'function') return Promise.resolve({ ok: false, why: 'none' });
            return Promise.resolve(this.up[name]()).then((r) => { this._changed(); return r; }, (e) => { this._err('uploader ' + name, e); return { ok: false, why: 'none' }; });
        } catch (e) { this._err('uploader ' + name, e); return Promise.resolve({ ok: false, why: 'none' }); }
    }

    _say(level, msg) {
        try { if (this.log && typeof this.log[level] === 'function') this.log[level](msg); } catch (e) { /* the log never stops the recorder */ }
    }

    /** One log line per kind of trouble in 10 minutes: the error's code or first line, never a value. */
    _err(kind, e, text) {
        try {
            let t;
            try { t = this.mono ? this.mono() : Date.now(); } catch (x) { t = Date.now(); }
            const last = this._logged[kind];
            if (last !== undefined && t - last < LOG_EVERY_MS && t >= last) return;
            this._logged[kind] = t;
            const what = text || (e && e.code ? e.code : e && e.message ? String(e.message).split('\n')[0].slice(0, 160) : String(e).slice(0, 160));
            this._say('warn', 'rec: ' + kind + ': ' + what);
        } catch (x) { /* never */ }
    }
}

TripRecorder.TICK_MS = TICK_MS;
TripRecorder.PROVIDER_END_MS = PROVIDER_END_MS;
TripRecorder.MSA_END_MS = MSA_END_MS;
// the trip's rules, for THIS TRIP's DriveSpan (vehicle_state.js; tools/rec_check.js checks they are the same)
Object.assign(TripRecorder, { IDLE_END_MS, CAR_FRESH_MS, JUMP_MS, SLEEP_DRIFT_MS, SLEEP_GAP_MS, UPTIME_EVERY_MS, MSA_LEVERS });
TripRecorder.PACE = PACE;
TripRecorder.UP_STATES = UP_STATES;

module.exports = TripRecorder;
