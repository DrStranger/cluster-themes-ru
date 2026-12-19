'use strict';
/**
 * page_recorder.js - More > Recorder («Самописец», Cat Clusters 0.29.0): the trip recorder's tile and its view.
 * Views as in page_views.js ({ title, hint, draw, open, leave, shown }); page.js loads this file with care (a broken
 * file never stops the page: its tile then says "did not start").
 *
 *   tiles(p)       More's 10th tile, after Demo: its value line is the first that applies of: no recorder, off,
 *                  cannot write, recording, no server, all sent (when), waiting for the car (0.36: the recording's
 *                  state only; the server's problems are «Сервер»'s tile, page_server.js)
 *   VIEWS.rec      the view: left RECORDING (the switch "Record trips", the state, what the flash holds, warnings),
 *                  right SENDING (the row «Сервер ›» with «Сервер»'s line: it opens «Сервер», the upload's state,
 *                  "Send now"), "Erase all"
 *   VIEWS.server   page_server.js's view «Сервер» (0.36: the address, the pairing code, «Подключить заново» and
 *                  «Отключить» moved there), merged here so that page.js, which merges this file's views, opens it
 *   devLine(p)     one line for the developer mode's «Общее» (English; never the key, the host or a position), with
 *                  the GPS watch breaker's state (view().watch: 'hung' now, or 'skipped' after a hang last run)
 *
 * What it reads: p.rec.view() (shared/recorder.js view(): { on, autoStart, rec, why, full, trip, gps, store, up }),
 * the kit store's "recOn" (p.kget / p.kset: it belongs to neither engine) and the engines' own speed (hud.js _moving(),
 * 3 km/h). What it calls: sendNow(), wipe() (0.36: setHost, forget, reconnect and pageOpen are «Сервер»'s,
 * page_server.js). The view never changes what view() returns (it may be frozen) and writes nothing to disk itself.
 * Every recorder call is guarded: a throw or a rejection is logged once and the page goes on.
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const S = require('./page_style');
// «Сервер» (0.36), loaded with care: a broken file leaves «Самописец» as it is, with no row to open it
let SV = null;
try { SV = require('./page_server'); } catch (e) { SV = null; }

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;            // the body
const CW = (BW - 24) / 2, XR = X + CW + 24;      // two columns, as "Car and units"
const C = S.C;
const MB = 1048576;
const BTN_Y = 484;                               // the buttons' row (as the developer view's)
// up.state: the states in which "Send now" can't do anything
const NO_SEND = ['none', 'noserver', 'offline', 'hotspot', 'notrouted', 'clock', 'pairing', 'refused'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------------- the recorder, guarded ---------------- */
/** A call's failure is logged once per method and kind (never the arguments: the typed address stays out of the log). */
function oops(p, what, e) {
    const seen = p._recOops || (p._recOops = {});
    const key = what + ':' + (e && e.name || typeof e);
    if (seen[key]) return;
    seen[key] = true;
    try { p.ctx.log.warn('page: recorder ' + what + ': ' + (e && e.message || e)); } catch (x) { /* no log */ }
}
/** rec[name](...args), or undefined when there is no recorder, no such method, or it throws. */
function call(p, name) {
    const r = p.rec;
    if (!r || typeof r[name] !== 'function') return undefined;
    try { return r[name].apply(r, Array.prototype.slice.call(arguments, 2)); } catch (e) { oops(p, name, e); return undefined; }
}
/** The same for a call that may give a promise: a promise that never rejects. */
function later(p, name) {
    const args = Array.prototype.slice.call(arguments);
    let out;
    try { out = Promise.resolve(call.apply(null, args)); } catch (e) { out = Promise.resolve(undefined); }
    return out.catch((e) => { oops(p, name, e); return undefined; });
}
/** The recorder's view (null: no recorder, it could not say, or it says it did not start). */
function viewOf(p) {
    const v = call(p, 'view');
    return v && typeof v === 'object' && v.started !== false ? v : null;
}
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : 0);
const storeOf = (v) => (v && v.store && typeof v.store === 'object' ? v.store : {});
const upOf = (v) => (v && v.up && typeof v.up === 'object' ? v.up : {});
const hostOf = (v) => { const h = upOf(v).host; return typeof h === 'string' && h ? h : ''; };
const recOn = (p) => p.kget('recOn') === true;

