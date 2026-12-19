'use strict';
/**
 * page_server.js - «Сервер», the car's link to the owner's own server, as a tile line and a view (Cat Clusters 0.36).
 * The server gives the cameras their base (only to a paired car: shared/cams.js), takes the app's log after a trip and
 * the trips while «Самописец» records. Its rows were «Самописец»'s until 0.35 (page_recorder.js keeps the trips).
 *
 *   tileValue(p)   the line of More's tile «Сервер» (p: the Page, page.js): «не задан», «ждёт подтверждения · код …»,
 *                  «привязан», «не принял машину» (amber), «недоступен» (no recorder)
 *   tileWarn(p)    true when that line is amber (the server refused the car, or no recorder)
 *                  The server refused the car: the uploader's own 'refused' (in memory only, a while) or the cameras'
 *                  (shared/cams.js dl.state 'refused': kept on the flash over restarts until a new pairing or a 200).
 *   tile(p)        More's tile as page_recorder.js tiles() makes one: { id 'server', icon 'cog' (B5: its own), title, value, warn, run }
 *   open(p)        opens «Сервер»: true (false: no page to open it on)
 *   VIEWS.server   the view: left ADDRESS (the row «Сервер»: the address only while parked, the head unit's keyboard
 *                  on a press, parked only), the link's state, the pairing code; right WHAT IT GIVES, «Подключить
 *                  заново» (asked first unless the server refused the car), «Отключить» (red outline, asked first)
 *
 * What it reads: p.rec.view().up (shared/rec_upload.js view() through shared/recorder.js: state, host, url, paired,
 * code, why, http); p.cams.view().dl.state (shared/cams_show.js: the cameras' refusal); the engines' own speed (hud.js
 * _moving(), 3 km/h). What it calls: rec.setHost(text) after the keyboard (ctx.spell), rec.reconnect(), rec.forget(),
 * rec.pageOpen(bool) as the view opens, closes, hides and shows again (the uploader asks the server for a code only
 * while it is open). Every call guarded (page_recorder.js's).
 * Never a key in a line; the address only on the screen, parked; nothing of it in the log. Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const S = require('./page_style');

const L = PT.L;
const X = S.X, BW = S.BW;
const CW = (BW - 24) / 2, XR = X + CW + 24;      // two columns, as «Самописец»
const C = S.C;
const BTN_Y = 484;                               // the buttons' row (as «Самописец»)
const NO_NET = ['offline', 'hotspot', 'notrouted'];

function load(name) { try { return require(name); } catch (e) { return null; } }
/** page_recorder.js, asked at each use (it requires this file: no cycle at load time). */
function PR() { return load('./page_recorder'); }

/* ---------------- the recorder, guarded (page_recorder.js's own helpers when it loaded) ---------------- */
function oops(p, what, e) {
    const seen = p._srvOops || (p._srvOops = {});
    const key = what + ':' + (e && e.name || typeof e);
    if (seen[key]) return;
    seen[key] = true;
    try { p.ctx.log.warn('page: server ' + what + ': ' + (e && e.message || e)); } catch (x) { /* no log */ }
}
function call(p, name) {
    const r = p && p.rec;
    if (!r || typeof r[name] !== 'function') return undefined;
    try { return r[name].apply(r, Array.prototype.slice.call(arguments, 2)); } catch (e) { oops(p, name, e); return undefined; }
}
function later(p, name) {
    const args = Array.prototype.slice.call(arguments);
    let out;
    try { out = Promise.resolve(call.apply(null, args)); } catch (e) { out = Promise.resolve(undefined); }
    return out.catch((e) => { oops(p, name, e); return undefined; });
}
/** The recorder's view (null: no recorder, it could not say, or it did not start). */
function viewOf(p) {
    const v = call(p, 'view');
    return v && typeof v === 'object' && v.started !== false ? v : null;
}
const upOf = (v) => (v && v.up && typeof v.up === 'object' ? v.up : {});
const hostOf = (v) => { const h = upOf(v).host; return typeof h === 'string' && h ? h : ''; };
/** The car moves (either engine's own speed, 3 km/h; the demo drive never counts). */
function moving(p) {
    return ((p && p.live) || []).some((e) => { try { return !!(e.hud._moving && e.hud._moving()); } catch (x) { return false; } });
}
/**
 * The cameras hold a refusal of this car's key (shared/cams.js dl.state 'refused', through shared/cams_show.js view()):
 * it outlives an iDrive restart and the uploader's own pause, which the uploader's view does not.
 */
