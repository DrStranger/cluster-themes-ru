'use strict';
/**
 * racebox_sync.js - lines a RaceBox file up with the car's trip (server/RACEBOX.md): which instant of the car's rows is
 * which instant of the RaceBox's GNSS time.
 *
 * The RaceBox stamps its 25 Hz samples with GNSS time (exact). The car stamps its 10 Hz rows with the head unit's wall
 * clock (utc_ms = mono_ms + off_ms), which may be a second or minutes off, and its speed comes some 100 ms late. So the
 * offset is measured, not trusted: the car's speed against the RaceBox's speed.
 *
 *   model: true utc of a car row = mono + off + a + b * 1e-6 * (mono - mref)     (one model per trip and boot: mono
 *          is the head unit's monotonic clock, which never steps; its drift against GNSS is b, in ppm)
 *
 *   1. coarse: the speeds on a 1 s grid, Pearson's r for every lag within +-searchMs (10 min) of the car's clock. Laps
 *      on a track look alike, so a lag one lap off scores almost as well: every peak within 0.03 of the best is a
 *      candidate (at most 5, the closest to the car's clock first) and goes through steps 2-4; the best judged r wins,
 *      and within 0.0005 of it the one closest to the car's clock;
 *   2. fine: in windows of 120 s with the most speed change, the speeds' rate of change on a 20 ms grid, r for lags
 *      within +-1.5 s of the coarse one, the peak refined by a parabola;
 *   3. the windows' lags fitted to a line (a, b) when there are 3 or more over 10 min or more, else their mean;
 *   4. judged on the whole overlap at 100 ms: r of the speeds, the car's speed scale against the RaceBox (the car's
 *      reads a few % high), the residual, the moving time, and how far the best lag stands above the next best one
 *      5 s or more away; with other candidates, how much worse the next one was judged (lap_dr).
 *
 *   q 'ok'    r >= 0.98, the residual <= 3 km/h, moving >= 60 s, margin >= 0.05 (lap_dr >= 0.002): the car's columns go
 *             into the merged file
 *   q 'low'   r >= 0.95, the residual <= 6 km/h, moving >= 60 s, margin >= 0.02: they go in, the page says «неточно»
 *   q 'clock' moving < 20 s (nothing to compare): the car's own clock is taken as it is (a = 0, b = 0)
 *   q 'bad'   the speeds do not match (another trip or another car), or less than 60 s of moving in common (r over a
 *             few seconds proves nothing: the drive to the track ending as the file starts); no car's columns
 *
 * Pure functions over typed arrays; nothing here reads files. Node 20+.
 */

const V = 1;                          // the calculation's version: a match of an older one is made again
const TH = Object.freeze({
    searchMs: 600000,                 // the coarse search: +-10 min around the car's clock
    candDr: 0.03,                     // coarse peaks within 0.03 of the best are tried ...
    candMax: 5,                       // ... at most 5, the closest to the car's clock first
    tieR: 0.0005,                     // judged r this close: the one closest to the car's clock
    okLapDr: 0.002,                   // another lag (one lap off) judged this much worse at least: 'ok'
    coarseH: 1000,
    fineH: 20,
    fineSpanMs: 1500,                 // the fine search: +-1.5 s around the coarse lag
    derivMs: 250,                     // the rate of change: (v(t + 250 ms) - v(t - 250 ms)) / 0.5 s
    winMs: 120000,
    winMax: 60,                       // at most 60 windows (the ones with the most speed change)
    winMinScore: 1.0,                 // km/h per s: a window whose rate of change varies less than this is skipped
    winMinR: 0.8,
    winOutMs: 250,                    // a window more than 250 ms from the windows' median is dropped
    driftMinWin: 3,
    driftMinSpanMs: 600000,
    driftMaxPpm: 300,                 // a clock drifting more is not believed: the windows' mean instead
    evalH: 100,
    movingKmh: 5,
    scaleKmh: 10,
    marginMs: 5000,
    okR: 0.98, okMovingS: 60, okMargin: 0.05, okRms: 3,
    lowR: 0.95, lowMargin: 0.02, lowRms: 6,
    clockMovingS: 20,
    rbGapMs: 500,                     // RaceBox samples further apart: no value between them
    carGapMs: 1000,                   // the car's speed samples further apart: held when it did not change, else none
    carHoldKmh: 0.5,
    minPairs: 20
});

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** The first index i with t[i] >= x in a sorted Float64Array (n when none). */
function lowerBound(t, n, x) {
    let lo = 0, hi = n;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (t[mid] < x) lo = mid + 1; else hi = mid;
    }
    return lo;
}

