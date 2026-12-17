'use strict';
/**
 * report_check.js - checks part B of the owner's server (server/REPORTS.md): the trip reports, the runs, the tyres,
 * the records, the pages, the Telegram queue and the bridge (server/tg/main.js). Offline: the real receiver with its
 * real module on 127.0.0.1, segments made by the real shared/rec_format.js, a fake Bot API on 127.0.0.1; a network
 * fuse fails the run on any other host (and on any DNS lookup).
 *
 *   node tools/report_check.js [--verbose] [--only=1,2,7]
 *
 * One line per check ("ok", "FAIL", "info", "skip"), exit 1 on any failure, an uncaught exception, an unhandled
 * rejection or the 170 s watchdog. Temporary folders are removed at the end.
 *   1. Runs: 0-100 from standing (10 Hz with ±30 ms jitter, 43 Hz; the speed every row, on change only, without the
 *      fresh mask, with a sensor dead zone), 80-120 from below (also after holding 80 with the reading over and under
 *      it: from the last crossing), the cancels (a lift, over 20 s, a gap over 500 ms),
 *      standing under 1 s, a segment border, a hole in the seq, a low rate ('low'), implausible ones, the conditions.
 *   2. Reports through the receiver: the numbers as the trip's view; 'partial' after RECV_REPORT_WAIT_H (a virtual
 *      clock); a late segment: computed again, no second message; a variant: not computed again; nothing to do; the
 *      first pass waits (cfg.reportFirstMs), then the timer works; RECV_REPORT_WAIT_H out of range stops the start.
 *   3. Warnings: each one fires, none on a normal trip; their texts.
 *   4. Tyres: three trips low -> tyre_slow; two, recovered, another wheel, front/rear set apart, the front axle warmer:
 *      nothing; tyre_drop; the message line.
 *   5. Records and pages: /records, the trip page's box, /tg in every state (connecting too), the actions (same origin; another Origin
 *      403; Basic auth on every page and action), escaping.
 *   6. The queue and the answers: one file per trip, the conditions (bridge off, then queued once it is on; no chat,
 *      short, old, silent), a
 *      crash between the queue and index.json (no second message), at most 50 files, answers.json, the message text.
 *   7. The bridge against a fake Bot API: no token (no request at all), Telegram out of reach (on, connecting), getMe,
 *      the offset across a restart, binding
 *      (right code, 5 wrong: burned, expired), commands only from the bound chat, sending (no link preview, silent),
 *      429 retry_after, 5xx doubling, 400 and 403 refused, 401 an hour of silence, 409 deleteWebhook, expired,
 *      unbinding; the receiver's queue sent end to end.
 *   8. Canaries: the token never in a log line of either process, in a file under data/ or on a page; the chat id and
 *      the binding code never in a log line.
 *   9. Memory: the report of a 3 h trip (180 segments) in a child process under a 40 MB heap.
 *  10. One writer: the bridge with tg/in read-only; the receiver's sweep, pages and actions with tg/out read-only.
 *  11. Files from the bridge's side are not trusted: links, a FIFO, a huge file, a linked folder (srv review S-1, S-2).
 *  12. Log fields: Log.allow refuses none of the modules' names.
 * Node 20 or later (the server runs Node 24).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');
const crypto = require('crypto');
const childProcess = require('child_process');

/* ---------------- the network fuse: nothing but 127.0.0.1 ---------------- */

const NET_BAD = [];
function hostOf(a) {
    try {
        if (typeof a === 'string') return new URL(a).hostname;
        if (a instanceof URL) return a.hostname;
        if (a && typeof a === 'object') return a.hostname || a.host || 'localhost';
    } catch (e) { return '?'; }
    return 'localhost';
}
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function fuse(mod, name) {
    const orig = mod[name];
    mod[name] = function (a) {
        const h = String(hostOf(a)).replace(/:\d+$/, '');
        if (!LOCAL.has(h)) { NET_BAD.push(name + ' ' + h); const e = new Error('network fuse'); e.code = 'EFUSE'; throw e; }
        return orig.apply(this, arguments);
    };
}
fuse(http, 'request'); fuse(http, 'get'); fuse(https, 'request'); fuse(https, 'get');
const dnsLookup = dns.lookup;
dns.lookup = function (h) {
    if (!LOCAL.has(String(h))) { NET_BAD.push('dns ' + h); const cb = arguments[arguments.length - 1]; if (typeof cb === 'function') process.nextTick(() => cb(Object.assign(new Error('network fuse'), { code: 'EFUSE' }))); return {}; }
    return dnsLookup.apply(this, arguments);
};

const ROOT = path.resolve(__dirname, '..');
const F = require(path.join(ROOT, 'shared', 'rec_format.js'));
const R = require(path.join(ROOT, 'server', 'receiver.js'));
const RC = require(path.join(__dirname, 'receiver_check.js'));
const C = require(path.join(ROOT, 'server', 'lib', 'report_calc.js'));
const X = require(path.join(ROOT, 'server', 'lib', 'report_text.js'));
const W = require(path.join(ROOT, 'server', 'lib', 'report_web.js'));
const IO = require(path.join(ROOT, 'server', 'lib', 'report_io.js'));
const RS = require(path.join(ROOT, 'server', 'lib', 'report_store.js'));
const Log = require(path.join(ROOT, 'server', 'lib', 'log.js'));
const TG = require(path.join(ROOT, 'server', 'tg', 'main.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const ONLY = (() => { const a = process.argv.find((x) => x.indexOf('--only=') === 0); return a ? new Set(a.slice(7).split(',').map(Number)) : null; })();
const want = (n) => !ONLY || ONLY.has(n);

let failed = 0, passed = 0;
function ok(cond, name, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + String(detail).slice(0, 500) : '')); }
    return !!cond;
}
function info(s) { console.log('info ' + s); }
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

const TMP = [];
function tmpDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rep-check-'));
    TMP.push(d);
    return d;
}
function chmodTree(d) {
    try { if (!fs.lstatSync(d).isDirectory()) return; fs.chmodSync(d, 0o700); } catch (e) { return; }
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.forEach((x) => { if (x.isDirectory()) chmodTree(path.join(d, x.name)); });
}
function rmAll() { TMP.forEach((d) => { try { chmodTree(d); fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } }); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (f) => { try { fs.lstatSync(f); return true; } catch (e) { return false; } };
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
async function until(cond, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 5000)) { if (await cond()) return true; await sleep(10); }
    return !!(await cond());
}

/* ---------------- clocks, cars, servers ---------------- */

const T0 = Date.UTC(2026, 11, 16, 17, 30, 0);          // Wed 16.12.2026 18:30 in Belgrade (tz +60)
let NOW = T0;
const now = () => NOW;
const HOUR = 3600000;
const CAR = 'car-rep001', TOK = 'r'.repeat(40);
const CAR2 = 'car-rep002', TOK2 = 's'.repeat(40);
const MONO0 = 7200000;
const BOOT = '3f1c2b9a-0000-4000-8000-0000000000b1';
const TG_TOKEN = '123456:TEST-tokenCanary-0123456789abcdef';
const CHAT = 555000123;
const OTHER = 777000999;
const LOGS = [];                 // the receiver's log lines (every server started here)
const TG_LOGS = [];              // the bridge's
const DOMAIN = 'rec.example.test';

let HOOK = null;
async function startRecv(dir, extraEnv, over) {
    HOOK = null;
    const env = RC.envFor(dir, Object.assign({ RECV_TOKENS: CAR + ':' + TOK + ',' + CAR2 + ':' + TOK2, RECV_DOMAIN: DOMAIN, RECV_TZ: 'Europe/Belgrade' }, extraEnv || {}));
    const srv = await R.start({
        env, sink: (l) => LOGS.push(l),
        over: Object.assign({ now, reportFirstMs: 10 * HOUR, reportHook: (h) => { HOOK = h; } }, over || {})
    });
    srv.hook = HOOK;
    return srv;
}
const get = RC.get;
const formPost = RC.formPost;

/* ---------------- the car's rows and segments ---------------- */

const KEYS = F.KEYS;
const NC = KEYS.length;
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

/**
 * The rows the car writes: { m (mono), u (utc or null), fresh ('' without the mask), cells }. o: durS, rowMs (100),
 * jitterMs, seed, mono0, off (utc - mono; null: the clock unset), speed(tS), speedMode 'every' | 'change' | 'nomask',
 * deadZone (km/h: readings under it are 0), vals { key: (tS) => value } (a sample when the cell changes), tyres(tS)
 * -> { fl, fr, rl, rr } every tyreEveryS (10), gaps [[fromS, toS]] (no rows).
 */
function sim(o) {
    const rowMs = o.rowMs || 100, jit = o.jitterMs || 0, r = rng(o.seed || 7);
    const n = Math.round(o.durS * 1000 / rowMs);
    const mono0 = o.mono0 === undefined ? MONO0 : o.mono0;
    const held = {};
    let sentQ, lastTyre = -Infinity;
    const rows = [];
    for (let i = 0; i < n; i++) {
        const tS0 = i * rowMs / 1000;
        if (o.gaps && o.gaps.some((g) => tS0 >= g[0] && tS0 < g[1])) continue;
        const m = Math.floor(mono0 + i * rowMs + (jit && i ? (r() * 2 - 1) * jit : 0));
        const tR = (m - mono0) / 1000;
        const flags = new Array(NC).fill(false);
        if (o.speed) {
            let v = o.speed(tR);
            if (o.deadZone && v < o.deadZone) v = 0;
            const q = Math.round(v * 64) / 64;
            const fresh = (o.speedMode || 'every') === 'every' || sentQ === undefined || sentQ !== q;
            if (fresh) { sentQ = q; held.speed_kmh = F.cell('speed_kmh', q); flags[F.INDEX.speed_kmh] = true; }
        }
        Object.keys(o.vals || {}).forEach((k) => {
            const v = o.vals[k](tR, i);
            if (v === undefined) return;
            const c = F.cell(k, v);
            if (held[k] !== c) { held[k] = c; flags[F.INDEX[k]] = true; }
        });
        if (o.tyres && tR - lastTyre >= (o.tyreEveryS || 10)) {
            lastTyre = tR;
            const p = o.tyres(tR) || {};
            ['fl', 'fr', 'rl', 'rr'].forEach((w) => {
                if (typeof p[w] !== 'number') return;
                const k = 'tyre_press_' + w + '_bar';
                held[k] = F.cell(k, p[w]);
                flags[F.INDEX[k]] = true;
            });
        }
        rows.push({ m, u: o.off === null || o.off === undefined ? null : m + o.off, fresh: o.speedMode === 'nomask' ? '' : F.freshHex(flags, NC), cells: KEYS.map((k) => held[k] || '') });
    }
    return rows;
}

/** rows -> segments: [{ gz, sha, meta, text }] of segS seconds each (a chunk of rows). */
function segsOf(rows, o) {
    const per = Math.round((o.segS || 60) * 1000 / (o.rowMs || 100));
    const out = [];
    for (let i = 0, seq = 0; i < rows.length; i += per, seq++) {
        const part = rows.slice(i, i + per);
        const last = i + per >= rows.length;
        const lines = part.map((x) => (x.u === null ? '' : String(Math.round(x.u))) + ',' + x.m + ',' + x.fresh + ',' + x.cells.join(','));
        const meta = {
            v: 1, car: o.car || CAR, trip: o.trip, seq: (o.seq0 || 0) + seq, n: (o.seq0 || 0) + seq + 1, final: last && o.final !== false,
            why: last && o.final !== false ? 'end' : 'time', app: '0.30.0', node: 'v8.16.2', boot: BOOT,
            clock: o.off === null || o.off === undefined ? 'unset' : 'ok', off_ms: o.off === undefined ? null : o.off,
            tz_min: o.tzMin === undefined ? 60 : o.tzMin, mono0: part[0].m, mono1: part[part.length - 1].m, rows: part.length, cols: NC + 3, upd: {}, lost: 0
        };
        const text = F.segmentText(meta, KEYS, lines);
        const gz = zlib.gzipSync(Buffer.from(text), { level: 6 });
        out.push({ gz, sha: sha(gz).toString(), meta, text });
    }
    out.forEach((s) => { s.sha = crypto.createHash('sha256').update(s.gz).digest('hex'); });
    return out;
}