function camsRefused(p) {
    const s = p && p.cams;
    if (!s || typeof s.view !== 'function') return false;
    let v = null;
    try { v = s.view(); } catch (e) { return false; }
    return !!(v && !v.broken && v.dl && v.dl.state === 'refused');
}
/** The server refused the car: the uploader says so, or the cameras do. */
const refusedOf = (p, up) => up.state === 'refused' || camsRefused(p);
function codeText(c) {
    const s = String(c == null ? '' : c).replace(/\s+/g, '');
    return /^\d{6}$/.test(s) ? s.slice(0, 3) + ' ' + s.slice(3) : s;
}

/* ---------------- the tile ---------------- */
/** { text, warn }: the first that applies. */
function tileState(p) {
    const v = p && p.rec ? viewOf(p) : null;
    if (!v) return { text: L('not available'), warn: true };
    const up = upOf(v);
    if (!hostOf(v) || up.state === 'noserver') return { text: L('not set'), warn: false };
    if (refusedOf(p, up)) return { text: L('did not accept the car'), warn: true };
    if (!up.paired) return { text: up.code ? L('waiting for approval · code {0}', codeText(up.code)) : L('waiting for approval'), warn: false };
    return { text: L('paired'), warn: false };
}
function tileValue(p) { try { return tileState(p).text; } catch (e) { return ''; } }
function tileWarn(p) { try { return tileState(p).warn; } catch (e) { return false; } }
function open(p) { if (!p || typeof p.open !== 'function') return false; p.open({ v: 'server' }); return true; }
function tile(p) {
    const t = tileState(p);
    return { id: 'server', icon: 'server', title: L('Server'), value: t.text, warn: t.warn, run: () => open(p) };
}

/* ---------------- the view ---------------- */
/** The link's line (24 bold): { text, warn, more }; more: a paired car's sending state under «Привязан» ({ text, warn }). */
function linkLine(p, v) {
    if (!p.rec || !v) return { text: L('Sending is not available'), warn: false };
    const up = upOf(v);
    if (!hostOf(v) || up.state === 'noserver') return { text: L('No server set'), warn: false };
    if (refusedOf(p, up)) return { text: L('The server did not accept the car'), warn: true };
    if (up.paired && (up.state === 'idle' || up.state === 'sending')) return { text: L('Paired'), warn: false };
    const st = sendLine(p, v, up);
    // 0.36.0: a paired car without internet (parked off the phone's hotspot: offline, hotspot, notrouted...) is still
    // paired: «Привязан», what sending waits for under it
    if (up.paired) return { text: L('Paired'), warn: false, more: st };
    return st;
}
/** The sending state in the recorder's words (page_recorder.js upLine); dns: the server's name not found. */
function sendLine(p, v, up) {
    const pr = PR();
    if (up.state === 'dns') return { text: L('Cannot find the server'), warn: true };
    if (pr && typeof pr.upLine === 'function') { try { return pr.upLine(p, v); } catch (e) { oops(p, 'upLine', e); } }
    return { text: L('Sending is not available'), warn: false };
}
const MSG = {
    keyboard: () => L('The iDrive keyboard did not open'),
    latin: () => L('Type the address in Latin letters'),
    format: () => L('This does not look like a site address'),
    https: () => L('The address needs https'),
    none: () => L('Sending is not available'),
};
const msgOf = (k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(MSG, k) ? MSG[k]() : '');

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

/** «Подключить заново»: a new key for the same server (no typing); asked first unless the server refused the car. */
function reconnect(p, v, refused) {
    if (!p.rec || moving(p)) { p.kick(); return; }
    // (the car may have moved off while the question was open: nothing then)
    const run = () => { if (moving(p)) { p.kick(); return; } v.msg = null; later(p, 'reconnect').then(() => p.kick()); };
    if (refused) { run(); return; }
    p.ask({
        title: L('Connect to the server again?'),
        lines: [L('The car gets a new key: accept its code on the server again. Until then no cameras.')],
        yes: L('Connect again'), no: L('Cancel'), run,
    });
}
/** «Отключить»: server.json goes (the trips stay), asked first. */
function forget(p, v) {
    if (!p.rec || moving(p)) { p.kick(); return; }
    const host = hostOf(viewOf(p));
    p.ask({
        title: L('Disconnect from the server {0}?', host),
        lines: [L('The trips stay on the flash. Cameras and sending come back once you set the server and accept the code.')],
        yes: L('Disconnect'), no: L('Cancel'),
        run: () => { if (moving(p)) { p.kick(); return; } v.msg = null; later(p, 'forget').then(() => p.kick()); },
    });
}

