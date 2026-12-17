'use strict';
/**
 * lazy_watch.js - watches that must not hold up the engines' (Cat Clusters 0.31.0, the signal probe sig_probe.js).
 *
 *   const lazy = new LazyWatch({ hub, joins, list, breaker, version, log, mono, setTimeout, clearTimeout, fs,
 *       minDelayMs: 15000, watchdogMs: 30000, onChange });
 *   lazy.start()            once: nothing before it; a second call does nothing
 *   lazy.state(name)        'off' | 'waiting' | 'pending' | 'ok' | 'error' | 'skipped' | 'hung' | 'absent'
 *   lazy.hung, lazy.skipped, lazy.retry(), lazy.joinNow(), lazy.stop()
 *
 *   list:  [{ name, iface, inst, handlers }]   new interfaces (de.bmw.body.Light, ...VehicleStabilizationManagement)
 *   joins: [{ name, iface, inst, handlers }]   watches someone else already runs (nav.js's lanes): joined, never begun
 *   onChange(name, state, why): a list entry's state changed (why: the watch's error, at most 120 characters)
 *
 * Why lazily: kit/runtime/signals.js runs every native step (buildProxy, init, subscribe, every call of the engine-unit
 * link) through ONE queue, one at a time. A new interface whose init never settles holds every step queued after it:
 * the engine units' values, nav's later watches, the cluster's warnings watch, the recorder's lazy GPS watch. So the
 * list waits: not before minDelayMs after start(), and not before every watch and proxy the hub has begun by then has
 * settled (looked at again until no new one appears: nav's come later; at most 20 rounds), so the engines' and the
 * recorder's subscriptions are all through the queue first. Then the joins (only a watch the hub already has: a join
 * shares its proxy and starts nothing native), then the breaker, then the list.
 *
 * The breaker (<data>/.sig-newwatch, the app's version in it): written synchronously (tmp, fsync, rename) just before
 * the list is queued, removed once every entry settled (ok or error). Still there at the next start with the same
 * version: the list is not watched in that run ('skipped'), the file stays. Another version's file is removed and the
 * list tried. retry() (the page's «Проверить снова») removes it: the next start tries again. The watchdog: an entry
 * queued and not settled watchdogMs later is 'hung' (it may settle later all the same: then the file goes). A breaker
 * that cannot be written (data/ full or read-only) keeps the list out of this run ('error', "not watched: breaker not
 * written"): without the file a hang would come again at every start.
 * What stays a risk: an init that never settles still holds the queue behind it until the app restarts (the watchdog
 * only says so, the breaker keeps it from happening twice). An entry whose fields the unit's config lacks
 * (hub.loadConfig: what the installer generated for this car) is 'absent' and never watched: no init at all.
 *
 * Never throws to a caller or into a timer. Plain Node 8 (the car's 8.16.2), core modules only.
 */
const path = require('path');

const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const MAX_ROUNDS = 20;

const isObj = (o) => !!o && typeof o === 'object';
const thenable = (p) => !!p && (typeof p === 'object' || typeof p === 'function') && typeof p.then === 'function';

class LazyWatch {
    constructor(opts) {
        const o = isObj(opts) ? opts : {};
        this.hub = o.hub || null;
        this.log = o.log || QUIET;
        this.version = String(o.version || '');
        this.breaker = typeof o.breaker === 'string' && o.breaker ? o.breaker : null;
        this.fs = o.fs || require('fs');
        this.mono = typeof o.mono === 'function' ? o.mono : () => 0;
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.minDelayMs = Number.isFinite(o.minDelayMs) && o.minDelayMs >= 0 ? o.minDelayMs : 15000;
        this.watchdogMs = Number.isFinite(o.watchdogMs) && o.watchdogMs > 0 ? o.watchdogMs : 30000;
        this.onChangeFn = typeof o.onChange === 'function' ? o.onChange : () => {};
        this.list = (Array.isArray(o.list) ? o.list : []).filter((x) => isObj(x) && x.name && x.iface);
        this.joins = (Array.isArray(o.joins) ? o.joins : []).filter((x) => isObj(x) && x.name && x.iface);
        this.states = {};
        this.list.forEach((x) => { this.states[x.name] = 'off'; });
        this.joined = {};
        this.joins.forEach((j) => { this.joined[j.name] = false; });
        this.started = false;
        this.stopped = false;
        this.skipped = false;           // the breaker of the last run: the list is not watched in this one
        this.hung = false;              // the watchdog found an entry queued and not settled
        this.retried = false;           // retry() removed the breaker (the next start tries again)
        this.went = false;              // the wait is over: joins done, the list queued (or skipped)
        this.queuedAt = null;           // mono ms the list was queued
        this.timer = null;
        this.dog = null;
        this.todo = [];
    }

