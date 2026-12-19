'use strict';
/**
 * cams_show.js - what the driver sees of the speed cameras (Cat Clusters 0.33.0): one model for the cluster's warnings
 * box, Track's map head, our own HUD's directions window and the file for Maps on cluster's HUD card
 * (shared/hud_extras.js), made from the camera service's status() (shared/cams.js) and nothing else. The only place
 * that rounds a distance and picks a colour.
 *
 *   const show = new CamsShow({ cams, settings, log, extras, hooks, mono, setInterval, clearInterval, memoryUsage })
 *       cams: shared/cams.js (null: it did not start); settings: the kit's store (camsOn, camsWhere, camsTol);
 *       extras: shared/hud_extras.js (null: none); hooks: { stage() the real car's lever, demo() a demo plays (the
 *       drive's, BMW's warnings, the cameras'), waze() the cluster engine's waze.js (Maps on cluster's status),
 *       hud() the HUD engine's camsCanShow() } (main.js). Never throws.
 *   show.start() / show.stop()         the 250 ms timer only while «Камеры: предупреждать» is on; stop(): the open
 *                                      drive's line, the file gone (the app's exit)
 *   show.note(t, peek)                 the cluster's box: the camera's notification, the «КАМЕРЫ НЕ РАБОТАЮТ» card, or
 *                                      null; { kind: 'cam', red, tone, head, title, sub, sign, bar, code, ahead }.
 *                                      peek: asked only (bmw_alerts.js camAhead), the card is not started by it
 *   show.mapHead()                     Track's map head while a camera is up (Latin, capitals), or null
 *   show.pill()                        our own HUD's picture (route 'own'): cam_draw.js pill()'s p plus urgent, or null
 *   show.fields()                      the file's camera (route 'woc'), or null
 *   show.route(page)                   { r: 'off' | 'woc' | 'own' | 'none', why, hudCam, name, id, file }; page: as the page tells
 *                                      it (not the lever, not a demo: where it would show)
 *   show.drive(ev)                     'start' / 'end:<why>' from both engines (hud.js onDrive): one drive, one line
 *   show.diag()                        the developer details' line «Cams: …»
 *   show.demoNotes(lang)               the five steps of «Показать на приборке» (alerts_demo.js opts.steps)
 *   show.view(), checkNow(), retryPos(), service()   the service's, for the page (null-safe)
 *   CamsShow.step(m), CamsShow.dist(v, lang), CamsShow.tone(prev, v, lim, tol)   the rules (the tests)
 *
 * The rules (CONTRACT-CAMS §3.3, §V.2, SHOW §3.2-§3.6, §4.1-§4.4):
 * - One target at a time: a camera or the start of a section ahead, else a section inside, else a zone, else a mobile
 *   spot. 'passed' and a section's 'done' show nothing. None while the cameras are off, in P (the car's own lever), while
 *   any demo plays. A Serbian toll ticket only while its average is over the limit (amber or red).
 * - Distances in steps, to the nearest: under 500 m to 10 m (at least 10), to 1000 m to 50 m, to 9950 m to 100 m
 *   (1,0-9,9 km), then whole km. For one target the shown distance only goes down (a jump up of 2 steps or more that
 *   holds for a second starts it again: a U-turn, a position fix; one noisy fix never raises it). A target is its kind,
 *   phase, country, limit, length and the service's capture number (cam.n: a new capture, a new target). Worked out at
 *   most every 250 ms (the monotonic clock): every call in between gets the same answer.
 * - The tone by the true speed (Vehicle2: status().speed; a section inside by its average): n, then a from limit + 1,
 *   r from limit + «Красный при превышении на» + 1; back to a at limit + tolerance, to n at the limit. A new target
 *   starts at n; no limit or no speed: n.
 * - Where: «Показывать на» both, cluster (no HUD, no file) or HUD (no box, no map head).
 * - The card «КАМЕРЫ НЕ РАБОТАЮТ» (8 s, once a drive): no target, the cameras on and on the cluster, a drive open with
 *   60 s at 20 km/h or more, and no position from the car (none, absent, error, hung, skipped and not joined) or no base.
 * - The HUD (route): off (the cameras off, only the cluster, P, the drive demo), woc (Maps on cluster's fresh status:
 *   its map on the HUD, hud_why '' or 'shared', hud_cam there and not 'no_room', and the file written: it draws the
 *   camera from the file), own (our HUD engine draws a layout with its directions window shown; name its label, id its
 *   id), none (why: 'foreign' the folder another user's or not a folder, 'write' the file not written, 'oldWoc', 'navOff',
 *   'nowhere'; 0.34, our HUD engine stepped aside for Maps on cluster's map, «Только с маршрутом»: camsCanShow() says
 *   'wocHeld', and the reason is, in this order, 'foreign' / 'write' as above, 'noRoom' (its map on the HUD, the tall
 *   card does not fit), 'smart' (its map on the HUD, or coming: route_soon, no_picture, no_renderer while the HUD state
 *   is 'starting') or 'mapLost' (a route runs and the map went: lost stream, frozen, a slot taken)). While the
 *   file cannot be written and Maps on cluster could draw the camera, the route goes on to own or none, and the file is
 *   tried again with each camera's write: woc once it is written. Never a new HUD client for a camera.
 * The log (main.js tags it [cams]): 'cams: show <cluster and HUD|cluster|HUD>' (the start, a change), 'cams: HUD: Maps on
 * cluster' / 'cams: HUD: own layout <name>' / 'cams: HUD: none (<why>)' (a change, at most one line in 10 s), the
 * writer's 'cams: hud_extras: <code>', 'cams trip: …' (a drive's end with something in it). Never a distance, a limit,
 * a speed, a key of a camera or a country. Plain Node 8 (the car's 8.16.2).
 */

