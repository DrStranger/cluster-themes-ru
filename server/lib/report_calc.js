'use strict';
/**
 * report_calc.js - what a trip report computes from the car's 10 Hz rows (server/REPORTS.md): the runs 0-100 and
 * 80-120, the tyres, the cold revs, the last values (odometer, range, fuel, tyres), the warnings' conditions.
 *
 *   const C = require('./report_calc');
 *   const calc = new C.TripCalc();
 *   await T.eachSegment(t, readGz, unzipMax, (p, e, off) => { calc.segment(p, e, off); });   // one segment at a time
 *   const r = calc.finish();          // { runs, dropped, tyres, cold_ms, rows, segs, last }
 *
 * Streaming: one segment's rows at a time; between segments the state is a few numbers plus bounded tyre windows, so
 * the memory does not grow with the trip. Every threshold is in TH; the reasons are in server/REPORTS.md. Nothing here
 * reads files or throws on odd data (a malformed cell is just no value).
 *
 * How a cell is read (rec_format.js): each row holds every column's last value (held), and the 'fresh' bit says a new
 * sample came since the row before. The car sends the speed on change only (a SOME/IP field), so while it stands no
 * sample comes at all: standing is judged on the held value, row by row, and a crossing is placed between the row
 * before (its held value is the reading at that time) and the row with the new sample. Rows further apart than
 * TH.gapMs (the recorder stopped) or a missing segment reset everything.
 */
const F = require('./format');

/** The thresholds (REPORTS.md "Thresholds"). */
const TH = Object.freeze({
    standKmh: 0.5,          // 0-100: standing means at most this (held value) ...
    standMs: 1000,          // ... for at least this long
    creepMs: 2000,          // ... and the start comes at most this long after the standing ended (creeping 0.5-1 km/h)
    startKmh: 1,            // 0-100 starts where the speed crosses 1 km/h
    zeroTo: 100,
    rollFrom: 80,           // 80-120: from the last crossing of 80 upwards (the row before below 80; back under 80 ends the run) ...
    rollTo: 120,            // ... to the crossing of 120
    dropKmh: 3,             // a run is off when the speed falls more than this below its maximum (a lift)
    runMaxMs: 20000,        // ... or takes longer than this
    gapMs: 500,             // ... or two samples inside it are further apart (rows further apart reset everything)
    staleMs: 300,           // the start's row pair further apart than this: the start comes from the slope after it
    slopeMs: 400,           // the slope after the first sample over 1 km/h: samples within this ...
    slopeN: 4,              // ... at most this many
    deadRatio: 1.25,        // the pair's slope over this times the slope after: the reading before was in the sensor's dead zone
    backMs: 1000,           // a start from the slope goes at most this far back
    okHz: 8,                // quality 'ok': at least this rate of samples ...
    okGapMs: 250,           // ... and no gap over this; else 'low' (shown «неточно», never a record)
    min0100: 3.0,           // faster than this is not believable for the car: dropped
    min80120: 1.5,
    runsKeep: 300,          // runs kept per trip (more: the fastest and the latest)
    oilHot: 135,            // °C, engine oil max
    coolantHot: 115,        // °C, coolant max
    gearboxHot: 120,        // °C, gearbox oil max
    coldRpm: 4500,          // cold revs: rpm at least this ...
    coldOilC: 60,           // ... while the oil is known and below this ...
    coldMs: 3000,           // ... for this long in total over the trip
    tyreKmh: 20,            // a wheel's trip median: samples at more than this speed ...
    tyreMinN: 3,            // ... at least this many
    tyreStartMs: 180000,    // 'start': the samples of the first 3 min of the trip
    tyreEndMs: 180000,      // 'end': the samples of the last 3 min of the wheel's samples
    tyreLow: -0.15,         // bar: a wheel is low in a trip when its median is this far below the other wheel of its axle
    tyreSlack: 0.02,        // bar: 'not better than two trips ago' allows this much reading noise
    tyreDrop: 0.20,         // bar: a wheel lost this much against the other wheel of its axle between start and end of a trip
    tyreTrips: 3,           // slow puncture: low in each of the last 3 trips with tyre data
    tyreHist: 20            // trips kept in tyres.json
});

