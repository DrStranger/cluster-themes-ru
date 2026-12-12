'use strict';
// SPDX-License-Identifier: MIT
/**
 * grab.js - the centre-screen grabber checks of the CarPlay mirror probe (Cluster Themes RU).
 *
 * BMW's /usr/bin/winston-grabber captures the composed centre screen (1920x720). Known from others' code on cars
 * (facts only, none of their code): -s/--screen center, -g/--geometry WxH, -f/--fps N, -n/--num-frames N (0: until
 * killed), -p/--pipeline "<encoder>,<sink>": rgb (raw BGRA), jpeg_msdk(num_frames=1), h264_msdk(...); the file sink
 * opens a path (a FIFO for a stream: never stdout, never a tmpfs file). It needs XDG_RUNTIME_DIR=/run/wayland.
 *
 * run(opts, onProgress, done): P0 environment, P1 help and plugins, P2 one JPEG, P3 one raw frame, P4 geometry
 * (does --geometry scale or crop), then with opts.streams: P5 a 10 s baseline, P6 a 60 s raw stream at the window's
 * size and 8 fps, P7 30 s at 1920x720. Everything measured goes into one result object (status.json "grab").
 * Node 8: no ?. ?? or catch without a binding; spawn has no timeout (own timers).
 */
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const GRABBER = process.env.MIRROR_GRABBER || '/usr/bin/winston-grabber';
const WAYLAND = process.env.MIRROR_WAYLAND || '/run/wayland/wayland-0';
const ENV = Object.assign({}, process.env, { XDG_RUNTIME_DIR: path.dirname(WAYLAND), WAYLAND_DISPLAY: path.basename(WAYLAND) });
const NATIVE = { w: 1920, h: 720 };
const NATIVE_BYTES = NATIVE.w * NATIVE.h * 4;
const NOISE = /intel_bufmgr_gem\.c:|^\s*$/;
const DUR = +(process.env.MIRROR_DUR_SCALE || 1);   // tests only: shorter streams

const now = () => Date.now();
const cut = (s, n) => String(s === undefined || s === null ? '' : s).slice(0, n);
const readText = (f, max) => { try { return fs.readFileSync(f, 'utf8').slice(0, max || 4096); } catch (e) { return null; } };
const tryUnlink = (f) => { try { fs.unlinkSync(f); } catch (e) { /* not there */ } };
const fileSize = (f) => { try { return fs.statSync(f).size; } catch (e) { return -1; } };

/* ---------------- measurements ---------------- */

let CLK_TCK = 100;
function initClk(cb) {
    cp.execFile('getconf', ['CLK_TCK'], { timeout: 2000 }, (e, out) => { const n = parseInt(out, 10); if (n > 0) CLK_TCK = n; cb(); });
}
/** utime + stime ticks of a process, or null. */
function procTicks(pid) {
    const s = readText('/proc/' + pid + '/stat', 2048);
    if (!s) return null;
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return (+f[11]) + (+f[12]);
}
function procRssKb(pid) {
    const s = readText('/proc/' + pid + '/status', 4096);
    const m = s && /VmRSS:\s+(\d+)/.exec(s);
    return m ? +m[1] : null;
}
/** [busy, total] jiffies of the whole system, or null. */
function sysTicks() {
    const s = readText('/proc/stat', 1024);
    if (!s) return null;
    const f = s.split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
    const total = f.reduce((a, b) => a + (b || 0), 0), idle = (f[3] || 0) + (f[4] || 0);
    return [total - idle, total];
}
/** The highest temperature of every thermal zone, deg C, or null. */
function temps() {
    let out = [];
    try {
        out = fs.readdirSync('/sys/class/thermal').filter((d) => /^thermal_zone\d+$/.test(d)).map((d) => {
            const t = parseInt(readText('/sys/class/thermal/' + d + '/temp', 32), 10);
            return isFinite(t) ? t / 1000 : null;
        }).filter((t) => t !== null);
    } catch (e) { /* none */ }
    return out.length ? Math.round(Math.max.apply(null, out) * 10) / 10 : null;
}
/** nr_throttled of this unit's cpu cgroup (cgroup v1), or null. */
function throttled() {
    const s = readText('/proc/self/cgroup', 4096);
    const m = s && /^\d+:[^:]*\bcpu\b[^:]*:(.*)$/m.exec(s);
    if (!m) return null;
    for (const base of ['/sys/fs/cgroup/cpu,cpuacct', '/sys/fs/cgroup/cpu']) {
        const t = readText(base + m[1] + '/cpu.stat', 1024);
        const n = t && /nr_throttled (\d+)/.exec(t);
        if (n) return +n[1];
    }
    return null;
}
/** pids of processes whose comm or command line matches. */
function findProcs(re) {
    const out = [];
    try {
        fs.readdirSync('/proc').forEach((d) => {
            if (!/^\d+$/.test(d) || +d === process.pid) return;
            const cmd = (readText('/proc/' + d + '/cmdline', 512) || '').replace(/\0/g, ' ').trim();
            const comm = (readText('/proc/' + d + '/comm', 64) || '').trim();
            if (re.test(comm) || re.test(cmd)) out.push({ pid: +d, comm, cmd: cut(cmd, 160) });
        });
    } catch (e) { /* no /proc */ }
    return out;
}

