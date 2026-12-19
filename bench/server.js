'use strict';
/**
 * Bench: a stand-in for cluster-render on the Mac, for the apps that draw through it.
 *
 *   node bench/server.js [app_id]   opens http://localhost:8078 (Cat Clusters Studio; the engineer page is /engineer)
 *
 * Cat Clusters Studio (bench/studio/, its contract bench/studio/API.md): the page at / for the driver, in Russian.
 * The server builds the app without blocking (the page says «Собирается…»), starts bench/fake-waze.js itself, opens
 * the browser (BENCH_NO_OPEN=1: not), and keeps the studio's situation, toggles and theme edits (bench/studio/routes.js),
 * replaying them to a restarted app. Every POST must be application/json from this server's own page or from curl
 * (no Origin) (bench/studio/lib/security.js).
 *
 * app_id: cat_clusters (the default). It runs two engines in one process, the 1920x720 cluster (target panel) and
 * the 800x480 HUD (target hud), and both draw here at once, each under its own hello name. The page shows either
 * target or both (its "view" control, ?view=panel|hud|both); the hello lists the targets the app.json config names.
 * The service's limits are modelled as cluster-render 0.4.2 and newer has them (compositor.h CompositorLimits):
 * 64 layers per connection and 96 across every connection, refused with "too many layers", and 16 MiB of pixel
 * memory with each image counted twice, all always on and shared by both engines as on the car. BENCH_LAYER_CAP
 * adds a lower per-connection cap that only parks layers (off by default; see bench/README.md).
 *
 * - Listens on a Unix socket speaking cluster-render protocol v1 (the framing
 *   and ops the vendored client sends: u32 LE length, u8 type 'J'/'F'/'M').
 * - Builds the app with the kit (kit/tools/build.py, the build the Store runs on the car),
 *   then runs the built dist/ in the kit's stubbed head unit (bench/run-app.js), pointed at
 *   that socket. The center-screen settings go through the stub's RHMI components.
 * - Streams every layer, pixel push and uniform to a browser page that draws
 *   the app's targets. Effect layers run the app's real GLSL shader in
 *   WebGL. Layers stack by class, then z, as cluster-render orders them.
 * - Rebuilds and restarts the app when a file under its apps/<id>/, shared/ or kit/ changes. A layout
 *   saved into bench/.data/<id>/<target>/layouts/ (an engine's data-folder override: panel or hud) is left
 *   to that engine's own fs.watch, so that path gets tested too.
 * - Flags protocol mistakes (bad sizes, unknown refs, ops before hello) in
 *   the log instead of silently drawing something.
 *
 * - BENCH_HUD=800x480 (default) or 480x240: the size of target hud, as cluster-render says it in its hello
 *   ("hud:480x240,map:1088x480,panel:1920x720"): a G-series HUD (800x480, slot 0x323) or the F-series HUD of an F40
 *   (480x240, slot 0x373; docs/F_SERIES_HUD.md). POST /api/bench/hud {size} switches it live: like cluster-render when
 *   it moves the HUD, the bench closes every client with anything on hud (or with nothing yet after its hello), and
 *   they connect again with the new size in their hello. The value lives until the server stops.
 * - BENCH_HOST_LAYERS=1: the hello says host_layers 1 and the bench takes "host" with "into" and "unhost" (PROTOCOL.md
 *   "Hosting from layers", cluster-render 0.8.2): a host is live while a layer of its connection is drawn over its rect,
 *   and the bench sends the "hosting" and "host" events. With WAZE_STATUS set it writes "hosted" (1 or 0) next to that
 *   status file, so bench/fake-waze.js says "hosted": 1 like waze-on-cluster 0.14.5 does. The pages draw a stand-in
 *   phone map in the hosted rect while the fake shows its map (0.28.0: the scene's bmw.map, phoneMap).
 *
 * - BENCH_FAKE_ALERT=<name>: one fixed BMW warning in the cluster theme, without the demo (layout screenshots):
 *   collision, prewarning, pedestrian, animal, cross, cross_right, wheel, evade, takeover, cc_amber, cc_red, or a step id
 *   of shared/alerts_demo.js. POST /api/bench/alert {alert: '<name>' | ''} changes it live (kept for app restarts).
 *   run-app.js puts it behind the car's own warnings and the demo; nothing of it is in the app.
 * - BENCH_FAKE_CAM=<preset> (0.33.0): one speed camera in the app's camera service (run-app.js CAM_PRESETS: point_n,
 *   point_a, point_r, nolimit, red_light, avg_ahead, avg_n, avg_r, zone_ahead, zone, circle, mobile, unofficial,
 *   estimate, ticket). POST /api/bench/cam {cam: '<preset>' | ''} changes it live (kept for app restarts).
 * - POST /alerts-demo {play, at: s, step: index | id} (and the studio's POST /api/alerts-demo): the page's "Show BMW
 *   warnings" demo (shared/alerts_demo.js) on the cluster, at a step or second for screenshots. It starts only parked
 *   with the lever in P: the studio's route parks the car for it (speed 0, gear 0 = P); this one takes the signals as
 *   they are (manual gear 0 is P; the demo mode feeds no lever: 'notP').
 *
 * Bench only, never shipped to the car. No dependencies beyond Node.
 * The app runs on Node 8.16.2 (the car's version) from .cache/node8 when it's
 * there; BENCH_NODE=/path/to/node overrides.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { fork, execFile } = require('child_process');

// The studio's defaults (bench/studio/API.md §1), set before anything reads them, each only when unset: the fake Waze on
// Cluster in bench/.data/waze (the server starts it itself then) and cluster-render's hosting from layers.
// A second bench on another BENCH_PORT gets a folder of its own, so the two fakes don't share one socket and status file.
// BENCH_NO_WAZE=1: no fake, and the app isn't pointed at one either.
const PORT = Number(process.env.BENCH_PORT) || 8078;
const WAZE_DIR = path.join(__dirname, '.data', PORT === 8078 ? 'waze' : 'waze-' + PORT);
const OWN_WAZE = process.env.WAZE_STATUS === undefined && process.env.WAZE_CTL === undefined && process.env.BENCH_NO_WAZE !== '1';
if (OWN_WAZE) {
    process.env.WAZE_STATUS = path.join(WAZE_DIR, 'status.json');
    process.env.WAZE_CTL = path.join(WAZE_DIR, 'ctl.sock');
    // 0.32: the fake's patchd (fake-waze.js --patch) and its activation marker, for «Карта» (shared/woc_ctl.js)
    process.env.WOC_PATCH = path.join(WAZE_DIR, 'patch.sock');
    process.env.WOC_PENDING = path.join(WAZE_DIR, 'activation-pending');
    // 0.36: the stand-ins for Maps on cluster's logs service and the Store's updater (benchStands, below)
    process.env.WOC_LOGS = path.join(WAZE_DIR, 'logs.sock');
    process.env.MGU_UPDATER_SOCK = path.join(WAZE_DIR, 'updater.sock');
}
if (process.env.BENCH_HOST_LAYERS === undefined) process.env.BENCH_HOST_LAYERS = '1';
// What the driver sees of each target (hood curve, BMW's gear box and belt light, the HUD window):
// one source of truth, shared with the app's layout check. The page gets it in the 'hello' event. Read again on each
// app start (startApp), so an edit of shared/visible.js shows without restarting the bench.
const VISIBLE = path.join(__dirname, '..', 'shared', 'visible.js');
let visible = require(VISIBLE);
// the HUD's window and BMW's own items at any hello size (visible.hudGeometry, or the contract's copy until it has one)
const hudgeo = require('./studio/lib/hudgeo');
// what each effect shader asks of the KOMBI's GPU against shaders that ran or failed on cars (tools/shader_budget.js)
const shaderBudget = require('../tools/shader_budget');

// BENCH_LAYER_CAP: a lower per-connection cap than the service's 64. The car drew only a connection's first 8 layers
// on a cluster-render older than 0.4.2 (photos, Nov 5 2026), and the engine still aims for 8 a connection
// (hud.js LAYER_BUDGET), so a cap of 8 checks that it keeps to it.
// 0 = off. Layers past the cap get state 'waiting' and are not drawn. POST /cap sets it live.
let layerCap = Math.max(0, Number(process.env.BENCH_LAYER_CAP) || 0);
// BENCH_STALL_MS: an image layer reports "stalled" (no content yet, as cluster-render does until its first pixels are
// uploaded) for this long after it is made, then "shown". 0 (default) = shown at once.
const STALL_MS = Math.max(0, Number(process.env.BENCH_STALL_MS) || 0);
// The service's own limits, always on (CompositorLimits, cluster-render 0.4.2 and newer, compositor.h:201-202):
// 64 layers per connection and 96 across every connection, both refused with "too many layers" (counted per
// connection, not per app: the two engines of cat_clusters share the 96 as they do on the car), and 16 MiB of
// pixel memory for every image together, each image counted twice (Compositor::add_image), refused with the
// service's own words "the service's pixel memory is full". BENCH_PIXEL_MIB overrides the 16 (0 = unlimited).
// The old 32 here would refuse Track (22 layers) plus the HUD plus the DEMO tag, which the car draws.
const TOTAL_LAYERS = 96, LAYERS_PER_CLIENT = 64;
const PIXEL_BYTES = (process.env.BENCH_PIXEL_MIB === undefined ? 16 : Math.max(0, Number(process.env.BENCH_PIXEL_MIB) || 0)) * 1024 * 1024;
// the service's accounting: an image or asset costs its bytes twice (compositor.cpp: the pixels and a rectangle scratch)
function pixelBytes() { let n = 0; layers.forEach((l) => { if (l.image) n += l.iw * l.ih * (l.bpp || 4) * 2; }); return n; }
function layerCount() { let n = 0; layers.forEach((l) => { if (l.kind !== 'asset') n++; }); return n; }
const TOTAL_ASSETS = 32, ASSETS_PER_CLIENT = 16;   // CompositorLimits assets / assets_per_client
const mib = (b) => (b / 1048576).toFixed(1) + ' MiB';
const SOCK = path.join(os.tmpdir(), 'hud-bench-' + process.pid + '.sock');
const ROOT = path.join(__dirname, '..');
const APP_ID = process.argv[2] || process.env.BENCH_APP || 'cat_clusters';
const APP_DIR = path.join(ROOT, 'apps', APP_ID);
if (!fs.existsSync(path.join(APP_DIR, 'app.json'))) { console.error('no app ' + APP_ID + ' under apps/'); process.exit(2); }
const DATA_DIR = path.join(__dirname, '.data', APP_ID);   // the app's data/ on the bench (settings.json; panel/ and hud/ per engine)
const STAGE = path.join(ROOT, 'dist', APP_ID);
const TARGETS = { hud: [800, 480], map: [1088, 480], panel: [1920, 720] };
// BENCH_HUD: the HUD's size in the hello (a G-series HUD or the F40's); POST /api/bench/hud changes it live
// a lookup without Object.prototype under it: 'toString' or '__proto__' is not a size
const HUD_SIZES = Object.assign(Object.create(null), { '800x480': [800, 480], '480x240': [480, 240] });
const hudSizeOk = (v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(HUD_SIZES, v);
{
    const want = process.env.BENCH_HUD === undefined || process.env.BENCH_HUD === '' ? '800x480' : process.env.BENCH_HUD;
    if (!hudSizeOk(want)) { console.error('BENCH_HUD must be 800x480 or 480x240'); process.exit(2); }
    TARGETS.hud = HUD_SIZES[want].slice();
}
const hudKey = () => TARGETS.hud[0] + 'x' + TARGETS.hud[1];
const hudGeo = () => hudgeo.geometry(visible, TARGETS.hud);
/** The hello's targets as cluster-render words them (server.cpp: "name:WxH" joined by commas). */
const targetsText = () => Object.keys(TARGETS).map((t) => t + ':' + TARGETS[t][0] + 'x' + TARGETS[t][1]).join(',');
const CLASSES = ['ambient', 'content', 'overlay', 'alert'];
const MAX_MSG = 5529664;
// The car runs Node 8.16.2, so run the app on that by default when it's in the drive cache.
const NODE8 = path.join(ROOT, '..', '..', '.cache', 'node8', 'node-v8.16.2-darwin-x64', 'bin', 'node');
const APP_NODE = process.env.BENCH_NODE || (fs.existsSync(NODE8) ? NODE8 : null);
/** The targets the app draws on, from its app.json config (read again on each restart): config.target for an
 *  app with one engine, config.cluster.target and config.hud.target for cat_clusters (one engine each). */