/** TripCalc straight on the rows (no server): -> finish()'s result. seqs: the seq of each segment (default 0, 1, ...). */
function calcRows(rows, o, seqs) {
    const calc = new C.TripCalc();
    segsOf(rows, Object.assign({ trip: '20261216-1830-calc01' }, o)).forEach((s, i) => {
        const p = F.parseSegment(s.text);
        if (!p.ok) throw new Error('parse ' + p.error);
        calc.segment(p, { seq: seqs ? seqs[i] : i }, o.off === undefined || o.off === null ? null : o.off);
    });
    return calc.finish();
}

/* ---------------- speed profiles ---------------- */

const A = 26, Bq = 0.6;                                  // v = A t - B t^2 (km/h, s): 0-100 in about 4.2 s
const tau = (v) => (A - Math.sqrt(A * A - 4 * Bq * v)) / (2 * Bq);
const launchV = (standS, cap) => (t) => (t < standS ? 0 : Math.min(cap || 140, A * (t - standS) - Bq * (t - standS) * (t - standS)));
const EXP_0100 = tau(100) - tau(1);
const EXP_80120 = tau(120) - tau(80);
const runOf = (res, kind) => res.runs.filter((r) => r.kind === kind);

async function upload(srv, segs, tok) {
    const st = [];
    for (const s of segs) st.push((await RC.upload(srv, tok || TOK, s)).status);
    return st;
}
/** A trip of durS seconds ending at endUtc (null: the clock unset): its segments. */
function tripSegs(trip, durS, endUtc, o) {
    const off = endUtc === null ? null : endUtc - (MONO0 + durS * 1000);
    const rows = sim(Object.assign({ durS, off }, o || {}));
    return segsOf(rows, Object.assign({ trip, off }, o || {}));
}
const DRIVE = { speed: (t) => (t < 5 ? t * 10 : 50 + 20 * Math.sin(t / 20)), vals: { oil_temp_c: () => 95, coolant_temp_c: () => 90, gearbox_oil_temp_c: () => 80, rpm: (t) => 2000 + 10 * Math.round(t), gear: () => 4, ambient_temp_c: () => 6, odo_km: () => 12345, range_km: () => 420, fuel_l: () => 38 } };

/* ======================= 1. runs ======================= */

function checkRuns() {
    const base = { durS: 20, off: T0 - MONO0, vals: { gear: (t) => (t < 6 ? 1 : 3), ambient_temp_c: () => 7.5, oil_temp_c: () => 92, drive_mode: () => 'SPORT', program: () => 'S', g_long: (t) => (t > 3 && t < 6 ? 0.62 : 0.1) } };
    const cases = [
        ['10 Hz every row, jitter ±30 ms', { rowMs: 100, jitterMs: 30, speedMode: 'every' }, 0.05],
        ['43 Hz every row, jitter ±5 ms', { rowMs: 1000 / 43, jitterMs: 5, speedMode: 'every' }, 0.02],
        ['10 Hz on change only (no sample while standing: srv review D-3)', { rowMs: 100, jitterMs: 30, speedMode: 'change' }, 0.05],
        ['10 Hz without the fresh mask', { rowMs: 100, jitterMs: 30, speedMode: 'nomask' }, 0.05],
        ['10 Hz with a 3 km/h sensor dead zone', { rowMs: 100, jitterMs: 30, speedMode: 'every', deadZone: 3 }, 0.05],
        ['10 Hz on change with the dead zone', { rowMs: 100, jitterMs: 30, speedMode: 'change', deadZone: 3 }, 0.05]
    ];
    cases.forEach((c) => {
        const o = Object.assign({}, base, c[1], { speed: launchV(3) });
        const res = calcRows(sim(o), o);
        const z = runOf(res, '0-100'), r = runOf(res, '80-120');
        const err = z.length ? Math.abs(z[0].t_s - EXP_0100) : null;
        ok(z.length === 1 && err <= c[2] + 0.005 && z[0].quality === 'ok', '1 0-100 from standing, ' + c[0] + ': error <= ' + c[2] + ' s',
            JSON.stringify(z) + ' want ' + EXP_0100.toFixed(3));
        if (z.length) info('1 0-100 ' + c[0] + ': ' + z[0].t_s + ' s, want ' + EXP_0100.toFixed(3) + ', error ' + (err * 1000).toFixed(0) + ' ms, ' + z[0].rate_hz + ' Hz');
        ok(r.length === 1 && Math.abs(r[0].t_s - EXP_80120) <= c[2] + 0.005, '1 ... and the 80-120 inside it', JSON.stringify(r) + ' want ' + EXP_80120.toFixed(3));
    });
    // the conditions at the start
    let o = Object.assign({}, base, { speed: launchV(3) });
    let z = runOf(calcRows(sim(o), o), '0-100')[0] || {};
    ok(z.gear_start === 1 && z.gear_end === 3 && z.ambient_c === 7.5 && z.oil_c === 92 && z.drive_mode === 'SPORT' && z.program === 'S' && z.max_g_long === 0.62 &&
        Math.abs(z.at - (T0 + (3 + tau(1)) * 1000)) < 60,
    '1 the conditions: gear at start and finish, outside, oil, mode, program, max g, the utc of the start', JSON.stringify(z));
    // the review's case B: launch to 60, brake to 0, stand 2 s, 0-105, the speed on change only
    const caseB = (t) => (t < 3 ? 20 * t : t < 6 ? 60 - 20 * (t - 3) : t < 8 ? 0 : Math.min(105, A * (t - 8) - Bq * (t - 8) * (t - 8)));
    o = Object.assign({}, base, { durS: 18, speed: caseB, speedMode: 'change', jitterMs: 30 });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 1 && Math.abs(z[0].t_s - EXP_0100) <= 0.05, '1 drive, brake to a stop, stand 2 s, launch: found with the speed on change only (D-3 case B)', JSON.stringify(z));
    // standing only 0.8 s
    const shortStand = (t) => (t < 2 ? 20 : t < 3 ? 20 - 20 * (t - 2) : t < 3.8 ? 0 : Math.min(140, A * (t - 3.8) - Bq * (t - 3.8) * (t - 3.8)));
    ['every', 'change'].forEach((mode) => {
        o = Object.assign({}, base, { speed: shortStand, speedMode: mode });
        z = runOf(calcRows(sim(o), o), '0-100');
        ok(z.length === 0, '1 standing only 0.8 s: no 0-100 (' + mode + ')', JSON.stringify(z));
    });
    o = Object.assign({}, base, { speed: (t) => (t < 2 ? 20 : t < 3 ? 20 - 20 * (t - 2) : t < 4.2 ? 0 : Math.min(140, A * (t - 4.2) - Bq * (t - 4.2) * (t - 4.2))) });
    ok(runOf(calcRows(sim(o), o), '0-100').length === 1, '1 ... 1.2 s: one');
    // a lift: 0 -> 70, the speed falls 10 km/h, then on to 140
    const lift = (t) => { const v = launchV(3)(t); return t > 6 && t < 7 ? Math.min(v, 70) - 10 * (t - 6) : t >= 7 ? Math.max(0, v - 25) : v; };
    o = Object.assign({}, base, { speed: lift });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 0, '1 a lift (the speed falls more than 3 km/h below the run\'s maximum): no 0-100', JSON.stringify(z));
    // too slow: 0-100 in 25 s
    o = Object.assign({}, base, { durS: 40, speed: (t) => (t < 3 ? 0 : Math.min(120, 4 * (t - 3))) });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 0, '1 0-100 over 20 s: no run', JSON.stringify(z));
    // a gap of 600 ms in the rows during the launch
    o = Object.assign({}, base, { speed: launchV(3), gaps: [[5, 5.6]] });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 0, '1 the rows stop for 600 ms during the launch (the recorder paused): no 0-100', JSON.stringify(z));
    // the speed's samples 600 ms apart during the launch (rows go on: the value held)
    o = Object.assign({}, base, { speed: (t) => { const v = launchV(3)(t); return t > 5 && t < 5.6 ? launchV(3)(5) : v; }, speedMode: 'change' });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 0, '1 the speed\'s samples 600 ms apart inside a run: no run', JSON.stringify(z));
    // a segment border inside the run, a hole in the seq
    o = Object.assign({}, base, { durS: 12, speed: launchV(3), segS: 5 });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 1 && Math.abs(z[0].t_s - EXP_0100) <= 0.05 && z[0].seq === 0, '1 a segment border inside the run: found once (seq of its start)', JSON.stringify(z));
    z = runOf(calcRows(sim(o), o, [0, 2, 3]), '0-100');
    ok(z.length === 0, '1 ... the same rows with a hole in the seq (0, 2, 3): no run across the hole', JSON.stringify(z));
    // a low rate
    o = Object.assign({}, base, { rowMs: 200, speed: launchV(3) });
    z = runOf(calcRows(sim(o), o), '0-100');
    ok(z.length === 1 && z[0].quality === 'low' && Math.abs(z[0].t_s - EXP_0100) <= 0.1, '1 5 Hz rows: the run is found and marked low (неточно)', JSON.stringify(z));
    // implausible
    o = Object.assign({}, base, { speed: (t) => (t < 3 ? 0 : Math.min(140, 45 * (t - 3))) });
    const imp = calcRows(sim(o), o);
    ok(runOf(imp, '0-100').length === 0 && imp.dropped >= 1, '1 0-100 in 2.2 s (not believable for the car): dropped, counted', JSON.stringify(imp.runs) + ' dropped ' + imp.dropped);
    // 80-120 rolling: from 60, +15 km/h/s
    o = Object.assign({}, base, { durS: 14, speed: (t) => (t < 5 ? 60 : Math.min(130, 60 + 15 * (t - 5))), speedMode: 'change', jitterMs: 30 });
    const roll = calcRows(sim(o), o);
    z = runOf(roll, '80-120');
    ok(z.length === 1 && Math.abs(z[0].t_s - 40 / 15) <= 0.05 && runOf(roll, '0-100').length === 0, '1 80-120 rolling from 60 (crossing 80 from below): one, no 0-100', JSON.stringify(roll.runs));
    // holding 80 (the reading going over and under it), then full throttle: the run counts from the last crossing of 80 (review D-2)
    const holdThen = (holdS) => {
        const t1 = 2 + holdS, vh = (t) => 80 + 0.4 * Math.sin((t - 2) * 7);
        return (t) => (t < 2 ? 70 + 4.8 * t : t < t1 ? vh(t) : Math.min(130, vh(t1) + 14 * (t - t1)));
    };
    const want8120 = (f) => {                               // the true 80-120 of the profile: the last upward crossing of 80 before 120
        let up = null;
        for (let t = 0.001; t < 40; t += 0.001) {
            const a = f(t - 0.001), b = f(t);
            if (a < 80 && b >= 80) up = t;
            if (a < 120 && b >= 120) return t - up;
        }
        return null;
    };
    [6, 15].forEach((holdS) => ['every', 'change'].forEach((mode) => {
        o = Object.assign({}, base, { durS: 12 + holdS, speed: holdThen(holdS), speedMode: mode, jitterMs: 30 });
        z = runOf(calcRows(sim(o), o), '80-120');
        const want = want8120(holdThen(holdS));
        ok(z.length === 1 && Math.abs(z[0].t_s - want) <= 0.15 && z[0].quality === 'ok',
            '1 80-120 after holding 80 for ' + holdS + ' s (the reading over and under 80), then full throttle (' + mode + '): ' + want.toFixed(2) + ' s from the last crossing, not from the first', JSON.stringify(z));
    }));
    // creeping: standing, then 0.8 km/h for 3 s, then a launch: no 0-100
    o = Object.assign({}, base, { speed: (t) => (t < 2 ? 0 : t < 5 ? 0.8 : Math.min(140, 0.8 + A * (t - 5) - Bq * (t - 5) * (t - 5))) });
    ok(runOf(calcRows(sim(o), o), '0-100').length === 0, '1 creeping at 0.8 km/h for 3 s after standing, then a launch: no 0-100');
    // many runs in one trip: the best is kept even when it comes late (srv review D-5)
    const keep = C.keepRuns(Array.from({ length: 400 }, (x, i) => ({ kind: '80-120', t_s: i === 399 ? 1.8 : 3 + (i % 7) / 10, quality: 'ok' })));
    ok(keep.length === C.TH.runsKeep && keep.some((r) => r.t_s === 1.8), '1 400 runs in a trip: ' + C.TH.runsKeep + ' kept, the fastest (the last one) among them', keep.length);
    const ir = W.indexRuns(Array.from({ length: 35 }, (x, i) => ({ kind: '80-120', t_s: i === 34 ? 1.82 : 3.03, quality: 'ok' })));
    ok(ir.some((r) => r.t_s === 1.82), '1 index.json keeps a trip\'s fastest run even as its 35th (D-5)', ir.length);
}

