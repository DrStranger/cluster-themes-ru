'use strict';
// SPDX-License-Identifier: MIT
/**
 * probe.js - Cat Clusters' CarPlay mirror helper, probe build (Store tool cat-clusters-mirror, root; the app requires it).
 *
 * The mirror will copy CarPlay's map from the centre screen into the theme's map window (the phone's own cluster
 * map, Maps on cluster, under it whenever the centre screen shows something else). This build mirrors nothing: it
 * checks on the car what the mirror needs and shows the results on the Map tab of the app's Cluster section:
 *  - grab: BMW's winston-grabber under this unit (a JPEG, a raw frame, does --geometry scale), and on request from the
 *    theme a 60 s + 30 s raw stream: frames/s, CPU of the grabber, node and winston, temperature (grab.js);
 *  - carplay: CarPlayManager's screen state (PROJECTED / NATIVE) and route guidance over SOME/IP, and HMIContext's
 *    graphical context where a description of it is on the unit (someip_child.js, a child process);
 *  - bt (0.3.0): the Bluetooth probe, read only (bt_probe.js): the stack, the controller and its links, who holds it,
 *    whether a BLE central could live here beside CarPlay. Once 150 s after the head unit starts, and on request; the
 *    result in the status (bt), in /var/opt/<id>/bt-last.json and as one line in the journal. Shown under
 *    More › Checks › Developer details › Bluetooth.
 * Status: /run/<id>/status.json (0644), written atomically; the last full probe also in /var/opt/<id>/probe-last.json.
 * Requests from the theme: one JSON line on /run/<id>/ctl.sock (0660, the theme's group): {"op":"status"},
 * {"op":"probe"} (the grabber checks with the streams, about 3 minutes, one at a time), {"op":"grab"} (without),
 * {"op":"bt"} (the Bluetooth probe again: a few seconds; a result under 10 s old is kept).
 * The process never exits by itself (a stopped service off the head unit's list restarts the head unit): failures go
 * into the status. Node 8.16.2: no ?. ?? or catch without a binding.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const cp = require('child_process');
const grab = require('./grab');

const ID = 'cat-clusters-mirror';
const VERSION = '0.3.0';
const RUN = process.env.MIRROR_RUN || '/run/' + ID;
const VAR = process.env.MIRROR_VAR || '/var/opt/' + ID;
const STATUS = path.join(RUN, 'status.json');
const CTL = path.join(RUN, 'ctl.sock');
const SCRATCH = path.join(RUN, 'scratch');
const OAP = process.env.MIRROR_OAP_DIR || '/var/opt/public/oap';
const QUICK_AFTER_UPTIME_S = +(process.env.MIRROR_QUICK_AFTER || 120);   // the quick grabber check, once, this long after boot
const BT_AFTER_UPTIME_S = +(process.env.MIRROR_BT_AFTER || 150);         // the Bluetooth probe, once, this long after boot (CarPlay up by then)
const BT_FRESH_MS = 10000;
// the Bluetooth probe, loaded with care: the helper runs on without it
let btProbe = null, btLoadErr = null;
try { btProbe = require('./bt_probe'); } catch (e) { btProbe = null; btLoadErr = String((e && e.message) || e).slice(0, 120); }

const mono = () => { const t = process.hrtime(); return Math.round(t[0] + t[1] / 1e9); };
const cut = (s, n) => String(s === undefined || s === null ? '' : s).slice(0, n);
const readText = (f, max) => { try { return fs.readFileSync(f, 'utf8').slice(0, max || 4096); } catch (e) { return null; } };
/** A regular file another uid may control, read as root: never through a symlink, never blocking on a FIFO, at most max bytes. */
function readSafe(f, max) {
    let fd = null;
    try {
        fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
        const st = fs.fstatSync(fd);
        if (!st.isFile()) return null;
        const b = Buffer.alloc(Math.min(st.size, max));
        fs.readSync(fd, b, 0, b.length, 0);
        return b.toString('utf8');
    } catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}
const uptime = () => parseFloat(readText('/proc/uptime', 64)) || mono();
const log = (m) => { try { process.stdout.write(new Date().toISOString() + ' ' + m + '\n'); } catch (e) { /* no stdout */ } };

