'use strict';
/**
 * page_about.js - «О приложении» (0.36), More's 12th tile: what runs in plain words, where the app's log goes, every
 * setting as a list, the data's licences, and the door to the developer mode (page_dev.js). Views as in page_views.js
 * ({ title, hint, draw }); page.js merges VIEWS and loads this file with care.
 *
 *   open(p)            opens «О приложении» (p: the Page, page.js); false when p cannot open views
 *   VIEWS.about        the view: left, the version row «Cat Clusters <version>» (about:version: five presses within 4 s
 *                      are the developer mode's door, page_dev.door) and «ЧТО РАБОТАЕТ»: the cluster, the HUD and
 *                      Cluster renderer in plain words, a fault in amber with its reason in a few words, and «Часть
 *                      данных машины зависла…» while Light or VSM hang; right, «Все настройки списком ›» (about:all, the
 *                      kit's list: ctx.openSettings), «Разработчик ›» (about:dev) and «Выключить режим разработчика»
 *                      (about:devoff) while the mode is on, «ЖУРНАЛ» (where the app's log goes: rec_upload.js sends it
 *                      after a trip, once paired), «ДАННЫЕ» (the licences)
 *   displayLine(p, e)  { text, warn } of one display (the cluster's or the HUD's engine entry of page.js)
 *   rendererLine(p)    { text, warn } of Cluster renderer
 *   problemText(s)     a layout's error (hud.js problem: an exception's message) in a few of the page's words
 *   hung(p)            Light or VSM hung now (sig_probe.js newState): engine values, navigation and warnings wait
 *   logLine(p)         { text, warn } of where the app's log goes
 *
 * Reads only: the engines' own fields (activeName, problem, client, vehHeld, claimBy, wocHeld), the recorder's view()
 * (up.host, up.paired: never the host itself), the probe's newState(). Writes nothing but what page_dev.js writes.
 * Plain Node 8 (the car's 8.16.2).
 */
const fs = require('fs');
const PT = require('./page_text');
const S = require('./page_style');
const Dev = require('./page_dev');

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;
const CW = (BW - 24) / 2, XR = X + CW + 24;       // two columns, as «Самописец»
const C = S.C;

/** Open «О приложении». */
function open(p) {
    if (!p || typeof p.open !== 'function') return false;
    p.open({ v: 'about' });
    return true;
}

/* ---------------- what runs ---------------- */
// a layout's error (hud.js _resolveLayout: layouts.js, hud_fit.js, the atlases) in a few words; the first that matches
const PROBLEM = [
    [/has no version for/, 'this calibration has no version for this HUD'],
    [/not valid JSON/, 'the theme\'s file is damaged'],
    [/there is no layout|bad layout name/, 'there is no such theme'],
    [/needs "size"/, 'the theme is made for another size'],
    [/atlas|printable glyphs/, 'a font did not load'],
];
function problemText(s) {
    const t = String(s == null ? '' : s);
    for (let i = 0; i < PROBLEM.length; i++) if (PROBLEM[i][0].test(t)) return L(PROBLEM[i][1]);
    return L('the theme did not load');
}
/** One display in plain words: { text, warn }. */
function displayLine(p, e) {
    const isHud = e.id === 'hud', h = e.hud;
    const say = (cl, hu, a) => L(isHud ? hu : cl, a);
    if (!h) return { text: say('Cluster: did not start', 'HUD: did not start'), warn: true };
    if (h.problem) return { text: say('Cluster: error, {0}', 'HUD: error, {0}', problemText(h.problem)), warn: true };
    if (h.client && h.client.quarantined) return { text: say('Cluster: Cluster renderer shut the app out', 'HUD: Cluster renderer shut the app out'), warn: true };
    if (p.get(e, 'on') === false) return { text: say('Cluster: off, BMW\'s own shows', 'HUD: off, BMW\'s own shows'), warn: false };
    const active = h.activeName;
    if (active && active !== 'off') return { text: say('Cluster: works · {0}', 'HUD: works · {0}', p.themeName(e, active)), warn: false };
    if (isHud && h.wocHeld === true) return { text: L('HUD: the map (a route runs)'), warn: false };
    if (h.vehHeld) return { text: say('Cluster: waits, the car is off', 'HUD: waits, the car is off'), warn: false };
    if (h.claimBy) { const by = String(h.claimBy); return { text: say('Cluster: taken by {0}', 'HUD: taken by {0}', by.charAt(0).toUpperCase() + by.slice(1)), warn: false }; }
    if (h.client && !h.client.ready) return { text: say('Cluster: connecting…', 'HUD: connecting…'), warn: false };
    return { text: say('Cluster: BMW\'s own', 'HUD: BMW\'s own'), warn: false };
}
/** Cluster renderer: { text, warn }. */
function rendererLine(p) {
    const cs = (p.live || []).map((e) => e.hud && e.hud.client).filter(Boolean);
    if (!cs.length) return { text: L('Cluster renderer: no display started'), warn: true };
    if (cs.some((c) => c.quarantined)) return { text: L('Cluster renderer: shut the app out until it restarts'), warn: true };
    if (cs.some((c) => c.ready)) return { text: L('Cluster renderer: connected'), warn: false };
    const h0 = p.live[0] && p.live[0].hud, sock = h0 && h0.socketPath;
    let there = true;
    try { there = !sock || fs.existsSync(sock); } catch (e) { there = true; }
    return there ? { text: L('Cluster renderer: connecting…'), warn: false } : { text: L('Cluster renderer: not found, install it from the Store'), warn: true };
}
/** Light or VSM hung now (the probe's lazy group): engine values, navigation and warnings wait for a restart. */
function hung(p) {
    const sig = p && p.sig;
    if (!sig || typeof sig.newState !== 'function') return false;
    try { const ns = sig.newState() || {}; return ns.Light === 'hung' || ns.VSM === 'hung'; } catch (e) { return false; }
}
/** Where the app's log goes (rec_upload.js: after a trip, once paired, at most every 6 h): { text, warn }. */
function logLine(p) {
    if (!p.rec || typeof p.rec.view !== 'function') return { text: L('The recorder did not start: the log stays in the car'), warn: true };
    let up = {};
    try { const v = p.rec.view(); up = (v && v.up) || {}; } catch (e) { up = {}; }
    if (up.paired === true) return { text: L('The app\'s log goes to your server after a trip (at most every 6 h)'), warn: false };
    if (up.host) return { text: L('The log goes to your server once it has accepted the car'), warn: false };
    return { text: L('No server set: the log stays in the car'), warn: false };
}

