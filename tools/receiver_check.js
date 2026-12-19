'use strict';
/**
 * receiver_check.js - checks the trip recorder's receiver (server/, Cat Clusters 0.29.0 «Самописец»): the real
 * server/receiver.js in this process, over real HTTP on 127.0.0.1, with segments made by the real shared/rec_format.js.
 *
 *   node tools/receiver_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info", "skip"), exit 1 on any failure, on any uncaught exception and on any
 * unhandled rejection.
 *   1. Settings: refuses to start without RECV_UI_PASS of 12+ characters, on a bad number, choice, time zone or
 *      RECV_TOKENS, on a RECV_DATA it cannot write.
 *   2. The format through the server: rec_format's segments in, the per-segment summary (distance, stats, series,
 *      GPS points by the 'fresh' mask, G-G) as expected.
 *   3. Pairing: closed until the owner opens the window on /cars (a POST checked by Origin / Sec-Fetch-Site), the code,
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
 *      bearer and basic apart, the RIGHTMOST X-Forwarded-For only behind a trusted (private) proxy.
 *   8. App logs: stored, the newest 20 kept, checks.
 *   9. Atomic writes: a write that dies before its rename leaves nothing; a cut-off body leaves nothing; at restart
 *      tmp/ is emptied, a missing summary is made again, trip.json rebuilt.
 *  10. The web page: Basic auth, the security headers, the trip list, the trip page (SVG charts, the track, G-G), /cars,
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
const AUTH = 'Basic ' + Buffer.from('owner:' + PASS).toString('base64');
const LOGS = [];       // every log line of every server started here (the privacy canary reads them)

function envFor(dir, extra) {
    return Object.assign({ RECV_DATA: dir, RECV_UI_PASS: PASS, PORT: '0', RECV_HOST: '127.0.0.1' }, extra || {});
}
async function startServer(dir, extraEnv, over) {
    const srv = await R.start({ env: envFor(dir, extraEnv), over: Object.assign({ now }, over || {}), sink: (line) => LOGS.push(line) });
    return srv;
}

/**
 * One HTTP request: { method, path, headers, body (Buffer|string), agent, ip (X-Forwarded-For) } ->
 * { status, headers, buf, text, json, reused }. Rejects on a socket error.
 */
function request(srv, o) {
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
    await refuse({ RECV_DATA: dir, PORT: '0', RECV_HOST: '127.0.0.1' }, /RECV_UI_PASS/, 'no RECV_UI_PASS');
    await refuse(envFor(dir, { RECV_UI_PASS: 'short-11chr' }), /RECV_UI_PASS.*; got 11 characters$/, 'RECV_UI_PASS under 12 characters (says how many it got: a "$" eaten by Compose shows)');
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
    const s = await R.start({ env: envFor(dir, { RECV_TZ: 'Europe/Moscow', RECV_UI_PASS: 'x'.repeat(12) }), sink: () => {} });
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
    ok(p.ok && p.rows.length === 600 && p.cols.length === 65 && p.cols.join(',') === F.LEAD_COLS.concat(F.KEYS).join(',') && !p.warnings.length,
        '2 the car\'s segment parses with the real rec_format (600 rows, 65 columns, no warnings)', p.error);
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
    ok(r.status === 401 && /Basic/.test(r.headers['www-authenticate'] || ''), '3 opening it needs the owner\'s login (401)', r.status);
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
    const ui = await get(srv, '/', { ip: '10.5.5.5' });
    ok(ui.status === 200, '7 the web page from that address still works (bearer and basic are apart)', ui.status);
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
    for (let i = 0; i < 20; i++) {
        await request(srv, { path: '/', headers: { authorization: 'Basic ' + Buffer.from('owner:wrong-' + i).toString('base64') }, ip: '10.9.0.1' });
    }
    const uiBlocked = await get(srv, '/', { ip: '10.9.0.1' });
    const apiThere = await ping(TOK, '10.9.0.1');
    ok(uiBlocked.status === 429 && /неверных паролей/.test(uiBlocked.text) && apiThere.status === 200, '7 20 wrong passwords: the page blocked 15 min for that address, the car\'s API not', uiBlocked.status + ' ' + apiThere.status);
    const noCred = [];
    for (let i = 0; i < 30; i++) noCred.push((await request(srv, { path: '/', ip: '10.9.0.2' })).status);
    const thenOk = await get(srv, '/', { ip: '10.9.0.2' });
    ok(noCred.every((x) => x === 401) && thenOk.status === 200, '7 asking without a login (the browser\'s first try) is never a failure', thenOk.status);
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
    ok(r.status === 401 && /Basic realm="Cat Clusters"/.test(r.headers['www-authenticate'] || '') && r.text.indexOf(trip) < 0, '10 the page needs the login (401, no trip shown)', r.status);
    r = await request(srv, { path: '/t/' + CAR + '/' + trip + '.csv' });
    ok(r.status === 401 && r.text.indexOf('speed_kmh') < 0, '10 ... the downloads too', r.status);
    r = await request(srv, { path: '/', headers: { authorization: 'Basic ' + Buffer.from('owner:' + PASS + 'x').toString('base64') } });
    ok(r.status === 401, '10 a wrong password: 401', r.status);
    r = await request(srv, { path: '/', headers: { authorization: 'Basic ' + Buffer.from('admin:' + PASS).toString('base64') } });
    ok(r.status === 401, '10 a wrong user: 401', r.status);
    r = await get(srv, '/');
    ok(r.status === 200 && r.text.indexOf('href="/t/' + CAR + '/' + trip + '"') > 0 && /15\.12\.2026 08:30/.test(r.text) && /пропущены 2/.test(r.text) &&
        /Макс\. км\/ч/.test(r.text) && /Длительность/.test(r.text) && /<html lang="ru">/.test(r.text), '10 the trip list: the trip, its start in RECV_TZ, the missing segment, Russian', r.status);
    ok(secHeaders(r.headers), '10 the security headers on the page (CSP, Referrer-Policy same-origin, nosniff, DENY, no-store, HSTS a year: SEC4)', JSON.stringify(r.headers));
    const api = await request(srv, { path: '/api/v1/ping', headers: { authorization: 'Bearer ' + key } });
    const unauth = await request(srv, { path: '/' });
    ok(secHeaders(api.headers) && secHeaders(unauth.headers), '10 ... and on the API and the 401 page');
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
            if (bitsW.every((b, j) => b === bitsG[j]) && got[3].length === 16) freshOk++;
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
    ok(exFresh.length === 2400 && exFresh.every((f, i) => /^0x[0-9a-f]{16,}$/.test(f) && f.slice(2) === plFresh[i]) && plFresh.every((f) => /^[0-9a-f]{16}$/.test(f)),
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
    const srv = await R.start({ env: envFor(dir), sink: () => {} });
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
        http.get({ host: '127.0.0.1', port: srv.port, path: p, headers: { authorization: AUTH } }, (res) => {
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
    'COPY server/web/index.html server/web/vite.config.ts server/web/tsconfig.json server/web/components.json ./',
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
        const b = sh('docker', ['build', '-q', '-f', dockerfile, '-t', tag, ctx], { env });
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

module.exports = { segment, upload, startServer, request, get, formPost, pairCar, newKey, shaHex, tripName, envFor };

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
    } finally {
        rmAll();
    }
    console.log((failed ? 'FAIL' : 'ok') + ' receiver_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
