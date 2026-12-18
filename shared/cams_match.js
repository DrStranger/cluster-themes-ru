'use strict';
/**
 * cams_match.js - the speed cameras' matcher (Cat Clusters 0.33.0): which camera of the base (shared/cams_store.js) is
 * ahead of the car on its own road, from the position service's chosen fixes and Vehicle2's speed. A plain object: no
 * timer, no file, no log; the time comes as an argument (monotonic ms).
 *
 *   const m = new Matcher({ store, mode(ccIdx) -> 'warn' | 'zone' | 'off', mobileOk(ccIdx) -> bool, lht(ccIdx) -> bool,
 *                           kinds: { fixed, red, avg, mobile }, warn: 'auto' | 300 | 500 | 1000 });
 *   m.speed(kmh | null, t)      Vehicle2 (sent on change): the odometer, dead reckoning's search, the plazas' slow-down
 *   m.fix(fix)                  a chosen fix { t, lat, lon, hdg (deg | null), hdgSrc ('nav' | 'course' | null) }
 *   m.tick(t)                   5 Hz while m.busy(t): dead reckoning between fixes
 *   m.busy(t) -> bool           a capture, a section, a zone, a mobile spot, or a 'passed' / 'done' phase still shown
 *   m.state(t) -> { cam, sec }  unquantized (whole metres): see shared/cams.js status()
 *   m.shown() -> k | null       the key of the camera in the cam slot now (cams.lastShown(); never shown or logged)
 *   m.events                    the last 64 { e, k, at, x } (the checks and the counts; never logged with k)
 *   m.counts                    { warned, kinds: { fixed, red, section, zone, mobile }, passed, lost, parallel, sections }
 *   m.setStore(store)           a new base: captures dropped (a ticket kept: it holds no row); m.setOptions({ kinds, warn })
 *
 * The geometry: flat around the fix (1e-5 degree of latitude = 1.11195 m), along (ahead +) and cross (right +) from the
 * heading. On a steady curve the cross offset is taken from the car's own arc, not its tangent: r = cross - k * along^2 / 2,
 * k (1/m, + to the right) from navigation's headings over the last 300 m of the odometer (W; under 150 m covered: 0),
 * taken only when 1/6000 <= |k| <= 1/150, each third of W turns the same way within half of k (steady: a junction's
 * turn, a roundabout's exit or a curve's end averaged over W is no curve) and of one sign over the last 3 s (else 0; a
 * course from two fixes never gives one: its noise reads as a curve); the arc only ahead of the car (behind it: cross);
 * a row whose bend k * along^2 / 2 is over 90 m is no candidate at that fix; the angle to a camera's direction is
 * against the heading predicted at it, h + k * along (radians to degrees).
 * Candidates (a fix with a heading at 10 km/h or more): not a row of a country off (mode), a zone country's non-zone
 * row, a kind switched off, a mobile row where the country forbids it (mobileOk), a muted key, the row captured. Points
 * and section starts within +-0.01 deg; zones and mobile spots (the store's zone list) as far as the widest of them
 * reaches (an 8 km stretch, a circle of 2 km) plus the lead. Points and section starts: 0 <= along <= L (lead: 'auto'
 * clamp(v * 15 s, 300, 1000) m, else the number), the direction known: |r| <= 30 m and the angle <= 45 deg (bi: either
 * way); unknown: r in [-8, +25] m ([-25, +8] in left-hand traffic), along down by 2 m at least from the first fix that
 * saw it in that window (2 fixes at least: any fix rate). The nearest by along is captured; a capture holds
 * while |r| <= 60, the angle <= 70, the heading within 90 deg of the one at capture and along <= L + 200 (else 'lost'
 * on 2 fixes), and r within 30 m once nearer than 150 m (else 'parallel' on 2 fixes); along <= -15 m is 'passed' (a
 * section's start: 'sec-in'); a candidate nearer by 50 m on two fixes 'switch'es. Muted: 120 s after 'lost' or
 * 'parallel', 30 s after 'passed'; a zone's approach lost mutes only its approach ('in' is still taken once the car is
 * inside); a turn of more than 120 deg lifts a mute. A kind switched off or a country no longer warned of (the
 * settings, a new index) ends what is shown of it at once (recheck: no count, no mute).
 * Between fixes (tick) along shrinks by the odometer (Vehicle2 integrated on the monotonic clock; a value of 3 km/h or
 * more not renewed for 2 s, or none, stops it); no fix for 2 s: a search once a second at the place dead reckoned from
 * the last fix (heading kept), up to 1 000 m; no fix for 120 s or 2 000 m: 'lost-nofix'.
 * Sections: 'sec-in', then the average over the odometer and the time; 'sec-done' within 60 m of the end once it is
 * behind; 'sec-noend' past 1.5 times its length; 'sec-left' when the distance to the end grows 200 m over its best for
 * 60 s. Serbia's unofficial toll sections (unofficial, with a corridor) are never captured: a ticket instead, from the
 * plaza where the car came in to the one where it went out (a plaza passed: nearer than 100 m, at 60 km/h or less at
 * least once while within 50 m of it, then beyond 150 m: slow traffic on the main road beside an interchange's plaza is
 * no passage); another plaza at least 1 km on closes it ('sec-done') and opens the
 * next ('sec-next'); 4 h, 600 km or 30 minutes with neither a fix nor the odometer: 'sec-noend'. Its average shows
 * after 2 km.
 * Zones (t 4): a stretch with a direction ('ahead' to its start, 'in' with what is left by the odometer since 'in'; out
 * past its length + 50 m; in its first 200 m off it sideways max(60, 0.15 s) or 70 deg from its direction on 2 fixes,
 * after that a sharp turn, more than 60 deg in the last 100 m, or more than 120 deg from its direction: its line is the
 * camera's tangent, a curving road leaves it), a circle without one (radius len / 2: 'ahead' to the edge where the
 * heading's line enters it, 'in' inside, out past R + 50). Mobile spots (t 3): on the car's own road only when the
 * heading is known (|r| <= 60, along within len / 2 each way, the direction within 45 deg when known; out on 2 fixes
 * past len / 2 + 50 behind, |r| > 90, 70 deg, or past the bend we trust), else the old circle.
 * status().cam.n: the capture's number (a new capture, a new target for the display).
 * Plain Node 8 (the car's 8.16.2): ES2017, nothing required.
 */