function load(name) { try { return require(name); } catch (e) { return null; } }

const MODEL_MS = 250;
const FAULT_MS = 8000;
const FAULT_DRIVE_MS = 60000;
const FAULT_KMH = 20;
const ROUTE_LOG_MS = 10000;
const WOC_FRESH_MS = 3000;
const URGENT_M = 300;
const UP_HOLD_MS = 1000;            // a rise of 2 steps or more shown once it held this long
const WHERE = ['both', 'cluster', 'hud'];
const TOLS = [0, 3, 5, 10];
const POS_BAD = ['none', 'absent', 'error', 'hung'];
const SHOW_MS = 27000;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/* ---------------- the rules ---------------- */

/** The shown distance of m metres (see the top). */
function step(m) {
    const v = Math.max(0, Number(m) || 0);
    if (v < 500) return Math.max(10, Math.round(v / 10) * 10);
    if (v < 1000) return Math.round(v / 50) * 50;
    if (v < 9950) return Math.round(v / 100) * 100;
    return Math.round(v / 1000) * 1000;
}
/** One step at v (shown). */
function stepOf(v) { return v < 500 ? 10 : v < 1000 ? 50 : v < 9950 ? 100 : 1000; }
/** A shown distance in words: «350 м», «1,2 км», «12 км» / «350 m», «1.2 km», «12 km». */
function dist(v, lang) {
    const ru = lang === 'ru';
    if (v < 1000) return Math.round(v) + (ru ? ' м' : ' m');
    if (v < 9950) { const s = (v / 1000).toFixed(1); return (ru ? s.replace('.', ',') : s) + (ru ? ' км' : ' km'); }
    return Math.round(v / 1000) + (ru ? ' км' : ' km');
}
/** A section's length in words (not a countdown: one decimal from 1 km). */
function len(v, lang) {
    const ru = lang === 'ru';
    if (v < 1000) return Math.max(10, Math.round(v / 10) * 10) + (ru ? ' м' : ' m');
    if (v < 99950) { const s = (v / 1000).toFixed(1); return (ru ? s.replace('.', ',') : s) + (ru ? ' км' : ' km'); }
    return Math.round(v / 1000) + (ru ? ' км' : ' km');
}
/** The tone after prev ('n' | 'a' | 'r') at speed v (km/h, null: not known) for the limit lim (0: not known), tolerance tol. */
function tone(prev, v, lim, tol) {
    if (!(lim > 0) || !isNum(v)) return 'n';
    const t = isNum(tol) ? tol : 5;
    if (prev === 'r') { if (v <= lim) return 'n'; if (v <= lim + t) return 'a'; return 'r'; }
    if (v >= lim + t + 1) return 'r';
    if (prev === 'a') return v <= lim ? 'n' : 'a';
    return v >= lim + 1 ? 'a' : 'n';
}

/* ---------------- the words of the box, the map head and the HUD (the themes' fonts, not the page's) ---------------- */

const W = {
    ru: {
        fixed: 'КАМЕРА СКОРОСТИ', red_light: 'КАМЕРА НА СВЕТОФОРЕ', avg: 'СРЕДНЯЯ СКОРОСТЬ', mobile: 'МОБИЛЬНЫЕ КАМЕРЫ', zone: 'ЗОНА КОНТРОЛЯ',
        left: (d) => 'ещё ' + d, inZone: 'в зоне контроля', mobileIn: 'здесь их часто ставят',
        starts: 'Начало участка', toGo: (d) => 'Осталось ' + d, ticket: 'По билету · неофициально',
        noLimit: (v) => 'Лимит неизвестен · скорость ' + v, noSpeed: 'Скорость неизвестна', speed: (v) => 'Скорость ' + v + ' км/ч',
        unofficial: ' · неофициально', estimate: ' · оценка',
        fault: 'КАМЕРЫ НЕ РАБОТАЮТ', noPos: 'нет позиции', noBase: 'нет базы', faultSub: 'Подробно: «Камеры» в Cat Clusters',
    },
    en: {
        fixed: 'SPEED CAMERA', red_light: 'RED LIGHT CAMERA', avg: 'AVERAGE SPEED', mobile: 'MOBILE CAMERAS', zone: 'ENFORCEMENT ZONE',
        left: (d) => d + ' to go', inZone: 'in the zone', mobileIn: 'often set up here',
        starts: 'Section starts', toGo: (d) => d + ' to go', ticket: 'By the ticket · unofficial',
        noLimit: (v) => 'Limit unknown · speed ' + v, noSpeed: 'Speed unknown', speed: (v) => 'Speed ' + v + ' km/h',
        unofficial: ' · unofficial', estimate: ' · estimate',
        fault: 'CAMERAS NOT WORKING', noPos: 'no position', noBase: 'no base', faultSub: 'Details: Cameras in Cat Clusters',
    },
};