function appViews() {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'app.json'), 'utf8')).config || {}; } catch (e) { /* no config: the HUD */ }
    const out = [];
    [c.target, c.cluster && c.cluster.target, c.hud && c.hud.target].forEach((t) => { if (TARGETS[t] && out.indexOf(t) < 0) out.push(t); });
    return out.length ? out : ['hud'];
}
/** The target the page draws first: config.target, else the cluster's (panel) when the app has one. */
function appView() { return appViews()[0]; }

/* ---------- browser side: Server-Sent Events out, small POSTs in ---------- */

const clients = new Set();
const logLines = [];
function send(obj, only) {
    const line = 'data: ' + JSON.stringify(obj) + '\n\n';
    (only ? [only] : Array.from(clients)).forEach((res) => res.write(line));
}
function log(level, text) {
    const entry = { t: 'log', level, text: new Date().toTimeString().slice(0, 8) + '  ' + text };
    logLines.push(entry);
    if (logLines.length > 400) logLines.shift();
    send(entry);
    (level === 'error' ? console.error : console.log)(entry.text);
}

/* ---------- the fake cluster-render ---------- */

const layers = new Map();   // key "conn:ref" -> layer
let nextConn = 1;
// hosting from layers (BENCH_HOST_LAYERS=1): the map's host { conn, sock, app, m, state, reason }, one at most
const HOST_LAYERS = process.env.BENCH_HOST_LAYERS === '1';
const renderSocks = new Map();   // conn -> socket, for the "host" event every client gets
const renderSt = new Map();      // conn -> { conn, app, hello, closing }: who it is (closing the HUD's clients on a size switch)
let mapHost = null;
const HOSTED_FILE = process.env.WAZE_STATUS ? path.join(path.dirname(process.env.WAZE_STATUS), 'hosted') : null;
function hostEval() {
    const h = mapHost;
    let state = 'waiting', reason = '';
    if (h) {
        const m = h.m;
        const over = Array.from(layers.values()).some((l) => l.conn === h.conn && l.kind !== 'asset' && l.target === m.into && l.visible &&
            l.state === 'shown' && l.x < m.x + m.w && l.x + l.w > m.x && l.y < m.y + m.h && l.y + l.h > m.y);
        if (over) state = 'live'; else reason = 'no layer of the client is drawn over its rect on ' + m.into;
        if (state !== h.state || reason !== h.reason) {
            const wasLive = h.state === 'live';
            h.state = state; h.reason = reason;
            log('info', 'renderer: ' + h.app + '\'s host of map is ' + state + (reason ? ' (' + reason + ')' : ''));
            writeEv(h.sock, { ev: 'hosting', target: 'map', into: m.into, state, reason, by: '' });
            if (wasLive !== (state === 'live')) hostBroadcast(state === 'live' ? m : null);
        }
    }
}
function hostBroadcast(m) {
    const ev = m ? { ev: 'host', target: 'map', into: m.into, shown: 1, x: m.x, y: m.y, w: m.w, h: m.h, src_x: m.src_x, src_y: m.src_y, src_w: m.src_w, src_h: m.src_h }
        : { ev: 'host', target: 'map', into: '', shown: 0, x: 0, y: 0, w: 0, h: 0, src_x: 0, src_y: 0, src_w: 0, src_h: 0 };
    renderSocks.forEach((s) => writeEv(s, ev));
    if (HOSTED_FILE) { try { fs.writeFileSync(HOSTED_FILE, m ? '1' : '0'); } catch (e) { /* no folder */ } }
    log('info', 'renderer: map ' + (m ? 'hosted on ' + m.into + ' at ' + m.x + ',' + m.y + ' ' + m.w + 'x' + m.h + (m.src_w ? ', the map\'s ' + m.src_w + 'x' + m.src_h + ' at ' + m.src_x + ',' + m.src_y : '') : 'on its own slot'));
}
function hostEnd(why) {
    if (!mapHost) return;
    const live = mapHost.state === 'live';
    log('info', 'renderer: ' + mapHost.app + '\'s host of map ended (' + why + ')');
    mapHost = null;
    if (live) hostBroadcast(null);
}

/** The visibility warnings for one layer's rect on its target (the same check layouts.js runs per widget), the HUD's
 *  at its size now (visible.check(..., 'hud', TARGETS.hud)). */
