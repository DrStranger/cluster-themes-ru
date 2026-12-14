'use strict';
/**
 * speed_check.js - checks how the cluster theme's speed readout follows the car's speed samples (0.27.0):
 *
 *   node tools/speed_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure.
 *   1. speedLead (hud.js) alone: off by default (SPEED_LEAD_MS 0, Dec 14 2026); asked for 100 ms ahead: none on slow,
 *      reversing, stale, fast-sending or quiet data, none past the bad-reading limit, at most SPEED_LEAD_MAX_KMH either
 *      way, never below 0 km/h, the right size in between.
 *   2. car.js speedInfo / speedStale on its own samples: the slope, the median gap, stale only while the rpm still comes
 *      after a moving speed, never at a standstill.
 *   3. The real engine (shared/hud.js, the cluster, Track; its real car.js) on a virtual clock, fed the car's speed every
 *      100 ms as the car sends it: the big number paints at each sample (no tick to wait for, Track's "rate" 300 not in
 *      the way), at most once per sample, no whole km/h skipped on a 10 km/h/s ramp, a steady 59.5 with jitter flips at
 *      most once a second, a low upload cap (2000 kb/s) spaces big paints 200 ms, an invalid sample shows "--" at once, a
 *      speed that stops coming while the rpm comes shows "--" after 1.5 s (and a standstill never does), a hard pull, a
 *      sudden lift and gear changes that drop the pull for 80-200 ms: the number is the sample's (no lead), never goes
 *      back while the car speeds up and never stands over the car's top speed; the demo drive shows its own speed as is.
 * It loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js; shared/panel is
 * apps/cat_clusters/panel), as tools/page_check.js does; data goes to a temporary folder. Node 8 or later.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const KIT = path.join(ROOT, 'kit', 'runtime');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

/* ---------------- a virtual clock (Date.now, timers, process.hrtime for car.js) ---------------- */

const REAL_NOW = Date.now();
let now = REAL_NOW;
const clock = (() => {
    let seq = 0;
    const q = new Map();
    class Handle {
        constructor(id) { this.id = id; }
        ref() { return this; }
        unref() { return this; }
        hasRef() { return false; }
        [Symbol.toPrimitive]() { return this.id; }
    }
    const add = (fn, ms, args, every) => {
        if (typeof fn !== 'function') return new Handle(0);
        const id = ++seq, d = Math.max(1, Number(ms) || 0);
        q.set(id, { at: now + d, ms: d, fn, args, every });
        return new Handle(id);
    };
    const clear = (h) => { if (h !== null && h !== undefined) q.delete(typeof h === 'object' ? h.id : Number(h)); };
    global.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false);
    global.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
    global.clearTimeout = clear;
    global.clearInterval = clear;
    Date.now = () => now;
    const hr0 = process.hrtime;
    process.hrtime = (prev) => {
        const ms = now - REAL_NOW + 1e6, s = Math.floor(ms / 1000), ns = Math.round((ms - s * 1000) * 1e6);
        if (!prev) return [s, ns];
        let ds = s - prev[0], dns = ns - prev[1];
        if (dns < 0) { ds--; dns += 1e9; }
        return [ds, dns];
    };
    process.hrtime.bigint = hr0.bigint;
    return {
        /** Move the clock ms on, running what falls due in order (their promises and setImmediates settle in between). */
        async tick(ms) {
            const end = now + (ms || 0);
            for (let guard = 0; guard < 200000; guard++) {
                let best = null, bestId = 0;
                q.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bestId))) { best = t; bestId = id; } });
                if (!best) break;
                now = Math.max(now, best.at);
                if (best.every) best.at = now + best.ms; else q.delete(bestId);
                try { best.fn.apply(null, best.args); } catch (e) { problems.push('timer: ' + (e && e.stack || e)); }
                await flush();
            }
            now = end;
            await flush();
        },
    };
})();
function flush() { return new Promise((res) => setImmediate(() => setImmediate(res))); }
const problems = [];