/** The box's head for target g. */
function headOf(g, w) {
    if (g.kind === 'point') return g.type === 'red_light' ? w.red_light : w.fixed;
    if (g.kind === 'avg') return w.avg;
    return g.type === 'mobile_zone' ? w.mobile : w.zone;
}
/** The box's notification for target g (shown distance, tone, speed) in lang. */
function noteOf(g, lang) {
    const w = W[lang] || W.en;
    let title;
    if (g.phase === 'ahead') title = dist(g.shown, lang);
    else if (g.kind === 'avg') title = 'Ø ' + (isNum(g.avg) ? Math.round(g.avg) : '--');
    else if (g.type === 'mobile_zone') title = w.mobileIn;
    else title = isNum(g.shown) ? w.left(dist(g.shown, lang)) : w.inZone;
    const v = isNum(g.speed) ? Math.round(g.speed) : null;
    let sub = null, tail = true;
    if (g.ticket) { sub = w.ticket; tail = false; } else if (g.kind === 'avg' && g.phase === 'ahead') sub = g.len > 0 ? w.starts + ' · ' + len(g.len, lang) : w.starts;
    else if (g.kind === 'avg' && isNum(g.shown)) sub = w.toGo(dist(g.shown, lang));
    else if (!(g.lim > 0) && v !== null) sub = w.noLimit(v);
    else if (v === null) sub = w.noSpeed;
    else if (g.code !== 'n') sub = w.speed(v) + ' · +' + Math.max(0, v - g.lim);
    else sub = w.speed(v);
    if (tail) sub += g.unofficial ? w.unofficial : g.dr >= 3 ? w.estimate : '';
    let bar = 0;
    if (g.phase === 'ahead' && g.warn > 0 && isNum(g.m)) bar = clamp01(g.m / g.warn);
    else if (g.phase === 'inside' && g.len > 0 && isNum(g.m)) bar = clamp01(g.m / g.len);
    return { kind: 'cam', red: g.code === 'r', tone: g.code === 'n' ? 'cam' : '', head: headOf(g, w), title, sub, sign: g.lim > 0 ? g.lim : 0,
        bar: Math.round(bar * 50) / 50, code: g.code, ahead: g.phase === 'ahead' };
}
/** The map head (Track): Latin capitals, the head font's characters only. */
function headLine(g) {
    const D = (v) => dist(v, 'en').toUpperCase();
    const L = g.lim > 0 ? ' ' + g.lim : '';
    if (g.kind === 'point') return (g.type === 'red_light' ? 'RED LIGHT' : 'CAMERA') + L + ' · ' + D(g.shown);
    if (g.kind === 'avg' && g.phase === 'ahead') return 'AVG' + L + ' · ' + D(g.shown);
    if (g.kind === 'avg') {
        const a = isNum(g.avg) ? String(Math.round(g.avg)) : '--';
        return 'AVG ' + a + (g.lim > 0 ? ' / ' + g.lim : '') + ' · ' + (g.ticket ? 'TICKET' : isNum(g.shown) ? D(g.shown) : '--');
    }
    const word = g.type === 'mobile_zone' ? 'MOBILE' : 'ZONE';
    return word + L + (isNum(g.shown) ? ' · ' + D(g.shown) : '');
}
/** Our own HUD's picture (cam_draw.js pill()). */
function pillOf(g) {
    const sp = (v) => { const s = dist(v, 'en'); const i = s.lastIndexOf(' '); return [s.slice(0, i), s.slice(i + 1)]; };
    const over = g.code !== 'n' && g.lim > 0 && isNum(g.v) ? '+' + Math.max(0, Math.round(g.v) - g.lim) : '';
    const icon = g.type === 'red_light' ? 'light' : g.type === 'zone' ? 'section' : 'camera';
    const p = { lim: g.lim > 0 ? g.lim : 0, icon, l1: '', u1: '', l2: '', over: '', code: g.code, urgent: g.phase === 'ahead' && isNum(g.shown) && g.shown <= URGENT_M };
    if (g.kind === 'avg' && g.phase === 'inside') {
        p.l1 = isNum(g.avg) ? String(Math.round(g.avg)) : '--'; p.u1 = 'km/h';
        p.l2 = g.ticket || !isNum(g.shown) ? 'AVG' : 'AVG ' + dist(g.shown, 'en');
    } else {
        if (isNum(g.shown)) { const s = sp(g.shown); p.l1 = s[0]; p.u1 = s[1]; }
        if (g.kind === 'point') p.over = over;
        else { p.l2 = g.kind === 'avg' ? 'AVG' : g.type === 'mobile_zone' ? 'MOBILE' : 'ZONE'; if (g.phase === 'inside') p.over = over; }
    }
    return p;
}
/** The file's camera (hud_extras.js). */
function fieldsOf(g) {
    const cam = g.kind === 'point' ? 'point' : g.kind === 'avg' ? (g.phase === 'ahead' ? 'avg_ahead' : 'avg') : (g.phase === 'ahead' ? 'zone_ahead' : 'zone');
    return { cam, cam_type: g.type, cam_lim: g.lim > 0 ? g.lim : 0, cam_m: isNum(g.shown) && !g.ticket ? g.shown : 0, cam_avg: cam === 'avg' && isNum(g.avg) ? Math.round(g.avg) : 0,
        cam_over: g.code !== 'n' && g.lim > 0 && isNum(g.v) ? Math.max(0, Math.min(250, Math.round(g.v) - g.lim)) : 0, cam_tone: g.code };
}