/** CPU of the grabber, this node process, winston and the system over an interval: start() -> stop() in % of a core. */
function cpuMeter(getGrabberPid) {
    const winston = (findProcs(/^winston$/)[0] || {}).pid;
    const t0 = process.hrtime(), u0 = process.cpuUsage(), s0 = sysTicks(), w0 = winston ? procTicks(winston) : null;
    let g0 = null, gp = null;
    return {
        mark() { gp = getGrabberPid(); g0 = gp ? procTicks(gp) : null; },
        read() {
            const dt = process.hrtime(t0), secs = dt[0] + dt[1] / 1e9;
            const u = process.cpuUsage(u0), s1 = sysTicks();
            const pct = (ticks) => (ticks === null ? null : Math.round(ticks / CLK_TCK / secs * 1000) / 10);
            const g1 = gp ? procTicks(gp) : null, w1 = winston ? procTicks(winston) : null;
            return {
                grabber: g0 !== null && g1 !== null ? pct(g1 - g0) : null,
                node: Math.round((u.user + u.system) / 1e6 / secs * 1000) / 10,
                winston: w0 !== null && w1 !== null ? pct(w1 - w0) : null,
                system: s0 && s1 && s1[1] > s0[1] ? Math.round((s1[0] - s0[0]) / (s1[1] - s0[1]) * 1000) / 10 : null,
            };
        },
    };
}

/* ---------------- images ---------------- */

/** A JPEG's size from its SOF marker, or null. */
function jpegSize(b) {
    if (!b || b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
    let i = 2;
    while (i + 9 < b.length) {
        if (b[i] !== 0xFF) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xD8 || m === 0xD9 || (m >= 0xD0 && m <= 0xD7) || m === 0x01 || m === 0xFF) { i += 2; continue; }
        const len = b.readUInt16BE(i + 2);
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
    }
    return null;
}
const luma = (b, o) => (b[o + 2] * 77 + b[o + 1] * 150 + b[o] * 29) >> 8;   // BGRA
/** alpha range, mean luma of a BGRA frame (every 64th pixel). */
function frameStats(b) {
    let aMin = 255, aMax = 0, sum = 0, n = 0;
    for (let o = 0; o + 3 < b.length; o += 256) { const a = b[o + 3]; if (a < aMin) aMin = a; if (a > aMax) aMax = a; sum += luma(b, o); n++; }
    const mean = n ? Math.round(sum / n) : 0;
    return { alphaMin: aMin, alphaMax: aMax, meanLuma: mean, dark: mean < 3 };
}
/** Does a WxH capture scale the native frame, crop its top-left or its centre? (a static scene: A1 and A2 agree) */
function geometryVerdict(B, w, h, A1, A2) {
    if (!B || !A1 || B.length < w * h * 4 || A1.length < NATIVE_BYTES) return { verdict: 'unclear (short frame)' };
    const sx = NATIVE.w / w, sy = NATIVE.h / h, ox = Math.round((NATIVE.w - w) / 2), oy = Math.round((NATIVE.h - h) / 2);
    const at = (buf, W, x, y) => luma(buf, (y * W + x) * 4);
    let mS = 0, mT = 0, mC = 0, st = 0, n = 0;
    for (let y = 0; y < h; y += 4) {
        for (let x = 0; x < w; x += 4) {
            const v = at(B, w, x, y);
            const ax = Math.min(NATIVE.w - 1, Math.floor(x * sx)), ay = Math.min(NATIVE.h - 1, Math.floor(y * sy));
            mS += Math.abs(v - at(A1, NATIVE.w, ax, ay));
            mT += Math.abs(v - at(A1, NATIVE.w, x, y));
            mC += Math.abs(v - at(A1, NATIVE.w, Math.min(NATIVE.w - 1, x + ox), Math.min(NATIVE.h - 1, y + oy)));
            if (A2) st += Math.abs(at(A1, NATIVE.w, ax, ay) - at(A2, NATIVE.w, ax, ay));
            n++;
        }
    }
    mS /= n; mT /= n; mC /= n; st = A2 ? st / n : 0;
    const r = { mScale: Math.round(mS * 10) / 10, mCropTL: Math.round(mT * 10) / 10, mCropC: Math.round(mC * 10) / 10, stable: st < 3 };
    if (!r.stable) r.verdict = 'unclear (screen moving)';
    else if (mS < 8 && mS < 0.5 * Math.min(mT, mC)) r.verdict = 'scaled';
    else if (mT < 8 && mT < 0.5 * Math.min(mS, mC)) r.verdict = 'cropped-tl';
    else if (mC < 8 && mC < 0.5 * Math.min(mS, mT)) r.verdict = 'cropped-center';
    else r.verdict = 'unclear';
    return r;
}

