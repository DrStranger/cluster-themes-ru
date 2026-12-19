'use strict';
/**
 * cams.js - the speed cameras' service (Cat Clusters 0.33.0): the base (the owner's server's pack on the flash, or the
 * built-in one), its download through the trip recorder's link (a job in shared/rec_upload.js), the matcher
 * (shared/cams_match.js) fed by the position service (shared/position.js) and Vehicle2, and what the displays and the
 * page read. One object for the process, made by main.js in the engines' pass.
 *
 *   const cams = new Cams({ hub, settings, dataDir, appDir, version, log, position, uplink, countries, route, setTimeout,
 *       clearTimeout, now, mono, fs });     never throws (cams.broken); its Vehicle2 watch at once (it joins the engines'
 *                                           one subscription); no disk, no timer
 *   route() -> Maps on cluster's turn       (0.36, waze.js turnNow() of the cluster's engine, or null): before each fix the
 *                                           matcher gets nav.js routeOf(route(), now()) (its route gate, cams_match.js);
 *                                           a route() that throws gives null (one log line in 10 minutes); no route(),
 *                                           no nav.js or a matcher without setRoute: no gate
 *   cams.start()                            after the engines: the uploader's changes heard (up.onChange), then by the
 *                                           pairing (0.36, below): the store (flash or built-in) and position.want(camsOn
 *                                           and paired); the job only while camsOn
 *   cams.status() / cams.onStatus(fn)       the displays: at most 4 a second, the last change always delivered
 *   cams.view() / cams.onView(fn)           the page: at most once a second
 *   cams.checkNow() -> 'ok' | 'wait' | 'busy' | 'off'   «Обновить базу сейчас»: the job due now, at most once in 60 s
 *   cams.retryPos()                         «Проверить снова»: position.retry()
 *   cams.lastShown() -> { k, t } | null     the camera last shown (in memory only: never shown, never logged)
 *   cams.stop()
 *
 * status(): { v: 1, seq (+1 on every change of a field but speed), on (camsOn, started, a base loaded, a fix within
 * 5 s), cam: null | { kind, phase, m, warn, len, drS, lim, q, dir, unofficial, cc }, sec: null | { phase, avg, lim,
 * left, len, unofficial, corridor, ticket, sinceS }, speed (Vehicle2 km/h rounded; null: none yet, 65535, or 3 km/h
 * and more not renewed for 2 s; under 3 it holds) }: whole metres, no steps (the display steps them).
 * view(): { on, started, broken, pos: { state, src, hz, q, ageS, hdg, retried, joined, still }, data: { src, set,
 * serial, built, got, checked, ageDays, rows, countries, attr, lic, note, loadMB }, dl: { state, why, up, checked,
 * nextMs, canCheck }, countries: [{ cc, mode, dflt, mobile, legal, rows }] (all 56), counts }: never a coordinate, a
 * key k or the car's country. data.src: 'server' | 'base' | 'loading' | 'none' (paired, no base) | 'nokey' (no base
 * because no accepted key, below); dl.state: 'off' | 'noserver' | 'pairing' | 'refused' | 'busy' | 'due' | 'wait' | 'ok'.
 *
 * Cameras only after pairing (0.36, the owner's decision): the uploader's view (host and paired) is the gate.
 * - No key (no server set, or set and not paired yet): no base in memory, none read (neither the flash nor the
 *   built-in), the position not wanted (pos.state 'off'), no status (no warning, no card): data.src 'nokey'.
 * - Paired: the flash's server pack, else the built-in base until the server's first pack replaces it.
 * - Unpaired again (403 pending, «Отключить», «Подключить заново»): the base leaves memory; the flash stays.
 * - The server refuses the key (an index or pack answer 401 / 403 with the server's own error code, never 'pending':
 *   bad_token, no_token, wrong_car, revoked...): the base leaves memory and the server's pack leaves the flash
 *   (pack.json.gz, pack.json), and data/cams/refused ('refused <code>') keeps the cameras off over restarts, until the
 *   server answers 200 again or a new pairing starts (host set, not paired). A network error, a 5xx, a 429, a 401 / 403
 *   without the server's code drop nothing.
 *
 * The files (data/cams, 0700, made at the first write): pack.json.gz (the server's pack byte for byte, its SHA-256
 * checked, at most 2 MiB, written atomically 0600), pack.json ({ v: 1, set, etag, serial, sha256, bytes, count, built,
 * got, checked, on, cc }, at most 64 KiB; written after the pack), .loading ('<version> <serial> <sha256 of the bytes
 * loaded>' while a server pack loads: there at the next start with this version, the last load of those bytes killed
 * the process, so they are not loaded again, from the flash or downloaded anew, until the server gives other bytes: a
 * second crash would uninstall the app; a mark of this version without a SHA-256 holds back the flash pack of its
 * serial, or any when pack.json is gone). A server pack is never loaded without its .loading on the flash (data/ full
 * or read-only: the base in use stays, 'disk', 24 h). At the start the hidden tmp files other processes left there go.
 * data/cams that is no folder: nothing read or written ('disk').
 * The job ('cams', only while camsOn): due when never checked, 24 h after the last check by the wall clock (when it is
 * right and has not gone back; else by the monotonic one: S3 stops it, the uploader wakes at least hourly), after a
 * failure by its wait, at once after «Обновить базу сейчас». One request a step: GET <prefix>/api/v1/cams/index, then
 * (a new ETag) GET <prefix>/api/v1/cams?set=europe&f=1 (else balkans) with If-None-Match of the saved pack of that set.
 * A pack 200: Content-Length (at most 2 MiB, the body that long), X-Sha256, the memory check (rss + 2 gz + 64 n + 1 MiB
 * <= 176 MiB), the files, .loading, the scanner on the same Buffer (16 MiB of text, 250 000 rows), its set, at least one
 * country in its header; then it replaces the base in use whole (the built-in one too), once the matcher is free (10
 * minutes at most: 'cams: swap waited <s> s'). The rows the car drops itself: a country not in the pack's header, a
 * country off (the live index's modes over the header's), a zone country's non-zone rows, mobile rows where the country
 * forbids them, Italy's mobile rows while the pack's sources name it_bz (South Tyrol's posts of the day: mobile police),
 * and all of Italy while it_bz is named and Italy is «Только зона» on the server (the posts would come as zones: note
 * 'it_bz_zone'). A kind switched off or a country's mode changed ends at once what is shown of it (the matcher's recheck).
 * The log ('[cams]' by main.js): the lines of the contract §K.8 only; never a coordinate, a key, the limit or kind of a
 * camera over time, the car's country, an ETag, the key or the server's address. Errors once per 10 minutes per kind.
 * Nothing here throws to a caller, into a timer, a stream or a SOME/IP handler. Plain Node 8 (8.16.2), core modules only.
 */
const path = require('path');
const crypto = require('crypto');

function load(name) { try { return require(name); } catch (e) { return null; } }

const V2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const DAY = 86400000;
const HOUR = 3600000;
const CLOCK_FLOOR = Date.UTC(2026, 0, 1);
const PACK_MAX = 2097152;
const META_MAX = 65536;
const MAX_RAW = 16777216;
const MAX_ROWS = 250000;
const MEM_LIMIT = 176 * 1048576;
const FIX_ON_MS = 5000;
const STATUS_MS = 250;
const VIEW_MS = 1000;
const TICK_MS = 200;
const SWAP_MAX_MS = 600000;
const CHECK_EVERY_MS = 60000;
const FAILS_MAX = 6;
const LOG_EVERY_MS = 600000;
const DEADLINE_MS = 180000;
const SPEED_STALE_MS = 2000;
const SPEED_HOLD_KMH = 3;
const BASE_OLD_DAYS = 60;
const INDEX_PATH = '/api/v1/cams/index';
const ETAG_RE = /^"\d{1,9}-[0-9a-f]{8}"$/;
const SET_RE = /^[a-z]{2}$|^(balkans|europe)$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const CC_RE = /^[A-Z]{2}$/;
const CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;          // the server's own error code (server/lib/http.js apiError)
const REFUSED_FILE = 'refused';
const TMP_RE = /^\..+\.(\d+)\.\d+\.tmp$/;
const TLS_RE = /^(CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|ERR_TLS_|ERR_SSL_|HOSTNAME_)|^(EPROTO|ALTNAME)$/;   // ALTNAME: the uploader's code for Node 8's name error
const MODES = ['warn', 'zone', 'off'];
const WAIT = { none_yet: HOUR, server_old: DAY, server_off: DAY, format: DAY, bad_request: DAY, bad_index: DAY, no_set: 6 * HOUR, too_big: DAY,
    bad_sha: HOUR, not_gzip: HOUR, disk: DAY, memory: DAY };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const isInt = (v) => isNum(v) && Math.floor(v) === v;
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const r1 = (x) => Math.round(x * 10) / 10;
function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