const WHEELS = ['fl', 'fr', 'rl', 'rr'];
const PARTNER = { fl: 'fr', fr: 'fl', rl: 'rr', rr: 'rl' };
const KINDS = ['0-100', '80-120'];
const isNum = (v) => typeof v === 'number' && isFinite(v);
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

/** The time where the line through (t0, v0) and (t1, v1) crosses v. */
function cross(t0, v0, t1, v1, v) {
    if (v1 === v0) return t1;
    return t0 + (v - v0) / (v1 - v0) * (t1 - t0);
}

/** Least squares slope of [[t, v], ...] (km/h per ms); null with fewer than 2 distinct times. */
function slope(pts) {
    if (pts.length < 2) return null;
    let st = 0, sv = 0;
    pts.forEach((p) => { st += p[0]; sv += p[1]; });
    const mt = st / pts.length, mv = sv / pts.length;
    let num = 0, den = 0;
    pts.forEach((p) => { num += (p[0] - mt) * (p[1] - mv); den += (p[0] - mt) * (p[0] - mt); });
    return den > 0 ? num / den : null;
}

/* ---------------- runs ---------------- */

/**
 * The two run detectors on the rows of one continuous stretch: row(t, v, fresh, c) with t the row's mono ms, v the
 * held speed (km/h, null unknown), fresh whether a new sample came with this row, c the conditions at this row
 * ({ gear, amb, oil, mode, prog, glong, seq, off }). reset() at a gap. Found runs go to this.out.
 */
class Runs {
    constructor() {
        this.out = [];
        this.dropped = 0;
        this.reset();
    }

    reset() {
        this.last = null;           // the row before: { t, v }
        this.stillT0 = null;        // the current standing: its first row ...
        this.stillT1 = null;        // ... and its last row so far
        this.armed = null;          // a standing of standMs or more ended at this row time
        this.z = null;              // 0-100 in progress
        this.r = null;              // 80-120 in progress
    }

    open(kind, a, t, v, c) {
        return {
            kind, a, b: { t, v }, tStart: null, pend: null, lastS: t, k: 1, gap: 0, vmax: v,
            c0: { gear: c.gear, amb: c.amb, oil: c.oil, mode: c.mode, prog: c.prog }, seq: c.seq, off: c.off,
            gmax: isNum(c.glong) ? c.glong : null
        };
    }

    /** One more row inside a run. -> false when it ended the run (cancelled). */
    step(run, t, v, fresh, c) {
        if (fresh) {
            run.gap = Math.max(run.gap, t - run.lastS);
            if (t - run.lastS > TH.gapMs) return false;
            run.lastS = t;
            run.k++;
            if (run.pend && run.pend.length < TH.slopeN && t - run.b.t <= TH.slopeMs) run.pend.push([t, v]);
        }
        if (isNum(c.glong) && (run.gmax === null || c.glong > run.gmax)) run.gmax = c.glong;
        if (v > run.vmax) run.vmax = v;
        if (v < run.vmax - TH.dropKmh) return false;
        if (run.tStart !== null && t - run.tStart > TH.runMaxMs) return false;
        if (run.tStart === null && t - run.b.t > TH.runMaxMs) return false;
        return true;
    }

    /** The 0-100 start from the row pair (a, b) and the samples after b (REPORTS.md "Runs"). */
    resolveStart(run) {
        const a = run.a, b = run.b;
        const sF = run.pend ? slope(run.pend) : null;
        run.pend = null;
        const sP = b.t > a.t ? (b.v - a.v) / (b.t - a.t) : null;
        const stale = b.t - a.t > TH.staleMs;
        if (sF !== null && sF > 0 && (stale || sP === null || sP > TH.deadRatio * sF)) {
            run.tStart = Math.max(b.t - TH.backMs, b.t - (b.v - TH.startKmh) / sF);
            run.how = 'slope';
        } else if (!stale && sP !== null && sP > 0) {
            run.tStart = cross(a.t, a.v, b.t, b.v, TH.startKmh);
            run.how = 'pair';
        } else {
            run.tStart = null;
        }
    }

