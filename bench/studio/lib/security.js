'use strict';
/**
 * The bench's request checks (bench/studio/API.md §3), in one place, run by server.js on every request before any
 * route: the Host name, then for unsafe methods the Origin, Sec-Fetch-Site and Content-Type, and a body of at most
 * 2 MiB. Also the JSON answer helpers and the name rules for layout files. Bench only, never on the car.
 */

const MAX_BODY = 2 * 1024 * 1024;
const UNSAFE = { POST: true, PUT: true, DELETE: true, PATCH: true };
const TARGETS = ['panel', 'hud'];
const READ_NAME = /^[a-z0-9_]{1,48}$/;           // a layout name being read
const WRITE_NAME = /^my_[a-z0-9_]{1,40}$/;       // a layout name being written: only the driver's own copies

// the Russian words for each error code (API.md §3); a route may pass its own
const MESSAGES = {
    bad_json: 'Тело запроса не похоже на JSON',
    bad_request: 'Неверный запрос',
    forbidden_origin: 'Запрос с чужой страницы отклонён',
    not_found: 'Не найдено',
    no_studio: 'Студия работает только с приложением Cat Clusters',
    app_not_running: 'Приложение не запущено (идёт сборка или ошибка)',
    editing: 'Сначала закончите правку',
    exists: 'Тема с таким именем уже есть',
    not_editing: 'Эта тема сейчас не правится',
    too_large: 'Слишком большой запрос (больше 2 МиБ)',
    bad_content_type: 'Нужен Content-Type: application/json',
    invalid: 'Тема не прошла проверку движка',
    timeout: 'Приложение не ответило за 5 с',
};

/** The Host header names this machine (localhost or 127.0.0.1, any port): the guard against DNS rebinding. */
function hostOk(req) {
    const name = String(req.headers.host || '').replace(/:\d+$/, '');
    return name === 'localhost' || name === '127.0.0.1';
}

function isUnsafe(method) { return !!UNSAFE[method]; }

/**
 * For POST, PUT, DELETE and PATCH: null when the request may go on, else [status, code]. The Origin is absent (curl,
 * tools/previews.py) or this server's own; Sec-Fetch-Site, when sent, is same-origin or none; the body is JSON.
 */
function unsafeRefusal(req, port) {
    if (!isUnsafe(req.method)) return null;
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== 'http://localhost:' + port && origin !== 'http://127.0.0.1:' + port) return [403, 'forbidden_origin'];
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return [403, 'forbidden_origin'];
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/json') return [415, 'bad_content_type'];
    return null;
}

/** The request body as text: { raw } or { tooLarge: true } past 2 MiB (the caller answers 413 and drops the connection). */
function readBody(req) {
    return new Promise((resolve) => {
        let done = false, n = 0;
        const chunks = [];
        const finish = (r) => { if (!done) { done = true; resolve(r); } };
        if (Number(req.headers['content-length']) > MAX_BODY) return finish({ tooLarge: true });
        req.on('data', (d) => {
            if (done) return;
            n += d.length;
            if (n > MAX_BODY) { finish({ tooLarge: true }); return; }
            chunks.push(d);
        });
        req.on('end', () => finish({ raw: Buffer.concat(chunks).toString('utf8') }));
        // a body cut off on the way is not an empty one: nothing runs for it (an empty {} would start the demo, reset
        // the signals and so on)
        req.on('error', () => finish({ aborted: true }));
        req.on('aborted', () => finish({ aborted: true }));
        req.on('close', () => { if (!req.complete) finish({ aborted: true }); });
    });
}

/** Parses a body: { ok: true, value } or { ok: false }. An empty body is {}. */
function parseJson(raw) {
    if (!raw || !raw.trim()) return { ok: true, value: {} };
    try { return { ok: true, value: JSON.parse(raw) }; } catch (e) { return { ok: false }; }
}

function sendJson(res, status, obj, headers) {
    if (res.headersSent) { try { res.end(); } catch (e) { /* gone */ } return; }
    res.writeHead(status, Object.assign({
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    }, headers || {}));
    res.end(JSON.stringify(obj));
}

/** { error, message, ...extra } with the code's Russian words unless message is given. */
function sendError(res, status, code, message, extra) {
    sendJson(res, status, Object.assign({ error: code, message: message || MESSAGES[code] || code }, extra || {}));
}

/** 413: answer, then drop the connection so the rest of the upload goes nowhere. */
function sendTooLarge(req, res) {
    res.on('finish', () => { try { req.destroy(); } catch (e) { /* gone */ } });
    sendJson(res, 413, { error: 'too_large', message: MESSAGES.too_large }, { connection: 'close' });
}

const isTarget = (t) => TARGETS.indexOf(t) >= 0;
const isReadName = (n) => typeof n === 'string' && READ_NAME.test(n);
const isWriteName = (n) => typeof n === 'string' && WRITE_NAME.test(n);

module.exports = {
    MAX_BODY, TARGETS, READ_NAME, WRITE_NAME, MESSAGES,
    hostOk, isUnsafe, unsafeRefusal, readBody, parseJson, sendJson, sendError, sendTooLarge, isTarget, isReadName, isWriteName,
};