/* ======================= 2. reports through the receiver ======================= */

async function checkReports() {
    const dir = tmpDir();
    NOW = T0;
    let srv = await startRecv(dir);
    ok(srv.hook && typeof srv.hook.sweep === 'function', '2 the module is loaded (lib/report_web.js), its test hook is there');
    let r = await srv.hook.sweep();
    ok(r.done === 0 && !exists(path.join(dir, 'reports', CAR)), '2 no trips: nothing to do', JSON.stringify(r));
    // trip A: finished, with a launch
    const tripA = '20261216-1800-ra0001';
    const segA = tripSegs(tripA, 240, T0 - 10 * 60000, Object.assign({}, DRIVE, { speed: (t) => (t < 20 ? 20 : t < 22 ? 20 - 10 * (t - 20) : t < 25 ? 0 : Math.min(130, A * (t - 25) - Bq * (t - 25) * (t - 25))) }));
    ok((await upload(srv, segA)).every((s) => s === 201), '2 trip A uploaded (4 segments, the last final)');
    // trip B: not final yet
    const tripB = '20261216-1810-rb0002';
    const segB = tripSegs(tripB, 180, T0 - 5 * 60000, DRIVE);
    await upload(srv, segB.slice(0, 2));
    // trip C: final, but seq 1 missing
    const tripC = '20261216-1815-rc0003';
    const segC = tripSegs(tripC, 180, T0 - 4 * 60000, DRIVE);
    await upload(srv, [segC[0], segC[2]]);
    r = await srv.hook.sweep();
    const repA = readJ(path.join(dir, 'reports', CAR, tripA + '.json'));
    const vA = srv.store.list().find((v) => v.trip === tripA);
    ok(r.done === 1 && repA && repA.complete === 'final' && !exists(path.join(dir, 'reports', CAR, tripB + '.json')) && !exists(path.join(dir, 'reports', CAR, tripC + '.json')),
        '2 a sweep: the finished trip gets its report; the one without its last segment and the one with a hole wait', JSON.stringify(r));
    if (!repA) return;
    ok(repA.dist_km === Math.round(vA.dist_m / 10) / 100 && repA.max_kmh === vA.max.speed_kmh && repA.duration_ms === vA.duration_ms && repA.drive_ms === vA.moving_ms &&
        repA.start === vA.start && repA.end === vA.end && repA.temps.oil_max === 95 && repA.temps.gearbox_max === 80 && repA.tz_min === 60,
    '2 the report\'s numbers are the trip\'s (distance, max speed, duration, driving time, start, end, temperatures, tz)', JSON.stringify([repA.dist_km, vA.dist_m, repA.max_kmh, vA.max.speed_kmh]));
    ok(JSON.stringify(repA.basis) === JSON.stringify({ segs: 4, last_seq: 3, final: true, missing_n: 0 }) && repA.state_end.odo_km === 12345 && repA.state_end.range_km === 420 &&
        repA.state_end.fuel_l === 38, '2 its basis and the state at the end (odometer, range, fuel)', JSON.stringify([repA.basis, repA.state_end]));
    const zA = runOf(repA, '0-100');
    ok(zA.length === 1 && Math.abs(zA[0].t_s - EXP_0100) <= 0.05 && repA.best['0-100'] && repA.records.indexOf('0-100') >= 0,
        '2 the launch in the trip: 0-100 found through the receiver, the best, a record (the first one)', JSON.stringify(repA.runs));
    // partial after RECV_REPORT_WAIT_H
    NOW = T0 + 5 * HOUR;
    await srv.hook.sweep();
    ok(!exists(path.join(dir, 'reports', CAR, tripB + '.json')), '2 5 h without the last segment: still no report (RECV_REPORT_WAIT_H 6)');
    NOW = T0 + 6 * HOUR + 60000;
    await srv.hook.sweep();
    let repB = readJ(path.join(dir, 'reports', CAR, tripB + '.json'));
    const repC = readJ(path.join(dir, 'reports', CAR, tripC + '.json'));
    ok(repB && repB.complete === 'partial' && repC && repC.complete === 'partial' && repC.missing.length === 1, '2 after 6 h: both get a partial report', JSON.stringify([repB && repB.complete, repC && repC.missing]));
    const computedB = repB && repB.computed_at;
    // the last segment of B comes late: computed again
    await upload(srv, [segB[2]]);
    NOW += 60000;
    await srv.hook.sweep();
    repB = readJ(path.join(dir, 'reports', CAR, tripB + '.json'));
    ok(repB && repB.complete === 'final' && repB.basis.segs === 3 && repB.computed_at !== computedB, '2 the last segment comes later: the report is computed again (final)', JSON.stringify(repB && repB.basis));
    // a variant of a seq (other bytes): no new basis
    const v2 = segsOf(sim(Object.assign({ durS: 60, off: T0 - MONO0 }, DRIVE, { seed: 99, speed: (t) => 33 })), { trip: tripA, off: T0 - MONO0, seq0: 1 })[0];
    v2.meta.final = false;
    const st = (await upload(srv, [v2]))[0];
    const before = readJ(path.join(dir, 'reports', CAR, tripA + '.json')).computed_at;
    NOW += 60000;
    r = await srv.hook.sweep();
    ok(st === 201 && readJ(path.join(dir, 'reports', CAR, tripA + '.json')).computed_at === before && r.done === 0, '2 a variant of a seq (same seq, other bytes): not computed again', st + ' ' + JSON.stringify(r));
    ok(readJ(path.join(dir, 'reports', CAR, 'index.json')).trips[tripA].basis.segs === 4, '2 index.json keeps each trip\'s basis');
    await srv.close();
    // the first pass waits (cfg.reportFirstMs, 2 min by default): old trips are not computed right at start (receiver_check 14)
    const dir2 = tmpDir();
    let s2 = await startRecv(dir2);
    await upload(s2, tripSegs('20261216-1700-rd0004', 120, T0 - HOUR, DRIVE));
    await s2.close();
    NOW = T0;
    s2 = await R.start({ env: RC.envFor(dir2, { RECV_TOKENS: CAR + ':' + TOK }), sink: (l) => LOGS.push(l), over: { now } });
    await sleep(400);
    ok(!exists(path.join(dir2, 'reports', CAR)), '2 started on old data with the default delay: no report in the first moments (first pass after 2 min)');
    await s2.close();
    s2 = await R.start({ env: RC.envFor(dir2, { RECV_TOKENS: CAR + ':' + TOK }), sink: (l) => LOGS.push(l), over: { now, reportFirstMs: 30, reportSweepMs: 50 } });
    const timed = await until(() => exists(path.join(dir2, 'reports', CAR, '20261216-1700-rd0004.json')), 10000);
    ok(timed, '2 ... and the timer does compute it when the delay is short (reportFirstMs 30 ms)');
    await s2.close();
    // RECV_REPORT_WAIT_H out of range: the start stops (config)
    let err = null;
    try { const s3 = await R.start({ env: RC.envFor(tmpDir(), { RECV_REPORT_WAIT_H: '0' }), sink: () => {}, over: { now } }); await s3.close(); } catch (e) { err = e; }
    ok(err && err.code === 'config' && /RECV_REPORT_WAIT_H/.test(err.message), '2 RECV_REPORT_WAIT_H=0: the receiver refuses to start, naming it', err && err.message);
    srv = null;
}

/* ======================= 3. warnings ======================= */

async function checkWarnings() {
    const dir = tmpDir();
    NOW = T0;
    const srv = await startRecv(dir);
    const mk = async (trip, vals, endAgoMin) => {
        await upload(srv, tripSegs(trip, 120, T0 - endAgoMin * 60000, Object.assign({}, DRIVE, { vals: Object.assign({}, DRIVE.vals, vals) })));
    };
    await mk('20261216-1000-wn0001', {}, 300);
    await mk('20261216-1010-wo0002', { oil_temp_c: (t) => (t > 60 && t < 70 ? 137 : 100) }, 290);
    await mk('20261216-1020-wc0003', { coolant_temp_c: (t) => (t > 60 && t < 70 ? 117 : 90) }, 280);
    await mk('20261216-1030-wg0004', { gearbox_oil_temp_c: (t) => (t > 60 && t < 70 ? 122 : 80) }, 270);
    await mk('20261216-1040-wr0005', { oil_temp_c: () => 40, rpm: (t) => (t > 30 && t < 34 ? 5000 : 2500) }, 260);
    await mk('20261216-1050-wr0006', { oil_temp_c: () => 40, rpm: (t) => (t > 30 && t < 32 ? 5000 : 2500) }, 250);
    await mk('20261216-1100-wr0007', { rpm: (t) => (t > 30 && t < 40 ? 6000 : 2500) }, 240);
    for (let i = 0; i < 4; i++) await srv.hook.sweep();
    const w = (trip) => { const r = readJ(path.join(dir, 'reports', CAR, trip + '.json')); return r ? r.warnings.map((x) => x.code).join(',') : 'none'; };
    ok(w('20261216-1000-wn0001') === '', '3 a normal trip: no warning at all', w('20261216-1000-wn0001'));
    ok(w('20261216-1010-wo0002') === 'oil_hot', '3 oil 137 °C: oil_hot', w('20261216-1010-wo0002'));
    ok(w('20261216-1020-wc0003') === 'coolant_hot', '3 coolant 117 °C: coolant_hot', w('20261216-1020-wc0003'));
    ok(w('20261216-1030-wg0004') === 'gearbox_hot', '3 gearbox oil 122 °C: gearbox_hot', w('20261216-1030-wg0004'));
    ok(w('20261216-1040-wr0005') === 'cold_revs', '3 4 s over 4500 rpm with the oil at 40 °C: cold_revs', w('20261216-1040-wr0005'));
    ok(w('20261216-1050-wr0006') === '', '3 ... 2 s: no warning', w('20261216-1050-wr0006'));
    ok(w('20261216-1100-wr0007') === '', '3 6000 rpm on warm oil: no warning', w('20261216-1100-wr0007'));
    const texts = [
        [{ code: 'oil_hot', value: 137 }, 'Масло до 137 °C'], [{ code: 'coolant_hot', value: 117 }, 'Антифриз до 117 °C'],
        [{ code: 'gearbox_hot', value: 122 }, 'Масло КПП до 122 °C'], [{ code: 'cold_revs', value: 4 }, 'Высокие обороты на холодном масле'],
        [{ code: 'tyre_slow', wheel: 'rl' }, 'ЗЛ ниже, чем ЗП, три поездки подряд — проверьте давление'], [{ code: 'tyre_drop', wheel: 'fr' }, 'ПП теряет давление в поездке']
    ];
    ok(texts.every((x) => X.warnText(x[0]) === x[1]), '3 the warnings\' texts', texts.map((x) => X.warnText(x[0])).join(' | '));
    const rep = readJ(path.join(dir, 'reports', CAR, '20261216-1000-wn0001.json'));
    ok(rep && rep.temps && rep.temps.intake_max === null && !rep.warnings.length, '3 no data, no warning (no intake column: null, not 0)', JSON.stringify(rep && rep.temps));
    await srv.close();
}

/* ======================= 4. tyres ======================= */

