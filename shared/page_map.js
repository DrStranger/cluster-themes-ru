'use strict';
/**
 * page_map.js - «Карта» (Cat Clusters 0.32): the main screen's map card and the two views behind it, «Карта» and
 * «Карта › Ещё», for Maps on cluster's map (waze-on-cluster, an app of its own: shared/woc_ctl.js talks to it, this
 * file draws). Views as in page_views.js ({ title, hint, draw, open, leave, shown, resume }); page.js loads this file
 * with care (a broken file never stops the page: the main screen then keeps the 0.31 map row).
 *
 *   card(p, cv, x, y, w, h)    the main screen's card «Карта»: its line of state (cardLine) and a tap that opens «Карта»
 *   cardLine(p)                { text, tone: 'grey' | 'amber' | 'green' | 'ok' | 'warn' } the first that applies of the
 *                              contract's C.6.1: not installed, not running, not supported, an iDrive restart to finish,
 *                              the map to turn on or update, built in, off, the phone's map lost, frozen, showing (in the
 *                              theme, a copy, BMW's own; and on the HUD, or why not), no map from the phone, waze.js's own
 *   VIEWS.map                  «Карта»: left, the state, «Вернуть карту на HUD» (the phone's map lost), «Включить карту» /
 *                              «Обновить карту», «Перезапустить iDrive», «Показывать на», «Карта в теме», «Карта ночью»
 *                              (0.36: moved here from «Вид приборов», while the map is in the theme), «В окне темы»
 *                              (a render that copies CarPlay's screen), «Прятать стрелку BMW», «Карточка поворота» (0.36:
 *                              the turn card on BMW's own cluster view, while no theme holds the map): the actions
 *                              first, and nothing below the page (the optional rows give way first, then our words);
 *                              right, the HUD map (0.34: «Карта на HUD» always / only with a route, with Maps on cluster
 *                              0.19, and then what the HUD shows without a route, «Поставить «Авто»»; size, place, turn
 *                              arrow, over BMW's windows) and the copy (crop, zoom, shift; frames a second in the
 *                              developer mode), with chips «HUD · Копия» when both; «Ещё ›» under the title
 *   VIEWS.mapMore              «Карта › Ещё»: left, CarPlay's patch (its Wi-Fi in the developer mode), the CarPlay restart
 *                              (possible, left, why not) and «Перезапустить CarPlay», «Сохранить журналы карты» (0.36:
 *                              Maps on cluster's logs, and the address to fetch them from a phone joined to the car's hotspot); right, «Выключить
 *                              карту», «Обновить состояние» (developer mode), the version of Maps on cluster and
 *                              «Обновить «Карты на приборах»» (0.36: through the Store's updater, shared/store_link.js,
 *                              parked, after a question; then «Вернуть карту на HUD» if the map went), a note;
 *                              «Подробнее ›» under the title
 *   VIEWS.mapRaw               «Карта › Подробнее» (0.36): the reasons Maps on cluster, patchd and the Store gave, as they
 *                              came (English); the views above say only our words
 *   peek(p)                    the main screen came into view (page.js): woc.peek()
 *   raw(p)                     the lines drawn as they came in the last frame (English: the reasons in «Подробнее», a code
 *                              the page has no word for, the logs page's address; tools/page_check.js lets them stay
 *                              Latin on the Russian page)
 *
 * The sockets follow the views (woc.want): the render's only while «Карта» is on top and the screen is seen, patchd's
 * while «Карта», «Карта › Ещё» or «Карта › Подробнее» is; the Store's updater (p.updater, shared/store_link.js) while
 * «Карта › Ещё» or «Подробнее» is; the logs service's only from a press of «Сохранить журналы карты» until «Карта › Ещё»
 * is left. Every press asks woc_ctl.js or store_link.js, which check again before a byte goes out; a refusal is said in
 * our words (its own words in «Подробнее»), and never sent again by itself. The questions (p.ask) come before whatever
 * restarts CarPlay or iDrive or the map: «Вернуть карту на HUD», «Перезапустить CarPlay», «Перезапустить iDrive»,
 * «Включить карту», «Обновить карту», «Выключить карту» (patchd restarts CarPlay at once where it can) and «Обновить
 * «Карты на приборах»» (its render restarts: the map drops for a moment); each of them only parked (woc_ctl.js parked()),
 * the button off with its reason otherwise. The developer's rows (page_dev.js devOn()) only in the developer mode.
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const WocCtl = require('./woc_ctl');
const S = require('./page_style');
// the developer mode (page_dev.js devOn()), loaded with care: without it the developer's rows stay away
let DEV = null;
try { DEV = require('./page_dev'); } catch (e) { DEV = null; }

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;
const CW = (BW - 24) / 2, XR = X + CW + 24;            // two columns, as «Вид приборов»
const RH = S.ROW, GAP = 6;                              // a row (0.36: 64, as every view's)
const C = S.C;
const TONE = { grey: C.dim, amber: C.amber, green: C.live };
// a list row's value (D8): in page.js pickRow's own value colour while the row takes a press (no colour of ours, so it
// stays the one every other row's value has), grey while it does not
const dimIfOff = (on) => (on ? {} : { color: C.dim });
const STREAM_LOST = /^Stream lost/;
const PARK = ['noSpeed', 'hold', 'notP', 'moving', 'demo'];   // woc_ctl.js parked()'s reasons: the button shown off, with them
const LH = { 24: 30, 22: 28, 20: 24 };                      // a line's height by the text's size
const TURN_CARDS = WocCtl.TURN_CARDS || ['off', 'bottom', 'top'];
/** The developer mode is on (page_dev.js; false when it did not load or throws). */
function devOn(p) { try { return !!(DEV && typeof DEV.devOn === 'function' && DEV.devOn(p)); } catch (e) { return false; } }

/* ---------------- what the card and the views read ---------------- */
function wocOf(p) { return p.woc || null; }
/** The render's fresh status (woc_ctl.js W(): its socket or waze.js's file), or waze.js's alone without woc_ctl. */
function Wof(p) {
    const w = wocOf(p);
    if (w) { try { return w.W(); } catch (e) { return null; } }
    const h = p.E.cluster && p.E.cluster.hud;
    return (h && h.waze && h.waze.st) || null;
}
function safe(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }
const can = (p, kind) => { const w = wocOf(p); return w ? safe(() => w.can(kind), { ok: false, why: 'noLink' }) : { ok: false, why: 'noLink' }; };
const shown = (p, k) => { const w = wocOf(p); if (w) return safe(() => w.shown(k), null); const W = Wof(p); return W && W.map ? W.map[k] : null; };
/** The theme the cluster shows now, by its name on the page. */
function themeNow(p) {
    const e = p.E.cluster, h = e && e.hud;
    return h && h.activeName && h.activeName !== 'off' ? p.themeName(e, h.activeName) : '';
}
/** Which map the phone's stream lost: 'hud' | 'cluster' | null (C.5). */
function lost(W) {
    if (!W || !W.map) return null;
    if (W.map.hud === 1 && W.map.hud_why === 'stream_lost') return 'hud';
    if (W.map.cluster === 1 && STREAM_LOST.test(W.reason || '')) return 'cluster';
    return null;
}

/** 0.36.0: Maps on cluster is not on this car (no render's status, its patch not there): nothing of its own to offer. */
function notInstalled(p) {
    const w = wocOf(p);
    return !!w && !Wof(p) && safe(() => w.installed(), null) === false;
}

