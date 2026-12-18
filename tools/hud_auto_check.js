'use strict';
/**
 * hud_auto_check.js - checks Cat Clusters 0.34's smart HUD and its Auto layout (CONTRACT-034 §C.10): shared/hud_auto.js,
 * the HUD engine stepping aside for Maps on cluster 0.19's HUD map (shared/hud.js _wocHeld, _wocCheck), the Auto layout
 * (hud/layouts/auto.json, auto@480x240.json: "showWhen" cold / fullLoad, {{autoLine}}), and the pieces they read: the
 * signal probe's fullLoadAt() (shared/sig_probe.js), the tyre card's HUD line (shared/tyres.js), the status field
 * hud_map_when and the onHud hook (shared/waze.js), the cameras' window (camsCanShow).
 *
 *   node tools/hud_auto_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure.
 *   A  smartOn / wocYield, row by row: step aside only with hud_map_when route, hud 1 and a hud_why that is not
 *      no_route or route_wait; wocMap (the map up, coming or lost) and its agreement with the cameras' route (A16).
 *   B  autoState: the cold oil, ENGINE WARM once a drive (only after a cold start, the latch per drive, none on demo
 *      data), the full-load hold of 6 s, the event line's order (the run, the tyre, the warm-up), garbage in: no throw.
 *   C  The real HUD engine (shared/hud.js) on a stand-in cluster-render and a virtual clock, on Auto at 480x240 and
 *      800x480: the oil row while cold, the lights at full load; Maps on cluster's route_soon drops every layer in the
 *      call that hears it, '' / stream_lost / shared rebuild nothing more, no_route builds Auto again; the switch-off
 *      guard's 8 keeps nothing up then; the HUD's own switch off: nothing; Daily in route and in always; the cluster's
 *      engine never steps aside; the clocks (the steady one drives Auto, a wall clock set back an hour freezes nothing);
 *      the event line; the real waze.js with main.js's onHud (the fallback timer stopped: within 1.2 s), without it
 *      (nothing in 2 s), the claim timer's fallback; the vehicle state and vehHeld (K-8), the page's phrase while state 8
 *      and the map's HUD hold together and after (C15b, C15), a lost map's phrase (C15c); the HUD's switch turned on
 *      mid-route draws nothing (C17); wocMapNow() (C18); the strings in the fonts.
 *   D  sig_probe.fullLoadAt(); E  the tyre card's hud line; F  waze.js _mapOf's hud_map_when and onHud;
 *   G  camsCanShow(): 'wocHeld' before 'off', Auto's id, the camera's pill in the directions empties the event line.
 * It loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js; shared/hud is apps/cat_clusters/hud),
 * as tools/speed_check.js does; data goes to a temporary folder. Node 8 or later (the car's 8.16.2), no dependencies.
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
const REAL_TIMEOUT = global.setTimeout;

/* ---------------- a virtual clock (Date.now, timers, process.hrtime) ---------------- */

const REAL_NOW = Date.now();
let now = REAL_NOW;
let wallShift = 0;                       // Date.now() apart from the steady clock (a time set by GPS)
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
    Date.now = () => now + wallShift;
    process.hrtime = (prev) => {
        const ms = now - REAL_NOW + 1e6, s = Math.floor(ms / 1000), ns = Math.round((ms - s * 1000) * 1e6);
        if (!prev) return [s, ns];
        let ds = s - prev[0], dns = ns - prev[1];
        if (dns < 0) { ds--; dns += 1e9; }
        return [ds, dns];
    };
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
/** Real time for real I/O (waze.js reads its file with fs callbacks). */
function realWait(ms) { return new Promise((res) => REAL_TIMEOUT(res, ms)); }
const problems = [];

/* ---------------- the car's module layout, a temporary data folder ---------------- */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hud_auto_check-'));
['claims', 'screen', 'share', 'data', 'woc'].forEach((d) => fs.mkdirSync(path.join(TMP, d)));
Object.assign(process.env, {
    HUD_CLUSTER_SOCKET: path.join(TMP, 'render.sock'), MGU_RENDERD_SOCKET: path.join(TMP, 'no-renderd.sock'),
    WAZE_STATUS: path.join(TMP, 'woc', 'status.json'), WAZE_CTL: path.join(TMP, 'woc', 'ctl.sock'),
    MIRROR_STATUS: path.join(TMP, 'mirror.json'), MIRROR_CTL: path.join(TMP, 'mirror.sock'),
    MGU_HUD_CLAIMS: path.join(TMP, 'claims'), SCREEN_DIR: path.join(TMP, 'screen'), REDLINE_SHARE_DIR: path.join(TMP, 'share'),
    CAT_HUD_EXTRAS_DIR: path.join(TMP, 'shm'),
});
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
process.on('exit', () => { try { rmTree(TMP); } catch (e) { /* gone */ } });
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
const J = (x) => JSON.stringify(x);

/* ---------------- the modules ---------------- */

const A = require(path.join(SHARED, 'hud_auto.js'));
const HudApp = require(path.join(SHARED, 'hud.js'));
const Waze = require(path.join(SHARED, 'waze.js'));
const Runs = require(path.join(SHARED, 'runs.js'));
const SigProbe = require(path.join(SHARED, 'sig_probe.js'));
const tyres = require(path.join(SHARED, 'tyres.js'));
const hudFit = require(path.join(SHARED, 'hud_fit.js'));
const hudText = require(path.join(SHARED, 'hud_text.js')).of('hud');
const CamsShow = require(path.join(SHARED, 'cams_show.js'));
const PT = require(path.join(SHARED, 'page_text.js'));
const PageStatus = require(path.join(SHARED, 'page_status.js'));
const i18n = require(path.join(KIT, 'i18n.js'));
const VERDICT_GREEN = String(require(path.join(SHARED, 'hud_themes.js')).VERDICT['SPOT ON']);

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

/* ---------------- a stand-in cluster-render: its hello (the HUD's size), every drop seen ---------------- */

let HUD_SIZE = '480x240';
const DROPS = [];                         // { c (the client), ref } of every drop, in order
const crc = require(path.join(SHARED, 'cluster_render_client.js'));
const ClusterRender = crc.ClusterRender || crc;
const fakeSock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
ClusterRender.prototype._open = function () {
    if (this.closed || this.sock) return;
    this.sock = fakeSock;
    this.connected = true;
    setImmediate(() => this._event({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:' + HUD_SIZE, repeat: 1, always_packed: 1,
        host_edge: 1, preload: 1, others_fps: 1, render_state: 1, samplers: 1, host_layers: 1, host_hide: 1, fresh_ms: 1, canvas: 1, curves: 1, nodes: 1,
        draw: 1, instances: 1, cube: 1, values: 1, text: 1, over_order: 1, cutout: 1 }));
};
ClusterRender.prototype._write = function () { /* the messages themselves are not looked at */ };
const drop0 = ClusterRender.prototype.drop;
ClusterRender.prototype.drop = function (ref) { DROPS.push({ c: this, ref }); return drop0.apply(this, arguments); };

