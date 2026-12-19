'use strict';
/**
 * login.js - the login page's logic (Receiver 0.34.0): GET and POST /login, POST /logout, the answers to a request
 * without a session, the CSRF tokens, the login limiter and the scrypt queue. Nothing here writes to a response: each
 * handler returns an answer for receiver.js to send, so it is tested without HTTP.
 *
 *   const L = require('./login');
 *   const auth = L.make({ cfg, log, env, notify });   notify(ev): { kind: 'login', device, at } on every new login,
 *                                                      { kind: 'storm', n } on a login storm (never an IP)
 *   await auth.open()                                  owner.json (and the migration from .env), sessions.json;
 *                                                      never throws: a data/auth that cannot be used (EACCES on a
 *                                                      folder root owns) is logged (auth_open {reason}) and tried
 *                                                      again at most every 2 s by the requests and by tick(); until
 *                                                      then no session is honoured, none is ended or minted, and the
 *                                                      page says the files cannot be reached ('unreadable')
 *   const s = await auth.session(req.headers.cookie)   -> { ok: true, rec, csrf, cookies } | { ok: false, state, cookies }
 *   await auth.getLogin({ cookie, query })             GET /login
 *   await auth.postLogin({ ip, cookie, sameOrigin, contentType, body, over, ua })   POST /login (the body read by the
 *                                                      caller, at most LOGIN.bodyMax bytes; over: it was longer)
 *   await auth.postLogout({ method, cookie, sameOrigin, headers, form })            /logout
 *   auth.unauth({ method, path, search, headers, state, upload, back })              no session (s.state); back:
 *                                                      the page a refused POST came from (its link after login)
 *   auth.csrfOk(s, headers, form)                      a POST's token: x-csrf-token or the form's _csrf
 *   auth.tick()                                        every minute: sessions' seen times, expired ones (and
 *                                                      open() again while it has not gone through)
 *
 * An answer: { status, cookies: [Set-Cookie values, each appended], headers: {}, and one of
 *   location  (303)
 *   page: 'login', view: { csrf, next, msg, minutes, user }   the form (formHtml for the plain skin, fillTemplate for
 *                                                             the built one); never run injectToken over it
 *   page: 'bounce', html                                      the one-hop page for a cross-site link
 *   page: 'gone', msg, link                                   a refusal page: msgText({ msg }) and a link to `link`
 *   json                                                      /ui/api/* without a session
 * and, when set: close: true (answer with Connection: close, without reading the body), drain: true (read and drop up
 * to formBodyMax bytes first) }. A live session's s.cookies (a rotated id) go on whatever answer the request gets.
 *
 * Login limiter (per address: an IPv4 as it is, an IPv6 by its /64, as keys.js counts pairing):
 *   - 10 DIFFERENT wrong logins within 15 min block the address 15 min (429, Retry-After), the right password
 *     included; another address, and the car's Bearer key, are never touched;
 *   - at most 10 POST /login a minute per address (429 before any hashing), and at most 20 a minute per IPv6 /48
 *     (every /64 of a tunnel broker's /48 or of a home /56 together); IPv4 has no wider bucket, since a mobile
 *     carrier puts many people behind one /24;
 *   - a wrong user:password already seen in the last 15 min is refused again without hashing (an HMAC with a key made
 *     at start, at most 256 kept, all forgotten when owner.json changes); a password checked against a record that
 *     changed while scrypt ran is checked again against the new one (once), never remembered as wrong;
 *   - one scrypt at a time and at most 4 waiting, else 503 with Retry-After 2 (+32 MiB at most). The last waiting
 *     place is kept for a clean group (an IPv4 address or an IPv6 /48 with no wrong login in the last 15 min and no
 *     job in the queue): a stranger who keeps the queue full from fresh /64s of one /48 leaves that place to the owner.
 *     A stranger with ~3 fresh groups a second (a botnet, a /36) can still keep a new device out; sessions already
 *     open are never touched by any of this;
 *   - more than 200 failed logins in an hour: login_storm (logged and notified once an hour). There is no global
 *     lock: a stranger must never be able to lock the owner out.
 *   passwd.js --unlock (a newer unlock in owner.json) clears the blocks; so does waiting 15 min.
 *
 * Logged: login_ok {ip}, login_failed {ip}, blocked {ip, kind: 'login'}, logout, login_storm {n}, login_unlocked,
 * auth_open {reason} (data/auth unusable; once per errno) and auth_open {result: 'ok'} when it works again.
 * Never the password, the session id, a token, a Cookie header or next.
 */