async function checkTyres() {
    const h = (list) => list.map((d, i) => ({ trip: 't' + i, sort: i, delta: C.relative(d) }));
    const P = (fl, fr, rl, rr) => ({ fl, fr, rl, rr });
    const slow = (list) => C.slowWheels(h(list), list.length - 1).join(',');
    ok(slow([P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.28, 2.5)]) === 'rl', '4 ЗЛ 0.2 bar under ЗП in three trips in a row: tyre_slow rl');
    ok(slow([P(2.5, 2.5, 2.5, 2.5), P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.3, 2.5)]) === '', '4 ... in two only: nothing');
    ok(slow([P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.5, 2.5)]) === '', '4 ... recovered in the third: nothing');
    ok(slow([P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.5, 2.3)]) === '', '4 ... another wheel low in the third: nothing');
    ok(slow([P(2.5, 2.5, 2.3, 2.5), P(2.5, 2.5, 2.25, 2.5), P(2.5, 2.5, 2.33, 2.5)]) === '', '4 ... the last better than two trips ago: nothing');
    ok(slow([P(2.5, 2.5, 2.7, 2.7), P(2.5, 2.5, 2.7, 2.7), P(2.5, 2.5, 2.7, 2.7)]) === '', '4 front 2.5 and rear 2.7 (the door sticker) three trips: nothing (srv review D-4)');
    ok(slow([P(2.4, 2.5, 2.4, 2.5), P(2.4, 2.5, 2.4, 2.5), P(2.4, 2.5, 2.4, 2.5)]) === '', '4 a 0.1 bar left/right difference (one TPMS step): nothing');
    ok(C.dropWheels({ start: P(2.5, 2.5, 2.5, 2.5), end: P(2.8, 2.8, 2.6, 2.6) }).join(',') === '', '4 the front axle warms more than the rear: no tyre_drop (D-4)');
    ok(C.dropWheels({ start: P(2.5, 2.5, 2.5, 2.5), end: P(2.6, 2.6, 2.3, 2.6) }).join(',') === 'rl', '4 ЗЛ loses 0.3 bar against ЗП in a trip: tyre_drop rl');
    ok(C.dropWheels({ start: P(2.5, 2.5, 2.5, 2.5), end: P(2.6, 2.6, 2.45, 2.6) }).join(',') === '', '4 ... 0.15 bar: nothing');
    // through the receiver: three trips with ЗЛ low
    const dir = tmpDir();
    NOW = T0;
    const srv = await startRecv(dir);
    for (let i = 0; i < 3; i++) {
        const trip = '20261216-' + (10 + i) + '00-ty000' + i;
        await upload(srv, tripSegs(trip, 120, T0 - (3 - i) * HOUR, Object.assign({}, DRIVE, { tyres: () => P(2.5, 2.5, 2.3, 2.5) })));
        await srv.hook.sweep();
    }
    const rep = readJ(path.join(dir, 'reports', CAR, '20261216-1200-ty0002.json'));
    const rep1 = readJ(path.join(dir, 'reports', CAR, '20261216-1100-ty0001.json'));
    ok(rep && rep.warnings.some((w) => w.code === 'tyre_slow' && w.wheel === 'rl') && rep1 && !rep1.warnings.length && rep.tyres.med.rl === 2.3 && rep.tyres.delta.rl === -0.2,
        '4 through the receiver: the third trip with ЗЛ low warns, the second does not; medians and differences', JSON.stringify(rep && [rep.warnings, rep.tyres.delta]));
    const hist = readJ(path.join(dir, 'reports', CAR, 'tyres.json'));
    ok(hist && hist.trips.length === 3 && hist.trips[2].delta.rl === -0.2, '4 tyres.json keeps the history');
    const msg = X.make({ tz: 'Europe/Belgrade', domain: DOMAIN }).message(rep, {});
    ok(msg.indexOf('⚠ ЗЛ ниже, чем ЗП, три поездки подряд — проверьте давление') > 0, '4 the message has the tyre line', msg);
    await srv.close();
}

/* ======================= 5. records and pages ======================= */

async function checkPages() {
    const dir = tmpDir();
    NOW = T0;
    const srv = await startRecv(dir);
    const tripA = '20261216-1700-pg0001', tripB = '20261216-1720-pg0002';
    await upload(srv, tripSegs(tripA, 60, T0 - 40 * 60000, Object.assign({}, DRIVE, { speed: launchV(3), vals: Object.assign({}, DRIVE.vals, { gear: () => 2, drive_mode: () => 'SPORT' }), tyres: () => ({ fl: 2.5, fr: 2.5, rl: 2.7, rr: 2.7 }) })));
    await upload(srv, tripSegs(tripB, 60, T0 - 20 * 60000, Object.assign({}, DRIVE, { speed: (t) => (t < 3 ? 0 : Math.min(140, 22 * (t - 3) - 0.4 * (t - 3) * (t - 3))) })));
    await srv.hook.sweep();
    let r = await get(srv, '/records');
    ok(r.status === 200 && /<h1>Рекорды<\/h1>/.test(r.text) && /0–100: десять лучших/.test(r.text) && r.text.indexOf('/t/' + CAR + '/' + tripA) > 0 &&
        /Наибольшая скорость/.test(r.text) && /Шины за последние поездки/.test(r.text) && /Последние разгоны/.test(r.text),
    '5 /records: the best, the tens, the latest runs, other records, tyres', r.status);
    const head = (/<header>[\s\S]*?<\/header>/.exec(r.text) || [''])[0];
    ok(/href="\/records">Рекорды<\/a><a href="\/tg">Telegram<\/a><a href="\/cars">/.test(head), '5 the header: Рекорды and Telegram before Машины и сопряжение', head);
    r = await get(srv, '/t/' + CAR + '/' + tripA);
    ok(r.status === 200 && /<h2>Отчёт<\/h2>/.test(r.text) && /0–100/.test(r.text) && /<b>рекорд<\/b>/.test(r.text) && /Шины, бар/.test(r.text) &&
        /Разница с соседним колесом оси/.test(r.text) && /Сообщение в Telegram: не отправлялось \(Telegram был выключен\)/.test(r.text),
    '5 the trip page\'s box: the runs (рекорд), the tyres, the Telegram line', r.text.slice(r.text.indexOf('<h2>Отчёт'), r.text.indexOf('<h2>Отчёт') + 600));
    // a trip not finished yet
    await upload(srv, tripSegs('20261216-1800-pg0003', 120, T0, DRIVE).slice(0, 1));
    r = await get(srv, '/t/' + CAR + '/20261216-1800-pg0003');
    ok(/Отчёт появится, когда придёт последний сегмент \(или через 6 ч\)/.test(r.text), '5 ... a trip not finished: when the report comes');
    // escaping: a report file with markup in a text field (written here as a broken file would be)
    const fA = path.join(dir, 'reports', CAR, tripA + '.json');
    const repA = readJ(fA);
    repA.runs[0].drive_mode = '<script>alert(1)</script>';
    fs.writeFileSync(fA, JSON.stringify(repA));
    r = await get(srv, '/t/' + CAR + '/' + tripA);
    ok(r.text.indexOf('<script>alert') < 0 && r.text.indexOf('&lt;script&gt;alert(1)&lt;/script&gt;') > 0, '5 escaping: markup in a report field shows as text');
    // /tg in every state
    const out = path.join(dir, 'tg', 'out');
    r = await get(srv, '/tg');
    ok(/Telegram выключен\. Чтобы включить: создайте бота у @BotFather, впишите его токен в файл \.env на сервере строкой RECV_TG_TOKEN=\.\.\., затем docker compose up -d/.test(r.text) &&
        r.text.indexOf('/tg/code') < 0, '5 /tg without the bridge: off, how to switch it on');
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: false, why: 'bad_token', at: NOW }));
    r = await get(srv, '/tg');
    ok(/Telegram не принял токен: проверьте RECV_TG_TOKEN/.test(r.text), '5 /tg: bad_token');
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, why: 'connecting', bot: null, at: NOW }));
    r = await get(srv, '/tg');
    ok(/Мост запущен, но связи с Telegram пока нет\. Сообщения ждут в очереди/.test(r.text) && r.text.indexOf('Telegram выключен') < 0 && r.text.indexOf('@BotFather') < 0,
        '5 /tg: the bridge up, Telegram out of reach (connecting): «Мост запущен, но связи с Telegram пока нет», not «выключен, создайте бота» (review O-4)');
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, why: null, bot: 'catrec_test_bot', at: NOW - 20 * 60000 }));
    r = await get(srv, '/tg');
    ok(/Мост Telegram не отвечает с 16\.12\.2026 18:10\. Сообщения ждут в очереди\. На сервере: docker compose ps tg; docker compose logs tg/.test(r.text), '5 /tg: the bridge\'s pulse is 20 min old: not answering', r.text.slice(-700));
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, why: null, bot: 'catrec_test_bot', at: NOW }));
    r = await get(srv, '/tg');
    ok(r.text.indexOf('не отвечает') < 0 && /<form method="post" action="\/tg\/code"><button>Получить код<\/button><\/form>/.test(r.text) && /Бот: @catrec_test_bot/.test(r.text),
        '5 /tg: on, no chat: «Получить код»');
    r = await formPost(srv, '/tg/code');
    ok(r.status === 303 && r.headers.location === '/tg?m=code', '5 POST /tg/code: 303 back to /tg', r.status);
    r = await get(srv, '/tg?m=code');
    const m = /<span class="code">(\d{4}) (\d{4})<\/span>/.exec(r.text);
    const code = m ? m[1] + m[2] : null;
    const ctl = readJ(path.join(dir, 'tg', 'in', 'control.json'));
    ok(code && ctl && ctl.bind.code_sha256 === sha(code) && ctl.bind.n === 1 && ctl.bind.exp === NOW + 600000 && JSON.stringify(ctl).indexOf(code) < 0,
        '5 the code: 8 digits on the page, only its sha256 in tg/in/control.json, 10 min, n 1', JSON.stringify(ctl));
    ok(r.text.indexOf('href="https://t.me/catrec_test_bot?start=' + code + '"') > 0 && r.text.indexOf('или отправьте боту: /start ' + code) > 0 && /Действует ещё 10 мин/.test(r.text) &&
        /http-equiv="refresh"/.test(r.text), '5 ... with the t.me link, «/start <код>», 10 minutes, the page refreshes');
    SECRET_CODES.push(code);
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, why: null, bot: 'catrec_test_bot', at: NOW, burned_n: 1 }));
    r = await get(srv, '/tg');
    ok(/Код больше не действует, получите новый\./.test(r.text) && r.text.indexOf(code) < 0, '5 /tg: the code burned (5 wrong tries): «получите новый»');
    NOW += 11 * 60000;
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, bot: 'catrec_test_bot', at: NOW }));
    r = await get(srv, '/tg');
    ok(r.text.indexOf(code) < 0, '5 /tg: the code is gone after 10 min');
    fs.writeFileSync(path.join(out, 'chat.json'), JSON.stringify({ chat_id: CHAT, bound_at: T0, bind_n: 1 }));
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, bot: '<b>x</b>', at: NOW, last_err: 'blocked' }));
    fs.writeFileSync(path.join(out, 'sent.json'), JSON.stringify({ v: 1, sent: [{ id: 'trip-' + CAR + '-' + tripA, at: NOW - 60000, ok: true }, { id: 'test-1', at: NOW, ok: false, code: '<i>' }] }));
    r = await get(srv, '/tg');
    ok(/Отчёты приходят в чат ••••0123 с 16\.12\.2026\./.test(r.text) && /action="\/tg\/test"><button>Проверить/.test(r.text) && /action="\/tg\/unbind"><button>Отвязать/.test(r.text) &&
        r.text.indexOf(String(CHAT)) < 0 && /Бот заблокирован в чате/.test(r.text) && r.text.indexOf('<b>x</b>') < 0 && r.text.indexOf('<i>') < 0 && /не отвечено|не отправлено: ошибка/.test(r.text),
    '5 /tg bound: the chat\'s last 4 digits only, «Проверить», «Отвязать», blocked, the last messages; a bot name or code with markup is not shown', r.text.slice(r.text.indexOf('<main>')));
    r = await formPost(srv, '/tg/test');
    const q = fs.readdirSync(path.join(dir, 'tg', 'queue'));
    const qt = readJ(path.join(dir, 'tg', 'queue', 'test-1.json'));
    ok(r.status === 303 && q.indexOf('test-1.json') >= 0 && qt && qt.text === 'Проверка: бот работает.' && qt.kind === 'test', '5 «Проверить»: tg/queue/test-1.json «Проверка: бот работает.»', q.join(','));
    r = await formPost(srv, '/tg/unbind');
    ok(r.status === 303 && readJ(path.join(dir, 'tg', 'in', 'control.json')).unbind_n === 1, '5 «Отвязать»: unbind_n 1 in control.json');
    // control.json lost while the bridge had applied higher numbers: the counters still grow
    fs.unlinkSync(path.join(dir, 'tg', 'in', 'control.json'));
    fs.writeFileSync(path.join(out, 'state.json'), JSON.stringify({ offset: 9, applied: { bind_n: 3, unbind_n: 4, test_n: 5 } }));
    await formPost(srv, '/tg/code');
    await formPost(srv, '/tg/unbind');
    const c2 = readJ(path.join(dir, 'tg', 'in', 'control.json'));
    ok(c2 && c2.bind.n === 4 && c2.unbind_n === 5, '5 control.json lost, the bridge applied bind 3 and unbind 4: the next code is n 4, unbind 5 (the bridge would ignore a 1)', JSON.stringify(c2));
    // same origin, auth
    const ctlBefore = fs.readFileSync(path.join(dir, 'tg', 'in', 'control.json'), 'utf8');
    r = await formPost(srv, '/tg/code', {}, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    ok(r.status === 403 && /<a href="\/tg">Назад<\/a>/.test(r.text) && fs.readFileSync(path.join(dir, 'tg', 'in', 'control.json'), 'utf8') === ctlBefore, '5 a POST from another site: 403 with «Назад» to /tg, control.json untouched', r.status);
    const noAuth = [await RC.request(srv, { path: '/records' }), await RC.request(srv, { path: '/tg' }),
        await RC.request(srv, { method: 'POST', path: '/tg/code', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port } })];
    ok(noAuth.every((x) => x.status === 401) && fs.readFileSync(path.join(dir, 'tg', 'in', 'control.json'), 'utf8') === ctlBefore,
        '5 without the owner\'s password: /records, /tg and POST /tg/code are 401', noAuth.map((x) => x.status).join(' '));
    r = await formPost(srv, '/tg/nothing');
    ok(r.status === 405, '5 an unknown action under /tg/: not taken', r.status);
    await srv.close();
}
const SECRET_CODES = [];

