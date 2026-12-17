'use strict';
/**
 * runs_check.js - checks the car's own run timer (shared/runs.js, 0.31.0) on synthetic drives:
 *
 *   node tools/runs_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure. The real runs.js on a stand-in hub (one
 * Vehicle2 statusCarSpeed2 handler, fed as the car would) with virtual clocks: mono (the steady clock every sample is
 * stamped by), the wall clock apart from it, and the timer queue. A drive is a speed curve (standing, then legs of
 * constant acceleration) sampled as a car might send it; the truth is where the curve crosses 1 (the 0-100's start),
 * 80, 96.5606, 100 and 120 km/h.
 *   R1  10 Hz with +-30 ms jitter, 100 seeds, 0.5 g then 0.4 g: 0-100 and 80-120 within 0.05 s on each.
 *   R2  43 Hz handed over in bursts (2-4 samples within 2 ms every 70-95 ms): within 0.03 s, 0.015 s on average.
 *   R3  20 and 50 Hz evenly: within 0.03 s; a finish with no sample after it fixed after 300 ms.
 *   R4  sent on change: one 0, 30 s of silence, the first sample 2.6 km/h (the dead zone): the start within 0.05 s,
 *       start=extrap; a flat first slope: the start no earlier than 500 ms before the first moving sample.
 *   R5  a steady 79.5 km/h, 5 s of silence, then flat out: the 80-120's start within 0.05 s.
 *   R6  aborts: a lift (-3.5), over 20 s, a 600 ms gap, a sample with no value, a sleep (mono +30 s): drop, time, gap,
 *       invalid, gap, no result.
 *   R7  standing 0.8 s, then off (or creeping from 2 km/h): no 0-100; 1.2 s: one.
 *   R8  80-120 from 85 (no crossing): none; down to 78 and flat out: one.
 *   R9  the wall clock an hour on or back mid-run: the same t; 'at' the wall clock at the finish; before 2026: null.
 *   R10 0-100 in 2.0 s, 80-120 in 1.2 s: dropped, a 'sig run dropped' line each.
 *   R11 5 Hz; 10 Hz with one 300 ms gap: q low, no best, the card says so (RU and HUD).
 *   R12 one launch to 125: both results; the 0-100's card, replaced by the 80-120's at its finish, 6 s.
 *   R13 0-100 in 13 s: no card, no best; onRun has it, fit for the meta.
 *   R14 the buckets: sport 5.0, comfort 5.4, then comfort 5.2 / sport 5.1 / eco 6.0 / an unknown mode: new / no /
 *       first / other; their words.
 *   R15 data/runs.json: v2 through tmp, fsync, rename; a write that throws leaves the old file, one warning; a torn,
 *       empty or listed one is none; the old timer's panel and hud files: the best before, never compared.
 *   R16 units on us: the kind 0-60mph (its card, the HUD's 0-60), never in onRun.
 *   R18 the log: each line's format; an abort only past half the way; 100 traffic lights 0 -> 50: not one line.
 *   R19 rubbish into the handler: no exception; one hub.watch, Vehicle2 statusCarSpeed2, at once.
 *   R21 sent periodically at 10, 20 and 50 Hz with a 2.6 km/h dead zone (the last 0 is no standstill; 0.5 g, and 0.8 g
 *       reached over 300 ms): within 0.05 s, start=extrap; at 50 Hz with a new value only every 100 ms: none lost.
 *   R22 sent on change, a launch's first samples lost: up to 450 ms timed; 600-1000 ms no result (the start unknown).
 *   (R17 the Drag theme and R20 the demo drive: tools/speed_check.js, on the real engine.)
 * Also: the card's words (Runs.noteRu, Runs.hudText), F.RUN frozen and read by runs.js.
 * Plain Node 8 (the car's 8.16.2); data goes to a temporary folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const Runs = require(path.join(SHARED, 'runs.js'));
const F = require(path.join(SHARED, 'rec_format.js'));
const RUN = F.RUN;

let passed = 0, failed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
const J = (x) => JSON.stringify(x);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'runs_check-'));
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
process.on('exit', () => { try { rmTree(TMP); } catch (e) { /* gone */ } });
const problems = [];
process.on('uncaughtException', (e) => { console.log('FAIL uncaught: ' + (e && e.stack || e)); process.exit(1); });

/** A small seeded random (mulberry32). */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const G = 9.80665 * 3.6;              // km/h per s at 1 g
const WALL0 = Date.UTC(2026, 10, 20, 9, 0, 0);

/* ---------------- a Runs on a stand-in hub, the clocks virtual ---------------- */

function world(o) {
    o = o || {};
    const w = { mono: 1e6, wallOff: WALL0 - 1e6, logs: [], watches: [], runs: [], starts: [], timers: [], units: o.units || 'metric',
        cond: { mode: 'sport', gear: 1, prog: null, amb: 12, oil: 90 } };
    w.dir = o.dir || fs.mkdtempSync(path.join(TMP, 'd'));
    const hub = {
        watch(iface, inst, handlers) {
            w.watches.push({ iface, inst, fields: Object.keys(handlers || {}) });
            w.h = handlers && handlers.statusCarSpeed2;
            return Promise.resolve({ iface, available: true });
        },
    };
    const log = {};
    ['info', 'warn', 'error', 'debug'].forEach((l) => { log[l] = (m) => { w.logs.push(l + ' ' + m); if (l === 'error' && !w.errorsOk) problems.push(m); }; });
    w.r = new Runs({
        hub, settings: { get: (k) => (k === 'units' ? w.units : undefined) }, dataDir: w.dir, log, fs: o.fs,
        mono: () => w.mono, now: () => w.mono + w.wallOff,
        setTimeout: (fn, ms) => { const h = { at: w.mono + Math.max(1, ms), fn }; w.timers.push(h); return h; },
        clearTimeout: (h) => { const i = w.timers.indexOf(h); if (i >= 0) w.timers.splice(i, 1); },
    });
    w.r.conditions = () => w.cond;
    w.r.onRun((x) => w.runs.push(x));
    w.r.onStart((k) => w.starts.push(k));
    /** The clocks to mono ms, the timers falling due on the way in order. */
    w.at = (ms) => {
        for (let guard = 0; guard < 100000; guard++) {
            let best = null;
            w.timers.forEach((t) => { if (t.at <= ms && (!best || t.at < best.at)) best = t; });
            if (!best) break;
            w.timers.splice(w.timers.indexOf(best), 1);
            if (best.at > w.mono) w.mono = best.at;
            try { best.fn(); } catch (e) { problems.push('timer: ' + (e && e.stack || e)); }
        }
        if (ms > w.mono) w.mono = ms;
    };
    /** One sample arriving at mono ms: km/h, null (no value: 65535) or a raw notification. */
    w.feed = (kmh, ms) => {
        w.at(ms);
        const raw = kmh === null ? { speedVehicleCentreOfGravity: 65535 } : typeof kmh === 'number' ? { speedVehicleCentreOfGravity: Math.round(kmh * 64) } : kmh;
        w.h(raw);
    };
    w.lines = (re) => w.logs.filter((l) => re.test(l));
    w.of = (k) => w.runs.filter((x) => x.k === k);
    return w;
}

