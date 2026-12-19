'use strict';
/**
 * rec_e2e_check.js - the trip recorder «Самописец» (Cat Clusters 0.29.0) from the car's signals to the owner's web page,
 * every real part in one process: the car's TripRecorder (shared/recorder.js) on the real SignalHub with the real
 * RecStore and Uploader, an HTTPS front with a test certificate (as Caddy is on the VPS) and the real receiver
 * (server/receiver.js) behind it on 127.0.0.1.
 *
 *   node tools/rec_e2e_check.js [--verbose]
 *
 * The story:
 *   1. The app starts with the recorder off: idle (no folder, no timer, no GPS watch), the page says so.
 *   2. The owner switches it on; opens pairing on the server's /cars; types the server in the car; the car shows a
 *      code, /cars shows the same code; «Принять»; the car is paired.
 *   3. A 3-minute drive on a virtual clock: frozen SOME/IP structs as the car sends them (speed, rpm, G, boost, torque,
 *      gear, temperatures, tyres, the position from Positioning and GPSData...), the engine unit's values through the
 *      recorder's hooks as hud.js's one poller asks for them; the head unit's clock is set 20 s in (a cold boot);
 *      «Отправить сейчас» at 100 s; the car switches off at 175 s. Segments land on the flash and go up as they come.
 *      The car's clock (shared/car_clock.js, 0.30.0: made in the same pass, its KombiIF field in the one subscription)
 *      hears the cluster's time, UTC+3, every 10 s: taken once the head unit's clock is set, so the segments after it
 *      carry tz_min 180 and the one before none; the page says its times by it.
 *   4. On the server: the trip, its merged CSV (every row and cell the car wrote, utc back-filled for the segment
 *      before the clock was set), the Excel CSV, the GPX (a point for each fresh position), the trip page, the app log.
 *   5. The page's lines (page_recorder.js, in Russian) at each step; the key, the positions and the place names never
 *      in a log line (car or server), the view or the page.
 *   I1 (0.31.0 integration): the drive starts with a 0-100 from standing; the process's run timer (shared/runs.js, on the
 *      same hub, made in the same pass, wired as main.js wires it: onRun -> recorder.addRun) times it, and the
 *      segment's meta.runs, as the car wrote it and as the receiver stored it, is that run: the same kind, time,
 *      samples, rate, longest gap, quality, drive mode and gears as the car's 'sig run 0-100' log line.
 *   E9 (0.33.0): the same drive (at a synthetic place) once more on two fresh receivers, the recorder made as before and
 *      as main.js makes it now (TripRecorder.uplink, then opts.store + opts.uplink): the receivers stored the same bytes
 *      (the SHA-256 lists of the segments equal).
 * The receiver needs Node 20 or later: under an older Node (node:8.16.2) it runs in a child process of RECV_NODE (a
 * Node 20+ binary), or the check says it is skipped. E2E_RECV=child runs it that way on a new Node too.
 * One line per check ("ok", "FAIL"), exit 1 on any failure, an uncaught exception or an unhandled rejection.
 * Node 8 or later: ES2017 and Node 8 APIs only. Data and certificates in a temporary folder, removed afterwards.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const cp = require('child_process');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const KIT = path.join(ROOT, 'kit', 'runtime');
// the car's layout: a shared file's require('./kit/x') is kit/runtime/x here
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const F = require(path.join(SHARED, 'rec_format.js'));
const RecStore = require(path.join(SHARED, 'rec_store.js'));
const RecSignals = require(path.join(SHARED, 'rec_signals.js'));
const TripRecorder = require(path.join(SHARED, 'recorder.js'));
const Uploader = require(path.join(SHARED, 'rec_upload.js'));
const SignalHub = require(path.join(SHARED, 'signal_hub.js'));
const PR = require(path.join(SHARED, 'page_recorder.js'));
const CarClock = require(path.join(SHARED, 'car_clock.js'));
const Runs = require(path.join(SHARED, 'runs.js'));
const i18n = require(path.join(KIT, 'i18n.js'));
const testPki = require(path.join(__dirname, 'lib', 'test_pki.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

const HOST = 'rec.test';
const PASS = 'e2e-owner-password-1';
const KEY_BYTES = Buffer.from('5eed0f0e2e0c0ffee0ddba11fa11c0de0123456789abcdeffedcba9876543210', 'hex');
const KEY = Uploader.urlB64(KEY_BYTES);                 // the canary: never in a log line, the view or the page
const KEY_SHA = crypto.createHash('sha256').update(KEY).digest('hex');
const MACHINE_ID = '3e5a1c0f9d8b4a6e8f7c6b5a4d3c2b1a';
const CAR = F.carIdFromMachine(MACHINE_ID);
const BOOT = '6f1c0a52-8d1e-4c33-9a43-1b2e3f4a5b6c';
const CITY = 'CANARY-CITY';                             // a place name in Positioning: never in a log
const LAT0 = 55.751244, LON0 = 37.618423;               // the route stays within 55.75x / 37.61x-37.63x
const GEO_RE = /55\.7[56]\d|37\.6[123]\d/;
const COLD_WALL = Date.UTC(2023, 7, 18, 6, 0, 0);       // a cold boot's clock (untrusted)
const SET_WALL = Date.UTC(2026, 11, 15, 8, 30, 0);      // the clock once set, 20 s into the drive
const IF = RecSignals.IF;

/* ---------------- helpers ---------------- */

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why !== undefined ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why !== undefined ? ': ' + why : '')); }
}
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });
const WATCHDOG = setTimeout(() => { console.log('FAIL the check did not end in 180 s'); process.exit(1); }, 180000);
if (WATCHDOG.unref) WATCHDOG.unref();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async (n) => { for (let i = 0; i < (n || 8); i++) await new Promise((r) => setImmediate(r)); };
async function waitFor(cond, ms) {
    const until = Date.now() + (ms || 5000);
    for (;;) {
        let v = false;
        try { v = cond(); } catch (e) { v = false; }
        if (v) return true;
        if (Date.now() >= until) return false;
        await sleep(5);
    }
}
function rmrf(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) {
        fs.readdirSync(p).forEach((n) => rmrf(path.join(p, n)));
        try { fs.rmdirSync(p); } catch (e) { /* best effort */ }
    } else { try { fs.unlinkSync(p); } catch (e) { /* best effort */ } }
}
function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach((k) => deepFreeze(o[k])); }
    return o;
}
const ls = (d) => { try { return fs.readdirSync(d).sort(); } catch (e) { return []; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
/** No key, no position, no place name, no password in this text (the privacy canary, R4). */
// (an ISO time's seconds, "...:37.616Z", are no position: taken out before GEO_RE looks; a run at hh:mm:37.6 failed once)
const clean = (s) => s.indexOf(KEY) < 0 && s.indexOf(KEY_SHA) < 0 && !GEO_RE.test(s.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '')) && s.indexOf(CITY) < 0 && s.indexOf(PASS) < 0;
const firstDirty = (lines) => lines.filter((s) => !clean(s)).slice(0, 2).map((s) => s.slice(0, 160)).join(' | ');

/* ---------------- the car: the virtual clock, SOME/IP, the kit's settings and log ---------------- */

/** The recorder's clock: mono, wall and /proc/uptime move together; the wall can be set (a jump), timers fire in order. */
function vclock() {
    const c = { mono: 5000000, wall: COLD_WALL, upt: 42, timers: new Map(), seq: 0 };
    const add = (fn, ms, every) => {
        const id = ++c.seq;
        c.timers.set(id, { at: c.mono + Math.max(0, Number(ms) || 0), ms: Math.max(1, Number(ms) || 0), fn, every });
        return { id, unref() { return this; }, ref() { return this; } };
    };
    c.setInterval = (fn, ms) => add(fn, ms, true);
    c.setTimeout = (fn, ms) => add(fn, ms, false);
    c.clearInterval = (h) => { if (h) c.timers.delete(h.id); };
    c.clearTimeout = c.clearInterval;
    c.now = () => c.wall;
    c.monoFn = () => c.mono;
    c.uptime = () => c.upt;
    const step = (d) => { c.mono += d; c.wall += d; c.upt += d / 1000; };
    c.go = (ms) => {
        const end = c.mono + ms;
        for (let g = 0; g < 1e6; g++) {
            let best = null, bid = 0;
            c.timers.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bid))) { best = t; bid = id; } });
            if (!best) break;
            if (best.at > c.mono) step(best.at - c.mono);
            if (best.every) best.at = c.mono + best.ms; else c.timers.delete(bid);
            best.fn();
        }
        if (end > c.mono) step(end - c.mono);
    };
    c.intervals = () => Array.from(c.timers.values()).filter((t) => t.every).length;
    return c;
}

