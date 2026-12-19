'use strict';
/**
 * page_dev.js - the developer mode of Cat Clusters' page (0.36) and its view «Разработчик». Views as in page_views.js
 * ({ title, hint, draw, open, leave }); page.js merges VIEWS and loads this file with care.
 *
 *   devOn(p)       true while the developer mode is on (p: the Page, page.js): checks.json "dev" ({ v, at }) is this
 *                  version's, so a new version of the app starts with it off; the views draw their developer rows only
 *                  then (the «подогнано» tag, the cameras' rate, the map's rows)
 *   door(p)        a press of «О приложении»'s version row: five within 4 s ask to turn the mode on (or off, while on);
 *                  the kit has no long press, so the door counts presses
 *   setDev(p, on)  the mode on (this version) or off, written to checks.json at once, one line in the log
 *   open(p)        opens «Разработчик» (only while the mode is on); false: not opened
 *   parkedWhy(p)   why the car does not count as parked now (alerts_demo.js parkedWhy on an engine's own car: 'moving',
 *                  'notP'), or null; no engine to ask: 'notP'
 *   VIEWS.dev      the view: three tabs (chips at y 64, keys details:tab:gen, details:tab:sig, details:tab:cal; «Общее»
 *                  first each time it opens) and «Записать в журнал» (dev:dump) at the right:
 *      «Общее»       the engines' status lines and hello, the drive mode check, the warnings' and media lines, the map,
 *                    the HUD's place in pixels, the car's clock (car_clock.js diag), the recorder (page_recorder.js
 *                    devLine), the signal probe (sig_probe.js diag), the 0-100 timer (hud.runs.diag()), the cameras
 *                    (cams_show.js diag), the settings restored at the start (ctx.settings.restored), the page's
 *                    language, the version; lines that do not fit above the bottom are joined or left out, the version
 *                    always kept (the language joins its line)
 *      «Сигналы»     the probe's rows (sig_probe.js rows()) in two columns, "<label>  n <count>  <last value>" (from a
 *                    million on «1.2M»; the value cut to its column, 40 characters at most), or its state: «нет в
 *                    машине», «ждёт», «пропущено: зависло в прошлый раз», «зависло», «—». Light and VSM hung now or
 *                    skipped: a line says what waits, «Проверить снова» (sig:retry) removes the breaker for the next
 *                    start. Drawn again every second while the tab is open, and when the probe says so (onChange).
 *      «Калибровка»  the test pictures (grid, map window; grid, HUD window) on either display, turned on only while
 *                    parked (looked at again at the press: a calibration has no speed on it); turning one on keeps the
 *                    display's own theme keys in checks.json (calPrev), «Убрать калибровку» (cal:off, any time) puts
 *                    them back, and so does leaving it on the page another way (page.js uncal()).
 *      «Записать в журнал»  every line of «Общее» and «Сигналы» into the app's log once, as "dev dump: …" (the next
 *                    upload carries it); at most once in 5 s. 18 px and Latin are fine on this view; never a key, an
 *                    address or a position (the lines carry none).
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const S = require('./page_style');

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;
const C = S.C;
const DOOR_PRESSES = 5, DOOR_MS = 4000;
const DUMP_GAP_MS = 5000, DUMP_NOTE_MS = 60000;

/* ---------------- the mode ---------------- */
function version(p) { return String((p && p.ctx && p.ctx.spec && p.ctx.spec.version) || ''); }
/** The developer mode is on: checks.json "dev" of this version (a new version starts with it off). */
function devOn(p) {
    try {
        const st = p && p.status;
        const d = st && typeof st.get === 'function' ? st.get('dev') : null, v = version(p);
        return !!(d && typeof d === 'object' && v && d.v === v);
    } catch (e) { return false; }
}
/** The mode on or off (checks.json at once), one line in the log. */
function setDev(p, on) {
    if (!p || !p.status || typeof p.status.mark !== 'function') return;
    p.status.mark('dev', on ? { v: version(p), at: new Date().toISOString() } : null);
    try { p.ctx.log.info('page: developer mode ' + (on ? 'on' : 'off')); } catch (e) { /* no log */ }
}
/** A press of «О приложении»'s version row: the fifth within 4 s asks (on, or off while on); fewer do nothing. */
function door(p) {
    const now = Date.now();
    const list = (p._devDoor || []).filter((t) => now - t >= 0 && now - t < DOOR_MS);
    list.push(now);
    p._devDoor = list;
    if (list.length < DOOR_PRESSES) return false;
    p._devDoor = [];
    const on = devOn(p);
    p.ask(on ? {
        title: L('Developer mode'), lines: [L('Turn the developer mode off? The Developer view and its lines go.')],
        yes: L('Turn off'), no: L('Cancel'), run: () => setDev(p, false),
    } : {
        title: L('Developer mode'), lines: [L('A Developer view comes into About: what the car sends, test pictures and lines for a photo. Turn it on?')],
        yes: L('Turn on'), no: L('Cancel'), run: () => setDev(p, true),
    });
    return true;
}
/** Open «Разработчик»: only while the mode is on. */
function open(p) {
    if (!p || typeof p.open !== 'function' || !devOn(p)) return false;
    p.open({ v: 'dev' });
    return true;
}
/** Why the car does not count as parked now by an engine's own data (alerts_demo.js parkedWhy), or null. */
function parkedWhy(p) {
    const list = ((p && p.live) || []).map((e) => e && e.hud).filter((h) => !!h);
    for (const h of list) {
        const d = h.camsDemo || h.alertsDemo;
        if (d && typeof d.parkedWhy === 'function') { try { return d.parkedWhy(); } catch (e) { return 'notP'; } }
    }
    return 'notP';
}

