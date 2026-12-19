'use strict';
/**
 * page_style_check.js - the page's look in one place (Cat Clusters 0.36, shared/page_style.js) and the views fixed
 * before they are built (shared/page_dev.js, page_about.js, page_server.js).
 *
 *   node tools/page_style_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure. Node 8 or later (the car's 8.16.2), core modules only.
 *   A. page_style.js gives what the views take: C, SZ, X (292), X1, BW, ROW (64), the kit's chrome colours with the
 *      controller's focus in white, and the pieces card, row, chip, seg, danger, panel, icon, arrow, chevron,
 *      chevronSmall, check, alpha; the 0.36 look (B5): the website's matte colours (server/web/src/index.css) and white values.
 *   B. One copy: no other page file keeps a palette of its own (const C = { ... }), its own body column (292) or its own
 *      card, arrow, chevron, check or icon drawing; page.js gives the kit's chrome page_style.js's colours; every
 *      C.<name> a page file uses is in page_style.js's C (an unknown one is no colour).
 *   C. The pieces on a recording canvas: card flat with a hairline, a chosen one with a 12 % blue fill and a 2 px blue
 *      border (0.36), row as a card that is not chosen, alpha as the kit's withAlpha, chevron as arrow, chip (blue when
 *      on, white words; a flat track else), seg a segmented control (one track, a place for each part, the chosen one a
 *      blue pill), danger a red outline with red words (grey and no place when disabled), panel flat with a lighter
 *      edge (a list or a question over the view), every icon More's tiles name
 *      draws and «Сервер»'s and «О приложении»'s too, an unknown one nothing.
 *   D. The views fixed before they were built (0.36 P1), as filled: page_dev.devOn() false on a page without this
 *      version's mode, open() false where nothing can be opened; page_about.open() false there; page_server.js (B3,
 *      filled): tileValue() a line («недоступен» with no recorder), open() { v: 'server' } on a page (false without
 *      one), VIEWS.server; each with VIEWS; nothing logged or thrown. B1: on a stand-in page, page_about.open() opens
 *      «about»; page_dev.devOn() only for checks.json "dev" of this version, open() opens «dev» only then; the door asks
 *      at the fifth press within 4 s, never at the fourth, never for presses 4 s apart, and asks to turn the mode off
 *      while it is on; setDev writes { v, at } and null.
 *   E. app.json "shared" lists the four files (the build ships only those).
 *   F. The kit draws the controller's ring in the theme's focus colour (kit/runtime/display.js, a Cat Clusters change):
 *      the page's chrome theme (page.js gives the kit's M Tricolour KIT_THEME) rings a page place, the list's scroll
 *      bar, a page that scrolls and a header tab in white, 3 px; a theme with no focus colour as before (its selection
 *      colour, the tab 2 px), so the kit's other apps do not change.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) passed++; else failed++;
    console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond && !VERBOSE ? '' : why ? ': ' + why : ''));
    return cond;
}
const J = (x) => JSON.stringify(x);
function load(f) { try { return require(path.join(SHARED, f)); } catch (e) { return { _error: String(e && e.message || e) }; } }
/** A file's code with its comments and the text of its strings blanked (so a word in a comment is no definition). */
function code(f) {
    let src = '';
    try { src = fs.readFileSync(path.join(SHARED, f), 'utf8'); } catch (e) { return ''; }
    return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
}
/** A canvas that writes down every call (a method set on it is called instead: a test's own target(), textWidth()). */
function recorder() {
    const calls = [];
    const cv = new Proxy({}, { get: (t, k) => (k === 'calls' ? calls : Object.prototype.hasOwnProperty.call(t, k) ? t[k] : (...a) => { calls.push([k].concat(a)); return 10; }) });
    return cv;
}

const S = load('page_style.js');
const PAGE_FILES = fs.readdirSync(SHARED).filter((f) => /^page.*\.js$/.test(f) && f !== 'page_style.js' && f !== 'page_text.js').sort();