class Cams {
    constructor(opts) {
        this.broken = false;
        this.started = false;
        this.stopped = false;
        this.log = null;
        this._logged = Object.create(null);
        try { this._init(opts && typeof opts === 'object' ? opts : {}); } catch (e) {
            this.broken = true;
            this._err('constructor', e);
        }
    }

    _init(o) {
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.hub = o.hub || null;
        this.settings = o.settings || null;
        this.dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : null;
        this.dir = this.dataDir ? path.join(this.dataDir, 'cams') : null;
        this.appDir = typeof o.appDir === 'string' && o.appDir ? o.appDir : null;
        this.version = typeof o.version === 'string' ? o.version : '';
        this.position = o.position && typeof o.position.want === 'function' ? o.position : null;
        const ul = o.uplink || null;
        this.up = ul && typeof ul.addJob === 'function' ? ul : ul && ul.up && typeof ul.up.addJob === 'function' ? ul.up : null;
        this.C = o.countries && Array.isArray(o.countries.ROWS) ? o.countries : load('./cams_countries');
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.fs = o.fs || require('fs');
        this.pid = isInt(o.pid) ? o.pid : process.pid;
        this.memoryUsage = typeof o.memoryUsage === 'function' ? o.memoryUsage : () => process.memoryUsage();
        this.Store = typeof o.Store === 'function' ? o.Store : load('./cams_store');
        this.Matcher = typeof o.Matcher === 'function' ? o.Matcher : load('./cams_match');
        this.RecStore = o.RecStore || load('./rec_store');
        this.RS = o.RecSignals && typeof o.RecSignals.decode === 'function' ? o.RecSignals : load('./rec_signals');
        this.packOpen = typeof o.packOpen === 'function' ? o.packOpen : null;
        this.route = typeof o.route === 'function' ? o.route : null;
        this.Nav = this.route ? (o.Nav && typeof o.Nav.routeOf === 'function' ? o.Nav : load('./nav')) : null;
        if (!this.Store || !this.Matcher || !this.C) throw new Error('cams_store.js, cams_match.js or cams_countries.js missing');
        this.st = this.RS && typeof this.RS.newState === 'function' ? this.RS.newState() : {};
        this.on = false;
        this.kinds = { fixed: true, red: true, avg: true, mobile: true };
        this.warn = 'auto';
        this.store = null;              // the base in use
        this.src = 'none';              // 'server' | 'base' | 'none'
        this.loading = false;           // the first load (flash or built-in) going on
        this.loadStarted = false;
        this.baseTried = false;
        this.serverLoading = false;     // a server pack being scanned
        this.pending = null;            // { store, src, since } waiting for a free matcher
        this.meta = null;               // pack.json
        this.live = null;               // the index's modes { RS: { mode, mobile } }
        this.checked = null;            // wall ms of the last check (200 / 304 / the same ETag)
        this.checkedMono = null;
        this.wait = null;               // after a failure: { mono, wall }
        this.why = null;
        this.fails = 0;
        this.force = false;
        this.lastForce = null;
        this.pick = null;               // the index's set to fetch next
        this.reqBusy = false;
        this.saving = 0;                // pack.json writes going on (in the background)
        this.diskBad = false;
        this.crashed = null;            // the serial whose last load did not finish
        this.crashedSha = null;         // and the SHA-256 of its bytes: a download of the same bytes is not loaded either
        this.sticky = null;             // the flash pack not loaded at the start: 'crashed' | 'memory' (until another pack loads)
        this.loadMB = null;
        this.keyed = null;              // 0.36: the gate (paired and not refused; null: not looked at yet)
        this.wanted = null;             // position.want() last given
        this.refused = false;           // the server refused the key (its pack deleted; data/cams/refused)
        this.unUp = null;               // the uploader's onChange, undone at stop()
        this.jobRemove = null;
        this.modeArr = []; this.mobArr = []; this.lhtArr = [];
        this.matcher = new this.Matcher({
            store: null, kinds: this.kinds, warn: this.warn,
            mode: (c) => this.modeArr[c] || 'off', mobileOk: (c) => !!this.mobArr[c], lht: (c) => !!this.lhtArr[c],
        });
        this.v2 = null;                 // { kmh, t }
        this.lastFixT = null;
        this.tickTimer = null;
        this.statusTimer = null; this.viewTimer = null;
        this.statusFns = []; this.viewFns = [];
        this.seq = 0; this.statusKey = null; this.statusObj = null; this.statusAt = null; this.statusSent = null;
        this.viewAt = null; this.viewDirty = false;
        this.shown = null;
        this.unFix = null;
        // its own Vehicle2 watch, now (the engines' pass: it joins their one subscription)
        if (this.hub && typeof this.hub.watch === 'function') {
            try {
                const p = this.hub.watch(V2, '1', { statusCarSpeed2: (v) => this._v2(v) }, this.log || undefined);
                if (p && typeof p.catch === 'function') p.catch((e) => this._err('watch', e));
            } catch (e) { this._err('watch', e); }
        }
        this.job = { name: 'cams', dueIn: () => this._dueIn(), run: (get) => this._run(get) };
    }

    /* ---------------- the outside ---------------- */

    start() {
        if (this.broken || this.started || this.stopped) return;
        this.started = true;
        try {
            if (this.settings && typeof this.settings.onChange === 'function') {
                this.settings.onChange((key) => { try { if (typeof key === 'string' && key.indexOf('cams') === 0) this._apply(false); } catch (e) { this._err('setting', e); } });
            }
        } catch (e) { this._err('settings', e); }
        try { this._cleanTmp(); } catch (e) { this._err('tmp', e); }
        try { if (this._readRefused()) { this.refused = true; this.why = 'refused'; } } catch (e) { this._err('refused', e); }
        try {
            if (this.position && typeof this.position.onFix === 'function') this.unFix = this.position.onFix((f) => this._fix(f));
        } catch (e) { this._err('position', e); }
        // the pairing comes and goes with the uploader's view (server.json read later than this, «Принять», 403 pending,
        // «Отключить», «Подключить заново»): every change of it looks at the gate again
        try {
            if (this.up && typeof this.up.onChange === 'function') {
                const u = this.up.onChange(() => { try { this._gate(); } catch (e) { this._err('gate', e); } });
                this.unUp = typeof u === 'function' ? u : null;
            }
        } catch (e) { this._err('uploader', e); }
        this._apply(true);
    }

    status() {
        try { return this._refresh(); } catch (e) { this._err('status', e); return { v: 1, seq: this.seq, on: false, cam: null, sec: null, speed: null }; }
    }

    onStatus(fn) { return this._sub(this.statusFns, fn); }
    onView(fn) { return this._sub(this.viewFns, fn); }

    view() {
        try { return this._view(); } catch (e) {
            this._err('view', e);
            return { on: !!this.on, started: !!this.started, broken: true, pos: this._posView(), data: { src: 'none', set: '', serial: null, built: '', got: null, checked: null, ageDays: null,
                rows: 0, countries: 0, attr: '', lic: [], note: null, loadMB: null }, dl: { state: 'off', why: null, up: null, checked: null, nextMs: null, canCheck: false }, countries: [],
            counts: this._counts() };
        }
    }

