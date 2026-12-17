'use strict';
/**
 * page_recorder.js - More > Recorder («Самописец», Cat Clusters 0.29.0): the trip recorder's tile and its view.
 * Views as in page_views.js ({ title, hint, draw, open, leave, shown }); page.js loads this file with care (a broken
 * file never stops the page: its tile then says "did not start").
 *
 *   tiles(p)       More's 10th tile, after Demo (before Checks and All settings): its value line is the first that applies of: no recorder, off,
 *                  cannot write, a server problem, recording, no server, all sent (when), waiting for the car
 *   VIEWS.rec      the view: left RECORDING (the switch "Record trips", the state, what the flash holds, warnings),
 *                  right SENDING (the server row, the upload's state, the pairing code, "Send now"), "Erase all"
 *   devLine(p)     one line for Checks > Developer details (English; never the key, the host or a position), with
 *                  the GPS watch breaker's state (view().watch: 'hung' now, or 'skipped' after a hang last run)
 *
 * What it reads: p.rec.view() (shared/recorder.js view(): { on, autoStart, rec, why, full, trip, gps, store, up }),
 * the kit store's "recOn" (p.kget / p.kset: it belongs to neither engine) and the engines' own speed (hud.js _moving(),
 * 3 km/h: the server's address is typed only parked). What it calls: rec.setHost(text) after the head unit's keyboard
 * (ctx.spell, kit/runtime/speller.js), forget(), sendNow(), reconnect() (a new key for the same server, no typing),
 * wipe(), pageOpen(bool) as the view opens and closes, or the screen hides and shows again with it on top. The view
 * never changes what view() returns (it may be frozen) and writes nothing to disk itself.
 * Every recorder call is guarded: a throw or a rejection is logged once and the page goes on.
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');

const L = PT.L;
const X = 292, X1 = 1584, BW = X1 - X;          // the body
const CW = (BW - 24) / 2, XR = X + CW + 24;      // two columns, as "Car and units"
const C = { text: '#eef2f8', dim: '#8a96a8', amber: '#f0a830', blueHi: '#5aa2ff', white: '#ffffff' };
const MB = 1048576;
const BTN_Y = 484;                               // the buttons' row (as Checks)
// up.state: the states in which "Send now" can't do anything; those in which the server is set but not reached
const NO_SEND = ['none', 'noserver', 'offline', 'hotspot', 'notrouted', 'clock', 'pairing', 'refused'];
const NO_NET = ['offline', 'hotspot', 'notrouted'];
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
function pageOpen(p, on) { call(p, 'pageOpen', !!on); }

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
    if (['refused', 'tls', 'full'].indexOf(up.state) >= 0) return { text: L('server · problem · {0} MB', size), warn: true };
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
/** What the server row's note says after the keyboard (design 8.3): the setHost refusal or the keyboard's failure. */
const MSG = {
    keyboard: () => L('The iDrive keyboard did not open'),
    latin: () => L('Type the address in Latin letters'),
    format: () => L('This does not look like a site address'),
    https: () => L('The address needs https'),
    none: () => L('Sending is not available'),
};
const msgOf = (k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(MSG, k) ? MSG[k]() : '');

/** The car moves (either engine's own data, 3 km/h as kit/runtime/parked.js; the demo drive never counts). */
function moving(p) {
    return p.live.some((e) => { try { return !!(e.hud._moving && e.hud._moving()); } catch (x) { return false; } });
}

/* ---------------- the server's address ---------------- */
/** The head unit's keyboard, then rec.setHost(text); v keeps the answer for the note (v.msg). Parked only. */
function typeHost(p, v) {
    if (!p.rec || moving(p)) { p.kick(); return; }
    const seq = v.spellSeq = (v.spellSeq || 0) + 1;
    v.msg = null;
    let asked;
    try {
        asked = typeof p.ctx.spell === 'function' ? Promise.resolve(p.ctx.spell(L('Server address'))) : Promise.reject(new Error('no keyboard in this kit'));
    } catch (e) { asked = Promise.reject(e); }
    asked.then((text) => {
        if (seq !== v.spellSeq) return undefined;
        // left without typing (or only spaces): nothing happens
        if (text == null || !String(text).trim()) return undefined;
        return later(p, 'setHost', String(text)).then((r) => {
            if (seq !== v.spellSeq) return;
            v.msg = r && r.ok === true ? null : r && msgOf(r.why) ? r.why : r ? 'format' : 'none';
        });
    }, (e) => {
        if (seq !== v.spellSeq) return;
        oops(p, 'keyboard', e);
        v.msg = 'keyboard';
    }).then(() => p.kick(), () => p.kick());
}
/** The server row: the keyboard (no server yet), or Another address / Disconnect (asked first). */
function serverRow(p, v) {
    if (!p.rec || moving(p)) { p.kick(); return; }
    const host = hostOf(viewOf(p));
    if (!host) { typeHost(p, v); return; }
    p.pick({
        title: L('Server'), value: null,
        options: [['other', L('Another address')], ['forget', L('Disconnect from the server')]],
        set: (x) => {
            if (x === 'other') { typeHost(p, v); return; }
            if (x !== 'forget') return;
            p.ask({
                title: L('Disconnect from the server {0}?', host),
                lines: [L('The trips stay on the flash. To send again, set the server and confirm the code.')],
                yes: L('Disconnect'), no: L('Cancel'),
                run: () => { v.msg = null; later(p, 'forget').then(() => p.kick()); },
            });
        },
    });
}

