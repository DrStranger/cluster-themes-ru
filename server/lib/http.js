'use strict';
/**
 * http.js - the receiver's HTTP helpers: JSON answers with the car's retry hint (API.md "Errors"), the security headers
 * of every answer, capped body reads, draining a body before an early answer, the client's address, the same-origin
 * check of the web page's POSTs, Set-Cookie values appended (appendCookie), the session's CSRF token put into every
 * form of an old page (formToken: one choke point, sendHtml).
 */
const net = require('net');

/**
 * On every answer (API.md "Web UI"). Referrer-Policy is same-origin, not no-referrer: see sameOrigin() below. HSTS: a
 * browser that saw the page once over HTTPS never asks it over http again (a hostile Wi-Fi cannot strip it and show a
 * login page of its own); browsers ignore it over plain http (local tests, the car). Not includeSubDomains: the
 * owner's other names may be http.
 */
const SECURITY = Object.freeze({
    'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'strict-transport-security': 'max-age=31536000',
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cache-control': 'private, no-store'
});

function headers(extra) {
    return Object.assign({}, SECURITY, extra || {});
}

/** A JSON answer. Never throws; a second answer to the same request is dropped. */
function sendJson(res, status, obj, extra) {
    try {
        if (res.headersSent || res.writableEnded) return;
        const body = JSON.stringify(obj);
        res.writeHead(status, headers(Object.assign({
            'content-type': 'application/json; charset=utf-8',
            'content-length': Buffer.byteLength(body)
        }, extra || {})));
        res.end(body);
    } catch (e) { try { res.destroy(); } catch (e2) { /* gone */ } }
}

/**
 * The API's error answer: {"ok":false,"error":code,"retry":"never|later|backoff"} plus Retry-After (seconds) for later
 * and backoff (API.md). extra: more JSON fields (detail, line).
 */
function apiError(res, status, code, retry, retryAfter, extra, hdrs) {
    const body = Object.assign({ ok: false, error: code, retry }, extra || {});
    const h = Object.assign({}, hdrs || {});
    if (retry !== 'never' && retryAfter > 0) h['retry-after'] = String(Math.ceil(retryAfter));
    sendJson(res, status, body, h);
}

const FORM_HOOK = Symbol('formToken');

/**
 * formToken(res, fn): every HTML page this answer sends through sendHtml goes through fn first (receiver.js, after the
 * session gate: login.js injectToken, the session's CSRF token as the first child of every <form method="post">).
 * Answers before the gate (the login page, refusals) never get one.
 */
function formToken(res, fn) {
    res[FORM_HOOK] = typeof fn === 'function' ? fn : null;
}

/**
 * Adds one Set-Cookie value to the answer, keeping those already set (a rotated session id and the cc_view choice on
 * the same answer: setHeader would drop the first). Never throws.
 */
function appendCookie(res, value) {
    try {
        if (res.headersSent || typeof value !== 'string' || !value) return;
        const prev = res.getHeader('set-cookie');
        const list = prev === undefined ? [] : Array.isArray(prev) ? prev.slice() : [String(prev)];
        list.push(value);
        res.setHeader('set-cookie', list);
    } catch (e) { /* gone */ }
}

/** An HTML answer. An old page's forms get the session's token (formToken above). */
function sendHtml(res, status, html, extra) {
    try {
        if (res.headersSent || res.writableEnded) return;
        if (typeof res[FORM_HOOK] === 'function') html = res[FORM_HOOK](html);
        res.writeHead(status, headers(Object.assign({
            'content-type': 'text/html; charset=utf-8',
            'content-length': Buffer.byteLength(html)
        }, extra || {})));
        res.end(html);
    } catch (e) { try { res.destroy(); } catch (e2) { /* gone */ } }
}

/** 303 to a page of this site (after a POST). */
function redirect(res, where) {
    try {
        if (res.headersSent || res.writableEnded) return;
        res.writeHead(303, headers({ location: where, 'content-length': 0 }));
        res.end();
    } catch (e) { /* gone */ }
}

/**
 * Reads a body of at most cap bytes. onChunk(buf) sees each piece (the sha256 is taken on the way).
 *   -> Promise of { buf } | { over: true } (more than cap; reading stopped) | { aborted: true } (cut off on the way).
 * Never rejects.
 */
