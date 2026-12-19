'use strict';
/**
 * ui_check.js - checks the web page's server side (server/lib/ui_web.js and the modules' data): the real
 * server/receiver.js in this process, over real HTTP on 127.0.0.1, with segments made by the real shared/rec_format.js
 * (tools/receiver_check.js' helpers). The page itself (server/web, React) is not run here: its built files are stood in
 * for by a small dist/.
 *
 *   node tools/ui_check.js [--verbose]
 *
 *   1. Behind the owner's login (Receiver 0.34.0, lib/login.js): without a session every screen 303 to /login?next=,
 *      every /ui/api/* 401 JSON (never a redirect: fetch would follow it into HTML), a tile too; the hashed assets and
 *      the icon are public (the login page needs them), index.html never.
 *   2. The files: the page (dist/index.html) on the old pages' paths with its own CSP (script-src 'self', nothing from
 *      elsewhere) and no-store; /ui/assets/<file> cached for a year; /ui/<screen> -> /<screen>; anything else under /ui
 *      is 404 (path traversal, a type it does not serve, a screen it does not have). The downloads stay the old ones.
 *   3. The data: /ui/api/app, trips, trip (numbers, the charts' columns, G-G, the report), cars, records, tg.
 *   4. No coordinates: a track as metres from its own corner, the list's shapes as 0..100; the one «на карте» link.
 *   5. The buttons: the very forms of the old pages; their redirect carries the message code the page reads back
 *      (?m=approved -> the text), and a code it does not know is never echoed.
 *   6. The old pages: ?old=1 (kept in a cookie until ?old=0) and without dist/, unchanged but for the header's
 *      «Новый вид» link, still no script; dist/ is RECV_WEB_DIR, else server/web/dist only under NODE_ENV=production.
 *   7. GET only: a POST or a PUT to /ui/api/... is refused.
 *   8. «Камеры»: cams_page.js data() (the old page's words, every country, the forms' choices); a form of the page.
 *   9. «RaceBox»: a synthetic session uploaded as the page sends it, matched with a trip: its numbers, the match in
 *      words, the charts' columns, its track in metres; the trip's JSON lists it.
 *  10. Privacy: no coordinate in the server's log.
 *  12. The login page (0.34.0): the site's look from dist/login.html (its placeholders filled and escaped, its own CSP
 *      without script, a real form for password managers, no HTML comment in it or in server/web/login.html), the plain form with ?old=1's cookie or without a build;
 *      /ui/api/app's csrf (the same token the old forms carry) and user; the page's POSTs with x-csrf-token, without
 *      it 403; the RaceBox file with the header, with _csrf as the first part (the old form), and refused before its
 *      first byte with _csrf after the file or none (racebox/tmp empty, no file listed); «Выйти» as the page sends it;
 *      an expired session: /ui/api/* 401 JSON, a screen 303 with m=expired.
 *  11. The map's tiles (lib/tiles.js, /ui/tiles/z/x/y.png) against a stub provider: behind the login; the User-Agent
 *      names the app with a contact, the site's Referer; a hit from the cache, one request for many at once; a tile that
 *      does not exist is 404; a provider's error is 502 and not cached; an expired tile asked with If-None-Match (304);
 *      the cache never past its cap; a 429 stops the asking (the cache still answers); RECV_TILES=off; bad settings
 *      refused; never a tile's z, x or y in the log.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const RC = require(path.join(ROOT, 'tools', 'receiver_check.js'));
const CS = require(path.join(ROOT, 'server', 'cams', 'settings.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

let failed = 0, passed = 0;
function ok(cond, name, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + String(detail).slice(0, 400) : '')); }
    return !!cond;
}
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

const TMP = [];
function tmpDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-check-'));
    TMP.push(d);
    return d;
}

const CAR = 'car-ui1';
const MONO = 5000000;
const LAT0 = 10.0, LON0 = 10.0;              // the RaceBox session's made-up place (open land, not a route)
// receiver_check's trip canary (its segments' positions) and the session's place: never in the page's JSON but the map link, never in a log
const COORD = /(?<![0-9])(48\.8[0-9]|2\.29[0-9]|10\.00[0-9]{2})/;
const AUTH = RC.SESSION;          // the owner's session (receiver_check request(): the login page, its cookie and token)
const LOGS = [];
let HOOK = null;

/** A stand-in for the built page: index.html, one script, one style sheet, the icon. */
function fakeDist() {
    const d = tmpDir();
    fs.mkdirSync(path.join(d, 'assets'));
    fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html><html lang="ru"><head><script type="module" src="/ui/assets/index-abc123.js"></script></head><body><div id="root"></div></body></html>');
    fs.writeFileSync(path.join(d, 'assets', 'index-abc123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(d, 'assets', 'index-abc123.css'), 'body{}');
    fs.writeFileSync(path.join(d, 'assets', 'secret.map'), '{}');
    fs.writeFileSync(path.join(d, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    // the login page as Vite makes it from server/web/login.html: its style sheet, the form, the placeholders, and a
    // note an older login.html carried (an HTML comment naming the server's internals: ui_web.js drops it, R034B-2)
    fs.writeFileSync(path.join(d, 'assets', 'login-abc123.css'), '.login{}');
    fs.writeFileSync(path.join(d, 'login.html'), '<!doctype html>\n<!--\n  server/lib/login.js fillTemplate fills the __CC_*__ placeholders\n-->\n<html lang="ru" class="dark"><head><meta charset="utf-8"><title>Вход · Cat Clusters</title>' +
        '<link rel="stylesheet" crossorigin href="/ui/assets/login-abc123.css"></head><body><main class="login"><h1>Вход</h1><p class="msg __CC_MSG_HIDDEN__" role="alert">__CC_MSG__</p>' +
        '<form method="post" action="/login" class="login-form"><input type="hidden" name="_csrf" value="__CC_CSRF__" /><input type="hidden" name="next" value="__CC_NEXT__" />' +
        '<input id="user" name="user" type="text" autocomplete="username" value="__CC_USER__" /><input id="pass" name="pass" type="password" autocomplete="current-password" />' +
        '<button type="submit">Войти</button></form></main></body></html>');
    fs.writeFileSync(path.join(d, '.env'), 'X=1');
    return d;
}

async function start(dir, extraEnv, over) {
    const R = require(path.join(ROOT, 'server', 'receiver.js'));
    return R.start({
        env: RC.envFor(dir, extraEnv || {}),
        over: Object.assign({ reportFirstMs: 10 * 3600000, reportHook: (h) => { HOOK = h; }, raceboxFirstMs: 10 * 3600000, scrypt: RC.SCRYPT_FAST }, over || {}),
        sink: (line) => LOGS.push(line)
    });
}

/** One finished trip of n segments at 10 Hz, its clock set, ending about agoMs ago. -> the utc of its first row. */
async function trip(srv, key, name, n, agoMs) {
    const off = Date.now() - (agoMs || 3600000) - MONO;
    for (let seq = 0; seq < n; seq++) {
        const s = RC.segment({ car: CAR, trip: name, seq, tripMono0: MONO, mono0: MONO + seq * 60000, off, final: seq === n - 1 });
        const r = await RC.upload(srv, key, s);
        if (r.status !== 201) throw new Error('upload ' + r.status + ' ' + r.text);
    }
    return MONO + off;
}

/** A RaceBox CSV (25 Hz) over [u0, u0 + durS) of receiver_check's trip profile, its clock lagS ahead of the car's. */
function raceboxCsv(u0, durS, lagS) {
    let s = 'Record,Time,Latitude,Longitude,Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,GyroY,GyroZ\r\n';
    for (let i = 0; i < durS * 25; i++) {
        const t = i * 0.04;
        const v = 60 + 40 * Math.sin(t / 30), dm = 16.6667 * t;
        const lat = LAT0 + dm * Math.SQRT1_2 / 111320, lon = LON0 + dm * Math.SQRT1_2 / (111320 * Math.cos(LAT0 * Math.PI / 180));
        s += (i + 1) + ',' + new Date(u0 + lagS * 1000 + t * 1000).toISOString() + ',' + lat.toFixed(7) + ',' + lon.toFixed(7) + ',35.0,' + v.toFixed(2) + ',' +
            (0.3 * Math.cos(t / 30)).toFixed(3) + ',' + (0.4 * Math.sin(t / 7)).toFixed(3) + ',1.000,0,0.10,-0.20,0.00\r\n';
    }
    return s;
}

/**
 * A RaceBox file as the page sends it (multipart). o.first / o.after: fields before / after the file part (the old
 * form's _csrf comes first); o.headers: more headers (x-csrf-token: null leaves the session's header out).
 */
function upFile(srv, name, data, o) {
    const x = o || {};
    const b = '----uicheck' + crypto.randomBytes(6).toString('hex');
    const field = (k, v) => Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + v + '\r\n');
    const parts = Object.keys(x.first || {}).map((k) => field(k, x.first[k]));
    parts.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="file"; filename="' + name + '"\r\nContent-Type: text/csv\r\n\r\n'), Buffer.from(data), Buffer.from('\r\n'));
    Object.keys(x.after || {}).forEach((k) => parts.push(field(k, x.after[k])));
    parts.push(Buffer.from('--' + b + '--\r\n'));
    return RC.request(srv, { method: 'POST', path: '/racebox/upload', body: Buffer.concat(parts), headers: Object.assign({ authorization: AUTH, 'content-type': 'multipart/form-data; boundary=' + b, origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' }, x.headers || {}) });
}

/** Pairing as the owner does it with the page: the window, the car's request, its code read from /ui/api/cars, «Принять». */
async function pairCar(srv, car, key) {
    await RC.formPost(srv, '/cars/open');
    const pr = await RC.request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ car, key_sha256: RC.shaHex(key), app: '0.34.0' }) });
    const c = await RC.request(srv, { path: '/ui/api/cars', headers: { authorization: AUTH } });
    const p = c.json && c.json.pending.find((x) => x.code === (pr.json && pr.json.code));
    const r = await RC.formPost(srv, '/cars/approve', { id: p ? p.id : '' });
    if (r.headers.location !== '/cars?m=approved') throw new Error('pairing: ' + r.status + ' ' + r.headers.location);
}

const get = (srv, p, headers) => RC.request(srv, { path: p, headers: Object.assign({ authorization: AUTH }, headers || {}) });
const noAuth = (srv, p, method) => RC.request(srv, { method: method || 'GET', path: p });
const isPage = (r) => r.status === 200 && /^text\/html/.test(String(r.headers['content-type'])) && r.text.indexOf('<div id="root">') > 0;
const isOld = (r) => r.status === 200 && r.text.indexOf('<header>') > 0 && r.text.indexOf('<div id="root">') < 0;

/** A tile provider on 127.0.0.1: a 1 KiB «PNG», its ETag, the headers it got; y 999: 500, x 777: 429, y 555: max-age=0. */
function stubProvider() {
    const seen = [];
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(1016, 7)]);
    const srv = http.createServer((req, res) => {
        const m = /^\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(req.url);
        seen.push({ url: req.url, ua: req.headers['user-agent'], referer: req.headers.referer, inm: req.headers['if-none-match'] });
        if (!m) { res.writeHead(404); return res.end(); }
        if (m[3] === '999') { res.writeHead(500); return res.end('no'); }
        if (m[2] === '777') { res.writeHead(429); return res.end('slow down'); }
        const etag = '"t-' + m[1] + '-' + m[2] + '-' + m[3] + '"';
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'max-age=86400' }); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, etag, 'cache-control': m[3] === '555' ? 'max-age=0' : 'max-age=604800' });
        res.end(png);
    });
    return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, port: srv.address().port, png })));
}