function layerWarnings(l) {
    const r = [{ id: '#' + l.ref, x: l.x, y: l.y, w: l.w, h: l.h }];
    const lines = l.target === 'panel' ? visible.check(r, 'panel') : hudgeo.items(visible, r, 'hud', TARGETS.hud).map((i) => i.text);
    return lines.map((w) => w.replace(/^#\d+: /, ''));
}
// cut-outs (cluster-render 0.8.19+, PROTOCOL.md "Cut-outs"): a window through every layer on a target, where BMW's own
// picture (the stock backdrop) shows. BENCH_CUTOUT=0: a service without them (its hello says nothing, the op is unknown)
const CUTOUTS = process.env.BENCH_CUTOUT !== '0';
const cuts = new Map();      // "<conn> <target> <id>" -> { conn, app, target, id, x, y, w, h }
// what BMW itself shows under our layers on the bench, from the manual signals: a Check Control pop-up, a warning
function bmwState() {
    const v = (state.signals && state.signals.mode === 'manual' && state.signals.values) || {};
    const cc = Array.isArray(v.ccNumbers) ? v.ccNumbers.filter((n) => n > 0 && n < 65534) : [];
    const wbk = v.wbk === 1 || v.wbk === 2 ? (v.wbk === 2 ? 'warning' : 'pre-warning') : '';
    return { popup: cc, warning: wbk, map: phoneMap() };
}
/**
 * The phone's map where cluster-render hosts it (0.28.0): { into, x, y, w, h, src_x, src_y, src_w, src_h } while our
 * host is live and the fake Waze on Cluster shows its map, else null. The pages draw a stand-in phone map there (the
 * 1088x480 frame's src part stretched over the rect), under every layer, so a theme's window shows what the car would.
 */
function phoneMap() {
    const h = mapHost;
    if (!h || h.state !== 'live' || !process.env.WAZE_STATUS) return null;
    let showing = false;
    try { showing = JSON.parse(fs.readFileSync(process.env.WAZE_STATUS, 'utf8')).state === 'showing'; } catch (e) { showing = false; }
    if (!showing) return null;
    const m = h.m;
    return { into: m.into, x: m.x, y: m.y, w: m.w, h: m.h, src_x: m.src_x || 0, src_y: m.src_y || 0, src_w: m.src_w || 1088, src_h: m.src_h || 480 };
}
// the stand-in map comes and goes with the fake's state: the scene again when it changed
let phoneMapKey = '';
setInterval(() => { const k = JSON.stringify(phoneMap()); if (k !== phoneMapKey) { phoneMapKey = k; sceneChanged(); } }, 1000).unref();
function overCap() { return Array.from(layers.values()).filter((l) => l.state === 'waiting').length; }
function sceneMeta() {
    return Array.from(layers.values()).map((l) => ({
        key: l.key, conn: l.conn, ref: l.ref, app: l.app, kind: l.kind, target: l.target,
        class: l.class, z: l.z, x: l.x, y: l.y, w: l.w, h: l.h, visible: l.visible, opacity: l.opacity,
        sx: l.sx, sy: l.sy, px: l.px, py: l.py, rotate: l.rotate,
        exclusive: l.exclusive, iw: l.iw, ih: l.ih, fs: l.fs, time: l.time, uniforms: l.uniforms, binds: l.binds, format: l.format,
        state: l.state, reason: l.reason, warnings: l.kind === 'asset' ? [] : layerWarnings(l),
    }));
}
/** What the pages draw the car view from: HUD_WINDOW and HUD_BMW (the union of BMW's items) as before, at the HUD's
 *  size now, plus BMW's items one by one, the free zones, whether the numbers are estimates, the size and the margin. */
function geometryMsg() {
    const g = hudGeo();
    return { HOOD: visible.HOOD, BELT: visible.BELT, HUD_WINDOW: g.window, HUD_BMW: g.column, CAMERA: visible.CAMERA,
        HUD_BMW_BOXES: g.bmw || [], HUD_FREE: g.free || [], HUD_ESTIMATED: !!g.estimated, HUD_SIZE: TARGETS.hud.slice(), HUD_MARGIN: g.margin || 0 };
}
const hudInfo = () => ({ size: TARGETS.hud.slice(), key: hudKey(), estimated: !!hudGeo().estimated });
function helloMsg() {
    return { t: 'hello', targets: TARGETS, view: appView(), views: appViews(), app: APP_ID, cap: layerCap, pixelCap: PIXEL_BYTES, layerTotal: TOTAL_LAYERS,
        geometry: geometryMsg(), hud: hudInfo() };
}
/** The SSE 'hud' event: the HUD's size changed (POST /api/bench/hud), or the burst for a page that just connected. */
function hudMsg() { return Object.assign({ t: 'hud' }, hudInfo(), { targets: TARGETS, geometry: geometryMsg() }); }
let sceneTimer = null;
function sceneChanged() {
    if (mapHost) setImmediate(hostEval);
    if (sceneTimer) return;
    sceneTimer = setTimeout(() => { sceneTimer = null; send({ t: 'scene', layers: sceneMeta(), pixels: pixelBytes(), cuts: Array.from(cuts.values()), bmw: bmwState() }); }, 16);
}
/* Pixels never travel on the event stream: a 'px' notice names a rect of an image layer and the page fetches its
 * bytes from GET /px (binary, the layer's current pixels). Base64 on the stream choked the page once the engine
 * packed text into 1 MB sheets (Nov 5 2026). */
function sendPixels(l, only) {
    if (!l.image) return;
    sendRect(l, 0, 0, l.iw, l.ih, only);
}
function sendRect(l, x, y, w, h, only) {
    send({ t: 'px', key: l.key, iw: l.iw, ih: l.ih, x, y, w, h }, only);
}
/** GET /px?key=&x=&y=&w=&h=: that rect of the layer's image, raw RGBA rows. */
function pixelRect(q) {
    const l = layers.get(q.key);
    const x = Number(q.x), y = Number(q.y), w = Number(q.w), h = Number(q.h);
    if (!l || !l.image || !(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= l.iw && y + h <= l.ih)) return null;
    if (l.bpp === 1) {
        // an R8 asset: the page gets it as RGBA, the byte in R (what a shader's .r reads) and A, grey in G and B
        const out = Buffer.alloc(w * h * 4);
        for (let r = 0; r < h; r++) {
            for (let i = 0; i < w; i++) {
                const v = l.image[(y + r) * l.iw + x + i], o = (r * w + i) * 4;
                out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = v;
            }
        }
        return out;
    }
    if (x === 0 && w === l.iw) return l.image.slice(y * l.iw * 4, (y + h) * l.iw * 4);
    const out = Buffer.alloc(w * h * 4);
    for (let r = 0; r < h; r++) l.image.copy(out, r * w * 4, ((y + r) * l.iw + x) * 4, ((y + r) * l.iw + x + w) * 4);
    return out;
}

function writeEv(sock, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const m = Buffer.alloc(5 + body.length);
    m.writeUInt32LE(body.length + 1, 0);
    m[4] = 0x4a;
    body.copy(m, 5);
    sock.write(m);
}

const renderServer = net.createServer((sock) => {
    const conn = nextConn++;
    const st = { conn, app: '?', hello: false, closing: false, buf: Buffer.alloc(0) };
    renderSocks.set(conn, sock);
    renderSt.set(conn, st);
    const bad = (why) => { log('error', 'protocol [' + st.app + ']: ' + why); };
    const refuse = (op, ref, reason) => { bad(op + ' ref ' + ref + ': ' + reason); writeEv(sock, { ev: 'error', op, ref, reason }); };

    sock.on('data', (d) => {
        st.buf = st.buf.length ? Buffer.concat([st.buf, d]) : d;
        let off = 0;
        while (st.buf.length - off >= 5) {
            const len = st.buf.readUInt32LE(off);
            if (len < 1 || len > MAX_MSG) { bad('message length ' + len + ' out of range, closing'); sock.destroy(); return; }
            if (st.buf.length - off < 4 + len) break;
            const type = st.buf[off + 4];
            const body = st.buf.slice(off + 5, off + 4 + len);
            off += 4 + len;
            try { handle(type, body); } catch (e) { bad('handler threw: ' + e.stack); }
        }
        st.buf = st.buf.slice(off);
    });
    sock.on('error', () => {});
    sock.on('close', () => {
        let n = 0;
        layers.forEach((l, k) => { if (l.conn === conn) { layers.delete(k); n++; } });
        log('info', 'renderer: ' + st.app + ' disconnected, dropped its ' + n + ' layer(s)');
        renderSocks.delete(conn);
        renderSt.delete(conn);
        cuts.forEach((c, k) => { if (c.conn === conn) cuts.delete(k); });   // a client's cut-outs go with its connection
        if (mapHost && mapHost.conn === conn) hostEnd('client gone');
        sceneChanged();
    });

    function handle(type, body) {
        if (type === 0x4a) return onJson(body);
        if (!st.hello) return bad('binary message before hello');
        if (type === 0x46) return onFrame(body);
        if (type === 0x4d) return bad('mesh geometry received; the bench does not draw meshes');
        bad('unknown message type 0x' + type.toString(16));
    }

    function onJson(body) {
        let m;
        try { m = JSON.parse(body.toString('utf8')); } catch (e) { return bad('JSON message does not parse: ' + e.message); }
        if (m.op === 'hello') {
            st.hello = true;
            st.app = m.app || '?';
            if (m.proto !== 1) bad('hello proto ' + m.proto + ', service speaks 1');
            log('info', 'renderer: hello from ' + st.app + ' (proto ' + m.proto + ')');
            // the targets with their sizes, as cluster-render says them (server.cpp): the HUD's is BENCH_HUD's or the live switch's
            writeEv(sock, Object.assign({ ev: 'hello', backend: 'bench', targets: targetsText() }, HOST_LAYERS ? { host_layers: 1 } : {}, CUTOUTS ? { cutout: 1 } : {}));
            return;
        }
        if (!st.hello) return bad(m.op + ' before hello');
        if (st.closing) return;      // closed by a HUD size switch: nothing more from it counts
        const key = conn + ':' + m.ref;
        const l = layers.get(key);
        switch (m.op) {
            case 'layer': {
                if (!TARGETS[m.target]) return refuse('layer', m.ref, 'unknown target ' + m.target);
                if (m.class && CLASSES.indexOf(m.class) < 0) return refuse('layer', m.ref, 'unknown class ' + m.class);
                if (m.z !== undefined && (m.z < -1000 || m.z > 1000)) return refuse('layer', m.ref, 'z out of -1000..1000');
                const [tw, th] = TARGETS[m.target];
                let mine = 0;
                layers.forEach((o) => { if (o.conn === conn && o.kind !== 'asset') mine++; });
                if (layerCount() >= TOTAL_LAYERS || mine >= LAYERS_PER_CLIENT) return refuse('layer', m.ref, 'too many layers');
                if (m.kind === 'image' && PIXEL_BYTES && m.iw > 0 && m.ih > 0 && pixelBytes() + m.iw * m.ih * 8 > PIXEL_BYTES) {
                    return refuse('layer', m.ref, "the service's pixel memory is full");
                }
                const nl = {
                    key, conn, ref: m.ref, app: st.app, kind: m.kind, target: m.target,
                    class: m.class || 'content', z: m.z || 0, x: m.x || 0, y: m.y || 0, w: m.w || 0, h: m.h || 0,
                    visible: m.visible === undefined ? 1 : m.visible, opacity: m.opacity === undefined ? 1 : m.opacity,
                    exclusive: m.exclusive || 0, uniforms: {}, state: 'shown', reason: '',
                };
                // scale / rotation about the pivot (PROTOCOL.md: sx, sy default 1; px, py default the rect's centre)
                ['sx', 'sy', 'px', 'py', 'rotate'].forEach((k) => { if (m[k] !== undefined) nl[k] = m[k]; });
                // The layer cap: count this connection's live layers that got a slot; past the cap, the
                // layer is registered (so set/uniform/frames on it stay valid) but waits and is not drawn.
                if (layerCap > 0) {
                    let shown = 0, live = 0;
                    layers.forEach((o) => { if (o.conn === conn && o.kind !== 'asset') { live++; if (o.state === 'shown') shown++; } });
                    if (shown >= layerCap) {
                        nl.state = 'waiting'; nl.reason = 'bench: over the layer cap of ' + layerCap;
                        log('warn', 'layer ' + m.ref + ' (' + m.kind + ' ' + nl.x + ',' + nl.y + ' ' + nl.w + 'x' + nl.h + ') is live layer #' + (live + 1) + ' on this connection: over the layer cap of ' + layerCap + ', not drawn');
                    }
                }
                if (nl.x + nl.w > tw || nl.y + nl.h > th || nl.x < 0 || nl.y < 0) {
                    log('warn', 'layer ' + m.ref + ' (' + nl.x + ',' + nl.y + ' ' + nl.w + 'x' + nl.h + ') runs off the ' + tw + 'x' + th + ' ' + m.target + ' target');
                }
                if (nl.exclusive) log('warn', 'layer ' + m.ref + ' is exclusive: it hides everything under it (CarPlay/AA map too)');
                if (m.kind === 'image') {
                    nl.iw = m.iw; nl.ih = m.ih; nl.bpp = 4;
                    if (!(m.iw > 0 && m.ih > 0 && m.iw <= 1920 && m.ih <= 720)) return refuse('layer', m.ref, 'image iw/ih out of range');
                    nl.image = Buffer.alloc(m.iw * m.ih * 4);
                } else if (m.kind === 'effect') {
                    if (!m.fs) return refuse('layer', m.ref, 'effect without fs');
                    nl.fs = m.fs; nl.time = !!m.time; nl.binds = {};
                    try {
                        const b = shaderBudget.layer(m.fs, nl.w, nl.h, m.target);
                        if (b.level !== 'ok') log('warn', 'layer ' + m.ref + ' (effect ' + nl.w + 'x' + nl.h + ') shader budget: ' + b.text);
                    } catch (e) { log('warn', 'layer ' + m.ref + ': shader budget check failed: ' + e.message); }
                } else {
                    log('warn', 'layer ' + m.ref + ': kind ' + m.kind + ' is not drawn by the bench');
                }
                layers.set(key, nl);   // its visibility warnings (hood, gear box, belt light, HUD window) ride along in sceneMeta()
                if (nl.state === 'waiting') writeEv(sock, { ev: 'layer', ref: m.ref, state: 'waiting', reason: nl.reason });
                else if (STALL_MS && m.kind === 'image') {
                    writeEv(sock, { ev: 'layer', ref: m.ref, state: 'stalled', reason: 'bench: no frame yet' });
                    setTimeout(() => { if (layers.get(key) === nl && !sock.destroyed) writeEv(sock, { ev: 'layer', ref: m.ref, state: 'shown' }); }, STALL_MS);
                } else writeEv(sock, { ev: 'layer', ref: m.ref, state: 'shown' });
                sceneChanged();
                return;
            }
            case 'asset': {
                // PROTOCOL.md "asset": an R8 or RGBA8 texture, not drawn, not a layer; effect layers sample it through "bind".
                // The service's limits: 32 assets, 16 per client, 1..2048 a side, within one frame message; pixel memory twice its bytes.
                if (!TARGETS[m.target]) return refuse('asset', m.ref, 'unknown target ' + m.target);
                const format = m.format || 'rgba8', bpp = format === 'r8' ? 1 : format === 'rgba8' ? 4 : 0;
                if (!bpp) return refuse('asset', m.ref, 'unknown asset format ' + format);
                if (!(m.w > 0 && m.h > 0 && m.w <= 2048 && m.h <= 2048 && m.w * m.h * bpp + 64 <= 1920 * 720 * 4 + 64)) return refuse('asset', m.ref, 'asset size out of range');
                let all = 0, mine = 0;
                layers.forEach((o) => { if (o.kind === 'asset') { all++; if (o.conn === conn) mine++; } });
                if (all >= TOTAL_ASSETS || mine >= ASSETS_PER_CLIENT) return refuse('asset', m.ref, 'too many assets');
                if (PIXEL_BYTES && pixelBytes() + m.w * m.h * bpp * 2 > PIXEL_BYTES) return refuse('asset', m.ref, "the service's pixel memory is full");
                layers.set(key, {
                    key, conn, ref: m.ref, app: st.app, kind: 'asset', target: m.target, format, bpp, class: '-', z: 0,
                    x: 0, y: 0, w: m.w, h: m.h, iw: m.w, ih: m.h, visible: 0, opacity: 1, exclusive: 0, uniforms: {},
                    image: Buffer.alloc(m.w * m.h * bpp), state: 'shown', reason: '',
                });
                log('info', 'asset ' + m.ref + ': ' + format + ' ' + m.w + 'x' + m.h + ' (' + mib(m.w * m.h * bpp * 2) + ' of pixel memory)');
                writeEv(sock, { ev: 'layer', ref: m.ref, state: 'shown' });
                sceneChanged();
                return;
            }
            case 'bind': {
                if (!l) return refuse('bind', m.ref, 'no such layer');
                if (l.kind !== 'effect') return refuse('bind', m.ref, 'bind on a ' + l.kind + ' layer');
                const a = layers.get(conn + ':' + m.asset);
                if (!a || a.kind !== 'asset') return refuse('bind', m.ref, 'no such asset ' + m.asset);
                if (a.target !== l.target) return refuse('bind', m.ref, 'the asset is on another target');
                l.binds[m.sampler] = a.key;
                sceneChanged();
                return;
            }
            case 'set': {
                if (!l) return refuse('set', m.ref, 'no such layer');
                ['class', 'z', 'x', 'y', 'w', 'h', 'visible', 'exclusive', 'opacity', 'sx', 'sy', 'px', 'py', 'rotate'].forEach((k) => { if (m[k] !== undefined) l[k] = m[k]; });
                sceneChanged();
                return;
            }
            case 'drop': {
                if (!l) return refuse('drop', m.ref, 'no such layer');
                if (l.kind === 'asset') {
                    let used = false;
                    layers.forEach((o) => { if (o.binds && Object.keys(o.binds).some((s) => o.binds[s] === key)) used = true; });
                    if (used) return refuse('drop', m.ref, 'asset in use');
                }
                layers.delete(key);
                sceneChanged();
                return;
            }
            case 'uniform': {
                if (!l) return refuse('uniform', m.ref, 'no such layer');
                if (l.kind !== 'effect') return refuse('uniform', m.ref, 'uniform on a ' + l.kind + ' layer');
                const v = String(m.v).trim().split(/\s+/).map(Number);
                if (v.some((n) => !isFinite(n))) return refuse('uniform', m.ref, 'non-numeric value "' + m.v + '"');
                // PROTOCOL.md "Uniforms": without type, 1-4 numbers; with type, whole elements, up to 1024
                // numbers (an array uniform). Both the numbers and the type reach the page.
                const WIDTH = { float: 1, vec2: 2, vec3: 3, vec4: 4, mat4: 16 };
                if (m.type !== undefined) {
                    if (!WIDTH[m.type]) return refuse('uniform', m.ref, 'unknown uniform type "' + m.type + '"');
                    if (v.length > 1024 || v.length % WIDTH[m.type]) return refuse('uniform', m.ref, 'uniform ' + m.name + ': ' + v.length + ' numbers is not whole ' + m.type + 's (or over 1024)');
                } else if (v.length > 4) return refuse('uniform', m.ref, 'uniform ' + m.name + ': ' + v.length + ' numbers without a type (max 4)');
                l.uniforms[m.name] = { v, type: m.type || null };
                sceneChanged();
                return;
            }
            case 'status':
                const conns = new Set(Array.from(layers.values()).map((l) => l.conn)).size;
                const assets = layers.size - layerCount();
                // the scene id lines as cluster-render 0.5.1+ writes them (the panel has its own scene): the engines read
                // them (hud.js sceneIdsOf) and know the cluster and the HUD show at once, as on 0.9.6
                writeEv(sock, { ev: 'status', text: 'bench: ' + layerCount() + ' layers' + (assets ? ' and ' + assets + ' asset' + (assets > 1 ? 's' : '') : '') + ' on ' + conns + ' connection(s), layer cap ' + (layerCap || 'off') + ', ' + overCap() + ' over it, pixel memory ' + mib(pixelBytes()) + ' of ' + (PIXEL_BYTES ? mib(PIXEL_BYTES) : 'unlimited') +
                    '\ntarget panel: bench, scene 0x10004f8\ntarget hud: bench, scene 0x1000400' + (hudKey() === '800x480' ? '' : ' ' + hudKey() + ' (slot 0x373)') });
                return;
            case 'host': {
                // PROTOCOL.md "Hosting from layers": only "into" (no scene files on the bench), the map only
                if (!HOST_LAYERS || !m.into) return writeEv(sock, { ev: 'error', op: 'host', ref: m.ref || 0, reason: 'no such scene', target: m.target });
                const fail = (why) => { bad('host: ' + why); writeEv(sock, { ev: 'error', op: 'host', ref: 0, reason: why, target: m.target, into: m.into }); if (mapHost && mapHost.conn === conn) hostEnd('refused'); };
                if (!TARGETS[m.into] || m.target !== 'map') return fail('bench: hosts only "map" into a known target');
                if (m.ref !== undefined) return fail('both ref and into');
                if (!(m.w >= 64 && m.h >= 32) || (m.src_w !== undefined && !(m.src_w >= 64 && m.src_h >= 32))) return fail('smaller than 64x32');
                const [tw, th] = TARGETS[m.into], [mw, mh] = TARGETS.map;
                if (m.x < 0 || m.y < 0 || m.x + m.w > tw || m.y + m.h > th) return fail('the rect is not inside ' + m.into);
                if (m.src_w !== undefined && (m.src_x < 0 || m.src_y < 0 || m.src_x + m.src_w > mw || m.src_y + m.src_h > mh)) return fail('the part is not inside map');
                if (mapHost && mapHost.conn !== conn) log('warn', 'renderer: a second app hosts map; the bench keeps only the newest');
                const prev = mapHost && mapHost.conn === conn && mapHost.state === 'live';
                mapHost = { conn, sock, app: st.app, m, state: null, reason: null };
                log('info', 'renderer: host from ' + st.app + ': map into ' + m.into + ' at ' + m.x + ',' + m.y + ' ' + m.w + 'x' + m.h);
                hostEval();
                if (prev && mapHost.state === 'live') hostBroadcast(m);   // moved: tell everyone the new rect
                return;
            }
            case 'cutout': {
                if (!CUTOUTS) return bad('unknown op cutout (BENCH_CUTOUT=0: a service older than 0.8.19)');
                if (!TARGETS[m.target]) return bad('cutout on unknown target ' + m.target);
                const id = m.id === undefined ? 0 : m.id;
                if (!(Number.isInteger(id) && id >= 0 && id <= 255)) return bad('cutout id ' + m.id + ' not 0-255');
                const key = conn + ' ' + m.target + ' ' + id;
                if (m.w > 0 && m.h > 0) {
                    cuts.set(key, { conn, app: st.app, target: m.target, id, x: m.x | 0, y: m.y | 0, w: m.w | 0, h: m.h | 0 });
                    log('info', 'renderer: cut-out ' + id + ' from ' + st.app + ' on ' + m.target + ' at ' + m.x + ',' + m.y + ' ' + m.w + 'x' + m.h);
                } else if (cuts.delete(key)) log('info', 'renderer: cut-out ' + id + ' from ' + st.app + ' on ' + m.target + ' closed');
                sceneChanged();
                return;
            }
            case 'unhost':
                if (!HOST_LAYERS) return bad('unhost to a service without host_layers');
                if (mapHost && mapHost.conn === conn && m.target === 'map') hostEnd('unhost');
                return;
            default:
                bad('op "' + m.op + '" not handled by the bench');
        }
    }

    function onFrame(body) {
        if (body.length < 14) return bad('frame message too short');
        const ref = body.readUInt32LE(0);
        const n = body.readUInt16LE(12);
        const l = layers.get(conn + ':' + ref);
        if (!l) return bad('frame for unknown ref ' + ref);
        if (l.kind !== 'image' && l.kind !== 'asset') return bad('frame for a ' + l.kind + ' layer (ref ' + ref + ')');
        const head = 14 + n * 8, bpp = l.bpp || 4;
        const px = body.slice(head);
        if (n === 0) {
            if (px.length !== l.image.length) return bad('whole frame for ref ' + ref + ' is ' + px.length + ' bytes, layer needs ' + l.image.length);
            px.copy(l.image);
        } else {
            let o = 0;
            const rects = [];
            for (let i = 0; i < n; i++) {
                const x = body.readUInt16LE(14 + i * 8), y = body.readUInt16LE(16 + i * 8);
                const w = body.readUInt16LE(18 + i * 8), h = body.readUInt16LE(20 + i * 8);
                if (x + w > l.iw || y + h > l.ih) return bad('dirty rect off the image on ref ' + ref);
                for (let r = 0; r < h; r++) { px.copy(l.image, ((y + r) * l.iw + x) * bpp, o, o + w * bpp); o += w * bpp; }
                rects.push([x, y, w, h]);
            }
            if (o !== px.length) return bad('dirty rects for ref ' + ref + ' carry ' + px.length + ' bytes, expected ' + o);
            if (l.sentWhole) { rects.forEach((r) => sendRect(l, r[0], r[1], r[2], r[3])); return; }
        }
        l.sentWhole = true;
        sendPixels(l);
    }
});

/* ---------- the app child ---------- */

let child = null;
// what a new app process is sent (and the studio changes): the manual signals, the drive mode, the fake route
const state = {
    signals: { t: 'signals', mode: 'demo', values: {} },
    drive: { t: 'drive', value: null },     // the drive mode buttons (FES actualValueModeDrivingExperience), null = car hasn't said
    fakeNav: null,                          // the fake route (POST /nav, fake-nav.js)
    fakeAlert: undefined,                   // the fixed BMW warning set live (POST /api/bench/alert); undefined: BENCH_FAKE_ALERT's
    fakeCam: undefined,                     // 0.33.0: the speed camera set live (POST /api/bench/cam); undefined: BENCH_FAKE_CAM's
};
let restartTimer = null;
let stopping = false;
let dying = null;                           // the old app while a restart waits for it to exit
// the build (kit/tools/build.py), run without blocking: one at a time, a restart asked for meanwhile builds again after it
let building = false, buildAgain = false;
let buildEv = { t: 'build', state: 'building', since: Date.now() };

function sdkStub() {
    // The kit's build needs an oap-sdk folder; on the Mac that is a stub (see bench/README.md).
    const sdk = path.join(ROOT, 'oap-sdk');
    if (!fs.existsSync(path.join(sdk, 'index.js'))) {
        fs.mkdirSync(sdk, { recursive: true });
        fs.writeFileSync(path.join(sdk, 'index.js'), "'use strict';\n// BENCH_STUB: stands in for BMW's oap-sdk so kit/tools/build.py runs on the Mac. Never ship this.\nthrow new Error('BENCH_STUB oap-sdk');\n");
        fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ name: 'oap-sdk', version: '0.0.0-bench-stub', main: 'index.js' }) + '\n');
    }
}