const S = {
    schema: 1, tool: ID, version: VERSION, pid: process.pid, startedAt: Date.now(), at: 0, seq: 0,
    busy: null, grab: null, carplay: { lib: null, desc: {}, avail: {}, screen: null, screenN: {}, screenRaw: null, guidance: null,
        guidanceSeq: '', ctx: null, ctxSeen: [], log: [], errors: [], childRestarts: 0, step: null },
    errors: [], last: null, socket: null, bt: null, btBusy: null,
};
const err = (where, e) => { S.errors.push(cut(new Date().toTimeString().slice(0, 8) + ' ' + where + ': ' + ((e && e.message) || e), 200)); if (S.errors.length > 8) S.errors.shift(); log('error ' + where + ': ' + ((e && e.stack) || e)); dirty(); };

/* ---------------- status file ---------------- */

let writeT = null;
function writeStatus() {
    writeT = null;
    S.at = Date.now(); S.seq++;
    try {
        let json = JSON.stringify(S);
        if (json.length > 64000) { const c = JSON.parse(json); if (c.grab) { delete c.grab.strings; delete c.grab.help; } json = JSON.stringify(c); }
        if (json.length > 64000) { const c = JSON.parse(json); if (c.bt) { delete c.bt.procs; if (c.bt.dbus) delete c.bt.dbus.wellKnown; c.bt.cut = true; } json = JSON.stringify(c); }
        fs.writeFileSync(STATUS + '.tmp', json, { mode: 0o644 });
        fs.renameSync(STATUS + '.tmp', STATUS);
    } catch (e) { log('status write: ' + e.message); }
}
/** The status written soon (at most twice a second), and every 5 s anyway (a heartbeat for the theme). */
function dirty() { if (!writeT) writeT = setTimeout(writeStatus, 500); }
setInterval(dirty, 5000);

/* ---------------- the grabber checks ---------------- */

function runGrab(streams, why) {
    if (S.busy) return false;
    S.busy = { op: streams ? 'probe' : 'grab', why, since: Date.now(), step: 'P0' };
    dirty();
    grab.run({ dir: SCRATCH, streams, windowGeo: '1318x494' }, (r, stepName) => {
        S.grab = r; if (S.busy) S.busy.step = stepName; dirty();
    }, (r) => {
        S.grab = r; S.busy = null;
        if (streams) {
            S.last = { at: Date.now(), grab: r };
            try { fs.writeFileSync(path.join(VAR, 'probe-last.json'), JSON.stringify(S.last), { mode: 0o644 }); } catch (e) { log('probe-last: ' + e.message); }
        }
        log('grabber check done: ' + r.state);
        dirty();
    });
    return true;
}

/* ---------------- the Bluetooth probe (read only, bt_probe.js) ---------------- */

/** One Bluetooth probe (trigger 'start' or 'app'): false when one runs, or the module did not load. */
function runBt(trigger) {
    if (S.btBusy || !btProbe) return false;
    S.btBusy = { since: Date.now(), trigger };
    dirty();
    btProbe.run({}, (r) => {
        r.trigger = trigger;
        S.bt = r; S.btBusy = null;
        try { fs.writeFileSync(path.join(VAR, 'bt-last.json'), JSON.stringify(r), { mode: 0o644 }); } catch (e) { log('bt-last: ' + e.message); }
        log(btProbe.summary(r));
        dirty();
    });
    return true;
}

/* ---------------- SOME/IP (a child process) ---------------- */

let child = null, childBackoff = 5, lastBeat = 0, stepAt = 0, libMissing = false;
function screenOf(v) {
    const o = v && typeof v === 'object' ? (v.screenOwner !== undefined ? v.screenOwner : v[Object.keys(v)[0]]) : v;
    return o === 'PROJECTED' || o === 0 ? 'PROJECTED' : o === 'NATIVE' || o === 1 ? 'NATIVE' : 'other';
}
function boolOf(v) { const x = v && typeof v === 'object' ? v.projectedGuidanceActive : v; return x === true || x === 1 || x === 'true'; }
function cpLog(key, name, short) { const c = S.carplay; c.log.push([mono(), key, name, cut(short, 60)]); if (c.log.length > 20) c.log.shift(); }