/**
 * A speed curve: standing (or v0) until L (mono ms), then legs [to km/h, km/h per s] one after the other, then holding.
 * v(t), and cross(v): when it first reaches v.
 */
function curve(L, legs, v0) {
    const segs = [];
    let t = L, v = v0 || 0;
    legs.forEach((g) => { const d = (g[0] - v) / g[1] * 1000; segs.push({ t0: t, t1: t + d, v0: v, a: g[1] }); t += d; v = g[0]; });
    const top = v, end = t;
    return {
        L, top, end,
        v(x) {
            if (x <= L) return v0 || 0;
            for (let i = 0; i < segs.length; i++) { const s = segs[i]; if (x <= s.t1) return s.v0 + s.a * (x - s.t0) / 1000; }
            return top;
        },
        cross(x) {
            if (x <= (v0 || 0)) return L;
            for (let i = 0; i < segs.length; i++) { const s = segs[i]; const vEnd = s.v0 + s.a * (s.t1 - s.t0) / 1000; if (x <= vEnd + 1e-9) return s.t0 + (x - s.v0) / s.a * 1000; }
            return Infinity;
        },
    };
}
/** What a run should take on curve c: kind -> s. */
function truth(c, k) {
    const from = k === '80-120' ? 80 : RUN.START_KMH, to = k === '80-120' ? 120 : k === '0-60mph' ? Runs.US_KMH : 100;
    return (c.cross(to) - c.cross(from)) / 1000;
}
/** Feed samples at the given instants (mono ms) of curve c, each arriving lat ms later (and a dead zone: under dz, 0). */
function sampleAt(w, c, times, o) {
    o = o || {};
    times.forEach((s) => {
        let v = c.v(s);
        if (o.dz && v < o.dz) v = 0;
        w.feed(v, s + (o.lat || 0));
    });
}
function evenly(from, to, step) { const out = []; for (let t = from; t <= to + 1e-9; t += step) out.push(t); return out; }
function jittered(from, to, step, jit, rand) { const out = []; let t = from; while (t <= to) { out.push(t); t += step + (rand() * 2 - 1) * jit; } return out; }

const quick = (w, k) => { const r = w.of(k); return r.length ? r[r.length - 1] : null; };

/* ---------------- R1 - R3: accuracy ---------------- */

function accuracy() {
    // R1: 10 Hz, +-30 ms jitter, 100 seeds, 0.5 g to 60 then 0.4 g
    let worst = { e: 0 }, missing = [], n = 0, startLines = { pair: 0, extrap: 0 };
    for (let seed = 1; seed <= 100; seed++) {
        const rand = rng(seed);
        const w = world();
        const L = 2e6 + rand() * 100;
        const c = curve(L, [[60, 0.5 * G], [130, 0.4 * G]]);
        sampleAt(w, c, jittered(L - 3000, c.end + 2000, 100, 30, rand), { lat: 12 });
        ['0-100', '80-120'].forEach((k) => {
            const r = quick(w, k);
            if (!r) { missing.push(seed + ' ' + k); return; }
            n++;
            const e = Math.abs(r.t - truth(c, k));
            if (e > worst.e) worst = { e, seed, k, t: r.t, want: truth(c, k) };
        });
        w.lines(/sig run 0-100 /).forEach((l) => { const m = /start=(pair|extrap)/.exec(l); if (m) startLines[m[1]]++; });
    }
    ok(!missing.length && n === 200 && worst.e < 0.05, 'R1 10 Hz with +-30 ms jitter, 100 seeds, 0.5 g then 0.4 g: 0-100 and 80-120 within 0.05 s on each',
        'worst ' + worst.e.toFixed(4) + ' s ' + J(worst) + (missing.length ? ', missing ' + missing.slice(0, 5).join(', ') : ''));
    info('R1 the 0-100 starts', J(startLines));
    // R2: 43 Hz, handed over in bursts of 2-4 within 2 ms every 70-95 ms
    let sum = 0, cnt = 0, worst2 = { e: 0 }, miss2 = 0, burstSizes = {};
    for (let seed = 1; seed <= 100; seed++) {
        const rand = rng(1000 + seed);
        const w = world();
        const L = 3e6 + rand() * 50;
        const c = curve(L, [[60, 0.5 * G], [130, 0.4 * G]]);
        const P = 1000 / 43, gen = evenly(L - 3000 + rand() * P, c.end + 2000, P);
        let D = gen[0] + 70 + rand() * 25, i = 0;
        while (i < gen.length) {
            const batch = [];
            while (i < gen.length && gen[i] <= D && batch.length < 4) batch.push(gen[i++]);     // 4 at most: the rest wait
            batch.forEach((s, j) => w.feed(c.v(s), D + 0.5 * j + 3));
            if (batch.length) burstSizes[batch.length] = (burstSizes[batch.length] || 0) + 1;
            D += 70 + rand() * 25;
        }
        ['0-100', '80-120'].forEach((k) => {
            const r = quick(w, k);
            if (!r) { miss2++; return; }
            const e = Math.abs(r.t - truth(c, k));
            sum += e; cnt++;
            if (e > worst2.e) worst2 = { e, seed, k };
        });
    }
    ok(!miss2 && cnt === 200 && worst2.e < 0.03 && sum / cnt < 0.015, 'R2 43 Hz in bursts (2-4 samples within 2 ms every 70-95 ms), 100 seeds: within 0.03 s, 0.015 s on average',
        'worst ' + worst2.e.toFixed(4) + ' ' + J(worst2) + ', mean ' + (cnt ? (sum / cnt).toFixed(4) : '-') + ', missing ' + miss2 + ', bursts ' + J(burstSizes));
    // R3: 20 and 50 Hz evenly
    [50, 20].forEach((hz) => {
        let w3 = 0, m3 = 0;
        for (let seed = 1; seed <= 20; seed++) {
            const rand = rng(2000 + seed);
            const w = world();
            const L = 4e6 + rand() * 1000;
            const c = curve(L, [[60, 0.5 * G], [130, 0.4 * G]]);
            sampleAt(w, c, evenly(L - 2000 + rand() * 1000 / hz, c.end + 1000, 1000 / hz), { lat: 5 });
            ['0-100', '80-120'].forEach((k) => { const r = quick(w, k); if (!r) m3++; else w3 = Math.max(w3, Math.abs(r.t - truth(c, k))); });
        }
        ok(!m3 && w3 < 0.03, 'R3 ' + hz + ' Hz evenly, 20 seeds: within 0.03 s', 'worst ' + w3.toFixed(4) + ', missing ' + m3);
    });
    // a finish with nothing after it: fixed after 300 ms of silence (the timer), not before
    {
        const w = world();
        const c = curve(5e6, [[101, 0.5 * G]]);
        sampleAt(w, c, evenly(5e6 - 2000, c.cross(100) + 99, 100));      // the last one just past 100, then nothing
        const last = w.mono;
        w.at(last + 250);
        const early = w.of('0-100').length;
        w.at(last + 320);
        const r = quick(w, '0-100');
        ok(early === 0 && r && Math.abs(r.t - truth(c, '0-100')) < 0.03, 'R3 a finish with no sample after it: fixed after 300 ms of silence, not before', J([early, r && r.t, truth(c, '0-100')]));
    }
}

