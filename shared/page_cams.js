'use strict';
/**
 * page_cams.js - «Камеры» (Cat Clusters 0.33.0, the speed cameras): the main screen's card and the two views behind it,
 * «Камеры» and «Камеры: страны», drawn from the cameras' display (p.cams: shared/cams_show.js, made by main.js; its
 * view(), cfg(), route(true), checkNow(), retryPos(), diag()) and the countries' table (shared/cams_countries.js). Views
 * as in page_views.js ({ title, hint, draw, open, leave }); page.js loads this file with care (a broken file never stops
 * the page: the main screen then keeps 0.32's bottom row).
 *
 *   card(p, cv, x, y, w, h)    the card «Камеры» between «Карта» and «Ещё»: its line (cardLine), a tap opens «Камеры»
 *   cardLine(p)                { text, tone: 'amber' | 'grey' | 'green' }: the first that applies (CONTRACT-CAMS §V.6):
 *                              not started, off, no accepted key (0.36: no server, waiting for «Принять», refused),
 *                              no base, loading, no position, HUD only and nowhere there, waiting for the position, the
 *                              built-in base (only Serbia and its neighbours), a server base not updated for 7 days, the
 *                              server's base and its date
 *   VIEWS.cams                 «Камеры»: left, the state (two lines), «Предупреждать о камерах», «Показывать на»,
 *                              «Предупреждать за», «Красный при превышении на», «КАКИЕ» and four chips; right, «Позиция
 *                              от машины» (its rate only in the developer mode, page_dev.js devOn; «Проверить снова» when
 *                              the watch was skipped: only parked, by the engines' own rule, alerts_demo.js parkedWhy;
 *                              why not under it), the base and its update (the server's state in every case), «Страны»,
 *                              «Обновить базу сейчас» (paired only), where it shows on the HUD, the data's line. With no
 *                              accepted key (0.36: cameras only after pairing) the right column says so instead, with
 *                              the row «Сервер» (page_server.js). Rows 64 px high.
 *   demoBlock(p, cv, x, y, w)  «Показать на приборке» (the cameras' show: hud.js playCamsDemo), its step or why not, and
 *                              its note: «КАМЕРЫ» in «Демо» (page_views.js; 0.36, moved there from «Камеры»)
 *   VIEWS.camsCountries        «Камеры: страны»: the modes in force (the live index's), by group and why, how to turn the
 *                              unclear ones on, the border, the sources as the pack names them, the footer
 *   raw(p)                     the sources' line(s) drawn in the last frame (Latin as the pack has them, folded to the
 *                              page's letters: tools/page_check.js lets them stay Latin on the Russian page)
 *   foldRaw(s)                 a character the page's atlases lack, to its letters: © (c), Latin with marks to its
 *                              letter (Latin-1 and Latin Extended-A, a table: no String normalize on the car), else ?
 *
 * Dates by the car's local time (p.clock, shared/car_clock.js), «ДД.ММ» (another year: «ДД.ММ.ГГГГ»), UTC while it is
 * not known. Lines are wrapped with a menu path in «…» (with ›) and «Cat Clusters» kept whole (glueWrap: the page's
 * font has no no-break space). No coordinates, no key of a camera, no server address: the view has none of them. Plain Node 8 (8.16.2).
 */
const PT = require('./page_text');
const S = require('./page_style');

function load(name) { try { return require(name); } catch (e) { return null; } }
const CC = load('./cams_countries');
const PD = load('./page_dev');                         // the developer mode (0.36)
const SV = load('./page_server');                      // «Сервер» (0.36): its line and its view

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;
const CW = 634, XR = 950;                              // two columns
const RH = S.ROW;                                      // a row (0.36: 64, as every view)
const BOTTOM = 561;
const C = S.C;
const TONE = { amber: C.amber, grey: C.dim, green: C.live };
const LH = { 24: 30, 22: 28, 20: 24, 18: 22 };
const POS_NONE = ['none', 'absent', 'error', 'hung'];

const isNum = (v) => typeof v === 'number' && isFinite(v);
const two = (n) => (n < 10 ? '0' : '') + n;
function safe(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }
/** The developer mode is on (page_dev.js; looked up at each call: a stub, or no file, is off). */
function devOn(p) { return !!(PD && typeof PD.devOn === 'function' && safe(() => PD.devOn(p), false)); }
/** No accepted key (0.36): the cameras wait for the pairing, or the server refused the car. */
function noKey(v) { return !!(v && v.data && v.data.src === 'nokey'); }
/** «Сервер»'s own line (page_server.js), '' when it did not load. */
function serverLine(p) { return SV && typeof SV.tileValue === 'function' ? String(safe(() => SV.tileValue(p), '') || '') : ''; }

/* ---------------- what the card and the views read ---------------- */
function showOf(p) { return p && p.cams ? p.cams : null; }
/** The service's view(), or null: the display or the service did not start. */
function viewOf(p) {
    const s = showOf(p);
    if (!s || typeof s.view !== 'function') return null;
    const v = safe(() => s.view(), null);
    return v && !v.broken ? v : null;
}
function cfgOf(p) {
    const s = showOf(p);
    const c = s && typeof s.cfg === 'function' ? safe(() => s.cfg(), null) : null;
    return c || { on: p.kget('camsOn') !== false, where: p.kget('camsWhere') || 'both', tol: 5 };
}
function routeOf(p) { const s = showOf(p); return s && typeof s.route === 'function' ? safe(() => s.route(true), { r: 'none', why: 'nowhere' }) : { r: 'none', why: 'nowhere' }; }

/**
 * The position's state for the words: 'ok' (fixes come, or came on the move and the car stands now: it may send none
 * standing, O-1), 'wait', 'lost', 'none', 'off', 'skipped' (the button).
 */
function posOf(v) {
    const pos = (v && v.pos) || {};
    const st = pos.state;
    const quiet = () => (pos.ageS === null || pos.ageS === undefined ? 'wait' : pos.still ? 'ok' : 'lost');
    if (st === 'off') return 'off';
    if (POS_NONE.indexOf(st) >= 0) return 'none';
    if (st === 'skipped' && !pos.joined) return 'skipped';
    if (st === 'skipped') return isNum(pos.ageS) && pos.ageS <= 5 ? 'ok' : quiet();     // on the recorder's watch
    if (st === 'ok') return 'ok';
    if (st === 'quiet') return quiet();
    return 'wait';
}

