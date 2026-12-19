'use strict';
/**
 * report_calc.js - what a trip report computes from the car's segments (server/REPORTS.md): the runs 0-100 and 80-120,
 * the tyres, the cold revs, the last values (odometer, range, fuel, tyres), the warnings' conditions.
 *
 *   const C = require('./report_calc');
 *   const calc = new C.TripCalc();
 *   await T.eachSegment(t, readGz, unzipMax, (p, e, off) => { calc.segment(p, e, off); });   // one segment at a time
 *   const r = calc.finish();          // { runs, runs_n, dropped, runs_bad, tyres, cold_ms, modes, rows, segs, last }
 *
 * Streaming: one segment's rows at a time; between segments the state is a few numbers, the last half minute of rows
 * (the runs' conditions) and bounded tyre windows, so the memory does not grow with the trip (the runs' list aside).
 * Nothing here reads files or throws on odd data (a malformed cell is just no value).
 *
 * The runs (Cat Clusters 0.31 and later): the car times them itself (shared/runs.js) and lists them in each segment's
 * meta.runs (rec_format cleanRun). Those are taken as they are (t, q, m0, m1: source 'car'); the rows give only their
 * conditions (by mono_ms, also from the segment before). Segments without the list (the app 0.30 and older, trips.js
 * parseSeg runsSent) or with a bad one (rec_format's meta/runs warning) get the server's own search: the very timer of
 * the car (shared/runs.js, the same file, the same RUN) fed with the rows' speed samples (source 'rows'). A run it
 * finds that the car also has (same kind, same boot, finishes within TH.dedupMs) is the car's.
 *
 * How a row is read (rec_format.js): each row holds every column's last value (held), and the 'fresh' bit says a new
 * sample came since the row before (without the mask: a change of value). A sample of the speed goes to the timer at
 * its row's mono_ms; the first row of a stretch gives its held value too (the speed is sent on change only: standing
 * still, the last 0 may be minutes old). Rows further apart than RUN.GAP_MS (the recorder stopped), time going back,
 * another boot or a missing segment end the stretch: its silence runs out (a finish waiting is fixed, a run is
 * aborted) and a new timer starts.
 *
 * The drive modes (receiver 0.34.0): the time between two rows goes to the drive_mode the earlier row holds (a step over
 * TH.modeGapMs, time going back, another boot or a missing segment: to none), a wire number as its name (MODE_CODES).
 * finish() gives them as [{ mode, ms }], the longest first; a trip without the column or with it always empty: [].
 */
const path = require('path');
const F = require('./format');

let CarRuns;
try {
    CarRuns = require(path.join(__dirname, '..', '..', 'shared', 'runs.js'));
} catch (e) {
    const err = new Error('shared/runs.js is missing next to server/: build from the repo root (docker compose -f server/compose.yaml up -d --build)');
    err.code = 'config';
    throw err;
}

const RUN = F.RUN;

/** The thresholds (REPORTS.md). The runs' own are rec_format RUN and shared/runs.js, the car's. */
const TH = Object.freeze({
    gapMs: RUN.GAP_MS,      // rows further apart end the stretch (the runs' search), and the cold revs' time
    dedupMs: 1000,          // a run of the rows' search that the car has too: same kind and boot, finishes this close
    histMs: RUN.MAX_MS + 10000,   // the rows kept for the runs' conditions (a car's run may start in the segment before)
    histN: 8192,            // ... at most this many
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
    tyreHist: 20,           // trips kept in tyres.json
    modeGapMs: 5000,        // the drive modes' time: a step between rows up to this (a stalled tick too); longer: none
    modesKeep: 32           // the drive modes kept per trip (a column of odd text: the first 32 codes)
});

const WHEELS = ['fl', 'fr', 'rl', 'rr'];
const PARTNER = { fl: 'fr', fr: 'fl', rl: 'rr', rr: 'rl' };
const KINDS = RUN.KINDS.slice();
const RAW_NONE = 65535;           // Vehicle2's "no value" (shared/runs.js)
const isNum = (v) => typeof v === 'number' && isFinite(v);
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

/**
 * FES's drive mode as a wire number (actualValueModeDrivingExperience, the catalog shared/hud.js DRIVE_MODE_NAMES
 * follows) -> the name the car's binding gives; 0 and 61..63 carry no mode.
 */