/* ---------------- running the grabber ---------------- */

const children = new Set();
/** Kills every grabber this module started (on SIGTERM / exit). */
function killAll() { children.forEach((c) => { try { c.kill('SIGKILL'); } catch (e) { /* gone */ } }); }

/** One grabber run to a file: { code, signal, ms, err }. */
function once(args, timeoutMs, cwd, cb) {
    const t0 = now();
    let c = null;
    try {
        c = cp.execFile(GRABBER, args, { env: ENV, cwd, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 65536 }, (e, out, err) => {
            children.delete(c);
            const lines = String(err || '').split('\n').filter((l) => !NOISE.test(l));
            cb({ code: e ? (typeof e.code === 'number' ? e.code : null) : 0, signal: e ? e.signal || null : null, ms: now() - t0,
                err: e && e.code === 'ENOENT' ? 'no grabber at ' + GRABBER : cut(lines.slice(-3).join(' | '), 300) || (e && e.killed ? 'timed out' : '') });
        });
        children.add(c);
    } catch (e) { cb({ code: null, signal: null, ms: 0, err: cut(e.message, 200) }); }
}

/** printable runs (>= min chars) of a binary file, those matching re, max n. */
function strings(file, re, min, n, maxBytes) {
    let b;
    try { const fd = fs.openSync(file, 'r'); b = Buffer.alloc(Math.min(maxBytes, fs.fstatSync(fd).size)); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); } catch (e) { return []; }
    const out = [], seen = {};
    let s = '';
    for (let i = 0; i <= b.length && out.length < n; i++) {
        const c = i < b.length ? b[i] : 0;
        if (c >= 0x20 && c < 0x7f) { s += String.fromCharCode(c); continue; }
        if (s.length >= min && re.test(s) && !seen[s]) { seen[s] = true; out.push(cut(s, 80)); }
        s = '';
    }
    return out;
}

/**
 * A raw stream to a FIFO for `secs`: frames/s, bytes, gaps, CPU, temperature. { geo, fps, frameBytes }.
 * The FIFO is opened O_RDWR before the grabber starts (the writer never sees "no reader"); one buffer is reused.
 */