/* ---------------- R4, R5: starts after silence ---------------- */

/** On change: samples at the source's 10 Hz from `from`, sent only when the reading (km/h to 1/64, the dead zone) changes. */
function onChange(w, c, from, to, o) {
    o = o || {};
    let last = o.last === undefined ? null : o.last;
    evenly(from, to, 100).forEach((s) => {
        let v = c.v(s);
        if (o.dz && v < o.dz) v = 0;
        const raw = Math.round(v * 64);
        if (raw === last) return;
        last = raw;
        w.feed(raw / 64, s + (o.lat || 0));
    });
}
function silence() {
    // R4: one 0, 30 s of silence, the first sample 2.6 km/h (the wheel sensors' dead zone under 2.5)
    let worst = 0, extrap = 0, worstT = 0, n = 0;
    for (let seed = 1; seed <= 20; seed++) {
        const rand = rng(3000 + seed);
        const w = world();
        const L = 6e6 + rand() * 100;
        w.feed(0, L - 30000);
        const c = curve(L, [[60, 0.5 * G], [110, 0.4 * G]]);
        // the source's first reading over the dead zone: the curve sampled where it reads 2.6
        const first = c.cross(2.6);
        w.feed(2.6, first + 5);
        onChange(w, c, first + 100, c.end + 1000, { lat: 5, last: Math.round(2.6 * 64) });
        const r = quick(w, '0-100');
        if (!r) continue;
        n++;
        worst = Math.max(worst, Math.abs(r.m0 - (c.cross(1) + 5)));
        worstT = Math.max(worstT, Math.abs(r.t - truth(c, '0-100')));
        if (w.lines(/sig run 0-100 .*start=extrap /).length === 1) extrap++;
    }
    ok(n === 20 && worst < 50 && worstT < 0.05 && extrap === 20, 'R4 on change: one 0, 30 s of silence, then 2.6 km/h first (the dead zone): the start within 0.05 s, start=extrap in the line',
        'start off by ' + worst.toFixed(1) + ' ms at most, t ' + worstT.toFixed(4) + ' s, ' + n + ' runs, ' + extrap + ' extrap');
    // a flat first slope (4.0 then 4.05 km/h): the start no earlier than 500 ms before the first moving sample
    {
        const w = world();
        const L = 7e6;
        w.feed(0, L - 5000);
        w.feed(4.0, L);
        w.feed(4.05, L + 100);
        const c = curve(L + 100, [[110, 0.5 * G]], 4.05);
        evenly(L + 200, c.end + 500, 100).forEach((s) => w.feed(c.v(s), s));
        const r = quick(w, '0-100');
        ok(r && r.m0 === L - 500 && w.lines(/start=extrap/).length >= 1, 'R4 a flat first slope back from 4 km/h: the start held at 500 ms before the first moving sample (EXTRAP_MAX_MS)',
            r ? 'm0 ' + (r.m0 - L) + ' ms from it' : 'no run');
    }
    // R5: a steady 79.5 km/h (sent on change: nothing while it holds), 5 s, then flat out
    let w5 = 0, t5 = 0, n5 = 0;
    for (let seed = 1; seed <= 20; seed++) {
        const rand = rng(4000 + seed);
        const w = world();
        const L0 = 8e6;
        const up = curve(L0, [[79.5, 0.2 * G]], 60);
        onChange(w, up, L0 - 1000, up.end + 100, { lat: 4 });
        const L = up.end + 5000 + rand() * 100;
        const c = curve(L, [[130, 0.4 * G]], 79.5);
        onChange(w, c, L + rand() * 100, c.end + 1000, { lat: 4, last: Math.round(79.5 * 64) });
        const r = quick(w, '80-120');
        if (!r) continue;
        n5++;
        w5 = Math.max(w5, Math.abs(r.m0 - (c.cross(80) + 4)));
        t5 = Math.max(t5, Math.abs(r.t - truth(c, '80-120')));
    }
    ok(n5 === 20 && w5 < 50 && t5 < 0.05, 'R5 a steady 79.5 km/h, 5 s of silence, then flat out: the 80-120\'s start within 0.05 s',
        'start off by ' + w5.toFixed(1) + ' ms at most, t ' + t5.toFixed(4) + ' s, ' + n5 + ' runs');
}

/* ---------------- R21, R22: the dead zone sent periodically, a launch's first samples lost ---------------- */