    checkNow() {
        try {
            const v = this._upView();
            if (!this.on || !this.started || this.stopped || !v || !v.host || !v.paired || !this.jobRemove) return 'off';
            if (this.reqBusy || this.serverLoading || this.loading) return 'busy';
            const t = this.mono();
            if (this.lastForce !== null && t - this.lastForce < CHECK_EVERY_MS && t >= this.lastForce) return 'wait';
            this.lastForce = t;
            this.force = true;
            this.fails = 0;
            try { if (typeof this.up.nudge === 'function') this.up.nudge(); } catch (e) { this._err('nudge', e); }
            this._viewChanged();
            return 'ok';
        } catch (e) { this._err('checkNow', e); return 'off'; }
    }

    retryPos() {
        try { return this.position && typeof this.position.retry === 'function' ? !!this.position.retry() : false; } catch (e) { this._err('retryPos', e); return false; }
    }

    lastShown() { return this.shown ? { k: this.shown.k, t: this.shown.t } : null; }

    stop() {
        if (this.stopped) return;
        this.stopped = true;
        try {
            this._jobOff();
            this._stopTick();
            if (this.statusTimer) { this.clearTimeout(this.statusTimer); this.statusTimer = null; }
            if (this.viewTimer) { this.clearTimeout(this.viewTimer); this.viewTimer = null; }
            if (this.unFix) { this.unFix(); this.unFix = null; }
            if (this.unUp) { this.unUp(); this.unUp = null; }
            this.statusFns = []; this.viewFns = [];
        } catch (e) { this._err('stop', e); }
    }

    /* ---------------- settings ---------------- */

    _setting(key) { try { return this.settings && typeof this.settings.get === 'function' ? this.settings.get(key) : undefined; } catch (e) { return undefined; } }

    _apply(first) {
        if (this.stopped) return;
        try {
            const on = this._setting('camsOn') !== false;
            this.kinds = { fixed: this._setting('camsFixed') !== false, red: this._setting('camsRed') !== false, avg: this._setting('camsAvg') !== false,
                mobile: this._setting('camsMobile') !== false };
            const w = this._setting('camsWarn');
            const n = Number(w);
            this.warn = w === undefined || w === 'auto' || !(n > 0) ? 'auto' : n;
            this.matcher.setOptions({ kinds: this.kinds, warn: this.warn });
            if (first || on !== this.on) {
                this.on = on;
                if (on) {
                    this._jobOn();
                    this._say('info', 'cams: on');
                } else {
                    this._jobOff();
                    this._stopTick();
                    this.matcher.setStore(this.store);
                    this.lastFixT = null;
                    this.force = false;
                    this.pick = null;
                    this._say('info', 'cams: off');
                }
            }
        } catch (e) { this._err('apply', e); }
        // the position and the base by camsOn and the pairing (the gate)
        try { this._gate(); } catch (e) { this._err('gate', e); }
        this._emit();
        this._viewChanged();
    }

    /* ---------------- the pairing (0.36: cameras only with an accepted key) ---------------- */

    /** The uploader's view says a server is set and this car paired with it. */
    _paired(v) { return !!(v && v.host && v.paired); }

    /**
     * The gate looked at again (the start, camsOn, every change of the uploader's view): a new pairing starting (host
     * set, not paired: «Подключить заново», another server) ends a refusal; paired and not refused: the position (with
     * camsOn) and the base (flash, else built-in); else no base in memory and no position.
     */
    _gate() {
        if (this.stopped || !this.started) return;
        const v = this._upView();
        if (this.refused && v && v.host && !v.paired) this._unrefuse('pairing');
        const keyed = this._paired(v) && !this.refused;
        if (keyed !== this.keyed) {
            const was = this.keyed;
            this.keyed = keyed;
            if (!keyed) this._drop();
            if (keyed) this._say('info', 'cams: paired: the base loads');
            else if (was !== null || this.refused) this._say('info', 'cams: ' + (this.refused ? 'refused' : 'not paired') + ': no base, no warnings');
        }
        const want = !!(this.on && keyed);
        if (want !== this.wanted) {
            this.wanted = want;
            if (this.position) { try { this.position.want(want); } catch (e) { this._err('position', e); } }
        }
        if (want) this._ensureLoad();
        this._emit();
        this._viewChanged();
    }

    /** No base in memory (no key, or refused): nothing shown, the next pairing loads again (the flash, else the built-in). */
    _drop() {
        this.store = null;
        this.src = 'none';
        this.pending = null;
        this.lastFixT = null;
        try {
            this.matcher.setStore(null);
            this.matcher.ticket = null;            // a toll ticket holds no row, but its average is a warning too
            this._modes();
        } catch (e) { this._err('drop', e); }
        this.loadStarted = false;
        this.baseTried = false;
        this._stopTick();
    }

    /**
     * The server refused the key (its own code: bad_token, no_token, wrong_car, revoked...): the base out of memory, the
     * server's pack off the flash, the refusal kept on the flash (the next start loads nothing either).
     */
    _refusedBy(code) {
        const first = !this.refused;
        this.refused = true;
        this.why = 'refused';
        this.meta = null; this.checked = null; this.checkedMono = null;
        this.live = null; this.pick = null; this.sticky = null;
        this._drop();
        this._wipeFlash();
        if (first) {
            this._markRefused(code);
            this._say('warn', 'cams: the server refused the car (' + code + '): its base deleted, no warnings until paired again');
        }
        this._gate();
    }

    /** The refusal over (the server answered 200 again, or a new pairing started): its mark gone. */
    _unrefuse(why) {
        this.refused = false;
        if (this.why === 'refused') this.why = null;
        try { if (this._dirState() === 'ok') this.fs.unlinkSync(path.join(this.dir, REFUSED_FILE)); } catch (e) { if (!e || e.code !== 'ENOENT') this._err('refused', e); }
        this._say('info', 'cams: refusal over (' + why + ')');
    }

    /** data/cams/refused there (a refusal of an earlier run). */
    _readRefused() {
        if (this._dirState() !== 'ok') return false;
        try { return this.fs.lstatSync(path.join(this.dir, REFUSED_FILE)).isFile(); } catch (e) { return false; }
    }

    _markRefused(code) {
        if (!this._ensureDir()) return;
        const RS = this.RecStore;
        if (!RS || typeof RS.writeFileAtomicSync !== 'function') return;
        const err = RS.writeFileAtomicSync(path.join(this.dir, REFUSED_FILE), 'refused ' + code, { fs: this.fs, mode: 0o600, pid: this.pid });
        if (err) this._err('refused', err);
    }

    /** The server's pack off the flash (pack.json.gz, pack.json); .loading stays (its SHA-256 only, no row). */
    _wipeFlash() {
        if (this._dirState() !== 'ok') return;
        ['pack.json.gz', 'pack.json'].forEach((n) => {
            try { this.fs.unlinkSync(path.join(this.dir, n)); } catch (e) { if (!e || e.code !== 'ENOENT') this._err('wipe', e); }
        });
    }

    _jobOn() {
        if (this.jobRemove || !this.up) return;
        try {
            const r = this.up.addJob(this.job);
            this.jobRemove = typeof r === 'function' ? r : null;
        } catch (e) { this._err('job', e); }
    }

    _jobOff() {
        if (!this.jobRemove) return;
        try { this.jobRemove(); } catch (e) { this._err('job', e); }
        this.jobRemove = null;
    }

    /* ---------------- Vehicle2 and the fixes ---------------- */

    _v2(v) {
        if (this.stopped) return;
        try {
            const t = this.mono();
            let kmh = null;
            if (this.RS && typeof this.RS.decode === 'function') {
                const d = this.RS.decode(V2, 'statusCarSpeed2', v, this.st);
                kmh = d && isNum(d.speed_kmh) ? d.speed_kmh : null;
            } else {
                const raw = v && typeof v === 'object' ? v.speedVehicleCentreOfGravity : v;
                kmh = isNum(raw) && raw !== 65535 && raw >= 0 ? raw / 64 : null;
            }
            this.v2 = { kmh, t };
            if (!this.on || !this.started) return;
            this.matcher.speed(kmh, t);
            this._after(t);
        } catch (e) { this._err('speed', e); }
    }