/* ---------------- the car's module layout, a temporary data folder ---------------- */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'speed_check-'));
['claims', 'screen', 'share', 'data'].forEach((d) => fs.mkdirSync(path.join(TMP, d)));
Object.assign(process.env, {
    HUD_CLUSTER_SOCKET: path.join(TMP, 'render.sock'), MGU_RENDERD_SOCKET: path.join(TMP, 'no-renderd.sock'),
    WAZE_STATUS: path.join(TMP, 'waze.json'), WAZE_CTL: path.join(TMP, 'waze.sock'),
    MIRROR_STATUS: path.join(TMP, 'mirror.json'), MIRROR_CTL: path.join(TMP, 'mirror.sock'),
    MGU_HUD_CLAIMS: path.join(TMP, 'claims'), SCREEN_DIR: path.join(TMP, 'screen'), REDLINE_SHARE_DIR: path.join(TMP, 'share'),
});
process.on('exit', () => { try { rmTree(TMP); } catch (e) { /* gone */ } });
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);

/* ---------------- output ---------------- */

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);

/* ---------------- 1. speedLead alone ---------------- */

const HudApp = require(path.join(SHARED, 'hud.js'));
const Car = require(path.join(KIT, 'car.js'));
const S = HudApp.SPEED, lead = (i, r) => HudApp.speedLead(i, r, 100);   // the lead as it would be, 100 ms ahead
{
    ok(S.SPEED_LEAD_MS === 0 && HudApp.speedLead({ v: 60, age: 20, a: 18, gapMs: 100 }, false) === 0,
        'lead: off by default (SPEED_LEAD_MS 0 until a car log shows the speed\'s pace)', 'SPEED_LEAD_MS ' + S.SPEED_LEAD_MS);
    const base = { v: 60, age: 20, a: 18, gapMs: 100 };       // 18 km/h per s = 5 m/s^2
    const w = (o) => Object.assign({}, base, o);
    ok(near(lead(base, false), 1.8, 1e-6), 'lead: 5 m/s^2 at 60 km/h, 100 ms samples: +1.8 km/h', String(lead(base, false)));
    ok(near(lead(w({ a: -18 }), false), -1.8, 1e-6), 'lead: braking at 5 m/s^2: -1.8 km/h');
    ok(lead(base, true) === 0, 'lead: none in reverse');
    ok(lead(w({ v: S.SPEED_LEAD_MIN_KMH - 0.1 }), false) === 0, 'lead: none under ' + S.SPEED_LEAD_MIN_KMH + ' km/h');
    ok(lead(w({ age: S.SPEED_LEAD_MAX_AGE_MS + 1 }), false) === 0, 'lead: none from a sample older than ' + S.SPEED_LEAD_MAX_AGE_MS + ' ms');
    ok(lead(w({ gapMs: 25 }), false) === 0, 'lead: none while the car sends 40 times a second');
    ok(lead(w({ gapMs: null }), false) === 0, 'lead: none before the gaps are known');
    ok(lead(w({ a: 3.6 * (S.SPEED_LEAD_MIN_A - 0.01) }), false) === 0, 'lead: none under ' + S.SPEED_LEAD_MIN_A + ' m/s^2 (cruising)');
    ok(lead(w({ a: 3.6 * (S.SPEED_LEAD_MAX_A + 0.5) }), false) === 0, 'lead: none past ' + S.SPEED_LEAD_MAX_A + ' m/s^2 (a bad reading)');
    ok(lead(w({ a: 3.6 * 11.9 }), false) <= S.SPEED_LEAD_MAX_KMH + 1e-9 && lead(w({ a: -3.6 * 11.9 }), false) >= -S.SPEED_LEAD_MAX_KMH - 1e-9,
        'lead: at most ' + S.SPEED_LEAD_MAX_KMH + ' km/h either way', lead(w({ a: 3.6 * 11.9 }), false) + ' / ' + lead(w({ a: -3.6 * 11.9 }), false));
    ok(lead(w({ v: 11, a: -3.6 * 11.9, gapMs: 400 }), false) >= -11, 'lead: never below 0 km/h');
    ok(lead(null, false) === 0 && lead(w({ a: null }), false) === 0 && lead(w({ v: NaN }), false) === 0, 'lead: none without a slope or a speed');
    let worst = 0;
    for (let v = 0; v <= 300; v += 7) for (let a = -60; a <= 60; a += 1.3) for (let g = 0; g <= 500; g += 37) for (let age = 0; age <= 400; age += 50) {
        const x = lead({ v, a, gapMs: g, age }, false);
        if (Math.abs(x) > worst) worst = Math.abs(x);
        if (v + x < 0 || !isFinite(x)) { worst = Infinity; break; }
    }
    ok(worst <= S.SPEED_LEAD_MAX_KMH, 'lead: a grid of speeds, slopes, gaps and ages never leads more than ' + S.SPEED_LEAD_MAX_KMH + ' km/h nor below 0', 'largest ' + worst.toFixed(2));
}