/* ---------------- the card's line (C.6.1) ---------------- */
function cardLine(p) {
    const w = wocOf(p), W = Wof(p), ps = w ? w.ps : null;
    const M = w ? safe(() => w.marker(), null) : null, inst = w ? safe(() => w.installed(), null) : null;
    const m = W && W.map ? W.map : {};
    if (!W && inst === false) return { text: L('not installed: Maps on cluster is in the Store'), tone: 'grey' };
    if (!W) return { text: L('not running'), tone: 'amber' };
    if (W.state === 'unsupported') return { text: L('not supported on this car'), tone: 'grey' };
    if (M || (ps && ps.pending)) return { text: L('restart iDrive to complete the change'), tone: 'amber' };
    // patchd's last status, held or from the main screen's peek, says the map needs turning on or an update (C.5's
    // rules of «Включить карту» by patchd's state alone: the button itself also needs the socket held and «стоим»)
    if (w && ps && WocCtl.applyWhy(ps, M) === null) return { text: !ps.recovered && WocCtl.stale(ps) ? L('the map needs an update') : L('the map needs turning on'), tone: 'amber' };
    if (ps && typeof ps.conflict === 'string' && /^built in/.test(ps.conflict)) return { text: L('the map is built into the cluster already'), tone: 'grey' };
    if (m.cluster === 0 && m.hud === 0) return { text: L('turned off'), tone: 'grey' };
    const l = lost(W);
    if (l) {
        const cr = ps && ps.carplay_restart && typeof ps.carplay_restart === 'object' ? ps.carplay_restart : null;
        // no button to name: woc 0.16.10, or patchd cannot restart CarPlay alone until iDrive restarts (possible false)
        if (!cr || cr.possible === false) return { text: PT.wazeText('streamLost'), tone: 'amber' };
        return { text: l === 'hud' ? L('the phone\'s map is lost: press Restore the HUD map or reconnect the phone') : L('the phone\'s map is lost: press Restore the map or reconnect the phone'), tone: 'amber' };
    }
    if (W.state === 'frozen') return { text: L('the picture froze: reconnect the phone'), tone: 'amber' };
    const clusterUp = m.cluster === 1 && W.state === 'showing', hudUp = m.hud === 1 && (m.hud_why === '' || m.hud_why === 'shared');
    if (clusterUp || hudUp) {
        const th = themeNow(p) || '';
        let t;
        if (!clusterUp) t = L('on the HUD');
        else {
            t = !W.hosted ? L('on BMW\'s cluster') : m.mirror && m.mirror.source === 'mirror' ? L('a copy of CarPlay in the {0} theme', th) : L('in the {0} theme', th);
            if (m.hud === 1) t = hudUp ? L('{0} and on the HUD', t) : L('{0} · on the HUD: {1}', t, PT.hudWhy(m.hud_why, m.hud_others));
        }
        return { text: t, tone: 'green' };
    }
    // 0.34: Maps on cluster 0.19's HUD map only with a route: none running, not known yet, or the map comes (no fault)
    if (m.hud === 1 && ['no_route', 'route_wait', 'route_soon'].indexOf(m.hud_why) >= 0) return { text: L('on the HUD: {0}', PT.hudWhy(m.hud_why)), tone: 'green' };
    if (m.hud_why === 'no_phone_stream' || W.state === 'idle' || W.state === 'starting') return { text: L('no map from the phone: start the navigation in CarPlay'), tone: 'grey' };
    const mi = safe(() => p.mapInfo(), { ok: true, text: '' });
    return { text: mi.text, tone: mi.ok === false ? 'amber' : 'grey' };
}

/** The main screen's card «Карта» (where «Карта в теме» was): the title, the line, a tap opens the view. */
function card(p, cv, x, y, w, h) {
    p.glass(cv, x, y, w, h, false);
    p.tx(cv, L('Map'), x + 24, y + 34, 26, C.white, { font: 'bold', maxW: w - 80 });
    const ln = cardLine(p);
    p.tx(cv, ln.text, x + 24, y + 64, 22, TONE[ln.tone] || C.dim, { maxW: w - 80 });
    chevronR(cv, x + w - 34, y + h / 2, C.dim, 10);
    cv.target(x, y, w, h, () => p.open({ v: 'map' }), 'map', 16);
}

/* ---------------- the sockets follow the views ---------------- */
/** Which sockets the views need now (after the turn: a view left and another opened in one go count once). */
function sync(p) {
    const w = wocOf(p);
    if (!w || p._mapSyncQ) return;
    p._mapSyncQ = true;
    setImmediate(() => {
        p._mapSyncQ = false;
        const top = p.top().v, seen = p.seen !== false, any = seen && (top === 'map' || top === 'mapMore' || top === 'mapRaw');
        safe(() => w.want({ ctl: seen && top === 'map', patch: any, view: any, logs: seen && top === 'mapMore' }));
        // 0.36: the Store's updater for the version and «Обновить «Карты на приборах»» (shared/store_link.js)
        if (p.updater) safe(() => p.updater.want(seen && (top === 'mapMore' || top === 'mapRaw')));
    });
}
/** The main screen came into view: patchd's status, if the last one is old (woc_ctl.js peek). */
function peek(p) { const w = wocOf(p); if (w) safe(() => w.peek()); }

/* ---------------- pieces ---------------- */
const arrow = S.arrow;                                  // ‹ › ˄ ˅ as strokes (page_style.js)
function chevronR(cv, x, y, c, s) { arrow(cv, x, y, 'right', c, s); }
/** A square button with an arrow (56 x 56); run null: shown off, no place. */
function arrowBtn(p, cv, x, y, d, run, key) {
    cv.roundRect(x, y, 56, RH, 12, run ? '#ffffff17' : '#ffffff08');
    arrow(cv, x + 28, y + RH / 2, d, run ? C.text : '#ffffff40', 10);
    if (run) cv.target(x, y, 56, RH, run, key, 12);
}
/** s wrapped to w in at most max lines (0: none); when lines are left out the last kept one ends in «…». */
function fitLines(p, cv, s, size, w, max) {
    const all = p.wrap(cv, s, size, w);
    if (all.length <= max) return all;
    const out = all.slice(0, Math.max(0, max));
    if (!out.length) return out;
    const opt = { font: 'label', literal: true };
    let t = out[out.length - 1];
    while (t.indexOf(' ') > 0 && cv.textWidth(t + '…', size, opt) > w) t = t.slice(0, t.lastIndexOf(' '));
    out[out.length - 1] = t.replace(/[\s,;:.]+$/, '') + '…';
    return out;
}
function drawLines(p, cv, x, y, ls, size, color, w, raw) {
    ls.forEach((t, i) => {
        if (raw) (p._mapRaw = p._mapRaw || []).push(t);
        p.tx(cv, t, x, y + i * LH[size], size, color, { maxW: w });
    });
    return y + ls.length * LH[size];
}
/** patchd's or the render's own words (English, as they came), small, wrapped to `lines` (2), «…» when cut; kept for the checks (raw()). */
function rawNote(p, cv, x, y, s, w, lines) {
    return drawLines(p, cv, x, y, fitLines(p, cv, s, 20, w, lines == null ? 2 : lines), 20, C.dim, w, true);
}
/** One line of state, wrapped to `lines` (2) at most, «…» when cut; returns the next baseline. */
function say(p, cv, x, y, s, w, color, size, lines) {
    size = size || 22;
    return drawLines(p, cv, x, y, fitLines(p, cv, s, size, w, lines || 2), size, color || C.text, w);
}
/** Seconds left to a wall-clock moment (patchd's possibleAt), at least 1. */
function secsTo(at) { return Math.max(1, Math.ceil((at - Date.now()) / 1000)); }
/** A redraw a second from now while something counts down. */
function tick(p) { if (!p._mapTimer) p._mapTimer = setTimeout(() => { p._mapTimer = null; p.kick(); }, 1000); }