/**
 * Samples (t sorted, v) on a uniform grid t0 + k*h, k < N: linear between two samples at most gapMs apart; between
 * samples further apart the value is held when it changed by holdTol or less (the car sends its speed on change only),
 * else NaN. Outside the samples: NaN.
 */
function uniform(t, v, n, t0, h, N, gapMs, holdTol) {
    const out = new Float32Array(N).fill(NaN);
    if (n < 2) return out;
    let i = lowerBound(t, n, t0) - 1;
    if (i < 0) i = 0;
    for (let k = 0; k < N; k++) {
        const x = t0 + k * h;
        while (i + 1 < n && t[i + 1] <= x) i++;
        if (x < t[i] || i + 1 >= n) { if (x === t[i]) out[k] = v[i]; continue; }
        const ta = t[i], tb = t[i + 1], va = v[i], vb = v[i + 1];
        if (!(va === va) || !(vb === vb)) continue;
        const dt = tb - ta;
        if (dt <= gapMs) out[k] = dt > 0 ? va + (vb - va) * (x - ta) / dt : va;
        else if (holdTol >= 0 && Math.abs(vb - va) <= holdTol) out[k] = va;
    }
    return out;
}

/** The rate of change of a uniform series (step h), (x[k+d] - x[k-d]) / (2 d h) per second; NaN where unknown. */
function deriv(x, h, dMs) {
    const d = Math.max(1, Math.round(dMs / h));
    const out = new Float32Array(x.length).fill(NaN);
    const s = 1000 / (2 * d * h);
    for (let k = d; k + d < x.length; k++) {
        const a = x[k - d], b = x[k + d];
        if (a === a && b === b) out[k] = (b - a) * s;
    }
    return out;
}

/**
 * Pearson's r of x[k] against y[k + l] for l in [l0, l1] (k over x); NaN where fewer than minPairs pairs are known or
 * a side does not vary. -> Float64Array of l1 - l0 + 1.
 */
function corrLags(x, y, l0, l1, minPairs) {
    const out = new Float64Array(l1 - l0 + 1).fill(NaN);
    const nx = x.length, ny = y.length;
    for (let l = l0; l <= l1; l++) {
        let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        const k0 = Math.max(0, -l), k1 = Math.min(nx, ny - l);
        for (let k = k0; k < k1; k++) {
            const a = x[k], b = y[k + l];
            if (a !== a || b !== b) continue;
            n++; sx += a; sy += b; sxx += a * a; syy += b * b; sxy += a * b;
        }
        if (n < minPairs) continue;
        const vx = sxx - sx * sx / n, vy = syy - sy * sy / n;
        if (!(vx > 1e-9 && vy > 1e-9)) continue;
        out[l - l0] = (sxy - sx * sy / n) / Math.sqrt(vx * vy);
    }
    return out;
}

/** The best index of r (NaN skipped) and the peak refined by a parabola through its neighbours: { i, x, r } or null. */
function peak(r) {
    let bi = -1;
    for (let i = 0; i < r.length; i++) if (r[i] === r[i] && (bi < 0 || r[i] > r[bi])) bi = i;
    if (bi < 0) return null;
    let x = bi;
    if (bi > 0 && bi + 1 < r.length && r[bi - 1] === r[bi - 1] && r[bi + 1] === r[bi + 1]) {
        const den = r[bi - 1] - 2 * r[bi] + r[bi + 1];
        if (den < 0) {
            const dx = 0.5 * (r[bi - 1] - r[bi + 1]) / den;
            if (dx > -1 && dx < 1) x = bi + dx;
        }
    }
    return { i: bi, x, r: r[bi] };
}

/** The variance of the known values (NaN skipped), or 0. */
function spread(x, k0, k1) {
    let n = 0, s = 0, ss = 0;
    for (let k = k0; k < k1; k++) { const a = x[k]; if (a === a) { n++; s += a; ss += a * a; } }
    return n > 1 ? Math.max(0, (ss - s * s / n) / n) : 0;
}