    close(run, tEnd, c) {
        if (run.pend) this.resolveStart(run);
        if (run.tStart === null) return;
        const ms = tEnd - run.tStart;
        if (!(ms > 0) || ms > TH.runMaxMs) return;
        const ts = ms / 1000;
        if (ts < (run.kind === '0-100' ? TH.min0100 : TH.min80120)) { this.dropped++; return; }
        const span = run.lastS - run.b.t;
        const hz = span > 0 ? (run.k - 1) / (span / 1000) : 0;
        this.out.push({
            kind: run.kind, t_s: r2(ts), at: isNum(run.off) ? Math.round(run.tStart + run.off) : null, seq: run.seq,
            gear_start: run.c0.gear, gear_end: isNum(c.gear) ? c.gear : null, ambient_c: run.c0.amb, oil_c: run.c0.oil,
            drive_mode: run.c0.mode, program: run.c0.prog, max_g_long: run.gmax === null ? null : r3(run.gmax),
            rate_hz: Math.round(hz * 10) / 10, quality: hz >= TH.okHz && run.gap <= TH.okGapMs ? 'ok' : 'low'
        });
    }

    row(t, v, fresh, c) {
        if (v === null) { this.reset(); return; }
        const last = this.last;
        // standing, by the held value
        if (v <= TH.standKmh) {
            if (this.stillT0 === null) this.stillT0 = t;
            this.stillT1 = t;
        } else if (this.stillT0 !== null) {
            this.armed = this.stillT1 - this.stillT0 >= TH.standMs ? this.stillT1 : null;
            this.stillT0 = this.stillT1 = null;
        }
        if (last) {
            this.zero(last, t, v, fresh, c);
            this.roll(last, t, v, fresh, c);
        }
        this.last = { t, v };
    }

    zero(last, t, v, fresh, c) {
        const run = this.z;
        if (run) {
            if (!this.step(run, t, v, fresh, c)) { this.z = null; return; }
            if (run.pend && (run.pend.length >= TH.slopeN || t - run.b.t > TH.slopeMs)) this.resolveStart(run);
            if (run.tStart === null && !run.pend) { this.z = null; return; }
            if (v >= TH.zeroTo && fresh) {
                this.close(run, cross(last.t, last.v, t, v, TH.zeroTo), c);
                this.z = null;
            }
            return;
        }
        if (this.armed === null || !fresh || v <= TH.startKmh || last.v > TH.startKmh) return;
        const armedAt = this.armed;
        this.armed = null;
        if (t - armedAt > TH.creepMs + 500) return;            // crept too long between standing and start
        const nr = this.open('0-100', { t: last.t, v: last.v }, t, v, c);
        nr.pend = [[t, v]];
        this.z = nr;
    }

    roll(last, t, v, fresh, c) {
        const run = this.r;
        // back under 80 (holding 80 with the reading going over and under): the run starts again at the next crossing,
        // so the time counts from the last one (review D-2 of 17.12.2026)
        if (run && v < TH.rollFrom) this.r = null;
        else if (run) {
            if (!this.step(run, t, v, fresh, c)) { this.r = null; return; }
            if (v >= TH.rollTo && fresh) {
                this.close(run, cross(last.t, last.v, t, v, TH.rollTo), c);
                this.r = null;
            }
            return;
        }
        if (!fresh || !(last.v < TH.rollFrom) || v < TH.rollFrom || t - last.t > TH.gapMs) return;
        const nr = this.open('80-120', last, t, v, c);
        nr.tStart = cross(last.t, last.v, t, v, TH.rollFrom);
        if (v >= TH.rollTo) { this.close(nr, cross(last.t, last.v, t, v, TH.rollTo), c); return; }
        this.r = nr;
    }
}