const tileFiles = (dir) => {
    const out = [];
    const walk = (p) => { let l = []; try { l = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { return; } l.forEach((d) => { const f = path.join(p, d.name); if (d.isDirectory()) walk(f); else out.push(f); }); };
    walk(dir);
    return out;
};

async function checkTiles() {
    const stub = await stubProvider();
    const url = 'http://127.0.0.1:' + stub.port + '/{z}/{x}/{y}.png';
    const R = require(path.join(ROOT, 'server', 'receiver.js'));
    const dir = tmpDir();
    const logFrom = LOGS.length;
    // with a build: the public files (publicFile) are on, and a tile must still not be one of them
    const srv = await R.start({ env: RC.envFor(dir, { RECV_DOMAIN: 'rec.test.example', RECV_TILES_CONTACT: 'ops@example.invalid', RECV_WEB_DIR: fakeDist() }), over: { tilesUrl: url, tilesMaxBytes: 12000, scrypt: RC.SCRYPT_FAST }, sink: (line) => LOGS.push(line) });
    try {
        let r = await noAuth(srv, '/ui/tiles/1/0/0.png');
        ok(r.status === 303 && /^\/login\?next=/.test(String(r.headers.location)) && stub.seen.length === 0, '11 a tile without a session: 303 to the login page, the provider not asked (the tile proxy is behind the session)', r.status);
        r = await get(srv, '/ui/api/app');
        ok(r.json && r.json.tiles === true, '11 /ui/api/app: tiles on', r.text.slice(0, 120));
        r = await get(srv, '/ui/tiles/17/70123/45321.png');
        const s0 = stub.seen[0] || {};
        ok(r.status === 200 && r.headers['content-type'] === 'image/png' && r.buf.length === stub.png.length && stub.seen.length === 1 && s0.url === '/17/70123/45321.png',
            '11 a tile: asked once from the provider, given as image/png', r.status + ' ' + JSON.stringify(stub.seen));
        ok(/^catrec-tiles\/\d+\.\d+\.\d+ \(\+ops@example\.invalid\)$/.test(String(s0.ua)) && s0.referer === 'https://rec.test.example/',
            '11 ... its User-Agent names the app with a contact (RECV_TILES_CONTACT), its Referer is the site (the provider\'s policy)', s0.ua + ' | ' + s0.referer);
        ok(/private, max-age=86400/.test(String(r.headers['cache-control'])) && /default-src 'none'/.test(String(r.headers['content-security-policy'])), '11 ... the browser keeps it a day, the page\'s CSP', r.headers['cache-control']);
        r = await get(srv, '/ui/tiles/17/70123/45321.png');
        ok(r.status === 200 && r.buf.length === stub.png.length && stub.seen.length === 1, '11 ... the second time from the cache (the provider not asked again)', stub.seen.length);
        const many = await Promise.all([1, 2, 3, 4, 5].map(() => get(srv, '/ui/tiles/16/30000/20000.png')));
        ok(many.every((x) => x.status === 200) && stub.seen.filter((x) => x.url === '/16/30000/20000.png').length === 1, '11 five at once of a new tile: one request to the provider', stub.seen.length);
        for (const p of ['/ui/tiles/20/0/0.png', '/ui/tiles/2/4/0.png', '/ui/tiles/2/0/4.png', '/ui/tiles/1/0/0.jpg', '/ui/tiles/1/../0.png', '/ui/tiles/01a/0/0.png', '/ui/tiles/1/0/0', '/ui/tiles/-1/0/0.png']) {
            const n = stub.seen.length;
            r = await get(srv, p);
            ok(r.status === 404 && stub.seen.length === n, '11 not a tile: ' + p + ' -> 404, the provider not asked', r.status);
        }
        r = await get(srv, '/ui/tiles/10/5/999.png');
        ok(r.status === 502 && !fs.existsSync(path.join(dir, 'tiles', '10', '5', '999.png')), '11 the provider\'s 500: 502, nothing cached', r.status);
        // an expired tile: asked again with its ETag, the provider says 304, the cached one answers
        r = await get(srv, '/ui/tiles/12/100/555.png');
        const meta = path.join(dir, 'tiles', '12', '100', '555.json');
        const m0 = JSON.parse(fs.readFileSync(meta, 'utf8'));
        ok(r.status === 200 && m0.exp - Date.now() > 3500000 && m0.exp - Date.now() < 3700000 && m0.etag === '"t-12-100-555"', '11 max-age=0 kept an hour at least (never asked more often), its ETag kept', JSON.stringify(m0));
        fs.writeFileSync(meta, JSON.stringify(Object.assign(m0, { exp: Date.now() - 1000 })));
        r = await get(srv, '/ui/tiles/12/100/555.png');
        const last = stub.seen[stub.seen.length - 1];
        ok(r.status === 200 && r.buf.length === stub.png.length && last.url === '/12/100/555.png' && last.inm === '"t-12-100-555"' && JSON.parse(fs.readFileSync(meta, 'utf8')).exp > Date.now() + 3600000,
            '11 ... expired: asked with If-None-Match, 304, the cached tile given and its time renewed', JSON.stringify(last));
        // the cap: 12 000 bytes; each tile is 1 KiB and its .json: past the cap the oldest go to 80 %
        for (let i = 0; i < 20; i++) await get(srv, '/ui/tiles/15/' + (1000 + i) + '/2000.png');
        await new Promise((res) => setTimeout(res, 200));
        const bytes = tileFiles(path.join(dir, 'tiles')).filter((f) => !/[\\/]tmp[\\/]/.test(f)).reduce((a, f) => a + fs.statSync(f).size, 0);
        ok(bytes <= 12000 && bytes > 4000 && fs.existsSync(path.join(dir, 'tiles', '15', '1019', '2000.png')) && !fs.existsSync(path.join(dir, 'tiles', '15', '1000', '2000.png')),
            '11 the cache never past its cap (12 000 bytes here): the least recently used went, the newest stayed', bytes);
        // a 429: no more asking for an hour, the cache still answers
        r = await get(srv, '/ui/tiles/14/777/1.png');
        const n429 = stub.seen.length;
        const a2 = await get(srv, '/ui/tiles/14/9/9.png'), b2 = await get(srv, '/ui/tiles/15/1019/2000.png');
        ok(r.status === 503 && a2.status === 503 && stub.seen.length === n429 && b2.status === 200, '11 the provider\'s 429: 503, nothing asked for an hour, the cached tiles still given', [r.status, a2.status, b2.status, stub.seen.length - n429].join(' '));
    } finally {
        await srv.close();
    }
    const lines = LOGS.slice(logFrom);
    const sum = lines.map((l) => { try { return JSON.parse(l); } catch (e) { return {}; } }).find((o) => o.ev === 'tiles');
    ok(sum && sum.hits === 2 && sum.misses === 23 && sum.renewed === 1 && sum.fails >= 1 && typeof sum.files === 'number' && typeof sum.mb === 'number', '11 the log: one line of counts at the close', JSON.stringify(sum));
    const leak = lines.filter((l) => /70123|45321|30000|\/ui\/tiles|"(z|x|y)":/.test(l));
    ok(lines.some((l) => /"ev":"tiles_blocked".*"status":429/.test(l)) && !leak.length, '11 ... a 429 logged with its status only; never a tile\'s z, x or y in ' + lines.length + ' lines', leak[0]);
    // RECV_TILES=off; bad settings
    const off = await R.start({ env: RC.envFor(tmpDir(), { RECV_TILES: 'off' }), over: { tilesUrl: url, scrypt: RC.SCRYPT_FAST }, sink: () => {} });
    try {
        const n = stub.seen.length;
        let r = await get(off, '/ui/tiles/1/0/0.png');
        const a = await get(off, '/ui/api/app');
        ok(r.status === 404 && stub.seen.length === n && a.json && a.json.tiles === false, '11 RECV_TILES=off: no tile, nothing asked, /ui/api/app says so (the page draws the track alone)', r.status + ' ' + a.text.slice(0, 120));
    } finally {
        await off.close();
    }
    for (const [env, re] of [[{ RECV_TILES_URL: 'http://tile.example/{z}/{x}/{y}.png' }, /RECV_TILES_URL/], [{ RECV_TILES_URL: 'https://tile.example/tiles.png' }, /RECV_TILES_URL/], [{ RECV_TILES_CONTACT: 'not a contact' }, /RECV_TILES_CONTACT/], [{ RECV_TILES_MAX_MB: '5' }, /RECV_TILES_MAX_MB/]]) {
        let err = null;
        try { const x = await R.start({ env: RC.envFor(tmpDir(), env), sink: () => {} }); await x.close(); } catch (e) { err = e; }
        ok(err && err.code === 'config' && re.test(err.message), '11 refused: ' + JSON.stringify(env), err && err.message);
    }
    stub.srv.close();
}

/* ---------------- 12. the login page and the page's tokens (Receiver 0.34.0) ---------------- */

const cookieVal = (r, name) => RC.setCookie(r, name);
const tokensIn = (html) => (html.match(/<input type="hidden" name="_csrf" value="([A-Za-z0-9_-]{43})">/g) || []).map((x) => x.slice(-45, -2));
const rbTmp = (dir) => { try { return fs.readdirSync(path.join(dir, 'racebox', 'tmp')); } catch (e) { return []; } };

async function checkLogin() {
    const web = fakeDist();
    const dir = tmpDir();
    let vnow = Date.UTC(2026, 11, 19, 9, 0, 0);
    const srv = await start(dir, { RECV_WEB_DIR: web }, { now: () => vnow });
    const nm = srv.auth.names;
    try {
        // the site's look: dist/login.html filled
        let r = await noAuth(srv, '/login?next=' + encodeURIComponent('/cars"><script>alert(1)</script>'));
        const csp = String(r.headers['content-security-policy'] || '');
        const pre = cookieVal(r, nm.pre);
        const formTok = (/name="_csrf" value="([^"]*)"/.exec(r.text) || [])[1];
        ok(r.status === 200 && /<main class="login">/.test(r.text) && /login-abc123\.css/.test(r.text) && r.text.indexOf('__CC_') < 0, '12 /login: the site\'s look (dist/login.html), every placeholder filled', r.status + ' ' + r.text.slice(0, 120));
        ok(r.text.indexOf('<!--') < 0 && r.text.indexOf('fillTemplate') < 0 && r.text.indexOf('server/lib') < 0 && /^<!doctype html>\n<html lang="ru"/.test(r.text),
            '12 ... no HTML comment in what any visitor gets (a note naming the server\'s internals dropped, R034B-2)', r.text.slice(0, 120));
        const srcLogin = fs.readFileSync(path.join(__dirname, '..', 'server', 'web', 'login.html'), 'utf8');
        ok(srcLogin.indexOf('<!--') < 0 && (srcLogin.match(/__CC_[A-Z_]+__/g) || []).sort().join(',') === '__CC_CSRF__,__CC_MSG_HIDDEN__,__CC_MSG__,__CC_NEXT__,__CC_USER__',
            '12 server/web/login.html: no HTML comment (its notes live in vite.config.ts), only the five placeholders', (srcLogin.match(/__CC_[A-Z_*]+__/g) || []).join(','));
        ok(/^default-src 'none'/.test(csp) && !/script-src/.test(csp) && /style-src 'self'/.test(csp) && /font-src 'self'/.test(csp) && /form-action 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp),
            '12 ... its own CSP: no script at all, styles and fonts from this site', csp);
        const setPre = String([].concat(r.headers['set-cookie'] || []).find((c) => c.indexOf(nm.pre + '=') === 0) || '');
        ok(pre && pre === formTok && /HttpOnly/.test(setPre) && /Secure/.test(setPre) && /SameSite=Strict/.test(setPre) && /Path=\//.test(setPre) && /Max-Age=3600/.test(setPre) && nm.pre === '__Host-cc_pre',
            '12 ... __Host-cc_pre (HttpOnly, Secure, SameSite=Strict, an hour) is the form\'s _csrf', setPre);
        ok(/name="next" value="\/cars%22%3E%3Cscript%3Ealert\(1\)%3C\/script%3E"/.test(r.text) && r.text.indexOf('<script>') < 0, '12 ... an injected next comes back as a path, escaped', (/name="next" value="[^"]*"/.exec(r.text) || [''])[0]);
        ok(/autocomplete="username"/.test(r.text) && /type="password"[^>]*autocomplete="current-password"/.test(r.text) && /<form method="post" action="\/login"/.test(r.text) && /class="msg hidden"/.test(r.text) && r.text.indexOf('<header>') < 0,
            '12 ... a real form for password managers (username, current-password), no message, no site header');
        r = await noAuth(srv, '/login?m=expired');
        ok(/class="msg "/.test(r.text) && /Сессия закончилась/.test(r.text), '12 ... ?m=expired: the message shown', (/<p class="msg[^]*?<\/p>/.exec(r.text) || [''])[0]);
        r = await RC.request(srv, { path: '/login', headers: { cookie: 'cc_view=old' } });
        ok(r.status === 200 && /<form method="post" action="\/login" class="login">/.test(r.text) && r.text.indexOf('<header>') < 0 && /style-src 'unsafe-inline'/.test(String(r.headers['content-security-policy'])) && r.text.indexOf('<script') < 0,
            '12 with ?old=1\'s cookie: the plain form (the old pages\' style, no header, no script)', r.status);
        // log in: the session, /ui/api/app's token = the old forms' token
        const l = await RC.login(srv, { next: '/cams' });
        const setSid = String([].concat(l.r.headers['set-cookie'] || []).find((c) => c.indexOf(nm.sid + '=') === 0) || '');
        ok(l.r.status === 303 && l.r.headers.location === '/cams' && /^__Host-cc_sid=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/.test(setSid) && cookieVal(l.r, nm.pre) === '',
            '12 the login: 303 to next, __Host-cc_sid (43 characters, 30 days, HttpOnly, Secure, Strict), the form\'s cookie cleared', setSid);
        r = await RC.request(srv, { path: '/ui/api/app', headers: { cookie: l.cookie } });
        ok(r.json && /^[A-Za-z0-9_-]{43}$/.test(String(r.json.csrf)) && r.json.user === 'owner', '12 /ui/api/app: the session\'s csrf (43 characters) and user', r.text.slice(-90));
        const csrf = r.json && r.json.csrf;
        r = await RC.request(srv, { path: '/cams?old=1', headers: { cookie: l.cookie } });
        const toks = tokensIn(r.text), forms = (r.text.match(/<form method="post"/g) || []).length;
        ok(forms >= 5 && toks.length === forms && toks.every((t) => t === csrf), '12 ... the very token every form of the old /cams carries (' + forms + ' forms)', toks.length + '/' + forms);
        // the page's POSTs: x-csrf-token
        const same = { origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' };
        r = await RC.request(srv, { method: 'POST', path: '/cars/open', headers: Object.assign({ cookie: l.cookie, 'x-csrf-token': csrf }, same), body: '' });
        ok(r.status === 303 && r.headers.location === '/cars?m=open', '12 a button with x-csrf-token: done (303 ?m=open)', r.status + ' ' + r.headers.location);
        r = await RC.request(srv, { method: 'POST', path: '/cars/close', headers: Object.assign({ cookie: l.cookie }, same), body: '' });
        ok(r.status === 403 && srv.keys.windowLeft() > 0 && /страница устарела/.test(r.text), '12 ... without it: 403, nothing done (the window still open)', r.status);
        r = await RC.request(srv, { method: 'POST', path: '/cars/close', headers: Object.assign({ cookie: l.cookie, 'x-csrf-token': csrf.slice(1) + 'A' }, same), body: '' });
        ok(r.status === 403 && srv.keys.windowLeft() > 0, '12 ... with a wrong one: 403, nothing done', r.status);
        // the RaceBox file
        const key = RC.newKey();
        await pairCar(srv, CAR, key);
        const u0 = await trip(srv, key, '20261219-0700-ui0004', 8, 3 * 3600000);
        const csv = raceboxCsv(u0 + 20000, 60, 1.3);
        const listed = async () => { const x = await RC.request(srv, { path: '/ui/api/racebox', headers: { cookie: l.cookie } }); return x.json ? x.json.files.length : -1; };
        r = await upFile(srv, 'NoToken.csv', csv, { headers: { authorization: null, cookie: l.cookie } });
        ok(r.status === 403 && r.headers.connection === 'close' && rbTmp(dir).length === 0 && await listed() === 0, '12 a file with no token at all: 403 before its first byte (Connection: close), racebox/tmp empty, no file', r.status + ' ' + rbTmp(dir).join(','));
        r = await upFile(srv, 'After.csv', csv, { after: { _csrf: csrf }, headers: { authorization: null, cookie: l.cookie } });
        ok(r.status === 403 && rbTmp(dir).length === 0 && await listed() === 0, '12 ... _csrf after the file part: 403, nothing written', r.status);
        r = await upFile(srv, 'Wrong.csv', csv, { first: { _csrf: 'A'.repeat(43) }, headers: { authorization: null, cookie: l.cookie } });
        ok(r.status === 403 && rbTmp(dir).length === 0 && await listed() === 0, '12 ... a wrong _csrf first: 403, nothing written', r.status);
        r = await upFile(srv, 'First.csv', csv, { first: { _csrf: csrf }, headers: { authorization: null, cookie: l.cookie } });
        ok(r.status === 303 && /\?m=ok$/.test(String(r.headers.location)) && await listed() === 1, '12 ... the old form\'s way, _csrf as the first part: taken', r.status + ' ' + r.headers.location);
        r = await upFile(srv, 'Header.csv', raceboxCsv(u0 + 120000, 60, 1.3), { headers: { authorization: null, cookie: l.cookie, 'x-csrf-token': csrf } });
        ok(r.status === 303 && /\?m=ok$/.test(String(r.headers.location)) && await listed() === 2, '12 ... the new page\'s way, x-csrf-token: taken', r.status + ' ' + r.headers.location);
        // «Выйти» as the page sends it (a form with _csrf)
        r = await RC.request(srv, { method: 'POST', path: '/logout', headers: Object.assign({ cookie: l.cookie }, same), body: '_csrf=' + csrf });
        ok(r.status === 303 && r.headers.location === '/login?m=out' && cookieVal(r, nm.sid) === '' && r.headers['clear-site-data'] === '"cache"', '12 «Выйти»: 303 /login?m=out, the cookie cleared, Clear-Site-Data', r.status + ' ' + r.headers.location);
        r = await RC.request(srv, { path: '/ui/api/app', headers: { cookie: l.cookie } });
        ok(r.status === 401 && r.json && r.json.error === 'login', '12 ... afterwards /ui/api/app: 401 JSON', r.status);
        // an expired session: /ui/api/* 401 JSON, never a 303; a screen 303 with m=expired
        const l2 = await RC.login(srv);
        vnow += 31 * 86400000;
        r = await RC.request(srv, { path: '/ui/api/trips', headers: { cookie: l2.cookie } });
        ok(r.status === 401 && r.json && r.json.error === 'login' && cookieVal(r, nm.sid) === '', '12 30 days without a visit: /ui/api/trips 401 JSON (not a 303), the cookie cleared', r.status + ' ' + r.text.slice(0, 60));
        const l3 = await RC.login(srv);
        vnow += 31 * 86400000;
        r = await RC.request(srv, { path: '/racebox', headers: { cookie: l3.cookie } });
        ok(r.status === 303 && r.headers.location === '/login?m=expired&next=%2Fracebox', '12 ... a screen: 303 /login?m=expired&next=', r.status + ' ' + r.headers.location);
    } finally {
        await srv.close();
    }
    // the plain form when there is no build
    const srv2 = await start(tmpDir(), { RECV_WEB_DIR: path.join(tmpDir(), 'none') });
    try {
        const r = await noAuth(srv2, '/login');
        ok(r.status === 200 && /<form method="post" action="\/login" class="login">/.test(r.text) && /autocomplete="current-password"/.test(r.text) && r.text.indexOf('<header>') < 0, '12 without a build: the plain form', r.status);
        const x = await noAuth(srv2, '/ui/favicon.svg');
        ok(x.status === 404 && x.text.indexOf('<header>') < 0, '12 ... no build: /ui/favicon.svg is not there (404)', x.status);
    } finally {
        await srv2.close();
    }
}

async function main() {
    const t0 = Date.now();
    const dir = tmpDir();
    const web = fakeDist();
    const srv = await start(dir, { RECV_WEB_DIR: web });
    const T1 = '20261218-1000-ui0001', T2 = '20261218-1200-ui0002', T3 = '20261218-0700-ui0003';
    const QRU = { ok: 'совпало', low: 'неточно', clock: 'по часам машины', bad: 'не совпало' };
    try {
        /* 1. the login */
        for (const p of ['/', '/cars', '/cams', '/racebox', '/ui/', '/t/' + CAR + '/' + T1, '/ui/api/app', '/ui/api/trips', '/ui/api/trip?car=' + CAR + '&trip=x', '/ui/api/cars', '/ui/api/records', '/ui/api/tg',
            '/ui/api/cams', '/ui/api/racebox', '/ui/api/racebox/file?car=' + CAR + '&id=x']) {
            const r = await noAuth(srv, p);
            const api = p.indexOf('/ui/api/') === 0;
            ok(!r.headers['www-authenticate'] && r.text.indexOf('<div id="root">') < 0 && (api ? r.status === 401 && r.json && r.json.error === 'login' && /^application\/json/.test(r.headers['content-type'])
                : r.status === 303 && r.headers.location === '/login?next=' + encodeURIComponent(p)), '1 without a session: ' + p + (api ? ' -> 401 JSON {"error":"login"}' : ' -> 303 /login?next='), r.status + ' ' + (r.headers.location || r.text.slice(0, 60)));
        }
        for (const p of ['/ui/assets/index-abc123.js', '/ui/assets/login-abc123.css', '/ui/favicon.svg']) {
            const r = await noAuth(srv, p);
            ok(r.status === 200 && !r.headers['set-cookie'], '1 public without a session (the login page needs them): ' + p, r.status);
        }
        for (const p of ['/ui/assets/secret.map', '/ui/assets/missing-1.js', '/ui/assets/..%2findex.html']) {
            const r = await noAuth(srv, p);
            ok(r.status === 404 && r.text.indexOf('<header>') < 0, '1 ... but only real assets: ' + p + ' -> 404 (no site header for a visitor without a session)', r.status);
        }
        for (const p of ['/ui/index.html', '/ui/.env', '/ui/site.webmanifest']) {
            const r = await noAuth(srv, p);
            ok(r.status === 303 && r.text.indexOf('<div id="root">') < 0, '1 ... index.html and the rest of /ui stay behind the session: ' + p, r.status);
        }

        /* 2. the files */
        let r = await get(srv, '/');
        const csp = String(r.headers['content-security-policy'] || '');
        ok(isPage(r), '2 /: dist/index.html as text/html', r.status + ' ' + r.headers['content-type']);
        ok(/script-src 'self'/.test(csp) && /default-src 'none'/.test(csp) && /connect-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/https?:|\*/.test(csp),
            '2 ... its CSP: scripts, styles and data from this site only, never framed', csp);
        ok(/no-store/.test(String(r.headers['cache-control'])) && r.headers['x-frame-options'] === 'DENY' && r.headers['x-content-type-options'] === 'nosniff', '2 ... no-store, DENY, nosniff', JSON.stringify(r.headers));
        for (const p of ['/t/' + CAR + '/' + T1, '/cars', '/records', '/tg', '/cams', '/racebox', '/racebox/' + CAR + '/rb20261218T100000-abcdef']) {
            r = await get(srv, p);
            ok(isPage(r), '2 the screen ' + p + ' -> the page (it routes itself)', r.status + ' ' + r.text.slice(0, 60));
        }
        for (const [p, to] of [['/ui', '/'], ['/ui/', '/'], ['/ui/cars', '/cars'], ['/ui/t/' + CAR + '/' + T1, '/t/' + CAR + '/' + T1], ['/ui/racebox', '/racebox']]) {
            r = await get(srv, p);
            ok(r.status === 303 && r.headers.location === to, '2 step A\'s address ' + p + ' -> ' + to, r.status + ' ' + r.headers.location);
        }
        r = await get(srv, '/ui/assets/index-abc123.js');
        ok(r.status === 200 && /^text\/javascript/.test(r.headers['content-type']) && /immutable/.test(String(r.headers['cache-control'])) && r.text === 'console.log(1)',
            '2 /ui/assets/<hashed>.js: the file, cached for a year', r.status + ' ' + r.headers['cache-control']);
        r = await get(srv, '/ui/favicon.svg');
        ok(r.status === 200 && r.headers['content-type'] === 'image/svg+xml', '2 /ui/favicon.svg', r.status);
        for (const p of ['/ui/assets/..%2f..%2f..%2fserver%2freceiver.js', '/ui/assets/../index.html', '/ui/assets/secret.map', '/ui/.env', '/ui/assets/.env',
            '/ui/index.html', '/ui/assets/missing-1.js', '/ui/nope', '/ui/t/' + CAR, '/ui/t/../../etc/passwd', '/ui/api/unknown', '/ui/assets/', '/nope', '/t/' + CAR]) {
            r = await get(srv, p);
            ok(r.status === 404, '2 not served: ' + p + ' -> 404', r.status + ' ' + r.text.slice(0, 80));
        }

        /* 3. the data */
        const key = RC.newKey();
        await pairCar(srv, CAR, key);
        await trip(srv, key, T1, 3);
        await trip(srv, key, T2, 1, 1800000);
        r = await get(srv, '/t/' + CAR + '/' + T1 + '.csv');
        ok(r.status === 200 && /^text\/csv/.test(r.headers['content-type']) && /^utc_ms,time,mono_ms,fresh,/.test(r.text), '2 the downloads stay the old ones: /t/<car>/<trip>.csv', r.status + ' ' + r.headers['content-type']);
        r = await get(srv, '/ui/api/app');
        ok(r.status === 200 && /^application\/json/.test(r.headers['content-type']) && r.json && r.json.built === true && r.json.modules && r.json.modules.reports === true && r.json.modules.racebox === true &&
            r.json.modules.cams === true && typeof r.json.tz === 'string' && typeof r.json.version === 'string' && r.json.pending === 0, '3 /ui/api/app: version, zone, modules (cams, RaceBox, reports), pairings waiting', r.text);
        ok(/no-store/.test(String(r.headers['cache-control'])), '3 ... JSON is no-store too', r.headers['cache-control']);
        r = await get(srv, '/ui/api/trips');
        const tl = r.json && r.json.trips;
        ok(r.status === 200 && tl && tl.length === 2 && tl[0].trip === T2 && tl[1].segs === 3 && tl[1].final === true && typeof tl[1].km === 'number' &&
            tl[1].max && typeof tl[1].max.speed === 'number' && r.json.disk && r.json.disk.max > 0 && r.json.total === 2, '3 /ui/api/trips: newest first, segments, km, maxima, disk', r.text.slice(0, 300));
        const days = r.json && r.json.days;
        ok(Array.isArray(days) && days.length === 14 && days.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.day)) && days.reduce((a, x) => a + x.n, 0) === 2 &&
            typeof r.json.month.moving_ms === 'number' && r.json.month.trips === 2, '3 ... the last 14 days in RECV_TZ, the month\'s time moving', JSON.stringify(days && days.slice(-2)));
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=' + T1);
        const tj = r.json;
        ok(r.status === 200 && tj && tj.view && tj.view.segs === 3 && tj.view.timeKnown === true && tj.view.max.speed > 90 && tj.cols === 600 && tj.off !== null && Array.isArray(tj.racebox) && !tj.racebox.length,
            '3 /ui/api/trip: the numbers, no RaceBox file yet', r.text.slice(0, 300));
        const speed = tj && tj.data && tj.data.speed_kmh;
        const cols = speed ? (speed.v || speed.hi) : [];
        ok(tj && Array.isArray(tj.charts) && tj.charts[0].title === 'Скорость' && speed && cols.length === 600 && cols.filter((x) => x !== null).length > 100 &&
            tj.charts.every((c) => c.series.every((s) => tj.data[s.key])), '3 ... the charts and every charted column (600 columns)', tj && JSON.stringify(tj.charts).slice(0, 200));
        ok(tj && tj.gg && tj.gg.n === 40 && Object.keys(tj.gg.cells).length > 0, '3 ... the G-G grid', tj && JSON.stringify(tj.gg).slice(0, 100));
        ok(tj && tj.files && tj.files.csv === '/t/' + CAR + '/' + T1 + '.csv' && tj.files.gpx === '/t/' + CAR + '/' + T1 + '.gpx', '3 ... the downloads are the old ones', tj && JSON.stringify(tj.files));
        ok(tj && tj.report && (tj.report.state === 'wait' || tj.report.state === 'computing'), '3 ... the report: not yet', tj && JSON.stringify(tj.report));
        await HOOK.sweep();
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=' + T1);
        ok(r.json && r.json.report && r.json.report.state === 'ok' && Array.isArray(r.json.report.runs) && typeof r.json.report.tg === 'string' && /^Сообщение в Telegram/.test(r.json.report.tg),
            '3 ... the report after a sweep: runs, the Telegram line', r.json && JSON.stringify(r.json.report).slice(0, 300));
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=' + T1 + '&more=1');
        ok(r.status === 200 && r.json && Array.isArray(r.json.others) && r.json.others.length > 0 && r.json.others.every((c) => c.series.every((s) => r.json.data[s.key])) && !r.json.track,
            '3 ...&more=1: the other sensors\' charts and their columns only', r.text.slice(0, 200));
        for (const q of ['car=' + CAR + '&trip=20261218-9999-none01', 'car=' + CAR + '&trip=..%2f..%2fkeys', 'car=CAR&trip=' + T1, 'trip=' + T1, 'car=' + CAR]) {
            r = await get(srv, '/ui/api/trip?' + q);
            ok(r.status === 404 && r.json && r.json.error === 'not_found', '3 a trip that is not there or a bad id: ' + q + ' -> 404 JSON', r.status);
        }
        r = await get(srv, '/ui/api/records');
        ok(r.status === 200 && r.json && Array.isArray(r.json.cars) && typeof r.json.empty === 'string', '3 /ui/api/records', r.text.slice(0, 200));
        r = await get(srv, '/ui/api/tg');
        ok(r.status === 200 && r.json && r.json.on === false && r.json.why === 'off' && r.json.message === null, '3 /ui/api/tg: off', r.text.slice(0, 200));

        /* 4. no latitude or longitude but the map link */
        const tt = tj && tj.track;
        ok(tt && Array.isArray(tt.pts) && tt.pts.length > 10 && tt.pts.every((p) => p.length === 4 && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= tt.w + 1 && p[1] <= tt.h + 1),
            '4 the track: whole metres from its south-west corner', tt && JSON.stringify(tt.pts.slice(0, 3)));
        const noLink = JSON.stringify(Object.assign({}, tj, { track: Object.assign({}, tt, { osm: null, ll: null }) }));
        ok(!COORD.test(noLink) && /^https:\/\/www\.openstreetmap\.org\/\?mlat=48\.8/.test(String(tt && tt.osm)), '4 ... the coordinates only in the map\'s points and the «на карте» link', (noLink.match(/.{20}48\.8.{20}/) || [''])[0]);
        ok(tt && Array.isArray(tt.ll) && tt.ll.length === tt.pts.length && tt.ll.every((p) => p.length === 2 && Math.abs(p[0] - 48.8584) < 0.05 && Math.abs(p[1] - 2.2945) < 0.05),
            '4 ... the map\'s points: latitude and longitude of the same points, 5 decimals', tt && JSON.stringify(tt.ll.slice(0, 2)));
        r = await get(srv, '/ui/api/thumbs?car=' + CAR + '&trips=' + T1 + ',' + T2);
        const th = r.json && r.json[T1];
        ok(r.status === 200 && th && Array.isArray(th.speed) && th.speed.length === 48 && th.speed.filter((x) => x !== null).length > 30 && Math.max(...th.speed) > 90 &&
            Array.isArray(th.track) && th.track.length >= 2 && th.track.length <= 65 && th.track.every((p) => Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= 100 && p[1] <= 100) &&
            r.json[T2] && !COORD.test(r.text), '4 /ui/api/thumbs: 48 speeds, the shape in 0..100, no coordinate', r.text.slice(0, 200));
        const again = await get(srv, '/ui/api/thumbs?car=' + CAR + '&trips=' + T1);
        ok(again.json && JSON.stringify(again.json[T1]) === JSON.stringify(th), '4 ... the same from memory the second time', again.text.slice(0, 100));
        for (const q of ['car=CAR&trips=' + T1, 'car=' + CAR + '&trips=..%2fkeys', 'car=' + CAR + '&trips=' + T1 + ',bad/x']) {
            r = await get(srv, '/ui/api/thumbs?' + q);
            ok(r.status === 404, '4 ... a bad id: ' + q + ' -> 404', r.status);
        }
        r = await get(srv, '/ui/api/thumbs?car=' + CAR + '&trips=20261218-9999-none01');
        ok(r.status === 200 && r.json && r.json['20261218-9999-none01'] === null, '4 ... a trip that is not there: null', r.text);

        /* 5. the buttons */
        await RC.formPost(srv, '/cars/open');
        const pr = await RC.request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ car: 'car-ui2', key_sha256: RC.shaHex(RC.newKey()), app: '0.34.0' }) });
        r = await get(srv, '/ui/api/cars');
        const pend = r.json && r.json.pending && r.json.pending[0];
        ok(r.status === 200 && pend && pend.code === pr.json.code && /^[0-9a-f]{16}$/.test(pend.id) && r.json.left > 0 && r.json.pair === 'on' && r.json.cars.some((c) => c.car === CAR && c.keys.length === 1),
            '5 /ui/api/cars: the window open, the request with its code, the cars and keys', r.text.slice(0, 300));
        r = await RC.formPost(srv, '/cars/approve', { id: pend ? pend.id : '' });
        ok(r.status === 303 && r.headers.location === '/cars?m=approved', '5 «Принять» as the page sends it: the old form, the redirect with the code', r.status + ' ' + r.headers.location);
        r = await get(srv, '/cars?m=approved');
        ok(isPage(r), '5 ... where it redirects is the page now (it reads the code)', r.status);
        r = await get(srv, '/ui/api/cars?m=approved');
        ok(r.json && r.json.message === 'Машина подключена. Сопряжение закрыто.' && r.json.pending.length === 0 && r.json.left === 0, '5 ... /ui/api/cars?m=approved: its text, nothing waiting', r.text.slice(0, 200));
        r = await RC.formPost(srv, '/cars/approve', { id: 'abcdef0123456789' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
        ok(r.status === 403, '5 ... a button from another site is refused as before', r.status);
        for (const m of ['%3Cscript%3E', 'constructor', '__proto__', 'toString']) {
            const a = await get(srv, '/ui/api/cars?m=' + m), b = await get(srv, '/ui/api/tg?m=' + m), c = await get(srv, '/ui/api/cams?m=' + m), d = await get(srv, '/ui/api/racebox?m=' + m);
            ok(a.json && a.json.message === null && b.json && b.json.message === null && c.json && c.json.message === null && d.json && d.json.message === null,
                '5 a code it does not know is never echoed (cars, tg, cams, racebox): ' + m, [a, b, c, d].map((x) => x.text.slice(0, 60)).join(' | '));
            const old = await get(srv, '/cams?old=1&m=' + m);
            ok(old.status === 200 && old.text.indexOf('function') < 0 && old.text.indexOf('[native code]') < 0, '5 ... nor on the old /cams (it printed a function before): ' + m, old.text.slice(old.text.indexOf('<h1>'), old.text.indexOf('<h1>') + 120));
        }
        r = await RC.formPost(srv, '/tg/code');
        ok(r.status === 303 && /^\/tg\?m=/.test(r.headers.location), '5 «Получить код» as the page sends it', r.status + ' ' + r.headers.location);

        /* 6. the old pages */
        r = await get(srv, '/?old=1');
        const cookie = String([].concat(r.headers['set-cookie'] || []).find((c) => /^cc_view=/.test(c)) || '');
        ok(isOld(r) && /^cc_view=old;/.test(cookie) && /HttpOnly/.test(cookie) && /SameSite=Lax/.test(cookie) && /Path=\//.test(cookie),
            '6 /?old=1: the old trip list, the wish kept in a cookie', r.status + ' ' + cookie);
        ok(/<a href="\/cars">Машины и сопряжение<\/a><a href="\/\?old=0">Новый вид<\/a><form method="post" action="\/logout"><input type="hidden" name="_csrf" value="[A-Za-z0-9_-]{43}"><button type="submit">Выйти<\/button><\/form><\/header>/.test(r.text) && r.text.indexOf('<script') < 0,
            '6 ... «Новый вид» in its header (-> /?old=0), then «Выйти» (a form with the session\'s token), still no script', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
        for (const p of ['/t/' + CAR + '/' + T1, '/cams', '/racebox', '/records', '/tg', '/cars']) {
            r = await get(srv, p, { cookie: 'x=1; cc_view=old' });
            ok(isOld(r) && r.text.indexOf('<script') < 0, '6 ... with the cookie ' + p + ' is the old page', r.status + ' ' + r.text.slice(0, 80));
        }
        r = await get(srv, '/?old=0', { cookie: 'cc_view=old' });
        ok(isPage(r) && /^cc_view=;.*Max-Age=0/.test(String([].concat(r.headers['set-cookie'] || []).find((c) => /^cc_view=/.test(c)) || '')), '6 /?old=0: the page again, the cookie cleared', r.status + ' ' + r.headers['set-cookie']);
        r = await get(srv, '/', { cookie: 'cc_view=older' });
        ok(isPage(r), '6 ... another value of the cookie is not the wish', r.status);

        /* 7. GET only */
        for (const m of ['POST', 'PUT', 'DELETE']) {
            r = await RC.request(srv, { method: m, path: '/ui/api/trips', headers: { authorization: AUTH, 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port }, body: '' });
            ok(r.status === 405, '7 ' + m + ' /ui/api/trips -> 405', r.status);
        }

        /* 8. «Камеры» */
        r = await get(srv, '/ui/api/cams');
        const cj = r.json;
        ok(r.status === 200 && cj && cj.countries.length === CS.COUNTRIES.length && cj.sources.length === CS.SOURCES.length && Array.isArray(cj.lines) && cj.lines.some((l) => /Сборщик камер ещё не отвечал/.test(l.text)) &&
            cj.choices.modes.length === CS.MODES.length && cj.choices.types.length === CS.TYPES.length && Array.isArray(cj.footer) && /OpenStreetMap/.test(cj.footer[0]),
            '8 /ui/api/cams: every country and source, the state line in the old page\'s words, the forms\' choices, the footer', r.text.slice(0, 300));
        const rs = cj && cj.countries.find((c) => c.cc === 'RS');
        const f = { cs: CS.COUNTRIES.map((c) => c.cc).join(',') };
        cj.countries.forEach((c) => { f['m_' + c.cc] = c.cc === 'RS' ? 'zone' : c.mode; if (c.mobile) f['b_' + c.cc] = '1'; if (c.fetch) f['f_' + c.cc] = '1'; });
        r = await RC.formPost(srv, '/cams/modes', f);
        ok(r.status === 303 && r.headers.location === '/cams?m=saved#saved', '8 «Страны» saved as the page sends it: the old form, the redirect with the code', r.status + ' ' + r.headers.location);
        r = await get(srv, '/ui/api/cams?m=saved');
        const rs2 = r.json && r.json.countries.find((c) => c.cc === 'RS');
        ok(rs && rs.mode !== 'zone' && rs2 && rs2.mode === 'zone' && r.json.message && r.json.message.tone === 'muted' && /^Сохранено/.test(r.json.message.text),
            '8 ... Serbia «Только зона» now, the message in the old page\'s words', r.text.slice(0, 200));
        r = await get(srv, '/ui/api/cams?m=e_point');
        ok(r.json && r.json.message && r.json.message.tone === 'warn' && /^Координаты/.test(r.json.message.text), '8 ... an error code: its text, a warning', r.text.slice(0, 160));

        /* 9. «RaceBox» */
        const u3 = await trip(srv, key, T3, 8, 3 * 3600000);
        r = await get(srv, '/ui/api/racebox');
        ok(r.status === 200 && r.json && Array.isArray(r.json.files) && !r.json.files.length && r.json.cars.indexOf(CAR) >= 0 && r.json.uploadMb === 40, '9 /ui/api/racebox: no file yet, the cars, the size limit', r.text.slice(0, 200));
        r = await upFile(srv, 'Session.csv', raceboxCsv(u3 + 20000, 400, 1.3));
        const loc = String(r.headers.location || '');
        const idm = /^\/racebox\/car-ui1\/(rb\d{8}T\d{6}-[0-9a-f]{6})\?m=ok$/.exec(loc);
        ok(r.status === 303 && idm, '9 a session uploaded as the page sends it (multipart): -> its own page with ?m=ok', r.status + ' ' + loc + ' ' + r.text.slice(0, 100));
        const rbId = idm ? idm[1] : 'x';
        r = await get(srv, loc);
        ok(isPage(r), '9 ... its page is the page', r.status);
        r = await get(srv, '/ui/api/racebox/file?car=' + CAR + '&id=' + rbId + '&m=ok');
        const rf = r.json;
        const row = rf && rf.match && rf.match.rows[0];
        ok(r.status === 200 && rf && rf.message && rf.message.text === 'Файл принят.' && rf.n === 10000 && rf.match.state === 'ok' && row && row.trip === T3 && row.tripThere === true &&
            (row.q === 'bad' ? row.lag === '—' : /часы машины/.test(row.lag)),
            '9 /ui/api/racebox/file: the message, the points, the match with its trip in words', r.text.slice(0, 400));
        ok(rf && rf.charts.length === 2 && rf.charts[0].series.some((x) => x.key === 'rb_kmh') && rf.charts.every((c) => c.series.every((x) => rf.data[x.key] && (rf.data[x.key].v || rf.data[x.key].hi).length === 600)) &&
            rf.off === 0 && rf.cols === 600 && !('series' in rf) && !('carSeries' in rf), '9 ... the charts\' 600 columns (speed, G), not the summary\'s raw series', rf && JSON.stringify(rf.charts).slice(0, 200));
        const rt = rf && rf.track;
        ok(rt && rt.pts.length > 100 && rt.pts.every((p) => Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0) && rt.ll.length === rt.pts.length &&
            !COORD.test(JSON.stringify(Object.assign({}, rf, { track: Object.assign({}, rt, { osm: null, ll: null }) }))),
            '9 ... its track in metres and its map points, no coordinate elsewhere', rt && JSON.stringify(rt.pts.slice(0, 2)));
        ok(rf && rf.links.to === '/racebox/' + CAR + '/' + rbId + '.csv' && rf.links.vbo === '/racebox/' + CAR + '/' + rbId + '.vbo' && /\?src=1$/.test(rf.links.src), '9 ... the downloads are the old ones', rf && JSON.stringify(rf.links));
        r = await get(srv, rf.links.to);
        ok(r.status === 200 && /^text\/csv/.test(r.headers['content-type']), '9 ... and one of them answers', r.status);
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=' + T3);
        ok(r.json && r.json.racebox.length === 1 && r.json.racebox[0].id === rbId && QRU[r.json.racebox[0].q] === r.json.racebox[0].qRu, '9 the trip\'s JSON lists the session, its match in words', r.json && JSON.stringify(r.json.racebox));
        r = await get(srv, '/ui/api/racebox');
        ok(r.json && r.json.files.length === 1 && r.json.files[0].id === rbId && r.json.files[0].trips.length === 1 && QRU[r.json.files[0].trips[0].q] === r.json.files[0].trips[0].qRu && !COORD.test(r.text), '9 /ui/api/racebox: the file, its match', r.text.slice(0, 300));
        for (const q of ['car=' + CAR + '&id=rb20000101T000000-000000', 'car=' + CAR + '&id=..%2f..%2fkeys', 'car=CAR&id=' + rbId, 'id=' + rbId]) {
            r = await get(srv, '/ui/api/racebox/file?' + q);
            ok(r.status === 404, '9 a file that is not there or a bad id: ' + q + ' -> 404', r.status);
        }
        r = await RC.formPost(srv, '/racebox/delete', { car: CAR, id: rbId });
        ok(r.status === 303 && r.headers.location === '/racebox?m=deleted', '9 «Удалить файл» as the page sends it', r.status + ' ' + r.headers.location);
    } finally {
        await srv.close();
    }

    /* without dist/: the old pages as they were, /ui/ says how to build it */
    for (const [label, env] of [['RECV_WEB_DIR with no build', { RECV_WEB_DIR: path.join(tmpDir(), 'none') }], ['no RECV_WEB_DIR and no NODE_ENV (a checkout\'s own build is not used)', {}],
        ['NODE_ENV=production and RECV_WEB_DIR with no build', { NODE_ENV: 'production', RECV_WEB_DIR: path.join(tmpDir(), 'none') }]]) {
        const srv2 = await start(tmpDir(), env);
        try {
            let r = await get(srv2, '/');
            ok(isOld(r) && r.text.indexOf('Новый вид') < 0 && /<a href="\/cars">Машины и сопряжение<\/a><form method="post" action="\/logout">/.test(r.text) && !r.headers['set-cookie'], '6 ' + label + ': / is the old list, its header as before (and «Выйти»)', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
            r = await get(srv2, '/cams');
            ok(isOld(r), '6 ... /cams the old page', r.status);
            r = await get(srv2, '/ui/');
            ok(r.status === 503 && /Новый вид не собран/.test(r.text) && /npm run build/.test(r.text), '6 ... /ui/ 503 says how to build it', r.status);
            r = await get(srv2, '/ui/api/trips');
            ok(r.status === 200 && r.json && Array.isArray(r.json.trips), '6 ... the data still answers', r.status);
        } finally {
            await srv2.close();
        }
    }


    /* 11. the map's tiles, against a stub provider */
    await checkTiles();

    /* 12. the login page and the page's tokens */
    await checkLogin();

    /* 10. privacy */
    const coord = LOGS.filter((l) => COORD.test(l));
    ok(LOGS.length > 0 && !coord.length, '10 no coordinate in ' + LOGS.length + ' log lines', coord[0]);

    TMP.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
    console.log((failed ? 'FAIL' : 'ok') + ' ui_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

main();
