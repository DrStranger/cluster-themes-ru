'use strict';
/**
 * signal_hub.js - one SOME/IP subscription per interface for the whole process. Cat Clusters runs two HudApp
 * engines (the cluster and the HUD) in one process, each with its own Car, directions probe and engine-unit link;
 * on their own they would build two proxies of every vehicle interface. The kit's rule is one proxy per interface
 * (kit/runtime/car.js "extra"): two proxies of one interface in one process were never tried on the car, and if
 * vsomeip keeps one handler per event, one engine would quietly lose its data. So both engines get this hub as
 * ctx.signals, with the same calls as kit/runtime/signals.js:
 *
 *   const hub = new SignalHub(require('./kit/signals'), log);
 *   hub.watch(iface, instance, { field: fn }, log, { pollMs })   -> Promise of { iface, available, proxy, error, shutdown() }
 *   hub.proxy(iface, instance), hub.on(p, name, fn, log), hub.onAvailable(p, fn)   (shared, see below)
 *   hub.call, hub.set, hub.loadConfig, hub.hasNative    (straight to signals.js)
 *
 * watch: the first watch of an (interface, instance) waits for the rest of the turn (setImmediate): both engines'
 * Cars are made one after the other in one go, so their fields meet in ONE real signals.watch. Every value goes to
 * every watcher of that field, each in its own try: a handler that throws is logged once and the others still get
 * the value. pollMs: the smallest of the watchers'. Each watcher's object reads available / proxy / error live from
 * the real one (Car.carPresent() looks at available). A watch that comes after the start shares the same proxy:
 * fields new to it are subscribed on that proxy (signals.on), and its fields with a getter are read once for it
 * (the others got those values already). shutdown() counts: the real subscription goes with the last watcher (the
 * cluster's BMW warnings open and close their KombiInterface_2 watch), and a later watch makes a new one. A start
 * that failed without a proxy is not kept either, so a later watch tries again, as every watch did on its own.
 * A provider that comes back re-reads the fields the watch started with (signals.js); a field first asked for by
 * a later watcher gets its changes and the read at that watcher's start.
 *
 * proxy(iface, instance): one proxy per pair (a failed one is not kept). on(p, name): one real subscription per proxy
 * and name; onAvailable(p): one per proxy. Each hands every value on to everyone who asked.
 * Plain Node 8 (the car's 8.16.2). Nothing here throws into a SOME/IP callback.
 */

const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const API = ['watch', 'proxy', 'call', 'set', 'on', 'onAvailable', 'loadConfig', 'hasNative'];
const short = (iface) => String(iface).split('.').pop();
const isObj = (p) => !!p && (typeof p === 'object' || typeof p === 'function');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const warn = (log, msg) => { try { log.warn(msg); } catch (e) { /* a log never stops a signal */ } };
const failed = (iface, err) => ({ iface, available: false, proxy: null, error: String(err), shutdown: () => Promise.resolve() });

class SignalHub {
    constructor(signals, log) {
        this.signals = signals;
        this.log = log || QUIET;
        this.watches = new Map();       // "iface|instance" -> the real watch and its watchers (see watch())
        this.proxies = new Map();       // "iface|instance" -> Promise of the one proxy
        this.events = new WeakMap();    // proxy -> Map(name -> { fns, done }): on()
        this.avails = new WeakMap();    // proxy -> { fns, done, settled }: onAvailable()
        // the hub offers what the module under it offers (nav.js checks for proxy / call before it asks), bound,
        // so a caller can take a function off it as off the signals module
        API.forEach((k) => { this[k] = signals && typeof signals[k] === 'function' ? this[k].bind(this) : undefined; });
    }

