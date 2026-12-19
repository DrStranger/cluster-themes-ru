'use strict';
/**
 * replay.js - recorded trips through the car's own camera matcher, on the owner's server (server/CAMS.md «Replay»):
 * the engine behind main.js. Segments in, aggregates out; nothing written, nothing logged, never a coordinate, an id,
 * a time or a camera in what it returns.
 *
 *   const E = new Replay({ store, Matcher, Position, RecSignals, countries, variants: ['base', 'c1'] });
 *   E.trip()             a trip begins (what the last one left is finished first)
 *   E.segment(parsed)    one segment of it (rec_format.parseSegment's result, ok), in seq order
 *   E.bad()              a segment that could not be read
 *   E.result()           the aggregates (the last trip finished first): main.js puts them in its JSON
 *
 * As the car does it (Cat Clusters 0.33+, shared/cams.js with shared/position.js):
 *  - the fixes: the car's own shared/position.js, fed with the rows' fresh values instead of the bus's (Positioning's
 *    lat / lon / heading_deg -> 'nav'; GPSData's gnss_lat / gnss_lon with the quality of gps_fix / gps_dr -> 'gnss';
 *    Vehicle2's speed_kmh for its headings), so the rule of which fix is taken and with which heading is that file's;
 *  - the matcher: one per variant ('base': as the car of today; 'c1': the route gate, setRoute(r) before each fix with
 *    the recorded route of route.js, its age grown by mono_ms since the sample), m.speed() on every speed sample,
 *    m.fix() on every chosen fix, m.tick() every 200 ms while m.busy() (cams.js's timer: started when busy after a fix
 *    or a speed, stopped when not), the store's modes from the pack's header, every kind on, the lead 'auto';
 *  - a boot (meta.boot, or mono_ms going back) and a trip start a new car: a new position service and new matchers.
 * The truth (real trips carry no labels): a point or section-start row is passed where two fixes at most 10 s and
 * 300 m apart cross it (its along on their course turns from + to -) within 20 m sideways, the heading within 45 deg
 * of its direction (either way when both ways, any when unknown); zones, mobile spots, toll tickets' sections and rows
 * of a country not warned of are no row to pass. A capture is true when its row is passed within 120 s after the
 * acquire, else false; late: true with a lead (its along / the speed, at the acquire) under 5 s; a miss: a pass with no
 * capture of its row in the 120 s before. ended: how a capture ended (a section's start reached counts as passed).
 * Also: the nav heading against the course between nav fixes 15 m and more apart at 10 km/h and more; spans of 5 s
 * and more at 20 km/h and more without a 2d / 3d GPS fix (tunnels): their seconds, the nav and gnss fixes there, the
 * longest gap of nav fixes, nav's map_status there; the turn samples; with 'c1' and the matcher's rtInfo(), the
 * distance from its turn point T to the half-turn point of the track, per turn that ended 'done'.
 * Node 20 or later (the receiver's image: Node 24); core modules only.
 */
const F = require('../../shared/rec_format');
const RT = require('./route');