/** At most TH.runsKeep runs: the 100 fastest 'ok' ones of each kind and the latest, in time order. */
function keepRuns(list) {
    if (list.length <= TH.runsKeep) return list;
    const keep = new Set();
    KINDS.forEach((k) => list.filter((r) => r.kind === k && r.quality === 'ok').sort((a, b) => a.t_s - b.t_s).slice(0, 100).forEach((r) => keep.add(r)));
    for (let i = list.length - 1; i >= 0 && keep.size < TH.runsKeep; i--) keep.add(list[i]);
    return list.filter((r) => keep.has(r));
}

/* ---------------- tyres ---------------- */

/** One wheel's samples in a trip: a histogram at 0.01 bar for the median at speed, the first 3 min, the last 3 min. */
class Wheel {
    constructor() {
        this.hist = new Map();
        this.n = 0;
        this.startVals = [];
        this.end = [];
        this.last = null;
        this.temp = null;
    }

    add(t, p, kmh, t0) {
        if (t - t0 <= TH.tyreStartMs && this.startVals.length < 4000) this.startVals.push(p);
        this.end.push([t, p]);
        while (this.end.length && (this.end[0][0] < t - TH.tyreEndMs || this.end.length > 4000)) this.end.shift();
        if (isNum(kmh) && kmh > TH.tyreKmh) {
            const k = Math.round(p * 100);
            this.hist.set(k, (this.hist.get(k) || 0) + 1);
            this.n++;
        }
    }

    med() {
        if (this.n < TH.tyreMinN) return null;
        const keys = Array.from(this.hist.keys()).sort((a, b) => a - b);
        const at = (i) => {           // the i-th smallest sample (0-based)
            let c = 0;
            for (const k of keys) { c += this.hist.get(k); if (c > i) return k; }
            return keys[keys.length - 1];
        };
        const n = this.n;
        const v = n % 2 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
        return Math.round(v) / 100;
    }
}

function median(list) {
    const a = list.filter(isNum).sort((x, y) => x - y);
    if (!a.length) return null;
    return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
}

/**
 * For each wheel: its value minus the other wheel of its axle (null for a wheel or its partner unknown). The axle,
 * not all four: the front and rear pressures differ on purpose (the door sticker), and an axle warms evenly.
 */
function relative(vals) {
    const out = {};
    let any = false;
    WHEELS.forEach((w) => {
        const a = vals ? vals[w] : null, b = vals ? vals[PARTNER[w]] : null;
        out[w] = isNum(a) && isNum(b) ? r2(a - b) : null;
        if (out[w] !== null) any = true;
    });
    return any ? out : null;
}

/**
 * The slow-puncture rule: hist is tyres.json's list ({ trip, sort, delta }) by sort; sort this trip's. -> the wheels
 * low (delta <= tyreLow) in each of the last tyreTrips trips with data for that wheel up to this one, the last not
 * better than the first of them (with tyreSlack of reading noise).
 */
function slowWheels(hist, sort) {
    return WHEELS.filter((w) => {
        const list = hist.filter((h) => h.sort <= sort && h.delta && isNum(h.delta[w]));
        if (list.length < TH.tyreTrips) return false;
        const last = list.slice(-TH.tyreTrips);
        return last.every((h) => h.delta[w] <= TH.tyreLow + 1e-9) && last[last.length - 1].delta[w] <= last[0].delta[w] + TH.tyreSlack + 1e-9;
    });
}

/** The wheels that lost tyreDrop or more against the other wheel of their axle between the start and the end of one trip. */
function dropWheels(tyres) {
    const a = relative(tyres && tyres.start), b = relative(tyres && tyres.end);
    if (!a || !b) return [];
    return WHEELS.filter((w) => isNum(a[w]) && isNum(b[w]) && a[w] - b[w] >= TH.tyreDrop - 1e-9);
}

