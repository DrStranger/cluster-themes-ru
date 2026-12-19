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
 */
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

const VERSION = '0.33.1';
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
 *   page(p)     -> handler(req, res, url) | null                               GET pages behind the owner's Basic auth
 *   actions     { prefix: '/x/', names: ['a', ...], run(req, res, name, form) } POSTs of its pages: same-origin checked,
 *                                                                              form-encoded, at most formBodyMax bytes
 *   uploads     { prefix: '/x/', names: ['a', ...], max, run(req, res, name) }  POSTs of a file (multipart/form-data):
 *                                                                              same-origin checked, the module reads
 *                                                                              the body itself, at most max bytes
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
    const ctx = { cfg, log, store, keys, limiter, limits, env: o.env || process.env, mods: [], nav: [], version: VERSION };
    const api = Ingest.make(ctx);
    const ui = Pages.make(ctx);
    ctx.api = api;
    ctx.ui = ui;
    const modApi = await loadModules(ctx);
    let inFlight = 0, closing = false;

    function internal(req, res, e) {
        log.error('internal', { route: String(req.method) + ' ' + String(req.url || '').split('?')[0].slice(0, 100), msg: String(e && (e.code || e.message) || e) });
        try {
            if (res.headersSent) { res.destroy(); return; }
            if (String(req.url || '').indexOf('/api/') === 0) H.apiError(res, 500, 'internal', 'backoff', 30);
            else H.sendHtml(res, 500, ui.page('Ошибка', '<h1>Ошибка на сервере</h1><p>Попробуйте ещё раз чуть позже.</p>'));
        } catch (e2) { try { res.destroy(); } catch (e3) { /* gone */ } }
    }

    /** The owner's Basic login for the web page. -> true, or answered (401, 429). */
    function uiAuth(req, res, ip) {
        const blocked = limiter.blocked('basic', ip);
        if (blocked) {
            H.sendHtml(res, 429, ui.page('Подождите', '<h1>Слишком много неверных паролей</h1><p>Попробуйте через 15 минут.</p>'), { 'retry-after': String(blocked) });
            return false;
        }
        const cred = A.basic(req);
        if (cred && A.basicOk(cred, cfg)) return true;
        if (cred !== null) {
            if (limiter.fail('basic', ip, cred ? cred.user + ':' + cred.pass : String(req.headers.authorization))) log.warn('blocked', { ip, kind: 'basic' });
            log.warn('auth_failed', { ip, kind: 'basic' });
        }
        H.sendHtml(res, 401, ui.page('Вход', '<h1>Нужен вход</h1><p>Логин и пароль — из RECV_UI_USER и RECV_UI_PASS в файле .env на сервере.</p>'),
            { 'www-authenticate': 'Basic realm="Cat Clusters", charset="UTF-8"' });
        return false;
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
            return { back: u.prefix.replace(/\/$/, '') || '/', max: u.max, run: (req, res) => u.run(req, res, p.slice(u.prefix.length)) };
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

        // the web page
        if (!uiAuth(req, res, ip)) return;
        const up = m === 'POST' ? findUpload(p) : null;
        if (up) {
            if (!H.sameOrigin(req, cfg.domain)) {
                await H.drain(req, up.max);
                return H.sendHtml(res, 403, ui.page('Отклонено', '<h1>Запрос отклонён</h1><p>Кнопки работают только на этой странице. <a href="' + up.back + '">Назад</a></p>'), H.closeAfter(req, res));
            }
            return up.run(req, res);
        }
        const act = m === 'POST' ? findAction(p) : null;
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
            return act.run(req, res, new URLSearchParams(b.buf.toString('utf8')));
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
                    Promise.all([saveUse, mods]).then(() => { log.info('stopped', { n: inFlight }); resolve(); });
                    return;
                }
                if (server.closeIdleConnections) server.closeIdleConnections();
                setTimeout(wait, 50);
            };
            wait();
        });
        return closed;
    }

    return { server, port, cfg, store, keys, log, close, inFlight: () => inFlight };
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