const CDS = 'de.bmw.infotainment.vehicle.CDS';

/** Runs as main.js hands them (ctx.runs): a card a check sets; hudText is runs.js's own. */
class FakeRuns {
    constructor() { this.c = null; }
    card() { return this.c; }
    onStart() {}
    shown() { return null; }
    best() { return null; }
    state() { return ''; }
    static hudText(c) { return Runs.hudText(c); }
}

/**
 * An engine as main.js makes it, started: the HUD's (its own settings view, data folder, config block) on `layout`, or
 * the cluster's with { panel: true }. extra: { runs } (FakeRuns). Returns { hud, store, logs, stop, rebuilds() }.
 */
async function engine(values, extra) {
    extra = extra || {};
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    const isHud = !extra.panel;
    const store = new Store(APP_JSON.settings, Object.assign(isHud ? { h_hudLayout: 'auto', h_on: true, h_byMode: false, demo: 'off' } : { c_hudLayout: 'track', c_on: true, c_byMode: false, demo: 'off' }, values || {}));
    const e = isHud ? ENGINES.hud : ENGINES.cluster;
    const settings = new SettingsView(store, { prefix: e.prefix, own: e.own, shared: SHARED_KEYS });
    const all = APP_JSON.config || {}, config = {};
    Object.keys(all).forEach((k) => { if (!ENGINES[k]) config[k] = all[k]; });
    Object.assign(config, isHud ? all.hud : all.cluster);
    const dir = fs.mkdtempSync(path.join(TMP, 'data', 'e'));
    const signals = fakeSignals();
    const logs = [];
    const log = {};
    ['info', 'warn', 'error', 'debug'].forEach((l) => { log[l] = (...a) => { logs.push(l + ' ' + a.join(' ')); if (l === 'error') problems.push(a.join(' ')); }; });
    const hud = new HudApp({ log, settings, signals, spec: Object.assign({}, APP_JSON, { id: e.hello, config }), dataDir: dir, clock: null, runs: extra.runs || null });
    let n = 0;
    const inner = hud._rebuildInner;
    hud._rebuildInner = function () { n++; return inner.apply(this, arguments); };
    hud.start();
    await clock.tick(500);
    return { hud, store, signals, logs, rebuilds: () => n, stop: () => { try { hud.stop(); } catch (x) { /* gone */ } } };
}
/** The oil (and the coolant) as the car sends them (CDS statusEngineTemperature: C + 48). */
function oil(E, c) { E.signals.feed(CDS, 'statusEngineTemperature', { temperatureEngineDrive: 90 + 48, temperatureEngineOilDrive: c + 48 }); }
/** Maps on cluster's status as waze.js keeps it (its map fields only). */
function st(o) { return o === null ? null : { state: 'idle', map: Object.assign({ hud: 1, hud_why: 'no_route', hud_map_when: 'route', hud_cam: 'absent' }, o || {}) }; }
/** A stand-in cluster engine for wocPeer: its waze.js status and its tyre card. */
function peer(s, tyre) { return { waze: { st: s }, tyreWatch: tyre ? { note: () => tyre } : null }; }
/** A widget's state: effects and own images by their layer's visibility; texts by what they drew last ('' hidden). */
function vis(h, id) {
    const x = h.widgets.get(id);
    if (!x) return null;
    if (x.w.type === 'text') return String(x.last == null ? '' : x.last).split('|')[0];
    return x.vis === undefined ? h._shownNow(x.w) : x.vis;
}
const layers = (h) => h._layerRefs().length;

/* ---------------- A. smartOn / wocYield ---------------- */
function partA() {
    const R = (o) => ({ state: 'idle', map: Object.assign({ hud: 1, hud_why: '', hud_map_when: 'route' }, o) });
    const rows = [
        ['A1 no status', null, false, false], ['A2 no map fields', { state: 'idle' }, false, false],
        ['A3 hud_map_when \'\' (0.18 and older)', R({ hud_map_when: '', hud_why: 'route_soon' }), false, false],
        ['A4 always', R({ hud_map_when: 'always', hud_why: 'route_soon' }), false, false],
        ['A5 route, the HUD map off', R({ hud: 0, hud_why: 'route_soon' }), false, false],
        ['A6 route no_route', R({ hud_why: 'no_route' }), true, false], ['A7 route route_wait', R({ hud_why: 'route_wait' }), true, false],
        ['A8 route route_soon', R({ hud_why: 'route_soon' }), true, true], ['A9 route \'\' (the map shown)', R({ hud_why: '' }), true, true],
        ['A10 route shared', R({ hud_why: 'shared' }), true, true], ['A11 route stream_lost', R({ hud_why: 'stream_lost' }), true, true],
        ['A12 route no_phone_stream', R({ hud_why: 'no_phone_stream' }), true, true], ['A13 route frozen', R({ hud_why: 'frozen' }), true, true],
        ['A14 route slot_stock', R({ hud_why: 'slot_stock' }), true, true], ['A15 route something_new', R({ hud_why: 'something_new' }), true, true],
    ];
    rows.forEach((r) => ok(A.smartOn(r[1]) === r[2] && A.wocYield(r[1]) === r[3], r[0] + ': smartOn ' + r[2] + ', wocYield ' + r[3] + ' (step aside only with route, hud 1 and a code not in FREE)',
        J([A.smartOn(r[1]), A.wocYield(r[1])])));
    ok(J(A.FREE) === J(['no_route', 'route_wait']) && A.FULL_HOLD_MS === 6000, 'A FREE is no_route and route_wait; FULL_HOLD_MS 6000', J([A.FREE, A.FULL_HOLD_MS]));
    // A16 (final review F-owner-1): wocMap, the map up / coming / lost while the engine steps aside (the page's words)
    const M = (why, hs, o) => Object.assign({ state: 'idle', hud: hs ? { state: hs, why, reason: '' } : null, map: { hud: 1, hud_why: why, hud_map_when: 'route', hud_cam: 'absent' } }, o || {});
    const maps = [['no status', null, ''], ['always', M('route_soon', 'off', { map: { hud: 1, hud_why: 'route_soon', hud_map_when: 'always' } }), ''],
        ['no_route', M('no_route', 'off'), ''], ['route_wait', M('route_wait', 'off'), ''], ['garbage', { map: 5 }, ''],
        ['\'\'', M('', 'showing'), 'up'], ['shared', M('shared', 'showing'), 'up'],
        ['route_soon', M('route_soon', 'off'), 'coming'], ['no_picture', M('no_picture', 'starting'), 'coming'], ['no_renderer starting', M('no_renderer', 'starting'), 'coming'],
        ['no_renderer error', M('no_renderer', 'error'), 'lost'], ['stream_lost', M('stream_lost', 'idle'), 'lost'], ['no_phone_stream', M('no_phone_stream', 'idle'), 'lost'],
        ['frozen', M('frozen', 'frozen'), 'lost'], ['slot_stock', M('slot_stock', 'starting'), 'lost'], ['slot_foreign', M('slot_foreign', 'starting'), 'lost'],
        ['under_alert', M('under_alert', 'showing'), 'lost'], ['blank', M('blank', 'idle'), 'lost'], ['stalled', M('stalled', 'idle'), 'lost'], ['something_new', M('something_new', 'idle'), 'lost']];
    const badM = maps.filter((r) => A.wocMap(r[1]) !== r[2]).map((r) => r[0] + ': ' + J(A.wocMap(r[1])));
    ok(!badM.length, 'A16 wocMap: \'\' unless stepping aside; up (\'\', shared), coming (route_soon, no_picture, no_renderer while starting), lost (every other code: BMW\'s own HUD)', badM.join('; '));
    // A16b: the same split as the cameras' route (cams_show.js _route: woc / smart / mapLost) for every code that steps aside
    const badC = [];
    maps.filter((r) => r[2]).forEach((r) => {
        const show = new CamsShow({ cams: null, settings: { get: (k) => ({ camsOn: true, camsWhere: 'hud' })[k] }, log: null, extras: null, pageText: PT, mono: () => 5000,
            setInterval: () => 0, clearInterval: () => {}, hooks: { stage: () => 'D', demo: () => false, waze: () => ({ st: r[1], stAt: 5000 }), hud: () => ({ ok: false, why: 'wocHeld' }) } });
        const q = show.route(true), got = q.r === 'woc' ? 'up' : q.why === 'smart' ? 'coming' : q.why === 'mapLost' ? 'lost' : J(q);
        if (got !== r[2]) badC.push(r[0] + ': cams ' + got + ', wocMap ' + r[2]);
    });
    ok(!badC.length, 'A16b wocMap and the cameras\' route agree on every code (up = woc, coming = smart, lost = mapLost)', badC.join('; '));
}