function stream(dir, spec, alphaRef, cb) {
    const fifo = path.join(dir, 'raw.fifo');
    const r = { name: spec.name, geo: spec.geo, fps: spec.fps, secs: spec.secs, frames: 0, totalBytes: 0, firstByteMs: null, maxGapMs: 0,
        uniqueFrames: 0, alignErr: 0, rssKb: null, tempBefore: temps(), tempAfter: null, throttledBefore: throttled(), stopped: null, exit: null, stderrTail: [] };
    tryUnlink(fifo);
    cp.execFile('mkfifo', ['-m', '0600', fifo], { timeout: 2000 }, (me) => {
        if (me) { r.stopped = 'mkfifo failed: ' + cut(me.message, 80); return cb(r); }
        let fd, sock, g;
        try { fd = fs.openSync(fifo, fs.constants.O_RDWR | (fs.constants.O_NONBLOCK || 0)); sock = new net.Socket({ fd, readable: true, writable: false }); } catch (e) {
            if (fd !== undefined && !sock) try { fs.closeSync(fd); } catch (x) { /* closed */ }
            tryUnlink(fifo);
            r.stopped = 'fifo open failed: ' + cut(e.message, 80); return cb(r);
        }
        const buf = Buffer.allocUnsafe(spec.frameBytes);
        let got = 0, last = 0, done = false, stopT = null, firstT = null, watchT = null;
        const hashes = {};
        const t0 = now();
        const meter = cpuMeter(() => (g ? g.pid : null));
        sock.on('data', (c) => {
            if (r.firstByteMs === null) r.firstByteMs = now() - t0;
            r.totalBytes += c.length;
            let off = 0;
            while (off < c.length) {
                const n = Math.min(c.length - off, spec.frameBytes - got);
                c.copy(buf, got, off, off + n);
                got += n; off += n;
                if (got === spec.frameBytes) {
                    got = 0; r.frames++;
                    const t = now();
                    if (last) r.maxGapMs = Math.max(r.maxGapMs, t - last);
                    last = t;
                    if (r.frames % 10 === 1 && alphaRef !== null) {
                        for (let k = 0; k < 16; k++) { const o = Math.floor(k * (spec.frameBytes / 16) / 4) * 4 + 3; if (buf[o] !== alphaRef) { r.alignErr++; break; } }
                    }
                    let hsh = 0;
                    for (let k = 0; k < 256; k++) hsh = (hsh * 31 + buf[Math.floor(k * (spec.frameBytes / 256))]) | 0;
                    if (!hashes[hsh]) { hashes[hsh] = true; r.uniqueFrames++; }
                }
            }
        });
        sock.on('error', () => { /* closed under us */ });
        const finish = (why) => {
            if (done) return;
            done = true;
            if (stopT) clearTimeout(stopT); if (firstT) clearTimeout(firstT); if (watchT) clearInterval(watchT);
            r.cpu = meter.read();
            r.rssKb = g ? procRssKb(g.pid) : r.rssKb;
            r.tempAfter = temps();
            const th = throttled();
            r.throttled = th !== null && r.throttledBefore !== null ? th - r.throttledBefore : null;
            r.stopped = r.stopped || why;
            const end = () => {
                const secs = (now() - t0) / 1000;
                r.fpsMeas = Math.round(r.frames / Math.max(0.001, secs - (r.firstByteMs || 0) / 1000) * 10) / 10;
                r.bytesPerFrame = spec.frameBytes;
                r.rem = r.totalBytes % spec.frameBytes;
                try { sock.destroy(); } catch (e) { /* gone */ }
                tryUnlink(fifo);
                cb(r);
            };
            if (g && g.exitCode === null && g.signalCode === null) {
                const kt = setTimeout(() => { try { g.kill('SIGKILL'); } catch (e) { /* gone */ } }, 3000);
                g.once('exit', () => { clearTimeout(kt); end(); });
                try { g.kill('SIGTERM'); } catch (e) { clearTimeout(kt); end(); }
            } else end();
        };
        try {
            g = cp.spawn(GRABBER, ['--screen=center', '--geometry=' + spec.geo, '--fps=' + spec.fps, '--num-frames=0', '--pipeline=rgb,file', fifo],
                { env: ENV, cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
            children.add(g);
        } catch (e) { r.stopped = 'spawn failed: ' + cut(e.message, 80); return finish(r.stopped); }
        g.on('error', (e) => { r.stopped = e.code === 'ENOENT' ? 'no grabber at ' + GRABBER : 'grabber error: ' + cut(e.message, 80); finish(r.stopped); });
        g.on('exit', (code, signal) => { children.delete(g); r.exit = { code, signal }; if (!done) finish('grabber exited'); });
        let errBuf = '';
        if (g.stderr) g.stderr.on('data', (d) => {
            errBuf += d;
            const lines = errBuf.split('\n'); errBuf = lines.pop();
            lines.forEach((l) => { if (!NOISE.test(l)) { r.stderrTail.push(cut(l, 160)); if (r.stderrTail.length > 5) r.stderrTail.shift(); } });
        });
        setTimeout(() => meter.mark(), 300);
        if (done) return;
        firstT = setTimeout(() => { if (r.firstByteMs === null) finish('no frames in 6 s'); }, 6000);
        stopT = setTimeout(() => finish('done'), spec.secs * 1000 * DUR);
        let hot = 0;
        watchT = setInterval(() => {
            const t = temps();
            if (t !== null && t >= 95) finish('aborted: temperature ' + t);
            if (g) r.rssKb = procRssKb(g.pid) || r.rssKb;
            const s = sysTicks();
            if (s && watchT.prev && s[1] > watchT.prev[1]) { hot = (s[0] - watchT.prev[0]) / (s[1] - watchT.prev[1]) >= 0.9 ? hot + 1 : 0; if (hot >= 5) finish('aborted: system load over 90 %'); }
            watchT.prev = s;
        }, 1000);
    });
}

/* ---------------- the checks ---------------- */

/**
 * opts: { dir (scratch, ours), streams: bool, windowGeo: 'WxH' }. progress(partialResult, stepName) after each step;
 * done(result). Never throws; a step that fails is recorded and the next one runs.
 */
function run(opts, progress, done) {
    const dir = opts.dir;
    const R = { ts: now(), state: 'running', step: 'P0' };
    const step = (name) => { if (finished) throw new Error('run over'); R.step = name; progress(R, name); };   // a step after the watchdog stops its chain
    const watchdog = setTimeout(() => { R.state = 'aborted: watchdog'; killAll(); finish(); }, opts.streams ? 300000 : 90000);
    let finished = false;
    const finish = () => { if (finished) return; finished = true; clearTimeout(watchdog); R.step = null; if (R.state === 'running') R.state = 'done'; done(R); };
    try { fs.mkdirSync(dir, 0o700); } catch (e) { /* there */ }
    initClk(() => {
        // P0: the environment, without the grabber
        step('P0 environment');
        let st = null;
        try { st = fs.statSync(GRABBER); } catch (e) { /* missing */ }
        let wl = null;
        try { const s = fs.statSync(WAYLAND); wl = { uid: s.uid, gid: s.gid, mode: (s.mode & 0o777).toString(8) }; } catch (e) { /* missing */ }
        const grp = readText('/etc/group', 65536) || '';
        R.env = { grabber: st ? { size: st.size } : null, wayland: wl, uid: process.getuid ? process.getuid() : null,
            groups: process.getgroups ? process.getgroups().slice(0, 12) : null,
            groupDb: grp.split('\n').filter((l) => /^(mgu_wayland|video|tm_oap_app):/.test(l)).map((l) => cut(l, 80)),
            others: findProcs(/winston-grabber/).slice(0, 6), winstonPid: (findProcs(/^winston$/)[0] || {}).pid || null,
            clkTck: CLK_TCK, ncpu: os.cpus().length, temp: temps(), uptime: Math.round(parseFloat(readText('/proc/uptime', 64)) || 0) };
        const unit = ['/lib/systemd/system', '/usr/lib/systemd/system', '/etc/systemd/system'].map((d) => readText(d + '/centerscreengrabber.service', 4096)).filter(Boolean)[0];
        if (unit) R.env.bmwUnit = unit.split('\n').filter((l) => /^(ExecStart|User|Group|Environment)=/.test(l)).map((l) => cut(l, 160));
        if (!st) { R.state = 'no grabber at ' + GRABBER; return finish(); }
        // P1: help and plugins
        step('P1 help');
        {
            const t1 = now();
            cp.execFile(GRABBER, ['--help'], { env: ENV, cwd: dir, timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 65536 }, (e, out, err) => {
                R.help = { code: e ? (typeof e.code === 'number' ? e.code : null) : 0, ms: now() - t1,
                    text: cut((String(out || '') + String(err || '')).split('\n').filter((l) => !NOISE.test(l)).join('\n'), 2000) };
                R.strings = strings(GRABBER, /^-{1,2}[a-z]|usage|pipeline|plugin|geometry|fps|screen|num.frames|\.so|msdk|rgb|jpeg|mpegts|udp|crop|scale/i, 4, 80, 4 * 1048576);
                let pdir = '/usr/lib/winston-grabber', files = [];
                try { files = fs.readdirSync(pdir); } catch (e2) { pdir = null; }
                R.plugins = { dir: pdir, files: files.slice(0, 30) };
                // P2: one JPEG (hardware encoder), up to 3 tries (Winston may not be ready yet)
                step('P2 jpeg');
                const jpg = path.join(dir, 'probe.jpg');
                let tries = 0;
                const tryJpeg = () => {
                    tries++;
                    tryUnlink(jpg);
                    once(['--screen=center', '--num-frames=1', '--pipeline=jpeg_msdk(num_frames=1),file', jpg], 8000, dir, (j) => {
                        let b = null;
                        try { b = fs.readFileSync(jpg); } catch (e3) { /* none */ }
                        if ((!b || !b.length) && tries < 3) return setTimeout(tryJpeg, 3000);
                        const sz = jpegSize(b);
                        R.jpeg = { code: j.code, signal: j.signal, ms: j.ms, bytes: b ? b.length : 0, w: sz ? sz.w : null, h: sz ? sz.h : null, attempts: tries, err: j.err };
                        tryUnlink(jpg);
                        rawFrame();
                    });
                };
                tryJpeg();
            });
        }
        // P3: one raw frame (native size)
        let A1 = null;
        const rawFrame = () => {
            step('P3 raw');
            const f = path.join(dir, 'a1.rgb');
            tryUnlink(f);
            once(['--screen=center', '--num-frames=1', '--pipeline=rgb,file', f], 6000, dir, (x) => {
                try { A1 = fs.readFileSync(f); } catch (e) { A1 = null; }
                R.raw = Object.assign({ code: x.code, ms: x.ms, bytes: A1 ? A1.length : 0, err: x.err }, A1 && A1.length >= NATIVE_BYTES ? frameStats(A1) : {});
                tryUnlink(f);
                geometry();
            });
        };
        // P4: geometry: scaled or cropped, and the row stride
        const geometry = () => {
            step('P4 geometry');
            R.geo = [];
            const sizes = ['960x360', '1312x492', '1318x494'];
            let i = 0;
            const next = () => {
                if (i >= sizes.length) return streams();
                const g = sizes[i++], wh = g.split('x').map(Number), f = path.join(dir, 'g.rgb');
                tryUnlink(f);
                once(['--screen=center', '--geometry=' + g, '--num-frames=1', '--pipeline=rgb,file', f], 6000, dir, (x) => {
                    let B = null;
                    try { B = fs.readFileSync(f); } catch (e) { B = null; }
                    const e = { req: g, code: x.code, ms: x.ms, bytes: B ? B.length : 0, stride: B ? Math.round(B.length / wh[1]) : null, err: x.err };
                    tryUnlink(f);
                    if (B && B.length === NATIVE_BYTES) e.verdict = 'ignored';
                    if (g !== '960x360' || !B || e.verdict) { R.geo.push(e); return next(); }
                    // a second native frame right after: the scene must be still for the verdict
                    const f2 = path.join(dir, 'a2.rgb');
                    tryUnlink(f2);
                    once(['--screen=center', '--num-frames=1', '--pipeline=rgb,file', f2], 6000, dir, () => {
                        let A2 = null;
                        try { A2 = fs.readFileSync(f2); } catch (e2) { A2 = null; }
                        tryUnlink(f2);
                        R.geo.push(Object.assign(e, geometryVerdict(B, wh[0], wh[1], A1, A2)));
                        next();
                    });
                });
            };
            next();
        };
        // P5-P7: streams (only when asked: about 2 minutes, heavy)
        const streams = () => {
            A1 = null;
            if (!opts.streams) return finish();
            step('P5 baseline');
            const base = cpuMeter(() => null);
            const t0 = temps();
            setTimeout(() => {
                R.base = Object.assign(base.read(), { temp: t0 });
                const scaled = R.geo.filter((g) => g.verdict === 'scaled' || (g.req !== '960x360' && g.bytes && g.bytes !== NATIVE_BYTES))[0];
                const want = opts.windowGeo || '1318x494';
                const geoA = R.geo.some((g) => g.req === want && g.bytes && g.bytes !== NATIVE_BYTES) ? want : scaled ? scaled.req : '1920x720';
                const bytesOf = (geo) => { const e = R.geo.filter((g) => g.req === geo)[0]; const wh = geo.split('x').map(Number); return e && e.bytes ? e.bytes : wh[0] * wh[1] * 4; };
                const alpha = R.raw && R.raw.alphaMin === R.raw.alphaMax ? R.raw.alphaMin : null;
                R.stream = [];
                step('P6 stream A');
                stream(dir, { name: 'A', geo: geoA, fps: 8, secs: 60, frameBytes: bytesOf(geoA) }, alpha, (a) => {
                    R.stream.push(a);
                    progress(R, 'P6 stream A done');
                    setTimeout(() => {
                        step('P7 stream B');
                        stream(dir, { name: 'B', geo: '1920x720', fps: 8, secs: 30, frameBytes: NATIVE_BYTES }, alpha, (b) => {
                            R.stream.push(b);
                            finish();
                        });
                    }, 5000 * DUR);
                });
            }, 10000 * DUR);
        };
    });
}

module.exports = { run, killAll, jpegSize, frameStats, geometryVerdict, GRABBER };