/** The target of a status (§3.3), before the steps and the tone; null for none. */
function targetOf(st) {
    if (!st || typeof st !== 'object') return null;
    const c = st.cam && typeof st.cam === 'object' ? st.cam : null, s = st.sec && typeof st.sec === 'object' ? st.sec : null;
    const base = (x) => ({ lim: isNum(x.lim) && x.lim > 0 ? Math.round(x.lim) : 0, unofficial: !!x.unofficial, dr: isNum(x.drS) ? x.drS : 0, cc: typeof x.cc === 'string' ? x.cc : '',
        n: isNum(x.n) ? x.n : 0 });
    if (c && c.phase === 'ahead' && (c.kind === 'fixed' || c.kind === 'red' || c.kind === 'section')) {
        return Object.assign(base(c), { kind: c.kind === 'section' ? 'avg' : 'point', type: c.kind === 'section' ? 'average_section' : c.kind === 'red' ? 'red_light' : 'fixed',
            phase: 'ahead', m: isNum(c.m) ? c.m : null, warn: isNum(c.warn) ? c.warn : 0, len: c.kind === 'section' && isNum(c.len) ? c.len : 0, avg: null, ticket: false, byAvg: false });
    }
    if (s && s.phase === 'in') {
        return Object.assign(base(s), { kind: 'avg', type: 'average_section', phase: 'inside', m: s.ticket || !isNum(s.left) ? null : s.left, warn: 0,
            len: s.ticket || !isNum(s.len) ? 0 : s.len, avg: isNum(s.avg) ? s.avg : null, ticket: !!s.ticket, byAvg: true, unofficial: !!s.unofficial, dr: c && isNum(c.drS) ? c.drS : 0 });
    }
    if (c && c.kind === 'zone' && (c.phase === 'ahead' || c.phase === 'in')) {
        return Object.assign(base(c), { kind: 'zone', type: 'zone', phase: c.phase === 'ahead' ? 'ahead' : 'inside', m: isNum(c.m) ? c.m : null,
            warn: c.phase === 'ahead' && isNum(c.warn) ? c.warn : 0, len: isNum(c.len) ? c.len : 0, avg: null, ticket: false, byAvg: false });
    }
    if (c && c.kind === 'mobile' && c.phase === 'in') {
        return Object.assign(base(c), { kind: 'zone', type: 'mobile_zone', phase: 'inside', m: null, warn: 0, len: isNum(c.len) ? c.len : 0, avg: null, ticket: false, byAvg: false });
    }
    return null;
}

/* ---------------- the model ---------------- */

class CamsShow {
    constructor(opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        this.cams = o.cams || null;
        this.settings = o.settings || null;
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.extras = o.extras || null;
        this.hooks = o.hooks && typeof o.hooks === 'object' ? o.hooks : {};
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.setInterval = typeof o.setInterval === 'function' ? o.setInterval : setInterval;
        this.clearInterval = typeof o.clearInterval === 'function' ? o.clearInterval : clearInterval;
        this.memoryUsage = typeof o.memoryUsage === 'function' ? o.memoryUsage : () => process.memoryUsage();
        this.PT = o.pageText || load('./page_text');
        this.m = null;             // the model now: { t, on, where, tol, g (target shown, or null), raw (before the ticket rule) }
        this.cur = null;           // the target being followed: { id, key, shown, code, max, seen }
        this.captures = 0;
        this.routeNow = { r: 'off', why: '' };
        this.routeLogged = null; this.routeLogAt = null;
        this.timer = null;
        this.started = false; this.stopped = false;
        this.trip = null;          // the drive open: { base, n, a, r, shown, tickets, fast, fault, faultShown }
        this.fault = null;         // the card up: { until, what }
        this.lastTick = null;
        this.ticketWas = null;     // the last ticket seen: { since }
        this.viewAt = null; this.viewObj = null;
        this.notes = null;         // the box's notification cached with its model: { m, lang, note }
        this.whereLogged = null;
        this.unsub = null;
    }

    /* ---------------- the outside ---------------- */

    start() {
        if (this.started || this.stopped) return;
        this.started = true;
        try {
            if (this.settings && typeof this.settings.onChange === 'function') {
                this.unsub = this.settings.onChange((key) => { try { if (typeof key === 'string' && key.indexOf('cams') === 0) this._settings(); } catch (e) { this._err('setting', e); } });
            }
        } catch (e) { this._err('settings', e); }
        this._settings(true);
    }

    stop() {
        if (this.stopped) return;
        try { if (this.trip) this._tripEnd('exit'); } catch (e) { this._err('trip', e); }
        this.stopped = true;
        this._timerOff();
        try { if (this.extras) this.extras.remove(); } catch (e) { this._err('extras', e); }
    }