    /** Once: the config check, the breaker of the last run, then minDelayMs to the settle (see the top). */
    start() {
        if (this.started) return;
        this.started = true;
        try {
            this.list.forEach((x) => {
                const fields = this._fields(x);
                if (!fields.length) { this._set(x.name, 'absent'); return; }
                x.use = fields;
                this.todo.push(x);
            });
            if (this.todo.length) {
                const v = this._readBreaker();
                if (v !== null && v === this.version) {
                    this.skipped = true;
                    this.todo.forEach((x) => this._set(x.name, 'skipped'));
                } else {
                    if (v !== null) this._removeBreaker();
                    this.todo.forEach((x) => this._set(x.name, 'waiting'));
                }
            }
            this.timer = this.setTimeout(() => { this.timer = null; this._settle(new Set(), 0); }, this.minDelayMs);
            if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
        } catch (e) { this._err('start', e); }
    }

    /** An entry's state, by its name ('Light') or its interface. */
    state(name) {
        if (Object.prototype.hasOwnProperty.call(this.states, name)) return this.states[name];
        const x = this.list.find((e) => e.iface === name);
        return x ? this.states[x.name] : null;
    }

    /** «Проверить снова»: the breaker removed, the next start tries the list again. -> true when no breaker is left. */
    retry() {
        this.retried = true;
        return this._removeBreaker();
    }

    /** The joins whose watch the hub has now (nav.js starts its watches with the first nav widget): joined once each. */
    joinNow() {
        if (!this.started || this.stopped) return;
        this.joins.forEach((j) => {
            if (this.joined[j.name] || !this._hubHas(j)) return;
            this.joined[j.name] = true;
            try {
                Promise.resolve(this.hub.watch(j.iface, j.inst, j.handlers || {}, this.log)).catch((e) => this._err('join ' + j.name, e));
            } catch (e) { this._err('join ' + j.name, e); }
        });
    }

    stop() {
        this.stopped = true;
        if (this.timer) { try { this.clearTimeout(this.timer); } catch (e) { /* gone */ } this.timer = null; }
        if (this.dog) { try { this.clearTimeout(this.dog); } catch (e) { /* gone */ } this.dog = null; }
    }

    /* ---------------- inside ---------------- */

    /** The entry's fields this unit's config has (hub.loadConfig; none: no config at all). */
    _fields(x) {
        let cfg = null;
        try { cfg = this.hub && typeof this.hub.loadConfig === 'function' ? this.hub.loadConfig(x.iface) : null; } catch (e) { cfg = null; }
        const f = isObj(cfg) ? cfg.fields : null;
        const has = (n) => (Array.isArray(f) ? f.some((e) => e === n || (isObj(e) && e.name === n)) : isObj(f) && Object.prototype.hasOwnProperty.call(f, n));
        return Object.keys(x.handlers || {}).filter((n) => typeof x.handlers[n] === 'function' && has(n));
    }

    _hubHas(j) {
        const m = this.hub && this.hub.watches;
        try { return !!m && typeof m.has === 'function' && m.has(j.iface + '|' + String(j.inst)); } catch (e) { return false; }
    }

    /** Every watch and proxy the hub has begun that is not in seen yet, until none is new (at most MAX_ROUNDS). */
    _settle(seen, round) {
        if (this.stopped) return;
        const fresh = [];
        try {
            const add = (p) => { if (thenable(p) && !seen.has(p)) { seen.add(p); fresh.push(p); } };
            const m = this.hub && this.hub.watches, px = this.hub && this.hub.proxies;
            if (m && typeof m.forEach === 'function') m.forEach((e) => { if (e) add(e.ready); });
            if (px && typeof px.forEach === 'function') px.forEach(add);
        } catch (e) { /* what was found so far */ }
        if (!fresh.length || round >= MAX_ROUNDS) { this._go(); return; }
        Promise.all(fresh.map((p) => Promise.resolve(p).then(() => null, () => null)))
            .then(() => this._settle(seen, round + 1))
            .catch((e) => this._err('settle', e));
    }

