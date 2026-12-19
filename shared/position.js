'use strict';
/**
 * position.js - the car's position as a service of its own (Cat Clusters 0.33.0, for the speed cameras): Positioning
 * (the navigation's map-matched position) and GPSData (the GNSS receiver's), watched lazily on the one SignalHub
 * (lazy_watch.js), decoded by the trip recorder's decoders (rec_signals.js: RecSignals.decode), one chosen fix at a
 * time. The recorder keeps its own watch of the same two interfaces (and its breaker, data/rec/.newwatch): the hub
 * makes both one real subscription.
 *
 *   const pos = new Position({ hub, dataDir, version, log, mono, now, setTimeout, clearTimeout, fs, LazyWatch, RecSignals, parked });
 *                   never throws (pos.broken); reads the two breakers once, here (the snapshot); writes nothing, watches nothing
 *   pos.want(on)    true: once per process, by the snapshot: 'skipped' (and a join, below), or the lazy watch (15 s, every
 *                   watch the hub began settled, the breaker, the watch); false: values ignored from now on (the hub's
 *                   one subscription stays: the recorder may share it). 0.36.0: a first true more than 60 s after the
 *                   service was made (a pairing accepted later, camsOn turned on) has its native step wait for the
 *                   car parked, as a retry's (opts.parked)
 *   pos.fix()       the last chosen fix or null: { t (mono ms), lat, lon, hdg (deg | null), hdgSrc: 'nav' | 'course' | null,
 *                   src: 'nav' | 'gnss', q: 'map' | '3d' | '2d' | 'dr' } (frozen; never logged)
 *   pos.onFix(fn)   fn(fix) on each new chosen fix; -> unsubscribe
 *   pos.view()      { state, src, hz: { nav, gnss }, q, ageS, hdg, retried, joined }: never a coordinate
 *   pos.retry()     «Проверить снова», only in 'skipped': the cameras' breaker removed (any version), the lazy watch
 *                   started in this process (S3 never restarts it; nothing native of ours was queued in this run); with
 *                   opts.parked (() -> true when the car is parked: the lever in P) its native step also waits until
 *                   the car is parked then (15 s after the press it may have driven off: a hang there would hold the
 *                   engine units' values for the rest of the drive)
 *   pos.stop()
 *
 * The breakers, a snapshot (once, in the constructor: main.js makes this before the recorder starts, so it sees an old
 * data/rec/.newwatch before the recorder removes it): <data>/.cams-poswatch (ours, written by lazy_watch.js just before
 * the two are queued, removed once both settled) and data/rec/.newwatch (the recorder's), of any version: a hang is the
 * car's, not the app version's. Either there: want(true) gives 'skipped', nothing is queued and both files stay. Then
 * every 30 s, while skipped and wanted, a second LazyWatch with joins only (Positioning, GPSData; no list, no breaker)
 * joins the recorder's watch should it run in this process (recording on): no native step, 'joined', the values come.
 * Read later never: a recorder's file made in this run (its watch running, or hung) only makes our lazy watch wait.
 * A retry that went through (both settled, one ok) while the recorder's file of the snapshot was there leaves
 * <data>/.cams-posok ('<that file's text> <its mtime ms>'): at the next starts that very file is no reason to skip (the
 * recorder never removes its own file while recording is off: else every start would skip again). A file the recorder
 * writes anew (another hang of its own) has another mtime and counts again.
 * A watch queued and not settled after 30 s: 'hung' (one log line); only an iDrive restart helps then (the native
 * queue is held: the engine units' values, nav and the warnings watch wait behind it).
 *
 * Fixes. Positioning currentLocation with coordinates: 'nav', q 'map', its heading taken at 5 km/h and more (Vehicle2).
 * GPSData GPSPositionCAN with coordinates and a fix (2d / 3d) or dead reckoning in the last GPSPositionExtendedCAN (at
 * most 3 s old): 'gnss'. nav is chosen while the last one is at most 1.5 s old; gnss otherwise (their places differ by
 * metres: map-matched against raw). 'helper' (a root helper on bus 0x80 writing fixes to a file, should the car never
 * hand Positioning to apps) is a name reserved in _choose, not made in 0.33.0. The heading: nav's (5 km/h and more),
 * else the course between two chosen fixes 15 m apart at 10 km/h and more; the last good one is kept 10 s. GPSData's
 * own heading is never used (its scale is unknown). Vehicle2's speed comes through a join of the engines' watch.
 * States (view().state): 'off' (not wanted), 'waiting', 'pending', 'hung', 'skipped', 'absent' (neither interface in
 * the unit's config), 'error' (both failed), then by the fixes: 'ok' (one at most 5 s old), 'none' (60 s of driving
 * over 10 km/h without one), 'quiet' (ageS: since the last; null: none yet).
 * The log ('cams pos: ...', tagged [cams] by main.js): subscribed / not available / skipped / hung / joined / retry,
 * each field's first value as a shape (RecSignals.shape: every leaf a type, so no number or street), and once per
 * 10 minutes of driving the rates. Never a coordinate, a heading over time or an address.
 * Nothing here throws to a caller, into a timer or into a SOME/IP handler. Plain Node 8 (the car's 8.16.2), core modules only.
 */
