'use strict';
/**
 * receiver_check.js - checks the trip recorder's receiver (server/, Cat Clusters 0.29.0 «Самописец»): the real
 * server/receiver.js in this process, over real HTTP on 127.0.0.1, with segments made by the real shared/rec_format.js.
 *
 *   node tools/receiver_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info", "skip"), exit 1 on any failure, on any uncaught exception and on any
 * unhandled rejection.
 *   1. Settings: refuses to start with a RECV_UI_PASS set but under 12 characters, on a bad number, choice, time zone
 *      or RECV_TOKENS, on a RECV_DATA it cannot write; starts without RECV_UI_PASS (0.34.0: owner.json, section 18).
 *   2. The format through the server: rec_format's segments in, the per-segment summary (distance, stats, series,
 *      GPS points by the 'fresh' mask, G-G) as expected.
 *   3. Pairing: closed until the owner opens the window on /cars (a POST with the session, checked by Origin /
 *      Sec-Fetch-Site and the CSRF token), the code,
 *      the same code again, ping 403 pending -> 200 after «Принять», the window closed after the first approval, a
 *      known car gets a second key (R6), «Отклонить», expiry, body checks, 30 pending at most and one per address (an
 *      IPv6 /64; a poller cannot take the owner's place: SEC2), 10 new codes per address, RECV_PAIR=off.
 *   4. Segments: 201 new (bytes kept exactly, 0600 files), 200 duplicate, 201 variant (the original untouched), 3
 *      variants at most (409 never), every error code of API.md with its retry hint and Retry-After.
 *   5. Bodies: an early answer waits for (and drops) the body, then the socket is reused; a declared body over the cap
 *      gets 413 and Connection: close at once.
 *   6. Limits: the car's token bucket and in-flight cap (429), the disk cap and RECV_MIN_FREE (507, /healthz 503),
 *      RECV_ON_FULL=prune (and a prune that throws gives the in-flight slot back, N2-1).
 *   7. The failure limiter: 20 different wrong keys per address block it 15 min, a repeated stale key never does,
 *      the car's keys and the login page apart (10 wrong passwords block the login, not the car), the RIGHTMOST
 *      X-Forwarded-For only behind a trusted (private) proxy.
 *   8. App logs: stored, the newest 20 kept, checks.
 *   9. Atomic writes: a write that dies before its rename leaves nothing; a cut-off body leaves nothing; at restart
 *      tmp/ is emptied, a missing summary is made again, trip.json rebuilt.
 *  10. The web page: behind the login page (303 /login?next=, a Basic header never read), the security headers, the
 *      trip list, the trip page (SVG charts, the track, G-G), /cars,
 *      ids that do not match are 404 (path traversal), esc().
 *  11. The merged CSV (utc back-filled, the column order, later columns, 'fresh' re-numbered, Excel) and GPX.
 *  12. Never crashes: a throwing route answers 500 and the server goes on; garbage requests; close() lets a request
 *      in progress finish.
 *  13. Privacy: the key, the coordinates, the code and the password never reach the receiver's log.
 *  14. Memory (R10): a 3 h trip's page, CSV, Excel CSV and GPX in a child process under a 40 MB heap limit.
 *  15. Deployment files: Dockerfile (seven COPY lines: server/receiver.js, server/lib/, server/cams/, server/tg/,
 *      shared/rec_format.js, shared/runs.js, shared/cams_pack.js; never the whole server/ folder), its .dockerignore and the repo root's
 *      (the same list), server/cams/ and server/tg/ hold code only, the Caddyfile (Let's Encrypt only, RSA, the chain to
 *      ISRG Root X1, HSTS); compose.yaml and compose.proxy.yaml read service by service: Caddy gets RECV_DOMAIN and
 *      nothing else from .env, the camera builder (cams) and the Telegram bridge (tg) are the same image with their own
 *      command, only their own settings (no env_file), only their own data folder, read-only, no port, no healthcheck;
 *      .env.example (RECV_TG_TOKEN empty), RECV_TG_TOKEN read by server/tg/ only, the helpers' VERSION, CHANGELOG's
 *      newest «Receiver» entry the same (0.33.1); every module
 *      loads from the image's files alone (shared/runs.js for the trip reports, 0.31.1); API.md names
 *      every error code (the cameras' too) and route, README names every setting, the folders (mkdir, chown -R),
 *      Telegram's steps, the countries off by default and the car's version for the camera base (0.31.2);
 *      `docker compose config` and builds FROM scratch with BuildKit and the classic builder when docker is here (no
 *      image is pulled): no .env, no data/ and no docs in the image either way.
 *  16. (0.31.0) The runs in the meta (rec_format meta.runs, the car's run timer): a segment with runs is 201 and its
 *      stored file parses to the same runs; bad runs (a bad run, not a list) are 201 with the meta/runs warning, never
 *      422 (format 1 stays 1).
 *  17. (0.31.2) The camera page's forms: «Страны» lists all 56 countries (S-2); «Сохранить» in «Страны» and in
 *      «Источники», with nothing changed, writes nothing, and a change writes only that country or source, whole (S-3,
 *      S-3b); South Tyrol's mobile checks of the day unchecked by default (S-4); back to the default -> removed.
 *  18. (0.34.0) The login page. 18a, the core without HTTP (password.js, session.js, login.js, passwd.js: moved in
 *      from the L1 scratch check). 18b, through the receiver: the migration from RECV_UI_PASS once, the answers without
 *      a session, GET/POST /login, the session and its cookie, rotation and the 30 / 90 day lives, sessions across a
 *      restart, the CSRF token on every POST route and in every old form, logout, the CLI under a running receiver,
 *      the Telegram note of a new login (never an address), the privacy canary; one writer of owner.json at a time
 *      (data/auth/lock: a CLI write during a rehash's slow rename is never undone, SEC-1), a data/auth or a
 *      sessions.json that cannot be read at start (the page says so, a chown is picked up without a restart, no session
 *      lost, R034B-1), the CLI as root without rights told to drop -u root (R034B-3).
 * Node 20 or later (the receiver runs on Node 24). Data in temporary folders, removed at the end.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const childProcess = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const F = require(path.join(ROOT, 'shared', 'rec_format.js'));
const R = require(path.join(ROOT, 'server', 'receiver.js'));
const T = require(path.join(ROOT, 'server', 'lib', 'trips.js'));
const S = require(path.join(ROOT, 'server', 'lib', 'svg.js'));
const HL = require(path.join(ROOT, 'server', 'lib', 'http.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

let failed = 0, passed = 0;
function ok(cond, name, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + String(detail).slice(0, 400) : '')); }
    return !!cond;
}
function info(s) { console.log('info ' + s); }
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

const TMP = [];
function tmpDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'recv-check-'));
    TMP.push(d);
    return d;
}
function rmAll() {
    TMP.forEach((d) => { try { chmodTree(d); fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
}
function chmodTree(d) {
    try { fs.chmodSync(d, 0o700); } catch (e) { return; }
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.forEach((x) => { if (x.isDirectory()) chmodTree(path.join(d, x.name)); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- a virtual clock for the server ---------------- */

const T0 = Date.UTC(2026, 11, 15, 8, 30, 0);
let NOW = T0;
const now = () => NOW;

/* ---------------- servers ---------------- */

const PASS = 'correct horse battery';
// the owner's login in these checks: put SESSION as headers.authorization and request() logs in through the login page
// (login() below, once per server) and sends the session's cookie (and, on a POST, its CSRF token) instead
const SESSION = 'session (tools/receiver_check.js login)';
const AUTH = SESSION;
// scrypt in the checks (password.js; the production N=2^15 has its own check in section 18): a server started again
// on the same folder must use the same, else owner.json is out of bounds for it
const SCRYPT_FAST = { N: 1024, r: 8, p: 1 };
const LOGS = [];       // every log line of every server started here (the privacy canary reads them)

function envFor(dir, extra) {
    return Object.assign({ RECV_DATA: dir, RECV_UI_PASS: PASS, PORT: '0', RECV_HOST: '127.0.0.1' }, extra || {});
}
async function startServer(dir, extraEnv, over) {
    const srv = await R.start({ env: envFor(dir, extraEnv), over: Object.assign({ now, scrypt: SCRYPT_FAST }, over || {}), sink: (line) => LOGS.push(line) });
    return srv;
}

/**
 * One HTTP request: { method, path, headers, body (Buffer|string), agent, ip (X-Forwarded-For) } ->
 * { status, headers, buf, text, json, reused }. Rejects on a socket error. headers.authorization === SESSION: the
 * owner's session instead (login()); 'x-csrf-token': null leaves the token out of a POST.
 */
async function request(srv, o) {
    if (!o.headers || o.headers.authorization !== SESSION) return send(srv, o);
    const go = (s) => {
        const h = Object.assign({}, o.headers);
        delete h.authorization;
        h.cookie = h.cookie ? h.cookie + '; ' + s.cookie : s.cookie;
        const m = o.method || 'GET';
        if (m !== 'GET' && m !== 'HEAD' && h['x-csrf-token'] === undefined) h['x-csrf-token'] = s.csrf;
        if (h['x-csrf-token'] === null) delete h['x-csrf-token'];
        return send(srv, Object.assign({}, o, { headers: h }));
    };
    let s = await sessionOf(srv);
    let r = await go(s);
    keepCookie(srv, s, r);
    // the session ended (the virtual clock moved past its life, the server was started again on another folder): once more
    const toLogin = (r.status === 303 && /^\/login(\?|$)/.test(String(r.headers.location || ''))) || (r.status === 401 && !(r.json && r.json.ok === false));
    if (toLogin) {
        SESSIONS.delete(srv);
        s = await sessionOf(srv);
        r = await go(s);
        keepCookie(srv, s, r);
    }
    return r;
}

/* ---------------- the owner's login (login page, Receiver 0.34.0) ---------------- */

const SESSIONS = new WeakMap();     // srv -> { cookie, csrf } of its owner's session
const namesOf = (srv) => (srv && srv.auth ? srv.auth.names : { sid: '__Host-cc_sid', pre: '__Host-cc_pre' });
/** The value of cookie `name` an answer sets ('' when it clears it), or null when it does not set it. */
function setCookie(r, name) {
    for (const c of [].concat(r.headers['set-cookie'] || [])) {
        const m = /^([^=;]+)=([^;]*)/.exec(c);
        if (m && m[1] === name) return m[2];
    }
    return null;
}
function keepCookie(srv, s, r) {
    const v = setCookie(r, namesOf(srv).sid);
    if (v === null) return;
    if (v === '') SESSIONS.delete(srv);
    else s.cookie = namesOf(srv).sid + '=' + v;
}
/**
 * Logs in through the login page as a browser does: GET /login (the form's token and its cookie), POST /login (same
 * origin), then the session's CSRF token from /ui/api/app. o: { user, pass, ip, next, csrf (the form's token
 * instead), post (more headers for the POST, null removes one), ua }.
 * -> { g, r, pre, sid, cookie, csrf } (r: the POST's answer; sid, cookie and csrf null when it failed).
 */
async function login(srv, o) {
    const x = o || {};
    const nm = namesOf(srv);
    const g = await send(srv, { path: '/login' + (x.next ? '?next=' + encodeURIComponent(x.next) : ''), ip: x.ip });
    const preCookie = setCookie(g, nm.pre);
    const pre = (/name="_csrf" value="([^"]*)"/.exec(g.text) || [])[1] || '';
    const user = x.user !== undefined ? x.user : (srv.auth && srv.auth.owner.rec ? srv.auth.owner.rec.user : 'owner');
    const body = new URLSearchParams({ user, pass: x.pass !== undefined ? x.pass : PASS, _csrf: x.csrf !== undefined ? x.csrf : pre, next: x.next || '/' }).toString();
    const h = Object.assign({ 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin', 'user-agent': x.ua || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' }, preCookie ? { cookie: nm.pre + '=' + preCookie } : {}, x.post || {});
    Object.keys(h).forEach((k) => { if (h[k] === null) delete h[k]; });
    const r = await send(srv, { method: 'POST', path: '/login', body, headers: h, ip: x.ip });
    const sid = setCookie(r, nm.sid) || null;
    if (!sid) return { g, r, pre, sid: null, cookie: null, csrf: null };
    const cookie = nm.sid + '=' + sid;
    const a = await send(srv, { path: '/ui/api/app', headers: { cookie } });
    return { g, r, pre, sid, cookie, csrf: a.json && a.json.csrf || null };
}
async function sessionOf(srv) {
    let s = SESSIONS.get(srv);
    if (s) return s;
    const l = await login(srv);
    if (!l.cookie || !l.csrf) throw new Error('the owner\'s login failed: ' + l.r.status + ' ' + String(l.r.text).slice(0, 200));
    s = { cookie: l.cookie, csrf: l.csrf };
    SESSIONS.set(srv, s);
    return s;
}

/** One HTTP request as it is (request() above, without the session). */
function send(srv, o) {
    return new Promise((resolve, reject) => {
        const headers = Object.assign({}, o.headers || {});
        if (o.ip) headers['x-forwarded-for'] = o.ip;
        const body = o.body === undefined ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(String(o.body));
        if (body && headers['content-length'] === undefined && !o.chunked) headers['content-length'] = String(body.length);
        const req = http.request({ host: '127.0.0.1', port: srv.port, method: o.method || 'GET', path: o.path, headers, agent: o.agent || false }, (res) => {
            const parts = [];
            res.on('data', (d) => parts.push(d));
            res.on('end', () => {
                const buf = Buffer.concat(parts);
                const text = buf.toString('utf8');
                let json = null;
                try { json = JSON.parse(text); } catch (e) { json = null; }
                resolve({ status: res.statusCode, headers: res.headers, buf, text, json, reused: req.reusedSocket });
            });
            res.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(30000, () => req.destroy(new Error('no answer in 30 s: ' + (o.method || 'GET') + ' ' + o.path)));
        if (body && o.chunked) { req.write(body); req.end(); } else if (body) req.end(body); else req.end();
    });
}
const get = (srv, p, extra) => request(srv, Object.assign({ path: p, headers: { authorization: AUTH } }, extra || {}));

/** A POST of the web page's forms, as the browser sends it (same origin). */
function formPost(srv, p, fields, headers) {
    const body = new URLSearchParams(fields || {}).toString();
    const h = Object.assign({ authorization: AUTH, 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' }, headers || {});
    Object.keys(h).forEach((k) => { if (h[k] === null) delete h[k]; });
    return request(srv, { method: 'POST', path: p, body, headers: h });
}

/* ---------------- the car's side ---------------- */

const LAT0 = 48.858370, LON0 = 2.294481;        // the canary coordinates (never in a log)

function newKey() {
    return crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const shaHex = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** A value for each column at t seconds into the trip (row i of the segment). */
function valueOf(key, t, i) {
    const speed = 60 + 40 * Math.sin(t / 30);
    const d = 16.6667 * t;          // metres along a 45 degree line
    switch (key) {
        case 'speed_kmh': return speed;
        case 'rpm': return 1500 + speed * 30;
        case 'g_long': return 0.3 * Math.cos(t / 30);
        case 'g_lat': return 0.4 * Math.sin(t / 7);
        case 'boost_fes_kpa': return 80 + 60 * Math.max(0, Math.sin(t / 30));
        case 'boost_dme_kpa': return i % 20 === 0 ? 78 + 60 * Math.max(0, Math.sin(t / 30)) : undefined;
        case 'boost_target_kpa': return 90;
        case 'gear': return 3;
        case 'lever': return 'D';
        case 'program': return 'S';
        case 'drive_mode': return 'SPORT';
        case 'vstate': return 8;
        case 'coolant_temp_c': return 90;
        case 'oil_temp_c': return 100 + t / 600;
        case 'ambient_temp_c': return 4.5;
        case 'gearbox_oil_temp_c': return 70 + t / 900;
        case 'intake_temp_c': return 25;
        case 'oil_press_bar': return 3.5;
        case 'lat': return LAT0 + d * Math.SQRT1_2 / 111320;
        case 'lon': return LON0 + d * Math.SQRT1_2 / (111320 * Math.cos(LAT0 * Math.PI / 180));
        case 'alt_m': return 35;
        case 'gnss_lat': return LAT0 + d * Math.SQRT1_2 / 111320 + 0.00001;
        case 'gnss_lon': return LON0 + d * Math.SQRT1_2 / (111320 * Math.cos(LAT0 * Math.PI / 180));
        case 'gps_fix': return 3;
        case 'zz_new': return 7;
        default: return undefined;
    }
}
const FAST = new Set(F.COLUMNS.filter((c) => c.group === 'fast').map((c) => c.key));
const GPS = new Set(F.COLUMNS.filter((c) => c.group === 'gps').map((c) => c.key));

/**
 * A segment as the car writes it: { car, trip, seq, rows (600), tripMono0, mono0, clock ('ok'|'unset'), off (utc -
 * mono), extra: [later columns], final, why, lost, noFresh, meta: { more meta fields (0.31.0: runs) } }. -> { text, gz,
 * sha, lines, cols, meta }.
 */
function segment(o) {
    const n = o.rows === undefined ? 600 : o.rows;
    const cols = F.KEYS.concat(o.extra || []);
    const clockOk = o.clock !== 'unset';
    const lines = [];
    const upd = {};
    let mono = o.mono0;
    for (let i = 0; i < n; i++) {
        mono = o.mono0 + i * 100 + 0.3;
        const t = (mono - o.tripMono0) / 1000;
        const flags = [];
        const cells = cols.map((k, j) => {
            const v = valueOf(k, t, i);
            const fresh = v !== undefined && (FAST.has(k) || (GPS.has(k) ? i % 10 === 0 : (k === 'boost_dme_kpa' ? i % 20 === 0 : i === 0)));
            if (fresh) { flags[j] = 1; upd[k] = (upd[k] || 0) + 1; }
            const c = F.BY_KEY[k] || { type: 'num', dec: 0 };
            return F.cell(c, v);
        });
        lines.push(F.rowLine(clockOk ? mono + o.off : null, mono, o.noFresh ? '0' : F.freshHex(flags, cols.length), cells));
    }
    const meta = {
        v: 1, car: o.car, trip: o.trip, seq: o.seq, n: o.seq + 1, final: !!o.final, why: o.final ? (o.why || 'end') : 'time',
        app: '0.29.0', node: 'v8.16.2', boot: o.boot === undefined ? '3f1c2b9a-0000-4000-8000-000000000001' : o.boot,
        clock: clockOk ? 'ok' : 'unset', off_ms: clockOk ? o.off : null, tz_min: 60, mono0: o.mono0, mono1: mono,
        rows: n, cols: cols.length + 3, upd, lost: o.lost || 0
    };
    if (o.meta) Object.keys(o.meta).forEach((k) => { meta[k] = o.meta[k]; });
    let text = F.metaLine(meta) + '\n' + F.segmentBody(cols, lines);
    if (o.noFresh) text = text.split('\n').map((l, i) => (i >= 2 && l ? l.replace(/^([^,]*,[^,]*,)0,/, '$1,') : l)).join('\n');
    const gz = zlib.gzipSync(Buffer.from(text), { level: 6 });
    return { text, gz, sha: shaHex(gz), lines, cols, meta };
}

/** POST /api/v1/segments with the car's headers (over: headers to change, null to drop). */
function upload(srv, key, seg, over, extra) {
    const headers = {
        authorization: 'Bearer ' + key, 'content-type': 'application/gzip', 'x-car-id': seg.meta.car, 'x-trip-id': seg.meta.trip,
        'x-seq': String(seg.meta.seq), 'x-sha256': seg.sha, 'x-rec-format': '1', 'user-agent': 'cat-clusters/0.29.0 node/v8.16.2'
    };
    Object.keys(over || {}).forEach((k) => { if (over[k] === null) delete headers[k]; else headers[k] = over[k]; });
    return request(srv, Object.assign({ method: 'POST', path: '/api/v1/segments', headers, body: seg.gz }, extra || {}));
}

function pairReq(srv, body, ip) {
    return request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ip });
}

/** The ids of the pending pairings on /cars, by code. */
async function pendingIds(srv) {
    const r = await get(srv, '/cars');
    const out = {};
    const re = /<td class="code">(\d{3}) (\d{3})<\/td>[\s\S]*?name="id" value="([0-9a-f]{16})"/g;
    let m;
    while ((m = re.exec(r.text))) out[m[1] + m[2]] = m[3];
    return out;
}

/** The whole pairing as the owner and the car do it: window, /pair, «Принять». -> the key. */
const SECRETS = { keys: [], codes: [] };
async function pairCar(srv, car, key) {
    const k = key || newKey();
    SECRETS.keys.push(k);
    await formPost(srv, '/cars/open');
    const r = await pairReq(srv, { car, key_sha256: shaHex(k), app: '0.29.0' });
    if (r.json && r.json.code) SECRETS.codes.push(r.json.code);
    const ids = await pendingIds(srv);
    await formPost(srv, '/cars/approve', { id: ids[r.json && r.json.code] || '' });
    return k;
}

const tripName = (i) => '20261215-0830' + String(i).padStart(2, '0') + '-ab' + String(i).padStart(2, '0');

/* ======================= 1. settings ======================= */

async function checkConfig() {
    const dir = tmpDir();
    const refuse = async (env, re, name) => {
        let err = null;
        try { const s = await R.start({ env, sink: () => {} }); await s.close(); } catch (e) { err = e; }
        ok(err && err.code === 'config' && re.test(err.message), '1 refuses to start: ' + name, err && err.message);
    };
    await refuse(envFor(dir, { RECV_UI_PASS: 'short-11chr' }), /RECV_UI_PASS.*; got 11 characters$/, 'RECV_UI_PASS set but under 12 characters (says how many it got: a "$" eaten by Compose shows)');
    await refuse(envFor(dir, { RECV_UI_USER: 'own:er' }), /RECV_UI_USER/, 'RECV_UI_USER with ":"');
    {
        // since 0.34.0 the password is data/auth/owner.json (section 18): without RECV_UI_PASS the receiver starts
        const bare = tmpDir();
        let s0 = null, err = null;
        try { s0 = await R.start({ env: { RECV_DATA: bare, PORT: '0', RECV_HOST: '127.0.0.1' }, over: { scrypt: SCRYPT_FAST }, sink: () => {} }); } catch (e) { err = e; }
        ok(s0 && !err && s0.auth.owner.state === 'none' && !('uiPass' in s0.cfg) && !('uiUser' in s0.cfg), '1 starts without RECV_UI_PASS (0.34.0: the password is set on the server, owner.json); the config never keeps it', err && err.message);
        if (s0) await s0.close();
    }
    await refuse(envFor(dir, { RECV_TZ: 'Mars/Olympus' }), /RECV_TZ/, 'a time zone that does not exist');
    await refuse(envFor(dir, { RECV_MAX_BYTES: '4G' }), /RECV_MAX_BYTES/, 'a number with a unit');
    await refuse(envFor(dir, { RECV_ON_FULL: 'delete' }), /RECV_ON_FULL/, 'an unknown choice');
    await refuse(envFor(dir, { RECV_TOKENS: 'car-1:short' }), /RECV_TOKENS/, 'a short RECV_TOKENS token');
    await refuse(envFor(dir, { RECV_DOMAIN: 'https://x.example.com/' }), /RECV_DOMAIN/, 'RECV_DOMAIN with a scheme');
    if (process.getuid && process.getuid() !== 0) {
        const ro = tmpDir();
        fs.chmodSync(ro, 0o500);
        await refuse(envFor(path.join(ro, 'data')), /not writable/, 'RECV_DATA it cannot write');
        fs.chmodSync(ro, 0o700);
    } else console.log('skip 1 RECV_DATA not writable (running as root)');
    const s = await R.start({ env: envFor(dir, { RECV_TZ: 'Europe/Moscow', RECV_UI_PASS: 'x'.repeat(12) }), over: { scrypt: SCRYPT_FAST }, sink: () => {} });
    ok(s.port > 0 && s.cfg.tz === 'Europe/Moscow' && s.cfg.maxBody === 1048576 && s.cfg.maxBytes === 4 * 1024 ** 3 && s.cfg.minFree === 1024 ** 3 &&
        s.cfg.onFull === 'refuse' && s.cfg.pair === 'on' && s.cfg.trustProxy === false, '1 starts with 12 characters; the defaults (1 MiB body, 4 GiB, 1 GiB free, refuse, pairing on)');
    const st = fs.statSync(path.join(dir, 'tmp'));
    ok((st.mode & 0o777) === 0o700, '1 the data folders are 0700', (st.mode & 0o777).toString(8));
    await s.close();
}


/* ======================= 2. the format through the server ======================= */

function checkSummary() {
    const MONO = 5000000, OFF = T0 - MONO;
    const seg = segment({ car: 'car-abc123', trip: tripName(1), seq: 0, tripMono0: MONO, mono0: MONO, off: OFF });
    const p = F.parseSegment(seg.text);
    // the width comes from the format itself: it grows with every column a car version adds (65 to 0.35, 83 from 0.36)
    const nCols = F.LEAD_COLS.length + F.KEYS.length;
    ok(p.ok && p.rows.length === 600 && p.cols.length === nCols && p.cols.join(',') === F.LEAD_COLS.concat(F.KEYS).join(',') && !p.warnings.length,
        '2 the car\'s segment parses with the real rec_format (600 rows, ' + nCols + ' columns, no warnings)', p.error || p.cols.length);
    const sum = T.segSummary(p, { seq: 0, variant: null, sha: seg.sha, bytes: seg.gz.length, received: T0 });
    let dist = 0;
    for (let i = 1; i < p.rows.length; i++) {
        const a = Number(p.rows[i - 1][3]), b = Number(p.rows[i][3]);
        dist += (a + b) / 2 / 3.6 * (Number(p.rows[i][1]) - Number(p.rows[i - 1][1])) / 1000;
    }
    ok(Math.abs(sum.dist_m - dist) < 0.2 && sum.has_speed && sum.moving_ms === 59900, '2 distance by the speed (trapezoid over mono_ms), moving time', sum.dist_m + ' vs ' + dist + ', ' + sum.moving_ms);
    ok(sum.rows === 600 && sum.mono0 === MONO && sum.utc0 === Math.round(MONO + 0.3 + OFF) && sum.meta.clock === 'ok' && sum.meta.off_ms === OFF,
        '2 rows, first mono and utc, the clock from the meta', JSON.stringify([sum.mono0, sum.utc0]));
    const sp = sum.stats.speed_kmh;
    const speeds = p.rows.map((r) => Number(r[3]));
    ok(sp.n === 600 && sp.max === Math.max.apply(null, speeds) && sp.min === Math.min.apply(null, speeds) && sum.stats.lever.last === 'D' && !('min' in sum.stats.lever),
        '2 per-column n / min / max / last (text: last only)');
    ok(sum.gps.pos.length === 60 && sum.gps.gnss.length === 60 && sum.gps_n.pos === 60, '2 GPS points: only rows whose fresh bit is set (1 Hz here), one per second', sum.gps.pos.length + ' ' + sum.gps.gnss.length);
    ok(sum.gps.pos.every((pt, i) => i === 0 || pt[0] > sum.gps.pos[i - 1][0]) && Math.abs(sum.gps.pos[0][1] - LAT0) < 1e-5 && sum.gps.pos[0][3] === 35,
        '2 a GPS point is [mono, lat, lon, alt, km/h], in time order');
    ok(sum.gg_n === 600 && Object.keys(sum.gg).reduce((a, k) => a + sum.gg[k], 0) === 600, '2 G-G: every row with a fresh G sample counted once', sum.gg_n);
    const sr = sum.series;
    ok(sr.nb === 60 && sr.b0 === MONO / 1000 && sr.c.speed_kmh && sr.c.speed_kmh.lo.length === 60 && sr.c.coolant_temp_c.v && !sr.c.lever && sr.c.lat !== undefined,
        '2 the 1 s series: 60 buckets, {lo, hi} for a changing column, {v} for a steady one, no text columns', JSON.stringify([sr.nb, sr.b0]));
    ok(sr.c.speed_kmh.hi.every((v, i) => v >= sr.c.speed_kmh.lo[i]) && Math.max.apply(null, sr.c.speed_kmh.hi) === sp.max, '2 each bucket keeps its min and max (peaks survive)');
    // no fresh mask: GPS points where the position changed
    const nf = segment({ car: 'car-abc123', trip: tripName(1), seq: 1, tripMono0: MONO, mono0: MONO + 60000, off: OFF, noFresh: true });
    const pn = F.parseSegment(nf.text);
    const sn = T.segSummary(pn, { seq: 1, variant: null, sha: nf.sha, bytes: nf.gz.length, received: T0 });
    ok(pn.ok && pn.rows[5][2] === '' && sn.gps.pos.length === 60 && sn.gg_n === 600, '2 a file without the fresh mask: GPS points where the position changed, every G row', sn.gps.pos.length + ' ' + sn.gg_n);
    // offFor: the nearest segment of the same boot whose clock was set
    const segs = [{ seq: 0, clock: 'ok', off_ms: 100, boot: 'a' }, { seq: 1, clock: 'unset', off_ms: null, boot: 'a' }, { seq: 2, clock: 'unset', off_ms: null, boot: 'a' },
        { seq: 4, clock: 'ok', off_ms: 400, boot: 'a' }, { seq: 5, clock: 'unset', off_ms: null, boot: 'b' }];
    ok(T.offFor(segs, 0) === 100 && T.offFor(segs, 1) === 100 && T.offFor(segs, 2) === 100 && T.offFor(segs, 3) === 400 && T.offFor(segs, 4) === null,
        '2 utc back-fill: own offset, else the nearest set one (earlier on a tie), never across boots', [1, 2, 4].map((i) => T.offFor(segs, i)).join(','));
    ok(JSON.stringify(T.missing([{ seq: 0 }, { seq: 1 }, { seq: 4 }, { seq: 7 }])) === '[[2,3],[5,6]]' && JSON.stringify(T.missing([{ seq: 2 }])) === '[[0,1]]', '2 missing segments as ranges');
    const clk = T.tzClock('Europe/Moscow');
    ok(clk.stamp(Date.UTC(2026, 11, 15, 8, 30, 1, 5)) === '2026-12-15 11:30:01.005' && T.tzClock('UTC').stamp(0, ',') === '1970-01-01 00:00:00,000' &&
        T.tzClock('America/New_York').stamp(Date.UTC(2026, 6, 1, 12)) === '2026-07-01 08:00:00.000', '2 local time in RECV_TZ (offsets and summer time)');
}

/* ======================= 3. pairing ======================= */

async function checkPairing() {
    const dir = tmpDir();
    const srv = await startServer(dir, { RECV_TRUST_PROXY: '1' });
    const car = 'car-3f9a2c';
    const key = newKey();
    let r = await pairReq(srv, { car, key_sha256: shaHex(key), app: '0.29.0' });
    ok(r.status === 403 && r.json.error === 'pairing_closed' && r.json.retry === 'later' && r.headers['retry-after'] === '10', '3 /pair: 403 pairing_closed until the owner opens it (later, Retry-After 10)', r.status + ' ' + r.text);
    r = await request(srv, { method: 'POST', path: '/cars/open', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port }, body: '' });
    ok(r.status === 401 && !r.headers['www-authenticate'] && /href="\/login\?next=%2Fcars"/.test(r.text) && !(srv.keys.windowLeft() > 0), '3 opening it needs the owner\'s session (401, a link to the login page; the window stays closed)', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: 'https://evil.example', 'sec-fetch-site': null });
    ok(r.status === 403, '3 a POST from another site\'s page is refused (Origin)', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: null, 'sec-fetch-site': 'cross-site' });
    ok(r.status === 403, '3 ... and by Sec-Fetch-Site cross-site', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: null, 'sec-fetch-site': null });
    ok(r.status === 403, '3 ... and with neither header', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-site' });
    ok(r.status === 403, '3 ... and Sec-Fetch-Site same-site (a sibling host)', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: 'null', 'sec-fetch-site': null });
    ok(r.status === 403, '3 ... and Origin "null" alone (a sandboxed frame or a data: page of an older browser)', r.status);
    r = await formPost(srv, '/cars/open', {}, { origin: 'http://127.0.0.1:' + srv.port + '.evil.example', 'sec-fetch-site': null });
    ok(r.status === 403, '3 ... and an Origin that only starts like this host', r.status);
    ok(srv.keys.windowLeft() === 0, '3 none of them opened the window');
    r = await formPost(srv, '/cars/open', {}, { origin: 'null', 'sec-fetch-site': 'same-origin' });
    ok(r.status === 303 && r.headers.location === '/cars?m=open' && srv.keys.windowLeft() === 10 * 60000, '3 «Открыть сопряжение»: same-origin opens it for 10 min (Origin "null" with Sec-Fetch-Site same-origin is fine)', r.status + ' ' + r.headers.location);
    const openPage = await get(srv, '/cars?m=open');
    ok(/Сопряжение открыто на 10 минут\./.test(openPage.text) && /Сопряжение открыто ещё 10 мин/.test(openPage.text) && /http-equiv="refresh" content="10"/.test(openPage.text),
        '3 /cars?m=open while open: «Сопряжение открыто», reloaded every 10 s', openPage.status);
    srv.keys.closeWindow();
    r = await formPost(srv, '/cars/open', {}, { 'sec-fetch-site': null });
    ok(r.status === 303 && srv.keys.windowLeft() > 0, '3 ... an Origin naming this host alone is fine too (an older browser)', r.status);
    r = await pairReq(srv, { car, key_sha256: shaHex(key), app: '0.29.0' });
    ok(r.status === 201 && /^\d{6}$/.test(r.json.code) && r.json.ttl_s === 600 && r.json.ok === true, '3 /pair: 201 with a 6-digit code, ttl 600 s', r.text);
    const code = r.json.code;
    r = await pairReq(srv, { car, key_sha256: shaHex(key), app: '0.29.0' });
    ok(r.status === 201 && r.json.code === code, '3 /pair again with the same key: the same code', r.text);
    r = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    ok(r.status === 403 && r.json.error === 'pending' && r.json.retry === 'later' && r.headers['retry-after'] === '60', '3 ping: 403 pending while it waits', r.text);
    const seg = segment({ car, trip: tripName(1), seq: 0, tripMono0: 5e6, mono0: 5e6, off: T0 - 5e6 });
    r = await upload(srv, key, seg);
    ok(r.status === 403 && r.json.error === 'pending' && !fs.existsSync(path.join(dir, 'cars', car, 'trips')), '3 a pending key uploads nothing (403 pending)', r.text);
    r = await get(srv, '/cars');
    ok(r.status === 200 && r.text.indexOf(code.slice(0, 3) + ' ' + code.slice(3)) > 0 && /Принять/.test(r.text) && /Отклонить/.test(r.text) && r.text.indexOf(car) > 0,
        '3 /cars shows the code as «482 193» with the car and «Принять» / «Отклонить»');
    const ids = await pendingIds(srv);
    r = await formPost(srv, '/cars/approve', { id: ids[code] }, { origin: 'https://evil.example' });
    ok(r.status === 403 && srv.keys.pendingList().length === 1, '3 «Принять» from another site is refused', r.status);
    r = await formPost(srv, '/cars/approve', { id: ids[code] });
    ok(r.status === 303 && r.headers.location === '/cars?m=approved', '3 «Принять»', r.status + ' ' + r.headers.location);
    r = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    ok(r.status === 200 && r.json.ok === true && r.json.car === car && r.json.format === 1 && r.json.maxBody === 1048576 && r.json.time === NOW, '3 ping: 200 with the car, the format, the body cap and the time', r.text);
    ok(srv.keys.windowLeft() === 0, '3 the window closed after the first approval');
    r = await pairReq(srv, { car, key_sha256: shaHex(key), app: '0.29.0' });
    ok(r.status === 200 && r.json.approved === true, '3 /pair with an approved key: 200 approved', r.text);
    r = await pairReq(srv, { car: 'car-other1', key_sha256: shaHex(key), app: '0.29.0' });
    ok(r.status === 403 && r.json.error === 'wrong_car', '3 /pair: an approved key for another car id: 403 wrong_car', r.text);
    const key2 = newKey();
    r = await pairReq(srv, { car, key_sha256: shaHex(key2), app: '0.29.0' });
    ok(r.status === 403 && r.json.error === 'pairing_closed', '3 a second car or key now: closed again', r.text);
    const k2 = await pairCar(srv, car, key2);
    r = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + k2 } });
    const c = srv.keys.carsList().find((x) => x.car === car);
    ok(r.status === 200 && r.json.car === car && c && c.keys.length === 2, '3 a known car id pairing again (data/ wiped, «Подключить заново»): the new key joins the same car (R6)', r.text);
    // reject
    await formPost(srv, '/cars/open');
    const key3 = newKey();
    r = await pairReq(srv, { car, key_sha256: shaHex(key3), app: '0.29.0' });
    const id3 = (await pendingIds(srv))[r.json.code];
    r = await formPost(srv, '/cars/reject', { id: id3 });
    const p3 = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key3 } });
    ok(r.status === 303 && r.headers.location === '/cars?m=rejected' && p3.status === 401 && p3.json.error === 'bad_token', '3 «Отклонить»: the key is unknown afterwards (401)', p3.text);
    r = await formPost(srv, '/cars/approve', { id: id3 });
    ok(r.status === 303 && r.headers.location === '/cars?m=gone', '3 approving a request that is gone does nothing', r.headers.location);
    // expiry
    const key4 = newKey();
    r = await pairReq(srv, { car, key_sha256: shaHex(key4), app: '0.29.0' });
    NOW += 10 * 60000 + 1000;
    const p4 = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key4 } });
    ok(r.status === 201 && p4.status === 401 && srv.keys.pendingList().length === 0, '3 a code runs out after 10 min (ping 401, gone from /cars)', p4.status);
    ok(srv.keys.windowLeft() === 0, '3 the window closes by itself after 10 min');
    const expPage = await get(srv, '/cars?m=open');
    ok(!/Сопряжение открыто/.test(expPage.text) && /Сопряжение закрылось: 10 минут прошли\./.test(expPage.text) && /Открыть сопряжение на 10 минут/.test(expPage.text) &&
        !/http-equiv="refresh"/.test(expPage.text), '3 ... /cars?m=open (the page\'s own reload) then says «Сопряжение закрылось: 10 минут прошли», never «открыто» (UI7)',
        (/<p class="box">[^<]*/.exec(expPage.text) || [''])[0]);
    const junkM = await get(srv, '/cars?m=constructor');
    ok(junkM.status === 200 && !/class="box"/.test(junkM.text), '3 ... an unknown ?m= shows no box', junkM.status);
    r = await pairReq(srv, { car, key_sha256: shaHex(newKey()), app: '0.29.0' });
    ok(r.status === 403 && r.json.error === 'pairing_closed', '3 ... and /pair is closed again', r.text);
    // body checks
    await formPost(srv, '/cars/open');
    const bad = [
        [{ car: 'CAR!', key_sha256: shaHex('x'), app: '0.29.0' }, 'a bad car id'],
        [{ car, key_sha256: 'abc', app: '0.29.0' }, 'a bad key hash'],
        [{ car, key_sha256: shaHex('x').toUpperCase(), app: '0.29.0' }, 'an upper-case key hash'],
        [{ car, key_sha256: shaHex('x'), app: '<b>0.29' }, 'a bad app version'],
        [{ car, key_sha256: shaHex('x') }, 'no app version'],
        [[car], 'an array'],
        ['not json', 'not JSON']
    ];
    for (const b of bad) {
        r = b[1] === 'not JSON' ? await request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: 'nope{', ip: '10.9.9.' + bad.indexOf(b) })
            : await pairReq(srv, b[0], '10.9.9.' + bad.indexOf(b));
        ok(r.status === 400 && r.json.error === 'bad_pair' && r.json.retry === 'never', '3 /pair body checked: ' + b[1] + ' -> 400 bad_pair', r.status + ' ' + r.text);
    }
    r = await request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ car, key_sha256: shaHex('y'), app: '1' }) });
    ok(r.status === 415, '3 /pair: not application/json -> 415', r.status);
    r = await request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ car, pad: 'x'.repeat(5000) }) });
    ok(r.status === 413 && r.headers.connection === 'close', '3 /pair: a body over 4 KiB -> 413, connection closed', r.status);
    ok(srv.keys.pendingList().length === 0, '3 nothing was stored for those');
    // 30 pending at most (one per address)
    for (let i = 0; i < 30; i++) { r = await pairReq(srv, { car: 'car-p' + i, key_sha256: shaHex('k' + i), app: '0.29.0' }, '10.1.1.' + i); }
    const r31 = await pairReq(srv, { car: 'car-p31', key_sha256: shaHex('k31'), app: '0.29.0' }, '10.1.1.31');
    ok(r.status === 201 && r31.status === 429 && r31.json.error === 'too_many_pending' && r31.json.retry === 'backoff' && r31.headers['retry-after'] === '60', '3 30 pending at most (the 31st: 429)', r31.text);
    r = await get(srv, '/');
    ok(/Ждут подтверждения: 30/.test(r.text), '3 the trip list says how many wait', r.status);
    await srv.close();
    // SEC2: whoever polls /pair holds one place at most: the owner's car from another address still gets its code
    const srvA = await startServer(tmpDir(), { RECV_TRUST_PROXY: '1' });
    const polls = [];
    for (let i = 0; i < 40; i++) polls.push((await pairReq(srvA, { car: 'car-a' + (i % 10), key_sha256: shaHex('a' + i), app: '0.29.0' }, '10.6.6.6')).status);
    await formPost(srvA, '/cars/open');
    const junk = [];
    for (let i = 0; i < 6; i++) junk.push(await pairReq(srvA, { car: 'car-j' + i, key_sha256: shaHex('j' + i), app: '0.29.0' }, '10.6.6.6'));
    const mineNow = await pairReq(srvA, { car: 'car-j5', key_sha256: shaHex('j5'), app: '0.29.0' }, '10.6.6.6');
    const owner = await pairReq(srvA, { car, key_sha256: shaHex('owner'), app: '0.29.0' }, '10.7.7.7');
    const listA = srvA.keys.pendingList();
    ok(polls.every((x) => x === 403) && junk.every((x) => x.status === 201) && listA.filter((x) => x.ip === '10.6.6.6').length === 1 && owner.status === 201 && /^\d{6}$/.test(owner.json.code) &&
        mineNow.status === 201 && mineNow.json.code === junk[5].json.code && listA.length === 2,
        '3 one pending per address: a poller (40 closed-window polls, then 6 keys) holds one place, the latest key\'s code stays; a car from another address gets its code (SEC2)',
        JSON.stringify([polls.filter((x) => x !== 403).length, junk.map((x) => x.status), owner.status, listA.map((x) => x.ip)]));
    // the same car with a new key (a wipe, «Подключить заново») from its address: replaces its own waiting one
    const again2 = await pairReq(srvA, { car, key_sha256: shaHex('owner2'), app: '0.29.0' }, '10.7.7.7');
    const listB = srvA.keys.pendingList();
    ok(again2.status === 201 && listB.filter((x) => x.ip === '10.7.7.7').length === 1 && listB.find((x) => x.ip === '10.7.7.7').sha === shaHex('owner2'),
        '3 ... a new key from that address replaces its waiting one', JSON.stringify(listB.map((x) => [x.ip, x.car])));
    // an IPv6 host has a whole /64: one place for all of it, and its new-code limit too
    const v6 = [];
    for (let i = 0; i < 4; i++) v6.push(await pairReq(srvA, { car: 'car-v' + i, key_sha256: shaHex('v' + i), app: '0.29.0' }, '2001:db8:1:2::' + (i + 1).toString(16)));
    const v6b = await pairReq(srvA, { car: 'car-w0', key_sha256: shaHex('w0'), app: '0.29.0' }, '2001:db8:1:3::1');
    const listC = srvA.keys.pendingList();
    ok(v6.every((x) => x.status === 201) && v6b.status === 201 && listC.filter((x) => /^2001:db8:1:2:/.test(x.ip)).length === 1 && listC.filter((x) => /^2001:db8:1:3:/.test(x.ip)).length === 1,
        '3 ... an IPv6 /64 is one address (another /64 is another)', JSON.stringify(listC.map((x) => x.ip)));
    const KB = require(path.join(ROOT, 'server', 'lib', 'keys.js'));
    ok(KB.addrBucket('2001:db8:1:2::1') === KB.addrBucket('2001:0db8:0001:0002:ffff:1:2:3') && KB.addrBucket('2001:db8:1:2::1') !== KB.addrBucket('2001:db8:1:3::1') &&
        KB.addrBucket('::ffff:10.1.2.3') === '10.1.2.3' && KB.addrBucket('10.1.2.3') === '10.1.2.3' && KB.addrBucket('::1') === '0:0:0:0::/64' && KB.addrBucket('fe80::1%eth0') === 'fe80:0:0:0::/64' &&
        KB.addrBucket('1:2:3:4:5:6:1.2.3.4') === '1:2:3:4::/64', '3 ... the address buckets: IPv4 and IPv4-mapped as they are, IPv6 by /64 (zones dropped)');
    await srvA.close();
    // per address: 10 new codes in 10 min
    const srv2 = await startServer(tmpDir(), { RECV_TRUST_PROXY: '1' }, { pendingMax: 100 });
    await formPost(srv2, '/cars/open');
    let last = null;
    for (let i = 0; i < 10; i++) last = await pairReq(srv2, { car: 'car-q' + i, key_sha256: shaHex('q' + i), app: '0.29.0' }, '10.2.2.2');
    const over = await pairReq(srv2, { car: 'car-qx', key_sha256: shaHex('qx'), app: '0.29.0' }, '10.2.2.2');
    const other = await pairReq(srv2, { car: 'car-qy', key_sha256: shaHex('qy'), app: '0.29.0' }, '10.2.2.3');
    const again = await pairReq(srv2, { car: 'car-q9', key_sha256: shaHex('q9'), app: '0.29.0' }, '10.2.2.2');
    ok(last.status === 201 && over.status === 429 && over.json.error === 'rate_limited' && other.status === 201, '3 10 new codes per address in 10 min, then 429; another address is not affected', over.status + ' ' + other.status);
    ok(again.status === 201 && again.json.code === last.json.code, '3 asking again for the code it has (its latest) is never limited', again.status);
    await srv2.close();
    // a car that keeps asking while the window is closed is not locked out once it opens
    const srv3 = await startServer(tmpDir(), { RECV_TRUST_PROXY: '1' });
    for (let i = 0; i < 30; i++) await pairReq(srv3, { car, key_sha256: shaHex('z'), app: '0.29.0' }, '10.3.3.3');
    await formPost(srv3, '/cars/open');
    r = await pairReq(srv3, { car, key_sha256: shaHex('z'), app: '0.29.0' }, '10.3.3.3');
    ok(r.status === 201, '3 30 asks while closed, then the owner opens it: the code comes at once', r.status);
    await srv3.close();
    // RECV_PAIR=off
    const srv4 = await startServer(tmpDir(), { RECV_PAIR: 'off' });
    await formPost(srv4, '/cars/open');
    r = await pairReq(srv4, { car, key_sha256: shaHex('z'), app: '0.29.0' });
    const page = await get(srv4, '/cars');
    ok(r.status === 403 && r.json.error === 'pairing_off' && /Сопряжение выключено/.test(page.text) && srv4.keys.windowLeft() === 0, '3 RECV_PAIR=off: 403 pairing_off, /cars says so', r.text);
    await srv4.close();
    NOW = T0;
}

/* ======================= 4. segments ======================= */

const CAR = 'car-3f9a2c';
const MONO = 5000000;
const OFF = T0 - MONO;
const segOf = (trip, seq, o) => segment(Object.assign({ car: CAR, trip, seq, tripMono0: MONO, mono0: MONO + seq * 60000, off: OFF }, o || {}));

async function checkSegments() {
    const dir = tmpDir();
    const srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const trip = tripName(4);
    const s0 = segOf(trip, 0);
    let r = await upload(srv, key, s0);
    const segDir = path.join(dir, 'cars', CAR, 'trips', trip, 'seg');
    const f0 = path.join(segDir, '000000.csv.gz');
    ok(r.status === 201 && r.json.ok === true && r.json.stored === 'new' && r.json.rows === 600 && Array.isArray(r.json.warnings) && !r.json.warnings.length,
        '4 201 new: {"ok":true,"stored":"new","rows":600,"warnings":[]}', r.status + ' ' + r.text);
    ok(fs.existsSync(f0) && fs.readFileSync(f0).equals(s0.gz), '4 the stored file is the uploaded bytes, exactly');
    ok((fs.statSync(f0).mode & 0o777) === 0o600 && (fs.statSync(path.join(segDir, '000000.json')).mode & 0o777) === 0o600 && (fs.statSync(segDir).mode & 0o777) === 0o700,
        '4 files 0600, folders 0700');
    const tj = JSON.parse(fs.readFileSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'), 'utf8'));
    ok(tj.segs.length === 1 && tj.rows === 600 && tj.segs[0].seq === 0 && tj.max.speed_kmh > 90, '4 trip.json made');
    r = await upload(srv, key, s0);
    ok(r.status === 200 && r.json.ok === true && r.json.stored === 'duplicate', '4 the same seq and bytes again: 200 duplicate', r.text);
    const v1 = segOf(trip, 0, { rows: 599 });
    r = await upload(srv, key, v1);
    const vf = path.join(segDir, '000000~' + v1.sha.slice(0, 8) + '.csv.gz');
    ok(r.status === 201 && r.json.stored === 'variant' && fs.existsSync(vf) && fs.readFileSync(vf).equals(v1.gz), '4 the same seq, other bytes: 201 variant, kept as 000000~sha8.csv.gz', r.text);
    ok(fs.readFileSync(f0).equals(s0.gz), '4 a variant never touches the original');
    r = await upload(srv, key, v1);
    ok(r.status === 200 && r.json.stored === 'duplicate', '4 a variant again: 200 duplicate', r.text);
    const v2 = segOf(trip, 0, { rows: 598 }), v3 = segOf(trip, 0, { rows: 597 }), v4 = segOf(trip, 0, { rows: 596 });
    const a2 = await upload(srv, key, v2), a3 = await upload(srv, key, v3);
    r = await upload(srv, key, v4);
    ok(a2.status === 201 && a3.status === 201 && r.status === 409 && r.json.error === 'too_many_variants' && r.json.retry === 'never' && !r.headers['retry-after'],
        '4 3 variants at most: the 4th is 409 too_many_variants, never', r.status + ' ' + r.text);
    ok(fs.readdirSync(segDir).filter((f) => /\.csv\.gz$/.test(f)).length === 4, '4 the original and 3 variants on disk');
    const tv = JSON.parse(fs.readFileSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'), 'utf8'));
    ok(tv.segs.length === 1 && tv.segs[0].variants === 3 && tv.rows === 600, '4 trip.json counts variants, its rows are the original\'s', JSON.stringify(tv.segs[0]));
    // errors
    const s1 = segOf(trip, 1);
    const expect = async (name, resP, status, code, retry, ra, detail) => {
        const x = await resP;
        const good = x.status === status && x.json && x.json.ok === false && x.json.error === code && x.json.retry === retry &&
            (ra === undefined || x.headers['retry-after'] === ra) && (detail === undefined || x.json.detail === detail);
        ok(good, '4 ' + name + ' -> ' + status + ' ' + code + ' (' + retry + (ra ? ', Retry-After ' + ra : '') + ')', x.status + ' ' + x.text + ' ra=' + x.headers['retry-after']);
        return x;
    };
    await expect('no Authorization', upload(srv, key, s1, { authorization: null }), 401, 'no_token', 'later', '1800');
    await expect('an unknown key', upload(srv, newKey(), s1), 401, 'bad_token', 'later', '1800');
    await expect('a malformed Authorization', upload(srv, key, s1, { authorization: 'Token x' }), 401, 'bad_token', 'later', '1800');
    const other = segment({ car: 'car-0ther1', trip, seq: 1, tripMono0: MONO, mono0: MONO, off: OFF });
    await expect('X-Car-Id of another car', upload(srv, key, other), 403, 'wrong_car', 'later', '1800');
    await expect('X-Trip-Id with ../', upload(srv, key, s1, { 'x-trip-id': '../../keys' }), 400, 'bad_header', 'never', undefined, 'x-trip-id');
    await expect('X-Trip-Id with a slash', upload(srv, key, s1, { 'x-trip-id': '20261215/083000' }), 400, 'bad_header', 'never', undefined, 'x-trip-id');
    await expect('X-Car-Id with ..', upload(srv, key, s1, { 'x-car-id': '..' }), 400, 'bad_header', 'never', undefined, 'x-car-id');
    await expect('X-Seq 01', upload(srv, key, s1, { 'x-seq': '01' }), 400, 'bad_header', 'never', undefined, 'x-seq');
    await expect('X-Seq 1000000', upload(srv, key, s1, { 'x-seq': '1000000' }), 400, 'bad_header', 'never', undefined, 'x-seq');
    await expect('X-Sha256 not hex', upload(srv, key, s1, { 'x-sha256': 'z'.repeat(64) }), 400, 'bad_header', 'never', undefined, 'x-sha256');
    await expect('no X-Rec-Format', upload(srv, key, s1, { 'x-rec-format': null }), 400, 'bad_header', 'never', undefined, 'x-rec-format');
    await expect('X-Rec-Format 2', upload(srv, key, s1, { 'x-rec-format': '2' }), 422, 'format_unsupported', 'later', '86400');
    await expect('a chunked body', upload(srv, key, s1, { 'content-length': null }, { chunked: true }), 411, 'length_required', 'never');
    await expect('Content-Length 0', upload(srv, key, Object.assign({}, s1, { gz: Buffer.alloc(0) })), 400, 'bad_header', 'never', undefined, 'content-length');
    await expect('Content-Type text/csv', upload(srv, key, s1, { 'content-type': 'text/csv' }), 415, 'bad_content_type', 'never');
    await expect('a wrong X-Sha256', upload(srv, key, s1, { 'x-sha256': shaHex('other') }), 422, 'bad_checksum', 'never');
    const junk = crypto.randomBytes(3000);
    await expect('not gzip', upload(srv, key, { meta: s1.meta, gz: junk, sha: shaHex(junk) }), 422, 'not_gzip', 'never');
    const hello = zlib.gzipSync('hello\n');
    await expect('gzip of something else', upload(srv, key, { meta: s1.meta, gz: hello, sha: shaHex(hello) }), 422, 'bad_csv', 'never', undefined, 'no_meta');
    const ragged = zlib.gzipSync(s1.text.replace(/\n([^\n]*)\n$/, '\n$1,9\n'));
    await expect('a row of another width', upload(srv, key, { meta: s1.meta, gz: ragged, sha: shaHex(ragged) }), 422, 'bad_csv', 'never', undefined, 'row_width');
    const s5 = segOf(trip, 5);
    await expect('meta seq 5 sent as X-Seq 6', upload(srv, key, s5, { 'x-seq': '6' }), 422, 'bad_csv', 'never', undefined, 'meta_mismatch');
    await expect('meta of another trip', upload(srv, key, s5, { 'x-trip-id': tripName(9) }), 422, 'bad_csv', 'never', undefined, 'meta_mismatch');
    const v2text = zlib.gzipSync(s1.text.replace('"v":1,', '"v":2,'));
    await expect('meta v 2', upload(srv, key, { meta: s1.meta, gz: v2text, sha: shaHex(v2text) }), 422, 'format_unsupported', 'later', '86400');
    const bomb = zlib.gzipSync(Buffer.concat([Buffer.from(F.metaLine(s1.meta) + '\n'), Buffer.alloc(17 * 1024 * 1024, 0x41)]));
    await expect('17 MiB unpacked (cap 16 MiB)', upload(srv, key, { meta: s1.meta, gz: bomb, sha: shaHex(bomb) }), 422, 'bad_csv', 'never', undefined, 'too_big');
    ok(!fs.existsSync(path.join(segDir, '000001.csv.gz')) && !fs.existsSync(path.join(segDir, '000005.csv.gz')) && !fs.existsSync(path.join(dir, 'cars', CAR, 'trips', tripName(9))),
        '4 none of those wrote a file');
    r = await request(srv, { path: '/api/v1/nothing' });
    ok(r.status === 404 && r.json.error === 'not_found' && r.json.retry === 'later', '4 an unknown API path: 404 later (a wrong prefix must not make the car drop segments)', r.text);
    r = await request(srv, { path: '/api/v1/segments' });
    ok(r.status === 405 && r.json.retry === 'later' && r.headers.allow === 'POST', '4 GET /api/v1/segments: 405 later, Allow: POST', r.text);
    r = await upload(srv, key, s1);
    ok(r.status === 201 && r.json.stored === 'new', '4 the right upload after all those: 201', r.text);
    await srv.close();
}

/* ======================= 5. bodies ======================= */

/**
 * A request whose body the test writes by hand: start({ headers, path }) -> { req, write(buf), end(), response
 * (Promise of { status, headers, text } or { error }) }.
 */
function rawRequest(srv, o) {
    const agent = o.agent || false;
    let resolveRes;
    const response = new Promise((r) => { resolveRes = r; });
    const req = http.request({ host: '127.0.0.1', port: srv.port, method: o.method || 'POST', path: o.path, headers: o.headers, agent }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => resolveRes({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString('utf8'), at: Date.now() }));
        res.on('error', (e) => resolveRes({ error: e.code || String(e) }));
    });
    req.on('error', (e) => resolveRes({ error: e.code || String(e) }));
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    if (o.flush) req.flushHeaders();
    return { req, response, write: (b) => new Promise((r) => req.write(b, () => r())), end: () => req.end() };
}

function segHeaders(key, seg, over) {
    const h = {
        authorization: 'Bearer ' + key, 'content-type': 'application/gzip', 'x-car-id': seg.meta.car, 'x-trip-id': seg.meta.trip,
        'x-seq': String(seg.meta.seq), 'x-sha256': seg.sha, 'x-rec-format': '1', 'content-length': String(seg.gz.length)
    };
    Object.keys(over || {}).forEach((k) => { if (over[k] === null) delete h[k]; else h[k] = over[k]; });
    return h;
}

async function checkBodies() {
    const dir = tmpDir();
    const srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const body = crypto.randomBytes(300000);
    const rr = rawRequest(srv, { path: '/api/v1/segments', agent, headers: { authorization: 'Bearer ' + newKey(), 'content-type': 'application/gzip', 'content-length': String(body.length), 'x-car-id': CAR } });
    await rr.write(body.subarray(0, 100000));
    const early = await Promise.race([rr.response, sleep(300).then(() => null)]);
    ok(early === null, '5 an answer found before the body (401) waits until the body has come', early && early.status);
    await rr.write(body.subarray(100000));
    rr.end();
    const res = await rr.response;
    ok(res.status === 401 && JSON.parse(res.text).error === 'bad_token' && res.headers.connection !== 'close', '5 ... then 401 arrives, the connection kept', JSON.stringify(res));
    const again = await request(srv, { path: '/healthz', agent });
    ok(again.status === 200 && again.reused === true, '5 the next request reuses the same socket (no reset)', again.reused);
    agent.destroy();
    const s0 = segOf(tripName(5), 0);
    const big = rawRequest(srv, { path: '/api/v1/segments', flush: true, headers: segHeaders(key, s0, { 'content-length': String(2 * 1048576) }) });
    const r413 = await Promise.race([big.response, sleep(2000).then(() => ({ error: 'timeout' }))]);
    ok(r413.status === 413 && r413.headers.connection === 'close' && JSON.parse(r413.text).error === 'too_large' && JSON.parse(r413.text).retry === 'never',
        '5 a body declared over 1 MiB: 413 too_large at once, Connection: close', JSON.stringify(r413));
    big.req.destroy();
    // a declared body over the cap with an early error: no drain, closed at once
    const bad = rawRequest(srv, { path: '/api/v1/segments', flush: true, headers: { 'content-type': 'application/gzip', 'content-length': String(5 * 1048576) } });
    const rb = await Promise.race([bad.response, sleep(2000).then(() => ({ error: 'timeout' }))]);
    ok(rb.status === 401 && rb.headers.connection === 'close', '5 an early error with a body declared over the cap: answered at once and closed', JSON.stringify(rb));
    bad.req.destroy();
    await srv.close();
}

/* ======================= 6. limits and the disk ======================= */

async function checkLimits() {
    const TOK_A = 'a'.repeat(40), TOK_B = 'b'.repeat(40);
    const env = { RECV_TOKENS: 'car-aaaaaa:' + TOK_A + ',car-bbbbbb:' + TOK_B };
    let srv = await startServer(tmpDir(), env, { perCarRate: 1, perCarBurst: 3 });
    const segA = (seq) => segment({ car: 'car-aaaaaa', trip: tripName(6), seq, tripMono0: MONO, mono0: MONO + seq * 60000, off: OFF, rows: 50 });
    const rs = [];
    for (let i = 0; i < 4; i++) rs.push(await upload(srv, TOK_A, segA(i)));
    ok(rs.slice(0, 3).every((x) => x.status === 201) && rs[3].status === 429 && rs[3].json.error === 'rate_limited' && rs[3].json.retry === 'backoff' && rs[3].headers['retry-after'] === '1',
        '6 the car\'s token bucket (here 1/s, burst 3): the 4th at once is 429 rate_limited, Retry-After 1', rs.map((x) => x.status).join(','));
    const rb = await upload(srv, TOK_B, segment({ car: 'car-bbbbbb', trip: tripName(6), seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, rows: 50 }));
    ok(rb.status === 201, '6 another car has its own bucket', rb.status);
    NOW += 1000;
    const r4 = await upload(srv, TOK_A, segA(3));
    ok(r4.status === 201, '6 a second later it goes through', r4.status);
    NOW -= 10 * 60000;
    const r5 = await upload(srv, TOK_A, segA(4));
    NOW += 1000;
    const r6 = await upload(srv, TOK_A, segA(5));
    ok(r5.status === 429 && r6.status === 201, '6 the clock stepping back 10 min (NTP) neither refills nor drains the bucket', r5.status + ' ' + r6.status);
    NOW = T0;
    await srv.close();
    // in flight
    srv = await startServer(tmpDir(), env, { perCarInFlight: 1 });
    const s0 = segA(0);
    const slow = rawRequest(srv, { path: '/api/v1/segments', headers: segHeaders(TOK_A, s0) });
    await slow.write(s0.gz.subarray(0, 100));
    await sleep(50);
    const second = await upload(srv, TOK_A, segA(1));
    const otherCar = await upload(srv, TOK_B, segment({ car: 'car-bbbbbb', trip: tripName(6), seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, rows: 50 }));
    await slow.write(s0.gz.subarray(100));
    slow.end();
    const first = await slow.response;
    ok(second.status === 429 && second.json.error === 'rate_limited' && otherCar.status === 201 && first.status === 201, '6 one upload in flight per car (here 1): the second waits (429), other cars not', [first.status, second.status, otherCar.status].join(','));
    const third = await upload(srv, TOK_A, segA(1));
    ok(third.status === 201, '6 ... and goes through once the first is done', third.status);
    await srv.close();
    srv = await startServer(tmpDir(), env, { globalInFlight: 1 });
    const slow2 = rawRequest(srv, { path: '/api/v1/segments', headers: segHeaders(TOK_A, s0) });
    await slow2.write(s0.gz.subarray(0, 100));
    await sleep(50);
    const g = await upload(srv, TOK_B, segment({ car: 'car-bbbbbb', trip: tripName(6), seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, rows: 50 }));
    await slow2.write(s0.gz.subarray(100));
    slow2.end();
    await slow2.response;
    ok(g.status === 429, '6 all cars together: globalInFlight (here 1)', g.status);
    await srv.close();
    // the disk cap
    const dirC = tmpDir();
    srv = await startServer(dirC, env, { maxBytes: 1 });
    const c1 = await upload(srv, TOK_A, segA(0));
    const c2 = await upload(srv, TOK_A, segA(1));
    const h = await request(srv, { path: '/healthz' });
    ok(c1.status === 201 && c2.status === 507 && c2.json.error === 'storage_full' && c2.json.retry === 'later' && c2.headers['retry-after'] === '3600',
        '6 at the disk cap: 507 storage_full (later, Retry-After 3600)', c1.status + ' ' + c2.status + ' ' + c2.text);
    ok(!fs.existsSync(path.join(dirC, 'cars', 'car-aaaaaa', 'trips', tripName(6), 'seg', '000001.csv.gz')) && fs.existsSync(path.join(dirC, 'cars', 'car-aaaaaa', 'trips', tripName(6), 'seg', '000000.csv.gz')),
        '6 ... and deletes nothing (RECV_ON_FULL=refuse)');
    ok(h.status === 200, '6 a full cap is not "unhealthy": /healthz still 200', h.status);
    const list = await get(srv, '/');
    ok(/Место для поездок кончилось/.test(list.text), '6 the trip list says the cap is reached');
    await srv.close();
    srv = await startServer(tmpDir(), env, { minFree: Number.MAX_SAFE_INTEGER, healthEveryMs: 0 });
    const d1 = await upload(srv, TOK_A, segA(0));
    const hz = await request(srv, { path: '/healthz' });
    ok(d1.status === 507 && hz.status === 503 && hz.json.ok === false && Object.keys(hz.json).length === 1, '6 less than RECV_MIN_FREE on the disk: 507, /healthz 503 {"ok":false} (no details)', d1.status + ' ' + hz.status + ' ' + hz.text);
    await srv.close();
    // prune: the cap fits about one and a half trips of one small segment
    const small = (trip, seq) => segment({ car: 'car-aaaaaa', trip, seq, tripMono0: MONO, mono0: MONO + seq * 60000, off: OFF, rows: 50 });
    srv = await startServer(tmpDir(), env);
    await upload(srv, TOK_A, small(tripName(1), 0));
    const one = srv.store.used;
    await srv.close();
    const dirP = tmpDir();
    srv = await startServer(dirP, Object.assign({ RECV_ON_FULL: 'prune' }, env), { maxBytes: Math.floor(one * 1.5) });
    const pA = await upload(srv, TOK_A, small(tripName(1), 0));
    NOW += 600000;
    const pB = await upload(srv, TOK_A, small(tripName(2), 0));
    const pB1 = await upload(srv, TOK_A, small(tripName(2), 1));
    NOW = T0;
    const trips = fs.readdirSync(path.join(dirP, 'cars', 'car-aaaaaa', 'trips'));
    ok(pA.status === 201 && pB.status === 201 && pB1.status === 201 && trips.length === 1 && trips[0] === tripName(2) && LOGS.some((l) => /"ev":"pruned"/.test(l)),
        '6 RECV_ON_FULL=prune: at the cap the oldest trip goes (never the one being written), the upload is taken', [pA.status, pB.status, pB1.status].join(',') + ' ' + trips.join(','));
    const pB2 = await upload(srv, TOK_A, small(tripName(2), 2));
    ok(pB2.status === 507, '6 ... and when only the trip being written is left: 507', pB2.status + ' ' + pB2.text);
    ok(srv.store.used > one && srv.store.used < 3 * one && srv.store.list().length === 1, '6 ... the index and the byte count follow', srv.store.used + ' ' + one);
    await srv.close();
    // N2-1: prune that throws (the oldest trip's folder cannot be removed: EACCES after a copy made as root) gives the
    // upload's in-flight slot back: 500 each time, never 429 after 4 of them, and taken again once the folder can go
    const dirQ = tmpDir();
    srv = await startServer(dirQ, Object.assign({ RECV_ON_FULL: 'prune' }, env), { maxBytes: Math.floor(one * 0.9) });
    const q0 = await upload(srv, TOK_A, small(tripName(1), 0));
    const realPrune = srv.store.prune;
    let pruneThrows = 0;
    srv.store.prune = function () { pruneThrows++; const e = new Error('EACCES: permission denied, rmdir'); e.code = 'EACCES'; return Promise.reject(e); };
    NOW += 600000;
    const qs = [];
    for (let i = 0; i < 6; i++) qs.push(await upload(srv, TOK_A, small(tripName(2), 0)));
    const qLogBody = zlib.gzipSync(Buffer.from('log'));
    const qLog = await request(srv, { method: 'POST', path: '/api/v1/logs', body: qLogBody, headers: { authorization: 'Bearer ' + TOK_A, 'content-type': 'application/gzip',
        'x-car-id': 'car-aaaaaa', 'x-log-name': 'cat_clusters.log', 'x-sha256': shaHex(qLogBody) } });
    srv.store.prune = realPrune;
    const qOk = await upload(srv, TOK_A, small(tripName(2), 0));
    NOW = T0;
    ok(q0.status === 201 && pruneThrows >= 6 && qs.every((r) => r.status === 500 && r.json && r.json.error === 'internal') && qLog.status !== 429 && qOk.status === 201,
        '6 RECV_ON_FULL=prune with a prune that throws (N2-1): 500 each time, never 429 rate_limited (the slot comes back), stored once the old trip can go',
        q0.status + ' ' + qs.map((r) => r.status + (r.json ? ':' + r.json.error : '')).join(',') + ' log ' + qLog.status + ' then ' + qOk.status);
    await srv.close();
}

/* ======================= 7. the failure limiter ======================= */

async function checkLimiter() {
    const TOK = 'c'.repeat(40);
    const srv = await startServer(tmpDir(), { RECV_TRUST_PROXY: '1', RECV_TOKENS: 'car-cccccc:' + TOK });
    const ping = (k, ip) => request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + k }, ip });
    const r20 = [];
    for (let i = 0; i < 20; i++) r20.push(await ping(newKey(), '10.5.5.5'));
    const blocked = await ping(TOK, '10.5.5.5');
    ok(r20.every((x) => x.status === 401) && blocked.status === 429 && blocked.json.error === 'too_many_failures' && blocked.json.retry === 'backoff' &&
        Number(blocked.headers['retry-after']) > 890 && Number(blocked.headers['retry-after']) <= 900, '7 20 different wrong keys from one address: blocked 15 min, the right key too (429)', blocked.status + ' ' + blocked.headers['retry-after']);
    const ui = await login(srv, { ip: '10.5.5.5' });
    ok(ui.r.status === 303 && ui.cookie, '7 the login page from that address still works (the car\'s keys and the login are counted apart)', ui.r.status);
    const otherIp = await ping(TOK, '10.7.7.7');
    ok(otherIp.status === 200, '7 another address is not affected', otherIp.status);
    const stale = newKey();
    for (let i = 0; i < 40; i++) await ping(stale, '10.6.6.6');
    const after = await ping(TOK, '10.6.6.6');
    ok(after.status === 200, '7 one stale key asked 40 times (a car whose code ran out) is never a block', after.status);
    const spoof = await ping(TOK, '10.5.5.5, 10.8.8.8');
    const real = await ping(TOK, '1.2.3.4, 10.5.5.5');
    ok(spoof.status === 200 && real.status === 429, '7 X-Forwarded-For: the rightmost entry counts (what our proxy added), the client\'s own entries do not', spoof.status + ' ' + real.status);
    NOW += 15 * 60000 + 1000;
    const later = await ping(TOK, '10.5.5.5');
    ok(later.status === 200, '7 15 min later the block is over', later.status);
    NOW = T0;
    // the login page's own limiter (login.js): 10 different wrong passwords from one address block it, the car's API not
    for (let i = 0; i < 10; i++) {
        NOW += 7000;            // under the 10 a minute of the address's bucket
        await login(srv, { pass: 'wrong-password-' + i, ip: '10.9.0.1' });
    }
    const uiBlocked = await login(srv, { ip: '10.9.0.1' });
    const apiThere = await ping(TOK, '10.9.0.1');
    ok(uiBlocked.r.status === 429 && /неверных попыток/.test(uiBlocked.r.text) && !uiBlocked.cookie && apiThere.status === 200, '7 10 wrong passwords: the login blocked 15 min for that address (the right one too), the car\'s API not', uiBlocked.r.status + ' ' + apiThere.status);
    const noCred = [];
    for (let i = 0; i < 30; i++) noCred.push((await request(srv, { path: '/', ip: '10.9.0.2' })).status);
    const thenOk = await login(srv, { ip: '10.9.0.2' });
    ok(noCred.every((x) => x === 303) && thenOk.r.status === 303 && thenOk.cookie, '7 asking without a session (the browser\'s first visit) is never a failure: 303 to the login page, then the login works', noCred[0] + ' ' + thenOk.r.status);
    NOW = T0;
    await srv.close();
    // no trusted proxy: X-Forwarded-For is ignored
    const srv2 = await startServer(tmpDir(), { RECV_TOKENS: 'car-cccccc:' + TOK });
    for (let i = 0; i < 20; i++) await request(srv2, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + newKey() }, ip: '10.10.0.' + i });
    const direct = await request(srv2, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + TOK }, ip: '10.11.0.1' });
    ok(direct.status === 429, '7 without RECV_TRUST_PROXY, X-Forwarded-For is ignored (all from the peer address)', direct.status);
    await srv2.close();
    ok(HL.isPrivate('172.18.0.2') && HL.isPrivate('::ffff:10.0.0.1') && HL.isPrivate('fd00::1') && !HL.isPrivate('8.8.8.8') && !HL.isPrivate('172.32.0.1'),
        '7 private peers (the proxy on the same host or Docker network) only');
}

/* ======================= 8. the car's app logs ======================= */

async function checkLogs() {
    const dir = tmpDir();
    const srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const logGz = zlib.gzipSync('2026-12-15 rec rates: speed_kmh 598\n');
    const send = (over, buf) => {
        const b = buf || logGz;
        const h = { authorization: 'Bearer ' + key, 'content-type': 'application/gzip', 'x-car-id': CAR, 'x-sha256': shaHex(b), 'x-log-name': 'cat_clusters.log' };
        Object.keys(over || {}).forEach((k) => { if (over[k] === null) delete h[k]; else h[k] = over[k]; });
        return request(srv, { method: 'POST', path: '/api/v1/logs', headers: h, body: b });
    };
    let r = await send();
    const ldir = path.join(dir, 'cars', CAR, 'logs');
    const files = fs.existsSync(ldir) ? fs.readdirSync(ldir) : [];
    ok(r.status === 201 && r.json.ok === true && files.length === 1 && /^20261215T083000000Z_cat_clusters\.log\.gz$/.test(files[0]) && fs.readFileSync(path.join(ldir, files[0])).equals(logGz),
        '8 POST /api/v1/logs: 201, kept as cars/<car>/logs/<utc>_<name>.gz, the bytes as sent', r.status + ' ' + files.join(','));
    r = await send({ 'x-log-name': '../keys.json' });
    ok(r.status === 400 && r.json.detail === 'x-log-name', '8 a log name with a slash: 400', r.text);
    r = await send({ 'x-car-id': 'car-0ther1' });
    ok(r.status === 403 && r.json.error === 'wrong_car', '8 another car\'s id: 403 wrong_car', r.text);
    r = await send({ 'x-sha256': shaHex('x') });
    ok(r.status === 422 && r.json.error === 'bad_checksum', '8 a wrong sha: 422', r.text);
    const notGz = Buffer.from('plain text log');
    r = await send({}, notGz);
    ok(r.status === 422 && r.json.error === 'not_gzip', '8 not gzip: 422 not_gzip', r.text);
    r = await send({ authorization: null });
    ok(r.status === 401, '8 no key: 401', r.status);
    for (let i = 0; i < 23; i++) { NOW += 1000; await send(); }
    NOW = T0;
    ok(fs.readdirSync(ldir).length === 20, '8 the newest 20 per car are kept', fs.readdirSync(ldir).length);
    const page = await get(srv, '/cars');
    const m = /href="(\/cars\/car-3f9a2c\/logs\/[^"]+)"/.exec(page.text);
    const dl = m ? await get(srv, m[1]) : null;
    ok(dl && dl.status === 200 && dl.buf.equals(logGz) && dl.headers['content-type'] === 'application/gzip', '8 /cars links the logs; they download as sent', dl && dl.status);
    const trav = await get(srv, '/cars/car-3f9a2c/logs/..%2f..%2fkeys.json');
    const trav2 = await get(srv, '/cars/car-3f9a2c/logs/keys.json');
    ok(trav.status === 404 && trav2.status === 404, '8 a log path that is not a log file name: 404', trav.status + ' ' + trav2.status);
    await srv.close();
}

/* ======================= 9. atomic writes and the restart ======================= */

async function checkAtomic() {
    const dir = tmpDir();
    let crash = null;
    const hooks = { afterTmpWrite: (tmp, file) => { if (crash && crash.test(file)) { crash = null; const e = new Error('simulated crash'); e.code = 'EIO'; throw e; } } };
    let srv = await startServer(dir, {}, { hooks });
    const key = await pairCar(srv, CAR);
    const trip = tripName(9);
    const segDir = path.join(dir, 'cars', CAR, 'trips', trip, 'seg');
    for (let i = 0; i < 3; i++) await upload(srv, key, segOf(trip, i));
    crash = /000003\.csv\.gz$/;
    let r = await upload(srv, key, segOf(trip, 3));
    ok(r.status === 500 && r.json.error === 'internal' && r.json.retry === 'backoff' && !fs.existsSync(path.join(segDir, '000003.csv.gz')) && !fs.readdirSync(path.join(dir, 'tmp')).length,
        '9 a write that dies before its rename: 500 (backoff), no segment file, nothing left in tmp/', r.status + ' ' + fs.readdirSync(segDir).join(','));
    r = await upload(srv, key, segOf(trip, 3));
    ok(r.status === 201 && r.json.stored === 'new', '9 the car\'s retry: 201 new', r.text);
    crash = /000004\.json$/;
    r = await upload(srv, key, segOf(trip, 4));
    const gzThere = fs.existsSync(path.join(segDir, '000004.csv.gz')), jsThere = fs.existsSync(path.join(segDir, '000004.json'));
    r = await upload(srv, key, segOf(trip, 4));
    const tj = JSON.parse(fs.readFileSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'), 'utf8'));
    ok(gzThere && !jsThere && r.status === 200 && r.json.stored === 'duplicate' && tj.segs.length === 5 && fs.existsSync(path.join(segDir, '000004.json')),
        '9 dying between the data and its summary: the retry is a duplicate, and the summary and trip.json are made then', r.status + ' ' + tj.segs.length);
    // a body cut off on the way
    const s5 = segOf(trip, 5);
    const cut = rawRequest(srv, { path: '/api/v1/segments', headers: segHeaders(key, s5) });
    await cut.write(s5.gz.subarray(0, 5000));
    await sleep(50);
    cut.req.destroy();
    await cut.response;
    await sleep(100);
    ok(!fs.existsSync(path.join(segDir, '000005.csv.gz')) && !fs.readdirSync(path.join(dir, 'tmp')).length && srv.inFlight() === 0, '9 a body cut off on the way leaves nothing (and nothing in flight)');
    const before = JSON.parse(fs.readFileSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'), 'utf8'));
    const usedBefore = srv.store.used;
    await srv.close();
    // the next start repairs
    fs.writeFileSync(path.join(dir, 'tmp', '123.4.abcd.tmp'), 'half a segment');
    fs.mkdirSync(path.join(dir, 'tmp', 'junkdir'));
    fs.unlinkSync(path.join(segDir, '000001.json'));
    fs.unlinkSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'));
    fs.writeFileSync(path.join(segDir, 'notes.txt'), 'the owner\'s own file');
    const n0 = LOGS.length;
    srv = await startServer(dir);
    const after = JSON.parse(fs.readFileSync(path.join(dir, 'cars', CAR, 'trips', trip, 'trip.json'), 'utf8'));
    ok(!fs.readdirSync(path.join(dir, 'tmp')).length, '9 restart: tmp/ emptied');
    ok(fs.existsSync(path.join(segDir, '000001.json')) && LOGS.slice(n0).some((l) => /seg_summary_made/.test(l)), '9 restart: a segment without its summary gets one');
    ok(after.segs.length === before.segs.length && after.rows === before.rows && after.dist_m === before.dist_m && after.segs[0].variants === before.segs[0].variants &&
        LOGS.slice(n0).some((l) => /trip_rebuilt/.test(l)), '9 restart: trip.json rebuilt, the same as before', JSON.stringify([after.segs.length, after.dist_m, before.dist_m]));
    ok(srv.store.used === usedBefore, '9 restart: the byte count is the same as the running count', srv.store.used + ' vs ' + usedBefore);
    ok(fs.existsSync(path.join(segDir, 'notes.txt')), '9 files the receiver does not know are left alone');
    r = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    ok(r.status === 200, '9 the keys survive a restart', r.status);
    const kj = fs.statSync(path.join(dir, 'keys.json'));
    ok((kj.mode & 0o777) === 0o600 && !/"key"/.test(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8')) && fs.readFileSync(path.join(dir, 'keys.json'), 'utf8').indexOf(key) < 0,
        '9 keys.json is 0600 and holds no key, only hashes');
    await srv.close();
    fs.writeFileSync(path.join(dir, 'keys.json'), '{"v":1,"cars":');
    srv = await startServer(dir);
    r = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    ok(r.status === 401 && fs.readdirSync(dir).some((f) => /^keys\.json\.broken-\d+$/.test(f)), '9 a broken keys.json is set aside (the car pairs again); the server starts', r.status);
    await srv.close();
}

/* ======================= 10. the web page ======================= */

/** A trip of 5 segments: 0 and 1 with the clock set, 2 missing, 3 before the clock was set, 4 the last, with a later column. */
async function uploadTripWithGap(srv, key, trip) {
    const segs = [segOf(trip, 0), segOf(trip, 1), segOf(trip, 3, { clock: 'unset' }), segOf(trip, 4, { final: true, extra: ['zz_new'] })];
    for (const sg of segs) {
        const r = await upload(srv, key, sg);
        if (r.status !== 201) throw new Error('upload ' + sg.meta.seq + ': ' + r.status + ' ' + r.text);
    }
    return segs;
}

const CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
function secHeaders(h) {
    return h['content-security-policy'] === CSP && h['referrer-policy'] === 'same-origin' && h['x-content-type-options'] === 'nosniff' &&
        h['x-frame-options'] === 'DENY' && h['cache-control'] === 'private, no-store' && h['strict-transport-security'] === 'max-age=31536000';
}

async function checkPages() {
    const dir = tmpDir();
    const srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const trip = tripName(10);
    const segs = await uploadTripWithGap(srv, key, trip);
    let r = await request(srv, { path: '/' });
    ok(r.status === 303 && r.headers.location === '/login?next=%2F' && !r.headers['www-authenticate'] && r.text.indexOf(trip) < 0, '10 the page needs the login (303 to /login?next=%2F, no trip shown, no browser prompt)', r.status + ' ' + r.headers.location);
    r = await request(srv, { path: '/t/' + CAR + '/' + trip + '.csv' });
    ok(r.status === 303 && r.text.indexOf('speed_kmh') < 0 && r.headers.location === '/login?next=' + encodeURIComponent('/t/' + CAR + '/' + trip + '.csv'), '10 ... the downloads too (303, back to the file after the login)', r.status);
    let lg = await login(srv, { pass: PASS + 'x' });
    ok(lg.r.status === 401 && !lg.cookie && /Неверный логин или пароль/.test(lg.r.text), '10 a wrong password: 401, no session', lg.r.status);
    const wrongPass = lg.r.text.replace(/name="_csrf" value="[^"]*"/, '');
    lg = await login(srv, { user: 'admin' });
    ok(lg.r.status === 401 && !lg.cookie && lg.r.text.replace(/name="_csrf" value="[^"]*"/, '').replace('value="admin"', 'value="owner"') === wrongPass, '10 a wrong user: the same 401 page, word for word', lg.r.status);
    r = await request(srv, { path: '/', headers: { authorization: 'Basic ' + Buffer.from('owner:' + PASS).toString('base64') } });
    ok(r.status === 303 && !r.headers['www-authenticate'], '10 a right Basic header is never read any more (303, no WWW-Authenticate)', r.status);
    r = await get(srv, '/');
    ok(r.status === 200 && r.text.indexOf('href="/t/' + CAR + '/' + trip + '"') > 0 && /15\.12\.2026 08:30/.test(r.text) && /пропущены 2/.test(r.text) &&
        /Макс\. км\/ч/.test(r.text) && /Длительность/.test(r.text) && /<html lang="ru">/.test(r.text), '10 the trip list: the trip, its start in RECV_TZ, the missing segment, Russian', r.status);
    ok(secHeaders(r.headers), '10 the security headers on the page (CSP, Referrer-Policy same-origin, nosniff, DENY, no-store, HSTS a year: SEC4)', JSON.stringify(r.headers));
    const api = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    const unauth = await request(srv, { path: '/' });
    ok(secHeaders(api.headers) && secHeaders(unauth.headers), '10 ... and on the API and the answer without a session');
    ok(r.text.indexOf('<script') < 0, '10 no script on the page');
    r = await get(srv, '/t/' + CAR + '/' + trip);
    const t = r.text;
    const svgs = (t.match(/<svg /g) || []).length, polys = (t.match(/<polyline /g) || []).length;
    ok(r.status === 200 && svgs >= 9 && polys >= 20, '10 the trip page: SVG charts with polylines', svgs + ' svg, ' + polys + ' polylines');
    ['Скорость', 'Обороты', 'Передача', 'Наддув', 'Температуры', 'Давление масла', 'Перегрузки', 'Трек GPS', 'Остальные датчики', 'Новые столбцы'].forEach((h) => {
        ok(t.indexOf(h) > 0, '10 the trip page has «' + h + '»');
    });
    const speedSvg = /<h3>Скорость, км\/ч<\/h3>(<svg[\s\S]*?<\/svg>)/.exec(t);
    ok(speedSvg && (speedSvg[1].match(/<polyline /g) || []).length === 2, '10 the speed line breaks at the missing segment (2 lines)', speedSvg && (speedSvg[1].match(/<polyline /g) || []).length);
    const boostSvg = /<h3>Наддув, кПа<\/h3><div>([\s\S]*?)<\/div>(<svg[\s\S]*?<\/svg>)/.exec(t);
    ok(boostSvg && /Наддув \(FES\)/.test(boostSvg[1]) && /Наддув \(блок мотора\)/.test(boostSvg[1]) && /stroke-dasharray/.test(boostSvg[2]), '10 boost: FES and the engine unit, the target dashed', !!boostSvg);
    ok(/<svg viewBox="0 0 332 332" class="gg"/.test(t) && /<svg viewBox="[^"]+" class="trk"/.test(t), '10 the G-G grid and the GPS track');
    ok(/href="https:\/\/www\.openstreetmap\.org\/\?mlat=48\.8583\d\d&amp;mlon=2\.2944\d\d#map=15\//.test(t) && /rel="noreferrer noopener"/.test(t), '10 «Открыть на OpenStreetMap» at the start point, no referrer');
    ok(t.indexOf('href="/t/' + CAR + '/' + trip + '.csv"') > 0 && t.indexOf('.csv?excel=1"') > 0 && t.indexOf('href="/t/' + CAR + '/' + trip + '.gpx"') > 0, '10 CSV, CSV for Excel, GPX links');
    ok(/пропущены 2/.test(t) && /Часть сегментов записана до того/.test(t) && /4 \(|4 <span/.test(t), '10 the trip page says what is missing and that part of the time was filled in');
    ok(/>08:30:00<\/text>/.test(t) && /text-anchor="end" font-size="11" fill="#555">08:35:00<\/text>/.test(t), '10 the x axis in local time (RECV_TZ), seconds on a short trip', (t.match(/>\d\d:\d\d(:\d\d)?<\/text>/g) || []).slice(0, 5).join(' '));
    ok(t.indexOf('<script') < 0, '10 no script on the trip page');
    for (const bad of ['/t/../../etc/passwd', '/t/' + CAR + '/..%2f..%2fkeys.json', '/t/CAR-X/' + trip, '/t/' + CAR + '/' + trip + '.json', '/t/' + CAR + '/' + trip + '/../../../keys.json',
        '/t/' + CAR + '/nosuchtrip1', '/keys.json', '/t/' + CAR + '/' + trip + '.csv/x', '/cars/' + CAR + '/logs/../../keys.json']) {
        const x = await get(srv, bad);
        ok(x.status === 404 && x.text.indexOf('"cars"') < 0, '10 ' + bad + ' -> 404', x.status);
    }
    ok(S.esc('<script>"&\'') === '&lt;script&gt;&quot;&amp;&#39;', '10 esc()');
    r = await get(srv, '/', { method: 'HEAD' });
    ok(r.status === 200 && r.buf.length === 0, '10 HEAD /', r.status);
    r = await request(srv, { method: 'POST', path: '/', headers: { authorization: AUTH, origin: 'http://127.0.0.1:' + srv.port }, body: 'x' });
    ok(r.status === 405, '10 POST / -> 405', r.status);
    r = await get(srv, '/cars');
    ok(r.status === 200 && r.text.indexOf(CAR) > 0 && /Отключить ключ/.test(r.text) && /Открыть сопряжение на 10 минут/.test(r.text), '10 /cars: the car, its key, «Отключить ключ», «Открыть сопряжение на 10 минут»');
    const fp = shaHex(key).slice(0, 8);
    ok(r.text.indexOf(fp) > 0 && r.text.indexOf(key) < 0 && r.text.indexOf(shaHex(key)) < 0, '10 /cars shows the key\'s 8-hex fingerprint only');
    r = await formPost(srv, '/cars/revoke', { car: CAR, fp });
    const up = await upload(srv, key, segOf(trip, 5));
    ok(r.status === 303 && up.status === 401 && up.json.error === 'bad_token', '10 «Отключить ключ»: the car\'s uploads are refused afterwards (401)', r.status + ' ' + up.status);
    await srv.close();
    return { dir, trip, segs };
}

/* ======================= 11. CSV and GPX ======================= */

async function checkDownloads(prev) {
    const srv = await startServer(prev.dir);
    const trip = prev.trip, segs = prev.segs;
    let r = await get(srv, '/t/' + CAR + '/' + trip + '.csv');
    const lines = r.text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    const head = 'utc_ms,time,mono_ms,fresh,' + F.KEYS.join(',') + ',zz_new';
    ok(r.status === 200 && /^text\/csv/.test(r.headers['content-type']) && r.headers['content-disposition'] === 'attachment; filename="' + CAR + '_' + trip + '.csv"',
        '11 CSV: 200, text/csv, a download named after the car and the trip', r.status + ' ' + r.headers['content-disposition']);
    ok(lines[0] === head, '11 CSV header: utc_ms,time,mono_ms,fresh, every format-1 column in order, then later columns', lines[0].slice(0, 80));
    ok(lines.length === 1 + 4 * 600, '11 CSV: every row of every segment, in seq order', lines.length);
    const clk = T.tzClock('UTC');
    let same = 0, utcOk = 0, timeOk = 0, freshOk = 0;
    // the merged mask covers every format-1 column plus the later one (zz_new): ceil(n / 4) hex digits, as trips.js writes it
    const mergedFreshLen = Math.ceil((F.KEYS.length + 1) / 4);
    segs.forEach((sg, k) => {
        sg.lines.forEach((ln, i) => {
            const orig = ln.split(',');
            const got = lines[1 + k * 600 + i].split(',');
            const want = orig.slice(3).concat(sg.cols.length === F.KEYS.length ? [''] : []);
            if (got.slice(4).join(',') === want.join(',') && got[2] === orig[1]) same++;
            const utc = sg.meta.clock === 'ok' ? Number(orig[0]) : Math.round(Number(orig[1]) + OFF);
            if (Number(got[0]) === utc) utcOk++;
            if (got[1] === clk.stamp(utc)) timeOk++;
            const bitsW = F.freshBits(orig[2], sg.cols.length), bitsG = F.freshBits(got[3], F.KEYS.length + 1);
            if (bitsW.every((b, j) => b === bitsG[j]) && got[3].length === mergedFreshLen) freshOk++;
        });
    });
    ok(same === 2400, '11 CSV: every cell as the car wrote it (a later column empty where a segment lacks it)', same);
    ok(utcOk === 2400, '11 CSV: utc_ms as written, and back-filled for the segment written before the clock was set', utcOk);
    ok(timeOk === 2400, '11 CSV: time is the local time of utc_ms', timeOk);
    ok(freshOk === 2400, '11 CSV: the fresh mask, re-numbered for the merged header', freshOk);
    r = await get(srv, '/t/' + CAR + '/' + trip + '.csv?excel=1');
    const ex = r.text;
    const exl = ex.split('\r\n');
    ok(r.status === 200 && ex.charCodeAt(0) === 0xFEFF && exl[0] === '\uFEFF' + head.replace(/,/g, ';') && exl.length === 2 + 2400 && exl[exl.length - 1] === '' &&
        ex.split('\n').length === exl.length, '11 CSV for Excel: a BOM, ";" separators, CRLF', exl[0].slice(0, 40));
    const row = exl[1].split(';');
    const sp = row[4];
    ok(/^\d+,\d$/.test(sp) && row.indexOf('D') > 0 && row.indexOf('SPORT') > 0 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{3}$/.test(row[1]) && !/\./.test(row.slice(4).join('')),
        '11 CSV for Excel: decimal commas, text cells as they are', exl[1].slice(0, 80));
    // DATA5: Excel reads a bare mask like 00000000000000e5 as 0E+5 (and an all-digit one as a number): 0x<hex> there
    const exFresh = exl.slice(1, -1).map((l) => l.split(';')[3]);
    const plFresh = lines.slice(1).map((l) => l.split(',')[3]);
    const plainMask = new RegExp('^[0-9a-f]{' + Math.ceil((F.KEYS.length + 1) / 4) + '}$');
    ok(exFresh.length === 2400 && exFresh.every((f, i) => /^0x[0-9a-f]+$/.test(f) && f.slice(2) === plFresh[i]) && plFresh.every((f) => plainMask.test(f)),
        '11 CSV for Excel: fresh as 0x<hex> (text to Excel: no 0E+5), the plain CSV keeps the bare mask (DATA5)', exFresh.slice(0, 2).join(' ') + ' | ' + plFresh[0]);
    r = await get(srv, '/t/' + CAR + '/' + trip + '.gpx');
    const g = r.text;
    const pts = g.match(/<trkpt lat="(-?\d+\.\d+)" lon="(-?\d+\.\d+)"><ele>35\.0<\/ele><time>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z<\/time><\/trkpt>/g) || [];
    ok(r.status === 200 && /^application\/gpx\+xml/.test(r.headers['content-type']) && /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<gpx version="1\.1"/.test(g) && /<\/gpx>\n$/.test(g),
        '11 GPX: 200, a GPX 1.1 document', r.status);
    ok(pts.length === 240 && (g.match(/<trkpt /g) || []).length === 240, '11 GPX: a point for each real GPS sample (the fresh mask: 1 Hz here), with height and time', pts.length);
    ok((g.match(/<trkseg>/g) || []).length === 2, '11 GPX: a new track segment after the missing one');
    const firstLat = /<trkpt lat="([^"]+)"/.exec(g)[1];
    ok(firstLat === segs[0].lines[0].split(',')[3 + F.INDEX.lat], '11 GPX: the coordinates as the car wrote them', firstLat);
    // a trip whose time is unknown
    const TOK = 'd'.repeat(40);
    await srv.close();
    const srv2 = await startServer(tmpDir(), { RECV_TOKENS: 'car-dddddd:' + TOK });
    const tu = 't0123456789ab';
    await upload(srv2, TOK, segment({ car: 'car-dddddd', trip: tu, seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, clock: 'unset', rows: 30, final: true }));
    r = await get(srv2, '/t/car-dddddd/' + tu + '.csv');
    const l1 = r.text.split('\n')[1];
    const lst = await get(srv2, '/');
    const pg = await get(srv2, '/t/car-dddddd/' + tu);
    ok(/^,,\d+,/.test(l1) && /время неизвестно/.test(lst.text) && /Часы машины не были выставлены/.test(pg.text) && /\+0 с|\+\d+ с/.test(pg.text),
        '11 a trip with no clock at all: utc and time empty, «время неизвестно», the charts in minutes from the start', l1.slice(0, 30));
    r = await get(srv2, '/t/car-dddddd/' + tu + '.gpx');
    ok(r.status === 200 && (r.text.match(/<trkpt /g) || []).length === 3 && r.text.indexOf('<time>') < 0, '11 GPX without a clock: points without time', r.status);
    await srv2.close();
}

/* ======================= 12. never crashes ======================= */

async function checkNeverCrash() {
    const hooks = {
        beforeRoute: (req) => {
            if (req.url.indexOf('boom-sync') >= 0) throw new Error('boom');
            if (req.url.indexOf('boom-async') >= 0) return Promise.reject(new TypeError('boom async'));
            return undefined;
        }
    };
    const srv = await startServer(tmpDir(), {}, { hooks });
    let r = await request(srv, { path: '/api/v1/boom-sync' });
    ok(r.status === 500 && r.json && r.json.error === 'internal' && r.json.retry === 'backoff' && r.headers['retry-after'] === '30', '12 a route that throws: 500 internal (backoff) for the API', r.status + ' ' + r.text);
    r = await get(srv, '/boom-async');
    ok(r.status === 500 && /Ошибка на сервере/.test(r.text), '12 ... and a rejected promise: 500 page for the web page', r.status);
    r = await request(srv, { path: '/healthz' });
    ok(r.status === 200, '12 the server goes on', r.status);
    const raw = await new Promise((resolve) => {
        const net = require('net');
        const sock = net.connect(srv.port, '127.0.0.1', () => sock.write('GARBAGE NOT HTTP\r\n\r\n'));
        let got = '';
        sock.on('data', (d) => { got += d; });
        sock.on('close', () => resolve(got));
        sock.on('error', () => resolve(got));
        setTimeout(() => { sock.destroy(); resolve(got); }, 2000);
    });
    ok(/^HTTP\/1\.1 400/.test(raw), '12 a request that is not HTTP: 400, connection closed', raw.slice(0, 30));
    r = await request(srv, { path: '/api/v1/ping', headers: { 'x-big': 'x'.repeat(20000) } });
    ok(r.status === 431 || r.status === 400, '12 headers over 16 KB: refused by Node (431)', r.status);
    r = await get(srv, '/t/%zz/%');
    ok(r.status === 404, '12 a malformed path: 404', r.status);
    r = await request(srv, { path: '/healthz' });
    ok(r.status === 200, '12 still answering after all that', r.status);
    // close() lets a request in progress finish
    const TOK = 'e'.repeat(40);
    const srv2 = await startServer(tmpDir(), { RECV_TOKENS: 'car-eeeeee:' + TOK });
    const sg = segment({ car: 'car-eeeeee', trip: tripName(12), seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, rows: 100 });
    const slow = rawRequest(srv2, { path: '/api/v1/segments', headers: segHeaders(TOK, sg) });
    await slow.write(sg.gz.subarray(0, 200));
    await sleep(50);
    const closing = srv2.close();
    let closedEarly = false;
    closing.then(() => { closedEarly = true; });
    await sleep(200);
    const refused = await request(srv2, { path: '/healthz' }).then((x) => x.status, (e) => e.code);
    const early = closedEarly;
    await slow.write(sg.gz.subarray(200));
    slow.end();
    const res = await slow.response;
    await closing;
    ok(!early && res.status === 201 && refused === 'ECONNREFUSED', '12 close() (SIGTERM): no new connections, the upload in progress finishes (201), then it stops', [early, res.status, refused].join(','));
    await srv.close();
}

/* ======================= 13. privacy ======================= */

function checkPrivacy() {
    const all = LOGS.join('');
    ok(LOGS.length > 100 && LOGS.every((l) => { try { const o = JSON.parse(l); return o.t && o.lvl && o.ev; } catch (e) { return false; } }), '13 the log: one JSON object per line ({t, lvl, ev, ...})', LOGS.length);
    const keyHit = SECRETS.keys.filter((k) => all.indexOf(k) >= 0 || all.indexOf(shaHex(k)) >= 0);
    ok(SECRETS.keys.length >= 5 && !keyHit.length, '13 no key and no key hash in the log', keyHit.length + ' of ' + SECRETS.keys.length);
    // (each line's own time "t" left out: its milliseconds can read like a coordinate, e.g. ...:02.294Z)
    const noTime = LOGS.map((l) => { try { const o = JSON.parse(l); delete o.t; return JSON.stringify(o); } catch (e) { return l; } }).join('');
    ok(noTime.indexOf('48.85') < 0 && noTime.indexOf('2.294') < 0 && noTime.indexOf(String(LAT0).slice(0, 6)) < 0, '13 no coordinate in the log');
    const codeHit = SECRETS.codes.filter((c) => all.indexOf('"' + c + '"') >= 0);
    ok(SECRETS.codes.length >= 3 && !codeHit.length, '13 no pairing code in the log', codeHit.join(','));
    const AUTH_RE = /authorization|Bearer [A-Za-z0-9_-]|Basic [A-Za-z0-9+\/=]{8}/;
    ok(all.indexOf(PASS) < 0 && !AUTH_RE.test(all), '13 no password, no Authorization header in the log', LOGS.find((l) => AUTH_RE.test(l)) || '');
    const L = require(path.join(ROOT, 'server', 'lib', 'log.js'));
    const out = [];
    const lg = L.make((x) => out.push(x));
    lg.error('x', { msg: 'at 55.751244,37.618423 key ' + newKey(), headers: { authorization: 'Bearer x' }, body: 'secret', car: 'car-1' });
    const o = JSON.parse(out[0]);
    ok(o.msg.indexOf('55.751') < 0 && o.msg.indexOf('37.618') < 0 && !/[A-Za-z0-9_-]{40}/.test(o.msg) && !('headers' in o) && !('body' in o) && o.car === 'car-1',
        '13 the log keeps only known fields, and free text loses coordinates and key-like runs', out[0]);
}

/* ======================= 14. memory: a 3 h trip ======================= */

const HEAP_LIMIT_MB = 40;      // the child's whole old space (--max-old-space-size)
const HEAP_PEAK_MB = 32;       // what the page, the CSVs and the GPX may use at most
const HEAP_PAGE_LIMIT_MB = 12; // the trip page alone: about 8 MB do; holding the 180 summaries at once needs some 15 MB more

async function checkMemory() {
    const dir = tmpDir();
    const TOK = 'f'.repeat(40), car = 'car-f0f0f0', trip = '20261215-060000-beef';
    const srv = await startServer(dir, { RECV_TOKENS: car + ':' + TOK });
    const t0 = Date.now();
    let bad = 0;
    for (let seq = 0; seq < 180; seq++) {
        const sg = segment({ car, trip, seq, tripMono0: MONO, mono0: MONO + seq * 60000, off: OFF, final: seq === 179 });
        const r = await upload(srv, TOK, sg);
        if (r.status !== 201) bad++;
    }
    info('14 a 3 h trip (180 segments x 600 rows) uploaded in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, ' + (srv.store.used / 1048576).toFixed(1) + ' MB on disk');
    ok(!bad, '14 the 3 h trip stored', bad + ' refused');
    await srv.close();
    const run = (limit, phase) => {
        const c = childProcess.spawnSync(process.execPath, ['--max-old-space-size=' + limit, '--expose-gc', __filename, '--heap-child', dir, car, trip, phase], { encoding: 'utf8', timeout: 120000 });
        let o = null;
        try { o = JSON.parse(String(c.stdout).trim().split('\n').pop()); } catch (e) { o = null; }
        return { c, o };
    };
    const pg = run(HEAP_PAGE_LIMIT_MB, 'page');
    ok(pg.c.status === 0 && pg.o && pg.o.out.page.status === 200, '14 the trip page of a 3 h trip under a ' + HEAP_PAGE_LIMIT_MB + ' MB heap limit (one segment summary at a time, pixels not points)',
        'exit ' + pg.c.status + ' ' + String(pg.c.stderr).slice(-200));
    const all = run(HEAP_LIMIT_MB, 'all');
    const res = all.o;
    ok(all.c.status === 0 && res, '14 the page, the CSVs and the GPX of a 3 h trip under a ' + HEAP_LIMIT_MB + ' MB heap limit (no crash)', 'exit ' + all.c.status + ' ' + String(all.c.stderr).slice(-300));
    if (!res) return;
    const mb = (x) => (x / 1048576).toFixed(1);
    info('14 heap: idle ' + mb(res.base) + ' MB, peak ' + mb(res.peak) + ' MB (garbage included); over idle: page +' + mb(res.out.page.peak - res.out.page.base) + ', CSV +' + mb(res.out.csv.peak - res.out.csv.base) +
        ', Excel +' + mb(res.out.excel.peak - res.out.excel.base) + ', GPX +' + mb(res.out.gpx.peak - res.out.gpx.base) + ' MB; page ' + res.out.page.ms + ' ms, CSV ' + res.out.csv.ms + ' ms (' +
        mb(res.out.csv.n) + ' MB), Excel ' + res.out.excel.ms + ' ms, GPX ' + res.out.gpx.ms + ' ms');
    ok(res.peak < HEAP_PEAK_MB * 1048576, '14 peak heap under ' + HEAP_PEAK_MB + ' MB (R10: the rows are never all in memory)', mb(res.peak) + ' MB');
    ok(res.out.page.status === 200 && res.out.page.polylines >= 20 && res.out.list.status === 200, '14 the trip page and the list render', res.out.page.status + ' ' + res.out.page.polylines);
    ok(res.out.csv.lines === 1 + 108000 && res.out.excel.lines === 1 + 108000, '14 the CSVs have every row', res.out.csv.lines + ' ' + res.out.excel.lines);
    ok(res.out.gpx.points === 10800, '14 the GPX has every 1 Hz point', res.out.gpx.points);
}

/** The child of section 14: renders everything of the trip, samples the heap, prints JSON. */
async function heapChild(dir, car, trip, phase) {
    const srv = await R.start({ env: envFor(dir), over: { scrypt: SCRYPT_FAST }, sink: () => {} });
    const sess = await sessionOf(srv);
    if (global.gc) global.gc();
    let peak = 0;
    const base = process.memoryUsage().heapUsed;
    const sample = () => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h; };
    const timer = setInterval(sample, 2);
    const fetchCount = (p) => new Promise((resolve, reject) => {
        if (global.gc) global.gc();
        const base0 = process.memoryUsage().heapUsed;
        let peak0 = base0;
        const sample0 = () => { const h = process.memoryUsage().heapUsed; if (h > peak0) peak0 = h; sample(); };
        const timer0 = setInterval(sample0, 1);
        const t0 = Date.now();
        http.get({ host: '127.0.0.1', port: srv.port, path: p, headers: { cookie: sess.cookie } }, (res) => {
            let n = 0, lines = 0, points = 0, polylines = 0, tail = '';
            res.on('data', (d) => {
                n += d.length;
                for (let i = 0; i < d.length; i++) if (d[i] === 10) lines++;
                const s = tail + d.toString('latin1');
                points += (s.match(/<trkpt /g) || []).length - (tail.match(/<trkpt /g) || []).length;
                polylines += (s.match(/<polyline /g) || []).length - (tail.match(/<polyline /g) || []).length;
                tail = s.slice(-12);
                sample0();
            });
            res.on('end', () => { clearInterval(timer0); sample0(); resolve({ status: res.statusCode, n, lines, points, polylines, ms: Date.now() - t0, base: base0, peak: peak0 }); });
            res.on('error', reject);
        }).on('error', reject);
    });
    const out = {};
    out.list = await fetchCount('/');
    out.page = await fetchCount('/t/' + car + '/' + trip);
    if (phase === 'page') {
        clearInterval(timer);
        await srv.close();
        process.stdout.write(JSON.stringify({ base, peak, out }) + '\n');
        return;
    }
    out.csv = await fetchCount('/t/' + car + '/' + trip + '.csv');
    out.excel = await fetchCount('/t/' + car + '/' + trip + '.csv?excel=1');
    out.gpx = await fetchCount('/t/' + car + '/' + trip + '.gpx');
    clearInterval(timer);
    sample();
    await srv.close();
    process.stdout.write(JSON.stringify({ base, peak, out }) + '\n');
}

/* ======================= 15. deployment files ======================= */

function sh(cmd, args, opts) {
    return childProcess.spawnSync(cmd, args, Object.assign({ encoding: 'utf8', timeout: 120000 }, opts || {}));
}

/** Every file under dir (relative to rel), node_modules left out, sorted. */
function treeFiles(dir, rel) {
    const out = [];
    const walk = (d, r) => {
        let ents = [];
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
        ents.forEach((x) => {
            if (x.name === 'node_modules') return;
            if (x.isDirectory()) walk(path.join(d, x.name), r + '/' + x.name);
            else out.push(r + '/' + x.name);
        });
    };
    walk(dir, rel);
    return out.sort();
}

/**
 * A compose file read service by service (the plain block style these files use: 2-space indents, no anchors, no
 * flow mappings): { order: [service names], top: [top-level keys], svc: { name: { key: { value, sub: [trimmed lines] } } },
 * text: { name: the service's lines without comments }, odd: [lines this reader does not understand] }.
 */
function composeOf(text) {
    const r = { order: [], top: [], svc: {}, text: {}, odd: [] };
    let inServices = false, name = null, cur = null;
    text.split('\n').forEach((l) => {
        if (!l.trim() || /^\s*#/.test(l)) return;
        const top = /^([A-Za-z_][\w-]*):/.exec(l);
        if (top) { r.top.push(top[1]); inServices = top[1] === 'services'; name = null; cur = null; return; }
        if (!inServices) return;
        const s = /^ {2}([a-z][\w-]*):\s*$/.exec(l);
        if (s) { name = s[1]; r.order.push(name); r.svc[name] = {}; r.text[name] = []; cur = null; return; }
        if (!name) { r.odd.push(l); return; }
        r.text[name].push(l);
        const k = /^ {4}([a-z_]+):\s*(.*)$/.exec(l);
        if (k) { cur = { value: k[2].trim(), sub: [] }; r.svc[name][k[1]] = cur; return; }
        if (cur && /^ {6}/.test(l)) cur.sub.push(l.trim());
        else r.odd.push(l);
    });
    Object.keys(r.text).forEach((n) => { r.text[n] = r.text[n].join('\n'); });
    return r;
}

/** What contract §6.1 asks of a helper service (cams, tg): its own command, settings, folder and memory, nothing else. */
const HELPERS = {
    cams: {
        command: '["node", "--max-old-space-size=384", "server/cams/main.js"]', mem: '640m', volume: ['- ./data/cams:/data/cams', '- ./data/cams/in:/data/cams/in:ro'],
        env: ['CAMS_DATA: /data/cams', 'RECV_TZ: ${RECV_TZ:-UTC}', 'RECV_CAMS: ${RECV_CAMS:-on}', 'RECV_CAMS_OVERPASS: ${RECV_CAMS_OVERPASS:-}'],
    },
    tg: {
        command: '["node", "server/tg/main.js"]', mem: '128m', volume: ['- ./data/tg:/data/tg'],
        env: ['TG_DATA: /data/tg', 'RECV_TG_TOKEN: ${RECV_TG_TOKEN:-}'],
    },
};
const HELPER_KEYS = ['build', 'command', 'restart', 'depends_on', 'environment', 'volumes', 'read_only', 'tmpfs', 'cap_drop', 'security_opt', 'mem_limit',
    'healthcheck', 'stop_grace_period', 'logging'];

/** The problems of helper service h in compose c ([] when it is as §6.1 says). */
function helperProblems(c, h) {
    const s = c.svc[h], want = HELPERS[h], bad = [];
    if (!s) return ['no service ' + h];
    const keys = Object.keys(s);
    const extra = keys.filter((k) => HELPER_KEYS.indexOf(k) < 0), missing = HELPER_KEYS.filter((k) => keys.indexOf(k) < 0);
    if (extra.length) bad.push('keys not allowed: ' + extra.join(','));        // env_file, ports, expose, networks, privileged, ...
    if (missing.length) bad.push('keys missing: ' + missing.join(','));
    const sub = (k) => (s[k] ? s[k].sub.slice().sort().join('|') : '');
    const val = (k) => (s[k] ? s[k].value : '');
    if (sub('build') !== ['context: ..', 'dockerfile: server/Dockerfile'].join('|') || val('build')) bad.push('build: ' + sub('build'));
    if (val('command') !== want.command) bad.push('command: ' + val('command'));
    if (val('restart') !== 'unless-stopped') bad.push('restart: ' + val('restart'));
    if (sub('depends_on') !== '- receiver') bad.push('depends_on: ' + sub('depends_on'));
    if (sub('environment') !== want.env.slice().sort().join('|') || val('environment')) bad.push('environment: ' + sub('environment'));
    if (sub('volumes') !== want.volume.slice().sort().join('|') || val('volumes')) bad.push('volumes: ' + sub('volumes'));
    if (val('read_only') !== 'true') bad.push('read_only: ' + val('read_only'));
    if (sub('tmpfs') !== '- /tmp') bad.push('tmpfs: ' + sub('tmpfs'));
    if (sub('cap_drop') !== '- ALL') bad.push('cap_drop: ' + sub('cap_drop'));
    if (sub('security_opt') !== '- no-new-privileges:true') bad.push('security_opt: ' + sub('security_opt'));
    if (val('mem_limit') !== want.mem) bad.push('mem_limit: ' + val('mem_limit'));
    if (sub('healthcheck') !== 'disable: true' || val('healthcheck')) bad.push('healthcheck: ' + sub('healthcheck'));
    if (!/^driver: json-file\|max-file: "3"\|max-size: "10m"\|options:$/.test(sub('logging'))) bad.push('logging: ' + sub('logging'));
    return bad;
}

/**
 * The COPY lines of server/Dockerfile's image (contract §6.2; shared/runs.js since 0.31.1: the trip reports' search;
 * the web page's built files since 0.33.0), in this order.
 */
const IMAGE_COPIES = [
    'COPY --chown=root:root server/receiver.js /app/server/receiver.js',
    'COPY --chown=root:root server/lib/ /app/server/lib/',
    'COPY --chown=root:root server/cams/ /app/server/cams/',
    'COPY --chown=root:root server/tg/ /app/server/tg/',
    'COPY --chown=root:root shared/rec_format.js /app/shared/rec_format.js',
    'COPY --chown=root:root shared/runs.js /app/shared/runs.js',
    'COPY --chown=root:root shared/cams_pack.js /app/shared/cams_pack.js',
    'COPY --from=web --chown=root:root /web/dist /app/server/web/dist',
];
/** The COPY lines of its build stage «web» (the web page, server/web): its sources only, never its node_modules or dist/. */
const WEB_COPIES = [
    'COPY server/web/package.json server/web/package-lock.json ./',
    'COPY server/web/index.html server/web/login.html server/web/vite.config.ts server/web/tsconfig.json server/web/components.json ./',
    'COPY server/web/public/ ./public/',
    'COPY server/web/src/ ./src/',
];
/** The ignore list both .dockerignore files hold (§6.2), comments aside. */
const IGNORE_LIST = ['*', '!server/receiver.js', '!server/lib', '!server/cams', '!server/tg', '!shared/rec_format.js', '!shared/runs.js', '!shared/cams_pack.js', '!server/web',
    'server/.env', 'server/.env.*', 'server/data', '**/node_modules', 'server/web/dist', 'server/web/dev', 'server/web/*.md'];

function checkDeployFiles() {
    const SRV = path.join(ROOT, 'server');
    const read = (f) => { try { return fs.readFileSync(path.join(SRV, f), 'utf8'); } catch (e) { return ''; } };
    const df = read('Dockerfile');
    // two stages: «web» builds the page (server/web), the image takes its dist/ and the receiver's own files
    const at = df.search(/^FROM \$\{NODE_IMAGE\}$/m);
    const webPart = at > 0 ? df.slice(0, at) : '', imgPart = at > 0 ? df.slice(at) : df;
    const copies = imgPart.split('\n').filter((l) => /^COPY /.test(l));
    const webCopies = webPart.split('\n').filter((l) => /^COPY /.test(l));
    ok(/^ARG NODE_IMAGE=node:24-alpine$/m.test(df) && /^FROM \$\{NODE_IMAGE\} AS web$/m.test(webPart) && at > 0 && copies.join('\n') === IMAGE_COPIES.join('\n') &&
        !copies.some((l) => /\sserver\/?\s|\s\.\s|\s\.\/?\s|\sshared\/?\s/.test(l + ' ')) && /^USER node$/m.test(imgPart) && /HEALTHCHECK[\s\S]*\/healthz/.test(imgPart) && /CMD \["node", "server\/receiver\.js"\]/.test(imgPart),
        '15 Dockerfile: node:24-alpine (ARG NODE_IMAGE); the image\'s COPY lines: server/receiver.js, server/lib/, server/cams/, server/tg/, shared/rec_format.js, shared/runs.js, shared/cams_pack.js and the web page\'s dist/ from its build stage, never the whole server/ or shared/ folder (SEC1); USER node, HEALTHCHECK /healthz, the receiver by default',
        copies.join(' | '));
    ok(webCopies.join('\n') === WEB_COPIES.join('\n') && /^RUN npm ci /m.test(webPart) && /^RUN NODE_OPTIONS=--max-old-space-size=512 npm run build$/m.test(webPart) && !/NODE_ENV/.test(webPart) && /^ENV NODE_ENV=production$/m.test(imgPart),
        '15 Dockerfile\'s stage «web»: the page\'s sources only, npm ci (its devDependencies too: no NODE_ENV there), the build in a 512 MB heap (the 2 GB droplet); the image runs with NODE_ENV=production (the receiver serves the page then)',
        webCopies.join(' | '));
    const listOf = (text) => text.split('\n').map((l) => l.trim()).filter((l) => l && l[0] !== '#');
    const di = listOf(read('Dockerfile.dockerignore'));
    let rootDi = null;
    try { rootDi = listOf(fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8')); } catch (e) { rootDi = null; }
    ok(di.join('\n') === IGNORE_LIST.join('\n'), '15 Dockerfile.dockerignore: everything out, then server/receiver.js, server/lib, server/cams, server/tg, shared/rec_format.js, shared/runs.js, shared/cams_pack.js, server/web in; .env, data, node_modules, the page\'s dist/ and dev/ out', di.join(' '));
    // the image's files alone are enough: every module loads with only what the COPY lines take (a shared file that
    // starts to require another one, say shared/runs.js, would break the image's start, not the repo's tests)
    const img = tmpDir();
    const imgFiles = ['server/receiver.js', 'shared/rec_format.js', 'shared/runs.js', 'shared/cams_pack.js']
        .concat(fs.readdirSync(path.join(SRV, 'lib')).filter((f) => /\.js$/.test(f)).map((f) => 'server/lib/' + f))
        .concat(treeFiles(path.join(SRV, 'cams'), 'server/cams'), treeFiles(path.join(SRV, 'tg'), 'server/tg'));
    imgFiles.forEach((f) => { fs.mkdirSync(path.dirname(path.join(img, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(img, f)); });
    const mods = imgFiles.filter((f) => /^server\/(receiver\.js|lib\/[^/]+\.js|cams\/main\.js|tg\/main\.js)$/.test(f));
    const ld = sh(process.execPath, ['-e', 'for (const f of JSON.parse(process.argv[1])) require(f); console.log("loaded")', JSON.stringify(mods.map((f) => path.join(img, f)))], { cwd: img });
    ok(ld.status === 0 && /loaded/.test(ld.stdout) && mods.indexOf('server/lib/report_calc.js') >= 0,
        '15 the image\'s files alone (the COPY lines\' set, the layout of /app): receiver.js, every lib/ module (report_calc.js with shared/runs.js and rec_format.js), cams/ and tg/ load',
        String(ld.stderr).trim().split('\n').slice(0, 4).join(' | '));
    ok(rootDi && rootDi.join('\n') === di.join('\n'), '15 the repo root\'s .dockerignore holds the same list (the classic builder reads only that one: SEC1)', rootDi && rootDi.join(' '));
    // what goes into the image is code and its data only: docs and fixtures stay out of server/cams and server/tg (I5)
    const helperFiles = treeFiles(path.join(SRV, 'cams'), 'server/cams').concat(treeFiles(path.join(SRV, 'tg'), 'server/tg'));
    ok(helperFiles.length >= 10 && helperFiles.indexOf('server/cams/main.js') >= 0 && helperFiles.indexOf('server/tg/main.js') >= 0 && helperFiles.every((f) => /\.(js|json)$/.test(f)),
        '15 server/cams/ and server/tg/ hold only .js and .json (no docs, no fixtures: the folders go into the image whole)', helperFiles.filter((f) => !/\.(js|json)$/.test(f)).join(' '));
    const cf = read('Caddyfile');
    const cfCode = cf.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    ok(/^\{\$RECV_DOMAIN\} \{/m.test(cfCode) && /key_type rsa2048/.test(cfCode) && /issuer acme \{/.test(cfCode) && /root_common_name "ISRG Root X1"/.test(cfCode) &&
        !/protocols|smallest|zerossl/i.test(cfCode) && /reverse_proxy receiver:8080/.test(cfCode) && /max_size 2MB/.test(cfCode),
        '15 Caddyfile: RECV_DOMAIN, RSA, Let\'s Encrypt only, the chain to ISRG Root X1, TLS 1.2 kept, 2 MB bodies, to receiver:8080');
    const rdm = read('README.md');
    const nginx = (/```nginx\n([\s\S]*?)```/.exec(rdm) || [])[1] || '';
    ok(/^\s*header Strict-Transport-Security "max-age=31536000"$/m.test(cfCode) && /^\s*add_header Strict-Transport-Security "max-age=31536000" always;$/m.test(nginx) && !/includeSubDomains/.test(cfCode + nginx),
        '15 HSTS (a year, no includeSubDomains) in the Caddyfile and in the README\'s nginx example too (SEC4)');
    // compose, service by service (not slices of the text: a service moved or added must not hide another's settings)
    const cyText = read('compose.yaml'), cpText = read('compose.proxy.yaml');
    const cy = composeOf(cyText), cp = composeOf(cpText);
    ok(cy.order.join(',') === 'receiver,cams,tg,caddy' && cy.top.join(',') === 'name,services,volumes' && !cy.odd.length &&
        cp.order.join(',') === 'receiver,cams,tg' && cp.top.join(',') === 'name,services' && !cp.odd.length,
        '15 compose.yaml: receiver, cams, tg, caddy; compose.proxy.yaml: receiver, cams, tg (each file read service by service)',
        cy.order.join(',') + ' / ' + cp.order.join(',') + (cy.odd.length + cp.odd.length ? ' odd: ' + cy.odd.concat(cp.odd).join(' | ') : ''));
    const caddyPart = cy.text.caddy || '', recvPart = cy.text.receiver || '';
    ok(/RECV_DOMAIN: \$\{RECV_DOMAIN:\?/.test(caddyPart) && !/^\s*env_file/m.test(caddyPart) && /"443:443"/.test(caddyPart) && /image: caddy:2-alpine/.test(caddyPart) &&
        cy.svc.caddy && cy.svc.caddy.environment && cy.svc.caddy.environment.sub.length === 1,
        '15 compose.yaml: Caddy gets RECV_DOMAIN (required) and nothing else of .env (R5)');
    ok(/^ {6}RECV_TG_TOKEN: ""$/m.test(recvPart) && /^ {6}RECV_TG_TOKEN: ""$/m.test(cp.text.receiver || '') && cy.svc.receiver.environment.sub.indexOf('RECV_TG_TOKEN: ""') >= 0,
        '15 compose (both files): the receiver\'s environment sets RECV_TG_TOKEN empty: env_file .env never gives the bot\'s token to the internet-facing process (review S-3)');
    ok(/context: \.\./.test(recvPart) && /dockerfile: server\/Dockerfile/.test(recvPart) && /env_file: \.env/.test(recvPart) && /RECV_TRUST_PROXY: "1"/.test(recvPart) &&
        /read_only: true/.test(recvPart) && /- ALL/.test(recvPart) && /mem_limit: 256m/.test(recvPart) && /\.\/data:\/data/.test(recvPart) && !/ports:/.test(recvPart) && !cy.svc.receiver.command,
        '15 compose.yaml: the receiver built from the repo root, read-only, no capabilities, 256 MB, ./data, not published (Caddy only), the image\'s own command');
    Object.keys(HELPERS).forEach((h) => {
        const p1 = helperProblems(cy, h), p2 = helperProblems(cp, h);
        ok(!p1.length && !p2.length && cy.text[h] === cp.text[h],
            '15 compose: ' + h + ' is the same image with its own command, ' + (h === 'cams' ? 'CAMS_DATA, RECV_TZ, RECV_CAMS, RECV_CAMS_OVERPASS' : 'TG_DATA and RECV_TG_TOKEN') +
            ' only (no env_file), ./data/' + h + ' only' + (h === 'cams' ? ' (its in/, the receiver\'s, read-only: review S-2)' : '') + ', read-only, no capabilities, no port, ' + HELPERS[h].mem + ', the image\'s healthcheck off; the same in both files',
            p1.concat(p2.map((x) => 'proxy: ' + x)).join('; ') + (cy.text[h] !== cp.text[h] ? ' (the two files differ)' : ''));
    });
    ok(/"127\.0\.0\.1:8080:8080"/.test(cp.text.receiver || '') && !/caddy/i.test(cpText.replace(/^\s*#.*$/gm, '')) && /RECV_TRUST_PROXY: "1"/.test(cp.text.receiver || ''),
        '15 compose.proxy.yaml: the receiver alone on 127.0.0.1:8080, no Caddy');
    const ex = read('.env.example');
    ok(/^RECV_DOMAIN=/m.test(ex) && /^RECV_UI_PASS=$/m.test(ex) && /^# RECV_TOKENS=/m.test(ex) && !/^RECV_TOKENS=/m.test(ex), '15 .env.example: no real values, RECV_TOKENS only as a comment (tests)');
    ok(/^RECV_TG_TOKEN=$/m.test(ex) && /^RECV_CAMS=on$/m.test(ex) && /^RECV_CAMS_OVERPASS=$/m.test(ex) && /^RECV_REPORT_WAIT_H=6$/m.test(ex) && /@BotFather/.test(ex),
        '15 .env.example: RECV_TG_TOKEN empty (Telegram off until the owner sets it), RECV_CAMS=on, RECV_CAMS_OVERPASS empty, RECV_REPORT_WAIT_H=6');
    // only the bridge reads the bot's token: compose empties it for the receiver, and its code never takes it (I4)
    const readsToken = /(?:\benv\b|process\.env)\s*(?:\.\s*RECV_TG_TOKEN\b|\[\s*['"`]RECV_TG_TOKEN)|Config\.\w+\([^)]*RECV_TG_TOKEN/;
    const recvCode = ['receiver.js'].concat(fs.readdirSync(path.join(SRV, 'lib')).filter((f) => /\.js$/.test(f)).map((f) => 'lib/' + f))
        .concat(helperFiles.filter((f) => /^server\/cams\/.*\.js$/.test(f)).map((f) => f.slice('server/'.length)));
    const takers = recvCode.filter((f) => readsToken.test(read(f)));
    ok(!takers.length && readsToken.test(read('tg/main.js')), '15 RECV_TG_TOKEN is read by server/tg/main.js only: not by the receiver, its modules or the camera builder (I4)', takers.join(' '));
    // the helpers carry the receiver's version (their User-Agent says it)
    const verOf = (f) => ((/const VERSION = '([0-9.]+)'/.exec(read(f)) || [])[1] || '?');
    ok(verOf('receiver.js') !== '?' && verOf('receiver.js') === verOf('cams/main.js') && verOf('receiver.js') === verOf('tg/main.js'),
        '15 server/cams/main.js and server/tg/main.js have the receiver\'s VERSION (their User-Agent says it)', [verOf('receiver.js'), verOf('cams/main.js'), verOf('tg/main.js')].join(' '));
    // the release: the newest «Receiver x.y.z» of CHANGELOG.md is the VERSION the code says (0.33.1: the review of the Overpass tails)
    const chl = (() => { try { return fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'); } catch (e) { return ''; } })();
    const newestRecv = (/^- \*\*Receiver (\d+\.\d+\.\d+):/m.exec(chl) || [])[1] || '?';
    ok(newestRecv === verOf('receiver.js'), '15 CHANGELOG.md: its newest «Receiver x.y.z» entry is the receiver\'s VERSION', newestRecv + ' ' + verOf('receiver.js'));
    // the docs name what the code does
    const api = read('API.md'), rd = read('README.md');
    const codes = new Set();
    const codeFiles = ['lib/ingest.js', 'lib/keys.js', 'receiver.js'].concat(fs.readdirSync(path.join(SRV, 'lib')).filter((f) => /^(cams|report)_.*\.js$/.test(f)).map((f) => 'lib/' + f));
    codeFiles.forEach((f) => {
        const src = read(f);
        let m;
        const re = /(?:apiError\([^,]+, \d{3}, |early\([^,]+, [^,]+, \d{3}, |refuse\(\d{3}, |error: )'([a-z_]+)'/g;
        while ((m = re.exec(src))) codes.add(m[1]);
    });
    const undocumented = Array.from(codes).filter((c) => api.indexOf('`' + c + '`') < 0 && api.indexOf(c) < 0);
    ok(codes.size >= 26 && codes.has('bad_set') && codes.has('marks_full') && !undocumented.length,
        '15 API.md names every error code the receiver sends (lib/ingest.js, lib/keys.js, receiver.js, lib/cams_*.js, lib/report_*.js)', codes.size + ' codes; missing: ' + undocumented.join(', '));
    ok(['/api/v1/segments', '/api/v1/pair', '/api/v1/ping', '/api/v1/logs', '/api/v1/cams/index', '/api/v1/cams?set=', '/api/v1/cams/marks', '/healthz', 'pairing_closed', 'X-Forwarded-For', 'key_sha256',
        'If-None-Match', 'X-Sha256', 'cams/', 'reports/', 'tg/'].every((x) => api.indexOf(x) >= 0) &&
        api.indexOf('## GET /api/v1/cams/index') < api.indexOf('## GET /healthz'),
        '15 API.md: the routes (the camera ones before /healthz), the window, the hash of the key, what the server keeps in cams/, reports/ and tg/');
    ok(/Быстрый старт/.test(rd) && /Открыть сопряжение/.test(rd) && /Принять/.test(rd) && /RECV_UI_PASS/.test(rd) && /RECV_DOMAIN/.test(rd) &&
        /rsync/.test(rd) && /git pull/.test(rd) && /docker compose up -d/.test(rd), '15 README: «Быстрый старт», pairing, backup, update');
    // «Пароль» (0.34.0): the CLI without -u root (cap_drop ALL leaves root no rights, R034B-3), the login checked from
    // another device (from the server itself it may come from Docker's bridge: login_ip_private then means nothing),
    // the page's «Нет доступа к файлам пароля» and the chown picked up without a restart (R034B-1)
    const pwd = (rd.split('\n## Пароль\n')[1] || '').split('\n## ')[0];
    ok(/без `-u root`/.test(pwd) && /не с самого сервера/.test(pwd) && /172\.x\.0\.1`, и тогда строка `login_ip_private`/.test(pwd.replace(/\s+/g, ' ')) &&
        /«Нет доступа к файлам пароля»/.test(pwd.replace(/\s+/g, ' ')) && /Перезапуск не нужен/.test(pwd) && /docker compose exec receiver node server\/lib\/passwd\.js/.test(pwd),
        '15 README «Пароль»: passwd.js without -u root, the login checked not from the server itself (login_ip_private), «Нет доступа к файлам пароля» and a chown without a restart', pwd.length);
    // the folders: made by the owner and given to uid 1000 at the start and at every update (else Docker makes them as root)
    const mk = 'mkdir -p data/cams/in data/tg && sudo chown -R 1000:1000 data';
    const step4 = rd.slice(rd.indexOf('4. **'), rd.indexOf('5. **'));
    const update = rd.slice(rd.indexOf('**Обновление.**'), rd.indexOf('**Журнал сервера'));
    ok(step4.indexOf(mk) > 0 && update.indexOf(mk) > 0 && update.indexOf(mk) < update.indexOf('docker compose up -d --build') && cyText.indexOf(mk) > 0,
        '15 README step 4, «Обновление» (before the build) and compose.yaml\'s header: ' + mk);
    ok(/@BotFather/.test(rd) && /RECV_TG_TOKEN=/.test(rd) && /«Получить код»/.test(rd) && /\/start/.test(rd) && /«Отвязать»/.test(rd) && /10\. \*\*Telegram\*\*/.test(rd) && /### Telegram по шагам/.test(rd),
        '15 README: Telegram step by step (BotFather, the token in .env, «Получить код», /start with the code, «Отвязать»), step 10 of «Быстрый старт»');
    ok(/## Камеры/.test(rd) && /«Обновить сейчас»/.test(rd) && /не публикуйте/.test(rd) && /RECV_CAMS=off/.test(rd) && /docker compose logs cams/.test(rd),
        '15 README: the cameras (sources, «Камеры», do not publish the base, RECV_CAMS=off, the builder\'s log)');
    // the countries off by default as countries.json has them (S-7; review R-2 of 18.12.2026): only those banned by law
    // before «запрещено» (Liechtenstein's law is unclear), all 14 named; only BA MK SK CY offered, «Собирать» for those not
    // fetched; the car takes the base from Cat Clusters 0.33 on, 0.32 has no such button (review R-1)
    {
        const CS = require(path.join(SRV, 'cams', 'settings.js'));
        const NAME = { DE: 'Германия', CH: 'Швейцария', TR: 'Турция', LI: 'Лихтенштейн', BA: 'Босния', MK: 'Северная Македония', SK: 'Словакия', CY: 'Кипр',
            KZ: 'Казахстан', FO: 'Фарерские острова', GI: 'Гибралтар', IM: 'остров Мэн', JE: 'Джерси', GG: 'Гернси' };
        const GEN = { BA: 'Боснии', MK: 'Северной Македонии', SK: 'Словакии', CY: 'Кипра' };
        const off = CS.COUNTRIES.filter((c) => c.mode === 'off');
        const i0 = rd.indexOf('По умолчанию выключены');
        const para = i0 < 0 ? '' : rd.slice(i0, rd.indexOf('\n- ', i0)).replace(/\s+/g, ' ');
        const sentences = para.split(/\.\s+/);
        const banned = para.slice(0, Math.max(0, para.indexOf('запрещено')));
        const misnamed = off.filter((c) => !NAME[c.cc] || para.indexOf(NAME[c.cc]) < 0 || (banned.indexOf(NAME[c.cc]) >= 0) !== (c.legal === 'banned')).map((c) => c.cc);
        const onS = sentences.filter((s) => /можно включить/.test(s)).join('. ');
        const offer = ['BA', 'MK', 'SK', 'CY'];
        const fetchFor = onS.slice(onS.indexOf('«Предупреждать»'));
        const onBad = off.filter((c) => (onS.indexOf(NAME[c.cc]) >= 0) !== (offer.indexOf(c.cc) >= 0) ||
            (offer.indexOf(c.cc) >= 0 && (fetchFor.indexOf(GEN[c.cc]) >= 0) !== !c.fetch)).map((c) => c.cc);
        const car = sentences.filter((s) => /«Обновить базу сейчас»/.test(s)).join('. ');
        ok(off.length === 14 && para.indexOf(off.length + ' стран') >= 0 && !misnamed.length && /«Собирать»/.test(fetchFor) && !onBad.length,
            '15 README «Страны»: the 14 countries off by default named as countries.json has them (banned by law: only DE CH TR; Liechtenstein unclear); only BA MK SK CY offered, «Собирать» for SK CY (S-7, R-2)',
            off.length + ' off; misnamed: ' + misnamed.join(',') + '; offered wrongly: ' + onBad.join(','));
        ok(rd.split('«Обновить базу сейчас»').length === 2 && /Cat Clusters 0\.33 и новее/.test(car) && /0\.32 базу камер ещё не берёт/.test(car),
            '15 README: «Обновить базу сейчас» is a button of Cat Clusters 0.33 and later; 0.32 takes no base (R-1)', car.slice(0, 160));
    }
    const envNames = (ex.match(/^#? ?RECV_[A-Z_]+(?==)/gm) || []).map((x) => x.replace(/^# ?/, ''));
    const settings = rd.slice(rd.indexOf('## Settings (.env)'), rd.indexOf('## Behind your own proxy'));
    const unnamed = envNames.filter((n) => settings.indexOf('`' + n + '`') < 0);
    ok(envNames.length >= 12 && !unnamed.length, '15 README «Settings»: every variable of .env.example has its row', envNames.length + ' variables; missing: ' + unnamed.join(', '));
    // what the owner follows must work as written
    ok(/^ {3}git clone https:\/\/github\.com\/DrStranger\/idrive7-apps\.git dash$/m.test(rd) && !/<адрес|<[^>\n]*репозитори/.test(rd) && /apt install -y git/.test(rd),
        '15 README: «git clone» names the repository (no placeholder a shell takes as a redirection: UI5)');
    const step3 = rd.slice(rd.indexOf('3. **Настройки.**'), rd.indexOf('4. **'));
    ok(/символ `\$`/.test(step3) && /RECV_UI_PASS='…'/.test(step3) && /Не используйте в пароле символ \$ — или возьмите значение в одинарные кавычки: RECV_UI_PASS='…'/.test(ex),
        '15 README step 3 and .env.example: no "$" in the password, or single quotes (Compose eats "$": UI3)');
    const wiped = ((/\*\*Если данные приложения стёрлись\*\*[\s\S]*?\n\n/.exec(rd) || [''])[0]).replace(/\s+/g, ' ');
    ok(/Записывать поездки/.test(wiped) && /«Сервер»/.test(wiped) && /Открыть сопряжение/.test(wiped) && /Подключить заново» нужна, когда машина пишет «Сервер не принял машину»/.test(wiped) &&
        !/Если машину сбросили/.test(rd), '15 README: after a wipe, switch recording on and set the server again (no «Подключить заново» button then: UI2)', wiped.slice(0, 120));
    ok(/copies `receiver\.js`, `lib\/`, `cams\/`, `tg\/`, `shared\/rec_format\.js`,\s+`shared\/runs\.js` and\s+`shared\/cams_pack\.js` only/.test(rd) && !/the image gets `server\/`/.test(rd),
        '15 README says what the image holds as the Dockerfile copies it (SEC1)');
    ok(/checkServerIdentity:\(h,c\)=>t\.checkServerIdentity\(h,c&&!c\.subject\?Object\.assign\(\{\},c,\{subject:\{\}\}\):c\)/.test(rd),
        '15 README: the Node 8 one-line check names the host as the car does (Let\'s Encrypt leaves without a subject: CAR7)');
}

/** docker compose config with a test .env (no image is pulled); a context build FROM scratch shows what the image gets. */
function checkDocker() {
    const v = sh('docker', ['compose', 'version']);
    if (v.error || v.status !== 0) { console.log('skip 15 docker compose not here: compose config not run'); return; }
    const d = tmpDir();
    ['compose.yaml', 'compose.proxy.yaml', 'Caddyfile'].forEach((f) => fs.copyFileSync(path.join(ROOT, 'server', f), path.join(d, f)));
    const TOKEN = '123456:TEST-not-a-real-bot-token';
    fs.writeFileSync(path.join(d, '.env'), 'RECV_DOMAIN=rec.test.example\nRECV_UI_USER=owner\nRECV_UI_PASS=a-test-password-123\nRECV_TZ=Europe/Moscow\nRECV_TG_TOKEN=' + TOKEN + '\n');
    let r = sh('docker', ['compose', '-f', path.join(d, 'compose.yaml'), 'config', '--format', 'json']);
    let cfg = null;
    try { cfg = JSON.parse(r.stdout); } catch (e) { cfg = null; }
    ok(r.status === 0 && cfg, '15 docker compose config (compose.yaml, a test .env)', r.stderr);
    /** compose config's view of a helper: [problems]. */
    const helperCfg = (c, h, wantEnv) => {
        const s = c && c.services && c.services[h];
        if (!s) return ['no service ' + h];
        const bad = [];
        if (JSON.stringify(s.environment || {}, Object.keys(s.environment || {}).sort()) !== JSON.stringify(wantEnv, Object.keys(wantEnv).sort())) bad.push('environment ' + Object.keys(s.environment || {}).join(','));
        const vols = (s.volumes || []).slice().sort((a, b) => (a.target < b.target ? -1 : 1));
        const okMain = vols[0] && vols[0].type === 'bind' && vols[0].target === '/data/' + h && /\/data\/(cams|tg)$/.test(vols[0].source) && path.basename(vols[0].source) === h && !vols[0].read_only;
        const okIn = h !== 'cams' || (vols[1] && vols[1].type === 'bind' && vols[1].target === '/data/cams/in' && /\/data\/cams\/in$/.test(vols[1].source) && vols[1].read_only === true);
        if (vols.length !== (h === 'cams' ? 2 : 1) || !okMain || !okIn) bad.push('volumes ' + JSON.stringify(vols));
        if (s.read_only !== true || (s.cap_drop || []).join() !== 'ALL' || (s.security_opt || []).join() !== 'no-new-privileges:true') bad.push('read_only/cap_drop/security_opt');
        if (s.ports || s.expose || s.network_mode || s.privileged) bad.push('ports/expose/network_mode/privileged');
        if (!s.healthcheck || s.healthcheck.disable !== true) bad.push('healthcheck');
        if (JSON.stringify(s.command) !== HELPERS[h].command.replace(/, /g, ',')) bad.push('command ' + JSON.stringify(s.command));
        if (Number(s.mem_limit) !== parseInt(HELPERS[h].mem, 10) * 1024 * 1024) bad.push('mem_limit ' + s.mem_limit);
        return bad;
    };
    const camsEnv = { CAMS_DATA: '/data/cams', RECV_TZ: 'Europe/Moscow', RECV_CAMS: 'on', RECV_CAMS_OVERPASS: '' }, tgEnv = { TG_DATA: '/data/tg', RECV_TG_TOKEN: TOKEN };
    if (cfg) {
        const ce = cfg.services.caddy.environment || {}, re = cfg.services.receiver.environment || {};
        ok(Object.keys(cfg.services).sort().join(',') === 'caddy,cams,receiver,tg', '15 ... four services: receiver, cams, tg, caddy', Object.keys(cfg.services).join(','));
        ok(ce.RECV_DOMAIN === 'rec.test.example' && Object.keys(ce).length === 1, '15 ... Caddy\'s environment is RECV_DOMAIN alone', JSON.stringify(ce));
        ok(re.RECV_UI_PASS === 'a-test-password-123' && re.RECV_DATA === '/data' && re.RECV_TRUST_PROXY === '1' && re.RECV_TZ === 'Europe/Moscow', '15 ... the receiver gets .env and its fixed settings', Object.keys(re).join(','));
        ok(cfg.services.receiver.read_only === true && (cfg.services.receiver.cap_drop || []).indexOf('ALL') >= 0 && !cfg.services.receiver.ports, '15 ... read-only, no capabilities, not published');
        const pc = helperCfg(cfg, 'cams', camsEnv), pt = helperCfg(cfg, 'tg', tgEnv);
        ok(!pc.length, '15 ... cams: CAMS_DATA, RECV_TZ from .env, RECV_CAMS on, RECV_CAMS_OVERPASS empty and nothing else (no password, no token); ./data/cams on /data/cams only, its in/ read-only; read-only, no port, healthcheck off', pc.join('; '));
        ok(!pt.length, '15 ... tg: TG_DATA and the token from .env and nothing else (no password); ./data/tg on /data/tg only; read-only, no port, healthcheck off', pt.join('; '));
        ok(cfg.services.cams.build && cfg.services.tg.build && cfg.services.cams.build.dockerfile === cfg.services.receiver.build.dockerfile &&
            cfg.services.cams.build.context === cfg.services.receiver.build.context && cfg.services.tg.build.context === cfg.services.receiver.build.context,
            '15 ... cams and tg are built from the receiver\'s Dockerfile and context (one image)');
        ok(re.RECV_TG_TOKEN === '' && cfg.services.tg.environment.RECV_TG_TOKEN === TOKEN, '15 ... with the token in .env: the receiver\'s RECV_TG_TOKEN is empty, the tg container\'s is the token (review S-3)', JSON.stringify(re.RECV_TG_TOKEN));
    }
    // RECV_CAMS=off and own mirrors reach cams; an empty .env still gives the defaults
    fs.writeFileSync(path.join(d, '.env'), 'RECV_DOMAIN=rec.test.example\nRECV_UI_PASS=a-test-password-123\nRECV_CAMS=off\nRECV_CAMS_OVERPASS=https://overpass.test.example/api/interpreter\n');
    r = sh('docker', ['compose', '-f', path.join(d, 'compose.yaml'), 'config', '--format', 'json']);
    let c2 = null;
    try { c2 = JSON.parse(r.stdout); } catch (e) { c2 = null; }
    ok(c2 && c2.services.cams.environment.RECV_CAMS === 'off' && c2.services.cams.environment.RECV_CAMS_OVERPASS === 'https://overpass.test.example/api/interpreter' &&
        c2.services.cams.environment.RECV_TZ === 'UTC' && c2.services.tg.environment.RECV_TG_TOKEN === '',
        '15 ... RECV_CAMS and RECV_CAMS_OVERPASS of .env reach cams; without RECV_TZ it is UTC, without RECV_TG_TOKEN the bridge gets an empty one (off)', r.stderr);
    // UI3: a "$" in .env is a variable to Compose; single quotes keep it (what README step 3 says)
    const passOf = (line) => {
        fs.writeFileSync(path.join(d, '.env'), 'RECV_DOMAIN=rec.test.example\n' + line + '\n');
        const x = sh('docker', ['compose', '-f', path.join(d, 'compose.yaml'), 'config', '--format', 'json']);
        try { return JSON.parse(x.stdout).services.receiver.environment.RECV_UI_PASS; } catch (e) { return null; }
    };
    const bare = passOf('RECV_UI_PASS=Abcdefghijkl$xyz123456789'), quoted = passOf("RECV_UI_PASS='Abcdefghijkl$xyz123456789'");
    ok(bare !== 'Abcdefghijkl$xyz123456789' && (quoted === 'Abcdefghijkl$xyz123456789' || quoted === 'Abcdefghijkl$$xyz123456789'),
        '15 ... a bare "$" in RECV_UI_PASS is cut by Compose, single quotes keep it (README step 3)', JSON.stringify([bare, quoted]));
    fs.writeFileSync(path.join(d, '.env'), 'RECV_UI_PASS=a-test-password-123\n');
    r = sh('docker', ['compose', '-f', path.join(d, 'compose.yaml'), 'config']);
    ok(r.status !== 0 && /RECV_DOMAIN/.test(r.stderr), '15 ... without RECV_DOMAIN compose refuses (Caddy would get no site)', r.stderr.trim().slice(0, 120));
    fs.writeFileSync(path.join(d, '.env'), 'RECV_UI_PASS=a-test-password-123\nRECV_TG_TOKEN=' + TOKEN + '\n');
    r = sh('docker', ['compose', '-f', path.join(d, 'compose.proxy.yaml'), 'config', '--format', 'json']);
    let pc = null;
    try { pc = JSON.parse(r.stdout); } catch (e) { pc = null; }
    ok(pc && !pc.services.caddy && pc.services.receiver.ports && pc.services.receiver.ports[0].host_ip === '127.0.0.1' && String(pc.services.receiver.ports[0].published) === '8080' &&
        pc.services.receiver.environment.RECV_TG_TOKEN === '',
        '15 ... compose.proxy.yaml: the receiver on 127.0.0.1:8080 only, without the bot\'s token', r.stderr);
    if (pc) {
        const bad = helperCfg(pc, 'cams', Object.assign({}, camsEnv, { RECV_TZ: 'UTC' })).concat(helperCfg(pc, 'tg', tgEnv).map((x) => 'tg: ' + x));
        ok(!bad.length, '15 ... compose.proxy.yaml: cams and tg as in compose.yaml', bad.join('; '));
    }
    // what the image gets: a copy of the relevant tree with decoys, built FROM scratch (nothing to pull), by BuildKit and
    // by the classic builder (DOCKER_BUILDKIT=0: docker-compose v1 and a Docker without buildx use it; it reads only the
    // context's root .dockerignore)
    const info = sh('docker', ['info', '--format', '{{.ServerVersion}}']);
    if (info.status !== 0) { console.log('skip 15 the docker daemon is not running: build context not checked'); return; }
    const ctx = tmpDir();
    fs.cpSync(path.join(ROOT, 'server'), path.join(ctx, 'server'), { recursive: true, filter: (f) => !/[\\/]server[\\/](web[\\/](node_modules|dist|data-dev)|data-dev)([\\/]|$)/.test(f) });
    ['node_modules', 'dist', 'dev'].forEach((d) => { fs.mkdirSync(path.join(ctx, 'server', 'web', d), { recursive: true }); fs.writeFileSync(path.join(ctx, 'server', 'web', d, 'x.js'), ''); });
    fs.mkdirSync(path.join(ctx, 'shared'));
    fs.copyFileSync(path.join(ROOT, 'shared', 'rec_format.js'), path.join(ctx, 'shared', 'rec_format.js'));
    fs.copyFileSync(path.join(ROOT, 'shared', 'runs.js'), path.join(ctx, 'shared', 'runs.js'));
    fs.copyFileSync(path.join(ROOT, 'shared', 'cams_pack.js'), path.join(ctx, 'shared', 'cams_pack.js'));
    fs.copyFileSync(path.join(ROOT, '.dockerignore'), path.join(ctx, '.dockerignore'));
    fs.writeFileSync(path.join(ctx, 'shared', 'hud.js'), '// another shared file');
    fs.mkdirSync(path.join(ctx, 'apps'));
    fs.writeFileSync(path.join(ctx, 'apps', 'x.js'), '');
    fs.mkdirSync(path.join(ctx, 'tools', 'fixtures', 'cams'), { recursive: true });
    fs.writeFileSync(path.join(ctx, 'tools', 'fixtures', 'cams', 'x.json'), '{}');
    fs.writeFileSync(path.join(ctx, 'server', '.env'), 'RECV_UI_PASS=never-in-the-image\n');
    fs.writeFileSync(path.join(ctx, 'server', '.env.bak'), 'RECV_UI_PASS=never-in-the-image\n');
    fs.mkdirSync(path.join(ctx, 'server', 'data', 'tg', 'out'), { recursive: true });
    fs.writeFileSync(path.join(ctx, 'server', 'data', 'keys.json'), '{}');
    fs.writeFileSync(path.join(ctx, 'server', 'data', 'tg', 'out', 'chat.json'), '{}');
    fs.mkdirSync(path.join(ctx, 'server', 'lib', 'node_modules'));
    fs.writeFileSync(path.join(ctx, 'server', 'lib', 'node_modules', 'x.js'), '');
    fs.mkdirSync(path.join(ctx, 'server', 'cams', 'node_modules'));
    fs.writeFileSync(path.join(ctx, 'server', 'cams', 'node_modules', 'x.js'), '');
    const libs = fs.readdirSync(path.join(ROOT, 'server', 'lib')).filter((f) => /\.js$/.test(f)).sort();
    const helpers = treeFiles(path.join(ROOT, 'server', 'cams'), 'server/cams').concat(treeFiles(path.join(ROOT, 'server', 'tg'), 'server/tg'));
    const tag = 'recv-ctx-check:' + process.pid;
    /** docker build (classic: DOCKER_BUILDKIT=0) -> the image's files under top/, or null (and a skip line) when it cannot build. */
    const build = (dockerfile, classic, top, label) => {
        const env = Object.assign({}, process.env, classic ? { DOCKER_BUILDKIT: '0' } : {});
        // FROM scratch, no RUN: nothing to pull and nothing to fetch (and neither is allowed)
        const b = sh('docker', ['build', '--pull=false', '--network', 'none', '-q', '-f', dockerfile, '-t', tag, ctx], { env });
        if (b.status !== 0) { console.log('skip 15 ' + label + ': the build failed (' + String(b.stderr).trim().split('\n').pop().slice(0, 160) + ')'); return null; }
        const c = sh('docker', ['create', tag, '/x']);
        const id = String(c.stdout).trim();
        const tar = childProcess.spawnSync('sh', ['-c', 'docker export ' + id + ' | tar -t'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        sh('docker', ['rm', id]);
        sh('docker', ['rmi', tag]);
        return String(tar.stdout).split('\n').filter((f) => f.indexOf(top + '/') === 0 && !/\/$/.test(f)).sort();
    };
    const bad = (files) => files.filter((f) => /\.env|\/data\/|hud\.js|apps\/|tools\/|node_modules|Dockerfile|\.md$|NOTICE/.test(f));
    // the context as each builder cuts it (COPY . of all of it)
    const dfDir = tmpDir();
    fs.writeFileSync(path.join(dfDir, 'Dockerfile'), 'FROM scratch\nCOPY . /ctx/\n');
    fs.copyFileSync(path.join(ROOT, 'server', 'Dockerfile.dockerignore'), path.join(dfDir, 'Dockerfile.dockerignore'));
    // the page's sources (server/web): what its build stage copies, never its node_modules, dist/, dev/ or docs
    const webSrc = treeFiles(path.join(ROOT, 'server', 'web'), 'server/web').filter((f) => !/^server\/web\/(node_modules|dist|dev)\//.test(f) && !/^server\/web\/[^/]+\.md$/.test(f));
    const want = (top, extra) => ['server/receiver.js', 'shared/rec_format.js', 'shared/runs.js', 'shared/cams_pack.js'].concat(libs.map((f) => 'server/lib/' + f), helpers, extra || []).map((f) => top + '/' + f).sort();
    const wantCtx = want('ctx', webSrc);
    const bk = build(path.join(dfDir, 'Dockerfile'), false, 'ctx', 'BuildKit context');
    if (bk) ok(bk.join(' ') === wantCtx.join(' '), '15 the build context (BuildKit, the Dockerfile\'s own ignore file): server/receiver.js, server/lib/*.js, server/cams/**, server/tg/**, shared/rec_format.js, shared/runs.js, shared/cams_pack.js, the page\'s sources (server/web, no node_modules, dist/, dev/ or docs), nothing else', bad(bk).join(' ') || bk.length + ' files vs ' + wantCtx.length);
    const cl = build(path.join(dfDir, 'Dockerfile'), true, 'ctx', 'classic builder context');
    if (cl) ok(cl.filter((f) => f !== 'ctx/.dockerignore').join(' ') === wantCtx.join(' '), '15 ... and the classic builder\'s (the root .dockerignore): the same, no .env, no data/, no docs (SEC1)', bad(cl).join(' ') || cl.length + ' files');
    // the real Dockerfile (FROM scratch, no --chown: no /etc/passwd there), by both builders, and by the classic one with no ignore file
    // the page's build stage runs npm, which scratch has not: it stands in with index.html as dist/ (the COPY lines as they are)
    const real = fs.readFileSync(path.join(ROOT, 'server', 'Dockerfile'), 'utf8').replace(/^FROM \$\{NODE_IMAGE\} AS web$/m, 'FROM scratch AS web').replace(/^FROM \$\{NODE_IMAGE\}$/m, 'FROM scratch')
        .replace(/^RUN .*$/gm, '').replace(/^COPY server\/web\/src\/ \.\/src\/$/m, '$&\nCOPY server/web/index.html ./dist/index.html').replace(/--chown=\S+ /g, '');
    fs.writeFileSync(path.join(ctx, 'server', 'Dockerfile'), real);
    const wantImg = want('app', ['server/web/dist/index.html']);
    const r1 = build(path.join(ctx, 'server', 'Dockerfile'), false, 'app', 'the Dockerfile with BuildKit');
    if (r1) ok(r1.join(' ') === wantImg.join(' '), '15 the image (BuildKit): server/receiver.js, server/lib/*.js, server/cams/**, server/tg/**, shared/rec_format.js, shared/runs.js, shared/cams_pack.js and the page\'s dist/ only', bad(r1).join(' ') || r1.length + ' files vs ' + wantImg.length);
    const r2 = build(path.join(ctx, 'server', 'Dockerfile'), true, 'app', 'the Dockerfile with the classic builder');
    if (r2) ok(r2.join(' ') === wantImg.join(' '), '15 the image (the classic builder, DOCKER_BUILDKIT=0): the same, no .env, no data/ (SEC1)', bad(r2).join(' ') || r2.length + ' files');
    fs.unlinkSync(path.join(ctx, '.dockerignore'));
    fs.unlinkSync(path.join(ctx, 'server', 'Dockerfile.dockerignore'));
    const r3 = build(path.join(ctx, 'server', 'Dockerfile'), true, 'app', 'the Dockerfile with no ignore file');
    if (r3) {
        ok(wantImg.every((f) => r3.indexOf(f) >= 0) && !r3.some((f) => /\.env|\/data\/|hud\.js|apps\/|tools\/|Dockerfile|\.md$/.test(f)) &&
            r3.every((f) => /^app\/(server\/receiver\.js$|server\/lib\/|server\/cams\/|server\/tg\/|server\/web\/dist\/|shared\/rec_format\.js$|shared\/runs\.js$|shared\/cams_pack\.js$)/.test(f)),
            '15 ... even with no ignore file at all: the Dockerfile itself copies only what runs, never .env, data/ or the docs (SEC1)', r3.filter((f) => !/^app\/(server\/receiver\.js$|server\/lib\/|server\/cams\/|server\/tg\/|shared\/)/.test(f)).join(' '));
    }
}

module.exports = { segment, upload, startServer, request, send, get, formPost, pairCar, newKey, shaHex, tripName, envFor, login, sessionOf, setCookie, SESSION, SCRYPT_FAST, PASS, forget: (srv) => SESSIONS.delete(srv) };

/* ---------------- 16. the runs in the meta (0.31.0) ---------------- */

async function checkRuns() {
    const dir = tmpDir();
    const srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const trip = tripName(31);
    const runs = [{ k: '0-100', t: 4.93, m0: MONO + 1200, m1: MONO + 6130, n: 52, hz: 10.3, gap: 131, q: 'ok', mode: 'sport', g0: 1, g1: 2 },
        { k: '80-120', t: 2.81, m0: MONO - 30000, m1: MONO - 27190, n: 120, hz: 42.7, gap: 60, q: 'ok', mode: 'other', g0: null, g1: null }];
    const s0 = segOf(trip, 0, { meta: { runs } });
    const r = await upload(srv, key, s0);
    const f0 = path.join(dir, 'cars', CAR, 'trips', trip, 'seg', '000000.csv.gz');
    let back = null;
    try { back = F.parseSegment(zlib.gunzipSync(fs.readFileSync(f0))); } catch (e) { back = null; }
    ok(r.status === 201 && r.json.stored === 'new' && !r.json.warnings.length && back && back.ok && JSON.stringify(back.meta.runs) === JSON.stringify(runs),
        '16 a segment with meta.runs: 201, no warning; the stored .csv.gz parses to the same runs (one with m0 before the segment)', r.status + ' ' + r.text);
    const bad = segOf(trip, 1, { meta: { runs: [runs[0], { k: '0-60mph', t: 4.9 }, 'x'] } }), notList = segOf(trip, 2, { meta: { runs: { k: '0-100' } } });
    const rb = await upload(srv, key, bad), rn = await upload(srv, key, notList);
    const has = (x) => x.json && Array.isArray(x.json.warnings) && x.json.warnings.some((w) => w.code === 'meta' && w.col === 'runs');
    ok(rb.status === 201 && has(rb) && rn.status === 201 && has(rn), '16 bad runs (a 0-60mph, a string; not a list): 201 with the meta/runs warning, never 422', rb.text + ' | ' + rn.text);
    await srv.close();
}

/* ---------------- 17. the camera page's forms keep only what differs from the defaults (0.31.2) ---------------- */

/** The fields a form of /cams sends when the owner presses its button without a change: hidden lists, the selected options, the checked boxes. */
function formOf(html, action) {
    const i = html.indexOf('<form method="post" action="' + action + '">');
    const f = i < 0 ? '' : html.slice(i, html.indexOf('</form>', i));
    const out = {};
    let m;
    const hidden = /<input type="hidden" name="([a-z]+)" value="([^"]*)">/g;
    while ((m = hidden.exec(f))) out[m[1]] = m[2];
    const sel = /<select name="([A-Za-z_]+)">([^]*?)<\/select>/g;
    while ((m = sel.exec(f))) { const o = /<option value="([a-z]+)" selected>/.exec(m[2]); if (o) out[m[1]] = o[1]; }
    const box = /<input type="checkbox" name="([A-Za-z_]+)" value="1" checked>/g;
    while ((m = box.exec(f))) out[m[1]] = '1';
    return out;
}

async function checkCamsForms() {
    const CS = require(path.join(ROOT, 'server', 'cams', 'settings.js'));
    const dir = tmpDir();
    const srv = await startServer(dir);
    const file = path.join(dir, 'cams', 'in', 'settings.json');
    const saved = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } };
    const msg = (r) => (/[?&]m=([a-z_]+)/.exec(String(r.headers.location || '')) || [])[1];
    const json = (o) => JSON.stringify(o && typeof o === 'object' ? o : null);
    // S-2: every country of the table on the page, not only those with data
    let r = await get(srv, '/cams');
    const modes = formOf(r.text, '/cams/modes');
    const cs = String(modes.cs || '').split(',');
    ok(r.status === 200 && ['SK', 'CY', 'DE'].every((cc) => r.text.indexOf('name="m_' + cc + '"') >= 0) && cs.join(',') === CS.COUNTRIES.map((c) => c.cc).join(',') && cs.length === 56,
        '17 /cams «Страны»: all 56 countries of the table (SK, CY, DE among them), not only those with data, in the form\'s list too (S-2)', r.status + ' ' + cs.length);
    const asDefault = CS.COUNTRIES.filter((c) => !(modes['m_' + c.cc] === c.mode && (modes['b_' + c.cc] === '1') === c.mobile && (modes['f_' + c.cc] === '1') === c.fetch)).map((c) => c.cc);
    ok(!asDefault.length, '17 ... each country shows its defaults (mode, «Мобильные», «Собирать») when settings.json has none', asDefault.join(','));
    // S-3: «Сохранить» writes only what differs from the defaults
    r = await formPost(srv, '/cams/modes', modes);
    let s = saved();
    ok(msg(r) === 'saved' && s && json(s.countries) === '{}', '17 «Сохранить» the countries with nothing changed: settings.json keeps no country (S-3)', msg(r) + ' ' + json(s && s.countries).slice(0, 200));
    r = await formPost(srv, '/cams/modes', Object.assign({}, modes, { m_BA: 'warn' }));
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.countries) === json({ BA: { mode: 'warn', mobile: true, fetch: true } }), '17 Bosnia «Предупреждать»: only BA written, { mode: warn, mobile: true, fetch: true }', json(s && s.countries));
    r = await get(srv, '/cams');
    const back = formOf(r.text, '/cams/modes');
    ok(back.m_BA === 'warn' && back.m_RS === 'warn' && back.m_SK === 'off', '17 ... the page shows Bosnia «Предупреждать», the rest as before', [back.m_BA, back.m_RS, back.m_SK].join(' '));
    r = await formPost(srv, '/cams/modes', Object.assign({}, back, { m_BA: 'off' }));
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.countries) === '{}', '17 Bosnia back to «Выключено» (its default): BA removed', json(s && s.countries));
    const sk = Object.assign({}, modes, { f_SK: '1' });
    delete sk.b_RS;
    r = await formPost(srv, '/cams/modes', sk);
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.countries) === json({ RS: { mode: 'warn', mobile: false, fetch: true }, SK: { mode: 'off', mobile: true, fetch: true } }),
        '17 a box alone counts: Slovakia «Собирать» (still off) and Serbia without «Мобильные» are written whole, nothing else', json(s && s.countries));
    r = await formPost(srv, '/cams/modes', modes);
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.countries) === '{}', '17 ... and both back to their defaults: removed', json(s && s.countries));
    // S-3b and S-4: the sources the same way; South Tyrol's mobile checks of the day off by default
    r = await get(srv, '/cams');
    const src = formOf(r.text, '/cams/sources');
    const ids = String(src.ss || '').split(',');
    const shownOn = CS.SOURCES.filter((x) => (src['s_' + x.id] === '1') !== (x.id !== 'it_bz')).map((x) => x.id);
    ok(ids.join(',') === CS.SOURCES.map((x) => x.id).join(',') && ids.indexOf('it_bz') >= 0 && src.s_it_bz === undefined && !shownOn.length,
        '17 /cams «Источники»: every source; South Tyrol («мобильные проверки дня») unchecked by default, the rest checked (S-4)', shownOn.join(',') + ' | ' + ids.join(','));
    r = await formPost(srv, '/cams/sources', src);
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.sources) === '{}' && !Object.prototype.hasOwnProperty.call(s.sources, 'it_bz'),
        '17 «Сохранить» the sources with nothing changed: no source written; South Tyrol, off by its default, not written as false (S-3b)', json(s && s.sources));
    const flip = Object.assign({}, src, { s_it_bz: '1' });
    delete flip.s_osm;
    r = await formPost(srv, '/cams/sources', flip);
    s = saved();
    const m1 = msg(r), s1 = json(s && s.sources);
    const src2 = formOf((await get(srv, '/cams')).text, '/cams/sources');
    ok(m1 === 'saved' && s1 === json({ osm: false, it_bz: true }) && src2.s_it_bz === '1' && src2.s_osm === undefined,
        '17 South Tyrol on and OSM off: both written, and the page shows them so', m1 + ' ' + s1);
    r = await formPost(srv, '/cams/sources', src);
    s = saved();
    ok(msg(r) === 'saved' && s && json(s.sources) === '{}', '17 ... both back to their defaults: removed', json(s && s.sources));
    await srv.close();
}

/* ======================= 18. the login page (Receiver 0.34.0) ======================= */

/**
 * 18a. The login's core without HTTP (moved in from the L1 scratch check): server/lib/password.js (scrypt, owner.json,
 * the migration from RECV_UI_PASS, bounds, an unreadable file), session.js (ids, cookies, lives, rotation, eviction,
 * sessions.json), login.js (safeNext, the token injection, the limiter, the known-wrong cache, the scrypt queue and its
 * last place, the storm, CSRF, logout, the answers without a session) and passwd.js (the CLI over a fake TTY, --stdin,
 * a real child process). Its own virtual clock; scrypt at N=1024 but for the production-parameter checks; documentation
 * addresses only (192.0.2.0/24, 198.51.100.0/24, 2001:db8::/32). crypto.timingSafeEqual and crypto.scrypt are spied on
 * while it runs (the modules call them through the crypto object), then put back.
 */
async function checkLoginCore() {
    const path = require('path');
    const fs = require('fs');
    const fsp = fs.promises;
    const crypto = require('crypto');
    const { PassThrough } = require('stream');

    const LIB = process.env.L1_LIB || path.join(ROOT, 'server', 'lib');      // L1_LIB: another copy (a mutation run)
    const TMP = path.join(tmpDir(), 'l1');
    const CAN_DENY = !(process.getuid && process.getuid() === 0);      // root reads a 0000 file, so those cases need a user

    /* ---------- spies (the modules call crypto.* through the module object, so these see every call) ---------- */
    const realTSE = crypto.timingSafeEqual;
    const realScrypt = crypto.scrypt;
    let tse = [];
    let scryptCalls = 0;
    crypto.timingSafeEqual = function (a, b) { tse.push([a.length, b.length]); return realTSE.call(crypto, a, b); };
    crypto.scrypt = function () { scryptCalls++; return realScrypt.apply(crypto, arguments); };
    const unspy = () => { crypto.timingSafeEqual = realTSE; crypto.scrypt = realScrypt; };

    const P = require(path.join(LIB, 'password'));
    const S = require(path.join(LIB, 'session'));
    const L = require(path.join(LIB, 'login'));
    const PW = require(path.join(LIB, 'passwd'));
    const Log = require(path.join(LIB, 'log'));

    function check(name, cond, detail) {
        ok(cond, '18 ' + name, detail !== undefined ? String(JSON.stringify(detail)) : undefined);
    }

    /* ---------- shared state ---------- */
    const SMALL = { N: 1024, r: 8, p: 1 };
    const DAY = 86400000;
    let NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
    const now = () => NOW;
    const LINES = [];
    const OUT = [];                       // everything the CLI printed
    const SECRETS = new Set();
    const mkLog = () => Log.make((l) => LINES.push(l));
    const PASS = 'Correct-Horse-42';
    const OTHER = 'Another-Pass-77';
    const NEWPASS = 'Brand-New-Pass-2026';
    [PASS, OTHER, NEWPASS].forEach((s) => SECRETS.add(s));
    const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const FORM_CT = 'application/x-www-form-urlencoded';
    let dirN = 0;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function newDir() {
        const d = path.join(TMP, 'd' + (++dirN));
        await fsp.mkdir(d, { recursive: true });
        return d;
    }
    function cfgOf(dir, extra) {
        return Object.assign({ data: dir, now, scrypt: SMALL }, extra || {});
    }
    const mode = async (p) => (await fsp.stat(p)).mode & 0o777;
    const count = (ev) => LINES.filter((l) => JSON.parse(l).ev === ev).length;
    const cookieVal = (list, name) => {
        for (const c of list || []) { const m = new RegExp('^' + name.replace(/[$]/g, '\\$') + '=([^;]*)').exec(c); if (m) return m[1]; }
        return null;
    };
    const cookieOf = (list, name) => (list || []).find((c) => c.indexOf(name + '=') === 0) || null;
    const body = (o) => Buffer.from(new URLSearchParams(o).toString());

    /** A fresh receiver-side auth over dir, opened with env. */
    async function mkAuth(dir, env, extra, notify) {
        const auth = L.make({ cfg: cfgOf(dir, extra), log: mkLog(), env: env || {}, notify });
        await auth.open();
        return auth;
    }

    /** GET /login, then POST it with user/pass. -> { r, pre } (r: the POST's answer). */
    async function login(auth, o) {
        const nm = auth.names;
        const g = await auth.getLogin({ cookie: o.getCookie || '', query: new URLSearchParams(o.query || '') });
        const pre = g.view ? g.view.csrf : null;
        if (pre) SECRETS.add(pre);
        const cookie = [pre ? nm.pre + '=' + pre : '', o.cookie || ''].filter(Boolean).join('; ');
        const r = await auth.postLogin({
            ip: o.ip || '192.0.2.10', cookie, sameOrigin: o.sameOrigin !== false, contentType: o.ct || FORM_CT,
            body: body({ user: o.user === undefined ? 'owner' : o.user, pass: o.pass, _csrf: o.csrf === undefined ? pre : o.csrf, next: o.next || '/' }),
            over: !!o.over, ua: o.ua || UA_IPHONE
        });
        const sid = cookieVal(r.cookies, nm.sid);
        if (sid) SECRETS.add(sid);
        return { r, pre, sid };
    }

    /** A POST with a pre-token already in hand (no GET). */
    function post(auth, pre, o) {
        return auth.postLogin({
            ip: o.ip, cookie: auth.names.pre + '=' + pre, sameOrigin: true, contentType: FORM_CT,
            body: body({ user: o.user || 'owner', pass: o.pass, _csrf: pre, next: '/' }), ua: UA_IPHONE
        });
    }

    function rememberSession(s) {
        if (s && s.ok) SECRETS.add(s.csrf);
        (s && s.cookies || []).forEach((c) => { const m = /=([^;]+)/.exec(c); if (m && m[1]) SECRETS.add(m[1]); });
    }

    /* ================================================================ password.js ================================================================ */

    async function passwordChecks() {
        const h = await P.hash(PASS, SMALL);
        SECRETS.add(h.hash); SECRETS.add(h.salt);
        check('hash: fields, 16-byte salt, 32-byte key', h.kdf === 'scrypt' && h.N === 1024 && h.r === 8 && h.p === 1 &&
            Buffer.from(h.salt, 'base64').length === 16 && Buffer.from(h.hash, 'base64').length === 32, h);
        const h2 = await P.hash(PASS, SMALL);
        check('hash: a fresh salt every time', h2.salt !== h.salt && h2.hash !== h.hash);
        check('verify: right password', await P.verify(PASS, h));
        check('verify: wrong password', !(await P.verify(OTHER, h)));
        check('verify: not a string is just wrong', !(await P.verify(null, h)));
        tse = [];
        await P.verify(PASS, h);
        check('verify: compares with crypto.timingSafeEqual on 32-byte buffers', tse.length === 1 && tse[0][0] === 32 && tse[0][1] === 32, tse);
        tse = [];
        await P.verify(OTHER, h);
        check('verify: a wrong password goes through timingSafeEqual too', tse.length === 1 && tse[0][0] === 32, tse);
        const short = Object.assign({}, h, { hash: Buffer.alloc(16).toString('base64') });
        check('verify: a key of another length is false, no throw', !(await P.verify(PASS, short)));

        // NFC: й composed (U+0439) vs decomposed (U+0438 U+0306)
        const comp = 'Пароль-й-длинный', deco = 'Пароль-й-длинный';
        SECRETS.add(comp); SECRETS.add(deco);
        const hn = await P.hash(deco, SMALL);
        check('verify: NFC, a decomposed й set matches a composed one typed', comp !== deco && await P.verify(comp, hn));

        check('rules: 11 characters short', P.rules('a'.repeat(11), 'owner') === 'short');
        check('rules: 12 characters fine', P.rules('a'.repeat(12), 'owner') === null);
        check('rules: 256 fine, 257 long', P.rules('a'.repeat(256), 'owner') === null && P.rules('a'.repeat(257), 'owner') === 'long');
        check('rules: same as the user refused', P.rules('owner-owner-1', 'owner-owner-1') === 'same_as_user');
        check('rules: control characters refused', P.rules('abcdefghijk\u0007l', 'owner') === 'control');
        check('rules: not a string', P.rules(undefined, 'owner') === 'not_text');
        check('rules: U+FFFD (bytes that were not UTF-8) refused', P.rules('Пароль-\ufffd-длинный', 'owner') === 'encoding' && P.rules('Пароль-ё-длинный', 'owner') === null);
        check('rules: length counts the NFC form', P.rules('\u0438\u0306'.repeat(6), 'owner') === 'short' && '\u0438\u0306'.repeat(6).length === 12);

        check('validUser', P.validUser('owner') && !P.validUser('') && !P.validUser('a:b') && !P.validUser('a'.repeat(65)) && !P.validUser('a\nb') && !P.validUser(5));

        const base = Object.assign({ v: 1, user: 'owner' }, h, { set: NOW, gen: 7, unlock: 0, by: 'cli' });
        const T = P.TARGET;
        check('validRecord: a good one (test target)', !!P.validRecord(base, SMALL));
        check('validRecord: N=1024 out of bounds for the production target', P.validRecord(base, T) === null);
        const bad = (patch, t) => P.validRecord(Object.assign({}, base, patch), t || SMALL) === null;
        check('validRecord: N not a power of two', bad({ N: 3000 }));
        check('validRecord: N above 2^16', bad({ N: 131072 }));
        check('validRecord: N=2^16 allowed', !bad({ N: 65536 }));
        check('validRecord: r other than 8', bad({ r: 16 }));
        check('validRecord: p 0 and 5', bad({ p: 0 }) && bad({ p: 5 }));
        check('validRecord: salt of 15 bytes', bad({ salt: crypto.randomBytes(15).toString('base64') }));
        check('validRecord: hash of 31 bytes', bad({ hash: crypto.randomBytes(31).toString('base64') }));
        check('validRecord: user with ":"', bad({ user: 'a:b' }));
        check('validRecord: unknown by / gen 0 / v 2 / kdf', bad({ by: 'page' }) && bad({ gen: 0 }) && bad({ v: 2 }) && bad({ kdf: 'bcrypt' }));
        check('validRecord: not an object', P.validRecord(null) === null && P.validRecord([]) === null && P.validRecord('x') === null);

        check('needsRehash', P.needsRehash({ N: 1024, r: 8, p: 1 }, { N: 2048, r: 8, p: 1 }) && P.needsRehash({ N: 2048, r: 8, p: 1 }, { N: 2048, r: 8, p: 3 }) &&
            !P.needsRehash({ N: 32768, r: 8, p: 3 }, T));
        check('nextGen: above the old one and not below now', P.nextGen(5, 3) === 6 && P.nextGen(5, NOW) === NOW && P.nextGen(NOW + 10, NOW) === NOW + 11 && P.nextGen(undefined, 1) === 1);

        // the production parameters: Node's default maxmem refuses them, ours works, in time and memory
        let refused = false;
        try { await new Promise((res, rej) => { try { realScrypt.call(crypto, 'x', Buffer.alloc(16), 32, { N: 32768, r: 8, p: 3 }, (e) => (e ? rej(e) : res())); } catch (e) { rej(e); } }); } catch (e) { refused = true; }
        check('scrypt 2^15/8/3: Node default maxmem refuses it (why maxmem is set)', refused);
        const t0 = Date.now();
        const rss0 = process.memoryUsage().rss;
        let hp = null;
        try { hp = await P.hash(PASS); } catch (e) { check('hash: production parameters hash without an error', false, String(e && e.code)); return; }
        const ms = Date.now() - t0;
        const drss = (process.memoryUsage().rss - rss0) / 1048576;
        SECRETS.add(hp.hash); SECRETS.add(hp.salt);
        check('hash: production default is N=2^15 r=8 p=3', hp.N === 32768 && hp.r === 8 && hp.p === 3, hp);
        check('hash: production parameters under 1500 ms (' + ms + ' ms) and RSS delta under 64 MiB (' + drss.toFixed(1) + ')', ms < 1500 && drss < 64);
        check('verify: production parameters', await P.verify(PASS, hp) && !(await P.verify(OTHER, hp)));
        check('maxmem: from the parameters, about 33 MiB for 2^15/8/3', P.maxmem(32768, 8, 3) > 32 * 1048576 && P.maxmem(32768, 8, 3) < 34 * 1048576);
    }

    /* ================================================================ owner.json / migration ================================================================ */

    async function ownerChecks() {
        // migration on the first start
        let dir = await newDir();
        await fsp.mkdir(path.join(dir, 'auth'), { mode: 0o755 });
        await fsp.chmod(path.join(dir, 'auth'), 0o755);
        const env = { RECV_UI_USER: 'owner', RECV_UI_PASS: PASS };
        const m0 = count('auth_migrated');
        let o = new P.Owner(cfgOf(dir), mkLog());
        check('open: migrates RECV_UI_PASS into owner.json', (await o.open(env)) === 'ok' && o.rec.by === 'env' && o.rec.user === 'owner');
        check('open: auth_migrated logged once', count('auth_migrated') === m0 + 1);
        const file = path.join(dir, 'auth', 'owner.json');
        check('owner.json is 0600', (await mode(file)) === 0o600, (await mode(file)).toString(8));
        check('data/auth is 0700 (a looser folder tightened)', (await mode(path.join(dir, 'auth'))) === 0o700, (await mode(path.join(dir, 'auth'))).toString(8));
        check('data/auth/tmp is 0700', (await mode(path.join(dir, 'auth', 'tmp'))) === 0o700);
        const raw = await fsp.readFile(file, 'utf8');
        const j = JSON.parse(raw);
        SECRETS.add(j.hash); SECRETS.add(j.salt);
        check('owner.json: parameters stored with the hash, no plaintext', raw.indexOf(PASS) < 0 && j.N === 1024 && j.r === 8 && j.p === 1 && j.kdf === 'scrypt' && j.gen >= NOW && j.unlock === 0);
        check('owner.verify: the .env login works', (await o.verify('owner', PASS)).ok);
        const st1 = await fsp.stat(file);

        // idempotent: the second start leaves it as it is
        const ig0 = count('auth_env_ignored');
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const st2 = await fsp.stat(file);
        check('open again: owner.json not rewritten (same inode, same bytes)', st1.ino === st2.ino && st1.mtimeMs === st2.mtimeMs && (await fsp.readFile(file, 'utf8')) === raw);
        check('open again: no second auth_migrated, auth_env_ignored once', count('auth_migrated') === m0 + 1 && count('auth_env_ignored') === ig0 + 1);
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open({ RECV_UI_USER: 'owner', RECV_UI_PASS: OTHER });
        check('the file wins over a different .env password', (await o.verify('owner', PASS)).ok && !(await o.verify('owner', OTHER)).ok);
        check('_create: never replaces an existing owner.json', (await o._create(Object.assign({}, o.rec, { gen: 1 }))) === false && (await fsp.readFile(file, 'utf8')) === raw);

        // the user compare
        tse = [];
        const wu = await o.verify('admin', PASS);
        check('owner.verify: a wrong user with the right password fails', !wu.ok);
        check('owner.verify: password and user both through timingSafeEqual (hash for a wrong user too)', tse.length === 2 && tse.every((x) => x[0] === 32 && x[1] === 32), tse);
        const sc0 = scryptCalls;
        await o.verify('admin', OTHER);
        check('owner.verify: a wrong user still runs scrypt (no timing hint)', scryptCalls === sc0 + 1);

        // a custom user, the default user
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open({ RECV_UI_PASS: PASS });
        check('open: RECV_UI_USER missing -> owner', o.rec.user === 'owner');
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open({ RECV_UI_USER: 'cat', RECV_UI_PASS: PASS });
        check('open: RECV_UI_USER kept', o.rec.user === 'cat' && (await o.verify('cat', PASS)).ok && !(await o.verify('owner', PASS)).ok);

        // nothing set
        dir = await newDir();
        const ns0 = count('auth_not_set');
        o = new P.Owner(cfgOf(dir), mkLog());
        check('open: neither file nor .env -> none, no file', (await o.open({})) === 'none' && !fs.existsSync(path.join(dir, 'auth', 'owner.json')) && count('auth_not_set') === ns0 + 1);
        const sc1 = scryptCalls;
        check('owner.verify without a file: false at once, no scrypt', !(await o.verify('owner', PASS)).ok && scryptCalls === sc1 && o.gen() === 0);

        // a short .env password
        dir = await newDir();
        const eb0 = count('auth_env_bad');
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open({ RECV_UI_PASS: 'a'.repeat(11) });
        check('open: an 11-character .env password is not migrated', o.state === 'none' && count('auth_env_bad') === eb0 + 1 && !fs.existsSync(path.join(dir, 'auth', 'owner.json')));

        // a bad file fails closed and is never overwritten by the migration
        dir = await newDir();
        await fsp.mkdir(path.join(dir, 'auth'), { recursive: true });
        const bf = path.join(dir, 'auth', 'owner.json');
        await fsp.writeFile(bf, '{"v":1,"user":"owner"}', { mode: 0o600 });
        const fb0 = count('auth_file_bad');
        o = new P.Owner(cfgOf(dir), mkLog());
        check('open: a bad owner.json -> bad, auth_file_bad, gen -1', (await o.open(env)) === 'bad' && count('auth_file_bad') === fb0 + 1 && o.gen() === -1);
        check('open: a bad owner.json is not replaced from .env', (await fsp.readFile(bf, 'utf8')) === '{"v":1,"user":"owner"}');
        await fsp.writeFile(bf, Object.assign({}, j, { N: 1 << 20 }) && JSON.stringify(Object.assign({}, j, { N: 1 << 20 })));
        o = new P.Owner(cfgOf(dir), mkLog());
        check('open: N=2^20 in the file (a memory bomb) -> bad', (await o.open({})) === 'bad');

        // a loosened mode is tightened at read
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const lf = path.join(dir, 'auth', 'owner.json');
        await fsp.chmod(lf, 0o644);
        await o.read();
        check('read: a 0644 owner.json is set back to 0600', (await mode(lf)) === 0o600);

        // refresh: at most one look per 2 s; gen and unlock changes reported
        const cli = new P.Owner(cfgOf(dir), null);
        const g0 = o.gen();
        o.checkedAt = NOW;
        await cli.logoutAll();
        check('refresh: within 2 s nothing is read', (await o.refresh()) === null && o.gen() === g0);
        NOW += 2001;
        const ch = await o.refresh();
        check('refresh: after 2 s the new gen is seen', ch && ch.gen === true && o.gen() !== g0 && o.gen() > g0, ch);
        NOW += 2001;
        check('refresh: no change -> null', (await o.refresh()) === null);
        await cli.unlock();
        NOW += 2001;
        const ch2 = await o.refresh();
        check('refresh: a newer unlock is reported, gen unchanged', ch2 && ch2.unlocked === true && ch2.gen === false, ch2);

        // rehash: below the target -> rewritten under it, gen unchanged; guarded against a CLI change in between
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const up = new P.Owner(cfgOf(dir, { scrypt: { N: 1024, r: 8, p: 2 } }), mkLog());
        await up.open({});
        const v = await up.verify('owner', PASS);
        check('verify: rehash wanted below the target', v.ok && v.rehash === true);
        const genBefore = up.rec.gen;
        check('rehash: written', (await up.rehash(PASS)) === true);
        const jr = JSON.parse(await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8'));
        SECRETS.add(jr.hash); SECRETS.add(jr.salt);
        check('rehash: p=2 now, same gen, by rehash, still verifies', jr.p === 2 && jr.gen === genBefore && jr.by === 'rehash' && (await up.verify('owner', PASS)).ok && !(await up.verify('owner', PASS)).rehash);
        // guard: the CLI sets a new password while the receiver holds the old record
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const up2 = new P.Owner(cfgOf(dir, { scrypt: { N: 1024, r: 8, p: 2 } }), mkLog());
        await up2.open({});
        await new P.Owner(cfgOf(dir), null).set('owner', NEWPASS);
        const before = await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8');
        check('rehash: refused when owner.json changed since it was verified', (await up2.rehash(PASS)) === false && (await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8')) === before);

        // the CLI's operations
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), null);
        let threw = '';
        try { await o.set('owner', 'short'); } catch (e) { threw = e.code; }
        check('set: rules enforced inside too', threw === 'short' && !fs.existsSync(path.join(dir, 'auth', 'owner.json')));
        threw = '';
        try { await o.logoutAll(); } catch (e) { threw = e.code; }
        check('logoutAll without a password: not_set', threw === 'not_set');
        const r1 = await o.set('owner', PASS);
        const r2 = await o.set('owner', PASS);
        SECRETS.add(r1.hash); SECRETS.add(r2.hash); SECRETS.add(r1.salt); SECRETS.add(r2.salt);
        check('set: new salt and a higher gen each time, unlock = now', r2.gen > r1.gen && r2.salt !== r1.salt && r2.unlock === NOW && r2.by === 'cli');
        const st = o.status();
        check('status: no salt, no hash', st.user === 'owner' && st.N === 1024 && !('hash' in st) && !('salt' in st));

        // an owner.json that cannot be read for a while (EACCES): the last good record goes on for READ_GRACE_MS, then logins
        // fail, and it comes back by itself as soon as it can be read (review L1-R1)
        if (!CAN_DENY) { check('unreadable owner.json: skipped as root', true); return; }
        dir = await newDir();
        o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const uf = path.join(dir, 'auth', 'owner.json');
        const gOld = o.gen();
        const r0 = count('auth_file_read');
        await new P.Owner(cfgOf(dir), null).logoutAll();          // the CLI: a new file, a new gen ...
        await fsp.chmod(uf, 0o000);                               // ... that the receiver cannot read for a moment
        NOW += 2001;
        const c1 = await o.refresh();
        check('unreadable: within the grace the last good record goes on (ok, same gen, still verifies), nothing reported',
            c1 === null && o.state === 'ok' && o.gen() === gOld && o.readErr === 'EACCES' && (await o.verify('owner', PASS)).ok, [c1, o.state, o.readErr]);
        NOW += 2001;
        const c2 = await o.refresh();
        check('unreadable: auth_file_read logged once over two failed reads', c2 === null && count('auth_file_read') === r0 + 1, count('auth_file_read') - r0);
        await fsp.chmod(uf, 0o600);                               // fixed: same inode, size and mtime as the failed read saw
        NOW += 2001;
        const c3 = await o.refresh();
        check('unreadable: readable again -> the new gen is seen without a restart', c3 && c3.gen === true && o.state === 'ok' && o.gen() > gOld && o.readErr === '', [c3, o.state]);
        const gNow = o.gen();
        await new P.Owner(cfgOf(dir), null).unlock();             // a new file, same gen
        await fsp.chmod(uf, 0o000);
        const fb1 = count('auth_file_bad');
        for (let i = 0; i < 6; i++) { NOW += 2001; await o.refresh(); }     // 12 s, past READ_GRACE_MS
        const sc2 = scryptCalls;
        check('unreadable past the grace: state bad (why EACCES), gen null, logins fail without scrypt',
            P.READ_GRACE_MS === 10000 && o.state === 'bad' && o.why === 'EACCES' && o.gen() === null && !(await o.verify('owner', PASS)).ok && scryptCalls === sc2, [o.state, o.why, o.gen()]);
        check('unreadable past the grace: auth_file_bad once, auth_file_read once for this run', count('auth_file_bad') === fb1 + 1 && count('auth_file_read') === r0 + 2,
            [count('auth_file_bad') - fb1, count('auth_file_read') - r0]);
        await fsp.chmod(uf, 0o600);
        NOW += 2001;
        const c4 = await o.refresh();
        check('unreadable past the grace: readable again -> ok, the file\'s gen, verifies', c4 && o.state === 'ok' && o.gen() === gNow && (await o.verify('owner', PASS)).ok, [c4, o.state]);
        // unreadable at start: no record to keep -> bad at once, gen null, never migrated over, back by itself
        await fsp.chmod(uf, 0o000);
        const ust = await fsp.stat(uf);
        const fb2 = count('auth_file_bad');
        const o2 = new P.Owner(cfgOf(dir), mkLog());
        const os2 = await o2.open(env);
        const ust2 = await fsp.stat(uf);
        check('unreadable at start: bad, gen null, auth_file_read (not auth_file_bad), the .env not migrated over it',
            os2 === 'bad' && o2.gen() === null && count('auth_file_bad') === fb2 && count('auth_file_read') === r0 + 3 && ust2.ino === ust.ino && ust2.mtimeMs === ust.mtimeMs, [os2, o2.gen()]);
        await fsp.chmod(uf, 0o600);
        NOW += 2001;
        await o2.refresh();
        check('unreadable at start: readable again -> ok', o2.state === 'ok' && o2.gen() === gNow);
    }

    /** The same through login.js: sessions are held, never ended, while owner.json cannot be read (review L1-R1). */
    async function unreadableFlowChecks() {
        if (!CAN_DENY) { check('unreadable owner.json (flow): skipped as root', true); return; }
        const dir = await newDir();
        const env = { RECV_UI_USER: 'owner', RECV_UI_PASS: PASS };
        let auth = await mkAuth(dir, env, null);
        const nm = auth.names;
        const { sid } = await login(auth, { pass: PASS, ip: '198.51.100.70' });
        const uf = path.join(dir, 'auth', 'owner.json');
        // the review's probe: the same record renamed in (a new inode), unreadable, then chmod back
        await fsp.writeFile(uf + '.n', await fsp.readFile(uf, 'utf8'), { mode: 0o600 });
        await fsp.rename(uf + '.n', uf);
        await fsp.chmod(uf, 0o000);
        NOW += 3000;
        let s = await auth.session(nm.sid + '=' + sid);
        rememberSession(s);
        check('unreadable (flow): within the grace the session opens', s.ok);
        for (let i = 0; i < 6; i++) { NOW += 2001; await auth.refresh(); }
        s = await auth.session(nm.sid + '=' + sid);
        check('unreadable (flow) past the grace: no session honoured, its cookie not cleared, its record kept',
            !s.ok && s.state === 'none' && s.cookies.length === 0 && auth.sessions.recs.size === 1, [s, auth.sessions.recs.size]);
        await auth.tick();
        check('unreadable (flow) past the grace: tick prunes nothing', auth.sessions.recs.size === 1);
        const w = await login(auth, { pass: PASS, ip: '198.51.100.71' });
        check('unreadable (flow) past the grace: the right password gets 401, the page says the files cannot be reached (not «повреждён»)',
            w.r.status === 401 && w.r.view.msg === 'unreadable' && /^Нет доступа к файлам пароля/.test(L.msgText(w.r.view)), w.r.view.msg);
        await fsp.chmod(uf, 0o600);
        NOW += 2001;
        s = await auth.session(nm.sid + '=' + sid);
        check('unreadable (flow): readable again -> the same session opens, no restart', s.ok, s);
        check('unreadable (flow): readable again -> the right password logs in', (await login(auth, { pass: PASS, ip: '198.51.100.72' })).r.status === 303);
        // unreadable at the receiver's start: sessions.json is not pruned
        await auth.close();
        const n0 = auth.sessions.recs.size;
        await fsp.chmod(uf, 0o000);
        auth = await mkAuth(dir, env, null);
        check('unreadable at start (flow): bad, sessions.json not pruned', auth.owner.state === 'bad' && auth.sessions.recs.size === n0 && n0 === 2, [auth.owner.state, auth.sessions.recs.size, n0]);
        await fsp.chmod(uf, 0o600);
        NOW += 2001;
        check('unreadable at start (flow): readable again -> the session opens', (await auth.session(nm.sid + '=' + sid)).ok);
    }

    /**
     * data/auth itself cannot be used at the receiver's start (root's after a restore, review R034B-1): the page says
     * so (not «Пароль ещё не задан»), no session is honoured or ended, and a chown while it runs brings everything back
     * by itself, the sessions in sessions.json kept. An unreadable sessions.json alone is never taken for an empty list.
     */
    async function unusableDirChecks() {
        if (!CAN_DENY) { check('data/auth unusable at start: skipped as root', true); return; }
        const dir = await newDir();
        const env = { RECV_UI_USER: 'owner', RECV_UI_PASS: PASS };
        let auth = await mkAuth(dir, env, null);
        const nm = auth.names;
        const a = await login(auth, { pass: PASS, ip: '198.51.100.90' });
        const b = await login(auth, { pass: PASS, ip: '198.51.100.91' });
        await auth.close();
        const ad = path.join(dir, 'auth');
        const sfile = path.join(ad, 'sessions.json');
        const listLen = async () => JSON.parse(await fsp.readFile(sfile, 'utf8')).list.length;
        const n0 = await listLen();
        const opens = () => LINES.map((l) => JSON.parse(l)).filter((x) => x.ev === 'auth_open');
        const o0 = opens().length;
        await fsp.chmod(ad, 0o000);
        let threw = '';
        try { auth = await mkAuth(dir, env, null); } catch (e) { threw = String(e && e.code); }
        const oe = opens().slice(o0);
        check('data/auth unusable at start: open() does not throw; bad (why EACCES), gen null, not ready, auth_open {reason EACCES} once',
            threw === '' && auth.owner.state === 'bad' && auth.owner.why === 'EACCES' && auth.owner.gen() === null && auth.ready() === false &&
            oe.length === 1 && oe[0].reason === 'EACCES', [threw, auth.owner.state, auth.owner.why, oe]);
        const g = await auth.getLogin({ cookie: '', query: new URLSearchParams('') });
        SECRETS.add(g.view.csrf);
        check('data/auth unusable: the login page says the files cannot be reached, not «Пароль ещё не задан»',
            g.status === 200 && g.view.msg === 'unreadable' && /^Нет доступа к файлам пароля/.test(L.msgText(g.view)) && !/не задан/.test(L.msgText(g.view)), g.view.msg);
        let s = await auth.session(nm.sid + '=' + a.sid);
        check('data/auth unusable: an old session is not honoured, its cookie not cleared', !s.ok && s.state === 'none' && s.cookies.length === 0, s);
        NOW += 2001;
        const sc = scryptCalls;
        const w = await login(auth, { pass: PASS, ip: '198.51.100.92' });
        check('data/auth unusable: the right password gets 401 «Нет доступа», no scrypt, no session; tried again without a second auth_open',
            w.r.status === 401 && w.r.view.msg === 'unreadable' && !w.sid && scryptCalls === sc && opens().length === o0 + 1, [w.r.status, w.r.view.msg, opens().length - o0]);
        await fsp.chmod(ad, 0o700);
        s = await auth.session(nm.sid + '=' + a.sid);
        check('data/auth usable again: not before 2 s have passed since the last try', !s.ok && auth.ready() === false);
        NOW += 2001;
        s = await auth.session(nm.sid + '=' + a.sid);
        rememberSession(s);
        const ok1 = opens().slice(o0);
        check('data/auth usable again (a chown, no restart): the old session opens, sessions.json read, auth_open {result ok}',
            s.ok && auth.ready() === true && auth.owner.state === 'ok' && auth.sessions.recs.size === n0 && ok1.length === 2 && ok1[1].result === 'ok', [s.state, auth.sessions.recs.size, ok1]);
        const c = await login(auth, { pass: PASS, ip: '198.51.100.93' });
        check('data/auth usable again: a new login keeps the old sessions in sessions.json', c.r.status === 303 && (await listLen()) === n0 + 1, await listLen());
        // the minute's tick tries too
        await auth.close();
        await fsp.chmod(ad, 0o000);
        auth = await mkAuth(dir, env, null);
        await fsp.chmod(ad, 0o700);
        NOW += 60000;
        await auth.tick();
        check('data/auth usable again: the minute\'s tick opens it as well', auth.ready() === true && auth.owner.state === 'ok' && auth.sessions.recs.size === n0 + 1, [auth.ready(), auth.sessions.recs.size]);
        // sessions.json alone cannot be read: never an empty list written over it; logins wait, the page says why
        await auth.close();
        await fsp.chmod(sfile, 0o000);
        const st1 = await fsp.stat(sfile);
        const o1 = opens().length;
        auth = await mkAuth(dir, env, null);
        NOW += 7000;
        const w2 = await login(auth, { pass: PASS, ip: '198.51.100.94' });
        const st2 = await fsp.stat(sfile);
        check('sessions.json unreadable at start: not ready, the right password 401 «Нет доступа», sessions.json untouched (never cut to an empty list)',
            auth.ready() === false && auth.owner.state === 'ok' && w2.r.status === 401 && w2.r.view.msg === 'unreadable' && !w2.sid &&
            st2.ino === st1.ino && st2.mtimeMs === st1.mtimeMs && opens().length === o1 + 1, [auth.ready(), w2.r.status, w2.r.view.msg]);
        await fsp.chmod(sfile, 0o600);
        NOW += 2001;
        s = await auth.session(nm.sid + '=' + b.sid);
        rememberSession(s);
        check('sessions.json readable again: the sessions come back, nothing lost', s.ok && auth.sessions.recs.size === n0 + 1, [s.state, auth.sessions.recs.size]);
        await auth.close();
    }

    /* ================================================================ session.js ================================================================ */

    async function sessionChecks() {
        const t = S.token();
        check('token: 43 base64url characters, random', S.TOKEN_RE.test(t) && t !== S.token());
        tse = [];
        check('tokenEqual: equal', S.tokenEqual(t, t));
        check('tokenEqual: through timingSafeEqual', tse.length === 1);
        const te = (a, b) => { try { return S.tokenEqual(a, b); } catch (e) { return 'threw'; } };
        check('tokenEqual: different, malformed, missing -> false, never a throw', [te(t, S.token()), te(t, t + 'x'), te(t, undefined), te('', ''), te(t.slice(0, 42), t.slice(0, 42))].every((x) => x === false));

        const pc = S.parseCookies('a=1; __Host-cc_sid=abc; a=2;  b = 3 ; junk; =x');
        check('parseCookies: first of a name wins, spaces trimmed, junk skipped', pc.a === '1' && pc['__Host-cc_sid'] === 'abc' && pc.b === '3' && Object.keys(pc).length === 3, pc);
        check('parseCookies: an over-long header gives nothing', Object.keys(S.parseCookies('a=' + 'x'.repeat(9000))).length === 0 && Object.keys(S.parseCookies(undefined)).length === 0);

        check('deviceLabel', S.deviceLabel(UA_IPHONE) === 'iPhone · Safari' &&
            S.deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36') === 'Mac · Chrome' &&
            S.deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0') === 'Windows · Edge' &&
            S.deviceLabel('') === 'unknown' && S.deviceLabel(undefined) === 'unknown');

        const dir = await newDir();
        const cfg = cfgOf(dir);
        let ss = new S.Sessions(cfg, mkLog());
        await ss.load();
        const m = await ss.mint({ gen: 5, ua: UA_IPHONE });
        SECRETS.add(m.sid); SECRETS.add(m.csrf);
        check('mint: sid and csrf are tokens, different', S.TOKEN_RE.test(m.sid) && S.TOKEN_RE.test(m.csrf) && m.sid !== m.csrf);
        check('mint: cookie flags', m.cookie === '__Host-cc_sid=' + m.sid + '; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict', m.cookie);
        check('preCookie flags (1 h)', ss.preCookie(t) === '__Host-cc_pre=' + t + '; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Strict');
        check('clearCookie: Max-Age=0', ss.clearCookie('sid') === '__Host-cc_sid=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict' && ss.clearCookie('pre').indexOf('__Host-cc_pre=;') === 0);
        const ins = new S.Sessions(cfgOf(dir, { cookieInsecure: true }), null);
        check('cookieInsecure (tests): cc_sid without Secure', ins.preCookie(t).indexOf('cc_pre=') === 0 && ins.preCookie(t).indexOf('Secure') < 0 && ins.names.sid === 'cc_sid');
        const sfile = path.join(dir, 'auth', 'sessions.json');
        check('sessions.json is 0600', (await mode(sfile)) === 0o600);
        const sraw = await fsp.readFile(sfile, 'utf8');
        check('sessions.json holds sha256(sid), never the sid', sraw.indexOf(m.sid) < 0 && sraw.indexOf(S.sha256hex(m.sid)) >= 0 && sraw.indexOf('192.0.2') < 0);
        let c = await ss.check(m.sid, 5);
        check('check: ok, no rotation before 24 h', c.state === 'ok' && c.cookies.length === 0 && c.rec.csrf === m.csrf);
        check('check: an unknown token -> unknown', (await ss.check(S.token(), 5)).state === 'unknown');
        check('check: garbage ids are unknown', (await ss.check('x', 5)).state === 'unknown' && (await ss.check(undefined, 5)).state === 'unknown' && (await ss.check(m.sid + 'A', 5)).state === 'unknown');

        // rotation
        NOW += DAY + 1;
        c = await ss.check(m.sid, 5);
        const sid2 = cookieVal(c.cookies, '__Host-cc_sid');
        if (sid2) SECRETS.add(sid2);
        check('rotation: 24 h on, a new sid in a cookie', c.state === 'ok' && sid2 && sid2 !== m.sid && S.TOKEN_RE.test(sid2));
        check('rotation: the CSRF token survives', c.rec.csrf === m.csrf);
        const ma = Number(/Max-Age=(\d+)/.exec(c.cookies[0])[1]);
        check('rotation: Max-Age is the idle life again (30 d)', ma === 2592000, ma);
        const hRot = c.rec.h, puRot = c.rec.pu;
        NOW += 60000;
        c = await ss.check(m.sid, 5);
        // the answer that carried sid2 may have been lost (review R034-1): the old id gets sid2 again, never a third id
        check('rotation: the old sid still works at +60 s and gets the same new id again, no second rotation',
            c.state === 'ok' && c.cookies.length === 1 && cookieVal(c.cookies, '__Host-cc_sid') === sid2 && c.rec.h === hRot && c.rec.pu === puRot, c.cookies);
        NOW += 61000;
        check('rotation: the old sid is gone at +121 s', (await ss.check(m.sid, 5)).state === 'unknown');
        check('rotation: the new sid works', (await ss.check(sid2, 5)).state === 'ok');
        // a restart inside the 120 s: the new process cannot make sid2 again, so the old id moves on to another id,
        // within the same 120 s (never longer), and only hashes reach sessions.json
        let rs1 = new S.Sessions(cfg, mkLog());
        await rs1.load();
        const mR = await rs1.mint({ gen: 5 });
        SECRETS.add(mR.sid);
        NOW += DAY + 1;
        c = await rs1.check(mR.sid, 5);
        const rA = cookieVal(c.cookies, '__Host-cc_sid');
        if (rA) SECRETS.add(rA);
        const puR = c.rec.pu;
        NOW += 30000;
        rs1 = new S.Sessions(cfg, mkLog());
        await rs1.load();
        c = await rs1.check(mR.sid, 5);
        const rB = cookieVal(c.cookies, '__Host-cc_sid');
        if (rB) SECRETS.add(rB);
        const again = await rs1.check(mR.sid, 5);
        const rawR = await fsp.readFile(path.join(dir, 'auth', 'sessions.json'), 'utf8');
        check('rotation across a restart in the 120 s: the old id gets a new id that works, the same one each time, the 120 s not longer',
            c.state === 'ok' && rA && rB && rB !== rA && S.TOKEN_RE.test(rB) && cookieVal(again.cookies, '__Host-cc_sid') === rB && c.rec.pu === puR &&
            (await rs1.check(rB, 5)).state === 'ok' && rawR.indexOf(rB) < 0 && rawR.indexOf(S.sha256hex(rB)) >= 0, [rA === rB, c.rec.pu - puR]);
        NOW += 91000;
        check('rotation across a restart: the old id is gone when the first 120 s end', (await rs1.check(mR.sid, 5)).state === 'unknown' && (await rs1.check(rB, 5)).state === 'ok');
        await rs1.drop(rB);

        // persistence
        ss = new S.Sessions(cfg, mkLog());
        await ss.load();
        check('persist: a restart keeps the session (rotated id)', (await ss.check(sid2, 5)).state === 'ok');
        check('gen change -> changed, and the record is dropped', (await ss.check(sid2, 6)).state === 'changed' && (await ss.check(sid2, 5)).state === 'unknown');

        // idle expiry
        let a = await ss.mint({ gen: 5 });
        SECRETS.add(a.sid);
        NOW += 30 * DAY + 1;
        check('idle: 30 days without a visit -> expired', (await ss.check(a.sid, 5)).state === 'expired' && (await ss.check(a.sid, 5)).state === 'unknown');
        // absolute expiry with daily use
        a = await ss.mint({ gen: 5 });
        SECRETS.add(a.sid);
        const t0 = NOW;
        let sid = a.sid, okDays = 0, maxAgeOk = true;
        for (let d = 1; d <= 89; d++) {
            NOW = t0 + d * DAY;
            const r = await ss.check(sid, 5);
            if (r.state !== 'ok') break;
            okDays++;
            if (r.cookies.length) {
                sid = cookieVal(r.cookies, '__Host-cc_sid');
                SECRETS.add(sid);
                const age = Number(/Max-Age=(\d+)/.exec(r.cookies[0])[1]);
                if (NOW + age * 1000 > t0 + 90 * DAY) maxAgeOk = false;
            }
        }
        check('absolute: daily use keeps it 89 days', okDays === 89, okDays);
        check('absolute: Max-Age never runs past day 90', maxAgeOk);
        NOW = t0 + 89.5 * DAY;
        const r895 = await ss.check(sid, 5);
        const age895 = r895.cookies.length ? Number(/Max-Age=(\d+)/.exec(r895.cookies[0])[1]) : -1;
        check('absolute: at day 89.5 a rotated cookie lives at most half a day', r895.state === 'ok' && (age895 === -1 || age895 <= 43200), age895);
        if (r895.cookies.length) { sid = cookieVal(r895.cookies, '__Host-cc_sid'); SECRETS.add(sid); }
        NOW = t0 + 90 * DAY + 60000;
        check('absolute: expired after 90 days even with daily use', (await ss.check(sid, 5)).state === 'expired');

        // at most 20, the one seen longest ago goes
        await ss.dropAll();
        const ids = [];
        for (let i = 0; i < 20; i++) { NOW += 1000; const x = await ss.mint({ gen: 5 }); ids.push(x.sid); SECRETS.add(x.sid); }
        NOW += 1000;
        await ss.check(ids[0], 5);                    // the first is seen again: the second is now the oldest
        NOW += 1000;
        const x21 = await ss.mint({ gen: 5 });
        SECRETS.add(x21.sid);
        check('limit: 20 sessions, a 21st pushes out the least recently seen', ss.recs.size === 20 && (await ss.check(ids[1], 5)).state === 'unknown' && (await ss.check(ids[0], 5)).state === 'ok' && (await ss.check(x21.sid, 5)).state === 'ok');

        // drop, dropAll
        check('drop: by sid', (await ss.drop(x21.sid)) === true && (await ss.check(x21.sid, 5)).state === 'unknown' && (await ss.drop(x21.sid)) === false);
        check('dropAll: every session ends (revoke all)', (await ss.dropAll()) === 19 && (await ss.check(ids[0], 5)).state === 'unknown');
        check('dropAll: written to disk', JSON.parse(await fsp.readFile(sfile, 'utf8')).list.length === 0);

        // seen flush at most every 10 min
        const y = await ss.mint({ gen: 5 });
        SECRETS.add(y.sid);
        const seen0 = JSON.parse(await fsp.readFile(sfile, 'utf8')).list[0].seen;
        NOW += 60000;
        await ss.check(y.sid, 5);
        await ss.maybeSave();
        check('maybeSave: not before 10 min', JSON.parse(await fsp.readFile(sfile, 'utf8')).list[0].seen === seen0);
        NOW += 10 * 60000;
        await ss.check(y.sid, 5);
        await ss.maybeSave();
        check('maybeSave: after 10 min the seen time is written', JSON.parse(await fsp.readFile(sfile, 'utf8')).list[0].seen === NOW);
        check('peek (CLI): counts live sessions of a gen, read only', (await S.Sessions.peek(cfg, 5)) === 1 && (await S.Sessions.peek(cfg, 6)) === 0);
        check('list: device labels, no ids', JSON.stringify(ss.list(5)).indexOf(y.sid) < 0 && ss.list(5).length === 1);
        NOW += 31 * DAY;
        check('prune: expired ones go', (await ss.prune(5)) === 1 && ss.recs.size === 0);

        // a broken file is set aside
        await fsp.writeFile(sfile, 'not json{', { mode: 0o600 });
        const b0 = count('sessions_broken');
        ss = new S.Sessions(cfg, mkLog());
        await ss.load();
        const aside = (await fsp.readdir(path.join(dir, 'auth'))).filter((f) => f.indexOf('sessions.json.broken-') === 0);
        check('broken sessions.json: set aside, logged, empty start', aside.length === 1 && count('sessions_broken') === b0 + 1 && ss.recs.size === 0 && !fs.existsSync(sfile));
        await fsp.writeFile(sfile, JSON.stringify({ v: 1, list: [{ h: 'zz' }, null, 5] }), { mode: 0o600 });
        ss = new S.Sessions(cfg, mkLog());
        await ss.load();
        check('sessions.json: bad entries skipped, the file kept', ss.recs.size === 0 && fs.existsSync(sfile));

        // there but unreadable (review R034B-1): load() rejects instead of an empty list, and save() writes nothing after it
        if (CAN_DENY) {
            const ud = await newDir();
            const uc = cfgOf(ud);
            const us = new S.Sessions(uc, mkLog());
            await us.load();
            await us.mint({ gen: 7, ua: UA_IPHONE });
            await us.mint({ gen: 7, ua: UA_IPHONE });
            const uf = path.join(ud, 'auth', 'sessions.json');
            await fsp.chmod(uf, 0o000);
            const st0 = await fsp.stat(uf);
            const s2 = new S.Sessions(uc, mkLog());
            let lc = '';
            try { await s2.load(); } catch (e) { lc = e.code; }
            const sv0 = LINES.filter((l) => { const o = JSON.parse(l); return o.ev === 'sessions_save' && o.code === 'not_loaded'; }).length;
            await s2.mint({ gen: 7, ua: UA_IPHONE });
            let svc = '';
            try { await s2.save(); } catch (e) { svc = e.code; }
            await fsp.chmod(uf, 0o600);
            const st1 = await fsp.stat(uf);
            const sv1 = LINES.filter((l) => { const o = JSON.parse(l); return o.ev === 'sessions_save' && o.code === 'not_loaded'; }).length;
            check('sessions.json there but unreadable: load() rejects (EACCES), never an empty list', lc === 'EACCES', lc);
            check('... then save() writes nothing (not_loaded, logged), the file keeps its 2 sessions',
                svc === 'not_loaded' && sv1 >= sv0 + 2 && st1.ino === st0.ino && st1.mtimeMs === st0.mtimeMs && JSON.parse(await fsp.readFile(uf, 'utf8')).list.length === 2, [svc, sv1 - sv0]);
            const s3 = new S.Sessions(uc, mkLog());
            await s3.load();
            await s3.mint({ gen: 7, ua: UA_IPHONE });
            check('... readable again: a load goes through and saving works again', s3.recs.size === 3 && JSON.parse(await fsp.readFile(uf, 'utf8')).list.length === 3);
        } else check('sessions.json unreadable: skipped as root', true);
    }

    /* ================================================================ login.js: pure parts ================================================================ */

    function pureChecks() {
        const cases = [
            ['/', '/'], ['/t/car-1/trip-abc?x=1', '/t/car-1/trip-abc?x=1'], ['/cams', '/cams'], ['/x#frag', '/x'],
            ['//evil.example', '/'], ['/\\evil.example', '/'], ['https://evil.example', '/'], ['/%2F%2Fevil.example', '/'], ['/%2f/evil', '/'],
            ['/.//evil.example', '/'], ['/login', '/'], ['/login?next=/x', '/'], ['/LOGIN/', '/'], ['/logout', '/'], ['/%6Cogin', '/'],
            ['/' + 'a'.repeat(600), '/'], ['/a\tb', '/'], ['/a\nb', '/'], ['/%E0%A4%A', '/'], ['javascript:alert(1)', '/'], ['', '/'], [null, '/'], [undefined, '/'],
            ['/%0aevil', '/'], ['/t/../../etc', '/etc']
        ];
        const bad = cases.filter(([i, o]) => L.safeNext(i) !== o).map(([i, o]) => [i, o, L.safeNext(i)]);
        check('safeNext: ' + cases.length + ' cases', bad.length === 0, bad);

        const tok = S.token();
        const html = '<p><form method="post" action="/cars/open"><button>x</button></form><FORM METHOD=POST action="/a"></FORM>' +
            "<form action=\"/racebox/upload\" method='post' enctype=\"multipart/form-data\"><input type=file name=f></form>" +
            '<form method="get" action="/"></form><form data-method="post" action="/z"></form><form action="/q" method="postx"></form></p>';
        const out = L.injectToken(html, tok);
        const n = (out.match(/name="_csrf"/g) || []).length;
        check('injectToken: every POST form, none else (3 of 6)', n === 3, out);
        check('injectToken: the token is the first child', out.indexOf('<form method="post" action="/cars/open"><input type="hidden" name="_csrf" value="' + tok + '"><button>') >= 0 &&
            out.indexOf("enctype=\"multipart/form-data\"><input type=\"hidden\" name=\"_csrf\"") >= 0);
        check('injectToken: a non-token changes nothing', L.injectToken(html, 'x"><script>') === html && L.injectToken(html, undefined) === html);

        check('suppliedToken: header first, then the form', L.suppliedToken({ 'x-csrf-token': 'h' }, new URLSearchParams('_csrf=f')) === 'h' &&
            L.suppliedToken({}, new URLSearchParams('_csrf=f')) === 'f' && L.suppliedToken({}, null) === '');

        const tpl = '<input name="_csrf" value="__CC_CSRF__"><input name="next" value="__CC_NEXT__"><input name="user" value="__CC_USER__"><p class="m" __CC_MSG_HIDDEN__>__CC_MSG__</p>';
        const f1 = L.fillTemplate(tpl, { csrf: tok, next: '/x?a=1&b="2"', user: '$&<b>\'', msg: 'wrong' });
        check('fillTemplate: values escaped, "$&" taken literally', f1.indexOf('value="' + tok + '"') >= 0 && f1.indexOf('/x?a=1&amp;b=&quot;2&quot;') >= 0 &&
            f1.indexOf('$&amp;&lt;b&gt;&#39;') >= 0 && f1.indexOf('Неверный логин или пароль.') >= 0 && f1.indexOf(' >') > 0 && f1.indexOf('hidden') < 0 && f1.indexOf('__CC_') < 0, f1);
        const f2 = L.fillTemplate(tpl, { csrf: tok, next: '/', msg: '' });
        check('fillTemplate: no message -> hidden', f2.indexOf('hidden>') >= 0);
        check('msgText: blocked carries the minutes', L.msgText({ msg: 'blocked', minutes: 14 }).indexOf('14 мин') >= 0 && L.msgText({ msg: 'nope' }) === '');

        const fh = L.formHtml({ csrf: tok, next: '/t/"x"', user: '<u>', msg: 'stale' });
        check('formHtml: escaped, autocomplete, one POST form to /login with _csrf and next',
            fh.indexOf('&quot;x&quot;') >= 0 && fh.indexOf('&lt;u&gt;') >= 0 && fh.indexOf('autocomplete="username"') >= 0 && fh.indexOf('autocomplete="current-password"') >= 0 &&
            fh.indexOf('type="password"') >= 0 && (fh.match(/<form /g) || []).length === 1 && fh.indexOf('action="/login"') >= 0 && fh.indexOf('name="_csrf" value="' + tok + '"') >= 0 &&
            fh.indexOf('Страница устарела') >= 0 && fh.indexOf('<script') < 0);

        const bh = L.bounceHtml('/t/car-1/trip-1?a=1&b=2');
        check('bounceHtml: meta refresh to the same path, escaped, no script', bh.indexOf('content="0;url=/t/car-1/trip-1?a=1&amp;b=2"') >= 0 && bh.indexOf('<script') < 0);
        check('bounceHtml: an unsafe target becomes /', L.bounceHtml('//evil.example').indexOf('url=/"') >= 0);

        // LoginLimiter alone
        let T = 0;
        const lim = new L.LoginLimiter(Object.assign({}, L.LOGIN), () => T);
        for (let i = 0; i < 9; i++) lim.fail('198.51.100.1', 'owner', 'w' + i);
        check('limiter: 9 different wrong ones, not blocked', lim.blocked('198.51.100.1') === 0);
        check('limiter: the 10th starts a 15 min block', lim.fail('198.51.100.1', 'owner', 'w9') === true && lim.blocked('198.51.100.1') === 900);
        check('limiter: IPv4-mapped is the same address', lim.blocked('::ffff:198.51.100.1') === 900);
        T += 15 * 60000;
        check('limiter: free after 15 min', lim.blocked('198.51.100.1') === 0);
        for (let i = 0; i < 20; i++) lim.fail('198.51.100.2', 'owner', 'same');
        check('limiter: the same wrong one 20 times never blocks', lim.blocked('198.51.100.2') === 0);
        for (let i = 0; i < 9; i++) lim.fail('198.51.100.3', 'owner', 'x' + i);
        T += 15 * 60000 + 1;
        check('limiter: wrong ones older than 15 min do not count', lim.fail('198.51.100.3', 'owner', 'x9') === false);
        for (let i = 0; i < 10; i++) lim.fail('198.51.100.4', 'owner', 'y' + i);
        lim.unlock();
        check('limiter: unlock clears blocks', lim.blocked('198.51.100.4') === 0);
        let took = 0;
        for (let i = 0; i < 12; i++) if (lim.take('198.51.100.5') === 0) took++;
        check('limiter: 10 attempts a minute, then a wait', took === 10 && lim.take('198.51.100.5') >= 1);
        T += 6000;
        check('limiter: one more after 6 s', lim.take('198.51.100.5') === 0 && lim.take('198.51.100.5') > 0);
        lim.addKnownWrong('owner', 'k1');
        check('limiter: known-wrong remembered', lim.knownWrong('owner', 'k1') && !lim.knownWrong('owner', 'k2'));
        T += 15 * 60000 + 1;
        check('limiter: known-wrong forgotten after 15 min', !lim.knownWrong('owner', 'k1'));
        for (let i = 0; i < 300; i++) lim.addKnownWrong('owner', 'n' + i);
        check('limiter: at most 256 known-wrong kept, oldest go', lim.known.size === 256 && !lim.knownWrong('owner', 'n0') && lim.knownWrong('owner', 'n299'));
        check('limiter: no plaintext kept', JSON.stringify(Array.from(lim.known.keys())).indexOf('n299') < 0);

        // the /48 bucket and the clean mark (review L1-R3)
        check('wideBucket: an IPv6 address\'s /48, none for IPv4', L.wideBucket('2001:db8:aa:5::1') === '2001:db8:aa::/48' && L.wideBucket('2001:DB8:AA:6:1:2:3:4') === '2001:db8:aa::/48' &&
            L.wideBucket('192.0.2.1') === null && L.wideBucket('::ffff:192.0.2.1') === null);
        const lw = new L.LoginLimiter(Object.assign({}, L.LOGIN), () => T);
        check('clean: addresses never seen', lw.clean('2001:db8:aa:1::1') && lw.clean('192.0.2.5'));
        lw.fail('2001:db8:aa:1::1', 'owner', 'c1');
        check('clean: a wrong login marks its /64 and its /48, not another /48', !lw.clean('2001:db8:aa:1::2') && !lw.clean('2001:db8:aa:2::1') && lw.clean('2001:db8:ab:1::1'));
        lw.fail('192.0.2.5', 'owner', 'c2');
        check('clean: IPv4 marks only that address (no /24)', !lw.clean('192.0.2.5') && lw.clean('192.0.2.6'));
        lw.ok('192.0.2.5');
        check('clean: a good login clears its own address', lw.clean('192.0.2.5'));
        T += 15 * 60000 + 1;
        check('clean: again after 15 min', lw.clean('2001:db8:aa:2::1') && lw.clean('2001:db8:aa:1::1'));
        lw.fail('2001:db8:aa:1::1', 'owner', 'c3');
        lw.unlock();
        check('clean: unlock clears the marks of the address and of its /48', lw.clean('2001:db8:aa:1::1') && lw.clean('2001:db8:aa:2::1'));
        let wt = 0;
        for (let i = 1; i <= 25; i++) if (lw.take('2001:db8:cc:' + i.toString(16) + '::1') === 0) wt++;
        check('take: 20 a minute per /48 across its /64s, then a wait of 3 s; another /48 is free', wt === 20 && lw.take('2001:db8:cc:99::1') === 3 && lw.take('2001:db8:cd:1::1') === 0, wt);
        let v4 = 0;
        for (let i = 1; i <= 25; i++) if (lw.take('192.0.2.' + (100 + i)) === 0) v4++;
        check('take: no wider bucket for IPv4', v4 === 25);
        check('group: the /48 for IPv6, the address for IPv4', lw.group('2001:db8:aa:7::9') === '2001:db8:aa::/48' && lw.group('192.0.2.9') === '192.0.2.9');
    }

    async function queueChecks() {
        const q = new L.Queue(4);
        const gates = [];
        const jobs = [];
        let at = 0, peak = 0;
        for (let i = 0; i < 5; i++) {
            jobs.push(q.run(() => new Promise((res) => { at++; peak = Math.max(peak, at); gates.push(() => { at--; res(i); }); })));
        }
        const sixth = q.run(() => 6);
        check('queue: 1 running + 4 waiting, the 6th refused (null)', sixth === null && jobs.every((j) => j instanceof Promise));
        for (let i = 0; i < 5; i++) { await sleep(5); if (gates[i]) gates[i](); }
        const res = await Promise.all(jobs);
        check('queue: one at a time, in order', peak === 1 && res.join(',') === '0,1,2,3,4' && q.peak === 1);
        const e = await q.run(() => { throw new Error('x'); }).then(() => 'resolved', (er) => er.message);
        check('queue: a throw rejects that job only and the queue goes on', e === 'x' && (await q.run(() => 7)) === 7);

        // the last waiting place: only for a clean group with no job in the queue (review L1-R3)
        const q2 = new L.Queue(4);
        const g2 = [];
        const hold = () => new Promise((res) => g2.push(res));
        const a = [q2.run(hold, { group: 'A', clean: false }), q2.run(hold, { group: 'A', clean: false }), q2.run(hold, { group: 'B', clean: false }), q2.run(hold, { group: 'C', clean: false })];
        check('queue: groups that are not clean get 1 running + 3 waiting', a.every((x) => x instanceof Promise) && q2.run(hold, { group: 'D', clean: false }) === null);
        check('queue: a clean group with a job already in does not get the last place', q2.run(hold, { group: 'A', clean: true }) === null);
        a.push(q2.run(hold, { group: 'E', clean: true }));
        check('queue: a clean group without a job gets the last place, then it is full', a[4] instanceof Promise && q2.run(hold, { group: 'F', clean: true }) === null && q2.groups.get('A') === 2);
        for (let i = 0; i < 5; i++) { await sleep(2); if (g2[i]) g2[i](i); }
        await Promise.all(a);
        await sleep(1);
        check('queue: groups forgotten when their jobs are done', q2.groups.size === 0 && q2.running === 0 && q2.q.length === 0, Array.from(q2.groups));
    }

    /* ================================================================ login.js: the queue's last place, the /48 bucket ================================================================ */

    async function reservedSlotChecks() {
        const dir = await newDir();
        const auth = await mkAuth(dir, { RECV_UI_USER: 'owner', RECV_UI_PASS: PASS }, null);
        const pre = (await auth.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        SECRETS.add(pre);
        NOW += 60000;
        const realVerify = auth.owner.verify.bind(auth.owner);
        const gates = [];
        const gate = () => { auth.owner.verify = (u, p) => new Promise((res) => gates.push(() => res(realVerify(u, p)))); };
        /** turns of the event loop until pred() (a post answered or queued), at most 200 */
        const settle = async (pred) => { for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setImmediate(r)); };
        const q = auth.queue;
        const inQ = () => q.q.length + q.running;
        /** a post not awaited: { st } is filled in when it answers, p is its promise */
        const send = (ip, pass) => { const o = { st: null }; o.p = post(auth, pre, { ip, pass }).then((r) => { o.st = r.status; o.r = r; return r; }); return o; };
        /** send, then wait until it answered or sits in the queue */
        const sendSettled = async (ip, pass) => { const n0 = inQ(); const o = send(ip, pass); await settle(() => o.st !== null || inQ() > n0); return o; };
        const drain = async () => {
            for (let k = 0; k < 400 && (gates.length || auth.queue.running || auth.queue.q.length); k++) { const g = gates.shift(); if (g) g(); await sleep(1); }
            auth.owner.verify = realVerify;
        };
        /** posts from ips one by one, each let to reach the queue or answer; -> { res: [{ st }], ps: [promises] } */
        const fill = async (ips, tag) => {
            const res = [];
            for (const ip of ips) res.push(await sendSettled(ip, 'Slot-Wrong-' + tag + '-' + ip));
            return { res, ps: res.map((o) => o.p) };
        };

        // A: a stranger keeps the queue full from fresh /64s of one /48 that already has a wrong login (the review's probe)
        check('slot A: a first wrong login from the stranger\'s /48', (await post(auth, pre, { ip: '2001:db8:aa:1::1', pass: 'Slot-Wrong-A0' })).status === 401);
        gate();
        const A = await fill(['2001:db8:aa:2::1', '2001:db8:aa:3::1', '2001:db8:aa:4::1', '2001:db8:aa:5::1', '2001:db8:aa:6::1'], 'A');
        check('slot A: the stranger gets 1 running + 3 waiting, the 5th 503', q.running === 1 && q.q.length === 3 && A.res[4].st === 503, [q.running, q.q.length, A.res.map((x) => x.st)]);
        const ownerA = await sendSettled('198.51.100.7', PASS);
        check('slot A: the owner (an address without a wrong login) gets the last place', ownerA.st === null && q.q.length === 4, [ownerA.st, q.q.length]);
        const fullA = await sendSettled('2001:db8:bb:1::1', 'Slot-Wrong-A9');
        check('slot A: then it is full, also for another clean group', fullA.st === 503 && fullA.r.headers['retry-after'] === '2', fullA.st);
        await drain();
        const oa = await ownerA.p;
        await Promise.all(A.ps.concat([fullA.p]));
        check('slot A: the owner logs in, the stranger\'s four are 401', oa.status === 303 && A.res.slice(0, 4).every((x) => x.st === 401), [oa.status, A.res.map((x) => x.st)]);

        // B: a burst from a fresh /48 (no wrong login yet): only one of its jobs may be clean, so the last place stays free
        gate();
        const B = await fill(['2001:db8:c0:1::1', '2001:db8:c0:2::1', '2001:db8:c0:3::1', '2001:db8:c0:4::1', '2001:db8:c0:5::1'], 'B');
        check('slot B: a fresh /48\'s burst gets 1 running + 3 waiting, its 5th 503', q.running === 1 && q.q.length === 3 && B.res[4].st === 503, [q.running, q.q.length, B.res.map((x) => x.st)]);
        const ownerB = await sendSettled('198.51.100.7', PASS);
        check('slot B: the owner gets the last place', ownerB.st === null && q.q.length === 4, [ownerB.st, q.q.length]);
        await drain();
        check('slot B: the owner logs in', (await ownerB.p).status === 303);
        await Promise.all(B.ps);

        // C: the queue full of addresses with a wrong login; a fresh /64 of the marked /48 is not clean either
        const v4 = ['192.0.2.201', '192.0.2.202', '192.0.2.203', '192.0.2.204'];
        for (const ip of v4) await post(auth, pre, { ip, pass: 'Slot-Wrong-C0-' + ip });
        gate();
        const C = await fill(v4, 'C');
        const cs = await sendSettled('2001:db8:aa:50::1', 'Slot-Wrong-C9');
        check('slot C: a fresh /64 of a /48 with a wrong login does not get the last place', q.running === 1 && q.q.length === 3 && cs.st === 503 &&
            C.res.every((x) => x.st === null), [q.running, q.q.length, cs.st, C.res.map((x) => x.st)]);
        const ownerC = await sendSettled('198.51.100.7', PASS);
        check('slot C: the owner gets it', ownerC.st === null && q.q.length === 4, [ownerC.st, q.q.length]);
        await drain();
        check('slot C: the owner logs in', (await ownerC.p).status === 303);
        await Promise.all(C.ps.concat([cs.p]));

        // the /48 bucket through the flow: the 21st POST of a minute from one /48 is refused before any scrypt
        const sc = scryptCalls;
        const st = [];
        for (let i = 1; i <= 21; i++) st.push(await post(auth, pre, { ip: '2001:db8:dd:' + i.toString(16) + '::1', pass: 'Wide-Wrong-' + i }));
        check('wide: 20 POSTs a minute from one /48, the 21st 429 too_fast with Retry-After 3, no scrypt for it',
            st.slice(0, 20).every((x) => x.status === 401) && st[20].status === 429 && st[20].view.msg === 'too_fast' && st[20].headers['retry-after'] === '3' && scryptCalls === sc + 20,
            [st.map((x) => x.status), scryptCalls - sc]);
    }

    /* ================================================================ login.js: the flows ================================================================ */

    async function flowChecks() {
        const notes = [];
        const dir = await newDir();
        const env = { RECV_UI_USER: 'owner', RECV_UI_PASS: PASS };
        let auth = await mkAuth(dir, env, null, (e) => notes.push(e));
        const nm = auth.names;
        check('open: state ok after the migration', auth.owner.state === 'ok');

        // GET /login
        let g = await auth.getLogin({ cookie: '', query: new URLSearchParams('next=%2Ft%2Fcar-1%2Ftrip-1&m=out') });
        const preC = cookieOf(g.cookies, nm.pre);
        check('GET /login: 200, the form, noindex', g.status === 200 && g.page === 'login' && g.headers['x-robots-tag'] === 'noindex');
        check('GET /login: the pre cookie is HttpOnly, Secure, Strict, Path=/, 1 h, and equals the form token',
            preC && /; Path=\/; Max-Age=3600; HttpOnly; Secure; SameSite=Strict$/.test(preC) && cookieVal(g.cookies, nm.pre) === g.view.csrf && S.TOKEN_RE.test(g.view.csrf), preC);
        check('GET /login: next kept, m=out shown', g.view.next === '/t/car-1/trip-1' && g.view.msg === 'out');
        g = await auth.getLogin({ cookie: '', query: new URLSearchParams('m=<script>&next=//evil.example') });
        check('GET /login: an unknown m is never echoed, an unsafe next is /', g.view.msg === '' && g.view.next === '/');
        const g2 = await auth.getLogin({ cookie: nm.pre + '=' + g.view.csrf, query: new URLSearchParams('') });
        check('GET /login: an existing pre token is kept (two tabs)', g2.view.csrf === g.view.csrf);
        const g3 = await auth.getLogin({ cookie: nm.pre + '=short', query: new URLSearchParams('') });
        check('GET /login: a malformed pre cookie is replaced', g3.view.csrf !== 'short' && S.TOKEN_RE.test(g3.view.csrf));

        // POST /login: right
        const sc0 = scryptCalls;
        let { r, sid } = await login(auth, { pass: PASS, next: '/t/car-1/trip-1' });
        const sidC = cookieOf(r.cookies, nm.sid);
        check('POST /login right: 303 to next', r.status === 303 && r.location === '/t/car-1/trip-1', r);
        check('POST /login right: sid of 43, Max-Age 2592000, HttpOnly, Secure, Strict, Path=/', sid && sid.length === 43 && /; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/.test(sidC), sidC);
        check('POST /login right: the pre cookie cleared', /Max-Age=0/.test(cookieOf(r.cookies, nm.pre) || ''));
        check('POST /login right: one scrypt', scryptCalls === sc0 + 1);
        check('notify: a new login with a device label, never an IP', notes.length === 1 && notes[0].kind === 'login' && notes[0].device === 'iPhone · Safari' &&
            JSON.stringify(notes[0]).indexOf('192.0.2') < 0 && !('ip' in notes[0]), notes);
        let s = await auth.session(nm.sid + '=' + sid);
        rememberSession(s);
        check('session: the new sid opens', s.ok && s.cookies.length === 0 && S.TOKEN_RE.test(s.csrf));
        const sidFirst = sid;
        ({ r, sid } = await login(auth, { pass: PASS, cookie: nm.sid + '=' + sidFirst }));
        check('login again: always a new sid (no fixation), the old one ended', sid && sid !== sidFirst && (await auth.session(nm.sid + '=' + sidFirst)).state === 'unknown');
        g = await auth.getLogin({ cookie: nm.sid + '=' + sid, query: new URLSearchParams('next=%2Fcams') });
        check('GET /login with a live session: 303 to next', g.status === 303 && g.location === '/cams');
        ({ r } = await login(auth, { pass: PASS, next: '//evil.example' }));
        check('POST /login: an unsafe next lands on /', r.status === 303 && r.location === '/');

        // wrong
        let w = await login(auth, { pass: OTHER, ip: '192.0.2.20' });
        const wu = await login(auth, { pass: PASS, user: 'admin', ip: '192.0.2.21' });
        check('POST /login wrong password: 401, «Неверный логин или пароль», no sid', w.r.status === 401 && w.r.view.msg === 'wrong' && cookieVal(w.r.cookies, nm.sid) === null);
        check('POST /login wrong user: the same answer', wu.r.status === 401 && wu.r.view.msg === 'wrong' && cookieVal(wu.r.cookies, nm.sid) === null && wu.r.view.user === 'admin');
        check('POST /login wrong: the form comes back with the same pre token', w.r.view.csrf === w.pre && cookieVal(w.r.cookies, nm.pre) === w.pre);

        // refusals before any credential
        const sc1 = scryptCalls;
        w = await login(auth, { pass: PASS, csrf: S.token(), ip: '192.0.2.30' });
        check('POST /login bad _csrf: 403 stale, a fresh token, no scrypt, not counted', w.r.status === 403 && w.r.view.msg === 'stale' && w.r.view.csrf !== w.pre &&
            scryptCalls === sc1 && auth.limiter.blocked('192.0.2.30') === 0 && !auth.limiter.addr.has('192.0.2.30'));
        w = await auth.postLogin({ ip: '192.0.2.30', cookie: '', sameOrigin: true, contentType: FORM_CT, body: body({ user: 'owner', pass: PASS, _csrf: '' }) });
        check('POST /login without the pre cookie: 403 stale', w.status === 403 && w.view.msg === 'stale');
        w = await login(auth, { pass: PASS, sameOrigin: false });
        check('POST /login foreign origin: 403', w.r.status === 403 && w.r.msg === 'foreign' && !cookieVal(w.r.cookies, nm.sid));
        w = await login(auth, { pass: PASS, over: true });
        check('POST /login over 4096 bytes: 413 and close', w.r.status === 413 && w.r.close === true);
        w = await login(auth, { pass: PASS, ct: 'text/plain' });
        check('POST /login not form-encoded: 415', w.r.status === 415);
        w = await login(auth, { pass: PASS, ct: 'application/x-www-form-urlencoded; charset=UTF-8' });
        check('POST /login form-encoded with a charset: fine', w.r.status === 303);
        const preAsSid = (await auth.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        check('a pre token used as a sid: no session (no fixation)', (await auth.session(nm.sid + '=' + preAsSid)).state === 'unknown');

        // the limiter through the flow
        const ipA = '198.51.100.7';
        let pre = (await auth.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        let started = 0;
        for (let i = 0; i < 10; i++) {
            NOW += 7000;
            const x = await post(auth, pre, { ip: ipA, pass: 'Wrong-Pass-' + i });
            if (x.status === 401) started++;
        }
        check('lockout: 10 different wrong passwords answered 401', started === 10);
        NOW += 7000;
        const blk = await post(auth, pre, { ip: ipA, pass: PASS });
        const ra = Number(blk.headers['retry-after']);
        check('lockout: then 429 even with the right password, Retry-After 890..900', blk.status === 429 && ra >= 890 && ra <= 900 && blk.view.msg === 'blocked' && !cookieVal(blk.cookies, nm.sid), [blk.status, ra]);
        check('lockout: blocked logged with kind login', LINES.some((l) => { const o = JSON.parse(l); return o.ev === 'blocked' && o.kind === 'login' && o.ip === ipA; }));
        const other = await post(auth, pre, { ip: '198.51.100.8', pass: PASS });
        check('lockout: another address logs in', other.status === 303);
        // IPv6 /64
        for (let i = 1; i <= 10; i++) { NOW += 7000; await post(auth, pre, { ip: '2001:db8:1:2::' + i.toString(16), pass: 'V6-Wrong-' + i }); }
        NOW += 7000;
        check('lockout: one IPv6 /64 is one address', (await post(auth, pre, { ip: '2001:db8:1:2::ffff', pass: PASS })).status === 429 &&
            (await post(auth, pre, { ip: '2001:db8:1:3::1', pass: PASS })).status === 303);
        NOW += 15 * 60000;
        check('lockout: free again after 15 min', (await post(auth, pre, { ip: ipA, pass: PASS })).status === 303);

        // known-wrong: 40 times the same wrong one -> one scrypt, never blocked
        const ipB = '198.51.100.9';
        const sc2 = scryptCalls;
        let all401 = true;
        for (let i = 0; i < 40; i++) { NOW += 7000; const x = await post(auth, pre, { ip: ipB, pass: 'Same-Wrong-Pass' }); if (x.status !== 401) all401 = false; }
        check('known-wrong: the same wrong password 40 times -> 401 each, one scrypt, no block', all401 && scryptCalls === sc2 + 1 && auth.limiter.blocked(ipB) === 0, [scryptCalls - sc2]);

        // attempt rate: 11 in a minute -> 429 before scrypt
        const ipC = '198.51.100.10';
        const sc3 = scryptCalls;
        const st = [];
        for (let i = 0; i < 11; i++) st.push((await post(auth, pre, { ip: ipC, pass: 'Rate-Wrong-Pass' })).status);
        const last = st[10];
        check('rate: the 11th POST in a minute is 429 too_fast, no extra scrypt', st.slice(0, 10).every((x) => x === 401) && last === 429 && scryptCalls === sc3 + 1, [st, scryptCalls - sc3]);

        // implausible input fails without scrypt
        const sc4 = scryptCalls;
        NOW += 60000;
        const longp = await post(auth, pre, { ip: '198.51.100.11', pass: 'x'.repeat(300) });
        const emptyp = await post(auth, pre, { ip: '198.51.100.11', pass: '' });
        check('a 300-character or empty password: 401, no scrypt', longp.status === 401 && emptyp.status === 401 && scryptCalls === sc4);

        // the queue through the flow: 6 at once -> 1 hashing, the 6th 503
        const realVerify = auth.owner.verify.bind(auth.owner);
        let running = 0, peak = 0;
        auth.owner.verify = async (u, p) => { running++; peak = Math.max(peak, running); await sleep(60); try { return await realVerify(u, p); } finally { running--; } };
        NOW += 60000;
        const par = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => post(auth, pre, { ip: '198.51.100.' + (20 + i), pass: 'Parallel-Wrong-' + i })));
        auth.owner.verify = realVerify;
        const codes = par.map((x) => x.status).sort();
        const busy = par.find((x) => x.status === 503);
        check('queue: 6 parallel logins -> at most 1 hashing, five 401, one 503 Retry-After 2', peak === 1 && codes.join(',') === '401,401,401,401,401,503' && busy && busy.headers['retry-after'] === '2' && busy.view.msg === 'busy', codes);

        // session rotation and expiry through auth.session / unauth
        ({ sid } = await login(auth, { pass: PASS, ip: '198.51.100.40' }));
        NOW += DAY + 1;
        s = await auth.session(nm.sid + '=' + sid);
        rememberSession(s);
        const rot = cookieVal(s.cookies, nm.sid);
        check('session: rotation cookie handed out after 24 h', s.ok && rot && rot !== sid);
        NOW += 30 * DAY + 1;
        s = await auth.session(nm.sid + '=' + rot);
        check('session: expired after 30 idle days, the cookie cleared', !s.ok && s.state === 'expired' && /Max-Age=0/.test(s.cookies[0]));
        let u = auth.unauth({ method: 'GET', path: '/t/car-1/trip-1', search: '?x=1', headers: {}, state: s.state });
        check('unauth after expiry: 303 /login?m=expired&next=', u.status === 303 && u.location === '/login?m=expired&next=' + encodeURIComponent('/t/car-1/trip-1?x=1') && /Max-Age=0/.test(u.cookies[0]), u);

        // unauth table
        u = auth.unauth({ method: 'GET', path: '/', search: '', headers: {}, state: 'none' });
        check('unauth: / -> 303 /login?next=%2F, no cookie', u.status === 303 && u.location === '/login?next=%2F' && u.cookies.length === 0);
        u = auth.unauth({ method: 'GET', path: '/t/car-1/trip-1.csv', search: '?excel=1', headers: {}, state: 'none' });
        check('unauth: a download -> 303 with no data', u.status === 303 && !u.html && !u.json && u.location.indexOf('/login?next=') === 0);
        u = auth.unauth({ method: 'GET', path: '/ui/api/trips', search: '', headers: {}, state: 'none' });
        check('unauth: /ui/api/* -> 401 JSON {error: login}, never 303', u.status === 401 && u.json && u.json.error === 'login' && !u.location);
        u = auth.unauth({ method: 'GET', path: '/t/car-1/trip-1', search: '', headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }, state: 'none' });
        check('unauth: a cross-site navigation without a cookie -> 200 bounce to the same path', u.status === 200 && u.page === 'bounce' && u.html.indexOf('url=/t/car-1/trip-1"') >= 0);
        u = auth.unauth({ method: 'GET', path: '/t/car-1/trip-1', search: '', headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }, state: 'none' });
        check('unauth: same-origin -> 303 /login (no loop)', u.status === 303);
        u = auth.unauth({ method: 'GET', path: '/x', search: '', headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }, state: 'none' });
        check('unauth: a cross-site sub-request is not bounced', u.status === 303);
        u = auth.unauth({ method: 'POST', path: '/racebox/upload', headers: {}, state: 'none', upload: true, back: '/racebox' });
        check('unauth: an upload -> 401 with close, never read', u.status === 401 && u.close === true && !u.drain);
        u = auth.unauth({ method: 'POST', path: '/cars/open', headers: {}, state: 'changed', back: '/cars' });
        check('unauth: an action -> 401 «gone», drained, link to login with next', u.status === 401 && u.drain === true && u.page === 'gone' && u.link === '/login?next=%2Fcars' && /Max-Age=0/.test(u.cookies[0]));
        u = auth.unauth({ method: 'GET', path: '/', search: '', headers: {}, state: 'changed' });
        check('unauth: a gen change -> m=changed', u.location === '/login?m=changed&next=%2F');

        // CSRF of the POSTs
        ({ sid } = await login(auth, { pass: PASS, ip: '198.51.100.41' }));
        const { sid: sidB } = await login(auth, { pass: PASS, ip: '198.51.100.42' });
        s = await auth.session(nm.sid + '=' + sid);
        const sB = await auth.session(nm.sid + '=' + sidB);
        rememberSession(s); rememberSession(sB);
        tse = [];
        check('csrfOk: the header', auth.csrfOk(s, { 'x-csrf-token': s.csrf }, null));
        check('csrfOk: compared with timingSafeEqual', tse.length >= 1);
        check('csrfOk: the form field', auth.csrfOk(s, {}, new URLSearchParams('_csrf=' + s.csrf)));
        check('csrfOk: missing, wrong, another session\'s token -> no', !auth.csrfOk(s, {}, null) && !auth.csrfOk(s, { 'x-csrf-token': S.token() }, null) && !auth.csrfOk(s, { 'x-csrf-token': sB.csrf }, null));
        check('csrfOk: no session -> no', !auth.csrfOk({ ok: false }, { 'x-csrf-token': s.csrf }, null) && !auth.csrfOk(null, {}, null));

        // logout
        let lo = await auth.postLogout({ method: 'GET', cookie: nm.sid + '=' + sid, sameOrigin: true, headers: {} });
        check('logout: GET -> 405', lo.status === 405 && lo.headers.allow === 'POST');
        lo = await auth.postLogout({ method: 'POST', cookie: nm.sid + '=' + sid, sameOrigin: false, headers: { 'x-csrf-token': s.csrf } });
        check('logout: foreign origin -> 403', lo.status === 403);
        lo = await auth.postLogout({ method: 'POST', cookie: nm.sid + '=' + sid, sameOrigin: true, headers: {}, form: new URLSearchParams('') });
        check('logout: without the token -> 403, the session lives', lo.status === 403 && (await auth.session(nm.sid + '=' + sid)).ok);
        lo = await auth.postLogout({ method: 'POST', cookie: nm.sid + '=' + sid, sameOrigin: true, headers: {}, form: new URLSearchParams('_csrf=' + s.csrf) });
        check('logout: 303 /login?m=out, sid Max-Age=0, Clear-Site-Data', lo.status === 303 && lo.location === '/login?m=out' && /^__Host-cc_sid=; Path=\/; Max-Age=0;/.test(lo.cookies[0]) && lo.headers['clear-site-data'] === '"cache"');
        check('logout: the old cookie then has no session', (await auth.session(nm.sid + '=' + sid)).state === 'unknown');
        check('logout: the other session is untouched', (await auth.session(nm.sid + '=' + sidB)).ok);
        lo = await auth.postLogout({ method: 'POST', cookie: '', sameOrigin: true, headers: {} });
        check('logout without a session: 303 /login', lo.status === 303 && lo.location === '/login');

        // persistence through a restart of the whole thing
        auth = await mkAuth(dir, env, null, (e) => notes.push(e));
        check('restart: the session survives', (await auth.session(nm.sid + '=' + sidB)).ok);

        // the CLI changes the password: sessions end within 2 s, old fails, new works, the known-wrong cache forgets
        const ipD = '198.51.100.50';
        pre = (await auth.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        NOW += 60000;
        check('before: NEWPASS is a known-wrong one', (await post(auth, pre, { ip: ipD, pass: NEWPASS })).status === 401 && auth.limiter.knownWrong('owner', NEWPASS));
        const io = cliIo({ stdin: stdinLine(NEWPASS + '\n'), env: { RECV_DATA: dir } });
        const code = await cli(['--stdin'], io);
        check('CLI --stdin: exit 0', code === 0, io.err.text);
        NOW += 2001;
        s = await auth.session(nm.sid + '=' + sidB);
        check('after a CLI password change: the live session is changed', !s.ok && s.state === 'changed');
        check('after a CLI password change: the known-wrong cache is forgotten', !auth.limiter.knownWrong('owner', NEWPASS));
        NOW += 60000;
        check('after a CLI password change: the new password logs in, the old does not', (await post(auth, pre, { ip: ipD, pass: NEWPASS })).status === 303 &&
            (await post(auth, pre, { ip: '198.51.100.51', pass: PASS })).status === 401);

        // --unlock clears a block within 2 s
        const ipE = '198.51.100.60';
        for (let i = 0; i < 10; i++) { NOW += 7000; await post(auth, pre, { ip: ipE, pass: 'Unlock-Wrong-' + i }); }
        NOW += 7000;
        check('blocked before --unlock', (await post(auth, pre, { ip: ipE, pass: NEWPASS })).status === 429);
        const io2 = cliIo({ env: { RECV_DATA: dir } });
        check('CLI --unlock: exit 0', (await cli(['--unlock'], io2)) === 0);
        NOW += 2001;
        const un = await post(auth, pre, { ip: ipE, pass: NEWPASS });
        check('after --unlock: the right password logs in from that address', un.status === 303 && count('login_unlocked') >= 1);

        // --logout-all: sessions end, the password stays
        const { sid: sidL } = await login(auth, { pass: NEWPASS, ip: '198.51.100.61' });
        check('CLI --logout-all: exit 0', (await cli(['--logout-all'], cliIo({ env: { RECV_DATA: dir } }))) === 0);
        NOW += 2001;
        check('after --logout-all: the session is changed, the password still works', (await auth.session(nm.sid + '=' + sidL)).state === 'changed' &&
            (await login(auth, { pass: NEWPASS, ip: '198.51.100.62' })).r.status === 303);

        // storm
        const sdir = await newDir();
        const snotes = [];
        const sa = await mkAuth(sdir, env, { login: { stormPerHour: 5 } }, (e) => snotes.push(e));
        const spre = (await sa.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        const st0 = count('login_storm');
        for (let i = 0; i < 8; i++) { NOW += 1000; await post(sa, spre, { ip: '198.51.100.' + (100 + i), pass: 'Storm-Wrong-' + i }); }
        check('storm: more than stormPerHour failures in an hour -> login_storm once, notified without an IP', count('login_storm') === st0 + 1 &&
            snotes.length === 1 && snotes[0].kind === 'storm' && snotes[0].n === 6 && JSON.stringify(snotes).indexOf('198.51') < 0, snotes);
        check('storm: no global lock (a new address still logs in)', (await post(sa, spre, { ip: '198.51.100.200', pass: PASS })).status === 303);

        // nothing set / a bad file
        const ndir = await newDir();
        const na = await mkAuth(ndir, {}, null);
        const sc5 = scryptCalls;
        const nr = await login(na, { pass: PASS });
        check('no password set: login page says so, every login 401 without scrypt', nr.r.status === 401 && nr.r.view.msg === 'not_set' && scryptCalls === sc5);
        const ng = await na.getLogin({ cookie: '', query: new URLSearchParams('m=out') });
        check('no password set: GET /login shows not_set', ng.view.msg === 'not_set');
        const bdir = await newDir();
        await fsp.mkdir(path.join(bdir, 'auth'), { recursive: true });
        await fsp.writeFile(path.join(bdir, 'auth', 'owner.json'), 'garbage', { mode: 0o600 });
        const ba = await mkAuth(bdir, env, null);
        const br = await login(ba, { pass: PASS });
        check('bad owner.json: every login 401 bad_file', br.r.status === 401 && br.r.view.msg === 'bad_file');

        // rehash through a login
        const rdir = await newDir();
        await mkAuth(rdir, env, null);                                  // owner.json at N=1024
        const ra2 = await mkAuth(rdir, {}, { scrypt: { N: 1024, r: 8, p: 2 } });
        const g0 = ra2.owner.gen();
        const rr = await login(ra2, { pass: PASS });
        await sleep(50);
        const jr = JSON.parse(await fsp.readFile(path.join(rdir, 'auth', 'owner.json'), 'utf8'));
        SECRETS.add(jr.hash); SECRETS.add(jr.salt);
        check('rehash after a good login: p=2, same gen', rr.r.status === 303 && jr.p === 2 && jr.gen === g0 && jr.by === 'rehash');
        NOW += 2001;
        check('rehash: the session minted before it stays valid', (await ra2.session(ra2.names.sid + '=' + rr.sid)).ok);

        // tick: prune and seen flush
        NOW += 31 * DAY;
        await auth.tick();
        check('tick: expired sessions pruned', auth.sessions.recs.size === 0);

        // cookieInsecure names through the flow
        const idir = await newDir();
        const ia = await mkAuth(idir, env, { cookieInsecure: true });
        const ir = await login(ia, { pass: PASS });
        const isc = cookieOf(ir.r.cookies, 'cc_sid');
        check('cookieInsecure (tests only): cc_sid without Secure works end to end', isc && isc.indexOf('Secure') < 0 && (await ia.session('cc_sid=' + cookieVal(ir.r.cookies, 'cc_sid'))).ok);
    }

    /* ======================= owner.json changes while a login's scrypt runs (review L1-gen-race) ======================= */

    async function raceChecks() {
        const env = { RECV_UI_PASS: PASS };
        const ownerFile = (d) => path.join(d, 'auth', 'owner.json');
        // holds(): the file still has the password of a record; an unlock alone does not change that
        let dir = await newDir();
        const o = new P.Owner(cfgOf(dir), mkLog());
        await o.open(env);
        const v0 = await o.verify('owner', PASS);
        const w0 = await o.verify('owner', OTHER);
        check('race: verify answers with the record it checked (also a wrong one); holds() it', v0.ok && v0.rec === o.rec && !w0.ok && w0.rec === o.rec && o.holds(v0.rec) && !o.holds(null));
        NOW += 1000;
        await new P.Owner(cfgOf(dir), null).unlock();
        await o.refresh(true);
        check('race: after an unlock the file still holds that password', o.holds(v0.rec) && o.rec !== v0.rec && o.rec.unlock > v0.rec.unlock);
        await new P.Owner(cfgOf(dir), null).set('owner', NEWPASS);
        await o.refresh(true);
        check('race: after a new password it does not', !o.holds(v0.rec));
        const nv = new P.Owner(cfgOf(await newDir()), null);
        check('race: without a file nothing is held', (await nv.verify('owner', PASS)).rec === null && !nv.holds(v0.rec));

        // a rehash for a record the file no longer holds: refused, though the receiver already holds the new record
        // (it would put the old password back under the new gen)
        dir = await newDir();
        await new P.Owner(cfgOf(dir), null).open(env);
        const up = new P.Owner(cfgOf(dir, { scrypt: { N: 1024, r: 8, p: 2 } }), mkLog());
        await up.open({});
        const vu = await up.verify('owner', PASS);
        NOW += 1000;
        await new P.Owner(cfgOf(dir), null).set('owner', NEWPASS);
        await up.refresh(true);
        const snap = await fsp.readFile(ownerFile(dir), 'utf8');
        check('race: rehash of the verified record after the CLI changed the password: refused, the new password stays',
            vu.ok && vu.rehash && (await up.rehash(PASS, vu.rec)) === false && (await fsp.readFile(ownerFile(dir), 'utf8')) === snap &&
            (await up.verify('owner', NEWPASS)).ok && !(await up.verify('owner', PASS)).ok);

        // through postLogin: a hook runs inside owner.verify after it took its record, before scrypt ends; the CLI sets a
        // password (another process: its own Owner) and another request's session() picks the change up
        dir = await newDir();
        const auth = await mkAuth(dir, env, null);
        const nm = auth.names;
        const real = auth.owner.verify;
        let during = [];
        auth.owner.verify = function (u, pw) {
            const pr = real.call(this, u, pw);
            const d = during.shift();
            return d ? d().then(() => pr) : pr;
        };
        const change = async (pw) => {
            SECRETS.add(pw);
            await new P.Owner(cfgOf(dir), null).set('owner', pw);
            NOW += 2001;
            await auth.session('');
        };
        const pre = (await auth.getLogin({ cookie: '', query: new URLSearchParams('') })).view.csrf;
        SECRETS.add(pre);
        const n0 = auth.sessions.recs.size;
        during = [() => change(NEWPASS)];
        let r = await post(auth, pre, { ip: '198.51.100.80', pass: PASS });
        check('race: the old password in flight while the CLI sets a new one: checked again against the new record, 401, no session',
            r.status === 401 && !cookieVal(r.cookies, nm.sid) && auth.sessions.recs.size === n0 && auth.owner.gen() > 0, r.status);
        NOW += 7000;
        during = [() => change(OTHER)];
        r = await post(auth, pre, { ip: '198.51.100.81', pass: OTHER });
        const sidB = cookieVal(r.cookies, nm.sid);
        if (sidB) SECRETS.add(sidB);
        const sB = sidB ? await auth.session(nm.sid + '=' + sidB) : null;
        check('race: the new password in flight against the old record: checked again, 303, a session under the new gen, never known-wrong',
            r.status === 303 && sB && sB.ok && sB.rec.gen === auth.owner.gen() && !auth.limiter.knownWrong('owner', OTHER), [r.status, sB && sB.state]);
        // the file changes after the check, while the old session is dropped: the new one carries the gen checked
        const THIRD = 'Race-Third-Pass-33';
        const realDrop = auth.sessions.drop;
        auth.sessions.drop = async function (sid) {
            const res = await realDrop.call(this, sid);
            await change(THIRD);
            return res;
        };
        NOW += 7000;
        r = await auth.postLogin({ ip: '198.51.100.82', cookie: nm.pre + '=' + pre + '; ' + nm.sid + '=' + sidB, sameOrigin: true, contentType: FORM_CT,
            body: body({ user: 'owner', pass: OTHER, _csrf: pre, next: '/' }), ua: UA_IPHONE });
        auth.sessions.drop = realDrop;
        const sidC = cookieVal(r.cookies, nm.sid);
        if (sidC) SECRETS.add(sidC);
        const sC = sidC ? await auth.session(nm.sid + '=' + sidC) : null;
        check('race: the file changes between the check and the new session: it carries the checked gen and ends at once (changed)',
            r.status === 303 && sC && !sC.ok && sC.state === 'changed', sC && sC.state);
        // changed during both checks: nothing decided
        const FOURTH = 'Race-Fourth-Pass-44', FIFTH = 'Race-Fifth-Pass-55';
        NOW += 7000;
        during = [() => change(FOURTH), () => change(FIFTH)];
        r = await post(auth, pre, { ip: '198.51.100.83', pass: FIFTH });
        check('race: the file changed during both checks: 503 busy, no session, nothing remembered as wrong',
            r.status === 503 && r.view.msg === 'busy' && !cookieVal(r.cookies, nm.sid) && !auth.limiter.knownWrong('owner', FIFTH), r.status);
        NOW += 7000;
        r = await post(auth, pre, { ip: '198.51.100.84', pass: FIFTH });
        check('race: ... then that password logs in', r.status === 303, r.status);
        // broken during the check: the page says so, not «wrong»
        NOW += 7000;
        during = [async () => { await fsp.writeFile(ownerFile(dir), 'garbage', { mode: 0o600 }); NOW += 2001; await auth.session(''); }];
        r = await post(auth, pre, { ip: '198.51.100.85', pass: FIFTH });
        check('race: the file broken during the check: 401 bad_file, no session, nothing remembered as wrong',
            r.status === 401 && r.view.msg === 'bad_file' && !cookieVal(r.cookies, nm.sid) && !auth.limiter.knownWrong('owner', FIFTH), [r.status, r.view && r.view.msg]);
        auth.owner.verify = real;

        // a login below the target, and the CLI sets a new password after the check, before the rehash: the rehash is of
        // the record checked, so it is refused (it would put the old password back under the new gen)
        const hdir = await newDir();
        await mkAuth(hdir, env, null);                                          // owner.json at p=1
        const ha = await mkAuth(hdir, {}, { scrypt: { N: 1024, r: 8, p: 2 } });
        const lo0 = await ha.getLogin({ cookie: '', query: new URLSearchParams('') });
        SECRETS.add(lo0.view.csrf);
        const first = await post(ha, lo0.view.csrf, { ip: '198.51.100.86', pass: PASS });
        const sidH = cookieVal(first.cookies, ha.names.sid);
        if (sidH) SECRETS.add(sidH);
        await sleep(50);                                                        // that login's own rehash
        const realDropH = ha.sessions.drop;
        ha.sessions.drop = async function (sid) {
            const res = await realDropH.call(this, sid);
            await new P.Owner(cfgOf(hdir), null).set('owner', NEWPASS);
            NOW += 2001;
            await ha.session('');
            return res;
        };
        // the file now at p=2 (rehashed): put it below the target again, so the next login wants a rehash too
        await new P.Owner(cfgOf(hdir), null).set('owner', PASS);
        NOW += 2001;
        await ha.session('');
        NOW += 7000;
        const hr = await ha.postLogin({ ip: '198.51.100.87', cookie: ha.names.pre + '=' + lo0.view.csrf + '; ' + ha.names.sid + '=' + sidH, sameOrigin: true, contentType: FORM_CT,
            body: body({ user: 'owner', pass: PASS, _csrf: lo0.view.csrf, next: '/' }), ua: UA_IPHONE });
        ha.sessions.drop = realDropH;
        await sleep(50);
        const hj = JSON.parse(await fsp.readFile(ownerFile(hdir), 'utf8'));
        SECRETS.add(hj.hash); SECRETS.add(hj.salt);
        const hv = new P.Owner(cfgOf(hdir), null);
        await hv.read();
        check('race: the CLI sets a password after a login\'s check, before its rehash: no rehash, the new password stays',
            first.status === 303 && hr.status === 303 && hj.by === 'cli' && (await hv.verify('owner', NEWPASS)).ok && !(await hv.verify('owner', PASS)).ok, [first.status, hr.status, hj.by]);

        await lockChecks(env, ownerFile);
    }

    /**
     * One writer of owner.json at a time (review SEC-1): the rehash checks the file and writes it under data/auth/lock,
     * and the CLI's set, logoutAll and unlock wait for it, so a CLI write that lands while a rehash is on its way to the
     * rename (a slow fsync) is never written over with the old password and the old gen.
     */
    async function lockChecks(env, ownerFile) {
        const lockOf = (d) => path.join(d, 'auth', 'lock');
        const UP = { scrypt: { N: 1024, r: 8, p: 2 } };
        check('lock: the production wait and staleness', P.LOCK.waitMs === 20000 && P.LOCK.staleMs === 15000 && P.lockOf({ lock: { waitMs: 50 } }).waitMs === 50 && P.lockOf({}).staleMs === 15000);

        // the review's probe: the receiver's rename held back 150 ms (a slow disk), the CLI sets a password meanwhile
        let dir = await newDir();
        await new P.Owner(cfgOf(dir), null).open(env);                         // owner.json at p=1, below the receiver's target
        const recv = new P.Owner(cfgOf(dir, UP), mkLog());
        await recv.open({});
        const v = await recv.verify('owner', PASS);
        const fspr = fs.promises;
        const realRename = fspr.rename;
        let held = 0;
        fspr.rename = async function (a, b) {
            if (!held && /owner\.json$/.test(String(b))) { held = 1; await sleep(150); }
            return realRename.apply(this, arguments);
        };
        let rhDone = 0, setDone = 0, lockSeen = false;
        let setRec = null;
        try {
            const rh = recv.rehash(PASS, v.rec).then((x) => { rhDone = Date.now(); return x; });
            for (let i = 0; i < 100 && !held; i++) await sleep(2);                // the rehash checked the file and waits on its rename
            lockSeen = fs.existsSync(lockOf(dir));
            const cli = new P.Owner(cfgOf(dir), null);
            setRec = await cli.set('owner', NEWPASS).then((x) => { setDone = Date.now(); return x; });
            await rh;
        } finally { fspr.rename = realRename; }
        SECRETS.add(setRec.hash); SECRETS.add(setRec.salt);
        const fin = new P.Owner(cfgOf(dir, UP), null);
        await fin.read();
        check('lock: a rehash on its way to the rename holds data/auth/lock; the CLI\'s set waits for it and lands after it',
            v.ok && v.rehash && held === 1 && lockSeen && rhDone > 0 && setDone >= rhDone, [held, lockSeen, rhDone, setDone]);
        check('lock: ... so the CLI\'s password and gen stay: the new password works, the old does not (SEC-1)',
            fin.rec.by === 'cli' && fin.rec.gen === setRec.gen && setRec.gen > v.rec.gen && (await fin.verify('owner', NEWPASS)).ok && !(await fin.verify('owner', PASS)).ok,
            [fin.rec.by, fin.rec.gen === setRec.gen]);
        check('lock: let go after both', !fs.existsSync(lockOf(dir)));

        // the receiver never waits: a lock held by another writer skips the rehash (a later login does it)
        dir = await newDir();
        await new P.Owner(cfgOf(dir), null).open(env);
        const r2 = new P.Owner(cfgOf(dir, UP), mkLog());
        await r2.open({});
        const v2 = await r2.verify('owner', PASS);
        await fsp.writeFile(lockOf(dir), 'someone else\n', { mode: 0o600 });
        const snap = await fsp.readFile(ownerFile(dir), 'utf8');
        const busy0 = LINES.filter((l) => { const o = JSON.parse(l); return o.ev === 'password_rehash' && o.result === 'busy'; }).length;
        const t0 = Date.now();
        const skipped = await r2.rehash(PASS, v2.rec);
        const busy1 = LINES.filter((l) => { const o = JSON.parse(l); return o.ev === 'password_rehash' && o.result === 'busy'; }).length;
        check('lock: held by another writer: the rehash is skipped at once (password_rehash busy), owner.json and the lock untouched',
            skipped === false && Date.now() - t0 < 1000 && busy1 === busy0 + 1 && (await fsp.readFile(ownerFile(dir), 'utf8')) === snap && (await fsp.readFile(lockOf(dir), 'utf8')) === 'someone else\n',
            [skipped, busy1 - busy0]);
        await fsp.unlink(lockOf(dir));
        check('lock: ... let go: the next rehash is written', (await r2.rehash(PASS, v2.rec)) === true && JSON.parse(await fsp.readFile(ownerFile(dir), 'utf8')).by === 'rehash' && !fs.existsSync(lockOf(dir)));

        // the CLI: a fresh lock kept past its wait -> busy, nothing written; a stale one (a dead writer) is broken
        dir = await newDir();
        await new P.Owner(cfgOf(dir), null).open(env);
        await fsp.writeFile(lockOf(dir), 'a live writer\n', { mode: 0o600 });
        const snap3 = await fsp.readFile(ownerFile(dir), 'utf8');
        const short = cfgOf(dir, { lock: { waitMs: 60 } });
        const codes = [];
        for (const op of [(o) => o.set('owner', NEWPASS), (o) => o.logoutAll(), (o) => o.unlock()]) {
            try { await op(new P.Owner(short, null)); codes.push('done'); } catch (e) { codes.push(e.code); }
        }
        check('lock: the CLI\'s set, logoutAll and unlock wait, then give up with busy; owner.json and the other writer\'s lock untouched',
            codes.join(',') === 'busy,busy,busy' && (await fsp.readFile(ownerFile(dir), 'utf8')) === snap3 && (await fsp.readFile(lockOf(dir), 'utf8')) === 'a live writer\n', codes);
        const io = cliIo({ env: { RECV_DATA: dir } });
        io.lock = { waitMs: 60 };
        const bc = await cli(['--logout-all'], io);
        check('lock: passwd.js --logout-all against a busy lock: exit 3, says to try again, nothing changed',
            bc === 3 && /записывает приёмник/.test(io.err.text) && (await fsp.readFile(ownerFile(dir), 'utf8')) === snap3, [bc, io.err.text]);
        const old = (Date.now() - 60000) / 1000;
        await fsp.utimes(lockOf(dir), old, old);
        const st0 = count('auth_lock_stale');
        const lo = new P.Owner(cfgOf(dir), mkLog());
        const g0 = JSON.parse(snap3).gen;
        const lr = await lo.logoutAll();
        check('lock: a lock older than 15 s (its writer died) is broken (auth_lock_stale), the CLI writes, and lets go',
            lr.gen > g0 && count('auth_lock_stale') === st0 + 1 && JSON.parse(await fsp.readFile(ownerFile(dir), 'utf8')).gen === lr.gen && !fs.existsSync(lockOf(dir)), count('auth_lock_stale') - st0);
        // a throw inside the lock lets it go too; without a file logoutAll is refused before any lock or folder is made
        const nd = await newDir();
        let threw = '';
        try { await new P.Owner(cfgOf(nd), null).logoutAll(); } catch (e) { threw = e.code; }
        check('lock: logoutAll without a file: not_set before the lock, no folder made', threw === 'not_set' && !fs.existsSync(path.join(nd, 'auth')));
        const ow = new P.Owner(cfgOf(nd), null);
        await ow.ensureDir();
        threw = '';
        let inside = false;
        try { await ow._locked(async () => { inside = fs.existsSync(lockOf(nd)); throw Object.assign(new Error('x'), { code: 'inside' }); }); } catch (e) { threw = e.code; }
        check('lock: a throw inside the lock lets it go', inside && threw === 'inside' && !fs.existsSync(lockOf(nd)));
        // letting go takes only its own lock away
        const tok = await ow._lock(false);
        await fsp.writeFile(lockOf(nd), 'another token\n');
        await ow._unlock(tok);
        check('lock: letting go never removes another writer\'s lock (one broken as stale meanwhile)', !!tok && (await fsp.readFile(lockOf(nd), 'utf8')) === 'another token\n');
        await fsp.unlink(lockOf(nd));
    }

    /* ================================================================ passwd.js ================================================================ */

    function sinkOut() {
        const o = { text: '', write(x) { o.text += x; OUT.push(String(x)); return true; } };
        return o;
    }
    function cliIo(o) {
        return { stdin: o.stdin || stdinLine(''), stdout: o.out || sinkOut(), stderr: o.err || sinkOut(), env: o.env, now, scrypt: SMALL, get out() { return this.stdout; }, get err() { return this.stderr; } };
    }
    function stdinLine(text) {
        const s = new PassThrough();
        s.isTTY = false;
        process.nextTick(() => { s.end(text); });
        return s;
    }
    /** PW.main with a 3 s limit: a reader that never gives up (a lost Ctrl-C) is a FAIL, not a hang. */
    async function cli(argv, io) {
        let timer = null;
        const t = new Promise((res) => { timer = setTimeout(() => res('hang'), 3000); });
        const r = await Promise.race([PW.main(argv, io), t]);
        clearTimeout(timer);
        if (r === 'hang') { io.stdin.destroy(); check('CLI ' + argv.join(' ') + ': answers within 3 s', false); }
        return r;
    }
    function stdinChunks(bufs) {
        const s = new PassThrough();
        s.isTTY = false;
        process.nextTick(() => { bufs.forEach((b) => s.write(b)); s.end(); });
        return s;
    }
    function fakeTty(text) {
        const s = new PassThrough();
        s.isTTY = true;
        s.modes = [];
        s.setRawMode = (v) => { s.modes.push(v); return s; };
        process.nextTick(() => s.write(text));
        return s;
    }

    async function cliChecks() {
        check('parseArgs', PW.parseArgs([]).cmd === 'set' && PW.parseArgs(['--user', 'cat']).user === 'cat' && PW.parseArgs(['--stdin']).stdin === true &&
            PW.parseArgs(['--unlock']).cmd === 'unlock' && PW.parseArgs(['--status']).cmd === 'status' && PW.parseArgs(['--logout-all']).cmd === 'logout-all' &&
            !!PW.parseArgs(['--user']).error && !!PW.parseArgs(['--unlock', '--status']).error && !!PW.parseArgs(['--unlock', '--stdin']).error && !!PW.parseArgs(['--x']).error);

        const dir = await newDir();
        const env = { RECV_DATA: dir };
        // a live session first, so the set can be seen to end it
        const auth = await mkAuth(dir, { RECV_UI_PASS: PASS }, null);
        const { sid } = await login(auth, { pass: PASS });

        let tty = fakeTty(NEWPASS + '\r' + NEWPASS + '\r');
        let io = cliIo({ stdin: tty, env });
        let code = await cli([], io);
        check('CLI on a terminal: typed twice -> exit 0', code === 0, io.err.text);
        check('CLI: raw mode on, then off again', tty.modes.join(',') === 'true,false');
        check('CLI: asked twice on stderr, done on stdout', (io.err.text.match(/: /g) || []).length >= 2 && io.out.text.indexOf('Пароль задан') === 0);
        const j = JSON.parse(await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8'));
        SECRETS.add(j.hash); SECRETS.add(j.salt);
        check('CLI: owner.json by cli, 0600, user kept', j.by === 'cli' && j.user === 'owner' && (await mode(path.join(dir, 'auth', 'owner.json'))) === 0o600);
        NOW += 2001;
        check('CLI set: the live session ended', (await auth.session(auth.names.sid + '=' + sid)).state === 'changed');
        check('CLI set: the new password works, the old does not', (await auth.owner.verify('owner', NEWPASS)).ok && !(await auth.owner.verify('owner', PASS)).ok);

        const before = await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8');
        const unchanged = async () => (await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8')) === before;
        io = cliIo({ stdin: fakeTty(OTHER + '\r' + OTHER + 'x\r'), env });
        check('CLI: the two do not match -> exit 1, nothing changed', (await cli([], io)) === 1 && await unchanged() && io.err.text.indexOf('не совпали') >= 0);
        io = cliIo({ stdin: fakeTty('short\rshort\r'), env });
        check('CLI: under 12 -> exit 1, nothing changed', (await cli([], io)) === 1 && await unchanged() && io.err.text.indexOf('короче 12') >= 0);
        io = cliIo({ stdin: fakeTty('owner-owner-1\rowner-owner-1\r'), env });
        check('CLI: the login as password -> exit 1', (await cli(['--user', 'owner-owner-1'], io)) === 1 && await unchanged());
        io = cliIo({ stdin: fakeTty('abc\u0003'), env });
        check('CLI: Ctrl-C -> exit 1, nothing changed', (await cli([], io)) === 1 && await unchanged());
        io = cliIo({ stdin: fakeTty('\u0004'), env });
        check('CLI: Ctrl-D on an empty line -> exit 1', (await cli([], io)) === 1 && await unchanged());
        io = cliIo({ stdin: stdinLine(OTHER + '\n'), env });
        check('CLI: no terminal without --stdin -> exit 2', (await cli([], io)) === 2 && await unchanged());
        io = cliIo({ stdin: stdinLine(''), env });
        check('CLI --stdin: empty input -> exit 1', (await cli(['--stdin'], io)) === 1 && await unchanged());
        io = cliIo({ stdin: stdinLine('x'.repeat(2000) + '\n'), env });
        check('CLI --stdin: an over-long line -> exit 1', (await cli(['--stdin'], io)) === 1 && await unchanged());
        io = cliIo({ env: { RECV_DATA: path.join(dir, 'nope') } });
        check('CLI: a missing data folder -> exit 3, nothing made', (await cli(['--status'], io)) === 3 && !fs.existsSync(path.join(dir, 'nope')));

        // backspace, arrows, CRLF
        const typedRaw = 'Back-Space-PassX\u007f9\u001b[A' + '\r\n' + 'Back-Space-Pass9\r';
        SECRETS.add('Back-Space-Pass9'); SECRETS.add('Back-Space-PassX');
        io = cliIo({ stdin: fakeTty(typedRaw), env });
        code = await cli(['--user', 'cat'], io);
        check('CLI: Backspace and an arrow key handled, CRLF is one Enter, --user', code === 0 && (await new P.Owner({ data: dir, now, scrypt: SMALL }).read()) === 'ok', io.err.text);
        const ow = new P.Owner({ data: dir, now, scrypt: SMALL });
        await ow.read();
        check('CLI --user: the new login works', ow.rec.user === 'cat' && (await ow.verify('cat', 'Back-Space-Pass9')).ok && !(await ow.verify('owner', 'Back-Space-Pass9')).ok);

        // NFC through the CLI
        const deco = 'Пароль-й-через-cli', comp = 'Пароль-й-через-cli';
        SECRETS.add(deco); SECRETS.add(comp);
        io = cliIo({ stdin: stdinLine(deco + '\r\n'), env });
        check('CLI --stdin with CRLF: exit 0', (await cli(['--stdin'], io)) === 0);
        await ow.read();
        check('CLI NFC: a decomposed й logs in as a composed one', (await ow.verify('cat', comp)).ok);


        // status
        const a2 = await mkAuth(dir, {}, null);
        await login(a2, { pass: comp, user: 'cat' });
        io = cliIo({ env });
        code = await cli(['--status'], io);
        const jj = JSON.parse(await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8'));
        SECRETS.add(jj.hash); SECRETS.add(jj.salt);
        check('CLI --status: login, parameters, 1 session, never salt or hash', code === 0 && io.out.text.indexOf('Логин: cat') >= 0 && io.out.text.indexOf('N=1024 r=8 p=1') >= 0 &&
            io.out.text.indexOf('Входов на сайт сейчас: 1') >= 0 && io.out.text.indexOf(jj.hash) < 0 && io.out.text.indexOf(jj.salt) < 0, io.out.text);

        // a UTF-8 character split between two reads stays whole, in both modes (review L1-R2)
        const want = 'Пароль-тест-12';
        SECRETS.add(want);
        for (const raw of [false, true]) {
            const s = new PassThrough();
            const t = new PW.Typed(s, raw);
            const b = Buffer.from(want + (raw ? '\r' : '\n'), 'utf8');
            s.write(b.subarray(0, 3)); s.write(b.subarray(3));             // inside the second letter
            const line = await t.next();
            t.close();
            check('Typed (' + (raw ? 'terminal' : '--stdin') + '): a character split between two reads stays whole', line === want, line);
        }
        const splitPass = 'Сплит-пароль-77';
        SECRETS.add(splitPass);
        const sb = Buffer.from(splitPass + '\n', 'utf8');
        io = cliIo({ stdin: stdinChunks([sb.subarray(0, 1), sb.subarray(1, 2), sb.subarray(2)]), env });
        code = await cli(['--stdin'], io);
        await ow.read();
        check('CLI --stdin: a password split inside a letter is stored whole', code === 0 && (await ow.verify('cat', splitPass)).ok, io.err.text);
        const snap = await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8');
        const same = async () => (await fsp.readFile(path.join(dir, 'auth', 'owner.json'), 'utf8')) === snap;
        io = cliIo({ stdin: stdinChunks([Buffer.concat([Buffer.from('Valid-Prefix-', 'utf8'), Buffer.from([0xcf, 0xe0, 0xf0, 0xee, 0xeb, 0xfc]), Buffer.from('\n')])]), env });
        check('CLI --stdin: bytes that are not UTF-8 (a cp1251 terminal) -> exit 1, nothing changed', (await cli(['--stdin'], io)) === 1 && await same() && io.err.text.indexOf('кодировку') >= 0, io.err.text);
        io = cliIo({ stdin: stdinChunks([Buffer.concat([Buffer.from('Valid-Password-1', 'utf8'), Buffer.from([0xd0])])]), env });
        check('CLI --stdin: input ending inside a letter -> exit 1, nothing changed (the decoder is flushed)', (await cli(['--stdin'], io)) === 1 && await same(), io.err.text);
        SECRETS.add('Valid-Password-1');
        const ndir = await newDir();
        io = cliIo({ env: { RECV_DATA: ndir } });
        check('CLI --status without a password: says so, exit 0, makes nothing', (await cli(['--status'], io)) === 0 && io.out.text.indexOf('не задан') >= 0 && !fs.existsSync(path.join(ndir, 'auth')));
        io = cliIo({ env: { RECV_DATA: ndir } });
        check('CLI --unlock without a password -> exit 1', (await cli(['--unlock'], io)) === 1);
        await fsp.mkdir(path.join(ndir, 'auth'), { recursive: true });
        await fsp.writeFile(path.join(ndir, 'auth', 'owner.json'), '{', { mode: 0o600 });
        io = cliIo({ env: { RECV_DATA: ndir } });
        check('CLI --status on a bad file -> exit 3', (await cli(['--status'], io)) === 3);
        io = cliIo({ stdin: stdinLine(OTHER + '\n'), env: { RECV_DATA: ndir } });
        check('CLI set over a bad file: replaces it', (await cli(['--stdin'], io)) === 0 && (await new P.Owner({ data: ndir, now, scrypt: SMALL }).read()) === 'ok');
        io = cliIo({ env });
        check('CLI --help: exit 0', (await cli(['--help'], io)) === 0 && io.out.text.indexOf('passwd.js') >= 0);

        // a fresh install: the login is RECV_UI_USER from .env (the container has it), as the migration would take it
        // (review R034-3); a file's login still wins over it, and a bad RECV_UI_USER asks for --user
        const udir = await newDir();
        io = cliIo({ stdin: stdinLine(OTHER + '\n'), env: { RECV_DATA: udir, RECV_UI_USER: 'alice' } });
        code = await cli(['--stdin'], io);
        const ua = new P.Owner({ data: udir, now, scrypt: SMALL });
        await ua.read();
        check('CLI on a fresh install: the login is RECV_UI_USER («alice»), it logs in', code === 0 && io.out.text.indexOf('«alice»') >= 0 && ua.rec && ua.rec.user === 'alice' &&
            (await ua.verify('alice', OTHER)).ok && !(await ua.verify('owner', OTHER)).ok, io.out.text + io.err.text);
        io = cliIo({ stdin: stdinLine(NEWPASS + '\n'), env: { RECV_DATA: udir, RECV_UI_USER: 'bob' } });
        code = await cli(['--stdin'], io);
        await ua.read();
        check('CLI with a file: its login stays, RECV_UI_USER is not read again', code === 0 && ua.rec.user === 'alice' && io.out.text.indexOf('«alice»') >= 0, io.out.text);
        const u2dir = await newDir();
        io = cliIo({ stdin: stdinLine(OTHER + '\n'), env: { RECV_DATA: u2dir, RECV_UI_USER: 'a:b' } });
        code = await cli(['--stdin'], io);
        check('CLI on a fresh install with a bad RECV_UI_USER: exit 2, asks for --user, nothing written', code === 2 && io.err.text.indexOf('--user') >= 0 &&
            !fs.existsSync(path.join(u2dir, 'auth', 'owner.json')), io.err.text);
        io = cliIo({ stdin: stdinLine(OTHER + '\n'), env: { RECV_DATA: u2dir } });
        code = await cli(['--stdin'], io);
        const u2 = new P.Owner({ data: u2dir, now, scrypt: SMALL });
        await u2.read();
        check('CLI on a fresh install without RECV_UI_USER: owner', code === 0 && u2.rec && u2.rec.user === 'owner', io.out.text + io.err.text);

        // an unreadable file is told apart from a broken one (review L1-R1)
        if (CAN_DENY) {
            await fsp.chmod(path.join(dir, 'auth', 'owner.json'), 0o000);
            io = cliIo({ env });
            const cu = await cli(['--status'], io);
            const io3 = cliIo({ env });
            const cu2 = await cli(['--unlock'], io3);
            await fsp.chmod(path.join(dir, 'auth', 'owner.json'), 0o600);
            check('CLI --status and --unlock on an unreadable file: exit 3, «не читается (EACCES)», not «повреждён»',
                cu === 3 && cu2 === 3 && io.err.text.indexOf('не читается (EACCES)') >= 0 && io.err.text.indexOf('повреждён') < 0 && io3.err.text.indexOf('не читается (EACCES)') >= 0, [io.err.text, io3.err.text]);
            check('CLI as a user: no word about root', io.err.text.indexOf('-u root') < 0 && io3.err.text.indexOf('-u root') < 0);
            // `docker compose exec -u root` under cap_drop ALL is root without rights: EACCES although the owner is right
            // (review R034B-3); the message says to run it without -u root instead of sending the owner to chown
            await fsp.chmod(path.join(dir, 'auth', 'owner.json'), 0o000);
            const ior = cliIo({ env });
            ior.getuid = () => 0;
            const cr = await cli(['--status'], ior);
            await fsp.chmod(path.join(dir, 'auth'), 0o000);
            const ior2 = cliIo({ env });
            ior2.getuid = () => 0;
            const cr2 = await cli(['--logout-all'], ior2);
            await fsp.chmod(path.join(dir, 'auth'), 0o700);
            await fsp.chmod(path.join(dir, 'auth', 'owner.json'), 0o600);
            check('CLI as root refused access (exec -u root without capabilities): exit 3, says to run it without -u root',
                cr === 3 && /не читается \(EACCES\)/.test(ior.err.text) && /Команда запущена от root/.test(ior.err.text) && /без -u root/.test(ior.err.text) &&
                cr2 === 3 && /Нет доступа к папке данных/.test(ior2.err.text) && /без -u root/.test(ior2.err.text), [ior.err.text, ior2.err.text]);
        }
        check('CLI rootHint: only as root and only for EACCES or EPERM',
            PW.rootHint({ getuid: () => 0 }, 'EPERM') !== '' && PW.rootHint({ getuid: () => 0 }, 'ENOSPC') === '' && PW.rootHint({ getuid: () => 1000 }, 'EACCES') === '' && PW.rootHint({}, 'EACCES') === '');

        // run as root: the tmp file is handed to the data folder's owner before owner.json appears (review L1-R1)
        const rdir = await newDir();
        const probeFh = await fsp.open(path.join(rdir, '.probe'), 'w');
        const FHP = Object.getPrototypeOf(probeFh);
        await probeFh.close();
        await fsp.unlink(path.join(rdir, '.probe'));
        const realChown = FHP.chown;
        const chowns = [];
        const rst = await fsp.stat(rdir);
        FHP.chown = function (uid, gid) { chowns.push({ uid, gid, there: fs.existsSync(path.join(rdir, 'auth', 'owner.json')) }); return realChown.call(this, uid, gid); };
        let rcode = -1;
        try {
            io = cliIo({ stdin: stdinLine(OTHER + '\n'), env: { RECV_DATA: rdir } });
            io.getuid = () => 0;
            rcode = await cli(['--stdin'], io);
        } finally { FHP.chown = realChown; }
        check('CLI as root: the new file is handed to the data folder\'s owner before it becomes owner.json',
            rcode === 0 && chowns.length === 1 && chowns[0].uid === rst.uid && chowns[0].gid === rst.gid && chowns[0].there === false, [rcode, chowns]);
        io = cliIo({ stdin: stdinLine(NEWPASS + '\n'), env: { RECV_DATA: rdir } });
        const before2 = chowns.length;
        FHP.chown = function (uid, gid) { chowns.push({ uid, gid }); return realChown.call(this, uid, gid); };
        try { await cli(['--stdin'], io); } finally { FHP.chown = realChown; }
        check('CLI as a user: nothing handed over', chowns.length === before2);
        check('CLI: a bad argument -> exit 2', (await cli(['--nope'], cliIo({ env }))) === 2);

        // a real child process: the file the owner runs, through --stdin; nothing on stdout but the done line
        const cdir = await newDir();
        const { spawnSync } = require('child_process');
        const pr = spawnSync(process.execPath, [path.join(LIB, 'passwd.js'), '--stdin'], { input: OTHER + '\n', env: { RECV_DATA: cdir, PATH: process.env.PATH }, encoding: 'utf8', timeout: 20000 });
        OUT.push(pr.stdout || '', pr.stderr || '');
        const cj = fs.existsSync(path.join(cdir, 'auth', 'owner.json')) ? JSON.parse(fs.readFileSync(path.join(cdir, 'auth', 'owner.json'), 'utf8')) : {};
        if (cj.hash) { SECRETS.add(cj.hash); SECRETS.add(cj.salt); }
        check('CLI as a process: exit 0, production parameters, done line only', pr.status === 0 && cj.N === 32768 && cj.p === 3 && pr.stdout.indexOf('Пароль задан') === 0 && pr.stderr === '', [pr.status, pr.stderr]);
    }

    /* ================================================================ privacy ================================================================ */

    function privacyChecks() {
        const leaks = [];
        const all = LINES.concat(OUT);
        SECRETS.forEach((sec) => { if (sec && sec.length >= 8) all.forEach((l) => { if (l.indexOf(sec) >= 0) leaks.push([sec.slice(0, 4) + '…', l.slice(0, 80)]); }); });
        check('privacy: no password, sid, CSRF or pre token, hash or salt in ' + LINES.length + ' log lines and ' + OUT.length + ' CLI outputs', leaks.length === 0, leaks.slice(0, 5));
        check('privacy: no Cookie header or cookie name in the log', LINES.every((l) => !/cc_sid|cc_pre|cookie/i.test(l)));
        const authEv = new Set(['login_ok', 'login_failed', 'blocked']);
        const extra = LINES.map((l) => JSON.parse(l)).filter((o) => authEv.has(o.ev)).filter((o) => Object.keys(o).some((k) => ['t', 'lvl', 'ev', 'ip', 'kind'].indexOf(k) < 0));
        check('privacy: login events carry only ip (and kind)', extra.length === 0 && LINES.some((l) => JSON.parse(l).ev === 'login_ok'), extra.slice(0, 3));
        const evs = new Set(LINES.map((l) => JSON.parse(l).ev));
        check('log: the events seen', ['auth_migrated', 'auth_env_ignored', 'auth_not_set', 'auth_file_bad', 'auth_env_bad', 'auth_file_changed', 'login_ok', 'login_failed', 'blocked',
            'logout', 'login_storm', 'login_unlocked', 'sessions_broken', 'password_rehashed'].concat(CAN_DENY ? ['auth_file_read'] : []).every((e) => evs.has(e)), Array.from(evs));
        check('log: by survives the field filter (Log.allow)', LINES.some((l) => { const o = JSON.parse(l); return o.ev === 'auth_migrated' && o.by === 'env'; }));
    }
    try {
        await fsp.rm(TMP, { recursive: true, force: true });
        await fsp.mkdir(TMP, { recursive: true });
        await passwordChecks();
        await ownerChecks();
        await sessionChecks();
        pureChecks();
        await queueChecks();
        await flowChecks();
        await raceChecks();
        await unreadableFlowChecks();
        await unusableDirChecks();
        await reservedSlotChecks();
        await cliChecks();
        privacyChecks();
    } finally {
        unspy();
        await fsp.rm(TMP, { recursive: true, force: true }).catch(() => {});
    }
}

/**
 * 18b. The login page through the real receiver over HTTP: the migration from RECV_UI_PASS (once, the file wins
 * afterwards, none at all), the answers without a session (303 /login?next=, 401 JSON, the cross-site bounce, robots),
 * GET and POST /login (the cookies' flags, the form's token, refusals, unsafe next), the session (pages, files, JSON, a
 * forged or a pre-token cookie, the car's API ignores it), rotation and the two lives on the virtual clock, sessions
 * across a restart and a broken sessions.json, the CSRF token on every POST route and in every old form, logout, the
 * CLI changing the password under a running receiver, the Telegram note of a new login, and the privacy canary.
 */
async function checkLoginHttp() {
    const CW = require(path.join(ROOT, 'server', 'lib', 'cams_web.js'));
    const from = LOGS.length;
    const SEEN = new Set([PASS]);
    const keep = (...v) => v.forEach((x) => { if (typeof x === 'string' && x.length >= 8) SEEN.add(x); });
    const mode = (f) => fs.statSync(f).mode & 0o777;
    const evs = (lines, ev) => lines.filter((l) => { try { return JSON.parse(l).ev === ev; } catch (e) { return false; } }).length;
    const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const same = (srv) => ({ origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' });
    const post = (srv, p, cookie, body, extra) => {
        const h = Object.assign({ cookie, 'content-type': 'application/x-www-form-urlencoded' }, same(srv), extra || {});
        Object.keys(h).forEach((k) => { if (h[k] === null) delete h[k]; });
        return send(srv, { method: 'POST', path: p, headers: h, body: body || '' });
    };
    const open = (srv, p, cookie, extra) => send(srv, { path: p, headers: Object.assign({ cookie }, extra || {}) });
    const sidOf = (r) => setCookie(r, '__Host-cc_sid');
    const maxAge = (r) => { const c = [].concat(r.headers['set-cookie'] || []).find((x) => x.indexOf('__Host-cc_sid=') === 0); const m = /Max-Age=(\d+)/.exec(c || ''); return m ? Number(m[1]) : null; };
    NOW = T0;

    /* -------- the migration from RECV_UI_PASS -------- */
    const dir = tmpDir();
    let lines0 = LOGS.length;
    let srv = await startServer(dir, { RECV_TOKENS: 'car-a18a18:' + 'q'.repeat(40) });
    const ownerFile = path.join(dir, 'auth', 'owner.json');
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(ownerFile, 'utf8')); } catch (e) { rec = null; }
    ok(rec && rec.kdf === 'scrypt' && rec.user === 'owner' && rec.by === 'env' && typeof rec.hash === 'string' && fs.readFileSync(ownerFile, 'utf8').indexOf(PASS) < 0 &&
        mode(ownerFile) === 0o600 && mode(path.join(dir, 'auth')) === 0o700, '18 the first start: RECV_UI_PASS hashed into data/auth/owner.json (0600, its folder 0700, scrypt, no plaintext, by env)', rec && rec.by);
    ok(evs(LOGS.slice(lines0), 'auth_migrated') === 1, '18 ... auth_migrated logged once', evs(LOGS.slice(lines0), 'auth_migrated'));
    await srv.close();
    lines0 = LOGS.length;
    srv = await startServer(dir, { RECV_UI_PASS: 'a-different-password-99', RECV_TOKENS: 'car-a18a18:' + 'q'.repeat(40) });
    const migratedAgain = evs(LOGS.slice(lines0), 'auth_migrated');
    let l = await login(srv, { pass: 'a-different-password-99' });
    const l0 = await login(srv);
    ok(migratedAgain === 0 && evs(LOGS.slice(lines0), 'auth_env_ignored') === 1 && l.r.status === 401 && l0.r.status === 303 && l0.cookie,
        '18 started again with another RECV_UI_PASS: the file wins (auth_env_ignored, never migrated twice); the old password works, the new .env one does not', [migratedAgain, l.r.status, l0.r.status].join(' '));
    keep(l0.sid, l0.csrf, l0.pre, 'a-different-password-99');
    await srv.close();
    const none = tmpDir();
    srv = await R.start({ env: { RECV_DATA: none, PORT: '0', RECV_HOST: '127.0.0.1', RECV_TOKENS: 'car-b18b18:' + 'w'.repeat(40) }, over: { now, scrypt: SCRYPT_FAST }, sink: (x) => LOGS.push(x) });
    l = await login(srv, { pass: 'whatever-it-is-1' });
    let r = await send(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + 'w'.repeat(40) } });
    ok(l.r.status === 401 && /Пароль ещё не задан/.test(l.r.text) && !l.cookie && r.status === 200 && !fs.existsSync(path.join(none, 'auth', 'owner.json')),
        '18 no RECV_UI_PASS and no owner.json: the receiver starts, every login fails («Пароль ещё не задан»), the car\'s ping still 200', l.r.status + ' ' + r.status);
    await srv.close();
    // data/auth root's after a restore (review R034B-1; chmod 000 stands for it): the page says so, not «не задан»; the
    // car is not held up; a chown while the receiver runs is picked up without a restart, and the sessions are kept
    if (process.getuid && process.getuid() !== 0) {
        const ud = tmpDir();
        const utok = { RECV_TOKENS: 'car-c18c18:' + 'e'.repeat(40) };
        srv = await startServer(ud, utok);
        const u1 = await login(srv);
        keep(u1.sid, u1.csrf, u1.pre);
        await srv.close();
        fs.chmodSync(path.join(ud, 'auth'), 0o000);
        const ul0 = LOGS.length;
        srv = await startServer(ud, utok);
        const ug = await send(srv, { path: '/login' });
        const up = await send(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + 'e'.repeat(40) } });
        const uo = await open(srv, '/ui/api/app', u1.cookie);
        const ul = await login(srv);
        fs.chmodSync(path.join(ud, 'auth'), 0o700);
        NOW += 2100;
        const ub = await open(srv, '/ui/api/app', u1.cookie);
        const ue = LOGS.slice(ul0).map((ln) => JSON.parse(ln)).filter((o) => o.ev === 'auth_open');
        ok(ug.status === 200 && /Нет доступа к файлам пароля/.test(ug.text) && !/не задан/.test(ug.text) && up.status === 200 && uo.status === 401 && ul.r.status === 401 && !ul.cookie &&
            ub.status === 200 && ue.length === 2 && ue[0].reason === 'EACCES' && ue[1].result === 'ok',
            '18 data/auth unusable at start: /login says «Нет доступа к файлам пароля», the car\'s ping 200, no session honoured, no login; a chown is picked up without a restart and the old session opens',
            [ug.status, up.status, uo.status, ul.r.status, ub.status, JSON.stringify(ue)].join(' '));
        await srv.close();
    } else info('18 data/auth unusable at start: skipped as root');

    /* -------- without a session -------- */
    srv = await startServer(dir);
    const key = await pairCar(srv, CAR);
    const trip = tripName(18);
    await upload(srv, key, segment({ car: CAR, trip, seq: 0, tripMono0: MONO, mono0: MONO, off: OFF, final: true }));
    r = await send(srv, { path: '/robots.txt' });
    ok(r.status === 200 && /^User-agent: \*\nDisallow: \/\n$/.test(r.text), '18 /robots.txt: public, Disallow: /', r.status);
    const bounce = await send(srv, { path: '/t/' + CAR + '/' + trip, headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } });
    ok(bounce.status === 200 && bounce.text.indexOf('<meta http-equiv="refresh" content="0;url=/t/' + CAR + '/' + trip + '">') > 0 && bounce.text.indexOf('speed') < 0 && bounce.text.indexOf('<script') < 0 &&
        bounce.headers['x-robots-tag'] === 'noindex', '18 a link from another site (Telegram\'s web client) without a cookie: the one-hop page to the same path, no data', bounce.status);
    r = await send(srv, { path: '/t/' + CAR + '/' + trip, headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' } });
    ok(r.status === 303 && r.headers.location === '/login?next=' + encodeURIComponent('/t/' + CAR + '/' + trip), '18 ... the same from this site: 303 to the login page, back to the trip after it', r.status + ' ' + r.headers.location);
    r = await send(srv, { path: '/ui/api/trips' });
    ok(r.status === 401 && r.json && r.json.error === 'login' && !r.headers.location, '18 /ui/api/* without a session: 401 JSON, never a redirect', r.status);
    r = await send(srv, { method: 'POST', path: '/tg/test', headers: Object.assign({ 'content-type': 'application/x-www-form-urlencoded' }, same(srv)), body: 'x=1' });
    ok(r.status === 401 && /href="\/login\?next=%2Ftg"/.test(r.text) && r.text.indexOf('<header>') < 0, '18 a POST without a session: 401, a link to the login page and back, no site header', r.status);

    /* -------- GET /login -------- */
    let g = await send(srv, { path: '/login?m=out' });
    const pre = setCookie(g, '__Host-cc_pre');
    const preSet = [].concat(g.headers['set-cookie'] || []).find((c) => c.indexOf('__Host-cc_pre=') === 0) || '';
    keep(pre);
    ok(g.status === 200 && /^[A-Za-z0-9_-]{43}$/.test(String(pre)) && g.text.indexOf('name="_csrf" value="' + pre + '"') > 0 && /; Path=\/; Max-Age=3600; HttpOnly; Secure; SameSite=Strict$/.test(preSet),
        '18 GET /login: __Host-cc_pre (an hour, HttpOnly, Secure, SameSite=Strict, Path=/) is the form\'s _csrf', preSet);
    ok(secHeaders(g.headers) && g.headers['x-robots-tag'] === 'noindex' && g.text.indexOf('<script') < 0 && g.text.indexOf('<header>') < 0 && /autocomplete="username"/.test(g.text) &&
        /autocomplete="current-password"/.test(g.text) && /Вы вышли\./.test(g.text) && !g.headers['www-authenticate'], '18 ... the old pages\' CSP and headers, noindex, no script, no site header, username/current-password, ?m=out\'s text');
    r = await send(srv, { path: '/login?m=%3Cb%3Ex' });
    ok(r.status === 200 && r.text.indexOf('&lt;b&gt;x') < 0 && r.text.indexOf('<b>x') < 0, '18 ... an unknown ?m= is never echoed', r.status);

    /* -------- POST /login -------- */
    const form = (o) => new URLSearchParams(Object.assign({ user: 'owner', pass: PASS, _csrf: pre, next: '/' }, o || {})).toString();
    const pc = '__Host-cc_pre=' + pre;
    r = await post(srv, '/login', pc, form({ _csrf: 'A'.repeat(43) }), { cookie: pc });
    ok(r.status === 403 && /Страница устарела/.test(r.text) && !sidOf(r), '18 POST /login with another token than its cookie\'s: 403 «Страница устарела», no session', r.status);
    r = await post(srv, '/login', pc, form(), { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    ok(r.status === 403 && !sidOf(r), '18 ... from another site\'s page: 403', r.status);
    r = await post(srv, '/login', pc, JSON.stringify({ user: 'owner', pass: PASS }), { 'content-type': 'application/json' });
    ok(r.status === 415 && !sidOf(r), '18 ... not a form: 415', r.status);
    r = await post(srv, '/login', pc, form({ pad: 'x'.repeat(5000) }));
    ok(r.status === 413 && r.headers.connection === 'close' && !sidOf(r), '18 ... over 4096 bytes: 413, Connection: close', r.status);
    const unsafe = ['//evil.example/x', '/\\evil.example', 'https://evil.example/', '/%2F%2Fevil.example', '/login', '/logout', '/' + 'a'.repeat(600), 'javascript:alert(1)'];
    const where = [];
    for (const n of unsafe) {
        NOW += 7000;
        const x = await login(srv, { next: n });
        keep(x.sid, x.csrf, x.pre);
        where.push(x.r.status + ' ' + x.r.headers.location);
    }
    ok(where.every((w) => w === '303 /'), '18 unsafe next (//, /\\, a scheme, an encoded //, /login, /logout, 600 characters, javascript:) -> 303 /', where.join(' | '));
    NOW += 7000;
    l = await login(srv, { next: '/cars?m=open', ua: UA });
    keep(l.sid, l.csrf, l.pre);
    const sidSet = [].concat(l.r.headers['set-cookie'] || []).find((c) => c.indexOf('__Host-cc_sid=') === 0) || '';
    ok(l.r.status === 303 && l.r.headers.location === '/cars?m=open' && /^__Host-cc_sid=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/.test(sidSet) &&
        setCookie(l.r, '__Host-cc_pre') === '' && l.sid !== l.pre, '18 the right login: 303 to next, __Host-cc_sid (43 characters, 30 days, HttpOnly, Secure, Strict), the form\'s cookie cleared', sidSet);
    g = await open(srv, '/login?next=%2Fcars', l.cookie);
    ok(g.status === 303 && g.headers.location === '/cars', '18 GET /login with a live session: 303 to next', g.status + ' ' + g.headers.location);

    /* -------- the session -------- */
    const A = l.cookie;
    const pages = await Promise.all(['/', '/cars', '/t/' + CAR + '/' + trip, '/t/' + CAR + '/' + trip + '.csv', '/ui/api/app', '/ui/api/trips', '/cams', '/racebox', '/tg', '/records'].map((p) => open(srv, p, A)));
    ok(pages.every((x) => x.status === 200), '18 the session opens the pages, the downloads and the JSON', pages.map((x) => x.status).join(' '));
    r = await open(srv, '/', '__Host-cc_sid=' + crypto.randomBytes(32).toString('base64url'));
    const r2 = await open(srv, '/', '__Host-cc_sid=' + l.sid.slice(0, 40));
    const r3 = await open(srv, '/', '__Host-cc_sid=' + l.pre);
    ok(r.status === 303 && r2.status === 303 && r3.status === 303 && sidOf(r) === '', '18 a made-up, a cut, or the login form\'s token as a session id: 303 (and the bad cookie cleared)', [r.status, r2.status, r3.status].join(' '));
    r = await send(srv, { path: '/api/v1/ping', headers: { cookie: A } });
    ok(r.status === 401 && r.json && r.json.error === 'no_token', '18 the car\'s API never takes the session: a cookie without Bearer is 401 no_token', r.status);

    /* -------- CSRF on every POST route and in every old form -------- */
    NOW += 7000;
    const lb = await login(srv);
    keep(lb.sid, lb.csrf, lb.pre);
    const routes = ['open', 'close', 'approve', 'reject', 'revoke'].map((a) => '/cars/' + a).concat(CW.ACTIONS.map((a) => '/cams/' + a), ['/tg/code', '/tg/unbind', '/tg/test', '/racebox/delete', '/racebox/rematch']);
    const snap = () => [path.join(dir, 'cams', 'in'), path.join(dir, 'tg', 'in'), path.join(dir, 'tg', 'queue'), path.join(dir, 'racebox')].map((d) => {
        try { return fs.readdirSync(d).sort().map((f) => f + ':' + (fs.statSync(path.join(d, f)).isFile() ? shaHex(fs.readFileSync(path.join(d, f))) : 'dir')).join(','); } catch (e) { return '-'; }
    }).join('|') + '|' + (srv.keys.windowLeft() > 0);
    const before = snap();
    const bad = [];
    for (const p of routes) {
        const a1 = await post(srv, p, A, 'car=' + CAR + '&id=abcdef0123456789&cs=RS&m_RS=off', {});
        const a2 = await post(srv, p, A, 'car=' + CAR, { 'x-csrf-token': 'B'.repeat(43) });
        const a3 = await post(srv, p, A, '_csrf=' + encodeURIComponent(lb.csrf) + '&car=' + CAR);
        if (!(a1.status === 403 && a2.status === 403 && a3.status === 403)) bad.push(p + ' ' + [a1.status, a2.status, a3.status].join('/'));
    }
    ok(!bad.length && snap() === before, '18 every POST route (' + routes.length + '): no token, a wrong one, another session\'s -> 403, nothing written', bad.join(', '));
    r = await post(srv, '/cars/open', A, '', { 'x-csrf-token': l.csrf });
    const opened = srv.keys.windowLeft() > 0;
    const r4 = await post(srv, '/cars/close', A, '_csrf=' + encodeURIComponent(l.csrf));
    const r5 = await post(srv, '/cars/open', A, '', { 'x-csrf-token': l.csrf, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    ok(r.status === 303 && opened && r4.status === 303 && r4.headers.location === '/cars?m=closed' && r5.status === 403 && !(srv.keys.windowLeft() > 0),
        '18 the header works, the form\'s _csrf works; the right token from another site\'s page is still 403', [r.status, r4.status, r5.status].join(' '));
    const formsOk = [];
    for (const p of ['/cars', '/cams', '/tg', '/racebox']) {
        const x = await open(srv, p, A);
        const posts = (x.text.match(/<form\b[^>]*method="post"[^>]*>/g) || []).length;
        const firsts = (x.text.match(/<form\b[^>]*method="post"[^>]*><input type="hidden" name="_csrf" value="([A-Za-z0-9_-]{43})">/g) || []).filter((f) => f.indexOf('value="' + l.csrf + '"') > 0).length;
        const all = (x.text.match(/name="_csrf"/g) || []).length;
        formsOk.push(p + ' ' + posts + '/' + firsts + '/' + all);
        if (!(posts >= 1 && posts === firsts && all === posts)) formsOk.push('BAD');
    }
    ok(formsOk.indexOf('BAD') < 0, '18 every <form method="post"> of /cars, /cams, /tg, /racebox carries the session\'s _csrf as its first child, and only those', formsOk.join(', '));

    /* -------- rotation and the two lives (the virtual clock) -------- */
    NOW += 7000;
    const lr = await login(srv);
    keep(lr.sid, lr.csrf);
    const t1 = NOW;
    NOW = t1 + 86400000 + 1000;
    r = await open(srv, '/ui/api/app', lr.cookie);
    const rot = sidOf(r);
    keep(rot);
    NOW += 60000;
    const old60 = await open(srv, '/', lr.cookie);
    NOW += 61000;
    const old121 = await open(srv, '/', lr.cookie);
    const fresh = await open(srv, '/ui/api/app', '__Host-cc_sid=' + rot);
    ok(r.status === 200 && /^[A-Za-z0-9_-]{43}$/.test(String(rot)) && rot !== lr.sid && old60.status === 200 && old121.status === 303 && fresh.status === 200 && fresh.json.csrf === lr.csrf,
        '18 24 h after the login: a new id on the next answer; the old one still works 60 s later, not 121 s; the CSRF token the same', [r.status, old60.status, old121.status, fresh.status].join(' '));
    ok(sidOf(old60) === rot, '18 ... the answer to the old id 60 s later sets the new id again (review R034-1: the first answer may be lost)', String(sidOf(old60) === rot));
    // the answer that carried the new id never arrived (a cancelled tile, a dropped connection): the browser keeps the
    // old id, the next answer to it gives the new one, and the owner stays logged in past the 120 s
    NOW += 7000;
    const lz = await login(srv);
    keep(lz.sid, lz.csrf);
    NOW += 86400000 + 1000;
    const lost = await open(srv, '/', lz.cookie);
    const lostSid = sidOf(lost);
    keep(lostSid);
    NOW += 30000;
    const next30 = await open(srv, '/ui/api/app', lz.cookie);
    const got = sidOf(next30);
    NOW += 120000;
    const later = await open(srv, '/ui/api/app', '__Host-cc_sid=' + got);
    ok(lostSid && got === lostSid && next30.status === 200 && later.status === 200 && later.json && later.json.csrf === lz.csrf,
        '18 the rotating answer lost: the next request on the old id gets the same new id, which still works after the 120 s', [lost.status, !!lostSid, got === lostSid, next30.status, later.status].join(' '));
    NOW += 7000;
    const li = await login(srv);
    keep(li.sid, li.csrf);
    NOW += 30 * 86400000 + 1000;
    r = await open(srv, '/', li.cookie);
    ok(r.status === 303 && r.headers.location === '/login?m=expired&next=%2F' && sidOf(r) === '', '18 30 days without a visit: 303 /login?m=expired, the cookie cleared', r.status + ' ' + r.headers.location);
    const ld = await login(srv);
    keep(ld.sid, ld.csrf);
    const tl = NOW;
    let cookie = ld.cookie, daily = true, lastAge = null;
    for (let d = 1; d <= 89; d++) {
        NOW = tl + d * 86400000;
        const x = await open(srv, '/ui/api/app', cookie);
        if (x.status !== 200) daily = false;
        const n = sidOf(x);
        if (n) { cookie = '__Host-cc_sid=' + n; keep(n); lastAge = maxAge(x); }
    }
    NOW = tl + 90 * 86400000 + 1000;
    r = await open(srv, '/', cookie);
    ok(daily && lastAge !== null && lastAge <= 86400 + 60 && r.status === 303 && /m=expired/.test(String(r.headers.location)), '18 used every day: still ends at 90 days; the last cookie\'s Max-Age never past that end', daily + ' ' + lastAge + ' ' + r.status);

    /* -------- sessions across a restart; a broken sessions.json -------- */
    NOW += 7000;
    const lp = await login(srv);
    keep(lp.sid, lp.csrf);
    await srv.close();
    srv = await startServer(dir);
    r = await open(srv, '/ui/api/app', lp.cookie);
    const sfile = path.join(dir, 'auth', 'sessions.json');
    const stext = fs.readFileSync(sfile, 'utf8');
    ok(r.status === 200 && r.json.csrf === lp.csrf && mode(sfile) === 0o600 && stext.indexOf(lp.sid) < 0 && stext.indexOf(rot) < 0 && !/127\.0\.0\.1/.test(stext),
        '18 a restart keeps the session (data/auth/sessions.json 0600: no raw id, no address)', r.status);
    await srv.close();
    fs.writeFileSync(sfile, '{ broken');
    srv = await startServer(dir);
    r = await open(srv, '/', lp.cookie);
    ok(r.status === 303 && fs.readdirSync(path.join(dir, 'auth')).some((f) => /^sessions\.json\.broken-\d+$/.test(f)), '18 a broken sessions.json is set aside, the receiver starts, everyone logs in again', r.status);

    /* -------- logout -------- */
    NOW += 7000;
    const lo = await login(srv);
    keep(lo.sid, lo.csrf);
    r = await post(srv, '/logout', lo.cookie, '');
    const still = await open(srv, '/', lo.cookie);
    ok(r.status === 403 && still.status === 200, '18 /logout without the token: 403, the session goes on', r.status + ' ' + still.status);
    r = await send(srv, { path: '/logout', headers: { cookie: lo.cookie } });
    ok(r.status === 405, '18 GET /logout: 405', r.status);
    r = await post(srv, '/logout', lo.cookie, '_csrf=' + encodeURIComponent(lo.csrf));
    const after = await open(srv, '/', lo.cookie);
    ok(r.status === 303 && r.headers.location === '/login?m=out' && /^__Host-cc_sid=; Path=\/; Max-Age=0;/.test(String([].concat(r.headers['set-cookie'] || [])[0])) && r.headers['clear-site-data'] === '"cache"' &&
        after.status === 303, '18 «Выйти»: 303 /login?m=out, the cookie cleared (Max-Age=0), Clear-Site-Data; the old cookie then 303', r.status + ' ' + after.status);
    r = await post(srv, '/logout', '', '');
    ok(r.status === 303 && r.headers.location === '/login', '18 /logout without a session: 303 /login', r.status + ' ' + r.headers.location);

    /* -------- the CLI under a running receiver -------- */
    NOW += 7000;
    const lc = await login(srv);
    keep(lc.sid, lc.csrf);
    const NEWPASS = 'a-new-owner-password-18';
    SEEN.add(NEWPASS);
    const cli = childProcess.spawnSync(process.execPath, [path.join(ROOT, 'server', 'lib', 'passwd.js'), '--stdin'], { input: NEWPASS + '\n', env: { RECV_DATA: dir, PATH: process.env.PATH }, encoding: 'utf8', timeout: 30000 });
    NOW += 2100;
    r = await open(srv, '/', lc.cookie);
    NOW += 7000;
    const oldPw = await login(srv);
    NOW += 7000;
    const newPw = await login(srv, { pass: NEWPASS });
    keep(newPw.sid, newPw.csrf);
    ok(cli.status === 0 && (cli.stdout + cli.stderr).indexOf(NEWPASS) < 0 && r.status === 303 && r.headers.location === '/login?m=changed&next=%2F' && oldPw.r.status === 401 && newPw.r.status === 303,
        '18 passwd.js --stdin on the server: the running receiver picks it up (sessions end, m=changed), the old password fails, the new one works; never printed', [cli.status, r.status, oldPw.r.status, newPw.r.status].join(' '));
    await srv.close();

    /* -------- the Telegram note of a new login -------- */
    const td = tmpDir();
    srv = await startServer(td, { RECV_TRUST_PROXY: '1' });
    const queue = () => { try { return fs.readdirSync(path.join(td, 'tg', 'queue')).filter((f) => /^test-login-/.test(f)); } catch (e) { return []; } };
    let x = await login(srv, { ua: UA, ip: '203.0.113.77' });
    keep(x.sid, x.csrf);
    await sleep(150);
    const noBridge = queue().length;
    fs.writeFileSync(path.join(td, 'tg', 'out', 'status.json'), JSON.stringify({ on: true }));
    fs.writeFileSync(path.join(td, 'tg', 'out', 'chat.json'), JSON.stringify({ chat_id: 4242 }));
    x = await login(srv, { ua: UA, ip: '203.0.113.77' });
    keep(x.sid, x.csrf);
    await sleep(150);
    const q = queue();
    let msg = null;
    try { msg = JSON.parse(fs.readFileSync(path.join(td, 'tg', 'queue', q[0]), 'utf8')); } catch (e) { msg = null; }
    ok(noBridge === 0 && q.length === 1 && msg && msg.kind === 'login' && /^Вход на сайт: iPhone · Safari, \d\d\.\d\d в \d\d:\d\d\./.test(msg.text) && msg.silent === false &&
        !/203\.0\.113|127\.0\.0\.1/.test(JSON.stringify(msg)), '18 a new login, the bridge on and a chat bound: one note in tg/queue (the device and the time, never the address); none with the bridge off', JSON.stringify(msg));

    /* -------- our own proxy names a private address as the client (IPv6 through docker-proxy, review L2) -------- */
    const lp0 = LOGS.length;
    const pl = await login(srv, { ip: '127.0.0.1' });
    const pp = await login(srv, { ip: '2001:db8:1::5' });
    keep(pl.sid, pl.csrf, pp.sid, pp.csrf);
    const lp1 = LOGS.length;
    const pa = await login(srv, { ip: '172.18.0.1' });
    const pb = await login(srv, { ip: '172.18.0.1' });
    keep(pa.sid, pa.csrf, pb.sid, pb.csrf);
    const pv = LOGS.slice(lp1).map((ln) => JSON.parse(ln)).filter((o) => o.ev === 'login_ip_private');
    ok(evs(LOGS.slice(from, lp1), 'login_ip_private') === 0 && pl.r.status === 303 && pp.r.status === 303 && pv.length === 1 && pv[0].ip === '172.18.0.1' && pa.r.status === 303 && pb.r.status === 303,
        '18 X-Forwarded-For from our proxy names a private address: login_ip_private once (README: AAAA without Docker IPv6); none for public or loopback ones, the login itself unchanged', JSON.stringify(pv));
    await srv.close();

    /* -------- privacy -------- */
    const mine = LOGS.slice(from);
    const leaks = [];
    SEEN.forEach((sec) => mine.forEach((ln) => { if (ln.indexOf(sec) >= 0) leaks.push(sec.slice(0, 4) + '… in ' + ln.slice(0, 80)); }));
    ok(!leaks.length && mine.length > 50, '18 no password, session id, CSRF token or login form token in ' + mine.length + ' log lines', leaks.slice(0, 3).join(' | '));
    ok(mine.every((ln) => !/cookie|cc_sid|cc_pre|__Host/i.test(ln)), '18 no Cookie header or cookie name in the log', mine.find((ln) => /cookie|cc_sid|cc_pre|__Host/i.test(ln)));
    const authEv = mine.map((ln) => JSON.parse(ln)).filter((o) => ['login_ok', 'login_failed', 'blocked', 'logout', 'csrf_refused', 'login_note'].indexOf(o.ev) >= 0);
    ok(authEv.length > 5 && authEv.every((o) => Object.keys(o).every((k) => ['t', 'lvl', 'ev', 'ip', 'kind', 'route', 'result', 'reason'].indexOf(k) >= 0)), '18 the login events carry only ip, kind, route, result', JSON.stringify(authEv.find((o) => Object.keys(o).some((k) => ['t', 'lvl', 'ev', 'ip', 'kind', 'route', 'result', 'reason'].indexOf(k) < 0))));
    NOW = T0;
}

async function main() {
    if (process.argv[2] === '--heap-child') return heapChild(process.argv[3], process.argv[4], process.argv[5], process.argv[6]);
    const t0 = Date.now();
    const watchdog = setTimeout(() => { console.log('FAIL receiver_check did not finish in 240 s'); process.exit(1); }, 240000);
    watchdog.unref();
    try {
        await checkConfig();
        checkSummary();
        await checkPairing();
        await checkSegments();
        await checkBodies();
        await checkLimits();
        await checkLimiter();
        await checkLogs();
        await checkAtomic();
        const pg = await checkPages();
        await checkDownloads(pg);
        await checkNeverCrash();
        checkPrivacy();
        await checkMemory();
        checkDeployFiles();
        checkDocker();
        await checkRuns();
        await checkCamsForms();
        await checkLoginCore();
        await checkLoginHttp();
    } finally {
        rmAll();
    }
    finished = true;
    console.log((failed ? 'FAIL' : 'ok') + ' receiver_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

// a promise that never settles empties the event loop, and Node would exit 0 half way: that is a FAIL too
let finished = false;
if (require.main === module) {
    process.on('exit', () => {
        if (finished || process.argv[2] === '--heap-child') return;
        fs.writeSync(1, 'FAIL receiver_check: stopped before the end (a promise never settled) after ' + passed + ' passed, ' + failed + ' failed\n');
        process.exitCode = 1;
    });
    main();
}