    /** The joins, the breaker, the list: in this order, synchronously up to the queueing. */
    _go() {
        if (this.stopped) return;
        this.went = true;
        try { this.joinNow(); } catch (e) { this._err('join', e); }
        if (this.skipped || !this.todo.length) return;
        // no breaker on disk, no list: a hang it would cause would come again at every start (data/ full or read-only)
        let why = null;
        try { why = this._writeBreaker(); } catch (e) { why = String(e && e.message || e); }
        if (why) {
            this.todo.forEach((x) => this._set(x.name, 'error', 'not watched: breaker not written (' + why + ')'));
            return;
        }
        try {
            this.queuedAt = this.mono();
            this.dog = this.setTimeout(() => { this.dog = null; this._watchdog(); }, this.watchdogMs);
            if (this.dog && typeof this.dog.unref === 'function') this.dog.unref();
        } catch (e) { this._err('watchdog', e); }
        this.todo.forEach((x) => {
            const handlers = {};
            x.use.forEach((n) => { handlers[n] = x.handlers[n]; });
            this._set(x.name, 'pending');
            let p;
            try { p = Promise.resolve(this.hub.watch(x.iface, x.inst, handlers, this.log)); } catch (e) { p = Promise.reject(e); }
            p.then((res) => {
                const err = !isObj(res) ? 'no answer' : res.error ? String(res.error) : null;
                this._set(x.name, err ? 'error' : 'ok', err);
            }, (e) => this._set(x.name, 'error', String(e && e.message || e)))
                .then(() => this._settled())
                .catch((e) => this._err('watch ' + x.name, e));
        });
    }

    /** Every entry ok or error: the breaker goes, the watchdog too. */
    _settled() {
        if (!this.todo.every((x) => this.states[x.name] === 'ok' || this.states[x.name] === 'error')) return;
        this.hung = false;
        if (this.dog) { try { this.clearTimeout(this.dog); } catch (e) { /* gone */ } this.dog = null; }
        this._removeBreaker();
    }

    _watchdog() {
        try {
            let any = false;
            this.todo.forEach((x) => { if (this.states[x.name] === 'pending') { any = true; this._set(x.name, 'hung'); } });
            if (any) this.hung = true;
        } catch (e) { this._err('watchdog', e); }
    }

    _set(name, state, why) {
        if (this.states[name] === state) return;
        this.states[name] = state;
        try { this.onChangeFn(name, state, why ? String(why).slice(0, 120) : null); } catch (e) { this._err('onChange', e); }
    }

    _readBreaker() {
        if (!this.breaker) return null;
        try { return String(this.fs.readFileSync(this.breaker, 'utf8')).trim(); } catch (e) { return null; }
    }

    /** tmp, fsync, close, rename: never half a file (a torn one reads as another version: tried again). -> null when
     * written (or no breaker asked for), else the error's text. */
    _writeBreaker() {
        if (!this.breaker) return null;
        const fs = this.fs, tmp = path.join(path.dirname(this.breaker), '.' + path.basename(this.breaker) + '.' + process.pid + '.tmp');
        let fd = null;
        try {
            fd = fs.openSync(tmp, 'w', 0o600);
            const buf = Buffer.from(this.version, 'utf8');
            let off = 0;
            while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off, null) || buf.length;
            fs.fsyncSync(fd);
            const f = fd;
            fd = null;
            fs.closeSync(f);
            fs.renameSync(tmp, this.breaker);
            return null;
        } catch (e) {
            if (fd !== null) { try { fs.closeSync(fd); } catch (x) { /* already failing */ } }
            try { fs.unlinkSync(tmp); } catch (x) { /* not there */ }
            this._err('breaker', e);
            return String(e && (e.code || e.message) || e).slice(0, 60);
        }
    }

    /** -> true when no breaker is left. */
    _removeBreaker() {
        if (!this.breaker) return true;
        try { this.fs.unlinkSync(this.breaker); return true; } catch (e) {
            if (e && e.code === 'ENOENT') return true;
            this._err('breaker', e);
            return false;
        }
    }

    _err(what, e) {
        try { this.log.warn('sig lazy ' + what + ': ' + String(e && e.message || e).slice(0, 160)); } catch (x) { /* a log never stops it */ }
    }
}

LazyWatch.MAX_ROUNDS = MAX_ROUNDS;
module.exports = LazyWatch;
