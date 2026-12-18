'use strict';
/**
 * ui_check.js - checks the web page's server side (server/lib/ui_web.js and the modules' data): the real
 * server/receiver.js in this process, over real HTTP on 127.0.0.1, with segments made by the real shared/rec_format.js
 * (tools/receiver_check.js' helpers). The page itself (server/web, React) is not run here: its built files are stood in
 * for by a small dist/.
 *
 *   node tools/ui_check.js [--verbose]
 *
 *   1. Behind the owner's Basic login: every screen, JSON and file answers 401 without it.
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
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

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
const COORD = /48\.8[0-9]|2\.29[0-9]|10\.00[0-9]{2}/;
const AUTH = 'Basic ' + Buffer.from('owner:correct horse battery').toString('base64');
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
    fs.writeFileSync(path.join(d, '.env'), 'X=1');
    return d;
}

async function start(dir, extraEnv) {
    const R = require(path.join(ROOT, 'server', 'receiver.js'));
    return R.start({
        env: RC.envFor(dir, extraEnv || {}),
        over: { reportFirstMs: 10 * 3600000, reportHook: (h) => { HOOK = h; }, raceboxFirstMs: 10 * 3600000 },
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

function upFile(srv, name, data) {
    const b = '----uicheck' + crypto.randomBytes(6).toString('hex');
    const body = Buffer.concat([Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="file"; filename="' + name + '"\r\nContent-Type: text/csv\r\n\r\n'), Buffer.from(data), Buffer.from('\r\n--' + b + '--\r\n')]);
    return RC.request(srv, { method: 'POST', path: '/racebox/upload', body, headers: { authorization: AUTH, 'content-type': 'multipart/form-data; boundary=' + b, origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' } });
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

async function main() {
    const t0 = Date.now();
    const dir = tmpDir();
    const web = fakeDist();
    const srv = await start(dir, { RECV_WEB_DIR: web });
    const T1 = '20261218-1000-ui0001', T2 = '20261218-1200-ui0002', T3 = '20261218-0700-ui0003';
    const QRU = { ok: 'совпало', low: 'неточно', clock: 'по часам машины', bad: 'не совпало' };
    try {
        /* 1. the login */
        for (const p of ['/', '/cars', '/cams', '/racebox', '/ui/', '/ui/api/app', '/ui/api/trips', '/ui/api/trip?car=' + CAR + '&trip=x', '/ui/api/cars', '/ui/api/records', '/ui/api/tg',
            '/ui/api/cams', '/ui/api/racebox', '/ui/api/racebox/file?car=' + CAR + '&id=x', '/ui/assets/index-abc123.js']) {
            const r = await noAuth(srv, p);
            ok(r.status === 401 && /basic/i.test(String(r.headers['www-authenticate'])), '1 without the login: ' + p + ' -> 401', r.status);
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
        const noLink = JSON.stringify(Object.assign({}, tj, { track: Object.assign({}, tt, { osm: null }) }));
        ok(!COORD.test(noLink) && /^https:\/\/www\.openstreetmap\.org\/\?mlat=48\.8/.test(String(tt && tt.osm)), '4 ... the coordinates only in the «на карте» link', (noLink.match(/.{20}48\.8.{20}/) || [''])[0]);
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
        const cookie = String((r.headers['set-cookie'] || [])[0] || '');
        ok(isOld(r) && /^cc_view=old;/.test(cookie) && /HttpOnly/.test(cookie) && /SameSite=Lax/.test(cookie) && /Path=\//.test(cookie),
            '6 /?old=1: the old trip list, the wish kept in a cookie', r.status + ' ' + cookie);
        ok(/<a href="\/cars">Машины и сопряжение<\/a><a href="\/\?old=0">Новый вид<\/a><\/header>/.test(r.text) && r.text.indexOf('<script') < 0,
            '6 ... «Новый вид» last in its header (-> /?old=0), still no script', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
        for (const p of ['/t/' + CAR + '/' + T1, '/cams', '/racebox', '/records', '/tg', '/cars']) {
            r = await get(srv, p, { cookie: 'x=1; cc_view=old' });
            ok(isOld(r) && r.text.indexOf('<script') < 0, '6 ... with the cookie ' + p + ' is the old page', r.status + ' ' + r.text.slice(0, 80));
        }
        r = await get(srv, '/?old=0', { cookie: 'cc_view=old' });
        ok(isPage(r) && /^cc_view=;.*Max-Age=0/.test(String((r.headers['set-cookie'] || [])[0] || '')), '6 /?old=0: the page again, the cookie cleared', r.status + ' ' + r.headers['set-cookie']);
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
        ok(rt && rt.pts.length > 100 && rt.pts.every((p) => Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0) && !COORD.test(JSON.stringify(Object.assign({}, rf, { track: Object.assign({}, rt, { osm: null }) }))),
            '9 ... its track in metres, no coordinate but the map link', rt && JSON.stringify(rt.pts.slice(0, 2)));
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
            ok(isOld(r) && r.text.indexOf('Новый вид') < 0 && /<a href="\/cars">Машины и сопряжение<\/a><\/header>/.test(r.text) && !r.headers['set-cookie'], '6 ' + label + ': / is the old list, its header as before', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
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

    /* 10. privacy */
    const coord = LOGS.filter((l) => COORD.test(l));
    ok(LOGS.length > 0 && !coord.length, '10 no coordinate in ' + LOGS.length + ' log lines', coord[0]);

    TMP.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
    console.log((failed ? 'FAIL' : 'ok') + ' ui_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

main();