/* ---------------- the stand-in kit: settings, signals, cluster-render ---------------- */

/** The constants of apps/cat_clusters/main.js (ENGINES, SHARED), read from its source. */
function fromMain(name) {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = src.indexOf('const ' + name + ' =');
    if (at < 0) return undefined;
    let j = src.indexOf('=', at) + 1;
    while (/\s/.test(src[j])) j++;
    const open = src[j], close = open === '{' ? '}' : open === '[' ? ']' : null;
    let depth = 0, k = j, str = null;
    for (; k < src.length; k++) {
        const ch = src[k];
        if (str) { if (ch === '\\') k++; else if (ch === str) str = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
        if (ch === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
        if (ch === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
        if (ch === open) depth++;
        else if (ch === close && --depth === 0) break;
    }
    return vm.runInNewContext('(' + src.slice(j, k + 1) + ')');
}
const APP_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const ENGINES = fromMain('ENGINES'), SHARED_KEYS = fromMain('SHARED');

class Store {
    constructor(schema, values) {
        this.byKey = new Map();
        schema.forEach((s) => { if (!this.byKey.has(s.key)) this.byKey.set(s.key, s); });
        this.values = {};
        schema.forEach((s) => { this.values[s.key] = s.default; });
        Object.assign(this.values, values || {});
        this.listeners = [];
    }
    get(k) { return this.values[k]; }
    set(k, v) { this.values[k] = v; this.listeners.forEach((fn) => fn(k, v)); }
    onChange(fn) { this.listeners.push(fn); }
    item(k) { return this.byKey.get(k); }
    display(k) { return String(this.values[k]); }
}

/** SOME/IP as signals.js offers it: every handler is kept, feed() hands a value to them. No diagnostic link. */
function fakeSignals() {
    const h = {};
    return {
        h,
        watch(iface, inst, handlers) {
            Object.keys(handlers || {}).forEach((f) => { (h[iface + '.' + f] = h[iface + '.' + f] || []).push(handlers[f]); });
            return Promise.resolve({ iface, available: true, proxy: null, error: null, shutdown: () => Promise.resolve() });
        },
        feed(iface, field, v) { (h[iface + '.' + field] || []).forEach((fn) => fn(v)); },
        proxy() { return Promise.reject(new Error('no diagnostic link in this check')); },
        call() { return Promise.reject(new Error('none')); },
        set() { return Promise.reject(new Error('none')); },
        on() { return Promise.resolve(); },
        onAvailable() { return Promise.resolve(); },
        loadConfig() { throw new Error('none'); },
        hasNative() { return false; },
    };
}

const crc = require(path.join(SHARED, 'cluster_render_client.js'));
const ClusterRender = crc.ClusterRender || crc;
const fakeSock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
ClusterRender.prototype._open = function () {
    if (this.closed || this.sock) return;
    this.sock = fakeSock;
    this.connected = true;
    setImmediate(() => this._event({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:480x240', repeat: 1, always_packed: 1,
        host_edge: 1, preload: 1, others_fps: 1, render_state: 1, samplers: 1, host_layers: 1, host_hide: 1, fresh_ms: 1, canvas: 1, curves: 1, nodes: 1,
        draw: 1, instances: 1, cube: 1, values: 1, text: 1, over_order: 1, cutout: 1, hud_probe: 1 }));
};
ClusterRender.prototype._write = function () { /* the messages themselves are not looked at: the engine's paints are */ };

const CDS = 'de.bmw.infotainment.vehicle.CDS', V2 = 'de.bmw.infotainment.vehicle.Vehicle2', VI = 'de.bmw.infrastructure.VehicleInformation';

/** The cluster engine as main.js makes it (its own settings view, data folder, config block), started on Track. */
async function engine(values) {
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    const store = new Store(APP_JSON.settings, Object.assign({ c_hudLayout: 'track', c_on: true, demo: 'off' }, values || {}));
    const e = ENGINES.cluster;
    const settings = new SettingsView(store, { prefix: e.prefix, own: e.own, shared: SHARED_KEYS });
    const all = APP_JSON.config || {}, config = {};
    Object.keys(all).forEach((k) => { if (!ENGINES[k]) config[k] = all[k]; });
    Object.assign(config, all.cluster);
    const dir = fs.mkdtempSync(path.join(TMP, 'data', 'c'));
    const signals = fakeSignals();
    const logs = [];
    const log = {};
    ['info', 'warn', 'error', 'debug'].forEach((l) => { log[l] = (...a) => { logs.push(l + ' ' + a.join(' ')); if (l === 'error') problems.push(a.join(' ')); }; });
    const hud = new HudApp({ log, settings, signals, spec: Object.assign({}, APP_JSON, { id: e.hello, config }), dataDir: dir });
    hud.start();
    await clock.tick(500);
    const paints = [];
    const blit0 = hud._blitDiff;
    hud._blitDiff = function (x, buf) {
        blit0.call(this, x, buf);
        if (x.w.id === 'speed_hero') paints.push({ t: now, s: String(x.last).split('|')[0], bytes: x.lastBytes });
    };
    return { hud, store, signals, logs, paints, stop: () => hud.stop() };
}

const raw = (kmh) => Math.round(kmh / 0.015625);
function speed(E, kmh) { E.signals.feed(V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: kmh === null ? 65535 : raw(kmh) }); }
function rpm(E, r) { E.signals.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(r / 0.25) }); }
function gear(E, g) { E.signals.feed(VI, 'statusGearboxDrive', { statusActualGearDrive: 'G' + g, statusActualStageDrive: 'D' }); }