/** Standing, then a launch at A km/h/s reached evenly over 300 ms (six 50 ms steps), to 60, then 0.4 g. */
function ramped(L, A) {
    const legs = [];
    let v = 0;
    for (let i = 0; i < 6; i++) { const a = A * (2 * i + 1) / 12; v += a * 0.05; legs.push([v, a]); }
    return curve(L, legs.concat([[60, A], [130, 0.4 * G]]));
}
function deadAndLost() {
    // R21: sent periodically, the wheel sensors reading 0 under 2.6 km/h: the last 0 before the launch is no standstill
    // (the pair 0 -> 2.6+ started the clock late: every 0-100 0.03-0.13 s quick)
    [10, 20, 50].forEach((hz) => {
        let worst = { e: 0 }, miss = 0, extrap = 0, n = 0;
        for (let seed = 1; seed <= 20; seed++) {
            const rand = rng(5000 + hz * 100 + seed);
            const w = world();
            const L = 11e6 + rand() * 1000;
            const c = seed % 2 ? curve(L, [[60, 0.5 * G], [130, 0.4 * G]]) : ramped(L, 0.8 * G);
            sampleAt(w, c, jittered(L - 3000 + rand() * 1000 / hz, c.end + 1000, 1000 / hz, hz === 10 ? 20 : 3, rand), { dz: 2.6, lat: 5 });
            const r = quick(w, '0-100');
            if (!r) { miss++; continue; }
            n++;
            const e = Math.abs(r.t - truth(c, '0-100'));
            if (e > worst.e) worst = { e, seed, t: r.t, want: truth(c, '0-100') };
            if (w.lines(/sig run 0-100 .*start=extrap /).length === 1) extrap++;
        }
        ok(!miss && worst.e < 0.05 && extrap === 20, 'R21 sent periodically at ' + hz + ' Hz, 0 under 2.6 km/h (the dead zone), 20 seeds (0.5 g; 0.8 g reached over 300 ms): 0-100 within 0.05 s, start=extrap',
            'worst ' + worst.e.toFixed(4) + ' s ' + J(worst) + ', missing ' + miss + ', extrap ' + extrap);
    });
    // R21: sent at 50 Hz, the value new only every 100 ms (each said up to five times), the dead zone: never lost (the
    // slope from b to the next sample over it), the start within 0.05 s
    {
        let worst = 0, miss = 0;
        for (let seed = 1; seed <= 20; seed++) {
            const rand = rng(5900 + seed);
            const w = world();
            const L = 12e6 + rand() * 100;
            const c = curve(L, [[60, 0.6 * G], [130, 0.4 * G]]);
            evenly(L - 3000 + rand() * 20, c.end + 1000, 20).forEach((s) => {
                let v = c.v(Math.floor(s / 100) * 100);
                if (v < 2.6) v = 0;
                w.feed(v, s + 5);
            });
            const r = quick(w, '0-100');
            if (!r) { miss++; continue; }
            worst = Math.max(worst, Math.abs(r.m0 - (c.cross(1) + 5)));
        }
        ok(!miss && worst < 50, 'R21 sent at 50 Hz, a new value every 100 ms (repeats), the dead zone: 20 seeds, no run lost, the start within 0.05 s',
            'start off by ' + worst.toFixed(1) + ' ms at most, missing ' + miss);
    }
    // R22: sent on change, the first samples of a launch lost for D ms: from 600 ms on the start is not known (b is far
    // past the threshold, the extrapolation held at b - 500 ms): no result (it came out up to 0.5 s quick, q=ok); up to
    // 450 ms the start is still found
    const lost = (D, k) => {
        const w = world();
        const roll = k === '80-120';
        const L = roll ? 14e6 : 13e6;
        w.feed(roll ? 79.5 : 0, L - (roll ? 5000 : 30000));
        const c = roll ? curve(L, [[130, 0.4 * G]], 79.5) : curve(L, [[60, 0.6 * G], [130, 0.4 * G]]);
        onChange(w, { v: (s) => (s < L + D ? (roll ? 79.5 : 0) : c.v(s)) }, L, c.end + 1000, { lat: 4, last: Math.round((roll ? 79.5 : 0) * 64) });
        const r = quick(w, k);
        return { r, e: r ? Math.abs(r.t - truth(c, k)) : null, lines: w.lines(new RegExp('^info sig run ' + k + ' ')) };
    };
    ['0-100', '80-120'].forEach((k) => {
        const kept = [300, 450].map((D) => lost(D, k)), gone = [600, 800, 1000].map((D) => lost(D, k));
        ok(kept.every((x) => x.r && x.e < 0.05) && gone.every((x) => !x.r && !x.lines.length),
            'R22 ' + k + ', sent on change, the launch\'s first 300 / 450 ms lost: timed within 0.05 s; 600 / 800 / 1000 ms lost: no result (the start not known)',
            J({ kept: kept.map((x) => x.r && x.r.t + ' e ' + x.e.toFixed(3)), gone: gone.map((x) => x.r ? x.r.t + ' q ' + x.r.q : 'none') }));
    });
}

/* ---------------- R6 - R11: aborts, arming, drops, quality ---------------- */

function aborts() {
    const reasons = [], results = [];
    const go = (fn) => {
        const w = world();
        const L = 9e6;
        evenly(L - 2000, L, 100).forEach((s) => w.feed(0, s));
        fn(w, L);
        w.lines(/sig run aborted 0-100 /).forEach((l) => reasons.push(/aborted 0-100 (\w+)/.exec(l)[1]));
        results.push(w.of('0-100').length);
        return w;
    };
    // a lift: 0.5 g to 60, -3.5 km/h, then on to 105
    go((w, L) => {
        const c = curve(L, [[60, 0.5 * G], [56.5, -7], [105, 0.5 * G]]);
        evenly(L + 100, c.end + 1000, 100).forEach((s) => w.feed(c.v(s), s));
    });
    // over 20 s: 0-100 at 0.12 g (about 24 s)
    go((w, L) => {
        const c = curve(L, [[105, 0.12 * G]]);
        evenly(L + 100, c.end + 1000, 100).forEach((s) => w.feed(c.v(s), s));
    });
    // a 600 ms gap at 70 km/h
    go((w, L) => {
        const c = curve(L, [[110, 0.5 * G]]);
        const at = c.cross(70);
        evenly(L + 100, c.end + 1000, 100).filter((s) => s < at || s > at + 600).forEach((s) => w.feed(c.v(s), s));
    });
    // no value (65535) at 70 km/h
    go((w, L) => {
        const c = curve(L, [[110, 0.5 * G]]);
        const at = c.cross(70);
        evenly(L + 100, c.end + 1000, 100).forEach((s) => w.feed(Math.abs(s - at) < 50 ? null : c.v(s), s));
    });
    // a sleep at 70 km/h: the next sample 30 s on by mono
    go((w, L) => {
        const c = curve(L, [[110, 0.5 * G]]);
        const at = c.cross(70);
        evenly(L + 100, c.end + 1000, 100).forEach((s) => w.feed(c.v(s), s > at ? s + 30000 : s));
    });
    ok(J(reasons) === J(['drop', 'time', 'gap', 'invalid', 'gap']) && results.every((n) => n === 0),
        'R6 a lift of 3.5 km/h, over 20 s, a 600 ms gap, a sample with no value, a sleep (mono +30 s): drop, time, gap, invalid, gap; no 0-100', J({ reasons, results }));
    // R7: standing 0.8 s then off; standing 0.8 s then creeping at 2 km/h; standing 1.2 s then off
    const arm = (still, creep) => {
        const w = world();
        const L = 1e7;
        w.feed(3, L - 5000);
        evenly(L - still, L, 100).forEach((s) => w.feed(0, s));
        let t0 = L;
        if (creep) { evenly(L + 100, L + 3000, 100).forEach((s, i) => w.feed(2 + (i % 2) * 0.1, s)); t0 = L + 3000; }
        const c = curve(t0, [[110, 0.5 * G]], creep ? 2 : 0);
        evenly(t0 + 100, c.end + 1000, 100).forEach((s) => w.feed(c.v(s), s));
        return w.of('0-100').length;
    };
    const r7 = [arm(800, false), arm(800, true), arm(1200, false)];
    ok(J(r7) === J([0, 0, 1]), 'R7 standing 0.8 s then off: no 0-100; then creeping from 2 km/h: none; standing 1.2 s: one', J(r7));
    // R8: 80-120 from 85 (no crossing): none; down to 78 and flat out: one
    {
        const w = world();
        const L = 1.1e7;
        evenly(L - 3000, L, 100).forEach((s, i) => w.feed(85 + (i % 3) * 0.2, s));
        const c = curve(L, [[125, 0.4 * G], [78, -10], [125, 0.4 * G]], 85);
        let none = null;
        evenly(L + 100, c.end + 1000, 100).forEach((s) => { if (none === null && s > c.cross(124)) none = w.of('80-120').length; w.feed(c.v(s), s); });
        ok(none === 0 && w.of('80-120').length === 1, 'R8 80-120 from 85 (never under 80): none; down to 78, then flat out: one', J([none, w.of('80-120').length]));
    }
    // R10: too quick: 0-100 in 2.0 s, 80-120 in 1.2 s
    {
        const w = world();
        const L = 1.2e7;
        evenly(L - 2000, L, 50).forEach((s) => w.feed(0, s));
        const c = curve(L, [[110, 99 / 2.0]]);
        evenly(L + 50, c.end + 500, 50).forEach((s) => w.feed(c.v(s), s));
        const w2 = world();
        const c2 = curve(L, [[125, 40 / 1.2]], 70);
        evenly(L - 1000, c2.end + 500, 50).forEach((s) => w2.feed(c2.v(s), s));
        const d1 = w.lines(/^info sig run dropped 0-100 2\.0\d s: faster than 3\.0 s$/), d2 = w2.lines(/^info sig run dropped 80-120 1\.2\d s: faster than 1\.5 s$/);
        ok(d1.length === 1 && d2.length === 1 && !w.of('0-100').length && !w2.of('80-120').length && !w2.lines(/sig run 80-120 /).length,
            'R10 0-100 in 2.0 s and 80-120 in 1.2 s: dropped (a signal fault), one "sig run dropped" line each, no result', J(d1.concat(d2)));
    }
    // R11: 5 Hz; 10 Hz with one 300 ms gap
    {
        const run = (hz, hole) => {
            const w = world();
            const L = 1.3e7;
            evenly(L - 2000, L, 1000 / hz).forEach((s) => w.feed(0, s));
            const c = curve(L, [[110, 0.5 * G]]);
            const at = c.cross(50);
            evenly(L + 1000 / hz, c.end + 1000, 1000 / hz).filter((s) => !hole || s < at || s >= at + 300).forEach((s) => w.feed(c.v(s), s));
            const r = quick(w, '0-100');
            w.at(w.mono + 10);
            return { r, best: w.r.best('0-100', 'sport'), card: w.r.card() };
        };
        const a = run(5, false), b = run(10, true);
        const ru = a.card ? Runs.noteRu(a.card) : null, hud = Runs.hudText(a.card);
        ok(a.r && a.r.q === 'low' && a.r.hz < 8 && a.r.best === 'no' && !a.best && b.r && b.r.q === 'low' && b.r.gap >= 290 && b.r.best === 'no' && !b.best &&
            ru && ru.sub === 'Неточно: скорость приходит редко' && ru.tone === 'run' && / · LOW RATE$/.test(hud),
            'R11 5 Hz, and 10 Hz with one 300 ms gap: q low, no best; the card says «Неточно: скорость приходит редко» / LOW RATE',
            J({ a: a.r && [a.r.q, a.r.hz, a.r.gap, a.r.best], b: b.r && [b.r.q, b.r.hz, b.r.gap, b.r.best], ru, hud }));
    }
}