const path = require('path');

const NAV_FRESH_MS = 1500;          // nav is chosen while its last fix is at most this old
const GNSS_FRESH_MS = 2500;         // view().src: gnss while its last fix is at most this old
const QUALITY_MS = 3000;            // GPSData's fix quality (GPSPositionExtendedCAN) held at most this long
const FIX_OK_MS = 5000;             // view(): a fix at most this old is 'ok'
const NONE_DRIVE_MS = 60000;        // 'none': this long driving without a fix
const DRIVE_KMH = 10;               // driving (for 'none' and the rates line)
const HDG_NAV_KMH = 5;              // nav's heading taken from this speed on
const HDG_COURSE_KMH = 10;          // the course between two fixes from this speed on ...
const HDG_COURSE_M = 15;            // ... and this far apart
const HDG_KEEP_MS = 10000;          // the last good heading kept this long
const ANCHOR_MS = 10000;            // the course's first fix at most this old
const RATE_MS = 60000;              // the rates over this window
const RATE_LOG_MS = 600000;         // the rates line once per this much driving
const JOIN_EVERY_MS = 30000;        // joinNow() this often while a join is missing
const SPEED_STALE_MS = 2000;        // Vehicle2 (sent on change): 3 km/h or more with nothing new this long is unknown
const SPEED_HOLD_KMH = 3;
const LOG_EVERY_MS = 600000;        // one line per kind of trouble in 10 minutes
const MARK_MAX = 64;                // a breaker is read up to this many bytes
const BREAKER = '.cams-poswatch';
const REC_BREAKER = path.join('rec', '.newwatch');
const POS_OK = '.cams-posok';       // a retry went through over the recorder's breaker of this text and mtime
const GATE_MS = 1000;               // a retry's native step waits for the car parked: looked at this often
const LATE_MS = 60000;              // 0.36.0: a first want(true) this long after the service was made (not the app's start:
                                    // a pairing accepted later, camsOn turned on) waits for the car parked too, as a retry
const MIN_DELAY_MS = 15000;
const WATCHDOG_MS = 30000;
const R_EARTH = 6371008.8;
const RAD = Math.PI / 180;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const short = (iface) => String(iface).split('.').pop();
const verText = (v) => (typeof v === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(v) ? v : '?');

function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }
function load(name) { try { return require(name); } catch (e) { return null; } }

/** Metres between two points (an equirectangular approximation: exact enough over the few hundred metres it is used for). */
function metres(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * RAD * Math.cos((lat1 + lat2) / 2 * RAD), y = (lat2 - lat1) * RAD;
    return Math.sqrt(x * x + y * y) * R_EARTH;
}
/** The bearing from the first point to the second, degrees 0..360 (0 north, 90 east). */
function bearing(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * Math.cos((lat1 + lat2) / 2 * RAD), y = lat2 - lat1;
    const d = Math.atan2(x, y) / RAD;
    return d < 0 ? d + 360 : d;
}