/** What woc_ctl.js last heard back (a refusal, a save not done, own settings, iDrive restarting): [words, reason]. */
function answer(p) {
    const w = wocOf(p), m = w && w.msg;
    if (!m) return null;
    if (m.kind === 'own') return [L('Drivers\' own settings are on in Maps on cluster: change things there'), m.reason];
    if (m.kind === 'rebooting') return [L('Restarting iDrive…'), ''];
    if (m.kind === 'refused') return [/-/.test(m.cmd) || ['cluster', 'hud'].indexOf(m.cmd) >= 0 ? L('Maps on cluster did not save it') : L('Maps on cluster said no'), m.reason];
    return null;
}
/** The CarPlay restart's progress or end, in words: [words, reason, tone] or null. */
function restartSaid(p) {
    const w = wocOf(p), rs = w && w.rs;
    if (!rs) return null;
    switch (rs.phase) {
        case 'asking': tick(p); return [L('Asking…'), '', 'grey'];
        case 'restarting': return [L('Restarting CarPlay…'), '', 'grey'];
        case 'done': return [L('CarPlay restarted, waiting for the map…'), '', 'grey'];
        case 'back': tick(p); return [L('The map is back'), '', 'green'];
        case 'notBack': return [L('The map did not come back: switch the car off and on'), '', 'amber'];
        case 'noRoute': return [L('No route now: the map comes back with one'), '', 'grey'];
        case 'noAnswer': return [L('no answer from Maps on cluster'), '', 'amber'];
        case 'failed': {
            const n = rs.code === 'limit' && typeof rs.possibleAt === 'number' ? secsTo(rs.possibleAt) : null;
            if (rs.code === 'limit') tick(p);
            const words = PT.restartCode(rs.code, n);
            return words ? [words, rs.reason, 'amber'] : [rs.reason || rs.code, '', 'amber'];
        }
        default: return null;
    }
}
/** Why a button waits, in words ('' when it doesn't); a countdown redraws every second. */
function why(p, c) {
    if (!c || c.ok) return '';
    if (c.why === 'wait' || c.why === 'hold') tick(p);
    return PT.mapWhy(c.why, c.n);
}
/** The write rows' common note: '' (they can be used), or why not (C.6.2 point 10). */
function writeNote(p) {
    const w = wocOf(p);
    if (!w) return L('no link to Maps on cluster');
    const c = can(p, 'pair');
    if (c.ok) return '';
    if (c.why === 'busy') return L('Maps on cluster is open there: close it to change things here');
    if (c.why === 'own') return L('Drivers\' own settings are on in Maps on cluster: change things there');
    if (c.why === 'noCtl' && !Wof(p)) return L('not running');
    if (c.why === 'noCtl' || (c.why === 'noPatch' && w.pt && w.pt.sock && !w.ps)) return L('connecting…');
    return L('no link to Maps on cluster');
}

/* ---------------- the buttons that ask first (C.6.4) ---------------- */
function askRestart(p, v) {
    if (!can(p, 'restart').ok) return;
    p.ask({
        title: L('Restart CarPlay?'),
        lines: [L('The CarPlay screen goes dark for 15-20 seconds; the phone connects again by itself.'), L('A call through CarPlay may leave the car\'s speakers or drop.'), L('Parked only, lever in P.')],
        yes: L('Restart'), no: L('Cancel'),
        // «Да»: every rule again (woc_ctl.js restart() checks before it sends); what changed is said, nothing sent
        run: () => { const r = safe(() => wocOf(p).restart(), { ok: false, why: 'noLink' }); v.why = r && !r.ok ? { why: r.why, n: r.n } : null; p.kick(); },
    });
}
function askReboot(p, v) {
    if (!can(p, 'reboot').ok) return;
    p.ask({
        title: L('Restart iDrive?'), lines: [L('The screen goes dark for about a minute.'), L('Parked only.')],
        yes: L('Restart'), no: L('Cancel'),
        run: () => { const ok = safe(() => wocOf(p).reboot(), false); v.why = ok ? null : { why: can(p, 'reboot').why, n: can(p, 'reboot').n }; p.kick(); },
    });
}
// turning the patch on or off: patchd restarts CarPlay at once where it can, as carplay-restart does (the same question)
const DARK = () => [L('CarPlay restarts at once where it can: its screen goes dark for 15-20 seconds, the phone connects again by itself.'),
    L('A call through CarPlay may leave the car\'s speakers or drop.'), L('Parked only, lever in P.')];
function askRevert(p, v) {
    if (!can(p, 'revert').ok) return;
    p.ask({
        title: L('Turn the map on the cluster off?'), lines: [L('CarPlay stops giving the map until you press Turn the map on.')].concat(DARK()),
        yes: L('Turn off'), no: L('Cancel'),
        // «Да»: woc_ctl.js revert() checks every rule again (parked too); what changed shows as the button's reason
        run: () => { safe(() => wocOf(p).revert(), false); p.kick(); },
    });
}
function pressApply(p, v) {
    const c = can(p, 'apply');
    if (!c.ok) return;
    const rec = c.why === 'recovered';
    p.ask({
        title: rec ? L('Turn the map on again?') : c.why === 'update' ? L('Update the map?') : L('Turn the map on?'),
        lines: (rec ? [L('iDrive restarted with this patch and took it off by itself.')] : []).concat(DARK()),
        yes: L('Turn on'), no: L('Cancel'),
        run: () => { safe(() => wocOf(p).apply(), false); p.kick(); },
    });
}

/* ---------------- «Карта» ---------------- */
const SHOW = () => [['cluster', L('the cluster')], ['hud', L('HUD')], ['both', L('the cluster and HUD')], ['none', L('nowhere')]];
function showNow(p) {
    const c = shown(p, 'cluster'), h = shown(p, 'hud');
    if (c === null && h === null) return null;
    return c === 1 && h === 1 ? 'both' : c === 1 ? 'cluster' : h === 1 ? 'hud' : 'none';
}
const CROP = () => [['map', L('Only the map (auto)')], ['map_cards', L('With Google\'s cards')], ['full', L('The whole screen')]];

/**
 * The left column: the state (and the last answer), the restore button, «Включить карту» / «Обновить карту»,
 * «Перезапустить iDrive», then where, in the theme, at night, the window, BMW's arrow, the turn card on BMW's view.
 * Never below the page (bottom, 561 at most): when it would be, the optional rows give way (the turn card, BMW's arrow,
 * the window, the map at night), then our words (one line). 0.36: no reason as it came here (they are in «Подробнее»).
 */