function build(done) {
    sdkStub();
    building = true;
    const since = Date.now();
    buildEv = { t: 'build', state: 'building', since };
    send(buildEv);
    execFile('python3', [path.join(ROOT, 'kit', 'tools', 'build.py'), APP_ID], { cwd: ROOT, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        building = false;
        String(stdout || '').split('\n').filter(Boolean).forEach((ln) => log('info', 'build: ' + ln.trim()));
        const ms = Date.now() - since;
        if (err) {
            const why = String(stderr || '').trim() || String(err.message || err);
            log('error', 'build failed: ' + why);
            buildEv = { t: 'build', state: 'failed', since, ms, error: why.slice(-4000) };
        } else buildEv = { t: 'build', state: 'ok', since, ms };
        send(buildEv);
        done(!err);
    });
}

function startApp() {
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { /* there */ }
    // shared/visible.js read again (its geometry may have changed with the app); a broken one keeps the last good
    try { delete require.cache[require.resolve(VISIBLE)]; visible = require(VISIBLE); } catch (e) { log('warn', 'bench: shared/visible.js does not load (' + e.message + '); keeping the last one'); }
    send(helloMsg());
    if (building) { buildAgain = true; return; }
    build((ok) => {
        if (buildAgain) { buildAgain = false; startApp(); return; }   // something changed during the build
        if (child || dying) return;
        if (!ok) { send({ t: 'app', state: 'stopped' }); return; }
        forkApp();
    });
}

