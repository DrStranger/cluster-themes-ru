'use strict';
/**
 * bot.js - the Telegram Bot API client of the bridge (server/tg/main.js): POST JSON to <base>/bot<token>/<method>,
 * over the core https module only (http only for a test server on 127.0.0.1, when the caller allows it).
 *
 *   const B = require('./bot');
 *   const bot = B.make({ token, base: 'https://api.telegram.org', ua: 'catrec-tg/0.31.0' });
 *   const r = await bot.call('getMe', {}, 30000);
 *   // -> { ok, status (HTTP, 0 for a network error), json, retryAfter (s | null), net (an error code | null), ms }
 *   bot.close();                       // drops the requests in progress
 *
 * Never rejects and never throws. The token is in the request path only: it is not in any result, error or log line
 * (a network error gives its code, never its message: Node's messages can carry the address).
 */
const http = require('http');
const https = require('https');

const MAX_BODY = 4 * 1024 * 1024;

/** The base must be https, or http://127.0.0.1:<port> when allowLocal. -> URL or null. */
function baseUrl(base, allowLocal) {
    let u;
    try { u = new URL(base); } catch (e) { return null; }
    if (u.protocol === 'https:') return u;
    if (allowLocal && u.protocol === 'http:' && u.hostname === '127.0.0.1') return u;
    return null;
}

function make(o) {
    const token = String(o.token || '');
    const u = baseUrl(o.base, !!o.allowLocal);
    const mod = u && u.protocol === 'http:' ? http : https;
    const ua = o.ua || 'catrec-tg';
    const inflight = new Set();
    let closed = false;

    function call(method, params, timeoutMs) {
        const t0 = Date.now();
        return new Promise((resolve) => {
            let done = false, deadline = null, req = null;
            const finish = (r) => {
                if (done) return;
                done = true;
                clearTimeout(deadline);
                resolve(Object.assign({ ok: false, status: 0, json: null, retryAfter: null, net: null, ms: Date.now() - t0 }, r));
            };
            if (closed || !u) { finish({ net: closed ? 'closed' : 'bad_base' }); return; }
            const body = Buffer.from(JSON.stringify(params || {}));
            const ms = timeoutMs > 0 ? timeoutMs : 30000;
            deadline = setTimeout(() => { try { if (req) req.destroy(); } catch (e) { /* gone */ } finish({ net: 'ETIMEDOUT' }); }, ms + 1000);
            try {
                req = mod.request({
                    protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, method: 'POST',
                    path: (u.pathname.replace(/\/$/, '')) + '/bot' + token + '/' + method,
                    headers: { 'content-type': 'application/json', 'content-length': body.length, 'user-agent': ua, accept: 'application/json' },
                    timeout: ms
                }, (res) => {
                    const parts = [];
                    let n = 0;
                    res.on('data', (d) => {
                        n += d.length;
                        if (n > MAX_BODY) { try { req.destroy(); } catch (e) { /* gone */ } finish({ status: res.statusCode, net: 'too_big' }); return; }
                        parts.push(d);
                    });
                    res.on('end', () => {
                        let json = null;
                        try { json = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { json = null; }
                        const ra = json && json.parameters && typeof json.parameters.retry_after === 'number' ? json.parameters.retry_after : null;
                        finish({ ok: res.statusCode === 200 && !!(json && json.ok === true), status: res.statusCode, json, retryAfter: ra });
                    });
                    res.on('error', (e) => finish({ status: res.statusCode, net: (e && e.code) || 'error' }));
                });
                inflight.add(req);
                req.on('close', () => inflight.delete(req));
                req.on('timeout', () => { try { req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); } catch (e) { /* gone */ } });
                req.on('error', (e) => finish({ net: (e && e.code) || 'error' }));
                req.end(body);
            } catch (e) {
                finish({ net: (e && e.code) || 'error' });
            }
        });
    }

    function close() {
        closed = true;
        inflight.forEach((r) => { try { r.destroy(); } catch (e) { /* gone */ } });
        inflight.clear();
    }

    return { call, close, usable: !!u };
}

module.exports = { make, baseUrl, MAX_BODY };
