'use strict';
/**
 * upload_check.js - checks the trip recorder's uploader (Cat Clusters 0.29.0 «Самописец»: shared/rec_upload.js), its
 * root certificate (shared/rec_roots.js) and the build's internet flag (kit/tools/build.py), against a small HTTPS
 * receiver on 127.0.0.1 that plays API v1, with a test CA and server certificates made at test time
 * (tools/lib/test_pki.js, the openssl CLI):
 *
 *   node tools/upload_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure, on any uncaught exception and on any unhandled rejection.
 *   1. Static: ISRG Root X1's SHA-256 fingerprint; build.py's mguInternet block; no library call newer than Node 8.
 *   2. Helpers: the server address the owner types (normalisation, https only, Cyrillic, IDN), the key's URL-safe
 *      base64 made by hand, what every answer of API v1 means, Retry-After, certificate errors, the lease files.
 *   3. The lease: offline, hotspot, not routed, EACCES (the global lease is used), online; the phone's name never logged.
 *   4. The clock gate: nothing is tried before 2026-01-01.
 *   5. DNS: the lease's servers, then the public ones, then the last good address; our own 8 s timeout; the answer
 *      kept 10 minutes and saved; 'dns' when nothing answers.
 *   6. TLS: a wrong name, an unknown CA (tried once more with Node's own roots), an expired or not yet valid
 *      certificate: state 'tls', no request reached the server, again in 5 minutes; a chain Node's own roots trust;
 *      a leaf with no subject (Let's Encrypt since 2026) passes Node 8's name check through checkIdentity (on newer
 *      Node against a stand-in of Node 8's check), on every request.
 *   7. Pairing: the server's pairing closed (403), a code, pending, accepted; a new code only with the page open.
 *   8. Upload: oldest first, the headers, markSent only after a 2xx; every answer of API v1 -> the right store call,
 *      state and pause; Retry-After (a floor under the backoff, N2-2); the backoff 5 s .. 5 min; kick(); with the real
 *      rec_store too (q/ -> deleted, bad/).
 *   9. The budget: 8 MiB a minute with an 8 MiB burst (and a small one); keep-alive outside it.
 *  10. Keep-alive (R8): /healthz at least every 60 s while a trip is open, whatever the state (refused, full, tls, dns,
 *      unpaired); none without a trip.
 *  11. Sockets: every answer read to its end (one kept-alive socket never stalls), our own connect and request timers
 *      abort, ECONNRESET on a reused socket tried once more at once, the agent dropped on a new lease and on wake,
 *      never two requests at once.
 *  12. server.json: 0600 after an overwrite, atomic, the same host keeps its key, reconnect, forget; a bad file.
 *  13. The app log after a trip: gzipped, the key scrubbed, at most every 6 h, only when it changed.
 *  14. Idle (no timer) with nothing to do; stop(); never throws (throwing store, fs, DNS, log, listeners, https).
 *  15. Privacy: the key, the host, the addresses and the phone's name never in a log line or the view.
 *  16. (0.33.0) Jobs (addJob, another service's GET through this link) and the raw mode: without a job, scenarios 3-14
 *      run again quietly, once as they are and once with a job never due (and one added and removed) on every
 *      uploader: the same checks pass and every view, wake, block and timer is the same; with one: segment, job,
 *      segment while segments wait; nothing before pairing; 404 none_yet, 422, 400 and a 404 without JSON are the
 *      job's (the segments go on), 304 is fine (no backoff), 401 / 403 pending / 503 as for a segment; Retry-After to
 *      ms; the raw mode (the body as a Buffer, its headers, a Content-Length over max cut before the body, a chunked
 *      one cut too, an error's JSON, the job's own deadline); one get a run; a run that never asks (or fails): one
 *      step in 5 s at most; the loop woken for a job's time (5 h ahead); nudge(); addJob refusing what is no job.
 * The uploader runs on a virtual clock (its timers are the check's); the network and the files are real.
 * Node 8 or later: ES2017 and Node 8 APIs only (meant to run under node:8.16.2 too; without openssl there, make the
 * certificates elsewhere with `node tools/lib/test_pki.js --out DIR` and set TEST_PKI_DIR=DIR). Data in a temporary
 * folder.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const tls = require('tls');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const F = require(path.join(SHARED, 'rec_format.js'));
const Uploader = require(path.join(SHARED, 'rec_upload.js'));
const roots = require(path.join(SHARED, 'rec_roots.js'));
const testPki = require(path.join(__dirname, 'lib', 'test_pki.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

const HOST = 'rec.test';
const CAR = 'car-abc123';
const TRIP = '20261215-083012-3f9a';
const X1_SHA256 = '96:BC:EC:06:26:49:76:F3:74:60:77:9A:CF:28:C5:A7:CF:E8:A3:C0:AA:E1:1A:8F:FC:EE:05:C0:BD:DF:08:C6';
const KEY_BYTES = Buffer.from('c4a7e1f00dd15ea5e5c0ffee0123456789abcdef00112233445566778899aabb', 'hex');
const KEY = Uploader.urlB64(KEY_BYTES);          // the canary: never in a log line or the view
const PHONE = 'iPhone - CANARY-PHONE';
const L = Uploader.LIMITS;
const MIB = 1048576;

/* ---------------- helpers ---------------- */

let failed = 0, passed = 0;
const problems = [];
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why !== undefined ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why !== undefined ? ': ' + why : '')); }
}
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { failed++; problems.push(String(e && e.stack || e)); console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setImmediate(r));
async function waitFor(cond, ms) {
    const until = Date.now() + (ms === undefined ? 4000 : ms);
    for (;;) {
        let v = false;
        try { v = cond(); } catch (e) { v = false; }
        if (v) return true;
        if (Date.now() >= until) return false;
        await sleep(2);
    }
}
const sha256hex = (b) => crypto.createHash('sha256').update(b).digest('hex');
const codeErr = (code) => Object.assign(new Error(code), { code });
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const readJsonFile = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } };
const ALL_LOGS = [];
let TMP = null, PKI = null;

/** A virtual clock: the uploader's now(), mono() and timers. */
function makeClock(wall) {
    const c = { wall: typeof wall === 'number' ? wall : Date.UTC(2026, 11, 15, 10, 0, 0), mono: 1000000, timers: [], seq: 0 };
    c.now = () => c.wall;
    c.monoFn = () => c.mono;
    c.setTimeout = (fn, ms) => { const t = { id: ++c.seq, at: c.mono + Math.max(0, Number(ms) || 0), fn }; c.timers.push(t); return t; };
    c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
    c.move = (to) => { if (to > c.mono) { c.wall += to - c.mono; c.mono = to; } };
    c.next = (end) => {
        let best = null;
        c.timers.forEach((t) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && t.id < best.id))) best = t; });
        return best;
    };
    return c;
}

/** Let the uploader finish the step it is in (real I/O); false if it is still busy after `wait` ms. */
async function settle(h, wait) {
    await tick();
    const r = await waitFor(() => !h.up._busy, wait === undefined ? 4000 : wait);
    await tick();
    return r;
}

/** Move the virtual clock on by ms, firing the uploader's timers in order and letting each step finish. */
async function run(h, ms, wait) {
    const end = h.clock.mono + (ms || 0);
    for (let i = 0; i < 20000; i++) {
        await settle(h, wait);
        const t = h.clock.next(end);
        if (!t) break;
        h.clock.clearTimeout(t);
        h.clock.move(t.at);
        t.fn();
    }
    h.clock.move(end);
    await settle(h, wait);
}

/** Fire due timers without waiting for a step to end (and poke), for `realMs` of real time: two steps would overlap. */
async function pump(h, realMs, poke) {
    const until = Date.now() + realMs;
    while (Date.now() < until) {
        if (poke) poke();
        h.clock.timers.filter((t) => t.at <= h.clock.mono).forEach((t) => { h.clock.clearTimeout(t); t.fn(); });
        await sleep(3);
    }
}

/* ---------------- a fake store (the rec_store API the uploader uses) ---------------- */

function segBody(trip, seq) {
    const lines = [];
    for (let i = 0; i < 3; i++) lines.push(F.rowLine(null, 1000 + i * 100, F.freshHex([1]), F.KEYS.map(() => '')));
    const meta = { v: 1, car: CAR, trip, seq, n: 1, final: false, why: 'time', rows: 3, cols: 65 };
    return zlib.gzipSync(Buffer.from(F.segmentText(meta, F.KEYS, lines), 'utf8'));
}

function fakeStore(dir) {
    const s = { dir, car: CAR, ready: Promise.resolve(), q: [], files: Object.create(null), calls: [], qfns: [], n: 0, lastSentAt: null };
    s.add = (o) => {
        const x = o || {};
        const trip = x.trip || TRIP;
        const seq = typeof x.seq === 'number' ? x.seq : s.n;
        s.n++;
        const name = F.segmentName(s.n, trip, seq);
        const body = x.body || (x.size ? crypto.randomBytes(x.size) : segBody(trip, seq));
        s.files[name] = body;
        s.q.push({ name, n: s.n, trip, seq, bytes: body.length, final: false });
        if (!x.quiet) s.emitQueue();
        return name;
    };
    s.emitQueue = () => s.qfns.slice().forEach((f) => f());
    s.list = () => s.q.map((e) => Object.assign({}, e));
    s.read = (name, cb) => new Promise((resolve) => setImmediate(() => {
        const inQ = s.q.some((e) => e.name === name);
        const err = inQ ? null : codeErr('ENOENT');
        const buf = inQ ? s.files[name] : undefined;
        if (typeof cb === 'function') cb(err, buf);
        resolve({ err, buf });
    }));
    const take = (name) => { const i = s.q.findIndex((e) => e.name === name); if (i < 0) return false; s.q.splice(i, 1); return true; };
    s.markSent = (name) => { s.calls.push(['sent', name]); const r = take(name); if (r) s.lastSentAt = Date.UTC(2026, 11, 15); return Promise.resolve(r); };
    s.markBad = (name, why) => { s.calls.push(['bad', name, why]); return Promise.resolve(take(name)); };
    s.onQueue = (fn) => { s.qfns.push(fn); return () => { const i = s.qfns.indexOf(fn); if (i >= 0) s.qfns.splice(i, 1); }; };
    s.onChange = () => () => {};
    s.stats = () => ({ lastSentAt: s.lastSentAt, unsentSegs: s.q.length });
    s.sent = () => s.calls.filter((c) => c[0] === 'sent').length;
    s.bad = () => s.calls.filter((c) => c[0] === 'bad').length;
    return s;
}

/* ---------------- a small receiver playing API v1 ---------------- */

function answer(res, status, obj, headers) {
    const body = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json', 'Content-Length': body.length }, headers || {}));
    res.end(body);
}