const crypto = require('crypto');
const P = require('./password');
const S = require('./session');
const { addrBucket } = require('./keys');

const LOGIN = Object.freeze({
    failMax: 10,                  // different wrong logins per address ...
    failWindowMs: 15 * 60000,     // ... within 15 min ...
    blockMs: 15 * 60000,          // ... then 429 for 15 min
    perMinute: 10,                // POST /login per address per minute
    knownMax: 256,                // wrong logins remembered ...
    knownTtlMs: 15 * 60000,       // ... this long
    stormPerHour: 200,            // failed logins an hour, all addresses, before login_storm
    queueWaiting: 4,              // scrypt jobs waiting behind the running one (the last one for a clean group)
    widePerMinute: 20,            // POST /login per IPv6 /48 per minute
    bodyMax: 4096
});
const MAP_MAX = 10000;
const HOUR = 3600000;
const MSGS = new Set(['out', 'expired', 'changed']);    // the only ?m= codes GET /login shows
const REOPEN_MS = 2000;       // open() tried again at most this often while data/auth cannot be used
const silent = { info() {}, warn() {}, error() {} };

/** The page's texts (Russian, as the site). blocked gets the minutes. */
const MSG = {
    out: 'Вы вышли.',
    expired: 'Сессия закончилась — войдите снова.',
    changed: 'Пароль сменился или все входы закрыты — войдите снова.',
    wrong: 'Неверный логин или пароль.',
    blocked: 'Слишком много неверных попыток. Попробуйте через {n} мин.',
    too_fast: 'Слишком много попыток подряд. Подождите минуту.',
    stale: 'Страница устарела, войдите ещё раз.',
    busy: 'Сервер занят, попробуйте через пару секунд.',
    not_set: 'Пароль ещё не задан. Задайте его на сервере: README, раздел «Пароль».',
    bad_file: 'Файл пароля повреждён. Задайте пароль заново на сервере: README, раздел «Пароль».',
    unreadable: 'Нет доступа к файлам пароля на сервере. Проверьте владельца папки data/auth: README, раздел «Пароль».',
    foreign: 'Запрос отклонён: войти можно только с этой страницы.',
    too_big: 'Слишком большой запрос.',
    bad_type: 'Запрос отклонён.',
    gone: 'Сессия закончилась — войдите снова, затем повторите.',
    csrf: 'Запрос отклонён: страница устарела, обновите её.'
};

function limitsOf(cfg) {
    const o = Object.assign({}, LOGIN);
    const s = cfg && cfg.login;
    if (s && typeof s === 'object') Object.keys(LOGIN).forEach((k) => { if (typeof s[k] === 'number' && s[k] >= 0) o[k] = s[k]; });
    return o;
}

function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * Where to go after the login: raw when it is a path of this site, else '/'. A path: at most 512 characters, starts
 * with one '/', no control character or backslash, decodes cleanly, the same origin once parsed, not '//' after
 * parsing or decoding, not /login or /logout. Returns pathname + search (never a fragment).
 */
function safeNext(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 512) return '/';
    if (!/^\/(?![/\\])/.test(raw) || /[\u0000-\u001f\u007f\\]/.test(raw)) return '/';
    let u;
    try { u = new URL(raw, 'http://receiver'); } catch (e) { return '/'; }
    if (u.origin !== 'http://receiver') return '/';
    let dec;
    try { dec = decodeURIComponent(u.pathname); } catch (e) { return '/'; }
    if (u.pathname.indexOf('//') === 0 || dec.indexOf('//') === 0 || /[\\\u0000-\u001f\u007f]/.test(dec)) return '/';
    const bare = dec.toLowerCase().replace(/\/+$/, '');
    if (bare === '/login' || bare === '/logout') return '/';
    return u.pathname + u.search;
}