/* ---------------- «Разработчик» ---------------- */
const dev = {
    title: () => L('Developer'),
    hint: () => L('For the developer: what the car sends, test pictures, lines for a photo or the log.'),
    open(p, v) {
        v.tab = 'gen';
        // the probe's changes redraw the page (once per page)
        if (p.sig && !p._sigListen && typeof p.sig.onChange === 'function') {
            p._sigListen = true;
            try { p.sig.onChange(() => p.kick()); } catch (e) { p.ctx.log.warn('page: signal probe onChange: ' + e); }
        }
    },
    draw(p, cv, v, bottom) {
        const tab = v.tab === 'sig' ? 'sig' : v.tab === 'cal' ? 'cal' : 'gen';
        p.chips(cv, X, 64, [
            { text: L('General'), on: tab === 'gen', run: () => { v.tab = 'gen'; p.kick(); }, key: 'details:tab:gen' },
            { text: L('Signals'), on: tab === 'sig', run: () => { v.tab = 'sig'; p.kick(); }, key: 'details:tab:sig' },
            { text: L('Calibration'), on: tab === 'cal', run: () => { v.tab = 'cal'; p.kick(); }, key: 'details:tab:cal' },
        ]);
        const dw = 300;
        p.button(cv, X1 - dw, 62, dw, 56, L('Write to the log'), () => dump(p), 'dev:dump', { size: 22 });
        const msg = p._devDumped && Date.now() - p._devDumped.at < DUMP_NOTE_MS ? p._devDumped : null;
        if (msg) p.tx(cv, L('Lines written to the log: {0}', msg.n), X1 - dw - 16, 98, 20, C.live, { align: 'right', maxW: 360, min: 20 });
        if (tab === 'sig') { signalsTab(p, cv, bottom); return; }
        if (tab === 'cal') { calTab(p, cv); return; }
        generalTab(p, cv, bottom);
    },
};

