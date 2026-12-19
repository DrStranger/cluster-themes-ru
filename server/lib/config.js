'use strict';
/**
 * config.js - the receiver's settings from the environment (server/README.md, server/.env.example).
 *
 *   load(env, over?) -> a frozen config, or throws an Error with .code 'config' and a message for the owner.
 *
 * It refuses to start when a number or a choice is malformed, when RECV_TZ is not a time zone, and when RECV_UI_PASS
 * is set but shorter than 12 characters (a "$" eaten by Docker Compose cuts it: the message says how many it got).
 * Whether RECV_DATA is writable is checked by the store at start (store.js open()).
 *
 * The owner's password lives in RECV_DATA/auth/owner.json since Receiver 0.34.0 (lib/password.js). RECV_UI_USER and
 * RECV_UI_PASS are read only by password.js, once, on the first start without that file (the migration from the
 * Basic login of 0.33); they are never kept in the config. Without either, the receiver still starts and the car
 * keeps uploading; the login page then says to set the password on the server (passwd.js).
 *
 * `over` (tests only) overrides any field after the environment, e.g. small limits and a virtual clock, and the
 * login's test-only knobs: scrypt { N, r, p }, login { ... }, session { ... } (login.js, session.js) and
 * cookieInsecure (cookies without Secure, for a browser on plain http: server/web/dev/seed.cjs). None of them is an
 * environment variable.
 */
const F = require('./format');

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** The limits that are not environment variables (API.md "Limits"); tests may lower them through `over`. */
const LIMITS = {
    perCarInFlight: 4,          // uploads of one car at once
    perCarRate: 20,             // requests per second per car (token bucket) ...
    perCarBurst: 200,           // ... with this burst
    globalInFlight: 32,         // uploads at once, all cars
    failMax: 20,                // distinct wrong car keys per IP (kind bearer; the login page has its own: login.js) ...
    failWindowMs: 10 * 60000,   // ... within 10 min ...
    blockMs: 15 * 60000,        // ... then 429 for 15 min
    pairPerIp: 10,              // POST /api/v1/pair per IP per 10 min
    pairWindowMs: 10 * 60000,   // how long «Открыть сопряжение» keeps pairing open
    pairTtlMs: 10 * 60000,      // a code's life
    pendingMax: 30,             // pairings waiting at once (one per address: keys.js)
    variantsMax: 3,             // other versions of one segment kept
    logsKeep: 20,               // app logs kept per car
    unzipMax: 16 * MiB,         // a segment unpacked
    pairBodyMax: 4096,
    formBodyMax: 4096,
    healthEveryMs: 30000,       // how often /healthz's answer is refreshed
    statfsEveryMs: 10000,
    listPage: 50                // trips per page on /
};

function int(env, name, dflt, min, max) {
    const raw = env[name];
    if (raw === undefined || raw === '') return dflt;
    const s = String(raw).trim();
    if (!/^\d{1,16}$/.test(s)) throw cfgError(name + ' must be a whole number (got "' + s.slice(0, 20) + '")');
    const v = Number(s);
    if (v < min || v > max) throw cfgError(name + ' must be between ' + min + ' and ' + max);
    return v;
}

function choice(env, name, dflt, options) {
    const raw = env[name];
    if (raw === undefined || raw === '') return dflt;
    const s = String(raw).trim().toLowerCase();
    if (options.indexOf(s) < 0) throw cfgError(name + ' must be one of: ' + options.join(', '));
    return s;
}

function cfgError(msg) {
    const e = new Error(msg);
    e.code = 'config';
    return e;
}

function tzOk(tz) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0); return true; } catch (e) { return false; }
}

/**
 * RECV_TOKENS (tests and curl only; the car pairs instead): 'car:token,car:token'. The token is 32-128 characters of
 * [A-Za-z0-9_-]. Returned as [{car, token}]; the receiver keeps only their sha256 (keys.js).
 */