/* ---------------- one trip ---------------- */

const COLS = {
    speed: 'speed_kmh', rpm: 'rpm', glong: 'g_long', gear: 'gear', prog: 'program', mode: 'drive_mode',
    oil: 'oil_temp_c', amb: 'ambient_temp_c', odo: 'odo_km', range: 'range_km', fuel: 'fuel_l', fuelPct: 'fuel_pct'
};

class TripCalc {
    constructor() {
        this.runs = new Runs();
        this.prevSeq = null;
        this.lastT = null;
        this.c = { gear: null, amb: null, oil: null, mode: null, prog: null, glong: null, seq: null, off: null };
        this.kmh = null;
        this.t0 = null;
        this.coldMs = 0;
        this.wheels = { fl: new Wheel(), fr: new Wheel(), rl: new Wheel(), rr: new Wheel() };
        this.last = { odo: null, range: null, fuel: null, fuelPct: null };
        this.rows = 0;
        this.segs = 0;
        this.prevVal = {};           // no fresh mask: each column's value in the row before (a sample is a change)
    }

    /** One parsed segment (rec_format parseSegment), its trip.json entry ({ seq, ... }) and its utc offset (or null). */
    segment(p, e, off) {
        const seq = e && isNum(e.seq) ? e.seq : null;
        if (this.prevSeq === null || seq !== this.prevSeq + 1) this.gap();
        this.prevSeq = seq;
        this.segs++;
        this.c.seq = seq;
        this.c.off = isNum(off) ? off : null;
        const cols = p.cols;
        const ix = {};
        Object.keys(COLS).forEach((k) => { ix[k] = cols.indexOf(COLS[k]); });
        const pr = {}, tt = {};
        WHEELS.forEach((w) => { pr[w] = cols.indexOf('tyre_press_' + w + '_bar'); tt[w] = cols.indexOf('tyre_temp_' + w + '_c'); });
        const LEAD = F.LEAD_COLS.length;
        const rows = p.rows;
        for (let ri = 0; ri < rows.length; ri++) {
            const r = rows[ri];
            const t = Number(r[1]);
            if (!isNum(t)) continue;
            if (this.lastT !== null && (t <= this.lastT || t - this.lastT > TH.gapMs)) this.gap();
            const dt = this.lastT === null ? 0 : t - this.lastT;
            this.lastT = t;
            if (this.t0 === null) this.t0 = t;
            this.rows++;
            const fresh = r[2];
            const masked = fresh !== '';
            const num = (j) => (j >= 0 ? F.cellNumber(r[j]) : null);
            const txt = (j) => (j >= 0 && r[j] !== '' ? r[j] : null);
            /** A new sample of column j at this row: its fresh bit; without a mask, a change from the row before. */
            const isFresh = (j, v) => {
                if (j < 0 || v === null) return false;
                if (masked) return F.freshHas(fresh, j - LEAD);
                const was = this.prevVal[j];
                this.prevVal[j] = v;
                return was === undefined || was !== v;
            };
            // the conditions: the held values
            const gear = num(ix.gear); this.c.gear = gear;
            const amb = num(ix.amb); if (amb !== null) this.c.amb = amb;
            const oil = num(ix.oil); this.c.oil = oil;
            this.c.mode = txt(ix.mode);
            this.c.prog = txt(ix.prog);
            this.c.glong = num(ix.glong);
            [['odo', ix.odo], ['range', ix.range], ['fuel', ix.fuel], ['fuelPct', ix.fuelPct]].forEach((x) => { const v = num(x[1]); if (v !== null) this.last[x[0]] = v; });
            const v = num(ix.speed);
            this.kmh = v;
            this.runs.row(t, v, isFresh(ix.speed, v), this.c);
            // cold revs: time with the held rpm >= coldRpm while the held oil is known and under coldOilC
            const rpm = num(ix.rpm);
            if (dt > 0 && dt <= TH.gapMs && rpm !== null && rpm >= TH.coldRpm && oil !== null && oil < TH.coldOilC) this.coldMs += dt;
            // tyres
            for (let k = 0; k < 4; k++) {
                const w = WHEELS[k];
                const pv = num(pr[w]);
                if (pv !== null && pv > 0) this.wheels[w].last = pv;
                if (isFresh(pr[w], pv) && pv > 0) this.wheels[w].add(t, pv, this.kmh, this.t0);
                const tv = num(tt[w]);
                if (tv !== null) this.wheels[w].temp = tv;
            }
        }
    }

