'use strict';
/**
 * ui_check.js - checks the new web page's server side (server/lib/ui_web.js): the real server/receiver.js in this
 * process, over real HTTP on 127.0.0.1, with segments made by the real shared/rec_format.js (tools/receiver_check.js'
 * helpers). The page itself (server/web, React) is not run here: its built files are stood in for by a small dist/.
 *
 *   node tools/ui_check.js [--verbose]
 *
 *   1. Behind the owner's Basic login: every /ui path, JSON or page, answers 401 without it.
 *   2. The files: /ui/ and every screen give dist/index.html with its own Content-Security-Policy (script-src 'self',
 *      nothing from elsewhere) and no-store; /ui/assets/<file> is cached for a year; anything else under /ui is 404 (path
 *      traversal, a file type it does not serve, a screen it does not have); without dist/ /ui/ says how to build it (503).
 *   3. The data: /ui/api/app, trips, trip (numbers, the charts' columns, G-G, the report), cars, records, tg.
 *   4. The track as metres from its own corner: no latitude or longitude in the trip's JSON but the one «на карте» link;
 *      the list's little pictures (/ui/api/thumbs): 48 speeds and a shape in 0..100, no coordinate at all.
 *   5. The buttons: the very forms of the old pages; their redirect carries the message code the page reads back
 *      (?m=approved -> the text), and a code it does not know is never echoed.
 *   6. The old pages: unchanged but for the header's «Новый вид» link (only when dist/ is there), still no script.
 *   7. GET only: a POST or a PUT to /ui/api/... is refused.
 *   8. Privacy: no coordinate in the server's log.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RC = require(path.join(ROOT, 'tools', 'receiver_check.js'));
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

async function start(dir, webDir) {
    const R = require(path.join(ROOT, 'server', 'receiver.js'));
    return R.start({
        env: RC.envFor(dir, { RECV_WEB_DIR: webDir }),
        over: { reportFirstMs: 10 * 3600000, reportHook: (h) => { HOOK = h; } },
        sink: (line) => LOGS.push(line)
    });
}

/** One finished trip of n segments at 10 Hz, its clock set. */
async function trip(srv, key, name, n) {
    const now = Date.now();
    const off = now - 3600000 - MONO;
    for (let seq = 0; seq < n; seq++) {
        const s = RC.segment({ car: CAR, trip: name, seq, tripMono0: MONO, mono0: MONO + seq * 60000, off, final: seq === n - 1 });
        const r = await RC.upload(srv, key, s);
        if (r.status !== 201) throw new Error('upload ' + r.status + ' ' + r.text);
    }
}

const get = (srv, p) => RC.get(srv, p);
const noAuth = (srv, p, method) => RC.request(srv, { method: method || 'GET', path: p });

