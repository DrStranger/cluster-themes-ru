'use strict';
/**
 * page_news.js - «Что нового» (What's new, 0.34): after an update the page says in plain words what changed, where it
 * is, and what to do. page.js loads this file with care (a broken file never stops the page: then no line, no button).
 *
 *   NEWS                 the notes, newest first: { v: '0.36', head(), items() -> [[what, where]], todo() -> [line] };
 *                        every text through page_text.js L() (English keys, Russian in page_text.js RU), worked out when
 *                        drawn (the page language can change on the fly). where: a place, or a menu path(...) of the
 *                        page's own keys, so a name in the notes is the name on the screen. KEEP of them shown.
 *   load(ctx, opt)       the state, from <data>/panel/news.json (opt.fs: a test's fs). An update (the newest notes newer
 *                        than the ones seen) arms the main screen's line; a data folder with no earlier page in it
 *                        (no panel/checks.json: a new install, or data/ wiped) arms nothing
 *   phrase(p)            the main screen's line while armed (page_status.js asks through page.js newsPhrase())
 *   seen(p), hidden(p)   the line was shown on the screen (counted once a visit, visits 10 min apart; MAX_SHOWN visits),
 *                        the screen went away (the next visit may count)
 *   opened(p)            the view was opened (from the line or from More): the line is done
 *   pill(p, cv, x1, y, h) «Что нового ›» in More's header, right edge at x1 (after More's tiles: the controller's last)
 *   VIEWS.news           the view: the versions as chips, «ЧТО ДЕЛАТЬ», the version's lines. Opening it ends the line
 *
 * news.json: { v: 1, seen: '0.34', shown: 0..MAX_SHOWN, done: bool }, written through news.json.tmp, fsync, close and a
 * rename (a power cut leaves the old file or the new one), at most once a start, once a counted visit, once on opening.
 * Plain Node 8 (the car's 8.16.2).
 */
const fs0 = require('fs');
const path = require('path');
const PT = require('./page_text');
const S = require('./page_style');

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;
const C = S.C;
const FILE = 'news.json';
const MAX_SHOWN = 5;              // visits with the line before it goes by itself
const GAP_MS = 600000;            // a visit counts only 10 min after the last one that counted (a pop-up over the app is none)
const KEEP = 3;                   // versions in the view: this one and the 2 before it
const VER = /^\d{1,3}(\.\d{1,3}){1,2}$/;
// versions the notes name (one place to change them)
const WOC_ROUTE = '0.19';         // Maps on cluster with "the HUD map only while a route runs"

/** Menu names as the page writes them: «Ещё» › «Вид приборов» in Russian, More › Cluster look in English. */
function menu() {
    const q = PT.lang() === 'ru' ? (s) => '«' + s + '»' : (s) => s;
    return Array.prototype.map.call(arguments, (k) => q(L(k))).join(' › ');
}

// the notes are for the driver: no menu path into the developer's views (0.36: they sit behind a hidden mode)
const NEWS = [
    {
        v: '0.36',
        head: () => L('no G-ball in SPORT INDIVIDUAL, cameras after pairing'),
        items: () => [
            [L('Track: the G-ball only in SPORT and SPORT+; in SPORT INDIVIDUAL the music or the trip'), L('A theme of its own for SPORT INDIVIDUAL: {0} (the cell shows once the car has reported that mode)', menu('More', 'Themes by mode'))],
            [L('Speed cameras only from your own server, once it has accepted the car'), L('In {0} it should say paired; no server, no cameras', menu('More', 'Server'))],
            [L('With a route, a camera on the road you are leaving at the next turn is not shown'), L('Google or Apple Maps over CarPlay, or BMW\'s navigation, with Maps on cluster')],
            [L('Everything for the map in one place: update Maps on cluster, save its logs, the turn card'), L('{0}; the update and the logs: {1}', menu('Map'), menu('Map', 'More'))],
            [L('Instead of Checks: About, with the versions, faults, the log and all settings'), menu('More', 'About')],
        ],
        todo: () => [
            L('Check that {0} says paired: without it there are no cameras', menu('More', 'Server')),
            L('Had picked always or never for the G-ball? Pick it again: {0}', menu('More', 'G-meter', 'G-ball')),
        ],
    },
    {
        v: '0.35',
        head: () => L('a Bluetooth check for a live RaceBox'),
        items: () => [
            [L('A Bluetooth check: could a RaceBox be shown live on the cluster one day'), L('Answered: iDrive cannot; the check is gone in 0.36')],
        ],
        todo: () => [],
    },
    {
        v: '0.34',
        head: () => L('G-ball in SPORT, the {0} HUD layout', PT.themeName('hud', 'auto')),
        items: () => [
            [L('A G-ball in Track: in SPORT it takes the place of the music or the trip'), L('No ball in SPORT? Pick always: {0}', menu('More', 'G-meter', 'G-ball'))],
            [L('On the ball: a trail, this drive\'s peaks and the last corner\'s g'), L('The cluster, Track theme, bottom left')],
            [L('A new HUD layout, {0}: oil while cold, lights and gear at full throttle, the run result, tyre pressure', PT.themeName('hud', 'auto')), L('On the main screen: the HUD card, its arrows or its picture')],
            [L('The HUD map can show only while a route runs (by default {0}, as before)', menu('Always')), L('{0} · needs Maps on cluster {1}', menu('Map', 'Map on the HUD'), WOC_ROUTE)],
            [L('This page: what\'s new after every update'), menu('More', 'What\'s new')],
        ],
        todo: () => [],
    },
];