/* ======================= 6. the queue and the answers ======================= */

let queueRestore = null;
async function checkQueue() {
    const dir = tmpDir();
    NOW = T0;
    let srv = await startRecv(dir);
    const out = path.join(dir, 'tg', 'out'), qd = path.join(dir, 'tg', 'queue');
    const rep = (trip, car) => readJ(path.join(dir, 'reports', car || CAR, trip + '.json'));
    const qfiles = () => fs.readdirSync(qd).sort();
    // the bridge off
    await upload(srv, tripSegs('20261216-1700-qa0001', 120, T0 - 30 * 60000, DRIVE));
    await srv.hook.sweep();
    ok(rep('20261216-1700-qa0001').queued === null && rep('20261216-1700-qa0001').tg_skip === 'bridge_off' && !qfiles().length, '6 the bridge off: nothing queued (bridge_off)');
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ on: true, bot: 'catrec_test_bot', at: NOW }));
    await upload(srv, tripSegs('20261216-1705-qb0002', 120, T0 - 25 * 60000, DRIVE));
    await srv.hook.sweep();
    ok(rep('20261216-1705-qb0002').tg_skip === 'no_chat' && !qfiles().length, '6 on, no chat bound: nothing (no_chat)');
    fs.writeFileSync(path.join(out, 'chat.json'), JSON.stringify({ chat_id: CHAT, bound_at: T0 - HOUR, bind_n: 1 }));
    // short
    await upload(srv, tripSegs('20261216-1710-qc0003', 30, T0 - 20 * 60000, Object.assign({}, DRIVE, { speed: () => 30 })));
    // old (ended 25 h ago), silent (ended 2 h ago), normal (5 min ago)
    await upload(srv, tripSegs('20261215-1700-qd0004', 120, T0 - 25 * HOUR, DRIVE));
    await upload(srv, tripSegs('20261216-1500-qe0005', 120, T0 - 2 * HOUR, DRIVE));
    await upload(srv, tripSegs('20261216-1720-qf0006', 180, T0 - 5 * 60000, Object.assign({}, DRIVE, { speed: (t) => (t < 20 ? 30 : t < 22 ? 30 - 15 * (t - 20) : t < 25 ? 0 : Math.min(130, A * (t - 25) - Bq * (t - 25) * (t - 25))) })));
    await srv.hook.sweep();
    await srv.hook.sweep();
    ok(rep('20261216-1710-qc0003').tg_skip === 'short', '6 30 s at 30 km/h (0.25 km): nothing (short)', JSON.stringify([rep('20261216-1710-qc0003').dist_km, rep('20261216-1710-qc0003').drive_ms]));
    ok(rep('20261215-1700-qd0004').tg_skip === 'old', '6 ended 25 h ago: nothing (old)');
    const qe = readJ(path.join(qd, 'trip-' + CAR + '-20261216-1500-qe0005.json'));
    const qf = readJ(path.join(qd, 'trip-' + CAR + '-20261216-1720-qf0006.json'));
    const qa = readJ(path.join(qd, 'trip-' + CAR + '-20261216-1700-qa0001.json'));
    ok(qe && qe.silent === true && qe.kind === 'trip' && qf && qf.silent === false && qfiles().length === 3, '6 ended 2 h ago: queued silent; 5 min ago: queued with sound', qfiles().join(','));
    ok(qa && rep('20261216-1700-qa0001').queued && rep('20261216-1700-qa0001').tg_skip === null && rep('20261216-1705-qb0002').tg_skip === 'no_chat',
        '6 a trip skipped while the bridge was off (bridge_off), younger than a day: queued once the bridge is on and a chat bound (review O-4); no_chat stays as it was', qfiles().join(','));
    const qrep = rep('20261216-1720-qf0006');
    ok(qrep.queued && qrep.queued.id === 'trip-' + CAR + '-20261216-1720-qf0006', '6 the report and index.json know it was queued');
    // the text
    const lines = qf ? qf.text.split('\n') : [];
    ok(/^Ср 16\.12 18:2\d · \d+,\d км · 0:03 · Ø \d+ км\/ч · макс \d+$/.test(lines[0]), '6 line 1: weekday, date, time (the car\'s tz +60), km, h:mm, average, max', lines[0]);
    ok(/^0–100 4,2 с \(рекорд\) · 80–120 1,9 с \(рекорд\)$/.test(lines[1]) && lines[2] === 'Масло 95° · антифриз 90° · КПП 80°' &&
        lines[lines.length - 1] === 'https://' + DOMAIN + '/t/' + CAR + '/20261216-1720-qf0006' && qf.text.length <= 1000 && !/\d\.\d{4,}/.test(qf.text),
    '6 the runs (records), the temperatures, the link; at most 1000 characters; no coordinate', qf && qf.text);
    // a late segment: computed again, no second file
    const n0 = qfiles().length;
    const extra = segsOf(sim(Object.assign({ durS: 60, off: T0 - MONO0 }, DRIVE)), { trip: '20261216-1500-qe0005', off: T0 - MONO0, seq0: 2 });
    await upload(srv, extra);
    NOW += 60000;
    await srv.hook.sweep();
    ok(rep('20261216-1500-qe0005').basis.segs === 3 && qfiles().length === n0, '6 a later segment: the report is computed again, no second message', qfiles().join(','));
    // the bridge's side lost (its files gone: the queue file and sent.json): another later segment still sends nothing
    fs.unlinkSync(path.join(qd, 'trip-' + CAR + '-20261216-1500-qe0005.json'));
    const extra2 = segsOf(sim(Object.assign({ durS: 60, off: T0 - MONO0 }, DRIVE)), { trip: '20261216-1500-qe0005', off: T0 - MONO0, seq0: 3 });
    await upload(srv, extra2);
    NOW += 60000;
    await srv.hook.sweep();
    ok(rep('20261216-1500-qe0005').basis.segs === 4 && qfiles().indexOf('trip-' + CAR + '-20261216-1500-qe0005.json') < 0,
        '6 ... and with the bridge\'s files gone (no queue file, no sent.json), one more segment: still no second message (index.json\'s mark)', qfiles().join(','));
    queueRestore = path.join(qd, 'trip-' + CAR + '-20261216-1500-qe0005.json');
    fs.writeFileSync(queueRestore, JSON.stringify({ id: 'trip-' + CAR + '-20261216-1500-qe0005', kind: 'trip', text: 'x', silent: true, created: NOW }));
    // a crash between the queue file and index.json: the module starts again without them; no second file
    await srv.close();
    const ixf = path.join(dir, 'reports', CAR, 'index.json');
    const ix = readJ(ixf);
    delete ix.trips['20261216-1720-qf0006'];
    delete ix.trips['20261216-1500-qe0005'];
    fs.writeFileSync(ixf, JSON.stringify(ix));
    fs.unlinkSync(path.join(dir, 'reports', CAR, '20261216-1720-qf0006.json'));
    // ... and for another trip the bridge had already sent it (sent.json) and deleted its file
    fs.unlinkSync(path.join(qd, 'trip-' + CAR + '-20261216-1500-qe0005.json'));
    fs.writeFileSync(path.join(out, 'sent.json'), JSON.stringify({ v: 1, sent: [{ id: 'trip-' + CAR + '-20261216-1500-qe0005', at: NOW, ok: true }] }));
    srv = await startRecv(dir);
    for (let i = 0; i < 4; i++) await srv.hook.sweep();
    ok(qfiles().join(',') === 'trip-' + CAR + '-20261216-1700-qa0001.json,trip-' + CAR + '-20261216-1720-qf0006.json' && rep('20261216-1720-qf0006').queued && rep('20261216-1500-qe0005').queued,
        '6 index.json lost after the queue file was written, or after the bridge sent it: found again, no second message (srv review D-6)', qfiles().join(','));
    // at most 50 files: the oldest go
    for (let i = 0; i < 55; i++) {
        const f = path.join(qd, 'trip-car-old-2026121' + String(i).padStart(2, '0') + '-x.json');
        fs.writeFileSync(f, JSON.stringify({ id: path.basename(f, '.json'), kind: 'trip', text: 'x', created: NOW }));
        fs.utimesSync(f, new Date(T0 - (100 - i) * 1000), new Date(T0 - (100 - i) * 1000));
    }
    await upload(srv, tripSegs('20261216-1725-qg0007', 120, T0 - 60000, DRIVE));
    NOW += 60000;
    await srv.hook.sweep();
    ok(qfiles().length === 50 && qfiles().indexOf('trip-' + CAR + '-20261216-1725-qg0007.json') >= 0 && qfiles().indexOf('trip-car-old-202612100-x.json') < 0,
        '6 at most 50 files in the queue: the oldest go, the new one is in', qfiles().length);
    // answers.json
    const ans = readJ(path.join(dir, 'tg', 'in', 'answers.json'));
    ok(ans && /^На 16\.12 \d\d:\d\d, конец поездки: пробег 12 345 км · запас 420 км · бак 38 л$/.test(ans.status) && ans.help === X.HELP && /^Ср 16\.12/.test(ans.last),
        '6 answers.json: /status (odometer, range, tank), /last (the latest trip\'s message), /help', JSON.stringify(ans));
    await srv.close();
    // a car with tyres: /status lists them; no trips at all: «Пока нет поездок»
    const tx = X.make({ tz: 'Europe/Belgrade' });
    ok(tx.status([{ car: CAR, state: { at: T0, tz_min: 60, odo_km: 12345, range_km: 420, fuel_l: 38, tyres: { fl: 2.4, fr: 2.4, rl: 2.3, rr: 2.4 } } }], false) ===
        'На 16.12 18:30, конец поездки: пробег 12 345 км · запас 420 км · бак 38 л · шины, бар: ПЛ 2,4 · ПП 2,4 · ЗЛ 2,3 · ЗП 2,4' && tx.status([], false) === 'Пока нет поездок',
    '6 /status with tyres; «Пока нет поездок»');
    // the message's variants: unknown time, partial, two cars, no domain, the car's own tz
    const r0 = { car: CAR, trip: 't1', time_known: false, start: null, dist_km: 3.2, duration_ms: 600000, avg_kmh: 30, max_kmh: 60, complete: 'partial', warnings: [], temps: {} };
    const m0 = X.make({ tz: 'UTC' }).message(r0, { multi: true });
    ok(m0 === CAR + ' · Поездка (время неизвестно) · 3,2 км · 0:10 · Ø 30 км/ч · макс 60\nЧасть сегментов не дошла', '6 the message: two cars (the id first), time unknown, partial, no link without RECV_DOMAIN', m0);
    const r1 = Object.assign({}, r0, { time_known: true, start: T0, tz_min: 120, complete: 'final' });
    ok(X.make({ tz: 'UTC' }).message(r1, {}).indexOf('Ср 16.12 19:30') === 0 && X.make({ tz: 'Europe/Belgrade' }).message(Object.assign({}, r1, { tz_min: 0 }), {}).indexOf('Ср 16.12 18:30') === 0,
        '6 the time: the car\'s tz_min of the trip (Greece +120), RECV_TZ when the car says 0');
}