function tokens(env) {
    const raw = env.RECV_TOKENS;
    if (raw === undefined || String(raw).trim() === '') return [];
    return String(raw).split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
        const i = pair.indexOf(':');
        const car = i > 0 ? pair.slice(0, i) : '';
        const token = i > 0 ? pair.slice(i + 1) : '';
        if (!F.CAR_RE.test(car) || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
            throw cfgError('RECV_TOKENS: each entry is car:token, the car like "car-3f9a2c" and the token 32-128 characters of A-Z a-z 0-9 _ -');
        }
        return { car, token };
    });
}

function load(env, over) {
    const e = env || {};
    // RECV_UI_PASS / RECV_UI_USER: optional, the first start's migration only (password.js); checked here so a cut
    // password stops the start instead of becoming the page's password. The length it got: a "$" in .env is eaten by
    // Docker Compose (README), and a cut password shows here.
    const pass = e.RECV_UI_PASS === undefined ? '' : String(e.RECV_UI_PASS);
    if (pass && pass.length < 12) throw cfgError('RECV_UI_PASS, when set, must be 12 characters or more (it becomes the page\'s password on the first start); got ' + pass.length + ' characters');
    if (pass.length > 256) throw cfgError('RECV_UI_PASS is longer than 256 characters');
    const user = e.RECV_UI_USER === undefined || e.RECV_UI_USER === '' ? 'owner' : String(e.RECV_UI_USER);
    if (user.length > 64 || user.indexOf(':') >= 0) throw cfgError('RECV_UI_USER must be at most 64 characters, without ":"');
    const tz = e.RECV_TZ === undefined || String(e.RECV_TZ).trim() === '' ? 'UTC' : String(e.RECV_TZ).trim();
    if (!tzOk(tz)) throw cfgError('RECV_TZ: "' + tz.slice(0, 40) + '" is not a time zone (examples: UTC, Europe/Moscow)');
    const domain = e.RECV_DOMAIN === undefined ? '' : String(e.RECV_DOMAIN).trim().toLowerCase();
    if (domain && !/^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(domain)) throw cfgError('RECV_DOMAIN must be a plain host name, like rec.example.com');
    const cfg = {
        port: int(e, 'PORT', 8080, 0, 65535),
        host: e.RECV_HOST ? String(e.RECV_HOST) : '0.0.0.0',
        data: e.RECV_DATA ? String(e.RECV_DATA) : '/data',
        domain,
        tokens: tokens(e),
        pair: choice(e, 'RECV_PAIR', 'on', ['on', 'off']),
        tz,
        maxBytes: int(e, 'RECV_MAX_BYTES', 4 * GiB, MiB, Number.MAX_SAFE_INTEGER),
        minFree: int(e, 'RECV_MIN_FREE', GiB, 0, Number.MAX_SAFE_INTEGER),
        onFull: choice(e, 'RECV_ON_FULL', 'refuse', ['refuse', 'prune']),
        trustProxy: choice(e, 'RECV_TRUST_PROXY', '0', ['0', '1']) === '1',
        maxBody: int(e, 'RECV_MAX_BODY', MiB, 1024, 16 * MiB),
        now: Date.now,
        hooks: null,           // tests only: { beforeRoute(req), afterTmpWrite(file) }
        scrypt: null,          // tests only: { N, r, p } of new hashes (password.js; default N=2^15, r=8, p=3)
        login: null,           // tests only: login.js LOGIN numbers (limiter, queue)
        session: null,         // tests only: session.js LIFE numbers (30 days idle, 90 days at most, ...)
        cookieInsecure: false  // tests only: cookies cc_sid / cc_pre without Secure (a browser on plain http)
    };
    Object.keys(LIMITS).forEach((k) => { cfg[k] = LIMITS[k]; });
    if (over && typeof over === 'object') Object.keys(over).forEach((k) => { cfg[k] = over[k]; });
    return Object.freeze(cfg);
}

/** The config as the start-up log line shows it: no password, no token. */
function describe(cfg) {
    return {
        port: cfg.port, data: cfg.data, tz: cfg.tz, pair: cfg.pair, proxy: cfg.trustProxy, tokens: cfg.tokens.length,
        maxBytes: cfg.maxBytes, minFree: cfg.minFree, onFull: cfg.onFull, maxBody: cfg.maxBody, host: cfg.domain || null
    };
}

module.exports = { load, describe, LIMITS, cfgError, int, choice, tzOk };
