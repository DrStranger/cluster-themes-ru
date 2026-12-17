'use strict';
/**
 * runs.js - the car's own run timer (0.31.0): 0-100 and 80-120 km/h on every drive, by itself, no button. One for the
 * process: apps/cat_clusters/main.js makes it in the engines' pass (its Vehicle2 field joins their one subscription,
 * shared/signal_hub.js), both engines get it as ctx.runs (the Drag theme, the card in the cluster's warnings box, the
 * HUD's run_card), the trip recorder gets every finished run for its meta (main.js: runs.onRun -> recorder.addRun).
 *
 *   const runs = new Runs({ hub, settings, dataDir, log });     // never throws (runs.broken); hub.watch at once
 *   runs.conditions = () => ({ mode, phev, prog, gear, amb, oil });   // main.js: the drive at a start (an engine's)
 *   runs.onStart((kind) => ...); runs.onRun((run) => ...);     // each returns its unsubscribe function
 *   runs.state(kind) 'READY' | 'GO' | 'DONE' | '';  runs.shown(kind) { t, running } | null;  runs.best(kind, bucket?)
 *   runs.card() { k, t, q, best, prev, bucket, mode } | null;  Runs.noteRu(card), Runs.hudText(card): its words
 *   runs.diag() (one Latin line);  runs.sample(raw, monoMs) (the checks);  runs.stop()
 *
 * What: '0-100' (from standing), '80-120' (rolling) and, with the units on us, '0-60mph' (from standing to 96.5606
 * km/h, the 0-100's rules; never in the meta). The rules shared with the server are rec_format.js RUN; the car's own
 * are below. Speed is Vehicle2 statusCarSpeed2.speedVehicleCentreOfGravity / 64 km/h (65535: no value), sent on change
 * (a car standing still may say nothing for minutes after one 0, and the wheel sensors read 0 up to 2-3 km/h).
 * - Armed: standing (at or under STILL_KMH) for STILL_MS, silence included, with no sample over STILL_KMH and nothing
 *   invalid between; samples over STILL_KMH but under START_KMH (a fine sensor's first creep) count as the launch
 *   itself: the standing time is taken up to the first of them, and they do not disarm.
 * - The start (both kinds): the pair a (the last sample under the threshold: START_KMH, or 80) and b (the first at or
 *   over it). Within PAIR_OK_MS of each other: the crossing interpolated in the pair; else (silence at a standstill or
 *   on a steady 80, the sensor's dead zone) extrapolated back along b -> c (the next sample), never before
 *   max(a, b - EXTRAP_MAX_MS) nor after b; no c within GAP_MS, or a slope not up: aborted 'gap'. From standing, a 0
 *   (STILL_KMH or under) with b at DEAD_KMH or more is extrapolated even within PAIR_OK_MS: sent periodically, that 0
 *   may be the dead zone at up to 2-3 km/h, and the pair would start the clock late (every 0-100 0.03-0.13 s quick);
 *   c is then the next sample over b, and the start may go back past a, to b - EXTRAP_MAX_MS. An extrapolation held
 *   at its bound while b is more than CLAMP_KMH over the threshold: the launch's first samples were lost, the start is
 *   not known: aborted 'gap' (held, such a run came out up to half a second quick). Fixed with the next sample once
 *   the samples it needs are final (their delivery whole: a later one came, or a silence), so a burst can still move
 *   b; 'start=pair|extrap' in the log line.
 * - The finish: interpolated between the samples either side of the target, fixed the same way with the sample after
 *   them (or after SETTLE_MS without one).
 * - Aborted: 'drop' (DROP_KMH under the run's top), 'time' (over MAX_MS from the start), 'gap' (GAP_MS between samples
 *   during the run; a sleep of the head unit is one), 'invalid' (no value). A sample back under the start threshold
 *   (and not 'drop') ends the run quietly: the next crossing is a new pair. 0-100 and 80-120 are timed apart: one
 *   launch gives both.
 * - Bursts: SOME/IP may hand over a few samples at once. A sample less than BURST_MS after the one before moves that
 *   one back: t_prev = max(t_prevprev + 1, t - P), and on back through the same delivery. P is the median of the last
 *   PERIOD_N deliveries' gap per sample (the gap to the delivery before over its count of samples: for a car that sends
 *   one at a time, the plain gap between samples), none before 5.
 * - A run: t = (finish - start) rounded to 10 ms; m0, m1 the start and finish (mono ms); n the samples from a to the
 *   finish; hz (n - 1) / (m1 - m0); gap the longest gap from b on; q 'ok' (OK_HZ or more, no gap over OK_GAP_MS) or
 *   'low'; the drive mode, program, gear, outside and oil at the start (conditions()), the gear at the finish. Quicker
 *   than MIN_S: a signal fault, dropped ('sig run dropped').
 * - Bests per kind and drive mode bucket (sport, comfort, eco; a plug-in hybrid's own modes and an unknown one:
 *   other), only 'ok' runs no slower than CARD_MAX_S. best: 'new' (beat the bucket's), 'first' (the bucket had none),
 *   'no'. data/runs.json { v: 2, best: { kind: { bucket: R } }, last: [R...] (LAST_N, newest first) }, written after
 *   every run (tmp, fsync, rename; a failed write leaves the old file and says so once). A torn file, an empty one or
 *   a list is no file. The old ones (0.30 and before, data/panel/runs.json and data/hud/runs.json { us, metric }: the
 *   tick's timer) are read once: the "best before" {{runBest}} shows while there is none of our own; never compared,
 *   never green, never removed (a step back to 0.30 finds them).
 * - The card: CARD_MS after a run no slower than CARD_MAX_S (the units' kinds: 0-60mph on us, else 0-100 and 80-120);
 *   a new one replaces it. Its words: noteRu (the cluster's warnings box) and hudText (the HUD).
 * Why by mono: each sample is stamped with process.hrtime as its handler starts; the wall clock is set by GPS and the
 * owner mid-drive (Date.now() only gives a run its 'at', when trusted: rec_format CLOCK_FLOOR_MS). Why one for the
 * process: the two engines used to time each its own from their 50 ms tick (Cat Clusters 0.30 and before), two answers
 * a tick apart; the demo drive's data never comes through the hub, so a run is always the car's own.
 * Log lines start with 'sig run': each run (_finish), an abort past half the way, a run dropped as too quick. Every
 * handler and timer body sits in a try: an uncaught throw ends the app, and on the car that wipes data/. Plain Node 8
 * (the car's 8.16.2), core modules only.
 */
