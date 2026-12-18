'use strict';
/**
 * rec_upload.js - the trip recorder's uploader (Cat Clusters 0.29.0 «Самописец»): sends the closed segments waiting in
 * data/rec/q/ (shared/rec_store.js) to the owner's own receiver (server/, API v1) over HTTPS, through mgu-uplink.
 *
 *   const up = new Uploader({ store, carId, dataDir, log, version, config });   // config: app.json config.recorder
 *   up.start(); up.stop(); up.kick(); up.view(); up.setHost(text) -> Promise; up.forget() -> Promise;
 *   up.reconnect() -> Promise; up.pageOpen(bool); up.onTrip(bool) (= setTrip); up.onWake(); up.onChange(fn) -> unsubscribe
 *   up.addJob(job) -> remove(); up.nudge()     (0.33.0: another service's GET through the same link, see "jobs" below)
 *
 * How it goes, one step at a time (never two requests at once):
 *   server   data/rec/server.json {host, port, prefix, key, paired, ip, logAt, logSig}: written tmp -> fsync -> rename,
 *            mode 0600 (RecStore.writeFileAtomic). The key is 32 random bytes, URL-safe base64 made by hand (Node 8
 *            has no such Buffer encoding). Never logged, never in view().
 *   clock    nothing is tried while the wall clock is before 2026-01-01 (a cold boot starts at 2023): state 'clock'.
 *   lease    <data>/uplink.json (mgu-uplink writes it while this app is routed): online. Unreadable (EACCES): the
 *            same fields from /run/mgu-uplink/lease.json, and try. Only the global lease: 'notrouted'. Neither:
 *            'offline', or 'hotspot' when status.json says Wi-Fi waits behind wireless CarPlay. Read every 5 s while
 *            there is something to do; a new lease (or onWake) drops the kept-alive sockets and the DNS answer.
 *   dns      the lease's servers (dns.Resolver, our own 8 s timer and cancel()), then 1.1.1.1 / 9.9.9.9 (unless
 *            config.publicDns is false), then the last good address; A records only; a good answer is kept 10 min.
 *   tls      https with ca = ISRG Root X1 (rec_roots.js), rejectUnauthorized true, servername = the host, the
 *            connection bound to the lease's address; the name checked by checkIdentity (a certificate without a
 *            subject, as Let's Encrypt's are, passes Node 8 too). An unknown issuer is tried once more with Node's own roots;
 *            a wrong name or date is not. A refused certificate: state 'tls', again in 5 min. No byte of a request
 *            reaches a server that failed the check.
 *   pairing  POST /api/v1/pair (only while the page is open) -> a 6-digit code the page shows; GET /api/v1/ping
 *            every 10 s (page open) or 60 s until 200 (the owner pressed «Принять»). 403 pairing_closed: the owner
 *            has to open pairing on the server's /cars page first.
 *   upload   oldest segment first, POST /api/v1/segments, the stored bytes as they are. 2xx: markSent. Refused for
 *            good (retry "never", or 400/411/413/415/422 with no JSON): markBad. 401/403: pause (Retry-After, else
 *            30 min), 'refused'. 507: 'full', 1 h. 429, 5xx, network, timeouts: 'retry', 5 s doubling to 5 min,
 *            and at least a Retry-After (up to 1 h). A token bucket: 8 MiB a minute, 8 MiB burst (config.upBytesPerMin,
 *            config.upBurstBytes).
 *   alive    while a trip is open and there is a lease: some traffic at least every 60 s whatever the state (GET
 *            /healthz, no auth, outside the bucket): an iPhone hotspot drops a client after 90 s of silence.
 *   app log  after a trip, paired, at most every 6 h and only when it changed: the app's log, gzipped, to /api/v1/logs.
 *   jobs     (0.33.0) addJob({ name, dueIn() -> ms | null, run(get) -> Promise }): one GET of another service (the
 *            cameras' index and pack) in the same loop: only once paired, one request a step, taking turns with the
 *            segments while some wait; the loop wakes for a job's time (at most an hour ahead). run gets
 *            get(path, { etag, max, deadlineMs }) -> a Promise that never rejects: { status, json, body, etag, sha,
 *            serial, count, len, retryAfter (ms | null), err ({ code } | null) }, one get a run (a second: EBUSY). With
 *            max, the raw mode: a content-length over max cuts the request before the body (EMSGSIZE), the body comes
 *            back as a Buffer, a few headers as text, the job's own deadline. What the answer means for the link is
 *            the uploader's (2xx and 304: fine; 403 pending: pair again; 401 / 403: 'refused'; a certificate: 'tls';
 *            no answer, 5xx, 429: the backoff); a 404, 422, 400 or any other 'later' or 'never' is the job's alone (a
 *            'later' block would stop the segments). A run that asks nothing is not run again for 5 s at least.
 *            With no job added none of this runs: the loop is 0.32.0's.
 *
 * Node 8 rules kept here: our own timers abort a request (the 'timeout' option does not), every answer is read to its
 * end (else the one kept-alive socket never comes back), an 'error' listener on every emitter, try/catch in every
 * callback, no reusedSocket (a WeakSet of sockets seen), ES2017 only. Nothing here throws to a caller; with nothing
 * to send and no trip or page open it runs no timer at all. Logs carry states and error codes only: never the key,
 * the headers, server.json, the host's address or the lease's status.json (it names the phone).
 * Plain Node 8 (the car's 8.16.2); core modules only.
 */
const path = require('path');
const crypto = require('crypto');
const F = require('./rec_format');
const RecStore = require('./rec_store');
const ROOTS = require('./rec_roots').ROOTS;
let TLS = null;                     // the name check (checkIdentity); guarded: without it Node's own check stays
try { TLS = require('tls'); } catch (e) { TLS = null; }

const LEASE_MS = 5000;              // the lease is read again after this (and the loop never sleeps longer while active)
const CLOCK_RETRY_MS = 10000;
const DNS_TIMEOUT_MS = 8000;
const DNS_CACHE_MS = 600000;
const SAVED_IP_MS = 60000;          // the last good address, used when no resolver answers, is asked again after this
const CONNECT_MS = 15000;           // until the TLS handshake is done
const DEADLINE_MS = 60000;          // the whole request
const BACKOFF_MIN_MS = 5000;
const BACKOFF_MAX_MS = 300000;
const RETRY_AFTER_MAX_MS = 3600000; // a Retry-After with a backoff
const LATER_MS = 1800000;           // 401 / 403 / retry "later" without Retry-After
const LATER_MAX_MS = 86400000;
const FULL_MS = 3600000;            // 507
const TLS_RETRY_MS = 300000;
const KEEP_MS = 55000;              // keep-alive traffic at least this often while a trip is open (the loop wakes every 5 s)
const PAIR_PAGE_MS = 10000;         // pairing polls with the page open
const PAIR_IDLE_MS = 60000;         // ... and with it closed
const CODE_TTL_MS = 600000;
const RATE = 8388608;               // bytes a minute
const BURST = 8388608;
const MAX_SEGMENT = 1048576;        // the receiver's cap
const MAX_ANSWER = 65536;           // kept of an answer (its JSON); the rest is read and dropped
const MAX_DRAIN = 1048576;          // an answer longer than this: the request is cut
const LOG_EVERY_MS = 600000;        // one log line per kind of trouble in 10 minutes
const LOG_UP_MS = 6 * 3600000;
const LOG_TEXT_MAX = 786432;
const LOG_GZ_MAX = 307200;
const SAVE_MAX = 4096;
const JOB_WAIT_MAX_MS = 3600000;    // the loop wakes for a job's time at most this far ahead
const JOB_RUN_MS = 600000;          // a job's run that has not settled by then no longer holds the loop
const JOB_DEADLINE_MAX_MS = 300000; // a job's own deadline for its request, at most (under JOB_RUN_MS)
const JOB_MAX_BYTES = 16777216;     // a job's raw answer, at most
const JOB_NAME_RE = /^[a-z]{2,12}$/;
const JOB_PATH_RE = /^\/[\x21-\x7e]{0,199}$/;
const ETAG_RE = /^[\x21-\x7e]{1,100}$/;
const PUBLIC_DNS = ['1.1.1.1', '9.9.9.9'];
const ISSUER_ERRORS = ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN'];
const NEVER_STATUS = [400, 411, 413, 415, 422];
const STATES = ['none', 'noserver', 'offline', 'hotspot', 'notrouted', 'clock', 'dns', 'tls', 'refused', 'full', 'pairing',
    'sending', 'retry', 'idle'];
const QUIET_STATES = ['sending', 'idle', 'none'];   // state changes not worth a log line

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const PREFIX_RE = /^(\/[A-Za-z0-9._~-]+){0,4}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const CODE_RE = /^\d{6}$/;
const CYRILLIC_TLD_RE = /\.[а-яё]{2,63}$/;