    /** Vehicle2 km/h by the rule of status().speed: null, or the value (rounded). */
    _speedNow(t) {
        const s = this.v2;
        if (!s || s.kmh === null) return null;
        if (s.kmh >= SPEED_HOLD_KMH && t - s.t > SPEED_STALE_MS) return null;
        return Math.round(s.kmh);
    }

    _fix(f) {
        if (this.stopped || !this.on || !this.started) return;
        try {
            this.lastFixT = isNum(f && f.t) ? f.t : this.mono();
            if (this.route && this.Nav && typeof this.matcher.setRoute === 'function') this.matcher.setRoute(this._route());
            this.matcher.fix(f);
            this._after(this.mono());
        } catch (e) { this._err('fix', e); }
    }

    /** The route's next turn for the matcher's gate now (nav.js routeOf), or null. */
    _route() {
        let w = null;
        try { w = this.route(); } catch (e) { this._err('route', e); return null; }
        return w ? this.Nav.routeOf(w, this.now()) : null;
    }

    /** After the matcher moved: a waiting base swapped in when it is free, the status, the tick while busy. */
    _after(t) {
        this._swapCheck(t);
        this._emit();
        if (this.matcher.busy(t)) this._startTick(); else this._stopTick();
    }

    _startTick() {
        if (this.tickTimer || this.stopped) return;
        try {
            this.tickTimer = this.setTimeout(() => {
                this.tickTimer = null;
                try {
                    if (this.stopped || !this.on) return;
                    const t = this.mono();
                    this.matcher.tick(t);
                    this._after(t);
                } catch (e) { this._err('tick', e); }
            }, TICK_MS);
            if (this.tickTimer && typeof this.tickTimer.unref === 'function') this.tickTimer.unref();
        } catch (e) { this.tickTimer = null; this._err('tick', e); }
    }

    _stopTick() {
        if (!this.tickTimer) return;
        try { this.clearTimeout(this.tickTimer); } catch (e) { /* gone */ }
        this.tickTimer = null;
    }

    /* ---------------- the status ---------------- */

    _statusNow() {
        const t = this.mono();
        const loaded = !!this.store && (this.src === 'server' || this.src === 'base');
        const on = !!(this.on && this.started && !this.stopped && loaded && this.lastFixT !== null && t - this.lastFixT <= FIX_ON_MS && t >= this.lastFixT);
        let cam = null, sec = null;
        if (this.on && this.started && !this.stopped) {
            const s = this.matcher.state(t);
            cam = s.cam; sec = s.sec;
        }
        return { on, cam, sec, speed: this._speedNow(t), t };
    }

    _refresh() {
        const s = this._statusNow();
        const key = JSON.stringify([s.on, s.cam, s.sec]);
        const changed = key !== this.statusKey;
        if (changed) {
            this.statusKey = key;
            this.seq++;
            if (s.cam && (s.cam.phase === 'ahead' || s.cam.phase === 'in')) {
                const k = this.matcher.shown(s.t);
                if (k !== null && k !== undefined) this.shown = { k, t: this.now() };
            }
        }
        const out = { v: 1, seq: this.seq, on: s.on, cam: s.cam, sec: s.sec, speed: s.speed };
        this.statusObj = out;
        if (changed) this._deliver();
        return out;
    }

    _emit() { try { if (this.started) this._refresh(); } catch (e) { this._err('status', e); } }

    /** onStatus: at most every 250 ms, the last change always (a timer only while one is held back). */
    _deliver() {
        if (!this.statusFns.length || this.statusTimer) return;
        const t = this.mono();
        const wait = this.statusSent === null || t < this.statusSent ? 0 : STATUS_MS - (t - this.statusSent);
        const send = () => {
            this.statusTimer = null;
            this.statusSent = this.mono();
            const st = this.statusObj || this._refresh();
            this.statusFns.slice().forEach((fn) => { try { fn(st); } catch (e) { this._err('status listener', e); } });
        };
        if (wait <= 0) { send(); return; }
        try {
            this.statusTimer = this.setTimeout(() => { try { this.statusObj = null; this._refreshQuiet(); send(); } catch (e) { this.statusTimer = null; this._err('status', e); } }, wait);
            if (this.statusTimer && typeof this.statusTimer.unref === 'function') this.statusTimer.unref();
        } catch (e) { this.statusTimer = null; this._err('status', e); }
    }

    /** The status brought up to date without delivering (the held-back delivery sends it). */
    _refreshQuiet() {
        const fns = this.statusFns;
        this.statusFns = [];
        try { this._refresh(); } finally { this.statusFns = fns; }
    }

    _sub(list, fn) {
        if (typeof fn !== 'function') return () => {};
        list.push(fn);
        return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
    }

    /* ---------------- the view ---------------- */

    _viewChanged() {
        if (!this.viewFns.length || this.viewTimer || this.stopped) return;
        const t = this.mono();
        const wait = this.viewAt === null || t < this.viewAt ? 0 : VIEW_MS - (t - this.viewAt);
        const send = () => {
            this.viewTimer = null;
            this.viewAt = this.mono();
            const v = this.view();
            this.viewFns.slice().forEach((fn) => { try { fn(v); } catch (e) { this._err('view listener', e); } });
        };
        if (wait <= 0) { send(); return; }
        try {
            this.viewTimer = this.setTimeout(() => { try { send(); } catch (e) { this.viewTimer = null; this._err('view', e); } }, wait);
            if (this.viewTimer && typeof this.viewTimer.unref === 'function') this.viewTimer.unref();
        } catch (e) { this.viewTimer = null; this._err('view', e); }
    }

    _counts() {
        const c = this.matcher ? this.matcher.counts : null;
        if (!c) return { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0, routeDrop: 0 };
        return { warned: c.warned, kinds: Object.assign({}, c.kinds), passed: c.passed, lost: c.lost, parallel: c.parallel, sections: c.sections, routeDrop: c.routeDrop || 0 };
    }

    _posView() {
        const t = this.mono();
        const sp = this._speedNow(t);
        const still = sp === null || sp < SPEED_HOLD_KMH;
        const none = (state) => ({ state, src: null, hz: { nav: 0, gnss: 0 }, q: null, ageS: null, hdg: null, retried: false, joined: false, still });
        // no accepted key (0.36): the position is not wanted, so never a fault of it (no card «КАМЕРЫ НЕ РАБОТАЮТ»)
        if (!this.keyed) return none('off');
        let p = null;
        try { p = this.position ? this.position.view() : null; } catch (e) { p = null; }
        if (!p) return none(this.on ? 'error' : 'off');
        return { state: p.state, src: p.src, hz: { nav: p.hz ? p.hz.nav : 0, gnss: p.hz ? p.hz.gnss : 0 }, q: p.q, ageS: p.ageS, hdg: p.hdg, retried: !!p.retried, joined: !!p.joined, still };
    }

    _upView() {
        if (!this.up || typeof this.up.view !== 'function') return null;
        try { return this.up.view(); } catch (e) { return null; }
    }