function forkApp() {
    if (studio) studio.beforeFork();
    const env = Object.assign({}, process.env, { HUD_CLUSTER_SOCKET: SOCK }, studio ? studio.forkEnv() : {});
    const opts = { cwd: DATA_DIR, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env };
    if (APP_NODE) opts.execPath = APP_NODE;
    child = fork(path.join(__dirname, 'run-app.js'), [STAGE, DATA_DIR], opts);
    const c = child;
    if (state.drive.value !== null) c.send(state.drive);
    if (state.fakeNav) c.send(state.fakeNav);
    if (state.fakeAlert !== undefined) c.send({ t: 'fakeAlert', name: state.fakeAlert });
    if (state.fakeCam !== undefined) c.send({ t: 'fakeCam', name: state.fakeCam });
    const pipe = (stream, level) => {
        let rest = '';
        stream.on('data', (d) => {
            const lines = (rest + d).split('\n');
            rest = lines.pop();
            lines.forEach((ln) => ln && log(/WARN|Error|error/.test(ln) ? 'warn' : level, 'app: ' + ln));
        });
    };
    pipe(c.stdout, 'info');
    pipe(c.stderr, 'warn');
    c.on('message', (m) => {
        if (studio && studio.onMessage(m)) return;
        if (m && m.t === 'settings') lastSettings = m;
        if (m && m.t === 'status') { if (!lastStatus || lastStatus.s !== m.s) log('info', 'center screen status: ' + m.s); lastStatus = m; }
        if (m && (m.t === 'values' || m.t === 'settings' || m.t === 'status')) send(m);
    });
    c.on('exit', (code, sig) => {
        if (studio) studio.onExit(c);
        if (c !== child) return;
        child = null;
        send({ t: 'app', state: 'stopped' });
        if (!stopping) log('error', 'app exited (code ' + code + (sig ? ', ' + sig : '') + '); fix and save to restart');
    });
    c.on('error', (e) => log('error', 'app process: ' + e.message));
    c.send(state.signals);
    send({ t: 'app', state: 'running' });
    log('info', 'app started on ' + (APP_NODE ? APP_NODE.replace(/^.*\/(node-v[^/]+)\/.*$/, '$1') : 'node ' + process.version + ' (not the car\'s Node 8)'));
}