/** A date by the car's local time: «18.12» (another year: «18.12.2025»); hm: «18.12, 03:41». */
function dateOf(p, ms, hm) {
    if (!isNum(ms) || ms <= 0) return '';
    const c = p.clock;
    const off = (t) => { let o = null; try { o = c && typeof c.offset === 'function' ? c.offset(t) : null; } catch (e) { o = null; } return isNum(o) ? o : null; };
    const oa = off(ms), ob = off(Date.now()), known = oa !== null && ob !== null;
    const a = new Date(ms + (known ? oa : 0) * 60000), b = new Date(Date.now() + (known ? ob : 0) * 60000);
    let s = two(a.getUTCDate()) + '.' + two(a.getUTCMonth() + 1);
    if (a.getUTCFullYear() !== b.getUTCFullYear()) s += '.' + a.getUTCFullYear();
    if (hm && known) s += ', ' + two(a.getUTCHours()) + ':' + two(a.getUTCMinutes());
    return s;
}
/** The built-in base's date as it is (ISO from OSM): «16.12.2026». */
function fullDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
}
function builtMs(d) { const t = Date.parse(String((d && d.built) || '')); return isNum(t) ? t : null; }

/* ---------------- the card's line (§V.6) ---------------- */
function cardLine(p) {
    const s = showOf(p), v = viewOf(p);
    if (!s || !s.cams || !v) return { text: L('failed to start'), tone: 'amber' };
    const c = cfgOf(p);
    if (!c.on) return { text: L('switched off'), tone: 'grey' };
    const d = v.data || {}, dl = v.dl || {};
    if (noKey(v)) {
        if (dl.state === 'refused') return { text: L('the server did not accept the car'), tone: 'amber' };
        if (dl.state === 'pairing') return { text: L('waiting for the server to accept the car'), tone: 'grey' };
        return { text: L('on after pairing with the server'), tone: 'grey' };
    }
    if (d.src === 'none') return { text: L('no camera base'), tone: 'amber' };
    if (d.src === 'loading') return { text: L('loading the base…'), tone: 'grey' };
    const pos = posOf(v);
    if (pos === 'none' || pos === 'skipped') return { text: L('no position from the car'), tone: 'amber' };
    if (c.where === 'hud') {
        const r = routeOf(p);
        // 0.34 smart HUD: the seconds before Maps on cluster's map (or under it): not a fault, grey
        if (r.r === 'none' && r.why === 'smart') return { text: L('on · the map has the HUD now'), tone: 'grey' };
        if (r.r === 'none') return { text: L('on · nowhere to show on the HUD'), tone: 'amber' };
    }
    if (pos === 'wait') return { text: L('waiting for the car\'s position'), tone: 'grey' };
    if (d.src === 'base') return { text: L('on · built-in base: Serbia and neighbours'), tone: 'green' };
    if (isNum(d.ageDays) && d.ageDays >= 7) return { text: L('on · server base not updated since {0}', dateOf(p, d.checked)), tone: 'amber' };
    return { text: L('on · base from the server of {0}', dateOf(p, builtMs(d))), tone: 'green' };
}

/** The main screen's card «Камеры»: the title, the line, a tap opens the view. */
function card(p, cv, x, y, w, h) {
    p.glass(cv, x, y, w, h, false);
    p.tx(cv, L('Cameras'), x + 24, y + 34, 26, C.white, { font: 'bold', maxW: w - 80 });
    const ln = cardLine(p);
    p.tx(cv, ln.text, x + 24, y + 64, 22, TONE[ln.tone] || C.dim, { maxW: w - 80 });
    chevron(cv, x + w - 34, y + h / 2, C.dim, 10);
    cv.target(x, y, w, h, () => p.open({ v: 'cams' }), 'cams', 16);
}

/* ---------------- pieces ---------------- */
const chevron = S.chevron;                             // › (page_style.js)
/**
 * p.wrap's lines (by words, «7 000» whole), but a menu path in «…» with › in it and «Cat Clusters» kept on one line
 * (L-6), unless that alone is wider than w.
 */
function glueWrap(p, cv, s, size, w) {
    const opt = { font: 'label', literal: true };
    const out = [];
    String(s == null ? '' : s).split('\n').forEach((para) => {
        const words = [];
        para.split(' ').forEach((x) => { if (words.length && /\d$/.test(words[words.length - 1]) && /^\d{3}(\D|$)/.test(x)) words[words.length - 1] += ' ' + x; else words.push(x); });
        const toks = [];
        for (let i = 0; i < words.length; i++) {
            let t = words[i], j = i;
            if (t === 'Cat' && /^Clusters/.test(words[i + 1] || '')) { t += ' ' + words[i + 1]; j = i + 1; } else if (t.indexOf('«') >= 0 && t.lastIndexOf('«') > t.lastIndexOf('»')) {
                // to the closing » of a path with › in it
                let k = i, u = t;
                while (k + 1 < words.length && u.lastIndexOf('«') > u.lastIndexOf('»')) { k++; u += ' ' + words[k]; }
                if (u.lastIndexOf('«') < u.lastIndexOf('»') && / › /.test(u) && cv.textWidth(u, size, opt) <= w) { t = u; j = k; }
            }
            if (j > i && cv.textWidth(t, size, opt) > w) { t = words[i]; j = i; }
            toks.push(t);
            i = j;
        }
        let line = '';
        toks.forEach((word) => {
            const t = line ? line + ' ' + word : word;
            if (!line || cv.textWidth(t, size, opt) <= w) line = t;
            else { out.push(line); line = word; }
        });
        if (line || !out.length) out.push(line);
    });
    return out;
}
/** s wrapped to w in at most max lines; when lines are left out the last kept one ends in «…». */
function fitLines(p, cv, s, size, w, max) {
    const all = glueWrap(p, cv, s, size, w);
    if (all.length <= max) return all;
    const out = all.slice(0, Math.max(0, max));
    if (!out.length) return out;
    const opt = { font: 'label', literal: true };
    let t = out[out.length - 1];
    while (t.indexOf(' ') > 0 && cv.textWidth(t + '…', size, opt) > w) t = t.slice(0, t.lastIndexOf(' '));
    out[out.length - 1] = t.replace(/[\s,;:.]+$/, '') + '…';
    return out;
}
/** Lines drawn from baseline y; returns the next baseline. */
function lines(p, cv, x, y, ls, size, color, w, o) {
    ls.forEach((t, i) => p.tx(cv, t, x, y + i * LH[size], size, color, Object.assign({ maxW: w }, o || {})));
    return y + ls.length * LH[size];
}

/* ---------------- the view «Камеры» ---------------- */