/* ---------------- the state (news.json) ---------------- */
/** -1, 0, 1: version a against b, part by part as numbers ('0.10' after '0.9', '0.34.1' after '0.34'). */
function cmp(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d < 0 ? -1 : 1;
    }
    return 0;
}
function say(st, level, text) { try { const l = st.log; if (l) (typeof l[level] === 'function' ? l[level] : l.info).call(l, text); } catch (e) { /* a log never stops the page */ } }
function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/** news.json through news.json.tmp, fsync, close, rename; a failure leaves the old file, said once per new error. */
function save(st) {
    if (!st.file) return;
    const f = st.fs, tmp = st.file + '.tmp';
    let fd = null;
    try {
        const text = JSON.stringify({ v: 1, seen: st.seen, shown: st.shown, done: st.done }) + '\n';
        fd = f.openSync(tmp, 'w');
        f.writeSync(fd, text);
        f.fsyncSync(fd);
        f.closeSync(fd);
        fd = null;
        f.renameSync(tmp, st.file);
        st.err = null;
    } catch (e) {
        if (fd !== null) { try { f.closeSync(fd); } catch (x) { /* gone */ } }
        try { f.unlinkSync(tmp); } catch (x) { /* none */ }
        const m = String(e && e.message || e);
        if (m !== st.err) { st.err = m; say(st, 'warn', 'page: ' + FILE + ' not saved: ' + m); }
    }
}

/**
 * The state at the page's start (see the top). ctx: { dataDir, log }; opt: { fs }. Never throws for what is on the disk.
 * { file, seen, shown, done, visit, lastAt, err }
 */
function load(ctx, opt) {
    const f = (opt && opt.fs) || fs0;
    const latest = NEWS[0].v;
    const dir = ctx && ctx.dataDir ? path.join(ctx.dataDir, 'panel') : null;
    const st = { fs: f, log: ctx && ctx.log, file: dir ? path.join(dir, FILE) : null, seen: latest, shown: 0, done: true, visit: false, lastAt: null, err: null };
    if (!st.file) return st;
    try { f.unlinkSync(st.file + '.tmp'); } catch (e) { /* none */ }
    const arm = (why) => {
        st.seen = latest; st.shown = 0; st.done = false;
        say(st, 'info', 'page: ' + why + ': «What\'s new» for ' + latest + ' on the main screen');
        save(st);
    };
    let raw = null, code = null;
    try { raw = f.readFileSync(st.file, 'utf8'); } catch (e) { code = (e && e.code) || 'error'; }
    if (code === 'ENOENT') {
        // no notes seen yet: an earlier page here (its checks.json) means an update from before the notes; none, a new
        // install or a wiped data/: nothing to tell, the next update will be
        let before = false;
        try { before = f.existsSync(path.join(dir, 'checks.json')); } catch (e) { before = false; }
        if (before) arm('updated from a version without notes');
        else { save(st); }
        return st;
    }
    let o = null;
    if (!code) { try { o = JSON.parse(raw); } catch (e) { o = null; } }
    const good = o && typeof o === 'object' && !Array.isArray(o) && o.v === 1 && typeof o.seen === 'string' && VER.test(o.seen) &&
        Number.isInteger(o.shown) && o.shown >= 0 && o.shown <= 1000 && typeof o.done === 'boolean';
    if (!good) {
        say(st, 'warn', 'page: ' + FILE + ' unreadable (' + (code || 'not its shape') + '), taken as an update');
        arm('updated');
    } else if (cmp(latest, o.seen) > 0) arm('updated from ' + o.seen);
    else if (cmp(latest, o.seen) < 0) { st.seen = o.seen; st.done = true; }       // an older version runs: nothing, the file kept
    else { st.seen = o.seen; st.shown = o.shown; st.done = o.done; }
    return st;
}