async function main() {
    const t0 = Date.now();
    const dir = tmpDir();
    const web = fakeDist();
    const srv = await start(dir, web);
    try {
        /* 1. the login */
        for (const p of ['/ui/', '/ui/cars', '/ui/api/app', '/ui/api/trips', '/ui/api/trip?car=' + CAR + '&trip=x', '/ui/api/cars', '/ui/api/records', '/ui/api/tg', '/ui/assets/index-abc123.js']) {
            const r = await noAuth(srv, p);
            ok(r.status === 401 && /basic/i.test(String(r.headers['www-authenticate'])), '1 without the login: ' + p + ' -> 401', r.status);
        }

        /* 2. the files */
        let r = await get(srv, '/ui/');
        const csp = String(r.headers['content-security-policy'] || '');
        ok(r.status === 200 && /^text\/html/.test(r.headers['content-type']) && r.text.indexOf('<div id="root">') > 0, '2 /ui/: dist/index.html as text/html', r.status + ' ' + r.headers['content-type']);
        ok(/script-src 'self'/.test(csp) && /default-src 'none'/.test(csp) && /connect-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/https?:|\*/.test(csp),
            '2 ... its CSP: scripts, styles and data from this site only, never framed', csp);
        ok(/no-store/.test(String(r.headers['cache-control'])) && r.headers['x-frame-options'] === 'DENY' && r.headers['x-content-type-options'] === 'nosniff', '2 ... no-store, DENY, nosniff', JSON.stringify(r.headers));
        for (const p of ['/ui/t/' + CAR + '/20261218-1000-ui0001', '/ui/cars', '/ui/records', '/ui/tg', '/ui/cams']) {
            r = await get(srv, p);
            ok(r.status === 200 && r.text.indexOf('<div id="root">') > 0, '2 the screen ' + p + ' -> index.html (the page routes itself)', r.status);
        }
        r = await get(srv, '/ui');
        ok(r.status === 303 && r.headers.location === '/ui/', '2 /ui -> /ui/', r.status + ' ' + r.headers.location);
        r = await get(srv, '/ui/assets/index-abc123.js');
        ok(r.status === 200 && /^text\/javascript/.test(r.headers['content-type']) && /immutable/.test(String(r.headers['cache-control'])) && r.text === 'console.log(1)',
            '2 /ui/assets/<hashed>.js: the file, cached for a year', r.status + ' ' + r.headers['cache-control']);
        r = await get(srv, '/ui/favicon.svg');
        ok(r.status === 200 && r.headers['content-type'] === 'image/svg+xml', '2 /ui/favicon.svg', r.status);
        for (const p of ['/ui/assets/..%2f..%2f..%2fserver%2freceiver.js', '/ui/assets/../index.html', '/ui/assets/secret.map', '/ui/.env', '/ui/assets/.env',
            '/ui/index.html', '/ui/assets/missing-1.js', '/ui/nope', '/ui/t/' + CAR, '/ui/t/../../etc/passwd', '/ui/api/unknown', '/ui/assets/']) {
            r = await get(srv, p);
            ok(r.status === 404, '2 not served: ' + p + ' -> 404', r.status + ' ' + r.text.slice(0, 80));
        }

        /* 3. the data */
        const key = RC.newKey();
        await RC.pairCar(srv, CAR, key);
        await trip(srv, key, '20261218-1000-ui0001', 3);
        await trip(srv, key, '20261218-1200-ui0002', 1);
        r = await get(srv, '/ui/api/app');
        ok(r.status === 200 && /^application\/json/.test(r.headers['content-type']) && r.json && r.json.built === true && r.json.modules && r.json.modules.reports === true &&
            typeof r.json.tz === 'string' && typeof r.json.version === 'string' && r.json.pending === 0, '3 /ui/api/app: version, zone, modules, pairings waiting', r.text);
        ok(/no-store/.test(String(r.headers['cache-control'])), '3 ... JSON is no-store too', r.headers['cache-control']);
        r = await get(srv, '/ui/api/trips');
        const tl = r.json && r.json.trips;
        ok(r.status === 200 && tl && tl.length === 2 && tl[0].trip === '20261218-1200-ui0002' && tl[1].segs === 3 && tl[1].final === true && typeof tl[1].km === 'number' &&
            tl[1].max && typeof tl[1].max.speed === 'number' && r.json.disk && r.json.disk.max > 0 && r.json.total === 2, '3 /ui/api/trips: newest first, segments, km, maxima, disk', r.text.slice(0, 300));
        const days = r.json && r.json.days;
        ok(Array.isArray(days) && days.length === 14 && days.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.day)) && days[13].n === 2 && days[13].km > 0 &&
            typeof r.json.month.moving_ms === 'number' && r.json.month.trips === 2, '3 ... the last 14 days in RECV_TZ (today: both trips), the month\'s time moving', JSON.stringify(days && days.slice(-2)));
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=20261218-1000-ui0001');
        const tj = r.json;
        ok(r.status === 200 && tj && tj.view && tj.view.segs === 3 && tj.view.timeKnown === true && tj.view.max.speed > 90 && tj.cols === 600 && tj.off !== null,
            '3 /ui/api/trip: the numbers', r.text.slice(0, 300));
        const speed = tj && tj.data && tj.data.speed_kmh;
        const cols = speed ? (speed.v || speed.hi) : [];
        ok(tj && Array.isArray(tj.charts) && tj.charts[0].title === 'Скорость' && speed && cols.length === 600 && cols.filter((x) => x !== null).length > 100 &&
            tj.charts.every((c) => c.series.every((s) => tj.data[s.key])), '3 ... the charts and every charted column (600 columns)', tj && JSON.stringify(tj.charts).slice(0, 200));
        ok(tj && tj.gg && tj.gg.n === 40 && Object.keys(tj.gg.cells).length > 0, '3 ... the G-G grid', tj && JSON.stringify(tj.gg).slice(0, 100));
        ok(tj && tj.files && tj.files.csv === '/t/' + CAR + '/20261218-1000-ui0001.csv' && tj.files.gpx === '/t/' + CAR + '/20261218-1000-ui0001.gpx', '3 ... the downloads are the old ones', tj && JSON.stringify(tj.files));
        ok(tj && tj.report && (tj.report.state === 'wait' || tj.report.state === 'computing'), '3 ... the report: not yet', tj && JSON.stringify(tj.report));
        await HOOK.sweep();
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=20261218-1000-ui0001');
        ok(r.json && r.json.report && r.json.report.state === 'ok' && Array.isArray(r.json.report.runs) && typeof r.json.report.tg === 'string' && /^Сообщение в Telegram/.test(r.json.report.tg),
            '3 ... the report after a sweep: runs, the Telegram line', r.json && JSON.stringify(r.json.report).slice(0, 300));
        r = await get(srv, '/ui/api/trip?car=' + CAR + '&trip=20261218-1000-ui0001&more=1');
        ok(r.status === 200 && r.json && Array.isArray(r.json.others) && r.json.others.length > 0 && r.json.others.every((c) => c.series.every((s) => r.json.data[s.key])) && !r.json.track,
            '3 ...&more=1: the other sensors\' charts and their columns only', r.text.slice(0, 200));
        for (const q of ['car=' + CAR + '&trip=20261218-9999-none01', 'car=' + CAR + '&trip=..%2f..%2fkeys', 'car=CAR&trip=20261218-1000-ui0001', 'trip=20261218-1000-ui0001', 'car=' + CAR]) {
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
        ok(!/48\.8|2\.29/.test(noLink) && /^https:\/\/www\.openstreetmap\.org\/\?mlat=48\.8/.test(String(tt && tt.osm)), '4 ... the coordinates only in the «на карте» link', (noLink.match(/.{20}48\.8.{20}/) || [''])[0]);

        r = await get(srv, '/ui/api/thumbs?car=' + CAR + '&trips=20261218-1000-ui0001,20261218-1200-ui0002');
        const th = r.json && r.json['20261218-1000-ui0001'];
        ok(r.status === 200 && th && Array.isArray(th.speed) && th.speed.length === 48 && th.speed.filter((x) => x !== null).length > 30 && Math.max(...th.speed) > 90 &&
            Array.isArray(th.track) && th.track.length >= 2 && th.track.length <= 65 && th.track.every((p) => Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= 100 && p[1] <= 100) &&
            r.json['20261218-1200-ui0002'] && !/48\.8|2\.29/.test(r.text), '4 /ui/api/thumbs: 48 speeds, the shape in 0..100, no coordinate', r.text.slice(0, 200));
        const again = await get(srv, '/ui/api/thumbs?car=' + CAR + '&trips=20261218-1000-ui0001');
        ok(again.json && JSON.stringify(again.json['20261218-1000-ui0001']) === JSON.stringify(th), '4 ... the same from memory the second time', again.text.slice(0, 100));
        for (const q of ['car=CAR&trips=20261218-1000-ui0001', 'car=' + CAR + '&trips=..%2fkeys', 'car=' + CAR + '&trips=20261218-1000-ui0001,bad/x']) {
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
        r = await get(srv, '/ui/api/cars?m=approved');
        ok(r.json && r.json.message === 'Машина подключена. Сопряжение закрыто.' && r.json.pending.length === 0 && r.json.left === 0, '5 ... /ui/api/cars?m=approved: its text, nothing waiting', r.text.slice(0, 200));
        r = await RC.formPost(srv, '/cars/approve', { id: 'abcdef0123456789' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
        ok(r.status === 403, '5 ... a button from another site is refused as before', r.status);
        for (const m of ['%3Cscript%3E', 'constructor', '__proto__', 'toString']) {
            r = await get(srv, '/ui/api/cars?m=' + m);
            const t = await get(srv, '/ui/api/tg?m=' + m);
            ok(r.json && r.json.message === null && t.json && t.json.message === null, '5 a code it does not know is never echoed: ' + m, r.text.slice(0, 100) + ' | ' + t.text.slice(0, 100));
        }
        r = await RC.formPost(srv, '/tg/code');
        ok(r.status === 303 && /^\/tg\?m=/.test(r.headers.location), '5 «Получить код» as the page sends it', r.status + ' ' + r.headers.location);

        /* 6. the old pages */
        r = await get(srv, '/');
        ok(r.status === 200 && /<a href="\/cars">Машины и сопряжение<\/a><a href="\/ui\/">Новый вид<\/a><\/header>/.test(r.text) && r.text.indexOf('<script') < 0,
            '6 the old trip list: «Новый вид» last in the header, still no script', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
        r = await get(srv, '/t/' + CAR + '/20261218-1000-ui0001');
        ok(r.status === 200 && r.text.indexOf('<script') < 0 && /<svg/.test(r.text), '6 the old trip page: SVG, no script', r.status);

        /* 7. GET only */
        for (const m of ['POST', 'PUT', 'DELETE']) {
            r = await RC.request(srv, { method: m, path: '/ui/api/trips', headers: { authorization: 'Basic ' + Buffer.from('owner:correct horse battery').toString('base64'), 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port }, body: '' });
            ok(r.status === 405, '7 ' + m + ' /ui/api/trips -> 405', r.status);
        }
    } finally {
        await srv.close();
    }

    /* without dist/: the old pages as they were, /ui/ says how to build it */
    const dir2 = tmpDir();
    const srv2 = await start(dir2, path.join(tmpDir(), 'none'));
    try {
        let r = await get(srv2, '/ui/');
        ok(r.status === 503 && /Новый вид не собран/.test(r.text) && /npm run build/.test(r.text), '2 without dist/: /ui/ 503 says how to build it', r.status);
        r = await get(srv2, '/ui/cars');
        ok(r.status === 503, '2 ... every screen the same', r.status);
        r = await get(srv2, '/ui/api/trips');
        ok(r.status === 200 && r.json && Array.isArray(r.json.trips), '2 ... the data still answers', r.status);
        r = await get(srv2, '/');
        ok(r.status === 200 && r.text.indexOf('Новый вид') < 0 && /<a href="\/cars">Машины и сопряжение<\/a><\/header>/.test(r.text), '6 without dist/: the old header exactly as before', (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0]);
    } finally {
        await srv2.close();
    }

    /* 8. privacy */
    const coord = LOGS.filter((l) => /48\.8[0-9]|2\.29[0-9]/.test(l));
    ok(LOGS.length > 0 && !coord.length, '8 no coordinate in ' + LOGS.length + ' log lines', coord[0]);

    TMP.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
    console.log((failed ? 'FAIL' : 'ok') + ' ui_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

main();