/** RaceBox speed (km/h) at utc t, linear between samples at most TH.rbGapMs apart; NaN otherwise. */
function rbAt(rb, t, hint) {
    let i = hint && isNum(hint.i) ? hint.i : 0;
    const T = rb.utc, n = rb.n;
    if (i >= n || i < 0 || T[i] > t) i = Math.max(0, lowerBound(T, n, t) - 1);
    while (i + 1 < n && T[i + 1] <= t) i++;
    if (hint) hint.i = i;
    if (t < T[i] || i + 1 >= n) return t === T[i] ? rb.kmh[i] : NaN;
    const dt = T[i + 1] - T[i];
    if (dt > TH.rbGapMs) return NaN;
    return dt > 0 ? rb.kmh[i] + (rb.kmh[i + 1] - rb.kmh[i]) * (t - T[i]) / dt : rb.kmh[i];
}

/** The model's map from a car row's mono to the true utc, and back. */
function toUtc(m, mono) { return mono + m.off + m.a + m.b * 1e-6 * (mono - m.mref); }
function toMono(m, utc) { const b = m.b * 1e-6; return (utc - m.off - m.a + b * m.mref) / (1 + b); }

/**
 * Judges a model on the whole overlap at TH.evalH: { r, scale, rms_kmh, moving_s, pairs }.
 */
function judge(rb, car, m) {
    const h = TH.evalH;
    const m0 = Math.max(car.mono[0], toMono(m, rb.utc[0])), m1 = Math.min(car.mono[car.n - 1], toMono(m, rb.utc[rb.n - 1]));
    if (!(m1 > m0)) return { r: NaN, scale: NaN, rms_kmh: NaN, moving_s: 0, pairs: 0 };
    const N = Math.min(2000000, Math.floor((m1 - m0) / h) + 1);
    const c = uniform(car.mono, car.kmh, car.n, m0, h, N, TH.carGapMs, TH.carHoldKmh);
    const hint = { i: 0 };
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, mov = 0, scN = 0, sRR = 0, sCR = 0;
    const pairs = [];
    for (let k = 0; k < N; k++) {
        const x = c[k];
        if (x !== x) continue;
        const y = rbAt(rb, toUtc(m, m0 + k * h), hint);
        if (y !== y) continue;
        n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        if (y > TH.movingKmh) mov++;
        if (y > TH.scaleKmh) { scN++; sRR += y * y; sCR += x * y; pairs.push(x, y); }
    }
    const vx = sxx - sx * sx / Math.max(1, n), vy = syy - sy * sy / Math.max(1, n);
    const r = n >= TH.minPairs && vx > 1e-9 && vy > 1e-9 ? (sxy - sx * sy / n) / Math.sqrt(vx * vy) : NaN;
    const scale = scN >= TH.minPairs && sRR > 0 ? sCR / sRR : NaN;
    let se = 0;
    for (let j = 0; j < pairs.length; j += 2) { const e = pairs[j] - scale * pairs[j + 1]; se += e * e; }
    return { r, scale, rms_kmh: scN ? Math.sqrt(se / scN) : NaN, moving_s: mov * h / 1000, pairs: n };
}

/**
 * One trip's boot against the RaceBox file.
 *   rb   { n, utc: Float64Array (ms, sorted), kmh: Float32Array }
 *   car  { n, mono: Float64Array (ms, sorted), kmh: Float32Array (the speed samples), off: utc - mono (ms) }
 *   opts { searchMs } (tests)
 * -> { v, q, a, b, off, mref, r, scale, rms_kmh, moving_s, margin, win, coarse_r, laps, lap_dr, why }   a in ms, b in ppm.
 */
