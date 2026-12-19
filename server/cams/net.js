'use strict';
/**
 * net.js - the camera builder's only way out to the network (server/CAMS.md "Network"):
 *  - https from core only (http://127.0.0.1 only when the tests allow it), at most 3 redirects and only to https;
 *  - strictly one request at a time, at least 10 s after the previous one ended, at least 60 s between two requests to
 *    the same host;
 *  - gzip accepted, the answer capped after unpacking (Overpass 24 MiB, the rest 16 MiB: the builder's heap is 384 MB and
 *    a parsed answer takes several times its bytes, review S-1 of 17.12.2026), time-outs (connect 20 s: DNS, TCP and
 *    TLS only, never the wait for the answer's headers; the whole answer 330 s for Overpass, 90 s for the rest);
 *  - User-Agent catrec-cams/<version>, nothing about the owner in any request;
 *  - abort(): the request on the wire is cut and the queued ones refused (the builder stops within docker's 15 s).
 * Errors reject with .code: 'bad_url', 'bad_scheme', 'redirects', 'too_big', 'timeout', 'connect_timeout', 'closing', an
 * HTTP status is not an error (the caller decides), a socket error keeps its own code (ECONNRESET, ENOTFOUND...).
 */
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const v8 = require('v8');

const MiB = 1048576;
const CAP_OVERPASS = 24 * MiB;
const CAP_OTHER = 16 * MiB;
const GAP_ANY_MS = 10000;
const GAP_HOST_MS = 60000;