function leftColumn(p, cv, v, bottom) {
    const w = wocOf(p), W = Wof(p), ps = w ? w.ps : null, rs = w && w.rs;
    const B = Math.min(typeof bottom === 'number' && bottom > 0 ? bottom : 561, 561);
    const ln = cardLine(p), ans = answer(p);
    // «Вернуть карту на HUD»: only while the phone's map is lost (C.5, C.8); none when patchd can't restart CarPlay
    const lostAt = lost(W), cr = ps && ps.carplay_restart && typeof ps.carplay_restart === 'object' ? ps.carplay_restart : null;
    const restore = lostAt && !(rs && rs.phase === 'back') ? (ps && !cr ? 'old' : cr && cr.possible === false ? 'impossible' : 'button') : null;
    const c = restore === 'button' ? can(p, 'restart') : null;
    const rsw = restore === 'button' || (!restore && rs && ['back', 'notBack', 'noRoute', 'noAnswer', 'failed', 'done', 'restarting', 'asking'].indexOf(rs.phase) >= 0) ? restartSaid(p) : null;
    const wy = v.why ? PT.mapWhy(v.why.why, v.why.n) : '';
    const below = restore === 'button' ? (rsw ? rsw : wy || !c.ok ? [wy || why(p, c), '', 'grey'] : null) : rsw;
    // «Включить карту» / «Обновить карту»: allowed, or off while the car is not parked (with why)
    const a = can(p, 'apply'), applyOn = a.ok || PARK.indexOf(a.why) >= 0;
    const busyWords = !applyOn && ps && ps.busy === 'carplay' ? (ps.reason === 'reverting' ? L('Turning the map off…') : ps.reason === 'applying' ? L('Turning the map on…') : L('An operation is running…')) : '';
    // «Перезапустить iDrive»: while a change waits for it; else not shown
    const r = can(p, 'reboot');
    const rebootOn = r.ok || (r.why !== 'noPending' && r.why !== 'noLink' && ps && (ps.pending || ps.carplay === 'deferred' || safe(() => w.marker(), null)));
    // the settings
    const e = p.E.cluster, pair = can(p, 'pair').ok, rend = can(p, 'render').ok;
    const mir = W && W.map && W.map.mirror;
    const inTheme = !!(e && e.hud && p.get(e, 'mapInTheme') === true);
    // 0.36: the turn card on BMW's own cluster view: a render that says turn_card, its map on the cluster, not in a theme
    const tc = W && W.map && TURN_CARDS.indexOf(W.map.turn_card) >= 0 && !W.hosted && W.map.cluster !== 0 ? shown(p, 'turn_card') : null;
    // a render without turn_card (Maps on cluster before 0.20) where the card would be: the row dim, «после обновления»
    const tcOld = !!(W && W.map && !W.map.turn_card && !W.hosted && W.map.cluster !== 0);
    const lim = { words: 2, window: !!(mir && shown(p, 'cluster') === 1), guide: !!(W && W.map), night: inTheme && !!p.item(e, 'mapNight'), card: TURN_CARDS.indexOf(tc) >= 0 || tcOld };

    /** The column once: dry, only its height (what would be drawn); else drawn. Returns the y after it. */
    const run = (dry) => {
        let y = 56;
        const words = (yy, s, color, size) => { const ls = fitLines(p, cv, s, size || 22, CW, lim.words); return dry ? yy + ls.length * LH[size || 22] : drawLines(p, cv, X, yy, ls, size || 22, color, CW); };
        // 1. the state, and what was last heard back (its own words: «Ещё › Подробнее»)
        y = words(y + 24, ln.text, ln.tone === 'green' ? C.live : ln.tone === 'amber' ? C.amber : C.text, 24) - 4;
        if (ans) y = words(y + 2, ans[0], C.amber) - 2;
        y += 8;
        // 2. the restore button, or why there is none
        if (restore === 'old') y = words(y + 22, L('Update Maps on cluster or reconnect the phone'), C.amber) + 6;
        else if (restore === 'impossible') y = words(y + 22, L('CarPlay restart: {0}', L('not until iDrive restarts')), C.amber) + 6;
        else if (restore === 'button') {
            if (!dry) p.button(cv, X, y, CW, RH, lostAt === 'hud' ? L('Restore the HUD map') : L('Restore the map'), () => askRestart(p, v), 'restore', { primary: true, color: C.amber, disabled: !c.ok });
            y += RH + 4;
            if (below) y = words(y + 20, below[0], TONE[below[2]] || C.dim) - 2;
            y += 8;
        } else if (below) {
            y = words(y + 20, below[0], TONE[below[2]] || C.dim) - 2;
            y += 8;
        }
        // 3. «Включить карту» / «Обновить карту»
        if (applyOn) {
            const upd = a.ok ? a.why === 'update' : !ps.recovered && WocCtl.stale(ps);
            if (!dry) p.button(cv, X, y, CW, RH, upd ? L('Update the map') : L('Turn the map on'), () => pressApply(p, v), 'apply', { primary: true, disabled: !a.ok });
            if (a.ok) y += RH + GAP;
            else y = words(y + RH + 4 + 20, why(p, a), C.dim) - 2 + 8;
        } else if (busyWords) y = words(y + 22, busyWords, C.dim) + 4;
        // 4. «Перезапустить iDrive»
        if (rebootOn) {
            if (!dry) {
                if (r.ok) p.button(cv, X, y, CW, RH, L('Restart iDrive'), () => askReboot(p, v), 'reboot', { primary: true });
                else {
                    p.glass(cv, X, y, CW, RH, false);
                    p.tx(cv, L('Restart iDrive'), X + 20, y + RH / 2 + 8, 24, C.dim, { maxW: CW * 0.45 });
                    p.tx(cv, why(p, r), X + CW - 20, y + RH / 2 + 7, 20, C.dim, { align: 'right', maxW: CW * 0.5 });
                }
            }
            y += RH + GAP;
        }
        // 5. where the map shows (a pair)
        const now = showNow(p), lbl = (SHOW().find((o) => o[0] === now) || [null, ''])[1];
        if (!dry) p.pickRow(cv, X, y, CW, L('Show on'), lbl, pair ? () => p.pick({ title: L('Show on'), options: SHOW(), value: now, set: (x) => { safe(() => w.show(x)); p.kick(); } }) : null, 'set:show', RH, dimIfOff(pair));
        y += RH + GAP;
        // 6. the map in the theme (our own setting), and 0.36: how dark at night (100 / 80 / 60 %), only while it is on
        if (e && e.hud) {
            if (!dry) p.toggleRow(cv, X, y, CW, L('Map in the theme'), inTheme, () => p.set(e, 'mapInTheme', !inTheme), 'set:mapInTheme', RH);
            y += RH + GAP;
        }
        if (lim.night) {
            if (!dry) {
                const mn = p.get(e, 'mapNight'), MN = [[100, '100 %'], [80, '80 %'], [60, '60 %']], nl = (MN.find((o) => o[0] === mn) || MN[0])[1];
                p.pickRow(cv, X, y, CW, L('Map at night'), nl, () => p.pick({ title: L('Map at night'), options: MN, value: mn, set: (x) => p.set(e, 'mapNight', x) }), 'set:mapNight', RH);
            }
            y += RH + GAP;
        }
        // 7. what the theme's window shows: only a render that copies CarPlay's screen, with the map on the cluster
        if (lim.window) {
            const mode = mir.mode === 'carplay' || mir.mode === 'test' ? 'carplay' : 'off';
            const opts = [['off', L('The phone\'s map')], ['carplay', L('A copy of CarPlay')]];
            if (!dry) {
                p.pickRow(cv, X, y, CW, L('In the theme\'s window'), opts.find((o) => o[0] === mode)[1],
                    rend ? () => p.pick({ title: L('In the theme\'s window'), options: opts, value: mode, set: (x) => { safe(() => w.mirror('mode', x)); p.kick(); } }) : null, 'set:window', RH,
                    dimIfOff(rend));
            }
            y += RH + GAP;
        }
        // 8. BMW's own turn arrow hidden (the render keeps it)
        if (lim.guide) {
            const hide = shown(p, 'hide_bmw_guidance') === 1;
            if (!dry) toggle(p, cv, X, y, CW, L('Hide BMW\'s turn arrow'), hide, rend ? () => { safe(() => w.guide(!hide)); p.kick(); } : null, 'set:guide');
            y += RH + GAP;
        }
        // 9. 0.36: the turn card on BMW's own cluster view (the render keeps it): off, at the bottom, at the top; an older
        // render: the row dim with no press, «after the update» (of Maps on cluster: «Карта › Ещё» offers it)
        if (lim.card && tcOld) {
            if (!dry) p.pickRow(cv, X, y, CW, L('Turn card'), L('after the update'), null, 'set:turnCard', RH, dimIfOff(false));
            y += RH + GAP;
        } else if (lim.card) {
            const opts = TC(), lb = (opts.find((o) => o[0] === tc) || [null, ''])[1];
            if (!dry) {
                p.pickRow(cv, X, y, CW, L('Turn card'), lb, rend ? () => p.pick({ title: L('Turn card on BMW\'s view'), options: opts, value: tc,
                    set: (x) => { if (x !== tc) safe(() => w.turnCardMode(x)); p.kick(); } }) : null, 'set:turnCard', RH, dimIfOff(rend));
            }
            y += RH + GAP;
            // the car gives the card no turns (its cluster's navigation view is off, or the assistance view)
            if (W.map.turn_card_blocked && tc !== 'off') y = words(y + 20, L('The card stays empty: the cluster\'s navigation view is off'), C.amber) + 2;
        }
        return y;
    };
    // the last row's bottom on the page: else the optional rows give way, then our words
    const cuts = [() => { lim.card = false; }, () => { lim.guide = false; }, () => { lim.window = false; }, () => { lim.night = false; }, () => { lim.words = 1; }];
    for (let i = 0; i < cuts.length && run(true) - GAP > B; i++) cuts[i]();
    return run(false);
}
/** The turn card's places on BMW's own view (the render's values). */
const TC = () => [['top', L('Top of the map')], ['bottom', L('Bottom of the map')], ['off', L('none')]];