/** kit/runtime/signals.js as far as the hub uses it: one native queue, a watch = init, availability, a subscribe per field. */
function fakeSignals() {
    const S = { h: {}, watches: {}, order: [], chain: Promise.resolve() };
    const native = (fn) => {
        const run = () => new Promise((res, rej) => setImmediate(() => { try { res(fn()); } catch (e) { rej(e); } }));
        const p = S.chain.then(run, run);
        S.chain = p.then(() => null, () => null);
        return p;
    };
    S.watch = (iface, inst, h) => {
        S.watches[iface] = (S.watches[iface] || 0) + 1;
        S.order.push(iface);
        const res = { iface, available: false, proxy: null, error: null, shutdown: () => Promise.resolve() };
        return native(() => ({ getValue: () => Promise.reject(new Error('no getter here')) })).then((proxy) => {
            res.proxy = proxy;
            return native(() => null);
        }).then(() => Promise.all(Object.keys(h).map((f) => native(() => f)))).then(() => {
            S.h[iface] = h;
            res.available = true;
            return res;
        });
    };
    S.deliver = (iface, field, v) => { const h = S.h[iface]; if (h && typeof h[field] === 'function') h[field](deepFreeze(v)); };
    S.call = () => Promise.reject(new Error('no UDS here'));
    S.on = () => Promise.resolve();
    S.onAvailable = () => Promise.resolve();
    S.loadConfig = () => ({ fields: {} });
    S.hasNative = () => true;
    return S;
}

function fakeSettings(v) {
    const s = { v: Object.assign({}, v), fns: [] };
    s.get = (k) => s.v[k];
    s.set = (k, x) => { s.v[k] = x; s.fns.slice().forEach((fn) => fn(k, x)); };
    s.onChange = (fn) => { s.fns.push(fn); };
    return s;
}

/* ---------------- the receiver (in this process, or a child of RECV_NODE) and the HTTPS front ---------------- */

const NODE_MAJOR = parseInt(String(process.versions.node).split('.')[0], 10);
const RECEIVER = path.join(ROOT, 'server', 'receiver.js');
const CHILD_SRC = [
    "'use strict';",
    'const R = require(process.argv[1]);',
    "R.start({ env: process.env, sink: (l) => process.stdout.write('LOG ' + l) }).then((s) => {",
    "    process.stdout.write('PORT ' + s.port + '\\n');",
    "    process.on('SIGTERM', () => s.close().then(() => process.exit(0)));",
    "}, (e) => { process.stdout.write('FAILED ' + String(e && (e.code || e.message) || e) + '\\n'); process.exit(1); });",
].join('\n');

/** -> { port, close(), lines: [log lines], mode } or null (no Node 20+ for it). */
async function startReceiver(env, lines) {
    const child = process.env.E2E_RECV === 'child' || NODE_MAJOR < 20;
    if (!child) {
        const R = require(RECEIVER);
        const srv = await R.start({ env, sink: (l) => lines.push(String(l)) });
        return { port: srv.port, close: () => srv.close(), mode: 'in this process (Node ' + process.versions.node + ')' };
    }
    const node = process.env.RECV_NODE || (NODE_MAJOR >= 20 ? process.execPath : null);
    if (!node) return null;
    const ch = cp.spawn(node, ['-e', CHILD_SRC, RECEIVER], { env: Object.assign({ PATH: process.env.PATH || '' }, env), stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', port = null, gone = false, why = '';
    ch.on('error', (e) => { gone = true; why = String(e && e.code || e); });
    ch.on('exit', () => { gone = true; });
    ch.stderr.on('data', (d) => { why += String(d).slice(0, 300); });
    ch.stdout.on('data', (d) => {
        buf += String(d);
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const ln = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (ln.indexOf('LOG ') === 0) lines.push(ln.slice(4));
            else if (ln.indexOf('PORT ') === 0) port = parseInt(ln.slice(5), 10);
            else if (ln.indexOf('FAILED ') === 0) why = ln;
        }
    });
    await waitFor(() => port || gone, 15000);
    if (!port) { try { ch.kill(); } catch (e) { /* gone */ } throw new Error('the receiver did not start in a child: ' + why); }
    const close = () => new Promise((resolve) => {
        if (gone) { resolve(); return; }
        ch.on('exit', () => resolve());
        try { ch.kill('SIGTERM'); } catch (e) { resolve(); }
    });
    return { port, close, mode: 'in a child process (' + node + ')' };
}

/** Caddy's part: TLS with the test certificate, then the request as it came to the receiver. Counts what the car asks. */
function startFront(pki, recvPort) {
    const front = { seen: [], inFlight: 0, maxInFlight: 0, server: null, port: 0 };
    const server = https.createServer({ key: pki.ok.key, cert: pki.ok.cert }, (req, res) => {
        req.on('error', () => {});
        res.on('error', () => {});
        front.inFlight++;
        front.maxInFlight = Math.max(front.maxInFlight, front.inFlight);
        const p = String(req.url || '').split('?')[0];
        front.seen.push(req.method + ' ' + p);
        let done = false;
        const fin = () => { if (!done) { done = true; front.inFlight--; } };
        res.on('finish', fin);
        res.on('close', fin);
        const preq = http.request({ host: '127.0.0.1', port: recvPort, method: req.method, path: req.url, headers: req.headers, agent: false }, (pres) => {
            pres.on('error', () => {});
            try { res.writeHead(pres.statusCode, pres.headers); } catch (e) { /* gone */ }
            pres.pipe(res);
        });
        preq.on('error', () => { try { res.writeHead(502); res.end(); } catch (e) { /* gone */ } });
        req.pipe(preq);
    });
    server.on('tlsClientError', () => {});
    server.on('error', () => {});
    front.server = server;
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => { front.port = server.address().port; resolve(front); });
    });
}

/** One request to the receiver's page as it is. -> { status, headers, text, buf } */
function webRaw(port, method, p, headers, body) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, agent: false }, (res) => {
            const parts = [];
            res.on('data', (d) => parts.push(d));
            res.on('end', () => { const buf = Buffer.concat(parts); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8') }); });
            res.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(30000, () => req.abort());
        if (body) req.end(body); else req.end();
    });
}

/** The value a Set-Cookie of the answer gives `name`, or null. */
function cookieOf(r, name) {
    const list = [].concat(r.headers['set-cookie'] || []);
    for (let i = 0; i < list.length; i++) {
        const m = /^([^=;]+)=([^;]*)/.exec(list[i]);
        if (m && m[1] === name) return m[2];
    }
    return null;
}

/**
 * The owner's session on the receiver at port (Receiver 0.34.0, the login page): GET /login, POST /login with the
 * form's token and its cookie, then the session's CSRF token from /ui/api/app. Once per port.
 */
const SESS = {};
function webSession(port) {
    if (SESS[port]) return Promise.resolve(SESS[port]);
    const host = '127.0.0.1:' + port;
    let pre = null, tok = '';
    return webRaw(port, 'GET', '/login', { host }).then((g) => {
        pre = cookieOf(g, '__Host-cc_pre');
        const m = /name="_csrf" value="([^"]*)"/.exec(g.text);
        tok = m ? m[1] : '';
        const body = Buffer.from('user=owner&pass=' + encodeURIComponent(PASS) + '&_csrf=' + encodeURIComponent(tok) + '&next=%2F');
        return webRaw(port, 'POST', '/login', {
            host, cookie: '__Host-cc_pre=' + (pre || ''), 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length),
            origin: 'http://' + host, 'sec-fetch-site': 'same-origin'
        }, body);
    }).then((r) => {
        const sid = cookieOf(r, '__Host-cc_sid');
        if (r.status !== 303 || !sid) throw new Error('the owner\'s login: ' + r.status);
        const cookie = '__Host-cc_sid=' + sid;
        return webRaw(port, 'GET', '/ui/api/app', { host, cookie }).then((a) => {
            SESS[port] = { cookie, csrf: JSON.parse(a.text).csrf };
            return SESS[port];
        });
    });
}