/* ---------------- A. what page_style.js gives ---------------- */
function partA() {
    ok(!S._error, 'A1 shared/page_style.js loads with no kit paths set up (the views load in tools that set none)', S._error);
    if (S._error) return false;
    const fns = ['card', 'row', 'chip', 'seg', 'danger', 'panel', 'icon', 'arrow', 'chevron', 'chevronSmall', 'check', 'alpha'];
    const missing = fns.filter((k) => typeof S[k] !== 'function');
    ok(!missing.length, 'A2 the pieces: ' + fns.join(', '), missing.length ? 'missing ' + missing.join(', ') : '');
    const colours = S.C && typeof S.C === 'object' ? Object.keys(S.C).filter((k) => typeof S.C[k] !== 'string' || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(S.C[k])) : null;
    ok(colours && !colours.length && Object.keys(S.C).length >= 10, 'A3 C: the palette, every colour #rrggbb or #rrggbbaa', J(colours));
    const sz = S.SZ && typeof S.SZ === 'object' ? ['phrase', 'tail', 'head', 'name', 'row', 'value', 'note', 'label', 'tag', 'dev'].filter((k) => typeof S.SZ[k] !== 'number' || S.SZ[k] < 18) : null;
    ok(sz && !sz.length, 'A4 SZ: the text sizes, none under 18 (18 only on developer lines)', J(sz));
    ok(S.X === 292 && S.X1 === 1584 && S.BW === S.X1 - S.X && S.X0 === 16, 'A5 the body x 292..1584 (BW its width), the page\'s edge 16', J([S.X0, S.X, S.X1, S.BW]));
    ok(S.ROW === 64 && typeof S.ROW_TIGHT === 'number' && S.ROW_TIGHT >= 56 && S.ROW_TIGHT <= S.ROW, 'A6 ROW 64 (a list row), ROW_TIGHT between 56 and 64 («Камеры», «Карта»)', J([S.ROW, S.ROW_TIGHT]));
    const kt = S.KIT_THEME || {};
    ok(['sel', 'selText', 'accent2', 'bg'].every((k) => typeof kt[k] === 'string'), 'A7 KIT_THEME: the kit\'s chrome colours (sel, selText, accent2, bg)', J(kt));
    ok(kt.focus === '#ffffff' && kt.focus === S.C.focus && kt.sel === S.C.blue && kt.bg === S.C.bg, 'A8 KIT_THEME.focus: the controller\'s ring in white (C.focus), not the blue of a chosen one or a primary button', J(kt));
    // the website's matte tokens (server/web/src/index.css :root): the page, a card, a hairline, a track, its edge, red
    const C = S.C || {};
    const site = { bg: '#0b0c0e', card: '#121417', border: '#1d2024', field: '#16181b', edge: '#2a2e33', red: '#ff5a4e' };
    const off = Object.keys(site).filter((k) => String(C[k]).toLowerCase() !== site[k]);
    ok(!off.length && C.glow === C.bg, 'A9 the matte palette: bg, card, border, field, edge and red are the website\'s colours; no glow (C.glow is the page\'s own black)', J(off.map((k) => [k, C[k], site[k]])));
    ok(C.value === '#ffffff' && C.value !== C.blue && C.value !== C.blueHi, 'A10 C.value: a row\'s value in white (blue only for what is on and the primary action)', J([C.value, C.blue, C.blueHi]));
    ok(S.SEL_FILL === 0.12 && S.SEL_BORDER === 2 && S.SEG_H === 52, 'A11 a chosen card: a 12 % blue fill and a 2 px border; a segmented control 52 high (a chip\'s height)', J([S.SEL_FILL, S.SEL_BORDER, S.SEG_H]));
    return true;
}