const C = Object.freeze({
    BAND_E5: 1000, M_E5: 1.11195, LEAD_S: 15, LEAD_MIN: 300, LEAD_MAX: 1000, ACQ_KMH: 10, X_ACQ: 30, X_UNK_L: -8, X_UNK_R: 25,
    BRG_ACQ: 45, UNK_STEP_M: 2, X_KEEP: 60, BRG_KEEP: 70, TURN_LOST: 90, NEAR_M: 150, X_NEAR: 30, MISS_N: 2, PASS_M: -15,
    SWITCH_M: 50, SWITCH_N: 2, MUTE_LOST_MS: 120000, MUTE_PASS_MS: 30000, MUTE_TURN: 120, PASSED_MS: 1500, TICK_MS: 200,
    DR_STALE_MS: 2000, DR_EVERY_MS: 1000, DR_SEARCH_M: 1000, DR_MAX_M: 2000, DR_MAX_MS: 120000, KEEP_LOST_M: 200,
    SEC_END_R: 60, SEC_MAX_F: 1.5, SEC_AWAY_MS: 60000, SEC_AWAY_M: 200, SEC_AVG_MIN_MS: 5000, SEC_AVG_MIN_M: 100, SEC_DONE_MS: 5000,
    ZONE_X_IN: 40, ZONE_X_OUT: 60, ZONE_BRG: 45, ZONE_BRG_OUT: 70, CIRCLE_OUT_M: 50, ZONE_CHECK_M: 200, ZONE_TURN_M: 100, ZONE_TURN: 60,
    ZONE_BRG_FAR: 120, ZONE_BAND_M: 100,
    CURV_W: 300, CURV_MIN_W: 150, CURV_MIN: 1 / 6000, CURV_MAX: 1 / 150, CURV_HOLD_MS: 3000, CURV_MAX_M: 90, CURV_STEADY: 0.5,
    PLAZA_R: 100, PLAZA_OUT: 150, PLAZA_SLOW_KMH: 60, PLAZA_SLOW_R: 50, TICKET_MIN_M: 1000, TICKET_AVG_M: 2000, TICKET_MAX_MS: 4 * 3600000,
    TICKET_MAX_M: 600000, TICKET_IDLE_MS: 1800000,
    MOB_X: 60, MOB_X_OUT: 90, MOB_OUT_M: 50, MOB_BRG: 45, MOB_BRG_OUT: 70,
    SPEED_STALE_MS: 2000, SPEED_HOLD_KMH: 3, EVENTS: 64, RING_MAX: 4096,
});
const RAD = Math.PI / 180;
const KIND = ['fixed', 'red', 'section', 'mobile', 'zone'];
const NULL_KINDS = { fixed: true, red: true, avg: true, mobile: true };

const isNum = (v) => typeof v === 'number' && isFinite(v);
/** |a - b| in degrees, 0..180. */
function angDiff(a, b) { const d = Math.abs((((a - b) % 360) + 360) % 360); return d > 180 ? 360 - d : d; }
/** a - b in degrees, -180..180. */
function wrap(d) { let x = ((d % 360) + 360) % 360; if (x > 180) x -= 360; return x; }

class Matcher {
    constructor(o) {
        const x = o && typeof o === 'object' ? o : {};
        this.store = x.store || null;
        this.mode = typeof x.mode === 'function' ? x.mode : () => 'warn';
        this.mobileOk = typeof x.mobileOk === 'function' ? x.mobileOk : () => true;
        this.lht = typeof x.lht === 'function' ? x.lht : () => false;
        this.kinds = Object.assign({}, NULL_KINDS, x.kinds || {});
        this.warnOpt = x.warn === undefined ? 'auto' : x.warn;
        this.v = null;            // Vehicle2: { kmh, t }
        this.odo = 0;             // metres up to v.t
        this.lastFix = null;      // { t, la, lo, h, odo }
        this.lastT = null;
        this.drAt = null;         // the last dead-reckoned search (mono ms)
        this.ring = [];           // navigation's headings: { odo, h }
        this.hRing = [];          // any heading of the last 150 m: { odo, h } (a stretch zone's sharp turn)
        this.capN = 0;            // captures so far (status().cam.n)
        this.kHist = [];          // { t, k } raw curvatures of the last 3 s
        this.kNow = 0;
        this.lock = null;
        this.pend = new Map();    // rows without a direction in the window: row -> { a0: the first along seen there, n: fixes }
        this.passed = null;       // the cam slot's 'passed' phase: { cam, until }
        this.sec = null;          // a section entered
        this.secDone = null;      // { out, until }
        this.ticket = null;
        this.near = new Map();    // plaza index -> { reached, slow }
        this.zone = null;
        this.mob = null;
        this.mute = new Map();    // k -> { until, h, soft (a zone's approach only) }
        this.events = [];
        this.counts = { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0 };
    }

    setStore(store) {
        this.store = store || null;
        this.lock = null; this.pend = new Map(); this.passed = null; this.sec = null; this.secDone = null; this.zone = null; this.mob = null;
        this.near = new Map();
    }

    setOptions(o) {
        if (!o || typeof o !== 'object') return;
        if (o.kinds) this.kinds = Object.assign({}, NULL_KINDS, o.kinds);
        if (o.warn !== undefined) this.warnOpt = o.warn;
        if (typeof o.mode === 'function') this.mode = o.mode;
        if (typeof o.mobileOk === 'function') this.mobileOk = o.mobileOk;
        if (typeof o.lht === 'function') this.lht = o.lht;
        this.recheck();
    }

    /** Whether a row of kind t0 and country c may be taken now (the country's mode, the kinds switched on). */
    _allowed(t0, c) {
        const mode = this.mode(c);
        if (mode === 'off') return false;
        if (mode === 'zone' && t0 !== 4) return false;
        if ((t0 === 0 || t0 === 4) && !this.kinds.fixed) return false;
        if (t0 === 1 && !this.kinds.red) return false;
        if (t0 === 2 && !this.kinds.avg) return false;
        if (t0 === 3 && (!this.kinds.mobile || !this.mobileOk(c))) return false;
        return true;
    }