function make(o) {
    const now = o.now;
    const sleep = o.sleep;
    const ua = 'catrec-cams/' + o.version;
    const allowLocal = !!o.allowHttpLocal;
    const T = Object.assign({ connect: 20000, overpass: 330000, other: 90000 }, o.timeouts || {});
    const CAP = Object.assign({ overpass: CAP_OVERPASS, other: CAP_OTHER }, o.caps || {});
    let chain = Promise.resolve();
    let lastEnd = -Infinity;
    let aborted = false;
    const lastHost = new Map();
    const live = new Set();          // the fail() of the exchange on the wire
    const stats = { requests: 0, inFlight: 0, maxInFlight: 0 };

    function checkUrl(u) {
        let url;
        try { url = new URL(u); } catch (e) { throw Object.assign(new Error('bad url'), { code: 'bad_url' }); }
        if (url.protocol === 'https:') return url;
        if (url.protocol === 'http:' && allowLocal && url.hostname === '127.0.0.1') return url;
        throw Object.assign(new Error('only https'), { code: 'bad_scheme' });
    }

    /** One HTTP exchange, no redirects. -> { status, headers, buf } */
    function once(url, opts) {
        return new Promise((resolve, reject) => {
            const lib = url.protocol === 'https:' ? https : http;
            const body = opts.body ? Buffer.from(opts.body) : null;
            const headers = Object.assign({ 'user-agent': ua, 'accept-encoding': 'gzip', accept: opts.accept || '*/*' }, opts.headers || {});
            if (body) headers['content-length'] = String(body.length);
            let done = false, total = null, conn = null;
            const fail = (code) => { if (!done) { done = true; live.delete(fail); clearTimeout(total); clearTimeout(conn); try { req.destroy(); } catch (e) { /* gone */ } reject(Object.assign(new Error(code), { code })); } };
            live.add(fail);
            const req = lib.request(url, { method: opts.method || 'GET', headers, agent: false }, (res) => {
                clearTimeout(conn);
                let stream = res;
                const enc = String(res.headers['content-encoding'] || '').toLowerCase();
                if (enc === 'gzip' || enc === 'x-gzip') { stream = zlib.createGunzip(); res.pipe(stream); res.on('error', () => fail('ECONNRESET')); }
                const parts = [];
                let n = 0;
                stream.on('data', (d) => {
                    if (done) return;
                    n += d.length;
                    if (n > opts.maxBytes) { fail('too_big'); return; }
                    parts.push(d);
                });
                stream.on('end', () => {
                    if (done) return;
                    done = true;
                    live.delete(fail);
                    clearTimeout(total);
                    const buf = Buffer.concat(parts, n);
                    parts.length = 0;                       // the chunks go now, not when the answer is parsed (heap)
                    resolve({ status: res.statusCode, headers: res.headers, buf });
                });
                stream.on('error', (e) => fail(enc ? 'bad_gzip' : (e && e.code) || 'ECONNRESET'));
                res.on('aborted', () => fail('ECONNRESET'));
            });
            // the connect time-out ends with the connection (TCP, and TLS for https), not with the answer's headers:
            // Overpass sends its headers only when the query is done, often after a minute (probe of 18.12.2026)
            conn = setTimeout(() => fail('connect_timeout'), T.connect);
            total = setTimeout(() => fail('timeout'), opts.timeoutMs);
            req.on('socket', (so) => { so.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => clearTimeout(conn)); });
            req.on('error', (e) => fail((e && e.code) || 'ECONNRESET'));
            if (body) req.end(body); else req.end();
        });
    }

    /**
     * request(url, { method, body, headers, accept, maxBytes, kind: 'overpass' | 'other' }) -> { status, headers, buf, url, ms
     * (the exchange, after the gaps between requests) }
     */
    function request(u, opts) {
        const op = opts || {};
        const run = async () => {
            let url = checkUrl(u);
            const wait = () => Math.max(lastEnd + GAP_ANY_MS - now(), (lastHost.get(url.host) || -Infinity) + GAP_HOST_MS - now(), 0);
            for (let w = wait(); w > 0 && !aborted; w = wait()) await sleep(w);
            if (aborted) throw Object.assign(new Error('closing'), { code: 'closing' });
            const o2 = { method: op.method, body: op.body, headers: op.headers, accept: op.accept, maxBytes: op.maxBytes || (op.kind === 'overpass' ? CAP.overpass : CAP.other),
                timeoutMs: op.kind === 'overpass' ? T.overpass : T.other };
            stats.requests++;
            stats.inFlight++;
            stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
            try {
                for (let hop = 0; ; hop++) {
                    if (aborted) throw Object.assign(new Error('closing'), { code: 'closing' });
                    let r;
                    const sent = now();
                    try { r = await once(url, o2); } finally { lastEnd = now(); lastHost.set(url.host, now()); }
                    r.ms = now() - sent;
                    if (r.status >= 300 && r.status < 400 && r.headers.location) {
                        if (hop >= 3) throw Object.assign(new Error('redirects'), { code: 'redirects' });
                        let next;
                        try { next = new URL(String(r.headers.location), url); } catch (e) { throw Object.assign(new Error('bad url'), { code: 'bad_url' }); }
                        url = checkUrl(next.href);
                        if (r.status === 303) { o2.method = 'GET'; o2.body = null; }
                        continue;
                    }
                    return Object.assign(r, { url: url.href });
                }
            } finally {
                stats.inFlight--;
            }
        };
        const p = chain.then(run, run);
        chain = p.then(() => {}, () => {});
        return p;
    }

    /** Cuts the exchange on the wire and refuses every request after it (the builder is stopping). */
    function abort() {
        aborted = true;
        Array.from(live).forEach((f) => f('closing'));
    }

    return { request, abort, stats, ua, checkUrl, CAP };
}

/**
 * What JSON.parse of buf may take on the heap, on the high side (review S-1/S-2 of 17.12.2026): the text twice, about
 * 64 B per object or array and 16 B per further value. Real answers come out at 2.5-4 times their bytes (Overpass
 * 3.7-3.9, NVDB 2.6, Väylä 2.6); dense junk like [{},{},...] at up to 29 times, which a byte cap alone lets through.
 */
function parseCost(buf) {
    let objs = 0, vals = 0;
    for (let i = 0; i < buf.length; i++) {
        const c = buf[i];
        if (c === 0x7b || c === 0x5b) objs++;
        else if (c === 0x2c) vals++;
    }
    return buf.length * 2 + objs * 64 + vals * 16;
}

/** How much parsing one job may take: 60 % of this process's heap limit (384 MB in the container -> about 240 MB). */
function parseBudget() {
    return Math.floor(v8.getHeapStatistics().heap_size_limit * 0.6);
}

/** The host of a URL, for the log ('' when not a URL). */
function host(u) {
    try { return new URL(u).host; } catch (e) { return ''; }
}

module.exports = { make, host, parseCost, parseBudget, GAP_ANY_MS, GAP_HOST_MS, CAP_OVERPASS, CAP_OTHER };