    _view() {
        const t = this.mono(), now = this.now();
        const s = this.store;
        const meta = s ? s.meta : null;
        const src = !this.keyed ? 'nokey' : this.loading && !s ? 'loading' : this.src;
        let ageDays = null;
        if (src === 'server' && this.checked !== null && now >= CLOCK_FLOOR && now >= this.checked) ageDays = Math.floor((now - this.checked) / DAY);
        if (src === 'base' && meta && meta.built) { const b = Date.parse(meta.built); if (isNum(b) && now >= CLOCK_FLOOR && now >= b) ageDays = Math.floor((now - b) / DAY); }
        const data = {
            src, set: meta ? meta.set : '', serial: meta ? meta.serial : null, built: meta ? meta.built : '',
            got: src === 'server' && this.meta && isNum(this.meta.got) ? this.meta.got : null, checked: this.checked,
            ageDays, rows: s ? s.n : 0, countries: s ? s.countries() : 0, attr: meta ? meta.attr : '', lic: meta ? meta.lic.map((l) => l.slice()) : [],
            note: s && s.hasLic('it_bz') ? (this._itZone() ? 'it_bz_zone' : 'it_bz') : null, loadMB: this.loadMB,
        };
        const v = this._upView();
        const due = this._dueIn();
        let state;
        if (!this.on) state = 'off';
        else if (!v || !v.host) state = 'noserver';
        else if (!v.paired) state = 'pairing';
        else if (this.refused) state = 'refused';
        else if (this.reqBusy || this.serverLoading) state = 'busy';
        else if (due === 0) state = 'due';
        else if (this.why) state = 'wait';
        else state = 'ok';
        const canCheck = state !== 'off' && state !== 'noserver' && state !== 'pairing' && state !== 'refused' && state !== 'busy' && !this.loading && !!this.jobRemove &&
            (this.lastForce === null || t - this.lastForce >= CHECK_EVERY_MS || t < this.lastForce);
        const dl = { state, why: this.why, up: v ? v.state : null, checked: this.checked, nextMs: isNum(due) && due > 0 ? Math.round(due) : null, canCheck };
        const rows = s ? s.rowsByCc() : {};
        const itOff = this._itZone();
        const countries = this.C.ROWS.map((r) => {
            const m = this._modeOf(r[0]);
            return { cc: r[0], mode: r[0] === 'IT' && itOff ? 'off' : m.mode, dflt: r[1], mobile: m.mobile, legal: r[3], rows: rows[r[0]] || 0 };
        });
        return { on: !!this.on, started: !!this.started, broken: !!this.broken, pos: this._posView(), data, dl, countries, counts: this._counts() };
    }

    /** A country's mode and mobile in force: the live index's, else the base's header; not in the header: off. */
    _modeOf(cc) {
        const s = this.store;
        const hd = s && s.meta ? s.meta.cc[cc] : null;
        const live = this.live && own(this.live, cc) ? this.live[cc] : null;
        if (s && !hd) return { mode: 'off', mobile: false };
        if (live) return { mode: live.mode, mobile: live.mobile };
        if (hd) return { mode: hd.mode, mobile: hd.mobile };
        const r = this.C.byCc(cc);
        return { mode: r ? r.mode : 'off', mobile: r ? r.mobile : false };
    }

    /**
     * The pack names it_bz and Italy is «Только зона» in force: the server turns every Italian record into a zone, the
     * posts of the day too (mobile police the car cannot tell from the rest): all of Italy off in the car.
     */
    _itZone() {
        const s = this.store;
        return !!(s && s.meta && s.hasLic('it_bz') && this._modeOf('IT').mode === 'zone');
    }

    /** The matcher's per-row-country tables for the base in use; what it shows of a country now off ends at once. */
    _modes() {
        const s = this.store;
        this.modeArr = []; this.mobArr = []; this.lhtArr = [];
        if (s && s.meta) {
            const itBz = s.hasLic('it_bz'), itOff = this._itZone();
            s.meta.ccs.forEach((cc, i) => {
                const m = this._modeOf(cc);
                this.modeArr[i] = cc === 'IT' && itOff ? 'off' : m.mode;
                this.mobArr[i] = m.mobile && !(cc === 'IT' && itBz);
                const r = this.C.byCc(cc);
                this.lhtArr[i] = !!(r && r.lht);
            });
        }
        try { if (this.matcher && typeof this.matcher.recheck === 'function') this.matcher.recheck(); } catch (e) { this._err('recheck', e); }
    }

    /* ---------------- the base: flash, built-in, swap ---------------- */

    _ensureLoad() {
        // (a load still running from before an unpairing: its own end offers the base, taken only while paired)
        if (this.loadStarted || this.loading || this.stopped) return;
        this.loadStarted = true;
        this.loading = true;
        this._viewChanged();
        this._loadFlash(() => {
            try { if (!this.store && !this.pending) this._loadBase(); } catch (e) { this._err('base', e); }
            this.loading = false;
            this.loadStarted = !!this.keyed;          // unpaired meanwhile: the next pairing loads again
            this._viewChanged();
            this._emit();
            this._nudge();
        });
    }

    _nudge() { try { if (this.up && this.jobRemove && typeof this.up.nudge === 'function') this.up.nudge(); } catch (e) { this._err('nudge', e); } }

    /** data/cams: 'ok' (a folder), 'none' (not there), 'bad' (something else: a file, a link). */
    _dirState() {
        if (!this.dir) return 'bad';
        try {
            const st = this.fs.lstatSync(this.dir);
            return st.isDirectory() ? 'ok' : 'bad';
        } catch (e) { return e && e.code === 'ENOENT' ? 'none' : 'bad'; }
    }

    _ensureDir() {
        const d = this._dirState();
        if (d === 'ok') return true;
        if (d === 'bad') { this.diskBad = true; return false; }
        try { this.fs.mkdirSync(this.dir, 0o700); return true; } catch (e) {
            if (e && e.code === 'EEXIST' && this._dirState() === 'ok') return true;
            this._err('dir', e);
            return false;
        }
    }

    /** The hidden tmp files other processes left in data/cams (a write cut by the power: up to 2 MiB each). */
    _cleanTmp() {
        if (this._dirState() !== 'ok') return;
        let n = 0;
        let names = [];
        try { names = this.fs.readdirSync(this.dir); } catch (e) { this._err('tmp', e); return; }
        names.forEach((name) => {
            const m = TMP_RE.exec(name);
            if (!m || Number(m[1]) === this.pid) return;
            try { this.fs.unlinkSync(path.join(this.dir, name)); n++; } catch (e) { this._err('tmp', e); }
        });
        if (n > 0) this._say('info', 'cams: tmp: ' + n + ' removed');
    }

    _readMeta() {
        let fd = null;
        try {
            const f = path.join(this.dir, 'pack.json');
            fd = this.fs.openSync(f, 'r');
            const buf = Buffer.alloc(META_MAX + 1);
            const n = this.fs.readSync(fd, buf, 0, META_MAX + 1, 0);
            if (n > META_MAX) return null;
            const j = JSON.parse(buf.slice(0, n).toString('utf8'));
            if (!j || typeof j !== 'object' || j.v !== 1 || typeof j.set !== 'string' || !SET_RE.test(j.set)) return null;
            return {
                v: 1, set: j.set, etag: typeof j.etag === 'string' && ETAG_RE.test(j.etag) ? j.etag : null, serial: isInt(j.serial) ? j.serial : null,
                sha256: typeof j.sha256 === 'string' && SHA_RE.test(j.sha256) ? j.sha256 : null, bytes: isInt(j.bytes) ? j.bytes : null,
                count: isInt(j.count) && j.count >= 0 ? j.count : null, built: typeof j.built === 'string' ? j.built.slice(0, 40) : '',
                got: isNum(j.got) ? j.got : null, checked: isNum(j.checked) ? j.checked : null, on: j.on !== false, cc: this._ccOf(j.cc),
            };
        } catch (e) {
            return null;
        } finally {
            if (fd !== null) { try { this.fs.closeSync(fd); } catch (e) { /* closed */ } }
        }
    }

    /** The index's cc ({ RS: ['warn', 0] }) or pack.json's ({ RS: { mode, mobile } }) as { RS: { mode, mobile } }, or null. */
    _ccOf(x) {
        if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
        const out = {};
        let n = 0;
        for (const k of Object.keys(x)) {
            if (!CC_RE.test(k)) return null;
            const m = x[k];
            if (Array.isArray(m) && MODES.indexOf(m[0]) >= 0 && isInt(m[1])) out[k] = { mode: m[0], mobile: !(m[1] & 1) };
            else if (m && typeof m === 'object' && MODES.indexOf(m.mode) >= 0 && typeof m.mobile === 'boolean') out[k] = { mode: m.mode, mobile: m.mobile };
            else return null;
            n++;
        }
        return n ? out : null;
    }

    _writeMeta(m) {
        const RS = this.RecStore;
        if (!RS || typeof RS.writeFileAtomic !== 'function') return Promise.resolve(new Error('no writer'));
        const cc = {};
        Object.keys(m.cc || {}).forEach((k) => { cc[k] = { mode: m.cc[k].mode, mobile: m.cc[k].mobile }; });
        const text = JSON.stringify({ v: 1, set: m.set, etag: m.etag, serial: m.serial, sha256: m.sha256, bytes: m.bytes, count: m.count, built: m.built, got: m.got,
            checked: m.checked, on: m.on, cc });
        return RS.writeFileAtomic(path.join(this.dir, 'pack.json'), text, { fs: this.fs, mode: 0o600, pid: this.pid });
    }