/* ---------------- words ---------------- */
function mb(bytes) { return PT.num(num(bytes) / MB, 1); }
function trips(n) { return PT.N(num(n), '{0} trip', '{0} trips'); }
const two = (n) => (n < 10 ? '0' : '') + n;
/** A trip's time so far: 4:05, 1:02:09. */
function clockOf(secs) {
    const s = Math.max(0, Math.floor(num(secs))), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + two(m) : String(m)) + ':' + two(s % 60);
}
/** "today at 14:05", "yesterday at 14:05", "12.12 at 14:05" in the car's local time (p.clock, shared/car_clock.js: the
 *  head unit's own clock is UTC); while that is not known, the day alone by UTC ("today", "12.12"): never a wrong hour.
 *  '' for no time. No Intl or toLocale*String: the car's Node 8 has no time zones. */
function when(p, ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '';
    const c = p.clock;
    const off = (t) => { let o = null; try { o = c && typeof c.offset === 'function' ? c.offset(t) : null; } catch (e) { o = null; } return typeof o === 'number' && isFinite(o) ? o : null; };
    const now = Date.now(), oa = off(ms), ob = off(now), known = oa !== null && ob !== null;
    const a = new Date(ms + (known ? oa : 0) * 60000), b = new Date(now + (known ? ob : 0) * 60000);
    const day = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const hm = two(a.getUTCHours()) + ':' + two(a.getUTCMinutes()), days = Math.round((day(b) - day(a)) / 86400000);
    const date = PT.lang() === 'ru' ? two(a.getUTCDate()) + '.' + two(a.getUTCMonth() + 1) : MON[a.getUTCMonth()] + ' ' + a.getUTCDate();
    if (!known) return days === 0 ? L('today') : days === 1 ? L('yesterday') : date;
    if (days === 0) return L('today at {0}', hm);
    if (days === 1) return L('yesterday at {0}', hm);
    return L('{0} at {1}', date, hm);
}
/** The six digits as "482 193". */
function codeText(c) {
    const s = String(c == null ? '' : c).replace(/\s+/g, '');
    return /^\d{6}$/.test(s) ? s.slice(0, 3) + ' ' + s.slice(3) : s;
}