/* ---------------- B. one copy ---------------- */
function partB() {
    const own = [];
    PAGE_FILES.forEach((f) => {
        const src = code(f);
        if (/\bconst\s+C\s*=\s*\{/.test(src)) own.push(f + ': a palette of its own');
        if (/\b(X|BODY)\s*=\s*292\b/.test(src)) own.push(f + ': its own body column 292');
        const m = /\bfunction\s+(glass|arrow|chevron|chevronSmall|check|checkMark|icon)\s*\(/.exec(src);
        if (m) own.push(f + ': its own ' + m[1] + '()');
    });
    ok(PAGE_FILES.length >= 7 && !own.length, 'B1 no page file but page_style.js keeps a palette, a body column or a card / arrow / chevron / check / icon of its own (' + PAGE_FILES.length + ' files)', own.join('; '));
    const takes = PAGE_FILES.filter((f) => /\bC\s*\.\s*[a-z]/.test(code(f)) && !/\brequire\(\s*'\.\/page_style'\s*\)/.test(fs.readFileSync(path.join(SHARED, f), 'utf8')));
    ok(!takes.length, 'B2 every page file that draws in the palette\'s colours takes them from page_style.js', takes.join(', '));
    const unknown = [];
    PAGE_FILES.forEach((f) => {
        const re = /\bC\.([A-Za-z]\w*)/g, src = code(f);
        let m;
        while ((m = re.exec(src))) if (S.C && !Object.prototype.hasOwnProperty.call(S.C, m[1]) && unknown.indexOf(f + ' C.' + m[1]) < 0) unknown.push(f + ' C.' + m[1]);
    });
    ok(!unknown.length, 'B3 every C.<name> the page files use is a colour of page_style.js\'s C', unknown.join(', '));
    ok(/Object\.assign\(\s*themes\.THEMES\.m_tricolour\s*,\s*S\.KIT_THEME\s*\)/.test(code('page.js')), 'B4 page.js gives the kit\'s chrome page_style.js\'s KIT_THEME');
}

/* ---------------- C. the pieces ---------------- */
function partC() {
    let withAlpha = null;
    try { withAlpha = require(path.join(ROOT, 'kit', 'runtime', 'canvas.js')).withAlpha; } catch (e) { withAlpha = null; }
    const cases = [['#2b7fff', 0.18], ['#1c69d4', 0.06], ['#5aa2ff', 0.3], ['#f0a830', 0.1], ['#ffffff14', 0.85], ['#abc', 0.5], [[1, 2, 3], 0.35], [[9, 8, 7, 6], 1]];
    const bad = cases.filter((c) => !withAlpha || J(S.alpha(c[0], c[1])) !== J(withAlpha(c[0], c[1])));
    ok(withAlpha && !bad.length, 'C1 alpha() is the kit\'s withAlpha (' + cases.length + ' colours: hex, short hex, arrays)', J(bad.map((c) => [c, S.alpha(c[0], c[1]), withAlpha && withAlpha(c[0], c[1])])));
    // card (0.36): flat with a hairline; a chosen one a 12 % blue fill over it and a 2 px blue border; no gradient
    const C = S.C;
    const want = (sel) => sel
        ? [['roundRect', 10, 20, 300, 64, 16, C.card], ['roundRect', 10, 20, 300, 64, 16, withAlpha(C.blue, 0.12)], ['strokeRoundRect', 10, 20, 300, 64, 16, 2, C.blue]]
        : [['roundRect', 10, 20, 300, 64, 16, C.card], ['strokeRoundRect', 10, 20, 300, 64, 16, 1, C.border]];
    let a = recorder(); S.card(a, 10, 20, 300, 64, false);
    let b = recorder(); S.card(b, 10, 20, 300, 64, true);
    ok(J(a.calls) === J(want(false)) && J(b.calls) === J(want(true)), 'C2 card(): flat (C.card) with a 1 px hairline (C.border); a chosen one with a 12 % blue fill and a 2 px blue border, no gradient', J([a.calls, b.calls]));
    a = recorder(); S.row(a, 10, 20, 300);
    b = recorder(); S.card(b, 10, 20, 300, S.ROW, false);
    const c = recorder(); S.row(c, 10, 20, 300, 56);
    const d = recorder(); S.card(d, 10, 20, 300, 56, false);
    ok(a.calls.length > 0 && J(a.calls) === J(b.calls) && J(c.calls) === J(d.calls), 'C3 row(): a card that is not chosen, ROW high unless told', J([a.calls, c.calls]));
    // chevron(): arrow right (left: ‹), 8 by default
    a = recorder(); S.chevron(a, 50, 60, '#fff', 10);
    b = recorder(); S.arrow(b, 50, 60, 'right', '#fff', 10);
    const l1 = recorder(); S.chevron(l1, 50, 60, '#fff', 9, true);
    const l2 = recorder(); S.arrow(l2, 50, 60, 'left', '#fff', 9);
    const d1 = recorder(); S.chevron(d1, 50, 60, '#fff');
    ok(a.calls.length === 2 && J(a.calls) === J(b.calls) && J(l1.calls) === J(l2.calls) && J(d1.calls[0]) === J(['line', 46, 52, 54, 60, 8 / 3, '#fff']),
        'C4 chevron(): two strokes as arrow() right or left, half height 8 unless told', J([a.calls, l1.calls, d1.calls]));
    const up = recorder(); S.arrow(up, 50, 60, 'up', '#fff', 10);
    const sm = recorder(); S.chevronSmall(sm, 50, 60, '#fff');
    const ck = recorder(); S.check(ck, 50, 60, '#fff');
    ok(up.calls.length === 2 && J(up.calls[0].slice(1, 5)) === J([40, 65, 50, 55]) && sm.calls.length === 2 && J(sm.calls[0].slice(1, 6)) === J([46, 52, 54, 60, 3]) && ck.calls.length === 2,
        'C5 arrow() up (˄), chevronSmall() (a fixed ›) and check(): two strokes each', J([up.calls, sm.calls, ck.calls]));
    // chip(): the pill, and the colour its text is drawn in (page_check reads a lit chip by its white words)
    a = recorder(); const on = S.chip(a, 10, 20, 100, 52, true);
    b = recorder(); const off = S.chip(b, 10, 20, 100, 52, false);
    ok(J(a.calls) === J([['roundRect', 10, 20, 100, 52, 26, C.blue]]) && on === '#ffffff' &&
        J(b.calls) === J([['roundRect', 10, 20, 100, 52, 26, C.field], ['strokeRoundRect', 10, 20, 100, 52, 26, 1, C.edge]]) && off === C.off,
    'C6 chip(): on a blue pill with white words; off a flat track (C.field) with its edge (C.edge) and grey words (C.off)', J([on, off, a.calls, b.calls]));
    // seg(): a segmented control drawn by page_style itself; its words through the page's tx() (it counts what it cuts)
    const said = [];
    const p = {
        tx: (cv, t, x, y, size, col, o) => { said.push({ t, x, y, size, col, o }); return 0; },
        chips: () => { throw new Error('seg() is no longer page.js chips()'); },
        button: () => { throw new Error('danger() is no longer page.js button()'); },
    };
    const run = () => 0;
    const items = [{ text: 'Cluster', on: false, run, key: 'eng:cluster' }, { text: 'HUD', on: true, run, key: 'eng:hud' }, { text: 'Both', on: false, run: null, key: 'eng:both' }];
    const segCv = () => {
        const cv = recorder(), targets = [];
        cv.target = (...x) => { targets.push(x); return cv; };
        cv.textWidth = (t, size) => String(t).length * 10 + (size === 22 ? 0 : 1);
        return { cv, targets };
    };
    let sc = segCv(), r = null, threw = null;
    try { r = S.seg(p, sc.cv, 100, 56, items); } catch (e) { threw = e.message; }
    const ws = [70 + 36, 30 + 36, 40 + 36], total = ws[0] + ws[1] + ws[2];
    const tg = sc.targets;
    ok(!threw && r === 100 + total + 10, 'C7 seg(): the x after the track and a gap of 10, as chips() gives it (parts as wide as their words and 36)', threw || J([r, 100 + total + 10]));
    ok(!threw && tg.length === 2 && J(tg[0].slice(0, 4)) === J([100, 56, ws[0], 52]) && tg[0][4] === run && tg[0][5] === 'eng:cluster' && tg[0][6] === 26 &&
        J(tg[1].slice(0, 4)) === J([100 + ws[0], 56, ws[1], 52]) && tg[1][5] === 'eng:hud',
    'C8 seg(): a place for each part with a run, side by side, 52 high (a chip\'s), its key and run; a part with no run none', J(tg));
    const calls = sc.cv.calls, track = calls[0], edge = calls[1];
    const pill = calls.filter((c) => c[0] === 'roundRect' && c[6] === C.blue);
    ok(!threw && J(track) === J(['roundRect', 100, 56, total, 52, 26, C.field]) && J(edge) === J(['strokeRoundRect', 100, 56, total, 52, 26, 1, C.edge]) &&
        pill.length === 1 && J(pill[0].slice(1, 5)) === J([100 + ws[0] + 4, 60, ws[1] - 8, 44]),
    'C9 seg(): one track (C.field, its edge) round all parts; the chosen part alone a blue pill inside it', J(calls));
    const word = (t) => said.find((x) => x.t === t) || {};
    ok(!threw && word('HUD').col === '#ffffff' && word('Cluster').col === C.off && word('Both').col === C.off && said.every((x) => x.o && x.o.font === 'bold' && x.o.align === 'center') &&
        word('Cluster').o.maxW === ws[0] - 12 && word('Cluster').x === 100 + ws[0] / 2,
    'C10 seg(): the chosen part\'s words white, the others grey (C.off); bold, centred in their part, no wider than it less 12', J(said));
    const between = calls.filter((c) => c[0] === 'fillRect');
    ok(!threw && between.length === 0, 'C11 seg(): no hairline beside the chosen part (here both others touch it)', J(between));
    sc = segCv(); said.length = 0;
    const three = [{ text: 'a', on: true, run, key: 'k:a' }, { text: 'b', on: false, run, key: 'k:b' }, { text: 'c', on: false, run, key: 'k:c' }];
    let r3 = null, r0 = null, threw3 = null;
    const e0 = recorder();
    try { r3 = S.seg(p, sc.cv, 0, 0, three, { minW: 80, gap: 4, size: 20 }); r0 = S.seg(p, e0, 7, 0, []); } catch (e) { threw3 = e.message; }
    const hair = sc.cv.calls.filter((c) => c[0] === 'fillRect');
    ok(!threw3 && r3 === 240 + 4 && sc.targets.length === 3 && sc.targets.every((t) => t[2] === 80) && hair.length === 1 && J(hair[0]) === J(['fillRect', 160, 14, 1, 24, C.edge]) &&
        said.every((x) => x.size === 20) && r0 === 7 && !e0.calls.length,
    'C12 seg(): minW, gap and size as chips() takes them; a hairline only between two parts not chosen; no items: nothing drawn, the x as given', threw3 || J([r3, sc.targets, hair, r0, e0.calls]));
    // danger(): a red outline with red words, a place to press; disabled: grey, no place
    const dc = segCv(); said.length = 0;
    let dThrew = null;
    try { S.danger(p, dc.cv, 1, 2, 300, 64, 'Erase', run, 'rec:wipe', { primary: true }); } catch (e) { dThrew = e.message; }
    const dCalls = dc.cv.calls, dWords = said.slice();
    ok(!dThrew && J(dCalls) === J([['roundRect', 1, 2, 300, 64, 18, withAlpha(C.red, 0.08)], ['strokeRoundRect', 1, 2, 300, 64, 18, 2, C.red]]) &&
        dWords.length === 1 && dWords[0].t === 'Erase' && dWords[0].col === C.red && dWords[0].size === S.SZ.row && dWords[0].o.maxW === 276 && dWords[0].x === 151 && dWords[0].y === 42 &&
        dc.targets.length === 1 && J(dc.targets[0]) === J([1, 2, 300, 64, run, 'rec:wipe', 18]),
    'C13 danger(): a 2 px red outline over a faint red, red bold words in the middle (never the primary blue), a place with its run and key', dThrew || J([dCalls, dWords, dc.targets]));
    const dd = segCv(); said.length = 0;
    let ddThrew = null;
    try { S.danger(p, dd.cv, 1, 2, 300, 64, 'Erase', run, 'rec:wipe', { disabled: true, size: 22 }); } catch (e) { ddThrew = e.message; }
    ok(!ddThrew && dd.targets.length === 0 && !dd.cv.calls.some((c) => J(c).indexOf(J(C.red).slice(1, -1)) >= 0 || J(c).indexOf('255,90,78') >= 0) && said[0] && said[0].col === '#ffffff40' && said[0].size === 22,
        'C14 danger() disabled: grey as a disabled button, no red, no place to press; its size kept', ddThrew || J([dd.cv.calls, said, dd.targets]));
    // panel(): a list or a question over the view, flat with an edge lighter than a card's
    const pn = recorder();
    if (typeof S.panel === 'function') S.panel(pn, 5, 6, 700, 300);
    ok(J(pn.calls) === J([['roundRect', 5, 6, 700, 300, 18, C.card], ['strokeRoundRect', 5, 6, 700, 300, 18, 1, C.edge]]), 'C17 panel(): flat (C.card), radius 18, a 1 px edge (C.edge, lighter than a card\'s hairline), no gradient', J(pn.calls));
    // icons: every one More's tiles name draws something; an unknown one draws nothing
    const names = ['server', 'about'];
    PAGE_FILES.forEach((f) => { const re = /\bicon:\s*'([a-z]+)'/g, src = fs.readFileSync(path.join(SHARED, f), 'utf8'); let m; while ((m = re.exec(src))) if (names.indexOf(m[1]) < 0) names.push(m[1]); });
    const blank = names.filter((n) => { const x = recorder(); S.icon(x, n, 100, 100, '#fff'); return !x.calls.length; });
    const u = recorder(); let iconThrew = null;
    try { S.icon(u, 'no-such-icon', 100, 100, '#fff'); } catch (e) { iconThrew = e.message; }
    ok(names.length >= 12 && !blank.length && !u.calls.length && !iconThrew, 'C15 icon(): each of the ' + names.length + ' icons More\'s tiles name (and «Сервер»\'s server, «О приложении»\'s about) draws, an unknown one nothing', J({ names, blank, unknown: u.calls, threw: iconThrew }));
    const sv = recorder(), ab = recorder();
    S.icon(sv, 'server', 100, 100, '#fff'); S.icon(ab, 'about', 100, 100, '#fff');
    const inBox = (x) => x.calls.every((c) => c.slice(1).filter((v) => typeof v === 'number').slice(0, 2).every((v) => v >= 80 && v <= 120));
    ok(J(sv.calls) !== J(ab.calls) && inBox(sv) && inBox(ab), 'C16 icon(): server and about are two drawings of their own, about 30 px round the middle', J([sv.calls, ab.calls]));
}

/* ---------------- D. the stubs ---------------- */
function partD() {
    const logged = [];
    const log = { info: (s) => logged.push(s), warn: (s) => logged.push(s), error: (s) => logged.push(s) };
    const pages = [null, undefined, {}, { ctx: { log } }, { ctx: { log }, status: { get: () => true } }];
    const D = load('page_dev.js'), A = load('page_about.js'), V = load('page_server.js');
    const fine = (m, fns) => !m._error && fns.every((k) => typeof m[k] === 'function') && m.VIEWS && typeof m.VIEWS === 'object';
    ok(fine(D, ['devOn', 'open']) && fine(A, ['open']) && fine(V, ['tileValue', 'open']),
        'D1 page_dev.js (devOn, open), page_about.js (open), page_server.js (tileValue, open) load, each with VIEWS', J([D._error, A._error, V._error]));
    if (!fine(D, ['devOn', 'open']) || !fine(A, ['open']) || !fine(V, ['tileValue', 'open'])) return;
    let threw = null;
    const res = [];
    pages.forEach((p) => {
        try { res.push([D.devOn(p), D.open(p), A.open(p), V.tileValue(p), V.open(p)]); } catch (e) { threw = e.message; }
    });
    ok(!threw && res.every((r) => r[0] === false), 'D2 page_dev.devOn() is false on a page without this version\'s mode (none, no status, a status of no version)', threw || J(res));
    ok(!threw && res.every((r) => r[1] === false && r[2] === false && r[4] === false), 'D3 page_dev.open(), page_about.open() and page_server.open() open nothing (false) where nothing can be opened', threw || J(res));
    // B3 (0.36): page_server.js is no stub: its line with no recorder, and open() on a page
    const opened = [];
    const page = { open: (v) => opened.push(v), rec: null, ctx: { log } };
    let line = null, did = null;
    try { line = V.tileValue(page); did = V.open(page); } catch (e) { threw = e.message; }
    ok(!threw && res.every((r) => typeof r[3] === 'string' && r[3].length > 0) && /^(not available|недоступен)$/.test(line) && did === true && J(opened) === J([{ v: 'server' }]) && !!V.VIEWS.server,
        'D4 page_server.js (B3): tileValue() with no recorder «недоступен» (never empty, never a throw); open() opens { v: \'server\' }; VIEWS.server', threw || J([res.map((r) => r[3]), line, did, opened]));
    ok(!logged.length, 'D5 the stubs log nothing', J(logged));
    partD6(D, A);
}
/** B1: page_about.open, page_dev's mode, its door and open() on a stand-in page (checks.json in memory). */
function partD6(D, A) {
    const mk = (dev) => {
        const p = { data: dev ? { dev } : {}, opened: [], asked: [], logs: [], ctx: { spec: { version: '0.36.0' }, log: { info: (s) => p.logs.push(s), warn: (s) => p.logs.push(s) } } };
        p.status = { get: (k) => p.data[k], mark: (k, v) => { if (v === null) delete p.data[k]; else p.data[k] = v; } };
        p.open = (v) => p.opened.push(v.v);
        p.ask = (q) => p.asked.push(q);
        return p;
    };
    const a = mk(null);
    ok(A.open(a) === true && J(a.opened) === J(['about']), 'D6 page_about.open() opens «about»', J(a.opened));
    const off = mk(null), old = mk({ v: '0.35.0', at: 'x' }), on = mk({ v: '0.36.0', at: 'x' });
    const r = [D.devOn(off), D.devOn(old), D.devOn(on), D.open(off), D.open(old), D.open(on)];
    ok(J(r) === J([false, false, true, false, false, true]) && !off.opened.length && !old.opened.length && J(on.opened) === J(['dev']),
        'D7 page_dev: the mode on only for checks.json "dev" of this version (0.35.0\'s is off: a new version starts off); open() opens «dev» only then', J([r, on.opened]));
    // the door, on a clock of its own
    const now0 = Date.now;
    let t = 1000000;
    Date.now = () => t;
    const presses = (p, n, gap) => { const out = []; for (let i = 0; i < n; i++) { out.push(D.door(p)); t += gap; } return out; };
    try {
        const p1 = mk(null), four = presses(p1, 4, 300);
        const fifth = D.door(p1);
        ok(J(four) === J([false, false, false, false]) && fifth === true && p1.asked.length === 1, 'D8 the door: four presses ask nothing, the fifth within 4 s asks', J([four, fifth, p1.asked.length]));
        const q = p1.asked[0] || {};
        q.run && q.run();
        ok(!!p1.data.dev && p1.data.dev.v === '0.36.0' && typeof p1.data.dev.at === 'string' && D.devOn(p1) && p1.logs.some((s) => /developer mode on/.test(s)),
            'D9 yes: checks.json "dev" { v: this version, at }, the mode on, one line in the log', J([p1.data, p1.logs]));
        t += 5000;
        const p2 = mk(null), slow = presses(p2, 6, 1000);
        ok(slow.every((x) => x === false) && !p2.asked.length, 'D10 the door: presses 1 s apart (five take 4 s and more) never ask', J(slow));
        t += 5000;
        presses(p1, 4, 100);
        D.door(p1);
        const q2 = p1.asked[1] || {};
        ok(p1.asked.length === 2 && /off/i.test(String(q2.lines)) && (q2.run && (q2.run(), true)) && !p1.data.dev && !D.devOn(p1),
            'D11 the door while on asks to turn it off; yes: "dev" gone, the mode off', J([p1.asked.length, q2.lines, p1.data]));
    } finally { Date.now = now0; }
}

/* ---------------- E. app.json ---------------- */
function partE() {
    let app = {};
    try { app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8')); } catch (e) { app = {}; }
    const shared = app.shared || [];
    const want = ['page_style.js', 'page_dev.js', 'page_about.js', 'page_server.js'];
    const notListed = want.filter((f) => shared.indexOf(f) < 0);
    ok(!notListed.length, 'E1 app.json "shared" lists ' + want.join(', ') + ' (the build ships only those)', notListed.join(', '));
}

/* ---------------- F. the kit's focus ring ---------------- */
function partF() {
    let Display = null, Recorder = null, G = null, err = null;
    try {
        Display = require(path.join(ROOT, 'kit', 'runtime', 'display.js')).Display;
        Recorder = require(path.join(ROOT, 'kit', 'runtime', 'record.js')).Recorder;
        G = require(path.join(ROOT, 'kit', 'runtime', 'gauges.js'));
    } catch (e) { err = e.message; }
    ok(!err && typeof Display === 'function', 'F1 kit/runtime/display.js loads', err);
    if (err) return;
    const EventEmitter = require('events');
    // the kit's chrome as drawn on the car's full screen with the controller on: what() sets the focus, returns the rings
    const draw = (theme, what) => {
        const comps = {};
        const ui = { rhmi: { getByName: (n) => comps[n] || (comps[n] = Object.assign(new EventEmitter(), { name: n })) }, onVisible() {}, onFocus() {}, isVisible: () => true, close: () => Promise.resolve() };
        const spec = { id: 'test', title: 'Cat Clusters', screens: [{ name: 'MAIN', kind: 'canvas', buttons: [] }] };
        const settings = { get: (k) => (k === 'renderer' ? 'software' : undefined), onChange() {} };
        const d = new Display(ui, { info() {}, warn() {}, error() {}, debug() {} }, spec, settings, () => theme);
        d.place = { x: 84, y: 0, w: 1836, h: 720, scale: 1.165, ox: 0, oy: 80, full: true };
        d.pageTargets = [{ key: 'more', x: 1200, y: 400, w: 380, h: 120, r: 16 }];
        d.pageScroll = { bar: { x: 1580, y: 100, w: 8, h: 200 } };
        const rec = new Recorder(d.place.w, d.place.h), calls = [];
        ['strokeRoundRect', 'roundRect'].forEach((m) => { const f = rec[m].bind(rec); rec[m] = function () { calls.push([m].concat(Array.prototype.slice.call(arguments))); return f.apply(null, arguments); }; });
        d.chromeRec = rec;
        const r = { chrome: { tabs: { tabs: ['One', 'Two'], sel: 0, badges: [] } } };
        r.xf = () => r; r.append = () => r;
        what(d);
        d._drawChrome(r);
        return calls;
    };
    const page = Object.assign({}, require(path.join(ROOT, 'kit', 'runtime', 'themes.js')).THEMES.m_tricolour, S.KIT_THEME);
    const plain = Object.assign({}, require(path.join(ROOT, 'kit', 'runtime', 'themes.js')).THEMES.m_tricolour, { sel: '#2b7fff' });
    delete plain.focus;
    const pageRing = (c) => c[0] === 'strokeRoundRect' && Math.abs(c[1] - (1200 * 1.165 - 5)) < 0.01 && Math.abs(c[2] - (400 * 1.165 + 80 - 5)) < 0.01;
    let a = draw(page, (d) => { d.focusKey = 'tgt:more'; }), b = draw(plain, (d) => { d.focusKey = 'tgt:more'; });
    const ra = a.find(pageRing), rb = b.find(pageRing);
    ok(ra && ra[6] === 3 && ra[7] === '#ffffff' && rb && rb[6] === 3 && rb[7] === '#2b7fff',
        'F2 a page place the controller is on: ringed 3 px in the theme\'s focus (white on the page); a theme with none in its selection colour, as before', J([ra, rb]));
    const bar = (c) => c[0] === 'roundRect' && Math.abs(c[1] - (1578 * 1.165)) < 0.01;
    a = draw(page, (d) => { d.focusKey = 'scroll'; }); b = draw(plain, (d) => { d.focusKey = 'scroll'; });
    const sa = a.find(bar), sbb = b.find(bar);
    ok(sa && sa[6] === '#ffffff' && sbb && sbb[6] === '#2b7fff', 'F3 a list the controller scrolls: its bar in the focus colour (white on the page), else the selection colour', J([sa, sbb]));
    const frame = (c) => c[0] === 'strokeRoundRect' && c[5] === 14;
    a = draw(page, (d) => { d.focusKey = 'scroll'; d.pageScroll = true; }); b = draw(plain, (d) => { d.focusKey = 'scroll'; d.pageScroll = true; });
    const fa = a.find(frame), fb = b.find(frame);
    ok(fa && J(fa[7]) === J(G.withAlpha('#ffffff', 0.8)) && fb && J(fb[7]) === J(G.withAlpha('#2b7fff', 0.8)), 'F4 a page that scrolls: the frame round it in the focus colour at 0.8, else the selection colour', J([fa, fb]));
    const tab = (c) => c[0] === 'strokeRoundRect' && c[5] === 10;
    a = draw(page, (d) => { d.focusTab = 1; }); b = draw(plain, (d) => { d.focusTab = 1; });
    const ta = a.find(tab), tb = b.find(tab);
    ok(ta && ta[6] === 3 && ta[7] === '#ffffff' && tb && tb[6] === 2 && tb[7] === '#2b7fff', 'F5 a header tab the controller is on: 3 px in the focus colour (white); a theme with none 2 px in its selection colour, as before', J([ta, tb]));
    const none = draw(page, () => {}).filter((c) => J(c).indexOf('"#ffffff"') >= 0 && (pageRing(c) || bar(c) || tab(c)));
    ok(!none.length, 'F6 no ring while the controller is on nothing', J(none));
    const src = fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'display.js'), 'utf8');
    ok(/Cat Clusters\s+(\/\/\s*)?change/.test(src) && (src.match(/t\.focus \|\| t\.sel \|\| t\.accent/g) || []).length === 1, 'F7 display.js marks the focus colour as a Cat Clusters change in the kit (one place picks it)');
}

/** A part that throws fails by its name; the parts after it still run. */
function part(name, fn) { try { return fn(); } catch (e) { ok(false, name + ' threw', String(e && e.stack || e).split('\n').slice(0, 2).join(' | ')); return false; } }
const t0 = Date.now();
if (part('A', partA)) { part('B', partB); part('C', partC); }
part('D', partD);
part('E', partE);
part('F', partF);
console.log('\n' + passed + ' ok, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
process.exit(failed ? 1 : 0);