    service() { return this.cams; }
    view() { if (!this.cams) return null; try { return this.cams.view(); } catch (e) { return null; } }
    checkNow() { if (!this.cams) return 'off'; try { return this.cams.checkNow(); } catch (e) { return 'off'; } }
    retryPos() { if (!this.cams) return false; try { return this.cams.retryPos(); } catch (e) { return false; } }
    /** The settings as the model reads them: { on, where, tol }. */
    cfg() {
        const g = (k) => { try { return this.settings && typeof this.settings.get === 'function' ? this.settings.get(k) : undefined; } catch (e) { return undefined; } };
        const where = WHERE.indexOf(g('camsWhere')) >= 0 ? g('camsWhere') : 'both';
        const tn = Number(g('camsTol'));
        return { on: g('camsOn') !== false, where, tol: g('camsTol') !== undefined && g('camsTol') !== null && TOLS.indexOf(tn) >= 0 ? tn : 5 };
    }
    lang() { try { return this.PT && typeof this.PT.lang === 'function' ? this.PT.lang() : 'en'; } catch (e) { return 'en'; } }

    /** The cluster's box (see the top). */
    note(t, peek) {
        try {
            const m = this._model();
            if (m.g && m.where !== 'hud') {
                const lang = this.lang();
                if (!this.notes || this.notes.m !== m || this.notes.lang !== lang) this.notes = { m, lang, note: noteOf(m.g, lang) };
                return this.notes.note;
            }
            if (m.g) return null;
            const now = this.mono();
            if (this.fault && now < this.fault.until && now >= this.fault.at) return this._faultNote(this.fault.what);
            if (peek || !this.trip || this.trip.faultShown) return null;
            const what = this._faultDue(m, now);
            if (!what) return null;
            this.fault = { at: now, until: now + FAULT_MS, what };
            this.trip.faultShown = true;
            this.trip.fault = true;
            return this._faultNote(what);
        } catch (e) { this._err('note', e); return null; }
    }
    /** The camera ahead in the box now (the tyres' card waits for it only). */
    ahead() { const n = this.note(null, true); return !!(n && n.ahead); }
    mapHead() {
        try { const m = this._model(); return m.g && m.where !== 'hud' ? headLine(m.g) : null; } catch (e) { this._err('head', e); return null; }
    }
    pill() {
        try {
            const m = this._model();
            if (!m.g || m.where === 'cluster' || this._route(false).r !== 'own') return null;
            return pillOf(m.g);
        } catch (e) { this._err('pill', e); return null; }
    }
    fields() {
        try {
            const m = this._model();
            if (!m.g || m.where === 'cluster' || this._route(false).r !== 'woc') return null;
            return fieldsOf(m.g);
        } catch (e) { this._err('fields', e); return null; }
    }
    route(page) { try { return this._route(!!page); } catch (e) { this._err('route', e); return { r: 'none', why: 'error' }; } }
    /** The model now (the tests): { on, where, tol, g, raw }. */
    model() { return this._model(); }

    /** A drive's start or end from an engine (both send the same drive: the second start and the second end go). */
    drive(ev) {
        try {
            if (ev === 'start') {
                if (this.trip) return;
                const v = this.view();
                this.trip = { base: v && v.counts ? JSON.parse(JSON.stringify(v.counts)) : null, n: 0, a: 0, r: 0, shown: 0, tickets: 0, fast: 0, fault: false, faultShown: false };
                if (this.cur) this.cur.max = 'n';
                this.fault = null;
                return;
            }
            if (typeof ev === 'string' && ev.indexOf('end') === 0 && this.trip) this._tripEnd(ev.slice(4) || 'end');
        } catch (e) { this._err('drive', e); }
    }

    /* ---------------- settings, timer ---------------- */

    _settings(first) {
        const c = this.cfg();
        if (first || c.where !== this.whereLogged) {
            this.whereLogged = c.where;
            this._say('info', 'cams: show ' + (c.where === 'cluster' ? 'cluster' : c.where === 'hud' ? 'HUD' : 'cluster and HUD'));
        }
        if (c.on && !this.stopped) this._timerOn();
        else {
            this._timerOff();
            try { if (this.extras) this.extras.remove(); } catch (e) { this._err('extras', e); }
        }
        this.m = null;
    }
    _timerOn() {
        if (this.timer) return;
        try {
            this.timer = this.setInterval(() => { try { this._tick(); } catch (e) { this._err('tick', e); } }, MODEL_MS);
            if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
        } catch (e) { this.timer = null; this._err('timer', e); }
    }
    _timerOff() {
        if (!this.timer) return;
        try { this.clearInterval(this.timer); } catch (e) { /* gone */ }
        this.timer = null;
        this.lastTick = null;
    }