const TICK_MS = 200;                // shared/cams.js TICK_MS: the matcher's tick while busy
const TRUE_MS = 120000;             // a capture is true when its row is passed this soon after the acquire
const LATE_S = 5;
const PASS_X = 20;                  // a pass: within this sideways ...
const PASS_BRG = 45;                // ... the heading within this of the row's direction ...
const PASS_GAP_MS = 10000;          // ... between two fixes at most this far apart in time ...
const PASS_GAP_M = 300;             // ... and in metres
const PASS_AGAIN_MS = 60000;        // one row passed once in this long
const ROUTE_FRESH_MS = 3000;        // the matcher's: a route this old is none
const HDG_M = 15, HDG_KMH = 10, HDG_ANCHOR_MS = 10000;
const TUN_KMH = 20, TUN_MS = 5000, QUAL_MS = 3000;
const KM_GAP_MS = 1000, HOURS_GAP_MS = 5000;
const HIST_MS = 90000;              // fixes kept for the half-turn point
const KEYS_MAX = 64;                // distinct keys of one table at most (the rest under 'other')
const ENDED = ['passed', 'lost', 'parallel', 'lost-nofix', 'route-drop', 'switch'];
const R_EARTH = 6371008.8;
const RAD = Math.PI / 180;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const r1n = (x) => (x === null ? null : r1(x));
function angDiff(a, b) { const d = Math.abs((((a - b) % 360) + 360) % 360); return d > 180 ? 360 - d : d; }
function wrap(d) { let x = ((d % 360) + 360) % 360; if (x > 180) x -= 360; return x; }
function metres(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * RAD * Math.cos((lat1 + lat2) / 2 * RAD), y = (lat2 - lat1) * RAD;
    return Math.sqrt(x * x + y * y) * R_EARTH;
}
function bearing(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * Math.cos((lat1 + lat2) / 2 * RAD), y = lat2 - lat1;
    const d = Math.atan2(x, y) / RAD;
    return d < 0 ? d + 360 : d;
}
function meanDeg(list) {
    let s = 0, c = 0;
    list.forEach((h) => { s += Math.sin(h * RAD); c += Math.cos(h * RAD); });
    const d = Math.atan2(s, c) / RAD;
    return d < 0 ? d + 360 : d;
}
/** The nearest-rank percentile of a sorted array, or null. */
function pct(sorted, q) {
    if (!sorted.length) return null;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}
