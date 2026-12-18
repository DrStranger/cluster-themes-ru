'use strict';
/**
 * seed.cjs - a local receiver with made-up trips, for working on the web page and taking its screenshots. Nothing of it
 * runs on the server. The trips are synthetic: a car "car-demo", positions around 10N 10E (open land, not a real route),
 * a city drive, a motorway run, a track day with launches, a short hop, one still on the way and one with a gap.
 *
 *   node server/web/dev/seed.cjs [--data DIR] [--port 8091] [--fresh]
 *
 * It fills DIR (default server/data-dev, ignored by git) once, then keeps serving it on 127.0.0.1:PORT with the owner's
 * login dev / dev-password-12 and a pairing request waiting on /cars. --fresh empties DIR first.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const F = require('../../../shared/rec_format');
const R = require('../../receiver');

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const DATA = path.resolve(arg('--data', path.join(__dirname, '..', '..', 'data-dev')));
const PORT = Number(arg('--port', '8091'));
const CAR = 'car-demo';
const TOKEN = 'dev-' + 'x'.repeat(40);
const USER = 'dev', PASS = 'dev-password-12';
const LAT0 = 10.0, LON0 = 10.0;
const NC = F.KEYS.length;
const IDX = {};
F.KEYS.forEach((k, i) => { IDX[k] = i; });
const FAST = new Set(F.COLUMNS.filter((c) => c.group === 'fast' || c.group === 'state').map((c) => c.key));

/* ---------------- the drives ---------------- */

const DAY = 86400000;
const now = Date.now();
const at = (daysAgo, h, mi) => {
    const d = new Date(now - daysAgo * DAY);
    d.setHours(h, mi, 0, 0);
    return d.getTime();
};

/** Speed in km/h at t seconds: a list of [untilS, fn(tInStep)] steps. */
function steps(list) {
    return (t) => {
        let t0 = 0;
        for (const s of list) {
            if (t < s[0]) return Math.max(0, s[1](t - t0, t));
            t0 = s[0];
        }
        return 0;
    };
}
const launch = (cap) => (t) => Math.min(cap, 26 * t - 0.6 * t * t);
const cruise = (v, a, p) => (t) => v + a * Math.sin(t / p);
const brake = (v0, dec) => (t) => v0 - dec * t;

// curvature along the road (1/m) by distance s (m); a lap of the track closes its heading every 3 km
const LAP = 3000;
const circuit = (s) => (2 * Math.PI / LAP) * (1 + 1.7 * Math.sin(2 * Math.PI * s / 1000) + 0.6 * Math.sin(2 * Math.PI * s / 600));
const meander = (a, b) => (s) => a * Math.sin(s / 160) + b * Math.sin(s / 41);
/** On the track: as fast as the next 150 m of curvature lets (0.9 g sideways), 175 at most. */
const lapSpeed = (s) => {
    let k = 0;
    for (let x = 0; x <= 150; x += 25) k = Math.max(k, Math.abs(circuit(s + x)));
    return Math.min(175, Math.sqrt(8.8 / Math.max(k, 1e-4)) * 3.6);
};