function readBody(req, cap, onChunk) {
    return new Promise((resolve) => {
        let done = false, n = 0;
        const parts = [];
        const finish = (r) => { if (!done) { done = true; resolve(r); } };
        req.on('data', (d) => {
            if (done) return;
            n += d.length;
            if (n > cap) { finish({ over: true }); try { req.pause(); } catch (e) { /* gone */ } return; }
            try { if (onChunk) onChunk(d); } catch (e) { finish({ aborted: true }); return; }
            parts.push(d);
        });
        req.on('end', () => finish({ buf: Buffer.concat(parts, n) }));
        req.on('error', () => finish({ aborted: true }));
        req.on('close', () => { if (!req.complete) finish({ aborted: true }); });
    });
}

/**
 * Reads and drops a body of at most cap bytes, so the client sees the answer that follows instead of a reset
 * connection (a Node 8 client still writing its body would get ECONNRESET). -> Promise of 'ok' | 'over' | 'aborted'.
 */
function drain(req, cap) {
    if (req.complete) return Promise.resolve('ok');
    return readBody(req, cap, null).then((r) => (r.buf ? 'ok' : r.over ? 'over' : 'aborted'));
}

/** An answer that also closes the connection, then drops the socket once it is sent (a body over the cap). */
function closeAfter(req, res) {
    res.on('finish', () => { try { req.socket.destroy(); } catch (e) { /* gone */ } });
    return { connection: 'close' };
}

function isPrivate(ip) {
    if (typeof ip !== 'string') return false;
    let a = ip;
    if (a.indexOf('::ffff:') === 0 && net.isIPv4(a.slice(7))) a = a.slice(7);
    if (net.isIPv4(a)) {
        const p = a.split('.').map(Number);
        return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
            (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
    }
    if (net.isIPv6(a)) {
        const l = a.toLowerCase();
        return l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l);
    }
    return false;
}

/**
 * The client's address. With RECV_TRUST_PROXY=1 and a private peer (Caddy, nginx on the same host), the RIGHTMOST
 * entry of X-Forwarded-For: the one our own proxy added. A client can put anything in front of it, so the leftmost
 * entry would let anyone dodge the failure limiter.
 */
function clientIp(req, trustProxy) {
    const peer = (req.socket && req.socket.remoteAddress) || '';
    const clean = (a) => (a.indexOf('::ffff:') === 0 && net.isIPv4(a.slice(7)) ? a.slice(7) : a);
    if (trustProxy && isPrivate(peer)) {
        const xff = req.headers['x-forwarded-for'];
        const s = Array.isArray(xff) ? xff[xff.length - 1] : xff;
        if (typeof s === 'string' && s.trim()) {
            const parts = s.split(',');
            const last = parts[parts.length - 1].trim();
            if (net.isIP(last)) return clean(last);
        }
    }
    return clean(peer);
}

/**
 * A POST of the web page came from the page itself (CSRF guard), by Sec-Fetch-Site and Origin:
 *  - Sec-Fetch-Site, when sent, must be same-origin;
 *  - Origin, when sent and not "null", must name this host (the Host header, or RECV_DOMAIN), http or https;
 *  - at least one of the two must have said yes.
 * Origin "null" happens for a same-site form when the page's Referrer-Policy is no-referrer (Fetch standard,
 * "append a request Origin header"), which is why the pages say same-origin instead.
 */
function sameOrigin(req, domain) {
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    let yes = false;
    if (site !== undefined) {
        if (site !== 'same-origin') return false;
        yes = true;
    }
    if (origin !== undefined && origin !== 'null') {
        const m = /^https?:\/\/([^/?#\s]+)$/i.exec(String(origin));
        if (!m) return false;
        const o = m[1].toLowerCase();
        const host = String(req.headers.host || '').toLowerCase();
        const okHost = (o === host) || (domain && (o === domain || o === domain + ':443'));
        if (!okHost) return false;
        yes = true;
    }
    return yes;
}

module.exports = { SECURITY, headers, sendJson, apiError, sendHtml, redirect, readBody, drain, closeAfter, isPrivate, clientIp, sameOrigin, formToken, appendCookie };
