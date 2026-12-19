'use strict';
/**
 * receiver.js - the trip recorder's receiver (Cat Clusters 0.29.0 «Самописец»): takes the car's segments over HTTPS
 * (behind Caddy or another proxy), keeps them on disk, and shows the trips to the owner on a Russian web page.
 * Node 24 in Docker (server/Dockerfile), only core modules; the segment format is shared/rec_format.js, the file the
 * car runs. The API is server/API.md; setup is server/README.md.
 *
 *   node server/receiver.js                   settings from the environment (server/.env.example)
 *   const R = require('./server/receiver');   tests: const srv = await R.start({ env, over, sink }); ... await srv.close();
 *
 * Never crashes on a request: any throw in a route answers 500 and the server goes on. SIGTERM: no new connections,
 * the requests in progress get up to 10 s, then it exits.
 *
 * The owner's pages are behind the login page since 0.34.0 (lib/login.js, lib/session.js, lib/password.js; the
 * password set with lib/passwd.js on the server). The order of a request (route() below):
 *   1. shutting down -> 503        2. /healthz (public)        3. /api/* (the car: Bearer or pairing; never a cookie)
 *   4. /robots.txt (public)        5. /login, /logout (login.js answers; /logout checks its own session and token)
 *   6. the built files the login page needs (ui_web.js publicFile: /ui/assets/*, /ui/favicon.svg)
 *   7. the session gate: without a live session login.js unauth() answers (303 /login?next=, 401 JSON for /ui/api/*,
 *      the one-hop page for a cross-site link, 401 for a POST: a file POST at once with Connection: close)
 *   8. the session's CSRF token: into every form of an old page (http.js formToken), required on every POST (the
 *      x-csrf-token header or the form's _csrf; a file POST's first part, asked before its first byte)
 *   9. the pages, files, JSON and POSTs as before.
 * A new login is noted in Telegram through the bridge's queue (tgNote: a device label and the time, never an address).
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const Config = require('./lib/config');
const Log = require('./lib/log');
const H = require('./lib/http');
const A = require('./lib/auth');
const F = require('./lib/format');
const { Store } = require('./lib/store');
const { Keys } = require('./lib/keys');
const { Limits } = require('./lib/limits');
const Ingest = require('./lib/ingest');
const Pages = require('./lib/pages');
const L = require('./lib/login');
const T = require('./lib/trips');
const { RepStore } = require('./lib/report_store');

const VERSION = '0.34.0';
const TRIP_PATH = /^\/t\/([a-z0-9][a-z0-9-]{0,31})\/([A-Za-z0-9][A-Za-z0-9-]{5,63})(\.csv|\.gpx)?$/;
const LOG_PATH = /^\/cars\/([a-z0-9][a-z0-9-]{0,31})\/logs\/([A-Za-z0-9._-]{1,100})$/;
const API = {
    '/api/v1/segments': 'POST',
    '/api/v1/logs': 'POST',
    '/api/v1/pair': 'POST',
    '/api/v1/ping': 'GET'
};
const ACTIONS = new Set(['open', 'close', 'approve', 'reject', 'revoke']);

/**
 * The receiver's modules (server/CONTRACT, base B1): the camera base (lib/cams_web.js), RaceBox files lined up with
 * the trips (lib/racebox_web.js, server/RACEBOX.md), the trip reports with Telegram (lib/report_web.js), and the new
 * web page under /ui/ (lib/ui_web.js, server/web). Each file, when it is there, exports make(ctx) -> (a Promise of) a spec:
 *   name        'cams' | 'racebox' | 'reports' | 'ui'
 *   api         { '/api/v1/...': { GET | POST: (req, res, ip) => Promise } }   the car's routes (Bearer: ctx.api.authCar)
 *   page(p)     -> handler(req, res, url) | null                               GET pages behind the owner's login
 *   actions     { prefix: '/x/', names: ['a', ...], run(req, res, name, form) } POSTs of its pages: same-origin and
 *                                                                              CSRF checked (the form's _csrf taken
 *                                                                              out), form-encoded, at most formBodyMax
 *   uploads     { prefix: '/x/', names: ['a', ...], max, run(req, res, name, o) } POSTs of a file (multipart/form-data):
 *                                                                              same-origin checked, the module reads
 *                                                                              the body itself, at most max bytes, and
 *                                                                              hands o.beforeFile to racebox_upload
 *                                                                              (the CSRF token of the first part)
 *   nav         [{ href, label }]                                              links in the page header
 *   tripBox(car, trip, view) -> Promise of HTML for the trip page ('' for none; a throw is logged, the page still shows)
 *   data        { trip, records, tg }: the same as data for the new page (reports only; lib/ui_web.js reads it)
 *   start(), close() -> Promise                                                after listening / before stopping
 * A file that is not there is skipped (a worktree that builds one of them); one that is there and throws stops the start.
 */