const DRIVES = [
    { id: 'city', start: at(0, 8, 32), durS: 22 * 60, curv: meander(0.004, 0.003), oil0: 40, speed: steps([
        [8, () => 0], [30, (t) => Math.min(50, t * 3.2)], [420, (t) => cruise(42, 12, 25)(t)], [460, (t) => brake(40, 1)(t)],
        [500, () => 0], [900, (t) => Math.min(55, t * 2) - 8 * Math.max(0, Math.sin(t / 40))], [1320, (t) => cruise(38, 14, 30)(t)]]) },
    { id: 'motorway', start: at(1, 17, 5), durS: 48 * 60, curv: meander(0.0004, 0.0001), oil0: 70, speed: steps([
        [5, () => 0], [40, (t) => Math.min(90, t * 3)], [2200, (t) => cruise(128, 9, 70)(t)], [2400, (t) => cruise(105, 5, 30)(t)],
        [2880, (t) => cruise(70, 20, 40)(t)]]) },
    { id: 'track', start: at(2, 11, 40), durS: 30 * 60, oil0: 85, launches: true, lapFrom: 150, curv: (s, t) => (t < 150 ? 0 : circuit(s)),
        speed: (t, s) => steps([[10, () => 0], [24, launch(140)], [40, (x) => brake(140, 8)(x)], [70, () => 0], [84, launch(150)],
            [100, (x) => brake(150, 9)(x)], [130, () => 0], [146, launch(160)], [150, () => 120], [1720, () => lapSpeed(s)], [1800, (x) => brake(80, 1)(x)]])(t) },
    { id: 'hop', start: at(3, 19, 12), durS: 6 * 60, curv: meander(0.006, 0.002), oil0: 30, speed: steps([[10, () => 0], [360, (t) => cruise(35, 10, 20)(t)]]) },
    { id: 'gap', start: at(5, 9, 0), durS: 15 * 60, curv: meander(0.002, 0.001), oil0: 55, drop: [7], speed: steps([[6, () => 0], [900, (t) => cruise(75, 25, 50)(t)]]) },
    { id: 'now', start: now - 9 * 60000, durS: 8 * 60, curv: meander(0.003, 0.001), oil0: 60, open: true, speed: steps([[4, () => 0], [480, (t) => cruise(60, 15, 30)(t)]]) }
];

function tripId(d, i) {
    const x = new Date(d.start);
    const p = (n, w) => String(n).padStart(w || 2, '0');
    return x.getFullYear() + p(x.getMonth() + 1) + p(x.getDate()) + '-' + p(x.getHours()) + p(x.getMinutes()) + p(x.getSeconds()) + '-' + d.id + i;
}

function gearOf(v) { return v < 1 ? 1 : v < 22 ? 1 : v < 42 ? 2 : v < 65 ? 3 : v < 90 ? 4 : v < 115 ? 5 : v < 140 ? 6 : 7; }
const RATIO = [0, 120, 75, 52, 40, 32, 27, 23];