function restartApp(why) {
    log('info', 'restarting app: ' + why);
    if (dying) return;                      // its exit starts the new one
    if (child) {
        const old = child;
        child = null;
        dying = old;
        stopping = true;
        old.once('exit', () => { dying = null; stopping = false; startApp(); });
        old.kill('SIGTERM');
        setTimeout(() => { try { old.kill('SIGKILL'); } catch (e) { /* gone */ } }, 1500);
    } else startApp();
}

[APP_DIR, path.join(ROOT, 'shared'), path.join(ROOT, 'kit')].forEach((dir) => fs.watch(dir, { recursive: true }, (ev, file) => {
    if (!file || /(^|\/)\./.test(file) || /__pycache__/.test(file)) return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => restartApp(path.basename(dir) + '/' + file + ' changed'), 300);
}));
let lastSettings = null;
let lastStatus = null;

/* ---------- 0.36: the Store's updater and Maps on cluster's logs service, stand-ins (docs/CONTROL.md §6b, §6c) ---------- */
// Written from the protocol as Cat Clusters uses it (CONTROL.md), not from either program's code, for «Карта › Ещё»
// on the bench: the updater lists Maps on cluster installed at 0.19.0 with 0.20.0 in its source, an install takes 4 s
// (download, install) and leaves 0.20.0 with an iDrive restart pending; the logs service saves an archive in 2 s and
// gives an address of the documentation's range for the phone. Only when this server runs its own fake Waze.
const benchStands = OWN_WAZE ? (() => {
    const servers = [];
    const listen = (file, onConn) => {
        try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (e) { /* there */ }
        try { fs.unlinkSync(file); } catch (e) { /* not there */ }
        const srv = net.createServer(onConn);
        srv.on('error', (e) => log('warn', 'bench stand-in ' + path.basename(file) + ': ' + e.message));
        srv.listen(file);
        servers.push([srv, file]);
    };
    const lines = (c, fn) => { let buf = ''; c.setEncoding('utf8'); c.on('error', () => {}); c.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m = null; try { m = JSON.parse(l); } catch (e) { m = null; } if (m) fn(m); } }); };
    // the updater
    const upd = { row: { id: 'waze-on-cluster', kind: 'tool', title: 'Maps on cluster', version: '0.20.0', installed: '0.19.0', status: 'update', blocked: null, queued: false, pendingReboot: false, problem: null, error: null },
        busy: null, clients: new Set() };
    const updState = (rid) => JSON.stringify(Object.assign({ type: 'state', busy: upd.busy, rebooting: false, components: [upd.row] }, rid !== undefined ? { rid } : {})) + '\n';
    const updAll = () => upd.clients.forEach((c) => { try { c.write(updState()); } catch (e) { /* gone */ } });
    const updStep = (ms, fn) => setTimeout(() => { fn(); updAll(); }, ms);
    // the logs service
    const lg = { st: { ev: 'state', url: 'http://192.0.2.1:8475/' + require('crypto').randomBytes(16).toString('hex') + '/', saving: false, error: null, saved: null, archives: [] }, clients: new Set() };
    const lgAll = () => lg.clients.forEach((c) => { try { c.write(JSON.stringify(lg.st) + '\n'); } catch (e) { /* gone */ } });
    return {
        start() {
            listen(process.env.MGU_UPDATER_SOCK, (c) => {
                upd.clients.add(c);
                c.on('close', () => upd.clients.delete(c));
                let greeted = false;
                const greet = () => { if (!greeted) { greeted = true; try { c.write(updState()); } catch (e) { /* gone */ } } };
                const t = setTimeout(greet, 1000);
                lines(c, (m) => {
                    if (m.op === 'hello') { clearTimeout(t); greet(); return; }
                    clearTimeout(t); greeted = true;
                    if (m.op !== 'install' || m.id !== 'waze-on-cluster') { try { c.write(JSON.stringify({ type: 'error', op: m.op, error: 'not taken by the bench', rid: m.rid }) + '\n'); } catch (e) { /* gone */ } return; }
                    if (upd.row.status !== 'update' || upd.busy || upd.row.queued) { try { c.write(JSON.stringify({ type: 'error', op: 'install', error: 'the bench has nothing to install', rid: m.rid }) + '\n'); } catch (e) { /* gone */ } return; }
                    log('info', 'bench: the Store installs waze-on-cluster ' + upd.row.version);
                    upd.row.queued = true;
                    try { c.write(updState(m.rid)); } catch (e) { /* gone */ }
                    updStep(1000, () => { upd.row.queued = false; upd.busy = { id: 'waze-on-cluster', phase: 'download', progress: 1200000, total: 4800000 }; });
                    updStep(2000, () => { upd.busy.progress = 3600000; });
                    updStep(3000, () => { upd.busy = { id: 'waze-on-cluster', phase: 'install', progress: 4800000, total: 4800000 }; });
                    updStep(4000, () => { upd.busy = null; upd.row.installed = upd.row.version; upd.row.status = 'installed'; upd.row.pendingReboot = true; });
                });
            });
            listen(process.env.WOC_LOGS, (c) => {
                lg.clients.add(c);
                c.on('close', () => lg.clients.delete(c));
                try { c.write(JSON.stringify(lg.st) + '\n'); } catch (e) { /* gone */ }
                lines(c, (m) => {
                    if (m.cmd !== 'save' || lg.st.saving) return;
                    Object.assign(lg.st, { saving: true, error: null }); lgAll();
                    setTimeout(() => {
                        const name = 'woc-logs-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '') + '.tar.gz';
                        Object.assign(lg.st, { saving: false, saved: name, archives: [{ name, size: 812000, mtime: Date.now() }].concat(lg.st.archives).slice(0, 5) }); lgAll();
                    }, 2000);
                });
            });
        },
        stop() { servers.forEach((x) => { try { x[0].close(); } catch (e) { /* gone */ } try { fs.unlinkSync(x[1]); } catch (e) { /* gone */ } }); },
    };
})() : null;