/* ======================= 7. the bridge ======================= */

function fakeApi(token) {
    const s = { reqs: [], script: {}, updates: [], server: null, port: 0, held: 0 };
    s.server = http.createServer((req, res) => {
        const parts = [];
        req.on('data', (d) => parts.push(d));
        req.on('end', () => {
            let body = null;
            try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { body = null; }
            const m = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(req.url);
            const send = (st, j) => { const b = JSON.stringify(j); res.writeHead(st, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }); res.end(b); };
            if (!m || m[1] !== token) return send(404, { ok: false, error_code: 404, description: 'Not Found' });
            const method = m[2];
            s.reqs.push({ method, body, t: NOWB, ua: req.headers['user-agent'] });
            const sc = s.script[method] && s.script[method].shift();
            if (sc) return send(sc.status, sc.json || { ok: false, error_code: sc.status, description: 'scripted', parameters: sc.retry ? { retry_after: sc.retry } : undefined });
            if (method === 'getMe') return send(200, { ok: true, result: { id: 42, is_bot: true, first_name: 'Cat', username: 'catrec_test_bot' } });
            if (method === 'getUpdates') {
                const off = body && typeof body.offset === 'number' ? body.offset : 0;
                const list = s.updates.filter((u) => u.update_id >= off);
                if (list.length) return send(200, { ok: true, result: list });
                return setTimeout(() => send(200, { ok: true, result: [] }), 25);
            }
            if (method === 'sendMessage') return send(200, { ok: true, result: { message_id: s.reqs.length } });
            if (method === 'deleteWebhook') return send(200, { ok: true, result: true });
            return send(404, { ok: false, error_code: 404 });
        });
    });
    s.start = () => new Promise((r) => s.server.listen(0, '127.0.0.1', () => { s.port = s.server.address().port; r(); }));
    s.stop = () => new Promise((r) => { s.server.close(() => r()); if (s.server.closeAllConnections) s.server.closeAllConnections(); });
    s.sends = (chat) => s.reqs.filter((x) => x.method === 'sendMessage' && (chat === undefined || x.body.chat_id === chat));
    return s;
}

let NOWB = T0;
const SLEEPS = [];
function startBridge(tgDir, api, extra, token) {
    return TG.start({
        env: { TG_DATA: tgDir, RECV_TG_TOKEN: token === undefined ? TG_TOKEN : token },
        sink: (l) => TG_LOGS.push(l),
        over: Object.assign({ now: () => NOWB, sleep: (ms) => { SLEEPS.push(ms); return sleep(Math.min(200, Math.max(1, ms / 100))); }, api: 'http://127.0.0.1:' + api.port, pollTimeoutS: 1, queueEveryMs: 1000 }, extra || {})
    });
}
let upd = 1000;
function msgUpdate(chat, text) { return { update_id: upd++, message: { message_id: upd, date: 1, chat: { id: chat, type: 'private' }, text } }; }
function control(tgDir, c) { fs.mkdirSync(path.join(tgDir, 'in'), { recursive: true }); fs.writeFileSync(path.join(tgDir, 'in', 'control.json'), JSON.stringify(c)); }
function queueMsg(tgDir, id, text, extra) {
    fs.mkdirSync(path.join(tgDir, 'queue'), { recursive: true });
    fs.writeFileSync(path.join(tgDir, 'queue', id + '.json'), JSON.stringify(Object.assign({ id, kind: id.slice(0, 4), text, silent: false, created: NOWB }, extra || {})));
}