/* ---------------- the view ---------------- */
const about = {
    title: () => L('About'),
    hint: () => L('What runs, where the log goes, every setting as a list.'),
    draw(p, cv) {
        const on = Dev.devOn(p);
        // left: the version (the developer mode's door) and what runs
        S.row(cv, X, 64, CW, S.ROW);
        const ver = 'Cat Clusters ' + String((p.ctx.spec && p.ctx.spec.version) || '');
        p.tx(cv, ver, X + 20, 64 + 41, S.SZ.head, C.white, { font: 'bold', maxW: CW - (on ? 260 : 40) });
        if (on) p.tx(cv, L('developer mode'), X + CW - 20, 64 + 40, 20, C.blueHi, { align: 'right', font: 'bold', maxW: 230 });
        cv.target(X, 64, CW, S.ROW, () => Dev.door(p), 'about:version', 14);
        p.label(cv, X, 178, L('WHAT RUNS'), CW);
        let y = 216;
        const lines = p.order.map((id) => displayLine(p, p.E[id])).concat([rendererLine(p)]);
        if (hung(p)) lines.push({ text: L('Part of the car\'s data is stuck: it comes back after an iDrive restart'), warn: true });
        lines.forEach((l) => { y = p.note(cv, X, y, l.text, CW, { color: l.warn ? C.amber : C.text, size: S.SZ.note, lines: 2 }) + 8; });
        // right: the settings list, the developer's rows, the log, the data
        let ry = p.pickRow(cv, XR, 64, CW, L('All settings as a list'), '', () => { if (p.ctx.openSettings) p.ctx.openSettings(); }, 'about:all');
        if (on) {
            ry = p.pickRow(cv, XR, ry, CW, L('Developer'), '', () => Dev.open(p), 'about:dev');
            p.button(cv, XR, ry, CW, 56, L('Turn the developer mode off'), () => Dev.setDev(p, false), 'about:devoff', { size: 22 });
            ry += 64;
        }
        p.label(cv, XR, ry + 34, L('LOG'), CW);
        const lg = logLine(p);
        ry = p.note(cv, XR, ry + 72, lg.text, CW, { color: lg.warn ? C.amber : C.text, lines: 2 });
        p.label(cv, XR, ry + 26, L('DATA'), CW);
        p.note(cv, XR, ry + 64, L('Cameras: OpenStreetMap contributors, ODbL licence. The licences of the code and the fonts: in the app\'s package.'), CW, { lines: 3 });
    },
};

const VIEWS = { about };
module.exports = { open, displayLine, rendererLine, problemText, hung, logLine, VIEWS };