/** A key of a table: the counted ones as they come, KEYS_MAX at most, the rest 'other'. */
function bump(tab, key, n) {
    const k = Object.prototype.hasOwnProperty.call(tab, key) || Object.keys(tab).length < KEYS_MAX ? key : 'other';
    tab[k] = (tab[k] || 0) + (n === undefined ? 1 : n);
}
const kindKey = (s) => String(s || '').toLowerCase().replace(/[^a-z_]/g, '').slice(0, 24);
const srcKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 12);
/** map_status as a key: a text cell's letters, no figure group that could be a place. */
const mapKey = (s) => { const k = String(s || '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 24); return k && !/\d{3}/.test(k) ? k : 'other'; };

/** The car's per-country tables for a pack (shared/cams.js _modes with the header's modes, no live index). */
function modesOf(store, countries) {
    const mode = [], mob = [], lht = [];
    const s = store;
    if (s && s.meta) {
        const hd = (cc) => (s.meta.cc && Object.prototype.hasOwnProperty.call(s.meta.cc, cc) ? s.meta.cc[cc] : null);
        const itBz = s.hasLic('it_bz');
        const itZone = itBz && !!hd('IT') && hd('IT').mode === 'zone';
        s.meta.ccs.forEach((cc, i) => {
            const m = hd(cc) || { mode: 'off', mobile: false };
            mode[i] = cc === 'IT' && itZone ? 'off' : m.mode;
            mob[i] = !!m.mobile && !(cc === 'IT' && itBz);
            const r = countries && typeof countries.byCc === 'function' ? countries.byCc(cc) : null;
            lht[i] = !!(r && r.lht);
        });
    }
    return { mode, mob, lht };
}

function newVariant() {
    return { captures: 0, true: 0, false: 0, late: 0, miss: 0, leads: [], ended: ENDED.reduce((o, k) => { o[k] = 0; return o; }, {}), route_drop_true: 0, by_turn: {} };
}

class Replay {
    constructor(o) {
        this.store = o.store;
        this.Matcher = o.Matcher;
        this.Position = o.Position;
        this.RS = o.RecSignals;
        this.names = Array.isArray(o.variants) && o.variants.length ? o.variants.slice() : ['base'];
        this.keepEvents = !!o.keepEvents;
        this.onFixHook = typeof o.onFix === 'function' ? o.onFix : null;
        const md = modesOf(this.store, o.countries);
        this.modeArr = md.mode; this.mobArr = md.mob; this.lhtArr = md.lht;
        this.passable = this._passable();
        this.A = {
            trips: 0, segments: 0, bad: 0, hoursMs: 0, km: 0, fixes: { nav: 0, gnss: 0 }, hdg: [],
            tun: { spans: 0, ms: 0, nav: 0, gnss: 0, gapMax: 0, map: {} },
            turns: { samples: 0, by: {}, exact: 0, steps: {}, states: {}, tErr: {} },
        };
        this.V = {};
        this.names.forEach((n) => { this.V[n] = newVariant(); });
        this.events = {};               // keepEvents: per variant [[e, row, t]] (the checks only; never in the result)
        this.names.forEach((n) => { this.events[n] = []; });
        this.B = null;
        this.tripOpen = false;
        this.fault = null;              // the first error inside a fix or an event (position.js would swallow it): thrown
    }

    /* ---------------- the outside ---------------- */

    trip() {
        this._endBoot();
        this.tripOpen = true;
        this.tripCounted = false;
    }

    bad() { this.A.bad++; }

    segment(p) {
        if (!p || !p.ok || !Array.isArray(p.rows)) { this.A.bad++; return; }
        this.A.segments++;
        if (this.tripOpen && !this.tripCounted) { this.A.trips++; this.tripCounted = true; }
        const boot = p.meta && typeof p.meta.boot === 'string' ? p.meta.boot : '';
        if (this.B && this.B.boot !== boot) this._endBoot();
        const cols = p.cols;
        const jOf = (k) => cols.indexOf(k);
        const J = { spd: jOf('speed_kmh'), lat: jOf('lat'), lon: jOf('lon'), hdg: jOf('heading_deg'), map: jOf('map_status'), glat: jOf('gnss_lat'),
            glon: jOf('gnss_lon'), fix: jOf('gps_fix'), dr: jOf('gps_dr') };
        const ix = RT.index(cols);
        const lead = F.LEAD_COLS.length;
        const bit = (j) => (j >= lead ? j - lead : -1);
        const has = (fr, j) => j >= lead && F.freshHas(fr, bit(j));
        const num = (row, j) => (j >= 0 ? F.cellNumber(row[j]) : null);
        for (const row of p.rows) {
            const t = Number(row[1]);
            if (!isNum(t)) continue;
            if (!this.B) this.B = this._boot(boot);
            let B = this.B;
            if (B.lastT !== null && t < B.lastT - 1000) { this._endBoot(); B = this.B = this._boot(boot); }
            if (B.lastT !== null && t >= B.lastT) {
                const dt = t - B.lastT;
                if (dt <= HOURS_GAP_MS) this.A.hoursMs += dt;
                if (dt <= KM_GAP_MS && B.kmh !== null) this.A.km += B.kmh * dt / 3600000;
            }
            B.lastT = t;
            this._ticks(B, t);
            B.now = t;
            const fr = row[2];
            if (has(fr, J.spd)) {
                const kmh = num(row, J.spd);
                B.kmh = kmh;
                B.h.spd({ speed_kmh: kmh });
                B.vs.forEach((v) => { v.m.speed(kmh, t); this._after(v, t); });
            }
            if (ix.turn >= lead && has(fr, ix.turn)) {
                const r = RT.turnOf(ix, row);
                if (r !== undefined) this._turnSample(r);
                B.route = r || null;
                B.routeT = t;
            }
            if (has(fr, J.fix) || has(fr, J.dr)) {
                const q = { gps_fix: num(row, J.fix), gps_dr: num(row, J.dr) };
                B.qual = { fix: q.gps_fix, dr: q.gps_dr, t };
                B.gpsSeen = true;
                B.h.ext(q);
            }
            this._tunnel(B, t);
            if (has(fr, J.glat) || has(fr, J.glon)) {
                const g = { gnss_lat: num(row, J.glat), gnss_lon: num(row, J.glon) };
                if (B.tun && isNum(g.gnss_lat) && isNum(g.gnss_lon)) B.tun.gnss++;
                B.h.gps(g);
            }
            if (has(fr, J.lat) || has(fr, J.lon)) {
                const s = { lat: num(row, J.lat), lon: num(row, J.lon), heading_deg: num(row, J.hdg), map_status: J.map >= 0 && row[J.map] !== '' ? row[J.map] : null };
                this._navSample(B, t, s);
                B.h.loc(s);
            }
            if (this.fault) throw this.fault;
        }
    }

    result() {
        this._endBoot();
        const A = this.A;
        const hd = A.hdg.slice().sort((a, b) => a - b);
        const T = A.tun;
        const sec = T.ms / 1000;
        const out = {
            trips: A.trips, segments: A.segments, bad_segments: A.bad, hours: r1(A.hoursMs / 3600000), km: r1(A.km),
            fixes: { nav: A.fixes.nav, gnss: A.fixes.gnss },
            heading: { pairs: hd.length, p50: r1n(pct(hd, 0.5)), p90: r1n(pct(hd, 0.9)), p99: r1n(pct(hd, 0.99)) },
            tunnels: { spans: T.spans, seconds: r1(sec), nav_hz: sec > 0 ? r2(T.nav / sec) : 0, nav_gap_max_s: r1(T.gapMax / 1000), gnss_hz: sec > 0 ? r2(T.gnss / sec) : 0,
                map_status: Object.assign({}, T.map) },
            variants: {},
            turns: { samples: A.turns.samples, by: Object.assign({}, A.turns.by), exact: A.turns.exact, steps: {}, states: Object.assign({}, A.turns.states), t_err: {} },
        };
        Object.keys(A.turns.steps).forEach((s) => { out.turns.steps[s] = Object.assign({}, A.turns.steps[s]); });
        Object.keys(A.turns.tErr).forEach((k) => {
            const a = A.turns.tErr[k].slice().sort((x, y) => x - y);
            out.turns.t_err[k] = { n: a.length, p10: r1n(pct(a, 0.1)), p50: r1n(pct(a, 0.5)), p90: r1n(pct(a, 0.9)) };
        });
        this.names.forEach((n) => {
            const V = this.V[n];
            const leads = V.leads.slice().sort((a, b) => a - b);
            out.variants[n] = { captures: V.captures, true: V.true, false: V.false, late: V.late, miss: V.miss, lead_p10_s: r1n(pct(leads, 0.1)),
                ended: Object.assign({}, V.ended), route_drop_true: V.route_drop_true, by_turn: {} };
            Object.keys(V.by_turn).forEach((k) => { out.variants[n].by_turn[k] = Object.assign({}, V.by_turn[k]); });
        });
        return out;
    }

    /* ---------------- a boot: the position service and the matchers ---------------- */

    _boot(boot) {
        const B = { boot, lastT: null, now: 0, kmh: null, route: null, routeT: null, qual: null, gpsSeen: false, tun: null, hAnchor: null,
            lastFix: null, hist: [], passAt: new Map(), lw: null, h: null, vs: [] };
        const RS = this.RS;
        const fakeRS = { IF: RS.IF, NEW: RS.NEW, newState: () => ({}), shape: () => '?', decode: (iface, field, v) => v || {} };
        class LW {
            constructor(o) { this.joined = {}; B.lw = o; }
            start() {}
            stop() {}
            joinNow() {}
        }
        const pos = new this.Position({ RecSignals: fakeRS, LazyWatch: LW, mono: () => B.now, setTimeout: () => null, clearTimeout: () => {} });
        pos.want(true);
        if (pos.broken || !B.lw) throw new Error('position service: not as expected');
        const w = (name) => (B.lw.list || []).find((x) => x.name === name) || { handlers: {} };
        const P = w('Positioning').handlers, G = w('GPSData').handlers, S = ((B.lw.joins || [])[0] || { handlers: {} }).handlers;
        if (typeof P.currentLocation !== 'function' || typeof G.GPSPositionCAN !== 'function' || typeof G.GPSPositionExtendedCAN !== 'function' ||
            typeof S.statusCarSpeed2 !== 'function') throw new Error('position service: its handlers not as expected');
        B.h = { loc: P.currentLocation, gps: G.GPSPositionCAN, ext: G.GPSPositionExtendedCAN, spd: S.statusCarSpeed2 };
        pos.onFix((f) => { try { this._fix(B, f); } catch (e) { if (!this.fault) this.fault = e; } });
        B.pos = pos;
        const self = this;
        B.vs = this.names.map((name) => {
            const m = new this.Matcher({
                store: this.store, kinds: { fixed: true, red: true, avg: true, mobile: true }, warn: 'auto',
                mode: (c) => this.modeArr[c] || 'off', mobileOk: (c) => !!this.mobArr[c], lht: (c) => !!this.lhtArr[c],
            });
            const v = { name, m, next: null, caps: new Map(), open: [], rtPrev: null, V: this.V[name], log: this.events[name] };
            const ev0 = m._ev;
            if (typeof ev0 === 'function') {
                m._ev = function (e, who, x, dr) {
                    const r = ev0.call(this, e, who, x, dr);
                    try { self._event(B, v, e, who); } catch (err) { if (!self.fault) self.fault = err; }
                    return r;
                };
            }
            return v;
        });
        return B;
    }

    _endBoot() {
        const B = this.B;
        if (!B) return;
        this.B = null;
        if (B.tun) this._tunEnd(B, B.lastT);
        B.vs.forEach((v) => this._resolve(v, Infinity));
        try { B.pos.stop(); } catch (e) { /* gone */ }
    }

    /* ---------------- the matcher's clock, fixes, events ---------------- */

    /** shared/cams.js _after: the tick runs 200 ms on while the matcher is busy, and stops when it is not. */
    _after(v, t) {
        if (v.m.busy(t)) { if (v.next === null) v.next = t + TICK_MS; } else v.next = null;
    }

    _ticks(B, t) {
        B.vs.forEach((v) => {
            while (v.next !== null && v.next <= t) {
                const tt = v.next;
                v.next = null;
                B.now = tt;
                v.m.tick(tt);
                this._after(v, tt);
            }
        });
    }

    _fix(B, f) {
        if (f.src === 'nav' || f.src === 'gnss') this.A.fixes[f.src]++;
        if (this.onFixHook) this.onFixHook(f);
        this._passes(B, f);
        if (isNum(f.hdg)) {
            B.hist.push(f);
            while (B.hist.length && f.t - B.hist[0].t > HIST_MS) B.hist.shift();
        }
        B.vs.forEach((v) => {
            if (v.name === 'c1' && typeof v.m.setRoute === 'function') v.m.setRoute(this._routeAt(B, f.t));
            v.m.fix(f);
            this._after(v, f.t);
            if (v.name === 'c1') this._rtInfo(B, v);
            this._resolve(v, f.t);
        });
        B.lastFix = f;
    }

    /** The recorded route at t (its age grown since the sample), or null. */
    _routeAt(B, t) {
        const r = B.route;
        if (!r || !isNum(r.age) || B.routeT === null) return null;
        return Object.assign({}, r, { age: r.age + Math.max(0, t - B.routeT), next: r.next ? Object.assign({}, r.next) : null });
    }

    _turnKey(B, t) {
        const r = this._routeAt(B, t);
        if (!r || r.age >= ROUTE_FRESH_MS) return 'none|';
        return kindKey(r.kind) + '|' + srcKey(r.src);
    }

    _bt(V, key) {
        const k = Object.prototype.hasOwnProperty.call(V.by_turn, key) || Object.keys(V.by_turn).length < KEYS_MAX ? key : 'other|';
        return V.by_turn[k] || (V.by_turn[k] = { captures: 0, false: 0, late: 0, route_drop: 0, route_drop_true: 0 });
    }

    /** The matcher's events: a capture begins ('acquire', its lock) and ends (the events of that lock). */
    _event(B, v, e, who) {
        const t = v.m.lastT;
        if (e === 'acquire' && who && typeof who.row === 'number') {
            const kmh = v.m.kmh(t);
            const cap = { row: who.row, t, along: who.along, kmh, key: this._turnKey(B, t), ended: null, truth: false };
            v.caps.set(who, cap);
            v.open.push(cap);
            v.V.captures++;
            this._bt(v.V, cap.key).captures++;
            if (this.keepEvents) v.log.push(['acquire', who.row, t]);
            return;
        }
        const cap = who ? v.caps.get(who) : null;
        if (!cap) return;
        const end = e === 'sec-in' ? 'passed' : e;
        if (ENDED.indexOf(end) < 0) return;
        v.caps.delete(who);
        cap.ended = end;
        v.V.ended[end]++;
        if (end === 'route-drop') this._bt(v.V, cap.key).route_drop++;
        if (this.keepEvents) v.log.push([end, cap.row, t]);
    }

    /** Captures older than 120 s (all with now Infinity) are judged: true, late, false. */
    _resolve(v, now) {
        if (!v.open.length) return;
        const keep = [];
        v.open.forEach((cap) => {
            if (now !== Infinity && now - cap.t <= TRUE_MS) { keep.push(cap); return; }
            const bt = this._bt(v.V, cap.key);
            if (cap.truth) {
                v.V.true++;
                const mps = isNum(cap.kmh) && cap.kmh > 0 ? cap.kmh / 3.6 : null;
                const lead = mps ? cap.along / mps : null;
                if (lead !== null) v.V.leads.push(lead);
                if (lead !== null && lead < LATE_S) { v.V.late++; bt.late++; }
                if (cap.ended === 'route-drop') { v.V.route_drop_true++; bt.route_drop_true++; }
            } else {
                v.V.false++;
                bt.false++;
            }
        });
        v.open = keep;
    }

    /* ---------------- the truth: rows passed ---------------- */

    /** Which rows can be passed: points and section starts of a country warned of, never a toll ticket's section. */
    _passable() {
        const s = this.store;
        const ok = new Uint8Array(s ? s.n : 0);
        for (let i = 0; s && i < s.n; i++) {
            const t0 = s.t[i];
            if (t0 !== 0 && t0 !== 1 && t0 !== 2) continue;
            if (this.modeArr[s.c[i]] !== 'warn') continue;
            if (t0 === 2) { const si = s.secOf(i); if (si >= 0 && (s.sec.flags[si] & 1) && s.sec.corr[si] >= 0) continue; }
            ok[i] = 1;
        }
        return ok;
    }

    _passes(B, f) {
        const a = B.lastFix, s = this.store;
        if (!a || !s || !s.n || f.t <= a.t || f.t - a.t > PASS_GAP_MS) return;
        const d = metres(a.lat, a.lon, f.lat, f.lon);
        if (d < 0.5 || d > PASS_GAP_M) return;
        const course = bearing(a.lat, a.lon, f.lat, f.lon);
        const hdg = isNum(f.hdg) ? f.hdg : course;
        const ux = Math.sin(course * RAD), uy = Math.cos(course * RAD);
        const kx = Math.cos(a.lat * RAD) * RAD * R_EARTH / 1e5, ky = RAD * R_EARTH / 1e5;     // metres per 1e-5 degree
        const pad = (d + PASS_X + 5) / ky;
        const la = a.lat * 1e5, lo = a.lon * 1e5;
        const i0 = s.lower(Math.min(la, f.lat * 1e5) - pad), i1 = s.upper(Math.max(la, f.lat * 1e5) + pad);
        const dLon = (d + PASS_X + 5) / Math.max(1e-6, kx);
        for (let i = i0; i < i1; i++) {
            if (!this.passable[i]) continue;
            const dlo = s.lon[i] - lo;
            if (dlo > dLon || dlo < -dLon) continue;
            const x = dlo * kx, y = (s.lat[i] - la) * ky;
            const along = x * ux + y * uy, cross = x * uy - y * ux;
            if (!(along > 0 && along - d <= 0) || Math.abs(cross) > PASS_X) continue;
            const b = s.brg[i];
            if (b >= 0) {
                let off = angDiff(b, hdg);
                if (s.bi[i]) off = Math.min(off, angDiff(b + 180, hdg));
                if (off > PASS_BRG) continue;
            }
            const tp = a.t + (f.t - a.t) * (along / d);
            const last = B.passAt.get(i);
            if (last !== undefined && tp - last < PASS_AGAIN_MS) continue;
            B.passAt.set(i, tp);
            this._passed(B, i, tp);
        }
        if (B.passAt.size > 4096) B.passAt.forEach((t, i) => { if (f.t - t > PASS_AGAIN_MS) B.passAt.delete(i); });
    }

    _passed(B, row, tp) {
        B.vs.forEach((v) => {
            let had = false;
            v.open.forEach((cap) => { if (cap.row === row && cap.t <= tp && tp - cap.t <= TRUE_MS) { cap.truth = true; had = true; } });
            if (!had) v.V.miss++;
        });
    }

    /* ---------------- heading, tunnels, turns ---------------- */

    _navSample(B, t, s) {
        const okPos = isNum(s.lat) && isNum(s.lon);
        if (B.tun) {
            B.tun.map[s.map_status === null ? 'none' : mapKey(s.map_status)] = (B.tun.map[s.map_status === null ? 'none' : mapKey(s.map_status)] || 0) + 1;
            if (okPos) { B.tun.gap = Math.max(B.tun.gap, t - B.tun.lastNav); B.tun.lastNav = t; B.tun.nav++; }
        }
        if (!okPos) return;
        const h = isNum(s.heading_deg) ? s.heading_deg : null;
        const a = B.hAnchor, x = { t, lat: s.lat, lon: s.lon, h };
        if (!a || t - a.t > HDG_ANCHOR_MS || t < a.t) { B.hAnchor = x; return; }
        if (metres(a.lat, a.lon, x.lat, x.lon) < HDG_M) return;
        if (B.kmh !== null && B.kmh >= HDG_KMH && a.h !== null && h !== null) this.A.hdg.push(angDiff(meanDeg([a.h, h]), bearing(a.lat, a.lon, x.lat, x.lon)));
        B.hAnchor = x;
    }

    _tunnel(B, t) {
        const q = B.qual;
        const gpsOk = !!q && t - q.t <= QUAL_MS && (q.fix === 2 || q.fix === 3);
        const inT = B.gpsSeen && !gpsOk && B.kmh !== null && B.kmh >= TUN_KMH;
        if (inT && !B.tun) B.tun = { t0: t, nav: 0, gnss: 0, lastNav: t, gap: 0, map: {} };
        else if (!inT && B.tun) this._tunEnd(B, t);
    }

    _tunEnd(B, t) {
        const x = B.tun;
        B.tun = null;
        if (!x || t === null || t - x.t0 < TUN_MS) return;
        const T = this.A.tun;
        T.spans++;
        T.ms += t - x.t0;
        T.nav += x.nav;
        T.gnss += x.gnss;
        T.gapMax = Math.max(T.gapMax, x.gap, t - x.lastNav);
        Object.keys(x.map).forEach((k) => bump(T.map, k, x.map[k]));
    }

    _turnSample(r) {
        const T = this.A.turns;
        T.samples++;
        if (r === null) { bump(T.by, 'none|'); return; }
        const src = srcKey(r.src);
        bump(T.by, kindKey(r.kind) + '|' + src);
        if (r.exact) T.exact++;
        if (isNum(r.step)) bump(T.steps[src] || (T.steps[src] = {}), String(r1(r.step)));
        bump(T.states, r.state || 'none');
    }

    /** c1: a turn the matcher calls 'done' -> the distance from its T to the track's half-turn point. */
    _rtInfo(B, v) {
        if (typeof v.m.rtInfo !== 'function') return;
        let info = null;
        try { info = v.m.rtInfo(); } catch (e) { info = null; }
        const st = info && typeof info.state === 'string' ? info.state : null;
        const T = info && Array.isArray(info.T) && isNum(info.T[0]) && isNum(info.T[1]) ? info.T : null;
        const was = v.rtPrev;
        v.rtPrev = { st, T };
        if (st !== 'done' || !T) return;
        if (was && was.st === 'done' && was.T && was.T[0] === T[0] && was.T[1] === T[1]) return;
        const e = halfTurnErr(B.hist, T);
        if (e === null) return;
        const key = srcKey(info.src) + '|' + (info.exact ? 'exact' : 'parsed');
        const tab = this.A.turns.tErr;
        const k = Object.prototype.hasOwnProperty.call(tab, key) || Object.keys(tab).length < KEYS_MAX ? key : 'other|parsed';
        (tab[k] || (tab[k] = [])).push(e);
    }
}

/**
 * The distance (m) from T [lat, lon] to where the track's heading had changed by half of the turn: the heading 40 to
 * 120 m (path) before the fix nearest T against the one from 20 m after it on; null for a turn under 20 deg or too few fixes.
 */
function halfTurnErr(hist, T) {
    if (!hist || hist.length < 3) return null;
    const s = [0];
    for (let i = 1; i < hist.length; i++) s.push(s[i - 1] + metres(hist[i - 1].lat, hist[i - 1].lon, hist[i].lat, hist[i].lon));
    let iT = 0, dT = Infinity;
    hist.forEach((f, i) => { const d = metres(f.lat, f.lon, T[0], T[1]); if (d < dT) { dT = d; iT = i; } });
    const sT = s[iT];
    const before = hist.filter((f, i) => s[i] >= sT - 120 && s[i] <= sT - 40).map((f) => f.hdg);
    const after = hist.filter((f, i) => s[i] >= sT + 20).map((f) => f.hdg);
    if (!before.length || !after.length) return null;
    const h0 = meanDeg(before), total = wrap(meanDeg(after) - h0);
    if (Math.abs(total) < 20) return null;
    const sign = total > 0 ? 1 : -1, half = Math.abs(total) / 2;
    let prev = null;
    for (let i = 0; i < hist.length; i++) {
        if (s[i] < sT - 120) continue;
        const turned = wrap(hist[i].hdg - h0) * sign;
        if (turned >= half) {
            if (!prev) return metres(hist[i].lat, hist[i].lon, T[0], T[1]);
            const f = turned > prev.turned ? Math.max(0, Math.min(1, (half - prev.turned) / (turned - prev.turned))) : 1;
            const lat = prev.f.lat + (hist[i].lat - prev.f.lat) * f, lon = prev.f.lon + (hist[i].lon - prev.f.lon) * f;
            return metres(lat, lon, T[0], T[1]);
        }
        prev = { f: hist[i], turned };
    }
    return null;
}

Replay.LIMITS = Object.freeze({ TICK_MS, TRUE_MS, LATE_S, PASS_X, PASS_BRG, PASS_GAP_MS, PASS_GAP_M, PASS_AGAIN_MS, ROUTE_FRESH_MS, HDG_M, HDG_KMH, TUN_KMH, TUN_MS, QUAL_MS });
Replay.modesOf = modesOf;
Replay.halfTurnErr = halfTurnErr;
Replay.ENDED = ENDED;
module.exports = Replay;