function receiver(srv, r, res) {
    const auth = /^Bearer (.+)$/.exec(r.headers.authorization || '');
    const sha = auth ? sha256hex(auth[1]) : null;
    if (r.method === 'GET' && r.path === '/healthz') return answer(res, 200, { ok: true });
    if (r.method === 'POST' && r.path === '/api/v1/pair') {
        if (!srv.pairOpen) return answer(res, 403, { ok: false, error: 'pairing_closed', retry: 'later' });
        let b = null;
        try { b = JSON.parse(r.body.toString('utf8')); } catch (e) { return answer(res, 400, { ok: false, error: 'bad_body', retry: 'never' }); }
        srv.pairBodies.push(b);
        if (srv.approved.has(b.key_sha256)) return answer(res, 200, { ok: true, approved: true });
        srv.pending.set(b.key_sha256, '482193');
        return answer(res, 201, { ok: true, code: '482193', ttl_s: 600 });
    }
    if (r.method === 'GET' && r.path === '/api/v1/ping') {
        if (sha && srv.approved.has(sha)) return answer(res, 200, { ok: true, time: Date.now(), car: CAR, format: 1, maxBody: MIB });
        if (sha && srv.pending.has(sha)) return answer(res, 403, { ok: false, error: 'pending', retry: 'later' });
        return answer(res, 401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' });
    }
    if (!sha || !srv.approved.has(sha)) return answer(res, 401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' });
    if (r.method === 'POST' && r.path === '/api/v1/segments') {
        if (r.headers['x-sha256'] !== sha256hex(r.body)) return answer(res, 422, { ok: false, error: 'bad_checksum', retry: 'never' });
        srv.segs.push({ trip: r.headers['x-trip-id'], seq: r.headers['x-seq'], bytes: r.body.length });
        return answer(res, 201, { ok: true, stored: 'new', rows: 3, warnings: [] });
    }
    if (r.method === 'POST' && r.path === '/api/v1/logs') { srv.logs.push(r); return answer(res, 201, { ok: true }); }
    return answer(res, 404, { ok: false, error: 'not_found', retry: 'backoff' });
}

function makeServer(which, prefix) {
    return new Promise((resolve) => {
        const srv = { prefix: prefix === undefined ? '/rx' : prefix, reqs: [], conns: 0, secure: 0, sockets: new Set(), inflight: 0, maxInflight: 0,
            script: [], pairOpen: true, approved: new Set(), pending: new Map(), pairBodies: [], segs: [], logs: [], clock: null, delay: 0 };
        srv.ctx = tls.createSecureContext(PKI[which]);
        srv.use = (w) => { srv.ctx = tls.createSecureContext(PKI[w]); };
        const server = https.createServer({ cert: PKI[which].cert, key: PKI[which].key, SNICallback: (n, cb) => cb(null, srv.ctx) }, (req, res) => {
            const rec = { method: req.method, url: req.url, path: req.url.indexOf(srv.prefix) === 0 ? req.url.slice(srv.prefix.length) : req.url,
                headers: req.headers, at: srv.clock ? srv.clock.mono : 0, sock: req.socket, body: null };
            srv.reqs.push(rec);
            srv.inflight++;
            srv.maxInflight = Math.max(srv.maxInflight, srv.inflight);
            let done = false;
            const end = () => { if (!done) { done = true; srv.inflight--; } };
            res.on('finish', end);
            res.on('close', end);
            const chunks = [];
            req.on('error', () => {});
            req.on('data', (c) => chunks.push(c));
            req.on('end', () => {
                rec.body = Buffer.concat(chunks);
                const i = srv.script.findIndex((s) => !s.path || s.path === rec.path);
                const fn = i >= 0 ? srv.script.splice(i, 1)[0].fn : receiver;
                const go = () => { try { fn(srv, rec, res, req); } catch (e) { problems.push('server: ' + e.stack); res.destroy(); } };
                if (srv.delay) setTimeout(go, srv.delay); else go();
            });
        });
        server.keepAliveTimeout = 120000;
        server.on('connection', (s) => { srv.conns++; srv.sockets.add(s); s.on('close', () => srv.sockets.delete(s)); s.on('error', () => {}); });
        server.on('secureConnection', () => { srv.secure++; });
        server.on('tlsClientError', () => {});
        server.on('clientError', () => {});
        srv.server = server;
        srv.close = () => new Promise((r) => { srv.sockets.forEach((s) => s.destroy()); server.close(() => r()); });
        srv.approve = () => { srv.pending.forEach((code, sha) => srv.approved.add(sha)); srv.pending.clear(); };
        srv.count = (p, m) => srv.reqs.filter((r) => r.path === p && (!m || r.method === m)).length;
        srv.once = (p, fn) => srv.script.push({ path: p, fn });
        srv.reset = () => { srv.reqs = []; srv.segs = []; srv.logs = []; srv.pairBodies = []; srv.script = []; srv.conns = 0; srv.secure = 0; srv.maxInflight = 0; srv.delay = 0; };
        server.listen(0, '127.0.0.1', () => { srv.port = server.address().port; resolve(srv); });
    });
}

/** status, json (or a raw body), headers: a scripted answer. */
function reply(status, body, headers) {
    return (srv, r, res) => {
        if (body === undefined || body === null) { res.writeHead(status, Object.assign({ 'Content-Length': 0 }, headers || {})); res.end(); return; }
        if (Buffer.isBuffer(body) || typeof body === 'string') {
            const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
            res.writeHead(status, Object.assign({ 'Content-Type': 'text/html', 'Content-Length': b.length }, headers || {}));
            res.end(b);
            return;
        }
        answer(res, status, body, headers);
    };
}

/* ---------------- an uploader on a virtual clock ---------------- */

let hn = 0;
const HARNESSES = [];
function harness(srv, o) {
    const x = o || {};
    const dir = path.join(TMP, 'h' + (++hn));
    const run_ = path.join(dir, 'run');
    const recDir = path.join(dir, 'rec');
    fs.mkdirSync(dir);
    fs.mkdirSync(run_);
    fs.mkdirSync(recDir);
    const clock = makeClock(x.wall);
    if (srv) { srv.clock = clock; srv.reset(); }
    const h = { dir, recDir, runDir: run_, clock, logs: [], dnsAsks: [], dnsAt: [], cancels: 0, srv, changes: 0 };
    h.leaseFile = path.join(dir, 'uplink.json');
    h.serverFile = path.join(recDir, 'server.json');
    if (x.lease !== null) writeJson(h.leaseFile, x.lease || { interface: 'vethuplink', ip: '127.0.0.1', prefix: 28, router: '127.0.0.1', dns: ['10.9.9.9'], leaseSeconds: 3600, updated: 1 });
    h.store = x.store || (x.makeStore ? x.makeStore(recDir) : fakeStore(recDir));
    h.dnsAnswer = (servers) => (servers[0] === '10.9.9.9' ? ['127.0.0.1'] : codeErr('ECONNREFUSED'));
    const log = {};
    ['info', 'warn', 'error'].forEach((l) => { log[l] = (m) => { h.logs.push(l + ' ' + m); ALL_LOGS.push(String(m)); }; });
    const resolve4 = (servers, host, cb) => {
        h.dnsAsks.push(servers.join(',') + ' ' + host);
        h.dnsAt.push(clock.mono);
        const a = h.dnsAnswer(servers, host);
        if (a === 'hang') return () => { h.cancels++; setImmediate(() => cb(codeErr('ECANCELLED'))); };
        setImmediate(() => (a instanceof Error ? cb(a) : cb(null, a)));
        return () => {};
    };
    if (x.paired) {
        writeJson(h.serverFile, { v: 1, host: HOST, port: srv.port, prefix: srv.prefix, key: KEY, paired: true, ip: null });
        srv.approved.add(sha256hex(KEY));
    }
    h.up = new Uploader(Object.assign({
        store: h.store, dataDir: dir, dir: recDir, log, version: '0.29.0', now: clock.now, mono: clock.monoFn,
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ca: PKI.ca,
        globalLeasePath: path.join(run_, 'lease.json'), statusPath: path.join(run_, 'status.json'), resolve4,
        randomBytes: () => Buffer.from(KEY_BYTES)
    }, x.opts || {}));
    h.up.onChange(() => { h.changes++; });
    HARNESSES.push(h);
    return h;
}

async function started(h) {
    h.up.start();
    await waitFor(() => h.up._ready);
    await run(h, 0);
    return h;
}

const segPosts = (srv) => srv.reqs.filter((r) => r.path === '/api/v1/segments');

/* ---------------- 1. static ---------------- */

function checkStatic() {
    const pem = roots.ISRG_ROOT_X1;
    const der = Buffer.from(pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, ''), 'base64');
    const fp = crypto.createHash('sha256').update(der).digest('hex').toUpperCase().match(/../g).join(':');
    ok(fp === X1_SHA256, 'rec_roots: ISRG Root X1, SHA-256 fingerprint ' + X1_SHA256.slice(0, 11) + '...', fp);
    ok(Array.isArray(roots.ROOTS) && roots.ROOTS.length === 1 && roots.ROOTS[0] === pem, 'rec_roots: ROOTS holds X1 only');
    ok(der.indexOf(Buffer.from('ISRG Root X1')) > 0 && /^-----BEGIN CERTIFICATE-----\n/.test(pem) && /\n-----END CERTIFICATE-----\n$/.test(pem), 'rec_roots: a PEM certificate named ISRG Root X1');
    ok(!!tls.createSecureContext({ ca: roots.ROOTS }), 'rec_roots: Node takes it as `ca`');

    const py = fs.readFileSync(path.join(ROOT, 'kit', 'tools', 'build.py'), 'utf8');
    const a = py.indexOf("if spec.get('autostart'):");
    const b = py.indexOf("    if spec.get('internet'):\n        pkg['mguInternet'] = True\n");
    const c = py.indexOf('json.dump(pkg,');
    ok(a > 0 && b > a && c > b, 'build.py: app.json "internet" -> package.json mguInternet, after autostart, before package.json is written');

    // a light scan (the real one is tools/es2017_check.js): library calls Node 8.16.2 lacks
    // the patterns are strings (so this file does not find itself)
    const NEW = [['\\bnew URL\\(|\\bURLSearchParams\\b', 'URL globals'], ['hrtime\\.bigint', 'hrtime.bigint'], ['\\bfs\\.rm(Sync)?\\(|\\brmSync\\(', 'fs.rm'],
        ['withFileTypes', 'readdir withFileTypes'], ['dns\\.promises|fs\\.promises|require\\([\'"](dns|fs)/promises', 'promises APIs'], ['\\.pipeline\\(|events\\.once\\(', 'stream.pipeline / events.once'],
        ['randomUUID|AbortController|TextEncoder|TextDecoder|queueMicrotask|structuredClone|globalThis', 'newer globals'],
        ['\\.description\\b|\\bIntl\\.|toLocale\\w*String', 'Symbol.description / Intl'], ['\\.finally\\(|\\.flat(Map)?\\(|Object\\.fromEntries|\\.trim(Start|End)\\(|\\.matchAll\\(|\\.replaceAll\\(', 'ES2018+ library'],
        ['Promise\\.(allSettled|any)\\b|\\.at\\(-?\\d|Object\\.hasOwn\\(|recursive\\s*:', 'newer library'], ['generateKeyPair|X509Certificate|setSecureContext|closeAllConnections', 'newer crypto / server calls'],
        ['catch\\s*\\{|\\?\\.[A-Za-z_$(]|\\?\\?', 'ES2019+ syntax']].map((n) => [new RegExp(n[0]), n[1]]);
    const files = [path.join(SHARED, 'rec_upload.js'), path.join(SHARED, 'rec_roots.js'), __filename, path.join(__dirname, 'lib', 'test_pki.js')];
    const bad = [];
    files.forEach((f) => {
        const raw = fs.readFileSync(f, 'utf8');
        if (raw.indexOf('base64' + 'url') >= 0 || raw.indexOf("require('node" + ':') >= 0) bad.push(path.basename(f) + ': a Node 14+ encoding or node: require');
        const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
        src.split('\n').forEach((ln, i) => NEW.forEach((n) => { if (n[0].test(ln)) bad.push(path.basename(f) + ':' + (i + 1) + ' ' + n[1]); }));
    });
    ok(!bad.length, 'Node 8: no newer library call or syntax in rec_upload.js, rec_roots.js and these checks', bad.join(', '));
}

/* ---------------- 2. helpers ---------------- */

function checkHelpers() {
    const N = Uploader.normalizeHost;
    const cases = [
        ['rec.example.com', { host: 'rec.example.com', port: 443, prefix: '' }],
        ['  HTTPS://Rec.Example.COM/  ', { host: 'rec.example.com', port: 443, prefix: '' }],
        ['rec.example.com:8443/Logger/V1/', { host: 'rec.example.com', port: 8443, prefix: '/Logger/V1' }],
        ['https://rec.example.com:443', { host: 'rec.example.com', port: 443, prefix: '' }],
        ['пример.рф', { host: 'xn--e1afmkfd.xn--p1ai', port: 443, prefix: '' }],
        ['https://ЗАПИСЬ.ПРИМЕР.РФ/rec', { host: 'xn--80ane1al0e.xn--e1afmkfd.xn--p1ai', port: 443, prefix: '/rec' }],
        ['xn--e1afmkfd.xn--p1ai', { host: 'xn--e1afmkfd.xn--p1ai', port: 443, prefix: '' }],
        ['http://rec.example.com', 'https'], ['HTTP://rec.example.com', 'https'],
        ['ftp://rec.example.com', 'format'], ['1.2.3.4', 'format'], ['rec', 'format'], ['', 'format'], ['   ', 'format'],
        ['user:pw@rec.example.com', 'format'], ['rec.example.com:0', 'format'], ['rec.example.com:70000', 'format'],
        ['rec.example.com:44a', 'format'], ['rec.example.com?x=1', 'format'], ['rec.example.com/a b', 'format'],
        ['rec.example.com/..', 'format'], ['rec.example.com/a/b/c/d/e', 'format'], ['-rec.example.com', 'format'],
        ['rec.example.com/' + 'a'.repeat(70), 'format'], ['[::1]', 'format'],
        ['пример.com', 'latin'], ['rec.example.com/путь', 'latin'], ['rеc.example.com', 'latin'], ['rec.example.com\t', null],
        ['хттпс://пример.рф', 'latin'], ['rec.exa\u00a0mple.com', 'latin'], ['rec.example.com\u00a0', null]
    ];
    let bad = [];
    cases.forEach((c) => {
        const r = N(c[0]);
        if (c[1] === null) { if (!r.ok) bad.push(JSON.stringify(c[0]) + ' -> ' + JSON.stringify(r)); return; }
        if (typeof c[1] === 'string') { if (r.ok || r.why !== c[1]) bad.push(JSON.stringify(c[0]) + ' -> ' + JSON.stringify(r)); return; }
        if (!r.ok || r.host !== c[1].host || r.port !== c[1].port || r.prefix !== c[1].prefix) bad.push(JSON.stringify(c[0]) + ' -> ' + JSON.stringify(r));
    });
    ok(!bad.length, 'setHost: ' + cases.length + ' typed addresses normalised or refused (https only, no raw address, Cyrillic: latin, .рф: xn--)', bad.join('; '));
    ok(N(undefined).why === 'format' && N(42).why === 'format' && N({}).why === 'format', 'setHost: not a string -> format');

    const k = Uploader.urlB64(crypto.randomBytes(32));
    const back = Buffer.from(k.replace(/-/g, '+').replace(/_/g, '/') + '=', 'base64');
    ok(/^[A-Za-z0-9_-]{43}$/.test(k) && back.length === 32, 'key: 32 random bytes -> 43 URL-safe base64 characters, no padding', k.length);
    ok(Uploader.urlB64(Buffer.from([0xfb, 0xff, 0xbf])) === '-_-_' && Uploader.urlB64(Buffer.from([0xff])) === '_w', 'key: + and / become - and _ (made by hand: Node 8 has no such encoding)');

    const C = Uploader.classify;
    const table = [
        [201, { ok: true, stored: 'new' }, 'ok'], [200, { ok: true, stored: 'duplicate' }, 'ok'], [204, null, 'ok'],
        [400, { error: 'bad_header', retry: 'never' }, 'never'], [400, null, 'never'], [411, null, 'never'], [413, null, 'never'],
        [415, null, 'never'], [422, { error: 'bad_checksum', retry: 'never' }, 'never'], [422, null, 'never'], [409, { error: 'too_many_variants', retry: 'never' }, 'never'],
        [401, { error: 'bad_token', retry: 'later' }, 'refused'], [401, null, 'refused'], [403, { error: 'wrong_car', retry: 'later' }, 'refused'], [403, null, 'refused'],
        [403, { error: 'pending', retry: 'later' }, 'pending'], [422, { error: 'format_unsupported', retry: 'later' }, 'later'],
        [507, { error: 'storage_full', retry: 'later' }, 'full'], [507, null, 'full'], [429, { error: 'rate_limited', retry: 'backoff' }, 'backoff'], [429, null, 'backoff'],
        [500, null, 'backoff'], [502, null, 'backoff'], [503, { retry: 'backoff' }, 'backoff'], [404, null, 'backoff'], [302, null, 'backoff'],
        [500, { error: 'x', retry: 'never' }, 'never']
    ];
    bad = table.filter((t) => C(t[0], t[1], null) !== t[2]).map((t) => t[0] + ' ' + JSON.stringify(t[1]) + ' -> ' + C(t[0], t[1], null));
    ok(!bad.length, 'API v1: ' + table.length + ' answers -> sent / refused for good / pause / backoff (the JSON "retry" wins, else the status)', bad.join('; '));
    ok(C(0, null, codeErr('ECONNRESET')) === 'net' && C(0, null, codeErr('CERT_HAS_EXPIRED')) === 'tls', 'API v1: no answer -> net, a refused certificate -> tls');

    const RA = Uploader.retryAfterMs;
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    ok(RA('7', now) === 7000 && RA(' 1800 ', now) === 1800000 && RA(['30', '5'], now) === 30000 && RA('x', now) === null && RA('-5', now) === null &&
        RA(undefined, now) === null && RA(new Date(now + 90000).toUTCString(), now) === 90000, 'Retry-After: seconds, an HTTP date, garbage -> null');

    const K = Uploader.certKind;
    const node8Name = Object.assign(new Error('Hostname/IP doesn\'t match certificate\'s altnames: "Host: rec.test. is not in the cert\'s altnames: DNS:other.test"'),
        { reason: 'Host: rec.test. is not in the cert\'s altnames: DNS:other.test', host: 'rec.test', cert: {} });
    ok(K(codeErr('UNABLE_TO_VERIFY_LEAF_SIGNATURE')) === 'issuer' && K(codeErr('UNABLE_TO_GET_ISSUER_CERT_LOCALLY')) === 'issuer' &&
        K(codeErr('SELF_SIGNED_CERT_IN_CHAIN')) === 'issuer', 'TLS: issuer errors (worth Node\'s own roots)');
    ok(K(node8Name) === 'name' && K(codeErr('ERR_TLS_CERT_ALTNAME_INVALID')) === 'name' && K(codeErr('CERT_HAS_EXPIRED')) === 'date' &&
        K(codeErr('CERT_NOT_YET_VALID')) === 'date' && K(codeErr('DEPTH_ZERO_SELF_SIGNED_CERT')) === 'other' && K(codeErr('EPROTO')) === 'other',
    'TLS: a wrong name (Node 8: no code, only reason), dates, self-signed -> not retried');
    ok(K(codeErr('ECONNRESET')) === null && K(null) === null && K(codeErr('ETIMEDOUT')) === null, 'TLS: network errors are not certificate errors');

    const LO = Uploader.leaseOf;
    ok(JSON.stringify(LO({ ip: '172.20.10.7', dns: ['172.20.10.1', 'fe80::1', 'x'] })) === '{"ip":"172.20.10.7","dns":["172.20.10.1"]}' &&
        LO({ ip: '300.1.1.1', dns: ['1.1.1.1'] }) === null && LO(null) === null && LO({ ip: 'fe80::1', dns: [] }) === null &&
        JSON.stringify(LO({ ip: '10.0.0.2' })) === '{"ip":"10.0.0.2","dns":[]}', 'lease: IPv4 only');
    const HS = Uploader.hotspotOf;
    ok(HS({ state: 'searching', wifi: { enabled: true, paused: 'carplay' } }) && !HS({ state: 'online', wifi: { enabled: true, paused: 'carplay' } }) &&
        !HS({ state: 'searching', wifi: { enabled: false, paused: 'carplay' } }) && !HS({ state: 'x', wifi: { enabled: true } }) && !HS(null),
    'status.json: hotspot = Wi-Fi on, not online, paused for wireless CarPlay');
    ok(L.RATE === 8 * MIB && L.BURST === 8 * MIB && L.MAX_SEGMENT === MIB && L.KEEP_MS <= 60000 - L.LEASE_MS && L.CONNECT_MS === 15000 &&
        L.DEADLINE_MS === 60000 && L.DNS_TIMEOUT_MS === 8000, 'limits: 8 MiB/min, 8 MiB burst, keep-alive within 60 s, 15 s / 60 s / 8 s timers');
}

/* ---------------- 3. lease ---------------- */

async function checkLease(srv) {
    // offline: no lease anywhere
    let h = harness(srv, { lease: null, paired: true });
    h.store.add();
    await started(h);
    ok(h.up.view().state === 'offline' && srv.reqs.length === 0, 'lease: none -> offline, nothing sent', h.up.view().state);
    ok(h.clock.next(Infinity) && h.clock.next(Infinity).at - h.clock.mono === L.LEASE_MS, 'lease: looked at again in 5 s');
    // hotspot: Wi-Fi waits behind wireless CarPlay
    writeJson(path.join(h.runDir, 'status.json'), { device: { kind: 'wifi', name: PHONE }, state: 'searching', wifi: { enabled: true, link: 'idle', ssid: PHONE, paused: 'carplay', saved: [PHONE] } });
    await run(h, L.LEASE_MS);
    ok(h.up.view().state === 'hotspot' && srv.reqs.length === 0, 'lease: none, Wi-Fi paused for CarPlay -> hotspot', h.up.view().state);
    // not routed: the global lease only
    writeJson(path.join(h.runDir, 'lease.json'), { interface: 'wlan1', ip: '127.0.0.1', dns: ['10.9.9.9'] });
    await run(h, L.LEASE_MS);
    ok(h.up.view().state === 'notrouted' && srv.reqs.length === 0, 'lease: only /run/mgu-uplink/lease.json -> notrouted', h.up.view().state);
    // online: data/uplink.json
    writeJson(h.leaseFile, { interface: 'wlan1', ip: '127.0.0.1', dns: ['10.9.9.9'] });
    await run(h, L.LEASE_MS);
    ok(h.store.sent() === 1 && h.up.view().state === 'idle', 'lease: data/uplink.json -> online, sent', h.up.view().state);
    ok(!h.logs.some((l) => l.indexOf('CANARY') >= 0 || l.indexOf('iPhone') >= 0), 'lease: the phone\'s name (status.json) never logged');
    h.up.stop();

    // EACCES on data/uplink.json: the global lease's address and DNS, and try
    const fsx = Object.assign(Object.create(fs), {
        readFile: function (p) {
            const cb = arguments[arguments.length - 1];
            if (String(p).slice(-11) === 'uplink.json') { setImmediate(() => cb(codeErr('EACCES'))); return; }
            return fs.readFile.apply(fs, arguments);
        }
    });
    h = harness(srv, { paired: true, opts: { fs: fsx } });
    writeJson(path.join(h.runDir, 'lease.json'), { interface: 'wlan1', ip: '127.0.0.1', dns: ['10.9.9.9'] });
    h.store.add();
    await started(h);
    ok(h.store.sent() === 1 && h.dnsAsks[0] === '10.9.9.9 ' + HOST, 'lease: EACCES on data/uplink.json -> the global lease\'s DNS, sent', h.dnsAsks.join(';'));
    ok(h.logs.filter((l) => /EACCES/.test(l)).length === 1, 'lease: EACCES logged once', h.logs.join(' | '));
    h.up.stop();
    h = harness(srv, { paired: true, opts: { fs: fsx } });
    h.store.add();
    await started(h);
    ok(h.up.view().state === 'offline' && h.store.sent() === 0, 'lease: EACCES and no global lease -> offline', h.up.view().state);
    h.up.stop();
}

/* ---------------- 4. the clock ---------------- */

async function checkClock(srv) {
    const h = harness(srv, { paired: true, wall: Date.UTC(2023, 7, 18, 6, 0, 0) });
    h.store.add();
    await started(h);
    ok(h.up.view().state === 'clock' && srv.reqs.length === 0 && h.dnsAsks.length === 0, 'clock: before 2026-01-01 -> clock, no DNS, no request', h.up.view().state);
    const t = h.clock.next(Infinity);
    ok(t && t.at - h.clock.mono === 10000, 'clock: looked at again in 10 s');
    await run(h, 30000);
    ok(srv.reqs.length === 0, 'clock: still nothing while unset');
    h.clock.wall = Date.UTC(2026, 11, 15, 10, 0, 0);
    await run(h, 10000);
    ok(h.store.sent() === 1 && h.up.view().state === 'idle', 'clock: set -> sent', h.up.view().state);
    h.up.stop();
}

/* ---------------- 5. DNS ---------------- */

async function checkDns(srv) {
    // the lease's servers fail -> the public ones
    let h = harness(srv, { paired: true });
    h.dnsAnswer = (servers) => (servers[0] === '1.1.1.1' ? ['127.0.0.1'] : codeErr('ESERVFAIL'));
    h.store.add();
    await started(h);
    ok(h.dnsAsks.join(';') === '10.9.9.9 rec.test;1.1.1.1,9.9.9.9 rec.test' && h.store.sent() === 1, 'dns: the lease\'s servers, then 1.1.1.1 / 9.9.9.9', h.dnsAsks.join(';'));
    await waitFor(() => (readJsonFile(h.serverFile) || {}).ip === '127.0.0.1');
    ok((readJsonFile(h.serverFile) || {}).ip === '127.0.0.1', 'dns: a good answer saved in server.json (the last good address)');
    h.store.add();
    await run(h, 60000);
    ok(h.dnsAsks.length === 2 && h.store.sent() === 2, 'dns: the answer kept (no question a minute later)', h.dnsAsks.length);
    h.clock.move(h.clock.mono + L.DNS_CACHE_MS);
    h.store.add();
    await run(h, 0);
    ok(h.dnsAsks.length === 4 && h.store.sent() === 3, 'dns: asked again after 10 minutes', h.dnsAsks.length);
    h.up.stop();

    // a resolver that never answers: our own 8 s timer and cancel()
    h = harness(srv, { paired: true });
    h.dnsAnswer = (servers) => (servers[0] === '10.9.9.9' ? 'hang' : ['127.0.0.1']);
    h.store.add();
    h.up.start();
    await waitFor(() => h.up._ready);
    await run(h, 0, 150);
    ok(h.dnsAsks.length === 1 && h.store.sent() === 0, 'dns: a question that hangs: waiting');
    await run(h, L.DNS_TIMEOUT_MS - 1, 150);
    ok(h.dnsAsks.length === 1 && h.cancels === 0, 'dns: not given up before 8 s');
    await run(h, 1, 150);
    await run(h, 0);
    ok(h.cancels === 1 && h.dnsAsks.length === 2 && h.store.sent() === 1, 'dns: cancel() at 8 s, then the public resolvers', h.cancels + ' ' + h.dnsAsks.join(';'));
    h.up.stop();

    // publicDns false: the last good address, never a public resolver
    h = harness(srv, { opts: { config: { publicDns: false } } });
    writeJson(h.serverFile, { v: 1, host: HOST, port: srv.port, prefix: srv.prefix, key: KEY, paired: true, ip: '127.0.0.1' });
    h.dnsAnswer = () => codeErr('ETIMEOUT');
    h.store.add();
    await started(h);
    ok(h.dnsAsks.join(';') === '10.9.9.9 rec.test' && h.store.sent() === 1, 'dns: publicDns false -> no public resolver; the saved address used', h.dnsAsks.join(';'));
    h.up.stop();

    // nothing answers, nothing saved: 'dns'
    h = harness(srv, { paired: true });
    h.dnsAnswer = () => codeErr('ENOTFOUND');
    h.store.add();
    await started(h);
    let v = h.up.view();
    ok(v.state === 'dns' && v.host === HOST && v.nextMs === 5000 && srv.reqs.length === 0, 'dns: no answer -> dns (host shown), again in 5 s', JSON.stringify(v));
    h.dnsAnswer = (servers) => (servers[0] === '10.9.9.9' ? ['127.0.0.1'] : codeErr('ENOTFOUND'));
    await run(h, 5000);
    v = h.up.view();
    ok(v.state === 'idle' && h.store.sent() === 1, 'dns: answers again -> sent', v.state);
    h.up.stop();
}

/* ---------------- 6. TLS ---------------- */

async function tlsCase(which, expectWhy, expectConns, label) {
    const srv = await makeServer(which);
    const h = harness(srv, { paired: true });
    h.store.add();
    await started(h);
    const v = h.up.view();
    ok(v.state === 'tls' && v.why === expectWhy && v.nextMs === L.TLS_RETRY_MS, 'tls: ' + label + ' -> tls (' + expectWhy + '), again in 5 min', JSON.stringify(v));
    ok(srv.reqs.length === 0 && srv.conns === expectConns && h.store.calls.length === 0,
        'tls: ' + label + ': no request reached the server (' + expectConns + ' handshake' + (expectConns > 1 ? 's: X1, then Node\'s own roots' : ', not retried') + ')',
        'reqs ' + srv.reqs.length + ', conns ' + srv.conns);
    if (which === 'wrongName') {
        srv.use('ok');
        await run(h, L.TLS_RETRY_MS - 1);
        ok(srv.reqs.length === 0, 'tls: nothing tried again before 5 min');
        await run(h, 1);
        ok(h.store.sent() === 1 && h.up.view().state === 'idle', 'tls: the certificate fixed -> sent after 5 min', h.up.view().state);
    }
    h.up.stop();
    await srv.close();
}

/**
 * Node 8's tls.checkServerIdentity as far as the subject goes (lib/tls.js of 8.16.2): a host name is checked only when
 * cert.subject is set ("Cert is empty" otherwise); an IP before that. Newer Node checks the SAN either way, so on the
 * Mac this stands in for the car's Node; under node:8 the real one runs.
 */
const NODE8 = /^v8\./.test(process.version);
function node8Check(real) {
    return (host, cert) => {
        if (!net.isIP(String(host)) && !(cert && cert.subject)) {
            return Object.assign(new Error('Hostname/IP doesn\'t match certificate\'s altnames: "Cert is empty"'), { reason: 'Cert is empty', host, cert });
        }
        return real(host, cert);
    };
}

/** CAR7: Let's Encrypt's leaves have no subject since 2026; Node 8 refused them ("Cert is empty"). */
async function checkNoSubject() {
    const real = tls.checkServerIdentity;
    if (!NODE8) tls.checkServerIdentity = node8Check(real);
    let res = null, threw = null;
    try {
        const C = Uploader.checkIdentity;
        // certificates as Node 8's getPeerCertificate() gives them: an empty subject is left out
        const san = { subjectaltname: 'DNS:' + HOST, issuer: { CN: 'R12' }, valid_from: 'x', valid_to: 'y' };
        const sanFrozen = Object.freeze(Object.assign({}, san));
        res = {
            right: C(HOST, sanFrozen),
            plain: tls.checkServerIdentity(HOST, san),
            wrong: C('evil.test', san),
            none: C(HOST, { issuer: { CN: 'R12' } }),
            cn: C(HOST, { subject: { CN: HOST } }),
            cnWrong: C(HOST, { subject: { CN: 'other.test' } }),
            ipOk: C('127.0.0.1', { subjectaltname: 'IP Address:127.0.0.1' }),
            ipDns: C('127.0.0.1', { subjectaltname: 'DNS:' + HOST }),
            wild: C('a.b.' + HOST, { subjectaltname: 'DNS:*.' + HOST }),
            evil: C(HOST, Object.defineProperty({}, 'subject', { get() { throw new Error('boom'); } })),
            kept: !('subject' in sanFrozen)
        };
    } catch (e) { threw = e; } finally { tls.checkServerIdentity = real; }
    ok(!threw && res && res.plain instanceof Error && /Cert is empty/.test(res.plain.message), 'tls: (the stand-in) Node 8\'s own check refuses a certificate with no subject: "Cert is empty"' + (NODE8 ? ' (the real Node 8)' : ''),
        threw ? threw.stack : res && String(res.plain));
    ok(!threw && res && res.right === undefined && res.kept, 'tls: checkIdentity passes a certificate with the host in its SAN and no subject (Let\'s Encrypt since 2026), the cert untouched',
        res && String(res.right));
    ok(!threw && res && res.wrong instanceof Error && Uploader.certKind(res.wrong) === 'name' && res.none instanceof Error && Uploader.certKind(res.none) === 'name' &&
        res.cnWrong instanceof Error && res.ipDns instanceof Error && res.wild instanceof Error,
        'tls: ... and still refuses another name, no SAN and no subject, a wrong CN, an IP host the SAN does not list, a two-level wildcard (state tls, why name)',
        res && [res.wrong, res.none, res.cnWrong, res.ipDns, res.wild].map(String).join(' | '));
    ok(!threw && res && res.cn === undefined && res.ipOk === undefined, 'tls: ... a CN-only certificate and an IP in the SAN pass as before', res && [res.cn, res.ipOk].map(String).join(' | '));
    ok(!threw && res && res.evil instanceof Error && Uploader.certKind(res.evil) === 'name', 'tls: checkIdentity never throws (it runs inside TLS\'s own callback): a refusal', res && String(res.evil));
    // live: a server whose leaf has no subject, through the uploader's own request (on Node 8 only the hook lets it in)
    if (!PKI.noSubject) { console.log('skip tls: no certificate without a subject (' + (testPki.why || 'this openssl cannot make one') + ')'); return; }
    const srv = await makeServer('noSubject');
    const h = harness(srv, { paired: true });
    h.store.add();
    await started(h);
    ok(h.store.sent() === 1 && h.up.view().state === 'idle' && segPosts(srv).length === 1, 'tls: a live server with a leaf that has no subject (SAN only): sent' + (NODE8 ? ' (Node 8)' : ''),
        JSON.stringify(h.up.view()));
    h.up.stop();
    await srv.close();
}

async function checkTls() {
    await checkNoSubject();
    await tlsCase('wrongName', 'name', 1, 'a certificate for another name');
    await tlsCase('otherCa', 'issuer', 2, 'a certificate from an unknown CA');
    await tlsCase('expired', 'date', 1, 'an expired certificate');
    await tlsCase('future', 'date', 1, 'a not yet valid certificate');

    // a chain that does not end at our root but at one Node's own store trusts: used, and kept for the server
    const srv = await makeServer('ok');
    const nodeStore = { Agent: https.Agent, request: (o) => https.request(o.ca ? o : Object.assign({}, o, { ca: PKI.ca })) };
    const h = harness(srv, { paired: true, opts: { ca: PKI.otherCa.ca, https: nodeStore } });
    h.store.add();
    h.store.add({ quiet: true });
    await started(h);
    ok(h.store.sent() === 2 && srv.conns === 2 && segPosts(srv).length === 2, 'tls: another root that Node\'s own store trusts -> sent; the next one straight away',
        'conns ' + srv.conns + ', sent ' + h.store.sent());
    ok(h.logs.some((l) => /does not end at ISRG Root X1/.test(l)), 'tls: that is logged');
    h.up.stop();
    await srv.close();

    // rejectUnauthorized is never off: the request options
    const seen = [];
    const spy = { Agent: https.Agent, request: (o) => { seen.push(o); return https.request(o); } };
    const srv2 = await makeServer('ok');
    const h2 = harness(srv2, { paired: true, opts: { https: spy } });
    h2.store.add();
    await started(h2);
    const o = seen[0] || {};
    ok(o.rejectUnauthorized === true && o.servername === HOST && o.host === HOST && o.ca === PKI.ca && o.localAddress === '127.0.0.1' &&
        o.agent && o.agent.maxSockets === 1 && o.agent.keepAlive === true && !('timeout' in o), 'tls: rejectUnauthorized true, servername = the host, ca, bound to the lease, one kept-alive socket',
    JSON.stringify({ r: o.rejectUnauthorized, s: o.servername, l: o.localAddress }));
    h2.up.stop();
    await srv2.close();

    // every request carries the name check (CAR7): pairing, ping, keep-alive, segments
    const seen3 = [];
    const spy3 = { Agent: https.Agent, request: (x) => { seen3.push(x); return https.request(x); } };
    const srv3 = await makeServer('ok');
    const h3 = harness(srv3, { opts: { https: spy3 } });
    await started(h3);
    h3.up.pageOpen(true);
    await h3.up.setHost(HOST + ':' + srv3.port + srv3.prefix);
    await run(h3, 0);
    await run(h3, L.PAIR_PAGE_MS);
    h3.up.pageOpen(false);
    h3.up.setTrip(true);
    await run(h3, 2 * L.PAIR_IDLE_MS);
    srv3.approve();
    h3.store.add();
    await run(h3, L.PAIR_IDLE_MS);
    const paths = {};
    seen3.forEach((x) => { const k = String(x.path).slice(srv3.prefix.length); paths[k] = (paths[k] || 0) + 1; });
    ok(['/api/v1/pair', '/api/v1/ping', '/healthz', '/api/v1/segments'].every((k) => paths[k] > 0) && seen3.every((x) => x.checkServerIdentity === Uploader.checkIdentity),
        'tls: every request (pair, ping, keep-alive, segments) carries checkIdentity', JSON.stringify(paths) + ' ' + seen3.filter((x) => x.checkServerIdentity !== Uploader.checkIdentity).length + ' without');
    h3.up.stop();
    await srv3.close();
}

/* ---------------- 7. pairing ---------------- */

async function checkPairing(srv) {
    srv.pairOpen = false;
    srv.approved.clear();
    srv.pending.clear();
    const h = harness(srv);
    await started(h);
    ok(h.up.view().state === 'noserver', 'pairing: no server -> noserver');
    h.up.pageOpen(true);
    const r = await h.up.setHost(HOST + ':' + srv.port + srv.prefix);
    await run(h, 0);
    let v = h.up.view();
    ok(r.ok && v.state === 'pairing' && v.why === 'closed' && v.code === null && v.nextMs === L.PAIR_PAGE_MS && srv.count('/api/v1/pair') === 1,
        'pairing: the server\'s pairing closed (403) -> pairing, why closed, again in 10 s', JSON.stringify(v));
    const p0 = srv.reqs[0];
    ok(p0 && !p0.headers.authorization, 'pairing: /pair carries no key');
    srv.pairOpen = true;
    await run(h, L.PAIR_PAGE_MS);
    v = h.up.view();
    const body = srv.pairBodies[0] || {};
    ok(v.state === 'pairing' && v.code === '482193' && v.why === null, 'pairing: the window open -> a code on the page', JSON.stringify(v));
    ok(body.car === CAR && body.key_sha256 === sha256hex(KEY) && body.app === '0.29.0' && Object.keys(body).length === 3,
        'pairing: the body is {car, key_sha256, app}', JSON.stringify(body));
    const cfg = readJsonFile(h.serverFile) || {};
    ok(cfg.key === KEY && cfg.paired === false && cfg.host === HOST, 'pairing: server.json holds the key, not paired yet');
    await run(h, L.PAIR_PAGE_MS);
    ok(srv.count('/api/v1/ping') === 1 && h.up.view().state === 'pairing', 'pairing: ping every 10 s with the page open: 403 pending -> still pairing');
    h.up.pageOpen(false);
    await run(h, L.PAIR_PAGE_MS);         // the ping already due
    const pings = srv.count('/api/v1/ping');
    await run(h, L.PAIR_IDLE_MS - 1);
    ok(srv.count('/api/v1/ping') === pings, 'pairing: with the page closed, not before 60 s', srv.count('/api/v1/ping') - pings);
    await run(h, 1);
    ok(srv.count('/api/v1/ping') === pings + 1, 'pairing: ... and at 60 s');
    srv.approve();
    h.store.add();
    await run(h, L.PAIR_IDLE_MS);
    v = h.up.view();
    await waitFor(() => (readJsonFile(h.serverFile) || {}).paired === true);
    ok(v.paired && v.code === null && h.store.sent() === 1 && (readJsonFile(h.serverFile) || {}).paired === true, 'pairing: accepted (ping 200) -> paired, saved, uploads start', JSON.stringify(v));
    ok(h.logs.some((l) => /paired/.test(l)), 'pairing: logged');
    h.up.stop();

    // a code runs out with the page closed: no new code until the page opens
    srv.approved.clear();
    srv.pending.clear();
    const h2 = harness(srv);
    await started(h2);
    h2.up.pageOpen(true);
    await h2.up.setHost(HOST + ':' + srv.port + srv.prefix);
    await run(h2, 0);
    ok(h2.up.view().code === '482193', 'pairing: a code');
    h2.up.pageOpen(false);
    h2.up.setTrip(true);     // the loop keeps running
    const pairs = srv.count('/api/v1/pair');
    srv.pending.clear();     // the server let it run out: ping -> 401
    await run(h2, 11 * 60000);
    v = h2.up.view();
    ok(v.code === null && v.why === 'page' && srv.count('/api/v1/pair') === pairs, 'pairing: the code gone, page closed -> no new code asked (why page)', JSON.stringify(v));
    h2.up.pageOpen(true);
    await run(h2, 0);
    ok(srv.count('/api/v1/pair') === pairs + 1 && h2.up.view().code === '482193', 'pairing: the page opened -> a new code');
    h2.up.stop();

    // the key already accepted: /pair answers approved
    const h3 = harness(srv);
    await started(h3);
    srv.approved.add(sha256hex(KEY));
    h3.up.pageOpen(true);
    await h3.up.setHost(HOST + ':' + srv.port + srv.prefix);
    await run(h3, 0);
    ok(h3.up.view().paired === true, 'pairing: /pair 200 approved -> paired at once');
    h3.up.stop();

    // pairing off on the server; too many pairings
    srv.approved.clear();
    const h4 = harness(srv);
    await started(h4);
    srv.once('/api/v1/pair', reply(403, { ok: false, error: 'pairing_off', retry: 'later' }));
    h4.up.pageOpen(true);
    await h4.up.setHost(HOST + ':' + srv.port + srv.prefix);
    await run(h4, 0);
    v = h4.up.view();
    ok(v.why === 'off' && v.nextMs === L.PAIR_IDLE_MS, 'pairing: 403 pairing_off -> why off, again in 60 s', JSON.stringify(v));
    srv.once('/api/v1/pair', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '120' }));
    await run(h4, L.PAIR_IDLE_MS);
    v = h4.up.view();
    ok(v.why === 'busy' && v.nextMs === 120000, 'pairing: 429 -> why busy, Retry-After honoured', JSON.stringify(v));
    srv.once('/api/v1/pair', reply(502, '<html>bad gateway</html>'));
    await run(h4, 120000);
    v = h4.up.view();
    ok(v.state === 'pairing' && v.why === 'error' && v.http === 502 && v.nextMs === 5000, 'pairing: 502 -> pairing, why error, http 502, backoff', JSON.stringify(v));
    // UI1: the page left and opened again after a failed /pair (a wrong address: 404): asked again at once, not after the backoff
    srv.once('/api/v1/pair', reply(404, '<html>not found</html>'));
    await run(h4, 5000);
    v = h4.up.view();
    const pairs404 = srv.count('/api/v1/pair');
    h4.up.pageOpen(false);
    h4.up.pageOpen(true);
    srv.once('/api/v1/pair', reply(404, '<html>not found</html>'));
    await run(h4, 0);
    ok(v.why === 'error' && v.http === 404 && v.nextMs === 10000 && srv.count('/api/v1/pair') === pairs404 + 1,
        'pairing: 404 (a wrong address) -> why error, backoff; the page opened again -> asked again at once', JSON.stringify([v, srv.count('/api/v1/pair') - pairs404]));
    srv.once('/api/v1/pair', reply(403, { ok: false, error: 'wrong_car', retry: 'later' }, { 'Retry-After': '1800' }));
    await run(h4, 5000);
    v = h4.up.view();
    ok(v.state === 'refused' && v.nextMs === 1800000, 'pairing: 403 wrong_car (the key is another car\'s) -> refused, 30 min', JSON.stringify(v));
    await h4.up.reconnect();
    await run(h4, 0);
    v = h4.up.view();
    ok(v.state === 'pairing' && v.code === '482193', 'pairing: reconnect() after it -> a new key, a code', JSON.stringify(v));
    h4.up.stop();
}