    /** signals.watch, shared: see the top of this file. */
    watch(iface, instance, handlers, log, opts) {
        const key = iface + '|' + String(instance);
        let e = this.watches.get(key);
        if (!e) {
            e = { key, iface, instance, subs: [], fields: {}, h: null, initial: [], res: null, pollMs: 0, started: false, cfg: undefined };
            e.ready = new Promise((resolve) => { e.done = resolve; });
            this.watches.set(key, e);
            setImmediate(() => this._begin(e));
        }
        const sub = { handlers: handlers || {}, log: log || null, closed: false, errs: {}, poll: null };
        const late = e.started, pollMs = (opts && opts.pollMs) || 0;
        e.subs.push(sub);
        Object.keys(sub.handlers).forEach((f) => {
            if (typeof sub.handlers[f] === 'function' && !own(e.fields, f)) e.fields[f] = this._dispatch(e, f);
        });
        if (!late && pollMs > 0 && (!e.pollMs || pollMs < e.pollMs)) e.pollMs = pollMs;
        sub.result = {
            iface,
            get available() { return !!(e.res && e.res.available); },
            get proxy() { return e.res ? e.res.proxy : null; },
            get error() { return e.res ? e.res.error : null; },
            shutdown: () => this._release(e, sub),
        };
        return e.ready.then(() => (late ? this._join(e, sub, pollMs) : null)).then(() => sub.result);
    }

    /** The one real watch, with every field asked for so far. */
    _begin(e) {
        e.started = true;
        e.h = {};
        Object.keys(e.fields).forEach((f) => { e.h[f] = e.fields[f]; });
        e.initial = Object.keys(e.h);
        let p;
        try { p = Promise.resolve(this.signals.watch(e.iface, e.instance, e.h, this.log, e.pollMs ? { pollMs: e.pollMs } : undefined)); } catch (err) { p = Promise.reject(err); }
        p.then((res) => { e.res = isObj(res) ? res : failed(e.iface, 'no answer'); }, (err) => { e.res = failed(e.iface, err); })
            .then(() => {
                if (!e.res.proxy && e.res.error && this.watches.get(e.key) === e) this.watches.delete(e.key);
                const n = e.subs.length;
                this.log.info('signals hub: ' + short(e.iface) + (e.res.error ? ' error: ' + e.res.error : ' subscribed') +
                    ', one subscription for ' + n + (n === 1 ? ' watcher' : ' watchers'));
            })
            .catch(() => {})
            .then(() => e.done());
    }

    /** Field f's handler on the real watch: the value to every watcher of f. */
    _dispatch(e, f) {
        return (v) => e.subs.slice().forEach((s) => { if (typeof s.handlers[f] === 'function') this._deliver(e, s, f, v); });
    }
    _deliver(e, s, f, v) {
        if (s.closed) return;
        try { s.handlers[f](v); } catch (err) {
            if (s.errs[f]) return;
            s.errs[f] = true;
            warn(s.log || this.log, e.iface + '.' + f + ': ' + err + ' (logged once)');
        }
    }

    /** A watcher that came after the real watch started: its new fields on the same proxy, its values read. */
    _join(e, sub, pollMs) {
        if (sub.closed) return null;
        const res = e.res, p = res.proxy;
        const fresh = Object.keys(sub.handlers).filter((f) => own(e.fields, f) && !own(e.h, f));
        // also into the object the watch was given: the bench's stub reads it as values come (signals.js has read
        // its field list by now, so nothing is subscribed twice)
        fresh.forEach((f) => { e.h[f] = e.fields[f]; });
        if (!p) return null;
        return Promise.all(fresh.map((f) => {
            let q;
            try { q = Promise.resolve(this.signals.on(p, f, e.fields[f], this.log)); } catch (err) { q = Promise.reject(err); }
            return q.catch((err) => warn(this.log, 'subscribe ' + e.iface + '.' + f + ': ' + err));
        })).then(() => {
            if (sub.closed) return;
            if (res.available) this._fetch(e, sub);
            // the real watch re-reads its first fields at the smallest pollMs asked before it started; past that, a
            // watcher polls its own
            const covered = e.pollMs && e.pollMs <= pollMs && Object.keys(sub.handlers).every((f) => e.initial.indexOf(f) >= 0);
            if (pollMs > 0 && !covered) sub.poll = setInterval(() => { if (!sub.closed && res.available) this._fetch(e, sub); }, pollMs);
        });
    }

    /** A watcher's fields that have a getter, read for it alone (as signals.js does at a watch's start). */
    _fetch(e, sub) {
        const p = e.res && e.res.proxy;
        if (!p || typeof p.getValue !== 'function') return;
        if (e.cfg === undefined) { try { e.cfg = this.signals.loadConfig(e.iface) || null; } catch (err) { e.cfg = null; } }
        const fields = (e.cfg && e.cfg.fields) || {};
        setImmediate(() => Object.keys(sub.handlers).forEach((f) => {
            if (!fields[f] || !fields[f].getter || typeof sub.handlers[f] !== 'function') return;
            let q;
            try { q = Promise.resolve(p.getValue(f, 3000)); } catch (err) { q = Promise.reject(err); }
            q.then((v) => this._deliver(e, sub, f, v)).catch(() => {});
        }));
    }