/** The tile's line: { text, warn } (design 8.2, the first that applies). */
function tileLine(p, v) {
    if (!p.rec || !v) return { text: L('did not start'), warn: true };
    if (!recOn(p)) return { text: L('off'), warn: false };
    const st = storeOf(v), up = upOf(v), size = mb(st.bytes);
    if (v.rec === 'error') return { text: L('cannot write'), warn: true };
    if (v.rec === 'rec') return { text: L('recording · {0} MB', size), warn: false };
    if (up.state === 'noserver') return { text: L('no server · {0} MB', size), warn: false };
    if (num(st.unsentSegs) === 0 && when(p, st.lastSentAt)) return { text: L('sent · {0}', when(p, st.lastSentAt)), warn: false };
    return { text: L('waiting for the car · {0} MB', size), warn: false };
}
/** The left column's state line (24 bold): { text, warn }. */
function recLine(p, v) {
    if (!p.rec || !v) return { text: L('The recorder did not start'), warn: true };
    if (v.rec === 'error') return { text: v.why === 'no_space' ? L('Cannot record: no space') : L('Cannot record: flash error'), warn: true };
    if (!recOn(p) || v.rec === 'off') return { text: L('Not recording'), warn: false };
    if (v.rec === 'rec') return { text: L('Recording · {0}', clockOf(v.trip && v.trip.secs)), warn: false };
    return { text: L('Waiting for the car'), warn: false };
}
/** The upload's line (design 8.3 table, R6): { text, warn }. */
function upLine(p, v) {
    const up = upOf(v), st = storeOf(v), host = hostOf(v);
    switch (up.state) {
        case 'noserver': return { text: L('No server set: the trips wait on the flash'), warn: false };
        case 'offline': return { text: L('No internet: sending when it comes'), warn: false };
        case 'hotspot': return { text: L('Hotspot not found: Store › Wi-Fi › Search'), warn: true };
        case 'notrouted': return { text: L('Internet is there, but not for Cat Clusters: update it in the Store'), warn: true };
        case 'clock': return { text: L('Waiting for the exact time'), warn: false };
        case 'dns': return { text: L('Cannot find {0}', host), warn: true };
        case 'tls': return { text: L('The server\'s certificate did not fit'), warn: true };
        case 'refused': return { text: L('The server did not accept the car'), warn: true };
        case 'full': return { text: L('No space on the server'), warn: true };
        case 'pairing':
            // the server answered /pair with an error (a wrong address, the server down) or too many waiting pairings
            if (up.why === 'error') return { text: up.http ? L('Server error {0}: trying again later', up.http) : L('The server does not answer: trying again later'), warn: true };
            if (up.why === 'busy') return { text: L('Too many pairing requests on the server'), warn: true };
            return { text: L('Waiting for approval on the server'), warn: false };
        case 'sending': return { text: L('Sending… {0} of {1}', num(up.sent), num(up.total)), warn: false };
        case 'retry': return { text: up.http ? L('Server error {0}: trying again later', up.http) : L('The server does not answer: trying again later'), warn: true };
        case 'idle': {
            // the queue is empty: when the last one went, if ever
            const at = when(p, st.lastSentAt || up.lastAt);
            return { text: at ? L('All sent · {0}', at) : L('Nothing to send'), warn: false };
        }
        default: return { text: L('Sending is not available'), warn: false };
    }
}
/* ---------------- the view ---------------- */
const rec = {
    title: () => L('Recorder'),
    hint: () => L('Records the sensors and GPS of every drive and sends them to your server when iDrive has internet.'),
    draw(p, cv, v) {
        const view = viewOf(p), st = storeOf(view), up = upOf(view), on = recOn(p), there = !!(p.rec && view);
        // left: what is recorded and kept
        p.label(cv, X, 78, L('RECORDING'), CW);
        let y = p.toggleRow(cv, X, 92, CW, L('Record trips'), on, () => p.kset('recOn', !on), 'set:recOn');
        const rl = recLine(p, view);
        p.tx(cv, rl.text, X, y + 30, 24, rl.warn ? C.amber : C.text, { font: 'bold', maxW: CW });
        y += 46;
        if (there) {
            y = p.note(cv, X, y + 10, L('On the flash: {0} of {1} MB · {2}', mb(st.bytes), mb(st.cap), trips(st.trips)), CW, { lines: 2 });
            if (view.full) y = p.note(cv, X, y + 6, L('The flash is full: erasing the oldest unsent trips'), CW, { color: C.amber, lines: 2 });
            const auto = p.sitem('autoStart') ? p.sget('autoStart') !== false : view.autoStart !== false;
            if (on && !auto) y = p.note(cv, X, y + 6, L('Records only while Cat Clusters is open: turn on "Start with the car"'), CW, { color: C.amber, lines: 2 });
            if (view.gps === 'none') p.note(cv, X, y + 6, L('No GPS from the car: recording without it'), CW, { lines: 2 });
        }
        // right: where it goes; the server itself is «Сервер»'s (0.36): its line here, a press opens it
        p.label(cv, XR, 78, L('SENDING'), CW);
        let ry = 92;
        if (SV) {
            let warn = false, line = '';
            try { line = SV.tileValue(p); warn = SV.tileWarn(p); } catch (e) { line = ''; }
            ry = p.pickRow(cv, XR, ry, CW, L('Server'), line, () => SV.open(p), 'rec:server', null, { color: warn ? C.amber : C.text });
        }
        const ul = there ? upLine(p, view) : { text: L('Sending is not available'), warn: false };
        p.tx(cv, ul.text, XR, ry + 30, 24, ul.warn ? C.amber : C.text, { font: 'bold', maxW: CW });
        // the buttons: Send now, then Erase all
        const can = there && NO_SEND.indexOf(up.state || 'none') < 0 && (num(st.unsentSegs) > 0 || !!view.trip);
        p.button(cv, XR, BTN_Y, CW, 64, L('Send now'), () => { call(p, 'sendNow'); p.kick(); }, 'rec:send', { primary: true, disabled: !can });
        const segs = num(st.segs);
        S.danger(p, cv, X, BTN_Y, 300, 64, L('Erase all'), () => p.ask({
            title: L('Erase all trips on the flash?'),
            lines: [L('{0} MB, {1}. What is already on the server stays there.', mb(st.bytes), trips(st.trips))],
            yes: L('Erase'), no: L('Cancel'),
            run: () => { later(p, 'wipe').then(() => p.kick()); },
        }), 'rec:wipe', { disabled: !there || segs <= 0 });
    },
};