/* ---------------- R9, R12 - R16: the clock, the card, the bests, the file, us ---------------- */

/** One launch on world w at L to `top` with rate (km/h/s), 20 Hz evenly; then it holds `top` for `hold` ms (samples on). */
function launch(w, L, rate, top, hold, mid) {
    evenly(L - 1500, L, 50).forEach((s) => w.feed(0, s));
    const c = curve(L, [[top, rate]]);
    evenly(L + 50, c.end + (hold === undefined ? 600 : hold), 50).forEach((s) => { if (mid) mid(s, c); w.feed(c.v(s), s); });
    // and back to a standstill, for the next one
    const c2 = curve(w.mono + 50, [[0, -30]], top);
    evenly(w.mono + 50, c2.end + 200, 50).forEach((s) => w.feed(Math.max(0, c2.v(s)), s));
    return c;
}

function clockAndCards() {
    // R9: the wall clock an hour on (and back) mid-run: the same t; 'at' the wall clock at the finish; before 2026: null
    const r9 = [];
    [0, 3600000, -3600000, 'old'].forEach((jump) => {
        const w = world();
        if (jump === 'old') w.wallOff = Date.UTC(2020, 0, 1) - w.mono;
        let wallAtFinish = null;
        launch(w, 2e7, 0.5 * G, 105, 600, (s, c) => {
            if (typeof jump === 'number' && jump && s > c.cross(50) && !w.jumped) { w.jumped = true; w.wallOff += jump; }
            if (wallAtFinish === null && s > c.cross(100)) wallAtFinish = w.mono + w.wallOff;
        });
        const r = quick(w, '0-100');
        r9.push({ t: r && r.t, at: r && r.at, near: r && r.at !== null ? Math.abs(r.at - wallAtFinish) : null });
    });
    ok(r9[0].t && r9.every((x) => x.t === r9[0].t) && r9.slice(0, 3).every((x) => x.near !== null && x.near <= 400) && r9[3].at === null,
        'R9 the wall clock an hour on or back mid-run: the same t (mono); "at" the wall clock at the finish; a clock before 2026: at null', J(r9));
    // R12: one launch to 125: both results, the 0-100's card, then the 80-120's at its finish, for 6 s
    {
        const w = world();
        const L = 2.1e7;
        evenly(L - 1500, L, 100).forEach((s) => w.feed(0, s));
        const c = curve(L, [[60, 0.5 * G], [125, 0.4 * G]]);
        const seen = [{ k: null, at: L }];
        evenly(L + 100, c.end + 8000, 100).forEach((s) => {
            w.feed(c.v(Math.min(s, c.end)), s);
            const k = w.r.card();
            const last = seen[seen.length - 1];
            if ((k && k.k) !== (last && last.k)) seen.push({ k: k && k.k, at: s });
        });
        const f100 = c.cross(100), f120 = c.cross(120);
        const shows = seen.filter((x) => x.k);
        const ks = seen.map((x) => x.k);
        const card120 = seen.find((x) => x.k === '80-120'), off = seen.find((x, i) => i > 0 && !x.k && seen[i - 1].k === '80-120');
        ok(w.of('0-100').length === 1 && w.of('80-120').length === 1 && J(ks) === J([null, '0-100', '80-120', null]) &&
            Math.abs(shows[0].at - f100) <= 250 && Math.abs(card120.at - f120) <= 250 && off && Math.abs(off.at - card120.at - Runs.CARD_MS) <= 250 &&
            card120.at - shows[0].at > 1000 && card120.at - shows[0].at < 2000,
            'R12 one launch to 125: 0-100 and 80-120; the 0-100\'s card at its finish, replaced by the 80-120\'s at its (~1.5 s later), gone 6 s after that',
            J(seen.map((x) => [x.k, Math.round(x.at - L)])) + ' finishes ' + Math.round(f100 - L) + ' / ' + Math.round(f120 - L));
    }
    // R13: 0-100 in 13 s: no card, no best; onRun has it, fit for the meta
    {
        const w = world();
        launch(w, 2.2e7, 99 / 13, 105);
        const r = quick(w, '0-100');
        ok(r && Math.abs(r.t - 13) < 0.05 && r.card === false && r.best === 'no' && w.r.card() === null && w.r.best('0-100') === null && !!F.cleanRun(r) &&
            r.q === 'ok', 'R13 0-100 in 13 s: no card, not a best; onRun has it (the meta takes it: rec_format cleanRun)', J(r));
    }
    // R14: the buckets
    {
        const w = world();
        const seq = [['sport', 5.0], ['comfort', 5.4], ['comfort', 5.2], ['sport', 5.1], ['eco', 6.0], ['weird', 5.3], ['phev', 5.35]];
        const got = [];
        let L = 2.3e7;
        seq.forEach((x) => {
            w.cond = x[0] === 'phev' ? { mode: 'comfort', phev: 'hybrid', gear: 1 } : { mode: x[0], gear: 1 };
            launch(w, L, 99 / x[1], 105);
            const r = quick(w, '0-100');
            const card = { k: r.k, t: r.t, q: r.q, best: r.best, prev: r.prev, bucket: r.bucket };
            got.push([r.bucket, r.best, Runs.noteRu(card).sub, Runs.noteRu(card).tone]);
            L = w.mono + 3000;
        });
        const want = [['sport', 'first', /^Первый замер в SPORT$/, 'run'], ['comfort', 'first', /^Первый замер в COMFORT$/, 'run'],
            ['comfort', 'new', /^Рекорд в COMFORT · было 5,[34]\d с$/, 'record'], ['sport', 'no', /^Лучший в SPORT: (4,9\d|5,0\d) с$/, 'run'],
            ['eco', 'first', /^Первый замер в ECO PRO$/, 'run'], ['other', 'first', /^Первый замер$/, 'run'], ['other', 'no', /^Лучший: 5,[23]\d с$/, 'run']];
        const bad = want.filter((x, i) => !got[i] || got[i][0] !== x[0] || got[i][1] !== x[1] || !x[2].test(got[i][2]) || got[i][3] !== x[3]);
        ok(!bad.length, 'R14 the buckets: sport 5.0, comfort 5.4, comfort 5.2 / sport 5.1 / eco 6.0 / an unknown mode, a hybrid\'s: first, first, new / no / first / other, other; the card\'s words and green only for a new best', J(got));
        const b = w.r.best('0-100');
        ok(b && b.mode === 'sport' && Math.abs(b.t - 5.0) < 0.05 && w.r.best('0-100', 'comfort').t < 5.3, 'R14 best(kind): the quickest of every bucket; best(kind, bucket): that bucket\'s', J([b, w.r.best('0-100', 'comfort')]));
    }
    // R16: units on us
    {
        const w = world({ units: 'us' });
        const L = 2.4e7;
        evenly(L - 1500, L, 50).forEach((s) => w.feed(0, s));
        const c = curve(L, [[125, 0.45 * G]]);
        let card60 = null, cardAt100 = null;
        evenly(L + 50, c.end + 600, 50).forEach((s) => {
            w.feed(c.v(s), s);
            const k = w.r.card();
            if (!card60 && k) card60 = k;
            if (cardAt100 === null && s > c.cross(100) + 400) cardAt100 = k;
        });
        const line = w.lines(/sig run 0-60mph /);
        const s60 = w.r.shown('0-60mph');
        ok(card60 && card60.k === '0-60mph' && /^0-60 \d\.\d\d · FIRST$/.test(Runs.hudText(card60)) && cardAt100 && cardAt100.k === '0-60mph' &&
            line.length === 1 && !w.runs.some((x) => x.k === '0-60mph') && w.of('0-100').length === 1 && w.r.state('0-60mph') === 'DONE' &&
            s60 && Math.abs(s60.t - truth(c, '0-60mph')) < 0.03 && w.starts.indexOf('0-60mph') >= 0 && Runs.noteRu(card60).head === 'РАЗГОН 0-60 MPH',
            'R16 units on us: the kind 0-60mph (to 96.5606 km/h): its card and the HUD\'s "0-60 ..." (the 0-100\'s gives none on us), its log line, never in onRun (no meta)',
            J({ card60, hud: Runs.hudText(card60), at100: cardAt100 && cardAt100.k, kinds: w.runs.map((x) => x.k), s60, want: truth(c, '0-60mph') }));
    }
}