    /** pack.json rewritten (checked, cc, etag), in the background; a failure is logged once. */
    _saveMeta() {
        if (!this.meta || this.diskBad || this._dirState() !== 'ok') return;
        this.saving++;
        // a refusal meanwhile: the pack.json this write put back goes again
        const after = () => { if (this.refused) this._wipeFlash(); };
        this._writeMeta(this.meta).then((err) => { this.saving--; if (err) this._err('pack.json', err); after(); }, (e) => { this.saving--; this._err('pack.json', e); after(); });
    }

    _loadingFile() { return path.join(this.dir, '.loading'); }

    _readLoading() {
        try { return String(this.fs.readFileSync(this._loadingFile(), 'utf8')).slice(0, 160).trim(); } catch (e) { return null; }
    }

    /** .loading as { ver, serial, sha (null: an older mark without one) }, or null. */
    _loadingMark() {
        const m = this._readLoading();
        if (m === null) return null;
        const p = m.split(/\s+/);
        return { ver: p[0] || '', serial: p[1] === undefined ? '' : p[1], sha: p[2] && SHA_RE.test(p[2]) ? p[2] : null };
    }

    /** The breaker written: true, or false (then no server pack may be loaded: a load that kills the process would repeat). */
    _markLoading(serial, sha) {
        if (!this._ensureDir()) return false;
        const RS = this.RecStore;
        if (!RS || typeof RS.writeFileAtomicSync !== 'function') return false;
        const err = RS.writeFileAtomicSync(this._loadingFile(), this.version + ' ' + serial + (sha ? ' ' + sha : ''), { fs: this.fs, mode: 0o600, pid: this.pid });
        if (err) { this._err('.loading', err); return false; }
        return true;
    }

    /** The SHA-256 of a file, read as a stream (64 KiB at a time): cb(hex | null). Never throws. */
    _fileSha(file, cb) {
        let done = false;
        const fin = (x) => { if (!done) { done = true; try { cb(x); } catch (e) { this._err('sha', e); } } };
        try {
            const h = crypto.createHash('sha256');
            const rs = this.fs.createReadStream(file, { highWaterMark: 65536 });
            rs.on('error', () => fin(null));
            rs.on('data', (c) => { try { h.update(c); } catch (e) { fin(null); rs.destroy(); } });
            rs.on('end', () => { try { fin(h.digest('hex')); } catch (e) { fin(null); } });
        } catch (e) { fin(null); }
    }

    _unmarkLoading() {
        try { this.fs.unlinkSync(this._loadingFile()); } catch (e) { if (!e || e.code !== 'ENOENT') this._err('.loading', e); }
    }

    /** Whether a pack of gz bytes and n rows may be loaded now (rss + 2 gz + 64 n + 1 MiB <= 176 MiB); else the log line. */
    _memOk(gz, n) {
        let rss = 0;
        try { const m = this.memoryUsage(); rss = m && isNum(m.rss) ? m.rss : 0; } catch (e) { rss = 0; }
        const rows = isInt(n) && n >= 0 ? n : Math.ceil(gz / 8);
        const est = 2 * gz + 64 * rows + 1048576;
        if (rss + est <= MEM_LIMIT) return true;
        this._say('warn', 'cams: pack refused: memory (rss ' + Math.round(rss / 1048576) + ' MB, needs ' + Math.round(est / 1048576) + ' MB)');
        return false;
    }

    /** The scanner with the turns' rss sampled (data.loadMB). */
    _scan(src, opts, cb) {
        let base = 0, peak = 0;
        try { base = this.memoryUsage().rss || 0; } catch (e) { base = 0; }
        peak = base;
        const onTurn = () => { try { const r = this.memoryUsage().rss || 0; if (r > peak) peak = r; } catch (e) { /* none */ } };
        this.Store.fromGzip(src, Object.assign({ maxRaw: MAX_RAW, maxRows: MAX_ROWS, onTurn }, opts || {}), (err, store) => {
            this.loadMB = r1(Math.max(0, peak - base) / 1048576);
            cb(err, store);
        });
    }

    /** A scanned server pack's last checks. -> null or the code. */
    _packProblem(store, set) {
        if (set ? store.meta.set !== set : !SET_RE.test(store.meta.set)) return 'bad_pack:set';
        if (store.n > MAX_ROWS) return 'bad_pack:rows';
        if (!Object.keys(store.meta.cc).length) return 'bad_pack:cc';
        return null;
    }

    _scanCode(err) { return err === 'too_big' || err === 'not_gzip' ? err : 'bad_pack:' + err; }

    /** At the start: the server's pack from the flash (see the top). done() always, once. */
    _loadFlash(done) {
        let called = false;
        const fin = () => { if (!called) { called = true; done(); } };
        try {
            const d = this._dirState();
            if (d === 'bad') { this.diskBad = true; this.why = 'disk'; return fin(); }
            if (d === 'none') return fin();
            const meta = this._readMeta();
            const gzFile = path.join(this.dir, 'pack.json.gz');
            let size = -1;
            try { const st = this.fs.lstatSync(gzFile); if (st.isFile()) size = st.size; } catch (e) { size = -1; }
            this.meta = meta;
            if (meta) { this._setChecked(meta.checked); if (meta.cc) this.live = meta.cc; }
            if (size <= 0 || size > PACK_MAX) { this.meta = null; this.checked = null; this.checkedMono = null; return fin(); }
            if (!this._memOk(size, meta ? meta.count : null)) { this.sticky = 'memory'; this.why = 'memory'; return fin(); }
            this._fileSha(gzFile, (sha) => {
                try { this._loadFlash2(meta, gzFile, size, sha, fin); } catch (e) { this._err('flash', e); this.serverLoading = false; fin(); }
            });
        } catch (e) { this._err('flash', e); this.serverLoading = false; fin(); }
    }

    /**
     * The flash pack, its bytes' SHA-256 known (null: unreadable, then any mark of this version holds it back): the
     * breaker of the last run, the breaker of this one (no breaker on the flash: not loaded, C-1), the scan.
     */
    _loadFlash2(meta, gzFile, size, sha, fin) {
        if (this.stopped) return fin();
        const mk = this._loadingMark();
        if (mk && mk.ver === this.version) {
            // this version's mark left by a load that never finished: those bytes killed the process (C-2: by their SHA-256;
            // a mark without one: the serial of pack.json, or any pack when pack.json is gone)
            const same = mk.sha ? mk.sha === sha || sha === null : !meta || meta.serial === null || String(meta.serial) === mk.serial;
            if (same) {
                const ser = meta && meta.serial !== null ? meta.serial : mk.serial || '?';
                this.crashed = ser;
                this.crashedSha = mk.sha || sha;
                this.sticky = 'crashed';
                this.why = 'crashed';
                this._say('warn', 'cams: pack #' + ser + ' not loaded: the last load did not finish');
                return fin();
            }
        }
        const serial = meta && meta.serial !== null ? meta.serial : '?';
        if (!this._markLoading(serial, sha)) {
            // no breaker on the flash (data/ full or read-only): not loaded, the built-in base; a day's wait (C-1)
            this.sticky = 'disk';
            this._fail('disk', WAIT.disk);
            return fin();
        }
        this.serverLoading = true;
        this._scan(gzFile, { sha256: true }, (err, store) => {
            this.serverLoading = false;
            this._unmarkLoading();
            try {
                const code = err ? this._scanCode(err) : this._packProblem(store, meta ? meta.set : null);
                if (code) {
                    this._say('warn', 'cams: pack refused: ' + code);
                    this.why = code;
                    this.meta = null; this.checked = null; this.checkedMono = null;          // checked again at once, and fetched anew
                    return fin();
                }
                if (!meta || meta.sha256 !== store.stats.sha256 || meta.set !== store.meta.set) {
                    // cut between the two writes (or pack.json gone): the pack's own header, the next check fetches anew
                    this.meta = { v: 1, set: store.meta.set, etag: null, serial: store.meta.serial, sha256: store.stats.sha256, bytes: size, count: store.n,
                        built: store.meta.built, got: meta ? meta.got : null, checked: meta ? meta.checked : null, on: true, cc: meta ? meta.cc : null };
                    this._saveMeta();
                }
                this._logPack(store);
                this._offer(store, 'server');
            } catch (e) { this._err('flash', e); }
            fin();
        });
    }