function syncBoot(rb, car, opts) {
    const o = opts || {};
    const W = isNum(o.searchMs) ? o.searchMs : TH.searchMs;
    const base = { v: V, q: 'bad', a: 0, b: 0, off: car.off, mref: car.n ? car.mono[0] : 0, r: null, scale: null, rms_kmh: null, moving_s: 0, margin: null, win: 0, coarse_r: null, laps: 0, lap_dr: null, why: null };
    if (rb.n < 2 || car.n < 2 || !isNum(car.off)) return Object.assign(base, { why: 'no_data' });
    const mref = Math.round((car.mono[0] + car.mono[car.n - 1]) / 2);
    base.mref = mref;
    // the car's span that can meet the RaceBox's at any lag searched
    const lo = Math.max(car.mono[0], rb.utc[0] - car.off - W), hi = Math.min(car.mono[car.n - 1], rb.utc[rb.n - 1] - car.off + W);
    if (!(hi - lo >= 10000)) return Object.assign(base, { why: 'no_overlap' });

    // 1. coarse
    const hc = TH.coarseH;
    const M0 = Math.floor(lo / hc) * hc;
    const Nc = Math.floor((hi - M0) / hc) + 1;
    const C = uniform(car.mono, car.kmh, car.n, M0, hc, Nc, TH.carGapMs, TH.carHoldKmh);
    const lw = Math.round(W / hc);
    const R = uniform(rb.utc, rb.kmh, rb.n, M0 + car.off - lw * hc, hc, Nc + 2 * lw, TH.rbGapMs, -1);
    const rc = corrLags(C, R, 0, 2 * lw, TH.minPairs);
    const clockJudge = judge(rb, car, { off: car.off, a: 0, b: 0, mref });
    const still = () => clockJudge.pairs >= TH.minPairs && clockJudge.moving_s < TH.clockMovingS;
    const best = peak(rc);
    if (!best) return still() ? Object.assign(base, { q: 'clock', why: 'still', moving_s: Math.round(clockJudge.moving_s) }) : Object.assign(base, { why: 'no_match' });
    const mi = Math.round(TH.marginMs / hc);
    let second = -Infinity;
    for (let i = 0; i < rc.length; i++) if (Math.abs(i - best.i) >= mi && rc[i] > second) second = rc[i];
    const margin = second === -Infinity ? 1 : best.r - second;
    // the candidates: local peaks within candDr of the best, at least 5 s apart, the closest to the car's clock first
    const peaks = [];
    for (let i = 0; i < rc.length; i++) {
        const x = rc[i];
        if (!(x >= best.r - TH.candDr) || (i > 0 && rc[i - 1] > x) || (i + 1 < rc.length && rc[i + 1] > x)) continue;
        peaks.push(i);
    }
    peaks.sort((x, y) => rc[y] - rc[x]);
    const picked = [];
    peaks.forEach((i) => { if (picked.every((j) => Math.abs(i - j) >= mi)) picked.push(i); });
    picked.sort((x, y) => Math.abs(x - lw) - Math.abs(y - lw));
    const tried = picked.slice(0, TH.candMax).map((i) => {
        const p = peak(rc.subarray(Math.max(0, i - 1), i + 2));
        const Lc = (Math.max(0, i - 1) + (p ? p.x : 1) - lw) * hc;
        const f = refine(rb, car, Lc, mref);
        const m = { off: car.off, a: f.a, b: f.b, mref };
        return { f, m, j: judge(rb, car, m), cr: rc[i] };
    });
    // the best judged r; within TH.tieR of it, the one closest to the car's clock (tried is in that order)
    let top = tried[0];
    tried.forEach((t) => { if (isNum(t.j.r) && (!isNum(top.j.r) || t.j.r > top.j.r + TH.tieR)) top = t; });
    let lapDr = null;
    tried.forEach((t) => { if (t !== top && isNum(t.j.r) && isNum(top.j.r)) lapDr = Math.min(lapDr === null ? Infinity : lapDr, top.j.r - t.j.r); });

    // 4. the verdict
    const j = top.j, f = top.f;
    const out = Object.assign(base, {
        a: Math.round(f.a * 10) / 10, b: Math.round(f.b * 10) / 10, r: isNum(j.r) ? Math.round(j.r * 10000) / 10000 : null,
        scale: isNum(j.scale) ? Math.round(j.scale * 10000) / 10000 : null, rms_kmh: isNum(j.rms_kmh) ? Math.round(j.rms_kmh * 100) / 100 : null,
        moving_s: Math.round(j.moving_s), margin: Math.round(margin * 1000) / 1000, win: f.used, coarse_r: Math.round(top.cr * 10000) / 10000,
        laps: tried.length - 1, lap_dr: lapDr === null ? null : Math.round(lapDr * 10000) / 10000
    });
    if (j.moving_s < TH.clockMovingS && still()) return Object.assign(out, { q: 'clock', a: 0, b: 0, why: 'still' });
    const unique = lapDr === null ? margin >= TH.okMargin : lapDr >= TH.okLapDr;
    const rms = isNum(j.rms_kmh) ? j.rms_kmh : Infinity;
    if (isNum(j.r) && j.r >= TH.okR && rms <= TH.okRms && j.moving_s >= TH.okMovingS && unique) out.q = 'ok';
    else if (isNum(j.r) && j.r >= TH.lowR && rms <= TH.lowRms && j.moving_s >= TH.okMovingS && (lapDr !== null || margin >= TH.lowMargin)) {
        out.q = 'low';
        out.why = j.r < TH.okR || rms > TH.okRms ? 'r' : lapDr !== null ? 'laps' : 'margin';
    } else { out.q = 'bad'; out.why = j.moving_s < TH.okMovingS ? 'short' : 'no_match'; }
    return out;
}