    /** A missing segment, a recorder pause, time going back: the runs start again. */
    gap() {
        this.runs.reset();
        this.lastT = null;
        this.prevVal = {};
    }

    /** -> { runs, dropped, tyres: { start, end, med, delta, temps_end }, cold_ms, rows, segs, last } */
    finish() {
        const by = (f) => { const o = {}; WHEELS.forEach((w) => { const v = f(this.wheels[w]); o[w] = isNum(v) ? r2(v) : null; }); return o; };
        const med = by((x) => x.med());
        const tyres = {
            start: by((x) => median(x.startVals)),
            end: by((x) => median(x.end.map((e) => e[1]))),
            med,
            delta: relative(med),
            temps_end: by((x) => x.temp)
        };
        return {
            runs: keepRuns(this.runs.out),
            runs_n: this.runs.out.length,
            dropped: this.runs.dropped,
            tyres,
            cold_ms: Math.round(this.coldMs),
            rows: this.rows,
            segs: this.segs,
            last: {
                odo_km: this.last.odo, range_km: this.last.range, fuel_l: this.last.fuel, fuel_pct: this.last.fuelPct,
                tyres: by((x) => x.last)
            }
        };
    }
}

/** The best run of a kind in a list: the fastest 'ok' one, else (unless okOnly) the fastest 'low' one; null when none. */
function bestRun(runs, kind, okOnly) {
    let best = null;
    const rank = (x) => (x.quality === 'ok' ? 0 : 1);
    (runs || []).forEach((r) => {
        if (r.kind !== kind) return;
        if (okOnly && r.quality !== 'ok') return;
        if (!best || rank(r) < rank(best) || (rank(r) === rank(best) && r.t_s < best.t_s)) best = r;
    });
    return best;
}

/**
 * The warnings' conditions: -> [{ code, value?, wheel? }]. view: trips.js tripView (max); calc: finish()'s result;
 * slow, drop: the wheels of slowWheels / dropWheels. No data, no warning.
 */
function warnings(view, calc, slow, drop) {
    const out = [];
    const mx = (view && view.max) || {};
    if (isNum(mx.oil_temp_c) && mx.oil_temp_c >= TH.oilHot) out.push({ code: 'oil_hot', value: mx.oil_temp_c });
    if (isNum(mx.coolant_temp_c) && mx.coolant_temp_c >= TH.coolantHot) out.push({ code: 'coolant_hot', value: mx.coolant_temp_c });
    if (isNum(mx.gearbox_oil_temp_c) && mx.gearbox_oil_temp_c >= TH.gearboxHot) out.push({ code: 'gearbox_hot', value: mx.gearbox_oil_temp_c });
    if (calc.cold_ms >= TH.coldMs) out.push({ code: 'cold_revs', value: Math.round(calc.cold_ms / 100) / 10 });
    (slow || []).forEach((w) => out.push({ code: 'tyre_slow', wheel: w }));
    (drop || []).forEach((w) => out.push({ code: 'tyre_drop', wheel: w }));
    return out;
}

module.exports = { TH, WHEELS, PARTNER, KINDS, Runs, Wheel, TripCalc, cross, slope, median, relative, slowWheels, dropWheels, bestRun, warnings, keepRuns };