const MODULE_FILES = ['lib/cams_web.js', 'lib/racebox_web.js', 'lib/report_web.js', 'lib/ui_web.js'];

async function loadModules(ctx) {
    for (const f of MODULE_FILES) {
        const file = path.join(__dirname, f);
        if (!fs.existsSync(file)) continue;
        const m = await require(file).make(ctx);
        ctx.mods.push(m);
        (m.nav || []).forEach((n) => ctx.nav.push(n));
    }
    const api = {};
    ctx.mods.forEach((m) => Object.keys(m.api || {}).forEach((p) => {
        if (API[p] || api[p]) throw Object.assign(new Error('module ' + m.name + ': the route ' + p + ' is taken'), { code: 'config' });
        api[p] = m.api[p];
    }));
    return api;
}

function listen(server, port, host) {
    return new Promise((resolve, reject) => {
        const onErr = (e) => reject(e);
        server.once('error', onErr);
        server.listen(port, host, () => { server.removeListener('error', onErr); resolve(); });
    });
}

/**
 * start({ env, over, sink }) -> Promise of { server, port, cfg, store, keys, log, close() }. Rejects with .code 'config'
 * when the settings are wrong or RECV_DATA cannot be written.
 */
async function start(opts) {
    const o = opts || {};
    const log = Log.make(o.sink);
    const cfg = Config.load(o.env || process.env, o.over);
    const store = new Store(cfg, log);
    const opened = await store.open();
    const keys = await new Keys(cfg, store, log).load();
    const limiter = new A.Limiter(cfg);
    const limits = new Limits(cfg);
    const env = o.env || process.env;
    const ctx = { cfg, log, store, keys, limiter, limits, env, mods: [], nav: [], version: VERSION };
    const api = Ingest.make(ctx);
    const ui = Pages.make(ctx);
    ctx.api = api;
    ctx.ui = ui;
    const tgNote = noteMaker(cfg, log);
    const auth = L.make({ cfg, log, env, notify: tgNote });
    // the car's side never waits for the page's: the receiver starts, and while data/auth cannot be used (a folder root
    // owns after a restore) login.js logs auth_open, the login page says so and every login fails; it opens data/auth
    // again by itself (the requests, every 2 s at most, and the minute's tick), so a chown needs no restart
    try { await auth.open(); } catch (e) {
        log.error('auth_open', { reason: String(e && (e.code || e.message) || e) });
    }
    const bySession = new WeakMap();        // req -> the live session the gate let through
    ctx.auth = auth;
    ctx.sessionOf = (req) => bySession.get(req) || null;
    ctx.ownerName = () => (auth.owner && auth.owner.state === 'ok' && auth.owner.rec ? auth.owner.rec.user : null);
    const modApi = await loadModules(ctx);
    let inFlight = 0, closing = false, privateNoted = false;

    function internal(req, res, e) {
        log.error('internal', { route: String(req.method) + ' ' + String(req.url || '').split('?')[0].slice(0, 100), msg: String(e && (e.code || e.message) || e) });
        try {
            if (res.headersSent) { res.destroy(); return; }
            if (String(req.url || '').indexOf('/api/') === 0) H.apiError(res, 500, 'internal', 'backoff', 30);
            else H.sendHtml(res, 500, ui.page('Ошибка', '<h1>Ошибка на сервере</h1><p>Попробуйте ещё раз чуть позже.</p>', '', { bare: !bySession.has(req) }));
        } catch (e2) { try { res.destroy(); } catch (e3) { /* gone */ } }
    }

    /** A 303 with headers of its own (login.js: x-robots-tag, Clear-Site-Data on /logout). */
    function seeOther(res, where, extra) {
        try {
            if (res.headersSent || res.writableEnded) return;
            res.writeHead(303, H.headers(Object.assign({ location: where, 'content-length': 0 }, extra || {})));
            res.end();
        } catch (e) { /* gone */ }
    }

    /** The login form: the site's look when it is built (dist/login.html, its own CSP: no script), else the plain one. */
    function loginPage(req, res, a, extra) {
        const tpl = ctx.uiLogin ? ctx.uiLogin(req) : null;
        if (tpl) return H.sendHtml(res, a.status, L.fillTemplate(tpl, a.view), Object.assign({ 'content-security-policy': ctx.uiLoginCsp }, extra));
        return H.sendHtml(res, a.status, ui.page('Вход', L.formHtml(a.view), '', { bare: true }), extra);
    }

    /**
     * Sends one of login.js's answers (it never writes to a response itself): its cookies appended, its headers; close:
     * Connection: close without reading the body; drain: the body read away first (at most formBodyMax).
     */
    async function answer(req, res, a) {
        (a.cookies || []).forEach((c) => H.appendCookie(res, c));
        const extra = Object.assign({}, a.headers || {});
        if (a.close) Object.assign(extra, H.closeAfter(req, res));
        else if (a.drain && req.method !== 'GET' && req.method !== 'HEAD') {
            if ((await H.drain(req, cfg.formBodyMax)) !== 'ok') Object.assign(extra, H.closeAfter(req, res));
        }
        if (a.location) return seeOther(res, a.location, extra);
        if (a.json) return H.sendJson(res, a.status, a.json, extra);
        if (a.page === 'bounce') return H.sendHtml(res, a.status, a.html, extra);
        if (a.page === 'login') return loginPage(req, res, a, extra);
        const toLogin = /^\/login(\?|$)/.test(String(a.link || ''));
        const html = '<h1>' + (a.msg === 'gone' ? 'Нужен вход' : 'Запрос отклонён') + '</h1><p>' + Pages.esc(L.msgText({ msg: a.msg })) + '</p>' +
            '<p><a href="' + Pages.esc(a.link || '/') + '">' + (toLogin ? 'Войти' : 'Назад') + '</a></p>';
        return H.sendHtml(res, a.status, ui.page(a.msg === 'gone' ? 'Вход' : 'Отклонено', html, '', { bare: true }), extra);
    }

    /** /login: GET and HEAD the form (303 to next with a live session), POST the login. */
    async function loginRoute(req, res, url, ip) {
        const m = req.method;
        if (m === 'GET' || m === 'HEAD') return answer(req, res, await auth.getLogin({ cookie: req.headers.cookie, query: url.searchParams }));
        if (m !== 'POST') {
            await H.drain(req, cfg.formBodyMax);
            return H.sendHtml(res, 405, ui.page('Нельзя', '<h1>Так нельзя</h1>', '', { bare: true }), { allow: 'GET, POST' });
        }
        const b = await H.readBody(req, auth.limits.bodyMax, null);
        if (b.aborted) return;
        // our own proxy names a private address as the client: on a VPS that is Docker's docker-proxy taking IPv6
        // visitors (an AAAA record, Docker without IPv6), all of them one address to the login limiter (README «Пароль»)
        if (cfg.trustProxy && !privateNoted && req.headers['x-forwarded-for'] && H.isPrivate(ip) && !/^127\.|^::1$/.test(ip)) {
            privateNoted = true;
            log.warn('login_ip_private', { ip, msg: 'the proxy names a private address as the client: see README, Пароль, IPv6' });
        }
        return answer(req, res, await auth.postLogin({
            ip, cookie: req.headers.cookie, sameOrigin: H.sameOrigin(req, cfg.domain), contentType: req.headers['content-type'],
            body: b.buf || null, over: !!b.over, ua: req.headers['user-agent']
        }));
    }

    /** /logout: POST with the session's token ends that session (login.js postLogout); GET is 405. */
    async function logoutRoute(req, res) {
        let form = null;
        if (req.method === 'POST') {
            const b = await H.readBody(req, cfg.formBodyMax, null);
            if (!b.buf) {
                if (b.over) H.sendHtml(res, 413, ui.page('Слишком много', '<h1>Слишком большой запрос</h1>', '', { bare: true }), H.closeAfter(req, res));
                return;
            }
            const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
            if (ct === 'application/x-www-form-urlencoded') form = new URLSearchParams(b.buf.toString('utf8'));
        }
        return answer(req, res, await auth.postLogout({ method: req.method, cookie: req.headers.cookie, sameOrigin: H.sameOrigin(req, cfg.domain), headers: req.headers, form }));
    }

    /** The answer to a POST without the session's CSRF token: nothing done, a link back. */
    function csrfRefused(req, res, ip, back, extra) {
        log.warn('csrf_refused', { ip, route: String(req.url || '').split('?')[0].slice(0, 60) });
        return H.sendHtml(res, 403, ui.page('Отклонено', '<h1>Запрос отклонён</h1><p>' + Pages.esc(L.msgText({ msg: 'csrf' })) + ' <a href="' + Pages.esc(back) + '">Назад</a></p>'), extra);
    }

    /** A POST of the web page: /cars/<action>, or a module's. -> { back, run(req, res, form) } or null. */
    function findAction(p) {
        if (p.indexOf('/cars/') === 0 && ACTIONS.has(p.slice(6))) return { back: '/cars', run: (req, res, form) => ui.action(req, res, p.slice(6), form) };
        for (const mod of ctx.mods) {
            const a = mod.actions;
            if (!a || p.indexOf(a.prefix) !== 0 || a.names.indexOf(p.slice(a.prefix.length)) < 0) continue;
            return { back: a.prefix.replace(/\/$/, '') || '/', run: (req, res, form) => a.run(req, res, p.slice(a.prefix.length), form) };
        }
        return null;
    }

    /** A file POST of a module's page (uploads). -> { back, max, run(req, res) } or null. */
    function findUpload(p) {
        for (const mod of ctx.mods) {
            const u = mod.uploads;
            if (!u || p.indexOf(u.prefix) !== 0 || u.names.indexOf(p.slice(u.prefix.length)) < 0) continue;
            return { back: u.prefix.replace(/\/$/, '') || '/', max: u.max, run: (req, res, o) => u.run(req, res, p.slice(u.prefix.length), o) };
        }
        return null;
    }

    async function route(req, res) {
        if (cfg.hooks && cfg.hooks.beforeRoute) await cfg.hooks.beforeRoute(req);
        const ip = H.clientIp(req, cfg.trustProxy);
        let url;
        try { url = new URL(req.url, 'http://receiver'); } catch (e) { return H.apiError(res, 400, 'bad_request', 'never', 0); }
        const p = url.pathname;
        const m = req.method;
        if (closing) return H.apiError(res, 503, 'shutting_down', 'backoff', 5, null, H.closeAfter(req, res));

        if (p === '/healthz') {
            if (m !== 'GET' && m !== 'HEAD') return api.early(req, res, 405, 'method_not_allowed', 'later', 3600);
            return api.healthz(req, res);
        }
        if (p.indexOf('/api/') === 0) {
            const mod = modApi[p];
            const want = API[p] || (mod ? Object.keys(mod).join(', ') : null);
            if (!want) return api.early(req, res, 404, 'not_found', 'later', 3600);
            if (mod ? !(Object.prototype.hasOwnProperty.call(mod, m) && typeof mod[m] === 'function') : m !== want) {
                res.setHeader('allow', want);
                return api.early(req, res, 405, 'method_not_allowed', 'later', 3600);
            }
            if (mod) return mod[m](req, res, ip);
            if (p === '/api/v1/segments') return api.segments(req, res, ip);
            if (p === '/api/v1/logs') return api.logs(req, res, ip);
            if (p === '/api/v1/pair') return api.pair(req, res, ip);
            return api.ping(req, res, ip);
        }

        // the web page: public first, then the session gate
        if (p === '/robots.txt' && (m === 'GET' || m === 'HEAD')) {
            const txt = 'User-agent: *\nDisallow: /\n';
            res.writeHead(200, H.headers({ 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(txt) }));
            return res.end(txt);
        }
        if (p === '/login') return loginRoute(req, res, url, ip);
        if (p === '/logout') return logoutRoute(req, res);
        if ((m === 'GET' || m === 'HEAD') && ctx.uiPublic) {
            const pub = ctx.uiPublic(p);
            if (pub) return pub(req, res, url);
        }
        const up = m === 'POST' ? findUpload(p) : null;
        const act = m === 'POST' && !up ? findAction(p) : null;
        const s = await auth.session(req.headers.cookie);
        if (!s.ok) {
            return answer(req, res, auth.unauth({ method: m, path: p, search: url.search, headers: req.headers, state: s.state, upload: !!up, back: (up || act || {}).back }));
        }
        // a rotated session id goes on whatever this request gets; every old page's form gets the token
        s.cookies.forEach((c) => H.appendCookie(res, c));
        H.formToken(res, (html) => L.injectToken(html, s.csrf));
        bySession.set(req, s);
        if (up) {
            if (!H.sameOrigin(req, cfg.domain)) {
                await H.drain(req, up.max);
                return H.sendHtml(res, 403, ui.page('Отклонено', '<h1>Запрос отклонён</h1><p>Кнопки работают только на этой странице. <a href="' + up.back + '">Назад</a></p>'), H.closeAfter(req, res));
            }
            // the new page sends the token as a header; the old page's form as its first part, asked before the file
            const byHeader = auth.csrfOk(s, req.headers, null);
            return up.run(req, res, {
                beforeFile: (fields) => byHeader || auth.csrfOk(s, {}, { get: (k) => (fields && typeof fields[k] === 'string' ? fields[k] : null) })
            });
        }
        if (act) {
            if (!H.sameOrigin(req, cfg.domain)) {
                await H.drain(req, cfg.formBodyMax);
                return H.sendHtml(res, 403, ui.page('Отклонено', '<h1>Запрос отклонён</h1><p>Кнопки работают только на этой странице. <a href="' + act.back + '">Назад</a></p>'));
            }
            const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
            const b = await H.readBody(req, cfg.formBodyMax, null);
            if (!b.buf) {
                if (b.over) H.sendHtml(res, 413, ui.page('Слишком много', '<h1>Слишком большой запрос</h1>'), H.closeAfter(req, res));
                return;
            }
            if (ct !== 'application/x-www-form-urlencoded' && !(ct === '' && b.buf.length === 0)) {
                return H.sendHtml(res, 415, ui.page('Отклонено', '<h1>Запрос отклонён</h1>'));
            }
            const form = new URLSearchParams(b.buf.toString('utf8'));
            if (!auth.csrfOk(s, req.headers, form)) return csrfRefused(req, res, ip, act.back);
            form.delete('_csrf');
            return act.run(req, res, form);
        }
        if (m !== 'GET' && m !== 'HEAD') {
            await H.drain(req, cfg.formBodyMax);
            return H.sendHtml(res, 405, ui.page('Нельзя', '<h1>Так нельзя</h1>'), { allow: 'GET' });
        }
        // the new page on the old pages' paths when it is built (lib/ui_web.js; ?old=1 keeps the old ones)
        const scr = ctx.uiScreen ? ctx.uiScreen(req, res, url) : null;
        if (scr) return scr;
        if (p === '/') return ui.list(req, res, url);
        if (p === '/cars') return ui.cars(req, res, url);
        for (const mod of ctx.mods) {
            const h = mod.page ? mod.page(p) : null;
            if (h) return h(req, res, url);
        }
        let r = TRIP_PATH.exec(p);
        if (r && F.CAR_RE.test(r[1]) && F.TRIP_RE.test(r[2])) {
            if (r[3] === '.csv') return ui.csv(req, res, r[1], r[2], url);
            if (r[3] === '.gpx') return ui.gpx(req, res, r[1], r[2]);
            return ui.trip(req, res, r[1], r[2]);
        }
        r = LOG_PATH.exec(p);
        if (r) return ui.logFile(req, res, r[1], r[2]);
        return ui.notFound(res);
    }

    const server = http.createServer();
    server.headersTimeout = 20000;
    server.requestTimeout = 120000;
    server.keepAliveTimeout = 65000;
    server.on('request', (req, res) => {
        inFlight++;
        let finished = false;
        const fin = () => { if (!finished) { finished = true; inFlight--; } };
        res.on('finish', fin);
        res.on('close', fin);
        req.on('error', () => {});
        res.on('error', () => {});
        let pr;
        try { pr = route(req, res); } catch (e) { pr = Promise.reject(e); }
        Promise.resolve(pr).catch((e) => internal(req, res, e));
    });
    server.on('clientError', (err, socket) => {
        try {
            if (socket.writable && !socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
            else socket.destroy();
        } catch (e) { /* gone */ }
    });
    server.on('error', (e) => log.error('server', { code: e.code || 'error' }));
    await listen(server, cfg.port, cfg.host);
    const port = server.address().port;
    for (const mod of ctx.mods) if (mod.start) await mod.start();
    log.info('start', Object.assign(Config.describe(cfg), {
        version: VERSION, node: process.version, port, trips: opened.trips, rebuilt: opened.rebuilt, removed: opened.removed, used: opened.used,
        keys: Object.keys(keys.data.cars).length, mods: ctx.mods.map((x) => x.name).join(',')
    }));
    const timer = setInterval(() => {
        keys.maybeSaveUse().catch(() => {});
        store.checkHealth(false).catch(() => {});
        auth.tick().catch(() => {});
    }, 60000);
    if (timer.unref) timer.unref();

    let closed = null;
    /** Stops: no new connections, the requests in progress get up to 10 s. */
    function close() {
        if (closed) return closed;
        closing = true;
        clearInterval(timer);
        closed = new Promise((resolve) => {
            server.close(() => {});
            if (server.closeIdleConnections) server.closeIdleConnections();
            const t0 = Date.now();
            const wait = () => {
                if (inFlight <= 0 || Date.now() - t0 >= 10000) {
                    if (server.closeAllConnections) server.closeAllConnections();
                    const saveUse = keys.dirtyUse ? keys.save().catch(() => {}) : Promise.resolve();
                    const mods = Promise.all(ctx.mods.map((x) => (x.close ? Promise.resolve().then(() => x.close()).catch(() => {}) : null)));
                    const sess = Promise.resolve().then(() => auth.close()).catch(() => {});
                    Promise.all([saveUse, mods, sess]).then(() => { log.info('stopped', { n: inFlight }); resolve(); });
                    return;
                }
                if (server.closeIdleConnections) server.closeIdleConnections();
                setTimeout(wait, 50);
            };
            wait();
        });
        return closed;
    }

    return { server, port, cfg, store, keys, log, auth, close, inFlight: () => inFlight };
}

/**
 * The Telegram note of a new login and of a login storm (PLAN D9): a message in the bridge's queue (data/tg/queue,
 * report_store.js enqueue: the bridge sends it and deletes the file), only when the bridge is on and a chat is bound.
 * The text names the device (session.js deviceLabel: «iPhone · Safari») and the time, never an address. The queue
 * takes ids of 'trip-' and 'test-' only (report_store.js, tg/main.js QUEUE_RE): the notes use 'test-login-' and
 * 'test-storm-'. Never throws and never holds a login up.
 */
function noteMaker(cfg, log) {
    const rs = new RepStore(cfg.data);
    const clock = T.tzClock(cfg.tz);
    const p2 = (n) => String(n).padStart(2, '0');
    const when = (ms) => { const p = clock.parts(ms); return p2(p.d) + '.' + p2(p.mo) + ' в ' + p2(p.h) + ':' + p2(p.mi); };
    async function note(ev) {
        const kind = ev && ev.kind === 'storm' ? 'storm' : 'login';
        try {
            const st = await rs.readTgStatus();
            if (!st || st.on !== true) return;
            const chat = await rs.readTgChat();
            if (!chat || chat.chat_id === null || chat.chat_id === undefined) return;
            const now = cfg.now();
            const dev = ev.device && ev.device !== 'unknown' ? String(ev.device).slice(0, 40) : 'неизвестное устройство';
            const text = kind === 'storm'
                ? 'Много неверных попыток входа на сайт: больше ' + Math.max(0, Number(ev.n) - 1 || 0) + ' за час. Открытые входы работают. Если пароль простой, смените его на сервере (README, раздел «Пароль»).'
                : 'Вход на сайт: ' + dev + ', ' + when(isFinite(ev.at) ? ev.at : now) + '. Если это были не вы, смените пароль на сервере (README, раздел «Пароль»).';
            await rs.enqueue({ id: 'test-' + kind + '-' + now + '-' + crypto.randomBytes(3).toString('hex'), kind, text, silent: false, created: now });
            log.info('login_note', { kind, result: 'queued' });
        } catch (e) {
            log.warn('login_note', { kind, result: 'error', reason: String(e && e.code || 'error') });
        }
    }
    return (ev) => { note(ev); };
}

module.exports = { start, VERSION };

if (require.main === module) {
    const log = Log.make();
    process.on('uncaughtException', (e) => log.error('uncaught', { msg: String(e && (e.code || e.message) || e) }));
    process.on('unhandledRejection', (e) => log.error('unhandled', { msg: String(e && (e.code || e.message) || e) }));
    start({}).then((srv) => {
        const stop = (sig) => {
            srv.log.info('stop', { reason: sig });
            srv.close().then(() => process.exit(0));
        };
        process.on('SIGTERM', () => stop('SIGTERM'));
        process.on('SIGINT', () => stop('SIGINT'));
    }, (e) => {
        process.stderr.write('receiver: ' + (e && e.code === 'config' ? e.message : 'failed to start: ' + (e && (e.code || e.message) || e)) + '\n');
        process.exit(1);
    });
}