/* ---------------- B. autoState ---------------- */
function partB() {
    const S = (mem, t, o) => A.autoState(mem, t, t, Object.assign({ seq: 1, demo: false, fullLoadAt: null, runText: '', tyre: null }, o));
    let m = {};
    const b1 = S(m, 0, { oil: 40 });
    ok(b1.cold === true && b1.full === false && b1.line === '', 'B1 oil 40: cold, no line', J(b1));
    // B2: cold start, warm at 85 (no gearbox heard: the oil decides after 120 s), ENGINE WARM 5 s, not again this drive
    m = {};
    const seq = [];
    for (let t = 0; t <= 130000; t += 500) seq.push([t, S(m, t, { oil: t < 10000 ? 40 : 85 }).line]);
    const warm = seq.filter((x) => x[1] === A.WARM_LINE).map((x) => x[0]);
    const again = [];
    for (let t = 130000; t <= 400000; t += 500) { const o = t < 200000 ? 40 : 85; if (S(m, t, { oil: o }).line) again.push(t); }
    ok(warm.length >= 9 && warm[0] >= 120000 && warm[warm.length - 1] - warm[0] < 5000 && !again.length, 'B2 40 -> 85, 120 s on: ENGINE WARM for 5 s, once; cold and warm again the same drive: not again',
        J([warm[0], warm[warm.length - 1], again.length]));
    // B3: a warm start never says it
    m = {};
    let b3 = false;
    for (let t = 0; t <= 300000; t += 1000) if (S(m, t, { oil: 90 }).line) b3 = true;
    ok(!b3, 'B3 the drive started at oil 90: ENGINE WARM never');
    // B4: a new drive (seq + 1): the latch anew
    let b4 = false;
    for (let t = 400000; t <= 700000; t += 500) if (S(m, t, { seq: 2, oil: t < 420000 ? 40 : 85 }).line === A.WARM_LINE) b4 = true;
    ok(b4, 'B4 a new drive (seq 2) started cold: ENGINE WARM again');
    // B5: the full-load hold
    const at = 5000000;
    const f = [at, at + 6000, at + 6001, at - 1].map((t) => A.autoState({}, t, t, { oil: 90, fullLoadAt: at }).full);
    ok(J(f) === J([true, true, false, false]), 'B5 fullLoadAt t: full at t, t + 6000; not at t + 6001 nor before it', J(f));
    const tyre = { hud: 'TYRE FL 2.1/2.5' };
    const b6 = S({}, 0, { oil: 90, runText: '0-100 4.93 · NEW BEST', tyre });
    ok(b6.line === '0-100 4.93 · NEW BEST', 'B6 a run and a tyre at once: the run first', J(b6));
    const b7 = S({}, 0, { oil: 90, tyre });
    ok(b7.line === 'TYRE FL 2.1/2.5', 'B7 only the tyre: «TYRE FL 2.1/2.5»', J(b7));
    m = {};
    const b8 = [S(m, 0, { demo: true, oil: 40 }), S(m, 200000, { demo: true, oil: 90 }), S(m, 210000, { demo: true, oil: 90 })];
    ok(b8[0].cold && !b8[1].cold && !b8[1].line && !b8[2].line, 'B8 demo data: cold by its values, nothing latched, no ENGINE WARM', J(b8));
    let threw = null, b9 = [];
    try {
        b9 = [A.autoState(null, NaN, 'x', { oil: 'a', gbox: {}, fullLoadAt: {}, runText: 5, tyre: 7, seq: 'q' }), A.autoState(undefined, undefined, undefined, undefined),
            A.autoState({}, 1, 1, 'garbage'), A.autoState('m', Infinity, -Infinity, { tyre: { hud: 3 } })];
    } catch (e) { threw = e; }
    ok(!threw && b9.every((x) => x && x.cold === false && x.full === false && x.line === ''), 'B9 garbage in: no throw, nothing shown', J([String(threw), b9]));
    ok(J(Object.keys(b1)) === J(['cold', 'full', 'line']), 'B9 the answer is { cold, full, line }: no tyre field (no tyre icon, K-1)', J(Object.keys(b1)));
}