const fs = require('fs');
const path = require('path');
const F = require('./rec_format');

const RUN = F.RUN;
const V2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const BURST_MS = 10;              // a sample this soon after the one before came in the same delivery
const PERIOD_N = 32;              // deliveries the period is the median of
const PERIOD_MIN = 5;             // ... and none before this many
const PAIR_OK_MS = 250;           // a start pair this close: interpolated; else extrapolated
const EXTRAP_MAX_MS = 500;        // an extrapolated start at most this long before b
const DEAD_KMH = 2;               // from standing, a b this fast right after a 0: that 0 may be the wheel sensors' dead zone
const CLAMP_KMH = 3;              // an extrapolated start held at its bound with b this far over the threshold: lost samples
const SETTLE_MS = 300;            // a finish without the next sample: fixed after this long
const CARD_MS = 6000;
const CARD_MAX_S = Object.freeze({ '0-100': 12, '80-120': 10, '0-60mph': 12 });   // slower: not an attempt (no card, no best)
const US_KMH = 96.5606;           // 60 mph
const LAST_N = 20;
const KEEP = 48;                  // samples kept for the bursts
const PTS_MAX = 4096;             // samples kept of one run
const RAW_NONE = 65535;
const TARGET = Object.freeze({ '0-100': RUN.TO['0-100'], '80-120': RUN.TO['80-120'], '0-60mph': US_KMH });
const MIN_S = Object.freeze({ '0-100': RUN.MIN_S['0-100'], '80-120': RUN.MIN_S['80-120'], '0-60mph': RUN.MIN_S['0-100'] });
const HEAD = Object.freeze({ '0-100': 'РАЗГОН 0-100', '80-120': 'РАЗГОН 80-120', '0-60mph': 'РАЗГОН 0-60 MPH' });
const HUD_KIND = Object.freeze({ '0-100': '0-100', '80-120': '80-120', '0-60mph': '0-60' });
const MODE_WORD = Object.freeze({ sport: 'SPORT', comfort: 'COMFORT', eco: 'ECO PRO' });
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const isInt = (v, lo, hi) => typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;
function hrMono() { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; }
function median(list) {
    if (!list.length) return null;
    const s = list.slice().sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
/** The time where the line through samples p and q reaches v. */
function cross(p, q, v) { return q.v === p.v ? q.t : p.t + (v - p.v) / (q.v - p.v) * (q.t - p.t); }

class Runs {
    /**
     * o: hub (shared/signal_hub.js), settings (the kit's store: units), dataDir (data/: runs.json there, the old ones in
     * panel/ and hud/), log. Checks only: mono() ms, now() ms, fs, setTimeout, clearTimeout.
     */
    constructor(o) {
        this.broken = false;
        this.stopped = false;
        this.conditions = null;
        this.startFns = [];
        this.runFns = [];
        this.errs = Object.create(null);
        this.log = QUIET;
        try { this._init(o && typeof o === 'object' ? o : {}); } catch (e) {
            this.broken = true;
            this._say('error', 'runs: the run timer failed to start: ' + (e && e.stack || e));
        }
    }

    _init(o) {
        this.log = o.log && typeof o.log === 'object' ? o.log : QUIET;
        this.settings = o.settings && typeof o.settings.get === 'function' ? o.settings : null;
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.fs = o.fs || fs;
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.dataDir = typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : null;
        this.file = this.dataDir ? path.join(this.dataDir, 'runs.json') : null;
        this.n = 0;                       // samples so far, and those without a value
        this.nBad = 0;
        this.buf = [];                    // the last samples { a: arrival, t: stamp (mono ms), v: km/h | null }
        this.del = { end: null, prevEnd: null, n: 0 };   // the delivery now: its last arrival, the one before's, its count
        this.periods = [];
        this.period = null;               // P (null: not yet)
        this.stillAt = null;              // the first standing sample since the last move (or nothing valid)
        this.moveAt = null;               // the first creep (over STILL_KMH, under START_KMH) after it
        this.below = null;                // the last valid sample under START_KMH
        this.active = [];                 // the runs going on: at most one from standing, one rolling
        this.lastT = {};                  // kind -> the last finished t
        this.ended = {};                  // kind -> 'done' | 'off' (how its last run ended)
        this.cardNow = null;
        this.done = 0;
        this.aborts = 0;
        this.saveErr = null;
        this.timer = null;
        this.store = this._load();
        this.legacy = this._legacy();
        const hub = o.hub;
        if (hub && typeof hub.watch === 'function') {
            const handlers = { statusCarSpeed2: (v) => { const t = this._monoNow(); try { this._sample(v, t); } catch (e) { this._err('sample', e); } } };
            try {
                const p = hub.watch(V2, '1', handlers, this.log);
                if (p && typeof p.catch === 'function') p.catch((e) => this._err('watch', e));
            } catch (e) { this._err('watch', e); }
        }
    }

    /* ---------------- the outside ---------------- */

    onStart(fn) { return this._sub(this.startFns, fn); }
    onRun(fn) { return this._sub(this.runFns, fn); }

    /** A sample as the handler would take it, stamped monoMs (the checks). Never throws. */
    sample(raw, monoMs) {
        try { this._sample(raw, monoMs); } catch (e) { this._err('sample', e); }
    }

    /** READY (standing, armed), GO (timing), DONE (its last run finished) or ''. kind: '0-100' (default), '80-120', '0-60mph'. */
    state(kind) {
        try {
            const k = TARGET[kind] ? kind : '0-100';
            if (this._runOf(k)) return 'GO';
            if (k !== '80-120' && this._ready()) return 'READY';
            return this.ended[k] === 'done' ? 'DONE' : '';
        } catch (e) { return ''; }
    }

    /** The time to show, s: the running clock of a run of that kind ({ t, running: true }), else its last run's, else null. */
    shown(kind) {
        try {
            const run = this._runOf(kind);
            if (run) {
                return { t: Math.max(0, (this._monoNow() - this._t0(run)) / 1000), running: true };
            }
            return isNum(this.lastT[kind]) ? { t: this.lastT[kind], running: false } : null;
        } catch (e) { return null; }
    }

    /**
     * The best of a kind in a bucket (R as runs.json keeps it), or with no bucket the quickest of every bucket, else the
     * old timer's best ({ k, t, legacy: true }: 0-100 and 0-60mph), else null.
     */
    best(kind, bucket) {
        try {
            const b = this.store.best[kind] || {};
            if (bucket) return b[bucket] || null;
            let top = null;
            RUN.MODES.forEach((m) => { const x = b[m]; if (x && (!top || x.t < top.t)) top = x; });
            if (top) return top;
            const old = kind === '0-100' ? this.legacy.metric : kind === '0-60mph' ? this.legacy.us : null;
            return isNum(old) ? { k: kind, t: old, legacy: true } : null;
        } catch (e) { return null; }
    }

    /** The card showing now (CARD_MS after its run), or null. */
    card() {
        const c = this.cardNow;
        if (!c) return null;
        const t = this._monoNow();
        return t >= c.from && t < c.until ? c.view : null;
    }

    /** One Latin line for «Подробности для разработчика» (at most 160 characters). */
    diag() {
        try {
            const p = [this.n + ' samples' + (this.nBad ? ' (' + this.nBad + ' no value)' : '')];
            if (isNum(this.period)) p.push('every ' + Math.round(this.period) + ' ms');
            const st = this.state('0-100');
            if (st) p.push(st);
            ['0-100', '80-120', '0-60mph'].forEach((k) => { if (isNum(this.lastT[k])) p.push('last ' + k + ' ' + this.lastT[k].toFixed(2)); });
            const b = this.best(this._us() ? '0-60mph' : '0-100');
            if (b) p.push('best ' + b.t.toFixed(2) + (b.legacy ? ' (old)' : ''));
            p.push(this.done + ' done, ' + this.aborts + ' aborted');
            if (this.saveErr) p.push('runs.json not saved');
            if (this.broken) p.push('broken');
            return p.join(', ').slice(0, 160);
        } catch (e) { return 'unknown'; }
    }

    stop() {
        this.stopped = true;
        if (this.timer) { try { this.clearTimeout(this.timer); } catch (e) { /* gone */ } this.timer = null; }
    }

    /** The card's words in the cluster's warnings box (bmw_alerts.js own): { kind: 'run', red, tone, head, title, sub }. */
    static noteRu(c) {
        if (!c || !HEAD[c.k] || !isNum(c.t)) return null;
        const sec = (t) => (t < 10 ? t.toFixed(2) : t.toFixed(1)).replace('.', ',') + ' с';
        const w = MODE_WORD[c.bucket];
        let sub;
        if (c.q !== 'ok') sub = 'Неточно: скорость приходит редко';
        else if (c.best === 'new') sub = (w ? 'Рекорд в ' + w : 'Рекорд') + (isNum(c.prev) ? ' · было ' + sec(c.prev) : '');
        else if (c.best === 'first') sub = w ? 'Первый замер в ' + w : 'Первый замер';
        else sub = (w ? 'Лучший в ' + w : 'Лучший') + (isNum(c.prev) ? ': ' + sec(c.prev) : '');
        return { kind: 'run', red: false, tone: c.q === 'ok' && c.best === 'new' ? 'record' : 'run', head: HEAD[c.k], title: sec(c.t), sub };
    }

    /** The card's line on the HUD ("0-100 4.93 · NEW BEST"), '' for none. */
    static hudText(c) {
        if (!c || !HUD_KIND[c.k] || !isNum(c.t)) return '';
        const f = (t) => (t < 10 ? t.toFixed(2) : t.toFixed(1));
        const tail = c.q !== 'ok' ? 'LOW RATE' : c.best === 'new' ? 'NEW BEST' : c.best === 'first' ? 'FIRST' : 'BEST ' + (isNum(c.prev) ? f(c.prev) : '-.--');
        return HUD_KIND[c.k] + ' ' + f(c.t) + ' · ' + tail;
    }

    /* ---------------- the samples ---------------- */

    _sample(raw, t) {
        if (this.stopped || this.broken || !isNum(t)) return;
        const x = raw && typeof raw === 'object' ? raw.speedVehicleCentreOfGravity : undefined;
        const v = isNum(x) && x >= 0 && x !== RAW_NONE ? x / 64 : null;
        const prev = this.buf.length ? this.buf[this.buf.length - 1] : null;
        const at = prev && t < prev.a ? prev.a : t;          // never back (the stamps keep their order)
        const s = { a: at, t: at, v, fin: false };
        this.n++;
        if (v === null) this.nBad++;
        const burst = !!prev && at - prev.a < BURST_MS;
        this._delivery(at, burst);
        if (!burst) this._final();                           // the delivery before is whole: its stamps are final
        this.buf.push(s);
        if (this.buf.length > KEEP) this.buf.shift();
        if (burst) this._restamp();
        const runs = this.active.slice();
        for (let i = 0; i < runs.length; i++) if (this.active.indexOf(runs[i]) >= 0) this._step(runs[i], s);
        this._detect(s, prev);
        this._arm();
    }

    /** The delivery this sample came in: a new one gives the one before its gap per sample (the period's median). */
    _delivery(at, burst) {
        const d = this.del;
        if (burst) { d.n++; d.end = at; return; }
        if (d.end !== null && d.prevEnd !== null && d.n > 0 && d.end - d.prevEnd <= 1000) {
            this.periods.push((d.end - d.prevEnd) / d.n);
            if (this.periods.length > PERIOD_N) this.periods.shift();
            this.period = this.periods.length >= PERIOD_MIN ? median(this.periods) : null;
        }
        d.prevEnd = d.end; d.end = at; d.n = 1;
    }

    /** Every sample kept is final (no burst can move it any more): a new delivery came, or a silence. */
    _final() {
        for (let i = this.buf.length - 1; i >= 0 && !this.buf[i].fin; i--) this.buf[i].fin = true;
    }

    /** The newest came in a burst: the ones before it in the same delivery move back, P apart, never before the one ahead + 1. */
    _restamp() {
        const P = this.period, b = this.buf;
        if (!isNum(P) || P <= 0) return;
        for (let k = b.length - 2; k >= 0 && b.length - 1 - k <= 16; k--) {
            const lower = k > 0 ? b[k - 1].t + 1 : -Infinity;
            const nt = Math.max(lower, b[k + 1].t - P);
            if (nt < b[k].t) b[k].t = nt;
            if (k === 0 || b[k].a - b[k - 1].a >= BURST_MS) break;     // the delivery's first
        }
    }

    /**
     * One run and the new sample s: what its earlier samples settled first (a start, a finish), then s: an abort (what
     * was crossed before it is kept), back under the start, or on, with a finish crossed.
     */
    _step(run, s) {
        this._settle(run, false);
        if (this.active.indexOf(run) < 0) return;
        const why = s.v === null ? 'invalid' : s.a - run.last.a > RUN.GAP_MS ? 'gap' : s.t - this._t0(run) > RUN.MAX_MS ? 'time'
            : s.v < run.max - RUN.DROP_KMH ? 'drop' : s.v < run.from ? 'below' : null;
        if (why) {
            this._settle(run, true);
            if (this.active.indexOf(run) < 0) return;
            return why === 'below' ? this._end(run) : this._abort(run, why, s);   // back under the start: the next crossing starts one
        }
        if (run.pts.length < PTS_MAX) run.pts.push(s); else run.over++;
        const was = run.last;
        run.last = s;
        if (s.v > run.max) run.max = s.v;
        run.targets.forEach((x) => { if (!x.done && !x.pend && s.v >= x.at && was.v < x.at) x.pend = { p: was, q: s }; });
    }

    /** The run's start, or b's stamp while it is not fixed yet. */
    _t0(run) { return isNum(run.start) ? run.start : run.b.t; }

    /**
     * The start (once a, b and, to extrapolate, c are final) and the finishes crossed (once the sample after them is),
     * in target order. force: with the stamps as they are (an abort, a silence). A start that cannot be had (no c, a
     * slope not up) aborts the run 'gap'.
     */
    _settle(run, force) {
        if (run.start === null) {
            const a = run.a, b = run.b;
            if (!force && !b.fin) return;
            // from standing, a 0 right before a b already at DEAD_KMH: the wheel sensors read 0 up to 2-3 km/h, so with
            // the speed sent periodically that 0 may be no standstill (the pair would start the clock late)
            const dead = run.kind === 'stand' && a.v <= RUN.STILL_KMH && b.v >= DEAD_KMH;
            if (b.t - a.t <= PAIR_OK_MS && !dead) { run.start = cross(a, b, run.from); run.how = 'pair'; }
            else {
                // c: the next sample; after the dead zone the next one over b (a periodic speed may say a value twice)
                let c = null;
                for (let i = 2; i < run.pts.length && !c; i++) if (!dead || run.pts[i].v > b.v) c = run.pts[i];
                if (!c || (!force && !c.fin)) { if (force) this._abort(run, 'gap', run.last); return; }
                const slope = c.t > b.t ? (c.v - b.v) / (c.t - b.t) : 0;
                if (!(slope > 0)) return this._abort(run, 'gap', c);
                const lo = dead ? b.t - EXTRAP_MAX_MS : Math.max(a.t, b.t - EXTRAP_MAX_MS);
                const want = b.t - (b.v - run.from) / slope;
                // held at its bound with b well past the threshold: the launch's first samples were lost (a silence of
                // the run itself), so where it started is not known
                if (want < lo && b.v - run.from > CLAMP_KMH) return this._abort(run, 'gap', b);
                run.start = Math.min(b.t, Math.max(lo, want));
                run.how = 'extrap';
            }
        }
        run.targets.forEach((x) => {
            if (!x.pend || x.done || this.active.indexOf(run) < 0 || (!force && !x.pend.q.fin)) return;
            const p = x.pend;
            x.pend = null;
            this._finish(run, x, cross(p.p, p.q, x.at), p);
        });
        if (this.active.indexOf(run) >= 0 && run.targets.every((x) => x.done)) this._end(run);
    }

    /** A new run from standing or rolling, on the sample s. */
    _detect(s, prev) {
        if (s.v === null) { this.stillAt = null; this.moveAt = null; this.below = null; return; }
        const v = s.v;
        if (v <= RUN.STILL_KMH) {
            if (this.stillAt === null || this.moveAt !== null) { this.stillAt = s.t; this.moveAt = null; }
        } else if (v < RUN.START_KMH) {
            if (this.stillAt !== null && this.moveAt === null) this.moveAt = s.t;
        } else {
            if (this.stillAt !== null && this.below && !this._kindOn('stand')) {
                const moved = this.moveAt !== null ? this.moveAt : s.t;
                if (moved - this.stillAt >= RUN.STILL_MS) this._begin('stand', this.below, s);
            }
            this.stillAt = null; this.moveAt = null;
        }
        if (v < RUN.START_KMH) this.below = s;
        const from = RUN.FROM['80-120'];
        if (prev && prev.v !== null && prev.v < from && v >= from && !this._kindOn('roll')) this._begin('roll', prev, s);
    }

    _begin(kind, a, b) {
        const stand = kind === 'stand', main = stand ? '0-100' : '80-120';
        const run = {
            kind, main, from: stand ? RUN.START_KMH : RUN.FROM['80-120'], half: (RUN.FROM[main] + RUN.TO[main]) / 2,
            a, b, start: null, how: null, max: b.v, last: b, pts: [a, b], over: 0, cond: this._cond(), targets: [],
        };
        if (stand && this._us()) run.targets.push({ k: '0-60mph', at: US_KMH, done: false, pend: null });
        run.targets.push({ k: main, at: TARGET[main], done: false, pend: null });
        run.targets.forEach((x) => { this.ended[x.k] = null; if (b.v >= x.at) x.pend = { p: a, q: b }; });
        this.active.push(run);
        run.targets.forEach((x) => this._emit(this.startFns, x.k));
    }

    _abort(run, why, s) {
        const i = this.active.indexOf(run);
        if (i < 0) return;
        this.active.splice(i, 1);
        this.aborts++;
        run.targets.forEach((x) => { if (!x.done) { this.ended[x.k] = 'off'; x.done = true; } });
        // past half the way only (a city's stop-and-go never writes one)
        if (run.max > run.half) {
            const t0 = this._t0(run), t = s && isNum(s.t) ? s.t : this._monoNow();
            const v = s && isNum(s.v) ? s.v : run.last && isNum(run.last.v) ? run.last.v : run.max;
            this._say('info', 'sig run aborted ' + run.main + ' ' + why + ' after ' + Math.max(0, Math.round(t - t0)) + ' ms at ' + v.toFixed(1) + ' km/h');
        }
    }

    /** A run over without a word (all its finishes in, or back under the start). */
    _end(run) {
        const i = this.active.indexOf(run);
        if (i >= 0) this.active.splice(i, 1);
        run.targets.forEach((x) => { if (!x.done) { this.ended[x.k] = 'off'; x.done = true; } });
    }

    /** A finish: the run's result (or dropped as too quick), its best, runs.json, the card, the log line, onRun. */
    _finish(run, x, finish, pair) {
        x.done = true;
        const k = x.k, ms = finish - run.start;
        if (!(ms > 0) || ms > RUN.MAX_MS) { this.ended[k] = 'off'; return; }
        const t = Math.round(ms / 10) / 100;
        if (t < MIN_S[k]) {
            this.ended[k] = 'off';
            this._say('info', 'sig run dropped ' + k + ' ' + t.toFixed(2) + ' s: faster than ' + MIN_S[k].toFixed(1) + ' s');
            return;
        }
        let qi = -1;
        for (let i = run.pts.length - 1; i >= 0; i--) if (run.pts[i] === pair.q) { qi = i; break; }
        const pts = qi >= 0 ? run.pts.slice(0, qi + 1) : run.pts.slice();
        const n = pts.length + (qi >= 0 ? 0 : run.over);
        const m0 = Math.round(run.start), m1 = Math.round(finish);
        const hz = m1 > m0 ? Math.round((n - 1) / ((m1 - m0) / 1000) * 10) / 10 : 0;
        const gaps = [];
        for (let i = run.how === 'pair' ? 1 : 2; i < pts.length; i++) gaps.push(pts[i].t - pts[i - 1].t);
        const gap = Math.round(Math.max.apply(null, gaps.concat([0])));
        const q = hz >= RUN.OK_HZ && gap <= RUN.OK_GAP_MS ? 'ok' : 'low';
        const end = this._cond(), bucket = run.cond.bucket;
        const cur = (this.store.best[k] || {})[bucket] || null;
        const prev = cur ? cur.t : null;
        const fit = q === 'ok' && t <= CARD_MAX_S[k];
        const best = !fit ? 'no' : !cur ? 'first' : t < cur.t ? 'new' : 'no';
        const wall = this._wall();
        const r = { k, t, at: wall >= F.CLOCK_FLOOR_MS ? Math.round(wall) : null, mode: bucket, prog: run.cond.prog, g0: run.cond.gear, g1: end.gear,
            amb: run.cond.amb, oil: run.cond.oil, q, n, hz };
        if (best === 'new' || best === 'first') (this.store.best[k] = this.store.best[k] || {})[bucket] = r;
        this.store.last.unshift(r);
        if (this.store.last.length > LAST_N) this.store.last.length = LAST_N;
        this.lastT[k] = t;
        this.ended[k] = 'done';
        this.done++;
        this._save();
        const card = t <= CARD_MAX_S[k] && (this._us() ? k === '0-60mph' : k !== '0-60mph');
        if (card) {
            const now = this._monoNow();
            this.cardNow = { from: now, until: now + CARD_MS, view: Object.freeze({ k, t, q, best, prev, bucket, mode: run.cond.mode }) };
        }
        const rel = (p) => (isNum(p.v) ? p.v.toFixed(1) : '-') + '@' + Math.round(p.t - run.start);
        const g = (v) => (v === null || v === undefined ? '?' : String(v));
        const sorted = gaps.slice().sort((a, b) => a - b);
        this._say('info', 'sig run ' + k + ' ' + t.toFixed(2) + ' s q=' + q + ' n=' + n + ' ' + hz.toFixed(1) + ' Hz gaps p50/max=' +
            Math.round(sorted.length ? median(sorted) : 0) + '/' + gap + ' ms start=' + run.how + ' ' + rel(run.a) + '..' + rel(run.b) +
            ' end ' + rel(pair.p) + '..' + rel(pair.q) + ' mode=' + bucket + ' gear ' + g(run.cond.gear) + '->' + g(end.gear) + ' best=' + best);
        if (RUN.KINDS.indexOf(k) >= 0) {
            const out = { k, t, m0, m1, n, hz, gap, q, mode: bucket, g0: run.cond.gear, g1: end.gear, prog: r.prog, amb: r.amb, oil: r.oil,
                at: r.at, best, prev, bucket, card };
            this._emit(this.runFns, out);
        }
    }

    /* ---------------- time without samples ---------------- */

    /** The timer for a finish waiting for the next sample (SETTLE_MS) or a silence that aborts (GAP_MS). */
    _arm() {
        if (this.stopped || !this.active.length) return;
        const due = this._due(), now = this._monoNow();
        if (due === null || !isNum(now)) return;
        if (this.timer) {
            if (this.timerDue <= due) return;               // it wakes first and arms again
            try { this.clearTimeout(this.timer); } catch (e) { /* gone */ }
            this.timer = null;
        }
        try {
            this.timerDue = due;
            this.timer = this.setTimeout(() => {
                this.timer = null;
                try { this._wake(); } catch (e) { this._err('timer', e); }
            }, Math.max(1, Math.ceil(due - now)));
            if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
        } catch (e) { this.timer = null; this._err('timer', e); }
    }

    _due() {
        const last = this.buf[this.buf.length - 1];
        if (!last || !this.active.length) return null;
        const pend = this.active.some((r) => r.targets.some((x) => x.pend));
        return last.a + (pend ? SETTLE_MS : RUN.GAP_MS + 1);
    }

    _wake() {
        if (this.stopped) return;
        const now = this._monoNow(), last = this.buf[this.buf.length - 1];
        if (!last || !isNum(now)) return;
        if (now - last.a >= BURST_MS) this._final();
        this.active.slice().forEach((run) => {
            if (this.active.indexOf(run) < 0) return;
            // a silence: every stamp is as it stays (a start waiting for its c waits up to GAP_MS)
            if (now - last.a >= SETTLE_MS) this._settle(run, run.start !== null);
            if (this.active.indexOf(run) >= 0 && now - run.last.a > RUN.GAP_MS) { this._settle(run, true); this._abort(run, 'gap', { t: now }); }
        });
        this._arm();
    }

    /* ---------------- helpers ---------------- */

    _runOf(kind) { return this.active.find((r) => r.targets.some((x) => x.k === kind && !x.done)) || null; }
    _kindOn(kind) { return this.active.some((r) => r.kind === kind); }
    _ready() {
        return this.stillAt !== null && this.moveAt === null && !this._kindOn('stand') && this._monoNow() - this.stillAt >= RUN.STILL_MS;
    }
    _us() { try { return !!this.settings && this.settings.get('units') === 'us'; } catch (e) { return false; } }
    _monoNow() { try { const t = this.mono(); return isNum(t) ? t : NaN; } catch (e) { return NaN; } }
    _wall() { try { const t = this.now(); return isNum(t) ? t : 0; } catch (e) { return 0; } }

    /** The drive now (main.js conditions(): an engine's), as kept: mode, its bucket, program, gear, outside, oil. */
    _cond() {
        let c = null;
        try { c = typeof this.conditions === 'function' ? this.conditions() : null; } catch (e) { c = null; }
        if (!c || typeof c !== 'object') c = {};
        const mode = typeof c.mode === 'string' ? c.mode : null;
        const bucket = c.phev ? 'other' : MODE_WORD[mode] ? mode : 'other';
        return {
            mode, bucket,
            prog: typeof c.prog === 'string' && /^[A-Z0-9]{1,4}$/.test(c.prog) ? c.prog : null,
            gear: isInt(c.gear, -1, 10) ? c.gear : null,
            amb: isNum(c.amb) ? Math.round(c.amb * 10) / 10 : null,
            oil: isNum(c.oil) ? Math.round(c.oil) : null,
        };
    }

    _sub(list, fn) {
        if (typeof fn !== 'function') return () => {};
        list.push(fn);
        return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
    }

    _emit(list, arg) {
        list.slice().forEach((fn) => { try { fn(arg); } catch (e) { this._err('listener', e); } });
    }

    /** data/runs.json: { best, last }; a torn, empty or listed one is none. */
    _load() {
        const none = { best: {}, last: [] };
        if (!this.file) return none;
        let o;
        try { o = JSON.parse(this.fs.readFileSync(this.file, 'utf8')); } catch (e) {
            if (!e || e.code !== 'ENOENT') this._say('warn', 'runs: runs.json not readable (' + (e && e.message || e) + '): kept as none');
            return none;
        }
        if (!o || typeof o !== 'object' || Array.isArray(o) || o.v !== 2) { this._say('warn', 'runs: runs.json is not a version 2 object: kept as none'); return none; }
        const best = {};
        Object.keys(TARGET).forEach((k) => {
            const b = o.best && typeof o.best === 'object' && Object.prototype.hasOwnProperty.call(o.best, k) ? o.best[k] : null;
            if (!b || typeof b !== 'object' || Array.isArray(b)) return;
            RUN.MODES.forEach((m) => {
                const x = Object.prototype.hasOwnProperty.call(b, m) ? b[m] : null;
                if (x && typeof x === 'object' && isNum(x.t) && x.t > 0) (best[k] = best[k] || {})[m] = x;
            });
        });
        const last = Array.isArray(o.last) ? o.last.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && isNum(x.t)).slice(0, LAST_N) : [];
        return { best, last };
    }

    /** The old timer's bests (data/panel/runs.json, data/hud/runs.json: { us, metric } s), the quicker of the two. */
    _legacy() {
        const out = { us: null, metric: null };
        if (!this.dataDir) return out;
        ['panel', 'hud'].forEach((d) => {
            try {
                const o = JSON.parse(this.fs.readFileSync(path.join(this.dataDir, d, 'runs.json'), 'utf8'));
                ['us', 'metric'].forEach((u) => {
                    const v = o && typeof o === 'object' ? o[u] : null;
                    if (isNum(v) && v > 0 && (out[u] === null || v < out[u])) out[u] = v;
                });
            } catch (e) { /* none */ }
        });
        return out;
    }

    /** runs.json through runs.json.tmp, fsync, rename: a write that fails leaves the old file (one warning per new error). */
    _save() {
        if (!this.file) return;
        const f = this.fs, tmp = this.file + '.tmp';
        let fd = null;
        try {
            const text = JSON.stringify({ v: 2, best: this.store.best, last: this.store.last });
            fd = f.openSync(tmp, 'w');
            f.writeSync(fd, text);
            f.fsyncSync(fd);
            f.closeSync(fd);
            fd = null;
            f.renameSync(tmp, this.file);
            this.saveErr = null;
        } catch (e) {
            if (fd !== null) { try { f.closeSync(fd); } catch (x) { /* gone */ } }
            try { f.unlinkSync(tmp); } catch (x) { /* none */ }
            const m = String(e && e.message || e);
            if (m !== this.saveErr) { this.saveErr = m; this._say('warn', 'runs: runs.json not saved: ' + m); }
        }
    }

    _say(level, msg) {
        try { const l = this.log || QUIET; (typeof l[level] === 'function' ? l[level] : l.info).call(l, msg); } catch (e) { /* a log never stops a run */ }
    }

    _err(kind, e) {
        const n = this.errs[kind] = (this.errs[kind] || 0) + 1;
        if (n <= 3) this._say('error', 'runs: ' + kind + ': ' + (e && e.stack || e));
    }
}

Runs.CARD_MS = CARD_MS;
Runs.CARD_MAX_S = CARD_MAX_S;
Runs.US_KMH = US_KMH;

module.exports = Runs;