function onChild(m) {
    const c = S.carplay;
    if (!m || typeof m !== 'object') return;
    if (m.ev === 'hb') { lastBeat = mono(); return; }
    lastBeat = mono();
    if (m.ev === 'lib') { c.lib = m.ok ? 'ok ' + m.from : 'missing: ' + cut(m.error, 200); libMissing = !m.ok; }
    else if (m.ev === 'desc') c.desc[m.key] = m.label || 'none: ' + cut(m.why, 120);
    else if (m.ev === 'step') { c.step = m.key + ' ' + m.name; stepAt = mono(); if (m.name === 'ready' || m.name === 'failed') { c.step = null; stepAt = 0; } }
    else if (m.ev === 'avail') { c.avail[m.key] = m.a; cpLog(m.key, 'avail', String(m.a)); }
    else if (m.ev === 'err') { c.errors.push(cut(m.key + ' ' + m.name + ': ' + m.e, 160)); if (c.errors.length > 5) c.errors.shift(); }
    else if (m.ev === 'value') {
        cpLog(m.key, m.name, JSON.stringify(m.v));
        if (m.key === 'cpm' && m.name === 'onScreenChange') {
            const s = screenOf(m.v);
            c.screen = s; c.screenN[s] = (c.screenN[s] || 0) + 1; c.screenRaw = cut(JSON.stringify(m.v), 60);
        } else if (m.key === 'cpm' && m.name === 'projectedGuidanceActive') {
            const g = boolOf(m.v);
            if (g !== c.guidance) { c.guidance = g; c.guidanceSeq = (c.guidanceSeq ? c.guidanceSeq + '→' : '') + (g ? '1' : '0'); c.guidanceSeq = c.guidanceSeq.slice(-24); }
        } else if (m.key === 'ctx' && m.name === 'currentGraphicalContext') {
            const v = m.v;
            c.ctx = v && typeof v === 'object' ? { vc: v.visibleContext, fi: v.focusIndex, li: v.listIndex } : { raw: cut(JSON.stringify(v), 40) };
            const k = String(c.ctx.vc !== undefined ? c.ctx.vc : c.ctx.raw);
            const seen = c.ctxSeen.filter((e) => e[0] === k && e[1] === c.screen)[0];
            if (seen) seen[2]++; else if (c.ctxSeen.length < 16) c.ctxSeen.push([k, c.screen, 1]);
        } else if (m.key === 'ctx') c[m.name === 'currentSplitScreenState' ? 'split' : 'app'] = cut(JSON.stringify(m.v), 60);
    }
    dirty();
}