/* ---------------- C. the engine ---------------- */
async function stepAside(size, tag) {
    HUD_SIZE = size;
    const E = await engine();
    const h = E.hud;
    try {
        oil(E, 40);
        await clock.tick(400);
        const c1 = [h.activeName, layers(h), vis(h, 'oil_bar'), vis(h, 'oil_icon'), vis(h, 'oil'), vis(h, 'lights'), vis(h, 'gear')];
        ok(c1[0] === 'auto' && c1[1] > 0 && c1[2] === true && c1[3] === true && c1[4] === '40°' && c1[5] === false && c1[6] === '',
            tag + ' C1 Auto ' + size + ', no Maps on cluster, oil 40: built; the oil can, bar and «40°» shown, the lights and the gear hidden', J(c1));
        // C2: route_soon heard: every layer dropped in that very call
        h.wocPeer = peer(st({ hud_why: 'route_soon' }));
        const refs = h._layerRefs().map((r) => r.c), n0 = DROPS.length;
        h._wocCheck();
        const dropped = DROPS.slice(n0);
        const all = h._layerRefs().length === 0 && dropped.length >= refs.length && refs.length > 0;
        ok(all && h.activeName === 'off' && h.wocHeld === true && /off: Maps on cluster's map has the HUD while a route runs; it comes back without a route$/.test(h.statusText()) &&
            E.logs.some((l) => /smart HUD: Maps on cluster's map has the HUD while a route runs: nothing drawn/.test(l)),
        tag + ' C2 route_soon and _wocCheck(): every layer (' + refs.length + ') dropped in that call, nothing drawn, the status line says why', J([dropped.length, h.activeName, h.statusText()]));
        // C3: the map up, lost, shared: nothing more rebuilt or drawn
        const r0 = E.rebuilds(), d0 = DROPS.length;
        for (const why of ['', 'stream_lost', 'shared']) { h.wocPeer.waze.st = st({ hud_why: why }); h._wocCheck(); await clock.tick(1100); }
        ok(E.rebuilds() === r0 && DROPS.length === d0 && layers(h) === 0 && h.activeName === 'off', tag + ' C3 then \'\', stream_lost, shared: 0 layers, 0 rebuilds', J([E.rebuilds() - r0, layers(h)]));
        // C4: no route: Auto again
        h.wocPeer.waze.st = st({ hud_why: 'no_route' });
        h._wocCheck();
        await clock.tick(400);
        ok(h.activeName === 'auto' && layers(h) > 0 && h.wocHeld === false && E.logs.some((l) => /smart HUD: no route: the HUD is ours again/.test(l)), tag + ' C4 no_route: Auto built again', J([h.activeName, layers(h)]));
        return E;
    } catch (e) { E.stop(); throw e; }
}

async function clocks(size, tag) {
    HUD_SIZE = size;
    const E = await engine();
    const h = E.hud;
    try {
        const T0 = now;
        h.drive.mono = () => 5000000 + (now - T0);           // a steady clock nowhere near Date.now()
        let at = null;
        h.loadPeer = { fullLoadAt: () => at };
        oil(E, 40);
        await clock.tick(400);
        at = h.drive.mono();
        await clock.tick(400);
        const on = [vis(h, 'lights'), vis(h, 'gear') !== '', vis(h, 'oil_bar'), vis(h, 'oil_icon'), vis(h, 'oil')];
        await clock.tick(6100);
        const off = [vis(h, 'lights'), vis(h, 'gear'), vis(h, 'oil_bar'), vis(h, 'oil_icon'), vis(h, 'oil')];
        ok(on[0] === true && on[1] && on[2] === false && on[3] === false && on[4] === '' && off[0] === false && off[1] === '' && off[2] === true && off[3] === true && off[4] === '40°',
            tag + ' C9 the probe\'s stab in the steady clock (5 000 000 ms, not Date.now()): the lights and the gear, the oil hidden; 6.1 s on: back to the oil', J([on, off]));
        // C9b: the wall clock set back an hour mid-drive: Auto still worked out within 250 ms of the steady clock (the oil
        // warm: the can and the bar go), a stab by the probe's time lights the lights (the layers' own visibility; a text's
        // repaint waits on the wall clock in every layout, hud.js _update: not Auto's)
        wallShift -= 3600000;
        oil(E, 90);
        await clock.tick(300);
        const a = h._autoNow(), warm = [vis(h, 'oil_bar'), vis(h, 'oil_icon'), a && a.cold];
        at = h.drive.mono();
        await clock.tick(300);
        const stab = [vis(h, 'lights'), h._autoNow() && h._autoNow().full];
        wallShift += 3600000;
        ok(warm[0] === false && warm[1] === false && warm[2] === false && stab[0] === true && stab[1] === true,
            tag + ' C9b Date.now() an hour back: within 300 ms Auto worked out again (oil warm: the can and the bar go), a stab lights the lights', J([warm, stab]));
    } finally { E.stop(); }
}

async function engineChecks() {
    // C1-C4, 480x240 then 800x480 (C13)
    let E = await stepAside('480x240', '480x240');
    const h = E.hud;
    // C5: the switch-off guard's 8 keeps the layers up, and stepping aside drops them all the same
    oil(E, 40);
    await clock.tick(300);
    h.vstate.hold = () => true; h.vstate.drop = () => false; h.vstate.text = () => '8';
    h._vehicleState();
    await clock.tick(300);
    const kept = layers(h) > 0 && h.activeName === 'auto';
    h.wocPeer.waze.st = st({ hud_why: 'route_soon' });
    h._wocCheck();
    const c5 = [kept, layers(h), h.activeName];
    delete h.vstate.hold; delete h.vstate.drop; delete h.vstate.text;
    h.wocPeer.waze.st = st({ hud_why: 'no_route' }); h._wocCheck();
    await clock.tick(300);
    ok(c5[0] && c5[1] === 0 && c5[2] === 'off', '480x240 C5 vehicle state 8 keeps the layers up; route_soon drops them all the same', J(c5));
    // G1 / G2: the cameras' window
    const g2 = h.camsCanShow();
    h.wocPeer.waze.st = st({ hud_why: 'route_soon' }); h._wocCheck();
    const g1 = h.camsCanShow();
    h.wocPeer.waze.st = st({ hud_why: 'no_route' }); h._wocCheck();
    await clock.tick(300);
    ok(J(g1) === J({ ok: false, why: 'wocHeld' }), 'G1 camsCanShow() while stepped aside: { ok: false, why: \'wocHeld\' } (not \'off\')', J(g1));
    ok(g2.ok === true && g2.id === 'auto' && g2.name === 'Auto', 'G2 camsCanShow() on Auto: ok, name Auto, id auto', J(g2));
    E.stop();
    E = await stepAside('800x480', '800x480 (C13)');
    E.stop();
    // C6: the HUD's own switch off: smart mode never draws
    HUD_SIZE = '480x240';
    E = await engine({ h_on: false });
    E.hud.wocPeer = peer(st({ hud_why: 'no_route' }));
    E.hud._wocCheck(); await clock.tick(300);
    const c6a = [layers(E.hud), E.hud.activeName];
    E.hud.wocPeer.waze.st = st({ hud_why: 'route_soon' }); E.hud._wocCheck();
    E.hud.wocPeer.waze.st = st({ hud_why: 'no_route' }); E.hud._wocCheck(); await clock.tick(300);
    ok(c6a[0] === 0 && c6a[1] === 'off' && layers(E.hud) === 0 && E.hud.wocHeld === false, 'C6 «HUD» off (h_on false), no_route, route_soon, no_route: 0 layers, never stepping aside', J([c6a, layers(E.hud)]));
    E.stop();
    // C7: Daily in route: Daily, nothing, nothing, Daily
    E = await engine({ h_hudLayout: 'daily' });
    E.hud.wocPeer = peer(st({ hud_why: 'no_route' }));
    const seen = [];
    for (const why of ['no_route', 'route_soon', '', 'no_route']) { E.hud.wocPeer.waze.st = st({ hud_why: why }); E.hud._wocCheck(); await clock.tick(300); seen.push(E.hud.activeName + ':' + (layers(E.hud) > 0)); }
    ok(J(seen) === J(['daily:true', 'off:false', 'off:false', 'daily:true']), 'C7 Daily, «Только с маршрутом»: no_route Daily, route_soon nothing, \'\' nothing, no_route Daily', J(seen));
    E.stop();
    // C8: Daily, always: never taken down; the cluster's engine never steps aside (HM17)
    E = await engine({ h_hudLayout: 'daily' });
    E.hud.wocPeer = peer(st({ hud_map_when: 'always', hud_why: '' }));
    const d0 = DROPS.length, r0 = E.rebuilds();
    for (const why of ['no_route', 'route_wait', 'route_soon', '', 'shared', 'stream_lost', 'frozen']) { E.hud.wocPeer.waze.st = st({ hud_map_when: 'always', hud_why: why }); E.hud._wocCheck(); await clock.tick(300); }
    ok(DROPS.length === d0 && E.rebuilds() === r0 && E.hud.activeName === 'daily' && E.hud.wocHeld === false, 'C8 Daily, «Всегда», every hud_why: never taken down (as 0.33)', J([DROPS.length - d0, E.rebuilds() - r0]));
    E.stop();
    const P = await engine({}, { panel: true });
    P.hud.wocPeer = peer(st({ hud_why: 'route_soon' }));
    if (P.hud.waze) P.hud.waze.st = st({ hud_why: 'route_soon' });
    const pd = DROPS.length, pn = P.hud.activeName;
    P.hud._wocCheck();
    await clock.tick(300);
    ok(pn === 'track' && P.hud.activeName === 'track' && DROPS.length === pd && P.hud.wocHeld === false, 'C8 the cluster\'s engine with route_soon around: Track stays, nothing dropped (the HUD engine only)', J([pn, P.hud.activeName, DROPS.length - pd]));
    P.stop();
    // C9, C9b: 480x240 and 800x480
    await clocks('480x240', '480x240');
    await clocks('800x480', '800x480 (C13)');
}

/* C10 and G3: the event line */
async function eventLine() {
    HUD_SIZE = '480x240';
    const runs = new FakeRuns();
    const E = await engine({}, { runs });
    const h = E.hud;
    try {
        oil(E, 90);
        h.wocPeer = peer(st({ hud_why: 'no_route' }), null);
        await clock.tick(400);
        const none = vis(h, 'event');
        runs.c = { k: '0-100', t: 4.93, q: 'ok', best: 'new', prev: 5.02 };
        await clock.tick(400);
        const run = vis(h, 'event'), green = String(h.widgets.get('event').last).indexOf(VERDICT_GREEN) >= 0;
        runs.c = null;
        h.wocPeer.tyreWatch = { note: () => ({ kind: 'tyres', hud: 'TYRE FL 2.1/2.5' }) };
        await clock.tick(400);
        const tyre = vis(h, 'event'), tyreGreen = String(h.widgets.get('event').last).indexOf(VERDICT_GREEN) >= 0;
        h.wocPeer.tyreWatch = null;
        ok(none === '' && run === '0-100 4.93 · NEW BEST' && green && tyre === 'TYRE FL 2.1/2.5' && !tyreGreen,
            'C10 the event line: nothing; the run «0-100 4.93 · NEW BEST» in the new best\'s green ("runTone"); the tyre «TYRE FL 2.1/2.5» in its own colour', J([none, run, green, tyre, tyreGreen]));
        // the warm-up after a cold start: ENGINE WARM (the gearbox not heard: the oil decides 120 s after its first reading)
        h.driveSeq = (h.driveSeq || 0) + 1;
        oil(E, 40);
        await clock.tick(1000);
        oil(E, 85);
        let warm = '';
        for (let i = 0; i < 130 && warm !== A.WARM_LINE; i++) { await clock.tick(1000); warm = vis(h, 'event'); }
        ok(warm === A.WARM_LINE, 'C10 a cold start warming up: «ENGINE WARM» on the event line', warm);
        // C14: a turn in the directions empties the line ("navHide")
        runs.c = { k: '0-100', t: 4.93, q: 'ok', best: 'no', prev: 4.88 };
        await clock.tick(400);
        const before = vis(h, 'event');
        h.navShown = true;
        h._update(h.widgets.get('event'), Date.now(), true);
        const under = vis(h, 'event');
        h.navShown = false;
        h._update(h.widgets.get('event'), Date.now(), true);
        ok(before === '0-100 4.93 · BEST 4.88' && under === '' && vis(h, 'event') === before, 'C14 a turn shown in the directions: the event line empty ("navHide"), back after', J([before, under]));
        // G3: the speed camera's pill in our directions window (cams_show.js route own): the line empty while it shows
        const svc = { st: { v: 1, seq: 1, on: true, cam: { kind: 'fixed', phase: 'ahead', m: 350, warn: 500, len: 0, drS: 0, lim: 60, q: 2, dir: true, unofficial: false, cc: 'RS' }, sec: null, speed: 50 },
            status() { return svc.st; }, view() { return null; } };
        const vals = { camsOn: true, camsWhere: 'both', camsTol: 5 };
        const set = { get: (k) => vals[k], set() {}, onChange() { return () => {}; } };
        const show = new CamsShow({ cams: svc, settings: set, log: { info() {}, warn() {}, error() {}, debug() {} }, extras: null, pageText: PT,
            hooks: { stage: () => 'D', demo: () => false, waze: () => null, hud: () => h.camsCanShow() } });
        h.cams = show;
        let pill = false, line = null;
        for (let i = 0; i < 10 && !(pill && line === ''); i++) { await clock.tick(250); pill = !!show.pill() && h.navShown === true; line = vis(h, 'event'); }
        h.cams = null;
        await clock.tick(600);
        ok(pill && line === '' && vis(h, 'event') === before, 'G3 Auto with the camera\'s pill in the directions window: the event line empty while it shows (HD14, R25), back after', J([pill, line, vis(h, 'event')]));
    } finally { E.stop(); }
}

/* C11: the real waze.js, main.js's onHud; the claim timer's fallback */
async function wazeHook() {
    HUD_SIZE = '480x240';
    const file = process.env.WAZE_STATUS;
    const write = (o) => { fs.writeFileSync(file + '.tmp', JSON.stringify(Object.assign({ state: 'idle', target: 'map', reason: '', cluster: 0, hud: 1, hud_state: 'off', hud_map_when: 'route', hud_card: 'no_map', hud_cam: 'absent' }, o))); fs.renameSync(file + '.tmp', file); };
    const run = async (withHook) => {
        write({ hud_why: 'no_route' });
        const E = await engine();
        const h = E.hud;
        const logs = [];
        const wz = new Waze({}, { info: (s) => logs.push(s), warn: (s) => logs.push(s), error: (s) => logs.push(s) }, () => {});
        h.wocPeer = { waze: wz, tyreWatch: null };
        if (withHook) wz.onHud = () => { if (h.wocPeer) h._guard('smart HUD', () => h._wocCheck()); };      // as main.js
        clearInterval(h.claimTimer);                                                                       // the fallback stopped
        wz.start();
        for (let i = 0; i < 15; i++) { await clock.tick(100); await realWait(3); await flush(); }
        const built = h.activeName === 'auto' && layers(h) > 0;
        const t0 = now;
        write({ hud_why: 'route_soon' });
        let at = null;
        for (let i = 0; i < (withHook ? 20 : 20); i++) {
            await clock.tick(100); await realWait(4); await flush(); await realWait(2); await flush();
            if (at === null && layers(h) === 0) at = now - t0;
        }
        return { E, h, wz, built, at };
    };
    const a = await run(true);
    ok(a.built && a.at !== null && a.at <= 1200 && a.h.activeName === 'off', 'C11a the real waze.js with main.js\'s onHud, the claim timer stopped: route_soon written, every layer gone within 1.2 s (' + a.at + ' ms)', J([a.built, a.at]));
    a.wz.stop(); a.E.stop();
    const b = await run(false);
    ok(b.built && b.at === null && b.h.activeName === 'auto' && layers(b.h) > 0, 'C11b without onHud and without the claim timer: in 2 s nothing taken down (the quick way is onHud)', J([b.built, b.at]));
    b.h._hudClaim();
    ok(layers(b.h) === 0 && b.h.activeName === 'off', 'C11c then the claim timer\'s _hudClaim(): down in that call (the fallback)', J([layers(b.h), b.h.activeName]));
    b.wz.stop(); b.E.stop();
    // main.js wires it so (its source): onHud on the cluster's waze.js, loadPeer, its reset when the probe fails to start
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = (s) => src.indexOf(s);
    ok(at('cluster.waze.onHud = () => { if (hud.wocPeer) hud._guard(\'smart HUD\', () => hud._wocCheck()); };') > at('hud.wocPeer = cluster;') && at('hud.wocPeer = cluster;') > 0 &&
        at('if (hud && probe) hud.loadPeer = probe;') > 0 && at('if (engines[1].hud) engines[1].hud.loadPeer = null;') > at('probe = null;\n            if (engines[1].hud)') - 1 &&
        /auto: 'cold oil · lights at full throttle · runs · tyres'/.test(src), 'main.js: onHud on the cluster\'s waze.js after wocPeer, loadPeer, loadPeer null when the probe fails, look.tags.auto');
}

/* C15 (K-8): the vehicle state, vehHeld, the status line and the page's phrase */
async function vehicleHeld() {
    HUD_SIZE = '480x240';
    const E = await engine({}, {});
    const h = E.hud;
    try {
        h.wocPeer = peer(st({ hud_why: 'no_route' }));
        // the car switching off (drop) takes the layers down, then its state 8 (hold): vehHeld, nothing drawn
        h.vstate.hold = () => true; h.vstate.drop = () => true; h.vstate.text = () => '8';
        h._rebuild();
        h.vstate.drop = () => false;
        h._rebuild();
        await clock.tick(200);
        const a = [h.activeName, h.vehHeld, /paused: the car is off/.test(h.statusText())];
        h.wocPeer.waze.st = st({ hud_why: 'route_soon' });
        h._wocCheck();
        h._rebuild();
        const mid = h.statusText();
        // the page's phrase (page_status.js, step 4 and step 6), Russian
        const phrase = () => {
            i18n.forceLanguage('ru');
            try {
                const p = { live: [{ id: 'hud', hud: h }], order: ['hud'], E: { hud: { id: 'hud', hud: h } }, get: (e, k) => e.hud.setting(k), themeName: (e, v) => PT.themeName(e.id, v), mapInfo: () => ({ ok: true, text: '' }) };
                const ps = Object.create(PageStatus.prototype);
                Object.assign(ps, { p, waitSince: {}, sockThere: true, tasks: () => [] });
                return ps.phrase({ tasks: false });
            } finally { i18n.forceLanguage('en'); }
        };
        // C15b: state 8 still on while the map has the HUD (vehHeld and wocHeld both true): step 4 skips wocHeld (K-8)
        const phMid = phrase();
        ok(h.vehHeld === true && h.wocHeld === true && h.activeName === 'off' && phMid.text === 'Всё работает' && phMid.tail === '· HUD: карта',
            'C15b state 8 still on and route_soon (vehHeld and wocHeld both true): the phrase «Всё работает · HUD: карта», not «Машина выключена…»', J([h.vehHeld, h.wocHeld, phMid]));
        delete h.vstate.hold; delete h.vstate.drop; delete h.vstate.text;
        h._vehicleState();
        await clock.tick(200);
        const s = h.statusText();
        const ph = phrase();
        ok(a[0] === 'off' && a[1] === true && a[2] && /off: Maps on cluster's map has the HUD while a route runs/.test(mid) && h.vehHeld === false && /off: Maps on cluster's map has the HUD while a route runs/.test(s) &&
            ph.text === 'Всё работает' && ph.tail === '· HUD: карта', 'C15 state 8 (vehHeld), then route_soon: the status says the map (not «the car is off»); the state gone: vehHeld false, the phrase «Всё работает · HUD: карта»',
            J([a, mid, h.vehHeld, s, ph]));
        // C15c (final review F-owner-1): the route runs and the map went (stream_lost): BMW's own HUD, so not «HUD: карта»
        h.wocPeer.waze.st = st({ hud_why: 'stream_lost' });
        h._wocCheck();
        const lost = phrase();
        h.wocPeer.waze.st = st({ hud_why: '' });
        h._wocCheck();
        const up = phrase();
        ok(h.wocHeld === true && h.activeName === 'off' && lost.tone === 'map' && lost.text === 'Всё работает, кроме карты: пропала карта телефона' && !lost.tail &&
            up.tone === 'ok' && up.tail === '· HUD: карта', 'C15c a route whose map is lost (stream_lost): the phrase «Всё работает, кроме карты: пропала карта телефона» (amber), not «· HUD: карта»; the map back: «· HUD: карта»',
        J([lost, up]));
    } finally { E.stop(); }
}

/* C17 (final review F-car-1): the HUD's own switch turned on mid-route (the card's switch, or «Поставить «Авто»»: the
   layout, then on) draws nothing over the map, not even until the claim timer's next tick; C18 wocMapNow() */
async function switchOnMidRoute() {
    HUD_SIZE = '480x240';
    for (const how of ['the switch', '«Поставить «Авто»»']) {
        const E = await engine({ h_hudLayout: 'daily', h_on: true });
        const h = E.hud;
        try {
            h.wocPeer = peer(st({ hud_why: '' }));           // Maps on cluster's map on the HUD for a route
            h._wocCheck();
            await clock.tick(300);
            const a = [h.activeName, layers(h), h.wocHeld];
            E.store.set('h_on', false);
            await clock.tick(2100);                            // claim ticks with the switch off: the flag goes false
            const b = [h.activeName, layers(h), h.wocHeld];
            const d0 = DROPS.length;
            if (how !== 'the switch') E.store.set('h_hudLayout', 'auto');
            E.store.set('h_on', true);                          // no tick in between: the claim timer has not run
            const c = [h.activeName, layers(h), h.wocHeld, h.camsCanShow().why];
            await clock.tick(1100);
            const d = [h.activeName, layers(h), h.wocHeld, DROPS.length - d0];
            ok(a[0] === 'off' && a[1] === 0 && a[2] === true && b[0] === 'off' && b[2] === false && c[0] === 'off' && c[1] === 0 && c[2] === true && c[3] === 'wocHeld' &&
                d[0] === 'off' && d[1] === 0 && d[2] === true && d[3] === 0, 'C17 the map on the HUD, the HUD switched off and on by ' + how + ': nothing of ours drawn at once or after (never two on the HUD), the cameras\' window \'wocHeld\'',
            J([a, b, c, d]));
        } finally { E.stop(); }
    }
    const E = await engine({ h_hudLayout: 'daily' });
    const h = E.hud;
    try {
        h.wocPeer = peer(st({ hud_why: 'no_route' }));
        const got = [];
        for (const why of ['no_route', 'route_soon', '', 'stream_lost', 'slot_stock', 'no_route']) { h.wocPeer.waze.st = st({ hud_why: why }); h._wocCheck(); await clock.tick(300); got.push(h.wocMapNow()); }
        const want = [null, { now: 'coming', why: 'route_soon', others: '' }, { now: 'up', why: '', others: '' }, { now: 'lost', why: 'stream_lost', others: '' }, { now: 'lost', why: 'slot_stock', others: '' }, null];
        ok(J(got) === J(want), 'C18 wocMapNow(): null with no route, coming (route_soon), up (\'\'), lost (stream_lost, slot_stock) with the code, null again', J(got));
    } finally { E.stop(); }
}

/* C14 and C16: the two layouts, the strings in their fonts */
function layoutsAndFonts() {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(APP, 'hud', 'layouts', f), 'utf8'));
    const L = [['auto@480x240.json', read('auto@480x240.json')], ['auto.json', read('auto.json')]];
    L.forEach((x) => {
        const ws = x[1].widgets || [], nav = ws.find((w) => w.type === 'nav'), ev = ws.find((w) => w.id === 'event');
        const icons = ws.filter((w) => w.type === 'icon').map((w) => w.id);
        ok(nav && nav.w >= 150 && nav.h >= 57 && nav.nearOnly === true && nav.toggle === '!navDirections=off' && ev && ev.navHide === true && J(icons) === J(['oil_icon']) &&
            J(hudFit.overlaps(ws)) === '[]', 'C14 ' + x[0] + ': the directions at least 150x57, "nearOnly", off with «Подсказки поворотов: выкл.»; the event line "navHide"; one icon (oil); no image over another',
        J([nav, icons, hudFit.overlaps(ws)]));
    });
    // C16: every event string in each layout's event font, and the 0-100 / 80-120 ones under 10 s within its width
    const strs = [];
    ['0-100', '80-120'].forEach((k) => {
        [{ q: 'ok', best: 'new', prev: 5.02 }, { q: 'ok', best: 'no', prev: 4.88 }, { q: 'ok', best: 'first', prev: null }, { q: 'low', best: 'no', prev: 4.8 }].forEach((e) => {
            [4.93, 9.99, 3.1].forEach((t) => strs.push([Runs.hudText(Object.assign({ k, t }, e)), true]));
        });
    });
    strs.push([Runs.hudText({ k: '80-120', t: 3.1, q: 'ok', best: 'no', prev: 3.02 }), true]);
    ['FL', 'FR', 'RL', 'RR'].forEach((c) => { strs.push(['TYRE ' + c + ' 2.1/2.5', true]); strs.push(['TYRE ' + c + ' 30/36', true]); });
    strs.push([A.WARM_LINE, true]);
    const bad = [];
    L.forEach((x) => {
        const ev = (x[1].widgets || []).find((w) => w.id === 'event');
        strs.forEach((s) => {
            if (hudText.fold(s[0], ev.font) !== s[0]) bad.push(x[0] + ' fold «' + s[0] + '» -> «' + hudText.fold(s[0], ev.font) + '»');
            const w = hudText.measure(s[0], ev.font, ev.spacing || 0);
            if (s[1] && w > ev.w) bad.push(x[0] + ' «' + s[0] + '» ' + Math.ceil(w) + ' px > ' + ev.w);
        });
    });
    const sample = ['0-100 4.93 · NEW BEST', '80-120 3.10 · BEST 3.02', 'TYRE RR 2.1/2.5', 'ENGINE WARM'].map((s) => s + ' ' + Math.ceil(hudText.measure(s, 'label@15', 1)));
    ok(!bad.length, 'C16 ' + strs.length + ' event lines (runs, tyres in bar and psi, ENGINE WARM): every character in label@15 / label (none folded), each within the line\'s width', bad.slice(0, 6).join('; '));
    info('C16 widths in label@15 with spacing 1', sample.join(', '));
}