    /** The built-in base (apps/cat_clusters/cams/base.json in cams.pack), once per process, only with no server base. */
    _loadBase() {
        if (this.baseTried || !this.appDir || !this.keyed) return;
        this.baseTried = true;
        let pk = null;
        try {
            const opener = this.packOpen || ((dir) => { const kp = require('./kit/pack'); return kp.open(dir); });
            pk = opener(path.join(this.appDir, 'cams'));
        } catch (e) { pk = null; }
        if (!pk || typeof pk.json !== 'function' || (typeof pk.has === 'function' && !pk.has('base.json'))) return;
        const t0 = this.mono();
        let obj = null;
        try { obj = pk.json('base.json'); } catch (e) { obj = null; }
        pk = null;
        const r = this.Store.fromObject(obj, { maxRows: MAX_ROWS });
        obj = null;
        if (r.err || !r.store) { this._err('base', { code: r.err || 'none' }); return; }
        this._say('info', 'cams: base built-in: ' + r.store.n + ' rows, ' + r.store.countries() + ' countries, loaded in ' + Math.max(0, Math.round(this.mono() - t0)) + ' ms');
        this._offer(r.store, 'base');
    }

    _logPack(store) {
        const st = store.stats || {};
        this._say('info', 'cams: pack ' + store.meta.set + ' #' + store.meta.serial + ': ' + store.n + ' rows, ' + store.countries() + ' countries, ' +
            Math.round((st.gz || 0) / 1024) + ' KB, loaded in ' + Math.round(st.ms || 0) + ' ms (' + (st.turns || 0) + ' turns, longest ' + Math.round(st.longestMs || 0) + ' ms)');
    }

    /** A new base: now when the matcher is free, else once it is (10 minutes at most). */
    _offer(store, src) {
        if (!this.keyed) return;                // unpaired or refused meanwhile: not taken (0.36)
        const t = this.mono();
        if (!this.store || !this.matcher.busy(t)) { this._swap(store, src, 0); return; }
        this.pending = { store, src, since: t };
    }

    _swapCheck(t) {
        const p = this.pending;
        if (!p) return;
        const waited = t - p.since;
        if (this.matcher.busy(t) && waited < SWAP_MAX_MS) return;
        this.pending = null;
        this._swap(p.store, p.src, waited);
    }

    _swap(store, src, waited) {
        this.store = store;
        this.src = src;
        this.matcher.setStore(store);
        this._modes();
        if (waited > 0) this._say('info', 'cams: swap waited ' + Math.round(waited / 1000) + ' s');
        this._emit();
        this._viewChanged();
    }

    /* ---------------- the job ---------------- */

    _setChecked(wall) {
        if (!isNum(wall)) { this.checked = null; this.checkedMono = null; return; }
        this.checked = wall;
        const now = this.now(), t = this.mono();
        this.checkedMono = now >= CLOCK_FLOOR && now >= wall ? t - (now - wall) : t;
    }

    _waitFor(ms) {
        const t = this.mono(), now = this.now();
        this.wait = { mono: t + ms, wall: now >= CLOCK_FLOOR ? now + ms : null };
    }

    _waitLeft() {
        const w = this.wait;
        if (!w) return 0;
        const t = this.mono(), now = this.now();
        const a = w.mono - t;
        const b = w.wall !== null && now >= CLOCK_FLOOR ? w.wall - now : Infinity;
        const left = Math.min(a, b);
        if (left <= 0) { this.wait = null; return 0; }
        return left;
    }

    /** The job's time: null (nothing to do: off, no server, not paired, loading) or ms (0: now). */
    _dueIn() {
        try {
            if (!this.on || !this.started || this.stopped || this.diskBad) return null;
            const v = this._upView();
            if (!v || !v.host || !v.paired) return null;
            if (this.loading || this.serverLoading || this.reqBusy) return null;
            if (this.force || this.pick) return 0;
            const w = this._waitLeft();
            if (w > 0) return Math.max(1, Math.round(w));
            if (this.checked === null) return 0;
            const now = this.now(), t = this.mono();
            const wallOk = now >= CLOCK_FLOOR && now >= this.checked;
            if (wallOk && now - this.checked >= DAY) return 0;
            const sinceMono = this.checkedMono === null ? 0 : t - this.checkedMono;
            if (sinceMono >= DAY) return 0;
            let left = DAY - sinceMono;
            if (wallOk) left = Math.min(left, DAY - (now - this.checked));
            return Math.max(1, Math.round(left));
        } catch (e) { this._err('dueIn', e); return null; }
    }

    _run(get) {
        let p;
        try { p = this.pick ? this._packStep(get) : this._indexStep(get); } catch (e) { this._err('job', e); p = Promise.resolve(); }
        return Promise.resolve(p).then(() => { this._viewChanged(); }, (e) => { this.reqBusy = false; this._err('job', e); this._viewChanged(); });
    }

    _codeOf(r) {
        if (r && r.json && typeof r.json.error === 'string') return r.json.error.slice(0, 40);
        if (r && r.err && r.err.code) return String(r.err.code).slice(0, 40);
        return null;
    }

    _logAnswer(what, r) {
        const code = this._codeOf(r);
        const line = 'cams: ' + what + ' ' + (r ? r.status || 0 : 0) + (code ? ' ' + code : '');
        if (r && (r.status === 200 || r.status === 304)) this._say('info', line);
        else this._once(what + '|' + (r ? r.status : 0) + '|' + code, 'info', line);
    }

    _fail(why, ms) {
        this.why = why;
        if (isNum(ms)) this._waitFor(ms);
    }

    /** A good answer: no reason left but the flash pack's own (crashed, memory) until another pack loads. */
    _ok() { this.why = this.sticky; this.fails = 0; this.wait = null; }

    /** A failure that is the link's: the uploader blocks or backs off; the job stays due; six in a row: an hour. */
    _netFail(r) {
        const code = r && r.err && r.err.code ? String(r.err.code) : '';
        const s = r ? r.status : 0;
        this.why = s === 401 || s === 403 ? 'refused' : TLS_RE.test(code) ? 'tls' : 'net';
        this.fails++;
        if (this.fails >= FAILS_MAX) { this.fails = 0; this.pick = null; this._waitFor(HOUR); }
    }

    /** What any answer but 200 (and the pack's 304) means for the job. */
    _answer(r) {
        const s = r ? r.status : 0;
        const code = r && r.json && typeof r.json.error === 'string' ? r.json.error : null;
        if (r && r.err && r.err.code === 'EMSGSIZE') { this.pick = null; this._refuse('too_big'); return; }
        if (s === 404 && code === 'none_yet') {
            this.pick = null;
            const ra = r && isNum(r.retryAfter) ? r.retryAfter : HOUR;
            this._fail('none_yet', Math.max(HOUR, Math.min(DAY, ra)));
            return;
        }
        if (s === 404) { this.pick = null; this._fail('server_old', WAIT.server_old); return; }
        if (s === 422) { this.pick = null; this._fail('format', WAIT.format); return; }
        if (s >= 400 && s < 500 && s !== 401 && s !== 403 && s !== 429) { this.pick = null; this._fail('bad_request', WAIT.bad_request); return; }
        this._netFail(r);
        // 0.36: the server itself refused the key (its own code; 'pending' is the uploader's: pair again)
        if ((s === 401 || s === 403) && !(r && r.err) && code !== null && code !== 'pending' && CODE_RE.test(code)) this._refusedBy(code);
    }

    _refuse(code) {
        this._say('warn', 'cams: pack refused: ' + code);
        const base = code.indexOf('bad_pack:') === 0 ? DAY : WAIT[code] || DAY;
        this._fail(code, base);
    }