async function checkBridge() {
    NOWB = T0;
    const api = fakeApi(TG_TOKEN);
    await api.start();
    // no token: not one request
    let d = tmpDir();
    let b = startBridge(path.join(d, 'tg'), api, {}, '');
    await until(() => (readJ(path.join(d, 'tg', 'out', 'status.json')) || {}).why === 'no_token', 10000);
    await sleep(300);
    ok(readJ(path.join(d, 'tg', 'out', 'status.json')).on === false && api.reqs.length === 0, '7 no RECV_TG_TOKEN: status on false, no_token; not one request', api.reqs.length);
    await b.close();
    b = startBridge(path.join(d, 'tg'), api, {}, 'not-a-token');
    await until(() => (readJ(path.join(d, 'tg', 'out', 'status.json')) || {}).why === 'bad_token', 10000);
    await sleep(200);
    ok(api.reqs.length === 0, '7 a malformed token: bad_token, not one request');
    await b.close();
    // a token, Telegram out of reach (a boot without DNS yet, an outage): on from the start, 'connecting' (review O-4)
    const dead = http.createServer();
    await new Promise((r) => dead.listen(0, '127.0.0.1', r));
    const deadPort = dead.address().port;
    await new Promise((r) => dead.close(r));
    d = tmpDir();
    b = TG.start({ env: { TG_DATA: path.join(d, 'tg'), RECV_TG_TOKEN: TG_TOKEN }, sink: (l) => TG_LOGS.push(l),
        over: { now: () => NOWB, sleep: (ms) => sleep(Math.min(200, Math.max(1, ms / 100))), api: 'http://127.0.0.1:' + deadPort, pollTimeoutS: 1, queueEveryMs: 1000 } });
    await until(() => (readJ(path.join(d, 'tg', 'out', 'status.json')) || {}).why === 'connecting', 10000);
    await sleep(300);
    const sc = readJ(path.join(d, 'tg', 'out', 'status.json')) || {};
    ok(sc.on === true && sc.why === 'connecting' && sc.bot === null, '7 a token and Telegram out of reach: status on, why connecting (the receiver queues, the messages wait)', JSON.stringify(sc));
    await b.close();
    // getMe, the offset across a restart
    d = tmpDir();
    const tg = path.join(d, 'tg');
    fs.mkdirSync(path.join(tg, 'queue'), { recursive: true });
    control(tg, { bind: null, unbind_n: 0, test_n: 0 });
    b = startBridge(tg, api);
    await until(() => { const x = readJ(path.join(tg, 'out', 'status.json')) || {}; return x.on === true && x.why === null; }, 10000);
    const st = readJ(path.join(tg, 'out', 'status.json'));
    const r0 = api.reqs[0] || {};
    ok(st && st.on === true && st.bot === 'catrec_test_bot' && r0.method === 'getMe' && /^catrec-tg\/\d+\.\d+\.\d+$/.test(r0.ua),
        '7 getMe: on, the bot\'s name in status.json; User-Agent catrec-tg/<version>', JSON.stringify(st) + ' ' + r0.ua);
    await until(() => api.reqs.some((x) => x.method === 'getUpdates'), 10000);
    ok(api.reqs.some((x) => x.method === 'getUpdates' && x.body.timeout === 1 && JSON.stringify(x.body.allowed_updates) === '["message"]'), '7 getUpdates: long polling, messages only');
    api.updates.push(msgUpdate(OTHER, 'hello'), msgUpdate(OTHER, '/status'));
    await until(() => (readJ(path.join(tg, 'out', 'state.json')) || {}).offset === upd, 10000);
    await sleep(100);
    ok(api.sends().length === 0, '7 messages from a chat that is not bound (and no code): no answer at all', api.sends().length);
    await b.close();
    const offset = readJ(path.join(tg, 'out', 'state.json')).offset;
    api.reqs.length = 0;
    b = startBridge(tg, api);
    await until(() => api.reqs.some((x) => x.method === 'getUpdates'), 10000);
    ok(api.reqs.find((x) => x.method === 'getUpdates').body.offset === offset, '7 the offset survives a restart (state.json)', offset);
    // binding: the right code (typed as the page shows it, with a space)
    const code = '12345678';
    control(tg, { bind: { code_sha256: sha(code), exp: NOWB + 10 * HOUR, n: 1 }, unbind_n: 0, test_n: 0 });
    api.updates.push(msgUpdate(CHAT, '/start 1234 5678'));
    await until(() => (readJ(path.join(tg, 'out', 'chat.json')) || {}).chat_id === CHAT, 10000);
    await until(() => api.sends(CHAT).length === 1, 10000);
    ok(readJ(path.join(tg, 'out', 'chat.json')).chat_id === CHAT && api.sends(CHAT)[0].body.text === TG.TEXTS.bound && readJ(path.join(tg, 'out', 'status.json')).chat === true,
        '7 /start with the right code («1234 5678» as the page shows it): chat.json has the chat, «Готово…», status chat true');
    api.updates.push(msgUpdate(OTHER, '/start ' + code));
    await sleep(200);
    ok(readJ(path.join(tg, 'out', 'chat.json')).chat_id === CHAT && api.sends(OTHER).length === 0, '7 the same code again from another chat: used, nothing happens');
    // commands only from the bound chat
    control(tg, { bind: { code_sha256: sha(code), exp: NOWB + 10 * HOUR, n: 1 }, unbind_n: 0, test_n: 0 });
    fs.writeFileSync(path.join(tg, 'in', 'answers.json'), JSON.stringify({ status: 'STATUS-TEXT', last: 'LAST-TEXT', help: 'HELP-TEXT' }));
    api.updates.push(msgUpdate(CHAT, '/status'), msgUpdate(CHAT, '/last'), msgUpdate(CHAT, 'what?'), msgUpdate(OTHER, '/status'), msgUpdate(OTHER, '/last'));
    await until(() => api.sends(CHAT).length === 4, 10000);
    await sleep(100);
    ok(api.sends(CHAT).slice(1).map((x) => x.body.text).join(',') === 'STATUS-TEXT,LAST-TEXT,HELP-TEXT' && api.sends(OTHER).length === 0,
        '7 /status, /last, anything else (/help) answered from answers.json to the bound chat only', api.sends().map((x) => x.body.chat_id + ':' + x.body.text).join(' | '));
    ok(api.sends().every((x) => x.body.link_preview_options && x.body.link_preview_options.is_disabled === true && !x.body.parse_mode), '7 every message: link preview off, no parse_mode');
    // sending the queue
    queueMsg(tg, 'trip-car-a-20261216-1800-aaaa01', 'TRIP-ONE');
    queueMsg(tg, 'trip-car-a-20261216-1810-aaaa02', 'TRIP-TWO', { silent: true });
    await until(() => fs.readdirSync(path.join(tg, 'queue')).length === 0, 10000);
    const s1 = api.sends(CHAT).filter((x) => /^TRIP-/.test(x.body.text));
    const sent = readJ(path.join(tg, 'out', 'sent.json'));
    ok(s1.length === 2 && s1[0].body.text === 'TRIP-ONE' && s1[0].body.disable_notification === false && s1[1].body.disable_notification === true &&
        sent.sent.filter((x) => x.ok === true).length === 2 && readJ(path.join(tg, 'out', 'status.json')).sent_n === 2,
    '7 the queue in name order: sent, the files deleted, sent.json and sent_n; silent -> disable_notification', JSON.stringify(s1.map((x) => x.body)));
    // 429 with retry_after
    SLEEPS.length = 0;
    api.script.sendMessage = [{ status: 429, retry: 7 }];
    queueMsg(tg, 'trip-car-a-20261216-1820-aaaa03', 'TRIP-429');
    await until(() => api.sends(CHAT).filter((x) => x.body.text === 'TRIP-429').length === 2 && !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1820-aaaa03.json')), 10000);
    ok(SLEEPS.indexOf(7000) >= 0 && !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1820-aaaa03.json')), '7 429 retry_after 7: waits 7 s, then sent', SLEEPS.slice(0, 12).join(','));
    // 5xx: 5 s, 10 s, 20 s
    SLEEPS.length = 0;
    api.script.sendMessage = [{ status: 502 }, { status: 503 }, { status: 500 }];
    queueMsg(tg, 'trip-car-a-20261216-1830-aaaa04', 'TRIP-5XX');
    await until(() => !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1830-aaaa04.json')), 10000);
    const back = SLEEPS.filter((x) => x === 5000 || x === 10000 || x === 20000);
    ok(back.join(',') === '5000,10000,20000' && api.sends(CHAT).filter((x) => x.body.text === 'TRIP-5XX').length === 4, '7 server errors: the pause doubles 5, 10, 20 s; the file stays until sent', SLEEPS.join(','));
    // 400 and 403
    api.script.sendMessage = [{ status: 400 }];
    queueMsg(tg, 'trip-car-a-20261216-1840-aaaa05', 'TRIP-400');
    await until(() => !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1840-aaaa05.json')), 10000);
    let se = readJ(path.join(tg, 'out', 'sent.json')).sent;
    ok(se.some((x) => x.id === 'trip-car-a-20261216-1840-aaaa05' && x.ok === false && x.code === 400) && readJ(path.join(tg, 'out', 'status.json')).failed_n >= 1, '7 400: refused, the file deleted, sent.json ok false, failed_n');
    api.script.sendMessage = [{ status: 403 }];
    queueMsg(tg, 'trip-car-a-20261216-1850-aaaa06', 'TRIP-403');
    await until(() => !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1850-aaaa06.json')), 10000);
    ok(readJ(path.join(tg, 'out', 'status.json')).last_err === 'blocked', '7 403 (the bot blocked): last_err blocked, the file deleted');
    // an expired message
    const nSend = api.sends().length;
    queueMsg(tg, 'trip-car-a-20261215-1800-aaaa07', 'TRIP-OLD', { created: NOWB - 25 * HOUR });
    await until(() => !exists(path.join(tg, 'queue', 'trip-car-a-20261215-1800-aaaa07.json')), 10000);
    se = readJ(path.join(tg, 'out', 'sent.json')).sent;
    ok(api.sends().length === nSend && se.some((x) => x.id === 'trip-car-a-20261215-1800-aaaa07' && x.code === 'expired'), '7 a message over 24 h in the queue: refused (expired), not sent');
    // 409: deleteWebhook once, then 60 s
    SLEEPS.length = 0;
    api.script.getUpdates = [{ status: 409 }, { status: 409 }];
    await until(() => SLEEPS.filter((x) => x === 60000).length >= 2, 10000);
    ok(api.reqs.filter((x) => x.method === 'deleteWebhook').length === 1, '7 409 on getUpdates: deleteWebhook once, a 60 s pause each time', SLEEPS.join(','));
    // 401: an hour of silence, then getMe
    api.script.sendMessage = [{ status: 401 }];
    queueMsg(tg, 'trip-car-a-20261216-1900-aaaa08', 'TRIP-401');
    await until(() => (readJ(path.join(tg, 'out', 'status.json')) || {}).why === 'bad_token', 10000);
    const t401 = NOWB, n401 = api.reqs.length;
    await sleep(600);
    ok(api.reqs.length === n401 && readJ(path.join(tg, 'out', 'status.json')).on === false, '7 401: bad_token, on false, not one request while the hour runs', api.reqs.slice(n401).map((x) => x.method).join(','));
    NOWB = t401 + HOUR + 1000;
    await until(() => api.reqs.length > n401, 10000);
    await until(() => !exists(path.join(tg, 'queue', 'trip-car-a-20261216-1900-aaaa08.json')), 10000);
    ok(api.reqs[n401] && api.reqs[n401].method === 'getMe' && readJ(path.join(tg, 'out', 'status.json')).on === true, '7 ... an hour later: getMe first, on again, the message sent',
        api.reqs.slice(n401, n401 + 3).map((x) => x.method).join(','));
    // binding: 5 wrong tries burn the code; an expired code
    control(tg, { bind: { code_sha256: sha('87654321'), exp: NOWB + 10 * HOUR, n: 2 }, unbind_n: 0, test_n: 0 });
    for (let i = 0; i < 5; i++) api.updates.push(msgUpdate(OTHER, '/start 1111111' + i));
    await until(() => readJ(path.join(tg, 'out', 'status.json')).burned_n === 2, 10000);
    api.updates.push(msgUpdate(OTHER, '/start 87654321'));
    await sleep(300);
    ok(readJ(path.join(tg, 'out', 'status.json')).burned_n === 2 && readJ(path.join(tg, 'out', 'chat.json')).chat_id === CHAT && api.sends(OTHER).length === 5,
        '7 5 wrong codes: the code burns (burned_n); the right code after that binds nothing; 5 short answers, then silence', api.sends(OTHER).length);
    control(tg, { bind: { code_sha256: sha('24682468'), exp: NOWB - 1000, n: 3 }, unbind_n: 0, test_n: 0 });
    api.updates.push(msgUpdate(OTHER, '/start 24682468'));
    await sleep(300);
    ok(readJ(path.join(tg, 'out', 'chat.json')).chat_id === CHAT, '7 an expired code: binds nothing');
    // unbinding: the chat goes, the queue waits
    control(tg, { bind: { code_sha256: sha('24682468'), exp: NOWB - 1000, n: 3 }, unbind_n: 1, test_n: 0 });
    await until(() => readJ(path.join(tg, 'out', 'chat.json')).chat_id === null, 10000);
    const nS = api.sends().length;
    queueMsg(tg, 'test-9', 'TEST-AFTER-UNBIND');
    await sleep(300);
    ok(readJ(path.join(tg, 'out', 'chat.json')).chat_id === null && api.sends().length === nS && exists(path.join(tg, 'queue', 'test-9.json')) && readJ(path.join(tg, 'out', 'status.json')).chat === false,
        '7 «Отвязать» (unbind_n): chat.json null, nothing sent, the queue waits');
    await b.close();
    // end to end, as the owner does it: «Получить код» on /tg, /start <код> in Telegram, then a trip's message
    const rd = tmpDir();
    NOW = T0; NOWB = T0;
    const srv = await startRecv(rd);
    api.reqs.length = 0;
    api.updates.length = 0;
    b = startBridge(path.join(rd, 'tg'), api);
    await until(() => (readJ(path.join(rd, 'tg', 'out', 'status.json')) || {}).on === true, 10000);
    await formPost(srv, '/tg/code');
    let pg = await get(srv, '/tg');
    const mm = /<span class="code">(\d{4}) (\d{4})<\/span>/.exec(pg.text);
    const pcode = mm ? mm[1] + mm[2] : 'none';
    SECRET_CODES.push(pcode);
    api.updates.push(msgUpdate(CHAT, '/start ' + pcode));
    await until(() => (readJ(path.join(rd, 'tg', 'out', 'chat.json')) || {}).chat_id === CHAT && api.sends(CHAT).length === 1, 10000);
    pg = await get(srv, '/tg');
    ok(/Отчёты приходят в чат ••••0123 с 16\.12\.2026\./.test(pg.text) && pg.text.indexOf(pcode) < 0 && api.sends(CHAT).length === 1,
        '7 end to end: the code from /tg sent to the bot binds the chat; /tg says so and no longer shows the code', pg.text.slice(pg.text.indexOf('<main>'), pg.text.indexOf('<main>') + 400));
    const trip = '20261216-1810-ee0001';
    await upload(srv, tripSegs(trip, 120, T0 - 5 * 60000, DRIVE));
    await srv.hook.sweep();
    await until(() => api.sends(CHAT).length === 2, 10000);
    await until(() => !fs.readdirSync(path.join(rd, 'tg', 'queue')).length, 10000);
    const page = await get(srv, '/t/' + CAR + '/' + trip);
    ok(api.sends(CHAT).length === 2 && /^Ср 16\.12 18:2\d · /.test(api.sends(CHAT)[1].body.text) && /Сообщение в Telegram: отправлено 18:30\./.test(page.text),
        '7 ... then a trip: the receiver queues its message, the bridge sends it, the trip page says «отправлено»', api.sends(CHAT).map((x) => x.body.text).join(' / '));
    await b.close();
    await srv.close();
    await api.stop();
}

/* ======================= 8. canaries ======================= */

function walk(d, out) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return out; }
    list.forEach((x) => { const f = path.join(d, x.name); if (x.isDirectory()) walk(f, out); else if (x.isFile()) out.push(f); });
    return out;
}
async function checkCanaries() {
    const all = LOGS.concat(TG_LOGS).join('');
    const secret = TG_TOKEN.split(':')[1];
    ok(all.length > 0 && all.indexOf(secret) < 0 && all.indexOf('tokenCanary') < 0, '8 the token is in no log line of the receiver or the bridge', LOGS.length + ' + ' + TG_LOGS.length + ' lines');
    ok(all.indexOf(String(CHAT)) < 0 && all.indexOf(String(OTHER)) < 0, '8 no chat id in a log line');
    ok(SECRET_CODES.length && SECRET_CODES.every((c) => all.indexOf(c) < 0) && all.indexOf('12345678') < 0 && all.indexOf('87654321') < 0, '8 no binding code in a log line');
    ok(!/STATUS-TEXT|TRIP-ONE|Проверка: бот работает/.test(all), '8 no message text in a log line');
    const files = [];
    TMP.forEach((d) => walk(d, files));
    const hit = files.filter((f) => { try { return fs.readFileSync(f).indexOf(secret) >= 0; } catch (e) { return false; } });
    ok(files.length > 10 && !hit.length, '8 the token is in no file under data/ (' + files.length + ' files)', hit.join(' '));
    // the pages of a receiver whose bridge has the token: none of it
    const d = tmpDir();
    const srv = await startRecv(d, { RECV_TG_TOKEN: TG_TOKEN });
    const pages = [await get(srv, '/tg'), await get(srv, '/records'), await get(srv, '/')];
    ok(pages.every((p) => p.status === 200 && p.text.indexOf(secret) < 0), '8 RECV_TG_TOKEN in the receiver\'s environment: not on any page (the receiver never reads it)');
    await srv.close();
    const src = ['report_web.js', 'report_pages.js', 'report_store.js', 'report_text.js', 'report_calc.js', 'report_io.js'].map((f) => fs.readFileSync(path.join(ROOT, 'server', 'lib', f), 'utf8')).join('');
    ok(!/env\.RECV_TG_TOKEN|env\[['"]RECV_TG_TOKEN/.test(src), '8 the receiver\'s module never reads RECV_TG_TOKEN from the environment');
}

/* ======================= 9. memory ======================= */

const HEAP_MB = 40;
async function checkMemory() {
    const dir = tmpDir();
    NOW = T0;
    const srv = await startRecv(dir);
    const t0 = Date.now();
    const segs = tripSegs('20261216-1400-mem001', 3 * 3600, T0 - 2 * 60000, Object.assign({}, DRIVE, {
        speed: (t) => { const k = t % 300; return k < 5 ? 0 : k < 25 ? Math.min(130, A * (k - 5) - Bq * (k - 5) * (k - 5)) : 60 + 30 * Math.sin(t / 40); },
        vals: Object.assign({}, DRIVE.vals, { g_long: (t) => 0.2 * Math.sin(t), g_lat: (t) => 0.3 * Math.cos(t / 3), boost_fes_kpa: (t) => 100 + 50 * Math.sin(t / 5), intake_temp_c: () => 30 }),
        tyres: () => ({ fl: 2.5, fr: 2.5, rl: 2.6, rr: 2.6 })
    }));
    const st = await upload(srv, segs);
    info('9 a 3 h trip (' + segs.length + ' segments x 600 rows) made and uploaded in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    ok(st.every((x) => x === 201) && segs.length === 180, '9 the 3 h trip stored', st.filter((x) => x !== 201).length);
    await srv.close();
    const c = childProcess.spawnSync(process.execPath, ['--max-old-space-size=' + HEAP_MB, '--expose-gc', __filename, '--heap-child', dir], { encoding: 'utf8', timeout: 120000 });
    let o = null;
    try { o = JSON.parse(String(c.stdout).trim().split('\n').pop()); } catch (e) { o = null; }
    ok(c.status === 0 && o && o.done === 1 && o.runs >= 30, '9 the report of a 3 h trip under a ' + HEAP_MB + ' MB heap (one segment at a time)', 'exit ' + c.status + ' ' + String(c.stderr).slice(-300) + ' ' + String(c.stdout).slice(-300));
    if (o) info('9 heap: idle ' + (o.base / 1048576).toFixed(1) + ' MB, peak ' + (o.peak / 1048576).toFixed(1) + ' MB (garbage included); the report took ' + o.ms + ' ms, ' + o.runs + ' runs');
}

async function heapChild(dir) {
    let hook = null;
    const srv = await R.start({ env: RC.envFor(dir, { RECV_TOKENS: CAR + ':' + TOK }), sink: () => {}, over: { now: () => T0 + HOUR, reportFirstMs: 10 * HOUR, reportHook: (h) => { hook = h; } } });
    if (global.gc) global.gc();
    const base = process.memoryUsage().heapUsed;
    let peak = base;
    const timer = setInterval(() => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h; }, 2);
    const t0 = Date.now();
    const r = await hook.sweep();
    const ms = Date.now() - t0;
    clearInterval(timer);
    const rep = readJ(path.join(dir, 'reports', CAR, '20261216-1400-mem001.json'));
    await srv.close();
    process.stdout.write(JSON.stringify({ base, peak, ms, done: r.done, runs: rep ? rep.runs_n : -1 }) + '\n');
}

/* ======================= 10. one writer ======================= */

async function checkOneWriter() {
    // the bridge with tg/in read-only (it only reads there); the queue stays writable (it deletes what it sent)
    NOWB = T0;
    const api = fakeApi(TG_TOKEN);
    await api.start();
    const d = tmpDir();
    const tg = path.join(d, 'tg');
    control(tg, { bind: { code_sha256: sha('13572468'), exp: NOWB + HOUR, n: 1 }, unbind_n: 0, test_n: 0 });
    fs.writeFileSync(path.join(tg, 'in', 'answers.json'), JSON.stringify({ status: 'S', last: 'L', help: 'H' }));
    queueMsg(tg, 'test-1', 'ONE-WRITER');
    fs.chmodSync(path.join(tg, 'in'), 0o500);
    const n0 = TG_LOGS.length;
    const b = startBridge(tg, api);
    api.updates.push(msgUpdate(CHAT, '/start 13572468'), msgUpdate(CHAT, '/status'));
    await until(() => api.sends(CHAT).length >= 3 && !exists(path.join(tg, 'queue', 'test-1.json')), 10000);
    await b.close();
    fs.chmodSync(path.join(tg, 'in'), 0o700);
    const bad = TG_LOGS.slice(n0).filter((l) => /"lvl":"(warn|error)"/.test(l));
    ok(api.sends(CHAT).length === 3 && !bad.length, '10 the bridge with tg/in 0500: binds, answers, sends; no write error', bad.join(' ').slice(0, 300) + ' sends ' + api.sends(CHAT).length);
    await api.stop();
    // the receiver with tg/out read-only: sweep, queue, pages, actions
    const rd = tmpDir();
    NOW = T0;
    const srv = await startRecv(rd);
    fs.writeFileSync(path.join(rd, 'tg', 'out', 'status.json'), JSON.stringify({ on: true, at: NOW }));
    fs.writeFileSync(path.join(rd, 'tg', 'out', 'chat.json'), JSON.stringify({ chat_id: CHAT, bound_at: T0, bind_n: 1 }));
    fs.chmodSync(path.join(rd, 'tg', 'out'), 0o500);
    const m0 = LOGS.length;
    await upload(srv, tripSegs('20261216-1815-ow0001', 120, T0 - 60000, DRIVE));
    await srv.hook.sweep();
    const pages = [await get(srv, '/tg'), await get(srv, '/records'), await get(srv, '/t/' + CAR + '/20261216-1815-ow0001')];
    const acts = [await formPost(srv, '/tg/code'), await formPost(srv, '/tg/test')];
    fs.chmodSync(path.join(rd, 'tg', 'out'), 0o700);
    const badR = LOGS.slice(m0).filter((l) => /"lvl":"(warn|error)"/.test(l));
    ok(pages.every((p) => p.status === 200) && acts.every((a) => a.status === 303 && /m=(code|test)$/.test(a.headers.location)) && !badR.length &&
        fs.readdirSync(path.join(rd, 'tg', 'queue')).length === 2, '10 the receiver with tg/out 0500: report, queue, pages and actions work; no write error', badR.join(' ').slice(0, 300) + acts.map((a) => a.headers.location).join(','));
    await srv.close();
}

/* ======================= 11. files from the bridge's side ======================= */

async function checkFiles() {
    const dir = tmpDir();
    NOW = T0;
    const srv = await startRecv(dir);
    const tg = path.join(dir, 'tg');
    const car = path.join(dir, 'cars', CAR);
    fs.mkdirSync(car, { recursive: true });
    fs.writeFileSync(path.join(car, 'canary.txt'), 'a trip');
    // the queue folder swapped for a link to a trip folder: nothing lands there
    fs.writeFileSync(path.join(tg, 'out', 'status.json'), JSON.stringify({ on: true, at: NOW }));
    fs.writeFileSync(path.join(tg, 'out', 'chat.json'), JSON.stringify({ chat_id: CHAT }));
    fs.rmSync(path.join(tg, 'queue'), { recursive: true });
    fs.symlinkSync(path.relative(tg, car), path.join(tg, 'queue'));
    const before = fs.readdirSync(car).sort().join(',');
    await upload(srv, tripSegs('20261216-1820-fs0001', 120, T0 - 60000, DRIVE));
    await srv.hook.sweep();
    const r = await formPost(srv, '/tg/test');
    ok(fs.readdirSync(car).sort().join(',').replace(/,?trips/, '') === before.replace(/,?trips/, '') && r.status === 303 && /m=(nodir|error)/.test(r.headers.location),
        '11 tg/queue made a link to a trip folder: no message lands there; the action says so', fs.readdirSync(car).join(',') + ' ' + r.headers.location);
    fs.unlinkSync(path.join(tg, 'queue'));
    fs.mkdirSync(path.join(tg, 'queue'));
    // tg/in a link: control.json is not written through it
    fs.rmSync(path.join(tg, 'in'), { recursive: true });
    fs.symlinkSync(path.relative(tg, car), path.join(tg, 'in'));
    const r2 = await formPost(srv, '/tg/code');
    ok(!exists(path.join(car, 'control.json')) && /m=(nodir|error)/.test(r2.headers.location), '11 tg/in made a link: control.json is not written through it', r2.headers.location);
    fs.unlinkSync(path.join(tg, 'in'));
    fs.mkdirSync(path.join(tg, 'in'));
    // reads: a link to keys.json, /dev/zero, a FIFO, a huge sparse file, broken JSON
    fs.writeFileSync(path.join(dir, 'secret.json'), JSON.stringify({ on: true, bot: 'leaked_secret', at: NOW }));
    fs.unlinkSync(path.join(tg, 'out', 'status.json'));
    fs.symlinkSync(path.join(dir, 'secret.json'), path.join(tg, 'out', 'status.json'));
    let p = await get(srv, '/tg');
    ok(p.status === 200 && p.text.indexOf('leaked_secret') < 0 && /Telegram выключен/.test(p.text), '11 tg/out/status.json a link to another file: not followed');
    fs.unlinkSync(path.join(tg, 'out', 'status.json'));
    fs.symlinkSync('/dev/zero', path.join(tg, 'out', 'status.json'));
    const t1 = Date.now();
    p = await get(srv, '/tg');
    ok(p.status === 200 && Date.now() - t1 < 2000, '11 ... a link to /dev/zero: refused at once');
    fs.unlinkSync(path.join(tg, 'out', 'status.json'));
    let fifo = false;
    try { childProcess.execFileSync('mkfifo', [path.join(tg, 'out', 'status.json')], { stdio: 'ignore' }); fifo = true; } catch (e) { info('11 no mkfifo: the FIFO check is skipped'); }
    if (fifo) {
        const t2 = Date.now();
        p = await Promise.race([get(srv, '/tg'), sleep(3000).then(() => ({ status: 'hung' }))]);
        ok(p.status === 200 && Date.now() - t2 < 2000, '11 ... a FIFO: answered at once (it would hold a thread)', p.status);
        fs.unlinkSync(path.join(tg, 'out', 'status.json'));
    }
    fs.writeFileSync(path.join(tg, 'out', 'sent.json'), '');
    fs.truncateSync(path.join(tg, 'out', 'sent.json'), 200 * 1024 * 1024);
    const r0 = process.memoryUsage().rss;
    const big = await IO.readJsonEx(path.join(tg, 'out', 'sent.json'));
    ok(big.value === null && big.why === 'too_big' && process.memoryUsage().rss - r0 < 50 * 1048576, '11 a 200 MB sent.json: refused unread (1 MiB cap)', big.why);
    fs.writeFileSync(path.join(tg, 'out', 'sent.json'), '{"sent":[');
    ok((await IO.readJsonEx(path.join(tg, 'out', 'sent.json'))).why === 'broken', '11 broken JSON: null');
    // writeJson itself refuses a target folder that is a link (the second line after RepStore.ensure)
    fs.symlinkSync(path.relative(tg, car), path.join(tg, 'queue-l'));
    let we = null;
    try { await IO.writeJson(path.join(tg, 'queue-l', 'test-5.json'), { id: 'test-5' }, path.join(dir, 'reports', 'tmp')); } catch (e) { we = e; }
    ok(we && we.code === 'unsafe_dir' && !exists(path.join(car, 'test-5.json')), '11 writeJson into a folder that is a link: refused (unsafe_dir), nothing lands in the trip folder', we && we.code);
    we = null;
    try { await IO.writeJson(path.join(tg, 'in', 'x.json'), {}, path.join(tg, 'queue-l')); } catch (e) { we = e; }
    ok(we && we.code === 'unsafe_dir' && !exists(path.join(tg, 'in', 'x.json')), '11 ... and through a tmp folder that is a link', we && we.code);
    // the tmp folder: only our tmp files go at start, never a folder or a link's target
    const t = path.join(dir, 'reports', 'tmp');
    fs.writeFileSync(path.join(t, '123.4.abcdef01.tmp'), 'half');
    fs.writeFileSync(path.join(t, 'notes.txt'), 'not ours');
    fs.symlinkSync(path.join(car, 'canary.txt'), path.join(t, '5.6.0123abcd.tmp'));
    const n = await IO.clearTmp(t);
    ok(n === 1 && exists(path.join(t, 'notes.txt')) && exists(path.join(car, 'canary.txt')), '11 clearTmp: only our plain tmp files go', n);
    await srv.close();
}

/* ======================= 12. log fields ======================= */

async function checkLogFields() {
    const api = fakeApi(TG_TOKEN);
    await api.start();
    const d = tmpDir();
    const n0 = NET_BAD.length;
    const b = startBridge(path.join(d, 'tg'), api);
    const got = await until(() => api.reqs.some((x) => x.method === 'getMe'), 10000);
    await b.close();
    await api.stop();
    ok(got && NET_BAD.length === n0, '12 a bridge given the test Bot API (127.0.0.1) asks only it', NET_BAD.slice(n0, n0 + 3).join(', '));
    ok(Array.isArray(W.REFUSED) && W.REFUSED.length === 0 && Array.isArray(TG.REFUSED) && TG.REFUSED.length === 0, '12 Log.allow refuses none of the modules\' field names', JSON.stringify([W.REFUSED, TG.REFUSED]));
    ok(W.LOG_FIELDS.concat(TG.LOG_FIELDS).every((f) => !Log.NEVER.has(f)), '12 none of them is a name that could carry a key, a code, a chat or a position');
    ok(!/https?:\/\/[^\s"]*\/bot/.test(LOGS.concat(TG_LOGS).join('')), '12 no Bot API address in any log line');
    ok(NET_BAD.length === 0, '12 the network fuse: no request to any host but 127.0.0.1, no DNS lookup', NET_BAD.slice(0, 5).join(', '));
}

async function main() {
    if (process.argv[2] === '--heap-child') return heapChild(process.argv[3]);
    const t0 = Date.now();
    const watchdog = setTimeout(() => { console.log('FAIL report_check did not finish in 170 s'); process.exit(1); }, 170000);
    watchdog.unref();
    try {
        if (want(1)) checkRuns();
        if (want(2)) await checkReports();
        if (want(3)) await checkWarnings();
        if (want(4)) await checkTyres();
        if (want(5)) await checkPages();
        if (want(6)) await checkQueue();
        if (want(7)) await checkBridge();
        if (want(8)) await checkCanaries();
        if (want(9)) await checkMemory();
        if (want(10)) await checkOneWriter();
        if (want(11)) await checkFiles();
        if (want(12)) await checkLogFields();
    } finally {
        rmAll();
    }
    console.log((failed ? 'FAIL' : 'ok') + ' report_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

main();