    /** The 250 ms timer (only while camsOn): the model, the route and its line, the file, the drive's counts. */
    _tick() {
        if (this.stopped) return;
        const t = this.mono();
        const m = this._model();
        const dt = this.lastTick === null || t < this.lastTick ? 0 : Math.min(1000, t - this.lastTick);
        this.lastTick = t;
        const st = m.st || {};
        if (this.trip && isNum(st.speed) && st.speed >= FAULT_KMH) this.trip.fast += dt;
        // a toll ticket seen anew (it shows in the status from its 2 km on)
        const tk = st.sec && st.sec.ticket && st.sec.phase === 'in' ? st.sec : null;
        if (tk && this.trip && (!this.ticketWas || (isNum(tk.sinceS) && tk.sinceS < this.ticketWas.since))) this.trip.tickets++;
        this.ticketWas = tk ? { since: isNum(tk.sinceS) ? tk.sinceS : 0 } : null;
        const r = this._route(false);
        this._routeLog(r, t);
        if (this.extras) {
            // also while the file cannot be written and Maps on cluster could draw it: tried again, woc once it goes
            const f = (r.r === 'woc' || r.file) && m.g && m.where !== 'cluster' ? fieldsOf(m.g) : null;
            try { this.extras.put(f, t); } catch (e) { this._err('extras', e); }
        }
    }

    /* ---------------- the model ---------------- */

    _model() {
        const t = this.mono();
        if (this.m && t >= this.m.t && t - this.m.t < MODEL_MS) return this.m;
        const c = this.cfg();
        let st = null;
        if (this.cams) { try { st = this.cams.status(); } catch (e) { st = null; } }
        let block = !c.on || !this.cams;
        if (!block) {
            try { block = this.hooks.stage && this.hooks.stage() === 'P'; } catch (e) { block = false; }
            try { block = block || !!(this.hooks.demo && this.hooks.demo()); } catch (e) { /* not known */ }
        }
        const raw = block ? null : targetOf(st);
        let g = null;
        if (raw) {
            const key = [raw.kind, raw.phase, raw.cc, raw.lim, raw.len, raw.n].join('|');
            if (!this.cur || this.cur.key !== key) this._newTarget(key);
            const cur = this.cur;
            raw.id = cur.id;
            // the shown distance: only down for one target (a jump up of 2 steps that holds a second starts it again, M-7)
            if (isNum(raw.m)) {
                const s = step(raw.m);
                if (!isNum(cur.shown)) { cur.shown = s; cur.upAt = null; } else if (s >= cur.shown + 2 * stepOf(cur.shown)) {
                    if (cur.upAt === null || t < cur.upAt) cur.upAt = t;
                    else if (t - cur.upAt >= UP_HOLD_MS) { cur.shown = s; cur.upAt = null; }
                } else { cur.upAt = null; cur.shown = Math.min(cur.shown, s); }
                raw.shown = cur.shown;
            } else raw.shown = null;
            raw.speed = st && isNum(st.speed) ? st.speed : null;
            raw.v = raw.byAvg ? raw.avg : raw.speed;
            cur.code = tone(cur.code, raw.v, raw.lim, c.tol);
            raw.code = cur.code;
            if (!raw.ticket || raw.code !== 'n') {
                g = raw;
                cur.seen = true;
                if (raw.code === 'r' || (raw.code === 'a' && cur.max === 'n')) cur.max = raw.code;
            }
        } else if (this.cur) this._newTarget(null);
        this.m = { t, on: c.on, where: c.where, tol: c.tol, g, raw, st };
        return this.m;
    }
    /** The target followed changes (key null: none): the last one counted in the drive. */
    _newTarget(key) {
        const old = this.cur;
        if (old && old.seen && this.trip) { this.trip.shown++; this.trip[old.max]++; }
        if (key === null) { this.cur = null; return; }
        this.captures++;
        this.cur = { id: this.captures, key, shown: null, upAt: null, code: 'n', max: 'n', seen: false };
    }

    /* ---------------- the HUD's route ---------------- */