function startChild() {
    child = null;
    lastBeat = mono(); stepAt = 0;
    try {
        child = cp.fork(path.join(__dirname, 'someip_child.js'), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    } catch (e) { err('someip child', e); return setTimeout(startChild, 60000); }
    const me = child;
    child.on('message', onChild);
    const gone = (why) => {
        if (child !== me) return;
        child = null;
        S.carplay.childRestarts++;
        cpLog('child', 'exit', why);
        dirty();
        if (stopping) return;
        const wait = libMissing ? 600 : childBackoff;      // no library: rarely
        childBackoff = Math.min(60, childBackoff * 2);
        setTimeout(startChild, wait * 1000);
    };
    // a fork that never started (EAGAIN under TasksMax, EMFILE) emits 'error' and no 'exit'
    child.on('error', (e) => { err('someip child', e); if (me.pid === undefined || me.exitCode < 0) gone('fork failed: ' + (e.code || e.message)); });
    child.on('exit', (code, signal) => gone(code + ' ' + signal));
}
// a native step stuck for 20 s, or no heartbeat for 30 s: the child is killed (and started again)
setInterval(() => {
    if (!child) return;
    const t = mono();
    if ((stepAt && S.carplay.step && t - stepAt > 20) || t - lastBeat > 30) {
        err('someip child', 'stuck at ' + (S.carplay.step || 'no heartbeat') + ', killed');
        try { child.kill('SIGKILL'); } catch (e) { /* gone */ }
    }
}, 5000);

/* ---------------- the theme's requests ---------------- */

/** The app's group: the gid of its app folder (oap_<uid>, whose source/package.json names cat_clusters), else tm_oap_app. */
function themeGid() {
    try {
        for (const d of fs.readdirSync(OAP)) {
            if (!/^oap_\d+$/.test(d)) continue;
            const pj = readSafe(path.join(OAP, d, 'source', 'package.json'), 65536);
            let name = null;
            try { name = JSON.parse(pj).name; } catch (e) { name = null; }
            if (name === 'cat_clusters') return { gid: fs.lstatSync(path.join(OAP, d)).gid, from: d };   // exactly our app
        }
    } catch (e) { /* no apps folder */ }
    const g = /^tm_oap_app:[^:]*:(\d+):/m.exec(readText('/etc/group', 65536) || '');
    return g ? { gid: +g[1], from: 'tm_oap_app' } : null;
}

let server = null;
function listen() {
    try { fs.unlinkSync(CTL); } catch (e) { /* not there */ }
    server = net.createServer((sock) => {
        let buf = '';
        sock.setEncoding('utf8');
        sock.setTimeout(5000, () => sock.destroy());
        sock.on('error', () => {});
        sock.on('data', (d) => {
            buf += d;
            if (buf.length > 4096) return sock.destroy();
            const i = buf.indexOf('\n');
            if (i < 0) return;
            let q = null;
            try { q = JSON.parse(buf.slice(0, i)); } catch (e) { q = null; }
            sock.end(JSON.stringify(answer(q)) + '\n');
        });
    });
    server.on('error', (e) => { err('ctl socket', e); setTimeout(listen, 30000); });
    server.listen(CTL, () => {
        const g = themeGid();
        try {
            if (g && process.getuid && process.getuid() === 0) fs.chownSync(CTL, 0, g.gid);
            fs.chmodSync(CTL, g ? 0o660 : 0o666);
            S.socket = { path: CTL, group: g ? g.from + ' ' + g.gid : 'none found: open to all' };
        } catch (e) { err('ctl socket mode', e); }
        dirty();
    });
}
function answer(q) {
    if (!q || typeof q.op !== 'string') return { type: 'error', error: 'bad request' };
    if (q.op === 'status') return { type: 'ok', op: 'status', busy: S.busy, version: VERSION };
    if (q.op === 'bt') {
        if (!btProbe) return { type: 'error', op: 'bt', error: 'bt probe did not load: ' + (btLoadErr || '?') };
        if (S.btBusy) return { type: 'ok', op: 'bt', started: false, why: 'running' };
        if (S.bt && Date.now() - S.bt.at < BT_FRESH_MS) return { type: 'ok', op: 'bt', started: false, why: 'fresh' };
        runBt('app');
        return { type: 'ok', op: 'bt', started: true };
    }
    if (q.op === 'probe' || q.op === 'grab') {
        if (S.busy) return { type: 'error', op: q.op, error: 'busy: ' + S.busy.op + ' ' + (S.busy.step || '') };
        runGrab(q.op === 'probe', 'asked by the theme');
        return { type: 'ok', op: q.op };
    }
    return { type: 'error', op: q.op, error: 'unknown op' };
}

/* ---------------- start, stop ---------------- */

let stopping = false;
function stop() {
    if (stopping) return;
    stopping = true;
    grab.killAll();
    if (child) try { child.kill('SIGTERM'); } catch (e) { /* gone */ }
    try { if (server) server.close(); } catch (e) { /* closed */ }
    try { fs.unlinkSync(CTL); } catch (e) { /* gone */ }
    setTimeout(() => process.exit(0), 500);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('uncaughtException', (e) => { if (!(e && e.message === 'run over')) err('uncaught', e); });   // 'run over': a grabber step after its watchdog (grab.js)
process.on('unhandledRejection', (e) => err('rejection', e));

function main() {
    try { fs.mkdirSync(RUN, 0o755); } catch (e) { /* systemd made it */ }
    try { fs.mkdirSync(SCRATCH, 0o700); } catch (e) { /* there */ }
    try { fs.mkdirSync(VAR, 0o755); } catch (e) { /* there */ }
    try { S.last = JSON.parse(readText(path.join(VAR, 'probe-last.json'), 262144)); } catch (e) { S.last = null; }
    // the last Bluetooth probe (of an earlier start) until this start's own
    try { const b = JSON.parse(readText(path.join(VAR, 'bt-last.json'), 262144)); S.bt = b && typeof b === 'object' && b.v ? Object.assign(b, { old: true }) : null; } catch (e) { S.bt = null; }
    if (!btProbe) err('bt probe', 'did not load: ' + btLoadErr);
    writeStatus();
    listen();
    // the first 10 s quiet (an update watches the service that long); SOME/IP after that, the quick grabber check once
    // the head unit has been up a while
    setTimeout(startChild, 10000);
    const quick = () => { if (uptime() >= QUICK_AFTER_UPTIME_S) runGrab(false, 'at start'); else setTimeout(quick, 10000); };
    setTimeout(quick, 12000);
    const bt = () => { if (uptime() >= BT_AFTER_UPTIME_S) runBt('start'); else setTimeout(bt, 10000); };
    setTimeout(bt, 15000);
    log(ID + ' ' + VERSION + ' started');
}
main();