/** The left column's state: [line 1, its colour, line 2]. */
function stateOf(p, v, c, route) {
    if (!showOf(p) || !showOf(p).cams || !v) return [L('The cameras did not start'), C.amber, L('Details: More › About')];
    if (!c.on) return [L('Switched off'), C.dim, L('Turn on to be warned of cameras ahead.')];
    const d = v.data || {}, dl = v.dl || {};
    if (noKey(v)) {
        if (dl.state === 'refused') return [L('The server did not accept the car'), C.amber, L('Cameras off, their base deleted: More › Server')];
        if (dl.state === 'pairing') return [L('Waiting for the server'), C.dim, L('Accept the car\'s code on the server: More › Server')];
        // 0.36.0: no server at all says so (as the row «Сервер: не задан» on the right), not «waiting for pairing»
        if (dl.state === 'noserver') return [L('No server set'), C.dim, L('The cameras turn on after pairing with the server: More › Server')];
        return [L('Waiting for pairing'), C.dim, L('The cameras turn on after pairing with the server: More › Server')];
    }
    if (d.src === 'none') return [L('No camera base'), C.amber, dl.why === 'none_yet' ? L('The server has not sent a base yet.') : L('The base comes from your server at the next check.')];
    if (d.src === 'loading') return [L('Loading the base…'), C.dim, L('It takes a few seconds.')];
    const pos = posOf(v);
    if (pos === 'none' || pos === 'skipped') return [L('No position from the car'), C.amber, L('No warnings without coordinates.')];
    if (c.where === 'hud' && route.r === 'none' && route.why === 'smart') return [L('On: the map has the HUD now'), C.dim, hudWords(p, route, c, v)[0]];
    if (c.where === 'hud' && route.r === 'none') return [L('On, but nowhere on the HUD'), C.amber, hudWords(p, route, c, v)[0]];
    if (pos === 'wait') return [L('Waiting for the car\'s position'), C.dim, L('It comes on the move.')];
    return [L('Warning on'), C.live, c.where === 'cluster' ? L('on the cluster only') : c.where === 'hud' ? L('on the HUD only') : L('on the cluster and the HUD')];
}

/** R1, R1b: [line 1, its colour, line 2 (up to 2 lines; '' none), the button] (§V.6 «Позиция»); dev: the rate too. */
function posWords(v, dev) {
    const pos = (v && v.pos) || {}, st = pos.state;
    const hzOf = () => {
        const hz = pos.hz && isNum(pos.hz[pos.src]) ? pos.hz[pos.src] : 0;
        if (hz < 1.5) return pos.src === 'gnss' ? L('from GPS, once a second') : L('from navigation, once a second');
        const n = Math.round(hz);
        return pos.src === 'gnss' ? PT.N(n, 'from GPS, {0} time a second', 'from GPS, {0} times a second') : PT.N(n, 'from navigation, {0} time a second', 'from navigation, {0} times a second');
    };
    const quiet = () => {
        if (pos.ageS === null || pos.ageS === undefined) return [L('Position from the car: waiting'), C.dim, L('the car has sent no coordinates yet; they come on the move')];
        if (pos.still) return [L('Position from the car: yes'), C.live, L('standing: coordinates came on the move')];
        const a = pos.ageS >= 60 ? L('{0} min', Math.floor(pos.ageS / 60)) : L('{0} s', pos.ageS);
        return [L('Position from the car: lost'), C.amber, L('no coordinates for {0}: a tunnel or interference', a)];
    };
    switch (st) {
        case 'off': return [L('Position from the car: not asked'), C.dim, L('cameras are off')];
        // the rate: for the developer only (0.36); the driver sees yes or no
        case 'ok': return [L('Position from the car: yes'), C.live, dev ? hzOf() : ''];
        case 'waiting': case 'pending': return [L('Position from the car: waiting'), C.dim, L('connecting to the car…')];
        case 'quiet': return quiet();
        case 'none': return [L('Position from the car: none'), C.amber, L('the car sends no coordinates: no warnings without them')];
        case 'absent': case 'error': return [L('Position from the car: none'), C.amber, L('the car gives apps no coordinates: no warnings')];
        case 'hung': return [L('Position from the car: none'), C.amber, L('the watch hung: restart iDrive (hold the volume button for about 30 s)')];
        case 'skipped': {
            if (pos.joined) {
                const q = isNum(pos.ageS) && pos.ageS <= 5 ? [L('Position from the car: yes'), C.live] : quiet().slice(0, 2);
                return [q[0], q[1], L('through the trip recorder\'s watch')];
            }
            return [L('Position from the car: none'), C.amber, L('it hung last time; try it parked'), true];
        }
        default: return [L('Position from the car: waiting'), C.dim, L('connecting to the car…')];
    }
}