/** The right column: the HUD map (while it is on) and the copy (while it is chosen); chips when both. */
function rightColumn(p, cv, v) {
    const w = wocOf(p), W = Wof(p);
    if (!W || !W.map) return;
    const hudOn = shown(p, 'hud') === 1, mir = W.map.mirror, copyOn = !!(mir && (mir.mode === 'carplay' || mir.mode === 'test') && shown(p, 'cluster') === 1);
    let y = 56, tab = hudOn ? 'hud' : 'copy', beside = 0;
    if (hudOn && copyOn) {
        if (v.tab !== 'hud' && v.tab !== 'copy') v.tab = 'hud';
        tab = v.tab;
        beside = p.chips(cv, XR, y, [{ text: L('HUD'), on: tab === 'hud', run: () => { v.tab = 'hud'; p.kick(); }, key: 'tab:hud' },
            { text: L('Copy'), on: tab === 'copy', run: () => { v.tab = 'copy'; p.kick(); }, key: 'tab:copy' }], { minW: 120 });
        y += 52 + 12;
    } else if (!hudOn && !copyOn) return;
    // 0.36 (rows of 64): with the chips, the HUD's state goes beside them, so its rows still end above the page's bottom
    if (tab === 'hud') hudBlock(p, cv, w, W, y, beside);
    else copyBlock(p, cv, w, W, y);
}

/**
 * 0.34 «Карта на HUD: Только с маршрутом»: what the HUD shows without a route (the first that applies), and «Поставить
 * «Авто»» beside it, in one row (C.5). camsHud: the cameras on and shown on the HUD; their window needs our layout's
 * directions, so without such a layout (none, off, a calibration, «Подсказки поворотов» off) the hint says so.
 */
function routeHint(p, cv, y) {
    const e = p.E.hud, has = !!(e && e.hud);
    const camsHud = p.kget('camsOn') !== false && p.kget('camsWhere') !== 'cluster';
    const chosen = has ? p.chosen(e) : null, byMode = has && p.get(e, 'byMode') === true;
    let hint;
    if (!has || p.get(e, 'on') === false || chosen === 'off') hint = camsHud ? L('Without a route: BMW\'s HUD, no cameras') : L('Without a route: BMW\'s own HUD');
    else if (camsHud && (p.get(e, 'navDirections') === 'off' || ['grid', 'wincal'].indexOf(chosen) >= 0)) hint = L('Without a route: no cameras on the HUD');
    else if (byMode) hint = L('Without a route: as in Themes by mode');
    else if (chosen === 'auto') hint = L('Without a route: the Auto layout');
    else hint = L('Without a route: the {0} layout', p.themeName(e, chosen));
    const btn = has && !byMode && chosen !== 'auto';
    const bw = btn ? Math.ceil(cv.textWidth(L('Use Auto'), 22, { font: 'bold', literal: true })) + 48 : 0;
    if (btn) p.button(cv, XR + CW - bw, y, bw, RH, L('Use Auto'), () => { p.chooseLayout(e, p.lookKey(e), 'auto'); }, 'set:hudAuto', { size: 22 });
    p.tx(cv, hint, XR + 4, y + RH / 2 + 8, 22, C.dim, { maxW: CW - bw - (btn ? 20 : 8) });
    return y + RH + GAP;
}

function hudBlock(p, cv, w, W, y, beside) {
    const m = W.map, pair = can(p, 'pair').ok, rend = can(p, 'render').ok;
    // 0.34: no route, not known yet, the map coming (Maps on cluster 0.19, «Только с маршрутом»): grey, not a fault
    const calm = ['no_route', 'route_wait', 'route_soon'].indexOf(m.hud_why) >= 0;
    const stTone = m.hud_why === '' || m.hud_why === 'shared' ? C.live : calm ? C.dim : C.amber, stText = L('HUD: {0}', PT.hudWhy(m.hud_why, m.hud_others));
    if (beside) { const bw = XR + CW - beside - 10; drawLines(p, cv, beside + 10, 56 + 22, fitLines(p, cv, stText, 20, bw, 2), 20, stTone, bw); }
    else y = say(p, cv, XR, y + 24, stText, CW, stTone) + 2;
    // 0.34 «Карта на HUD» (C.5): only for a render whose status has hud_map_when (0.19); the render keeps it, a press sends it
    const when = shown(p, 'hud_map_when');
    if (when === 'always' || when === 'route') {
        p.pickRow(cv, XR, y, CW, L('Map on the HUD'), when === 'route' ? L('Only with a route') : L('Always'),
            rend ? () => p.pick({ title: L('Map on the HUD'), options: [['always', L('Always')], ['route', L('Only with a route')]], value: when,
                set: (x) => { if (x !== when) safe(() => w.hudWhen(x)); p.kick(); } }) : null, 'set:hudMapWhen', RH, dimIfOff(rend));
        y += RH + GAP;
        if (when === 'route') y = routeHint(p, cv, y);
    }
    // the size: steps of 5 from 30 to the widest (85 when not known); 0 is the standard box; the first step from 0: 60 up, 55 down
    const asked = shown(p, 'hud_width_asked'), cur = typeof asked === 'number' ? asked : (shown(p, 'hud_width_pct') || 0);
    const max = Math.min(100, typeof m.hud_max_pct === 'number' && m.hud_max_pct >= 30 ? m.hud_max_pct : 85);
    const dn = cur === 0 ? Math.min(55, max) : Math.floor((cur - 1) / 5) * 5 >= 30 ? Math.floor((cur - 1) / 5) * 5 : null;
    const up = cur === 0 ? Math.min(60, max) : Math.floor(cur / 5) * 5 + 5 <= max ? Math.floor(cur / 5) * 5 + 5 : null;
    p.glass(cv, XR, y, CW, RH, false);
    p.tx(cv, L('Size'), XR + 20, y + RH / 2 + 8, 24, C.text, { maxW: 150 });
    const bx = XR + 180;
    stepBtn(p, cv, bx, y, '-', pair && dn !== null ? () => { safe(() => w.hudSize(dn)); p.kick(); } : null, 'dn:hudSize');
    // the value in page.js stepRow's value colour (page_style.js C.value)
    p.tx(cv, cur === 0 ? L('standard (57 %)') : cur + ' %', bx + 64 + 100, y + RH / 2 + 8, 22, pair ? C.value : C.dim, { align: 'center', font: 'bold', maxW: 196 });
    stepBtn(p, cv, bx + 64 + 200, y, '+', pair && up !== null ? () => { safe(() => w.hudSize(up)); p.kick(); } : null, 'up:hudSize');
    const rx = bx + 64 + 200 + 64 + 10;
    p.button(cv, rx, y + 2, XR + CW - 8 - rx, RH - 4, L('Reset'), () => { safe(() => w.hudSize(0)); p.kick(); }, 'reset:hudSize', { disabled: !pair || cur === 0, size: 22 });
    y += RH + GAP;
    // the place: steps of 10 px from where it is now, and the centre
    const hx = typeof shown(p, 'hud_x') === 'number' ? shown(p, 'hud_x') : 0, hy = typeof shown(p, 'hud_y') === 'number' ? shown(p, 'hud_y') : 0;
    const clamp = (n) => Math.max(-800, Math.min(800, n));
    const move = (dx, dy) => (pair ? () => { safe(() => w.hudPos(clamp(hx + dx), clamp(hy + dy))); p.kick(); } : null);
    p.glass(cv, XR, y, CW, RH, false);
    p.tx(cv, L('Position'), XR + 20, y + RH / 2 + 8, 24, C.text, { maxW: 150 });
    let ax = XR + 180;
    [['left', -10, 0], ['right', 10, 0], ['up', 0, -10], ['down', 0, 10]].forEach((d) => { arrowBtn(p, cv, ax, y, d[0], move(d[1], d[2]), 'pos:' + d[0]); ax += 62; });
    p.button(cv, ax + 4, y + 2, XR + CW - 8 - ax - 4, RH - 4, L('Centred'), () => { safe(() => w.hudPos(0, 0)); p.kick(); }, 'pos:centre', { disabled: !pair || (hx === 0 && hy === 0), size: 22 });
    y += RH + GAP;
    const card = shown(p, 'hud_turn_card') === 1;
    y = toggle(p, cv, XR, y, CW, L('Manoeuvre arrow on the HUD'), card, rend ? () => { safe(() => w.turnCard(!card)); p.kick(); } : null, 'set:hudCard');
    const keep = shown(p, 'hud_keep_shown') === 1;
    toggle(p, cv, XR, y, CW, L('Over BMW\'s windows'), keep, pair ? () => { safe(() => w.keepShown(!keep)); p.kick(); } : null, 'set:hudKeep');
}

