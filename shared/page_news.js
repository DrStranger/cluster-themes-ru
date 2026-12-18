'use strict';
/**
 * page_news.js - «Что нового» (What's new, 0.34): after an update the page says in plain words what changed, where it
 * is, and what to do. page.js loads this file with care (a broken file never stops the page: then no line, no button).
 *
 *   NEWS                 the notes, newest first: { v: '0.34', head(), items() -> [[what, where]], todo() -> [line] };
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

const L = PT.L;
const X = 292, X1 = 1584, BW = X1 - X;
const C = { text: '#eef2f8', dim: '#8a96a8', blueHi: '#5aa2ff', white: '#ffffff' };
const FILE = 'news.json';
const MAX_SHOWN = 5;              // visits with the line before it goes by itself
const GAP_MS = 600000;            // a visit counts only 10 min after the last one that counted (a pop-up over the app is none)
const KEEP = 4;                   // versions in the view: this one and the 3 before it
const VER = /^\d{1,3}(\.\d{1,3}){1,2}$/;
// versions the notes name (one place to change them)
const WOC_ROUTE = '0.19';         // Maps on cluster with "the HUD map only while a route runs"
const WOC_CAMS = '0.18';          // Maps on cluster with the speed camera under its HUD arrow
const ICONS = '0.34.1';           // the release with the HUD icons
const WOC_RESTORE = '0.17';       // Maps on cluster with carplay-restart
const RED_KMH = 5;                // the cameras' red from (app.json camsTol's default)

/** Menu names as the page writes them: «Ещё» › «Вид приборов» in Russian, More › Cluster look in English. */
function menu() {
    const q = PT.lang() === 'ru' ? (s) => '«' + s + '»' : (s) => s;
    return Array.prototype.map.call(arguments, (k) => q(L(k))).join(' › ');
}

const NEWS = [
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
        todo: () => [
            L('For the HUD icons ({0}): on a drive turn on SPORT, COMFORT, ECO PRO, the indicators, Auto Hold, cruise; parked, take a photo of:', ICONS),
            menu('More', 'Checks', 'Developer details', 'Signals'),
        ],
    },
    {
        v: '0.33',
        head: () => L('speed cameras on the cluster and the HUD'),
        items: () => [
            [L('Speed cameras on the cluster and the HUD: the limit\'s sign and the metres to the camera'), L('On the main screen: the {0} card between {1} and {2}', menu('Cameras'), menu('Map'), menu('More'))],
            [L('Colour: grey within the limit, amber faster, red much faster'), L('Red from ({0} km/h by default): {1}', RED_KMH, menu('Cameras', 'Red when over by'))],
            [L('On the HUD: under Google\'s map arrow, else in the HUD layout\'s directions window'), L('Under the map: needs Maps on cluster {0}', WOC_CAMS)],
            [L('A base of places only, no radar, no sound: Serbia and its neighbours, Europe with your server'), L('Bosnia and North Macedonia are off, the law unclear: {0}', menu('Cameras', 'Countries'))],
            [L('Germany, Switzerland, Turkey: banned; Liechtenstein: taken as the same; off'), L('Going there: turn them off before the border: {0}', menu('Cameras', 'Warn of speed cameras'))],
        ],
        todo: () => [
            L('Drive a minute, stop, open {0}: {1} means it works', menu('Cameras'), menu('Position from the car: yes')),
            L('waiting: drive another minute; none: take a photo of {0}', menu('More', 'Checks', 'Developer details', 'General')),
        ],
    },
    {
        v: '0.32',
        head: () => L('the {0} card, the HUD map brought back', menu('Map')),
        items: () => [
            [L('The {0} card: all of the Google map\'s settings in one place', menu('Map')), L('On the main screen')],
            [L('Where the map shows: the cluster, the HUD or both; its size and place on the HUD'), menu('Map', 'Show on')],
            [L('The {0} button when the map is gone from the HUD', menu('Restore the HUD map')), L('Parked, lever in P: {0}', menu('Map'))],
            [L('CarPlay restarts on its own: dark for 15-20 seconds, iDrive does not restart'), menu('Map', 'More', 'Restart CarPlay')],
            [L('The button needs Maps on cluster {0}', WOC_RESTORE), L('In the Store')],
        ],
        todo: () => [
            L('The HUD map is gone: parked, in P, {0}', menu('Map', 'Restore the HUD map', 'Restart')),
            L('Did not come back: switch the car off and on.'),
        ],
    },
    {
        v: '0.31',
        head: () => L('0-100 and 80-120 by themselves'),
        items: () => [
            [L('0-100 and 80-120 are timed by themselves on every drive, no buttons'), L('On the cluster: a card for 6 seconds after the run')],
            [L('The card has the time and the best for the mode: SPORT, COMFORT, ECO PRO'), L('Shown while this is on: {0}', menu('More', 'Cluster look', 'BMW warnings inside the theme'))],
            [L('A signal probe: what the car really sends (for the developer)'), menu('More', 'Checks', 'Developer details', 'Signals')],
            [L('The settings are not lost when a write is cut short'), L('By itself: a spare copy is kept')],
        ],
        todo: () => [L('Nothing to do: the runs are timed by themselves.')],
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
function chevron(cv, x, y, c) { cv.line(x - 4, y - 8, x + 4, y, 3, c); cv.line(x + 4, y, x - 4, y + 8, 3, c); }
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

module.exports = { NEWS, KEEP, MAX_SHOWN, GAP_MS, FILE, WOC_CAMS, RED_KMH, cmp, load, phrase, showing, seen, hidden, opened, pill, VIEWS: { news } };