/** A page's HTML with the session's CSRF token as the first child of every <form method="post">. */
const FORM_POST = /<form\b[^>]*?\smethod\s*=\s*(["']?)post\1(?=[\s>/])[^>]*>/gi;
function injectToken(html, tok) {
    if (typeof html !== 'string' || !S.TOKEN_RE.test(String(tok))) return html;
    return html.replace(FORM_POST, (m) => m + '<input type="hidden" name="_csrf" value="' + tok + '">');
}

/** The token a POST carries: the x-csrf-token header (the new page), else the form's _csrf (old pages, multipart). */
function suppliedToken(headers, form) {
    const h = headers && headers['x-csrf-token'];
    if (typeof h === 'string' && h) return h;
    const f = form && typeof form.get === 'function' ? form.get('_csrf') : null;
    return typeof f === 'string' ? f : '';
}

/** The text of view.msg. */
function msgText(view) {
    const t = view && MSG[view.msg];
    if (!t) return '';
    return t.replace('{n}', String(view.minutes || 15));
}

/** The plain skin's form (the old pages' style; receiver.js wraps it with pages.js page(..., { bare: true })). */
function formHtml(view) {
    const v = view || {};
    const msg = msgText(v);
    return '<h1>Вход</h1>' + (msg ? '<p class="warn" role="alert">' + esc(msg) + '</p>' : '') +
        '<form method="post" action="/login" class="login">' +
        '<input type="hidden" name="_csrf" value="' + esc(v.csrf || '') + '">' +
        '<input type="hidden" name="next" value="' + esc(v.next || '/') + '">' +
        '<p><label>Логин<br><input name="user" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="64" required value="' + esc(v.user || '') + '"></label></p>' +
        '<p><label>Пароль<br><input type="password" name="pass" autocomplete="current-password" maxlength="256" required></label></p>' +
        '<p><button type="submit">Войти</button></p></form>' +
        '<p class="muted">Забыли пароль — README сервера, раздел «Пароль».</p>';
}

/**
 * The built skin (server/web login.html, made by Vite): its placeholders __CC_CSRF__, __CC_NEXT__, __CC_USER__,
 * __CC_MSG__ and __CC_MSG_HIDDEN__ ('' with a message, 'hidden' without) filled with escaped values.
 */
function fillTemplate(tpl, view) {
    const v = view || {};
    const msg = msgText(v);
    const vals = { __CC_CSRF__: v.csrf || '', __CC_NEXT__: v.next || '/', __CC_USER__: v.user || '', __CC_MSG__: msg, __CC_MSG_HIDDEN__: msg ? '' : 'hidden' };
    return String(tpl).replace(/__CC_(?:CSRF|NEXT|USER|MSG_HIDDEN|MSG)__/g, (k) => esc(vals[k]));
}

/** The one-hop page for a cross-site link (Telegram's web client): our own page navigates on, so the Strict cookie goes. */
function bounceHtml(target) {
    const t = esc(safeNext(target));
    return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="robots" content="noindex">' +
        '<meta http-equiv="refresh" content="0;url=' + t + '"><title>Переход</title></head><body><p><a href="' + t + '">Открыть</a></p></body></html>';
}

/** An IPv6 address's /48 ('2001:db8:aa::/48'), or null for IPv4 (no wider bucket). */
function wideBucket(ip) {
    const a = addrBucket(ip);
    if (!/::\/64$/.test(a)) return null;
    return a.split(':').slice(0, 3).join(':') + '::/48';
}

/** A token bucket of perMinute a minute: takes one. -> 0, or the seconds until the next one. */
function takeToken(e, perMinute, now) {
    const rate = perMinute / 60000;
    e.tokens = Math.min(perMinute, e.tokens + (now - e.at) * rate);
    e.at = now;
    if (e.tokens >= 1) { e.tokens -= 1; return 0; }
    return rate > 0 ? Math.max(1, Math.ceil((1 - e.tokens) / rate / 1000)) : 60;
}

/** The login limiter (above). All times from now(). */
class LoginLimiter {
    constructor(lim, now) {
        this.lim = lim;
        this.now = now;
        this.key = crypto.randomBytes(32);
        this.addr = new Map();        // address bucket -> { seen: Map(hmac -> at), until, tokens, at, failAt }
        this.wide = new Map();        // IPv6 /48 -> { tokens, at, failAt }
        this.known = new Map();       // hmac -> at
        this.fails = [];              // times of the last stormPerHour + 1 failures
        this.stormAt = -Infinity;
    }

    _mac(user, pass) {
        return crypto.createHmac('sha256', this.key).update(String(user).normalize('NFC') + '\u0000' + String(pass).normalize('NFC')).digest('hex').slice(0, 32);
    }

    _entry(ip, make) {
        const b = addrBucket(ip);
        let e = this.addr.get(b);
        if (!e && make) {
            if (this.addr.size >= MAP_MAX) this._prune();
            e = { seen: new Map(), until: 0, tokens: this.lim.perMinute, at: this.now(), failAt: 0 };
            this.addr.set(b, e);
        }
        return e || null;
    }

    _wideEntry(ip, make) {
        const k = wideBucket(ip);
        if (!k) return null;
        let w = this.wide.get(k);
        if (!w && make) {
            if (this.wide.size >= MAP_MAX) this._pruneWide();
            w = { tokens: this.lim.widePerMinute, at: this.now(), failAt: 0 };
            this.wide.set(k, w);
        }
        return w || null;
    }

    _pruneWide() {
        const now = this.now();
        for (const [k, w] of this.wide) if (now - w.at >= 60000 && now - w.failAt > this.lim.failWindowMs) this.wide.delete(k);
        if (this.wide.size >= MAP_MAX) {
            let n = this.wide.size >> 1;
            for (const k of this.wide.keys()) { if (n-- <= 0) break; this.wide.delete(k); }
        }
    }

    _prune() {
        const now = this.now();
        for (const [k, e] of this.addr) {
            for (const [h, at] of e.seen) if (now - at > this.lim.failWindowMs) e.seen.delete(h);
            if (!e.seen.size && e.until <= now && now - e.at >= 60000) this.addr.delete(k);
        }
        if (this.addr.size >= MAP_MAX) {
            let n = this.addr.size >> 1;
            for (const k of this.addr.keys()) { if (n-- <= 0) break; this.addr.delete(k); }
        }
    }

    /** Seconds this address is still blocked, 0 when it is not. */
    blocked(ip) {
        const e = this._entry(ip, false);
        if (!e) return 0;
        const left = e.until - this.now();
        return left > 0 ? Math.ceil(left / 1000) : 0;
    }

    /**
     * Takes one attempt from the address's bucket (perMinute a minute), then from its /48's (widePerMinute).
     * -> 0, or the seconds until the next one.
     */
    take(ip) {
        const now = this.now();
        const own = takeToken(this._entry(ip, true), this.lim.perMinute, now);
        if (own) return own;
        const w = this._wideEntry(ip, true);
        return w ? takeToken(w, this.lim.widePerMinute, now) : 0;
    }

    /** The group the queue keeps apart: an IPv6 address's /48, an IPv4 address itself. */
    group(ip) {
        return wideBucket(ip) || addrBucket(ip);
    }

    /** No wrong login from this address, nor from its /48, in the last failWindowMs (the queue's last place). */
    clean(ip) {
        const now = this.now();
        const e = this._entry(ip, false);
        if (e && e.failAt && now - e.failAt <= this.lim.failWindowMs) return false;
        const w = this._wideEntry(ip, false);
        return !(w && w.failAt && now - w.failAt <= this.lim.failWindowMs);
    }

    /** A wrong login. -> true when this one started a block. */
    fail(ip, user, pass) {
        const e = this._entry(ip, true);
        const now = this.now();
        e.failAt = now;
        const w = this._wideEntry(ip, true);
        if (w) w.failAt = now;
        for (const [h, at] of e.seen) if (now - at > this.lim.failWindowMs) e.seen.delete(h);
        e.seen.set(this._mac(user, pass), now);
        if (e.seen.size >= this.lim.failMax && e.until <= now) {
            e.until = now + this.lim.blockMs;
            e.seen.clear();
            return true;
        }
        return false;
    }

    /** A good login: the address's wrong ones are forgotten (its /48's stay: a stranger may share it). */
    ok(ip) {
        const e = this._entry(ip, false);
        if (e) { e.seen.clear(); e.failAt = 0; }
    }

    knownWrong(user, pass) {
        const h = this._mac(user, pass);
        const at = this.known.get(h);
        if (at === undefined) return false;
        if (this.now() - at > this.lim.knownTtlMs) { this.known.delete(h); return false; }
        return true;
    }

    addKnownWrong(user, pass) {
        const h = this._mac(user, pass);
        this.known.delete(h);
        this.known.set(h, this.now());
        while (this.known.size > this.lim.knownMax) this.known.delete(this.known.keys().next().value);
    }

    clearKnown() { this.known.clear(); }

    /** passwd.js --unlock: every block and every count of wrong logins gone. */
    unlock() {
        for (const e of this.addr.values()) { e.until = 0; e.seen.clear(); e.failAt = 0; }
        this.wide.clear();
    }

    /** Counts a failure for the storm tripwire. -> the count when it just crossed stormPerHour (once an hour), else 0. */
    noteFail() {
        const now = this.now();
        this.fails.push(now);
        while (this.fails.length && now - this.fails[0] > HOUR) this.fails.shift();
        while (this.fails.length > this.lim.stormPerHour + 1) this.fails.shift();
        if (this.fails.length > this.lim.stormPerHour && now - this.stormAt >= HOUR) {
            this.stormAt = now;
            return this.fails.length;
        }
        return 0;
    }
}

/**
 * One job at a time, at most `waiting` behind it. run(fn, o) -> a Promise, or null when full. o: { group, clean }
 * (a login): the last waiting place only for a clean group that has no job in the queue yet. Without o (the rehash
 * after a good login) every place is open.
 */
class Queue {
    constructor(waiting) {
        this.max = waiting;
        this.q = [];
        this.running = 0;
        this.peak = 0;
        this.groups = new Map();      // group -> jobs of it waiting or running
    }
    run(fn, o) {
        const g = o && o.group ? String(o.group) : '';
        const last = !o || (o.clean && !(g && this.groups.get(g)));
        if (this.running && this.q.length >= (last ? this.max : this.max - 1)) return null;
        if (g) this.groups.set(g, (this.groups.get(g) || 0) + 1);
        return new Promise((resolve, reject) => {
            this.q.push({ fn, resolve, reject, g });
            this._next();
        });
    }
    _next() {
        if (this.running || !this.q.length) return;
        const j = this.q.shift();
        this.running++;
        this.peak = Math.max(this.peak, this.running);
        Promise.resolve().then(j.fn).then(j.resolve, j.reject).then(() => {
            this.running--;
            if (j.g) { const n = (this.groups.get(j.g) || 1) - 1; if (n > 0) this.groups.set(j.g, n); else this.groups.delete(j.g); }
            this._next();
        });
    }
}

function make(o) {
    const cfg = o.cfg;
    const log = o.log || silent;
    const lim = limitsOf(cfg);
    const owner = new P.Owner(cfg, log);
    const sessions = new S.Sessions(cfg, log);
    const limiter = new LoginLimiter(lim, () => cfg.now());
    const queue = new Queue(lim.queueWaiting);
    const nm = sessions.names;
    const ROBOTS = { 'x-robots-tag': 'noindex' };

    function notify(ev) {
        try { if (typeof o.notify === 'function') o.notify(ev); } catch (e) { /* never breaks a login */ }
    }

    /** The gen sessions are pruned by: none while owner.json cannot be read (gen() null), then only the expired go. */
    function pruneGen() {
        const g = owner.gen();
        return g === null ? undefined : g;
    }

    let ownerOpen = false;        // owner.open() went through
    let ready = false;            // ... and sessions.load(): until then no session is honoured, ended or minted
    let openErr = '';             // the errno auth_open last logged
    let openAt = -Infinity;

    /**
     * owner.json and sessions.json. Never throws: what cannot be used (data/auth root's after a restore, an unreadable
     * sessions.json, which must never be taken for an empty list and written over) leaves ready false, the owner 'bad'
     * with why = the errno when it was owner.open() that failed, and is tried again by reopen().
     */
    async function open() {
        openAt = cfg.now();
        try {
            if (!ownerOpen) {
                await owner.open(o.env || {});
                ownerOpen = true;
            }
            await sessions.load();
            await sessions.prune(pruneGen());
        } catch (e) {
            const code = String(e && e.code || 'error');
            if (!ownerOpen) owner.unusable(code);
            if (code !== openErr) log.error('auth_open', { reason: code });
            openErr = code;
            return owner.state;
        }
        ready = true;
        if (openErr) {
            limiter.clearKnown();
            log.info('auth_open', { result: 'ok' });
        }
        openErr = '';
        return owner.state;
    }

    /** open() again while it has not gone through, at most every REOPEN_MS. -> ready. */
    async function reopen() {
        if (!ready && cfg.now() - openAt >= REOPEN_MS) await open();
        return ready;
    }

    /** owner.json changed (the CLI): any change forgets the known-wrong logins, a newer unlock clears the blocks. */
    async function refresh() {
        if (!(await reopen())) return;
        const ch = await owner.refresh();
        if (!ch) return;
        limiter.clearKnown();
        if (ch.unlocked) {
            limiter.unlock();
            log.info('login_unlocked', {});
        }
    }

    /** The session a request carries. A cookie that names no live session is cleared. */
    async function session(cookieHeader) {
        await refresh();
        const sid = S.parseCookies(cookieHeader)[nm.sid];
        if (sid === undefined || sid === '') return { ok: false, state: 'none', cookies: [] };
        const gen = owner.gen();
        // owner.json or sessions.json cannot be read for now: no session is honoured, and none is ended or has its
        // cookie cleared
        if (!ready || gen === null) return { ok: false, state: 'none', cookies: [] };
        const r = await sessions.check(sid, gen);
        if (r.state === 'ok') return { ok: true, rec: r.rec, csrf: r.rec.csrf, cookies: r.cookies };
        return { ok: false, state: r.state, cookies: [sessions.clearCookie('sid')] };
    }

    /** The message the page shows by itself when no password can be checked. */
    function stateMsg() {
        if (!ready || (owner.state === 'bad' && owner.readErr)) return 'unreadable';
        if (owner.state === 'bad') return 'bad_file';
        if (owner.state === 'none') return 'not_set';
        return '';
    }

    function formAnswer(status, pre, next, msg, extra) {
        const x = extra || {};
        return {
            status,
            page: 'login',
            view: { csrf: pre, next, msg: stateMsg() || msg || '', minutes: x.minutes || 0, user: x.user || '' },
            cookies: (x.cookies || []).concat([sessions.preCookie(pre)]),
            headers: Object.assign({}, ROBOTS, x.headers || {})
        };
    }

    /** GET /login: 303 to next with a live session; else the form and its token cookie (an existing one is kept). */
    async function getLogin(a) {
        const q = a.query && typeof a.query.get === 'function' ? a.query : new URLSearchParams('');
        const next = safeNext(q.get('next'));
        const s = await session(a.cookie);
        if (s.ok) return { status: 303, location: next, cookies: s.cookies, headers: {} };
        const have = S.parseCookies(a.cookie)[nm.pre];
        const pre = S.TOKEN_RE.test(have || '') ? have : S.token();
        const m = q.get('m');
        return formAnswer(200, pre, next, MSGS.has(m) ? m : '', { cookies: s.cookies });
    }

    /** POST /login. */
    async function postLogin(a) {
        if (a.over) return { status: 413, page: 'gone', msg: 'too_big', link: '/login', cookies: [], headers: ROBOTS, close: true };
        const ct = String(a.contentType || '').split(';')[0].trim().toLowerCase();
        if (ct !== 'application/x-www-form-urlencoded') return { status: 415, page: 'gone', msg: 'bad_type', link: '/login', cookies: [], headers: ROBOTS };
        if (!a.sameOrigin) return { status: 403, page: 'gone', msg: 'foreign', link: '/login', cookies: [], headers: ROBOTS };
        const form = new URLSearchParams(Buffer.isBuffer(a.body) ? a.body.toString('utf8') : String(a.body || ''));
        const next = safeNext(form.get('next'));
        const cookies = S.parseCookies(a.cookie);
        const pre = cookies[nm.pre];
        // the form's token must be the one its cookie carries (double submit); a stale page is not a failed login
        if (!S.tokenEqual(pre, form.get('_csrf'))) return formAnswer(403, S.token(), next, 'stale');
        await refresh();
        const ip = String(a.ip || '');
        const user = form.get('user') || '';
        const pass = form.get('pass') || '';
        const wait = limiter.blocked(ip);
        if (wait) {
            storm();
            return formAnswer(429, pre, next, 'blocked', { minutes: Math.ceil(wait / 60), user, headers: { 'retry-after': String(wait) } });
        }
        const slow = limiter.take(ip);
        if (slow) {
            storm();
            return formAnswer(429, pre, next, 'too_fast', { user, headers: { 'retry-after': String(slow) } });
        }
        if (!ready || owner.state !== 'ok') return formAnswer(401, pre, next, '', { user });
        const plausible = user.length >= 1 && user.length <= 64 && pass.length >= 1 && pass.length <= 256;
        if (!plausible || limiter.knownWrong(user, pass)) return failed(ip, user, pass, pre, next);
        // owner.json may change while scrypt runs (passwd.js, picked up by another request's refresh): an answer about
        // a record that is gone is asked again once against the new one. It never mints under the new gen for the old
        // password, and never marks the new password known-wrong because the old record refused it.
        const place = { group: limiter.group(ip), clean: limiter.clean(ip) };
        let r = null;
        for (let tries = 0; tries < 2; tries++) {
            const job = queue.run(() => owner.verify(user, pass), place);
            if (!job) return formAnswer(503, pre, next, 'busy', { user, headers: { 'retry-after': '2' } });
            r = await job;
            if (owner.holds(r.rec) || owner.state !== 'ok') break;
        }
        if (!owner.holds(r.rec)) {
            if (owner.state !== 'ok') return formAnswer(401, pre, next, '', { user });
            return formAnswer(503, pre, next, 'busy', { user, headers: { 'retry-after': '2' } });
        }
        if (!r.ok) return failed(ip, user, pass, pre, next);
        limiter.ok(ip);
        const old = cookies[nm.sid];
        if (old) await sessions.drop(old);
        // the gen of the record the password was checked against: if the file changed since, check() ends it at once
        const m = await sessions.mint({ gen: r.rec.gen, ua: a.ua });
        log.info('login_ok', { ip });
        notify({ kind: 'login', device: m.rec.ua, at: cfg.now() });
        if (r.rehash) {
            const verified = r.rec;
            const rh = queue.run(() => owner.rehash(pass, verified));
            if (rh) rh.catch((e) => log.error('password_rehash', { code: String(e && e.code || 'error') }));
        }
        return { status: 303, location: next, cookies: [m.cookie, sessions.clearCookie('pre')], headers: ROBOTS };
    }

    function storm() {
        const n = limiter.noteFail();
        if (n) {
            log.warn('login_storm', { n });
            notify({ kind: 'storm', n });
        }
    }

    function failed(ip, user, pass, pre, next) {
        const started = limiter.fail(ip, user, pass);
        limiter.addKnownWrong(user, pass);
        storm();
        log.warn('login_failed', { ip });
        if (started) log.warn('blocked', { ip, kind: 'login' });
        return formAnswer(401, pre, next, 'wrong', { user });
    }

    /** /logout: POST only, same origin, with the session's token; ends that session. */
    async function postLogout(a) {
        if (a.method !== 'POST') return { status: 405, page: 'gone', msg: 'bad_type', link: '/login', cookies: [], headers: { allow: 'POST' }, drain: true };
        if (!a.sameOrigin) return { status: 403, page: 'gone', msg: 'foreign', link: '/login', cookies: [], headers: {} };
        const s = await session(a.cookie);
        if (!s.ok) return { status: 303, location: '/login', cookies: [sessions.clearCookie('sid')], headers: {} };
        if (!csrfOk(s, a.headers, a.form)) return { status: 403, page: 'gone', msg: 'csrf', link: '/', cookies: s.cookies, headers: {} };
        await sessions.dropRec(s.rec);
        log.info('logout', {});
        return { status: 303, location: '/login?m=out', cookies: [sessions.clearCookie('sid')], headers: { 'clear-site-data': '"cache"' } };
    }

    /** A POST's CSRF token against the session's, in constant time. */
    function csrfOk(s, headers, form) {
        return !!(s && s.ok && S.tokenEqual(s.csrf, suppliedToken(headers, form)));
    }

    /**
     * A request without a session (s.state from session()): a GET of /ui/api/* gets 401 JSON; a cross-site
     * navigation without a cookie gets the bounce; other GETs 303 to /login?next= (with m=expired or m=changed when
     * the cookie's session ended that way); a file POST 401 at once with Connection: close; other POSTs 401 after
     * draining the body.
     */
    function unauth(a) {
        const method = String(a.method || 'GET');
        const path = String(a.path || '/');
        const h = a.headers || {};
        const back = safeNext(path + (a.search || ''));
        const m = a.state === 'expired' ? 'expired' : a.state === 'changed' ? 'changed' : '';
        const login = '/login?' + (m ? 'm=' + m + '&' : '') + 'next=' + encodeURIComponent(back);
        const cookies = a.state && a.state !== 'none' ? [sessions.clearCookie('sid')] : [];
        if (method === 'GET' || method === 'HEAD') {
            if (path.indexOf('/ui/api/') === 0) return { status: 401, json: { error: 'login' }, cookies, headers: {} };
            if ((a.state === 'none' || !a.state) && h['sec-fetch-site'] === 'cross-site' && h['sec-fetch-mode'] === 'navigate') {
                return { status: 200, page: 'bounce', html: bounceHtml(back), cookies, headers: ROBOTS };
            }
            return { status: 303, location: login, cookies, headers: {} };
        }
        const gone = { status: 401, page: 'gone', msg: 'gone', link: '/login?next=' + encodeURIComponent(safeNext(a.back || '/')), cookies, headers: {} };
        if (a.upload) gone.close = true;
        else gone.drain = true;
        return gone;
    }

    async function tick() {
        if (!(await reopen())) return;
        await sessions.maybeSave();
        await sessions.prune(pruneGen());
    }

    async function close() {
        if (ready && sessions.dirty) await sessions.save().catch(() => {});
    }

    return {
        open, session, getLogin, postLogin, postLogout, unauth, csrfOk, tick, close, refresh,
        ready: () => ready,
        logoutAll: () => sessions.dropAll(),
        owner, sessions, limiter, queue, limits: lim, names: nm
    };
}

module.exports = {
    make, safeNext, injectToken, suppliedToken, formHtml, fillTemplate, bounceHtml, msgText, wideBucket,
    LoginLimiter, Queue, LOGIN, MSG, limitsOf
};