function copyBlock(p, cv, w, W, y) {
    const m = W.map.mirror, rend = can(p, 'render').ok;
    const state = m.state === 'showing' ? L('Copy: running, {0} fps', Math.round(m.rate || m.fps || 0))
        : m.state === 'failed' || m.state === 'retrying' ? L('Copy: not working: {0}', PT.mirrorWhy(m.why)) : L('Copy: waiting for CarPlay on the screen');
    const raw = (m.state === 'failed' || m.state === 'retrying') && !Object.prototype.hasOwnProperty.call(PT.MIRROR_WHY || {}, m.why);
    if (raw) (p._mapRaw = p._mapRaw || []).push(state);
    y = say(p, cv, XR, y + 24, state, CW, m.state === 'showing' ? C.live : C.amber) + 2;
    const crop = /^map/.test(m.crop) && m.crop !== 'map_cards' ? 'map' : m.crop === 'map_cards' || m.crop === 'full' ? m.crop : 'map';
    y = p.pickRow(cv, XR, y, CW, L('Crop'), (CROP().find((o) => o[0] === crop) || [0, ''])[1],
        rend ? () => p.pick({ title: L('Crop'), options: CROP(), value: crop, set: (x) => { safe(() => w.mirror('crop', x)); p.kick(); } }) : null, 'set:crop', RH, dimIfOff(rend)) - 8 + GAP;
    // zoom: larger, smaller, none
    const bw = (CW - 2 * 10) / 3;
    [['+1', L('Larger')], ['-1', L('Smaller')], ['0', L('Reset')]].forEach((z, i) => p.button(cv, XR + i * (bw + 10), y, bw, RH, z[1], () => { safe(() => w.mirror('zoom', z[0])); p.kick(); }, 'zoom:' + z[0], { disabled: !rend, size: 22 }));
    y += RH + GAP;
    // shift: a step each way, and none
    let ax = XR;
    [['up', 'up'], ['down', 'down'], ['left', 'left'], ['right', 'right']].forEach((d) => { arrowBtn(p, cv, ax, y, d[0], rend ? () => { safe(() => w.mirror('shift', d[1])); p.kick(); } : null, 'shift:' + d[1]); ax += 62; });
    p.button(cv, ax + 4, y, XR + CW - ax - 4, RH, L('Centred'), () => { safe(() => w.mirror('shift', 'reset')); p.kick(); }, 'shift:reset', { disabled: !rend, size: 22 });
    y += RH + GAP;
    const n = (v) => (typeof v === 'number' ? String(v) : '0');
    y = say(p, cv, XR, y + 22, L('Zoom {0}, shift {1}, {2}', n(m.zoom), n(m.dx), n(m.dy)), CW, C.dim) + 2;
    // frames a second: the developer's (0.36)
    if (!devOn(p)) return;
    p.tx(cv, L('Frames a second'), XR, y + 30, 22, C.text, { maxW: CW - 260 });
    p.chips(cv, XR + CW - 250, y, ['5', '10', '15'].map((f) => ({ text: f, on: m.fps === Number(f), run: rend ? () => { safe(() => w.mirror('fps', f)); p.kick(); } : null, key: 'fps:' + f })), { minW: 76 });
}

/** A row with a switch (page.js toggleRow); run null: drawn off, dim, no place (the render or patchd can't take it now). */
function toggle(p, cv, x, y, w, text, on, run, key) {
    if (run) return p.toggleRow(cv, x, y, w, text, on, run, key, RH) - 8 + GAP;
    p.glass(cv, x, y, w, RH, false);
    p.tx(cv, text, x + 20, y + RH / 2 + 8, 24, C.dim, { maxW: w - 140 });
    const sx = x + w - 20 - 84, sy = y + (RH - 42) / 2;
    cv.roundRect(sx, sy, 84, 42, 21, on ? '#2b7fff66' : '#ffffff12');
    cv.circle(on ? sx + 84 - 21 : sx + 21, sy + 21, 16, on ? '#ffffff88' : '#c9d1dc66');
    return y + RH + GAP;
}

/** − / + 64 x 56; run null: shown off, no place. */
function stepBtn(p, cv, x, y, sign, run, key) {
    cv.roundRect(x, y, 64, RH, 12, run ? '#ffffff17' : '#ffffff08');
    const c = run ? C.text : '#ffffff30';
    cv.fillRect(x + 20, y + RH / 2 - 1.5, 24, 3, c);
    if (sign === '+') cv.fillRect(x + 30.5, y + RH / 2 - 12, 3, 24, c);
    if (run) cv.target(x, y, 64, RH, run, key, 12);
}

const map = {
    title: () => L('Map'),
    hint: (p) => { const n = writeNote(p); return n || L('Where Maps on cluster shows the phone\'s map.'); },
    draw(p, cv, v, bottom) {
        p._mapRaw = [];
        if (!wocOf(p)) {
            p.note(cv, X, 90, L('no link to Maps on cluster'), CW, { color: C.amber });
            return;
        }
        leftColumn(p, cv, v, bottom);
        rightColumn(p, cv, v);
        // «Ещё ›» under the title and the hint, in the left strip
        const by = Math.min(bottom, 561) - RH - 12;
        p.pickRow(cv, 16, by, 252, L('More'), '', () => p.open({ v: 'mapMore' }), 'open:mapMore', RH);
    },
    open(p) { sync(p); },
    leave(p, v) { v.why = null; sync(p); },
    shown(p) { sync(p); },
    resume(p) { sync(p); },
};

/* ---------------- «Карта › Ещё» ---------------- */
function patchWords(ps) {
    if (!ps) return L('no link');
    if (ps.busy === 'carplay' || ps.state === 'busy') return L('an operation is running');
    if (ps.state === 'patched') return ps.mode !== 'avb' || ps.safe != null || ps.mapurl === 'outdated' ? L('the map is out of date') : L('the map is on');
    if (ps.state === 'original') return L('the map is off');
    if (ps.state === 'error') return L('an error');
    return L('state not known');
}