/* D. sig_probe.fullLoadAt() */
function probeLoad() {
    const p = new SigProbe(null);
    const d1 = p.fullLoadAt();
    p.gearAt = -Infinity; p.stabAt = -Infinity; p.tqHist = []; p.rpm = 3000; p.boost = 120;
    p.tq = 300; p.tqPct = 96;
    p._fullLoad(10000);
    const d2 = p.fullLoadAt();
    p._fullLoad(10050);
    p._fullLoad(10100);
    const d3 = p.fullLoadAt();
    p.tq = 100; p.tqPct = 30;
    p._fullLoad(10150);
    const ended = p.stab && p.stab.active === false;
    p._fullLoad(10200); p._fullLoad(10500);
    const d4 = p.fullLoadAt();
    let threw = null, d5 = null;
    try { p.loadAt = 'x'; d5 = p.fullLoadAt(); p.loadAt = 10150; } catch (e) { threw = e; }
    try { if (p.stab && p.stab.timer) clearTimeout(p.stab.timer); } catch (e) { /* none */ }
    ok(d1 === null, 'D1 fullLoadAt() before any stab: null', J(d1));
    ok(d2 === 10000, 'D2 at the stab\'s start: its time (the steady ms it was given)', J(d2));
    ok(d3 === 10100, 'D3 while the stab lasts: the last full-load sample\'s time', J(d3));
    ok(ended && d4 === 10150, 'D4 the stab over (under 70 % of its peak): the time stays its last sample\'s', J([ended, d4]));
    ok(!threw && d5 === null, 'D5 never throws (a bad value: null)', J([String(threw), d5]));
}