/** The update's tail of R2b (§V.6 «Обновление»), '' for none. */
function updateTail(p, v) {
    const dl = (v && v.dl) || {}, why = dl.why || '';
    if (dl.state === 'noserver') return L(' · no server: More › Server');
    if (dl.state === 'pairing') return L(' · the server has not accepted the car yet: More › Server');
    if (dl.state === 'busy') return L(' · downloading a new base…');
    if (why === 'none_yet') return L(' · no base on the server yet, checking in an hour');
    if (why === 'server_off') return L(' · cameras are off on the server');
    if (why === 'server_old') return L(' · the server has no cameras: update it');
    if (why === 'no_set') return L(' · the server has no set for the car');
    if (why === 'too_big') return L(' · the server\'s base is over 2 MB: not taken');
    if (why === 'bad_sha' || why === 'not_gzip') return L(' · the base came broken, trying again in an hour');
    if (/^bad_pack/.test(why) || why === 'format' || why === 'bad_index' || why === 'bad_request') return L(' · cannot read the server\'s base: update Cat Clusters');
    if (why === 'disk') return L(' · cannot save the base: no space');
    if (why === 'memory') return L(' · not enough memory for the new base: the old one works');
    if (why === 'crashed') return L(' · the last load of the base broke off: waiting for a new one');
    if (why === 'net' || why === 'refused' || why === 'tls' || dl.state === 'due') return upTail(dl.up);
    if (dl.state === 'ok' || dl.state === 'wait') {
        const t = dl.checked;
        if (!isNum(t)) return '';
        const day = (ms) => { const c = p.clock, o = safe(() => (c && typeof c.offset === 'function' ? c.offset(ms) : null), null); const d = new Date(ms + (isNum(o) ? o : 0) * 60000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
        const days = Math.round((day(Date.now()) - day(t)) / 86400000);
        if (days === 0) {
            const c = p.clock, o = safe(() => (c && typeof c.offset === 'function' ? c.offset(t) : null), null);
            if (!isNum(o)) return L(' · checked today');
            const d = new Date(t + o * 60000);
            return L(' · checked today at {0}', two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()));
        }
        if (days === 1) return L(' · checked yesterday');
        return L(' · checked on {0}', dateOf(p, t));
    }
    return '';
}
/** The uploader's state (shared/rec_upload.js view().state) as the recorder says it, «отправлю» as «обновлю». */
function upTail(up) {
    switch (up) {
        case 'offline': return L(' · no internet: updating when it comes');
        case 'hotspot': return L(' · hotspot not found: Store › Wi-Fi › Search');
        case 'notrouted': return L(' · internet is there, but not for Cat Clusters: update it in the Store');
        case 'clock': return L(' · waiting for the exact time');
        case 'dns': return L(' · cannot find the server');
        case 'tls': return L(' · the server\'s certificate did not fit');
        case 'refused': return L(' · the server did not accept the car');
        case 'retry': return L(' · the server does not answer: updating later');
        default: return L(' · updating when there is a link');
    }
}

/** R4 (where the camera shows on the HUD, SHOW §5.2): [words, colour]. */
function hudWords(p, route, c, v) {
    if (!c.on || c.where === 'cluster') return [L('On the HUD: not shown'), C.dim];
    if (route.r === 'woc') {
        const shows = showOf(p), ex = shows && shows.extras, camUp = !!(ex && ex.wrote && ex.wrote.cam);
        if (['stale', 'absent', 'bad'].indexOf(route.hudCam) >= 0 && camUp) return [L('On the HUD: Maps on cluster gets no data'), C.amber];
        return [L('On the HUD: drawn by Maps on cluster'), C.live];
    }
    // the layout by its id in the page's words (0.34: «Авто», not the option's Latin «Auto»), else as the engine named it
    if (route.r === 'own') return [L('On the HUD: in the {0} layout', route.id ? PT.themeName('hud', route.id) : route.name || 'HUD'), C.live];
    // 0.34 smart HUD (cams_show.js route none, our engine stepped aside for Maps on cluster's map): the seconds before its
    // map in grey; no room under it, or the map lost while a route runs, in amber
    if (route.why === 'smart') return [L('On the HUD: Maps on cluster\'s map now'), C.dim];
    if (route.why === 'noRoom') return [L('On the HUD: no room under Maps on cluster\'s map'), C.amber];
    if (route.why === 'mapLost') return [L('On the HUD: the map is lost, no camera on the HUD'), C.amber];
    if (route.why === 'oldWoc') return [L('On the HUD: update Maps on cluster to 0.18'), C.amber];
    if (route.why === 'navOff') return [L('On the HUD: turn on Turn directions in More › HUD look'), C.amber];
    if (route.why === 'foreign') return [L('On the HUD: the folder belongs to another app'), C.amber];
    if (route.why === 'write') return [L('On the HUD: cannot write the file for Maps on cluster'), C.amber];
    return [L('On the HUD: nowhere: the HUD is off and has no map'), C.amber];
}

/**
 * Why «Проверить снова» is off now, or null: the engines' own «parked» (alerts_demo.js parkedWhy on an engine's real
 * car: the lever in P, or no lever and under 3 km/h): a hang of its native step would hold the engine units' values
 * for the rest of a drive (C-3). No engine: 'notP'.
 */
function retryWhy(p) {
    const list = ((p && p.live) || []).map((e) => e && e.hud).filter((h) => !!h);
    for (const h of list) {
        const d = h.camsDemo || h.alertsDemo;
        if (d && typeof d.parkedWhy === 'function') return safe(() => d.parkedWhy(), 'notP');
    }
    return 'notP';
}

/** «Показать на приборке»: the cluster's engine, its show's state and why it can't start (in the page's words). */
function demoOf(p) {
    const e = p.E.cluster, h = e && e.hud;
    if (!h || typeof h.camsDemoBlocked !== 'function') return { h: null, playing: false, why: 'nocluster' };
    return { h, playing: safe(() => h.camsDemoPlaying(), false), why: safe(() => h.camsDemoBlocked(), 'notready') };
}
const STEP_WORDS = { point: 'under the limit', amber: 'over the limit', red: 'well over', avg: 'average speed', redLight: 'red light' };
function demoWhy(p, why) {
    switch (why) {
        case 'nocluster': return p.E.cluster && !p.E.cluster.hud ? L('Cluster did not start: details in More › About') : '';
        case 'moving': return L('Stop the car to play the demo');
        case 'notP': return L('Put the lever in P and stop');
        case 'off': return L('Turn on a theme on the cluster first');
        case 'held': return L('The cluster is taken: Maps on cluster, another app or BMW');
        case 'notready': return L('The cluster is not drawing yet');
        case 'noWidgets': { const c = p.E.cluster; return L('The {0} theme draws no BMW warnings: pick another theme', p.themeName(c, c.hud.activeName)); }
        case 'notag': return L('The cluster can\'t show the DEMO tag now');
        case 'real': return L('A real BMW message is on the cluster now');
        case 'camsOff': return L('cameras are off');
        case 'notCluster': return L('not on the cluster: Show on is HUD');
        default: return '';
    }
}
function demoStopped(e) {
    switch (e && e.key) {
        case 'real': return L('Stopped: a real BMW message came');
        case 'moving': return L('Stopped: the car moved');
        case 'notP': return L('Stopped: the lever left P');
        case 'off': return L('Stopped: the cluster theme went off');
        case 'held': return L('Stopped: another app or BMW took the cluster');
        case 'notready': return L('Stopped: the cluster stopped drawing');
        case 'noWidgets': return L('Stopped: this theme draws no BMW warnings');
        case 'notag': return L('Stopped: the DEMO tag went off the cluster');
        case 'rebuild': return L('Stopped: the theme changed, start it again');
        case 'camsOff': return L('Stopped: the cameras went off');
        case 'notCluster': return L('Stopped: the cameras are not shown on the cluster');
        default: return '';
    }
}

function leftColumn(p, cv, v, c, route) {
    const st = stateOf(p, v, c, route);
    p.tx(cv, st[0], X, 56 + 24, 24, st[1], { font: 'bold', maxW: CW });
    // the second line: one line, down to 20 px, never cut (page_check)
    p.tx(cv, st[2], X, 56 + 52, 22, C.dim, { maxW: CW, min: 20 });
    let y = 120;
    y = p.toggleRow(cv, X, y, CW, L('Warn of speed cameras'), c.on, () => p.kset('camsOn', !c.on), 'set:camsOn', RH);
    const WH = [['both', L('the cluster and HUD')], ['cluster', L('the cluster')], ['hud', L('HUD')]];
    const wh = WH.find((o) => o[0] === c.where) || WH[0];
    y = p.pickRow(cv, X, y, CW, L('Show on'), wh[1], () => p.pick({ title: L('Show on'), options: WH, value: c.where, set: (x) => p.kset('camsWhere', x) }), 'set:camsWhere', RH);
    const warn = p.kget('camsWarn');
    const WA = [['auto', L('By speed: 15 s, at least 300 m')], [300, L('{0} m', 300)], [500, L('{0} m', 500)], [1000, L('{0} m', 1000)]];
    const wv = warn === undefined || warn === null || warn === 'auto' ? 'auto' : Number(warn);
    const wo = WA.find((o) => o[0] === wv);
    y = p.pickRow(cv, X, y, CW, L('Warn from'), wv === 'auto' || !wo ? L('by speed') : wo[1], () => p.pick({ title: L('Warn from'), options: WA, value: wv, set: (x) => p.kset('camsWarn', x) }), 'set:camsWarn', RH);
    const TO = [0, 3, 5, 10].map((n) => [n, L('{0} km/h', n)]);
    const to = TO.find((o) => o[0] === c.tol) || TO[2];
    y = p.pickRow(cv, X, y, CW, L('Red when over by'), to[1], () => p.pick({ title: L('Red when faster than the limit by'), options: TO, value: c.tol, set: (x) => p.kset('camsTol', x) }), 'set:camsTol', RH);
    // «КАКИЕ» and the four chips (a smaller font when they don't fit the column)
    p.label(cv, X, y + 18, L('WHICH'), CW);
    const chip = (k, word) => { const on = p.kget(k) !== false; return { text: word, on, run: () => p.kset(k, !on), key: 'set:' + k }; };
    const items = [chip('camsFixed', L('Fixed and zones')), chip('camsRed', L('Red light')), chip('camsAvg', L('Sections')), chip('camsMobile', L('Mobile'))];
    const width = (size) => items.reduce((a, it) => a + cv.textWidth(String(it.text), size, { font: 'bold', literal: true }) + 36, 0) + 10 * (items.length - 1);
    const size = width(22) <= CW ? 22 : 20;
    p.chips(cv, X, y + 26, items, { size });
    // («Показать на приборке» is in «Демо» since 0.36: demoBlock below)
}

/**
 * «Показать на приборке» in «Демо» (0.36; page_views.js), from y (the label «КАМЕРЫ»'s baseline) in a column x, w: the
 * button (64 high) 16 under it, its step, why not or why it stopped 114 under it (two lines at most), the note 176 under
 * it. -> whether the show plays (the view's redraw timer).
 */
function demoBlock(p, cv, x, y, w) {
    p.label(cv, x, y, L('CAMERAS'), w);
    const d = demoOf(p);
    const blocked = !d.playing && !!d.why;
    p.button(cv, x, y + 16, Math.min(w, 360), RH, d.playing ? L('Stop the show') : L('Show on the cluster'), () => {
        if (!d.h) return;
        if (d.playing) d.h.stopCamsDemo(); else d.h.playCamsDemo();
        p.kick();
    }, 'camsDemo', { primary: !d.playing, disabled: blocked || !d.h, icon: d.playing ? 'stop' : 'play' });
    let why = '', color = C.text;
    if (d.playing) {
        const st = safe(() => d.h.camsDemoStep(), null);
        if (st) { why = L('Step {0} of {1}: {2}', st.i + 1, st.n, L(STEP_WORDS[st.id] || '')); color = C.blueHi; }
    } else if (blocked) why = demoWhy(p, d.why);
    else {
        const e = safe(() => d.h.camsDemoEnded(), null);
        if (e && isNum(e.ago) && e.ago < 60000) { why = demoStopped(e); color = C.amber; }
    }
    if (why) p.note(cv, x, y + 114, why, w, { size: 24, color, lines: 2 });
    p.note(cv, x, y + 176, L('Five steps, about half a minute. On the cluster only, parked.'), w, { lines: 1 });
    return d.playing;
}

/**
 * The right column (§V.6): R1, R1b («Проверить снова» when skipped), R2, R2b, R3 «Страны», R3b «Обновить базу сейчас»
 * (paired only), R4, R6; blocks one under another from y 56, 12 apart. When they would pass the bottom (561), the
 * two-line ones keep one line.
 */
function rightColumn(p, cv, v, c, route, vv) {
    if (noKey(v)) { noKeyColumn(p, cv, v); return; }
    const ops = [];                          // [kind, ...]: drawn after the height is known
    const plan = (max2) => {
        ops.length = 0;
        let y = 56;
        const text = (s, size, color, o, max) => { const ls = fitLines(p, cv, s, size, CW, max); ops.push(['lines', y + size, ls, size, color, o]); y += ls.length * LH[size]; };
        // R1, R1b and «Проверить снова»
        const pw = posWords(v, devOn(p));
        text(pw[0], 24, pw[1], { font: 'bold' }, 1);
        if (pw[2]) text(pw[2], 22, C.dim, null, max2);
        if (pw[3]) {
            const why = retryWhy(p);
            ops.push(['retry', y + 6, why]);
            y += 6 + RH;
            if (why) { y += 2; text(L('Put the lever in P and stop'), 20, C.amber, null, 1); }
        }
        y += 12;
        // R2, R2b
        const d = v.data || {};
        const old = (d.src === 'server' && isNum(d.ageDays) && d.ageDays >= 7) || (d.src === 'base' && isNum(d.ageDays) && d.ageDays > 60);
        let r2;
        if (d.src === 'server') r2 = L('Base: from your server, {0}', dateOf(p, builtMs(d), true));
        else if (d.src === 'base') r2 = L('Base: built in, OpenStreetMap of {0}', fullDate(d.built));
        else if (d.src === 'loading') r2 = L('Base: loading…');
        else r2 = L('No base');
        ops.push(['r2', y + 24, r2, d.src === 'none' ? C.amber : C.text, old]);
        y += 30;
        let tail;
        if (d.src === 'server' || d.src === 'base') {
            const n = PT.N(isNum(d.rows) ? d.rows : 0, '{0} camera', '{0} cameras').replace(/^(\d+)/, (m) => PT.int(+m));
            const k = PT.N(isNum(d.countries) ? d.countries : 0, '{0} country', '{0} countries');
            // the server's state in every case (0.36: the built-in base too, no fixed sentence)
            tail = L('{0} · {1}', n, k) + updateTail(p, v);
        } else tail = updateTail(p, v).replace(/^ · /, '');
        if (tail) { y += 2; text(tail, 22, C.dim, null, max2); }
        y += 10;
        // R3 «Страны» and R3b «Обновить базу сейчас» (paired only)
        ops.push(['r3', y]);
        y += RH + 8;
        const dl = v.dl || {};
        if (['off', 'noserver', 'pairing'].indexOf(dl.state) < 0) {
            const busy = dl.state === 'busy', wait = !busy && (dl.canCheck === false || vv.checked === 'wait');
            ops.push(['r3b', y, busy || wait]);
            y += RH;
            if (busy || wait) { y += 4; text(busy ? L('downloading…') : L('checked a moment ago: in a minute'), 20, C.dim, null, 1); }
            y += 8;
        }
        // R4: where on the HUD; R6: the data
        const hw = hudWords(p, route, c, v);
        y += 4;
        text(hw[0], 22, hw[1], null, max2);
        y += 6;
        text(L('Data: OpenStreetMap contributors, ODbL licence; the countries\' open data'), 20, C.dim, null, max2);
        return y;
    };
    if (plan(2) > BOTTOM) plan(1);
    const cs = (v.countries || []);
    const on = cs.filter((x) => x.mode === 'warn' || x.mode === 'zone'), withRows = on.filter((x) => x.rows > 0), off = cs.filter((x) => x.mode === 'off');
    ops.forEach((o) => {
        if (o[0] === 'lines') lines(p, cv, XR, o[1], o[2], o[3], o[4], CW, o[5]);
        else if (o[0] === 'retry') {
            p.button(cv, XR, o[1], 300, RH, L('Try again'), () => {
                if (retryWhy(p)) { p.kick(); return; }                 // only parked (C-3): looked at again at the press
                const sh = showOf(p);
                if (sh) sh.retryPos();
                p.kick();
            }, 'cams:retry', { disabled: !!o[2] });
        }
        else if (o[0] === 'r2') {
            const w2 = p.tx(cv, o[2], XR, o[1], 24, o[3], { font: 'bold', maxW: CW });
            if (o[4]) p.tx(cv, L(', old'), XR + w2, o[1], 24, C.amber, { font: 'bold', maxW: Math.max(40, CW - w2) });
        } else if (o[0] === 'r3') {
            p.pickRow(cv, XR, o[1], CW, L('Countries'), L('on {0} ({1} with cameras) · off {2}', on.length, withRows.length, off.length), () => p.open({ v: 'camsCountries' }), 'open:camsCountries', RH, { color: C.text });
        } else if (o[0] === 'r3b') {
            p.button(cv, XR, o[1], CW, RH, L('Update the base now'), () => {
                const sh = showOf(p);
                vv.checked = sh ? sh.checkNow() : 'off';
                p.kick();
            }, 'cams:check', { disabled: o[2] });
        }
    });
}

/**
 * The right column with no accepted key (0.36: cameras only after pairing): what is missing, why, and the row
 * «Сервер» (page_server.js's line; it opens «Сервер»). Nothing of a base: the car holds none now.
 */
function noKeyColumn(p, cv, v) {
    const st = (v.dl || {}).state;
    const W = st === 'refused' ? [L('The server did not accept the car\'s key'), C.amber, L('The server\'s base is deleted from the car. Connect again and accept the new code on the server.')]
        : st === 'pairing' ? [L('The server has not accepted the car yet'), C.text, L('Accept the code on your server\'s Cars page: the base comes after that.')]
            : [L('Why there are no cameras'), C.text, L('The camera base comes only from your own server, for this car\'s key. Without a server there are no cameras.')];
    let y = 56;
    y = lines(p, cv, XR, y + 24, fitLines(p, cv, W[0], 24, CW, 2), 24, W[1], CW, { font: 'bold' }) - 24;
    y = lines(p, cv, XR, y + 8 + 22, fitLines(p, cv, W[2], 22, CW, 3), 22, C.dim, CW) - 22;
    // (page_server.js that did not load: the row says nothing and opens nothing)
    const run = SV && typeof SV.open === 'function' ? () => { safe(() => SV.open(p), false); } : null;
    p.pickRow(cv, XR, y + 24, CW, L('Server'), serverLine(p), run, 'cams:server', RH, { color: st === 'refused' ? C.amber : C.text });
}

const cams = {
    title: () => L('Speed cameras'),
    hint: () => L('Warnings from the database of camera places. Sections: average speed; mobile: spots where they are often set up.'),
    draw(p, cv, v) {
        const c = cfgOf(p), view = viewOf(p), route = routeOf(p);
        leftColumn(p, cv, view, c, route);
        if (!view) return;
        rightColumn(p, cv, view, c, route, v);
    },
    open(p, v) { v.checked = null; listen(p); },
    leave(p, v) { v.checked = null; },
};

/** The page redrawn when the service's view changes (once per page; the service sends at most once a second). */
function listen(p) {
    const s = showOf(p), svc = s && s.cams;
    if (!svc || p._camsListen || typeof svc.onView !== 'function') return;
    p._camsListen = true;
    safe(() => svc.onView(() => p.kick()));
}

/* ---------------- «Камеры: страны» ---------------- */

/** The characters the page's atlases lack, to the page's letters (no normalize on the car): ©, Latin-1, Latin Extended-A. */
const FOLD = Object.create(null);
[
    ['ÀÁÂÃÄÅĀĂĄ', 'A'], ['àáâãäåāăą', 'a'], ['ÇĆĈĊČ', 'C'], ['çćĉċč', 'c'], ['ĎĐ', 'D'], ['ďđ', 'd'], ['ÈÉÊËĒĔĖĘĚ', 'E'], ['èéêëēĕėęě', 'e'],
    ['ĜĞĠĢ', 'G'], ['ĝğġģ', 'g'], ['ĤĦ', 'H'], ['ĥħ', 'h'], ['ÌÍÎÏĨĪĬĮİ', 'I'], ['ìíîïĩīĭįı', 'i'], ['Ĵ', 'J'], ['ĵ', 'j'], ['Ķ', 'K'], ['ķĸ', 'k'],
    ['ĹĻĽĿŁ', 'L'], ['ĺļľŀł', 'l'], ['ÑŃŅŇŊ', 'N'], ['ñńņňŉŋ', 'n'], ['ÒÓÔÕÖØŌŎŐ', 'O'], ['òóôõöøōŏő', 'o'], ['ŔŖŘ', 'R'], ['ŕŗř', 'r'],
    ['ŚŜŞŠ', 'S'], ['śŝşšſ', 's'], ['ŢŤŦ', 'T'], ['ţťŧ', 't'], ['ÙÚÛÜŨŪŬŮŰŲ', 'U'], ['ùúûüũūŭůűų', 'u'], ['Ŵ', 'W'], ['ŵ', 'w'],
    ['ÝŶŸ', 'Y'], ['ýÿŷ', 'y'], ['ŹŻŽ', 'Z'], ['źżž', 'z'],
].forEach((g) => { for (const ch of g[0]) FOLD[ch] = g[1]; });
Object.assign(FOLD, { '©': '(c)', '®': '(R)', 'ß': 'ss', 'Æ': 'AE', 'æ': 'ae', 'Œ': 'OE', 'œ': 'oe', 'Ð': 'D', 'ð': 'd', 'Þ': 'Th', 'þ': 'th', 'Ĳ': 'IJ', 'ĳ': 'ij',
    ' ': ' ', '’': '\'', '‘': '\'', '“': '"', '”': '"', '…': '...' });
/** s in the page's letters (see the top): ASCII and the atlas's own characters stay, the rest by the table, else '?'. */
function foldRaw(s, has) {
    const ok = typeof has === 'function' ? has : (ch) => ch.charCodeAt(0) < 127;
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
        const code = ch.codePointAt(0);
        if (code < 32) { out += ' '; continue; }
        if (code < 127 || ok(ch)) out += ch;
        else out += FOLD[ch] !== undefined ? FOLD[ch] : '?';
    }
    return out;
}
/** The page's own letters (the label atlas): «–», «—», «·», «€», « », Cyrillic. */
const PAGE_CHARS = '–—·€«»№−';
const pageHas = (ch) => PAGE_CHARS.indexOf(ch) >= 0 || /[Ѐ-ӿ]/.test(ch);