/* ---------------- More's 10th tile (after Demo), and the developer's line ---------------- */
function tiles(p) {
    const t = tileLine(p, viewOf(p));
    return [{ id: 'rec', icon: 'rec', title: L('Recorder'), value: t.text, warn: t.warn, run: () => p.open({ v: 'rec' }) }];
}
/** The developer mode's «Общее»: car id, the states, the queue, the cap, the last HTTP status, GPS. Picked field by field. */
function devLine(p) {
    if (!p.rec) return 'Recorder: did not start (see the log)';
    const v = viewOf(p);
    if (!v) return 'Recorder: no view (did not start)';
    const st = storeOf(v), up = upOf(v), car = typeof p.rec.carId === 'string' && /^[a-z0-9-]{1,40}$/.test(p.rec.carId) ? p.rec.carId : '-';
    const n = (x) => (typeof x === 'number' && isFinite(x) ? String(x) : '-');
    const word = (x) => (typeof x === 'string' && /^[a-z_]{1,16}$/.test(x) ? x : '-');
    const bad = typeof st.segs === 'number' && typeof st.unsentSegs === 'number' ? st.segs - st.unsentSegs : undefined;
    return 'Recorder: ' + car + ' · ' + (recOn(p) ? 'on' : 'off') + ' · rec ' + word(v.rec) + (v.why ? ' (' + word(v.why) + ')' : '') + ' · up ' + word(up.state) + (up.why ? ' (' + word(up.why) + ')' : '') +
        ' · q ' + n(st.unsentSegs) + ' sent ' + n(st.sentSegs) + ' bad ' + n(bad) + ' lost ' + n(st.lostSegs) +
        ' · ' + (num(st.bytes) / MB).toFixed(1) + ' of ' + (num(st.cap) / MB).toFixed(1) + ' MiB · HTTP ' + n(up.http) + ' · GPS ' + word(v.gps) +
        // the GPS watch breaker (recorder.js): an init that never settled holds the one native queue until a restart
        (v.watch === 'hung' ? ' · GPS watch hung: engine units, nav, warnings wait until a restart' : v.watch === 'skipped' ? ' · GPS watch hung last run: not watched' : '');
}

const VIEWS = { rec };
if (SV && SV.VIEWS && SV.VIEWS.server) VIEWS.server = SV.VIEWS.server;
module.exports = { VIEWS, tiles, devLine, tileLine, recLine, upLine, when, codeText, clockOf };