/* E. the tyre card's line for the HUD */
function tyreLine() {
    const mk = () => new tyres.Watch({ file: path.join(TMP, 'tyre_' + Math.random().toString(36).slice(2) + '.json'), log: { info() {}, warn() {} } });
    const corners = (fl, fr) => ({ FL: { tgt: 2.5, p: fl, t: 20 }, FR: { tgt: 2.5, p: fr, t: 20 }, RL: { tgt: 2.5, p: 2.5, t: 20 }, RR: { tgt: 2.5, p: 2.5, t: 20 } });
    const card = (psi, c) => { const w = mk(); w.tick(Date.now(), { seq: 1, tripMs: 120000, demo: false, blocked: false, psi, corners: c }); return w.note(Date.now()); };
    const bar = card(false, corners(2.1, 2.5)), psi = card(true, corners(2.1, 2.5)), worst = card(false, corners(2.3, 2.0));
    ok(bar && bar.hud === 'TYRE FL 2.1/2.5', 'E1 bar: «TYRE FL 2.1/2.5» (a dot, as the HUD\'s numbers)', J(bar));
    ok(psi && psi.hud === 'TYRE FL 30/36', 'E2 psi: «TYRE FL 30/36»', J(psi));
    ok(worst && worst.hud === 'TYRE FR 2.0/2.5', 'E3 the worst tyre', J(worst));
    ok(bar && bar.head === 'ШИНЫ' && bar.title === 'Давление ниже нормы' && bar.sub === 'Передняя левая: 2,1 из 2,5 бар' && psi.sub === 'Передняя левая: 30 из 36 psi',
        'E4 the card\'s Russian fields as before', J([bar, psi]));
}