/**
 * Steps 2 and 3 around the coarse lag Lc (ms): the windows' fine lags and the line through them.
 * -> { a (ms at mref), b (ppm), used (windows) }
 */
function refine(rb, car, Lc, mref) {
    const hf = TH.fineH;
    const sp = Math.round(TH.fineSpanMs / hf);
    const wins = [];
    const ovLo = Math.max(car.mono[0], rb.utc[0] - car.off - Lc), ovHi = Math.min(car.mono[car.n - 1], rb.utc[rb.n - 1] - car.off - Lc);
    const cand = [];
    const take = (w0, Nf) => {
        const Cf = deriv(uniform(car.mono, car.kmh, car.n, w0, hf, Nf, TH.carGapMs, TH.carHoldKmh), hf, TH.derivMs);
        const score = Math.sqrt(spread(Cf, 0, Nf));
        if (score >= TH.winMinScore) cand.push({ w0, Nf, Cf, score });
    };
    const nWin = Math.max(0, Math.floor((ovHi - ovLo) / TH.winMs));
    for (let w = 0; w < nWin; w++) take(ovLo + w * TH.winMs, Math.floor(TH.winMs / hf));
    if (!nWin && ovHi - ovLo >= 20000) take(ovLo, Math.floor((ovHi - ovLo) / hf));
    cand.sort((x, y) => y.score - x.score);
    cand.slice(0, TH.winMax).forEach((c) => {
        const t0 = c.w0 + car.off + Lc - sp * hf;
        const Rf = deriv(uniform(rb.utc, rb.kmh, rb.n, t0, hf, c.Nf + 2 * sp, TH.rbGapMs, -1), hf, TH.derivMs);
        const rf = corrLags(c.Cf, Rf, 0, 2 * sp, Math.max(TH.minPairs, c.Nf >> 2));
        const p = peak(rf);
        if (!p || p.r < TH.winMinR || p.i === 0 || p.i === rf.length - 1) return;
        wins.push({ m: c.w0 + c.Nf * hf / 2, L: Lc + (p.x - sp) * hf, r: p.r });
    });
    let a = Lc, b = 0, used = 0;
    if (!wins.length) return { a, b, used };
    const med = wins.map((w) => w.L).sort((x, y) => x - y)[wins.length >> 1];
    const good = wins.filter((w) => Math.abs(w.L - med) <= TH.winOutMs);
    used = good.length;
    let sw = 0, sL = 0;
    good.forEach((w) => { sw += w.r; sL += w.r * w.L; });
    a = sL / sw;
    const ms = good.map((w) => w.m);
    const span = Math.max(...ms) - Math.min(...ms);
    if (good.length >= TH.driftMinWin && span >= TH.driftMinSpanMs) {
        let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
        good.forEach((w) => { const x = w.m - mref; n += w.r; sx += w.r * x; sy += w.r * w.L; sxx += w.r * x * x; sxy += w.r * x * w.L; });
        const den = n * sxx - sx * sx;
        if (den > 0) {
            const slope = (n * sxy - sx * sy) / den;           // ms per ms
            if (Math.abs(slope * 1e6) <= TH.driftMaxPpm) { b = slope * 1e6; a = (sy - slope * sx) / n; }
        }
    }
    return { a, b, used };
}

module.exports = { syncBoot, toUtc, toMono, uniform, deriv, corrLags, peak, judge, lowerBound, TH, V };