const MODE_CODES = Object.freeze({
    1: 'SPORT_DYNAMIC', 2: 'SPORT_EXPERT', 3: 'SPORT_INDIVIDUAL', 4: 'COMFORT', 5: 'COMFORT_PLUS', 6: 'COMFORT_INDIVIDUAL',
    7: 'ECO_PRO_EFFICIENT', 8: 'ECO_PRO_PLUS', 9: 'ECO_PRO_INDIVIDUAL', 10: 'ADAPTIVE',
    15: 'PHEV_SPORT_STANDARD', 16: 'PHEV_SPORT_INDIVIDUAL', 17: 'PHEV_HYBRID_STANDARD', 18: 'PHEV_HYBRID_ECO',
    19: 'PHEV_HYBRID_COMFORT', 20: 'PHEV_ELECTRIC_STANDARD', 21: 'PHEV_ELECTRIC_INDIVIDUAL', 22: 'PHEV_BATTERYCONTROL',
    23: 'PHEV_SPORT_PLUS', 28: 'BOOST'
});
const NO_MODE = new Set([0, 61, 62, 63]);

/** A drive_mode cell as the report counts it: a wire number as its name, an unknown text as it is (40 characters at most); null for none. */
function modeCode(x) {
    if (typeof x !== 'string' && !isNum(x)) return null;
    const s = String(x).trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
        const n = Number(s);
        if (NO_MODE.has(n)) return null;
        return MODE_CODES[n] || s.slice(0, 40);
    }
    return s.slice(0, 40);
}

/* ---------------- runs ---------------- */

/**
 * The server's own search: the car's timer (shared/runs.js) on the rows. sample(t, v): a speed sample at mono t (km/h,
 * null for no value); its timers wait on a clock the samples move. reset() ends a stretch: the silence runs out (a
 * finish waiting is fixed, a run open aborted), the next sample starts a new timer. onRun(x): shared/runs.js's run
 * ({ k, t, m0, m1, n, hz, gap, q, ... }); onDrop(): one quicker than RUN.MIN_S (its 'sig run dropped' line).
 */
class RowRuns {
    constructor(onRun, onDrop) {
        this.onRun = onRun;
        this.onDrop = typeof onDrop === 'function' ? onDrop : () => {};
        this.timer = null;            // the one timer shared/runs.js keeps: { fn, at }
        this.now = 0;
        this.r = null;
    }

    _make() {
        const self = this;
        const log = { info(m) { if (/^sig run dropped /.test(String(m))) self.onDrop(); }, warn() {}, error() {}, debug() {} };
        const r = new CarRuns({
            log, mono: () => self.now, now: () => 0,
            setTimeout: (fn, ms) => { const h = { fn, at: self.now + (isNum(ms) ? Math.max(1, ms) : 1) }; self.timer = h; return h; },
            clearTimeout: (h) => { if (self.timer === h) self.timer = null; }
        });
        r.onRun((x) => self.onRun(x));
        return r;
    }

    /** The clock to t: the timer due by then fires (and the one it sets, ...). */
    _until(t) {
        for (let i = 0; i < 64 && this.timer && this.timer.at <= t; i++) {
            const h = this.timer;
            this.timer = null;
            if (h.at > this.now) this.now = h.at;
            h.fn();
        }
    }

    sample(t, v) {
        if (!this.r) this.r = this._make();
        this._until(t);
        this.now = t;
        this.r.sample({ speedVehicleCentreOfGravity: isNum(v) && v >= 0 ? v * 64 : RAW_NONE }, t);
    }

    reset() {
        if (this.r) { this._until(Infinity); this.r.stop(); }
        this.r = null;
        this.timer = null;
    }
}

/**
 * The order of runs of one kind for the bests and the records: an 'ok' one before a 'low' one, the car's own time
 * (source 'car') before the rows' search (its estimate, from an app 0.30 or older), then the faster. < 0: a first.
 */
function cmpRuns(a, b) {
    const rank = (x) => (x.quality === 'ok' ? 0 : 2) + (x.source === 'car' ? 0 : 1);
    return rank(a) - rank(b) || a.t_s - b.t_s;
}