/* ---------- Cat Clusters Studio (bench/studio/) ---------- */

const security = require('./studio/lib/security');
const pages = require('./studio/lib/pages').make(__dirname);
// the fake Waze on Cluster, when this server set WAZE_STATUS / WAZE_CTL itself (started once the port is ours)
const waze = OWN_WAZE ? require('./studio/lib/waze').make(__dirname, WAZE_DIR, log) : null;
const studio = APP_ID === 'cat_clusters' ? require('./studio/routes')({
    ROOT, DATA_DIR, PORT, APP_ID, BENCH_DIR: __dirname, log, send, state, waze,
    child: () => child,
    sceneChanged: () => sceneChanged(),
    restartApp: (why) => restartApp(why),
    settings: () => lastSettings,
    build: () => buildEv,
    hudSize: () => TARGETS.hud.slice(),
    hudInfo: () => Object.assign(hudInfo(), { targets: TARGETS, geometry: geometryMsg() }),
}) : null;

/**
 * POST /api/bench/hud {size: '800x480' | '480x240'}: the HUD's size, live (docs/F_SERIES_HUD.md §11). Like cluster-render
 * when it moves target hud to another slot (server.cpp close_clients_on), every client with a layer or an asset on hud,
 * or that has said hello and has nothing yet, is closed; they connect again and their hello says the new size.
 * Returns [status, body].
 */
function switchHud(b) {
    const size = b && typeof b === 'object' && !Array.isArray(b) ? b.size : undefined;
    if (!hudSizeOk(size)) return [400, { error: 'bad_request', message: 'Размер HUD: 800x480 или 480x240' }];
    if (studio && studio.hudEditing()) return [409, { error: 'editing', message: 'Сначала закончите правку' }];
    if (size === hudKey()) return [200, { ok: true, size, changed: false, closed: 0 }];
    const was = hudKey();
    TARGETS.hud = HUD_SIZES[size].slice();
    log('info', 'bench: target hud is ' + size + ' now (was ' + was + ')' + (hudGeo().estimated ? '; its window and BMW\'s items are approximate' : ''));
    if (studio) studio.onHudSize();          // before the clients go: a forced theme without a file for this size lets go first
    let closed = 0;
    renderSt.forEach((st, conn) => {
        if (st.closing) return;
        let onHud = false, any = false;
        layers.forEach((l) => { if (l.conn === conn) { any = true; if (l.target === 'hud') onHud = true; } });
        if (!onHud && !(st.hello && !any)) return;
        st.closing = true;
        closed++;
        log('info', 'renderer: client ' + conn + ' (' + st.app + '): closed: target hud is ' + size + ' now; it connects again with that in its hello');
        const sock = renderSocks.get(conn);
        if (sock) sock.destroy();
    });
    send(hudMsg());
    sceneChanged();
    return [200, { ok: true, size, changed: true, closed }];
}

/**
 * POST /api/bench/alert {alert: '<name>' | '' | null}: the fixed BMW warning on the cluster (BENCH_FAKE_ALERT), live.
 * The name is checked against shared/alerts_demo.js (read again each time). Returns [status, body].
 */
function fakeAlertControl(b) {
    const raw = b && typeof b === 'object' && !Array.isArray(b) ? b.alert : undefined;
    if (raw !== null && raw !== undefined && typeof raw !== 'string') return [400, { error: 'bad_request', message: 'alert: a name or ""' }];
    const name = String(raw || '').trim(), off = !name || name === 'off' || name === 'none';
    let note = null, names = [];
    try {
        const f = path.join(ROOT, 'shared', 'alerts_demo.js');
        [f, path.join(ROOT, 'shared', 'bmw_alerts.js')].forEach((x) => { delete require.cache[require.resolve(x)]; });
        const AD = require(f);
        names = Object.keys(AD.FIXED).concat(['cross_right'], AD.STEPS.map((x) => x.id)).filter((x, i, all) => all.indexOf(x) === i);
        note = off ? null : AD.fixed(name);
    } catch (e) { return [500, { error: 'no_alerts_demo', message: 'shared/alerts_demo.js: ' + e.message }]; }
    if (!off && !note) return [400, { error: 'bad_request', message: 'no alert "' + name + '": one of ' + names.join(', ') }];
    state.fakeAlert = off ? '' : name;
    if (child) child.send({ t: 'fakeAlert', name: state.fakeAlert });
    log('info', 'bench: fixed BMW warning ' + (off ? 'off' : name + ' (' + note.head + ' / ' + note.title + ')'));
    return [200, { ok: true, alert: off ? null : name, note }];
}

/** POST /api/bench/cam {cam: '<preset>' | '' | null}: the fake speed camera (BENCH_FAKE_CAM), live. Returns [status, body]. */
const CAM_NAMES = ['point_n', 'point_a', 'point_r', 'nolimit', 'red_light', 'avg_ahead', 'avg_n', 'avg_r', 'zone_ahead', 'zone', 'circle', 'mobile', 'unofficial', 'estimate', 'ticket'];
function fakeCamControl(b) {
    const raw = b && typeof b === 'object' && !Array.isArray(b) ? b.cam : undefined;
    if (raw !== null && raw !== undefined && typeof raw !== 'string') return [400, { error: 'bad_request', message: 'cam: a preset or ""' }];
    const name = String(raw || '').trim(), off = !name || name === 'off' || name === 'none';
    if (!off && CAM_NAMES.indexOf(name) < 0) return [400, { error: 'bad_request', message: 'no camera preset "' + name + '": one of ' + CAM_NAMES.join(', ') }];
    state.fakeCam = off ? '' : name;
    if (child) child.send({ t: 'fakeCam', name: state.fakeCam });
    log('info', 'bench: fake speed camera ' + (off ? 'off' : name));
    return [200, { ok: true, cam: off ? null : name }];
}

/* ---------- HTTP ---------- */

/** The body of a POST as JSON: the legacy routes keep their leniency (empty or unparsable: {}). */
const lenient = (b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : {});

// No request may take the bench down: an exception in a handler answers 500 and is logged (a page on another site
// could otherwise kill it with <img src="http://localhost:8078/px?key=%">).
const web = http.createServer((req, res) => {
    handleWeb(req, res).catch((e) => {
        log('error', 'http ' + req.method + ' ' + String(req.url).split('?')[0] + ': ' + (e && e.message || e));
        try { if (!res.headersSent) res.writeHead(500); res.end(); } catch (x) { /* the socket is gone */ }
    });
});

/** A query string as an object; a malformed %-escape makes it null. */
function parseQuery(query) {
    const q = {};
    try {
        query.split('&').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) q[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); });
    } catch (e) { return null; }
    return q;
}