/* ---------------- the view ---------------- */
const rec = {
    title: () => L('Recorder'),
    hint: () => L('Records the sensors and GPS of every drive and sends them to your server when iDrive has internet.'),
    open(p) { pageOpen(p, true); },
    // (an address typed and confirmed still goes to the recorder: the keyboard covers the page, nothing leaves under it)
    leave(p, v) { v.msg = null; pageOpen(p, false); },
    /** page.js: the app's screen hid or showed again with this view on top. */
    shown(p, v, on) { pageOpen(p, on); },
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
        // right: where it goes
        p.label(cv, XR, 78, L('SENDING'), CW);
        const host = hostOf(view), stopped = !moving(p);
        // (no recorder: the row is no place to press, and says nothing of typing)
        let ry = p.pickRow(cv, XR, 92, CW, L('Server'), host || L('not set'), there ? () => serverRow(p, v) : null, 'rec:server', null, { color: host ? C.blueHi : C.dim });
        const msg = !stopped ? L('Parked only') : msgOf(v.msg);
        if (there) ry = p.note(cv, XR, ry + 18, msg || L('Type it once in Latin letters: only the site name, no passwords.'), CW, { color: msg ? C.amber : C.dim, lines: 2 });
        const ul = there ? upLine(p, view) : { text: L('Sending is not available'), warn: false };
        p.tx(cv, ul.text, XR, ry + 30, 24, ul.warn ? C.amber : C.text, { font: 'bold', maxW: CW });
        ry += 46;
        // pairing: the code to accept on the server's page (its address with a port or a path, when the uploader says it)
        const page = typeof up.url === 'string' && up.url ? up.url : host;
        if (there && up.state === 'pairing' && up.code) {
            p.label(cv, XR, ry + 34, L('CODE FOR THE SERVER'), CW);
            p.tx(cv, codeText(up.code), XR, ry + 90, 44, C.white, { font: 'bold', maxW: CW, spacing: 4 });
            p.note(cv, XR, ry + 124, L('Open {0} on your phone and press "Accept" next to this code', page), CW, { lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'off') {
            p.note(cv, XR, ry + 12, L('The server takes no new cars'), CW, { color: C.amber, lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'error') {
            // /pair failed (404, 401, 5xx, no answer): most often an address with more than the site's name
            p.note(cv, XR, ry + 12, L('Check the address: only the site name, e.g. rec.example.com'), CW, { lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'busy') {
            // 429: junk pairings hold the server's places (the status line says it)
            p.note(cv, XR, ry + 12, L('Reject the extra ones on the server\'s "Cars and pairing" page'), CW, { lines: 2 });
        } else if (there && up.state === 'pairing') {
            // no code yet: the pairing window closed on the server (why 'closed'), or not asked yet
            p.note(cv, XR, ry + 12, L('Open {0} on your phone and press "Open pairing": the code shows here', page), CW, { lines: 2 });
        } else if (there && host && up.paired === false && NO_NET.indexOf(up.state) >= 0) {
            p.note(cv, XR, ry + 12, L('The code shows when iDrive has internet'), CW, { lines: 2 });
        }
        // the buttons: Send now (Connect again when the server refused the car's key), then Erase all
        const bw = CW;
        if (there && up.state === 'refused' && typeof p.rec.reconnect === 'function') {
            p.button(cv, XR, BTN_Y, bw, 64, L('Connect again'), () => { v.msg = null; later(p, 'reconnect').then(() => p.kick()); }, 'rec:send', { primary: true });
        } else {
            const can = there && NO_SEND.indexOf(up.state || 'none') < 0 && (num(st.unsentSegs) > 0 || !!view.trip);
            p.button(cv, XR, BTN_Y, bw, 64, L('Send now'), () => { call(p, 'sendNow'); p.kick(); }, 'rec:send', { primary: true, disabled: !can });
        }
        const segs = num(st.segs);
        p.button(cv, X, BTN_Y, 300, 64, L('Erase all'), () => p.ask({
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
/** Checks > Developer details: car id, the states, the queue, the cap, the last HTTP status, GPS. Picked field by field. */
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
module.exports = { VIEWS, tiles, devLine, tileLine, recLine, upLine, when, codeText, clockOf };