/* F. waze.js: hud_map_when, onHud */
async function wazeFields() {
    const m = (j) => Waze._mapOf(j);
    ok(m({ hud_map_when: 'route' }).hud_map_when === 'route' && m({ hud_map_when: 'always' }).hud_map_when === 'always', 'F1 hud_map_when kept (route, always)');
    ok(m({ hud_map_when: 'routeroute-long' }).hud_map_when === 'routerou', 'F2 cut to 8 characters', m({ hud_map_when: 'routeroute-long' }).hud_map_when);
    ok(m({}).hud_map_when === '' && m({ hud_map_when: 1 }).hud_map_when === '' && m({ hud_map_when: { x: 1 } }).hud_map_when === '', 'F3 \'\' without the field or not a string');
    ok(m({ hud_cam: 'on', hud_map_when: 'route' }).hud_cam === 'on' && m({}).hud_cam === null, 'F4 hud_cam kept as before (null without it)');
    const wz = new Waze({}, { info() {}, warn() {}, error() {} }, () => {});
    let n = 0;
    wz.onHud = () => { n++; };
    const base = { state: 'idle', target: 'map', reason: '', cluster: 0, hud: 1, hud_state: 'off', hud_why: 'no_route', hud_map_when: 'route', hud_x: 0, hud_cam: 'absent' };
    const seq = [[{}, 1], [{}, 0], [{ hud_x: 10 }, 0], [{ hud_cam: 'stale' }, 0], [{ hud_why: 'route_soon' }, 1], [{ hud_why: 'route_soon', hud_map_when: 'always' }, 1], [{ hud: 0, hud_map_when: 'always', hud_why: 'off' }, 1]];
    const got = [];
    for (const x of seq) { const n0 = n; wz._update(Waze._statusOf(Object.assign({}, base, x[0]))); await flush(); got.push(n - n0); }
    ok(J(got) === J(seq.map((x) => x[1])), 'F5 onHud once a change of hud, hud_why or hud_map_when; not for hud_x, not for hud_cam, not for the same line', J(got));
}

(async () => {
    const parts = [['A', partA], ['B', partB], ['C', engineChecks], ['C10', eventLine], ['C11', wazeHook], ['C15', vehicleHeld], ['C17', switchOnMidRoute], ['C16', layoutsAndFonts],
        ['D', probeLoad], ['E', tyreLine], ['F', wazeFields]];
    for (const p of parts) {
        try { await p[1](); } catch (e) { ok(false, p[0] + ' ran through', (e && e.stack || String(e)).split('\n').slice(0, 4).join(' | ')); }
    }
    ok(!problems.length, 'no error logged by the engines, no timer threw', problems.slice(0, 6).join(' | '));
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