/** At most TH.runsKeep runs: the 100 best 'ok' ones of each kind (cmpRuns) and the latest, in time order. */
function keepRuns(list) {
    if (list.length <= TH.runsKeep) return list;
    const keep = new Set();
    KINDS.forEach((k) => list.filter((r) => r.kind === k && r.quality === 'ok').sort(cmpRuns).slice(0, 100).forEach((r) => keep.add(r)));
    for (let i = list.length - 1; i >= 0 && keep.size < TH.runsKeep; i--) keep.add(list[i]);
    return list.filter((r) => keep.has(r));
}

/**
 * Drops the rows' runs the car has too: same kind, same boot, the finishes at most TH.dedupMs apart (the car's list
 * may come with the segment after the one whose rows found it). -> the rows' runs left.
 */
function dedup(rowRuns, carRuns) {
    return rowRuns.filter((r) => !carRuns.some((c) => c.kind === r.kind && c.boot === r.boot && Math.abs(c.m1 - r.m1) <= TH.dedupMs));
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
        this.rowRuns = new RowRuns((x) => this._rowRun(x), () => { if (!this.cur.timed) this.dropped++; });
        this.carRuns = [];           // the car's runs, with their conditions from the rows
        this.found = [];             // the rows' search's runs (segments without the car's list)
        this.pend = [];              // the car's runs waiting for the rows of their finish
        this.hist = [];              // the last rows' conditions { t, seq, off, timed, gear, amb, oil, mode, prog, glong } ...
        this.h0 = 0;                 // ... from this index on
        this.cur = { seq: null, off: null, timed: false, boot: '', bootN: 0 };   // the segment being read
        this.boot = null;
        this.bootN = 0;
        this.dropped = 0;
        this.runsBad = [];           // the seqs whose meta.runs was refused (rec_format's meta/runs warning)
        this.prevSeq = null;
        this.lastT = null;
        this.first = true;           // the next row starts a stretch
        this.prevSpeed = undefined;  // no fresh mask: the speed in the row before (a sample is a change)
        this.c = { gear: null, amb: null, oil: null, mode: null, prog: null, glong: null };
        this.kmh = null;
        this.t0 = null;
        this.coldMs = 0;
        this.wheels = { fl: new Wheel(), fr: new Wheel(), rl: new Wheel(), rr: new Wheel() };
        this.last = { odo: null, range: null, fuel: null, fuelPct: null };
        this.rows = 0;
        this.segs = 0;
        this.prevVal = {};           // no fresh mask: each column's value in the row before (a sample is a change)
        this.modeAt = null;          // the drive mode the row before holds (modeCode), or null
        this.modeMs = new Map();     // drive mode -> ms
    }

    /**
     * One parsed segment (trips.js parseSeg, or rec_format parseSegment: then without runsSent, as from an app 0.30),
     * its trip.json entry ({ seq, ... }) and its utc offset (or null).
     */
    segment(p, e, off) {
        const seq = e && isNum(e.seq) ? e.seq : null;
        const meta = p.meta || {};
        const boot = typeof meta.boot === 'string' ? meta.boot : '';
        const bad = Array.isArray(p.warnings) && p.warnings.some((w) => w && w.code === 'meta' && w.col === 'runs');
        if (this.boot !== null && boot !== this.boot) {
            this.gap();
            this._forget();
            this.bootN++;
        } else if (this.prevSeq === null || seq !== this.prevSeq + 1) this.gap();
        this.boot = boot;
        this.prevSeq = seq;
        this.segs++;
        if (bad && this.runsBad.length < 1000) this.runsBad.push(seq);
        // the car's own list (a bad one: what is left of it, and the rows' search too)
        this.cur = { seq, off: isNum(off) ? off : null, timed: p.runsSent === true && !bad, boot, bootN: this.bootN };
        (Array.isArray(meta.runs) ? meta.runs : []).forEach((r) => this.pend.push({ r, seq, off: this.cur.off, boot, bootN: this.bootN }));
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
            // the drive modes: the step since the row before is that row's mode's (lastT is null after a hole or a boot)
            if (this.modeAt !== null && this.lastT !== null && t > this.lastT && t - this.lastT <= TH.modeGapMs) this._modeAdd(this.modeAt, t - this.lastT);
            if (this.lastT !== null && (t <= this.lastT || t - this.lastT > TH.gapMs)) {
                const back = t < this.lastT;
                this.gap();
                if (back) this._forget();             // time back: the rows kept are of another clock
            }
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
            // the conditions: the held values, kept for the runs
            const gear = num(ix.gear); this.c.gear = gear;
            const amb = num(ix.amb); if (amb !== null) this.c.amb = amb;
            const oil = num(ix.oil); this.c.oil = oil;
            this.c.mode = txt(ix.mode);
            this.modeAt = modeCode(this.c.mode);
            this.c.prog = txt(ix.prog);
            this.c.glong = num(ix.glong);
            this.hist.push({ t, seq, off: this.cur.off, timed: this.cur.timed, gear, amb: this.c.amb, oil, mode: this.c.mode, prog: this.c.prog, glong: this.c.glong });
            [['odo', ix.odo], ['range', ix.range], ['fuel', ix.fuel], ['fuelPct', ix.fuelPct]].forEach((x) => { const v = num(x[1]); if (v !== null) this.last[x[0]] = v; });
            const v = num(ix.speed);
            this.kmh = v;
            // the speed's sample at this row (an empty cell with its bit set: the car's "no value"); a stretch's first
            // row gives its held value
            if (ix.speed >= 0) {
                let s;
                if (masked) { if (F.freshHas(fresh, ix.speed - LEAD)) s = v; } else {
                    const was = this.prevSpeed;
                    this.prevSpeed = v;
                    if (was === undefined ? v !== null : was !== v) s = v;
                }
                if (s === undefined && this.first && v !== null) s = v;
                if (s !== undefined) this.rowRuns.sample(t, s);
            }
            this.first = false;
            this._settle(t);
            this._trim(t);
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

    /** A missing segment, a recorder pause, time going back, another boot: the rows' search starts again. */
    gap() {
        this.rowRuns.reset();
        this.lastT = null;
        this.first = true;
        this.prevSpeed = undefined;
        this.prevVal = {};
    }

    /** ms more in drive mode m (at most TH.modesKeep modes: an odd column's further codes are not counted). */
    _modeAdd(m, ms) {
        const was = this.modeMs.get(m);
        if (was === undefined && this.modeMs.size >= TH.modesKeep) return;
        this.modeMs.set(m, (was || 0) + ms);
    }

    /* ---- the rows kept for the runs' conditions ---- */

    /** Another clock (a boot, time going back): the car's runs waiting take what is kept, then the rows go. */
    _forget() {
        this._settle(Infinity);
        this.hist = [];
        this.h0 = 0;
    }

    _trim(t) {
        const h = this.hist;
        while (this.h0 < h.length && h[this.h0].t < t - TH.histMs) this.h0++;
        if (h.length - this.h0 > TH.histN) this.h0 = h.length - TH.histN;
        if (this.h0 > 4096) { this.hist = h.slice(this.h0); this.h0 = 0; }
    }

    /** The index of the first row kept at or after mono t (hist.length when none). */
    _idx(t) {
        const h = this.hist;
        let lo = this.h0, hi = h.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (h[mid].t < t) lo = mid + 1; else hi = mid; }
        return lo;
    }

    /** The first row kept at or after mono t and not after limit, or null. */
    _at(t, limit) {
        const i = this._idx(t);
        return i < this.hist.length && this.hist[i].t <= limit ? this.hist[i] : null;
    }

    /** The largest held g_long in the rows from m0 to m1, or null. */
    _gmax(m0, m1) {
        let g = null;
        for (let i = this._idx(m0); i < this.hist.length && this.hist[i].t <= m1; i++) {
            const x = this.hist[i].glong;
            if (isNum(x) && (g === null || x > g)) g = x;
        }
        return g === null ? null : r3(g);
    }

    /** A run as the report keeps it, its conditions from the rows: o { kind, t_s, m0, m1, hz, q, source, seq, off, boot, bootN, g0?, g1?, mode? }. */
    _run(o) {
        const h0 = this._at(o.m0, o.m1), h1 = this._at(o.m1, o.m1 + 1000);
        const off = h0 && isNum(h0.off) ? h0.off : o.off;
        const g0 = isNum(o.g0) ? o.g0 : h0 ? h0.gear : null, g1 = isNum(o.g1) ? o.g1 : h1 ? h1.gear : null;
        return {
            kind: o.kind, t_s: o.t_s, at: isNum(off) ? Math.round(o.m0 + off) : null, seq: h0 ? h0.seq : o.seq,
            gear_start: g0, gear_end: g1, ambient_c: h0 ? h0.amb : null, oil_c: h0 ? h0.oil : null,
            drive_mode: h0 && h0.mode !== null ? h0.mode : o.mode || null, program: h0 ? h0.prog : null,
            max_g_long: this._gmax(o.m0, o.m1), rate_hz: o.hz, quality: o.q, source: o.source,
            m0: o.m0, m1: o.m1, boot: o.boot, bootN: o.bootN, timed: h1 ? h1.timed : this.cur.timed
        };
    }

    /** The car's runs whose finish the rows have passed (by mono t; Infinity: all of them, with the rows there are). */
    _settle(t) {
        if (!this.pend.length) return;
        const left = [];
        this.pend.forEach((x) => {
            const r = x.r;
            if (r.m1 > t) { left.push(x); return; }
            this.carRuns.push(this._run({
                kind: r.k, t_s: r.t, m0: r.m0, m1: r.m1, hz: r.hz, q: r.q, source: 'car', seq: x.seq, off: x.off, boot: x.boot, bootN: x.bootN,
                g0: r.g0, g1: r.g1, mode: r.mode === 'other' ? null : r.mode
            }));
        });
        this.pend = left;
    }

    /** A run of the rows' search (shared/runs.js onRun): kept when its finish is in a segment without the car's list. */
    _rowRun(x) {
        if (KINDS.indexOf(x.k) < 0 || !isNum(x.m0) || !isNum(x.m1)) return;
        const run = this._run({
            kind: x.k, t_s: x.t, m0: x.m0, m1: x.m1, hz: x.hz, q: x.q, source: 'rows', seq: this.cur.seq, off: this.cur.off,
            boot: this.cur.boot, bootN: this.cur.bootN
        });
        if (!run.timed) this.found.push(run);
    }

    /** -> { runs, runs_n, dropped, runs_bad, tyres: { start, end, med, delta, temps_end }, cold_ms, modes: [{ mode, ms }], rows, segs, last } */
    finish() {
        this.rowRuns.reset();
        this._settle(Infinity);
        const seen = new Set();
        const car = this.carRuns.filter((r) => {             // the same run sent twice (it never is): once
            const k = [r.bootN, r.kind, r.m0, r.m1].join(':');
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
        const all = car.concat(dedup(this.found, car)).sort((a, b) => a.bootN - b.bootN || a.m0 - b.m0);
        const list = all.map((r) => {
            const o = Object.assign({}, r);
            ['m0', 'm1', 'boot', 'bootN', 'timed'].forEach((k) => { delete o[k]; });
            return o;
        });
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
            runs: keepRuns(list),
            runs_n: list.length,
            dropped: this.dropped,
            runs_bad: this.runsBad.slice(),
            tyres,
            cold_ms: Math.round(this.coldMs),
            modes: Array.from(this.modeMs).map((x) => ({ mode: x[0], ms: Math.round(x[1]) })).filter((x) => x.ms > 0)
                .sort((a, b) => b.ms - a.ms || (a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0)),
            rows: this.rows,
            segs: this.segs,
            last: {
                odo_km: this.last.odo, range_km: this.last.range, fuel_l: this.last.fuel, fuel_pct: this.last.fuelPct,
                tyres: by((x) => x.last)
            }
        };
    }
}

/** The best run of a kind in a list by cmpRuns (with okOnly: of the 'ok' ones); null when none. */
function bestRun(runs, kind, okOnly) {
    let best = null;
    (runs || []).forEach((r) => {
        if (!r || r.kind !== kind) return;
        if (okOnly && r.quality !== 'ok') return;
        if (!best || cmpRuns(r, best) < 0) best = r;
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

module.exports = { TH, WHEELS, PARTNER, KINDS, MODE_CODES, RowRuns, Wheel, TripCalc, median, relative, slowWheels, dropWheels, cmpRuns, bestRun, warnings, keepRuns, dedup, modeCode };