/** The owner's browser on the receiver's own page (logged in through the login page, same origin). -> { status, headers, text, buf } */
function web(port, method, p, form) {
    return webSession(port).then((s) => new Promise((resolve, reject) => {
        const body = typeof form === 'string' ? Buffer.from(form) : null;
        const headers = { cookie: s.cookie, host: '127.0.0.1:' + port };
        if (body) {
            headers['content-type'] = 'application/x-www-form-urlencoded';
            headers['content-length'] = String(body.length);
            headers.origin = 'http://127.0.0.1:' + port;
            headers['sec-fetch-site'] = 'same-origin';
            headers['x-csrf-token'] = s.csrf;
        }
        const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, agent: false }, (res) => {
            const parts = [];
            res.on('data', (d) => parts.push(d));
            res.on('end', () => { const buf = Buffer.concat(parts); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8') }); });
            res.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(30000, () => req.abort());
        if (body) req.end(body); else req.end();
    }));
}

/* ---------------- the drive ---------------- */

/** km/h at t s: standing 3 s, a 0-100 (to 105 by 12 s, I1), back to 90 by 30 s, held to 140 s, down to 0 by 170 s. */
function speedAt(t) {
    if (t < 3) return 0;
    if (t < 12) return (t - 3) / 9 * 105;
    if (t < 30) return 105 - (t - 12) / 18 * 15;
    if (t < 140) return 90 + 3 * Math.sin(t / 9);
    if (t < 170) return Math.max(0, 90 * (170 - t) / 30);
    return 0;
}
const rpmAt = (t, on) => (on ? Math.min(6500, 800 + speedAt(t) * 30) : 0);
/** The position: along a heading of 45 degrees, from LAT0 / LON0. */
function posAt(t) {
    let d = 0;
    for (let s = 0; s < t; s += 0.5) d += speedAt(s) / 3.6 * 0.5;
    return { lat: LAT0 + d * Math.SQRT1_2 / 111320, lon: LON0 + d * Math.SQRT1_2 / (111320 * Math.cos(LAT0 * Math.PI / 180)) };
}
const gRaw = (g) => Math.round((g * 9.80665 + 65) / 0.002);
const canRaw = (deg) => Math.round(deg * 3600000 + 2147483648);
/** What the engine unit answers (sensors.js units; boost bar relative, baro kPa). */
const UDS_VALUE = { boost: 0.8, baro: 99.5, intake: 25, fuelPct: 60, oilPressure: 3.4, boostTarget: 1.2, chargeAirTemp: 35, exhaustTemp: 610,
    gearboxOil: 72, batteryVoltage: 14.2, radiatorOutTemp: 80, rearAxleTemp: 45, oilLevel: 5.2 };
const UDS_ORDER = ['boost', 'baro', 'intake', 'fuelPct', 'oilPressure', 'boostTarget', 'chargeAirTemp', 'exhaustTemp', 'gearboxOil', 'batteryVoltage',
    'radiatorOutTemp', 'rearAxleTemp', 'oilLevel'];

/* ---------------- 0. the app's main.js makes the recorder with the engines ---------------- */

const MAIN = path.join(ROOT, 'apps', 'cat_clusters', 'main.js');
const VIRTUAL = path.join(os.tmpdir(), 'rec-e2e-virtual');
let scene = 0;
const stubs = {};
// main.js's requires as the package has them (./kit/x is kit/runtime/x, ./x is shared/x), some of them stand-ins
const resolveBefore = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    if (parent && parent.filename === MAIN) {
        if (Object.prototype.hasOwnProperty.call(stubs, req)) return stubs[req];
        const m = /^\.\/kit\/(.+)$/.exec(req);
        if (m) return resolveBefore.call(this, path.join(KIT, m[1]), parent, isMain, opts);
        if (/^\.\/[a-z_]+$/.test(req)) return resolveBefore.call(this, path.join(SHARED, req.slice(2)), parent, isMain, opts);
    }
    return resolveBefore.call(this, req, parent, isMain, opts);
};
/** A module main.js gets for req: exports, or a file (a broken one). Per scene, so no earlier answer is reused. */
function stub(req, exportsOrFile) {
    if (typeof exportsOrFile === 'string') { stubs[req] = exportsOrFile; return; }
    const id = path.join(VIRTUAL, String(scene), req.slice(2) + '.js');
    const m = new Module(id, null);
    m.filename = id;
    m.loaded = true;
    m.exports = exportsOrFile;
    require.cache[id] = m;
    stubs[req] = id;
}
function forget() {
    delete require.cache[MAIN];
    Object.keys(require.cache).forEach((k) => { if (k.indexOf(VIRTUAL) === 0) delete require.cache[k]; });
    Object.keys(stubs).forEach((k) => { delete stubs[k]; });
}

/**
 * One start of main.js (impl.background, then impl.start with it), with stand-in engines and page and the recorder
 * module given. -> what happened.
 */
let EV = [];
async function runMain(recorderModule, uploaderModule) {
    scene++;
    forget();
    const ev = EV = [], logs = [], pages = [], huds = [];
    const S = fakeSignals();
    let impl = null;
    stub('./kit/mgu', { run: (x) => { impl = x; } });
    class StubHud {
        constructor(ctx) {
            this.ctx = ctx; this.log = ctx.log; this.recHooks = null;
            ev.push('new ' + ctx.spec.id);
            huds.push(this);
            ctx.signals.watch(IF.CDS, '1', { statusEngineSpeed2: () => {} }, ctx.log);   // as its Car does
        }
        start() { ev.push('start ' + this.ctx.spec.id); }
        stop() { ev.push('stop ' + this.ctx.spec.id); }
    }
    stub('./hud', StubHud);
    stub('./page', class StubPage {
        constructor(ctx, list, o) { pages.push({ ctx, list, o }); }
        start() { ev.push('page start'); }
    });
    stub('./recorder', recorderModule);
    stub('./rec_upload', uploaderModule);
    const exitBefore = process.listeners('exit').slice();
    require(MAIN);
    const log = {};
    ['error', 'warn', 'info', 'debug'].forEach((l) => { log[l] = function () { logs.push(l + ' ' + Array.prototype.slice.call(arguments).join(' ')); }; });
    const settings = fakeSettings({ recOn: false, autoStart: true });
    settings.schema = [];                        // what the engines' settings views read of the kit's store
    settings.item = () => null;
    const bg = { log, settings, signals: S, dataDir: path.join(VIRTUAL, 'data' + scene),
        spec: { title: 'Cat Clusters', version: '0.29.0', config: { recorder: { capBytes: 33554432 } } } };
    let threw = null, list = null;
    try {
        list = impl.background(bg);
        impl.start({ background: list, log });
    } catch (e) { threw = e; }
    await settle(40);
    const exits = process.listeners('exit').filter((f) => exitBefore.indexOf(f) < 0);
    exits.forEach((f) => process.removeListener('exit', f));
    return { ev, logs, pages, huds, S, bg, list, threw, exits };
}

async function checkMain() {
    if (!exists(VIRTUAL)) fs.mkdirSync(VIRTUAL);
    const broken = path.join(VIRTUAL, 'broken.js');
    fs.writeFileSync(broken, 'module.exports = ;\n');
    let made = null;
    class SpyRec extends TripRecorder {
        constructor(o) { super(o); made = this; this.spy = o; EV.push('rec new'); }
        start() { EV.push('rec start'); return super.start(); }
        stop() { EV.push('rec stop'); return super.stop(); }
    }
    try {
        // as it runs on the car
        let r = await runMain(SpyRec, Uploader);
        const order = ['new cat_clusters', 'new cat_clusters_hud', 'rec new', 'start cat_clusters', 'start cat_clusters_hud', 'rec start', 'page start'];
        ok(!r.threw && made && r.pages.length === 1 && r.pages[0].o && r.pages[0].o.recorder === made, '0 main.js: the recorder made, and the page gets it ({ recorder })',
            r.threw && r.threw.stack);
        ok(made && made.spy.hub === r.huds[0].ctx.signals && made.spy.hub === r.huds[1].ctx.signals && made.spy.settings === r.bg.settings &&
            made.spy.dataDir === r.bg.dataDir && made.spy.spec === r.bg.spec && made.spy.Uploader === Uploader,
            '0 main.js: the recorder on the engines\' one SignalHub, with the kit\'s settings, the data folder, app.json and the uploader');
        ok(r.S.watches[IF.CDS] === 1 && RecSignals.CORE.every((w) => r.S.watches[w[0]] === 1) && !r.S.watches[IF.POS],
            '0 main.js: made in the same synchronous pass, so its fields join the engines\' one subscription per interface', JSON.stringify(r.S.watches));
        ok(r.huds.every((h) => h.recHooks && typeof h.recHooks.want === 'function' && h.recHooks === made.hooks()), '0 main.js: both engines get the recorder\'s hooks (hud.js recHooks)');
        made.spy.log.info('hello');
        ok(r.logs.indexOf('info [rec] hello') >= 0, '0 main.js: the recorder\'s log lines are tagged [rec]', r.logs.join(' | '));
        // made in the engines' pass (after both engines, before they start); started after them, before the page
        ok(JSON.stringify(r.ev) === JSON.stringify(order) && made.started === true, '0 main.js: made with the engines, started after them', JSON.stringify(r.ev));
        r.exits.forEach((f) => f(0));
        ok(r.ev.indexOf('rec stop') >= 0 && made.stopped === true, '0 main.js: the process\'s exit stops the recorder (its open segment written then)');
        // a recorder module that does not load: the engines and the page go on, the tile says «не запустился»
        made = null;
        r = await runMain(broken, Uploader);
        ok(!r.threw && r.ev.indexOf('start cat_clusters') >= 0 && r.ev.indexOf('start cat_clusters_hud') >= 0 && r.pages.length === 1 && r.pages[0].o.recorder === null &&
            r.huds.every((h) => h.recHooks === null) && r.logs.some((x) => /\[rec\] recorder failed to start: [\s\S]*SyntaxError/.test(x)),
            '0 main.js: a recorder.js that does not load never stops the engines; the page gets no recorder (R3)', r.threw ? r.threw.stack : r.logs.join(' | '));
        // an uploader that does not load: recording still works, without sending
        r = await runMain(SpyRec, broken);
        ok(!r.threw && made && made.up === null && r.pages[0].o.recorder === made && r.logs.some((x) => /\[rec\] uploader not loaded: [\s\S]*SyntaxError/.test(x)),
            '0 main.js: a rec_upload.js that does not load: the recorder without an uploader', r.logs.join(' | '));
        r.exits.forEach((f) => f(0));
        // a recorder whose constructor broke (it says so): not used
        class BrokenRec extends TripRecorder { constructor(o) { super(o); this.broken = true; } }
        r = await runMain(BrokenRec, Uploader);
        ok(!r.threw && r.pages[0].o.recorder === null && r.huds.every((h) => h.recHooks === null) && r.logs.some((x) => /\[rec\] recorder failed to start/.test(x)),
            '0 main.js: a recorder that broke in its constructor is not used', r.logs.join(' | '));
        // a constructor that throws all the same
        class ThrowRec { constructor() { throw new Error('boom'); } }
        r = await runMain(ThrowRec, Uploader);
        ok(!r.threw && r.pages[0].o.recorder === null && r.ev.indexOf('start cat_clusters_hud') >= 0, '0 main.js: a recorder constructor that throws never stops the engines');
    } finally {
        forget();
        rmrf(VIRTUAL);
    }
}

/* ---------------- the check ---------------- */

async function main() {
    await checkMain();
    const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-e2e-'));
    const dataDir = path.join(TMP, 'car');               // the app's data folder (oap_<uid>/data)
    const runDir = path.join(TMP, 'run');                // /run/mgu-uplink
    const recvDir = path.join(TMP, 'server');
    [dataDir, runDir, recvDir].forEach((d) => fs.mkdirSync(d));
    const machineFile = path.join(TMP, 'machine-id');
    fs.writeFileSync(machineFile, MACHINE_ID + '\n');
    const pki = testPki.make({ host: HOST });
    if (!pki) {
        console.log('skip: no test certificates (' + testPki.why + '; make them elsewhere with node tools/lib/test_pki.js --out DIR, then TEST_PKI_DIR=DIR)');
        rmrf(TMP);
        console.log('\n0 ok, 0 failed (skipped)');
        return 0;
    }
    i18n.forceLanguage('ru');
    const recvLines = [];
    let recv = null, front = null, rec = null;
    try {
        recv = await startReceiver({ RECV_DATA: recvDir, PORT: '0', RECV_HOST: '127.0.0.1', RECV_UI_USER: 'owner', RECV_UI_PASS: PASS, RECV_TZ: 'UTC', RECV_MIN_FREE: '0' }, recvLines);
        if (!recv) {
            console.log('skip: the receiver needs Node 20 or later; this is Node ' + process.versions.node + ' (set RECV_NODE to a Node 20+ binary)');
            console.log('\n0 ok, 0 failed (skipped)');
            return 0;
        }
        ok(true, '0 the receiver runs ' + recv.mode);
        front = await startFront(pki, recv.port);

        /* --- the car: the kit's log, settings, SOME/IP, the hub; an engine's watches in the same pass, then the recorder --- */
        const logFile = path.join(dataDir, 'cat_clusters.log');
        const logLines = [];
        const log = {};
        ['error', 'warn', 'info', 'debug'].forEach((lvl) => {
            log[lvl] = (m) => {
                const s = String(m);
                logLines.push(lvl + ' ' + s);
                try { fs.appendFileSync(logFile, new Date().toISOString() + ' ' + lvl + ' [rec] ' + s + '\n'); } catch (e) { /* the kit's log is best effort too */ }
            };
        });
        const c = vclock();
        const S = fakeSignals();
        const hub = new SignalHub(S, { info() {}, warn() {}, error() {}, debug() {} });
        const settings = fakeSettings({ recOn: false, autoStart: true });
        // an engine's Car watches these in the same synchronous pass as the recorder (main.js startEngines)
        const eng = { rpm: 0 };
        hub.watch(IF.CDS, '1', { statusEngineSpeed2: (v) => { eng.rpm++; } }, log);
        hub.watch(IF.V2, '1', { statusCarSpeed2: () => {} }, log);
        hub.watch(IF.VC, '1', { VehicleCondition: () => {} }, log);
        // the car's clock, as main.js makes it first in this pass (the cluster shows UTC+3 below)
        const clock = new CarClock({ hub, settings, dataDir, log, now: c.now });
        // I1: the run timer, as main.js makes it in this pass (its Vehicle2 field joins the one subscription; its log
        // lines untagged), every finished run to the recorder (main.js runs.onRun -> recorder.addRun)
        const runLog = {};
        ['error', 'warn', 'info', 'debug'].forEach((lvl) => {
            runLog[lvl] = (m) => {
                const s = String(m);
                logLines.push(lvl + ' ' + s);
                try { fs.appendFileSync(logFile, new Date().toISOString() + ' ' + lvl + ' ' + s + '\n'); } catch (e) { /* best effort */ }
            };
        });
        let gearNow = 0;
        const runs = new Runs({ hub, settings, dataDir, log: runLog, mono: c.monoFn, now: c.now, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
        runs.conditions = () => ({ mode: 'sport', gear: gearNow });
        const runsOut = [];
        const store = new RecStore({ dataDir, version: '0.29.0', log, machineIdPaths: [machineFile] });
        const segs = [];
        const realAdd = store.add.bind(store);
        store.add = (seg) => { segs.push({ meta: seg.meta, body: seg.body }); return realAdd(seg); };
        const upOpts = { ca: pki.ca, globalLeasePath: path.join(runDir, 'lease.json'), statusPath: path.join(runDir, 'status.json'),
            resolve4: (servers, host, cb) => { setImmediate(() => cb(null, host === HOST ? ['127.0.0.1'] : [])); return () => {}; },
            randomBytes: () => Buffer.from(KEY_BYTES) };
        class E2EUploader extends Uploader {
            constructor(o) { super(Object.assign({}, o, upOpts)); }
        }
        rec = new TripRecorder({ hub, settings, log, dataDir, spec: { version: '0.29.0', config: { recorder: { upBytesPerMin: 8388608, upBurstBytes: 8388608 } } },
            Uploader: E2EUploader, clock, store, now: c.now, mono: c.monoFn, setInterval: c.setInterval, clearInterval: c.clearInterval,
            setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, uptime: c.uptime, bootId: BOOT, random: (n) => 'e2'.repeat(n) });
        const hooks = rec.hooks();
        let wakes = 0;
        hooks.poll({ wake: () => { wakes++; } });
        runs.onRun((x) => { runsOut.push(x); if (rec) rec.addRun(x); });
        rec.start();
        await settle(60);
        // mgu-uplink's lease for this app (online)
        fs.writeFileSync(path.join(dataDir, 'uplink.json'), JSON.stringify({ interface: 'vethuplink', ip: '127.0.0.1', prefix: 28, router: '127.0.0.1', dns: ['10.9.9.9'], leaseSeconds: 3600, updated: 1 }));

        /* --- the page (page_recorder.js) as it reads the recorder --- */
        const pageLog = [];
        const p = { rec, clock, kget: (k) => settings.get(k), sget: (k) => settings.get(k), ctx: { log: { warn: (m) => pageLog.push(String(m)), info() {}, error: (m) => pageLog.push(String(m)) } }, live: [] };
        const views = [];
        const page = () => {
            const v = rec.view();
            views.push(JSON.stringify(v));
            const t = PR.tileLine(p, v), r = PR.recLine(p, v), u = PR.upLine(p, v);
            const d = PR.devLine(p);
            views.push(t.text + ' | ' + r.text + ' | ' + u.text + ' | ' + d);
            return { v, tile: t.text, rec: r.text, up: u.text, dev: d, warn: t.warn || r.warn || u.warn };
        };

        /* --- 1. off --- */
        let pg = page();
        ok(pg.v.on === false && pg.v.rec === 'off' && pg.v.up.state === 'noserver' && pg.tile === 'выкл.' && pg.rec === 'Не пишет' &&
            pg.up === 'Сервер не задан — поездки ждут на флеше' && !pg.warn,
            '1 off by default: the page says «выкл.», «Не пишет», «Сервер не задан — поездки ждут на флеше»', JSON.stringify([pg.tile, pg.rec, pg.up]));
        ok(!exists(path.join(dataDir, 'rec')) && c.intervals() === 0 && !S.watches[IF.POS] && !S.watches[IF.GPS],
            '1 off: idle (no data/rec folder, no timer, the GPS interfaces never watched)', JSON.stringify([exists(path.join(dataDir, 'rec')), c.intervals(), S.order]));
        const core = RecSignals.CORE.map((w) => w[0]);
        ok(core.every((i) => S.watches[i] === 1) && S.watches[IF.CDS] === 1, '1 one SOME/IP subscription per interface, the engine\'s and the recorder\'s fields together',
            JSON.stringify(S.watches));

        /* --- 2. on, pairing --- */
        let r = await web(recv.port, 'POST', '/cars/open', '');
        ok(r.status === 303, '2 the owner opens pairing on /cars (10 minutes)', r.status);
        settings.set('recOn', true);
        await settle(80);
        await waitFor(() => rec.store.stats().ready, 5000);
        await waitFor(() => RecSignals.NEW.every((w) => rec.sig.newState[w[0]] === 'ok'), 5000);
        c.go(1100);
        pg = page();
        ok(pg.v.on && pg.v.rec === 'wait' && pg.tile === 'нет сервера · 0,0 МБ' && pg.rec === 'Ждёт машину', '2 on: «нет сервера · 0,0 МБ», «Ждёт машину»',
            JSON.stringify([pg.tile, pg.rec]));
        const carJson = (() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'rec', 'car.json'), 'utf8')); } catch (e) { return null; } })();
        ok(carJson && carJson.car === CAR && rec.carId === CAR && (fs.statSync(path.join(dataDir, 'rec')).mode & 0o777) === 0o700,
            '2 data/rec made (0700) with the car id from the machine id (R6: the same id after a wipe)', JSON.stringify(carJson));
        const posAfter = S.order.indexOf(IF.POS), lastCore = Math.max.apply(null, core.map((i) => S.order.indexOf(i)));
        ok(S.watches[IF.POS] === 1 && S.watches[IF.GPS] === 1 && posAfter > lastCore, '2 Positioning and GPSData watched once, after every startup watch (R1)', S.order.join(' '));
        ok(hooks.want('oilPressure') === 0 && hooks.want('boost') === 0, '2 no trip yet: the recorder asks the engine unit for nothing');
        const typed = await rec.setHost('Rec.Test:' + front.port);
        ok(typed && typed.ok === true, '2 «Сервер»: the owner types the address in the car', JSON.stringify(typed));
        rec.pageOpen(true);
        await waitFor(() => { const u = rec.view().up; return u.state === 'pairing' && /^\d{6}$/.test(String(u.code)); }, 15000);
        pg = page();
        const code = pg.v.up.code;
        ok(pg.v.up.state === 'pairing' && /^\d{6}$/.test(String(code)) && pg.up === 'Ждёт подтверждения на сервере' && pg.v.up.host === HOST,
            '2 the car shows a code and «Ждёт подтверждения на сервере»', JSON.stringify([pg.v.up.state, pg.up]));
        const sj = path.join(dataDir, 'rec', 'server.json');
        ok(exists(sj) && (fs.statSync(sj).mode & 0o777) === 0o600, '2 server.json is 0600 (R13)');
        r = await web(recv.port, 'GET', '/cars');
        const m = new RegExp('<td class="code">' + String(code).slice(0, 3) + ' ' + String(code).slice(3) + '</td>[\\s\\S]*?name="id" value="([0-9a-f]{16})"').exec(r.text);
        ok(r.status === 200 && !!m && PR.codeText(code) === String(code).slice(0, 3) + ' ' + String(code).slice(3) && r.text.indexOf(CAR) >= 0,
            '2 /cars shows the same code («' + PR.codeText(code) + '») and the car id', r.status);
        r = await web(recv.port, 'POST', '/cars/approve', 'id=' + encodeURIComponent(m ? m[1] : ''));
        ok(r.status === 303, '2 the owner presses «Принять»', r.status);
        rec.sendNow();
        await waitFor(() => rec.view().up.state === 'idle', 15000);
        pg = page();
        ok(pg.v.up.state === 'idle' && pg.up === 'Нечего отправлять' && pg.tile === 'ждёт машину · 0,0 МБ' && pg.v.up.code === null,
            '2 paired: «Нечего отправлять», the tile «ждёт машину · 0,0 МБ»', JSON.stringify([pg.v.up.state, pg.up, pg.tile]));
        rec.pageOpen(false);

        /* --- 3. the drive --- */
        const d = (iface, field, v) => S.deliver(iface, field, v);
        let carOn = true, sawSending = false, sawRec = null, segAt = 0;
        const asked = {}, uds = [];
        d(IF.VEH, 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 1, unitOfMeasurementTemperature: 1 });
        d(IF.ENV, 'ExteriorTemperature', { temperatureExterior: 90 });
        d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHRBEREITSCHAFT_HERSTELLEN' });
        d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 'SPORT' });
        d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
        d(IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 140 });
        d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41, range: 520, mileageKilometre: 12345 });
        for (let k = 0; k <= 1800; k++) {
            const t = k / 10;                                     // s into the drive
            const kmh = speedAt(t);
            if (t >= 175 && carOn) { carOn = false; d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 12 }); }
            if (k === 100) d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
            d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(kmh * 64) });
            d(IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(rpmAt(t, carOn) * 4) });
            const acc = (speedAt(t + 0.1) - kmh) / 3.6 / 0.1 / 9.80665;
            d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: gRaw(acc) });
            d(IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: gRaw(0.2 * Math.sin(t / 7)) });
            if (k % 2 === 0) {
                if (t < 90) d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: Math.round(20 + kmh) });
                d(IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: Math.round((carOn ? 80 + kmh * 3 : 0) / 0.5 + 2047) });
                d(IF.FES, 'statusVehicleDynamicEngine', { displaySportEnginePower: Math.round(kmh / 2), displaySportEngineTorque: Math.round(kmh / 1.5) });
            }
            if (k % 10 === 0) {
                gearNow = kmh < 1 ? 0 : Math.min(8, 1 + Math.floor(kmh / 15));
                d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: kmh < 1 ? 'N_OR_P' : 'G' + Math.min(8, 1 + Math.floor(kmh / 15)), statusActualStageDrive: kmh < 1 && t < 3 ? 'P' : 'D' });
                d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 48 + 60 + Math.floor(t / 30), valueDistributionLongitudinalTorqueRearAxisFrontAxis: 3500,
                    qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 2 });
                const g = posAt(t);
                d(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(g.lat + 0.00001), statusGPSLongitudeCAN: canRaw(g.lon) });
                d(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 256, statusHeadingGPSCAN: 450, speedGPSCAN: Math.round(kmh * 10), statusHeightGPSCAN: 1500 });
            }
            if (k % 3 === 0) {
                const g = posAt(t);
                d(IF.POS, 'currentLocation', { latitude: g.lat, longitude: g.lon, coordinatesValid: true, height: { rawLengthMeter: 150 }, heightValid: true,
                    heading: 45, status: 'MATCHED', city: CITY, street: 'Tverskaya ulitsa', country: 'RU' });
            }
            if (k % 50 === 0) d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 48 + 88 + Math.floor(t / 60), temperatureEngineOilDrive: 48 + 95 + Math.floor(t / 45) });
            if (k % 100 === 0) {
                d(IF.TPMS, 'statusTyrePressure', { actualValuePressureTyreFLH: 25, actualValuePressureTyreFRH: 25, actualValuePressureTyreRLH: 27, actualValuePressureTyreRRH: 27 });
                d(IF.TPMS, 'statusTyreTemperature', { actualValueTemperatureTyreFLH: 40 + 20, actualValueTemperatureTyreFRH: 40 + 21, actualValueTemperatureTyreRLH: 40 + 19, actualValueTemperatureTyreRRH: 40 + 19 });
                d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41 - Math.floor(t / 100), range: 520 - Math.floor(t / 30), mileageKilometre: 12345 + Math.floor(t / 60) });
                // the cluster's time: UTC+3, a few seconds behind (before the head unit's clock is set: not taken)
                const shown = new Date(c.wall + 180 * 60000 - 4000);
                d(IF.KOMBI, 'statusShowTimeDate', { displayHour: shown.getUTCHours(), displayMinute: shown.getUTCMinutes(), displaySecond: shown.getUTCSeconds(),
                    displayDateDay: shown.getUTCDate(), displayDateWeekDay: 'MONTAG', displayDateMonth: shown.getUTCMonth() + 1, displayDateYear: shown.getUTCFullYear(), statusDisplayClockTimeDate: 1 });
            }
            // hud.js's one engine-unit poller, one request at a time: the boost (with the air pressure once a minute) at
            // each 400 ms tick while the recorder wants it, the other ids between, each at the recorder's own pace
            if (k % 2 === 0) {
                const now = c.mono;
                let id = null;
                if (k % 4 === 0 && hooks.want('boost') > 0) id = now - (asked.baro || -Infinity) >= 60000 ? 'baro' : 'boost';
                else id = UDS_ORDER.find((x) => { const w = x === 'boost' || x === 'baro' ? 0 : hooks.want(x); return w > 0 && now - (asked[x] || -Infinity) >= w; }) || null;
                if (id) { asked[id] = now; uds.push(id); hooks.put(id, UDS_VALUE[id]); }
            }
            if (k === 200) c.wall = SET_WALL;                // the head unit's clock is set (a cold boot)
            if (k === 1000) rec.sendNow();                   // «Отправить сейчас»
            c.go(100);
            if (k === 420) { pg = page(); sawRec = pg; }
            if (rec.view().up.state === 'sending') sawSending = true;
            if (segs.length > segAt) { segAt = segs.length; await waitFor(() => store.stats().pending === 0, 5000); }
            if (k % 10 === 0) await settle(3);
        }
        ok(!!sawRec && sawRec.v.rec === 'rec' && sawRec.v.trip && sawRec.v.trip.secs === 42 && sawRec.rec === 'Пишет · 0:42' && /^пишет · \d+,\d МБ$/.test(sawRec.tile) &&
            sawRec.v.gps === 'ok', '3 driving: «Пишет · 0:42», the tile «пишет · … МБ», GPS ok', sawRec && JSON.stringify([sawRec.rec, sawRec.tile, sawRec.v.gps]));
        ok(wakes === 1, '3 the engine-unit poller woken once, at the trip\'s start', String(wakes));
        const udsIds = Array.from(new Set(uds));
        ok(['boost', 'oilPressure', 'boostTarget', 'intake', 'gearboxOil', 'batteryVoltage', 'fuelPct'].every((x) => udsIds.indexOf(x) >= 0) &&
            uds.filter((x) => x === 'boost').length > 50 && udsIds.indexOf('baro') >= 0,
            '3 the engine unit asked only through the gate: the recorder\'s ids at their paces, boost (and baro) once the sport display\'s boost stopped', udsIds.join(' '));
        ok(hooks.want('oilPressure') === 0 && hooks.want('boost') === 0 && rec.trip === null, '3 the car is off: the trip ended, nothing asked of the engine unit');

        /* --- the segments the car wrote --- */
        const metas = segs.map((s) => s.meta);
        const nRows = segs.reduce((a, s) => a + s.meta.rows, 0);
        ok(segs.length >= 4 && metas.every((x, i) => x.seq === i && x.trip === metas[0].trip) && /^t[0-9a-f]{12}$/.test(metas[0].trip),
            '3 ' + segs.length + ' segments of one trip, seq 0..' + (segs.length - 1) + ', a "t…" id (the clock was not set when it began)', metas.map((x) => x.trip + '/' + x.seq).join(' '));
        ok(metas[0].why === 'clock' && metas[0].clock === 'unset' && metas[0].off_ms === null && metas.slice(1).every((x) => x.clock === 'ok' && typeof x.off_ms === 'number'),
            '3 the segment before the clock was set: clock unset, no utc; the rest: clock ok', JSON.stringify(metas.map((x) => [x.why, x.clock])));
        ok(metas.map((x) => x.why).indexOf('cut') > 0 && metas.map((x) => x.why).indexOf('time') > 0 && metas[metas.length - 1].why === 'end' &&
            metas[metas.length - 1].final === true && metas.slice(0, -1).every((x) => x.final === false),
            '3 cut at «Отправить сейчас», 60 s segments, the last one final (the car switched off)', metas.map((x) => x.why + (x.final ? '!' : '')).join(' '));
        const tzs = metas.map((x) => x.tz_min), tzAt = tzs.indexOf(180);
        ok(tzs[0] === null && tzAt > 0 && tzs.slice(tzAt).every((x) => x === 180) && tzs.slice(0, tzAt).every((x) => x === null) && clock.source() === 'car' && clock.offset() === 180,
            '3 tz_min: none while the car\'s time was not known (the head unit\'s clock unset: the cluster\'s time not taken), then 180 (UTC+3) from the next segment on, no cut for it',
            JSON.stringify(tzs));
        ok(metas.every((x) => x.boot === BOOT && x.app === '0.29.0' && x.cols === 83) && nRows >= 1700 && nRows <= 1760,
            '3 every meta: boot id, app 0.29.0, 83 columns (80 data, 0.36); ' + nRows + ' rows (one a tick while the trip was open)', String(nRows));

        /* --- I1: the 0-100 in the meta, as the car's log line says it --- */
        const runLines = logLines.filter((x) => /^info sig run 0-100 /.test(x));
        const lm = runLines.length === 1 ? /^info sig run 0-100 (\d+\.\d\d) s q=(ok|low) n=(\d+) (\d+\.\d) Hz gaps p50\/max=\d+\/(\d+) ms start=(pair|extrap) .* mode=(\w+) gear (\S+)->(\S+) best=(\w+)$/.exec(runLines[0]) : null;
        const metaRuns = [].concat.apply([], metas.map((x) => (Array.isArray(x.runs) ? x.runs.map((r) => Object.assign({ seq: x.seq }, r)) : [])));
        const mr = metaRuns[0] || {};
        const gearOf = (g) => (g === '?' ? null : Number(g));
        ok(runsOut.length === 1 && runsOut[0].k === '0-100' && lm && metaRuns.length === 1 && mr.k === '0-100' && mr.t === Number(lm[1]) && mr.q === lm[2] && mr.n === Number(lm[3]) &&
            mr.hz === Number(lm[4]) && mr.gap === Number(lm[5]) && mr.mode === lm[7] && mr.g0 === gearOf(lm[8]) && mr.g1 === gearOf(lm[9]) && mr.q === 'ok' && mr.mode === 'sport' &&
            mr.t > 8 && mr.t < 9 && mr.m1 - mr.m0 >= Math.round(mr.t * 1000) - 10 && mr.m1 - mr.m0 <= Math.round(mr.t * 1000) + 10 && mr.m0 >= metas[mr.seq].mono0 - 20000 && mr.m1 <= metas[mr.seq].mono1,
            'I1 the 0-100 from standing: one run in the meta of the segment that closed after it, the same as the car\'s "sig run" line (time, q, n, Hz, gap, mode, gears)',
            JSON.stringify({ line: runLines, meta: metaRuns, out: runsOut.map((x) => [x.k, x.t, x.best]) }));
        ok(!logLines.some((x) => /^info sig run 80-120 \d/.test(x)) && metas.every((x) => Array.isArray(x.runs)) && metaRuns.every((r) => r.k === '0-100'),
            'I1 only finished runs of RUN.KINDS go to the meta (the 80-120 never reached 120: none); every meta has its runs list', JSON.stringify(metas.map((x) => (x.runs || []).length)));

        /* --- the upload --- */
        await waitFor(() => store.list().length === 0 && store.stats().pending === 0 && rec.view().up.state === 'idle', 30000);
        await waitFor(() => ls(path.join(recvDir, 'cars', CAR, 'logs')).length > 0, 15000);
        await sleep(50);
        const st = store.stats();
        const qDir = path.join(dataDir, 'rec', 'q');
        ok(store.list().length === 0 && ls(qDir).length === 0 && !exists(path.join(dataDir, 'rec', 'sent')) && st.sentSegs === segs.length && st.lostSegs === 0,
            '4 every segment sent once and deleted on the car (q/ empty, no sent/: S3)', JSON.stringify([ls(qDir), st.sentSegs, st.lostSegs]));
        const posted = front.seen.filter((x) => x === 'POST /api/v1/segments').length;
        ok(posted === segs.length && front.maxInFlight === 1 && front.seen.indexOf('POST /api/v1/pair') >= 0 && front.seen.indexOf('GET /api/v1/ping') >= 0,
            '4 over HTTPS (the test CA): /pair, /ping, one POST per segment, never two requests at once', JSON.stringify([posted, front.maxInFlight]));
        ok(sawSending || posted === segs.length, '4 the upload went on during the drive');

        /* --- 4. the server --- */
        const trip = metas[0].trip;
        r = await web(recv.port, 'GET', '/');
        ok(r.status === 200 && r.text.indexOf(trip) >= 0, '4 the trip is on the server\'s list', r.status);
        r = await web(recv.port, 'GET', '/t/' + CAR + '/' + trip);
        // (the owner's own page shows where the trip went: the key is what must never be there)
        ok(r.status === 200 && /<svg[\s\S]*<polyline/.test(r.text) && r.text.indexOf(KEY) < 0 && r.text.indexOf(KEY_SHA) < 0, '4 the trip page: charts and the track (SVG), no key', r.status);
        r = await web(recv.port, 'GET', '/t/' + CAR + '/' + trip + '.csv');
        const lines = r.text.split('\n').filter((x) => x !== '');
        const head = lines[0];
        ok(r.status === 200 && head === 'utc_ms,time,mono_ms,fresh,' + F.KEYS.join(','), '4 the merged CSV: utc_ms, time, mono_ms, fresh, then the 80 columns in order', head && head.slice(0, 80));
        // the car's rows, as written, with the utc the server must give (back-filled from the next segment for the first)
        const want = [];
        segs.forEach((s, si) => {
            const off = s.meta.off_ms !== null ? s.meta.off_ms : (metas.slice(si + 1).find((x) => x.clock === 'ok') || {}).off_ms;
            s.body.split('\n').slice(1).filter((x) => x !== '').forEach((ln) => {
                const cells = ln.split(',');
                want.push({ utc: cells[0] !== '' ? Number(cells[0]) : Math.round(Number(cells[1]) + off), filled: cells[0] === '', mono: cells[1], fresh: cells[2], cells: cells.slice(3) });
            });
        });
        const bad = [];
        let filled = 0;
        lines.slice(1).forEach((ln, i) => {
            const got = ln.split(','), w = want[i];
            if (!w) { bad.push('extra row ' + i); return; }
            const iso = new Date(w.utc).toISOString();
            if (Number(got[0]) !== w.utc) bad.push(i + ' utc ' + got[0] + ' want ' + w.utc);
            if (got[1] !== iso.slice(0, 10) + ' ' + iso.slice(11, 23)) bad.push(i + ' time ' + got[1]);
            if (got[2] !== w.mono || got[3] !== w.fresh) bad.push(i + ' mono/fresh');
            if (got.slice(4).join(',') !== w.cells.join(',')) bad.push(i + ' cells');
            if (w.filled) filled++;
        });
        ok(lines.length - 1 === nRows && want.length === nRows && !bad.length, '4 the CSV is the car\'s ' + nRows + ' rows, every cell as written', bad.slice(0, 4).join('; '));
        ok(filled === metas[0].rows && filled > 100, '4 utc back-filled for the ' + filled + ' rows before the clock was set (the next segment\'s offset, same boot)', String(filled));
        const col = (k) => F.INDEX[k];
        const vals = (k) => want.map((w) => w.cells[col(k)]).filter((x) => x !== '');
        const maxOf = (k) => Math.max.apply(null, vals(k).map(Number));
        ok(maxOf('speed_kmh') >= 104 && maxOf('speed_kmh') <= 106 && maxOf('rpm') >= 3500 && vals('lat').length > 1000 && vals('gnss_lat').length > 1000 &&
            vals('boost_fes_kpa').length > 0 && vals('boost_dme_kpa').length > 0 && vals('oil_press_bar').indexOf('3.40') >= 0 && vals('drive_mode').indexOf('SPORT') >= 0 &&
            vals('tyre_press_rl_bar').indexOf('2.70') >= 0 && vals('vstate').indexOf('12') >= 0 && vals('odo_km').indexOf('12345') >= 0 && vals('gps_fix').indexOf('3') >= 0,
            '4 the columns carry the drive: speed, rpm, both boosts (S1), oil pressure from the engine unit, the mode, tyres, the switch-off, the odometer, both positions',
            [maxOf('speed_kmh'), maxOf('rpm'), vals('boost_fes_kpa').length, vals('boost_dme_kpa').length, vals('lat').length, vals('gnss_lat').length,
                vals('oil_press_bar').slice(0, 2), vals('drive_mode').slice(0, 1), vals('tyre_press_rl_bar').slice(0, 1), vals('vstate').slice(-1), vals('odo_km').slice(0, 1),
                vals('gps_fix').slice(0, 1)].join(' '));
        r = await web(recv.port, 'GET', '/t/' + CAR + '/' + trip + '.csv?excel=1');
        ok(r.status === 200 && r.text.charCodeAt(0) === 0xfeff && r.text.indexOf('utc_ms;time;mono_ms;fresh;speed_kmh;') === 1 && /\r\n/.test(r.text),
            '4 the CSV for Excel: BOM, semicolons, CRLF', r.status);
        r = await web(recv.port, 'GET', '/t/' + CAR + '/' + trip + '.gpx');
        const pts = (r.text.match(/<trkpt /g) || []).length;
        const iLat = col('lat'), iLon = col('lon');
        const freshPos = want.filter((w) => w.cells[iLat] !== '' && (F.freshHas(w.fresh, iLat) || F.freshHas(w.fresh, iLon))).length;
        const first = want.find((w) => w.cells[iLat] !== '' && F.freshHas(w.fresh, iLat));
        ok(r.status === 200 && pts === freshPos && pts > 400 && first && r.text.indexOf('<trkpt lat="' + first.cells[iLat] + '" lon="' + first.cells[iLon] + '"') >= 0,
            '4 the GPX: a point for each row with a fresh position (' + pts + '), from the car\'s own cells', pts + ' / ' + freshPos);

        /* --- I1 on the server: the stored segments' meta.runs, parsed back --- */
        const segDir = path.join(recvDir, 'cars', CAR, 'trips', trip, 'seg');
        const stored = [];
        ls(segDir).filter((x) => /\.csv\.gz$/.test(x)).forEach((x) => {
            let pz = null;
            try { pz = F.parseSegment(zlib.gunzipSync(fs.readFileSync(path.join(segDir, x)))); } catch (e) { pz = null; }
            if (pz && pz.ok) (pz.meta.runs || []).forEach((rr) => stored.push(Object.assign({ seq: pz.meta.seq }, rr)));
        });
        ok(ls(segDir).filter((x) => /\.csv\.gz$/.test(x)).length === segs.length && stored.length === 1 && JSON.stringify(stored) === JSON.stringify(metaRuns),
            'I1 the receiver stored the segment with the same meta.runs (parsed back from its .csv.gz): the car\'s 0-100', JSON.stringify({ stored, files: ls(segDir) }));

        /* --- the app log on the server --- */
        const logDir = path.join(recvDir, 'cars', CAR, 'logs');
        const logs = ls(logDir).filter((x) => /\.gz$/.test(x));
        let upLog = '';
        try { upLog = zlib.gunzipSync(fs.readFileSync(path.join(logDir, logs[0]))).toString('utf8'); } catch (e) { upLog = ''; }
        ok(logs.length === 1 && upLog.indexOf('rec: trip ' + trip + ' ended (end)') >= 0 && front.seen.indexOf('POST /api/v1/logs') >= 0,
            '4 the app log went up after the trip (gzipped, once)', JSON.stringify(logs));

        /* --- 5. after the drive, and the privacy canary --- */
        pg = page();
        const at = (() => { const x = new Date(st.lastSentAt + 180 * 60000); return ('0' + x.getUTCHours()).slice(-2) + ':' + ('0' + x.getUTCMinutes()).slice(-2); })();
        ok(pg.v.rec === 'wait' && pg.v.up.state === 'idle' && pg.tile === 'отправлено · сегодня в ' + at && pg.up === 'Всё отправлено · сегодня в ' + at && pg.rec === 'Ждёт машину',
            '5 after: «отправлено · сегодня в ' + at + '», «Всё отправлено · сегодня в ' + at + '»', JSON.stringify([pg.tile, pg.up, pg.rec]));
        ok(pg.dev.indexOf(CAR) >= 0 && /up idle/.test(pg.dev) && /GPS ok/.test(pg.dev), '5 «Подробности для разработчика»: the car id, the states, GPS', pg.dev);
        ok(logLines.length > 10 && logLines.every(clean) && logLines.some((x) => /rec: first Positioning\.currentLocation: \{/.test(x)) &&
            logLines.some((x) => /rec up: node /.test(x)) && logLines.some((x) => /rec rates: /.test(x)),
            '5 the car\'s log: shapes, rates and versions, but no key, position or place name (R4)', firstDirty(logLines));
        ok(views.every(clean) && pageLog.length === 0, '5 the view and the page\'s lines: no key, position or place name', firstDirty(views) + ' ' + pageLog.join(' | '));
        ok(recvLines.length > 5 && recvLines.every(clean) && recvLines.every((x) => !/Bearer|authorization/i.test(x)), '5 the receiver\'s log: no key, its hash, a position or the password',
            firstDirty(recvLines));
        ok(upLog.length > 0 && clean(upLog), '5 the app log on the server: no key, position or place name');

        /* --- the exit --- */
        runs.stop();
        rec.stop();
        await settle(10);
        ok(c.intervals() === 0 && ls(qDir).length === 0, '5 the process exits: the timer gone, nothing left to write');
    } finally {
        try { if (rec) rec.stop(); } catch (e) { /* stopped */ }
        if (front && front.server) await new Promise((res) => { try { front.server.close(() => res()); } catch (e) { res(); } setTimeout(res, 2000); });
        if (recv) { try { await recv.close(); } catch (e) { /* closed */ } }
        testPki.cleanup(pki);
        rmrf(TMP);
        i18n.forceLanguage(null);
    }
    await checkLinkE9();
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    return failed ? 1 : 0;
}