    /**
     * A kind switched off or a country's mode changed (the settings, a new index: setOptions, cams.js _modes): what is
     * shown of it ends now, with no count and no mute (it may come back once allowed again).
     */
    recheck() {
        const s = this.store;
        if (!s || !s.n) return;
        const ok = (row) => row >= 0 && row < s.n && this._allowed(s.t[row], s.c[row]);
        if (this.lock && !ok(this.lock.row)) { this.lock = null; this.pend = new Map(); }
        if (this.passed && !ok(this.passed.cam.row)) this.passed = null;
        if (this.sec && !ok(this.sec.row)) this.sec = null;
        if (this.zone && !ok(this.zone.row)) this.zone = null;
        if (this.mob && !ok(this.mob.row)) this.mob = null;
        const T = this.ticket;
        if (T) {
            const ccs = s.meta && s.meta.ccs ? s.meta.ccs : [];
            const ci = T.cc ? ccs.indexOf(T.cc) : -1;
            if (!this.kinds.avg || ci < 0 || this.mode(ci) !== 'warn') { this.ticket = null; this.near = new Map(); }
        }
    }

    /* ---------------- inputs ---------------- */

    /** The odometer up to t: the last speed held, unless it is 3 km/h or more and older than 2 s (then up to that). */
    odoAt(t) {
        const v = this.v;
        if (!v || v.kmh === null || !(t > v.t)) return this.odo;
        let dt = t - v.t;
        if (v.kmh >= C.SPEED_HOLD_KMH && dt > C.SPEED_STALE_MS) dt = C.SPEED_STALE_MS;
        return this.odo + v.kmh / 3.6 * dt / 1000;
    }

    /** km/h now, or null (none, or 3 km/h and more not renewed for 2 s). */
    kmh(t) {
        const v = this.v;
        if (!v || v.kmh === null) return null;
        if (v.kmh >= C.SPEED_HOLD_KMH && t - v.t > C.SPEED_STALE_MS) return null;
        return v.kmh;
    }

    speed(kmh, t) {
        if (!isNum(t)) return;
        this.odo = this.odoAt(t);
        this.v = { kmh: isNum(kmh) && kmh >= 0 ? kmh : null, t };
        this.lastT = t;
        // a plaza being passed: slow enough at least once while within 50 m of it (M-9: not slow traffic beside it)
        if (this.near.size && isNum(kmh) && kmh <= C.PLAZA_SLOW_KMH) this.near.forEach((p) => { if (p.d <= C.PLAZA_SLOW_R) p.slow = true; });
        this._drSearch(t);
    }

    /** The lead L (m) now. */
    lead(t) {
        if (this.warnOpt !== 'auto') { const w = Number(this.warnOpt); if (isNum(w) && w > 0) return w; }
        const v = this.kmh(t);
        const s = v === null ? 0 : v / 3.6 * C.LEAD_S;
        return Math.max(C.LEAD_MIN, Math.min(C.LEAD_MAX, s));
    }

    fix(f) {
        if (!f || !isNum(f.t) || !isNum(f.lat) || !isNum(f.lon)) return;
        const t = f.t;
        const h = isNum(f.hdg) ? ((f.hdg % 360) + 360) % 360 : null;
        const odo = this.odoAt(t);
        this.lastT = t;
        this._curv(t, odo, h, f.hdgSrc);
        this._hTrack(odo, h);
        this.lastFix = { t, la: f.lat * 1e5, lo: f.lon * 1e5, h, odo };
        this.drAt = null;
        this._unmute(t, h);
        this.recheck();                         // the modes may have changed under it (a mode function of the caller's)
        this._step(t, this.lastFix.la, this.lastFix.lo, h, odo, false);
        this._plazas(t, this.lastFix.la, this.lastFix.lo);
        this._ticketTime(t, odo);
    }

    /** Dead reckoning between fixes (5 Hz while busy): the captured along by the odometer; 'lost-nofix'. */
    tick(t) {
        if (!isNum(t)) return;
        this.lastT = t;
        const odo = this.odoAt(t);
        const f = this.lastFix;
        const L = this.lock;
        if (L && f) {
            if (t - f.t > C.DR_MAX_MS || odo - f.odo > C.DR_MAX_M) { this._ev('lost-nofix', L, L.along - (odo - L.odo)); this.counts.lost++; this._mute(L.k, t, C.MUTE_LOST_MS, L.h0); this.lock = null; }
            else {
                const along = L.along - (odo - L.odo);
                // by the odometer only on the road it was captured on (a U-turn's along is the new heading's)
                if (along <= C.PASS_M && L.miss === 0 && !(L.turned > C.TURN_LOST)) { L.along = along; L.odo = odo; this._pass(t, true); }
            }
        }
        if (this.sec && this.sec.len > 0 && odo - this.sec.odo0 > C.SEC_MAX_F * this.sec.len) this._secEnd('sec-noend', t, odo);
        if (this.zone && f && (t - f.t > C.DR_MAX_MS || odo - f.odo > C.DR_MAX_M)) { this._ev('zone-out', this.zone, 0); this.zone = null; }
        if (this.mob && f && (t - f.t > C.DR_MAX_MS || odo - f.odo > C.DR_MAX_M)) { this._ev('mobile-out', this.mob, 0); this.mob = null; }
        this._ticketTime(t, odo);
        this._drSearch(t);
    }

    busy(t) {
        const now = isNum(t) ? t : this.lastT;
        return !!(this.lock || this.sec || this.zone || this.mob || (this.passed && now !== null && now < this.passed.until) ||
            (this.secDone && now !== null && now < this.secDone.until));
    }

    /* ---------------- curvature ---------------- */

    _curv(t, odo, h, src) {
        if (src !== 'nav' || h === null) { this.ring.length = 0; this.kHist.length = 0; this.kNow = 0; return; }
        const ring = this.ring;
        ring.push({ odo, h });
        while (ring.length > 2 && ring[1].odo <= odo - C.CURV_W) ring.shift();
        if (ring.length > C.RING_MAX) ring.splice(0, ring.length - C.RING_MAX);
        const ref = ring[0];
        const w = odo - ref.odo;
        let raw = w >= C.CURV_MIN_W ? wrap(h - ref.h) * RAD / w : 0;
        if (raw !== 0) {
            // steady: each third of the window turns as the whole does (a junction's turn, a roundabout's exit, a curve's
            // end or start is no steady curve: its average over W would bend a straight road ahead for 300 m)
            const a = this._hAt(ring, odo - w / 3), b = this._hAt(ring, odo - 2 * w / 3), third = w / 3;
            const ks = [wrap(b - ref.h) * RAD / third, wrap(a - b) * RAD / third, wrap(h - a) * RAD / third];
            if (!ks.every((k) => k * raw > 0 && Math.abs(k - raw) <= C.CURV_STEADY * Math.abs(raw))) raw = 0;
        }
        const hist = this.kHist;
        hist.push({ t, k: raw });
        while (hist.length && t - hist[0].t > C.CURV_HOLD_MS) hist.shift();
        const a = Math.abs(raw);
        const ok = a >= C.CURV_MIN && a <= C.CURV_MAX && hist.every((x) => x.k !== 0 && (x.k > 0) === (raw > 0));
        this.kNow = ok ? raw : 0;
    }