class Position {
    constructor(opts) {
        this.broken = false;
        this.stopped = false;
        this.log = null;
        this._logged = Object.create(null);
        try { this._init(opts && typeof opts === 'object' ? opts : {}); } catch (e) {
            this.broken = true;
            this._err('constructor', e);
        }
    }

    _init(o) {
        this.hub = o.hub || null;
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : null;
        this.version = typeof o.version === 'string' ? o.version : '';
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.fs = o.fs || require('fs');
        this.LazyWatch = typeof o.LazyWatch === 'function' ? o.LazyWatch : load('./lazy_watch');
        this.parkedFn = typeof o.parked === 'function' ? o.parked : null;
        this.bornT = this.mono();         // 0.36.0: when made (a first want(true) past LATE_MS from here is gated)
        this.gateTimer = null;
        this.okWritten = false;
        this.RS = o.RecSignals && typeof o.RecSignals.decode === 'function' ? o.RecSignals : load('./rec_signals');
        if (typeof this.LazyWatch !== 'function' || !this.RS || typeof this.RS.decode !== 'function') throw new Error('lazy_watch.js or rec_signals.js missing');
        const IF = this.RS.IF;
        this.IF = IF;
        this.st = this.RS.newState();
        // the snapshot of both breakers, any version (see the top)
        this.snap = {
            cams: this.dataDir ? this._readMark(path.join(this.dataDir, BREAKER)) : null,
            rec: this.dataDir ? this._readMark(path.join(this.dataDir, REC_BREAKER)) : null,
        };
        // the recorder's file a retry already went through (C-4): no reason to skip any more
        this.recText = this.snap.rec === null ? null : this._recText();
        if (this.recText !== null && this._readMark(path.join(this.dataDir, POS_OK)) === this.recText) this.snap.rec = null;
        this.wanted = false;
        this.asked = false;               // want(true) came once (the watch is once per process)
        this.mode = null;                 // 'watch' | 'skipped'
        this.lazy = null;                 // the lazy watch (mode 'watch') or the joins only (mode 'skipped')
        this.ent = { Positioning: 'off', GPSData: 'off' };
        this.joined = false;
        this.retried = false;
        this.joinTimer = null;
        this.listeners = [];
        this.last = null;                 // the last chosen fix
        this.lastNav = null;              // mono ms of the last nav fix, and of the last gnss one
        this.lastGnss = null;
        this.qual = null;                 // GPSData's last quality: { fix, dr, t }
        this.anchor = null;               // the course's first fix: { src, t, lat, lon }
        this.hdgKeep = null;              // the last good heading: { deg, src, t }
        this.v2 = null;                   // Vehicle2: { kmh, t }
        this.noFixMs = 0;                 // driving since the last fix (for 'none')
        this.drivenMs = 0;                // driving since the last rates line
        this.rate = { nav: [], gnss: [] };
        this.shaped = {};
        const POS = this.RS.NEW.find((w) => w[0] === IF.POS) || [IF.POS, 'Main_Instance'];
        const GPS = this.RS.NEW.find((w) => w[0] === IF.GPS) || [IF.GPS, '1'];
        const h = (iface, field) => (v) => this._on(iface, field, v);
        this.watches = [
            { name: 'Positioning', iface: IF.POS, inst: POS[1], handlers: { currentLocation: h(IF.POS, 'currentLocation') } },
            { name: 'GPSData', iface: IF.GPS, inst: GPS[1], handlers: { GPSPositionCAN: h(IF.GPS, 'GPSPositionCAN'), GPSPositionExtendedCAN: h(IF.GPS, 'GPSPositionExtendedCAN') } },
        ];
        this.speedJoin = { name: 'Vehicle2', iface: IF.V2, inst: '1', handlers: { statusCarSpeed2: (v) => this._speed(v) } };
    }

    /* ---------------- the outside ---------------- */