    /** A watcher's shutdown(): only the last one ends the real subscription. Twice is once. */
    _release(e, sub) {
        if (sub.closed) return Promise.resolve();
        sub.closed = true;
        if (sub.poll) { clearInterval(sub.poll); sub.poll = null; }
        const i = e.subs.indexOf(sub);
        if (i >= 0) e.subs.splice(i, 1);
        if (e.subs.length) return Promise.resolve();
        if (this.watches.get(e.key) === e) this.watches.delete(e.key);
        return e.ready.then(() => (e.res && typeof e.res.shutdown === 'function' ? e.res.shutdown() : null)).catch(() => {});
    }

    /** signals.proxy, one per (iface, instance) in the process. */
    proxy(iface, instance) {
        const key = iface + '|' + String(instance);
        let p = this.proxies.get(key);
        if (p) return p;
        try { p = Promise.resolve(this.signals.proxy(iface, instance)); } catch (err) { p = Promise.reject(err); }
        this.proxies.set(key, p);
        // a failed one is not kept: the next ask builds again (nav.js asks again after a while)
        p.catch(() => { if (this.proxies.get(key) === p) this.proxies.delete(key); });
        return p;
    }

    /** Drop the kept proxy of (iface, instance), so the next proxy() builds a new one. nav.js does this when calls on
     *  its proxy keep failing (it used to build a fresh proxy then; a kept one would never be rebuilt). */
    forget(iface, instance) {
        this.proxies.delete(iface + '|' + String(instance));
    }

    /** signals.on, one real subscription per (proxy, name); every fn gets every value. */
    on(p, name, fn, log) {
        if (!isObj(p)) return this.signals.on(p, name, fn, log);
        let byName = this.events.get(p);
        if (!byName) { byName = new Map(); this.events.set(p, byName); }
        const rec = { fn, log: log || null, errs: false };
        let ev = byName.get(name);
        if (ev) { ev.fns.push(rec); return ev.done; }
        ev = { fns: [rec], done: null };
        byName.set(name, ev);
        const all = (v) => ev.fns.slice().forEach((r) => this._call(r, name, v));
        try { ev.done = Promise.resolve(this.signals.on(p, name, all, log)); } catch (err) { ev.done = Promise.reject(err); }
        ev.done.catch(() => { if (byName.get(name) === ev) byName.delete(name); });
        return ev.done;
    }

    /** signals.onAvailable, one real subscription per proxy; fn(bool) on every change, true at once if it is there. */
    onAvailable(p, fn) {
        if (!isObj(p)) return this.signals.onAvailable(p, fn);
        const rec = { fn, log: null, errs: false };
        let av = this.avails.get(p);
        if (av) {
            av.fns.push(rec);
            // signals.js answers true at once for a provider already there: a later asker gets that too
            return av.settled ? av.done.then(() => { if (p.isAvailable && p.isAvailable()) this._call(rec, 'available', true); }) : av.done;
        }
        av = { fns: [rec], done: null, settled: false };
        this.avails.set(p, av);
        const all = (a) => av.fns.slice().forEach((r) => this._call(r, 'available', a));
        try { av.done = Promise.resolve(this.signals.onAvailable(p, all)); } catch (err) { av.done = Promise.reject(err); }
        av.done.then(() => { av.settled = true; }, () => { if (this.avails.get(p) === av) this.avails.delete(p); });
        return av.done;
    }
    _call(r, name, v) {
        try { r.fn(v); } catch (err) {
            if (r.errs) return;
            r.errs = true;
            warn(r.log || this.log, name + ': ' + err + ' (logged once)');
        }
    }

    call(p, method, params, timeoutMs) { return this.signals.call(p, method, params, timeoutMs); }
    set(p, field, value, timeoutMs) { return this.signals.set(p, field, value, timeoutMs); }
    loadConfig(iface) { return this.signals.loadConfig(iface); }
    hasNative() { return !!this.signals.hasNative(); }
}

module.exports = SignalHub;