/** The country's name in the page's language. */
function nameOf(cc, en) { const r = CC ? CC.byCc(cc) : null; return r ? (en ? r.en : r.ru) : cc; }
/** Names in the page's language's order (Ё as Е; code points: no Intl on the car). */
function sortNames(list) { return list.slice().sort((a, b) => { const x = a.n.replace(/Ё/g, 'Е'), y = b.n.replace(/Ё/g, 'Е'); return x < y ? -1 : x > y ? 1 : 0; }); }
const freer = (mode, r, mobile) => {
    const M = ['off', 'zone', 'warn'], a = M.indexOf(r.mode), b = M.indexOf(mode);
    return b > a || (!r.mobile && mobile && mode !== 'off');
};

/** The blocks of the countries' view: { left: [block], right: [block], warnBan: [names] } (a block: [kind, text, colour]). */
function countryBlocks(v, en) {
    const cs = (v.countries || []).filter((x) => CC && CC.byCc(x.cc));
    const row = (x) => CC.byCc(x.cc);
    const left = [], right = [];
    const warn = cs.filter((x) => x.mode === 'warn' && x.rows > 0);
    const star = warn.some((x) => freer(x.mode, row(x), x.mobile)), unclear = warn.some((x) => row(x).legal === 'unclear'), few = warn.some((x) => x.rows < 100);
    const names = sortNames(warn.map((x) => {
        const r = row(x);
        return { n: (en ? r.en : r.ru) + (freer(x.mode, r, x.mobile) ? '*' : '') + (r.legal === 'unclear' ? ' (?)' : '') + (x.rows < 100 ? ' · ' + x.rows : '') };
    })).map((x) => x.n);
    left.push(['label', L('WARNING ({0})', warn.length)]);
    if (names.length) left.push(['names', names.join(', ')]);
    if (star) left.push(['note', L('* turned on at your server')]);
    if (unclear) left.push(['note', L('(?) the law is unclear, no ban found')]);
    if (few) left.push(['note', L('· N: fewer than 100 cameras in the base, almost empty: follow the signs.')]);
    // the banned or limited ones on at the owner's server (cams_countries.js line() warn: true)
    const ban = cs.filter((x) => { const l = CC.line(x.cc, x.mode, en ? 'en' : 'ru', x.mobile, x.rows); return l && l.warn; }).map((x) => {
        const r = row(x), n = en ? r.en : r.ru;
        if (r.mode === 'zone' && x.mode === 'warn') return L('{0} (exact places)', n);
        if (!r.mobile && x.mobile && !(r.mode === 'off' && x.mode !== 'off')) return L('{0} (mobile)', n);
        return n;
    });
    if (ban.length) left.push(['amber', L('On at your server, though it is banned there: {0}.', ban.join(', '))]);
    const zone = cs.filter((x) => x.mode === 'zone');
    if (zone.length) { left.push(['label', L('ZONES ONLY')]); left.push(['note', L('{0}: the exact place may not be shown, a stretch of road instead.', zone.map((x) => nameOf(x.cc, en)).join(', '))]); }
    const noMob = cs.filter((x) => x.mode !== 'off' && !x.mobile);
    const itBz = v.data && v.data.note === 'it_bz', itZone = v.data && v.data.note === 'it_bz_zone';
    if (noMob.length || itBz) {
        left.push(['label', L('NO MOBILE')]);
        if (noMob.length) left.push(['note', L('{0}: mobile cameras may not be warned of.', noMob.map((x) => nameOf(x.cc, en)).join(', '))]);
        if (itBz) left.push(['note', L('Italy: no mobile spots: your server has South Tyrol\'s posts of the day on (Sources).')]);
    }
    const empty = cs.filter((x) => x.mode === 'warn' && !(x.rows > 0));
    if (empty.length) {
        left.push(['label', L('NO DATA')]);
        left.push(v.data && v.data.src === 'base' ? ['note', L('Other countries come with your server\'s base.')] : ['names', sortNames(empty.map((x) => ({ n: nameOf(x.cc, en) }))).map((x) => x.n).join(', ')]);
    }
    // right: off, by group (only the countries off now), how to turn on, the border
    const off = cs.filter((x) => x.mode === 'off');
    right.push(['label', L('OFF ({0})', off.length)]);
    const isOff = (cc) => off.some((x) => x.cc === cc);
    const group = (g) => off.filter((x) => row(x).grp === g).map((x) => nameOf(x.cc, en));
    if (isOff('DE')) right.push(['note', L('Germany: the driver may not use it — 75 euros and a point, even if a passenger turned it on.')]);
    if (isOff('CH') && isOff('LI')) right.push(['note', L('Switzerland: banned outright, even on a phone. Liechtenstein: taken as the same.')]);
    else if (isOff('CH')) right.push(['note', L('Switzerland: banned outright, even on a phone.')]);
    else if (isOff('LI')) right.push(['note', L('Liechtenstein: as in Switzerland, taken as banned.')]);
    if (isOff('TR')) right.push(['note', L('Turkey: banned by law.')]);
    const un = group('unclear'), ns = group('unstudied');
    if (un.length) right.push(['note', L('{0}: the law is unclear, off by default.', un.join(', '))]);
    if (ns.length) right.push(['note', L('{0}: not looked into, off.', ns.join(', '))]);
    const mine = off.filter((x) => { const r = row(x); return r.grp === '' && r.mode !== 'off' && !(itZone && x.cc === 'IT'); }).map((x) => nameOf(x.cc, en));
    if (mine.length) right.push(['note', L('{0}: turned off at your server.', mine.join(', '))]);
    if (itZone && isOff('IT')) right.push(['note', L('Italy: off: your server has it on Zones only with South Tyrol\'s posts of the day (Sources): they would come as zones.')]);
    if (['BA', 'MK', 'SK', 'CY'].some(isOff)) {
        right.push(['label', L('HOW TO TURN ON')]);
        right.push(['note', L('At your server: the Cameras page, Countries: Mode — Warn (Slovakia and Cyprus also Collect), then Save.')]);
        right.push(['note', L('Slovakia and Cyprus not in the list: update the server (its README, Update).')]);
        right.push(['note', L('The car takes the new base at its daily check or with Update the base now.')]);
    }
    right.push(['note', L('Near a border a warning of the next country\'s camera may start up to 1 km before it; near France, an enforcement zone may start still in Germany or Switzerland, 3–4 km out. Going there: turn Warn of cameras off before the border.')]);
    return { left, right };
}