const server = {
    title: () => L('Server'),
    hint: () => L('Your own server: the camera base, the app\'s log and the trips (with Recorder on).'),
    open(p) { call(p, 'pageOpen', true); },
    leave(p, v) { v.msg = null; call(p, 'pageOpen', false); },
    /** page.js: the app's screen hid or showed again with this view on top. */
    shown(p, v, on) { call(p, 'pageOpen', !!on); },
    draw(p, cv, v) {
        const view = viewOf(p), up = upOf(view), there = !!(p.rec && view), host = hostOf(view), stopped = !moving(p);
        // left: the address and the link
        p.label(cv, X, 78, L('ADDRESS'), CW);
        // the address only while parked (it names the owner's own site); the row types a new one, parked only
        const value = !host ? L('not set') : stopped ? host : L('shown when parked');
        let y = p.pickRow(cv, X, 92, CW, L('Server'), value, there ? () => typeHost(p, v) : null, 'srv:host', null, { color: host && stopped ? C.white : C.dim });
        const msg = !stopped ? L('Parked only') : msgOf(v.msg);
        if (there) y = p.note(cv, X, y + 18, msg || L('Type it once in Latin letters: only the site name, no passwords.'), CW, { color: msg ? C.amber : C.dim, lines: 2 });
        const ll = linkLine(p, view);
        p.tx(cv, ll.text, X, y + 30, 24, ll.warn ? C.amber : C.text, { font: 'bold', maxW: CW });
        y += 46;
        // pairing: the code to accept on the server's page (its address with a port or a path, parked)
        const page = typeof up.url === 'string' && up.url ? up.url : host;
        if (there && up.state === 'pairing' && up.code) {
            p.label(cv, X, y + 34, L('CODE FOR THE SERVER'), CW);
            p.tx(cv, codeText(up.code), X, y + 90, 44, C.white, { font: 'bold', maxW: CW, spacing: 4 });
            p.note(cv, X, y + 124, stopped ? L('Open {0} on your phone and press "Accept" next to this code', page) : L('Open your server\'s page on your phone and press "Accept" next to this code'), CW, { lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'off') {
            p.note(cv, X, y + 12, L('The server takes no new cars'), CW, { color: C.amber, lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'error') {
            p.note(cv, X, y + 12, L('Check the address: only the site name, e.g. rec.example.com'), CW, { lines: 2 });
        } else if (there && up.state === 'pairing' && up.why === 'busy') {
            p.note(cv, X, y + 12, L('Reject the extra ones on the server\'s "Cars and pairing" page'), CW, { lines: 2 });
        } else if (there && up.state === 'pairing') {
            p.note(cv, X, y + 12, stopped ? L('Open {0} on your phone and press "Open pairing": the code shows here', page) : L('Open your server\'s page on your phone and press "Open pairing": the code shows here'), CW, { lines: 2 });
        } else if (ll.more && ll.more.text) {
            p.note(cv, X, y + 12, ll.more.text, CW, { color: ll.more.warn ? C.amber : C.dim, lines: 2 });
        } else if (there && host && up.paired === false && NO_NET.indexOf(up.state) >= 0) {
            p.note(cv, X, y + 12, L('The code shows when iDrive has internet'), CW, { lines: 2 });
        }
        // right: what it gives, then the buttons
        p.label(cv, XR, 78, L('WHAT IT GIVES'), CW);
        p.note(cv, XR, 116, L('The camera base (only to a paired car), the app\'s log after a trip, and the trips while Recorder is on.'), CW, { lines: 3 });
        const refused = refusedOf(p, up);
        p.button(cv, XR, BTN_Y, CW, 64, L('Connect again'), () => reconnect(p, v, refused), 'srv:reconnect', { primary: refused, disabled: !there || !host || !stopped });
        S.danger(p, cv, X, BTN_Y, 300, 64, L('Disconnect'), () => forget(p, v), 'srv:forget', { disabled: !there || !host || !stopped });
    },
};

module.exports = { tileValue, tileWarn, tile, open, VIEWS: { server }, linkLine, tileState };