/* ---------------- «Общее» ---------------- */
/** The lines of «Общее» (English), and where the drive mode check sits in them: { lines, mode, modeAt, lang, version }. */
function generalLines(p) {
    const lines = [];
    let i18n = null;
    try { i18n = require('./kit/i18n'); } catch (e) { i18n = null; }
    p.order.forEach((id) => {
        const e = p.E[id], h = e.hud;
        if (!h) { lines.push(id + ': failed to start (see the log)'); return; }
        lines.push(h.lastStatus || (id + ': no status yet'));
        if (h.client) lines.push('  hello: ' + (h.client.backend || '-') + ' ' + (h.client.targets || '-'));
    });
    const c = p.E.cluster && p.E.cluster.hud, h = p.E.hud && p.E.hud.hud, any = c || h;
    const modeAt = lines.length;
    const mode = any && any.modeDiagLines ? any.modeDiagLines((p.any().cfg && p.any().cfg.modeCheck) || ['HMI', 'MDrive', 'Engine', 'Sport2']) : [];
    mode.forEach((s) => lines.push(s));
    if (c && c.alertsDiagLine && c.alertsDiagLine()) lines.push(c.alertsDiagLine());
    if (any && any.mediaDiagLine && any.mediaDiagLine()) lines.push(any.mediaDiagLine());
    if (c && c.waze) {
        // Maps on cluster's own word on the HUD map (why it is not shown, and its reason), when its status has one
        const hm = c.waze.hudInfo ? c.waze.hudInfo() : null;
        lines.push('Waze: ' + c.waze.info().text + (hm ? ' · HUD map: ' + hm.state + (hm.why && hm.why !== hm.state ? ' ' + hm.why : '') + (hm.reason ? ' (' + hm.reason + ')' : '') : ''));
    }
    if (h && h.placeInfo) {
        const pi = h.placeInfo(), sz = pi.size || [800, 480];
        lines.push('HUD place: x ' + (pi.setX || 0) + ' y ' + (pi.setY || 0) + ' (' + pi.x + ', ' + pi.y + ' px on the ' + sz[0] + ' x ' + sz[1] + ' HUD), ' + Math.round((pi.scale || 1) * 100) + ' %' + (pi.estimated ? ', window estimated' : ''));
    }
    // the car's clock (car_clock.js diag: offsets and zone codes only)
    if (p.clock && typeof p.clock.diag === 'function') { try { lines.push(p.clock.diag()); } catch (e) { lines.push('Clock: ' + e.message); } } else lines.push('Clock: none (car_clock.js did not start)');
    // the trip recorder (page_recorder.js devLine: never its key, the server or a position)
    if (p.recPage && p.recPage.devLine) { try { lines.push(p.recPage.devLine(p)); } catch (e) { lines.push('Recorder: ' + e.message); } } else lines.push('Recorder: page_recorder.js did not load (see the log)');
    // the signal probe, the 0-100 timer (hud.runs.diag, when the engine's timer has one), the settings restored from
    // their copy at the start (the kit's store: ctx.settings.restored)
    if (p.sig && typeof p.sig.diag === 'function') { try { lines.push(p.sig.diag()); } catch (e) { lines.push('Signals: ' + e.message); } } else lines.push('Signals: the probe did not start (see the log)');
    const rh = p.order.map((id) => p.E[id].hud).find((x) => x && x.runs && typeof x.runs.diag === 'function');
    if (rh) { try { const d = String(rh.runs.diag()); lines.push(/^Runs\b/.test(d) ? d : 'Runs: ' + d); } catch (e) { lines.push('Runs: ' + e.message); } }
    // the speed cameras (cams_show.js diag: never a coordinate, a key of a camera or a limit)
    if (p.cams && typeof p.cams.diag === 'function') { try { lines.push(String(p.cams.diag())); } catch (e) { lines.push('Cams: ' + e.message); } } else lines.push('Cams: did not start (see the log)');
    const r = p.ctx.settings && p.ctx.settings.restored;
    if (r) lines.push(restoredLine(r));
    let lang = '';
    if (i18n && i18n.languageInfo) { const li = i18n.languageInfo(); lang = 'UI language: ' + li.language + (li.hmi ? ' (HMI ' + li.hmi + ')' : '') + (li.forced ? ', fixed by Page language' : ''); }
    return { lines, mode, modeAt, lang, version: 'Cat Clusters ' + version(p) + ' · developer mode' };
}
function generalTab(p, cv, bottom) {
    const g = generalLines(p);
    const wrap = (list) => {
        const out = [];
        list.forEach((s) => p.wrap(cv, s, 18, BW).forEach((t, k) => out.push(k ? '    ' + t : t)));
        return out;
    };
    // all above the bottom, the version last: when they do not fit, the language joins the version's line, the drive
    // mode check goes into one line, then the hello lines go (the status lines say the most of it); what still does
    // not fit is left out before the version
    const room = Math.max(0, Math.floor((bottom - 8 - 136) / 23) + 1);
    let body = g.lines, tail = g.lang ? [g.lang, g.version] : [g.version];
    const fits = () => wrap(body).length + wrap(tail).length <= room;
    if (!fits() && g.lang) tail = [g.version + ' · ' + g.lang];
    if (!fits() && g.mode.length > 1) body = body.slice(0, g.modeAt).concat([g.mode.join(' · ')], body.slice(g.modeAt + g.mode.length));
    if (!fits()) body = body.filter((x) => !/^ {2}hello: /.test(x));
    const tailOut = wrap(tail);
    const out = wrap(body).slice(0, Math.max(0, room - tailOut.length)).concat(tailOut);
    let y = 136;
    out.forEach((s) => { if (y > bottom - 8) return; p.tx(cv, s, X, y, 18, C.dev, { maxW: BW, min: 18 }); y += 23; });
}
/** The settings line: restored from settings.json.bak (the kit's Settings, 0.31.0), or nothing usable (defaults). */
function restoredLine(r) {
    const why = r.why === 'missing' ? 'settings.json missing' : 'settings.json torn' + (typeof r.bytes === 'number' ? ' (' + r.bytes + ' bytes)' : '');
    let at = '';
    if (typeof r.bakAt === 'number' && isFinite(r.bakAt)) { try { at = ', copy of ' + new Date(r.bakAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; } catch (e) { at = ''; } }
    return r.from === 'bak' ? 'Settings: restored from settings.json.bak' + at + ': ' + why : 'Settings: restored nothing: ' + why + ', defaults';
}

/* ---------------- «Сигналы» (the signal probe, sig_probe.js) ---------------- */
// the rows' words (sig_probe.js ROWS keys); the interfaces' names stay Latin
const SIG_LABEL = {
    mode: () => L('Drive mode ({0})', 'FES HMI'),
    fesDyn: () => L('{0} drive dynamics', 'FES'),
    fesStrat: () => L('{0} drive strategy', 'FES'),
    fesDisp: () => L('{0} display', 'FES'),
    dsc: () => L('{0} button', 'DSC'),
    program: () => L('Gear program'),
    gearbox: () => L('Gearbox status'),
    ddsGear: () => L('Gear on BMW\'s HUD'),
    ind: () => L('Indicators (lamps)'),
    ind2: () => L('Indicators 2'),
    stalk: () => L('Indicator stalk'),
    cds2Ind: () => L('Indicators ({0})', 'CDS2'),
    autoHold: () => 'Auto Hold',
    epb: () => L('Parking brake ({0})', 'Vehicle2'),
    acc: () => L('Cruise / {0}', 'ACC'),
    fullLoad: () => L('Full load'),
    speed: () => L('Speed rate'),
    gLong: () => L('Longitudinal g'),
    gLat: () => L('Lateral g'),
    yaw: () => L('Yaw rate'),
    torque: () => L('Torque rate'),
    lanes: () => L('Lanes'),
    newIf: () => L('New interfaces'),
};
// a row's state while it has no value
const SIG_STATE = {
    absent: () => L('not in the car'), waiting: () => L('waiting'), skipped: () => L('skipped: hung last time'), hung: () => L('hung'), none: () => '—',
};
// Light's and VSM's state in the «Новые интерфейсы» row (lazy_watch.js states; ok, error and pending stay Latin)
const NEW_STATE = { absent: () => L('not in the car'), off: () => L('waiting'), waiting: () => L('waiting'), skipped: () => L('skipped'), hung: () => L('hung') };
const SIG_ROW = 23, SIG_Y = 136;
/**
 * A row's count since the app started, for its 66 px: from a million on «1.2M», «12M» (the app outlives the head unit's
 * sleeps, so hours of driving: the speed's 43 a second pass a million in about 6.5 h, and «n 1000000» would be cut).
 */
function sigCount(n) {
    const v = Math.max(0, Math.floor(Number(n) || 0));
    if (v < 1e6) return String(v);
    const big = v < 999.5e6 ? [v / 1e6, 'M'] : [v / 1e9, 'G'];
    return (big[0] < 9.95 ? big[0].toFixed(1) : String(Math.round(big[0]))) + big[1];
}
/** The probe's rows and Light's and VSM's states, never a throw: { rows, ns } (rows null: no probe). */
function sigRead(p) {
    const sig = p.sig;
    if (!sig || typeof sig.rows !== 'function') return { rows: null, ns: {} };
    let rows = [], ns = {};
    try { rows = sig.rows() || []; ns = typeof sig.newState === 'function' ? sig.newState() || {} : {}; } catch (e) { rows = []; }
    return { rows, ns };
}
/** The car's text as it came: printable ASCII and the probe's "·" only (the atlas has no other glyph for sure), 40 at most. */
function sigText(s) { return String(s).replace(/[^\x20-\x7e·]/g, '?').slice(0, 40); }
function signalsTab(p, cv, bottom) {
    const sig = p.sig, rd = sigRead(p);
    if (!rd.rows) {
        p.tx(cv, L('The signal probe did not start (see the log)'), X, SIG_Y, 22, C.amber, { maxW: BW });
        return;
    }
    const rows = rd.rows, ns = rd.ns;
    const colW = (BW - 16) / 2, per = Math.ceil(rows.length / 2);
    const opt = { font: 'label', literal: true };
    const fit = (s, w) => {
        let t = sigText(s);
        if (cv.textWidth(t, 18, opt) <= w) return t;
        while (t.length > 1 && cv.textWidth(t + '…', 18, opt) > w) t = t.slice(0, -1);
        return t + '…';
    };
    rows.forEach((r, i) => {
        const x = X + (i < per ? 0 : colW + 16), y = SIG_Y + (i % per) * SIG_ROW;
        const label = SIG_LABEL[r.key] ? SIG_LABEL[r.key]() : String(r.key);
        p.tx(cv, label, x, y, 18, C.dim, { maxW: 226, min: 18 });
        p.tx(cv, 'n ' + sigCount(r.n), x + 232, y, 18, C.label, { maxW: 66, min: 18 });
        let val, col = C.dev;
        if (r.key === 'newIf') {
            val = ['Light', 'VSM'].map((k) => k + ' ' + (NEW_STATE[ns[k]] ? NEW_STATE[ns[k]]() : String(ns[k] || '-'))).join(' · ');
        } else if (r.state === 'data' && r.last !== null && r.last !== undefined) {
            val = fit(r.last, colW - 302);
            col = C.text;
        } else {
            val = SIG_STATE[r.state] ? SIG_STATE[r.state]() : '—';
            if (r.state === 'hung' || r.state === 'skipped') col = C.amber;
        }
        p.tx(cv, val, x + 302, y, 18, col, { maxW: colW - 302, min: 18 });
    });
    // Light and VSM hung (now, or in the last run): what waits, and the breaker removed for the next start
    const hung = ns.Light === 'hung' || ns.VSM === 'hung', skipped = ns.Light === 'skipped' || ns.VSM === 'skipped';
    let y = SIG_Y + per * SIG_ROW + 14;
    if (hung) { y = p.note(cv, X, y, L('Hung: engine values, navigation and warnings wait for a restart'), BW, { color: C.amber, lines: 2 }); }
    if (hung || skipped) {
        const retried = typeof sig.retried === 'function' && sig.retried();
        if (retried) p.note(cv, X, y + 4, L('Tried again at the next start'), BW, { color: C.live, lines: 1 });
        else if (y + 8 + 56 <= bottom) p.button(cv, X, y + 8, 300, 56, L('Try again'), () => { try { sig.retry(); } catch (e) { p.ctx.log.warn('page: signal probe retry: ' + e); } p.kick(); }, 'sig:retry', { size: 22 });
    }
    // drawn again every second while the tab is open
    if (!p._sigTimer) p._sigTimer = setTimeout(() => { p._sigTimer = null; p.kick(); }, 1000);
}

/* ---------------- «Записать в журнал» ---------------- */
/** Every line of «Общее» and «Сигналы» into the app's log once ("dev dump: …"); at most once in 5 s. */
function dump(p) {
    const now = Date.now();
    if (p._devDumped && now - p._devDumped.at >= 0 && now - p._devDumped.at < DUMP_GAP_MS) { p.kick(); return; }
    const out = [];
    try {
        const g = generalLines(p);
        g.lines.forEach((s) => out.push(String(s).replace(/^\s+/, '')));
        if (g.lang) out.push(g.lang);
        out.push(g.version);
    } catch (e) { out.push('General: ' + e.message); }
    const rd = sigRead(p);
    if (!rd.rows) out.push('Signals rows: the probe did not start');
    else rd.rows.forEach((r) => {
        const val = r.key === 'newIf' ? 'Light ' + (rd.ns.Light || '-') + ' · VSM ' + (rd.ns.VSM || '-')
            : r.state === 'data' && r.last !== null && r.last !== undefined ? sigText(r.last) : String(r.state || '-');
        out.push('sig ' + String(r.key).replace(/[^\w]/g, '').slice(0, 16) + ' n ' + sigCount(r.n) + ' ' + val);
    });
    const log = p.ctx && p.ctx.log;
    try {
        log.info('dev dump: ' + out.length + ' lines (' + version(p) + ')');
        out.forEach((s) => log.info('dev dump: ' + s));
    } catch (e) { /* no log */ }
    p._devDumped = { at: now, n: out.length };
    p.kick();
}

/* ---------------- «Калибровка» (only parked) ---------------- */
const CAL = [
    ['cluster', 'grid', () => L('Grid on the cluster')],
    ['cluster', 'mapcal', () => L('Map window on the cluster')],
    ['hud', 'grid', () => L('Grid on the HUD')],
    ['hud', 'wincal', () => L('HUD window')],
];
const CALS = ['grid', 'mapcal', 'wincal'];
function calTab(p, cv) {
    const parked = parkedWhy(p) === null;
    const items = CAL.filter((c) => p.E[c[0]] && p.E[c[0]].hud && hasLayout(p, p.E[c[0]])).map((c) => {
        const e = p.E[c[0]], on = p.get(e, 'byMode') !== true && p.get(e, 'on') !== false && p.get(e, 'hudLayout') === c[1];
        // only parked: no target while not, and looked at again at the press
        return { text: c[2](), on, run: parked ? () => { if (parkedWhy(p) === null) calOn(p, e, c[1]); else p.kick(); } : null, key: 'cal:' + c[0] + ':' + c[1] };
    });
    let x = X, y = 136;
    items.forEach((it) => {
        const w = cv.textWidth(it.text, 22, { font: 'bold', literal: true }) + 36;
        if (x + w > X1) { x = X; y += 64; }
        x = p.chips(cv, x, y, [it]);
    });
    let by = y + 52 + 28;
    if (!parked) { p.tx(cv, L('Only parked: put the lever in P and stop'), X, y + 52 + 40, 22, C.amber, { maxW: BW }); by = y + 52 + 64; }
    const prev = p.status.get('calPrev') || {};
    p.button(cv, X, by, 360, 64, L('Remove calibration'), () => calOff(p), 'cal:off', { disabled: !Object.keys(prev).length && !items.some((i) => i.on) });
    p.note(cv, X + 384, by + 26, L('Test pictures for the photos on the car. They show no speed, so only parked.'), BW - 384, { lines: 2 });
}
// 0.36.0: the calibrations are not hudLayout's options any more (no row in the kit's list or BMW's): CAL names each
// display's two; a display without hudLayout has none
function hasLayout(p, e) { return !!p.item(e, 'hudLayout'); }
const inCal = (p, e) => CALS.indexOf(p.get(e, 'hudLayout')) >= 0;
/** One calibration on: the display's own theme keys kept (once for a run of calibrations; afresh when it is not in one
 *  now, it was left another way), then its picture alone. */
function calOn(p, e, name) {
    const prev = Object.assign({}, p.status.get('calPrev') || {});
    if (!prev[e.id] || !inCal(p, e) || p.get(e, 'byMode') === true) {
        const lay = p.get(e, 'hudLayout');
        prev[e.id] = { on: p.get(e, 'on'), byMode: p.get(e, 'byMode'), hudLayout: CALS.indexOf(lay) < 0 ? lay : (p.item(e, 'hudLayout') || {}).default };
    }
    p.status.mark('calPrev', prev);
    p.set(e, 'byMode', false);
    p.set(e, 'hudLayout', name);
    p.set(e, 'on', true);
}
/** All calibrations off: each display still in one gets its theme keys back as they were (one left another way keeps
 *  what was chosen since: page.js uncal() put them back then). */
function calOff(p) {
    const prev = p.status.get('calPrev') || {};
    Object.keys(prev).forEach((id) => {
        const e = p.E[id], k = prev[id];
        if (!e || !inCal(p, e)) return;
        if (k.hudLayout !== undefined) p.set(e, 'hudLayout', k.hudLayout);
        if (k.byMode !== undefined) p.set(e, 'byMode', k.byMode);
        if (k.on !== undefined) p.set(e, 'on', k.on);
    });
    // a calibration turned on another way (the settings list), or kept from before: back to the display's default theme
    ['cluster', 'hud'].forEach((id) => {
        const e = p.E[id];
        if (e && inCal(p, e)) p.set(e, 'hudLayout', (p.item(e, 'hudLayout') || {}).default);
    });
    p.status.mark('calPrev', null);
}

const VIEWS = { dev };
module.exports = { devOn, setDev, door, open, parkedWhy, sigCount, VIEWS };