    /** true: the watch (once per process, by the snapshot); false: values ignored from now on. Never throws. */
    want(on) {
        try {
            if (this.broken || this.stopped) return;
            this.wanted = !!on;
            if (!this.wanted) { this._joinStop(); return; }
            // 0.36.0: the first want(true) at the app's start watches at once (as 0.35); one that comes later (the server
            // accepted the car mid-drive, camsOn turned on) has its native step wait for the car parked, as a retry's
            if (!this.asked) { this.asked = true; this._begin(!!this.parkedFn && this.mono() - this.bornT > LATE_MS); } else this._joinArm();
        } catch (e) { this._err('want', e); }
    }

    /** The last chosen fix (see the top), or null (none yet, or not wanted). */
    fix() { return this.wanted && !this.stopped && !this.broken ? this.last : null; }

    /** fn(fix) on each new chosen fix. -> unsubscribe. */
    onFix(fn) {
        if (typeof fn !== 'function' || !this.listeners) return () => {};
        this.listeners.push(fn);
        return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); };
    }

    /** { state, src, hz: { nav, gnss }, q, ageS, hdg, retried, joined }: never a coordinate. A new object each time. */
    view() {
        try {
            const t = this.mono();
            const state = this._state(t);
            const last = this.last;
            let src = null;
            if (state === 'ok') {
                if (this.lastNav !== null && t - this.lastNav <= NAV_FRESH_MS) src = 'nav';
                else if (this.lastGnss !== null && t - this.lastGnss <= GNSS_FRESH_MS) src = 'gnss';
                else src = last.src;
            }
            const fresh = state === 'ok' && last ? last : null;
            return {
                state, src, hz: { nav: this._hz('nav', t), gnss: this._hz('gnss', t) },
                q: fresh ? fresh.q : null,
                ageS: last ? Math.max(0, Math.floor((t - last.t) / 1000)) : null,
                hdg: fresh ? fresh.hdgSrc : null,
                retried: !!this.retried, joined: !!this.joined,
            };
        } catch (e) {
            this._err('view', e);
            return { state: 'error', src: null, hz: { nav: 0, gnss: 0 }, q: null, ageS: null, hdg: null, retried: !!this.retried, joined: !!this.joined };
        }
    }

    /**
     * «Проверить снова», only in 'skipped' (and wanted): the cameras' breaker removed (any version; the recorder's own
     * data/rec/.newwatch never: recording off and on removes that one), and the lazy watch started now, in this
     * process. -> true when it was started. Never throws.
     */
    retry() {
        try {
            this._joinedYet();
            if (this.broken || this.stopped || !this.wanted || this.mode !== 'skipped' || this.joined) return false;
            if (this.dataDir) {
                try { this.fs.unlinkSync(path.join(this.dataDir, BREAKER)); } catch (e) { if (!e || e.code !== 'ENOENT') this._err('breaker', e); }
            }
            this.retried = true;
            this._joinStop();
            if (this.lazy) { try { this.lazy.stop(); } catch (e) { /* gone */ } this.lazy = null; }
            this._say('info', 'cams pos: retry: watching again in this run');
            this._watch(!!this.parkedFn);
            return true;
        } catch (e) { this._err('retry', e); return false; }
    }

    /** The process's end: the timers and the lazy watch stop; values are ignored from now on. Twice is once. */
    stop() {
        if (this.stopped) return;
        this.stopped = true;
        this.wanted = false;
        try {
            this._joinStop();
            if (this.gateTimer) { try { this.clearTimeout(this.gateTimer); } catch (e) { /* gone */ } this.gateTimer = null; }
            if (this.lazy) this.lazy.stop();
            this.listeners = [];
        } catch (e) { this._err('stop', e); }
    }

    /* ---------------- the watch ---------------- */

    /** The first want(true): by the snapshot, skipped (and the joins) or the lazy watch; gated: a late one (want). */
    _begin(gated) {
        const s = this.snap;
        if (s.cams === null && s.rec === null) {
            if (gated) this._say('info', 'cams pos: asked after the start: the watch waits for the car parked');
            this._watch(!!gated);
            return;
        }
        this.mode = 'skipped';
        this._say('warn', 'cams pos: watch skipped: a hang was seen (' + (s.cams !== null ? 'cameras\' ' + verText(s.cams) : 'recorder\'s ' + verText(s.rec)) + ')');
        // joins only: the recorder's watch of these, should it run in this process; no list, no breaker
        this.lazy = new this.LazyWatch({
            hub: this.hub, joins: this.watches.concat([this.speedJoin]), list: [], breaker: null, version: this.version, log: this.log || undefined,
            mono: this.mono, setTimeout: this.setTimeout, clearTimeout: this.clearTimeout, fs: this.fs, minDelayMs: MIN_DELAY_MS, watchdogMs: WATCHDOG_MS,
        });
        this.lazy.start();
        this._joinArm();
    }

    /** The lazy watch of Positioning and GPSData (its breaker <data>/.cams-poswatch), Vehicle2 joined; gated: a retry's (see retry). */
    _watch(gated) {
        this.mode = 'watch';
        this.ent = { Positioning: 'off', GPSData: 'off' };
        this.lazy = new this.LazyWatch({
            hub: gated ? this._gatedHub() : this.hub, joins: [this.speedJoin], list: this.watches, breaker: this.dataDir ? path.join(this.dataDir, BREAKER) : null,
            version: this.version, log: this.log || undefined, mono: this.mono, setTimeout: this.setTimeout, clearTimeout: this.clearTimeout, fs: this.fs,
            minDelayMs: MIN_DELAY_MS, watchdogMs: WATCHDOG_MS, onChange: (name, state, why) => this._entry(name, state, why),
        });
        this.lazy.start();
        this._joinArm();
    }

    /**
     * The hub as the lazy watch sees it for a retry: one more thing to settle first, a promise kept once the car is
     * parked (opts.parked, looked at every second from the lazy watch's first look on, 15 s after the press).
     */
    _gatedHub() {
        const real = this.hub;
        let gate = null;
        const make = () => new Promise((res) => {
            const look = () => {
                this.gateTimer = null;
                let ok = false;
                try { ok = this.stopped || this.parkedFn() === true; } catch (e) { ok = false; }
                if (ok) { res(); return; }
                try {
                    this.gateTimer = this.setTimeout(look, GATE_MS);
                    if (this.gateTimer && typeof this.gateTimer.unref === 'function') this.gateTimer.unref();
                } catch (e) { this._err('gate', e); res(); }
            };
            look();
        });
        return {
            watch: function () { return real.watch.apply(real, arguments); },
            loadConfig: (i) => (real && typeof real.loadConfig === 'function' ? real.loadConfig(i) : null),
            get watches() { return real ? real.watches : null; },
            proxies: { forEach: (fn) => { const px = real && real.proxies; if (px && typeof px.forEach === 'function') px.forEach(fn); if (!gate) gate = make(); fn(gate); } },
        };
    }

    /** The recorder's breaker as '<its text> <its mtime ms>', or null. */
    _recText() {
        if (!this.dataDir) return null;
        try {
            const f = path.join(this.dataDir, REC_BREAKER);
            const t = this._readMark(f), st = this.fs.statSync(f);
            return t === null ? null : t.replace(/\s+/g, '') + ' ' + Math.round(st.mtimeMs !== undefined ? st.mtimeMs : st.mtime.getTime());
        } catch (e) { return null; }
    }

    /** A retry went through over the recorder's breaker of the snapshot: <data>/.cams-posok (C-4; tmp, rename). */
    _okMark() {
        if (this.okWritten || !this.retried || this.recText === null || !this.dataDir) return;
        const s = [this.ent.Positioning, this.ent.GPSData];
        if (!s.every((x) => x === 'ok' || x === 'error' || x === 'absent') || !s.some((x) => x === 'ok')) return;
        this.okWritten = true;
        const file = path.join(this.dataDir, POS_OK), tmp = file + '.' + process.pid + '.tmp';
        try {
            this.fs.writeFileSync(tmp, this.recText, { mode: 0o600 });
            this.fs.renameSync(tmp, file);
        } catch (e) {
            try { this.fs.unlinkSync(tmp); } catch (x) { /* never made */ }
            this._err('posok', e);
        }
    }

    /** A watch's state (lazy_watch.js onChange): its log line. */
    _entry(name, state, why) {
        try {
            if (!Object.prototype.hasOwnProperty.call(this.ent, name)) return;
            this.ent[name] = state;
            this._okMark();
            if (state === 'ok') this._say('info', 'cams pos: ' + name + ' subscribed');
            else if (state === 'error') this._say('info', 'cams pos: ' + name + ' not available: ' + String(why || 'error').slice(0, 120));
            else if (state === 'absent') this._say('info', 'cams pos: ' + name + ' not available: not in this unit\'s config');
            else if (state === 'hung') {
                this._say('warn', 'cams pos: ' + name + ' watch hung: engine-unit values, nav and the warnings watch wait until iDrive restarts ' +
                    '(switching the car off and on does not restart the app)');
            }
        } catch (e) { this._err('entry', e); }
    }

    /** Every 30 s, while wanted and a join is missing: joinNow() (it joins only what the hub already watches). */
    _joinArm() {
        if (this.joinTimer || this.stopped || !this.wanted || !this.lazy || this._joinsDone()) return;
        try {
            this.joinTimer = this.setTimeout(() => {
                this.joinTimer = null;
                try {
                    if (this.stopped || !this.wanted || !this.lazy) return;
                    this.lazy.joinNow();
                    this._joinedYet();
                } catch (e) { this._err('join', e); }
                this._joinArm();
            }, JOIN_EVERY_MS);
            if (this.joinTimer && typeof this.joinTimer.unref === 'function') this.joinTimer.unref();
        } catch (e) { this.joinTimer = null; this._err('join', e); }
    }

    _joinStop() {
        if (!this.joinTimer) return;
        try { this.clearTimeout(this.joinTimer); } catch (e) { /* gone */ }
        this.joinTimer = null;
    }

    _joinsDone() {
        const j = this.lazy && this.lazy.joined;
        if (!j) return false;
        return Object.keys(j).every((k) => j[k]);
    }

    /** Skipped, and a join of Positioning or GPSData took: the recorder's watch runs, its values are ours too. */
    _joinedYet() {
        if (this.mode !== 'skipped' || this.joined || !this.lazy || !this.lazy.joined) return;
        if (this.lazy.joined.Positioning || this.lazy.joined.GPSData) {
            this.joined = true;
            this._say('info', 'cams pos: joined the recorder\'s watch');
        }
    }

    /** -> 'off' | 'waiting' | 'pending' | 'hung' | 'skipped' | 'absent' | 'error' | 'ok' | 'none' | 'quiet' */
    _state(t) {
        if (this.broken) return 'error';
        if (!this.wanted || this.stopped) return 'off';
        if (this.mode === 'skipped') {
            this._joinedYet();
            if (!this.joined) return 'skipped';
        } else if (this.mode === 'watch') {
            const s = [this.ent.Positioning, this.ent.GPSData];
            if (s.every((x) => x === 'absent')) return 'absent';
            if (s.some((x) => x === 'hung')) return 'hung';
            if (s.some((x) => x === 'pending')) return 'pending';
            if (s.some((x) => x === 'waiting' || x === 'off')) return 'waiting';
            if (s.some((x) => x === 'skipped')) return 'skipped';
            if (s.every((x) => x === 'error' || x === 'absent')) return 'error';
        } else return 'waiting';
        if (this.last && t - this.last.t <= FIX_OK_MS) return 'ok';
        if (this.noFixMs >= NONE_DRIVE_MS) return 'none';
        return 'quiet';
    }

    /** Subscribed: a watch of ours settled ok, or joined the recorder's. */
    _subscribed() {
        return this.mode === 'skipped' ? this.joined : this.ent.Positioning === 'ok' || this.ent.GPSData === 'ok';
    }

    /* ---------------- the values ---------------- */

    /** A Positioning or GPSData value (the hub calls this): decoded, maybe a fix. */
    _on(iface, field, v) {
        if (!this.wanted || this.stopped) return;
        try {
            const t = this.mono();
            const IF = this.IF;
            this._shape(iface, field, v);
            const d = this.RS.decode(iface, field, v, this.st);
            if (iface === IF.POS) {
                if (isNum(d.lat) && isNum(d.lon)) {
                    this._count('nav', t);
                    this._fix('nav', t, d.lat, d.lon, isNum(d.heading_deg) ? d.heading_deg : null, 'map');
                }
            } else if (field === 'GPSPositionExtendedCAN') {
                this.qual = { fix: d.gps_fix, dr: d.gps_dr, t };
            } else if (field === 'GPSPositionCAN' && isNum(d.gnss_lat) && isNum(d.gnss_lon)) {
                this._count('gnss', t);
                const Q = this.qual && t - this.qual.t <= QUALITY_MS ? this.qual : null;
                const q = !Q ? null : Q.fix === 3 ? '3d' : Q.fix === 2 ? '2d' : Q.dr === 1 ? 'dr' : null;
                if (q) this._fix('gnss', t, d.gnss_lat, d.gnss_lon, null, q);
            }
        } catch (e) { this._err('handler', e); }
    }

    /**
     * Whether a fix of src is the chosen one now: nav always, gnss while nav's last is over NAV_FRESH_MS old.
     * 'helper' (a root helper's fixes from a file, a later release) and anything else: never in 0.33.0.
     */
    _choose(src, t) {
        if (src === 'nav') return true;
        if (src === 'gnss') return this.lastNav === null || t - this.lastNav > NAV_FRESH_MS;
        return false;
    }

    _fix(src, t, lat, lon, navHdg, q) {
        if (!this._choose(src, t)) return;
        if (src === 'nav') this.lastNav = t; else this.lastGnss = t;
        const kmh = this._kmh(t);
        let hdg = null, hs = null;
        if (src === 'nav' && navHdg !== null && kmh !== null && kmh >= HDG_NAV_KMH) { hdg = navHdg % 360; hs = 'nav'; }
        const a = this.anchor;
        if (!a || a.src !== src || t - a.t > ANCHOR_MS || t < a.t) this.anchor = { src, t, lat, lon };
        else if (metres(a.lat, a.lon, lat, lon) >= HDG_COURSE_M) {
            if (hdg === null && kmh !== null && kmh >= HDG_COURSE_KMH) { hdg = bearing(a.lat, a.lon, lat, lon); hs = 'course'; }
            this.anchor = { src, t, lat, lon };
        }
        if (hdg !== null) this.hdgKeep = { deg: hdg, src: hs, t };
        const k = this.hdgKeep && t - this.hdgKeep.t <= HDG_KEEP_MS && t >= this.hdgKeep.t ? this.hdgKeep : null;
        const fix = Object.freeze({ t, lat, lon, hdg: k ? k.deg : null, hdgSrc: k ? k.src : null, src, q });
        this.last = fix;
        this.noFixMs = 0;
        this.listeners.slice().forEach((fn) => { try { fn(fix); } catch (e) { this._err('onFix listener', e); } });
    }

    /** Vehicle2 statusCarSpeed2 (joined): the speed for the headings, the driving time for 'none' and the rates line. */
    _speed(v) {
        if (!this.wanted || this.stopped) return;
        try {
            const t = this.mono();
            const d = this.RS.decode(this.IF.V2, 'statusCarSpeed2', v, this.st);
            const kmh = isNum(d.speed_kmh) ? d.speed_kmh : null;
            const prev = this.v2;
            if (prev && prev.kmh !== null && prev.kmh > DRIVE_KMH && t >= prev.t) {
                const dt = Math.min(t - prev.t, SPEED_STALE_MS);
                if (this._subscribed()) this.noFixMs += dt;
                this.drivenMs += dt;
                if (this.drivenMs >= RATE_LOG_MS) { this.drivenMs = 0; this._rates(t); }
            }
            this.v2 = { kmh, t };
        } catch (e) { this._err('speed', e); }
    }

    /** km/h now, or null: none yet, 65535, or 3 km/h and more with nothing new for 2 s (below 3 it holds: standing). */
    _kmh(t) {
        const s = this.v2;
        if (!s || s.kmh === null) return null;
        if (s.kmh >= SPEED_HOLD_KMH && t - s.t > SPEED_STALE_MS) return null;
        return s.kmh;
    }

    _count(src, t) {
        const a = this.rate[src];
        a.push(t);
        while (a.length && (t - a[0] > RATE_MS || a[0] > t)) a.shift();
        if (a.length > 6000) a.splice(0, a.length - 6000);
    }

    _hz(src, t) {
        const a = this.rate[src];
        let n = 0;
        for (let i = 0; i < a.length; i++) if (t - a[i] <= RATE_MS && a[i] <= t) n++;
        return Math.round(n / (RATE_MS / 1000) * 10) / 10;
    }

    /** The rates line (once per 10 minutes of driving): rates, the fix's kind and the heading's source, nothing else. */
    _rates(t) {
        const f = this.last;
        this._say('info', 'cams pos: nav ' + this._hz('nav', t).toFixed(1) + ' Hz, gnss ' + this._hz('gnss', t).toFixed(1) + ' Hz, fix ' + (f ? f.q : 'none') +
            ', heading ' + (f && f.hdgSrc ? f.hdgSrc : 'none'));
    }

    /** Each field's first value, once, as a shape (every leaf a type: no coordinate, no street). */
    _shape(iface, field, v) {
        const key = iface + '|' + field;
        if (this.shaped[key]) return;
        this.shaped[key] = true;
        let s = '?';
        try { s = String(this.RS.shape(v)).slice(0, 600); } catch (e) { s = '?'; }
        this._say('info', 'cams pos: first ' + short(iface) + '.' + field + ': ' + s);
    }

    /* ---------------- files, log ---------------- */

    /** A breaker's version (at most MARK_MAX bytes, trimmed), or null: none (or not readable). Never writes. */
    _readMark(file) {
        let fd = null;
        try {
            fd = this.fs.openSync(file, 'r');
            const buf = Buffer.alloc(MARK_MAX);
            const n = this.fs.readSync(fd, buf, 0, MARK_MAX, 0);
            return buf.slice(0, Math.max(0, n || 0)).toString('utf8').trim();
        } catch (e) {
            return null;
        } finally {
            if (fd !== null) { try { this.fs.closeSync(fd); } catch (e) { /* closed */ } }
        }
    }

    _say(level, msg) {
        try { if (this.log && typeof this.log[level] === 'function') this.log[level](msg); } catch (e) { /* the log never stops it */ }
    }

    /** One line per kind of trouble in 10 minutes: the error's code or first line, never a value. */
    _err(kind, e) {
        try {
            let t;
            try { t = this.mono ? this.mono() : Date.now(); } catch (x) { t = Date.now(); }
            const last = this._logged[kind];
            if (last !== undefined && t - last < LOG_EVERY_MS && t >= last) return;
            this._logged[kind] = t;
            const what = e && e.code ? e.code : e && e.message ? String(e.message).split('\n')[0].slice(0, 160) : String(e).slice(0, 160);
            this._say('warn', 'cams pos: ' + kind + ': ' + what);
        } catch (x) { /* never */ }
    }
}

Position.BREAKER = BREAKER;
Position.LIMITS = Object.freeze({ NAV_FRESH_MS, GNSS_FRESH_MS, QUALITY_MS, FIX_OK_MS, NONE_DRIVE_MS, DRIVE_KMH, HDG_NAV_KMH, HDG_COURSE_KMH, HDG_COURSE_M,
    HDG_KEEP_MS, RATE_MS, RATE_LOG_MS, JOIN_EVERY_MS, SPEED_STALE_MS, MIN_DELAY_MS, WATCHDOG_MS });
Position.metres = metres;
Position.bearing = bearing;

module.exports = Position;