    _route(page) {
        const c = this.cfg();
        if (!c.on || c.where === 'cluster') return { r: 'off', why: c.on ? 'cluster' : 'off' };
        if (!page) {
            let motion = false;
            try { motion = (this.hooks.stage && this.hooks.stage() === 'P') || !!(this.hooks.demo && this.hooks.demo()); } catch (e) { motion = false; }
            if (motion) return { r: 'off', why: 'motion' };
        }
        let map = null, fresh = false, hudState = '';
        try {
            const wz = this.hooks.waze ? this.hooks.waze() : null;
            const st = wz && wz.st;
            fresh = !!st && isNum(wz.stAt) && wz.stAt > 0 && this.mono() - wz.stAt <= WOC_FRESH_MS && this.mono() >= wz.stAt - 1000;
            map = st && st.map ? st.map : null;
            hudState = st && st.hud && typeof st.hud.state === 'string' ? st.hud.state : '';
        } catch (e) { map = null; }
        const onHud = !!(fresh && map && map.hud === 1 && (map.hud_why === '' || map.hud_why === 'shared'));
        const hudCam = map && typeof map.hud_cam === 'string' ? map.hud_cam : null;
        // Maps on cluster draws only what the file says: it keeps the camera while its copy is fresh; a write that
        // failed once and works on the next tick moves nothing (down(): structural codes at once, else past the ttl)
        const ex = this.extras;
        const code = ex && typeof ex.down === 'function' ? ex.down(this.mono()) : ex && typeof ex.code === 'function' ? ex.code() : null;
        const wocCan = onHud && hudCam !== null && hudCam !== 'no_room';
        if (wocCan && !code) return { r: 'woc', hudCam };
        // file: the writer's code while Maps on cluster could draw it (the file is tried again while a camera shows)
        const file = wocCan ? code : null;
        let h = null;
        try { h = this.hooks.hud ? this.hooks.hud() : null; } catch (e) { h = null; }
        if (h && h.ok) return { r: 'own', name: h.name || '', id: h.id || '', file };
        if (h && h.why === 'wocHeld') {   // 0.34 smart HUD: our engine yields to Maps on cluster's map; never a second HUD client
            // the map coming: route_soon, no_picture (just On, no frame yet), or no_renderer while the HUD state is 'starting'
            // (just On: the new HUD feed's link to the render is not up yet); a render away for long ('error') is a lost map
            const coming = !!map && (map.hud_why === 'route_soon' || map.hud_why === 'no_picture' || (map.hud_why === 'no_renderer' && hudState === 'starting'));
            const why = code === 'foreign' || code === 'notdir' ? 'foreign' : file ? 'write'
                : onHud && hudCam === 'no_room' ? 'noRoom'
                : onHud || coming ? 'smart' : 'mapLost';
            return { r: 'none', why, hudCam, file };
        }
        let why = 'nowhere';
        if (code === 'foreign' || code === 'notdir') why = 'foreign';
        else if (file) why = 'write';
        else if (onHud && hudCam === null) why = 'oldWoc';
        else if (h && h.why === 'navOff') why = 'navOff';
        return { r: 'none', why, hudCam, file };
    }
    _routeLog(r, t) {
        if (r.r === 'off') return;
        const line = r.r === 'woc' ? 'cams: HUD: Maps on cluster' : r.r === 'own' ? 'cams: HUD: own layout ' + (r.name || '?') : 'cams: HUD: none (' + r.why + ')';
        if (line === this.routeLogged) return;
        if (this.routeLogAt !== null && t >= this.routeLogAt && t - this.routeLogAt < ROUTE_LOG_MS) return;
        this.routeLogged = line; this.routeLogAt = t;
        this._say('info', line);
    }

    /* ---------------- the card «КАМЕРЫ НЕ РАБОТАЮТ» ---------------- */

    /** 'pos' | 'base' when the card is due now (see the top), else null. */
    _faultDue(m, now) {
        if (!m.on || m.where === 'hud' || !this.trip || this.trip.fast < FAULT_DRIVE_MS || !this.cams) return null;
        let v = this.viewObj;
        if (!v || this.viewAt === null || now < this.viewAt || now - this.viewAt >= 1000) { v = this.view(); this.viewObj = v; this.viewAt = now; }
        if (!v) return null;
        const p = v.pos || {};
        if (POS_BAD.indexOf(p.state) >= 0 || (p.state === 'skipped' && !p.joined)) return 'pos';
        if (v.data && v.data.src === 'none') return 'base';
        return null;
    }
    _faultNote(what) {
        const w = W[this.lang()] || W.en;
        return { kind: 'cam', red: false, tone: '', head: w.fault, title: what === 'base' ? w.noBase : w.noPos, sub: w.faultSub, sign: 0, bar: 0, code: 'a', ahead: false, fault: true };
    }

    /* ---------------- the drive's line ---------------- */

    _tripEnd(why) {
        const T = this.trip;
        this.trip = null;
        if (!T) return;
        if (this.cur && this.cur.seen) { T.shown++; T[this.cur.max]++; this.cur.seen = false; this.cur.max = 'n'; }
        const v = this.view();
        const c = v && v.counts ? v.counts : null, b = T.base;
        const d = (k) => (c && b && isNum(c[k]) && isNum(b[k]) ? Math.max(0, c[k] - b[k]) : 0);
        const dk = (k) => (c && b && c.kinds && b.kinds && isNum(c.kinds[k]) && isNum(b.kinds[k]) ? Math.max(0, c.kinds[k] - b.kinds[k]) : 0);
        const w = d('warned'), l = d('lost'), n = d('parallel'), t = T.tickets, rd = d('routeDrop');
        this.fault = null;
        if (w + l + n + t <= 0 && !T.fault) return;
        this._say('info', 'cams trip: ' + w + ' warnings (fixed ' + dk('fixed') + ', red-light ' + dk('red') + ', section ' + dk('section') + ', zone ' + dk('zone') + ', mobile ' + dk('mobile') +
            '; amber ' + T.a + ', red ' + T.r + '), ' + d('passed') + ' passed, ' + l + ' lost, ' + n + ' parallel' + (rd ? ', ' + rd + ' route-drop' : '') + (t ? ', ticket ' + t : '') +
            (T.fault ? ', fault' : ''));
        return why;
    }

    /* ---------------- the developer details ---------------- */