    /** The heading at odometer o from a ring of { odo, h } (sorted by odo): between its two entries (the shorter way round). */
    _hAt(ring, o) {
        let lo = 0, hi = ring.length - 1;
        if (o <= ring[0].odo) return ring[0].h;
        if (o >= ring[hi].odo) return ring[hi].h;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ring[m].odo <= o) lo = m; else hi = m; }
        const x = ring[lo], y = ring[hi];
        const f = y.odo > x.odo ? (o - x.odo) / (y.odo - x.odo) : 0;
        return x.h + wrap(y.h - x.h) * f;
    }

    /** Any heading of the last 150 m of the odometer (a stretch zone's sharp turn). */
    _hTrack(odo, h) {
        const r = this.hRing;
        if (h === null) { r.length = 0; return; }
        r.push({ odo, h });
        while (r.length > 2 && r[1].odo <= odo - 1.5 * C.ZONE_TURN_M) r.shift();
        if (r.length > C.RING_MAX) r.splice(0, r.length - C.RING_MAX);
    }

    /** The heading's change over the last 100 m (degrees, 0..180), or null when the last fixes cover less. */
    _turned(odo, h) {
        const r = this.hRing;
        if (h === null || r.length < 2 || r[0].odo > odo - C.ZONE_TURN_M) return null;
        return angDiff(h, this._hAt(r, odo - C.ZONE_TURN_M));
    }

    /* ---------------- geometry ---------------- */

    /** along, cross, r (from the arc), bend and the heading predicted at a point (1e-5 deg), from (la, lo) and h. */
    _geo(pla, plo, la, lo, h, out) {
        const kx = C.M_E5 * Math.cos(la / 1e5 * RAD);
        const dx = (plo - lo) * kx, dy = (pla - la) * C.M_E5;
        const s = Math.sin(h * RAD), c = Math.cos(h * RAD);
        const along = dx * s + dy * c, cross = dx * c - dy * s;
        // the arc only ahead: behind the car the road it came by (a turn's phantom curve would bend it, M-6)
        const bend = along > 0 ? this.kNow * along * along / 2 : 0;
        out.along = along; out.cross = cross; out.bend = bend; out.r = cross - bend;
        out.hp = along > 0 ? h + this.kNow * along / RAD : h;
        out.d = Math.sqrt(dx * dx + dy * dy);
        return out;
    }

    _dist(pla, plo, la, lo) {
        const kx = C.M_E5 * Math.cos(la / 1e5 * RAD);
        const dx = (plo - lo) * kx, dy = (pla - la) * C.M_E5;
        return Math.sqrt(dx * dx + dy * dy);
    }

    /** The angle between a row's direction and heading hp (bi: either way); null: no direction. */
    _brgOff(row, hp) {
        const b = this.store.brg[row];
        if (b < 0) return null;
        let d = angDiff(b, hp);
        if (this.store.bi[row]) d = Math.min(d, angDiff(b + 180, hp));
        return d;
    }

    /* ---------------- one fix ---------------- */

    _step(t, la, lo, h, odo, dr) {
        const s = this.store;
        if (this.lock && !dr) this._keep(t, la, lo, h, odo);
        if (this.sec && !dr) this._secStep(t, la, lo, h, odo);
        if (this.zone && !dr) this._zoneStep(t, la, lo, h, odo);
        if (this.mob && !dr) this._mobStep(t, la, lo, h);
        if (!s || !s.n) return;
        const v = this.kmh(t);
        if (v === null || v < C.ACQ_KMH) return;
        const L = this.lead(t);
        const B = C.BAND_E5;
        const a = s.lower(la - B), b = s.upper(la + B);
        const dLon = B / Math.max(0.01, Math.cos(la / 1e5 * RAD));
        const Z = s.zones && s.zones.n ? s.zones : null;            // zones and mobile spots: their own wider search below
        const g = {};
        let best = -1, bestAlong = Infinity, bestG = null;
        let zBest = null, mBest = null;
        const pend = new Map();
        for (let i = a; i < b; i++) {
            const dl = s.lon[i] - lo;
            if (dl > dLon || dl < -dLon) continue;
            const t0 = s.t[i];
            if (Z && (t0 === 3 || t0 === 4)) continue;
            if (!this._allowed(t0, s.c[i])) continue;
            const k = s.k[i];
            const mu = this.mute.get(k);
            if (mu && !(mu.soft && t0 === 4)) continue;
            if (this.lock && this.lock.row === i) continue;
            if (t0 === 3) { if (!this.mob) mBest = this._mobCand(i, la, lo, h, mBest, g); continue; }
            if (t0 === 4) { if (!this.zone) zBest = this._zoneCand(i, la, lo, h, L, zBest, g, !!mu); continue; }
            if (h === null) continue;
            if (t0 === 2) {
                const si = s.secOf(i);
                if (si >= 0 && (s.sec.flags[si] & 1) && s.sec.corr[si] >= 0) continue;     // a toll ticket's section: never by pairs
                if (this.sec && this.sec.row === i) continue;
            }
            this._geo(s.lat[i], s.lon[i], la, lo, h, g);
            if (g.along < 0 || g.along > L) continue;
            if (Math.abs(g.bend) > C.CURV_MAX_M) continue;
            const off = this._brgOff(i, g.hp);
            if (off === null) {
                const lht = this.lht(s.c[i]);
                const lo2 = lht ? -C.X_UNK_R : C.X_UNK_L, hi2 = lht ? -C.X_UNK_L : C.X_UNK_R;
                if (g.r < lo2 || g.r > hi2) continue;
                // approaching: along down by 2 m from the first fix that saw it in this window (any fix rate, M-4)
                const p = this.pend.get(i);
                const e = p ? { a0: p.a0, n: p.n + 1 } : { a0: g.along, n: 1 };
                pend.set(i, e);
                if (!(e.n >= 2 && e.a0 >= g.along + C.UNK_STEP_M)) continue;
            } else if (off > C.BRG_ACQ || Math.abs(g.r) > C.X_ACQ) continue;
            if (g.along < bestAlong) { best = i; bestAlong = g.along; bestG = { along: g.along, r: g.r }; }
        }
        if (Z && (!this.zone || !this.mob)) {
            // as far as the widest zone reaches (an 8 km stretch, a circle of 2 km) plus the lead (M-3)
            const Bz = Math.ceil((Z.maxM + L + C.ZONE_BAND_M) / C.M_E5);
            const dLz = Bz / Math.max(0.01, Math.cos(la / 1e5 * RAD));
            const rows = Z.row;
            let j = this._zLower(Z, la - Bz);
            for (; j < Z.n; j++) {
                const i = rows[j];
                if (s.lat[i] > la + Bz) break;
                const dl = s.lon[i] - lo;
                if (dl > dLz || dl < -dLz) continue;
                const t0 = s.t[i];
                if (t0 === 3 ? !!this.mob : !!this.zone) continue;
                if (!this._allowed(t0, s.c[i])) continue;
                const mu = this.mute.get(s.k[i]);
                if (mu && !(mu.soft && t0 === 4)) continue;
                if (this._dist(s.lat[i], s.lon[i], la, lo) > (t0 === 4 && s.brg[i] >= 0 ? s.len[i] : s.len[i] / 2 + 60) + L + C.ZONE_BAND_M) continue;
                if (t0 === 3) mBest = this._mobCand(i, la, lo, h, mBest, g);
                else zBest = this._zoneCand(i, la, lo, h, L, zBest, g, !!mu);
            }
        }
        if (!dr || pend.size) this.pend = pend;
        if (zBest) this._zoneTake(zBest, t, L);
        if (mBest) this._mobTake(mBest, t);
        if (best < 0) { if (this.lock) this.lock.cand = -1; return; }
        if (!this.lock) { this._acquire(best, bestG, t, h, L, odo); return; }
        if (bestAlong < this.lock.along - C.SWITCH_M) {
            if (this.lock.cand === best) this.lock.candN++; else { this.lock.cand = best; this.lock.candN = 1; }
            if (this.lock.candN >= C.SWITCH_N) {
                this._ev('switch', this.lock, this.lock.along);
                this._acquire(best, bestG, t, h, L, odo);
            }
        } else this.lock.cand = -1;
    }

    /** The first entry of the zone list whose row's latitude is >= v. */
    _zLower(Z, v) {
        const lat = this.store.lat, rows = Z.row;
        let lo = 0, hi = Z.n;
        while (lo < hi) { const m = (lo + hi) >>> 1; if (lat[rows[m]] < v) lo = m + 1; else hi = m; }
        return lo;
    }

    _acquire(row, g, t, h, L, odo) {
        const s = this.store;
        const kind = KIND[s.t[row]];
        const si = kind === 'section' ? s.secOf(row) : -1;
        this.lock = {
            row, k: s.k[row], kind, n: ++this.capN, along: g.along, r: g.r, h0: h, odo, warn: Math.round(L), miss: 0, near: 0, cand: -1, candN: 0,
            lim: s.lim[row], q: s.q[row], dir: s.brg[row] >= 0, cc: this._cc(row), len: si >= 0 ? s.sec.len[si] : 0,
            unofficial: si >= 0 ? !!(s.sec.flags[si] & 1) : false,
        };
        this.passed = null;
        this.counts.warned++;
        this.counts.kinds[kind]++;
        this._ev('acquire', this.lock, g.along);
    }

    _keep(t, la, lo, h, odo) {
        const L = this.lock;
        const s = this.store;
        if (h === null) return;
        const g = this._geo(s.lat[L.row], s.lon[L.row], la, lo, h, {});
        L.odo = odo;
        if (Math.abs(g.bend) > C.CURV_MAX_M) { L.along = g.along; return; }      // past the bend we trust: held
        L.along = g.along; L.r = g.r;
        const turned = angDiff(h, L.h0);
        L.turned = turned;
        if (g.along <= C.PASS_M && Math.abs(g.r) <= C.X_KEEP && turned <= C.TURN_LOST) { this._pass(t, false); return; }
        const off = this._brgOff(L.row, g.hp);
        // held while either the arc or the tangent puts it on the road: the bend ahead may turn the other way (an S)
        const x = Math.min(Math.abs(g.r), Math.abs(g.cross));
        const lost = x > C.X_KEEP || (off !== null && off > C.BRG_KEEP) || turned > C.TURN_LOST || g.along > this.lead(t) + C.KEEP_LOST_M;
        const par = !lost && g.along >= 0 && g.along <= C.NEAR_M && x > C.X_NEAR;
        if (lost) { L.miss++; L.near = 0; } else if (par) { L.near++; L.miss = 0; } else { L.miss = 0; L.near = 0; }
        if (L.near >= C.MISS_N) { this._ev('parallel', L, g.along); this.counts.parallel++; this._mute(L.k, t, C.MUTE_LOST_MS, h); this.lock = null; return; }
        if (L.miss >= C.MISS_N) { this._ev('lost', L, g.along); this.counts.lost++; this._mute(L.k, t, C.MUTE_LOST_MS, h); this.lock = null; }
    }

    _pass(t, byDr) {
        const L = this.lock;
        this.lock = null;
        this._mute(L.k, t, C.MUTE_PASS_MS, L.h0);
        if (L.kind === 'section') { this._secIn(L, t); return; }
        this.counts.passed++;
        this._ev('passed', L, L.along, byDr);
        this.passed = { cam: L, until: t + C.PASSED_MS };
    }

    /* ---------------- sections ---------------- */

    _secIn(L, t) {
        const s = this.store;
        const si = s.secOf(L.row);
        const odo = this.odoAt(t);
        if (this.sec) this._secEnd(this._nearEnd(this.sec) ? 'sec-done' : 'sec-left', t, odo);
        this.sec = {
            row: L.row, k: L.k, t0: t, odo0: odo, lim: L.lim, cc: L.cc, len: si >= 0 ? s.sec.len[si] : 0,
            endLa: si >= 0 ? s.sec.endLat[si] : s.lat[L.row], endLo: si >= 0 ? s.sec.endLon[si] : s.lon[L.row],
            unofficial: si >= 0 ? !!(s.sec.flags[si] & 1) : false,
            corridor: si >= 0 && s.sec.corr[si] >= 0 ? String(s.corr[s.sec.corr[si]]) : null, best: Infinity, worseSince: null, lastD: Infinity,
        };
        this.counts.sections++;
        this._ev('sec-in', L, 0);
    }

    _nearEnd(S) { return S.lastD <= C.SEC_END_R; }

    _secStep(t, la, lo, h, odo) {
        const S = this.sec;
        const d = this._dist(S.endLa, S.endLo, la, lo);
        S.lastD = d;
        if (d < S.best) { S.best = d; S.worseSince = null; } else if (d > S.best + C.SEC_AWAY_M) { if (S.worseSince === null) S.worseSince = t; } else S.worseSince = null;
        if (h !== null && d <= C.SEC_END_R) {
            const g = this._geo(S.endLa, S.endLo, la, lo, h, {});
            if (g.along < 0) { this._secEnd('sec-done', t, odo); return; }
        }
        if (S.len > 0 && odo - S.odo0 > C.SEC_MAX_F * S.len) { this._secEnd('sec-noend', t, odo); return; }
        if (S.worseSince !== null && t - S.worseSince > C.SEC_AWAY_MS) this._secEnd('sec-left', t, odo);
    }

    _avg(t0, odo0, t, odo) { return t > t0 ? (odo - odo0) / ((t - t0) / 1000) * 3.6 : null; }

    _secEnd(e, t, odo) {
        const S = this.sec;
        this.sec = null;
        const avg = this._avg(S.t0, S.odo0, t, odo);
        this._ev(e, S, avg === null ? 0 : avg);
        this.secDone = { out: this._secOut(S, t, odo, 'done', avg), until: t + C.SEC_DONE_MS };
    }

    _secOut(S, t, odo, phase, avgIn) {
        const driven = odo - S.odo0;
        let avg = avgIn !== undefined ? avgIn : this._avg(S.t0, S.odo0, t, odo);
        if (phase === 'in' && (t - S.t0 < C.SEC_AVG_MIN_MS || driven < C.SEC_AVG_MIN_M)) avg = null;
        return {
            phase, avg: avg === null ? null : Math.round(avg), lim: S.lim, left: S.len > 0 ? Math.max(0, Math.round(S.len - driven)) : null, len: S.len,
            unofficial: !!S.unofficial, corridor: S.corridor, ticket: false, sinceS: Math.max(0, Math.floor((t - S.t0) / 1000)),
        };
    }

    /* ---------------- the toll ticket (Serbia) ---------------- */

    _plazas(t, la, lo) {
        const s = this.store;
        const P = s && s.plazas;
        if (!P || !P.n) { this.near.clear(); return; }
        const v = this.kmh(t);
        const done = [];
        for (let i = 0; i < P.n; i++) {
            if (!this.kinds.avg || this.mode(P.c[i]) !== 'warn') { this.near.delete(i); continue; }
            const d = this._dist(P.lat[i], P.lon[i], la, lo);
            let p = this.near.get(i);
            if (d <= C.PLAZA_OUT) {
                if (!p) { p = { reached: false, slow: false, d }; this.near.set(i, p); }
                p.d = d;
                if (d < C.PLAZA_R) p.reached = true;
                if (v !== null && v <= C.PLAZA_SLOW_KMH && d <= C.PLAZA_SLOW_R) p.slow = true;
            } else if (p) {
                this.near.delete(i);
                if (p.reached && p.slow) done.push(i);
            }
        }
        done.forEach((i) => this._plazaPassed(i, t));
    }

    _plazaPassed(i, t) {
        const P = this.store.plazas;
        const odo = this.odoAt(t);
        const T = this.ticket;
        const id = P.corr[i] + '|' + P.lat[i] + '|' + P.lon[i];
        if (T) {
            if (T.id === id || odo - T.odo0 < C.TICKET_MIN_M) return;
            const avg = this._avg(T.t0, T.odo0, t, odo);
            this._ev('sec-done', { k: null }, avg === null ? 0 : avg);
            this.secDone = { out: this._ticketOut(T, t, odo, 'done'), until: t + C.SEC_DONE_MS };
            this.ticket = this._ticketNew(i, id, t, odo);
            this.counts.sections++;
            this._ev('sec-next', { k: null }, 0);
            return;
        }
        this.ticket = this._ticketNew(i, id, t, odo);
        this.counts.sections++;
        this._ev('sec-in', { k: null }, 0);
    }

    _ticketNew(i, id, t, odo) {
        const P = this.store.plazas;
        const ccs = this.store.meta && this.store.meta.ccs ? this.store.meta.ccs : [];
        return { id, t0: t, odo0: odo, corr: P.corr[i] || null, lim: P.lim[i], cc: ccs[P.c[i]] || '', lastT: t, lastOdo: odo };
    }

    /** 4 h, 600 km, or 30 minutes with neither a fix nor the odometer moving: the ticket ends without a word. */
    _ticketTime(t, odo) {
        const T = this.ticket;
        if (!T) return;
        if (this.lastFix && this.lastFix.t === t) T.lastT = t;
        if (odo > T.lastOdo + 1) { T.lastOdo = odo; T.lastT = t; }
        if (t - T.t0 > C.TICKET_MAX_MS || odo - T.odo0 > C.TICKET_MAX_M || t - T.lastT > C.TICKET_IDLE_MS) {
            const avg = this._avg(T.t0, T.odo0, t, odo);
            this.ticket = null;
            this._ev('sec-noend', { k: null }, avg === null ? 0 : avg);
        }
    }

    _ticketOut(T, t, odo, phase) {
        const avg = this._avg(T.t0, T.odo0, t, odo);
        return { phase, avg: avg === null ? null : Math.round(avg), lim: T.lim, left: null, len: 0, unofficial: true, corridor: T.corr, ticket: true,
            sinceS: Math.max(0, Math.floor((t - T.t0) / 1000)) };
    }

    /* ---------------- zones and mobile spots ---------------- */

    /** A zone row as a candidate: { row, phase, m, circle } nearer than best (an 'in' before any 'ahead'); inOnly: its approach muted. */
    _zoneCand(i, la, lo, h, L, best, g, inOnly) {
        const s = this.store;
        const R = s.len[i] / 2;
        let c = null;
        if (s.brg[i] >= 0) {
            if (h === null) return best;
            this._geo(s.lat[i], s.lon[i], la, lo, h, g);
            if (Math.abs(g.bend) > C.CURV_MAX_M) return best;
            const off = this._brgOff(i, g.hp);
            if (off === null || off > C.ZONE_BRG) return best;
            if (g.along >= 0 && g.along <= L && Math.abs(g.r) <= C.X_ACQ) { if (!inOnly) c = { row: i, phase: 'ahead', m: g.along, circle: false }; }
            else if (g.along < 0 && -g.along <= s.len[i] && Math.abs(g.r) <= Math.max(C.ZONE_X_IN, 0.1 * -g.along)) c = { row: i, phase: 'in', m: -g.along, circle: false };
        } else {
            const d = this._dist(s.lat[i], s.lon[i], la, lo);
            if (d <= R) c = { row: i, phase: 'in', m: d, circle: true };
            else if (h !== null && !inOnly) {
                this._geo(s.lat[i], s.lon[i], la, lo, h, g);
                if (Math.abs(g.bend) <= C.CURV_MAX_M && Math.abs(g.r) < R) {
                    const e = g.along - Math.sqrt(R * R - g.r * g.r);
                    if (e >= 0 && e <= L) c = { row: i, phase: 'ahead', m: e, circle: true };
                }
            }
        }
        if (!c) return best;
        if (!best || (c.phase === 'in' && best.phase !== 'in') || (c.phase === best.phase && c.m < best.m)) return c;
        return best;
    }

    _zoneTake(c, t, L) {
        const s = this.store;
        const odo = this.odoAt(t);
        this.zone = { row: c.row, k: s.k[c.row], kind: 'zone', n: ++this.capN, circle: c.circle, phase: c.phase, m: c.m, warn: c.phase === 'ahead' ? Math.round(L) : null,
            len: s.len[c.row], lim: s.lim[c.row], q: s.q[c.row], dir: s.brg[c.row] >= 0, cc: this._cc(c.row), miss: 0, odo, unofficial: false,
            sIn0: c.phase === 'in' && !c.circle ? c.m : null, odoIn: c.phase === 'in' && !c.circle ? odo : null };
        this.counts.warned++;
        this.counts.kinds.zone++;
        this._ev(c.phase === 'ahead' ? 'zone-ahead' : 'zone-in', this.zone, c.m);
    }

    _zoneStep(t, la, lo, h, odo) {
        const Z = this.zone;
        const s = this.store;
        const R = Z.len / 2;
        Z.odo = odo;
        if (Z.circle) {
            const d = this._dist(s.lat[Z.row], s.lon[Z.row], la, lo);
            if (d <= R) { if (Z.phase !== 'in') { Z.phase = 'in'; this._ev('zone-in', Z, 0); } Z.m = null; Z.miss = 0; return; }
            if (Z.phase === 'in') { if (d > R + C.CIRCLE_OUT_M) { this._ev('zone-out', Z, 0); this.zone = null; } return; }
            if (h === null) return;
            const g = this._geo(s.lat[Z.row], s.lon[Z.row], la, lo, h, {});
            if (Math.abs(g.bend) > C.CURV_MAX_M) return;                         // past the bend we trust: held (as a stretch)
            let e = null;
            if (Math.abs(g.r) < R) e = g.along - Math.sqrt(R * R - g.r * g.r);
            if (e === null || e < 0 || e > this.lead(t) + C.KEEP_LOST_M) Z.miss++; else { Z.miss = 0; Z.m = e; }
            if (Z.miss >= C.MISS_N) this._zoneLost(Z, t, h, e === null ? 0 : e);
            return;
        }
        if (Z.phase === 'ahead') {
            if (h === null) return;
            const g = this._geo(s.lat[Z.row], s.lon[Z.row], la, lo, h, {});
            if (Math.abs(g.bend) > C.CURV_MAX_M) return;
            if (g.along < 0) {
                Z.phase = 'in'; Z.warn = null; Z.sIn0 = -g.along; Z.odoIn = odo;
                this._ev('zone-in', Z, 0);
            } else {
                Z.m = g.along;
                const off = this._brgOff(Z.row, g.hp);
                const bad = Math.abs(g.r) > C.X_KEEP || (off !== null && off > C.ZONE_BRG_OUT) || g.along > this.lead(t) + C.KEEP_LOST_M;
                if (bad) Z.miss++; else Z.miss = 0;
                if (Z.miss >= C.MISS_N) this._zoneLost(Z, t, h, g.along);
                return;
            }
        }
        // inside a stretch: how far by the odometer since 'in' (its line is the camera's tangent: a curving road leaves it, M-5)
        const sIn = Z.sIn0 + (odo - Z.odoIn);
        Z.m = sIn;
        if (sIn > Z.len + C.CIRCLE_OUT_M) { this._ev('zone-out', Z, sIn); this.zone = null; return; }
        if (h === null) return;
        const off = angDiff(h, s.brg[Z.row]);
        let bad;
        if (sIn - Z.sIn0 <= C.ZONE_CHECK_M) {
            // its first 200 m: off its line sideways, or across it (the line as the camera's bearing from the start)
            const kx = C.M_E5 * Math.cos(la / 1e5 * RAD);
            const dx = (lo - s.lon[Z.row]) * kx, dy = (la - s.lat[Z.row]) * C.M_E5;
            const bs = Math.sin(s.brg[Z.row] * RAD), bc = Math.cos(s.brg[Z.row] * RAD);
            const along = dx * bs + dy * bc, cross = dx * bc - dy * bs;
            bad = Math.abs(cross) > Math.max(C.ZONE_X_OUT, 0.15 * Math.max(0, along)) || off > C.ZONE_BRG_OUT;
        } else {
            // then: a sharp turn (a junction, not the road's own bends) or turned well away from it
            const tr = this._turned(odo, h);
            bad = (tr !== null && tr > C.ZONE_TURN) || off > C.ZONE_BRG_FAR;
        }
        if (bad) Z.miss++; else Z.miss = 0;
        if (Z.miss >= C.MISS_N) { this._ev('zone-out', Z, sIn); this.zone = null; }
    }

    /** A zone's approach lost: dropped, its approach muted 120 s ('in' is still taken once the car is inside, M-1). */
    _zoneLost(Z, t, h, x) {
        this._ev('lost', Z, x);
        this.counts.lost++;
        this._mute(Z.k, t, C.MUTE_LOST_MS, h, true);
        this.zone = null;
    }

    /** A mobile row as a candidate (own road with a heading, else the circle). */
    _mobCand(i, la, lo, h, best, g) {
        const s = this.store;
        const half = s.len[i] / 2;
        let c = null;
        if (h !== null) {
            this._geo(s.lat[i], s.lon[i], la, lo, h, g);
            if (Math.abs(g.bend) > C.CURV_MAX_M) return best;
            const off = this._brgOff(i, g.hp);
            if (Math.abs(g.r) <= C.MOB_X && g.along >= -half && g.along <= half && (off === null || off <= C.MOB_BRG)) c = { row: i, circle: false, d: Math.abs(g.along) };
        } else {
            const d = this._dist(s.lat[i], s.lon[i], la, lo);
            if (d <= half) c = { row: i, circle: true, d };
        }
        if (!c) return best;
        return !best || c.d < best.d ? c : best;
    }

    _mobTake(c, t) {
        const s = this.store;
        this.mob = { row: c.row, k: s.k[c.row], kind: 'mobile', n: ++this.capN, circle: c.circle, phase: 'in', m: null, warn: null, len: s.len[c.row], lim: s.lim[c.row],
            q: s.q[c.row], dir: s.brg[c.row] >= 0, cc: this._cc(c.row), miss: 0, seen: true, unofficial: false };
        this.counts.warned++;
        this.counts.kinds.mobile++;
        this._ev('mobile-in', this.mob, 0);
    }

    _mobStep(t, la, lo, h) {
        const M = this.mob;
        const s = this.store;
        const half = M.len / 2;
        if (M.circle || h === null) {
            const d = this._dist(s.lat[M.row], s.lon[M.row], la, lo);
            M.seen = d <= half + C.MOB_OUT_M;
            if (d > half + C.MOB_OUT_M) { this._ev('mobile-out', M, d); this.mob = null; }
            return;
        }
        const g = this._geo(s.lat[M.row], s.lon[M.row], la, lo, h, {});
        const far = Math.abs(g.bend) > C.CURV_MAX_M;                                 // past the bend we trust: not seen, a miss (M-6)
        const off = this._brgOff(M.row, g.hp);
        M.seen = !far && Math.abs(g.r) <= C.MOB_X && g.along >= -half && g.along <= half;
        const out = far || g.along < -half - C.MOB_OUT_M || Math.abs(g.r) > C.MOB_X_OUT || (off !== null && off > C.MOB_BRG_OUT);
        if (out) M.miss++; else M.miss = 0;
        if (M.miss >= C.MISS_N) { this._ev('mobile-out', M, g.along); this.mob = null; }
    }

    /* ---------------- dead reckoning's search ---------------- */

    _drSearch(t) {
        const f = this.lastFix;
        if (!f || this.lock || f.h === null || t - f.t < C.DR_STALE_MS) return;
        if (this.drAt !== null && t - this.drAt < C.DR_EVERY_MS) return;
        const odo = this.odoAt(t);
        const d = odo - f.odo;
        if (d > C.DR_SEARCH_M || d < 1) return;
        this.drAt = t;
        const kx = C.M_E5 * Math.cos(f.la / 1e5 * RAD);
        const la = f.la + d * Math.cos(f.h * RAD) / C.M_E5, lo = f.lo + d * Math.sin(f.h * RAD) / kx;
        this._step(t, la, lo, f.h, odo, true);
    }

    /* ---------------- mutes, events ---------------- */

    _mute(k, t, ms, h, soft) {
        const was = this.mute.get(k);
        if (soft && was && !was.soft && t < was.until) return;               // a full mute stays
        this.mute.set(k, { until: t + ms, h, soft: !!soft });
    }

    _unmute(t, h) {
        if (!this.mute.size) return;
        this.mute.forEach((m, k) => { if (t >= m.until || (h !== null && m.h !== null && angDiff(h, m.h) > C.MUTE_TURN)) this.mute.delete(k); });
    }

    _cc(row) { const ccs = this.store && this.store.meta ? this.store.meta.ccs : null; return ccs && ccs[this.store.c[row]] ? ccs[this.store.c[row]] : ''; }

    _ev(e, who, x, dr) {
        const ev = { e, k: who && who.k !== undefined ? who.k : null, at: this.lastT, x: isNum(x) ? Math.round(x) : 0, kind: who && who.kind ? who.kind : null };
        if (dr) ev.dr = true;
        this.events.push(ev);
        if (this.events.length > C.EVENTS) this.events.splice(0, this.events.length - C.EVENTS);
    }

    /* ---------------- the state ---------------- */

    /** The camera in the cam slot (a capture > 'passed' > a zone > a mobile spot) and the section (see shared/cams.js). */
    state(t) {
        const now = isNum(t) ? t : this.lastT;
        const odo = this.odoAt(now);
        const f = this.lastFix;
        const drS = f && now - f.t > C.DR_STALE_MS ? Math.floor((now - f.t) / 1000) : 0;
        let cam = null;
        const L = this.lock;
        if (L) cam = this._camOut(L, 'ahead', Math.max(0, Math.round(L.along - (odo - L.odo))), L.warn, drS);
        else if (this.passed && now < this.passed.until) cam = this._camOut(this.passed.cam, 'passed', null, this.passed.cam.warn, drS);
        else if (this.zone) {
            const Z = this.zone;
            let m = null;
            if (Z.phase === 'ahead') m = Math.max(0, Math.round((Z.m || 0) - (odo - Z.odo)));
            else if (!Z.circle) m = Math.max(0, Math.round(Z.len - (Z.m || 0) - (odo - Z.odo)));
            cam = this._camOut(Z, Z.phase, m, Z.phase === 'ahead' ? Z.warn : null, drS);
        } else if (this.mob && this.mob.seen) cam = this._camOut(this.mob, 'in', null, null, drS);
        let sec = null;
        if (this.sec) sec = this._secOut(this.sec, now, odo, 'in');
        else if (this.secDone && now < this.secDone.until) sec = this.secDone.out;
        else if (this.ticket && odo - this.ticket.odo0 >= C.TICKET_AVG_M) sec = this._ticketOut(this.ticket, now, odo, 'in');
        return { cam, sec };
    }

    _camOut(x, phase, m, warn, drS) {
        return { kind: x.kind, phase, m, warn: warn === null || warn === undefined ? null : warn, len: x.len || 0, drS, lim: x.lim, q: x.q, dir: !!x.dir,
            unofficial: !!x.unofficial, cc: x.cc, n: x.n || 0 };
    }

    /** The key of the camera in the cam slot now, or null. */
    shown(t) {
        const now = isNum(t) ? t : this.lastT;
        if (this.lock) return this.lock.k;
        if (this.passed && now < this.passed.until) return null;
        if (this.zone) return this.zone.k;
        if (this.mob && this.mob.seen) return this.mob.k;
        return null;
    }
}

Matcher.C = C;
Matcher.angDiff = angDiff;
module.exports = Matcher;