/* ---------------- 8. upload ---------------- */

async function checkUpload(srv) {
    const h = harness(srv, { paired: true });
    const names = [h.store.add({ seq: 0, quiet: true }), h.store.add({ seq: 1, quiet: true }), h.store.add({ seq: 2, quiet: true })];
    await started(h);
    const posts = segPosts(srv);
    ok(posts.length === 3 && posts.map((p) => p.headers['x-seq']).join() === '0,1,2', 'upload: oldest first, one by one', posts.map((p) => p.headers['x-seq']).join());
    ok(JSON.stringify(h.store.calls) === JSON.stringify(names.map((n) => ['sent', n])), 'upload: markSent for each, in order', JSON.stringify(h.store.calls));
    const p = posts[0] || { headers: {}, body: Buffer.alloc(0) };
    const H = p.headers;
    ok(p.url === '/rx/api/v1/segments' && p.method === 'POST', 'upload: POST prefix + /api/v1/segments', p.url);
    ok(H.authorization === 'Bearer ' + KEY && H['content-type'] === 'application/gzip' && H['content-length'] === String(p.body.length) &&
        H['x-car-id'] === CAR && H['x-trip-id'] === TRIP && H['x-seq'] === '0' && H['x-sha256'] === sha256hex(p.body) && H['x-rec-format'] === '1' &&
        /^cat-clusters\/0\.29\.0 node\/\d+\.\d+\.\d+$/.test(H['user-agent']) && !H['transfer-encoding'],
    'upload: headers: Bearer key, application/gzip, Content-Length (not chunked), X-Car-Id, X-Trip-Id, X-Seq, X-Sha256, X-Rec-Format 1, User-Agent', JSON.stringify(H));
    ok(p.body.equals(h.store.files[names[0]]), 'upload: the stored bytes as they are');
    const v = h.up.view();
    ok(v.state === 'idle' && v.sent === 3 && v.total === 3 && typeof v.lastAt === 'number' && v.http === 201, 'upload: idle after, sent 3 of 3, lastAt', JSON.stringify(v));
    ok(h.clock.timers.length === 0, 'upload: nothing left to do -> no timer (idle)');
    h.up.stop();

    // markSent only after a 2xx: a 500 first
    const h2 = harness(srv, { paired: true });
    h2.store.add();
    srv.once('/api/v1/segments', reply(500, '<html>oops</html>'));
    await started(h2);
    ok(h2.store.calls.length === 0 && h2.up.view().state === 'retry' && h2.up.view().http === 500, 'upload: 500 -> no store call, retry (http 500)', JSON.stringify(h2.up.view()));
    await run(h2, 5000);
    ok(h2.store.sent() === 1, 'upload: then 201 -> markSent');
    h2.up.stop();
}