/* ---------------- R15: data/runs.json ---------------- */

/** fs with every call of interest written down, and writeSync made to throw while fail is on. */
function spyFs() {
    const calls = [];
    const s = Object.create(fs);
    s.fail = false;
    ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'writeFileSync', 'unlinkSync'].forEach((k) => {
        s[k] = function () {
            const a = Array.prototype.slice.call(arguments);
            calls.push([k, typeof a[0] === 'string' ? path.basename(a[0]) : 'fd', typeof a[1] === 'string' && k === 'renameSync' ? path.basename(a[1]) : undefined]);
            if (k === 'writeSync' && s.fail) throw new Error('ENOSPC: no space left on device, write');
            return fs[k].apply(fs, a);
        };
    });
    s.calls = calls;
    return s;
}
function file() {
    const sfs = spyFs();
    const w = world({ fs: sfs });
    launch(w, 3e7, 0.5 * G, 105);
    const f = path.join(w.dir, 'runs.json');
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { doc = null; }
    const order = sfs.calls.filter((c) => c[0] !== 'unlinkSync').map((c) => c[0] + (c[1] !== 'fd' ? ':' + c[1] : '') + (c[2] ? '>' + c[2] : ''));
    ok(doc && doc.v === 2 && doc.best && doc.best['0-100'] && doc.best['0-100'].sport && doc.best['0-100'].sport.k === '0-100' && Array.isArray(doc.last) && doc.last.length === 1 &&
        J(Object.keys(doc.last[0]).sort()) === J(['amb', 'at', 'g0', 'g1', 'hz', 'k', 'mode', 'n', 'oil', 'prog', 'q', 't'].sort()) &&
        J(order) === J(['openSync:runs.json.tmp', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync:runs.json.tmp>runs.json']) && !fs.existsSync(f + '.tmp'),
        'R15 data/runs.json: v 2, best by kind and bucket, last; written runs.json.tmp, fsync, close, rename (no write straight into it)', J({ order, keys: doc && doc.last && Object.keys(doc.last[0] || {}) }));
    // a write that throws: the old file byte for byte, one warning for two runs
    const before = fs.readFileSync(f);
    sfs.fail = true;
    launch(w, w.mono + 3000, 0.5 * G, 105);
    launch(w, w.mono + 3000, 0.5 * G, 105);
    const warns = w.lines(/^warn runs: runs\.json not saved/);
    ok(Buffer.compare(before, fs.readFileSync(f)) === 0 && warns.length === 1 && !fs.existsSync(f + '.tmp') && w.of('0-100').length === 3 && /not saved/.test(w.r.diag()),
        'R15 a write that throws (ENOSPC): runs.json as it was, no .tmp left, one warning for two runs; the runs still counted', J(warns));
    sfs.fail = false;
    // torn, empty, a list: none (no best), written anew at the next run
    ['{"v":2,"best":{"0-100":{"sport":{"t":4.', '', '[]', 'null', '{"v":1,"best":{}}'].forEach((text) => {
        const dir = fs.mkdtempSync(path.join(TMP, 'd'));
        fs.writeFileSync(path.join(dir, 'runs.json'), text);
        const w2 = world({ dir });
        const none = w2.r.best('0-100') === null;
        launch(w2, 3.1e7, 0.5 * G, 105);
        let doc2 = null;
        try { doc2 = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8')); } catch (e) { doc2 = null; }
        ok(none && quick(w2, '0-100') && quick(w2, '0-100').best === 'first' && doc2 && doc2.v === 2 && problems.length === 0,
            'R15 runs.json ' + J(text.slice(0, 20)) + ': no file (no best, the next run a first), written anew');
    });
    // the old timer's files: the best before, shown, never compared, never removed
    {
        const dir = fs.mkdtempSync(path.join(TMP, 'd'));
        ['panel', 'hud'].forEach((d) => fs.mkdirSync(path.join(dir, d)));
        fs.writeFileSync(path.join(dir, 'panel', 'runs.json'), J({ us: 5.9, metric: 6.1 }));
        fs.writeFileSync(path.join(dir, 'hud', 'runs.json'), J({ metric: 5.8 }));
        const w3 = world({ dir });
        const b0 = w3.r.best('0-100'), b60 = w3.r.best('0-60mph');
        launch(w3, 3.2e7, 99 / 6.4, 105);
        const r = quick(w3, '0-100');
        const b1 = w3.r.best('0-100');
        ok(b0 && b0.t === 5.8 && b0.legacy === true && b60 && b60.t === 5.9 && r && r.best === 'first' && b1 && !b1.legacy && Math.abs(b1.t - 6.4) < 0.05 &&
            fs.existsSync(path.join(dir, 'panel', 'runs.json')) && fs.existsSync(path.join(dir, 'hud', 'runs.json')),
            'R15 the old panel and hud runs.json: the best before (5.8, the quicker; 5.9 on us) until one of our own, never compared (a 6.4 is a first), the files kept',
            J({ b0, b60, r: r && [r.t, r.best], b1 }));
    }
}

/* ---------------- R18: the log ---------------- */

function logLines() {
    const RUN_RE = /^info sig run (0-100|80-120|0-60mph) \d+\.\d\d s q=(ok|low) n=\d+ \d+\.\d Hz gaps p50\/max=\d+\/\d+ ms start=(pair|extrap) -?\d+\.\d@-?\d+\.\.-?\d+\.\d@-?\d+ end \d+\.\d@\d+\.\.\d+\.\d@\d+ mode=(sport|comfort|eco|other) gear (-?\d+|\?)->(-?\d+|\?) best=(new|first|no)$/;
    const ABORT_RE = /^info sig run aborted (0-100|80-120) (drop|time|gap|invalid) after \d+ ms at \d+\.\d km\/h$/;
    const w = world();
    w.cond = { mode: 'comfort', gear: 1 };
    launch(w, 4e7, 0.5 * G, 125, 600, (s, c) => { if (s > c.cross(100)) w.cond = { mode: 'comfort', gear: 3 }; });
    const runL = w.lines(/sig run /);
    ok(runL.length === 2 && runL.every((l) => RUN_RE.test(l)) && /gear 1->3 best=first$/.test(runL[0]) && /mode=comfort/.test(runL[0]),
        'R18 the log line of a run: "sig run <kind> <t> s q= n= Hz gaps p50/max= start=pair|extrap v@ms..v@ms end v@ms..v@ms mode= gear g0->g1 best="', runL.join(' | '));
    // aborts: only past half the way
    const lift = (top) => {
        const w2 = world();
        evenly(4.1e7 - 1500, 4.1e7, 100).forEach((s) => w2.feed(0, s));
        const c = curve(4.1e7, [[top, 0.5 * G], [top - 4, -8]]);
        evenly(4.1e7 + 100, c.end + 500, 100).forEach((s) => w2.feed(c.v(s), s));
        return w2.lines(/sig run aborted/);
    };
    const a40 = lift(40), a60 = lift(60);
    ok(!a40.length && a60.length === 1 && ABORT_RE.test(a60[0]) && /aborted 0-100 drop after \d+ ms at 5[56]\.\d km\/h$/.test(a60[0]),
        'R18 an abort is written only past half the way: a lift at 40 km/h none, at 60 "sig run aborted 0-100 drop after <ms> ms at <v> km/h"', J([a40, a60]));
    // 100 traffic lights 0 -> 50 (sent on change, the dead zone, stop-start): not one line
    {
        const w3 = world();
        const rand = rng(77);
        let t = 4.2e7;
        for (let i = 0; i < 100; i++) {
            w3.feed(0, t);
            t += 2000 + rand() * 30000;
            const top = 48 + rand() * 2, upC = curve(t, [[top, (0.12 + rand() * 0.15) * G]]), hold = 2000 + rand() * 8000;
            const downC = curve(upC.end + hold, [[0, -(0.2 + rand() * 0.2) * G]], top);
            // up, a cruise a little under the top, down to a stop (the wheels read 0 under 2.5 km/h)
            const v = (x) => (x < upC.end ? upC.v(x) : x < upC.end + hold ? top - rand() * 1.5 : Math.max(0, downC.v(x)));
            onChange(w3, { v }, t + 100, downC.end + 200, { dz: 2.5 });
            t = downC.end + 500;
        }
        const any = w3.lines(/sig run/);
        ok(!any.length && !w3.runs.length && w3.r.aborts >= 90, 'R18 100 traffic lights 0 -> 50 (sent on change, the dead zone): not one "sig run" line, no result (' + w3.r.aborts + ' runs aborted quietly)',
            any.slice(0, 3).join(' | '));
    }
}

/* ---------------- R19 and the rest ---------------- */

function rubbish() {
    const w = world();
    w.errorsOk = true;                // the throwing getter and listener below are logged as errors, as they should be
    let threw = null;
    try {
        [null, undefined, {}, 'str', NaN, 42, [], { speedVehicleCentreOfGravity: 'x' }, { speedVehicleCentreOfGravity: -64 }, { speedVehicleCentreOfGravity: Infinity },
            { get speedVehicleCentreOfGravity() { throw new Error('getter'); } }].forEach((x, i) => w.feed(x, 5e7 + i * 100));
        w.r.sample(null, NaN); w.r.sample({}, 'x'); w.r.state(); w.r.shown(); w.r.best(); w.r.card(); w.r.diag();
        w.r.conditions = () => { throw new Error('conditions'); };
        launch(w, 5.1e7, 0.5 * G, 105);
        w.r.onRun(() => { throw new Error('a listener'); });
        launch(w, w.mono + 3000, 0.5 * G, 105);
    } catch (e) { threw = e; }
    ok(!threw && w.watches.length === 1 && w.watches[0].iface === 'de.bmw.infotainment.vehicle.Vehicle2' && w.watches[0].inst === '1' && J(w.watches[0].fields) === J(['statusCarSpeed2']) &&
        w.of('0-100').length === 2 && w.r.n >= 11 && w.lines(/^error runs: (sample|listener): /).length === 2,
        'R19 rubbish into the handler (null, {}, a string, NaN, a throwing getter), a conditions() and a listener that throw: no exception; one hub.watch (Vehicle2 statusCarSpeed2, at once)',
        threw ? threw.stack : J({ watches: w.watches, runs: w.of('0-100').length }));
    const r = new Runs({ hub: { watch() { throw new Error('no hub'); } }, dataDir: path.join(TMP, 'nowhere', 'deep') });
    const r2 = new Runs(null), r3 = new Runs({ hub: { watch: () => Promise.reject(new Error('rejected')) } });
    ok(!r.broken && r.state('0-100') === '' && r2.card() === null && r3.best('0-100') === null && Runs.noteRu(null) === null && Runs.hudText(null) === '',
        'R19 a hub that throws or rejects, no options, no data folder: no exception, nothing to show');
    // the rules: F.RUN frozen, read by runs.js (none of its own)
    const src = fs.readFileSync(path.join(SHARED, 'runs.js'), 'utf8');
    const keys = ['STILL_KMH', 'STILL_MS', 'START_KMH', 'DROP_KMH', 'MAX_MS', 'GAP_MS', 'OK_HZ', 'OK_GAP_MS', 'MIN_S', 'FROM', 'TO', 'KINDS', 'MODES'];
    const own = keys.filter((k) => new RegExp('\\b(const|let|var)\\s+' + k + '\\b').test(src) && k !== 'MIN_S');
    const unread = keys.filter((k) => src.indexOf('RUN.' + k) < 0);
    ok(Object.isFrozen(RUN) && Object.isFrozen(RUN.MIN_S) && Object.isFrozen(RUN.KINDS) && /require\('\.\/rec_format'\)/.test(src) && !own.length && !unread.length &&
        /const MIN_S = Object\.freeze\(\{ '0-100': RUN\.MIN_S\['0-100'\]/.test(src),
        'the rules: rec_format RUN frozen, runs.js takes every one from it (no number of its own)', J({ own, unread }));
    // the card's words
    const n1 = Runs.noteRu({ k: '0-100', t: 4.93, q: 'ok', best: 'new', prev: 5.02, bucket: 'sport' });
    const n2 = Runs.noteRu({ k: '80-120', t: 12.3, q: 'ok', best: 'no', prev: 11.97, bucket: 'eco' });
    const n3 = Runs.noteRu({ k: '0-60mph', t: 5.1, q: 'ok', best: 'first', prev: null, bucket: 'other' });
    ok(J(n1) === J({ kind: 'run', red: false, tone: 'record', head: 'РАЗГОН 0-100', title: '4,93 с', sub: 'Рекорд в SPORT · было 5,02 с' }) &&
        n2.title === '12,3 с' && n2.sub === 'Лучший в ECO PRO: 12,0 с' && n2.tone === 'run' && n2.head === 'РАЗГОН 80-120' &&
        n3.sub === 'Первый замер' && n3.head === 'РАЗГОН 0-60 MPH' && n3.tone === 'run' &&
        Runs.hudText({ k: '0-100', t: 4.93, q: 'ok', best: 'no', prev: 4.81 }) === '0-100 4.93 · BEST 4.81',
        'the card\'s words: РАЗГОН 0-100 / 4,93 с / Рекорд в SPORT · было 5,02 с (green), 12,3 с from 10 s, ECO PRO, no mode words for other; HUD 0-100 4.93 · BEST 4.81',
        J([n1, n2, n3]));
    ok(Runs.CARD_MS === 6000 && J(Runs.CARD_MAX_S) === J({ '0-100': 12, '80-120': 10, '0-60mph': 12 }) && Runs.US_KMH === 96.5606, 'Runs.CARD_MS, CARD_MAX_S, US_KMH');
}

/** state() and shown() along one launch: READY after 1 s standing, GO with the running clock, DONE with the time. */
function states() {
    const w = world();
    const L = 6e7;
    w.feed(0, L - 3000);
    w.at(L - 2500);
    const early = w.r.state('0-100');
    w.at(L - 1900);
    const ready = w.r.state('0-100');
    const c = curve(L, [[105, 0.5 * G]]);
    let go = null, mid = null, midWant = null;
    evenly(L + 100, c.end + 500, 100).forEach((s) => {
        w.feed(c.v(s), s);
        if (!go && s > c.cross(30)) { go = w.r.state('0-100'); mid = w.r.shown('0-100'); midWant = (s - c.cross(1)) / 1000; }
    });
    const done = w.r.state('0-100'), sh = w.r.shown('0-100');
    ok(early === '' && ready === 'READY' && go === 'GO' && mid && mid.running && Math.abs(mid.t - midWant) < 0.02 && done === 'DONE' &&
        sh && !sh.running && sh.t === quick(w, '0-100').t && J(w.starts) === J(['0-100', '80-120']),
        'state(): "" standing 0.5 s, READY after 1 s (no sample needed), GO with the running clock, DONE with its time; onStart once a kind', J({ early, ready, go, mid, done, sh, starts: w.starts }));
    ok(/samples/.test(w.r.diag()) && w.r.diag().length <= 160 && /^[\x20-\x7e]*$/.test(w.r.diag()), 'diag(): one Latin line, at most 160 characters', w.r.diag());
}

function main() {
    const t0 = Date.now();
    try {
        accuracy();
        silence();
        deadAndLost();
        aborts();
        clockAndCards();
        file();
        logLines();
        rubbish();
        states();
    } catch (e) { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); }
    ok(!problems.length, 'no error logged, no uncaught exception', problems.slice(0, 3).join(' | '));
    console.log('\n' + passed + ' ok, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}
main();