    /** The index's answer checked (see server/API.md), or null. */
    _index(j) {
        if (!j || typeof j !== 'object' || j.ok !== true || j.format !== 1 || typeof j.on !== 'boolean' || !Array.isArray(j.sets) || j.sets.length > 128) return null;
        const sets = [];
        for (const x of j.sets) {
            if (!x || typeof x !== 'object' || typeof x.set !== 'string' || !SET_RE.test(x.set) || !isInt(x.serial) || typeof x.etag !== 'string' || !ETAG_RE.test(x.etag) ||
                !isInt(x.bytes)) return null;
            sets.push({ set: x.set, serial: x.serial, etag: x.etag, bytes: x.bytes, count: isInt(x.count) && x.count >= 0 ? x.count : null,
                built: typeof x.built === 'string' ? x.built.slice(0, 40) : '' });
        }
        if (!j.cc || typeof j.cc !== 'object' || Array.isArray(j.cc)) return null;
        const cc = {};
        for (const k of Object.keys(j.cc)) {
            const m = j.cc[k];
            if (!CC_RE.test(k) || !Array.isArray(m) || MODES.indexOf(m[0]) < 0 || !isInt(m[1])) return null;
            cc[k] = { mode: m[0], mobile: !(m[1] & 1) };
        }
        return { on: j.on, sets, cc };
    }

    async _indexStep(get) {
        this.force = false;
        this.reqBusy = true;
        this._viewChanged();
        let r;
        try { r = await get(INDEX_PATH); } finally { this.reqBusy = false; }
        this._logAnswer('index', r);
        if (!r || r.status !== 200) { this._answer(r); return; }
        if (this.refused) { this._unrefuse('accepted'); this._gate(); }      // the server takes the key again
        const ix = this._index(r.json);
        if (!ix) { this._fail('bad_index', WAIT.bad_index); return; }
        this.live = Object.keys(ix.cc).length ? ix.cc : this.live;
        this._modes();
        if (this.meta && this.live) { this.meta.cc = this.live; this.meta.on = ix.on; }
        if (!ix.on) { this._fail('server_off', WAIT.server_off); this._saveMeta(); return; }
        const pick = ix.sets.find((x) => x.set === 'europe') || ix.sets.find((x) => x.set === 'balkans');
        if (!pick) { this._fail('no_set', WAIT.no_set); return; }
        if (pick.bytes > PACK_MAX) { this._refuse('too_big'); return; }
        const m = this.meta;
        if (m && m.set === pick.set && m.etag && m.etag === pick.etag) {
            this._ok();
            this.meta.checked = this.now();
            this._setChecked(this.meta.checked);
            this._saveMeta();
            return;
        }
        this.pick = pick;
        this._ok();
    }

    async _packStep(get) {
        const pick = this.pick;
        const m = this.meta;
        const opts = { max: PACK_MAX, deadlineMs: DEADLINE_MS };
        if (m && m.set === pick.set && m.etag) opts.etag = m.etag;
        this.reqBusy = true;
        this._viewChanged();
        let r;
        try { r = await get('/api/v1/cams?set=' + pick.set + '&f=1', opts); } finally { this.reqBusy = false; }
        this._logAnswer('pack ' + pick.set + ':', r);
        if (r && r.status === 304 && !r.err) {
            this.pick = null;
            this._ok();
            if (this.meta) { this.meta.checked = this.now(); this._setChecked(this.meta.checked); this._saveMeta(); } else this._setChecked(this.now());
            return;
        }
        if (!r || r.status !== 200 || r.err) { this._answer(r); return; }
        this.pick = null;
        await this._take(pick, r);
    }

    /** A pack's 200 (§D.3): length, SHA-256, ETag, memory, the files, .loading, the scan (not awaited), the swap. */
    async _take(pick, r) {
        const body = Buffer.isBuffer(r.body) ? r.body : null;
        const lenText = typeof r.len === 'string' ? r.len.trim() : '';
        const len = /^\d{1,9}$/.test(lenText) ? Number(lenText) : null;
        if (len === null || len > PACK_MAX || !body || body.length !== len) { this._refuse('bad_pack:length'); return; }
        const sha = crypto.createHash('sha256').update(body).digest('hex');
        if (typeof r.sha !== 'string' || !SHA_RE.test(r.sha) || r.sha !== sha) { this._refuse('bad_sha'); return; }
        const etag = typeof r.etag === 'string' && ETAG_RE.test(r.etag) ? r.etag : null;
        const cnt = typeof r.count === 'string' && /^\d{1,7}$/.test(r.count.trim()) ? Number(r.count) : pick.count;
        const ser = typeof r.serial === 'string' && /^\d{1,9}$/.test(r.serial.trim()) ? Number(r.serial) : pick.serial;
        if (!this._memOk(body.length, cnt)) { this._fail('memory', WAIT.memory); return; }
        if (this.crashedSha && sha === this.crashedSha) {
            // the very bytes whose load killed the process at the last start: never again (C-2)
            this._say('warn', 'cams: pack #' + ser + ' not loaded: the last load did not finish');
            this.why = 'crashed';
            this._fail('crashed', DAY);
            return;
        }
        const now = this.now();
        const meta = { v: 1, set: pick.set, etag, serial: ser, sha256: sha, bytes: body.length, count: isInt(cnt) ? cnt : null, built: pick.built, got: now, checked: now,
            on: true, cc: this.live };
        let wrote = false;
        if (this._ensureDir()) {
            const e1 = await this.RecStore.writeFileAtomic(path.join(this.dir, 'pack.json.gz'), body, { fs: this.fs, mode: 0o600, pid: this.pid });
            const e2 = e1 ? e1 : await this._writeMeta(meta);
            if (e1 || e2) this._err('write', e1 || e2); else wrote = true;
        }
        const marked = wrote && this._markLoading(ser, sha);
        if (!marked) {
            // no breaker on the flash (C-1): a load that kills the process would come again at every start: the base in
            // use stays, a day's wait (the pack is on the flash when it was written: the next start loads it with one)
            this._fail('disk', WAIT.disk);
            this._viewChanged();
            return;
        }
        this.serverLoading = true;
        this._viewChanged();
        this._scan(body, {}, (err, store) => {
            this.serverLoading = false;
            this._unmarkLoading();
            try {
                const code = err ? this._scanCode(err) : this._packProblem(store, pick.set);
                if (code) {
                    this._refuse(code);
                    this.meta = Object.assign({}, meta, { etag: null }); this._saveMeta();
                } else {
                    this.crashed = null;
                    this.crashedSha = null;
                    this.sticky = null;
                    this.meta = meta;
                    this._setChecked(now);
                    this.why = null; this.wait = null;
                    this.fails = 0;
                    this._logPack(store);
                    this._offer(store, 'server');
                }
            } catch (e) { this._err('take', e); }
            this._viewChanged();
            this._nudge();
        });
    }

    /* ---------------- log ---------------- */

    _say(level, msg) {
        try { if (this.log && typeof this.log[level] === 'function') this.log[level](msg); } catch (e) { /* the log never stops it */ }
    }

    /** A line once per 10 minutes per key. */
    _once(key, level, msg) {
        let t;
        try { t = this.mono ? this.mono() : Date.now(); } catch (x) { t = Date.now(); }
        const last = this._logged[key];
        if (last !== undefined && t - last < LOG_EVERY_MS && t >= last) return;
        this._logged[key] = t;
        this._say(level, msg);
    }

    /** 'cams: <where>: <code>', once per 10 minutes per kind: the error's code or first line, never a value. */
    _err(where, e) {
        try {
            const what = e && e.code ? String(e.code) : e && e.message ? String(e.message).split('\n')[0].slice(0, 160) : String(e).slice(0, 160);
            this._once('err|' + where, 'warn', 'cams: ' + where + ': ' + what);
        } catch (x) { /* never */ }
    }
}

Cams.LIMITS = Object.freeze({ DAY, PACK_MAX, MAX_RAW, MAX_ROWS, MEM_LIMIT, FIX_ON_MS, STATUS_MS, VIEW_MS, TICK_MS, SWAP_MAX_MS, CHECK_EVERY_MS, FAILS_MAX,
    DEADLINE_MS, BASE_OLD_DAYS });
module.exports = Cams;