/** Feed fn(i) -> km/h every 100 ms for n samples (rpm with it), letting the clock run between. */
async function drive(E, n, fn, opts) {
    for (let i = 0; i < n; i++) {
        const v = fn(i);
        if (!(opts && opts.noSpeed)) speed(E, v);
        rpm(E, 2000 + (i % 7) * 10);
        await flush();
        await clock.tick(100);
    }
}

(async () => {
    /* ---------------- 2. car.js speedInfo / speedStale ---------------- */
    {
        const E = await engine();
        const car = E.hud.car;
        gear(E, 3);
        await drive(E, 10, (i) => 50 + i);                          // 10 km/h per s
        const info = car.speedInfo();
        ok(info && near(info.a, 10, 0.01) && info.gapMs === 100 && info.v === 59, 'car.js speedInfo: slope 10 km/h/s, median gap 100 ms, last 59 km/h', JSON.stringify(info));
        await drive(E, 14, () => 59, { noSpeed: true });             // 1.4 s of rpm only
        ok(!car.speedStale(), 'car.js speedStale: not yet at 1.4 s without a speed sample');
        await drive(E, 2, () => 59, { noSpeed: true });
        ok(car.speedStale(), 'car.js speedStale: at 1.6 s without a speed sample while the rpm comes');
        await clock.tick(1500);
        ok(!car.speedStale(), 'car.js speedStale: not when the rpm has stopped too (the car is off)');
        await drive(E, 3, () => 0);
        await drive(E, 30, () => 0, { noSpeed: true });
        ok(!car.speedStale(), 'car.js speedStale: never at a standstill (a speed of 0 is not sent again until it changes)');
        speed(E, null);
        await flush();
        ok(car.speedInfo() === null || car.speedInfo().a === null, 'car.js speedInfo: no slope across an invalid sample');
        E.stop();
    }

    /* ---------------- 3. the engine on Track ---------------- */
    const E = await engine();
    const hud = E.hud;
    ok(hud.activeName === 'track' && Array.from(hud.widgets.values()).some((x) => x.w.id === 'speed_hero'), 'the cluster engine draws Track with its big speed number',
        hud.activeName + ' ' + hud.widgets.size + ' widgets');
    const hero = Array.from(hud.widgets.values()).find((x) => x.w.id === 'speed_hero');
    gear(E, 3);
    await drive(E, 5, () => 40);
    ok(hero && hero.speedish === true && hero.instant === true, 'speed_hero is a speed readout (paints at each sample, its "rate" 300 not used)');
    ok(!!problems.length === false, 'no errors so far', problems.slice(0, 3).join(' | '));

    // the ramp: 10 km/h per s, 100 ms samples, from 40 to 100
    E.paints.length = 0;
    const t0 = now, sampleAt = [];
    for (let i = 0; i <= 60; i++) {
        sampleAt.push({ t: now, v: 40 + i });
        speed(E, 40 + i); rpm(E, 1500 + i * 50);
        await flush();
        await clock.tick(100);
    }
    const shown = E.paints.map((p) => Number(p.s));
    const missing = [];
    for (let v = 41; v <= 100; v++) if (shown.indexOf(v) < 0) missing.push(v);
    ok(!missing.length, 'ramp 10 km/h/s: every whole km/h from 41 to 100 is painted',
        missing.length ? 'missing ' + missing.slice(0, 10).join(' ') : shown.length + ' paints');
    ok(shown.every((v, i) => !i || v >= shown[i - 1]), 'ramp: the number never goes back', shown.join(' '));
    const lat = sampleAt.slice(1).map((sm) => { const p = E.paints.find((x) => x.t >= sm.t && Number(x.s) >= sm.v); return p ? p.t - sm.t : 1e9; }).sort((a, b) => a - b);
    const p95 = lat[Math.floor(lat.length * 0.95)];
    ok(p95 <= 10, 'ramp: the number paints when the sample arrives (p95 ' + p95 + ' ms on the virtual clock; the tick and TEXT_MS no longer wait)', 'max ' + lat[lat.length - 1]);
    const perSample = Math.max.apply(null, sampleAt.map((sm, i) => E.paints.filter((p) => p.t >= sm.t && p.t < (sampleAt[i + 1] ? sampleAt[i + 1].t : sm.t + 100)).length));
    ok(perSample <= 1, 'ramp: at most one paint per sample', 'most ' + perSample);
    const kb = E.paints.reduce((a, p) => a + (p.bytes || 0), 0) / 1024 / ((now - t0) / 1000);
    info('ramp: ' + E.paints.length + ' paints in ' + ((now - t0) / 1000).toFixed(1) + ' s, ' + Math.round(kb) + ' KB/s of the big number');

    // a steady 59.5 with jitter: 59.3 / 59.7 / 59.4 / 59.8 in turn for 10 s
    await drive(E, 20, () => 59.5);
    E.paints.length = 0;
    const j0 = now, J = [59.3, 59.7, 59.4, 59.8];
    await drive(E, 100, (i) => J[i % 4]);
    const flips = E.paints.length, jkb = E.paints.reduce((a, p) => a + (p.bytes || 0), 0) / 1024 / ((now - j0) / 1000);
    ok(flips <= 11, 'jitter around 59.5 for 10 s: at most one flip a second', flips + ' paints, ' + Math.round(jkb) + ' KB/s');
    ok(jkb <= 300, 'jitter: the big number sends at most 300 KB/s', Math.round(jkb) + ' KB/s');
    E.paints.length = 0;
    await drive(E, 3, (i) => 59.5 - 1.2 * (i + 1));
    ok(E.paints.length >= 1 && Number(E.paints[0].s) <= 59, 'jitter: a real drop (to 58.3) shows at once', E.paints.map((p) => p.s).join(' '));

    // a low upload cap: big paints 200 ms apart
    hud.clients[0]._event({ ev: 'budget', cap_kb_per_s: 2000, max_kb_per_s: 5500, reason: 'test' });
    E.paints.length = 0;
    await drive(E, 30, (i) => 60 + 2 * i);
    const gaps = E.paints.slice(1).map((p, i) => p.t - E.paints[i].t);
    const bigGap = E.paints.slice(1).every((p, i) => !(E.paints[i].bytes > S.SPEED_BIG_BYTES) || p.t - E.paints[i].t >= S.SPEED_SLOW_MS);
    ok(E.paints.length > 5 && bigGap, 'upload cap 2000 kb/s: a big change is followed by at least ' + S.SPEED_SLOW_MS + ' ms', E.paints.length + ' paints, gaps ' + gaps.slice(0, 8).join(' '));
    hud.clients[0]._event({ ev: 'budget', cap_kb_per_s: 5500, max_kb_per_s: 5500, reason: 'test' });
    E.paints.length = 0;
    await drive(E, 10, (i) => 120 + 2 * i);
    ok(E.paints.length >= 9, 'upload cap back to 5500 kb/s: a paint at each sample again', E.paints.length + ' paints');

    // invalid, then stale
    speed(E, null); rpm(E, 3000);
    await flush(); await clock.tick(60);
    ok(E.paints.length && E.paints[E.paints.length - 1].s === '--', 'an invalid speed sample shows "--" at once', E.paints.slice(-1).map((p) => p.s).join(''));
    await drive(E, 5, () => 80);
    E.paints.length = 0;
    await drive(E, 14, () => 80, { noSpeed: true });
    ok(!E.paints.some((p) => p.s === '--'), 'no "--" in the first 1.4 s without a speed sample');
    await drive(E, 3, () => 80, { noSpeed: true });
    ok(E.paints.some((p) => p.s === '--'), 'the speed stopped coming while the rpm comes: "--" after 1.5 s (never a frozen number)', E.paints.map((p) => p.s).join(' '));
    await drive(E, 2, () => 80);
    ok(E.paints.length && E.paints[E.paints.length - 1].s === '80', 'speed back: the number again', E.paints.slice(-1).map((p) => p.s).join(''));
    // a standstill (0 sent once, then nothing new) never turns into "--"
    await drive(E, 10, (i) => Math.max(0, 80 - 10 * (i + 1)));
    E.paints.length = 0;
    await drive(E, 40, () => 0, { noSpeed: true });
    ok(!E.paints.some((p) => p.s === '--'), 'a standstill without new speed samples keeps 0 (4 s)');

    // a hard pull: 5 m/s^2 = 18 km/h per s; with the lead off the number is the sample's, rounded
    await drive(E, 5, (i) => 30 + 1.8 * i);
    E.paints.length = 0;
    const L = [];
    for (let i = 0; i < 30; i++) {
        const v = 40 + 1.8 * i;
        speed(E, v); rpm(E, 3000 + i * 40);
        await flush();
        const p = E.paints[E.paints.length - 1];
        if (p) L.push(Number(p.s) - v);
        await clock.tick(100);
    }
    const lo = Math.min.apply(null, L), hi = Math.max.apply(null, L);
    ok(L.length >= 25 && lo >= -0.5 && hi <= 0.5, 'hard pull at 5 m/s^2: the number is the sample, rounded (no lead)', 'shown - sample: ' + lo.toFixed(2) + '..' + hi.toFixed(2));
    // braking hard to a stop: the sample, rounded, never below 0
    E.paints.length = 0;
    const B = [];
    for (let i = 0; i < 30; i++) {
        const v = Math.max(0, 90 - 3.6 * i);           // 10 m/s^2
        speed(E, v); rpm(E, 1200);
        await flush();
        const p = E.paints[E.paints.length - 1];
        if (p && p.t === now) B.push([v, Number(p.s)]);
        await clock.tick(100);
    }
    ok(B.length >= 20 && B.every((b) => b[1] >= 0 && Math.abs(b[1] - b[0]) <= 0.5 + 1e-9), 'hard braking at 10 m/s^2: the sample, rounded, never below 0',
        B.map((b) => b[0].toFixed(0) + '>' + b[1]).join(' '));
    /**
     * A pull sampled every 100 ms as the car sends it, from v0 for ms, a(t) in m/s^2 (the car's own speed, integrated
     * every 10 ms): [{ v sample, shown }] at each sample, the shown number read right after the sample's paint.
     */
    async function pull(v0, ms, aOf) {
        let v = v0, t = 0;
        const out = [];
        await drive(E, 10, () => v0);
        E.paints.length = 0;
        while (t < ms) {
            for (let k = 0; k < 10; k++) { v += aOf(t) * 3.6 * 0.01; t += 10; }
            speed(E, v); rpm(E, 2500 + v * 20);
            await flush();
            const p = E.paints[E.paints.length - 1];
            out.push({ v, shown: p ? Number(p.s) : NaN });
            await clock.tick(100);
        }
        return out;
    }
    // a gear change drops the pull for a moment (6 m/s^2 down to 0.5 for 200 ms, 80 ms ramps, every 1.5 s): the car never
    // slows, so the number never goes back (with the 100 ms lead on: 64 -> 63, 91 -> 89 ...)
    const dip = (t) => {
        const ph = t % 1500, at = 700;
        if (ph < at || ph >= at + 360) return 6;
        const x = ph - at;
        return x < 80 ? 6 - 5.5 * x / 80 : x < 280 ? 0.5 : 0.5 + 5.5 * (x - 280) / 80;
    };
    for (const [aHi, aLo, name] of [[6, 0.5, '6 -> 0.5 m/s^2'], [5, 1, '5 -> 1 m/s^2']]) {
        const P = await pull(40, 6000, (t) => (aHi === 6 ? dip(t) : (dip(t) - 0.5) / 5.5 * (aHi - aLo) + aLo));
        const back = P.filter((x, i) => i && x.shown < P[i - 1].shown).map((x) => P[P.indexOf(x) - 1].shown + '>' + x.shown);
        ok(P.length >= 55 && !back.length && P.every((x) => Math.abs(x.shown - x.v) <= 0.5 + 1 / 64), 'speeding up with gear changes (' + name + '): the number never goes back, always the sample\'s',
            back.length ? 'went back ' + back.join(' ') : P.length + ' samples, ' + P[0].shown + '..' + P[P.length - 1].shown + ' ' + P.filter((x) => Math.abs(x.shown - x.v) > 0.5 + 1 / 64).map((x) => x.v.toFixed(2) + '>' + x.shown).join(' '));
    }
    // a sudden lift: 5 m/s^2, then the pull gone within 600 ms and a little engine braking; the number never stands over
    // the car's own top speed (with the lead on: 91 for a car that peaked at 90.09)
    {
        const P = await pull(63.4, 4000, (t) => (t < 1200 ? 5 : t < 1800 ? 5 - 5.4 * (t - 1200) / 600 : -0.4));
        const top = Math.max.apply(null, P.map((x) => x.v)), most = Math.max.apply(null, P.map((x) => x.shown));
        ok(most <= Math.round(top), 'a sudden lift after a hard pull: never shown over the car\'s top speed (' + top.toFixed(2) + ')', 'shown at most ' + most);
    }
    ok(B.filter((b) => b[0] < S.SPEED_LEAD_MIN_KMH).every((b) => b[1] === Math.round(b[0])), 'under ' + S.SPEED_LEAD_MIN_KMH + ' km/h: the sample as it is');
    // reverse: no lead
    E.signals.feed(VI, 'statusGearboxDrive', { statusActualGearDrive: 'R', statusActualStageDrive: 'R' });
    E.paints.length = 0;
    await drive(E, 10, (i) => 10 + 1.8 * i);
    ok(hud._speedKmh() === hud.car.data().speed && E.paints.length && Number(E.paints[E.paints.length - 1].s) === Math.round(hud.car.data().speed),
        'in reverse: the sample as it is', hud._speedKmh() + ' vs ' + hud.car.data().speed);
    ok(!problems.length, 'no errors logged by the engine, no exceptions', problems.slice(0, 3).join(' | '));
    E.stop();

    // demo data: shown as it is (no lead, no staleness)
    const D = await engine({ demo: 'on' });
    await clock.tick(9000);                 // the kit's demo drive idles for its first 4 s, then pulls
    const d = D.hud.car.data();
    ok(d.demo === true && isFinite(D.hud._speedKmh()) && D.hud._speedKmh() === d.speed, 'demo data: the speed as it is', D.hud._speedKmh() + ' / ' + d.speed);
    ok(D.paints.length > 20 && D.paints.length <= 9000 / S.SPEED_TEXT_MS + 1, 'demo data (20 Hz): the number paints as the demo drives, at most every ' + S.SPEED_TEXT_MS + ' ms',
        D.paints.length + ' paints in 9 s');
    D.stop();

    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); });