/* ---- 0.36: Maps on cluster's update through the Store (shared/store_link.js) ---- */
/** Why the update can't go, or what came of it, in words (store_link.js can() and refusal codes; the park reasons as the map's). */
function storeWhy(code, n) {
    switch (code) {
        case 'noUpdater': return L('no link to the Store');
        case 'connecting': return L('asking the Store…');
        case 'notListed': return L('Maps on cluster is in none of the Store\'s sources');
        case 'notInstalled': return L('Maps on cluster is not installed: install it in the Store');
        case 'blocked': return L('the Store does not let it update: see Details');
        case 'restarting': return L('iDrive is restarting');
        case 'asking': return L('Asking the Store…');
        case 'storeBusy': return L('the Store is installing something else');
        case 'forbidden': return L('the Store did not allow it');
        case 'oldUpdater': return L('the Store is too old for this: update it');
        case 'otherSource': return L('installed from another source: update it in the Store');
        case 'incompatible': return L('not for this car');
        case 'needs': return L('something else must be installed first: see the Store');
        case 'noAnswer': return L('the Store did not answer: see the Store');
        case 'notTaken': case 'failed': return L('not updated: see Details');
        case 'refused': return L('the Store said no: see Details');
        default: return PT.mapWhy(code, n) || String(code || '');
    }
}
/** The update's row: the version line, the button (or why it waits), our request's progress or end. Returns the y after it. */
function storeBlock(p, cv, v, x, y) {
    const sl = p.updater;
    if (!sl) return y;
    const r = safe(() => sl.row(), null), c = safe(() => sl.can(), { ok: false, why: 'noUpdater' }), j = sl.job;
    // the version: what is installed, and what the Store has
    let head;
    if (!r) head = c.why === 'noUpdater' || c.why === 'connecting' ? L('Maps on cluster: {0}', storeWhy(c.why)) : storeWhy('notListed');
    else if (!r.installed) head = storeWhy('notInstalled');
    else if (r.status === 'update' && r.version) head = L('Maps on cluster {0}, the Store has {1}', r.installed, r.version);
    else head = L('Maps on cluster {0}: the latest', r.installed);
    y = say(p, cv, x, y + 24, head, CW, C.text, 22) + 2;
    const offer = r && r.installed && r.status === 'update' && r.version;
    const running = j && (j.phase === 'asking' || j.phase === 'queued' || j.phase === 'running');
    if (offer && !running && !(j && j.phase === 'done')) {
        const parkOff = PARK.indexOf(c.why) >= 0;
        p.button(cv, x, y, CW, RH, L('Update Maps on cluster to {0}', r.version), () => askUpdate(p, v), 'storeUpdate', { primary: true, disabled: !c.ok });
        y += RH + 4;
        const wy = v.storeWhy ? storeWhy(v.storeWhy) : !c.ok ? (parkOff ? why(p, c) : storeWhy(c.why, c.n)) : '';
        if (wy) y = say(p, cv, x, y + 20, wy, CW, C.dim) - 2;
        y += 8;
    }
    if (j) {
        let t = '', tone = C.dim;
        if (j.phase === 'asking') t = storeWhy('asking');
        else if (j.phase === 'queued') t = L('Waiting in the Store\'s queue…');
        else if (j.phase === 'running') {
            const b = j.busy || {};
            t = b.phase === 'download' && b.total > 0 && b.progress >= 0 ? L('Downloading… {0} %', Math.min(100, Math.floor(b.progress * 100 / b.total))) : L('Installing…');
            if (b.phase === 'download') tick(p);
        } else if (j.phase === 'done') { t = j.reboot ? L('Updated to {0}: in effect after an iDrive restart', j.to) : L('Updated to {0}', j.to); tone = C.live; }
        else if (j.phase === 'failed' || j.phase === 'noAnswer') { t = storeWhy(j.code); tone = C.amber; }
        if (t) y = say(p, cv, x, y + 22, t, CW, tone) + 2;
        // after the update the render restarted: the phone's map may be gone; the restore button right here, named for
        // the map that was lost, as «Карта» names it
        const lostAt = j.phase === 'done' ? can(p, 'restartShown') : null;
        if (lostAt && lostAt.ok) {
            const rc = can(p, 'restart');
            y += 6;
            p.button(cv, x, y, CW, RH, lostAt.why === 'hud' ? L('Restore the HUD map') : L('Restore the map'), () => askRestart(p, v), 'restore', { primary: true, color: C.amber, disabled: !rc.ok });
            y += RH + 4;
            if (!rc.ok) y = say(p, cv, x, y + 20, why(p, rc), CW, C.dim) - 2;
        }
    }
    return y;
}
/** «Обновить «Карты на приборах»»: a question first (the map drops for a moment), then one request on «Да». */
function askUpdate(p, v) {
    const sl = p.updater;
    if (!sl || !safe(() => sl.can().ok, false)) return;
    const r = sl.row() || {};
    p.ask({
        title: L('Update Maps on cluster?'),
        // the button that would bring the phone's map back, by its name then: the HUD's while the HUD shows the map
        lines: [L('The Store installs {0}. The map on the cluster and the HUD drops for a moment while it restarts.', r.version || ''),
            shown(p, 'hud') === 1 ? L('If the phone\'s map does not come back, press Restore the HUD map.') : L('If the phone\'s map does not come back, press Restore the map.'),
            L('Parked only, lever in P.')],
        yes: L('Update'), no: L('Cancel'),
        // «Да»: store_link.js checks every rule again (parked too) before it sends; what changed is said, nothing sent
        run: () => { safe(() => sl.update((code) => { v.storeWhy = code; }), null); p.kick(); },
    });
}

/* ---- 0.36: Maps on cluster's logs (woc_ctl.js saveLogs(): the logs service, the page a phone on the hotspot opens) ---- */
function logsBlock(p, cv, v, x, y) {
    const w = wocOf(p);
    // not installed (0.36.0): no button that would ask a service that is not there (the right column says why)
    if (!w || typeof w.saveLogs !== 'function' || notInstalled(p)) return y;
    const c = can(p, 'logs'), st = safe(() => w.logs(), null);
    p.button(cv, x, y, CW, RH, L('Save the map\'s logs'), () => { const r = safe(() => w.saveLogs(), null); v.logsWhy = r && !r.ok ? r.why : null; p.kick(); }, 'logsSave', { disabled: !c.ok });
    y += RH + 4;
    const words = (s, color) => { y = say(p, cv, x, y + 20, s, CW, color || C.dim) - 2; };
    if (c.why === 'wait') tick(p);
    if (st && st.err) words(st.err === 'noLogs' ? L('This Maps on cluster cannot save its logs: update it') : L('no answer from Maps on cluster'), C.amber);
    else if (st && st.connecting) words(L('connecting…'));
    else if (st && st.saving) words(L('Saving the logs…'));
    else if (st && st.error) words(st.error === 'no-space' ? L('Not saved: too little room') : st.error === 'too-large' ? L('Not saved: the archive is too large') : L('Not saved: an error'), C.amber);
    else if (st && st.saved && st.url) {
        words(L('Saved. Open on a phone joined to the car\'s hotspot:'), C.live);
        (p._mapRaw = p._mapRaw || []).push(st.url);
        p.tx(cv, st.url, x, y + 26, 22, C.text, { maxW: CW });
        y += 30;
    } else if (st && st.saved) words(L('Saved. No address: turn the car\'s Wi-Fi hotspot on and join it with the phone'), C.amber);
    else if (!c.ok && c.why !== 'wait' && c.why !== 'saving') words(why(p, c));
    else if (v.logsWhy) words(L('no answer from Maps on cluster'), C.amber);
    return y + 8;
}

