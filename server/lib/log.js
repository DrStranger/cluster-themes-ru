'use strict';
/**
 * log.js - the receiver's log: one JSON line per event on stdout ({"t","lvl","ev",...}), read with
 * `docker compose logs receiver`.
 *
 * Privacy: callers pass only the fields below, never a whole object from a request. A field whose name is not in
 * FIELDS is dropped, and a string field is cut to 120 characters. So no key, Authorization header, request body,
 * coordinate, pairing code, Cookie header, session id or CSRF token ever reaches the log: the names that could carry
 * one are simply not in the list, and NEVER keeps a module from adding them.
 */

const FIELDS = new Set([
    'car', 'trip', 'seq', 'bytes', 'rows', 'result', 'status', 'code', 'retry', 'ms', 'ip', 'kind', 'app', 'n', 'why',
    'detail', 'port', 'host', 'data', 'tz', 'pair', 'proxy', 'tokens', 'maxBytes', 'minFree', 'onFull', 'maxBody',
    'used', 'free', 'pct', 'route', 'msg', 'version', 'node', 'trips', 'segs', 'keys', 'fp', 'name', 'until', 'warnings',
    'rebuilt', 'removed', 'reason', 'mods'
]);
/** Names a module may never allow: they could carry a key, a code, a chat or a position (allow() below). */
const NEVER = new Set(['key', 'token', 'code', 'chat', 'chat_id', 'pass', 'password', 'auth', 'authorization', 'lat', 'lon', 'latitude', 'longitude',
    'pos', 'position', 'coords', 'text', 'body', 'url', 'query', 'header', 'headers', 'secret',
    // the login page (0.34.0): a session id, its cookie or its CSRF token is a key to the page
    'cookie', 'cookies', 'sid', 'session', 'csrf', 'next']);
const FREE = new Set(['msg', 'detail', 'reason']);   // free text: cleaned (below)
const LEVELS = { info: 1, warn: 2, error: 3 };

/**
 * A last guard for the free-text fields (an error's message): a number with 3 or more decimals (a coordinate) becomes '#', a run
 * of 20 or more key-like characters (a key, a hash) becomes '*'.
 */
function clean(s) {
    return s.replace(/-?\d+\.\d{3,}/g, '#').replace(/[A-Za-z0-9_+/=-]{20,}/g, '*');
}

/** make(sink?) -> { info(ev, fields), warn(ev, fields), error(ev, fields) }. sink(line) defaults to stdout. */
function make(sink) {
    const out = typeof sink === 'function' ? sink : (line) => { try { process.stdout.write(line); } catch (e) { /* stdout gone */ } };
    function write(lvl, ev, fields) {
        try {
            const o = { t: new Date().toISOString(), lvl, ev: String(ev).slice(0, 40) };
            if (fields && typeof fields === 'object') {
                Object.keys(fields).forEach((k) => {
                    if (!FIELDS.has(k)) return;
                    const v = fields[k];
                    if (typeof v === 'number' || typeof v === 'boolean' || v === null) o[k] = v;
                    else if (typeof v === 'string') {
                        const c = v.length > 120 ? v.slice(0, 120) : v;
                        o[k] = FREE.has(k) ? clean(c) : c;
                    }
                });
            }
            out(JSON.stringify(o) + '\n');
        } catch (e) { /* never throws */ }
    }
    return {
        info: (ev, f) => write('info', ev, f),
        warn: (ev, f) => write('warn', ev, f),
        error: (ev, f) => write('error', ev, f),
        LEVELS
    };
}

/**
 * allow(names): a module (lib/cams_web.js, lib/report_web.js, cams/, tg/) adds its own field names to FIELDS once at
 * load. Only plain names ([a-z][a-z0-9_]{0,23}) and never one of NEVER; -> the names refused (a test asserts []).
 */
function allow(names) {
    const refused = [];
    (Array.isArray(names) ? names : []).forEach((n) => {
        if (typeof n === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(n) && !NEVER.has(n)) FIELDS.add(n);
        else refused.push(String(n));
    });
    return refused;
}

module.exports = { make, FIELDS, allow, NEVER };