/** The line is shown now: armed, and fewer visits than MAX_SHOWN (or this visit counted already). */
function showing(p) {
    const st = p && p.news;
    return !!st && !st.done && (st.shown < MAX_SHOWN || st.visit);
}
function phrase(p) {
    if (!showing(p)) return null;
    const n = NEWS[0];
    return { tone: 'news', text: L('Updated to {0} · What\'s new', n.v), tail: '· ' + n.head(), run: () => p.open({ v: 'news', from: 'main' }), task: 'news', key: 'news' };
}
function seen(p) {
    const st = p && p.news;
    if (!st || st.done || st.visit || st.shown >= MAX_SHOWN) return;
    const now = mono();
    st.visit = true;
    if (st.lastAt !== null && now - st.lastAt < GAP_MS) return;
    st.lastAt = now;
    st.shown++;
    save(st);
}
function hidden(p) { const st = p && p.news; if (st) st.visit = false; }
function opened(p) {
    const st = p && p.news;
    if (!st || st.done) return;
    st.done = true;
    say(st, 'info', 'page: «What\'s new» opened');
    save(st);
}

/* ---------------- drawing ---------------- */
const chevron = S.chevronSmall;                    // the small › (page_style.js)
/** More's header: «Что нового ›», right edge at x1; a blue dot while the main screen's line is armed. */
function pill(p, cv, x1, y, h) {
    const t = L('What\'s new'), tw = cv.textWidth(t, 24, { font: 'bold', literal: true }), dot = showing(p);
    const w = Math.round(tw + 74 + (dot ? 22 : 0)), x = x1 - w;
    cv.roundRect(x, y, w, h, h / 2, '#ffffff14');
    cv.strokeRoundRect(x, y, w, h, h / 2, 1, '#ffffff24');
    if (dot) cv.circle(x + 24, y + h / 2, 6, C.blueHi);
    p.tx(cv, t, x + 22 + (dot ? 22 : 0), y + h / 2 + 8, 24, C.text, { font: 'bold', maxW: tw + 2 });
    chevron(cv, x + w - 26, y + h / 2, C.dim);
    cv.target(x, y, w, h, () => p.open({ v: 'news', from: 'more' }), 'news', h / 2);
}

const news = {
    title: () => L('What\'s new'),
    hint: (p) => L('Installed: {0}. This page is always in {1}.', (p.ctx.spec && p.ctx.spec.version) || NEWS[0].v, menu('More')),
    open(p, v) { if (!v.ver) v.ver = NEWS[0].v; opened(p); },
    draw(p, cv, v) {
        const list = NEWS.slice(0, KEEP);
        if (!list.some((n) => n.v === v.ver)) v.ver = list[0].v;
        p.chips(cv, X, 60, list.map((n) => ({ text: n.v, on: n.v === v.ver, run: () => { v.ver = n.v; p.kick(); }, key: 'news:v:' + n.v })), { minW: 96 });
        const n = list.find((x) => x.v === v.ver);
        // what to do first: a blue card under the chips
        const todo = n.todo(), lines = [];
        (todo.length ? todo : [L('Nothing to do: just drive.')]).forEach((s) => p.wrap(cv, s, 22, BW - 48).forEach((t) => lines.push(t)));
        const ch = 60 + (lines.length - 1) * 28 + 18;
        p.glass(cv, X, 124, BW, ch, true);
        p.tx(cv, L('WHAT TO DO'), X + 24, 154, 20, C.blueHi, { font: 'bold', spacing: 2, maxW: BW - 48 });
        lines.forEach((s, i) => p.tx(cv, s, X + 24, 184 + i * 28, 22, C.text, { maxW: BW - 48 }));
        // then what changed, and where
        let y = 124 + ch + 40;
        n.items().forEach((it) => {
            cv.circle(X + 10, y - 8, 4, C.blueHi);
            p.tx(cv, it[0], X + 28, y, 24, C.white, { font: 'bold', maxW: BW - 28 });
            p.tx(cv, it[1], X + 28, y + 28, 22, C.dim, { maxW: BW - 28 });
            y += 62;
        });
    },
};

module.exports = { NEWS, KEEP, MAX_SHOWN, GAP_MS, FILE, cmp, load, phrase, showing, seen, hidden, opened, pill, VIEWS: { news } };