    diag() {
        try {
            if (!this.cams) return 'Cams: did not start (see the log)';
            const c = this.cfg(), v = this.view() || {};
            const parts = ['Cams: ' + (c.on ? 'on' : 'off') + ' (' + c.where + ')'];
            const p = v.pos || {};
            const hz = p.src && p.hz && isNum(p.hz[p.src]) ? ' ' + p.hz[p.src].toFixed(1) + '/s ' + p.src : '';
            parts.push('position ' + (p.state || '?') + hz + (p.joined ? ' joined' : '') + (p.retried ? ' retried' : '') + (p.state === 'quiet' && isNum(p.ageS) ? ' ' + p.ageS + ' s' : ''));
            const d = v.data || {};
            parts.push('base ' + (d.src || 'none') + (d.set ? ' ' + d.set : '') + (isNum(d.serial) ? ' #' + d.serial : '') + (isNum(d.rows) && d.rows ? ' ' + d.rows : '') +
                (d.built ? ', built ' + String(d.built).slice(0, 10) : '') + (d.note ? ', ' + d.note : ''));
            const dl = v.dl || {};
            const iso = (ms) => { try { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); } catch (e) { return '?'; } };
            parts.push('sync ' + (dl.state || '?') + (dl.why ? ' ' + dl.why : '') + (isNum(dl.checked) ? ' ' + iso(dl.checked) : ''));
            const r = this._route(true);
            parts.push('HUD ' + r.r + (r.r === 'woc' ? ' (hud_cam ' + r.hudCam + ')' : r.r === 'own' ? ' ' + r.name : r.r === 'none' ? ' (' + r.why + ')' : ''));
            const m = this._model();
            const st = m.st || {};
            const now = m.g ? m.g.kind + ' ' + m.g.code : st.sec && st.sec.ticket ? 'ticket' : 'none';
            parts.push('now ' + now + (this.trip && this.trip.fault ? ' fault' : ''));
            const T = this.trip;
            if (T) {
                const live = this.cur && this.cur.seen ? 1 : 0, mx = live ? this.cur.max : null;
                parts.push('this drive ' + (T.shown + live) + ' (' + (T.n + (mx === 'n' ? 1 : 0)) + ' n, ' + (T.a + (mx === 'a' ? 1 : 0)) + ' a, ' + (T.r + (mx === 'r' ? 1 : 0)) + ' r)');
            } else parts.push('no drive');
            let rss = null;
            try { rss = this.memoryUsage().rss; } catch (e) { rss = null; }
            parts.push('rss ' + (isNum(rss) ? Math.round(rss / 1048576) + ' MB' : '-') + ', load ' + (isNum(d.loadMB) ? '+' + d.loadMB.toFixed(1) + ' MB' : '-'));
            return parts.join(' · ');
        } catch (e) { return 'Cams: ' + (e && e.message || e); }
    }

    /* ---------------- «Показать на приборке» ---------------- */

    /** The five steps (alerts_demo.js opts.steps): [{ id, from, to, note }], the notes made by the same words as a real one. */
    demoNotes(lang) {
        const l = lang === 'ru' || lang === 'en' ? lang : this.lang();
        const P = (o) => Object.assign({ kind: 'point', type: 'fixed', phase: 'ahead', lim: 60, len: 0, avg: null, ticket: false, unofficial: false, dr: 0, warn: 1000 }, o);
        const n = (g) => { g.shown = g.m; return noteOf(g, l); };
        return [
            { id: 'point', from: 0, to: 4500, note: n(P({ m: 350, speed: 56, code: 'n' })) },
            { id: 'amber', from: 5500, to: 10000, note: n(P({ m: 200, speed: 64, code: 'a' })) },
            { id: 'red', from: 11000, to: 15500, note: n(P({ m: 80, speed: 72, code: 'r' })) },
            { id: 'avg', from: 16500, to: 21000, note: n(P({ kind: 'avg', type: 'average_section', phase: 'inside', lim: 130, m: 4200, len: 7000, avg: 134, speed: 134, code: 'a' })) },
            { id: 'redLight', from: 22000, to: 26500, note: n(P({ type: 'red_light', lim: 0, m: 120, warn: 300, speed: 45, code: 'n' })) },
        ];
    }

    /* ---------------- the log ---------------- */

    _say(level, msg) { try { if (this.log) (this.log[level] || this.log.info).call(this.log, msg); } catch (e) { /* no log */ } }
    _err(where, e) {
        const k = 'e:' + where, t = this.mono();
        this._errAt = this._errAt || {};
        if (this._errAt[k] !== undefined && t >= this._errAt[k] && t - this._errAt[k] < 600000) return;
        this._errAt[k] = t;
        this._say('warn', 'cams: show ' + where + ': ' + (e && e.code || (e && e.name) || 'error'));
    }
}

CamsShow.step = step;
CamsShow.stepOf = stepOf;
CamsShow.dist = dist;
CamsShow.len = len;
CamsShow.tone = tone;
CamsShow.targetOf = targetOf;
CamsShow.noteOf = noteOf;
CamsShow.headLine = headLine;
CamsShow.pillOf = pillOf;
CamsShow.fieldsOf = fieldsOf;
CamsShow.W = W;
CamsShow.SHOW_MS = SHOW_MS;
CamsShow.MODEL_MS = MODEL_MS;
CamsShow.FAULT_MS = FAULT_MS;
CamsShow.URGENT_M = URGENT_M;
module.exports = CamsShow;