const isIPv4 = (s) => typeof s === 'string' && IPV4_RE.test(s);
const posInt = (v) => (typeof v === 'number' && isFinite(v) && v >= 1 ? Math.floor(v) : 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sha256hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const noop = () => {};

let versionsLogged = false;

function codeErr(code) {
    const e = new Error(code);
    e.code = code;
    return e;
}

/**
 * An error as a short code for the log: its code, 'ALTNAME' for Node 8's name mismatch, else its name and where it
 * was thrown (file:line). Never its message: a message can carry an address, a header or the key.
 */
function errCode(e) {
    if (e && typeof e.code === 'string' && /^[A-Za-z0-9_]{1,48}$/.test(e.code)) return e.code;
    if (e && typeof e.reason === 'string') return 'ALTNAME';
    const name = e && typeof e.name === 'string' && /^[A-Za-z]{1,32}$/.test(e.name) ? e.name : 'ERROR';
    // the first frame after the message line (the message itself is never read)
    const frames = e && typeof e.stack === 'string' ? e.stack.split('\n').slice(1).join('\n') : '';
    const at = /([A-Za-z0-9_.-]{1,64}\.js):(\d{1,6}):\d{1,6}/.exec(frames);
    return at ? name + ' at ' + at[1] + ':' + at[2] : name;
}

/** URL-safe base64 without padding, by hand (Node 8's Buffer has no such encoding). */
function urlB64(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * normalizeHost(text) -> { ok: true, host, port, prefix } | { ok: false, why: 'latin' | 'format' | 'https' }.
 * What the owner typed in the HMI's speller: trimmed; 'https://' dropped, 'http://' refused ('https'); a trailing
 * '/' dropped; host[:port][/prefix] with a DNS name (never a raw address), port 1..65535 (443), a prefix of at most 4
 * parts and 64 characters, its case kept. Anything but printable ASCII is 'latin', except a whole Cyrillic domain
 * name under a Cyrillic top-level domain (.рф), taken in its ASCII form (xn--...).
 */
function normalizeHost(text) {
    const fmt = { ok: false, why: 'format' };
    if (typeof text !== 'string') return fmt;
    const s0 = text.trim();
    if (!s0) return fmt;
    const ascii = !/[^\x20-\x7e]/.test(s0);
    const latin = { ok: false, why: 'latin' };
    let s = s0;
    const m = /^([A-Za-z][A-Za-z0-9+.-]{0,15}):\/\//.exec(s);
    if (m) {
        const scheme = m[1].toLowerCase();
        if (scheme === 'http') return { ok: false, why: 'https' };
        if (scheme !== 'https') return ascii ? fmt : latin;
        s = s.slice(m[0].length);
    }
    s = s.replace(/\/+$/, '');
    const slash = s.indexOf('/');
    let hp = slash < 0 ? s : s.slice(0, slash);
    const prefix = slash < 0 ? '' : s.slice(slash);
    let port = 443;
    const colon = hp.lastIndexOf(':');
    if (colon >= 0) {
        const ps = hp.slice(colon + 1);
        hp = hp.slice(0, colon);
        if (!/^\d{1,5}$/.test(ps)) return ascii ? fmt : latin;
        port = Number(ps);
        if (port < 1 || port > 65535) return ascii ? fmt : latin;
    }
    let host = hp.toLowerCase();
    if (/[^\x20-\x7e]/.test(prefix)) return latin;
    if (/[^\x20-\x7e]/.test(host)) {
        if (!CYRILLIC_TLD_RE.test(host)) return latin;
        let a = '';
        try { a = require('url').domainToASCII(host); } catch (e) { a = ''; }
        if (typeof a !== 'string' || !HOST_RE.test(a)) return latin;
        host = a;
    }
    if (!HOST_RE.test(host)) return fmt;
    if (prefix.length > 64 || !PREFIX_RE.test(prefix) || /\/\.{1,2}(\/|$)/.test(prefix)) return fmt;
    return { ok: true, host, port, prefix };
}

/** Retry-After (delta seconds, or an HTTP date) in ms, or null. */
function retryAfterMs(h, nowMs) {
    const s = Array.isArray(h) ? h[0] : h;
    if (typeof s !== 'string') return null;
    const t = s.trim();
    if (/^\d{1,9}$/.test(t)) return Number(t) * 1000;
    if (!/[A-Za-z]/.test(t)) return null;
    const d = Date.parse(t);
    return isFinite(d) && isFinite(nowMs) ? Math.max(0, d - nowMs) : null;
}

/**
 * certKind(err) -> null | 'issuer' | 'name' | 'date' | 'other': a refused certificate (or TLS itself). 'issuer': the
 * chain does not end at a root we were given (worth one try with Node's own roots). Node 8's name mismatch has no
 * code, only reason and host.
 */
function certKind(e) {
    if (!e || typeof e !== 'object') return null;
    const c = typeof e.code === 'string' ? e.code : '';
    if (ISSUER_ERRORS.indexOf(c) >= 0) return 'issuer';
    if (c === 'ERR_TLS_CERT_ALTNAME_INVALID' || (!c && typeof e.reason === 'string' && typeof e.host === 'string')) return 'name';
    if (c === 'CERT_HAS_EXPIRED' || c === 'CERT_NOT_YET_VALID') return 'date';
    if (/^(CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|ERR_TLS_|ERR_SSL_|HOSTNAME_)/.test(c) || c === 'EPROTO') return 'other';
    return null;
}

/**
 * checkIdentity(host, cert) -> undefined | an Error: Node's own tls.checkServerIdentity, but a certificate with no
 * subject at all is given an empty one first. Let's Encrypt's leaf certificates carry no subject since 2026 (the name
 * is in the SAN only), and Node 8's check reads the SAN only when cert.subject is set: without this every request
 * fails with "Cert is empty" (fixed in Node 11, so the Mac's Node never shows it). Never weaker than Node's: the SAN
 * must still name the host, a certificate with neither SAN nor CN is still refused, an IP host is checked as before.
 */
function checkIdentity(host, cert) {
    try {
        const c = cert && typeof cert === 'object' && !cert.subject ? Object.assign({}, cert, { subject: {} }) : cert;
        return TLS.checkServerIdentity(host, c);
    } catch (e) { return codeErr('ERR_TLS_CERT_ALTNAME_INVALID'); }   // a throw here would be uncaught (TLS's own callback)
}

/**
 * classify(status, json, err) -> what the car does with an answer (API v1): 'ok' | 'never' | 'pending' | 'refused' |
 * 'full' | 'later' | 'backoff' | 'tls' | 'net'. The answer's JSON "retry" wins; without one, the status decides.
 */
function classify(status, json, err) {
    if (err) return certKind(err) ? 'tls' : 'net';
    const j = json && typeof json === 'object' ? json : null;
    const retry = j && typeof j.retry === 'string' ? j.retry : null;
    const code = j && typeof j.error === 'string' ? j.error : '';
    if (status >= 200 && status < 300) return 'ok';
    if (retry === 'never') return 'never';
    if (status === 403 && code === 'pending') return 'pending';
    if (retry === 'later') return status === 401 || status === 403 ? 'refused' : (status === 507 ? 'full' : 'later');
    if (retry === 'backoff') return 'backoff';
    if (NEVER_STATUS.indexOf(status) >= 0) return 'never';
    if (status === 401 || status === 403) return 'refused';
    if (status === 507) return 'full';
    return 'backoff';
}

/** The lease mgu-uplink writes: { ip, dns[] } with IPv4 only, or null. */
function leaseOf(v) {
    if (!v || typeof v !== 'object' || !isIPv4(v.ip)) return null;
    const dns = Array.isArray(v.dns) ? v.dns.filter(isIPv4).slice(0, 4) : [];
    return { ip: v.ip, dns };
}

/** /run/mgu-uplink/status.json: Wi-Fi is on but not online and makes no scans while wireless CarPlay runs. */
function hotspotOf(s) {
    return !!(s && typeof s === 'object' && s.wifi && typeof s.wifi === 'object' && s.wifi.enabled === true &&
        s.state !== 'online' && s.wifi.paused === 'carplay');
}

/**
 * What a job's get() hands back (never the request's Error: a message can carry an address): from _http's answer r,
 * or none with the code given.
 */
function jobAnswer(r, code, nowMs) {
    if (!r) return { status: 0, json: null, body: null, etag: null, sha: null, serial: null, count: null, len: null, retryAfter: null, err: { code } };
    return {
        status: r.status || 0, json: r.json && typeof r.json === 'object' ? r.json : null, body: Buffer.isBuffer(r.body) ? r.body : null,
        etag: r.etag || null, sha: r.sha || null, serial: r.serial || null, count: r.count || null, len: r.len || null,
        retryAfter: retryAfterMs(r.retryAfter, nowMs), err: r.err ? { code: errCode(r.err) } : null,
    };
}

/** fs[name](...args, cb) as a Promise of { err, val }; never rejects. */
function fsCall(fs, name, args) {
    return new Promise((resolve) => {
        try {
            fs[name].apply(fs, args.concat([(err, val) => resolve({ err: err || null, val })]));
        } catch (e) { resolve({ err: e || codeErr('EIO'), val: undefined }); }
    });
}

/** A small JSON file as a Promise of { err, val }; bad JSON is err EBADJSON. Never rejects. */
function readJson(fs, file) {
    return new Promise((resolve) => {
        try {
            fs.readFile(file, (err, buf) => {
                try {
                    if (err) resolve({ err, val: null });
                    else if (!buf || buf.length > 65536) resolve({ err: codeErr('EFBIG'), val: null });
                    else resolve({ err: null, val: JSON.parse(String(buf)) });
                } catch (e) { resolve({ err: codeErr('EBADJSON'), val: null }); }
            });
        } catch (e) { resolve({ err: e || codeErr('EIO'), val: null }); }
    });
}

/** resolve4 through the given servers (Node 8: dns.Resolver, no timeout of its own); returns a cancel(). */
function defaultResolve4(servers, host, cb) {
    const dns = require('dns');
    const r = new dns.Resolver();
    r.setServers(servers);
    r.resolve4(host, cb);
    return () => { try { r.cancel(); } catch (e) { /* done already */ } };
}

function defaultMono() {
    const t = process.hrtime();
    return t[0] * 1000 + t[1] / 1e6;
}

class Uploader {
    /**
     * opts: store (RecStore), carId (() -> id; store.car wins), dataDir (the app's base data folder: uplink.json and
     * the app log), dir (data/rec, default store.dir), log ({ info, warn, error }), version, config (app.json
     * config.recorder: upBytesPerMin, upBurstBytes, publicDns). Tests only: now, mono, setTimeout, clearTimeout, ca,
     * leasePath, globalLeasePath, statusPath, logPath, resolve4(servers, host, cb) -> cancel, fs, https, zlib,
     * randomBytes, bindLocal (false: no localAddress), tripOpen (() -> bool, instead of setTrip). Never throws.
     */
    constructor(opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        this.store = o.store && typeof o.store === 'object' ? o.store : null;
        this._carIdFn = typeof o.carId === 'function' ? o.carId : null;
        this.dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : '.';
        this.dir = typeof o.dir === 'string' && o.dir ? o.dir
            : (this.store && typeof this.store.dir === 'string' && this.store.dir ? this.store.dir : path.join(this.dataDir, 'rec'));
        this.file = path.join(this.dir, 'server.json');
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.version = typeof o.version === 'string' ? o.version.slice(0, 16) : '';
        const c = o.config && typeof o.config === 'object' ? o.config : {};
        this.rate = posInt(c.upBytesPerMin) || RATE;
        this.burst = posInt(c.upBurstBytes) || BURST;
        this.publicDns = c.publicDns !== false;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.mono = typeof o.mono === 'function' ? o.mono : (typeof o.now === 'function' ? o.now : defaultMono);
        const st = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        const ct = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this._st = (fn, ms) => st(fn, ms);
        this._ct = (t) => { try { ct(t); } catch (e) { /* gone */ } };
        this.ca = o.ca !== undefined ? o.ca : ROOTS;
        this.leasePath = typeof o.leasePath === 'string' ? o.leasePath : path.join(this.dataDir, 'uplink.json');
        this.globalLeasePath = typeof o.globalLeasePath === 'string' ? o.globalLeasePath : '/run/mgu-uplink/lease.json';
        this.statusPath = typeof o.statusPath === 'string' ? o.statusPath : '/run/mgu-uplink/status.json';
        this.logPath = typeof o.logPath === 'string' ? o.logPath : path.join(this.dataDir, 'cat_clusters.log');
        this._resolve4 = typeof o.resolve4 === 'function' ? o.resolve4 : defaultResolve4;
        this.fs = o.fs || require('fs');
        this.https = o.https || require('https');
        this.zlib = o.zlib || require('zlib');
        this._randomBytes = typeof o.randomBytes === 'function' ? o.randomBytes : crypto.randomBytes;
        this._bindLocal = o.bindLocal !== false;
        this._tripFn = typeof o.tripOpen === 'function' ? o.tripOpen : null;

        this._cfg = null;           // server.json
        this._hostSet = false;      // setHost / forget ran: what start() reads must not overwrite it
        this._started = false;
        this._running = false;
        this._ready = false;
        this._busy = false;
        this._again = false;
        this._timer = null;
        this._timerAt = 0;
        this._gen = 0;              // bumped by setHost / forget / reconnect / stop: late answers are dropped
        this._page = false;
        this._trip = false;
        this._lease = null;         // { state: 'online' | 'offline' | 'hotspot' | 'notrouted', ip, dns, own, sig }
        this._leaseAt = -Infinity;
        this._dns = null;           // { ip, until, via }
        this._agent = null;
        this._seen = new WeakSet(); // sockets seen (Node 8 has no req.reusedSocket)
        this._useCa = true;
        this._cancels = new Set();  // what stop() aborts: the request in flight, a DNS question
        this._block = null;         // { kind: 'retry' | 'later' | 'refused' | 'full' | 'tls' | 'dns', until, why }
        this._backoff = 0;
        this._lastHttp = null;
        this._sending = false;      // a segment request is in flight
        this._batch = false;
        this._sent = 0;
        this._total = 0;
        this._lastAt = null;
        this._budgetAt = 0;
        this._tokens = this.burst;
        this._tokAt = null;
        this._lastTraffic = -Infinity;
        this._code = null;
        this._codeUntil = 0;
        this._asked = false;        // a code was given and is waiting for the owner
        this._pairWhy = null;
        this._pairNext = 0;
        this._logWant = false;
        this._sentLog = 0;
        this._sentLogAt = -Infinity;
        this._done = new Set();     // names just sent or refused: never sent again should the store still list them
        this._io = Promise.resolve(null);
        this._changeFns = [];
        this._logged = Object.create(null);
        this._lastKey = '';
        this._loggedState = null;
        this._unsubQ = null;
        this._jobs = [];            // addJob (0.33.0): none, the loop is 0.32.0's
        this._jobTurn = false;      // segments wait and a job is due: it goes next, then a segment
    }

    /* ---------------- public ---------------- */

    /** Read server.json (once), wait for the store, then run. Idle (no timer) while there is nothing to do. */
    start() {
        try {
            if (this._running) return;
            this._running = true;
            this._logVersions();
            if (this.store && typeof this.store.onQueue === 'function' && !this._unsubQ) {
                try {
                    const u = this.store.onQueue(() => this._poke());
                    this._unsubQ = typeof u === 'function' ? u : null;
                } catch (e) { this._oops('onQueue', e); }
            }
            if (this._started) { this._emit(); this._wake(0); return; }
            this._started = true;
            let ready = null;
            try { ready = this.store && this.store.ready && typeof this.store.ready.then === 'function' ? this.store.ready : null; } catch (e) { ready = null; }
            Promise.all([Promise.resolve(ready).then(noop, noop), this._load()]).then(() => {
                this._ready = true;
                this._emit();
                this._wake(0);
            }).then(null, (e) => { this._oops('start', e); this._ready = true; this._wake(0); });
        } catch (e) { this._oops('start', e); }
    }

    /** Stop everything: the timer, the request in flight, the kept-alive sockets. start() runs it again. */
    stop() {
        try {
            this._running = false;
            this._gen++;
            if (this._timer !== null) { this._ct(this._timer); this._timer = null; }
            this._cancelAll();
            this._dropAgent();
            if (this._unsubQ) { try { this._unsubQ(); } catch (e) { /* the store's */ } this._unsubQ = null; }
            this._emit();
        } catch (e) { this._oops('stop', e); }
    }

    /** «Отправить сейчас»: forget the backoff (not a 401/403 pause, not the server's "later") and try now. */
    kick() {
        try {
            const b = this._block;
            if (b && (b.kind === 'retry' || b.kind === 'dns' || b.kind === 'tls' || b.kind === 'full')) this._block = null;
            this._backoff = 0;
            this._budgetAt = 0;
            this._pairNext = 0;
            this._leaseAt = -Infinity;
            this._emit();
            this._poke();
        } catch (e) { this._oops('kick', e); }
    }

    /**
     * The page with the server's code is open (poll every 10 s, ask for a code) or closed (every 60 s). Opened while
     * not paired, a pairing that failed (404, 5xx, no answer: the 'retry' backoff) is asked again at once.
     */
    pageOpen(open) {
        try {
            const was = this._page;
            this._page = !!open;
            if (this._page && !was) {
                this._pairNext = 0;
                this._leaseAt = -Infinity;
                const b = this._block;
                if (this._cfg && !this._cfg.paired && b && b.kind === 'retry') { this._block = null; this._backoff = 0; }
            }
            this._emit();
            this._poke();
        } catch (e) { this._oops('pageOpen', e); }
    }

    /**
     * A trip opened / ended (the recorder): keep-alive traffic while open; the app log may go up after one. onTrip is
     * the same (the recorder's name for it). With opts.tripOpen, that says whether a trip is open; these still mark
     * the end of one.
     */
    setTrip(open) {
        try {
            const was = this._trip;
            this._trip = !!open;
            if (was && !this._trip) this._wantLog();
            this._poke();
        } catch (e) { this._oops('setTrip', e); }
    }

    onTrip(open) { this.setTrip(open); }

    /** The unit woke from sleep: the sockets and the DNS answer are stale. */
    onWake() {
        try {
            this._resetNet();
            this._leaseAt = -Infinity;
            this._poke();
        } catch (e) { this._oops('onWake', e); }
    }

    /**
     * A job (0.33.0, see the top): { name: 2-12 small letters, dueIn() -> ms (<= 0: now) | null (nothing to do), run(get)
     * -> Promise }. Returns its removal. A job that is not one is not taken (the removal does nothing).
     */
    addJob(job) {
        try {
            if (!job || typeof job !== 'object' || typeof job.name !== 'string' || !JOB_NAME_RE.test(job.name) ||
                typeof job.dueIn !== 'function' || typeof job.run !== 'function') return noop;
            if (this._jobs.indexOf(job) < 0) this._jobs.push(job);
            this._poke();
            return () => { const i = this._jobs.indexOf(job); if (i >= 0) this._jobs.splice(i, 1); };
        } catch (e) { this._oops('addJob', e); return noop; }
    }

    /** A job's time changed: a step now (a backoff or a block stays as it is). */
    nudge() {
        try { this._poke(); } catch (e) { this._oops('nudge', e); }
    }

    /** onChange(fn): fn(view) after the view changed (not throttled). Returns an unsubscribe. */
    onChange(fn) {
        if (typeof fn !== 'function') return noop;
        this._changeFns.push(fn);
        return () => { const i = this._changeFns.indexOf(fn); if (i >= 0) this._changeFns.splice(i, 1); };
    }

    /**
     * setHost(text) -> Promise of { ok: true } | { ok: false, why: 'latin' | 'format' | 'https' | 'none' }. A new host
     * gets a new key and must be paired; the same host keeps its key and pairing.
     */
    setHost(text) {
        try {
            const n = normalizeHost(text);
            if (!n.ok) return Promise.resolve({ ok: false, why: n.why });
            const old = this._cfg;
            const same = !!(old && old.host === n.host);
            const key = same ? old.key : this._newKey();
            if (!key) return Promise.resolve({ ok: false, why: 'none' });
            const cfg = { host: n.host, port: n.port, prefix: n.prefix, key, paired: same ? !!old.paired : false,
                ip: same ? old.ip : null, logAt: same ? old.logAt : null, logSig: same ? old.logSig : null };
            this._changeServer(cfg, !same);
            this._say('info', 'rec up: server ' + (same ? 'address changed' : 'set') + (cfg.paired ? ', paired' : ', to be paired'));
            return this._save().then((err) => (err ? { ok: true, saved: false } : { ok: true }));
        } catch (e) {
            this._oops('setHost', e);
            return Promise.resolve({ ok: false, why: 'none' });
        }
    }

    /** «Подключить заново» (refused): a new key for the same server, to be paired again; no typing. */
    reconnect() {
        try {
            const old = this._cfg;
            if (!old) return Promise.resolve({ ok: false, why: 'none' });
            const key = this._newKey();
            if (!key) return Promise.resolve({ ok: false, why: 'none' });
            const cfg = { host: old.host, port: old.port, prefix: old.prefix, key, paired: false, ip: old.ip, logAt: old.logAt, logSig: old.logSig };
            this._changeServer(cfg, false);
            this._say('info', 'rec up: new key for the server, to be paired');
            return this._save().then((err) => (err ? { ok: true, saved: false } : { ok: true }));
        } catch (e) {
            this._oops('reconnect', e);
            return Promise.resolve({ ok: false, why: 'none' });
        }
    }

    /** «Отключить от сервера»: server.json goes; the segments stay. */
    forget() {
        try {
            this._gen++;
            this._hostSet = true;
            this._cancelAll();
            this._cfg = null;
            this._clearPairing();
            this._block = null;
            this._backoff = 0;
            this._lastHttp = null;
            this._resetNet();
            this._emit();
            this._say('info', 'rec up: server forgotten');
            const file = this.file;
            const run = () => fsCall(this.fs, 'unlink', [file]).then((r) => (r.err && r.err.code !== 'ENOENT' ? r.err : null));
            this._io = this._io.then(run, run);
            return this._io.then((err) => {
                if (err) { this._oops('server.json', err); return { ok: false, why: 'none' }; }
                return { ok: true };
            });
        } catch (e) {
            this._oops('forget', e);
            return Promise.resolve({ ok: false, why: 'none' });
        }
    }

    /**
     * view() -> { state, host, url, paired, code, why, sent, total, http, lastAt, nextMs }. state: 'none' (not
     * started) | 'noserver' | 'clock' | 'offline' | 'hotspot' | 'notrouted' | 'dns' | 'tls' | 'refused' | 'full' |
     * 'pairing' | 'sending' | 'retry' | 'idle', in that order of precedence. why: while pairing, 'closed' (open
     * pairing on the server's /cars page), 'off' (the server takes no pairings), 'page' (open the page for a code),
     * 'busy' (too many pairings), 'error' (http / no answer); while tls, 'name' | 'date' | 'issuer' | 'other'.
     * Never the key or an address.
     */
    view() {
        try {
            const cfg = this._cfg;
            const t = this.mono();
            const state = this._stateNow(t);
            let nextMs = null;
            const b = this._blockNow(t);
            if (b) nextMs = Math.max(0, Math.round(b.until - t));
            else if (state === 'pairing' && this._pairNext > t) nextMs = Math.round(this._pairNext - t);
            else if (state === 'sending' && this._budgetAt > t) nextMs = Math.round(this._budgetAt - t);
            let why = null;
            if (state === 'pairing') why = this._code ? null : this._pairWhy;
            else if (state === 'tls' && b) why = b.why || 'other';
            let lastAt = this._lastAt;
            if (lastAt === null && this.store && typeof this.store.stats === 'function') {
                try { const s = this.store.stats(); lastAt = s && typeof s.lastSentAt === 'number' ? s.lastSentAt : null; } catch (e) { lastAt = null; }
            }
            return {
                state, host: cfg ? cfg.host : null,
                url: cfg ? cfg.host + (cfg.port !== 443 ? ':' + cfg.port : '') + cfg.prefix : null,
                paired: !!(cfg && cfg.paired), code: cfg && !cfg.paired ? this._code : null, why,
                sent: this._sent, total: this._total, http: this._lastHttp, lastAt, nextMs
            };
        } catch (e) {
            this._oops('view', e);
            return { state: 'none', host: null, url: null, paired: false, code: null, why: null, sent: 0, total: 0, http: null, lastAt: null, nextMs: null };
        }
    }

    /* ---------------- the loop ---------------- */

    _poke() { if (this._running) this._wake(0); }

    _wake(ms) {
        if (!this._running) return;
        const d = Math.max(0, ms);
        const at = this.mono() + d;
        if (this._timer !== null) {
            if (this._timerAt <= at) return;
            this._ct(this._timer);
            this._timer = null;
        }
        this._timerAt = at;
        this._timer = this._st(() => {
            this._timer = null;
            try { this._step(); } catch (e) { this._oops('step', e); }
        }, d);
    }

    _step() {
        if (!this._running || !this._ready) return;
        if (this._busy) { this._again = true; return; }
        this._busy = true;
        this._again = false;
        let p;
        try { p = this._cycle(); } catch (e) { p = Promise.reject(e); }
        Promise.resolve(p).then((d) => d, (e) => { this._oops('cycle', e); return 30000; }).then((d) => {
            this._busy = false;
            this._sending = false;
            this._emit();
            if (!this._running) return;
            if (this._again) { this._again = false; this._wake(0); } else if (typeof d === 'number' && isFinite(d)) this._wake(d);
        }).then(null, (e) => { this._busy = false; this._oops('cycle', e); });
    }

    /** One step: at most one request. Returns the ms until the next step, or null: nothing to do (no timer). */
    async _cycle() {
        const gen = this._gen;
        if (!this._cfg) return null;
        if (!this._active()) return this._jobWait();
        if (!(this.now() >= F.CLOCK_FLOOR_MS)) return CLOCK_RETRY_MS;
        const lease = await this._readLease();
        if (gen !== this._gen) return 0;
        if (lease.state !== 'online') return LEASE_MS;
        if (this._blockNow(this.mono())) {
            if (this._kaDue()) await this._keepAlive(gen);
            if (gen !== this._gen) return 0;
            const b = this._blockNow(this.mono());
            if (b) return Math.min(b.until - this.mono(), LEASE_MS);
        }
        const ip = await this._ip(gen);
        if (gen !== this._gen) return 0;
        if (!ip) return LEASE_MS;
        if (!this._cfg.paired) return this._pairStep(gen, ip);
        // a job due: now when no segment waits, else every other step (segment, job, segment...)
        const j = this._dueJob();
        if (j && (this._jobTurn || !this._list().length)) { this._jobTurn = false; return this._jobStep(j, gen, ip); }
        this._jobTurn = !!j;
        return this._sendStep(gen, ip);
    }

    _active() {
        const cfg = this._cfg;
        if (!cfg || !this._running) return false;
        if (this._page || this._tripOpen()) return true;
        if (!cfg.paired) return !!this._code;
        return this._list().length > 0 || this._logWant || (cfg.paired && this._dueJob() !== null);
    }

    /* ---------------- jobs (0.33.0) ---------------- */

    /** A job's dueIn(): ms or null (it threw: null, and a line once in 10 minutes). */
    _dueOf(j) {
        try {
            const d = j.dueIn();
            return typeof d === 'number' && !isNaN(d) ? d : null;
        } catch (e) { this._oops('job ' + j.name, e); return null; }
    }

    /** The first job due now (dueIn <= 0), or null. */
    _dueJob() {
        for (let i = 0; i < this._jobs.length; i++) {
            const d = this._dueOf(this._jobs[i]);
            if (d !== null && d <= 0) return this._jobs[i];
        }
        return null;
    }

    /** ms to the next job's time (at most an hour), or null: none ahead (no job: always null, as before). */
    _jobWait() {
        let best = null;
        for (let i = 0; i < this._jobs.length; i++) {
            const d = this._dueOf(this._jobs[i]);
            if (d !== null && d > 0 && (best === null || d < best)) best = d;
        }
        return best === null ? null : Math.min(best, JOB_WAIT_MAX_MS);
    }

    /**
     * One job's step: its run(get), with at most one GET. -> 0 when it asked (the next step at once: the job says
     * whether it wants more), else at least LEASE_MS (a job that keeps failing before it asks never spins the loop).
     */
    async _jobStep(j, gen, ip) {
        let asked = false, sent = false, over = false, guard = null;
        const get = (p, opts) => {
            try {
                if (over || gen !== this._gen) return Promise.resolve(jobAnswer(null, 'ESTALE'));
                if (asked) return Promise.resolve(jobAnswer(null, 'EBUSY'));
                asked = true;
                const o = opts && typeof opts === 'object' ? opts : {};
                if (typeof p !== 'string' || !JOB_PATH_RE.test(p)) return Promise.resolve(jobAnswer(null, 'EINVAL'));
                const headers = { 'User-Agent': this._ua() };
                if (typeof o.etag === 'string' && ETAG_RE.test(o.etag)) headers['If-None-Match'] = o.etag;
                const max = posInt(o.max) ? Math.min(posInt(o.max), JOB_MAX_BYTES) : 0;
                const deadline = posInt(o.deadlineMs) ? clamp(posInt(o.deadlineMs), 1000, JOB_DEADLINE_MAX_MS) : 0;
                sent = true;
                return this._send({ method: 'GET', path: p, headers: this._auth(headers), ip, raw: max, deadline }, gen).then((r) => {
                    if (gen !== this._gen) return jobAnswer(null, 'ESTOPPED');
                    this._jobAfter(r);
                    return jobAnswer(r, null, this.now());
                }, (e) => { this._oops('job ' + j.name, e); return jobAnswer(null, 'EIO'); });
            } catch (e) { this._oops('job ' + j.name, e); return Promise.resolve(jobAnswer(null, 'EIO')); }
        };
        let p;
        try { p = Promise.resolve(j.run(get)); } catch (e) { p = Promise.reject(e); }
        await new Promise((resolve) => {
            try {
                guard = this._st(() => { guard = null; this._oops('job ' + j.name, codeErr('ETIMEDOUT')); resolve(); }, JOB_RUN_MS);
                if (guard && typeof guard.unref === 'function') guard.unref();
            } catch (e) { guard = null; }
            p.then(() => resolve(), (e) => { this._oops('job ' + j.name, e); resolve(); });
        });
        over = true;
        if (guard !== null) { this._ct(guard); guard = null; }
        if (sent || gen !== this._gen) return 0;
        const w = this._jobWait();
        return Math.max(LEASE_MS, w === null ? 0 : w);
    }

    /**
     * What a job's answer means for the link (the same as a segment's): 2xx and 304 fine; 403 pending: pair again;
     * 401 / 403: 'refused'; a certificate: 'tls'; no answer, 5xx, 429: the backoff. The rest (a 404, 422, 400, any
     * other 4xx or 'later' / 'never' answer, a body over the job's max) is the job's alone: nothing here.
     */
    _jobAfter(r) {
        if (r.err && r.err.code === 'EMSGSIZE') return;
        if (!r.err && (r.status === 304 || (r.status >= 200 && r.status < 300))) { this._lastHttp = r.status; this._ok(); return; }
        const k = classify(r.status, r.json, r.err);
        if (k === 'pending') { this._lastHttp = r.status; this._ok(); this._unpair(); return; }
        if (k === 'refused') { this._lastHttp = r.status; this._setBlock('refused', this._laterMs(r, LATER_MS)); return; }
        if (k === 'tls') { this._lastHttp = r.status || null; this._setBlock('tls', TLS_RETRY_MS, certKind(r.err)); return; }
        const own4xx = !r.err && r.status >= 400 && r.status < 500 && r.status !== 429;
        if ((k === 'backoff' || k === 'net') && !own4xx) { this._lastHttp = r.status || null; this._backoffBlock(r); }
    }

    _tripOpen() {
        if (!this._tripFn) return this._trip;
        try { return !!this._tripFn(); } catch (e) { this._oops('tripOpen', e); return false; }
    }

    _stateNow(t) {
        if (!this._started) return 'none';
        const cfg = this._cfg;
        if (!cfg) return 'noserver';
        if (!(this.now() >= F.CLOCK_FLOOR_MS)) return 'clock';
        const L = this._lease;
        if (L && L.state !== 'online') return L.state;
        const b = this._blockNow(t);
        if (b && (b.kind === 'dns' || b.kind === 'tls' || b.kind === 'refused' || b.kind === 'full')) return b.kind;
        if (!cfg.paired) return 'pairing';
        if (this._sending) return 'sending';
        if (b) return 'retry';
        return this._list().length ? 'sending' : 'idle';
    }

    _blockNow(t) {
        const b = this._block;
        return b && b.until > t ? b : null;
    }

    _setBlock(kind, ms, why) {
        this._block = { kind, until: this.mono() + Math.max(0, ms), why: why || null };
    }

    /**
     * 429, 5xx, no answer: 5 s doubling to 5 min, and at least a Retry-After (up to 1 h): a server that keeps answering
     * "Retry-After: 1" (its own limits) still gets the doubling, not a whole segment a second over the phone.
     */
    _backoffBlock(r) {
        this._backoff = this._backoff ? Math.min(BACKOFF_MAX_MS, this._backoff * 2) : BACKOFF_MIN_MS;
        let ms = this._backoff;
        const ra = r ? retryAfterMs(r.retryAfter, this.now()) : null;
        if (ra !== null) ms = Math.max(ms, clamp(ra, 1000, RETRY_AFTER_MAX_MS));
        this._setBlock('retry', ms);
    }

    _laterMs(r, dflt) {
        const ra = r ? retryAfterMs(r.retryAfter, this.now()) : null;
        return ra === null ? dflt : clamp(ra, 1000, LATER_MAX_MS);
    }

    /** The server answered as it should: no backoff, no block. */
    _ok() {
        this._backoff = 0;
        this._block = null;
    }

    /* ---------------- lease ---------------- */

    async _readLease() {
        const t = this.mono();
        if (this._lease && t - this._leaseAt < LEASE_MS && t >= this._leaseAt) return this._lease;
        this._leaseAt = t;
        let L = null;
        const own = await readJson(this.fs, this.leasePath);
        const ownLease = own.err ? null : leaseOf(own.val);
        if (ownLease) L = { state: 'online', ip: ownLease.ip, dns: ownLease.dns, own: true };
        else if (own.err && own.err.code === 'EACCES') {
            this._once('eacces', 'info', 'rec up: data/uplink.json is not readable (EACCES): the address and DNS come from /run/mgu-uplink/lease.json');
            const g = await readJson(this.fs, this.globalLeasePath);
            const gl = g.err ? null : leaseOf(g.val);
            L = gl ? { state: 'online', ip: gl.ip, dns: gl.dns, own: false } : await this._offline(g.err);
        } else {
            if (own.err && own.err.code !== 'ENOENT') this._oops('uplink.json', own.err);
            const g = await readJson(this.fs, this.globalLeasePath);
            L = !g.err || g.err.code === 'EBADJSON' ? { state: 'notrouted' } : await this._offline(g.err);
        }
        L.sig = L.state === 'online' ? L.ip + '|' + L.dns.join(',') : L.state;
        if (this._lease && this._lease.sig !== L.sig) this._resetNet();
        this._lease = L;
        return L;
    }

    async _offline(err) {
        if (err && err.code !== 'ENOENT') this._oops('lease.json', err);
        const s = await readJson(this.fs, this.statusPath);
        return { state: !s.err && hotspotOf(s.val) ? 'hotspot' : 'offline' };
    }

    /** A new network (or a wake): the kept-alive sockets and the DNS answer go; so does a network backoff. */
    _resetNet() {
        this._dropAgent();
        this._dns = null;
        const b = this._block;
        if (b && (b.kind === 'retry' || b.kind === 'dns')) { this._block = null; this._backoff = 0; }
    }

    _dropAgent() {
        const a = this._agent;
        this._agent = null;
        if (a) { try { a.destroy(); } catch (e) { this._oops('agent', e); } }
    }

    /* ---------------- DNS ---------------- */

    async _ip(gen) {
        const t = this.mono();
        const c = this._dns;
        if (c && t < c.until && t >= c.at) return c.ip;
        const cfg = this._cfg;
        const lease = this._lease;
        let ip = null, via = null;
        if (lease && lease.dns && lease.dns.length) {
            ip = await this._resolveVia(lease.dns, cfg.host);
            via = 'lease';
        }
        if (gen !== this._gen) return null;
        if (!ip && this.publicDns) {
            if (via) this._once('dns-public', 'info', 'rec up: the lease\'s DNS did not answer: asking public resolvers');
            ip = await this._resolveVia(PUBLIC_DNS, cfg.host);
            via = 'public';
        }
        if (gen !== this._gen) return null;
        if (via) this._lastTraffic = this.mono();
        if (!ip && isIPv4(cfg.ip)) {
            this._once('dns-saved', 'info', 'rec up: no DNS answer: using the last good address');
            ip = cfg.ip;
            via = 'saved';
        }
        if (!ip) {
            this._backoff = this._backoff ? Math.min(BACKOFF_MAX_MS, this._backoff * 2) : BACKOFF_MIN_MS;
            this._setBlock('dns', this._backoff);
            return null;
        }
        const now = this.mono();
        this._dns = { ip, at: now, until: now + (via === 'saved' ? SAVED_IP_MS : DNS_CACHE_MS), via };
        if (this._block && this._block.kind === 'dns') { this._block = null; this._backoff = 0; }
        if (via !== 'saved' && cfg.ip !== ip) { cfg.ip = ip; this._save(); }
        return ip;
    }

    _resolveVia(servers, host) {
        return new Promise((resolve) => {
            let done = false, timer = null, cancel = null;
            const fin = (ip) => {
                if (done) return;
                done = true;
                if (timer !== null) { this._ct(timer); timer = null; }
                this._cancels.delete(stop);
                resolve(ip);
            };
            const stop = () => { try { if (typeof cancel === 'function') cancel(); } catch (e) { /* done */ } fin(null); };
            this._cancels.add(stop);
            timer = this._st(() => { timer = null; this._oops('dns', codeErr('ETIMEOUT')); stop(); }, DNS_TIMEOUT_MS);
            try {
                cancel = this._resolve4(servers.slice(), host, (err, addrs) => {
                    try {
                        if (err || !Array.isArray(addrs)) { if (err && err.code !== 'ECANCELLED') this._oops('dns', err); fin(null); return; }
                        fin(addrs.filter(isIPv4)[0] || null);
                    } catch (e) { fin(null); }
                });
            } catch (e) { this._oops('dns', e); fin(null); }
        });
    }

    /* ---------------- HTTPS ---------------- */

    _getAgent() {
        if (!this._agent) this._agent = new this.https.Agent({ keepAlive: true, maxSockets: 1, keepAliveMsecs: 30000 });
        return this._agent;
    }

    _ua() {
        return 'cat-clusters/' + (this.version || '0') + ' node/' + String(process.version || '').replace(/^v/, '');
    }

    _auth(h) {
        h.Authorization = 'Bearer ' + this._cfg.key;
        return h;
    }

    /**
     * One request: { status, json, retryAfter, err, reused }. Our own timers cut it (15 s to the handshake, 60 s in
     * all); the answer is always read to its end (64 KB kept), so the one kept-alive socket goes back to the agent.
     * o.raw > 0 (a job's get, 0.33.0): the raw mode, below (rawAnswer); without it this is 0.32.0's request.
     */
    _http(o, useCa) {
        return new Promise((resolve) => {
            const cfg = this._cfg;
            const out = { status: 0, json: null, retryAfter: null, err: null, reused: false };
            const raw = typeof o.raw === 'number' && o.raw > 0 ? o.raw : 0;
            if (raw) Object.assign(out, { body: null, etag: null, sha: null, serial: null, count: null, len: null });
            let done = false, req = null, tConnect = null, tDead = null;
            const fin = () => {
                if (done) return;
                done = true;
                if (tConnect !== null) { this._ct(tConnect); tConnect = null; }
                if (tDead !== null) { this._ct(tDead); tDead = null; }
                this._cancels.delete(cut);
                resolve(out);
            };
            const cut = (code) => {
                if (done) return;
                out.err = codeErr(typeof code === 'string' ? code : 'ECANCELED');
                try { if (req) req.abort(); } catch (e) { /* gone */ }
                fin();
            };
            const connected = () => { if (tConnect !== null) { this._ct(tConnect); tConnect = null; } };
            /**
             * The raw mode: a few headers as text (at most 100 characters, else null); a content-length over o.raw cuts
             * the request before the body (EMSGSIZE), so does a body that grows over it; the body as a Buffer; JSON
             * only for a short one that starts with '{' (an error's answer).
             */
            const rawAnswer = (res) => {
                const h = res.headers || {};
                const text = (k) => { const v = Array.isArray(h[k]) ? h[k][0] : h[k]; return typeof v === 'string' && v.length <= 100 ? v : null; };
                out.etag = text('etag'); out.sha = text('x-sha256'); out.serial = text('x-cams-serial'); out.count = text('x-cams-count'); out.len = text('content-length');
                if (out.len !== null && /^\s*\d+\s*$/.test(out.len) && Number(out.len) > raw) { res.on('error', noop); cut('EMSGSIZE'); return; }
                const chunks = [];
                let n = 0, ended = false;
                const finish = () => {
                    if (ended || done) return;            // cut already: the answer went as it was
                    ended = true;
                    try {
                        out.body = Buffer.concat(chunks, n);
                        if (n <= MAX_ANSWER && n > 0) {
                            const t = out.body.toString('utf8');
                            if (/^\s*\{/.test(t)) out.json = JSON.parse(t);
                        }
                    } catch (e) { out.json = null; }
                    fin();
                };
                const broken = (e) => { if (ended) return; if (!out.err) out.err = e && e.code ? e : codeErr('ECONNRESET'); fin(); };
                res.on('error', broken);
                res.on('aborted', () => broken(null));
                res.on('close', () => { if (res.complete) setImmediate(finish); else broken(null); });
                res.on('data', (c) => {
                    try {
                        if (done) return;
                        n += c.length;
                        if (n > raw) cut('EMSGSIZE'); else chunks.push(c);
                    } catch (e) { cut('EIO'); }
                });
                res.on('end', finish);
            };
            this._cancels.add(cut);
            this._lastTraffic = this.mono();
            try {
                const ip = o.ip;
                const ro = {
                    host: cfg.host, servername: cfg.host, port: cfg.port, method: o.method, path: cfg.prefix + o.path,
                    headers: o.headers, agent: this._getAgent(), rejectUnauthorized: true, family: 4,
                    lookup: (h, opt, cb) => {
                        const done2 = typeof opt === 'function' ? opt : cb;
                        const all = !!(opt && typeof opt === 'object' && opt.all);
                        process.nextTick(() => {
                            try { if (all) done2(null, [{ address: ip, family: 4 }]); else done2(null, ip, 4); } catch (e) { cut('ELOOKUP'); }
                        });
                    }
                };
                if (useCa && this.ca) ro.ca = this.ca;
                if (TLS && typeof TLS.checkServerIdentity === 'function') ro.checkServerIdentity = checkIdentity;
                if (this._bindLocal && this._lease && isIPv4(this._lease.ip)) ro.localAddress = this._lease.ip;
                tConnect = this._st(() => { tConnect = null; cut('ECONNTIMEOUT'); }, CONNECT_MS);
                tDead = this._st(() => { tDead = null; cut('ETIMEDOUT'); }, raw && o.deadline > 0 ? o.deadline : DEADLINE_MS);
                req = this.https.request(ro);
                req.on('error', (e) => { try { if (!out.err) out.err = e || codeErr('EIO'); } catch (x) { /* never */ } fin(); });
                req.on('socket', (s) => {
                    try {
                        out.reused = this._seen.has(s);
                        if (!out.reused) { this._seen.add(s); s.on('error', noop); }
                        if (out.reused || s._secureEstablished === true) connected();
                        else s.once('secureConnect', connected);
                    } catch (e) { cut('ESOCKET'); }
                });
                req.on('response', (res) => {
                    try {
                        out.status = res.statusCode || 0;
                        out.retryAfter = res.headers ? res.headers['retry-after'] : null;
                        connected();
                        if (raw) { rawAnswer(res); return; }
                        const chunks = [];
                        let n = 0, ended = false;
                        const finish = () => {
                            if (ended) return;
                            ended = true;
                            try {
                                if (n <= MAX_ANSWER && n > 0) {
                                    const text = Buffer.concat(chunks).toString('utf8');
                                    if (/^\s*\{/.test(text)) out.json = JSON.parse(text);
                                }
                            } catch (e) { out.json = null; }
                            fin();
                        };
                        const broken = (e) => { if (ended) return; if (!out.err) out.err = e && e.code ? e : codeErr('ECONNRESET'); fin(); };
                        res.on('error', broken);
                        res.on('aborted', () => broken(null));
                        // Node 8 can say 'close' before 'end' on a whole answer when the server closes the connection
                        res.on('close', () => { if (res.complete) setImmediate(finish); else broken(null); });
                        res.on('data', (c) => {
                            try {
                                n += c.length;
                                if (n <= MAX_ANSWER) chunks.push(c);
                                else if (n > MAX_DRAIN) cut('EMSGSIZE');
                            } catch (e) { cut('EIO'); }
                        });
                        res.on('end', finish);
                    } catch (e) { cut('EIO'); }
                });
                req.end(o.body || undefined);
            } catch (e) {
                out.err = e || codeErr('EIO');
                try { if (req) req.abort(); } catch (x) { /* gone */ }
                fin();
            }
        });
    }

    /**
     * _http plus its two second chances: an ECONNRESET on a kept-alive socket the server had closed (at once), and a
     * chain under another root (Node's own roots; kept for this server once it worked).
     */
    async _send(o, gen) {
        let r = await this._http(o, this._useCa);
        if (gen !== this._gen) return r;
        if (r.err && !r.status && r.reused && !o.ka && (r.err.code === 'ECONNRESET' || r.err.code === 'EPIPE')) {
            r = await this._http(o, this._useCa);
            if (gen !== this._gen) return r;
        }
        if (r.err && !r.status && this._useCa && !o.ka && certKind(r.err) === 'issuer') {
            const r2 = await this._http(o, false);
            if (gen !== this._gen) return r2;
            if (r2.status) {
                this._useCa = false;
                this._say('info', 'rec up: the server\'s chain does not end at ISRG Root X1: using Node\'s own roots for it');
                r = r2;
            }
        }
        if (r.err && !r.status) {
            if (!certKind(r.err)) this._dns = null;  // no answer: ask DNS again next time (the server may have moved)
            this._oops(o.ka ? 'keep-alive' : 'request', r.err);
        }
        return r;
    }

    _cancelAll() {
        Array.from(this._cancels).forEach((c) => { try { c('ESTOPPED'); } catch (e) { /* gone */ } });
        this._cancels.clear();
    }

    /* ---------------- keep-alive (R8) ---------------- */

    _kaDue() {
        return this._tripOpen() && this.mono() - this._lastTraffic >= KEEP_MS;
    }

    async _keepAlive(gen) {
        this._lastTraffic = this.mono();
        let ip = this._dns && this.mono() < this._dns.until ? this._dns.ip : null;
        if (!ip) {
            ip = await this._ip(gen);       // the DNS questions are traffic too
            if (!ip || gen !== this._gen) return;
        }
        const r = await this._send({ method: 'GET', path: '/healthz', headers: { 'User-Agent': this._ua() }, ip, ka: true }, gen);
        if (gen !== this._gen) return;
        if (r.status && this._block && this._block.kind === 'tls') {
            this._block = null;            // the certificate passed now
            this._say('info', 'rec up: the server\'s certificate passes again');
        }
    }

    /* ---------------- pairing ---------------- */

    _pairEvery() { return this._page ? PAIR_PAGE_MS : PAIR_IDLE_MS; }

    _clearPairing() {
        this._code = null;
        this._codeUntil = 0;
        this._asked = false;
        this._pairWhy = null;
        this._pairNext = 0;
    }

    async _pairStep(gen, ip) {
        const cfg = this._cfg;
        if (this._code && this.mono() >= this._codeUntil) {
            this._code = null;
            this._asked = false;
            this._pairWhy = 'page';
        }
        if (this._pairNext > this.mono()) {
            if (this._kaDue()) await this._keepAlive(gen);
            return Math.min(Math.max(0, this._pairNext - this.mono()), LEASE_MS);
        }
        const car = this._car();
        if (!car) { this._once('nocar', 'warn', 'rec up: no car id yet'); return LEASE_MS; }
        if (this._asked) {
            // a code is on the page: has the owner pressed «Принять»?
            const r = await this._send({ method: 'GET', path: '/api/v1/ping', headers: this._auth({ 'User-Agent': this._ua(), 'X-Car-Id': car }), ip }, gen);
            if (gen !== this._gen) return 0;
            this._lastHttp = r.status || null;
            if (r.status === 200) { this._paired(); return 0; }
            if (r.status === 403) { this._ok(); this._pairNext = this.mono() + this._pairEvery(); return 0; }
            if (r.status === 401) {
                // the code ran out or was refused: a new one only while the page is open
                this._ok();
                this._code = null;
                this._asked = false;
                this._pairWhy = 'page';
                this._pairNext = 0;
                return 0;
            }
            return this._pairFail(r);
        }
        if (!this._page) {
            this._pairWhy = 'page';
            if (this._kaDue()) await this._keepAlive(gen);
            return this._active() ? LEASE_MS : null;
        }
        const body = Buffer.from(JSON.stringify({ car, key_sha256: sha256hex(cfg.key), app: this.version }), 'utf8');
        const r = await this._send({ method: 'POST', path: '/api/v1/pair', body, ip,
            headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length), 'User-Agent': this._ua() } }, gen);
        if (gen !== this._gen) return 0;
        this._lastHttp = r.status || null;
        const j = r.json && typeof r.json === 'object' ? r.json : {};
        if (r.status >= 200 && r.status < 300 && j.approved === true) { this._paired(); return 0; }
        if (r.status >= 200 && r.status < 300 && typeof j.code === 'string' && CODE_RE.test(j.code)) {
            this._ok();
            this._code = j.code;
            this._codeUntil = this.mono() + (posInt(j.ttl_s) ? Math.min(posInt(j.ttl_s), 3600) * 1000 : CODE_TTL_MS);
            this._asked = true;
            this._pairWhy = null;
            this._pairNext = this.mono() + PAIR_PAGE_MS;
            this._say('info', 'rec up: pairing code shown, waiting for the owner');
            return 0;
        }
        if (r.status === 403 && j.error === 'wrong_car') {
            // this key belongs to another car id on the server: «Подключить заново» (a new key) fixes it
            this._setBlock('refused', this._laterMs(r, LATER_MS));
            return 0;
        }
        if (r.status === 403) {
            this._ok();
            this._pairWhy = j.error === 'pairing_off' ? 'off' : 'closed';
            this._pairNext = this.mono() + (this._pairWhy === 'off' ? PAIR_IDLE_MS : this._pairEvery());
            return 0;
        }
        if (r.status === 429) {
            this._ok();
            this._pairWhy = 'busy';
            const ra = retryAfterMs(r.retryAfter, this.now());
            this._pairNext = this.mono() + clamp(ra === null ? PAIR_IDLE_MS : ra, PAIR_PAGE_MS, CODE_TTL_MS);
            return 0;
        }
        return this._pairFail(r);
    }

    _pairFail(r) {
        if (classify(r.status, r.json, r.err) === 'tls') { this._setBlock('tls', TLS_RETRY_MS, certKind(r.err)); return 0; }
        this._pairWhy = 'error';
        this._backoffBlock(r);
        return 0;
    }

    _paired() {
        this._ok();
        this._clearPairing();
        if (this._cfg) { this._cfg.paired = true; this._save(); }
        this._say('info', 'rec up: paired: the server accepted this car');
    }

    _unpair() {
        this._clearPairing();
        if (this._cfg) { this._cfg.paired = false; this._save(); }
        this._say('info', 'rec up: the server waits for this car\'s key to be accepted');
    }

    /* ---------------- segments ---------------- */

    /** The store's waiting segments, less any just sent or refused (should the store still list them). */
    _list() {
        try {
            const l = this.store && typeof this.store.list === 'function' ? this.store.list() : [];
            return Array.isArray(l) ? l.filter((e) => e && typeof e.name === 'string' && F.parseName(e.name) && !this._done.has(e.name)) : [];
        } catch (e) { this._oops('list', e); return []; }
    }

    _car() {
        let c = null;
        try { c = this.store && this.store.car; } catch (e) { c = null; }
        if (typeof c !== 'string' || !F.CAR_RE.test(c)) {
            try { c = this._carIdFn ? this._carIdFn() : null; } catch (e) { c = null; }
        }
        return typeof c === 'string' && F.CAR_RE.test(c) ? c : null;
    }

    _read(name) {
        return new Promise((resolve) => {
            let done = false;
            const fin = (err, buf) => { if (done) return; done = true; resolve({ err: err || null, buf }); };
            try {
                const p = this.store.read(name, fin);
                if (p && typeof p.then === 'function') p.then((r) => { if (r && typeof r === 'object') fin(r.err, r.buf); }, (e) => fin(e || codeErr('EIO')));
            } catch (e) { fin(e || codeErr('EIO')); }
        });
    }

    _mark(fn, name, why) {
        return new Promise((resolve) => {
            try {
                const p = this.store[fn](name, why);
                Promise.resolve(p).then(() => resolve(), (e) => { this._oops(fn, e); resolve(); });
            } catch (e) { this._oops(fn, e); resolve(); }
        });
    }

    _refill(t) {
        if (this._tokAt === null || t < this._tokAt) { this._tokAt = t; return; }
        this._tokens = Math.min(this.burst, this._tokens + (t - this._tokAt) * this.rate / 60000);
        this._tokAt = t;
    }

    /** ms to wait before `bytes` fit the bucket (a body bigger than the burst waits for a full bucket). */
    _budgetWait(bytes, t) {
        this._refill(t);
        const need = Math.min(bytes, this.burst);
        return this._tokens >= need ? 0 : Math.ceil((need - this._tokens) * 60000 / this.rate - 1e-6);
    }

    async _sendStep(gen, ip) {
        const list = this._list();
        if (!list.length) {
            this._batch = false;
            this._budgetAt = 0;
            if (this._logWant) return this._logStep(gen, ip);
            if (this._kaDue()) await this._keepAlive(gen);
            return this._active() ? LEASE_MS : null;
        }
        if (!this._batch) { this._batch = true; this._sent = 0; }
        this._total = this._sent + list.length;
        const car = this._car();
        if (!car) { this._once('nocar', 'warn', 'rec up: no car id yet'); return LEASE_MS; }
        for (let i = 0; i < list.length; i++) {
            const e = list[i];
            const t = this.mono();
            const wait = this._budgetWait(Math.min(posInt(e.bytes) || 1, MAX_SEGMENT), t);
            if (wait > 0) {
                this._budgetAt = t + wait;
                if (this._kaDue()) await this._keepAlive(gen);
                return Math.min(wait, LEASE_MS);
            }
            this._budgetAt = 0;
            const rd = await this._read(e.name);
            if (gen !== this._gen) return 0;
            if (rd.err) {
                const code = rd.err.code;
                if (code !== 'ENOENT' && code !== 'EINVAL') { this._oops('read', rd.err); await this._mark('markBad', e.name, 'read'); }
                continue;
            }
            const buf = rd.buf;
            if (!Buffer.isBuffer(buf) || !buf.length) { await this._mark('markBad', e.name, 'empty'); continue; }
            if (buf.length > MAX_SEGMENT) { await this._mark('markBad', e.name, 'too_big'); continue; }
            this._refill(this.mono());
            this._tokens -= buf.length;
            const headers = this._auth({
                'Content-Type': 'application/gzip', 'Content-Length': String(buf.length), 'X-Car-Id': car,
                'X-Trip-Id': e.trip, 'X-Seq': String(e.seq), 'X-Sha256': sha256hex(buf), 'X-Rec-Format': String(F.VERSION),
                'User-Agent': this._ua()
            });
            this._sending = true;
            this._emit();
            const r = await this._send({ method: 'POST', path: '/api/v1/segments', headers, body: buf, ip }, gen);
            this._sending = false;
            if (gen !== this._gen) return 0;
            return this._afterSegment(e, r);
        }
        return LEASE_MS;    // every segment listed was gone meanwhile
    }

    _finished(name) {
        this._done.add(name);
        if (this._done.size > 256) this._done.delete(this._done.values().next().value);
    }

    async _afterSegment(e, r) {
        const k = classify(r.status, r.json, r.err);
        this._lastHttp = r.status || null;
        const code = r.json && typeof r.json.error === 'string' ? r.json.error : (r.status ? 'http_' + r.status : 'none');
        if (k === 'ok') {
            this._finished(e.name);
            await this._mark('markSent', e.name);
            this._ok();
            this._sent++;
            this._total = Math.max(this._total, this._sent);
            this._lastAt = this.now();
            this._sentLog++;
            const t = this.mono();
            if (t - this._sentLogAt >= LOG_EVERY_MS || t < this._sentLogAt) {
                this._say('info', 'rec up: ' + this._sentLog + ' segment(s) sent');
                this._sentLog = 0;
                this._sentLogAt = t;
            }
            return 0;
        }
        if (k === 'never') { this._finished(e.name); await this._mark('markBad', e.name, code); this._ok(); return 0; }
        if (k === 'pending') { this._ok(); this._unpair(); return 0; }
        if (k === 'refused') { this._setBlock('refused', this._laterMs(r, LATER_MS)); return 0; }
        if (k === 'full') { this._setBlock('full', this._laterMs(r, FULL_MS)); return 0; }
        if (k === 'later') { this._setBlock('later', this._laterMs(r, LATER_MS)); return 0; }
        if (k === 'tls') { this._setBlock('tls', TLS_RETRY_MS, certKind(r.err)); return 0; }
        this._backoffBlock(r);
        return 0;
    }

    /* ---------------- the app log ---------------- */

    _wantLog() {
        const cfg = this._cfg;
        if (!cfg || !cfg.paired) return;
        const t = this.now();
        if (typeof cfg.logAt === 'number' && t >= cfg.logAt && t - cfg.logAt < LOG_UP_MS) return;
        this._logWant = true;
    }

    _readLog() {
        const one = (file) => fsCall(this.fs, 'readFile', [file]).then((r) => (r.err || !Buffer.isBuffer(r.val) ? '' : r.val.slice(-LOG_TEXT_MAX).toString('utf8')));
        return Promise.all([one(this.logPath + '.1'), one(this.logPath)]).then((a) => (a[0] + a[1]).slice(-LOG_TEXT_MAX));
    }

    _gzip(buf) {
        return new Promise((resolve) => {
            try {
                this.zlib.gzip(buf, { level: 6 }, (err, out) => {
                    try { resolve(err || !Buffer.isBuffer(out) ? null : out); } catch (e) { resolve(null); }
                });
            } catch (e) { resolve(null); }
        });
    }

    async _logStep(gen, ip) {
        this._logWant = false;
        const cfg = this._cfg;
        const t = this.now();
        if (typeof cfg.logAt === 'number' && t >= cfg.logAt && t - cfg.logAt < LOG_UP_MS) return 0;
        const text = await this._readLog();
        if (gen !== this._gen || !text) return 0;
        const sig = sha256hex(text).slice(0, 16);
        if (sig === cfg.logSig) return 0;
        // the key is never logged; should it ever be, it still does not leave the car
        const clean = cfg.key ? text.split(cfg.key).join('[key]') : text;
        const gz = await this._gzip(Buffer.from(clean, 'utf8'));
        if (gen !== this._gen) return 0;
        if (!gz || gz.length > LOG_GZ_MAX) { this._oops('app log', codeErr(gz ? 'EFBIG' : 'EGZIP')); return 0; }
        const wait = this._budgetWait(gz.length, this.mono());
        if (wait > 0) { this._logWant = true; return Math.min(wait, LEASE_MS); }
        this._tokens -= gz.length;
        const car = this._car();
        if (!car) return 0;
        const name = path.basename(this.logPath).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'app.log';
        const headers = this._auth({
            'Content-Type': 'application/gzip', 'Content-Length': String(gz.length), 'X-Car-Id': car,
            'X-Sha256': sha256hex(gz), 'X-Log-Name': name, 'User-Agent': this._ua()
        });
        const r = await this._send({ method: 'POST', path: '/api/v1/logs', headers, body: gz, ip }, gen);
        if (gen !== this._gen) return 0;
        if (r.status >= 200 && r.status < 300) {
            cfg.logAt = t;
            cfg.logSig = sig;
            this._save();
            this._say('info', 'rec up: app log sent (' + Math.round(gz.length / 1024) + ' KB)');
        } else if (r.status) this._oops('app log', codeErr('HTTP_' + r.status));
        return 0;
    }

    /* ---------------- server.json ---------------- */

    _newKey() {
        try {
            const b = this._randomBytes(32);
            if (!Buffer.isBuffer(b) || b.length !== 32) return null;
            const k = urlB64(b);
            return KEY_RE.test(k) ? k : null;
        } catch (e) { this._oops('key', e); return null; }
    }

    /** A new server or key: what was going on with the old one is dropped. */
    _changeServer(cfg, newHost) {
        this._gen++;
        this._hostSet = true;
        this._cancelAll();
        this._cfg = cfg;
        this._clearPairing();
        this._block = null;
        this._backoff = 0;
        this._lastHttp = null;
        this._useCa = true;
        this._resetNet();
        if (newHost) { this._lastAt = null; this._sent = 0; this._total = 0; this._batch = false; }
        this._emit();
        this._poke();
    }

    _load() {
        return readJson(this.fs, this.file).then((r) => {
            if (this._hostSet) return;
            if (r.err) { if (r.err.code !== 'ENOENT') this._oops('server.json', r.err); return; }
            const v = r.val;
            const n = v && typeof v === 'object' && typeof v.host === 'string'
                ? normalizeHost(v.host + (posInt(v.port) && v.port !== 443 ? ':' + v.port : '') + (typeof v.prefix === 'string' ? v.prefix : '')) : null;
            if (!n || !n.ok || n.host !== v.host || typeof v.key !== 'string' || !KEY_RE.test(v.key)) {
                this._oops('server.json', codeErr('EINVALID'));
                return;
            }
            this._cfg = { host: n.host, port: n.port, prefix: n.prefix, key: v.key, paired: v.paired === true,
                ip: isIPv4(v.ip) ? v.ip : null, logAt: typeof v.logAt === 'number' && isFinite(v.logAt) ? v.logAt : null,
                logSig: typeof v.logSig === 'string' && /^[0-9a-f]{16}$/.test(v.logSig) ? v.logSig : null };
            this._say('info', 'rec up: server set, ' + (this._cfg.paired ? 'paired' : 'not paired yet'));
        });
    }

    /** server.json: tmp ('wx' 0600) -> fsync -> rename, one write at a time, the latest state. Never rejects. */
    _save() {
        const cfg = this._cfg;
        if (!cfg) return Promise.resolve(null);
        const text = JSON.stringify({ v: 1, host: cfg.host, port: cfg.port, prefix: cfg.prefix, key: cfg.key, paired: !!cfg.paired,
            ip: cfg.ip || null, logAt: cfg.logAt || null, logSig: cfg.logSig || null });
        if (text.length > SAVE_MAX) return Promise.resolve(codeErr('EFBIG'));
        const run = () => fsCall(this.fs, 'mkdir', [this.dir, 0o700])
            .then(() => RecStore.writeFileAtomic(this.file, text, { fs: this.fs, mode: 0o600 }))
            .then((err) => { if (err) this._oops('server.json', err); return err || null; }, (e) => { this._oops('server.json', e); return e; });
        this._io = this._io.then(run, run);
        return this._io;
    }

    /* ---------------- log and view ---------------- */

    _logVersions() {
        if (versionsLogged) return;
        versionsLogged = true;
        const v = process.versions || {};
        this._say('info', 'rec up: node ' + v.node + ', openssl ' + v.openssl + ', ares ' + v.ares + ', zlib ' + v.zlib);
    }

    _say(level, msg) {
        try { const l = this.log; if (l && typeof l[level] === 'function') l[level](msg); } catch (e) { /* the log never stops us */ }
    }

    /** A line at most once per kind in 10 minutes. */
    _once(kind, level, msg) {
        try {
            const t = this.mono();
            const last = this._logged[kind];
            if (last !== undefined && t - last < LOG_EVERY_MS && t >= last) return;
            this._logged[kind] = t;
            this._say(level, msg);
        } catch (e) { /* never */ }
    }

    /** Trouble, as its code only (never a message that could carry an address, a header or the key). */
    _oops(kind, e) {
        this._once('x:' + kind, 'warn', 'rec up: ' + kind + ': ' + errCode(e));
    }

    _emit() {
        try {
            const v = this.view();
            const key = [v.state, v.host, v.url, v.paired, v.code, v.why, v.sent, v.total, v.http, v.lastAt].join('|');
            if (v.state !== this._loggedState) {
                if (QUIET_STATES.indexOf(v.state) < 0) {
                    this._once('state:' + v.state, 'info', 'rec up: ' + v.state + (v.http ? ' (http ' + v.http + ')' : '') + (v.why ? ' (' + v.why + ')' : ''));
                }
                this._loggedState = v.state;
            }
            if (key === this._lastKey) return;
            this._lastKey = key;
            this._changeFns.slice().forEach((fn) => { try { fn(v); } catch (e) { this._oops('onChange', e); } });
        } catch (e) { this._oops('emit', e); }
    }
}

Uploader.normalizeHost = normalizeHost;
Uploader.urlB64 = urlB64;
Uploader.classify = classify;
Uploader.certKind = certKind;
Uploader.checkIdentity = checkIdentity;
Uploader.retryAfterMs = retryAfterMs;
Uploader.leaseOf = leaseOf;
Uploader.hotspotOf = hotspotOf;
Uploader.STATES = STATES;
Uploader.LIMITS = {
    LEASE_MS, CLOCK_RETRY_MS, DNS_TIMEOUT_MS, DNS_CACHE_MS, CONNECT_MS, DEADLINE_MS, BACKOFF_MIN_MS, BACKOFF_MAX_MS,
    RETRY_AFTER_MAX_MS, LATER_MS, LATER_MAX_MS, FULL_MS, TLS_RETRY_MS, KEEP_MS, PAIR_PAGE_MS, PAIR_IDLE_MS, RATE, BURST,
    MAX_SEGMENT, LOG_UP_MS, PUBLIC_DNS
};

module.exports = Uploader;