/* ---------------- E9 (0.33.0): the drive through TripRecorder.uplink: the same bytes on the receiver ---------------- */

const E9_LAT = 10.0, E9_LON = 10.0;                     // a synthetic place (no real one)
/** The position: along a heading of 45 degrees from the synthetic point (the story's speeds). */
function e9PosAt(t) {
    let d = 0;
    for (let s = 0; s < t; s += 0.5) d += speedAt(s) / 3.6 * 0.5;
    return { lat: E9_LAT + d * Math.SQRT1_2 / 111320, lon: E9_LON + d * Math.SQRT1_2 / (111320 * Math.cos(E9_LAT * Math.PI / 180)) };
}

/**
 * One car on its own receiver: paired as in 2, then the story's drive (3 minutes, the clock set at 20 s, «Отправить
 * сейчас» at 100 s, off at 175 s) on a virtual clock, everything sent. viaLink: the recorder made as main.js makes it
 * now (TripRecorder.uplink, then opts.store + opts.uplink); else as in the story. -> { shas: [name sha256] of the
 * segments the receiver stored, posted, segs, sameLink, skipped, err }.
 */
async function e9Run(viaLink, pki) {
    const out = { shas: [], posted: 0, segs: 0, sameLink: null, skipped: null, err: null };
    const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-e2e-e9-'));
    const dataDir = path.join(TMP, 'car'), runDir = path.join(TMP, 'run'), recvDir = path.join(TMP, 'server');
    [dataDir, runDir, recvDir].forEach((d) => fs.mkdirSync(d));
    const machineFile = path.join(TMP, 'machine-id');
    fs.writeFileSync(machineFile, MACHINE_ID + '\n');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    let recv = null, front = null, rec = null;
    try {
        recv = await startReceiver({ RECV_DATA: recvDir, PORT: '0', RECV_HOST: '127.0.0.1', RECV_UI_USER: 'owner', RECV_UI_PASS: PASS, RECV_TZ: 'UTC', RECV_MIN_FREE: '0' }, []);
        if (!recv) { out.skipped = 'the receiver needs Node 20 or later'; return out; }
        front = await startFront(pki, recv.port);
        const c = vclock();
        const S = fakeSignals();
        const hub = new SignalHub(S, quiet);
        const settings = fakeSettings({ recOn: false, autoStart: true });
        hub.watch(IF.CDS, '1', { statusEngineSpeed2: () => {} }, quiet);
        hub.watch(IF.V2, '1', { statusCarSpeed2: () => {} }, quiet);
        hub.watch(IF.VC, '1', { VehicleCondition: () => {} }, quiet);
        const store = new RecStore({ dataDir, version: '0.29.0', log: quiet, machineIdPaths: [machineFile] });
        const upOpts = { ca: pki.ca, globalLeasePath: path.join(runDir, 'lease.json'), statusPath: path.join(runDir, 'status.json'),
            resolve4: (servers, host, cb) => { setImmediate(() => cb(null, host === HOST ? ['127.0.0.1'] : [])); return () => {}; },
            randomBytes: () => Buffer.from(KEY_BYTES) };
        class E2EUploader extends Uploader {
            constructor(o) { super(Object.assign({}, o, upOpts)); }
        }
        const spec = { version: '0.29.0', config: { recorder: { upBytesPerMin: 8388608, upBurstBytes: 8388608 } } };
        const common = { hub, settings, log: quiet, dataDir, spec, Uploader: E2EUploader, now: c.now, mono: c.monoFn, setInterval: c.setInterval, clearInterval: c.clearInterval,
            setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, uptime: c.uptime, bootId: BOOT, random: (n) => 'e2'.repeat(n) };
        if (viaLink) {
            const link = TripRecorder.uplink({ dataDir, spec, log: quiet, Uploader: E2EUploader, store, tripOpen: () => !!(rec && rec.trip) });
            rec = new TripRecorder(Object.assign({}, common, { store: link.store, uplink: link.up }));
            out.sameLink = rec.up === link.up && rec.store === link.store && rec.up instanceof E2EUploader;
        } else rec = new TripRecorder(Object.assign({}, common, { store }));
        rec.start();
        await settle(60);
        fs.writeFileSync(path.join(dataDir, 'uplink.json'), JSON.stringify({ interface: 'vethuplink', ip: '127.0.0.1', prefix: 28, router: '127.0.0.1', dns: ['10.9.9.9'], leaseSeconds: 3600, updated: 1 }));
        // paired, as in 2
        await web(recv.port, 'POST', '/cars/open', '');
        settings.set('recOn', true);
        await settle(80);
        await waitFor(() => rec.store.stats().ready, 5000);
        await waitFor(() => RecSignals.NEW.every((w) => rec.sig.newState[w[0]] === 'ok'), 5000);
        c.go(1100);
        await rec.setHost('Rec.Test:' + front.port);
        rec.pageOpen(true);
        await waitFor(() => { const u = rec.view().up; return u.state === 'pairing' && /^\d{6}$/.test(String(u.code)); }, 15000);
        const code = String(rec.view().up.code);
        const r = await web(recv.port, 'GET', '/cars');
        const m = new RegExp('<td class="code">' + code.slice(0, 3) + ' ' + code.slice(3) + '</td>[\\s\\S]*?name="id" value="([0-9a-f]{16})"').exec(r.text);
        await web(recv.port, 'POST', '/cars/approve', 'id=' + encodeURIComponent(m ? m[1] : ''));
        rec.sendNow();
        await waitFor(() => rec.view().up.state === 'idle', 15000);
        rec.pageOpen(false);
        // the story's drive (3)
        const d = (iface, field, v) => S.deliver(iface, field, v);
        const hooks = rec.hooks();
        const asked = {};
        let carOn = true, segAt = 0;
        const segs = [];
        const realAdd = store.add.bind(store);
        store.add = (seg) => { segs.push(seg.meta); return realAdd(seg); };
        d(IF.VEH, 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 1, unitOfMeasurementTemperature: 1 });
        d(IF.ENV, 'ExteriorTemperature', { temperatureExterior: 90 });
        d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHRBEREITSCHAFT_HERSTELLEN' });
        d(IF.FES, 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: 'SPORT' });
        d(IF.MDRIVE, 'dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
        d(IF.VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 140 });
        d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41, range: 520, mileageKilometre: 12345 });
        for (let k = 0; k <= 1800; k++) {
            const t = k / 10;
            const kmh = speedAt(t);
            if (t >= 175 && carOn) { carOn = false; d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 12 }); }
            if (k === 100) d(IF.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
            d(IF.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(kmh * 64) });
            d(IF.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(rpmAt(t, carOn) * 4) });
            const acc = (speedAt(t + 0.1) - kmh) / 3.6 / 0.1 / 9.80665;
            d(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: gRaw(acc) });
            d(IF.CDS2, 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: gRaw(0.2 * Math.sin(t / 7)) });
            if (k % 2 === 0) {
                if (t < 90) d(IF.FES, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: Math.round(20 + kmh) });
                d(IF.FES, 'statusActualValueTorque2', { actualValueTorqueCrankshaft: Math.round((carOn ? 80 + kmh * 3 : 0) / 0.5 + 2047) });
                d(IF.FES, 'statusVehicleDynamicEngine', { displaySportEnginePower: Math.round(kmh / 2), displaySportEngineTorque: Math.round(kmh / 1.5) });
            }
            if (k % 10 === 0) {
                d(IF.VI, 'statusGearboxDrive', { statusActualGearDrive: kmh < 1 ? 'N_OR_P' : 'G' + Math.min(8, 1 + Math.floor(kmh / 15)), statusActualStageDrive: kmh < 1 && t < 3 ? 'P' : 'D' });
                d(IF.BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 48 + 60 + Math.floor(t / 30), valueDistributionLongitudinalTorqueRearAxisFrontAxis: 3500,
                    qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 2 });
                const g = e9PosAt(t);
                d(IF.GPS, 'GPSPositionCAN', { statusGPSLatitudeCAN: canRaw(g.lat + 0.00001), statusGPSLongitudeCAN: canRaw(g.lon) });
                d(IF.GPS, 'GPSPositionExtendedCAN', { statusQualityPositionGPSCAN: 256, statusHeadingGPSCAN: 450, speedGPSCAN: Math.round(kmh * 10), statusHeightGPSCAN: 1500 });
            }
            if (k % 3 === 0) {
                const g = e9PosAt(t);
                d(IF.POS, 'currentLocation', { latitude: g.lat, longitude: g.lon, coordinatesValid: true, height: { rawLengthMeter: 150 }, heightValid: true, heading: 45, status: 'MATCHED' });
            }
            if (k % 50 === 0) d(IF.CDS, 'statusEngineTemperature', { temperatureEngineDrive: 48 + 88 + Math.floor(t / 60), temperatureEngineOilDrive: 48 + 95 + Math.floor(t / 45) });
            if (k % 100 === 0) {
                d(IF.TPMS, 'statusTyrePressure', { actualValuePressureTyreFLH: 25, actualValuePressureTyreFRH: 25, actualValuePressureTyreRLH: 27, actualValuePressureTyreRRH: 27 });
                d(IF.TPMS, 'statusTyreTemperature', { actualValueTemperatureTyreFLH: 40 + 20, actualValueTemperatureTyreFRH: 40 + 21, actualValueTemperatureTyreRLH: 40 + 19, actualValueTemperatureTyreRRH: 40 + 19 });
                d(IF.KOMBI, 'statusRangeTankStatus', { fluidLevelFuelTank: 41 - Math.floor(t / 100), range: 520 - Math.floor(t / 30), mileageKilometre: 12345 + Math.floor(t / 60) });
            }
            if (k % 2 === 0) {
                const now = c.mono;
                let id = null;
                if (k % 4 === 0 && hooks.want('boost') > 0) id = now - (asked.baro || -Infinity) >= 60000 ? 'baro' : 'boost';
                else id = UDS_ORDER.find((x) => { const w = x === 'boost' || x === 'baro' ? 0 : hooks.want(x); return w > 0 && now - (asked[x] || -Infinity) >= w; }) || null;
                if (id) { asked[id] = now; hooks.put(id, UDS_VALUE[id]); }
            }
            if (k === 200) c.wall = SET_WALL;
            if (k === 1000) rec.sendNow();
            c.go(100);
            if (segs.length > segAt) { segAt = segs.length; await waitFor(() => store.stats().pending === 0, 5000); }
            if (k % 10 === 0) await settle(3);
        }
        await waitFor(() => store.list().length === 0 && store.stats().pending === 0 && rec.view().up.state === 'idle', 30000);
        await sleep(50);
        out.segs = segs.length;
        out.posted = front.seen.filter((x) => x === 'POST /api/v1/segments').length;
        const trip = segs.length ? segs[0].trip : '';
        const segDir = path.join(recvDir, 'cars', CAR, 'trips', trip, 'seg');
        out.shas = ls(segDir).filter((x) => /\.csv\.gz$/.test(x)).map((x) => x + ' ' + crypto.createHash('sha256').update(fs.readFileSync(path.join(segDir, x))).digest('hex'));
    } catch (e) {
        out.err = String(e && e.stack || e).slice(0, 400);
    } finally {
        try { if (rec) rec.stop(); } catch (e) { /* stopped */ }
        if (front && front.server) await new Promise((res) => { try { front.server.close(() => res()); } catch (e) { res(); } setTimeout(res, 2000); });
        if (recv) { try { await recv.close(); } catch (e) { /* closed */ } }
        rmrf(TMP);
    }
    return out;
}