/** The rows of one drive at 10 Hz: [{ u, m, fresh, cells }]. */
function rows(d) {
    const out = [];
    const mono0 = 3600000 + Math.round(d.start % 1000000);
    const off = d.start - mono0;
    const n = d.durS * 10;
    const held = {};
    let lat = LAT0 + (d.start % 7) * 0.01, lon = LON0 + (d.start % 5) * 0.01, hdg = (d.start % 360) * Math.PI / 180;
    let vPrev = 0, odo = 24310 + (d.start % 900), dist = 0, lapDist = 0;
    const r = crypto.createHash('sha256').update(d.id).digest();
    let ri = 0;
    const rnd = () => { ri = (ri + 1) % r.length; return r[ri] / 255 - 0.5; };
    for (let i = 0; i < n; i++) {
        const t = i / 10;
        // the car's own inertia: at most 0.8 g up (less at speed) and 1 g down, whatever the drive's steps say
        const up = 2.8 * Math.min(1, 70 / Math.max(vPrev, 70));
        const v = Math.max(0, Math.min(vPrev + up, Math.max(vPrev - 3.5, d.speed(t, lapDist))));
        const a = (v - vPrev) / 3.6 * 10;               // m/s2
        vPrev = v;
        const gear = gearOf(v);
        const rpm = v < 1 ? 800 : Math.min(6900, 900 + v * RATIO[gear]);
        const thr = Math.max(0, Math.min(1, a / 6 + v / 250));
        const step = v / 3.6 / 10;
        dist += step;
        if (!d.lapFrom || t >= d.lapFrom) lapDist += step;
        const k = d.curv(d.lapFrom ? lapDist : dist, t);
        hdg += k * step;
        lat += Math.cos(hdg) * step / 111320;
        lon += Math.sin(hdg) * step / (111320 * Math.cos(lat * Math.PI / 180));
        odo += step / 1000;
        const vals = {
            speed_kmh: v, rpm, gear: v < 0.5 && t < 3 ? 1 : gear, lever: 'D', program: d.launches ? 'S' : 'D',
            drive_mode: d.launches ? 'SPORT' : d.id === 'motorway' ? 'COMFORT' : 'COMFORT', vstate: 8,
            g_long: a / 9.81 + rnd() * 0.02, g_lat: Math.max(-1.2, Math.min(1.2, k * (v / 3.6) * (v / 3.6) / 9.81 + rnd() * 0.02)),
            boost_fes_kpa: 100 + 150 * thr, torque_nm: 450 * thr, power_pct: 100 * thr, torque_pct: 100 * thr,
            coolant_temp_c: Math.min(92, d.oil0 + 20 + t / 20), oil_temp_c: Math.min(d.launches ? 118 : 104, d.oil0 + t / 25),
            gearbox_oil_temp_c: Math.min(95, d.oil0 - 5 + t / 35), ambient_temp_c: 6.5 + Math.sin(t / 600),
            fuel_l: Math.round(40 - t / 120), range_km: Math.round(520 - t / 12), odo_km: Math.floor(odo)
        };
        if (i % 20 === 0) Object.assign(vals, { boost_dme_kpa: 98 + 150 * thr, boost_target_kpa: 100 + 160 * thr, oil_press_bar: 1.5 + rpm / 2500, intake_temp_c: 22 + 8 * thr, charge_air_temp_c: 30 + 20 * thr, battery_v: 14.2, rev_limit_rpm: 6900 });
        if (i % 10 === 0) Object.assign(vals, { lat, lon, alt_m: 120 + 10 * Math.sin(t / 200), heading_deg: ((hdg * 180 / Math.PI) % 360 + 360) % 360, gps_fix: 3, gnss_lat: lat + 0.00001, gnss_lon: lon });
        if (i % 100 === 0) Object.assign(vals, { tyre_press_fl_bar: 2.45 + t / 9000, tyre_press_fr_bar: 2.47 + t / 9000, tyre_press_rl_bar: 2.38 + t / 9000, tyre_press_rr_bar: 2.40 + t / 9000, tyre_temp_fl_c: 18 + t / 60, tyre_temp_fr_c: 18 + t / 58, tyre_temp_rl_c: 17 + t / 62, tyre_temp_rr_c: 17 + t / 61 });
        const flags = new Array(NC).fill(false);
        Object.keys(vals).forEach((k) => {
            if (IDX[k] === undefined) return;
            const c = F.cell(k, vals[k]);
            if (FAST.has(k) || held[k] !== c || /^(lat|lon|gnss_|alt_m|heading|gps_fix|boost_dme|boost_target|oil_press|intake|charge_air|battery|rev_limit)/.test(k)) {
                held[k] = c;
                flags[IDX[k]] = true;
            }
        });
        const m = mono0 + i * 100;
        out.push({ u: m + off, m, fresh: F.freshHex(flags, NC), cells: F.KEYS.map((k) => (held[k] === undefined ? '' : held[k])) });
    }
    return { rows: out, off };
}

function segments(d, trip) {
    const { rows: all, off } = rows(d);
    const per = 600;
    const out = [];
    const total = Math.ceil(all.length / per);
    for (let seq = 0; seq < total; seq++) {
        const part = all.slice(seq * per, (seq + 1) * per);
        const last = seq === total - 1;
        const final = last && !d.open;
        const meta = {
            v: 1, car: CAR, trip, seq, n: seq + 1, final, why: final ? 'end' : 'time', app: '0.34.0', node: 'v8.16.2',
            boot: '3f1c2b9a-0000-4000-8000-0000000000' + String(DRIVES.indexOf(d)).padStart(2, '0'), clock: 'ok', off_ms: off,
            tz_min: -new Date(d.start).getTimezoneOffset(), mono0: part[0].m, mono1: part[part.length - 1].m, rows: part.length, cols: NC + 3, upd: {}, lost: 0
        };
        const lines = part.map((x) => F.rowLine(x.u, x.m, x.fresh, x.cells));
        const gz = zlib.gzipSync(Buffer.from(F.segmentText(meta, F.KEYS, lines)), { level: 6 });
        out.push({ meta, gz, sha: crypto.createHash('sha256').update(gz).digest('hex') });
    }
    return out.filter((s) => !(d.drop || []).includes(s.meta.seq));
}