const more = {
    title: () => L('Map › More'),
    hint: () => L('CarPlay, the map\'s patch, its logs and its update.'),
    draw(p, cv, v, bottom) {
        p._mapRaw = [];
        const w = wocOf(p), ps = w ? w.ps : null, dev = devOn(p);
        // left: CarPlay's patch (its Wi-Fi: the developer's), the CarPlay restart, the logs
        let y = say(p, cv, X, 56 + 24, L('CarPlay: {0}', patchWords(ps)), CW, C.text, 24) + 2;
        const wf = ps && ps.wifi && typeof ps.wifi === 'object' ? ps.wifi : null;
        if (dev && wf && (wf.band === '5' || wf.band === '2.4')) {
            y = say(p, cv, X, y + 4, L('CarPlay Wi-Fi: {0} GHz', wf.band === '5' ? '5' : PT.num(2.4, 1)), CW, C.text) + 2;
            if (wf.band === '2.4') y = p.note(cv, X, y, L('At 2.4 GHz the phone\'s picture may stutter: 5 GHz is better if the phone and the car can.'), CW, { lines: 2 }) + 2;
        }
        y += 10;
        const cr = ps && ps.carplay_restart && typeof ps.carplay_restart === 'object' ? ps.carplay_restart : null;
        if (!ps) y = say(p, cv, X, y + 22, L('CarPlay restart: {0}', L('no link')), CW, C.dim);
        else if (!cr) y = say(p, cv, X, y + 22, L('CarPlay restart: {0}', L('needs a newer Maps on cluster')), CW, C.dim);
        else if (cr.possible === false) y = say(p, cv, X, y + 22, L('CarPlay restart: {0}', L('not until iDrive restarts')), CW, C.amber);
        else if (cr.possible === true) y = say(p, cv, X, y + 22, L('CarPlay restart: possible, {0} left', typeof cr.left === 'number' ? cr.left : '?'), CW, C.text);
        else y = say(p, cv, X, y + 22, L('CarPlay restart: {0}', L('still checking whether it can here')), CW, C.dim);
        y += 8;
        if (cr && cr.possible !== false) {
            const c = can(p, 'restart');
            p.button(cv, X, y, CW, RH, L('Restart CarPlay'), () => askRestart(p, v), 'restart', { disabled: !c.ok });
            y += RH + 4;
            const rs = restartSaid(p), wy = v.why ? PT.mapWhy(v.why.why, v.why.n) : '';
            if (rs) y = say(p, cv, X, y + 20, rs[0], CW, TONE[rs[2]] || C.dim) - 2;
            else if (wy || !c.ok) y = say(p, cv, X, y + 20, wy || why(p, c), CW, C.dim) - 2;
            y += 8;
        }
        logsBlock(p, cv, v, X, y + 6);
        // right: turn the map off, read the state again (the developer's), the last answer, the update, the note
        let ry = 56;
        const r = can(p, 'revert');
        if (r.ok) { p.button(cv, XR, ry, CW, RH, L('Turn the map off'), () => askRevert(p, v), 'revert', {}); ry += RH + GAP; }
        else if (PARK.indexOf(r.why) >= 0) {
            // there to take off, but not while the car is not parked (CarPlay restarts): off, with why
            p.button(cv, XR, ry, CW, RH, L('Turn the map off'), null, 'revert', { disabled: true });
            ry = say(p, cv, XR, ry + RH + 4 + 20, why(p, r), CW, C.dim) - 2 + 8;
        }
        if (dev) {
            const st = can(p, 'status');
            p.button(cv, XR, ry, CW, RH, L('Read the state again'), () => { safe(() => w.refresh()); p.kick(); }, 'status', { disabled: !st.ok });
            ry += RH + 4;
            if (!st.ok && st.why === 'wait') { tick(p); ry = say(p, cv, XR, ry + 20, PT.mapWhy('wait', st.n), CW, C.dim); }
            ry += 4;
        }
        const ans = answer(p);
        if (ans) ry = say(p, cv, XR, ry + 22, ans[0], CW, C.amber) + 4;
        ry = storeBlock(p, cv, v, XR, ry);
        const B = Math.min(typeof bottom === 'number' && bottom > 0 ? bottom : 561, 561);
        if (!notInstalled(p)) p.note(cv, XR, Math.min(Math.max(ry + 30, 300), B - 30), L('Android Auto and drivers\' own settings are in Maps on cluster.'), CW, { lines: 2 });
        // «Подробнее ›» under the title and the hint, in the left strip: the reasons as they came
        p.pickRow(cv, 16, B - RH - 12, 252, L('Details'), '', () => p.open({ v: 'mapRaw' }), 'open:mapRaw', RH);
    },
    open(p) { sync(p); },
    leave(p, v) { v.why = null; v.storeWhy = null; v.logsWhy = null; sync(p); },
    shown(p) { sync(p); },
    resume(p) { sync(p); },
};

/* ---------------- 0.36: «Карта › Подробнее»: the reasons as they came ---------------- */
/** What Maps on cluster (its render, patchd) said in its own words: [[our label, its words]], the empty left out. */
function wocReasons(p) {
    const w = wocOf(p), W = Wof(p), ps = w ? w.ps : null, out = [];
    const add = (label, s) => { const t = s == null ? '' : String(s).trim(); if (t) out.push([label, t]); };
    if (W) {
        add(L('The cluster\'s map'), W.reason);
        if (W.hud) add(L('The HUD\'s map'), W.hud.reason);
        const m = W.map && W.map.mirror;
        if (m && m.why && !Object.prototype.hasOwnProperty.call(PT.MIRROR_WHY || {}, m.why)) add(L('The copy of CarPlay'), m.why);
    }
    if (ps) {
        add(L('CarPlay\'s patch'), ps.reason);
        add(L('CarPlay\'s patch'), ps.conflict);
        if (ps.restart && ps.restart.state === 'failed') add(L('The iDrive restart'), ps.restart.reason);
        const cr = ps.carplay_restart && typeof ps.carplay_restart === 'object' ? ps.carplay_restart : null;
        if (cr) add(L('The CarPlay restart'), cr.blocked || (cr.state === 'failed' ? cr.reason : ''));
    }
    if (w && w.rs && w.rs.phase === 'failed') add(L('The CarPlay restart'), w.rs.reason);
    if (w && w.msg) add(L('The last answer'), w.msg.reason);
    return out;
}
/** What the Store said: [[our label, its words]]. */
function storeReasons(p) {
    const sl = p.updater, out = [];
    if (!sl) return out;
    const r = safe(() => sl.row(), null), j = sl.job;
    const add = (label, s) => { const t = s == null ? '' : String(s).trim(); if (t) out.push([label, t]); };
    // under the header «STORE»: what each item is, not the Store's name again
    if (r) { add(L('Why the Store holds the update'), r.blocked); add(L('The Store\'s error'), r.error); add(L('Maps on cluster says'), r.problem); }
    if (j && j.raw && !(r && (j.raw === r.error || j.raw === r.blocked))) add(L('The update'), j.raw);
    return out;
}
function reasonList(p, cv, x, y, list, B) {
    if (!list.length) return say(p, cv, x, y + 24, L('nothing to say'), CW, C.dim);
    for (const it of list) {
        if (y + 24 + 28 > B) break;
        y = say(p, cv, x, y + 24, it[0], CW, C.text, 22, 1);
        y = rawNote(p, cv, x, y, it[1], CW, Math.max(1, Math.min(3, Math.floor((B - y) / 24)))) + 6;
    }
    return y;
}
const details = {
    title: () => L('Map › Details'),
    hint: () => L('What Maps on cluster and the Store said, in their own words (English).'),
    draw(p, cv, v, bottom) {
        p._mapRaw = [];
        const B = Math.min(typeof bottom === 'number' && bottom > 0 ? bottom : 561, 561);
        p.label(cv, X, 56 + 20, L('MAP AND CARPLAY'), CW);
        reasonList(p, cv, X, 56 + 30, wocReasons(p), B);
        p.label(cv, XR, 56 + 20, L('THE STORE'), CW);
        let y = reasonList(p, cv, XR, 56 + 30, storeReasons(p), B);
        // the logs service's own word, when it said one
        const w = wocOf(p), st = w ? safe(() => w.logs(), null) : null;
        if (st && st.error && y + 80 < B) { y = say(p, cv, XR, y + 30, L('The logs'), CW, C.text, 22, 1); rawNote(p, cv, XR, y, st.error, CW, 1); }
    },
    open(p) { sync(p); },
    leave(p) { sync(p); },
    shown(p) { sync(p); },
    resume(p) { sync(p); },
};

/** The raw reasons drawn in the last frame (English as they came), for tools/page_check.js. */
function raw(p) { return (p && p._mapRaw) || []; }

module.exports = { VIEWS: { map, mapMore: more, mapRaw: details }, card, cardLine, peek, sync, raw, lost, storeWhy };