async function checkLinkE9() {
    const pki = testPki.make({ host: HOST });
    if (!pki) { console.log('info E9 skipped: no test certificates (' + testPki.why + ')'); return; }
    try {
        const A = await e9Run(false, pki);
        if (A.skipped) { console.log('info E9 skipped: ' + A.skipped); return; }
        const B = await e9Run(true, pki);
        ok(!A.err && !B.err && B.sameLink === true, 'E9 the recorder made as main.js makes it now: TripRecorder.uplink, then its store and uploader taken (opts.store + opts.uplink)',
            JSON.stringify([A.err, B.err, B.sameLink]));
        ok(A.shas.length >= 4 && A.shas.length === A.segs && A.posted === A.segs && B.posted === B.segs && JSON.stringify(A.shas) === JSON.stringify(B.shas),
            'E9 the story\'s drive (paired, 3 minutes, the clock set, «Отправить сейчас», off) through TripRecorder.uplink: the real receiver stored the same bytes (' +
            A.shas.length + ' segments, the SHA-256 lists equal)', JSON.stringify({ a: A.shas.map((x) => x.slice(0, 30)), b: B.shas.map((x) => x.slice(0, 30)), posted: [A.posted, B.posted] }));
    } finally {
        testPki.cleanup(pki);
    }
}

main().then((code) => process.exit(code), (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