async function statusCase(srv, label, fn, expect) {
    const h = harness(srv, { paired: true });
    const name = h.store.add();
    srv.once('/api/v1/segments', fn);
    await started(h);
    const v = h.up.view();
    const call = h.store.calls[0] ? h.store.calls[0][0] + (h.store.calls[0][2] ? ':' + h.store.calls[0][2] : '') : 'none';
    const bad = [];
    if (call !== expect.call) bad.push('call ' + call);
    if (v.state !== expect.state) bad.push('state ' + v.state);
    if (expect.nextMs !== undefined && v.nextMs !== expect.nextMs) bad.push('nextMs ' + v.nextMs);
    if (expect.call === 'none' && h.store.q.length !== 1) bad.push('the segment is gone');
    if (expect.paired !== undefined) {
        await waitFor(() => (readJsonFile(h.serverFile) || {}).paired === expect.paired);
        if ((readJsonFile(h.serverFile) || {}).paired !== expect.paired) bad.push('paired');
    }
    ok(!bad.length, 'answer ' + label + ' -> ' + expect.call + ', ' + expect.state + (expect.nextMs ? ' ' + expect.nextMs / 1000 + ' s' : ''), bad.join(', '));
    h.up.stop();
    return name;
}

async function checkStatuses(srv) {
    const never = (s, j) => statusCase(srv, s + (j ? ' ' + j.error : ' (no JSON)'), reply(s, j || 'nope'), { call: 'bad:' + (j ? j.error : 'http_' + s), state: 'idle' });
    await statusCase(srv, '201 new', reply(201, { ok: true, stored: 'new', rows: 3, warnings: [] }), { call: 'sent', state: 'idle' });
    await statusCase(srv, '200 duplicate', reply(200, { ok: true, stored: 'duplicate' }), { call: 'sent', state: 'idle' });
    await statusCase(srv, '201 variant', reply(201, { ok: true, stored: 'variant' }), { call: 'sent', state: 'idle' });
    await never(400, { ok: false, error: 'bad_header', retry: 'never' });
    await never(400);
    await never(411);
    await never(413);
    await never(415);
    await never(422, { ok: false, error: 'bad_checksum', retry: 'never' });
    await never(422, { ok: false, error: 'not_gzip', retry: 'never' });
    await never(422, { ok: false, error: 'bad_csv', retry: 'never' });
    await never(422);
    await never(409, { ok: false, error: 'too_many_variants', retry: 'never' });
    await statusCase(srv, '409 never, Connection: close (its JSON still read)', reply(409, { ok: false, error: 'too_many_variants', retry: 'never' }, { Connection: 'close' }),
        { call: 'bad:too_many_variants', state: 'idle' });
    await statusCase(srv, '401 bad_token later, Retry-After 1800', reply(401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' }), { call: 'none', state: 'refused', nextMs: 1800000 });
    await statusCase(srv, '401 (no JSON, no Retry-After)', reply(401, 'no'), { call: 'none', state: 'refused', nextMs: L.LATER_MS });
    await statusCase(srv, '403 wrong_car later', reply(403, { ok: false, error: 'wrong_car', retry: 'later' }, { 'Retry-After': '600' }), { call: 'none', state: 'refused', nextMs: 600000 });
    await statusCase(srv, '403 pending', reply(403, { ok: false, error: 'pending', retry: 'later' }), { call: 'none', state: 'pairing', paired: false });
    await statusCase(srv, '422 format_unsupported later 86400', reply(422, { ok: false, error: 'format_unsupported', retry: 'later' }, { 'Retry-After': '86400' }), { call: 'none', state: 'retry', nextMs: 86400000 });
    await statusCase(srv, '429 Retry-After 7', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '7' }), { call: 'none', state: 'retry', nextMs: 7000 });
    await statusCase(srv, '429 Retry-After 99999 (capped)', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '99999' }), { call: 'none', state: 'retry', nextMs: 3600000 });
    await statusCase(srv, '500', reply(500, '<html>500</html>'), { call: 'none', state: 'retry', nextMs: 5000 });
    await statusCase(srv, '502 (a proxy\'s page)', reply(502, '<html>502 Bad Gateway</html>'), { call: 'none', state: 'retry', nextMs: 5000 });
    await statusCase(srv, '503 backoff Retry-After 20', reply(503, { ok: false, error: 'busy', retry: 'backoff' }, { 'Retry-After': '20' }), { call: 'none', state: 'retry', nextMs: 20000 });
    await statusCase(srv, '507 storage_full later 3600', reply(507, { ok: false, error: 'storage_full', retry: 'later' }, { 'Retry-After': '3600' }), { call: 'none', state: 'full', nextMs: 3600000 });
    await statusCase(srv, '507 (no JSON)', reply(507, 'full'), { call: 'none', state: 'full', nextMs: L.FULL_MS });
    await statusCase(srv, '404 (a wrong prefix)', reply(404, 'Not Found'), { call: 'none', state: 'retry', nextMs: 5000 });
    await statusCase(srv, '302 (a redirect, not followed)', reply(302, null, { Location: 'https://elsewhere.test/' }), { call: 'none', state: 'retry', nextMs: 5000 });
    await statusCase(srv, 'no answer (the socket cut)', (s, r, res, req) => req.socket.destroy(), { call: 'none', state: 'retry', nextMs: 5000 });
    await statusCase(srv, '201 with a broken JSON body', reply(201, '{"ok":tr'), { call: 'sent', state: 'idle' });

    // Retry-After honoured to the ms
    let h = harness(srv, { paired: true });
    h.store.add();
    srv.once('/api/v1/segments', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '7' }));
    await started(h);
    await run(h, 6999);
    ok(segPosts(srv).length === 1 && h.store.sent() === 0, 'Retry-After 7: nothing before 7 s', segPosts(srv).length);
    await run(h, 1);
    ok(segPosts(srv).length === 2 && h.store.sent() === 1, 'Retry-After 7: again at 7 s', segPosts(srv).length);
    h.up.stop();

    // the backoff doubles to 5 min; kick() resets it
    h = harness(srv, { paired: true });
    h.store.add();
    for (let i = 0; i < 9; i++) srv.once('/api/v1/segments', reply(500, 'x'));
    await started(h);
    const seen = [];
    for (let i = 0; i < 8; i++) { seen.push(h.up.view().nextMs); await run(h, h.up.view().nextMs - 1); seen.push(segPosts(srv).length); await run(h, 1); }
    ok(segPosts(srv).length === 9, 'backoff: one attempt per pause, none in between', seen.filter((x, i) => i % 2).join());
    ok(seen.filter((x, i) => i % 2 === 0).join() === '5000,10000,20000,40000,80000,160000,300000,300000' && seen.filter((x, i) => i % 2).join() === '1,2,3,4,5,6,7,8',
        'backoff: 5 s doubling to 5 min', seen.join());
    const atKick = segPosts(srv).length;
    h.up.kick();
    await run(h, 0);
    ok(segPosts(srv).length === atKick + 1 && h.store.sent() === 1, 'kick(): tries at once, the backoff forgotten', segPosts(srv).length - atKick);
    h.up.stop();

    // N2-2: a Retry-After is a floor, never a stand-in for the doubling (API.md: "at least Retry-After"): a server that
    // keeps answering 429 with Retry-After 1 still gets 5, 10, 20, 40 s, not a whole segment every second; a Retry-After
    // above the doubled pause still wins
    {
        const hr = harness(srv, { paired: true });
        hr.store.add();
        for (let i = 0; i < 4; i++) srv.once('/api/v1/segments', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '1' }));
        srv.once('/api/v1/segments', reply(500, { ok: false, error: 'internal', retry: 'backoff' }, { 'Retry-After': '30' }));
        srv.once('/api/v1/segments', reply(500, { ok: false, error: 'internal', retry: 'backoff' }, { 'Retry-After': '30' }));
        const p0 = segPosts(srv).length;
        await started(hr);
        const pauses = [], early = [];
        for (let i = 0; i < 6; i++) {
            const ms = hr.up.view().nextMs;
            pauses.push(ms);
            await run(hr, ms - 1);
            early.push(segPosts(srv).length - p0);
            await run(hr, 1);
        }
        ok(pauses.join() === '5000,10000,20000,40000,80000,160000' && early.join() === '1,2,3,4,5,6' && segPosts(srv).length - p0 === 7 && hr.store.sent() === 1,
            'Retry-After a floor (N2-2): 429 with Retry-After 1 four times -> 5, 10, 20, 40 s; then 500 with Retry-After 30 -> 80, 160 s (the doubling wins), one attempt per pause',
            pauses.join() + ' / ' + early.join());
        hr.up.stop();
        const hb = harness(srv, { paired: true });
        hb.store.add();
        srv.once('/api/v1/segments', reply(500, 'x'));
        srv.once('/api/v1/segments', reply(503, { ok: false, error: 'busy', retry: 'backoff' }, { 'Retry-After': '45' }));
        await started(hb);
        const first = hb.up.view().nextMs;
        await run(hb, first);
        const second = hb.up.view().nextMs;
        ok(first === 5000 && second === 45000, 'Retry-After a floor (N2-2): 45 s over the doubled 10 s wins', first + ' then ' + second);
        hb.up.stop();
    }

    // kick() does not end a 401 pause
    const h2 = harness(srv, { paired: true });
    h2.store.add();
    srv.once('/api/v1/segments', reply(401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' }));
    await started(h2);
    const n = srv.count('/api/v1/segments');
    h2.up.kick();
    await run(h2, 60000);
    ok(srv.count('/api/v1/segments') === n && h2.up.view().state === 'refused', 'kick(): a 401 pause stays', h2.up.view().state);
    h2.up.stop();

    // ENOENT from read (the ring took it): the next one
    const h3 = harness(srv, { paired: true });
    const gone = h3.store.add({ quiet: true });
    h3.store.add({ quiet: true });
    const realRead = h3.store.read;
    h3.store.read = (name, cb) => (name === gone ? new Promise((r) => setImmediate(() => { cb(codeErr('ENOENT')); r({ err: codeErr('ENOENT') }); })) : realRead(name, cb));
    const list = h3.store.list;
    h3.store.list = () => list().concat([]);
    await started(h3);
    ok(h3.store.sent() === 1 && h3.store.bad() === 0 && h3.store.calls[0][1] !== gone, 'read ENOENT (the ring took it) -> the next one, nothing marked');
    h3.up.stop();
}

/* ---------------- 8b. with the real rec_store ---------------- */

async function checkRealStore(srv) {
    const RecStore = require(path.join(SHARED, 'rec_store.js'));
    const storeLog = { info() {}, warn() {}, error() {} };
    const h = harness(srv, { paired: true, makeStore: (dir) => new RecStore({ dir, version: '0.29.0', log: storeLog, machineIdPaths: [], randomHex: (n) => 'abc123'.repeat(n).slice(0, n * 2) }) });
    const seg = (seq, final) => {
        const lines = [0, 1, 2].map((i) => F.rowLine(Date.UTC(2026, 11, 15, 8, 30, 12) + i * 100, 512345678 + i * 100, F.freshHex([1, 1]), F.KEYS.map((k) => (k === 'speed_kmh' ? '87.3' : ''))));
        return { meta: { v: 1, trip: TRIP, seq, final, why: final ? 'end' : 'time', app: '0.29.0', node: process.version, boot: '', clock: 'ok', off_ms: 0, tz_min: 180,
            mono0: 512345678, mono1: 512345878, rows: 3, cols: 65, upd: { speed_kmh: 3 } }, body: F.segmentBody(F.KEYS, lines) };
    };
    await h.store.start();
    ok(h.store.car === CAR, 'real store: its car id', h.store.car);
    h.store.add(seg(0, false));
    h.store.add(seg(1, true));
    await waitFor(() => h.store.list().length === 2);
    await started(h);
    const posts = segPosts(srv);
    const parsed = posts.map((p) => F.parseSegment(zlib.gunzipSync(p.body)));
    ok(posts.length === 2 && parsed.every((r, i) => r.ok && r.meta.car === posts[i].headers['x-car-id'] && r.meta.trip === posts[i].headers['x-trip-id'] &&
        String(r.meta.seq) === posts[i].headers['x-seq'] && r.rows.length === 3), 'real store: both segments sent; their meta (car, trip, seq) equal the headers',
    posts.length + ' ' + JSON.stringify(parsed.map((r) => r.error)));
    await waitFor(() => fs.readdirSync(path.join(h.recDir, 'q')).length === 0);
    ok(fs.readdirSync(path.join(h.recDir, 'q')).length === 0 && h.store.stats().sentSegs === 2 && h.store.list().length === 0, 'real store: markSent -> q/ empty, counted');
    h.store.add(seg(2, false));
    await waitFor(() => h.clock.timers.length > 0);
    await run(h, 0);
    ok(segPosts(srv).length === 3 && h.store.list().length === 0, 'real store: a new segment (its onQueue) wakes the uploader');
    srv.once('/api/v1/segments', reply(422, { ok: false, error: 'bad_csv', retry: 'never' }));
    h.store.add(seg(3, false));
    await waitFor(() => h.clock.timers.length > 0);
    await run(h, 0);
    await waitFor(() => fs.readdirSync(path.join(h.recDir, 'bad')).length === 1);
    ok(fs.readdirSync(path.join(h.recDir, 'bad')).length === 1 && h.store.stats().badSegs === 1, 'real store: refused for good -> bad/');
    await waitFor(() => fs.readdirSync(h.recDir).sort().join() === 'bad,car.json,index.json,q,server.json,tmp');
    ok(fs.readdirSync(h.recDir).sort().join() === 'bad,car.json,index.json,q,server.json,tmp', 'real store: server.json beside the store\'s files', fs.readdirSync(h.recDir).sort().join());
    h.up.stop();
}

/* ---------------- 9. budget ---------------- */

async function checkBudget(srv) {
    const h = harness(srv, { paired: true, opts: { config: { upBytesPerMin: 102400, upBurstBytes: 102400 } } });
    for (let i = 0; i < 4; i++) h.store.add({ size: 40000, quiet: true });
    await started(h);
    let v = h.up.view();
    ok(h.store.sent() === 2 && v.state === 'sending' && v.nextMs === 10313, 'budget 100 KiB/min: 2 x 40 KB at once, the 3rd waits 10.3 s', h.store.sent() + ' ' + JSON.stringify(v));
    await run(h, 10312);
    ok(h.store.sent() === 2, 'budget: not before');
    await run(h, 1);
    const w4 = h.up.view().nextMs;
    ok(h.store.sent() === 3 && w4 >= 23430 && w4 <= 23440, 'budget: then the 3rd; the 4th waits its 23.4 s', h.store.sent() + ' ' + w4);
    await run(h, w4);
    ok(h.store.sent() === 4, 'budget: the 4th');
    h.up.stop();

    // keep-alive is outside the bucket: 10 KB a minute, the 2nd 40 KB segment waits almost 4 minutes
    const hk = harness(srv, { paired: true, opts: { config: { upBytesPerMin: 10240, upBurstBytes: 40000 } } });
    hk.store.add({ size: 40000, quiet: true });
    hk.store.add({ size: 40000, quiet: true });
    await started(hk);
    hk.up.setTrip(true);
    await run(hk, 200000);
    ok(hk.store.sent() === 1 && srv.count('/healthz') >= 3, 'budget: keep-alive goes while the bucket is empty', srv.count('/healthz'));
    await run(hk, 40000);
    ok(hk.store.sent() === 2, 'budget: then the 2nd');
    hk.up.stop();

    // the defaults: 8 MiB at once, then 1 MiB per 7.5 s
    const h2 = harness(srv, { paired: true });
    for (let i = 0; i < 9; i++) h2.store.add({ size: MIB, quiet: true });
    await started(h2);
    v = h2.up.view();
    ok(h2.store.sent() === 8 && v.nextMs === 7500, 'budget default: 8 x 1 MiB at once (8 MiB burst), the 9th in 7.5 s (8 MiB/min)', h2.store.sent() + ' ' + v.nextMs);
    await run(h2, 7500);
    ok(h2.store.sent() === 9, 'budget default: the 9th');
    // a segment over 1 MiB is not sent at all
    h2.store.add({ size: MIB + 1 });
    await run(h2, 10000);
    ok(h2.store.calls.slice(-1)[0][0] === 'bad' && h2.store.calls.slice(-1)[0][2] === 'too_big' && segPosts(srv).every((r) => r.body.length <= MIB),
        'a segment over 1 MiB -> markBad too_big, never sent');
    h2.up.stop();
}

/* ---------------- 10. keep-alive (R8) ---------------- */

function gaps(times, from, to) {
    const t = [from].concat(times).concat([to]);
    let max = 0;
    for (let i = 1; i < t.length; i++) max = Math.max(max, t[i] - t[i - 1]);
    return max;
}

async function checkKeepAlive(srv) {
    // paired, nothing to send, a trip open
    let h = harness(srv, { paired: true });
    await started(h);
    h.up.setTrip(true);
    let t0 = h.clock.mono;
    await run(h, 5 * 60000);
    let hz = srv.reqs.filter((r) => r.path === '/healthz');
    ok(hz.length >= 5 && gaps(hz.map((r) => r.at), t0, h.clock.mono) <= 60000, 'keep-alive: /healthz at least every 60 s during a trip', hz.length + ', longest gap ' + gaps(hz.map((r) => r.at), t0, h.clock.mono));
    ok(hz.every((r) => !r.headers.authorization && r.method === 'GET' && r.url === '/rx/healthz'), 'keep-alive: GET prefix/healthz, no key');
    h.up.setTrip(false);
    await run(h, 0);
    const n = srv.count('/healthz');
    await run(h, 5 * 60000);
    ok(srv.count('/healthz') === n && h.clock.timers.length === 0, 'keep-alive: none without a trip (and no timer)', srv.count('/healthz') - n);
    h.up.stop();

    // wired as the recorder wires it: tripOpen() says whether a trip is open, onTrip() marks its start and end
    const rec = { trip: null };
    h = harness(srv, { paired: true, opts: { tripOpen: () => !!rec.trip } });
    fs.writeFileSync(path.join(h.dir, 'cat_clusters.log'), 'a log line\n');
    await started(h);
    rec.trip = { id: TRIP };
    h.up.onTrip(true);
    t0 = h.clock.mono;
    await run(h, 3 * 60000);
    hz = srv.reqs.filter((r) => r.path === '/healthz');
    ok(hz.length >= 3 && gaps(hz.map((r) => r.at), t0, h.clock.mono) <= 60000, 'keep-alive: with tripOpen() (as the recorder passes it) and onTrip(true)', hz.length);
    rec.trip = null;
    h.up.onTrip(false);
    await run(h, 0);
    ok(srv.logs.length === 1 && h.clock.timers.length === 0, 'onTrip(false): the trip over -> the app log goes, then idle', srv.logs.length);
    h.up.stop();

    // refused (a 30 min pause), full, a Retry-After pause: traffic goes on
    const pauses = [['refused', reply(401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' })],
        ['full', reply(507, { ok: false, error: 'storage_full', retry: 'later' }, { 'Retry-After': '3600' })],
        ['retry', reply(429, { ok: false, error: 'rate_limited', retry: 'backoff' }, { 'Retry-After': '3000' })]];
    for (const p of pauses) {
        h = harness(srv, { paired: true });
        h.store.add();
        srv.once('/api/v1/segments', p[1]);
        await started(h);
        h.up.setTrip(true);
        t0 = h.clock.mono;
        const start = srv.reqs.length;
        await run(h, 10 * 60000);
        const mine = srv.reqs.slice(start);
        hz = mine.filter((r) => r.path === '/healthz');
        ok(h.up.view().state === p[0] && hz.length >= 10 && gaps(hz.map((r) => r.at), t0, h.clock.mono) <= 60000 && !mine.some((r) => r.path === '/api/v1/segments'),
            'keep-alive: while ' + p[0] + ' (paused): /healthz every <= 60 s, no upload', h.up.view().state + ' ' + hz.length);
        h.up.stop();
    }

    // not paired, page closed
    h = harness(srv);
    await started(h);
    await h.up.setHost(HOST + ':' + srv.port + srv.prefix);
    h.up.setTrip(true);
    t0 = h.clock.mono;
    let start = srv.reqs.length;
    await run(h, 3 * 60000);
    hz = srv.reqs.slice(start).filter((r) => r.path === '/healthz');
    ok(h.up.view().state === 'pairing' && hz.length >= 3 && gaps(hz.map((r) => r.at), t0, h.clock.mono) <= 60000, 'keep-alive: while not paired', hz.length);
    h.up.stop();

    // DNS failing: the questions are the traffic
    h = harness(srv, { paired: true });
    h.dnsAnswer = () => codeErr('ETIMEOUT');
    await started(h);
    h.up.setTrip(true);
    t0 = h.clock.mono;
    await run(h, 10 * 60000);
    ok(h.up.view().state === 'dns' && gaps(h.dnsAt.filter((t) => t >= t0), t0, h.clock.mono) <= 60000, 'keep-alive: while dns: a DNS question every <= 60 s',
        gaps(h.dnsAt.filter((t) => t >= t0), t0, h.clock.mono));
    h.up.stop();

    // tls: a handshake every <= 60 s; the certificate fixed -> the pause ends early
    const bad = await makeServer('wrongName');
    h = harness(bad, { paired: true });
    h.store.add();
    await started(h);
    h.up.setTrip(true);
    const c0 = bad.conns;
    await run(h, 4 * 60000);
    ok(h.up.view().state === 'tls' && bad.conns - c0 >= 4 && bad.reqs.length === 0, 'keep-alive: while tls: a handshake every <= 60 s, no request', bad.conns - c0);
    bad.use('ok');
    await run(h, 60000);
    ok(h.store.sent() === 1 && h.up.view().state === 'idle', 'keep-alive: the certificate passes again -> sent before the 5 min', h.up.view().state);
    h.up.stop();
    await bad.close();
}

/* ---------------- 11. sockets ---------------- */

async function checkSockets() {
    // every answer read to its end: one kept-alive socket, never stalls
    let srv = await makeServer('ok');
    let h = harness(srv, { paired: true });
    for (let i = 0; i < 5; i++) h.store.add({ quiet: true });
    srv.once('/api/v1/segments', reply(500, Buffer.alloc(300000, 'x')));
    for (let i = 0; i < 5; i++) srv.once('/api/v1/segments', reply(201, Buffer.alloc(200000, 'y')));
    await started(h);
    await run(h, 5000);
    ok(h.store.sent() === 5 && srv.conns === 1, 'sockets: long answers (300 KB, 5 x 200 KB) read to the end: one socket, nothing stalls', 'sent ' + h.store.sent() + ', conns ' + srv.conns);
    // an answer longer than 1 MiB: cut
    h.store.add();
    srv.once('/api/v1/segments', (s, r, res) => { res.writeHead(500, { 'Content-Type': 'text/html' }); res.write(Buffer.alloc(MIB)); res.write(Buffer.alloc(MIB)); });
    await run(h, 0);
    ok(h.up.view().state === 'retry' && h.store.q.length === 1, 'sockets: an answer over 1 MiB -> cut, retry');
    h.up.stop();
    await srv.close();

    // ECONNRESET on a kept-alive socket: once more at once; on a new socket: backoff
    srv = await makeServer('ok');
    h = harness(srv, { paired: true });
    h.store.add({ quiet: true });
    h.store.add({ quiet: true });
    srv.once('/api/v1/segments', receiver);
    srv.once('/api/v1/segments', (s, r, res, req) => req.socket.destroy());
    await started(h);
    ok(h.store.sent() === 2 && segPosts(srv).length === 3 && srv.conns === 2 && h.up.view().state === 'idle', 'sockets: ECONNRESET on a reused socket -> again at once on a new one',
        'sent ' + h.store.sent() + ', posts ' + segPosts(srv).length + ', conns ' + srv.conns);
    h.up.stop();
    await srv.close();

    // the connect timer (15 s): a server that takes the connection and says nothing
    const mute = net.createServer((s) => { mute.socks.push(s); s.on('error', () => {}); s.on('close', () => { s.gone = true; }); s.resume(); });
    mute.socks = [];
    await new Promise((r) => mute.listen(0, '127.0.0.1', r));
    h = harness(null);
    writeJson(h.serverFile, { v: 1, host: HOST, port: mute.address().port, prefix: '', key: KEY, paired: true, ip: null });
    h.store.add();
    h.up.start();
    await waitFor(() => h.up._ready);
    await run(h, 0, 200);
    ok(h.up._busy && mute.socks.length === 1, 'sockets: a silent server: waiting for the handshake');
    await run(h, L.CONNECT_MS - 1, 100);
    ok(h.up._busy, 'sockets: not given up before 15 s');
    await run(h, 1, 1000);
    const closed = await waitFor(() => mute.socks[0] && mute.socks[0].gone, 2000);
    ok(!h.up._busy && h.up.view().state === 'retry' && closed, 'sockets: 15 s -> aborted (our own timer), the socket closed, retry', h.up.view().state);
    h.up.stop();
    mute.socks.forEach((s) => s.destroy());
    mute.close();

    // the request deadline (60 s): an answer that never comes
    srv = await makeServer('ok');
    h = harness(srv, { paired: true });
    h.store.add();
    let held = null;
    srv.once('/api/v1/segments', (s, r, res) => { held = res; });
    h.up.start();
    await waitFor(() => h.up._ready);
    await run(h, 0, 300);
    ok(h.up._busy && held, 'sockets: an answer held back: waiting');
    await run(h, L.DEADLINE_MS - 1, 100);
    ok(h.up._busy && h.store.calls.length === 0, 'sockets: not given up before 60 s');
    await run(h, 1, 1000);
    const gone = await waitFor(() => srv.sockets.size === 0, 2000);
    ok(!h.up._busy && h.up.view().state === 'retry' && gone && h.store.calls.length === 0, 'sockets: 60 s -> aborted, the socket closed, the segment kept, retry', h.up.view().state);
    h.up.stop();
    await srv.close();

    // a new lease (another address) and a wake drop the kept-alive socket
    srv = await makeServer('ok');
    h = harness(srv, { paired: true, lease: { ip: '10.1.1.1', dns: ['10.9.9.9'] }, opts: { bindLocal: false } });
    h.store.add({ quiet: true });
    h.store.add({ quiet: true });
    await started(h);
    ok(h.store.sent() === 2 && srv.conns === 1, 'sockets: kept alive (2 segments, 1 connection)');
    writeJson(h.leaseFile, { ip: '10.1.1.2', dns: ['10.9.9.9'] });
    await run(h, L.LEASE_MS);
    h.store.add();
    await run(h, 0);
    ok(h.store.sent() === 3 && srv.conns === 2 && h.dnsAsks.length === 2, 'sockets: a new lease address -> a new connection and a new DNS question', 'conns ' + srv.conns + ', dns ' + h.dnsAsks.length);
    h.store.add();
    await run(h, 0);
    ok(srv.conns === 2, 'sockets: same lease -> the same connection');
    h.up.onWake();
    h.store.add();
    await run(h, 0);
    ok(h.store.sent() === 5 && srv.conns === 3, 'sockets: onWake() -> a new connection', 'conns ' + srv.conns);
    h.up.stop();
    await srv.close();

    // never two requests at once, however it is poked
    srv = await makeServer('ok');
    h = harness(srv, { paired: true });
    for (let i = 0; i < 6; i++) h.store.add({ seq: i, quiet: true });
    srv.delay = 30;
    h.up.start();
    await waitFor(() => h.up._ready);
    let flip = false;
    await pump(h, 900, () => { h.up.kick(); h.store.emitQueue(); flip = !flip; h.up.pageOpen(flip); h.up.setTrip(flip); });
    await run(h, 0);
    const seqs = segPosts(srv).map((r) => r.headers['x-seq']);
    ok(srv.maxInflight === 1 && seqs.join() === '0,1,2,3,4,5' && h.store.sent() === 6, 'sockets: never two requests at once, each segment sent once', 'max ' + srv.maxInflight + ', seqs ' + seqs.join());
    h.up.stop();
    await srv.close();
}

/* ---------------- 12. server.json ---------------- */

async function checkServerJson(srv) {
    let n = 0;
    const counter = () => { n++; const b = Buffer.alloc(32, n); return b; };
    const h = harness(srv, { opts: { randomBytes: counter } });
    const oldKey = Uploader.urlB64(Buffer.alloc(32, 200));
    fs.writeFileSync(h.serverFile, JSON.stringify({ v: 1, host: 'old.example.com', port: 443, prefix: '', key: oldKey, paired: true, ip: '10.0.0.9' }), { mode: 0o644 });
    fs.chmodSync(h.serverFile, 0o644);
    await started(h);
    let v = h.up.view();
    ok(v.host === 'old.example.com' && v.paired === true, 'server.json: read at start');
    let r = await h.up.setHost('HTTPS://Rec.Test:' + srv.port + '/RX/Logger');
    let cfg = readJsonFile(h.serverFile) || {};
    const mode = fs.statSync(h.serverFile).mode & 0o777;
    ok(r.ok && mode === 0o600, 'server.json: mode 0600 after overwriting a 0644 file', mode.toString(8));
    ok(cfg.host === HOST && cfg.port === srv.port && cfg.prefix === '/RX/Logger' && /^[A-Za-z0-9_-]{43}$/.test(cfg.key) && cfg.key !== oldKey && cfg.paired === false && cfg.ip === null,
        'server.json: a new host -> a new key, not paired, the prefix\'s case kept', JSON.stringify(Object.assign({}, cfg, { key: '...' })));
    ok(fs.readdirSync(h.recDir).join() === 'server.json', 'server.json: written through a tmp file, none left', fs.readdirSync(h.recDir).join());
    const k1 = cfg.key;
    r = await h.up.setHost(HOST + ':' + srv.port + '/rx');
    cfg = readJsonFile(h.serverFile) || {};
    ok(r.ok && cfg.key === k1 && cfg.prefix === '/rx', 'server.json: the same host, another prefix -> the key kept');
    // reconnect: a new key, same server, to be paired; a refused pause ends
    h.up._block = { kind: 'refused', until: h.clock.mono + 1800000 };
    r = await h.up.reconnect();
    cfg = readJsonFile(h.serverFile) || {};
    v = h.up.view();
    ok(r.ok && cfg.key !== k1 && /^[A-Za-z0-9_-]{43}$/.test(cfg.key) && cfg.host === HOST && cfg.port === srv.port && cfg.paired === false && v.state === 'pairing',
        'reconnect(): a new key for the same server, refused -> pairing (no typing)', v.state);
    ok((fs.statSync(h.serverFile).mode & 0o777) === 0o600, 'server.json: still 0600');
    // forget: the file goes, the segments stay, nothing runs
    h.store.add({ quiet: true });
    r = await h.up.forget();
    await run(h, 0);
    ok(r.ok && !fs.existsSync(h.serverFile) && h.up.view().state === 'noserver' && h.store.q.length === 1 && h.clock.timers.length === 0,
        'forget(): server.json deleted, noserver, the segments stay, no timer', h.up.view().state + ' ' + h.clock.timers.length);
    r = await h.up.setHost('http://rec.test');
    ok(!r.ok && r.why === 'https' && !fs.existsSync(h.serverFile), 'setHost(http://) refused, nothing written');
    h.up.stop();

    // a broken server.json: noserver, and its content never logged
    const h2 = harness(srv);
    writeJson(h2.serverFile, { v: 1, host: HOST, port: 443, prefix: '', key: 'short-SECRET-CONTENT', paired: true });
    await started(h2);
    ok(h2.up.view().state === 'noserver' && h2.logs.some((l) => /server\.json: EINVALID/.test(l)) && !h2.logs.some((l) => /SECRET/.test(l)),
        'server.json: a broken file -> noserver, logged without its content', h2.logs.join(' | '));
    h2.up.stop();
}

/* ---------------- 13. the app log ---------------- */

async function checkAppLog(srv) {
    const h = harness(srv, { paired: true });
    const logFile = path.join(h.dir, 'cat_clusters.log');
    fs.writeFileSync(logFile + '.1', 'older line\n');
    fs.writeFileSync(logFile, 'hello log line\nan accident: ' + KEY + '\n');
    await started(h);
    h.up.setTrip(true);
    await run(h, 1000);
    h.up.setTrip(false);
    await run(h, 0);
    ok(srv.logs.length === 1, 'app log: sent after a trip', srv.logs.length);
    const r = srv.logs[0] || { headers: {}, body: Buffer.alloc(0) };
    let text = '';
    try { text = zlib.gunzipSync(r.body).toString('utf8'); } catch (e) { text = ''; }
    ok(r.url === '/rx/api/v1/logs' && r.headers['x-log-name'] === 'cat_clusters.log' && r.headers['x-car-id'] === CAR && r.headers['x-sha256'] === sha256hex(r.body) &&
        r.headers['content-type'] === 'application/gzip' && r.headers.authorization === 'Bearer ' + KEY, 'app log: POST /api/v1/logs, gzip, X-Log-Name, X-Car-Id, X-Sha256');
    ok(text === 'older line\nhello log line\nan accident: [key]\n', 'app log: the rotated part, then the log; the key scrubbed', JSON.stringify(text.slice(0, 80)));
    await waitFor(() => typeof (readJsonFile(h.serverFile) || {}).logAt === 'number');
    ok(typeof (readJsonFile(h.serverFile) || {}).logAt === 'number', 'app log: when, saved');
    fs.appendFileSync(logFile, 'more\n');
    h.up.setTrip(true);
    h.up.setTrip(false);
    await run(h, 60000);
    ok(srv.logs.length === 1, 'app log: not again within 6 h');
    h.clock.move(h.clock.mono + 6 * 3600000);
    h.up.setTrip(true);
    h.up.setTrip(false);
    await run(h, 0);
    ok(srv.logs.length === 2, 'app log: again after 6 h (it changed)');
    h.clock.move(h.clock.mono + 6 * 3600000);
    h.up.setTrip(true);
    h.up.setTrip(false);
    await run(h, 0);
    ok(srv.logs.length === 2 && h.clock.timers.length === 0, 'app log: not when unchanged');
    h.up.stop();

    const h2 = harness(srv);
    fs.writeFileSync(path.join(h2.dir, 'cat_clusters.log'), 'x\n');
    await started(h2);
    await h2.up.setHost(HOST + ':' + srv.port + srv.prefix);
    h2.up.setTrip(true);
    h2.up.setTrip(false);
    await run(h2, 60000);
    ok(srv.logs.length === 0 && srv.count('/api/v1/pair') === 0, 'app log: never while not paired', srv.logs.length);
    h2.up.stop();
}

/* ---------------- 14. idle, stop, never throws ---------------- */

async function checkIdleAndThrows(srv) {
    // idle: no server -> no timer at all; paired, nothing to send, no trip, page closed -> no timer
    let h = harness(srv);
    await started(h);
    ok(h.up.view().state === 'noserver' && h.clock.timers.length === 0, 'idle: no server -> no timer');
    h.up.stop();
    h = harness(srv, { paired: true });
    await started(h);
    ok(h.clock.timers.length === 0 && srv.reqs.length >= 0, 'idle: paired, nothing to send, no trip -> no timer');
    h.store.add();
    ok(h.clock.timers.length === 1, 'idle: a segment queued -> woken');
    await run(h, 0);
    ok(h.store.sent() === 1 && h.clock.timers.length === 0, 'idle: sent, then no timer again');
    // stop() with a request in flight
    srv.delay = 300;
    h.store.add();
    await run(h, 0, 100);
    const inflight = h.up._busy;
    h.up.stop();
    ok(inflight && h.clock.timers.length === 0, 'stop(): the request in flight aborted, no timer left', h.clock.timers.length);
    await settle(h);
    ok(!h.up._busy && h.store.sent() === 1 && h.up.view().state !== 'none', 'stop(): nothing marked after it');
    srv.delay = 0;

    // a throwing store
    const boom = () => { throw new Error('boom ' + KEY); };
    const evil = { dir: h.recDir, car: CAR, ready: Promise.reject(new Error('never ready')), list: boom, read: boom, markSent: boom, markBad: boom, onQueue: boom, stats: boom };
    evil.ready.catch(() => {});
    h = harness(srv, { paired: true, store: evil });
    h.up.start();
    await waitFor(() => h.up._ready);
    h.up.setTrip(true);
    await run(h, 120000);
    ok(typeof h.up.view().state === 'string' && h.logs.some((l) => /rec up: list: Error at [\w.]+\.js:\d+$/.test(l)), 'never throws: a store that throws everywhere (logged by kind and place)', h.logs.join(' | '));
    h.up.stop();
    const half = fakeStore(h.recDir);
    half.add({ quiet: true });
    half.read = (name, cb) => { setImmediate(() => { cb(null, half.files[name]); cb(codeErr('EIO')); }); return 'not a promise'; };
    half.markSent = () => Promise.reject(new Error('nope'));
    h = harness(srv, { paired: true, store: half });
    await started(h);
    ok(segPosts(srv).length === 1 && h.up.view().state === 'idle' && h.clock.timers.length === 0, 'never throws: read calling back twice, markSent rejecting (sent once, not again)',
        segPosts(srv).length + ' ' + h.up.view().state);
    h.up.stop();

    // a throwing fs, resolver, log, listener, https
    const fsx = Object.assign(Object.create(fs), {
        readFile: function (p) { if (/uplink|lease|status/.test(String(p))) throw new Error('fs boom'); return fs.readFile.apply(fs, arguments); }
    });
    const badLog = { info: boom, warn: boom, error: boom };
    const badHttps = { Agent: https.Agent, request: () => { throw new Error('https boom'); } };
    h = harness(srv, { paired: true, opts: { fs: fsx, log: badLog } });
    h.up.onChange(boom);
    h.store.add();
    h.up.setTrip(true);
    await started(h);
    await run(h, 30000);
    ok(h.up.view().state === 'offline', 'never throws: readFile throwing -> offline (and a throwing log, a throwing listener)', h.up.view().state);
    h.up.stop();
    h = harness(srv, { paired: true, opts: { resolve4: boom } });
    h.store.add();
    await started(h);
    ok(h.up.view().state === 'dns', 'never throws: a resolver throwing -> dns');
    h.up.stop();
    h = harness(srv, { paired: true, opts: { https: badHttps } });
    h.store.add();
    await started(h);
    ok(h.up.view().state === 'retry' && h.store.q.length === 1, 'never throws: https.request throwing -> retry, the segment kept');
    h.up.stop();

    // garbage (no data folder given: the uploader's default is the cwd, so run it in the temporary folder)
    let threw = null;
    const cwd0 = process.cwd();
    process.chdir(TMP);
    try {
        [undefined, null, 5, { store: 5, log: 7, now: 'x', config: 'y' }, { store: {} }].forEach((o) => {
            const u = new Uploader(o);
            u.start(); u.view(); u.kick(); u.pageOpen('x'); u.setTrip({}); u.onWake(); u.onChange(null); u.onChange(5);
            u.setHost(undefined).catch(boom); u.setHost('rec.test').catch(boom); u.reconnect().catch(boom); u.forget().catch(boom);
            u.stop(); u.stop(); u.start(); u.stop();
        });
    } catch (e) { threw = e; }
    await sleep(100);
    process.chdir(cwd0);
    ok(!threw, 'never throws: garbage options and calls', threw && threw.stack);
}

/* ---------------- 15. privacy ---------------- */

function checkPrivacy() {
    const bad = ALL_LOGS.filter((l) => l.indexOf(KEY) >= 0 || /Bearer|authorization/i.test(l) || l.indexOf('CANARY') >= 0 || l.indexOf(HOST) >= 0 ||
        l.indexOf('example.com') >= 0 || /\b127\.0\.0\.1\b|\b10\.9\.9\.9\b|\b10\.1\.1\.\d\b/.test(l));
    ok(ALL_LOGS.length > 50 && !bad.length, 'privacy: ' + ALL_LOGS.length + ' log lines: no key, header, host, address or phone name', bad.slice(0, 3).join(' | '));
    const views = HARNESSES.map((h) => JSON.stringify(h.up.view()));
    ok(views.every((v) => v.indexOf(KEY) < 0 && !/127\.0\.0\.1|10\.9\.9\.9/.test(v)), 'privacy: no key or address in view()');
    ok(ALL_LOGS.filter((l) => /^rec up: node \d+\.\d+\.\d+, openssl \S+/.test(l)).length === 1, 'log: Node and OpenSSL versions, once',
        ALL_LOGS.filter((l) => /rec up: node/.test(l)).join(' | '));
    const kinds = {};
    ALL_LOGS.forEach((l) => { kinds[l] = (kinds[l] || 0) + 1; });
    ok(!ALL_LOGS.some((l) => /^rec up: (request|keep-alive): /.test(l) && kinds[l] > HARNESSES.length * 3), 'log: trouble at most once per kind in 10 min (per uploader)');
}

/* ---------------- 16. jobs and the raw mode (0.33.0) ---------------- */

const JOB_PATH = '/api/v1/cams/index';
const PACK_PATH = '/api/v1/cams?set=europe&f=1';
const jobReqs = (srv, p) => srv.reqs.filter((r) => r.path === (p || JOB_PATH));

/**
 * Scenarios 3-14 once more, quietly (their own checks collected, not counted), every uploader traced: each view()
 * the uploader emits, each _wake (the timers it asks for), each block it sets, and what is left at the end (block,
 * backoff, timer). withJobs: every uploader gets, before its start, a job that is never due and one added and removed.
 * An uploader driven by pump() (real time: how many steps fit in it varies from run to run) is marked: it is held to
 * the states and blocks it went through and its end, not to each step.
 */
async function rerun(srv, withJobs) {
    const P = Uploader.prototype;
    const orig = { start: P.start, _wake: P._wake, _emit: P._emit, _setBlock: P._setBlock };
    const traces = new WeakMap();
    const tr = (u) => { let t = traces.get(u); if (!t) { t = []; traces.set(u, t); } return t; };
    const never = { name: 'never', dueIn: () => null, run: () => Promise.resolve() };
    const gone = { name: 'gone', dueIn: () => 0, run: () => Promise.resolve() };
    P.start = function () {
        if (withJobs && !this.__jobs) { this.__jobs = true; this.addJob(never); this.addJob(gone)(); }
        return orig.start.apply(this, arguments);
    };
    P._wake = function (ms) { tr(this).push('wake ' + ms); return orig._wake.apply(this, arguments); };
    P._emit = function () {
        try {
            const v = this.view();
            tr(this).push('view ' + [v.state, v.nextMs, v.http, v.why, v.paired, v.code, v.sent, v.total].join('|'));
        } catch (e) { tr(this).push('view threw'); }
        return orig._emit.apply(this, arguments);
    };
    P._setBlock = function (kind, ms) { tr(this).push('block ' + kind + ' ' + ms); return orig._setBlock.apply(this, arguments); };
    const realOk = ok, realPump = pump;
    const checks = [];
    ok = (cond, what) => { checks.push((cond ? 'ok ' : 'FAIL ') + what); };
    pump = function (h) { if (h) h.pumped = true; return realPump.apply(this, arguments); };
    const from = HARNESSES.length;
    try {
        await checkLease(srv);
        await checkClock(srv);
        await checkDns(srv);
        await checkTls();
        await checkPairing(srv);
        await checkUpload(srv);
        await checkStatuses(srv);
        await checkRealStore(srv);
        await checkBudget(srv);
        await checkKeepAlive(srv);
        await checkSockets();
        await checkServerJson(srv);
        await checkAppLog(srv);
        await checkIdleAndThrows(srv);
    } finally {
        ok = realOk;
        pump = realPump;
        Object.keys(orig).forEach((k) => { P[k] = orig[k]; });
    }
    const hs = HARNESSES.slice(from);
    hs.forEach((h) => { try { h.up.stop(); } catch (e) { /* done */ } });
    const snap = hs.map((h) => {
        const u = h.up;
        const t = tr(u).slice();
        const end = 'end ' + [u._block ? u._block.kind : '-', u._backoff, u._timer !== null, u._jobTurn].join('|');
        if (h.pumped) {
            const uniq = (re) => Array.from(new Set(t.filter((x) => re.test(x)).map((x) => x.split(/[ |]/)[1]))).sort().join(',');
            return ['pumped', 'states ' + uniq(/^view /), 'blocks ' + uniq(/^block /), end];
        }
        t.push(end);
        return t;
    });
    return { checks, snap, jobs: hs.map((h) => h.up._jobs.length) };
}

/** A paired harness with a job: o.due() -> ms | null, o.run(get) (default: one get of JOB_PATH with o.opts). */
function jobHarness(srv, o) {
    const x = o || {};
    const h = harness(srv, Object.assign({ paired: true }, x.h || {}));
    h.runs = 0;
    h.answers = [];
    h.job = {
        name: x.name || 'cams',
        dueIn: () => (x.due ? x.due(h) : (h.runs === 0 ? 0 : null)),
        run: x.run ? (get) => { h.runs++; return x.run(get, h); } : (get) => {
            h.runs++;
            return get(x.path || JOB_PATH, x.opts || {}).then((r) => { h.answers.push(r); });
        },
    };
    h.remove = h.up.addJob(h.job);
    return h;
}

async function checkJobs(srv) {
    const logsFrom = ALL_LOGS.length;
    // without a job: scenarios 3-14 the same, step for step
    const A = await rerun(srv, false);
    const B = await rerun(srv, true);
    const diff = [];
    A.snap.forEach((t, i) => {
        const u = B.snap[i] || [];
        if (t.join('\n') !== u.join('\n')) {
            let k = 0;
            while (k < t.length && t[k] === u[k]) k++;
            diff.push('uploader ' + i + ' at ' + k + ': ' + t[k] + ' / ' + u[k]);
        }
    });
    ok(A.checks.length > 150 && A.checks.every((c) => c.indexOf('ok ') === 0) && JSON.stringify(A.checks) === JSON.stringify(B.checks),
        '16 no job (one never due, one added and removed): scenarios 3-14 pass their ' + A.checks.length + ' checks as without addJob',
        A.checks.concat(B.checks).filter((c) => c.indexOf('ok ') !== 0).slice(0, 3).join(' | '));
    const pumped = A.snap.filter((t) => t[0] === 'pumped').length;
    ok(A.snap.length > 40 && A.snap.length === B.snap.length && !diff.length && B.jobs.every((n) => n === 1) && pumped <= 2,
        '16 no job: every state, wake, block and timer of the ' + (A.snap.length - pumped) + ' uploaders of scenarios 3-14 the same as without addJob (' + pumped +
        ' driven in real time: the same states, blocks and end)', diff.slice(0, 3).join(' | '));

    // the queue: segment, job, segment
    let h = jobHarness(srv);
    h.store.add({ seq: 0, quiet: true });
    h.store.add({ seq: 1, quiet: true });
    srv.once(JOB_PATH, reply(200, { ok: true, format: 1, on: true, sets: [], cc: {} }));
    await started(h);
    await run(h, 1000);
    const order = srv.reqs.map((r) => (r.path === JOB_PATH ? 'job' : r.path === '/api/v1/segments' ? 'seg' : r.path)).join(',');
    const ja = srv.reqs.find((r) => r.path === JOB_PATH) || { headers: {} };
    ok(order === 'seg,job,seg' && h.runs === 1 && h.store.sent() === 2, '16 the queue with segments waiting: segment, job, segment (one request a step)', order);
    ok(ja.method === 'GET' && ja.url === '/rx' + JOB_PATH && ja.headers.authorization === 'Bearer ' + KEY && /^cat-clusters\/0\.29\.0 node\//.test(ja.headers['user-agent']) &&
        !ja.headers['if-none-match'] && !ja.headers['x-car-id'], '16 the job\'s GET: the prefix, the Bearer key, the User-Agent, no If-None-Match without an etag', JSON.stringify(ja.headers));
    const a0 = h.answers[0] || {};
    ok(a0.status === 200 && a0.json && a0.json.format === 1 && a0.body === null && a0.etag === null && a0.err === null && a0.retryAfter === null,
        '16 get without max: 0.32.0\'s answer (its JSON; no body, no headers)', JSON.stringify(a0));
    ok(h.up.view().state === 'idle' && h.clock.timers.length === 0, '16 the job done (not due again): idle, no timer', JSON.stringify([h.up.view().state, h.clock.timers.length]));
    h.up.stop();

    // before pairing: no job at all; paired: the job
    srv.approved.clear();
    srv.pending.clear();
    srv.pairOpen = true;
    h = jobHarness(srv, { h: { paired: false } });
    writeJson(h.serverFile, { v: 1, host: HOST, port: srv.port, prefix: srv.prefix, key: KEY, paired: false, ip: null });
    srv.once(JOB_PATH, reply(200, { ok: true }));
    h.up.pageOpen(true);
    await started(h);
    await run(h, 30000);
    const early = jobReqs(srv).length;
    srv.approve();
    await run(h, 15000);
    ok(early === 0 && srv.count('/api/v1/ping') >= 1 && h.up.view().paired === true && jobReqs(srv).length === 1 && h.runs === 1,
        '16 not paired: the job waits (pairing first); paired: it runs', JSON.stringify([early, srv.count('/api/v1/ping'), h.up.view().paired, jobReqs(srv).length]));
    h.up.pageOpen(false);
    h.up.stop();

    // 404 none_yet with Retry-After: the job's, the segments go on; retryAfter in ms
    h = jobHarness(srv);
    srv.once(JOB_PATH, reply(404, { ok: false, error: 'none_yet', retry: 'later' }, { 'Retry-After': '3600' }));
    await started(h);
    const n404 = h.answers[0] || {};
    h.store.add();
    await run(h, 100);
    ok(n404.status === 404 && n404.json && n404.json.error === 'none_yet' && n404.retryAfter === 3600000 && n404.err === null,
        '16 404 none_yet with Retry-After 3600: the job gets its JSON and retryAfter 3 600 000 ms', JSON.stringify(n404));
    ok(h.up._block === null && h.up._backoff === 0 && h.store.sent() === 1 && h.up.view().state === 'idle',
        '16 404 none_yet: no block on the link: a segment goes at once', JSON.stringify([h.up._block, h.store.sent()]));
    h.up.stop();

    // 422 and 400: the job's too; 304 is fine (no backoff); with the etag asked
    const outcome = async (label, fn, opts, expect) => {
        const hx = jobHarness(srv, { opts });
        srv.once(JOB_PATH, fn);
        await started(hx);
        const r = hx.answers[0] || {};
        hx.store.add();
        await run(hx, 100);
        const b = hx.up._block;
        const bad = [];
        if (r.status !== expect.status) bad.push('status ' + r.status);
        if ((b ? b.kind : null) !== expect.block) bad.push('block ' + (b && b.kind));
        if (expect.sent !== undefined && hx.store.sent() !== expect.sent) bad.push('sent ' + hx.store.sent());
        if (expect.paired !== undefined && hx.up.view().paired !== expect.paired) bad.push('paired ' + hx.up.view().paired);
        if (expect.backoff !== undefined && hx.up._backoff !== expect.backoff) bad.push('backoff ' + hx.up._backoff);
        ok(!bad.length, '16 a job\'s ' + label + ': ' + (expect.block ? 'block ' + expect.block : 'no block') + (expect.sent ? ', a segment goes at once' : ''), bad.join(', '));
        hx.up.stop();
        return { h: hx, r };
    };
    const r304 = await outcome('304 (If-None-Match sent)', (s, rq, res) => { s.inm = rq.headers['if-none-match']; res.writeHead(304, { ETag: '"7-0123abcd"' }); res.end(); },
        { etag: '"7-0123abcd"' }, { status: 304, block: null, sent: 1, backoff: 0 });
    ok(srv.inm === '"7-0123abcd"' && r304.r.err === null, '16 304: If-None-Match carried the etag; no error', String(srv.inm));
    await outcome('422 format_unsupported', reply(422, { ok: false, error: 'format_unsupported', retry: 'later' }, { 'Retry-After': '86400' }), {}, { status: 422, block: null, sent: 1 });
    await outcome('400 bad_set', reply(400, { ok: false, error: 'bad_set', retry: 'never' }), {}, { status: 400, block: null, sent: 1 });
    await outcome('404 (no JSON: an old receiver\'s proxy)', reply(404, 'Not Found'), {}, { status: 404, block: null, sent: 1 });
    await outcome('401', reply(401, { ok: false, error: 'bad_token', retry: 'later' }, { 'Retry-After': '1800' }), {}, { status: 401, block: 'refused', sent: 0 });
    await outcome('503', reply(503, { ok: false, error: 'busy', retry: 'backoff' }), {}, { status: 503, block: 'retry', sent: 0, backoff: L.BACKOFF_MIN_MS });
    await outcome('403 pending', reply(403, { ok: false, error: 'pending', retry: 'later' }), {}, { status: 403, block: null, paired: false });

    // the raw mode: a body up to max as a Buffer, the headers as text
    const pack = crypto.randomBytes(3000);
    const long = 'x'.repeat(101);
    h = jobHarness(srv, { path: PACK_PATH, opts: { max: 4000, deadlineMs: 180000 } });
    srv.once(PACK_PATH, reply(200, pack, { 'Content-Type': 'application/gzip', ETag: '"7-0123abcd"', 'X-Sha256': sha256hex(pack), 'X-Cams-Serial': '7', 'X-Cams-Count': '1234' }));
    await started(h);
    let r = h.answers[0] || {};
    ok(r.status === 200 && Buffer.isBuffer(r.body) && r.body.equals(pack) && r.json === null && r.etag === '"7-0123abcd"' && r.sha === sha256hex(pack) && r.serial === '7' &&
        r.count === '1234' && r.len === '3000' && r.err === null && h.up._block === null, '16 raw: the body as it came (Buffer), ETag, X-Sha256, X-Cams-Serial, X-Cams-Count, Content-Length as text',
        JSON.stringify(Object.assign({}, r, { body: r.body ? r.body.length : null })));
    h.up.stop();
    // a content-length over max: cut before the body (the server holds the body back; the answer came first)
    let bodySent = null;
    h = jobHarness(srv, { path: PACK_PATH, opts: { max: 2 * MIB, deadlineMs: 180000 } });
    srv.once(PACK_PATH, (s, rq, res) => {
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': 3 * MIB, ETag: '"8-0123abcd"', 'X-Cams-Serial': '8', 'X-Sha256': long });
        res.flushHeaders();
        res.on('error', () => {});
        bodySent = false;
        setTimeout(() => { try { bodySent = true; res.end(crypto.randomBytes(3 * MIB)); } catch (e) { /* cut */ } }, 300);
    });
    await started(h);
    r = h.answers[0] || {};
    ok(r.status === 200 && r.err && r.err.code === 'EMSGSIZE' && r.body === null && r.len === String(3 * MIB) && r.etag === '"8-0123abcd"' && r.serial === '8' && r.sha === null &&
        bodySent === false,
        '16 raw: Content-Length over max -> cut before the body (EMSGSIZE), the headers still there; a header over 100 characters is none',
        JSON.stringify([r.status, r.err, r.len, r.etag, bodySent]));
    ok(h.up._block === null && h.up._backoff === 0, '16 raw: EMSGSIZE is the job\'s, no block, no backoff', JSON.stringify(h.up._block));
    h.up.stop();
    await sleep(350);
    // a body that grows over max without a Content-Length (chunked): cut too
    h = jobHarness(srv, { path: PACK_PATH, opts: { max: 4000 } });
    srv.once(PACK_PATH, (s, rq, res) => {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        res.on('error', () => {});
        res.write(crypto.randomBytes(3000));
        setTimeout(() => { try { res.end(crypto.randomBytes(3000)); } catch (e) { /* cut */ } }, 20);
    });
    await started(h);
    r = h.answers[0] || {};
    ok(r.err && r.err.code === 'EMSGSIZE' && r.body === null && r.len === null, '16 raw: a chunked body over max -> EMSGSIZE', JSON.stringify(Object.assign({}, r, { body: r.body && r.body.length })));
    h.up.stop();
    // an error's JSON in the raw mode
    h = jobHarness(srv, { path: PACK_PATH, opts: { max: 2 * MIB } });
    srv.once(PACK_PATH, reply(404, { ok: false, error: 'none_yet', retry: 'later' }, { 'Retry-After': '3600' }));
    await started(h);
    r = h.answers[0] || {};
    ok(r.status === 404 && r.json && r.json.error === 'none_yet' && Buffer.isBuffer(r.body) && r.retryAfter === 3600000, '16 raw: an error\'s JSON is read', JSON.stringify(r.json));
    h.up.stop();
    // the job's own deadline: not cut at 60 s, cut at 180 s (then the backoff: no answer)
    let held = null;
    h = jobHarness(srv, { path: PACK_PATH, opts: { max: 2 * MIB, deadlineMs: 180000 } });
    srv.once(PACK_PATH, (s, rq, res) => { held = res; });
    h.up.start();
    await waitFor(() => h.up._ready);
    await run(h, 0, 300);
    await run(h, 61000, 300);
    const at61 = h.up._busy && h.answers.length === 0;
    await run(h, 120000, 300);
    r = h.answers[0] || {};
    ok(at61 && r.err && r.err.code === 'ETIMEDOUT' && h.up._block && h.up._block.kind === 'retry', '16 raw: the job\'s own deadline (180 s): open at 61 s, cut at 180 s; no answer -> the backoff',
        JSON.stringify([at61, r.err, h.up._block && h.up._block.kind]));
    h.up.stop();
    if (held) { try { held.destroy(); } catch (e) { /* gone */ } }

    // one get a run; a run that never asks: one step in 5 s at most, no request
    let second = null;
    h = jobHarness(srv, { run: (get) => get(JOB_PATH).then(() => get(JOB_PATH)).then((x) => { second = x; }) });
    srv.once(JOB_PATH, reply(200, { ok: true }));
    await started(h);
    ok(second && second.status === 0 && second.err && second.err.code === 'EBUSY' && jobReqs(srv).length === 1, '16 one get a run: the second answers EBUSY, no request', JSON.stringify(second));
    h.up.stop();
    h = jobHarness(srv, { due: () => 0, run: () => Promise.resolve() });
    await started(h);
    await run(h, 60000);
    ok(h.runs >= 1 && h.runs <= 13 && srv.reqs.length === 0, '16 a job that never asks (always due): at most one step in 5 s (' + h.runs + ' in 60 s), no request', String(h.runs));
    h.up.stop();
    h = jobHarness(srv, { due: () => 0, run: () => Promise.reject(new Error('job boom ' + KEY)) });
    await started(h);
    await run(h, 60000);
    ok(h.runs >= 1 && h.runs <= 13 && srv.reqs.length === 0 && h.logs.some((l) => /^warn rec up: job cams: Error at [\w.]+\.js:\d+$/.test(l)),
        '16 a job whose run fails: the same pace, a line with its kind and place', h.logs.filter((l) => /job/.test(l)).join(' | '));
    h.up.stop();

    // the loop wakes for a job's time: due in 5 h, nothing else to do
    const t5 = { at: 0 };
    h = jobHarness(srv, { due: (hh) => (hh.runs ? null : t5.at - hh.clock.mono) });
    t5.at = h.clock.mono + 5 * 3600000;
    srv.once(JOB_PATH, reply(200, { ok: true }));
    await started(h);
    const armed = h.clock.timers.length === 1 && h.clock.timers[0].at - h.clock.mono === 3600000;
    await run(h, 5 * 3600000 - 1000);
    const before5h = jobReqs(srv).length;
    await run(h, 2000);
    ok(armed && before5h === 0 && jobReqs(srv).length === 1 && h.runs === 1 && h.clock.timers.length === 0,
        '16 a job due in 5 h, nothing else to do: woken hourly, the GET at 5 h, then idle', JSON.stringify([armed, before5h, jobReqs(srv).length, h.clock.timers.length]));
    h.up.stop();

    // nudge(): a job's time changed; addJob refuses what is not a job; the removal works
    const flag = { due: false };
    h = jobHarness(srv, { due: () => (flag.due && h.runs === 0 ? 0 : null) });
    srv.once(JOB_PATH, reply(200, { ok: true }));
    await started(h);
    const idle0 = h.clock.timers.length === 0 && jobReqs(srv).length === 0;
    flag.due = true;
    h.up.nudge();
    await run(h, 0);
    ok(idle0 && jobReqs(srv).length === 1, '16 nudge(): a job due now runs at once (idle before)', JSON.stringify([idle0, jobReqs(srv).length]));
    const before = h.up._jobs.length;
    const bad = [null, 5, {}, { name: 'X', dueIn: () => 0, run: () => Promise.resolve() }, { name: 'cams', dueIn: 5, run: () => null }, { name: 'a', dueIn: () => 0, run: () => null }];
    const rms = bad.map((j) => h.up.addJob(j));
    h.remove();
    ok(rms.every((f) => typeof f === 'function') && h.up._jobs.length === before - 1 && before === 1, '16 addJob: not a job -> not taken; the removal takes it off', JSON.stringify([before, h.up._jobs.length]));
    h.up.stop();

    // never throws: a dueIn that throws (a line, no job), a run that throws at once
    h = jobHarness(srv, { due: () => { throw new Error('due boom'); } });
    await started(h);
    await run(h, 30000);
    ok(srv.reqs.length === 0 && h.clock.timers.length === 0 && h.logs.some((l) => /^warn rec up: job cams: Error at [\w.]+\.js:\d+$/.test(l)), '16 a dueIn that throws: never due, logged by kind and place');
    h.up.stop();
    h = jobHarness(srv, { due: (hh) => (hh.runs < 2 ? 0 : null), run: () => { throw new Error('sync boom'); } });
    await started(h);
    await run(h, 30000);
    ok(h.runs === 2 && srv.reqs.length === 0 && typeof h.up.view().state === 'string', '16 a run that throws at once: caught, the loop goes on');
    h.up.stop();

    const mine = ALL_LOGS.slice(logsFrom);
    const leak = mine.filter((l) => l.indexOf(KEY) >= 0 || /Bearer|authorization/i.test(l) || l.indexOf(HOST) >= 0 || /\b127\.0\.0\.1\b/.test(l));
    ok(!leak.length, '16 privacy: the jobs\' ' + mine.length + ' log lines: no key, header, host or address', leak.slice(0, 2).join(' | '));
}

/* ---------------- main ---------------- */

async function main() {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'upload_check-'));
    let srv = null;
    try {
        checkStatic();
        checkHelpers();
        PKI = testPki.make({ host: HOST });
        if (!PKI) {
            console.log('skip the network checks: ' + testPki.why + ' (make the certificates with node tools/lib/test_pki.js --out DIR elsewhere, then TEST_PKI_DIR=DIR)');
        } else {
            srv = await makeServer('ok');
            await checkLease(srv);
            await checkClock(srv);
            await checkDns(srv);
            await checkTls();
            await checkPairing(srv);
            await checkUpload(srv);
            await checkStatuses(srv);
            await checkRealStore(srv);
            await checkBudget(srv);
            await checkKeepAlive(srv);
            await checkSockets();
            await checkServerJson(srv);
            await checkAppLog(srv);
            await checkIdleAndThrows(srv);
            checkPrivacy();
            await checkJobs(srv);
        }
        await sleep(50);
        ok(!problems.length, 'no uncaught exception or unhandled rejection', problems.slice(0, 3).join(' | '));
    } finally {
        HARNESSES.forEach((h) => { try { h.up.stop(); } catch (e) { /* done */ } });
        if (srv) await srv.close();
        testPki.cleanup(PKI);
        testPki.rmrf(TMP);
    }
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); });