/* ---------------- HTTP ---------------- */

function req(port, o) {
    return new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, method: o.method, path: o.path, headers: o.headers }, (res) => {
            const b = [];
            res.on('data', (c) => b.push(c));
            res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(b).toString('utf8') }));
        });
        r.on('error', reject);
        r.end(o.body);
    });
}

async function upload(port, s) {
    return req(port, { method: 'POST', path: '/api/v1/segments', body: s.gz, headers: {
        authorization: 'Bearer ' + TOKEN, 'content-type': 'application/gzip', 'x-car-id': CAR, 'x-trip-id': s.meta.trip,
        'x-seq': String(s.meta.seq), 'x-sha256': s.sha, 'x-rec-format': '1', 'user-agent': 'cat-clusters/0.34.0 node/v8.16.2', 'content-length': s.gz.length
    } });
}

const BASIC = 'Basic ' + Buffer.from(USER + ':' + PASS).toString('base64');
async function form(port, p) {
    return req(port, { method: 'POST', path: p, body: '', headers: { authorization: BASIC, 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + port, 'content-length': 0 } });
}

async function main() {
    if (args.includes('--fresh')) fs.rmSync(DATA, { recursive: true, force: true });
    const seeded = fs.existsSync(path.join(DATA, '.seeded'));
    fs.mkdirSync(DATA, { recursive: true });
    const env = {
        RECV_DATA: DATA, RECV_UI_USER: USER, RECV_UI_PASS: PASS, PORT: String(PORT), RECV_HOST: '127.0.0.1', RECV_DOMAIN: '127.0.0.1:' + PORT,
        RECV_TOKENS: CAR + ':' + TOKEN, RECV_TZ: process.env.RECV_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    };
    Object.keys(process.env).forEach((k) => { if (/^RECV_WEB/.test(k)) env[k] = process.env[k]; });
    const srv = await R.start({ env, sink: (line) => { if (/"lvl":"(warn|error)"/.test(line)) process.stderr.write(line + '\n'); } });
    if (!seeded) {
        let n = 0;
        for (let i = 0; i < DRIVES.length; i++) {
            const d = DRIVES[i];
            const trip = tripId(d, i);
            for (const s of segments(d, trip)) {
                const r = await upload(srv.port, s);
                if (r.status >= 300) throw new Error('upload ' + trip + '/' + s.meta.seq + ': ' + r.status + ' ' + r.text.slice(0, 200));
                n++;
            }
        }
        fs.writeFileSync(path.join(DATA, '.seeded'), new Date().toISOString() + '\n');
        process.stdout.write('seeded ' + DRIVES.length + ' trips, ' + n + ' segments into ' + DATA + '\n');
    }
    // a pairing request waiting on /cars: the window open and one car asking
    await form(srv.port, '/cars/open');
    const pair = JSON.stringify({ car: 'car-guest', key_sha256: crypto.createHash('sha256').update(os.hostname() + Date.now()).digest('hex'), app: '0.34.0' });
    await req(srv.port, { method: 'POST', path: '/api/v1/pair', body: pair, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(pair) } });
    process.stdout.write('serving http://127.0.0.1:' + srv.port + '/  login ' + USER + ' / ' + PASS + '\n');
    const stop = () => srv.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}

main().catch((e) => { process.stderr.write('seed: ' + (e && e.stack || e) + '\n'); process.exit(1); });