async function handleWeb(req, res) {
    // bench/studio/API.md §3, before any route: the Host, then for POST/PUT/DELETE/PATCH the Origin, Sec-Fetch-Site and
    // Content-Type (a page on another site can't drive the bench or write files), and a body of at most 2 MiB
    if (!security.hostOk(req)) { res.writeHead(403); return res.end(); }
    const url = req.url.split('?')[0], query = req.url.split('?').slice(1).join('?');
    let body;
    if (security.isUnsafe(req.method)) {
        const no = security.unsafeRefusal(req, PORT);
        if (no) return security.sendError(res, no[0], no[1]);
        const got = await security.readBody(req);
        if (got.aborted) { try { res.destroy(); } catch (e) { /* gone */ } return; }   // the client went away mid-body
        if (got.tooLarge) return security.sendTooLarge(req, res);
        const parsed = security.parseJson(got.raw);
        if (url.indexOf('/api/') === 0 && !parsed.ok) return security.sendError(res, 400, 'bad_json');
        body = parsed.ok ? parsed.value : {};
    }
    if (req.method === 'GET' && url === '/') {
        // the studio; with only=1 (tools/previews.py, headless screenshots) the engineer page as before
        if (!studio || /(?:^|&)only=1(?:&|$)/.test(query)) return pages.engineer(res);
        return pages.index(res);
    }
    if (req.method === 'GET' && url === '/engineer') return pages.engineer(res);
    if (req.method === 'GET' && url.indexOf('/studio/') === 0) return pages.file(res, url.slice('/studio/'.length));
    if (req.method === 'POST' && url === '/api/bench/hud') {
        const [status, out] = switchHud(body);
        return security.sendJson(res, status, out);
    }
    if (req.method === 'POST' && url === '/api/bench/alert') {
        const [status, out] = fakeAlertControl(body);
        return security.sendJson(res, status, out);
    }
    if (req.method === 'POST' && url === '/api/bench/cam') {
        const [status, out] = fakeCamControl(body);
        return security.sendJson(res, status, out);
    }
    if (url.indexOf('/api/') === 0) {
        if (!studio) return security.sendError(res, 404, 'no_studio');
        return studio.handle(req, res, url, query, body);
    }
    if (req.method === 'GET' && url === '/px') {
        const q = parseQuery(query);
        const px = q && pixelRect(q);
        if (!px) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(px);
    }
    if (req.method === 'GET' && url === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        clients.add(res);
        req.on('close', () => clients.delete(res));
        send(helloMsg(), res);
        send(hudMsg(), res);
        logLines.forEach((e) => send(e, res));
        send({ t: 'scene', layers: sceneMeta(), pixels: pixelBytes(), cuts: Array.from(cuts.values()), bmw: bmwState() }, res);
        layers.forEach((l) => sendPixels(l, res));
        if (lastSettings) send(lastSettings, res);
        if (lastStatus) send(lastStatus, res);
        send({ t: 'app', state: child ? 'running' : 'stopped' }, res);
        send(buildEv, res);
        if (studio) studio.onConnect(res);
        return;
    }
    const b = lenient(body);
    if (req.method === 'POST' && url === '/signals') {
        state.signals = { t: 'signals', mode: b.mode === 'manual' ? 'manual' : 'demo', values: b.values && typeof b.values === 'object' ? b.values : {} };
        if (child) child.send(state.signals);
        if (studio) studio.legacySignals();
        sceneChanged();      // BMW's own pop-up or warning on the page's backdrop
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/drive') {
        state.drive = { t: 'drive', value: b.value === null || b.value === undefined ? null : b.value };
        if (child) child.send(state.drive);
        if (studio) studio.legacyDrive(state.drive.value);
        log('info', 'bench: drive mode ' + JSON.stringify(state.drive.value));
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/shift-test') {
        // the page's "Test the shift lights" button (hud.testShift)
        if (!child) { res.writeHead(409); return res.end('app not running'); }
        child.send({ t: 'shiftTest' });
        log('info', 'bench: shift-light test');
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/nav') {
        // a fake route for the HUD's directions (fake-nav.js): turn, roundabout, lanes, then, uturn, off
        state.fakeNav = { t: 'nav', scenario: String(b.scenario || 'off') };
        if (child) child.send(state.fakeNav);
        if (studio) studio.legacyNav(state.fakeNav.scenario);
        log('info', 'bench: directions ' + state.fakeNav.scenario);
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/demo') {
        // the page's "Play demo" / "Stop demo" button (hud.playDemo / hud.stopDemo); body { play: true | false, at: ms into the show }
        if (!child) { res.writeHead(409); return res.end('app not running'); }
        child.send({ t: 'demo', play: b.play !== false, at: Number(b.at) || 0 });
        log('info', 'bench: ' + (b.play !== false ? 'play' : 'stop') + ' the demo');
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/alerts-demo') {
        // the page's "Show BMW warnings" (hud.playAlertsDemo / stopAlertsDemo); body { play, at: s into it, step: index | id }
        if (!child) { res.writeHead(409); return res.end('app not running'); }
        child.send({ t: 'alertsDemo', play: b.play !== false, at: Number(b.at) || 0, step: b.step });
        log('info', 'bench: ' + (b.play !== false ? 'show' : 'stop') + ' the BMW warnings demo');
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/restart') {
        restartApp('restart button');
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/cap') {
        // The layer cap, set live from the page. The app restarts so it registers its layers again under the new cap.
        const n = Math.max(0, Math.floor(Number(b.cap) || 0));
        if (n !== layerCap) {
            layerCap = n;
            send(helloMsg());
            restartApp('layer cap set to ' + (n || 'unlimited') + ', the app registers its layers again');
        }
        res.writeHead(204); return res.end();
    }
    if (req.method === 'POST' && url === '/setting') {
        // Pressed on the stub's RHMI components, as the car's settings page sends it (run-app.js).
        if (!child) { res.writeHead(409); return res.end('app not running'); }
        child.send({ t: 'set', key: b.key, value: b.value });
        log('info', 'bench: setting ' + b.key + ' = ' + JSON.stringify(b.value));
        res.writeHead(204); return res.end();
    }
    res.writeHead(404); res.end();
}

/** Opens the page in the browser (macOS), unless BENCH_NO_OPEN=1. */
function openBrowser() {
    if (process.env.BENCH_NO_OPEN === '1' || process.platform !== 'darwin') return;
    execFile('open', ['http://localhost:' + PORT + '/'], (e) => { if (e) log('warn', 'cannot open the browser: ' + e.message); });
}

web.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
        // a second double-click: the studio already runs on this port, so just bring its page up
        console.log('Студия уже запущена: http://localhost:' + PORT + '/ (порт ' + PORT + ' занят)');
        try { renderServer.close(); } catch (x) { /* not listening */ }
        try { fs.unlinkSync(SOCK); } catch (x) { /* gone */ }
        openBrowser();
        setTimeout(() => process.exit(0), 300);
        return;
    }
    console.error('bench: web server: ' + (e && e.stack || e));
    shutdown();
});

try { fs.unlinkSync(SOCK); } catch (e) { /* not there */ }
renderServer.listen(SOCK, () => {
    web.listen(PORT, '127.0.0.1', () => {
        log('info', 'bench renderer on ' + SOCK);
        log('info', 'open http://localhost:' + PORT + (studio ? ' (Cat Clusters Studio; the engineer page is /engineer)' : ''));
        if (layerCap) log('info', 'layer cap ' + layerCap + ' (BENCH_LAYER_CAP): layers past it get state waiting and are not drawn');
        log('info', 'target hud: ' + hudKey() + (hudKey() === '800x480' ? ' (a G-series HUD; BENCH_HUD=480x240 for the F40\'s)' : ' (the F-series HUD of an F40, slot 0x373; its window and BMW\'s items are approximate)'));
        log('info', 'the service\'s limits: ' + LAYERS_PER_CLIENT + ' layers per connection, ' + TOTAL_LAYERS + ' across every connection, pixel memory ' + (PIXEL_BYTES ? mib(PIXEL_BYTES) : 'unlimited') + ' (every image counted twice)');
        if (benchStands) benchStands.start();
        if (waze) waze.start();
        else log('info', 'waze: ' + (process.env.BENCH_NO_WAZE === '1' ? 'no fake Waze (BENCH_NO_WAZE=1)' : 'WAZE_STATUS / WAZE_CTL set from outside: start bench/fake-waze.js yourself'));
        if (studio) studio.init();
        startApp();
        openBrowser();
    });
});
function shutdown() {
    stopping = true;
    if (studio) studio.stop();
    if (child) child.kill('SIGTERM');
    if (dying) { try { dying.kill('SIGTERM'); } catch (e) { /* gone */ } }
    if (waze) waze.stop();
    if (benchStands) benchStands.stop();
    try { fs.unlinkSync(SOCK); } catch (e) { /* gone */ }
    process.exit(0);
}
// however the server ends (a crash included), its children go with it: run-app leaves on its own when the IPC
// channel closes, but the fake Waze has none and would live on, fighting the next bench's fake over its files
// (SIGKILL: run-app's own SIGTERM handler only exits, and it can't run while its event loop is stuck)
process.on('exit', () => {
    if (child) { try { child.kill('SIGKILL'); } catch (e) { /* gone */ } }
    if (dying) { try { dying.kill('SIGKILL'); } catch (e) { /* gone */ } }
    if (waze) waze.stop();
    try { fs.unlinkSync(SOCK); } catch (e) { /* gone */ }
});
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