/**
 * A column of blocks from y (the top): the next top; dry: measured only. sz: { names, note } sizes, lh: a line's height
 * by size, label: a section name's height, gap: before a section name.
 */
function column(p, cv, x, y, blocks, sz, dry) {
    const lh = sz.lh || LH;
    blocks.forEach((b, i) => {
        if (b[0] === 'label') {
            if (i) y += sz.gap;
            if (!dry) p.label(cv, x, y + 20, b[1], CW);
            y += sz.label;
            return;
        }
        const size = b[0] === 'names' ? sz.names : sz.note;
        const ls = p.wrap(cv, b[1], size, CW);
        if (!dry) ls.forEach((t, k) => p.tx(cv, t, x, y + size + k * lh[size], size, b[0] === 'amber' ? C.amber : b[0] === 'names' ? C.text : C.dim, { maxW: CW, min: size }));
        y += ls.length * lh[size] + 2;
    });
    return y;
}

const TIGHT = { 24: 30, 22: 28, 20: 23, 18: 20 };
const countries = {
    title: () => L('Cameras: countries'),
    hint: () => L('Where I warn, where not, and why. Your server sets the modes.'),
    draw(p, cv) {
        p._camsRaw = [];
        const v = viewOf(p), en = PT.lang() !== 'ru';
        if (!v || !v.data || v.data.src === 'none' || v.data.src === 'loading' || !(v.countries || []).length) {
            p.note(cv, X, 80, L('No base: the list of countries comes with it.'), CW, { color: C.amber });
            return;
        }
        const B = countryBlocks(v, en);
        // the bottom, the whole width: the sources (as the pack names them, folded to the page's letters) and the footer
        const attr = foldRaw(v.data.attr || '', pageHas);
        const foot = L('Places from the base only: no radar, no mobile police, no sound. Not legal advice: follow the road signs.');
        const bottom = (sz, withFoot) => {
            const lh = sz.lh || LH;
            const src = attr ? fitLines(p, cv, attr, sz.src, BW, 4) : [];
            const ft = withFoot ? p.wrap(cv, foot, sz.note, BW) : [];
            return { src, ft, h: (src.length ? sz.label + src.length * lh[sz.src] : 0) + (ft.length ? 4 + ft.length * lh[sz.note] : 0) + 5 };
        };
        // what fits (CONTRACT-CAMS §V.6): everything at 20 px; the names at 18; the footer under «НЕТ ДАННЫХ» (the left
        // column); the notes at 18; then 18 px lines a little closer
        const tries = [
            { names: 20, note: 20, src: 20, footLeft: false, label: 26, gap: 8 }, { names: 18, note: 20, src: 18, footLeft: false, label: 26, gap: 8 },
            { names: 18, note: 20, src: 18, footLeft: true, label: 26, gap: 8 }, { names: 18, note: 18, src: 18, footLeft: true, label: 26, gap: 8 },
            { names: 18, note: 18, src: 18, footLeft: true, label: 23, gap: 4, lh: TIGHT },
        ];
        let pick = tries[tries.length - 1], bot = null;
        for (const t of tries) {
            const b = bottom(t, !t.footLeft);
            const left = column(p, cv, X, 56, t.footLeft ? B.left.concat([['note', foot]]) : B.left, t, true);
            const right = column(p, cv, XR, 56, B.right, t, true);
            if (Math.max(left, right) + 4 + b.h <= BOTTOM) { pick = t; bot = b; break; }
        }
        if (!bot) bot = bottom(pick, !pick.footLeft);
        const lh = pick.lh || LH;
        const ly = column(p, cv, X, 56, pick.footLeft ? B.left.concat([['note', foot]]) : B.left, pick, false);
        const ry = column(p, cv, XR, 56, B.right, pick, false);
        let y = Math.max(BOTTOM - bot.h, Math.max(ly, ry) + 4);
        if (bot.src.length) {
            p.label(cv, X, y + 20, L('SOURCES'), BW);
            y += pick.label;
            bot.src.forEach((t, i) => { p._camsRaw.push(t); p.tx(cv, t, X, y + pick.src + i * lh[pick.src], pick.src, C.dim, { maxW: BW, min: pick.src }); });
            y += bot.src.length * lh[pick.src];
        }
        if (bot.ft.length) bot.ft.forEach((t, i) => p.tx(cv, t, X, y + 4 + pick.note + i * lh[pick.note], pick.note, C.dim, { maxW: BW, min: pick.note }));
    },
    open(p) { listen(p); },
};

/** The sources' lines drawn in the last frame (Latin as the pack has them), for tools/page_check.js. */
function raw(p) { return (p && p._camsRaw) || []; }

module.exports = { VIEWS: { cams, camsCountries: countries }, card, cardLine, raw, foldRaw, posWords, updateTail, hudWords, countryBlocks, FOLD, glueWrap, retryWhy, demoBlock };
