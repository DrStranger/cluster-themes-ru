'use strict';
/**
 * page_check.js - checks Cat Clusters' centre-screen page (shared/page.js and the views beside it) the way the car
 * draws it, in English and in Russian:
 *
 *   node tools/page_check.js [--verbose] [--png DIR] [--keep] [--shared DIR]
 *
 * One line per check ("ok", "FAIL", "skip", "info"), exit 1 on any failure. --png DIR writes a picture of every view
 * and state it drew (software playback of the page's recording); --keep leaves its temporary folder; --shared DIR checks
 * another copy of shared/ (the app's data and the kit stay this repo's).
 *
 * What it drives: the real shared/page.js with the two real engines (shared/hud.js, one per display, as main.js makes
 * them, never started: no socket, no timer of their own) on the real SettingsView, Recorder, gauges, fonts and atlases,
 * previews and the kit's Russian catalog. cluster-render is a stand-in inside this process: every ClusterRender client
 * (the engines', and any other the page opens) gets its hello from here and its messages are read here, so a test can
 * say which HUD size the car has (G-series 800x480, F-series 480x240), whether this cluster-render takes HUD slot probes,
 * and answer a probe step by step. The clock is virtual (setTimeout, setInterval, Date.now): a test moves it.
 * The page's ctx is a stand-in for the kit's (kit/runtime/mgu.js): the GPU path (the kit runs the screen: header chrome,
 * touch targets, 49 px more below the page, text at x1.165) or the software path (a picture for the HMI, no touch).
 *
 * The checks (the simple page's spec, section 5.3):
 *   1. No text under 20 px (18 on "Developer details" and for the mirror helper's lines).
 *   2. Every character of every text is in the atlas of its family and size (no "?").
 *   3. Russian: no Latin words but the allowed names (themes, drive modes, HUD, BMW, CarPlay, units...), except on the
 *      developer details.
 *   4. Nothing cut: no text past the page's edges or wider than its button, no "…" cut.
 *   5. Targets inside the view, at least 52 px high (56 but chips), at most 30 on a view, keys unique; the main screen
 *      11 (12 with a task or the line «Обновлено до …»; 10 / 11 without page_cams.js), "More" 14 (12 tiles since
 *      0.29.0, Back, «Что нового» last since 0.34; 13 without page_news.js), the recorder 5.
 *   6. Every view but the main one has "‹ Back" as its first target, and onBack() returns to its parent; on the main
 *      screen onBack() is false.
 *   7. ‹ › write lookKey() and go round without off and the calibrations; the switches write c_on / h_on; a pick in the
 *      gallery sets on.
 *   8. English: no Cyrillic.
 *   9. The software path: the main screen only, no arrows or switches, the "Change: ..." line.
 *  10. where() translates every "where" of every layout; RU has every L() key of the sources.
 *  11. The one-time "on" migration (byMode off and "off").
 *   2 also finds atlas entries that are only an empty box (the original bake's ← ↑ → ↓ ✕ │ are), drawn or not: every
 *   value of page_text RU and of the kit's ru.json is looked at in label and bold at each size; 4 also takes the page's
 *   own count of texts it cut (page.js tx(): page.cuts / page.cutList) and numbers broken over two lines.
 * And: the HUD slot probe panel works only in P and standing, "Stop" always works, and a refused / ended /
 * display_gone sequence from cluster-render drives it (one question before the first probe, the test picture's layer,
 * a refusal for now asked again, hud_probe_end on Stop, out of P and on leaving the view; "Повторить шаг" after a step
 * that came to no answer, "Пропустить шаг", a scene in use, "К шагу N", all done only once every step has an answer;
 * 0.28.0: «Шаг не показан» and why for a step that ended with nothing shown, "shows 0x… (stock)" before the picture
 * showed kept to do (the place still held), the probe picture's big step numbers and coloured quarters;
 * hud_probe 0 and a connection not up are not "update"); calibration gives the theme keys back (Remove, and leaving it
 * with the arrows, the gallery, the switch); the mirror test runs again; "Не напоминать" takes T1 / T2
 * away; the tasks T1-T4 open their views; the page language switches on the fly; looking through every view changes no
 * setting and no readout cell; every text is drawn literal; no library call newer than Node 8 in the page's files; the
 * kit's settings list (app.json labels and options) has Russian for everything; app.json has c_on, h_on, uiLanguage,
 * only BTN_SETTINGS and lists the new files. 0.29.0, More > Recorder (page_recorder.js, on a stand-in recorder whose
 * view() is design 5.6's, deep-frozen): the tile's line in each case, every state and upload line, the pairing code,
 * "Отправить сейчас" / "Подключить заново", "Стереть всё" and "Отключить от сервера" asked first, parked only for the
 * server's address, each answer of the head unit's keyboard (a scripted ctx.spell), rec.pageOpen as the view opens,
 * leaves, hides and shows, nothing written on open or leave, never the key or a position drawn or logged, and a
 * page_recorder.js that does not load (its tile says so; the page goes on). 0.29.1: every map code waze.js gives has its
 * own word; the real waze.js fed a status whose reason is "Stream lost" says «карта телефона потеряна — переподключите
 * телефон» on the main screen, and the developer details add "· HUD map: <hud_state> <hud_why> (<hud_reason>)". 0.30.0 (settingsGone): every
 * key main.js gives the engines is in app.json; the removed ones (timeZone, config.utcOffsetMinutes) named nowhere in
 * shared/ (but car_clock.js and tz.js, which read the old zone) or a layout; the seven hidden ones hidden (the unit
 * overrides among them: an old mixed choice, km/h with °F, psi, hp, still shown so; "speed" follows «Единицы»); a saved
 * demo "on" / "auto" off once on the update ("reset"); no throw, and the kit's own settings store (kit/runtime/mgu.js
 * Settings) keeps the old zone in settings.json after a set(); «Демо» without «Демо-данные»; «Машина и единицы» with two
 * rows on the right («Единицы»: what shows now, its list naming each whole set; clock) and the clock's line in its two
 * states, «взять их» pressed; the tile without a zone. Each view is drawn in its key states too (en and ru, GPU and software
 * path, 800x480 and 480x240): on / off, by drive mode, an engine missing, cluster-render missing or connecting, the
 * screen or the HUD taken, the car off, a fault, the demo and BMW's warnings demo (playing, its step, each reason it
 * can't start, stopped by a real warning; one demo at a time through the two buttons), the tasks, every map code, the PHEV modes, every sensor
 * group, Dyno's 13 cells, a moved HUD, the mirror helper's states, the probe panel's states.
 * 0.31.0 (sigDetails): «Проверки › Подробности для разработчика» in two tabs, «Общее» and «Сигналы» (the signal probe,
 * shared/sig_probe.js, on a stand-in): the chips, the rows with their counts, last values and states, «Проверить снова»
 * only when skipped or hung, the 18 px rows in two columns, the Signals / Runs / Settings lines of «Общее» (Runs: the
 * process's run timer, shared/runs.js, as main.js hands both engines ctx.runs), the version above the bottom; I2 (0.31.0
 * integration): the kit's own settings store (kit/runtime/mgu.js Settings) over a torn settings.json and a good
 * settings.json.bak: its values from the copy, and «Общее» says "Settings: restored from settings.json.bak ...".
 * 0.33.0 (camsViews): the speed cameras' card «Камеры» between «Карта» and «Ещё» (the main screen 11 targets, 12 with a
 * task; without page_cams.js 10), every row of its line (CONTRACT-CAMS §V.6) in its colour; «Камеры» in every state of
 * «Позиция» and «Обновление», «Проверить снова» (retryPos), «Обновить базу сейчас» (checkNow; none unpaired, off on
 * 'wait' and 'busy'), the base's line, the HUD's line, the show's reasons and the show itself on the real cluster engine;
 * «Камеры: страны» on the sets of §V.6 in both HUD sizes (names and notes may go to 18 px there; the sources as the pack
 * names them, folded: page_cams.js raw()); «Подробности»: «Cams: …». The world's cameras: a real shared/cams_show.js on a
 * stand-in service (camsWorld), as main.js gives it to the engines and the page.
 * 0.34.0 (gBallViews): «Ещё › G-метр» starts with «Шар перегрузок» (the cluster's c_gBall: «в SPORT», «всегда», «никогда»;
 * a chip writes it alone) and its note in each of the eleven states, two lines at most, the view above 512 px; «Шкала» and
 * «След» as two lists side by side; no row without the cluster engine; the tile «шар в SPORT · шкала 1,2 g»; app.json
 * c_gBall after c_badgeBMW, "gBall" the cluster's own in main.js, the kit's catalog in Russian (and the cameras' still).
 * 0.34 (newsChecks, «Что нового», shared/page_news.js): the notes newest first, the newest of app.json's version, 4
 * kept (0.34, 0.33, 0.32, 0.31), 1-5 lines and 0-2 to do each in en and ru, every menu name in them a name the page
 * draws; the Russian words of the review (the layout «Авто», no «огни», no «макет»); the cameras' notes (the red's
 * default is app.json camsTol's, Maps on cluster 0.18, Bosnia and North Macedonia off, the border, «Общее»); only
 * page.js loads the file; a new data folder shows no line; an update shows «Обновлено до <v> · Что нового» first (12
 * places, the controller's order with «Камеры»), it opens the view and goes, also at the next start; a visit counts
 * once, 10 min apart, 5 at most; More's «Что нового» (last, a dot while the line is on); news.json older, this one,
 * done, newer (left as it is), torn, a list, null, another shape, a folder; the write through news.json.tmp, fsync,
 * rename, a failing one keeping the old file; versions as numbers; every version's notes whole in the view (en, ru,
 * both HUD sizes); the line gives way to the software path, a demo playing (the cameras' show too) and a fault, and
 * comes before the tasks; a page_news.js that does not load. A world that brings an earlier checks.json has read this
 * version's notes (makeWorld), unless it asks for the line (newsArmed).
 * 0.35 (btViews): «Проверки › Подробности для разработчика › Bluetooth», the helper's Bluetooth probe (mirror_probe.js
 * btState / btLines on a stand-in status and request socket): the third chip, the note in each state (read only, running,
 * no result, the helper's error, helper 0.2.0, none), the 18 px lines above the bottom, «Проверить снова» asking
 * {"op":"bt"}, the tab asking by itself for an old result or one of an earlier start, the log once per result, nothing
 * shaped like an address; and the helper's «BT: …» line on «Проверки».
 *
 * It loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js; shared/panel and shared/hud are
 * apps/cat_clusters/panel and hud), like tools/hud_fit_check.js. Data goes to a temporary folder; nothing of the repo
 * is written. Node 8 or later.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED_ARG = process.argv.indexOf('--shared');
// --shared DIR: check another copy of shared/ (a work in progress); the app's data and the kit stay the repo's
const SHARED = SHARED_ARG >= 0 ? path.resolve(process.argv[SHARED_ARG + 1]) : path.join(ROOT, 'shared');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const KIT = path.join(ROOT, 'kit', 'runtime');
const ARGS = process.argv.slice(2);
const VERBOSE = ARGS.indexOf('--verbose') >= 0;
const KEEP = ARGS.indexOf('--keep') >= 0;
const PNG_DIR = ARGS.indexOf('--png') >= 0 ? path.resolve(ARGS[ARGS.indexOf('--png') + 1] || 'page_check_png') : null;

const SCALE = 1.165;        // on the car's screen a page px is 1.165 screen px (display.js place.scale)
const EXTRA = 49;           // the GPU path's room below the page (G.pageBottom 512 + 49)

/* ---------------- a virtual clock (before anything else loads) ---------------- */

const REAL = { setTimeout: global.setTimeout, clearTimeout: global.clearTimeout, setInterval: global.setInterval, clearInterval: global.clearInterval, now: Date.now, hrtime: process.hrtime };
let CURRENT = null;          // the world being tested (its timers go with it)
const clock = (() => {
    let now = REAL.now(), seq = 0, wall = 0;          // wall: Date.now()'s offset from the steady clock (a time fix, setWall)
    const START = now;
    const q = new Map();
    class Handle {
        constructor(id) { this.id = id; }
        ref() { return this; }
        unref() { return this; }
        hasRef() { return false; }
        refresh() { const t = q.get(this.id); if (t) t.at = now + t.ms; return this; }
        [Symbol.toPrimitive]() { return this.id; }
    }
    function add(fn, ms, args, every) {
        if (typeof fn !== 'function') return new Handle(0);
        const id = ++seq, d = Math.max(1, Number(ms) || 0);
        q.set(id, { at: now + d, ms: d, fn, args, every, world: CURRENT });
        return new Handle(id);
    }
    function clear(h) { if (h !== null && h !== undefined) q.delete(typeof h === 'object' ? h.id : Number(h)); }
    global.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false);
    global.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
    global.clearTimeout = clear;
    global.clearInterval = clear;
    Date.now = () => now + wall;
    // the steady clock (car.js, alerts_demo.js): it moves with the timers, never with the wall clock
    process.hrtime = (prev) => {
        const ms = now - START + 1e6, s = Math.floor(ms / 1000), ns = Math.round((ms - s * 1000) * 1e6);
        if (!prev) return [s, ns];
        let ds = s - prev[0], dns = ns - prev[1];
        if (dns < 0) { ds--; dns += 1e9; }
        return [ds, dns];
    };
    process.hrtime.bigint = REAL.hrtime.bigint;
    return {
        now: () => now,
        /** The head unit's time set (GPS, the network): Date.now() jumps by ms, the steady clock and the timers don't. */
        setWall(ms) { wall = ms; },
        /** Move the clock ms on, running what falls due in order (the promises they start settle in between). */
        async tick(ms) {
            const end = now + (ms || 0);
            for (let guard = 0; guard < 100000; guard++) {
                let best = null, bestId = 0;
                q.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bestId))) { best = t; bestId = id; } });
                if (!best) break;
                now = Math.max(now, best.at);
                if (best.every) best.at = now + best.ms; else q.delete(bestId);
                try { best.fn.apply(null, best.args); } catch (e) { problem('timer', (e && e.stack) || String(e)); }
                await flush();
            }
            now = end;
            await flush();
        },
        dropWorld(w) { q.forEach((t, id) => { if (t.world === w) q.delete(id); }); },
    };
})();
function flush() { return new Promise((res) => setImmediate(() => setImmediate(res))); }

/* ---------------- the car's module layout, and a temporary data folder ---------------- */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'page_check-'));
['claims', 'screen', 'share', 'data'].forEach((d) => fs.mkdirSync(path.join(TMP, d)));
fs.writeFileSync(path.join(TMP, 'render.sock'), '');      // "there": the status says connecting, not "not installed"
Object.assign(process.env, {
    HUD_CLUSTER_SOCKET: path.join(TMP, 'render.sock'), MGU_RENDERD_SOCKET: path.join(TMP, 'no-renderd.sock'),
    WAZE_STATUS: path.join(TMP, 'waze.json'), WAZE_CTL: path.join(TMP, 'waze.sock'),
    WOC_PATCH: path.join(TMP, 'patch.sock'), WOC_PENDING: path.join(TMP, 'activation-pending'), WOC_BOOT_ID: path.join(TMP, 'boot_id'),
    MIRROR_STATUS: path.join(TMP, 'mirror.json'), MIRROR_CTL: path.join(TMP, 'mirror.sock'),
    MGU_HUD_CLAIMS: path.join(TMP, 'claims'), SCREEN_DIR: path.join(TMP, 'screen'), REDLINE_SHARE_DIR: path.join(TMP, 'share'),
    MGU_RENDERER: 'software',
});
process.on('exit', () => { if (!KEEP) try { rmTree(TMP); } catch (e) { /* gone */ } });
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}

const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) {
        return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    }
    return realResolve.call(this, req, parent, isMain, opts);
};
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);

/* ---------------- output ---------------- */

let failed = 0, passed = 0, skipped = 0;
function line(kind, what, why) { console.log(kind + ' ' + what + (why ? ': ' + why : '')); }
function ok(cond, what, why) {
    if (cond) { passed++; line('ok  ', what, VERBOSE ? why : ''); } else { failed++; line('FAIL', what, why); }
    return !!cond;
}
function fail(what, why) { return ok(false, what, why); }
function skip(what, why) { skipped++; line('skip', what, why); }
function info(what, why) { line('info', what, why); }
// the same finding on many views and states: one line with the count (issue(), report())
const issues = new Map();
function issue(check, where, msg) {
    const k = check + '\u0000' + msg;
    const it = issues.get(k);
    if (it) { it.n++; if (it.where.length < 3 && it.where.indexOf(where) < 0) it.where.push(where); } else issues.set(k, { check, msg, where: [where], n: 1 });
}
function issuesOf(check) { return Array.from(issues.values()).filter((x) => x.check === check); }
function report(check, title, counted) {
    const list = issuesOf(check);
    if (!list.length) { ok(true, title, counted); return; }
    list.slice(0, VERBOSE ? 1000 : 25).forEach((x) => fail(title, x.msg + '  [' + x.where.join('; ') + (x.n > x.where.length ? '; ' + (x.n - x.where.length) + ' more' : '') + ']'));
    if (!VERBOSE && list.length > 25) info(title, (list.length - 25) + ' more findings (--verbose)');
}
// errors the engines or the page log, and exceptions from their timers
const problems = [];
function problem(who, text) { if (problems.length < 200) problems.push(who + ': ' + String(text).split('\n').slice(0, 4).join(' | ')); }

/* ---------------- what the car runs ---------------- */

const i18n = require(path.join(KIT, 'i18n.js'));
const fonts = require(path.join(KIT, 'fonts.js'));
const rec = require(path.join(KIT, 'record.js'));
const G = require(path.join(KIT, 'gauges.js'));
const themes = require(path.join(KIT, 'themes.js'));
const hmiLanguage = require(path.join(KIT, 'hmi-language.js'));
const sheetMod = require(path.join(KIT, 'sheet.js'));
const crc = require(path.join(SHARED, 'cluster_render_client.js'));
const ClusterRender = crc.ClusterRender || crc;
// texts G.frame draws (the kit's own bar on the software path) are the kit's, not the page's
const frame0 = G.frame;
G.frame = function (cv) {
    cv.frameDepth = (cv.frameDepth || 0) + 1;
    try { return frame0.apply(this, arguments); } finally { cv.frameDepth--; }
};

/** A file of shared/ when it is there, else null (the page's own modules come and go while they are written). */
function optional(name) {
    const f = path.join(SHARED, name);
    if (!fs.existsSync(f)) return null;
    try { return require(f); } catch (e) { fail('load shared/' + name, (e && e.stack || String(e)).split('\n').slice(0, 3).join(' | ')); return null; }
}

/** The constants of apps/cat_clusters/main.js (ENGINES, ORDER, SHARED, CFG), read from its source. */
function fromMain(name) {
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const at = src.indexOf('const ' + name + ' =');
    if (at < 0) return undefined;
    let j = src.indexOf('=', at) + 1;
    while (/\s/.test(src[j])) j++;
    const open = src[j], close = open === '{' ? '}' : open === '[' ? ']' : null;
    if (!close) return undefined;
    let depth = 0, k = j, str = null;
    for (; k < src.length; k++) {
        const ch = src[k];
        if (str) { if (ch === '\\') k++; else if (ch === str) str = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
        if (ch === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
        if (ch === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
        if (ch === open) depth++;
        else if (ch === close && --depth === 0) break;
    }
    try { return vm.runInNewContext('(' + src.slice(j, k + 1) + ')'); } catch (e) { return undefined; }
}
const ENGINES = fromMain('ENGINES');
const ORDER = fromMain('ORDER') || ['cluster', 'hud'];
const SHARED_KEYS = fromMain('SHARED');
const CFG = fromMain('CFG') || {};
const APP_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));

/* ---------------- the stand-in cluster-render ---------------- */

/** One JSON message of a client's write (u32 length, type, body), or null for a binary one. */
function decode(m) {
    try {
        if (!Buffer.isBuffer(m) || m.length < 5 || m[4] !== 0x4A) return null;
        return JSON.parse(m.slice(5, 4 + m.readUInt32LE(0)).toString('utf8'));
    } catch (e) { return null; }
}
const fakeSock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
ClusterRender.prototype._open = function () {
    if (this.closed || this.sock) return;
    const w = CURRENT;
    this.sock = fakeSock;
    this.connected = true;
    if (w) w.clients.push(this);
    setImmediate(() => { if (!this.closed && this.sock === fakeSock && w && w === CURRENT && !w.noRender) this._event(w.hello(this)); });
};
const close0 = ClusterRender.prototype.close;
ClusterRender.prototype.close = function () {
    if (this.sock === fakeSock) this.sock = null;
    return close0.apply(this, arguments);
};
ClusterRender.prototype._write = function (m) {
    const w = CURRENT, msg = decode(m);
    if (!w || !msg) return;
    w.sent.push({ c: this, m: msg, t: clock.now() });
    if (msg.op === 'hud_probe' || msg.op === 'hud_probe_end') w.probeOps.push({ c: this, m: msg, t: clock.now() });
    if (msg.op === 'status') setImmediate(() => { if (CURRENT === w) this._event({ ev: 'status', text: w.statusText || '' }); });
};
/** A cluster-render event to client c, as its socket would bring it (the client's own _event). */
function toClient(c, ev) { c._event(Object.assign({}, ev)); }

/* ---------------- the stand-in kit: settings store, signals, ctx ---------------- */

/** As the kit's Settings (kit/runtime/mgu.js), without its file. */
class Store {
    constructor(schema, values) {
        this.schema = schema;
        this.byKey = new Map();
        schema.forEach((s) => { if (!this.byKey.has(s.key)) this.byKey.set(s.key, s); });
        this.values = {};
        schema.forEach((s) => { this.values[s.key] = s.default; });
        Object.assign(this.values, values || {});
        this.listeners = [];
        this.writes = [];
    }
    get(k) { return this.values[k]; }
    set(k, v) {
        this.values[k] = v;
        this.writes.push([k, v]);
        this.listeners.forEach((fn) => { try { fn(k, v); } catch (e) { problem('settings listener', e && e.stack || e); } });
    }
    onChange(fn) { this.listeners.push(fn); }
    item(k) { return this.byKey.get(k); }
    display(k) {
        const s = this.item(k), v = this.values[k];
        if (!s) return String(v);
        if (s.type === 'choice') { const o = (s.options || []).find((x) => x[0] === v); return o ? o[1] : String(v); }
        if (s.type === 'number') return s.labels && s.labels[String(v)] !== undefined ? s.labels[String(v)] : String(v) + (s.unit ? ' ' + s.unit : '');
        if (s.type === 'bool') return v ? 'On' : 'Off';
        return String(v);
    }
    cycle(k) {
        const s = this.item(k);
        if (!s) return;
        if (s.type === 'bool') { this.set(k, !this.values[k]); return; }
        const list = s.type === 'choice' ? s.options.map((o) => o[0]) : (s.steps || []);
        if (list.length) this.set(k, list[(list.indexOf(this.values[k]) + 1) % list.length]);
    }
}

function fakeSignals() {
    const watches = [];
    const no = () => Promise.reject(new Error('no head unit here'));
    return {
        watches,
        watch(iface, inst, handlers) { watches.push({ iface, inst, handlers }); return Promise.resolve({ shutdown() {} }); },
        /** a value of field to every watch of it */
        feed(field, v) { watches.forEach((x) => { const fn = x.handlers && x.handlers[field]; if (typeof fn === 'function') try { fn(v); } catch (e) { problem('signal ' + field, e && e.stack || e); } }); },
        call: no, proxy: no, set: no, on: () => Promise.resolve(), onAvailable: () => Promise.resolve(), loadConfig: () => null, hasNative: () => false, forget() {},
    };
}

function logger(w, who) {
    const out = {};
    ['error', 'warn', 'info', 'debug'].forEach((lvl) => {
        out[lvl] = function () {
            const text = Array.prototype.map.call(arguments, (x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ');
            if (lvl === 'error') problem(who + (w ? ' [' + w.name + ']' : ''), text);
            if (w) w.logLines.push(lvl[0].toUpperCase() + ' ' + who + ' ' + text);
        };
    });
    return out;
}

/** The surface the page draws on: the kit's Recorder, keeping every text it is asked to draw. */
class CheckRec extends rec.Recorder {
    constructor(w, h, scale) { super(w, h, { textScale: scale }); this.texts = []; this.frameDepth = 0; this.firstTarget = -1; }
    target() { if (this.firstTarget < 0) this.firstTarget = this.texts.length; return super.target.apply(this, arguments); }
    /** a fill over (nearly) the whole page after some text: a list or a question dims the view under it */
    fillRect(x, y, w, h, c) { if (w >= this.w * 0.9 && h >= 300 && this.texts.length) this.dimAt = this.texts.length; return super.fillRect(x, y, w, h, c); }
    text(str, x, y, size, c, opts) {
        const o = opts || {};
        const s = o.literal ? String(str) : i18n.t(str);
        const width = super.text(str, x, y, size, c, opts);
        this.texts.push({ s, x, y, size, font: o.font || 'label', align: o.align || 'left', w: width, color: c, literal: !!o.literal,
            frame: this.frameDepth > 0, scale: this.textScale, spacing: o.spacing || 0 });
        return width;
    }
}

let worldSeq = 0;
/**
 * A world: fresh data, a settings store, the two engines (as main.js makes them), the page on a stand-in ctx.
 * o: { name, lang 'en'|'ru', hud '800x480'|'480x240', probe 1|0|undefined (the hello says nothing), noCluster, noHud,
 *      path 'gpu'|'soft', values {store key: value}, files {data-relative path: content}, dir (reuse a data folder),
 *      noRender (cluster-render never answers), uiLanguage (follow the setting as the kit does), lever (the car's own
 *      selector, 'P' by default as a parked car says it: alerts_demo.js starts only in P; null: never said),
 *      pageEngines (the ids the page is given, e.g. ['hud']: an app without a cluster engine),
 *      recorder (null: none, as when it failed to start; else a stand-in, fakeRecorder), rec (fn(view): that stand-in's
 *      view set up, design 5.6), clock (the car's clock, shared/car_clock.js, as main.js hands it to the engines and the
 *      page: { car: minutes the cluster shows, or null for nothing yet }; by default the cluster shows UTC+3, as the old
 *      default zone did; null: no clock at all, as when it failed to start) }
 */
async function makeWorld(o) {
    o = o || {};
    if (CURRENT) dispose(CURRENT);
    const w = {
        name: o.name || ('world ' + (++worldSeq)), lang: o.lang || 'en', hudSize: o.hud || '800x480', probe: o.probe, path: o.path || 'gpu',
        noRender: !!o.noRender, clients: [], sent: [], probeOps: [], logLines: [], kicks: 0, layoutFns: [], visFns: [], clicks: {},
        hidden: [], sheets: [], openSettings: 0, uiText: [], backFn: null, loopFn: null, last: null, statusText: '',
        spells: [], spellAnswer: null,
    };
    CURRENT = w;
    w.dir = o.dir || fs.mkdtempSync(path.join(TMP, 'data', 'w'));
    Object.keys(o.files || {}).forEach((rel) => {
        const f = path.join(w.dir, rel);
        try { fs.mkdirSync(path.dirname(f)); } catch (e) { /* there */ }
        fs.writeFileSync(f, typeof o.files[rel] === 'string' ? o.files[rel] : JSON.stringify(o.files[rel]));
    });
    // 0.34: a world that brings an earlier page's checks.json has read this version's notes («Что нового»), unless it
    // brings its own news.json or asks for the line (newsArmed)
    const NW = newsMod();
    if (NW && o.files && o.files['panel/checks.json'] && !o.files['panel/news.json'] && !o.newsArmed) {
        fs.writeFileSync(path.join(w.dir, 'panel', 'news.json'), JSON.stringify({ v: 1, seen: NW.NEWS[0].v, shown: 0, done: true }));
    }
    w.hello = (c) => {
        const ev = { ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:' + w.hudSize, repeat: 1, always_packed: 1, host_edge: 1,
            preload: 1, others_fps: 1, render_state: 1, samplers: 1, host_layers: 1, host_hide: 1, fresh_ms: 1, canvas: 1, curves: 1, nodes: 1, draw: 1,
            instances: 1, cube: 1, values: 1, text: 1, over_order: 1, cutout: 1 };
        if (w.probe !== undefined) { ev.hud_probe = w.probe; ev.hud_probe_range = w.probe ? (w.hudSize === '480x240' ? '0x350-0x37f' : '0x300-0x33f') : ''; }
        return ev;
    };
    // o.store: a store of the world's own (I2: the kit's Settings over a data folder), else the stand-in
    w.store = o.store || new Store(APP_JSON.settings, o.values);
    w.signals = fakeSignals();
    w.clock = o.clock === null ? null : carClock(w.store, w.dir, o.clock && 'car' in o.clock ? o.clock.car : 180);
    w.spec = Object.assign({}, APP_JSON);
    const HudApp = require(path.join(SHARED, 'hud.js'));
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    try { fs.mkdirSync(path.join(w.dir)); } catch (e) { /* there */ }
    w.engines = ORDER.map((id) => {
        const e = ENGINES[id];
        const settings = new SettingsView(w.store, { prefix: e.prefix, own: e.own, shared: SHARED_KEYS });
        let hud = null;
        if (!o['no' + id.charAt(0).toUpperCase() + id.slice(1)]) {
            const all = APP_JSON.config || {}, config = {};
            Object.keys(all).forEach((k) => { if (!ENGINES[k]) config[k] = all[k]; });
            Object.assign(config, all[id]);
            const dataDir = path.join(w.dir, e.dir);
            try { fs.mkdirSync(dataDir); } catch (x) { /* there */ }
            hud = new HudApp({ log: logger(w, e.tag || id), settings, signals: w.signals, spec: Object.assign({}, APP_JSON, { id: e.hello, config }), dataDir, clock: w.clock });
        }
        return { id, name: e.name, hud, settings, cfg: Object.assign({ title: APP_JSON.title }, CFG[id] || {}) };
    });
    // as main.js: a real BMW warning stops the drive demo on both displays (the cluster's engine sees it)
    const clE = w.engines.find((e) => e.id === 'cluster'), hudE = w.engines.find((e) => e.id === 'hud');
    if (clE && clE.hud && hudE && hudE.hud) clE.hud.demoPeers = [hudE.hud];
    // the car's own lever, as its gearbox says it (kit car.js live.stage), without making the car "present" (that would
    // end the demo data): a parked car in P unless the world says otherwise
    const lever = o.lever === undefined ? 'P' : o.lever;
    w.engines.forEach((e) => { if (e.hud && e.hud.demo && e.hud.demo.real && lever) e.hud.demo.real.live.stage = lever; });
    // as hud.start() would, without its timers: connection 0 of each engine, hello and ready from the stand-in; the
    // connections a layout asks for later ("conn" 1-3) connect as they are made, as on a started engine (hud.js _clientAt)
    w.engines.forEach((e) => {
        if (!e.hud) return;
        const at = e.hud._clientAt.bind(e.hud);
        e.hud._clientAt = (i) => {
            const n = e.hud.clients.length, c = at(i);
            e.hud.clients.slice(Math.max(1, n)).forEach((x) => { if (!x.sock && !w.noRender) { x.closed = false; x._open(); } });
            return c;
        };
        e.hud.client.closed = false; e.hud.client._open();
    });
    await flush();
    w.ctx = fakeCtx(w, o);
    i18n.forceLanguage(w.lang);
    if (o.uiLanguage) hmiLanguage.followUiLanguage(w.store, w.ctx.ui, logger(w, 'kit'));
    const Page = pageClass();
    try {
        w.rec = o.recorder === null ? null : o.recorder || fakeRecorder(o.rec);
        // 0.32: Maps on cluster's link (shared/woc_ctl.js) as main.js makes it; its sockets and files are not there (the
        // views say "no link") unless a test puts its state in (mapState); o.woc null: none (page_map.js says so)
        w.woc = o.woc === null ? null : makeWoc(w);
        // 0.33.0: the speed cameras' display (a real shared/cams_show.js on a stand-in service, camsWorld), as main.js
        // gives it to both engines and the page; o.cams null: none (the card says «не запустились»), a function: set up
        w.cams = o.cams === null ? null : camsWorld(w, o.cams);
        w.engines.forEach((e) => { if (e.hud) e.hud.cams = w.cams ? w.cams.show : null; });
        w.page = new Page(w.ctx, o.pageEngines ? w.engines.filter((e) => o.pageEngines.indexOf(e.id) >= 0) : w.engines, { recorder: w.rec, clock: w.clock, woc: w.woc, cams: w.cams ? w.cams.show : null });
        await Promise.resolve(w.page.start());
    } catch (e) { problem('page start [' + w.name + ']', e && e.stack || e); w.page = null; }
    await flush();
    return w;
}
/**
 * The car's clock (shared/car_clock.js) on a stand-in hub, over the world's store (the raw kit store main.js gives it:
 * an old "timeZone" there is the zone set by hand) and data folder; car: the minutes east of UTC the cluster shows now
 * (fed once, a few seconds behind, as on the F40), null: nothing yet. clock.show(minutes) feeds it again.
 */
function carClock(store, dir, car) {
    const CarClock = require(path.join(SHARED, 'car_clock.js'));
    const h = {};
    const hub = { watch: (iface, inst, handlers) => { if (iface === 'de.bmw.infotainment.KombiIF') Object.assign(h, handlers); return Promise.resolve({ iface, available: true }); } };
    const c = new CarClock({ hub, settings: store, dataDir: dir, log: logger(null, 'clock') });
    c.show = (m) => {
        const d = new Date(Date.now() - 4000 + m * 60000);
        h.statusShowTimeDate({ displayHour: d.getUTCHours(), displayMinute: d.getUTCMinutes(), displaySecond: d.getUTCSeconds(), displayDateDay: d.getUTCDate(),
            displayDateWeekDay: 'MITTWOCH', displayDateMonth: d.getUTCMonth() + 1, displayDateYear: d.getUTCFullYear(), statusDisplayClockTimeDate: 1 });
    };
    if (typeof car === 'number') c.show(car);
    return c;
}
/** Maps on cluster's link for a world, as main.js makes it (the cluster's waze.js, the hub, the real car's lever). */
function makeWoc(w) {
    let WocCtl;
    try { WocCtl = require(path.join(SHARED, 'woc_ctl.js')); } catch (e) { problem('woc_ctl.js', e && e.stack || e); return null; }
    const eng = () => { const e = w.engines.find((x) => x.id === 'cluster' && x.hud) || w.engines.find((x) => x.hud); return e ? e.hud : null; };
    const real = () => { const h = eng(); return h && h.demo && h.demo.real ? h.demo.real.live : null; };
    return new WocCtl({ log: logger(w, 'map'), hub: w.signals, waze: () => { const h = eng(); return h && h.waze ? h.waze : null; },
        motion: { demo: () => { const h = eng(); const d = h && h.car && h.car.data ? h.car.data() : null; return !!(d && d.demo); },
            stage: () => { const r = real(); return r ? r.stage : undefined; }, gear: () => { const r = real(); return r ? r.gear : undefined; } } });
}
function dispose(w) {
    if (w.woc) { try { w.woc.close(); } catch (e) { /* gone */ } }
    clock.dropWorld(w);
    w.clients.forEach((c) => { try { c.closed = true; c.sock = null; c.ready = false; } catch (e) { /* gone */ } });
    if (CURRENT === w) CURRENT = null;
}
function pageClass() {
    const m = require(path.join(SHARED, 'page.js'));
    return typeof m === 'function' ? m : m.Page;
}

function fakeCtx(w, o) {
    const missing = new Set();
    w.missing = missing;
    const ui = {
        image: (name, cv) => { w.last = cv; return Promise.resolve(); },
        text: (n, t) => { w.uiText.push([n, t]); return Promise.resolve(); },
        visible: (n, on) => { w.uiText.push([n, on ? 'visible' : 'hidden']); return Promise.resolve(); },
        cells: () => Promise.resolve(),
        onClick: (n, fn) => { w.clicks[n] = fn; },
        onAction: (n, fn) => { w.clicks[n] = fn; },
        onVisible: (fn) => w.visFns.push(fn),
        isVisible: () => true,
        comp: () => null,
        refreshLanguage: () => { w.layoutFns.forEach((fn) => fn()); return Promise.resolve(); },
        trackText() {},
    };
    const gpu = () => w.path === 'gpu';
    const display = {
        own: gpu, active: gpu, layout: () => (gpu() ? 'full' : 'standard'),
        get place() { return gpu() ? { full: true, scale: SCALE, extra: EXTRA } : null; },
        get gpu() { return gpu() ? { ready: true, native: true, touch: true } : null; },
        sheet: null,
    };
    const ctx = {
        app: {}, ui, settings: w.store, log: logger(w, 'page'), spec: w.spec, dataDir: w.dir, signals: w.signals, display, background: null,
        theme: () => themes.theme('m_tricolour'),
        controller: { grab() {}, onInput() {} },
        canvas: (cw, ch) => {
            const r = new CheckRec(cw, ch, gpu() ? SCALE : 1);
            r.chrome = gpu() ? { tabs: null } : null;
            r.place = gpu() ? display.place : null;
            r.own = gpu();
            r.extra = gpu() ? EXTRA : 0;
            return r;
        },
        loop: (name, fps, fn) => { w.loopFn = fn; return { kick: () => { w.kicks++; }, stop() {} }; },
        onLayout: (fn) => w.layoutFns.push(fn),
        onTab: (fn) => { w.tabFn = fn; },
        onTap: (fn) => { w.tapFn = fn; },
        onScroll: (fn) => { w.scrollFn = fn; },
        onBack: (fn) => { w.backFn = fn; },
        openSettings: () => { w.openSettings++; },
        hideButton: (id) => { w.hidden.push(id); },
        sheet: (sh) => { w.sheets.push(sh); return gpu(); },
        // the head unit's keyboard (kit/runtime/mgu.js ctx.spell): w.spellAnswer is its text, null (left without OK), or
        // an Error (it did not open)
        spell: (title) => {
            w.spells.push(title);
            const a = w.spellAnswer;
            return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
        },
    };
    // what the page asks of the kit that this stand-in has not got (reported: the kit may not have it either)
    const watch = (obj, label) => new Proxy(obj, { get(t, k) {
        if (typeof k === 'string' && !(k in t) && k !== 'then' && k !== 'toJSON' && k !== 'inspect') missing.add(label + '.' + k);
        return t[k];
    } });
    ctx.ui = watch(ui, 'ctx.ui');
    ctx.display = watch(display, 'ctx.display');
    return watch(ctx, 'ctx');
}

/* ---------------- a stand-in trip recorder (shared/recorder.js, design 5.6) ---------------- */

// canaries: the car's key and a position must never be drawn or logged by the page, even when a view carries them
const REC_KEY = 'cK9vQ2xW7mZ4pL8sR3tY6uB1nD5fG0hJ2aE7iO9wX4k';
const REC_LAT = 55.7539123, REC_LON = 37.6208456;
const REC_HOST = 'rec.example.ru';
const MIB = 1048576;
function deepFreeze(o) { Object.keys(o).forEach((k) => { if (o[k] && typeof o[k] === 'object') deepFreeze(o[k]); }); return Object.freeze(o); }
/**
 * The recorder as the page sees it: view() (a fresh deep-frozen copy each time: the page must never change it), the
 * calls it gets (r.calls, without view), onChange. set(v): the view set up for a test. Its setHost is a small stand-in
 * for the uploader's (design 6.6: latin, https, format), a found address then pairs.
 */
function fakeRecorder(set) {
    const r = {
        calls: [], views: 0, listeners: [], carId: 'car-3f9a2c', key: REC_KEY,
        v: {
            started: true, on: false, autoStart: true, rec: 'off', why: null, full: false, trip: null, gps: 'ok',
            store: { bytes: 4404019, cap: 32 * MIB, trips: 3, segs: 9, unsentSegs: 2, unsentBytes: 61440, lostSegs: 0, lastSentAt: Date.now() - 26 * 3600000 },
            up: { state: 'sending', host: REC_HOST, code: null, sent: 1, total: 3, http: 201, lastAt: Date.now() - 26 * 3600000, nextMs: null, paired: true },
            // what a careless view might carry: never drawn
            pos: { lat: REC_LAT, lon: REC_LON }, key: REC_KEY,
        },
        view() { r.views++; return deepFreeze(JSON.parse(JSON.stringify(r.v))); },
        setHost(text) {
            r.calls.push(['setHost', text]);
            const t = String(text).trim();
            if (/[^\x20-\x7e]/.test(t)) return Promise.resolve({ ok: false, why: 'latin' });
            let h = t.toLowerCase();
            if (/^http:\/\//.test(h)) return Promise.resolve({ ok: false, why: 'https' });
            h = h.replace(/^https:\/\//, '').replace(/\/$/, '');
            if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) return Promise.resolve({ ok: false, why: 'format' });
            Object.assign(r.v.up, { host: h, state: 'pairing', code: null, paired: false });
            return Promise.resolve({ ok: true });
        },
        forget() { r.calls.push(['forget']); Object.assign(r.v.up, { host: null, state: 'noserver', code: null, paired: false }); },
        sendNow() { r.calls.push(['sendNow']); },
        reconnect() { r.calls.push(['reconnect']); Object.assign(r.v.up, { state: 'pairing', code: null, paired: false }); return Promise.resolve(); },
        wipe() { r.calls.push(['wipe']); Object.assign(r.v.store, { bytes: 0, trips: 0, segs: 0, unsentSegs: 0, unsentBytes: 0, lostSegs: 0 }); return Promise.resolve({ ok: true, error: null }); },
        pageOpen(on) { r.calls.push(['pageOpen', on]); },
        onChange(fn) { r.listeners.push(fn); return () => { r.listeners = r.listeners.filter((x) => x !== fn); }; },
    };
    if (set) set(r.v, r);
    return r;
}
/** The calls a recorder got, as text ("pageOpen true, sendNow"). */
function recCalls(w, from) { return w.rec ? w.rec.calls.slice(from || 0).map((c) => c.join(' ')).join(', ') : '(no recorder)'; }

/* ---------------- 0.33.0: the speed cameras' service, a stand-in (shared/cams.js view() as CONTRACT-CAMS §3.1) ---------------- */

// rows per country of a pack like the server's europe one (the few under 100 as OSM has them, 18.12; none: no data)
const CAMS_FEW = { ME: 13, AL: 24, BG: 81, IE: 27, MT: 21, AD: 11, DK: 25, IS: 19, EE: 88, MD: 82 };
const CAMS_NONE = { XK: 1, VA: 1, SM: 1, MC: 1 };
// the nine sources' attribution as the server joins them (with © and letters the page's atlases lack: folded)
const CAMS_ATTR = '© OpenStreetMap contributors, ODbL; Ministère de l\'Intérieur, data.gouv.fr (Licence Ouverte 2.0); Statens vegvesen, NVDB (NLOD); ' +
    'Väylävirasto (CC BY 4.0); Trafikverket (CC0); Rijkswaterstaat (CC0); Bruxelles Mobilité (CC BY 4.0); Provincia autonoma di Bolzano (CC0); ' +
    'Ministério da Administração Interna (CC BY 4.0)';
/**
 * The cameras for a world: { show (a real cams_show.js), svc (the stand-in service: view() a fresh deep-frozen copy of
 * svc.v, its calls), v }. set(v, svc, w): the view set up for a test. The countries: all 56 in their default modes, a
 * pack's rows (CAMS_FEW, CAMS_NONE, else 500; off: 0).
 */
function camsWorld(w, set) {
    const CC = require(path.join(SHARED, 'cams_countries.js'));
    const CamsShow = require(path.join(SHARED, 'cams_show.js'));
    const now = Date.now();
    const svc = {
        calls: [], views: 0, listeners: [], checkAnswer: 'ok',
        st: { v: 1, seq: 1, on: false, cam: null, sec: null, speed: null },
        v: {
            on: true, started: true, broken: false,
            pos: { state: 'ok', src: 'nav', hz: { nav: 3.1, gnss: 1 }, q: 'map', ageS: 0, hdg: 'nav', retried: false, joined: false, still: false },
            data: { src: 'server', set: 'europe', serial: 57, built: new Date(now - 26 * 3600000).toISOString(), got: now - 3600000, checked: now - 3600000, ageDays: 0,
                rows: 43159, countries: 38, attr: CAMS_ATTR, lic: [], note: null, loadMB: 3.9 },
            dl: { state: 'ok', why: null, up: 'idle', checked: now - 3600000, nextMs: 82800000, canCheck: true },
            countries: CC.ROWS.map((r) => ({ cc: r[0], mode: r[1], dflt: r[1], mobile: r[2], legal: r[3],
                rows: r[1] === 'off' ? 0 : CAMS_NONE[r[0]] ? 0 : CAMS_FEW[r[0]] !== undefined ? CAMS_FEW[r[0]] : 500 })),
            counts: { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0 },
            // what a careless view might carry: never drawn
            pos_: { lat: REC_LAT, lon: REC_LON }, key: REC_KEY,
        },
        status() { return Object.assign({}, svc.st); },
        view() { svc.views++; return deepFreeze(JSON.parse(JSON.stringify(svc.v))); },
        checkNow() { svc.calls.push('checkNow'); return svc.checkAnswer; },
        retryPos() { svc.calls.push('retryPos'); Object.assign(svc.v.pos, { state: 'waiting', retried: true }); return true; },
        onView(fn) { svc.listeners.push(fn); return () => {}; },
        onStatus() { return () => {}; },
    };
    const eng = (id) => { const e = w.engines.find((x) => x.id === id); return e ? e.hud : null; };
    const show = new CamsShow({ cams: svc, settings: w.store, log: logger(w, '[cams]'), extras: null, hooks: {
        stage: () => { const h = eng('cluster') || eng('hud'); return h && h.demo && h.demo.real ? h.demo.real.live.stage : undefined; },
        demo: () => false,
        waze: () => { const h = eng('cluster'); return h && h.waze ? h.waze : null; },
        hud: () => { const h = eng('hud'); return h && typeof h.camsCanShow === 'function' ? h.camsCanShow() : null; },
    } });
    const out = { show, svc, v: svc.v };
    if (typeof set === 'function') set(svc.v, svc, out);
    return out;
}

/* ---------------- drawing a frame, reading it ---------------- */

/** Draw one frame (the page's loop function, as the kit calls it) and read it: texts, targets, images. */
async function frame(w) {
    w.last = null;
    if (!w.loopFn) throw new Error('the page made no loop (ctx.loop)');
    let done = false, err = null;
    Promise.resolve().then(() => w.loopFn()).then(() => { done = true; }, (e) => { done = true; err = e; });
    for (let i = 0; i < 40 && !done; i++) { await flush(); if (!done) await clock.tick(5); }
    if (err) throw err;
    const cv = w.last;
    if (!cv) throw new Error('the page drew nothing (ctx.ui.image)');
    const s = snapshot(w, cv);
    // the page's own count of texts it had to cut to fit (page.js tx(): this.cuts, this.cutList)
    if (w.page && typeof w.page.cuts === 'number') { s.cuts = w.page.cuts; s.cutList = (w.page.cutList || []).slice(); }
    return s;
}
function snapshot(w, cv) {
    const targets = (cv.targets || []).slice();
    const texts = cv.texts.slice();
    const s = { w, cv, texts, targets, images: Array.from(cv.images || []), tabs: cv.chrome && cv.chrome.tabs, bottom: G.pageBottom(cv), width: cv.w,
        words: cv.words().slice(), path: w.path, lang: w.lang };
    // the texts in each target: a text belongs to the smallest target its middle is in
    s.inTarget = targets.map(() => []);
    // a list or a question over the view: the view's texts under it belong to none of its targets
    const overlay = targets.some((g) => /^(pick|confirm):close$/.test(g.key));
    texts.forEach((t, idx) => {
        const split = cv.dimAt !== undefined ? cv.dimAt : cv.firstTarget;
        t.under = overlay && split >= 0 && idx < split;
        if (t.frame || t.under) { t.target = -1; return; }
        const b = box(t), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        let best = -1;
        targets.forEach((g, i) => {
            if (cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h && (best < 0 || g.w * g.h < targets[best].w * targets[best].h)) best = i;
        });
        t.target = best;
        if (best >= 0) s.inTarget[best].push(t);
    });
    s.label = (i) => s.inTarget[i].map((t) => t.s).join(' ');
    s.keys = targets.map((t) => t.key);
    s.sig = s.keys.join('|');
    s.all = texts.filter((t) => !t.frame).map((t) => t.s);
    s.joined = s.all.join(' ');
    s.has = (re) => s.all.some((x) => (typeof re === 'string' ? x.indexOf(re) >= 0 : re.test(x))) || (typeof re === 'string' ? s.joined.indexOf(re) >= 0 : re.test(s.joined));
    return s;
}
/** Where text t lies (its baseline at y): x, y (top), w, h. */
function box(t) {
    const x = t.align === 'center' ? t.x - t.w / 2 : t.align === 'right' ? t.x - t.w : t.x;
    return { x, y: t.y - t.size * 0.78, w: t.w, h: t.size };
}
/** The target whose texts match re (the smallest when several do), else the one whose key does; -1 if none. */
function find(s, re, opt) {
    const test = (x) => (typeof re === 'string' ? x.indexOf(re) >= 0 : re.test(x));
    let best = -1;
    s.targets.forEach((g, i) => {
        if (opt && opt.not && opt.not.indexOf(i) >= 0) return;
        if (test(s.label(i)) && (best < 0 || g.w * g.h < s.targets[best].w * s.targets[best].h)) best = i;
    });
    if (best < 0 && (!opt || opt.keys !== false)) s.targets.forEach((g, i) => { if (best < 0 && typeof re !== 'string' && re.test(String(g.key))) best = i; });
    return best;
}
/** Press target i (a tap, or the controller's press: its run()), then draw the next frame. */
async function pressAt(w, s, i) {
    const g = s.targets[i];
    if (!g) throw new Error('no target ' + i);
    await Promise.resolve(g.run());
    await flush();
    return frame(w);
}
async function pressKey(w, s, key) {
    const i = s.keys.indexOf(key);
    if (i < 0) throw new Error('no target with key ' + key + ' (has ' + s.keys.join(', ') + ')');
    return pressAt(w, s, i);
}
async function press(w, s, re, what) {
    const i = find(s, re);
    if (i < 0) throw new Error('no target for ' + (what || re) + ' (targets: ' + s.targets.map((g, j) => g.key + ' "' + s.label(j) + '"').join(', ') + ')');
    return pressAt(w, s, i);
}
/** The controller pushed left with nothing left of it (ctx.onBack), then the next frame. */
async function back(w) {
    let r;
    if (!w.backFn) r = undefined; else r = w.backFn();
    await flush();
    return { closed: r, s: await frame(w) };
}

/* ---------------- the checks every frame gets (1-5, 8) ---------------- */

const PNGS = [];
/** Every view and state drawn is checked: meta { view, state, dev } */
function checkFrame(s, meta) {
    const where = s.lang + ' ' + meta.view + ' [' + s.path + ' ' + s.w.hudSize + (meta.state ? ' ' + meta.state : '') + ']';
    seenViews.add(s.lang + ' ' + meta.view);
    let devLines = [];
    try { devLines = require(path.join(SHARED, 'mirror_probe.js')).lines(); } catch (e) { devLines = []; }
    // the mirror helper's lines (Latin, 18 px for the photo), also when cut or wrapped
    // 0.32: the reasons «Карта» shows as they came from Maps on cluster (English, under our words: page_map.js raw())
    const mapRaw = (s.w && s.w.page && s.w.page._mapRaw) || [];
    // 0.33.0: the sources of the cameras' base as the pack names them (Latin, folded to the page's letters: page_cams.js raw())
    const camsRaw = meta.view === 'camsCountries' ? (s.w && s.w.page && s.w.page._camsRaw) || [] : [];
    const isDev = (t) => meta.dev || devLines.some((d) => d === t.s || (t.s.length > 12 && d.indexOf(t.s.replace(/(…|\.\.\.)$/, '')) >= 0)) ||
        mapRaw.indexOf(t.s) >= 0 || camsRaw.indexOf(t.s) >= 0;
    s.texts.forEach((t) => {
        if (t.frame) return;
        counts.texts++;
        // 1. size (0.33.0: «Камеры: страны» may take its names and notes down to 18 px to fit, CONTRACT-CAMS §V.6)
        const min = isDev(t) || meta.view === 'camsCountries' ? 18 : 20;
        if (t.size < min) issue('size', where, '"' + clip(t.s) + '" is ' + t.size + ' px (at least ' + min + ')');
        // 2. glyphs of its family at the size drawn
        const f = fonts.get(t.font, t.size * t.scale, t.s);
        if (!f) issue('glyph', where, 'no font ' + t.font + ' for "' + clip(t.s) + '"');
        else {
            const miss = [];
            const box = [];
            for (const ch of t.s) {
                const cp = ch.codePointAt(0);
                if (!f.glyphs[cp]) { if (miss.indexOf(ch) < 0) miss.push(ch); } else if (cp > 127 && tofu(f, cp) && box.indexOf(ch) < 0) box.push(ch);
            }
            const u = (c) => '"' + c + '" U+' + c.codePointAt(0).toString(16).toUpperCase();
            if (miss.length) issue('glyph', where, '"' + clip(t.s) + '" (' + t.font + ' ' + t.size + '): no ' + miss.map(u).join(', ') + ' -> "?"');
            if (box.length) issue('glyph', where, '"' + clip(t.s) + '" (' + t.font + ' ' + t.size + '): ' + box.map(u).join(', ') + ' is an empty box in the atlas (drawn as a box)');
        }
        // L5: the page draws its own words, literal (the kit's t() swaps phrases: the theme "Redline" would turn Russian)
        if (!t.literal && !meta.sheet && /[A-Za-z]/.test(t.s)) issue('literal', where, '"' + clip(t.s) + '" drawn through the kit\'s t() (literal: false)');
        // 3. / 8. the language
        if (s.lang === 'ru' && !isDev(t)) {
            const left = latinLeft(t.s);
            if (left) issue('latin', where, '"' + clip(t.s) + '": Latin "' + left + '"');
        }
        if (s.lang === 'en') {
            const cyr = t.s.replace(/Русский/g, '');
            if (/[Ѐ-ӿ]/.test(cyr)) issue('cyrillic', where, '"' + clip(t.s) + '"');
        }
        // 4. cut: past the page's sides, wider than its button, or ended with "…" that is no phrase of the dictionary
        const b = box(t);
        if (b.x < -1 || b.x + b.w > s.width + 1) issue('cut', where, '"' + clip(t.s) + '" runs past the page (' + Math.round(b.x) + '..' + Math.round(b.x + b.w) + ')');
        if (t.target >= 0) {
            const g = s.targets[t.target];
            if (b.x < g.x - 2 || b.x + b.w > g.x + g.w + 2) issue('cut', where, '"' + clip(t.s) + '" is wider than its button ' + g.key + ' (' + Math.round(b.w) + ' px in ' + Math.round(g.w) + ')');
        }
        if (s.cuts === undefined && /(…|\.\.\.)$/.test(t.s) && !wholePhrase(t.s)) issue(meta.cutsOk ? 'cutinfo' : 'cut', where, '"' + clip(t.s) + '" looks cut short');
    });
    if (s.cuts) (s.cutList && s.cutList.length ? s.cutList : ['(' + s.cuts + ' texts)']).forEach((x) => issue('cut', where, 'cut to fit by the page: "' + clip(x, 90) + '"'));
    // a number broken over two lines by wrapping ("7" / "000": a plain space between its thousands)
    const tx = s.texts.filter((t) => !t.frame);
    for (let i = 1; i < tx.length; i++) {
        const a = tx[i - 1], b = tx[i];
        if (Math.abs(a.x - b.x) <= 1 && b.y > a.y && b.y - a.y <= a.size * 1.8 && /\d$/.test(a.s) && /^\d{3}\b/.test(b.s)) issue('cut', where, 'a number broken over two lines: "' + clip(a.s, 50) + '" / "' + clip(b.s, 30) + '" (a no-break space in it, or no wrap there)');
    }
    // the header's chips (GPU: the kit draws them in its header)
    if (s.tabs && s.tabs.badges) s.tabs.badges.forEach((b) => {
        const t = String(b.text || '');
        if (s.lang === 'ru' && latinLeft(t)) issue('latin', where, 'header chip "' + t + '"');
        if (s.lang === 'en' && /[Ѐ-ӿ]/.test(t)) issue('cyrillic', where, 'header chip "' + t + '"');
        if (/^(CLUSTER|HUD|ПРИБОРЫ)\b.*\b(ON|OFF|ВКЛ|ВЫКЛ)/i.test(t)) issue('chips', where, 'header chip "' + t + '" (only DEMO / DEMO DATA stay)');
    });
    if (s.tabs && s.tabs.tabs && s.tabs.tabs.length) issue('chips', where, 'header tabs ' + JSON.stringify(s.tabs.tabs) + ' (none on the simple page)');
    // 5. targets (a kit sheet's rows are the kit's: clipped where the list scrolls)
    const keys = new Set();
    if (meta.sheet) { if (PNG_DIR) PNGS.push({ s, name: (s.lang + '_' + meta.view + '_' + s.path + '_' + s.w.hudSize).replace(/[^\w.@-]+/g, '_') }); return; }
    s.targets.forEach((g, i) => {
        counts.targets++;
        const name = g.key + ' "' + clip(s.label(i)) + '"';
        if (g.x < -1 || g.y < -1 || g.x + g.w > s.width + 1 || g.y + g.h > s.bottom + 1) issue('target', where, name + ' outside the view (' + [g.x, g.y, g.w, g.h].map(Math.round).join(',') + ', page bottom ' + s.bottom + ')');
        if (g.h < 52) issue('target', where, name + ' is ' + Math.round(g.h) + ' px high (at least 56, chips 52)');
        else if (g.h < 56) issue('target52', where, name + ' is ' + Math.round(g.h) + ' px high (chips and Back only)');
        if (keys.has(g.key)) issue('target', where, 'two targets with the key ' + g.key + ' (the controller keeps its place by key)');
        keys.add(g.key);
    });
    if (s.targets.length > 30) issue('target', where, s.targets.length + ' targets (at most 30)');
    if (meta.fits508) {
        s.targets.forEach((g, i) => { if (g.y < 50 - 8 || g.y + g.h > 508 + 8) issue('target', where, g.key + ' "' + clip(s.label(i)) + '" outside y 50-508 (the main screen and More fit the software path)'); });
        s.texts.forEach((t) => { if (t.frame) return; const b = box(t); if (b.y < 50 - 2 || b.y + b.h > 508 + 2) issue('target', where, 'text "' + clip(t.s) + '" outside y 50-508 (the main screen and More fit the software path)'); });
    }
    if (PNG_DIR) PNGS.push({ s, name: (s.lang + '_' + meta.view + (meta.state ? '_' + meta.state : '') + '_' + s.path + '_' + s.w.hudSize).replace(/[^\w.@-]+/g, '_') });
}
const counts = { texts: 0, targets: 0 };
/**
 * An atlas entry that is only a box (the font the atlas was baked from had no such glyph: the original bake put its
 * empty-glyph box in for the arrows ← ↑ → ↓, so "in the atlas" is not "drawn"): its ink a rectangle outline, all four
 * sides lit and nothing inside.
 */
const tofuSeen = new Map();
function tofu(f, cp) {
    const key = f.family + f.size + ':' + cp;
    if (tofuSeen.has(key)) return tofuSeen.get(key);
    const g = f.glyphs[cp];
    let out = false;
    if (g && g[2] && g[3] && f.alpha) {
        const a = f.alpha, W = f.atlasW, lit = (x, y) => a[(g[1] + y) * W + g[0] + x] > 96;
        let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
        for (let y = 0; y < g[3]; y++) for (let x = 0; x < g[2]; x++) if (lit(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        if (x1 - x0 >= 5 && y1 - y0 >= 5) {
            const side = (n, fn) => { let k = 0; for (let j = 0; j < n; j++) if (fn(j)) k++; return k / n; };
            const w = x1 - x0 + 1, h = y1 - y0 + 1;
            const sides = [side(w, (j) => lit(x0 + j, y0)), side(w, (j) => lit(x0 + j, y1)), side(h, (j) => lit(x0, y0 + j)), side(h, (j) => lit(x1, y0 + j))];
            let ink = 0, n = 0;
            for (let y = y0 + 2; y < y1 - 1; y++) for (let x = x0 + 2; x < x1 - 1; x++) { n++; if (lit(x, y)) ink++; }
            out = sides.every((v) => v > 0.8) && n > 0 && ink / n < 0.05;
        }
    }
    tofuSeen.set(key, out);
    return out;
}
const seenViews = new Set();
function clip(x, n) { n = n || 70; x = String(x); return x.length > n ? x.slice(0, n - 3) + '...' : x; }

/* ---------------- the words allowed to stay Latin on the Russian page (spec 2.2, 5.3) ---------------- */

function optionLabels(key) { const s = APP_JSON.settings.find((x) => x.key === key); return s ? (s.options || []).map((o) => String(o[1])) : []; }
// 0.34.0: the HUD's Auto layout is a word on the Russian page («Авто», themeName), not a Latin name: no 'Auto' here
const THEME_NAMES = optionLabels('c_hudLayout').concat(optionLabels('h_hudLayout')).filter((n) => !/[()]/.test(n) && !/calibration/i.test(n)).filter((n) => n !== 'Auto');
const LATIN_OK = THEME_NAMES.concat(optionLabels('c_badge'), [
    'Cluster renderer', 'Cat Clusters CarPlay mirror', 'Cat Clusters', 'Cat', 'Clusters', 'mirror', 'CarPlay', 'CARPLAY', 'Apple', 'Google', 'G', 'Waze', 'Store', 'iDrive', 'Live Cockpit',
    'Android Auto',
    'COMFORT', 'SPORT PLUS', 'SPORT+', 'SPORT', 'ECO PRO', 'HYBRID', 'ELECTRIC', 'HUD', 'BMW', 'ALPINA', 'PHEV', 'English', 'DEMO',
    // the recorder (0.29.0): its server's address as typed (the test's), the phone's hotspot path, GPS, https
    // (and the example in «Проверьте адрес: только имя сайта, например rec.example.com»)
    'GPS', 'Wi-Fi', 'https', 'rec.example.ru', 'rec.example.ru:8443/cc', 'rec.example.com',
    'M135i', 'F40', 'M8', 'M3', 'M5', 'M235i', 'X3 M40i', 'B48', 'B58', 'xDrive', 'Retro 80s', '80s', 'UTC', 'psi', 'dpi', 'mph', 'lb-ft', 'hp', 'g', 'X', 'Z', 'i', 'M', 'P', 'D', 'S',
    // 0.33.0, the speed cameras: the data's source and licence, the server's README, «· N — камер в базе меньше 100»
    'OpenStreetMap', 'ODbL', 'README', 'N',
    // 0.34, «Что нового»: BMW's own name of the button (the owner knows it so)
    'Auto Hold',
    // 0.35, the helper's Bluetooth probe (Developer details' third tab): the standard's name, as BMW's menu writes it;
    // the lap timer's name in «Что нового» 0.35
    'Bluetooth', 'RaceBox',
]).sort((a, b) => b.length - a.length);
/** The Latin left in s once the allowed names, units (°C, °F) and hex numbers (0x351) are taken out; '' when none. */
function latinLeft(s) {
    let x = ' ' + s + ' ';
    x = x.replace(/0x[0-9a-fA-F]+/g, ' ').replace(/°[CF]\b/g, ' ');
    LATIN_OK.forEach((w) => {
        const re = new RegExp('(^|[^A-Za-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^A-Za-z0-9])', 'g');
        x = x.replace(re, '$1 ');
    });
    const m = x.match(/[A-Za-z][A-Za-z0-9'’-]*/g);
    return m ? m.join(' ') : '';
}
let FULL = new Set();      // phrases that end in "…" on purpose (the dictionary's)
function wholePhrase(s) { return FULL.has(s) || FULL.has(s.replace(/\.\.\.$/, '…')); }


/* ---------------- the views, found by the spec's Russian words (spec 3.1-3.6) ---------------- */

// Each view: how to get there from its parent (a target found by its Russian text, or by where it is on the main
// screen), its parent, and whether it is an overlay (a picker or a question: no Back of its own). The Russian run
// keeps each target's key, and the English one presses the same keys (the keys don't change with the language).
const TILES = [
    ['p1', /Темы по режимам/], ['p2', /Датчики в темах/], ['p3', /Вид приборов/], ['p4', /Вид HUD/], ['p5', /HUD: положение/],
    ['p6', /Предупреждения и лампы/], ['p7', /G-метр/], ['p8', /Машина и единицы/], ['p9', /(^| )Демо( |$)/], ['p10', /Проверки/],
    ['p11', /Самописец/],
];
const VIEWS = [
    { name: 'gallery_cluster', parent: 'main', by: 'pic:c' },
    { name: 'gallery_hud', parent: 'main', by: 'pic:h' },
    { name: 'more', parent: 'main', by: /^Ещё/ },
    // 0.32: the map's card opens «Карта», its «Ещё ›» opens «Карта › Ещё»
    { name: 'map', parent: 'main', by: /^Карта( |$)/ },
    { name: 'mapMore', parent: 'map', by: /^Ещё$/ },
    // 0.33.0: the cameras' card opens «Камеры», its «Страны» opens «Камеры: страны»
    { name: 'cams', parent: 'main', by: /^Камеры( |$)/ },
    { name: 'camsCountries', parent: 'cams', by: /^Страны/ },
    // 0.34: «Что нового» from More's header
    { name: 'news', parent: 'more', by: /^Что нового$/ },
].concat(TILES.map((t) => ({ name: t[0], parent: 'more', by: t[1] })), [
    { name: 'badge', parent: 'p3', by: /Шильдик/ },
    { name: 'gallery_mode', parent: 'p1', by: /COMFORT|Всегда/ },
    { name: 'calibration', parent: 'p10', by: /Калибровка/ },
    { name: 'details', parent: 'p10', by: /Подробности для разработчика/, dev: true },
    { name: 'pick_units', parent: 'p8', by: /^Единицы /, overlay: true },
    { name: 'pick_colours', parent: 'p4', by: /Цвета/, overlay: true },
    { name: 'confirm_reset', parent: 'p2', by: /Вернуть как было/, overlay: true },
    // the recorder (0.29.0): "Стереть всё" asks first; the server row with an address set gives a list
    { name: 'confirm_wipe', parent: 'p11', by: /Стереть всё/, overlay: true },
    { name: 'pick_server', parent: 'p11', by: /Сервер/, overlay: true },
]);
const VIEW = {};
VIEWS.forEach((v) => { VIEW[v.name] = v; });
const NAVKEY = {};          // view name -> the key pressed to open it from its parent (the Russian run's)

/** The main screen's targets by role (spec 3.1): task, the two cards' switch, ‹, picture, ›, «Карта», «Камеры» (0.33.0), «Ещё». */
function classifyMain(s, w) {
    const both = w.engines.filter((e) => e.hud).length === 2, only = w.engines.filter((e) => e.hud).map((e) => e.id)[0];
    const out = { task: -1, c: { arrows: [] }, h: { arrows: [] }, map: -1, cams: -1, more: -1, other: [], order: [] };
    s.targets.forEach((g, i) => {
        const cx = g.x + g.w / 2, cy = g.y + g.h / 2;
        let role;
        if (cy < 100) { out.task = i; role = 'task'; } else if (cy > 424) {
            // the bottom row: «Карта» 16/852, «Камеры» 884/492, «Ещё» 1392/192 (without page_cams.js: «Ещё» 884/700)
            const camsRow = !!(w.page && w.page.camsPage);
            if (cx < 876) { out.map = i; role = 'map'; } else if (camsRow && cx < 1384) { out.cams = i; role = 'cams'; } else { out.more = i; role = 'more'; }
        } else {
            const card = both ? (cx < 876 ? 'c' : 'h') : (only === 'cluster' ? 'c' : 'h');
            if (g.h >= 120 && g.w <= 140) { out[card].arrows.push(i); role = card + '.arrow'; } else if (g.h >= 120) { out[card].pic = i; role = card + '.pic'; } else if (cy < 175) { out[card].toggle = i; role = card + '.toggle'; } else { out.other.push(i); role = 'other'; }
        }
        out.order.push(role);
    });
    ['c', 'h'].forEach((k) => {
        const a = out[k].arrows.slice().sort((p, q) => s.targets[p].x - s.targets[q].x);
        out[k].prev = a.length === 2 ? a[0] : undefined;
        out[k].next = a.length === 2 ? a[1] : undefined;
    });
    out.order = out.order.map((r, i) => (r === 'c.arrow' || r === 'h.arrow' ? r.charAt(0) + (i === out[r.charAt(0)].prev ? '.prev' : '.next') : r));
    return out;
}

/** Back to the main screen: onBack() until it says no layer is left (at most 8), then a frame. */
async function goMain(w) {
    for (let i = 0; i < 8 && w.backFn; i++) { const r = w.backFn(); await flush(); if (r !== true) break; }
    return frame(w);
}

/** Open view name from the main screen (through its parents); the frame of it, or throws. */
async function open(w, name) {
    const v = VIEW[name];
    const s0 = v.parent === 'main' ? await goMain(w) : await open(w, v.parent);
    let i = -1;
    if (w.lang === 'ru' || !NAVKEY[name]) {
        if (typeof v.by === 'string') {
            const m = classifyMain(s0, w), card = v.by.split(':')[1];
            i = m[card] ? m[card].pic : -1;
            if (i === undefined) i = -1;
        } else i = find(s0, v.by);
        if (i >= 0 && w.lang === 'ru') NAVKEY[name] = s0.keys[i];
    } else i = s0.keys.indexOf(NAVKEY[name]);
    if (i < 0) throw new Error('cannot open ' + name + ' from ' + v.parent + (w.lang === 'ru' ? ' (no target for ' + v.by + ')' : ' (no target ' + NAVKEY[name] + ': opened from Russian keys)') +
        '; targets: ' + clip(s0.targets.map((g, j) => g.key + ' "' + s0.label(j) + '"').join(', '), 300));
    const s = await pressAt(w, s0, i);
    s.parentSig = s0.sig;
    return s;
}

/** Check 6 on a view just opened: Back first (not on an overlay), onBack() closes it to its parent. */
async function backCheck(w, s, name) {
    const v = VIEW[name], where = w.lang + ' ' + name + ' [' + w.path + ' ' + w.hudSize + ']';
    if (!v.overlay) {
        const first = s.targets[0];
        if (!first) issue('back', where, 'no targets');
        else if (w.lang === 'ru' && !/Назад/.test(s.label(0))) issue('back', where, 'the first target is ' + first.key + ' "' + clip(s.label(0)) + '", not "‹ Назад"');
        else if (w.lang === 'en' && NAVKEY['back:' + name] && first.key !== NAVKEY['back:' + name]) issue('back', where, 'the first target is ' + first.key + ', not Back (' + NAVKEY['back:' + name] + ')');
        if (w.lang === 'ru' && first) NAVKEY['back:' + name] = first.key;
        if (first && first.h < 52) issue('back', where, 'Back is ' + first.h + ' px high');
    }
    if (!w.backFn) { issue('back', where, 'the page gives the kit no ctx.onBack'); return; }
    const r = await back(w);
    if (r.closed !== true) issue('back', where, 'onBack() returned ' + r.closed + ' (true: a layer closed)');
    else if (r.s.sig !== s.parentSig) issue('back', where, 'onBack() did not go back to ' + v.parent + ' (targets ' + clip(r.s.keys.join(',')) + ' / ' + clip(s.parentSig.replace(/\|/g, ',')) + ')');
    // the "‹ Back" button does the same
    if (!v.overlay && s.targets[0] && (w.lang !== 'ru' || /Назад/.test(s.label(0)))) {
        const s2 = await open(w, name);
        const s3 = await pressAt(w, s2, 0);
        if (s3.sig !== s2.parentSig) issue('back', where, '"‹ Back" did not go back to ' + v.parent);
    }
}

/* ---------------- one language, one HUD size: every view ---------------- */

async function traverse(lang, hud) {
    const w = await makeWorld({ name: lang + ' views ' + hud, lang, hud });
    if (!w.page) { fail('page starts (' + lang + ', ' + hud + ')', 'no page'); return; }
    const before = JSON.stringify(w.store.values);
    const slotsFile = path.join(w.dir, 'panel', 'slots.json'), slots0 = fs.existsSync(slotsFile) ? fs.readFileSync(slotsFile, 'utf8') : null;
    const main = await frame(w);
    checkFrame(main, { view: 'main', fits508: true });
    mainChecks(w, main);
    if (w.backFn) {
        const r = await back(w);
        ok(r.closed !== true && r.s.sig === main.sig, lang + ' ' + hud + ': onBack() on the main screen is false (the kit leaves the app)', 'returned ' + r.closed);
    } else fail(lang + ' ' + hud + ': ctx.onBack', 'the page never calls ctx.onBack (spec 3.0 K4)');
    for (const v of VIEWS) {
        let s;
        try { s = await open(w, v.name); } catch (e) { issue('views', lang + ' ' + hud, e.message.split('\n')[0]); continue; }
        checkFrame(s, { view: v.name, dev: v.dev, fits508: v.name === 'more' });
        viewChecks(w, s, v.name);
        try { await backCheck(w, s, v.name); } catch (e) { issue('back', lang + ' ' + v.name, e.message); }
    }
    // "All settings as a list": the kit's settings (ctx.openSettings, K5)
    try {
        const more = await open(w, 'more');
        const i = lang === 'ru' ? find(more, /Все настройки списком/) : more.keys.indexOf(NAVKEY.allSettings);
        if (lang === 'ru' && i >= 0) NAVKEY.allSettings = more.keys[i];
        const n = w.openSettings;
        if (i < 0) issue('views', lang + ' ' + hud, 'no "Все настройки списком" in More');
        else { await pressAt(w, more, i); ok(w.openSettings === n + 1, lang + ' ' + hud + ': "Все настройки списком" opens the kit\'s settings (ctx.openSettings)', 'openSettings calls ' + (w.openSettings - n)); }
    } catch (e) { issue('views', lang + ' ' + hud, e.message); }
    // the tank: the kit's sheet (pick_sheet.js), drawn here as the kit would (0.30.0: no time zone row, the time is the car's)
    try {
        const p8 = await open(w, 'p8');
        const i = p8.keys.indexOf('set:tankLitres');
        const n = w.sheets.length;
        if (i >= 0) {
            await pressAt(w, p8, i);
            if (ok(w.sheets.length === n + 1, lang + ' ' + hud + ': the tank opens a kit sheet (ctx.sheet)', 'sheets opened ' + (w.sheets.length - n))) sheetCheck(w, w.sheets[w.sheets.length - 1], 'sheet_tank');
        } else issue('views', lang + ' ' + hud, 'no tank row on Машина и единицы');
        if (lang === 'ru' && p8.has(/Часовой пояс/)) issue('views', lang + ' ' + hud, 'a time zone row on Машина и единицы (0.30.0: the time is the car\'s)');
    } catch (e) { issue('views', lang + ' ' + hud, e.message); }
    // looking at every view changed no setting (spec 5.4: the saved values stay)
    const after = JSON.stringify(w.store.values);
    const changed = Object.keys(w.store.values).filter((k) => JSON.stringify(w.store.values[k]) !== JSON.stringify(JSON.parse(before)[k]));
    ok(before === after, lang + ' ' + hud + ': opening and closing every view changes no setting', 'changed: ' + changed.map((k) => k + ' ' + JSON.stringify(JSON.parse(before)[k]) + ' -> ' + JSON.stringify(w.store.values[k])).join(', '));
    const slots1 = fs.existsSync(slotsFile) ? fs.readFileSync(slotsFile, 'utf8') : null;
    ok(slots0 === slots1, lang + ' ' + hud + ': the readout cells (slots.json) unchanged by looking', String(slots1).slice(0, 120));
    if (w.missing.size) info(lang + ' ' + hud + ': the page asked the kit\'s ctx for what this stand-in lacks', Array.from(w.missing).join(', '));
}

/** A kit sheet the page opened (pick_sheet.js): drawn on a 1600 x 520 surface as display.js would, then checked. */
function sheetCheck(w, sh, name) {
    if (!sh || typeof sh.draw !== 'function') { issue('views', w.lang + ' ' + name, 'the sheet has no draw()'); return; }
    const r = w.ctx.canvas(1600, 520);
    let tg = [];
    try { tg = sh.draw(r, w.ctx.theme()) || []; } catch (e) { issue('views', w.lang + ' ' + name, 'draw: ' + e.message); return; }
    r.targets = tg.map((t, i) => ({ x: t.x, y: t.y, w: t.w, h: t.h, key: 'sheet:' + i, run: t.act }));
    const s = snapshot(w, r);
    checkFrame(s, { view: name, cutsOk: true, sheet: true });
    if (w.lang === 'ru' && name === 'sheet_tank' && !s.has(/Бак/)) issue('views', 'ru ' + name, 'no "Бак" over the tank list');
}

/** Spec 3.1, checks 5 and 7 (order) on the main screen. */
function mainChecks(w, s, state) {
    const where = w.lang + ' main [' + w.path + ' ' + w.hudSize + (state ? ' ' + state : '') + ']';
    const m = classifyMain(s, w);
    const liveIds = w.engines.filter((e) => e.hud).map((e) => e.id), both = liveIds.length === 2;
    // per card: the switch, ‹ (while on), the picture, › (while on); the map (with the cluster), More
    const want = m.task >= 0 ? ['task'] : [];
    liveIds.forEach((id) => {
        const k = id === 'cluster' ? 'c' : 'h', on = w.store.get(k + '_on') !== false;
        want.push(k + '.toggle'); if (on) want.push(k + '.prev'); want.push(k + '.pic'); if (on) want.push(k + '.next');
    });
    if (liveIds.indexOf('cluster') >= 0) want.push('map');
    // 0.33.0: «Камеры» between «Карта» and «Ещё» (page_cams.js loaded; without it 0.32's row)
    const camsRow = !!(w.page && w.page.camsPage);
    if (camsRow) want.push('cams');
    want.push('more');
    const allOn = both && w.store.get('c_on') !== false && w.store.get('h_on') !== false;
    if (w.path === 'gpu') {
        const n = camsRow ? 11 : 10;
        if (allOn && s.targets.length !== n + (m.task >= 0 ? 1 : 0)) issue('main', where, s.targets.length + ' targets (' + n + ', ' + (n + 1) + ' with a task): ' + clip(s.targets.map((g, i) => g.key + ' "' + s.label(i) + '"').join(', '), 240));
        if (JSON.stringify(m.order) !== JSON.stringify(want)) issue('main', where, 'the controller\'s order ' + m.order.join(' ') + ' (spec: ' + want.join(' ') + ')');
    }
    if (w.lang === 'ru') {
        [/ПРИБОРЫ/, /^HUD$/, /^Карта$/, /^Ещё$/].concat(camsRow ? [/^Камеры$/] : []).forEach((re) => { if (both && !s.has(re)) issue('main', where, 'no ' + re + ' on the main screen'); });
    }
    const phrase = s.texts.filter((t) => !t.frame && t.y > 50 && t.y <= 100 && t.size >= 28);
    if (!phrase.length) issue('main', where, 'no status phrase (28 bold) at y 50-94');
}

/** What the spec says a view shows (Russian words, checked on the Russian run). */
const EXPECT = {
    // 0.35: the newest notes, the Bluetooth check (its menu path ends in «Bluetooth», a Latin name on the page)
    news: [/^ЧТО ДЕЛАТЬ$/, /^Проверка Bluetooth: можно ли будет показывать RaceBox на приборах вживую$/, /^«Ещё» › «Проверки» › «Подробности для разработчика» › «Bluetooth»$/, /Эта страница всегда в «Ещё»/],
    more: [/^Что нового$/, /Темы по режимам/, /Датчики в темах/, /Вид приборов/, /Вид HUD/, /HUD: положение/, /Предупреждения и лампы/, /G-метр/, /Машина и единицы/, /(^| )Демо( |$)/, /Самописец/, /Проверки/, /Все настройки списком/],
    p1: [/Менять тему с режимом езды/, /COMFORT/, /SPORT/, /ECO PRO/],
    p3: [/Шильдик/, /Карта в теме/, /Ночью темнее/, /Показывать наддув/, /Предупреждения BMW внутри темы/, /Не закрывать нижнюю полосу BMW/, /Праздничное оформление/],
    // 0.28.0: the directions' note names both sources (BMW's guidance, else Maps on cluster's own turn)
    p4: [/Цвета/, /Часы/, /Температура масла/, /Температура охлаждающей жидкости/, /Наддув/, /Подсказки поворотов/, /Сначала от навигации BMW, иначе от «Карт на приборах»/],
    p5: [/Размер/, /По центру/],
    p6: [/МИГАТЬ КРАСНЫМ, ЕСЛИ ВЫШЕ/i, /ЛАМПЫ ПЕРЕКЛЮЧЕНИЯ/i, /Отсечка/, /Беречь холодный мотор/, /Проверить лампы/],
    p7: [/Шкала/, /След/, /Поменять лево и право/, /Торможение сверху/, /Сбросить/],
    p8: [/МАШИНА/i, /Бак/, /Запускать вместе с машиной/, /Язык страницы/, /^Единицы$/, /Часы/],
    p9: [/ПОЕЗДКА/, /Показать демо/, /УВЕДОМЛЕНИЯ BMW/, /Показать уведомления BMW/],
    p10: [/ЗЕРКАЛО КАРТЫ CARPLAY/i, /МЕСТО НА HUD НАД СКОРОСТЬЮ/i, /Калибровка/, /Подробности для разработчика/],
    p11: [/ЗАПИСЬ/, /ОТПРАВКА/, /Записывать поездки/, /Сервер/, /Отправить сейчас/, /Стереть всё/, /На флеше: 4,2 из 32,0 МБ · 3 поездки/,
        /Наберите один раз латиницей — только имя сайта, без паролей\./, /Пишет датчики и GPS каждой поездки/],
    confirm_wipe: [/^Стереть все поездки на флеше\?$/, /4,2 МБ, 3 поездки\. Что уже на сервере, там и останется\./, /^Стереть$/, /^Отмена$/],
    pick_server: [/^Другой адрес$/, /^Отключить от сервера$/],
    calibration: [/Сетка на приборах/, /Окно карты на приборах/, /Сетка на HUD/, /Окно HUD/, /Убрать калибровку/],
    badge: [/СЕРИЯ/i, /МОДЕЛЬ/i, /Буквы BMW перед моделью/, /Без шильдика/],
    gallery_cluster: [/ТЕМА ПРИБОРОВ/],
    gallery_hud: [/РАСКЛАДКА HUD/],
    gallery_mode: [/Штатные BMW/],
    map: [/Показывать на/, /Карта в теме/, /^Ещё$/],
    mapMore: [/^CarPlay: /, /Перезапуск CarPlay/, /Обновить состояние/, /Android Auto, свои настройки водителей и журналы/],
    // 0.33.0: «Камеры» (the stand-in's view: the server's base, the position from navigation) and «Камеры: страны» (defaults)
    cams: [/^Предупреждаю$/, /^на приборке и на HUD$/, /Предупреждать о камерах/, /Показывать на/, /Предупреждать за/, /Красный при превышении на/, /^КАКИЕ$/,
        /^Обычные и зоны$/, /^Светофоры$/, /^Участки$/, /^Мобильные$/, /Показать на приборке/, /^Позиция от машины: есть$/, /^из навигации, 3 раза в секунду$/,
        /^База: с вашего сервера от \d\d\.\d\d/, /^43 159 камер в 38 странах · проверена сегодня/, /^Страны/, /вкл\. 42 \(с камерами 38\) · выкл\. 14/, /^Обновить базу сейчас$/,
        /^На HUD: /, /^Данные: участники OpenStreetMap, лицензия ODbL; открытые данные стран$/],
    camsCountries: [/^ПРЕДУПРЕЖДАЮ \(37\)$/, /^ВЫКЛЮЧЕНО \(14\)$/, /^ТОЛЬКО ЗОНЫ$/, /^БЕЗ МОБИЛЬНЫХ$/, /^НЕТ ДАННЫХ$/, /^ИСТОЧНИКИ$/, /Германия: водителю нельзя — 75 евро и балл/,
        /Лихтенштейн — считаем так же/, /^КАК ВКЛЮЧИТЬ$/, /\(c\) OpenStreetMap contributors, ODbL; Ministere de l'Interieur/, /смотрите на знаки/],
    details: [/UI language/, /px on the 480 x 240 HUD|px on the 800 x 480 HUD/, /Cat Clusters \d+\.\d+\.\d+/, /^Recorder: car-3f9a2c · off · rec off · up sending · q 2 sent - bad 7 lost 0 · 4\.2 of 32\.0 MiB · HTTP 201 · GPS ok$/],
};
function viewChecks(w, s, name) {
    const where = w.lang + ' ' + name + ' [' + w.path + ' ' + w.hudSize + ']';
    if (w.lang === 'ru') (EXPECT[name] || []).forEach((re) => { if (!s.has(re)) issue('words', where, 'no ' + re); });
    const moreN = 13 + (newsMod() ? 1 : 0);
    if (name === 'more' && s.targets.length !== moreN) issue('main', where, s.targets.length + ' targets (12 tiles, Back' + (moreN > 13 ? ' and «Что нового»' : '') + ': ' + moreN + ')');
    if (name === 'more' && newsMod() && (s.keys[0] !== 'back' || s.keys[s.keys.length - 1] !== 'news' || s.keys.slice(1, 13).some((k) => !/^tile:/.test(k))))
        issue('main', where, 'the controller\'s order in More: Back, the 12 tiles, «Что нового» last (' + s.keys.join(' ') + ')');
    // the recorder: Back and four places (design 8.3: the switch, the server, "Отправить сейчас", "Стереть всё")
    if (name === 'p11' && s.targets.length !== 5) issue('main', where, s.targets.length + ' targets (Back and 4): ' + s.keys.join(' '));
    if (name === 'gallery_cluster' && s.targets.length !== 14) issue('main', where, s.targets.length + ' targets (13 themes and Back: 14)');
    if (name === 'gallery_hud' && s.targets.length !== 14) issue('main', where, s.targets.length + ' targets (13 layouts and Back: 14)');
    if (name === 'p3' && w.lang === 'ru') {
        const notch = s.has(/Место для камеры водителя/);
        if (w.hudSize === '480x240' && notch) issue('words', where, '"Место для камеры водителя" shows with a 480x240 HUD (spec 3.5 П3: hidden)');
        if (w.hudSize === '800x480' && !notch) issue('words', where, 'no "Место для камеры водителя" with an 800x480 HUD');
        const mm = /Окно для карты есть в темах: ([^.]*)\./.exec(s.joined);
        const list = mm ? mm[1].split(',').map((x) => x.trim()).sort().join(',') : '';
        if (list !== ['GT3', 'M', 'M view', 'Sport', 'Track', 'Vector'].sort().join(',')) issue('words', where, 'no "Окно для карты есть в темах: GT3, M, M view, Sport, Track, Vector." (the themes with mapUp): ' + (mm ? mm[0] : 'none'));
    }
    if (name === 'p6' && w.lang === 'ru') {
        const note = s.has(/Отсечку сверьте со штатным тахометром/);
        if (w.hudSize === '480x240' && !note) issue('words', where, 'no "Отсечку сверьте со штатным тахометром." with a 480x240 HUD');
        if (w.hudSize === '800x480' && note) issue('words', where, '"Отсечку сверьте..." with an 800x480 HUD');
    }
    if (name === 'p5' && w.lang === 'ru' && s.has(/px on the 480|px of the/)) issue('words', where, 'the pixel line shows (spec: only in the developer details)');
    if (name === 'gallery_hud' && w.lang === 'ru') {
        const fitted = s.all.filter((x) => /подогнано/.test(x)).length;
        if (w.hudSize === '800x480' && fitted) issue('words', where, '"подогнано" at 800x480');
    }
    if (name.indexOf('gallery') === 0 && s.images.length < s.targets.length - 2) issue('words', where, 'only ' + s.images.length + ' pictures for ' + (s.targets.length - 1) + ' cards');
    if (name === 'gallery_cluster' || name === 'gallery_hud') {
        const key = name === 'gallery_cluster' ? 'c_hudLayout' : 'h_hudLayout';
        // 0.34.0: the HUD's Auto layout by its word, literally «Авто» on the Russian page and «Auto» on the English one
        const names = APP_JSON.settings.find((x) => x.key === key).options.filter((o) => ['off', 'grid', 'mapcal', 'wincal'].indexOf(o[0]) < 0)
            .map((o) => (key === 'h_hudLayout' && o[0] === 'auto' ? (w.lang === 'ru' ? 'Авто' : 'Auto') : o[1]));
        const gone = names.filter((n) => !s.texts.some((t) => t.s === n));
        if (gone.length) issue('words', where, 'no card named ' + gone.join(', ') + ' (theme names stay Latin)');
    }
}

/* ---------------- the views in their other states (the generic checks on each) ---------------- */

async function viewStates(lang) {
    const L = lang === 'ru';
    const mirror = (o) => () => fs.writeFileSync(process.env.MIRROR_STATUS, JSON.stringify(Object.assign({ version: '0.2.0', at: clock.now(), socket: true }, o)));
    const noMirror = () => { try { fs.unlinkSync(process.env.MIRROR_STATUS); } catch (e) { /* gone */ } };
    const S = [
        { view: 'p1', state: 'HUD', press: [/^HUD$/], keys: ['eng:hud'] },
        { view: 'p1', state: 'one theme for all', o: { values: { c_byMode: false } }, expect: L && [/Всегда/] },
        { view: 'p1', state: 'plug-in hybrid', set: (w) => { eng(w, 'cluster').phevSeen = true; }, expect: L && [/HYBRID/, /ELECTRIC/] },
        { view: 'p2', state: 'Dyno (13 cells)', press: [/^Dyno$/], keys: ['slots:dyno'] },
        { view: 'p2', state: 'a theme without cells', o: { values: { c_hudLayout: 'minimal', c_byMode: false } }, expect: L && [/В этой теме нет ячеек для датчиков/] },
    ].concat(['Engine', 'Temps', 'Chassis', 'Fuel', 'Tyres', 'Drive'].map((c) => ({ view: 'p2', state: 'sensor group ' + c, keys: ['cat:' + c] })),
        // the theme with the most cells and the longest group (GT3, Tyres: 8 sensors)
        ['gt3', 'm'].map((t) => ({ view: 'p2', state: t + ', Tyres', keys: ['slots:' + t, 'cat:Tyres'] })), [
        // a group longer than the rows (Engine 13, Temps 9 since 0.27.0): pages, the last row turns them
        { view: 'p2', state: 'Engine, page 2', keys: ['cat:Engine', 'sensors:more'] },
        { view: 'p2', state: 'Engine, page 3', keys: ['cat:Engine', 'sensors:more', 'sensors:more'] },
        { view: 'p2', state: 'Temps, page 2', keys: ['cat:Temps', 'sensors:more'] },
        { view: 'p2', state: 'gt3, Engine', keys: ['slots:gt3', 'cat:Engine'] },
        { view: 'p2', state: 'Track, cell 5', keys: ['slots:track', 'slot:5'] },
        { view: 'p8', state: 'engine pick', keys: ['set:engine'], expect: L && [/M135i, M235i \(B48\) · 450 Н·м · 225 кВт/, /X3 M40i \(B58\) · 500 Н·м · 285 кВт/] },
        { view: 'p5', state: 'moved', o: { hud: '480x240', values: { h_hudX: 30, h_hudY: -20, h_hudScale: 90 }, files: { 'hud/hud_size.json': { seen: ['800x480', '480x240'], last: '480x240', reset: null } } }, expect: L && [/Сдвиг: 3 вправо, 2 вверх|Сдвиг: 3 вправо, 2 вниз/, /90 %/] },
        { view: 'p5', state: 'G-series', o: { hud: '800x480' } },
        { view: 'p8', state: 'F40 not answered', o: { hud: '480x240' }, expect: L && [/BMW M135i \(F40\)/] },
        { view: 'p8', state: 'US units', o: { values: { units: 'us', clock: '12h' } } },
        // the clock's one line (0.30.0): the car has not said its time; the zone set by hand before differs from the car's
        { view: 'p8', state: 'clock not known', o: { clock: { car: null } }, expect: L && [/^Часы: ждём машину$/] },
        { view: 'p8', state: 'clock: the hand-set zone differs', o: { values: { timeZone: 180 }, clock: { car: 60 } }, expect: L && [/^Часы машины \d\d:\d\d · взять их$/], keysHave: ['clock:adopt'] },
        { view: 'p8', state: 'clock: no clock at all', o: { clock: null }, expect: L && [/^Часы: ждём машину$/] },
        { view: 'p9', state: 'moving', set: (w) => w.engines.forEach((e) => { if (e.hud) e.hud.demoBlocked = () => 'moving'; }), expect: L && [/Остановитесь, чтобы показать демо/] },
        { view: 'p9', state: 'a real BMW warning up (the drive demo)', set: (w) => w.engines.forEach((e) => { if (e.hud) e.hud.demoBlocked = () => (e.id === 'cluster' ? 'real' : null); }), expect: L && [/Сейчас на приборах настоящее сообщение BMW/] },
        { view: 'p9', state: 'playing', set: (w) => w.engines.forEach((e) => { if (e.hud) { e.hud.demoPlaying = () => true; e.hud.demoLeft = () => 42000; } }), expect: L && [/Остановить демо/, /осталось 42 с/] },
        { view: 'p9', state: 'both off', o: { values: { c_on: false, h_on: false } }, expect: L && [/Сначала включите тему на приборах или HUD/, /^Сначала включите тему на приборах$/], noPlay: true, noAlerts: true },
    ], ['800x480', '480x240'].reduce((out, hud) => out.concat([
        // the BMW warnings demo (alerts_demo.js) on the cluster: its states, in both HUD sizes (stand-ins on the engine)
        { view: 'p9', state: 'warnings playing ' + hud, o: { hud }, set: (w) => { const c = eng(w, 'cluster'); c.alertsDemoPlaying = () => true; c.alertsDemoLeft = () => 42000; c.alertsDemoStep = () => ({ i: 2, n: 10, id: 'person' }); },
            expect: L && [/Остановить показ/, /^Идёт на приборах · осталось 42 с$/, /^3 из 10: Пешеход впереди$/] },
        { view: 'p9', state: 'warnings, the longest step ' + hud, o: { hud }, set: (w) => { const c = eng(w, 'cluster'); c.alertsDemoPlaying = () => true; c.alertsDemoLeft = () => 9000; c.alertsDemoStep = () => ({ i: 9, n: 10, id: 'car' }); },
            expect: L && [/^10 из 10: Машина впереди: опасность столкновения$/] },
        { view: 'p9', state: 'warnings while moving ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoBlocked = () => 'moving'; }, expect: L && [/Остановитесь, чтобы показать демо/], noAlerts: true },
        { view: 'p9', state: 'BMW warnings off ' + hud, o: { hud, values: { c_bmwAlerts: false } }, expect: L && [/Включите «Предупреждения BMW внутри темы»/], noAlerts: true },
        { view: 'p9', state: 'a theme without warnings ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoBlocked = () => 'noWidgets'; }, expect: L && [/Тема Track не рисует уведомления BMW — выберите другую/], noAlerts: true },
        { view: 'p9', state: 'a real BMW message ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoBlocked = () => 'real'; }, expect: L && [/Сейчас на приборах настоящее сообщение BMW/], noAlerts: true },
        { view: 'p9', state: 'stopped by a real one ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoEnded = () => ({ why: 'a real BMW warning', at: clock.now() }); }, expect: L && [/Показ остановлен: пришло настоящее сообщение BMW/] },
        { view: 'p9', state: 'stopped as the car moved ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoEnded = () => ({ why: 'the car moved', at: clock.now() }); }, expect: L && [/Показ остановлен: машина поехала/] },
        { view: 'p9', state: 'cluster theme off ' + hud, o: { hud, values: { c_on: false } }, expect: L && [/^Сначала включите тему на приборах$/], noAlerts: true },
        { view: 'p9', state: 'no cluster engine ' + hud, o: { hud, noCluster: true }, expect: L && [/Приборы не запустились — подробности: «Ещё» › «Проверки»/], noAlerts: true },
        // why it can't start (hud.js alertsDemoBlocked), each in the page's words (2 lines at most, nothing cut)
        { view: 'p9', state: 'warnings, the lever not in P ' + hud, o: { hud, lever: 'D' }, expect: L && [/^Поставьте рычаг в P и остановитесь$/], noAlerts: true },
        { view: 'p9', state: 'warnings, no lever from the car ' + hud, o: { hud, lever: null }, expect: L && [/^Поставьте рычаг в P и остановитесь$/], noAlerts: true },
        { view: 'p9', state: 'warnings, the cluster taken ' + hud, o: { hud }, set: (w) => { toClient(eng(w, 'cluster').client, { ev: 'target', target: 'panel', state: 'parked', holder: 'foreign', reason: 'parked behind foreign' }); },
            expect: L && [/Приборы заняты: «Карты на приборах», другое приложение или BMW/], noAlerts: true },
        { view: 'p9', state: 'warnings, not drawing yet ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoBlocked = () => 'notready'; }, expect: L && [/^Приборы ещё не рисуют$/], noAlerts: true },
        { view: 'p9', state: 'warnings, no DEMO tag ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoBlocked = () => 'notag'; }, expect: L && [/^Приборы сейчас не могут показать метку DEMO$/], noAlerts: true },
        { view: 'p9', state: 'warnings, no cluster at all ' + hud, o: { hud, pageEngines: ['hud'] }, expect: L && [/^Уведомления BMW показываются только на приборах$/], noAlerts: true },
    ]).concat([
        // why it stopped by itself (alerts_demo.js ended().key), in the page's words
        ['notP', /Показ остановлен: рычаг вышел из P/], ['off', /Показ остановлен: тема на приборах выключилась/],
        ['held', /Показ остановлен: приборы заняло другое приложение или BMW/], ['notready', /Показ остановлен: приборы перестали рисовать/],
        ['noWidgets', /Показ остановлен: эта тема не рисует уведомления BMW/], ['notag', /Показ остановлен: метка DEMO пропала с приборов/],
        ['alertsOff', /Показ остановлен: «Предупреждения BMW внутри темы» выключены/], ['rebuild', /Показ остановлен: тема сменилась — запустите снова/],
    ].map((k) => ({ view: 'p9', state: 'stopped: ' + k[0] + ' ' + hud, o: { hud }, set: (w) => { eng(w, 'cluster').alertsDemoEnded = () => ({ why: k[0], key: k[0], at: Date.now(), ago: 1000 }); }, expect: L && [k[1]] }))), []), [
        { view: 'p10', state: 'mirror waiting', pre: mirror({ grab: { state: 'waiting' } }), after: noMirror },
        { view: 'p10', state: 'mirror running', pre: mirror({ busy: { op: 'stream', step: 'grab 2/3' }, grab: { state: 'running' } }), after: noMirror },
        { view: 'p10', state: 'mirror done', pre: mirror({ grab: { state: 'done', jpeg: { bytes: 41000, w: 1088, h: 480, ms: 61 }, stream: [{ name: 'a', geo: '1088x480', fps: 10, fpsMeas: 9.8, cpu: { grabber: 12, node: 3, winston: 1, system: 20 }, tempBefore: 51, tempAfter: 53 }] }, carplay: { screen: 'map' } }), after: noMirror },
        { view: 'p10', state: 'probes on', o: { hud: '480x240', probe: 1 } },
        { view: 'badge', state: 'series X', press: [/^X$/], keys: ['series:X'] },
        { view: 'badge', state: 'M135i set', o: { values: { c_badge: 'M135i' } } },
        { view: 'details', state: 'byMode, F-series', o: { hud: '480x240', probe: 1 }, dev: true },
    ], recStates(L));
    for (const st of S) {
        let w;
        try {
            if (st.pre) st.pre();
            w = await makeWorld(Object.assign({ name: lang + ' ' + st.view + ' ' + st.state, lang }, st.o));
            if (!w.page) continue;
            if (st.set) st.set(w);
            await clock.tick(1100);
            let s = await open(w, st.view);
            const where = lang + ' ' + st.view + ' [' + st.state + ']';
            for (let k = 0; k < (st.keys || []).length; k++) {
                let i = s.keys.indexOf(st.keys[k]);
                if (i < 0 && st.press && L) i = find(s, st.press[k]);
                if (i < 0) { issue('views', where, 'no target ' + st.keys[k]); break; }
                s = await pressAt(w, s, i);
            }
            checkFrame(s, { view: st.view, state: st.state, dev: st.dev });
            (st.expect || []).forEach((re) => { if (!s.has(re)) issue('words', where, 'no ' + re); });
            (st.keysHave || []).forEach((k) => { if (s.keys.indexOf(k) < 0) issue('views', where, 'no target ' + k); });
            if (st.noPlay && s.keys.indexOf('demo:play') >= 0) issue('words', where, '"Показать демо" can be pressed with both displays off (hud.js demoBlocked / _demoModes ignore on = false)');
            if (st.noAlerts && s.keys.indexOf('demo:alerts') >= 0) issue('words', where, '"Показать уведомления BMW" can be pressed though it can\'t start (hud.js alertsDemoBlocked)');
            if (st.view === 'p9' && !st.noAlerts && !/no cluster/.test(st.state) && s.keys.indexOf('demo:alerts') < 0) issue('views', where, 'no target demo:alerts');
            if (st.view === 'p2' && /Dyno/.test(st.state) && w.lang === 'ru') {
                const cells = s.keys.filter((k) => /^slot:/.test(k)).length;
                if (cells !== 13) issue('words', where, cells + ' cells (Dyno has 13)');
            }
            if (st.view === 'p2' && /^Track/.test(st.state) && w.lang === 'ru') {
                const cells = s.keys.filter((k) => /^slot:/.test(k)).length;
                if (cells !== 6) issue('words', where, cells + ' cells (Track has 6 since 0.27.0)');
                if (!s.has(/правый блок, в середине справа/)) issue('words', where, 'no "правый блок, в середине справа" (cell 5)');
            }
            if (st.view === 'p2' && /, page \d/.test(st.state)) {
                // every sensor of the group on some page, none twice: the page shows its share and the turn row
                const n = +/page (\d)/.exec(st.state)[1], sens = s.keys.filter((k) => /^sensor:/.test(k));
                if (!sens.length || s.keys.indexOf('sensors:more') < 0) issue('views', where, 'page ' + n + ': ' + sens.length + ' sensors, turn row ' + (s.keys.indexOf('sensors:more') >= 0));
                if (L && /Engine, page 3/.test(st.state) && !s.has(/В начало списка/)) issue('words', where, 'the last page has no "В начало списка"');
                if (L && /page 2/.test(st.state) && /Engine/.test(st.state) && !s.has(/Ещё датчики/)) issue('words', where, 'page 2 of 3 has no "Ещё датчики"');
            }
        } catch (e) { issue('views', lang + ' ' + st.view + ' [' + st.state + ']', e.message.split('\n')[0]); }
        if (st.after) st.after(w);
    }
}

/**
 * More > Recorder in each state (design 8.3, R6), for viewStates: the generic checks on each, and its Russian words.
 * up: the upload's states, each with its line; amber where the design says so (checked in recorderPage).
 */
const REC_UP = [
    ['none', /^Отправка недоступна$/], ['noserver', /^Сервер не задан — поездки ждут на флеше$/], ['offline', /^Нет интернета — отправлю, когда появится$/],
    ['hotspot', /^Хотспот не найден: Store › Wi-Fi › Поиск$/], ['notrouted', /^Интернет есть, но не для Cat Clusters — обновите его в Store$/],
    ['clock', /^Жду точное время$/], ['dns', /^Не нахожу rec\.example\.ru$/], ['tls', /^Сертификат сервера не подошёл$/],
    ['refused', /^Сервер не принял машину$/], ['full', /^На сервере нет места$/], ['pairing', /^Ждёт подтверждения на сервере$/],
    ['sending', /^Отправляю… 1 из 3$/], ['retry', /^Ошибка сервера 502 — повторю позже$/], ['idle', /^Всё отправлено · (сегодня|вчера) в \d\d:\d\d$|^Всё отправлено · \d\d\.\d\d в \d\d:\d\d$/],
];
function recStates(L) {
    const on = { recOn: true };
    const st = (state, rec, values, expect, extra) => Object.assign({ view: 'p11', state: 'recorder ' + state, o: { values: values || on, rec }, expect: L && expect }, extra);
    return [
        st('off', null, {}, [/^Не пишет$/]),
        st('waiting for the car', (v) => { v.rec = 'wait'; }, on, [/^Ждёт машину$/]),
        st('recording', (v) => { v.rec = 'rec'; v.trip = { id: '20261215-083012-3f9a', startUtc: Date.now() - 754000, secs: 754 }; }, on, [/^Пишет · 12:34$/]),
        st('recording an hour', (v) => { v.rec = 'rec'; v.trip = { id: 't0123456789ab', startUtc: null, secs: 3729 }; }, on, [/^Пишет · 1:02:09$/]),
        st('no space', (v) => { v.rec = 'error'; v.why = 'no_space'; }, on, [/^Не могу записать: нет места$/]),
        st('flash error', (v) => { v.rec = 'error'; v.why = 'write'; }, on, [/^Не могу записать: ошибка флеша$/]),
        st('the ring full', (v) => { v.rec = 'rec'; v.full = true; v.trip = { id: 't0123456789ab', secs: 5 }; }, on, [/^Флеш заполнен — стираю старые неотправленные поездки$/]),
        st('autoStart off', (v) => { v.rec = 'wait'; v.autoStart = false; }, { recOn: true, autoStart: false }, [/Пишет, только пока Cat Clusters открыт: включите «Запускать вместе с машиной»/]),
        st('no GPS', (v) => { v.rec = 'wait'; v.gps = 'none'; }, on, [/^GPS от машины не приходит — пишу без него$/]),
        st('everything at once', (v) => { v.rec = 'rec'; v.full = true; v.gps = 'none'; v.autoStart = false; v.trip = { id: 't0123456789ab', secs: 61 }; Object.assign(v.store, { trips: 1, segs: 1 }); Object.assign(v.up, { state: 'pairing', code: '482193', paired: false }); },
            { recOn: true, autoStart: false }, [/^Пишет · 1:01$/, /Флеш заполнен/, /Пишет, только пока Cat Clusters открыт/, /GPS от машины не приходит/, /^482 193$/, /· 1 поездка$/]),
        st('the flash empty', (v) => { Object.assign(v.store, { bytes: 0, trips: 0, segs: 0, unsentSegs: 0, lastSentAt: null }); v.up.state = 'idle'; v.up.lastAt = null; }, on, [/На флеше: 0,0 из 32,0 МБ · 0 поездок/, /^Нечего отправлять$/]),
        st('pairing, the code', (v) => { Object.assign(v.up, { state: 'pairing', code: '482193', paired: false }); }, on,
            [/^КОД ДЛЯ СЕРВЕРА$/, /^482 193$/, /Откройте rec\.example\.ru на телефоне и нажмите «Принять» рядом с этим кодом/]),
        st('pairing, no code yet', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false }); }, on, [/Откройте rec\.example\.ru на телефоне и нажмите «Открыть сопряжение» — код появится здесь/]),
        st('pairing, the window closed, a path', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false, why: 'closed', url: 'rec.example.ru:8443/cc' }); }, on,
            [/Откройте rec\.example\.ru:8443\/cc на телефоне и нажмите «Открыть сопряжение» — код появится здесь/]),
        st('pairing off on the server', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false, why: 'off' }); }, on, [/^Сервер не принимает новые машины$/]),
        st('pairing, the server errs', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false, why: 'error', http: 404 }); }, on,
            [/^Ошибка сервера 404 — повторю позже$/, /Проверьте адрес: только имя сайта, например rec\.example\.com/]),
        st('pairing, no answer', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false, why: 'error', http: null }); }, on, [/^Сервер не отвечает — повторю позже$/, /Проверьте адрес/]),
        st('pairing, too many waiting', (v) => { Object.assign(v.up, { state: 'pairing', code: null, paired: false, why: 'busy', http: 429 }); }, on,
            [/^На сервере слишком много запросов$/, /Отклоните лишние на странице «Машины и сопряжение»/]),
        st('offline, not paired', (v) => { Object.assign(v.up, { state: 'offline', paired: false }); }, on, [/Код появится, когда у iDrive будет интернет/]),
        st('retry, no answer', (v) => { Object.assign(v.up, { state: 'retry', http: null }); }, on, [/^Сервер не отвечает — повторю позже$/]),
        st('refused: connect again', (v) => { v.up.state = 'refused'; v.up.http = 401; }, on, [/^Сервер не принял машину$/, /^Подключить заново$/]),
        st('no recorder', null, on, [/^Самописец не запустился$/, /^Отправка недоступна$/], { o: { values: on, recorder: null } }),
    ].concat(REC_UP.map((u) => st('up ' + u[0], (v) => {
        v.up.state = u[0];
        if (u[0] === 'noserver') { v.up.host = null; v.up.paired = false; }
        if (u[0] === 'retry') v.up.http = 502;
        if (u[0] === 'idle') v.store.unsentSegs = 0;
    }, on, [u[1]])));
}

/* ---------------- check 7: ‹ ›, the switches, the gallery ---------------- */

async function arrowsAndSwitches(lang) {
    const w = await makeWorld({ name: lang + ' arrows', lang, hud: '480x240' });
    if (!w.page) return;
    const cycleOf = (key, out) => optionLabels(key).length && APP_JSON.settings.find((x) => x.key === key).options.map((o) => o[0]).filter((v) => out.indexOf(v) < 0);
    const CYC = { c: cycleOf('c_hudLayout', ['off', 'grid', 'mapcal']), h: cycleOf('h_hudLayout', ['off', 'grid', 'wincal']) };
    for (const card of ['c', 'h']) {
        const key = card + '_hudLayout', list = CYC[card], what = lang + ' ' + (card === 'c' ? 'cluster' : 'HUD') + ' card';
        let s = await goMain(w), m = classifyMain(s, w);
        if (m[card].next === undefined || m[card].prev === undefined) { fail(what + ': ‹ ›', 'no two arrow targets on the card (' + m.order.join(' ') + ')'); continue; }
        const start = w.store.get(key), seen = [];
        for (let i = 0; i < list.length; i++) {
            s = await pressAt(w, s, m[card].next); m = classifyMain(s, w);
            seen.push(w.store.get(key));
            if (m[card].next === undefined) break;
        }
        const exp = list.map((_, i) => list[(list.indexOf(start) + 1 + i) % list.length]);
        ok(JSON.stringify(seen) === JSON.stringify(exp), what + ': › goes round the ' + list.length + ' ' + (card === 'c' ? 'themes' : 'layouts') + ' in order, without off and calibrations', 'got ' + seen.join(' '));
        s = await pressAt(w, s, m[card].prev);
        ok(w.store.get(key) === list[(list.indexOf(start) - 1 + list.length) % list.length], what + ': ‹ goes back one (and round)', w.store.get(key));
        // from a calibration (set elsewhere): › gives a theme
        w.store.set(key, card === 'c' ? 'grid' : 'wincal');
        s = await frame(w); m = classifyMain(s, w);
        if (m[card].next !== undefined) { s = await pressAt(w, s, m[card].next); ok(list.indexOf(w.store.get(key)) >= 0, what + ': › from a calibration gives a theme', w.store.get(key)); }
        w.store.set(key, start);
        // the drive mode's key while it changes with the drive mode (lookKey)
        const eng = w.engines.find((e) => e.id === (card === 'c' ? 'cluster' : 'hud')).hud;
        w.store.set(card + '_byMode', true);
        eng.driveMode = 'sport';
        s = await frame(w); m = classifyMain(s, w);
        const sport0 = w.store.get(card + '_inSport'), plain0 = w.store.get(key);
        if (m[card].next !== undefined) {
            s = await pressAt(w, s, m[card].next);
            ok(w.store.get(card + '_inSport') !== sport0 && w.store.get(key) === plain0, what + ': with "change with the drive mode" in SPORT, › writes ' + card + '_inSport (lookKey)',
                card + '_inSport ' + sport0 + ' -> ' + w.store.get(card + '_inSport') + ', ' + key + ' ' + plain0 + ' -> ' + w.store.get(key));
        }
        eng.driveMode = null;
        w.store.set(card + '_byMode', card === 'c');
        w.store.set(card + '_inSport', sport0);
        w.store.set(key, start);
        // the switch: c_on / h_on
        const onKey = card + '_on';
        if (!w.store.item(onKey)) { fail(what + ': switch', 'app.json has no ' + onKey); continue; }
        s = await frame(w); m = classifyMain(s, w);
        if (m[card].toggle === undefined) { fail(what + ': switch', 'no switch target on the card'); continue; }
        const on0 = w.store.get(onKey);
        s = await pressAt(w, s, m[card].toggle); m = classifyMain(s, w);
        ok(w.store.get(onKey) === !on0, what + ': the switch writes ' + onKey, on0 + ' -> ' + w.store.get(onKey));
        ok(m[card].prev === undefined && m[card].next === undefined, what + ': off, ‹ › are gone (not in the controller\'s ring)', m.order.join(' '));
        if (lang === 'ru') ok(s.has(card === 'c' ? /Штатные приборы BMW/ : /Штатный HUD BMW/) && s.has(/Включите, чтобы показать (тему|раскладку)/), what + ': off shows BMW\'s own and "Включите, чтобы показать тему"');
        // a pick in the gallery turns it on: the picture opens it (or, when the picture is no target while off, opened while on)
        let g;
        if (m[card].pic !== undefined) g = await pressAt(w, s, m[card].pic);
        else {
            w.store.set(onKey, true); s = await frame(w); m = classifyMain(s, w);
            g = await pressAt(w, s, m[card].pic);
            w.store.set(onKey, false); g = await frame(w);
        }
        const pick = list[(list.indexOf(start) + 3) % list.length];
        const name = (APP_JSON.settings.find((x) => x.key === key).options.find((o) => o[0] === pick) || [])[1];
        const ci = find(g, new RegExp('^' + String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'), { keys: false });
        if (ci < 0) { fail(what + ': gallery pick', 'no card "' + name + '" in the gallery'); continue; }
        const after = await pressAt(w, g, ci);
        ok(w.store.get(onKey) === true && w.store.get(key) === pick, what + ': a pick in the gallery sets ' + key + ' and turns ' + onKey + ' on', key + ' ' + w.store.get(key) + ', ' + onKey + ' ' + w.store.get(onKey));
        ok(classifyMain(after, w).more >= 0, what + ': the pick closes the gallery (back on the main screen)');
        w.store.set(key, start);
    }
}

/**
 * Calibration keeps the display's own theme keys and gives them back: "Убрать калибровку", and leaving it on the page
 * another way (› on the main screen, a pick in the gallery, the switch) puts the drive-mode switch back as it was and
 * forgets them, so a later "Убрать калибровку" never takes back a theme chosen since.
 */
async function calibrationKeys() {
    const T = 'calibration';
    const w = await makeWorld({ name: 'calibration keys', lang: 'ru', hud: '480x240', values: { c_byMode: true, c_hudLayout: 'track', c_on: true } });
    if (!w.page) return;
    const st = () => 'byMode ' + w.store.get('c_byMode') + ', hudLayout ' + w.store.get('c_hudLayout') + ', on ' + w.store.get('c_on') + ', calPrev ' + JSON.stringify(w.page.status.get('calPrev'));
    const cal = async (key) => { let s = await open(w, 'calibration'); s = await pressKey(w, s, key); return s; };
    await cal('cal:cluster:grid');
    ok(w.store.get('c_byMode') === false && w.store.get('c_hudLayout') === 'grid' && w.store.get('c_on') === true, T + ': "Сетка на приборах": the grid alone (byMode off for it)', st());
    let s = await goMain(w);
    s = await pressKey(w, s, 'next:cluster');
    ok(w.store.get('c_byMode') === true && w.store.get('c_hudLayout') === 'track' && !w.page.status.get('calPrev'), T + ': › on the main screen from a calibration: the theme and "change with the drive mode" from before it, nothing kept', st());
    s = await pressKey(w, s, 'gallery:cluster');
    s = await pressKey(w, s, 'look:gt3');
    await cal('cal:cluster:mapcal');
    s = await open(w, 'calibration');
    s = await pressKey(w, s, 'cal:off');
    ok(w.store.get('c_hudLayout') === 'gt3' && w.store.get('c_byMode') === true, T + ': GT3 picked after a calibration left by ›; calibrate again and "Убрать калибровку": GT3 and byMode as before it', st());
    // a pick in the gallery from a calibration: byMode back, the pick where the arrows write now
    await cal('cal:cluster:grid');
    s = await goMain(w);
    s = await pressKey(w, s, 'gallery:cluster');
    s = await pressKey(w, s, 'look:m');
    ok(w.store.get('c_byMode') === true && w.store.get('c_hudLayout') === 'm' && !w.page.status.get('calPrev'), T + ': a pick in the gallery from a calibration: byMode back, the pick set, nothing kept', st());
    // two displays: one left by its switch, "Убрать калибровку" puts back only the other
    await cal('cal:cluster:grid');
    await cal('cal:hud:wincal');
    const h0 = 'h_hudLayout';
    s = await goMain(w);
    s = await pressKey(w, s, 'on:cluster');
    ok(w.store.get('c_on') === false && w.store.get('c_hudLayout') === 'm' && w.store.get('c_byMode') === true, T + ': the cluster switch off in a calibration: its own theme back (it shows when on again)', st());
    s = await open(w, 'calibration');
    s = await pressKey(w, s, 'cal:off');
    ok(w.store.get('c_on') === false && w.store.get('c_hudLayout') === 'm' && w.store.get(h0) !== 'wincal' && !w.page.status.get('calPrev'),
        T + ': "Убрать калибровку" then: the HUD back, the cluster as the driver left it', st() + ', ' + h0 + ' ' + w.store.get(h0));
}

/* ---------------- states of the main screen (spec 3.1, 3.2) ---------------- */

const WAZE_CODES = ['off', 'notRunning', 'unsupported', 'wazeOff', 'waitCluster', 'update', 'updateWaze', 'busy', 'noLink', 'moving', 'showing', 'other', 'waitTheme', 'waitDraw', 'waiting', 'waitMap', 'streamLost', 'frozen', 'error'];
function eng(w, id) { const e = w.engines.find((x) => x.id === id); return e && e.hud; }

async function states(lang) {
    const L = lang === 'ru';
    const S = [
        { state: 'default', o: {}, expect: L && [/Всё работает/] },
        { state: 'cluster off', o: { values: { c_on: false } }, expect: L && [/Штатные приборы BMW/] },
        { state: 'HUD off', o: { values: { h_on: false } }, expect: L && [/Штатный HUD BMW/] },
        { state: 'both off', o: { values: { c_on: false, h_on: false } }, expect: L && [/Показываются штатные приборы и HUD BMW/] },
        { state: 'by mode, SPORT differs', o: { values: { c_inSport: 'gt3' } }, set: (w) => { eng(w, 'cluster').driveMode = 'sport'; eng(w, 'cluster')._rebuild(); }, expect: L && [/для режима SPORT/] },
        { state: 'by mode, off in SPORT', o: { values: { c_inSport: 'off' } }, set: (w) => { eng(w, 'cluster').driveMode = 'sport'; eng(w, 'cluster')._rebuild(); }, expect: L && [/в режиме SPORT/] },
        { state: 'no cluster engine', o: { noCluster: true }, expect: L && [/Приборы не запустились/] },
        { state: 'no HUD engine', o: { noHud: true }, expect: L && [/HUD не запустился/] },
        { state: 'connecting', o: { noRender: true }, expect: L && [/Подключаюсь к приборам/] },
        { state: 'no cluster-render', o: { noRender: true }, pre: () => { try { fs.unlinkSync(process.env.HUD_CLUSTER_SOCKET); } catch (e) { /* gone */ } }, after: () => fs.writeFileSync(process.env.HUD_CLUSTER_SOCKET, ''), expect: L && [/Не найден Cluster renderer/] },
        { state: 'cluster yielded', o: {}, set: (w) => { eng(w, 'cluster').screen.yielded = true; }, expect: L && [/Экран занят HUD/] },
        { state: 'HUD claimed by Redline', o: {}, set: (w) => { const h = eng(w, 'hud'); h.claimBy = 'redline'; h._rebuild(); }, expect: L && [/HUD занят приложением Redline/] },
        { state: 'car off', o: {}, set: (w) => { w.engines.forEach((e) => { if (e.hud) { e.hud.vehHeld = true; e.hud.activeName = 'off'; e.hud.vstate.hold = () => true; } }); }, expect: L && [/Машина выключена/] },
        { state: 'HUD problem', o: {}, set: (w) => { const h = eng(w, 'hud'); h.problem = 'layout "daily": bad'; h._status(); }, expect: L && [/Ошибка на HUD/] },
        { state: 'demo plays', o: {}, set: (w) => { w.engines.forEach((e) => { if (e.hud) { e.hud.demoPlaying = () => true; e.hud.demoLeft = () => 42000; const d = e.hud.car.data.bind(e.hud.car); e.hud.car.data = () => Object.assign(d(), { demo: true, demoShow: true }); } }); }, expect: L && [/Идёт демо · осталось 42 с/], chip: L ? 'ДЕМО' : 'DEMO' },
        { state: 'demo data', o: {}, set: (w) => { w.engines.forEach((e) => { if (e.hud) { const d = e.hud.car.data.bind(e.hud.car); e.hud.car.data = () => Object.assign(d(), { demo: true }); } }); }, chip: L ? 'ДЕМО-ДАННЫЕ' : 'DEMO DATA' },
        // the BMW warnings demo (alerts_demo.js) runs on the car's own data: the chip says DEMO all the same
        { state: 'BMW warnings demo plays', o: {}, set: (w) => { const c = eng(w, 'cluster'); c.alertsDemoPlaying = () => true; c.alertsDemoLeft = () => 42000; }, expect: L && [/Показ уведомлений · осталось 42 с/], chip: L ? 'ДЕМО' : 'DEMO' },
        { state: 'BMW warnings demo plays, F-series', o: { hud: '480x240', values: { tankLitres: 50, engineNm: 450, engineKw: 225, c_badge: 'M135i' }, files: { 'panel/checks.json': { onMigrated: '2026-12-01T00:00:00.000Z', f40Asked: '2026-12-13T00:00:00.000Z', f40EngineAsked: '2026-12-13T00:00:00.000Z' } } },
            set: (w) => { const c = eng(w, 'cluster'); c.alertsDemoPlaying = () => true; c.alertsDemoLeft = () => 42000; }, expect: L && [/Показ уведомлений · осталось 42 с/], chip: L ? 'ДЕМО' : 'DEMO' },
        { state: 'F-series, tasks', o: { hud: '480x240', probe: 1 }, expect: L && [/Опыт с HUD ждёт вас: только на стоянке, рычаг в P/, /ещё 1/], task: true, press: L && /МЕСТО НА HUD НАД СКОРОСТЬЮ/i },
        { state: 'T4 alone', o: { hud: '480x240' }, expect: L && [/Это BMW M135i \(F40\)\? Подставить бак, шильдик, мотор и отсечку/], task: true, press: L && /Поставлю бак 50 л/ },
        // answered before 0.27.0 (tank and badge only): asked once more while the engine is still the B58's
        { state: 'T4 again for the engine', o: { hud: '480x240', values: { tankLitres: 50, c_badge: 'M135i' }, files: { 'panel/checks.json': { onMigrated: '2026-12-01T00:00:00.000Z', f40Asked: '2026-12-13T00:00:00.000Z' } } }, expect: L && [/Подставить бак, шильдик, мотор и отсечку/], task: true, press: L && /мотор 450 Н·м и 225 кВт и отсечку 6 500 об\/мин/ },
        { state: 'T4 answered with the engine', o: { hud: '480x240', values: { tankLitres: 50, c_badge: 'M135i', engineNm: 450, engineKw: 225 }, files: { 'panel/checks.json': { onMigrated: '2026-12-01T00:00:00.000Z', f40Asked: '2026-12-13T00:00:00.000Z' } } }, expect: L && [/Всё работает/] },
        { state: 'HUD put back in the middle', o: { files: { 'hud/hud_size.json': { seen: ['800x480', '480x240'], last: '480x240', reset: '2026-12-13T10:00:00.000Z' } }, hud: '480x240', values: { tankLitres: 50 } }, expect: L && [/Проверьте, где HUD на стекле: его вернули в центр/], task: true, press: L && /Размер/, gone: L && /Проверьте, где HUD/ },
        { state: 'mirror test pending', o: {}, set: () => fs.writeFileSync(process.env.MIRROR_STATUS, JSON.stringify({ version: '0.2.0', at: clock.now(), socket: true, grab: { state: 'waiting' } })),
            after: () => { try { fs.unlinkSync(process.env.MIRROR_STATUS); } catch (e) { /* gone */ } }, expect: L && [/Нужна одна проверка: карта CarPlay, 3 минуты на стоянке/], task: true, press: L && /ЗЕРКАЛО КАРТЫ CARPLAY/i },
        { state: 'mirror helper missing', o: {}, expect: L && [/Всё работает/] },
        { state: 'map in Minimal', o: { values: { c_mapInTheme: true, c_hudLayout: 'minimal', c_byMode: false } }, expect: L && [/в теме Minimal нет окна для карты/] },
    ].concat(WAZE_CODES.map((code) => ({ state: 'map ' + code, o: { values: { c_mapInTheme: true } },
        set: (w) => { const c = eng(w, 'cluster'); c.waze.info = () => ({ text: 'Waze says ' + code, up: code === 'showing', ok: ['off', 'moving', 'showing', 'waitCluster', 'waitTheme', 'waitDraw', 'waiting', 'waitMap'].indexOf(code) >= 0, code }); c._status(); } })));
    for (const st of S) {
        let w;
        try {
            if (st.pre) st.pre();
            w = await makeWorld(Object.assign({ name: lang + ' ' + st.state, lang }, st.o));
            if (!w.page) continue;
            if (st.set) st.set(w);
            await clock.tick(1100);
            const s = await frame(w);
            checkFrame(s, { view: 'main', state: st.state, fits508: true });
            mainChecks(w, s, st.state);
            const where = lang + ' main [' + st.state + ']';
            (st.expect || []).forEach((re) => { if (!s.has(re)) issue('words', where, 'no ' + re + ' (status: ' + clip(statusOf(s)) + ')'); });
            if (st.chip && !(s.tabs && s.tabs.badges || []).some((b) => b.text === st.chip)) issue('words', where, 'no header chip ' + st.chip + ' (' + JSON.stringify(s.tabs && s.tabs.badges) + ')');
            if (st.task && classifyMain(s, w).task < 0) issue('main', where, 'the task is no target');
            if (st.task && st.press && classifyMain(s, w).task >= 0) {
                const s2 = await pressAt(w, s, classifyMain(s, w).task);
                if (!s2.has(st.press)) issue('words', where, 'pressing the task shows no ' + st.press + ' (shows: ' + clip(s2.all.slice(0, 6).join(' / '), 160) + ')');
                if (st.gone) {
                    const s3 = await goMain(w);
                    if (s3.has(st.gone)) issue('words', where, 'the task stays after its view was opened');
                }
            }
            if (st.state === 'default' && classifyMain(s, w).task >= 0) info(where, 'a task shows by default: ' + clip(statusOf(s)));
            if (/^map /.test(st.state) && L && !s.has(/^Карта$/)) issue('words', where, 'no «Карта» (0.32: the map\'s card where «Карта в теме» was)');
        } catch (e) { issue('views', lang + ' ' + st.state, e.message.split('\n')[0]); }
        if (st.after) st.after(w);
    }
    // T4: the F40 question sets the tank, the badge, the engine's peaks and (from the default 7,000 only) the cut-off
    if (lang === 'ru') {
        const w = await makeWorld({ name: 'ru T4', lang, hud: '480x240' });
        try {
            let s = await frame(w);
            const t = classifyMain(s, w).task;
            if (t < 0 || !/M135i/.test(s.label(t))) fail('ru T4 "Это BMW M135i (F40)?"', 'no such task on a 480x240 HUD with a 65 L tank and no badge (status: ' + clip(statusOf(s)) + ')');
            else {
                s = await pressAt(w, s, t);
                if (!s.has(/Поставлю бак 50 л, шильдик M135i, мотор 450 Н·м и 225 кВт и отсечку 6 500 об\/мин/)) issue('words', 'ru T4 question', 'no "Поставлю бак 50 л, шильдик M135i, мотор 450 Н·м и 225 кВт и отсечку 6 500 об/мин..."');
                s = await press(w, s, /Да, подставить/);
                const got = () => 'tank ' + w.store.get('tankLitres') + ', badge ' + w.store.get('c_badge') + ', engine ' + w.store.get('engineNm') + ' Nm / ' + w.store.get('engineKw') + ' kW, redline ' + w.store.get('redline');
                ok(w.store.get('tankLitres') === 50 && w.store.get('c_badge') === 'M135i' && w.store.get('engineNm') === 450 && w.store.get('engineKw') === 225 && w.store.get('redline') === 6500,
                    'ru T4 "Да, подставить": tank 50 L, badge M135i, engine 450 Nm / 225 kW, cut-off 6,500 (from the default 7,000)', got());
                s = await frame(w);
                ok(!/M135i/.test(statusOf(s)), 'ru T4 gone once answered', statusOf(s));
                // the P8 row shows the engine now: "Двигатель 450 Н·м · 225 кВт"
                s = await open(w, 'p8');
                ok(s.has(/450 Н·м · 225 кВт/), 'ru P8 "Двигатель": 450 Н·м · 225 кВт after the F40 question', clip(s.all.join(' / '), 200));
            }
        } catch (e) { fail('ru T4', e.message); }
        // a cut-off the driver picked stays (only the default 7,000 becomes 6,500)
        const w2 = await makeWorld({ name: 'ru T4 own cut-off', lang, hud: '480x240', values: { redline: 7500 } });
        try {
            let s = await frame(w2);
            const t = classifyMain(s, w2).task;
            if (t < 0) fail('ru T4 own cut-off', 'no task (status: ' + clip(statusOf(s)) + ')');
            else {
                s = await pressAt(w2, s, t);
                if (!s.has(/Отсечка остаётся 7 500 об\/мин/)) issue('words', 'ru T4 own cut-off', 'no "Отсечка остаётся 7 500 об/мин"');
                s = await press(w2, s, /Да, подставить/);
                ok(w2.store.get('redline') === 7500 && w2.store.get('engineNm') === 450, 'ru T4 with a cut-off of its own: the cut-off stays 7,500, the engine 450 Nm', 'redline ' + w2.store.get('redline') + ', engine ' + w2.store.get('engineNm'));
            }
        } catch (e) { fail('ru T4', e.message); }
        // 0.27.0: Track's three cells became six (1-3 the old rows): a pick stays in its cell, a new cell that would show
        // it twice gets what the pick had replaced (cell 3 intake: cell 4, intake by default, shows boost), once
        try {
            const w3 = await makeWorld({ name: 'ru track6', lang, files: { 'panel/slots.json': { track: { 3: 'intake' } } } });
            const h = eng(w3, 'cluster'), sl = h.slotsOf('track'), at = (id) => (h.slotSensor('track', id, sl, true) || {}).id;
            const got = sl.map((x) => x.id + ' ' + at(x.id)).join(', ');
            ok(sl.length === 6 && at('3') === 'intake' && at('4') === 'boost' && at('5') === 'gearboxOil' && at('6') === 'rearAxleTemp',
                'Track six cells: a pick of before 0.27.0 stays (cell 3 intake), new cell 4 shows boost, not intake twice', got);
            const w4 = await makeWorld({ name: 'ru track6 again', lang, dir: w3.dir });
            const h4 = eng(w4, 'cluster');
            h4.setSlot('track', '4', null);
            const w5 = await makeWorld({ name: 'ru track6 third', lang, dir: w3.dir });
            const h5 = eng(w5, 'cluster'), at5 = (h5.slotSensor('track', '4', h5.slotsOf('track'), true) || {}).id;
            ok(at5 === 'intake', 'Track six cells: the move runs once (cell 4 put back stays intake at the next start)', 'cell 4 ' + at5);
        } catch (e) { fail('Track six cells', e.message); }
    }
}
function statusOf(s) { return s.texts.filter((t) => !t.frame && t.y > 50 && t.y <= 100).map((t) => t.s).join(' '); }

/* ---------------- check 9: the software path ---------------- */

async function softwarePath(lang) {
    const w = await makeWorld({ name: lang + ' software', lang, path: 'soft' });
    if (!w.page) return;
    let s = await frame(w);
    checkFrame(s, { view: 'main', state: 'software path', fits508: true });
    const m = classifyMain(s, w);
    ok(m.c.toggle === undefined && m.h.toggle === undefined && !m.c.arrows.length && !m.h.arrows.length, lang + ' software path: no arrows or switches as targets', m.order.join(' '));
    ok(lang === 'ru' ? s.has(/^Изменить: /) : s.has(/All settings/), lang + ' software path: the line about the "All settings" button', s.all.filter((x) => /Изменить|settings/i.test(x)).join(' / ') || 'none');
    if (lang === 'ru') ok(!s.has(/^Ещё$/) && !s.has(/Нужна одна проверка|Опыт с HUD/), 'ru software path: no "Ещё" and no tasks');
    // a view open on the GPU, then the renderer goes: the main screen
    w.path = 'gpu';
    try {
        await open(w, 'more');
        w.path = 'soft';
        s = await frame(w);
        ok(!s.has(lang === 'ru' ? /Темы по режимам/ : /^$/) && classifyMain(s, w).order.indexOf('more') < 0 || lang !== 'ru', lang + ' software path: only the main screen, also when "More" was open');
    } catch (e) { issue('views', lang + ' software path', e.message); }
    ok(w.hidden.indexOf('BTN_SETTINGS') >= 0, lang + ': the kit\'s Settings tab hidden on the page (ctx.hideButton BTN_SETTINGS, K3)', 'hidden: ' + w.hidden.join(','));
    ok(!w.clicks.BTN_PAGE, lang + ': no BTN_PAGE handler (the button is gone)');
}

/* ---------------- check 11: the one-time "on" migration (spec 3.8) ---------------- */

async function migration() {
    const cases = [
        { name: 'cluster byMode off + off', values: { c_byMode: false, c_hudLayout: 'off' }, want: { c_on: false, c_hudLayout: 'track' } },
        { name: 'HUD byMode off + off', values: { h_byMode: false, h_hudLayout: 'off' }, want: { h_on: false, h_hudLayout: 'daily' } },
        { name: 'cluster byMode on + off', values: { c_byMode: true, c_hudLayout: 'off' }, want: { c_on: true, c_hudLayout: 'off' } },
        { name: 'the defaults (Track, Daily)', values: {}, want: { c_on: true, h_on: true, c_hudLayout: 'track', h_hudLayout: 'daily' } },
    ];
    for (const c of cases) {
        const w = await makeWorld({ name: 'migration ' + c.name, lang: 'en', values: c.values });
        if (!w.page) continue;
        const got = {};
        Object.keys(c.want).forEach((k) => { got[k] = w.store.get(k); });
        ok(JSON.stringify(got) === JSON.stringify(c.want), 'migration: ' + c.name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(c.want));
        const other = Object.keys(w.store.values).filter((k) => !(k in c.want) && JSON.stringify(w.store.values[k]) !== JSON.stringify(k in c.values ? c.values[k] : (APP_JSON.settings.find((x) => x.key === k) || {}).default));
        ok(!other.length, 'migration: ' + c.name + ': nothing else changes', other.join(', '));
        // once only: the same data again, the value set back by hand, stays
        if (c.name === 'cluster byMode off + off') {
            const w2 = await makeWorld({ name: 'migration again', lang: 'en', dir: w.dir, values: { c_byMode: false, c_hudLayout: 'off', c_on: true } });
            ok(w2.store.get('c_on') === true && w2.store.get('c_hudLayout') === 'off', 'migration: once only (marked in the data folder)', 'c_on ' + w2.store.get('c_on') + ', c_hudLayout ' + w2.store.get('c_hudLayout'));
        }
    }
}

/* ---------------- the page language on the fly (L2, spec 5.4) ---------------- */

async function languageSwitch() {
    if (!APP_JSON.settings.find((x) => x.key === 'uiLanguage')) { fail('the page language', 'app.json has no uiLanguage (spec 2.2 L2)'); return; }
    i18n.forceLanguage(null);
    const w = await makeWorld({ name: 'language', lang: 'en', uiLanguage: true });
    i18n.forceLanguage(null);
    if (!w.page) return;
    let s = await frame(w);
    const k0 = w.kicks;
    w.store.set('uiLanguage', 'ru');
    await flush();
    s = await frame(w);
    ok(i18n.getLanguage() === 'ru' && s.has(/ПРИБОРЫ|Ещё/) && w.kicks > k0, '"Язык страницы" = Русский: the page in Russian at once', 'language ' + i18n.getLanguage() + ', kicks ' + (w.kicks - k0));
    w.store.set('uiLanguage', 'en');
    await flush();
    s = await frame(w);
    ok(i18n.getLanguage() === 'en' && !s.all.some((x) => /[\u0400-\u04ff]/.test(x.replace(/Русский/g, ''))), '"Язык страницы" = English: back to English at once', 'language ' + i18n.getLanguage());
    i18n.forceLanguage(null);
}

/* ---------------- check 10: the dictionary ---------------- */

function dictionary(PT) {
    if (!PT) { fail('shared/page_text.js', 'missing (spec 5.1 TEXT)'); return; }
    // where(): every "where" of every layout (cluster and HUD, every size)
    const wheres = new Set();
    ['panel', 'hud'].forEach((d) => {
        const dir = path.join(APP, d, 'layouts');
        fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => {
            try { (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).slots || []).forEach((x) => { if (x.where) wheres.add(x.where); }); } catch (e) { fail('layout ' + d + '/' + f, e.message); }
        });
    });
    if (typeof PT.where !== 'function') fail('page_text.where()', 'not exported');
    else {
        i18n.forceLanguage('ru');
        const bad = [];
        wheres.forEach((x) => { let r; try { r = String(PT.where(x)); } catch (e) { r = 'throws ' + e.message; } if (r === x || latinLeft(r) || /throws/.test(r)) bad.push(x + ' -> ' + r); });
        ok(!bad.length, 'check 10: where() puts all ' + wheres.size + ' "where" texts of the layouts into Russian', bad.join('; '));
        i18n.forceLanguage('en');
        const enBad = [];
        wheres.forEach((x) => { let r; try { r = String(PT.where(x)); } catch (e) { r = 'throws'; } if (/[\u0400-\u04ff]/.test(r)) enBad.push(x + ' -> ' + r); });
        ok(!enBad.length, 'check 10: where() leaves English as it is', enBad.join('; '));
    }
    // RU has every L() key of the page's sources (a static look)
    const RU = PT.RU || PT.ru;
    if (!RU || typeof RU !== 'object') { fail('page_text.RU', 'not exported'); return; }
    Object.keys(RU).forEach((k) => { if (/…$/.test(RU[k])) FULL.add(RU[k]); if (/…$/.test(k)) FULL.add(k); });
    const files = fs.readdirSync(SHARED).filter((f) => /^(page.*|pick_sheet|hud_probe)\.js$/.test(f));
    const keys = new Map(), dyn = [];
    files.forEach((f) => {
        const src = fs.readFileSync(path.join(SHARED, f), 'utf8');
        const re = /\bL\(\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|(`(?:\\.|[^`\\])*`)|([^'"`\s)][^,)]*))/g;
        let m;
        while ((m = re.exec(src))) {
            if (m[1] !== undefined || m[2] !== undefined) {
                const k = (m[1] !== undefined ? m[1] : m[2]).replace(/\\(['"\\])/g, '$1').replace(/\\n/g, '\n');
                if (!keys.has(k)) keys.set(k, f);
            } else dyn.push(f + ': L(' + clip((m[3] || m[4]).trim()) + ')');
        }
    });
    const missing = Array.from(keys.keys()).filter((k) => !Object.prototype.hasOwnProperty.call(RU, k));
    ok(keys.size > 0 && !missing.length, 'check 10: RU has every L() key of ' + files.join(', ') + ' (' + keys.size + ' keys)', missing.map((k) => '"' + clip(k) + '" (' + keys.get(k) + ')').join(', ') || 'no L() calls found');
    if (dyn.length) info('check 10: L() with a computed key (not checked statically; the Russian run checks what they draw)', dyn.length + ': ' + dyn.slice(0, 12).join('; '));
    const unused = Object.keys(RU).filter((k) => !keys.has(k));
    if (unused.length && VERBOSE) info('RU keys no L() names literally', unused.length + ': ' + unused.slice(0, 30).map((k) => '"' + clip(k) + '"').join(', '));
    // values: Russian, no Latin left but the allowed names
    const latin = Object.keys(RU).filter((k) => latinLeft(String(RU[k])));
    ok(!latin.length, 'check 10: every RU value is Russian (or an allowed name)', latin.slice(0, 15).map((k) => '"' + clip(k) + '" -> "' + clip(RU[k]) + '"').join(', '));
    // the spec's dictionaries (3.9) through page_text's own functions: themes, sensors and groups, the map, the zones
    i18n.forceLanguage('ru');
    const fn = (name) => (typeof PT[name] === 'function' ? PT[name] : null);
    const call = (f, args) => { try { return String(f.apply(null, args)); } catch (e) { return 'throws ' + e.message; } };
    const sm = require(path.join(SHARED, 'sensors.js'));
    if (fn('sensorName')) {
        const bad = (sm.LIST || []).filter((x) => { const r = call(PT.sensorName, [x]); return r === x.name || latinLeft(r) || /throws/.test(r); }).map((x) => x.name + ' -> ' + call(PT.sensorName, [x]));
        ok(!bad.length, 'check 10: sensorName() has Russian for all ' + (sm.LIST || []).length + ' sensors', bad.join(', '));
    } else fail('page_text.sensorName()', 'not exported');
    if (fn('catName')) {
        const bad = (sm.CATS || []).filter((c) => { const r = call(PT.catName, [c]); return r === c || latinLeft(r); });
        ok(!bad.length, 'check 10: catName() has Russian for the ' + (sm.CATS || []).length + ' sensor groups', bad.join(', '));
    }
    if (fn('themeName') && fn('themeTag')) {
        const bad = [];
        [['cluster', 'c_hudLayout', ['grid', 'mapcal']], ['hud', 'h_hudLayout', ['grid', 'wincal']]].forEach((t) => {
            APP_JSON.settings.find((x) => x.key === t[1]).options.forEach((o) => {
                if (t[2].indexOf(o[0]) >= 0) return;
                const name = call(PT.themeName, [t[0], o[0]]), tag = call(PT.themeTag, [t[0], o[0]]);
                // 'off', and the HUD's 'auto' (0.34.0, «Авто»): words in Russian, not the option's label
                const word = o[0] === 'off' || (t[0] === 'hud' && o[0] === 'auto');
                if (word ? latinLeft(name) || name === o[1] : name !== o[1]) bad.push(t[0] + ' ' + o[0] + ' name "' + name + '"');
                if (!tag || tag === 'undefined' || latinLeft(tag)) bad.push(t[0] + ' ' + o[0] + ' tag "' + tag + '"');
            });
        });
        ok(!bad.length, 'check 10: themeName() keeps the Latin names, themeTag() has a Russian line for every theme and layout (3.9)', bad.join(', '));
    } else fail('page_text.themeName() / themeTag()', 'not exported');
    if (fn('wazeText')) {
        const bad = WAZE_CODES.filter((c) => { const r = call(PT.wazeText, [c]); return !r || latinLeft(r) || /throws/.test(r); }).map((c) => c + ' -> ' + call(PT.wazeText, [c]));
        const nw = call(PT.wazeText, ['noWindow', 'Minimal']);
        ok(!bad.length && /Minimal/.test(nw) && !latinLeft(nw), 'check 10: wazeText() has Russian for all ' + WAZE_CODES.length + ' map codes and "no window"', bad.concat(['noWindow -> ' + nw]).join(', '));
        // every code waze.js can give (its source's "code: '...'") is in that list and has a word of its own, not the fallback
        let src = '';
        try { src = fs.readFileSync(path.join(SHARED, 'waze.js'), 'utf8'); } catch (e) { src = ''; }
        const codes = Array.from(new Set((src.match(/\bcode: '[A-Za-z]+'/g) || []).map((x) => x.slice(7, -1))));
        const W = PT.WAZE || {};
        const lost = codes.filter((c) => WAZE_CODES.indexOf(c) < 0 || !Object.prototype.hasOwnProperty.call(W, c));
        ok(codes.length >= 10 && !lost.length, 'check 10: every map code waze.js gives (' + codes.length + ') has its own word in page_text WAZE and a main-screen state here', lost.join(', ') || codes.join(' '));
        const sl = call(PT.wazeText, ['streamLost']);
        ok(sl === 'пропала карта телефона: переподключите телефон', 'check 10: streamLost in Russian: «пропала карта телефона: переподключите телефон» (0.32: our own words, C.7)', sl);
    }
    ok(!fn('zoneName') && !fn('zoneOrder'), 'check 10: no time zone names any more (0.30.0: the time is the car\'s, no zone to pick)');
    if (fn('probeWhy')) {
        const reasons = ['the last hud probe ended less than 10000 ms ago', 'slot 0x352 is not in the latest slot table', 'scene 0x10004f8 was refused as unknown by the display (E_DCSM_SCENE_UNKNOWN)',
            'hud probes are off until cluster-render restarts: the display service went away', 'target hud is shown since less than 3000 ms', 'refused: E_DCSM_SLOTID_UNKNOWN', 'parked behind stock', 'something new'];
        const bad = reasons.filter((r) => { const x = call(PT.probeWhy, [r]); return !x || latinLeft(x.replace(/0x[0-9a-f]+/gi, '')); }).map((r) => r + ' -> ' + call(PT.probeWhy, [r]));
        ok(!bad.length, 'check 10: probeWhy() says cluster-render\'s reasons in Russian', bad.join('; '));
    }
    i18n.forceLanguage('en');
}

/** L6: the kit's settings list (П11) and BMW's own list: every app.json label and option in Russian (kit t()). */
function kitCatalog() {
    i18n.forceLanguage('ru');
    const bad = [];
    APP_JSON.settings.forEach((s) => {
        if (s.hidden) return;
        const l = i18n.t(s.label);
        if (latinLeft(l)) bad.push(s.key + ' "' + l + '"');
        (s.options || []).forEach((o) => { const v = i18n.t(String(o[1])); if (latinLeft(v)) bad.push(s.key + '=' + o[0] + ' "' + v + '"'); });
        if (s.labels) Object.keys(s.labels).forEach((k) => { const v = i18n.t(String(s.labels[k])); if (latinLeft(v) && !/^UTC/.test(v)) bad.push(s.key + '=' + k + ' "' + v + '"'); });
    });
    ok(!bad.length, 'L6: every app.json label and option has Russian in the kit catalog (All settings, BMW\'s list)', bad.slice(0, 20).join(', ') + (bad.length > 20 ? ' and ' + (bad.length - 20) + ' more' : ''));
    i18n.forceLanguage('en');
}

/**
 * Check 2 before anything draws: no character of the page's Russian (page_text RU) or of the kit's ru catalog is an
 * empty box in the label or bold atlas at any size (their arrows U+2190-2193, the cross U+2715 and U+2502 are the
 * font's .notdef: drawn they show as a box, though the atlas "has" them).
 */
function atlasBoxes(PT) {
    const texts = [];
    if (PT && PT.RU) Object.keys(PT.RU).forEach((k) => texts.push(['page_text', k, PT.RU[k]]));
    try {
        const cat = JSON.parse(fs.readFileSync(path.join(KIT, 'locales', 'ru.json'), 'utf8'));
        Object.keys(cat).forEach((k) => texts.push(['ru.json', k, cat[k]]));
    } catch (e) { fail('check 2: the kit\'s ru catalog', e.message); }
    const bad = [];
    ['label', 'bold'].forEach((fam) => {
        let sizes = [];
        try { sizes = JSON.parse(fs.readFileSync(path.join(KIT, 'fonts', fam + '.json'), 'utf8')).sizes.map((z) => z.size); } catch (e) { sizes = []; }
        sizes.forEach((size) => {
            const f = fonts.get(fam, size, 'а');
            if (!f || f.size !== size) return;
            texts.forEach((t) => {
                for (const ch of String(t[2])) {
                    const cp = ch.codePointAt(0);
                    if (cp > 127 && f.glyphs[cp] && tofu(f, cp)) { bad.push(t[0] + ' "' + clip(t[1], 40) + '": "' + ch + '" U+' + cp.toString(16).toUpperCase() + ' (' + fam + ' ' + size + ')'); break; }
                }
            });
        });
    });
    const uniq = Array.from(new Set(bad));
    ok(!uniq.length, 'check 2: no character of the Russian texts is an empty box in the label / bold atlases (arrows, ✕, │: use › or words)', uniq.slice(0, 12).join('; '));
}

/**
 * The car runs Node 8.16.2: the ES2017 parse check (scratch es2017check) catches syntax, not library calls. A look for
 * the calls Node 8 lacks, in the page's files (comments and strings left out, roughly).
 */
function node8Apis() {
    const files = fs.readdirSync(SHARED).filter((f) => /^(page.*|pick_sheet|hud_probe|settings_view|waze|cluster_render_client|alerts_demo|bmw_alerts)\.js$/.test(f)).map((f) => path.join(SHARED, f))
        .concat([path.join(KIT, 'speller.js')].filter((f) => fs.existsSync(f)));
    const NEW = [[/\.flat(Map)?\(/, 'Array flat / flatMap (Node 11)'], [/Object\.fromEntries/, 'Object.fromEntries (Node 12)'], [/\.finally\(/, 'Promise finally (Node 10)'],
        [/\.trim(Start|End)\(/, 'trimStart / trimEnd (Node 10)'], [/\.matchAll\(/, 'matchAll (Node 12)'], [/\.replaceAll\(/, 'replaceAll (Node 15)'],
        [/\bglobalThis\b/, 'globalThis (Node 12)'], [/Promise\.(allSettled|any)\b/, 'Promise.allSettled / any (Node 12.9 / 15)'], [/\.at\(-?\d/, 'Array / String at() (Node 16.6)'],
        [/recursive\s*:\s*true/, 'recursive mkdir / rm (Node 10.12)'], [/fs\.promises|require\(['"]fs\/promises/, 'fs.promises (Node 10)'], [/\bstructuredClone\(/, 'structuredClone (Node 17)'],
        [/\bIntl\./, 'Intl (the car\'s Node 8: no time zones, no full ICU)'], [/\bString\.prototype\.at\b|\bObject\.hasOwn\(/, 'Object.hasOwn (Node 16.9)'],
        // 0.29.0 (the recorder's review, R2.6): more of what Node 8.16.2 lacks
        [/\.toLocale(Date|Time)?String\(\s*[^)\s]/, 'toLocale*String with locales or a time zone (no ICU on the car: tz.js and getUTC*)'],
        [/\bnew URL\(|\bURLSearchParams\b/, 'URL / URLSearchParams as globals (Node 10: require(\'url\'))'], [/\\p\{/, 'RegExp \\p{...} (Node 10)'],
        [/process\.hrtime\.bigint/, 'process.hrtime.bigint (Node 10.7)'], [/\bfs\.rm(Sync)?\(/, 'fs.rm / rmSync (Node 14.14)'], [/withFileTypes/, 'readdir withFileTypes (Node 10.10)'],
        [/\bdns\.promises\b/, 'dns.promises (Node 10.6)'], [/\bstream\.pipeline\b/, 'stream.pipeline (Node 10)'], [/\bevents\.once\(|\bEventEmitter\.once\(/, 'events.once (Node 11.13)'],
        [/\bhttps?\.(request|get)\(\s*(''|`)/, 'http.request(url, ...) (Node 10.9)'], [/\brandomUUID\(/, 'crypto.randomUUID (Node 14.17)'], [/\bAbortController\b/, 'AbortController (Node 15)'],
        [/\bnew Text(En|De)coder\b/, 'TextEncoder / TextDecoder as globals (Node 11)'], [/\bqueueMicrotask\(/, 'queueMicrotask (Node 11)'], [/\bSymbol\b[^;\n]*\.description\b/, 'Symbol description (Node 11)']];
    // in the strings themselves
    const RAW = [[/require\(\s*['"]node:/, 'require(\'node:...\') (Node 14.18)'], [/['"]base64url['"]/, '\'base64url\' (Node 15.7: base64 and two replaces)']];
    const bad = [];
    files.forEach((file) => {
        const f = path.relative(ROOT, file);
        const raw = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
        const src = raw.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
        src.split('\n').forEach((ln, i) => NEW.forEach((n) => { if (n[0].test(ln)) bad.push(f + ':' + (i + 1) + ' ' + n[1]); }));
        raw.split('\n').forEach((ln, i) => RAW.forEach((n) => { if (n[0].test(ln)) bad.push(f + ':' + (i + 1) + ' ' + n[1]); }));
    });
    ok(!bad.length, 'Node 8 (the car): no library calls newer than Node 8 in ' + files.length + ' page and keyboard files', bad.join(', '));
}

/** app.json (spec 3.0, 3.8, 5.1 PAGE). */
function appJson() {
    const by = (k) => APP_JSON.settings.find((x) => x.key === k);
    const con = by('c_on'), hon = by('h_on'), ul = by('uiLanguage');
    ok(con && con.type === 'bool' && con.default === true, 'app.json: c_on (bool, on)', JSON.stringify(con));
    ok(hon && hon.type === 'bool' && hon.default === true, 'app.json: h_on (bool, on)', JSON.stringify(hon));
    ok(ul && ul.type === 'choice' && ul.default === 'auto' && JSON.stringify((ul.options || []).map((o) => o[0])) === '["auto","ru","en"]', 'app.json: uiLanguage (auto, ru, en; auto)', JSON.stringify(ul));
    const main = (APP_JSON.screens || []).find((x) => x.name === 'MAIN');
    ok(main && JSON.stringify(main.buttons) === JSON.stringify([['BTN_SETTINGS', 'All settings']]), 'app.json: the MAIN screen has only BTN_SETTINGS "All settings"', JSON.stringify(main && main.buttons));
    ok(APP_JSON.version === '0.35.0', 'app.json: version 0.35.0', APP_JSON.version);
    const shared = APP_JSON.shared || [];
    const want = ['page_text.js', 'page_status.js', 'page_views.js', 'page_checks.js', 'pick_sheet.js', 'hud_probe.js', 'alerts_demo.js', 'page_recorder.js',
        'rec_format.js', 'rec_store.js', 'rec_signals.js', 'recorder.js', 'rec_upload.js', 'rec_roots.js', 'woc_ctl.js', 'page_map.js',
        'cams_show.js', 'cam_draw.js', 'hud_extras.js', 'page_cams.js', 'g_ball.js', 'hud_auto.js', 'page_news.js'].filter((f) => fs.existsSync(path.join(SHARED, f)));
    const notListed = want.filter((f) => shared.indexOf(f) < 0);
    ok(!notListed.length, 'app.json "shared" lists the page\'s and the recorder\'s new files (else the build leaves them out)', notListed.join(', '));
    // 0.29.0, the trip recorder «Самописец»: off by default (GPS privacy), its folder, the upload, the two GPS interfaces
    const ro = by('recOn');
    ok(ro && ro.type === 'bool' && ro.default === false && ro.label === 'Recorder: record trips', 'app.json: recOn (bool, off by default: GPS privacy), "Recorder: record trips"', JSON.stringify(ro));
    ok(APP_JSON.internet === true && APP_JSON.maxDiskUsage === 67108864, 'app.json: "internet": true (mguInternet) and maxDiskUsage 64 MiB (the 32 MiB ring fits)',
        JSON.stringify([APP_JSON.internet, APP_JSON.maxDiskUsage]));
    const rc = (APP_JSON.config || {}).recorder || {};
    ok(rc.capBytes === 33554432 && rc.segmentMs === 60000 && rc.idleEndMs === 120000 && rc.upBytesPerMin === 8388608 && rc.upBurstBytes === 8388608 && rc.publicDns === true,
        'app.json: config.recorder (ring 32 MiB, 60 s segments, 120 s idle end, 8 MiB/min upload with an 8 MiB burst, public DNS fallback on)', JSON.stringify(rc));
    const sig = APP_JSON.signals || {};
    const pos = sig['de.bmw.infotainment.navigation.positioning.Positioning'], gps = sig['de.bmw.infotainment.GPSData'];
    ok(pos && pos._optional && pos._instances === 'Main_Instance' && pos.currentLocation === 'rs' && gps && gps._optional && gps.GPSPositionCAN === 'rs' &&
        gps.GPSPositionExtendedCAN === 'rs' && !Object.keys(sig).some((k) => /AcceleratorPedal/.test(k)),
        'app.json: Positioning (Main_Instance) and GPSData, both _optional; no AcceleratorPedal in 0.29.0', JSON.stringify([pos, gps]));
    const keysBefore = ['c_hudLayout', 'c_byMode', 'h_hudLayout', 'h_hudX', 'tankLitres', 'redline', 'demo'];
    const lost = keysBefore.filter((k) => !by(k));
    ok(!lost.length, 'app.json: the saved keys are all still there', lost.join(', '));
}

/**
 * 0.30.0, settings that went: the time zone (the time is the car's, shared/car_clock.js); hidden (no row, a value saved
 * before still read): the plug-in hybrid's two modes, the driver camera's room, the demo data (back to off once, "reset"),
 * the temperature, pressure and power units (one «Единицы» row for all; a mixed choice saved before is kept: the review's O-1).
 */
const REMOVED_KEYS = ['timeZone'];
const HIDDEN_KEYS = ['c_inHybrid', 'c_inElectric', 'c_cameraNotch', 'demo', 'tempUnits', 'pressureUnits', 'powerUnits'];
/** The kit's own settings store (kit/runtime/mgu.js class Settings, read from its source: the module itself needs the
 *  built app) over a settings.json in dir. */
function kitSettings(dir) {
    const src = fs.readFileSync(path.join(KIT, 'mgu.js'), 'utf8');
    const at = src.indexOf('class Settings {');
    let depth = 0, k = src.indexOf('{', at), str = null;
    for (; k < src.length; k++) {
        const ch = src[k];
        if (str) { if (ch === '\\') k++; else if (ch === str) str = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
        if (ch === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
        if (ch === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) break;
    }
    const sandbox = { fs, path, DATA_DIR: dir, log: { warn() {}, error() {}, info() {} }, JSON, Object, Map };
    return vm.runInNewContext(src.slice(at, k + 1) + '\nSettings', sandbox);
}
async function settingsGone() {
    const T = '0.30.0 settings';
    const keys = APP_JSON.settings.map((x) => x.key);
    // every key main.js hands the engines is in app.json (a key left in SHARED would show an old saved value)
    const lost = [];
    Object.keys(ENGINES || {}).forEach((id) => (ENGINES[id].own || []).forEach((k) => { if (keys.indexOf(ENGINES[id].prefix + k) < 0) lost.push(ENGINES[id].prefix + k); }));
    (SHARED_KEYS || []).forEach((k) => { if (keys.indexOf(k) < 0) lost.push(k); });
    ok(!lost.length && (SHARED_KEYS || []).length > 10, T + ': every key main.js gives the engines (own, SHARED) is in app.json', lost.join(', '));
    // the removed ones: nowhere in app.json, main.js's lists, shared/ (but car_clock.js and tz.js) or a layout
    const named = [];
    REMOVED_KEYS.forEach((k) => { if (keys.indexOf(k) >= 0 || (SHARED_KEYS || []).indexOf(k) >= 0) named.push('app.json / SHARED ' + k); });
    if ('utcOffsetMinutes' in (APP_JSON.config || {}) || /utcOffsetMinutes/.test(String((APP_JSON.config || {})._comment))) named.push('app.json config utcOffsetMinutes');
    const re = new RegExp('\\b(' + REMOVED_KEYS.concat(['utcOffsetMinutes']).join('|') + ')\\b');
    fs.readdirSync(SHARED).filter((f) => f.endsWith('.js') && f !== 'car_clock.js' && f !== 'tz.js').forEach((f) => {
        const m = re.exec(fs.readFileSync(path.join(SHARED, f), 'utf8'));
        if (m) named.push('shared/' + f + ' ' + m[1]);
    });
    ['panel', 'hud'].forEach((d) => fs.readdirSync(path.join(APP, d, 'layouts')).filter((f) => f.endsWith('.json')).forEach((f) => {
        const m = re.exec(fs.readFileSync(path.join(APP, d, 'layouts', f), 'utf8'));
        if (m) named.push(d + '/layouts/' + f + ' ' + m[1]);
    }));
    ok(!named.length, T + ': ' + REMOVED_KEYS.join(', ') + ' and config.utcOffsetMinutes are gone: not in app.json, main.js, shared/ (but car_clock.js and tz.js) or a layout', named.join(', '));
    const shown = HIDDEN_KEYS.filter((k) => { const it = APP_JSON.settings.find((x) => x.key === k); return !it || it.hidden !== true; });
    const demo = APP_JSON.settings.find((x) => x.key === 'demo');
    ok(!shown.length && demo && demo.default === 'off' && (SHARED_KEYS || []).indexOf('demo') >= 0,
        T + ': ' + HIDDEN_KEYS.join(', ') + ' hidden ("hidden": true; demo still off by default and shared: car.js reads a missing one as auto)', shown.join(', '));
    // demo off by default reaches the engines: no made-up data with no car (a missing "demo" would be auto: car.js)
    const w0 = await makeWorld({ name: 'demo off', lang: 'en' });
    await clock.tick(8000);
    const dd = w0.engines.filter((e) => e.hud).map((e) => e.settings.get('demo') + ' ' + !!e.hud.car.data().demo);
    ok(dd.length === 2 && dd.every((x) => x === 'off false'), T + ': no car for 8 s: the engines see demo "off" and show no made-up data', dd.join(' | '));
    // old values in the store: a mixed choice kept (km/h with °F, psi, hp), no throw; the kit keeps the old zone in
    // settings.json after a set() (a step back finds it)
    const OLD = { timeZone: 10014, tempUnits: 'f', pressureUnits: 'psi', powerUnits: 'hp', units: 'metric' };
    const w = await makeWorld({ name: 'old settings', lang: 'ru', values: OLD });
    await clock.tick(1100);
    const units = w.engines.filter((e) => e.hud).map((e) => [e.hud._token('u:temp'), e.hud._token('u:pressure'), e.hud._us('power') ? 'hp' : 'kW', e.hud._token('u:speedLc')].join(' '));
    ok(units.length === 2 && units.every((u) => u === '°F psi hp km/h') && !problems.some((x) => /old settings/.test(x)),
        T + ': old tempUnits f, pressureUnits psi, powerUnits hp with km/h, timeZone 10014 in the store: both engines keep the mixed choice (°F psi hp km/h), no throw', units.join(' | '));
    const sm = require(path.join(SHARED, 'sensors.js')), got = (o) => (k) => o[k];
    const imp = ['temp', 'pressure', 'power', 'speed'].map((k) => [sm.imperial(got(OLD), k), sm.imperial(got({ units: 'us', tempUnits: 'c', pressureUnits: 'bar', powerUnits: 'kw' }), k),
        sm.imperial(got({ units: 'us', tempUnits: 'speed', pressureUnits: 'speed', powerUnits: 'speed' }), k), sm.imperial(got({ units: 'metric' }), k)].join('/'));
    ok(imp.join(' ') === 'true/false/true/false true/false/true/false true/false/true/false false/true/true/false',
        T + ': sensors.imperial(): a saved °F, psi, hp (or °C, bar, kW) still counts (the UK\'s mph with °C, issues #24 / #32 / #37); "speed" or none follows «Единицы»', imp.join(' '));
    const dir = fs.mkdtempSync(path.join(TMP, 'data', 'kit'));
    let kept = null, err = null;
    try {
        fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(OLD));
        const Settings = kitSettings(dir);
        const st = new Settings(APP_JSON.settings);
        st.set('units', 'us');
        kept = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    } catch (e) { err = e.message; }
    ok(!err && kept && REMOVED_KEYS.every((k) => kept[k] === OLD[k]) && kept.units === 'us' && kept.tempUnits === 'f',
        T + ': the kit\'s store keeps the old keys in settings.json after a set() (back to 0.29.1, the old zone is there)', err || JSON.stringify(kept && REMOVED_KEYS.map((k) => kept[k])));
    // the demo data hidden: a saved "on" (or "auto") goes back to off once on the update (no row to turn it off: the
    // review's O-2), the mark kept; set again by hand later, it stays
    const ddir = fs.mkdtempSync(path.join(TMP, 'data', 'kit'));
    let demoSeen = null, demoErr = null;
    try {
        fs.writeFileSync(path.join(ddir, 'settings.json'), JSON.stringify({ demo: 'on', units: 'metric' }));
        const Settings = kitSettings(ddir);
        const a = new Settings(APP_JSON.settings), first = a.get('demo'), file1 = JSON.parse(fs.readFileSync(path.join(ddir, 'settings.json'), 'utf8'));
        a.set('demo', 'on');
        const b = new Settings(APP_JSON.settings);
        fs.writeFileSync(path.join(ddir, 'settings.json'), JSON.stringify({ demo: 'auto' }));
        const c = new Settings(APP_JSON.settings);
        demoSeen = [first, file1.demo, file1._reset_demo, b.get('demo'), c.get('demo')].join(' ');
    } catch (e) { demoErr = e.message; }
    ok(!demoErr && demoSeen === 'off off 1 on off', T + ': a saved demo "on" or "auto" is off after the update (once, "reset": 1, written back); set by hand afterwards it stays',
        demoErr || demoSeen);
    // «Демо»: no «Демо-данные»; «Машина и единицы»: speed and clock on the right, the clock's line
    const p9 = await open(w, 'p9');
    ok(!p9.has(/Демо-данные/) && p9.keys.indexOf('set:demo') < 0, T + ': «Демо» has no «Демо-данные» row', p9.keys.join(' '));
    const p8 = await open(w, 'p8');
    const right = p8.keys.filter((k) => /^set:(units|clock|tempUnits|pressureUnits|powerUnits|timeZone)$/.test(k));
    ok(right.join(' ') === 'set:units set:clock' && !p8.has(/Часы: ждём машину|взять их/) && !p8.has(/Температура|Давление|Часовой пояс|^Скорость$/) &&
        p8.has(/^Единицы$/) && p8.has(/^км\/ч, °F, psi, л\. с\.$/),
        T + ': «Машина и единицы» on the right: Единицы (what shows now: км/ч, °F, psi, л. с. with the old mixed choice) and Часы only; the car\'s time known and no zone set by hand: no clock line', right.join(' '));
    const iu = p8.keys.indexOf('set:units');
    const pu = iu >= 0 ? await pressAt(w, p8, iu) : null;
    ok(iu >= 0 && pu.has(/^км\/ч, °C, бар, кВт$/) && pu.has(/^mph, °F, psi, л\. с\.$/), T + ': the «Единицы» list names each whole set: «км/ч, °C, бар, кВт», «mph, °F, psi, л. с.» (the review\'s O-4)',
        pu ? clip(pu.texts.map((t) => t.s).join(' / ')) : 'no units row');
    await back(w);
    const wm = await makeWorld({ name: 'units plain', lang: 'ru' });
    const m8 = await open(wm, 'p8');
    ok(m8.has(/^км\/ч, °C, бар, кВт$/), T + ': no old choice: «Единицы» says «км/ч, °C, бар, кВт»', clip(m8.texts.map((t) => t.s).join(' / ')));
    const more = await open(w, 'more');
    const tile = more.texts.find((t) => /^км\/ч · бак \d+ л$/.test(t.s));
    ok(!!tile, T + ': the tile «Машина и единицы» says «км/ч · бак 65 л» (no zone)', clip(more.texts.map((t) => t.s).filter((x) => /бак/.test(x)).join(' / ')));
    // the zone set by hand (UTC+3) against the car's UTC+1: the button; pressed: the car's, the line gone
    const w2 = await makeWorld({ name: 'clock adopt', lang: 'ru', values: { timeZone: 180 }, clock: { car: 60 } });
    await clock.tick(1100);
    const c = w2.clock, was = [c.source(), c.offset()].join(' ');
    const q8 = await open(w2, 'p8');
    const hm = (() => { const d = new Date(Date.now() + 60 * 60000); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); })();
    const i = q8.keys.indexOf('clock:adopt');
    const before = q8.has(new RegExp('^Часы машины ' + hm + ' · взять их$'));
    if (i >= 0) await pressAt(w2, q8, i);
    const after = await open(w2, 'p8');
    let file = null;
    try { file = JSON.parse(fs.readFileSync(path.join(w2.dir, 'clock.json'), 'utf8')); } catch (e) { file = null; }
    ok(was === 'manual 180' && before && i >= 0 && c.source() === 'car' && c.offset() === 60 && after.keys.indexOf('clock:adopt') < 0 && !after.has(/взять их/) && file && file.legacyDone === true,
        T + ': a zone set by hand (UTC+3), the car\'s UTC+1: «Часы машины ' + hm + ' · взять их»; pressed: the car\'s time, the line gone, kept', [was, before, i, c.source(), c.offset(), JSON.stringify(file)].join(' '));
    const en = await makeWorld({ name: 'clock waiting en', lang: 'en', clock: { car: null } });
    const e8 = await open(en, 'p8');
    ok(e8.has(/^Clock: waiting for the car$/) && e8.keys.indexOf('clock:adopt') < 0, T + ': nothing from the car yet: «Clock: waiting for the car», no button', e8.keys.join(' '));
}

/* ---------------- the HUD slot probe panel (spec 3.5 П10 B, probe_design 4) ---------------- */

/** The car's gear and speed, as the engines' Car and the kit's parked watch hear them. */
function setDrive(w, stage, kmh) {
    w.engines.forEach((e) => {
        if (!e.hud) return;
        e.hud.car.live.stage = stage;
        e.hud.car.live.gear = stage === 'D' ? 2 : stage === 'R' ? -1 : 0;
    });
    w.signals.feed('statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(kmh / 0.015625) });
    w.engines.forEach((e) => { if (e.hud) e.hud.car.live.speed = kmh; });
}
/** The next hud_probe / hud_probe_end op sent (pred on its message) within ms of the virtual clock, the page drawing at 4 fps; else null. */
async function waitOp(w, pred, ms) {
    w.opSeen = w.opSeen || 0;
    for (let t = 0; ; t += 250) {
        for (let i = w.opSeen; i < w.probeOps.length; i++) if (pred(w.probeOps[i].m)) { w.opSeen = i + 1; return w.probeOps[i]; }
        if (t >= ms) return null;
        await clock.tick(250);
        try { await frame(w); } catch (e) { /* drawn again below */ }
    }
}
function stepEv(op, state, extra) {
    return Object.assign({ ev: 'hud_probe', id: op.m.id, slot: op.m.slot, scene: op.m.scene || 0x1000400, from: 0x373, state, left_ms: 0,
        rows: 'slot 0x351 status 1: 0x0 class 0 map 0; slot 0x373 status 2: 0x1000400 class 0 map 1' }, extra || {});
}
/** cluster-render takes the probe and shows it: moving, asking, shown (11 s left). */
async function shown(w, op) {
    toClient(op.c, stepEv(op, 'moving', { left_ms: 13000 })); await clock.tick(300);
    toClient(op.c, stepEv(op, 'asking', { left_ms: 12700 })); await clock.tick(300);
    toClient(op.c, stepEv(op, 'shown', { left_ms: 11000, rendering: 1 })); await clock.tick(50);
    return frame(w);
}
async function endBack(w, op, result, reason) {
    toClient(op.c, stepEv(op, 'ended', { result, reason, shown_ms: result === 'not_shown' ? 0 : 4000 })); await clock.tick(200);
    toClient(op.c, stepEv(op, 'back')); await clock.tick(200);
    return frame(w);
}
const pairOf = (m) => m.slot + '/' + (m.scene || 0);
// the panel's main button: "Следующий", "Повторить шаг" (a step that came to no answer), "К шагу N", "Начать заново"
const NEXT = /^(Следующий|Повторить шаг|К шагу \d+|Начать заново)$/;

async function probePanel() {
    const T = 'probe panel';
    const hasClient = typeof ClusterRender.prototype.hudProbe === 'function' && typeof ClusterRender.prototype.hudProbeEnd === 'function';
    ok(hasClient, T + ': shared/cluster_render_client.js has hudProbe() / hudProbeEnd() (from idrive-apps cluster-render js client)');
    // a cluster-render without probes: the panel says to update it; Stop is there all the same
    {
        const w = await makeWorld({ name: 'probe, old renderer', lang: 'ru', hud: '480x240' });
        setDrive(w, 'P', 0);
        try {
            const s = await open(w, 'p10');
            checkFrame(s, { view: 'p10', state: 'no hud_probe' });
            ok(s.has(/Нужно обновить Cluster renderer/), T + ': no hud_probe in the hello: "Нужно обновить Cluster renderer"');
            ok(find(s, /Стоп/) >= 0, T + ': "Стоп" is there without probes too');
            ok(find(s, NEXT) < 0, T + ': no "Следующий ›" without probes');
        } catch (e) { fail(T + ' (old renderer)', e.message); }
    }
    // hud_probe 0 in the hello (known, not available: off in the conf, or until cluster-render restarts): not "update"
    {
        const w = await makeWorld({ name: 'probe, hud_probe 0', lang: 'ru', hud: '480x240', probe: 0 });
        setDrive(w, 'P', 0);
        try {
            const s = await open(w, 'p10');
            checkFrame(s, { view: 'p10', state: 'hud_probe 0' });
            ok(s.has(/Опыты выключены в Cluster renderer — до его перезапуска/) && !s.has(/Нужно обновить/), T + ': hello hud_probe 0: "Опыты выключены в Cluster renderer — до его перезапуска", not "Нужно обновить"',
                clip(s.all.filter((x) => /Опыт|обновить|Шаг/.test(x)).join(' / ')));
            ok(find(s, NEXT) < 0 && find(s, /Стоп/) >= 0, T + ': hud_probe 0: the step buttons off, "Стоп" on');
            // the HUD's connection not up (the F Series HUD's client connects again after the auto move): connecting, not "update"
            const c = w.engines.find((e) => e.id === 'hud').hud.client;
            c.ready = false;
            const s2 = await frame(w);
            ok(s2.has(/Подключаюсь к Cluster renderer/) && !s2.has(/Нужно обновить/), T + ': not connected: "Подключаюсь к Cluster renderer…", not "Нужно обновить"',
                clip(s2.all.filter((x) => /Подключ|обновить|Шаг/.test(x)).join(' / ')));
            c.ready = true;
        } catch (e) { fail(T + ' (hud_probe 0)', e.message); }
    }
    const w = await makeWorld({ name: 'probe', lang: 'ru', hud: '480x240', probe: 1 });
    if (!w.page) return;
    setDrive(w, 'P', 0);
    let s;
    try { s = await open(w, 'p10'); } catch (e) { fail(T, e.message); return; }
    checkFrame(s, { view: 'p10', state: 'probe ready' });
    const has3 = () => ({ prev: find(s, /Предыдущий/), next: find(s, NEXT), stop: find(s, /Стоп/) });
    let b = has3();
    ok(b.next >= 0 && b.stop >= 0, T + ': in P, standing: "Следующий ›" and "Стоп" ("‹ Предыдущий" once there is a step before)', JSON.stringify(b));
    ok(s.has(/Готово к началу/), T + ': "Готово к началу" before the first step', clip(s.all.filter((x) => /Шаг|Готово|Метка/.test(x)).join(' / ')));
    ok(s.has(/Только на стоянке, рычаг в P/), T + ': the instructions (only parked, in P)');
    // the gate: not P, or moving
    for (const g of [['D', 0, 'gear D'], ['N', 25, 'moving at 25 km/h'], ['P', 12, 'P but rolling at 12 km/h']]) {
        setDrive(w, g[0], g[1]);
        await clock.tick(2100);
        s = await frame(w);
        b = has3();
        ok(s.has(/Поставьте рычаг в P и остановитесь/) && b.prev < 0 && b.next < 0 && b.stop >= 0, T + ': ' + g[2] + ': "Поставьте рычаг в P и остановитесь", the step buttons off, "Стоп" on', JSON.stringify(b));
        checkFrame(s, { view: 'p10', state: 'probe ' + g[2] });
    }
    setDrive(w, 'P', 0);
    await clock.tick(2100);
    s = await frame(w);
    if (find(s, NEXT) < 0) { fail(T, 'no "Следующий ›" in P standing again'); return; }
    // the run: Next (the driver is asked once; a first reference step may send nothing)
    let confirms = 0;
    const start = async () => {
        for (let k = 0; k < 4; k++) {
            const op = await waitOp(w, (m) => m.op === 'hud_probe', 1500);
            if (op) return op;
            s = await frame(w);
            const yes = s.keys.indexOf('confirm:yes');
            if (yes >= 0 || (s.has(/перезапуст|мигн|restart/i) && find(s, NEXT) < 0)) {
                confirms++;
                const i = yes >= 0 ? yes : s.targets.findIndex((g, j) => !/Отмена|Нет|Назад|Cancel|No/.test(s.label(j)));
                if (i < 0) return null;
                if (!s.has(/перезапуст|мигн/i)) issue('words', 'ru probe question', 'the question before the first probe does not say the cluster and HUD may restart: ' + clip(s.all.slice(-6).join(' / '), 200));
                s = await pressAt(w, s, i);
                continue;
            }
            const n = find(s, NEXT);
            if (n < 0) return null;
            s = await pressAt(w, s, n);
        }
        return null;
    };
    s = await press(w, s, /Следующий/);
    let op = await start();
    if (!ok(!!op, T + ': "Следующий ›" in P asks cluster-render for a probe (hud_probe)', 'nothing sent; ops: ' + JSON.stringify(w.sent.slice(-5).map((x) => x.m.op)))) return;
    ok(confirms === 1, T + ': the driver is asked once before the first probe (the cluster and HUD may restart)', 'questions ' + confirms);
    const m = op.m;
    ok(m.parked === 1 && m.ms >= 1000 && m.ms <= 15000 && m.slot >= 0x350 && m.slot <= 0x37f, T + ': the probe: parked 1, ms 1000-15000, a slot of the F-series HUD (0x350-0x37f)', JSON.stringify(m));
    const pattern = w.sent.find((x) => x.m.op === 'layer' && x.m.target === 'hud' && x.m.class === 'alert' && x.m.exclusive === 1);
    ok(!!pattern, T + ': the test picture: a layer on hud, class alert, exclusive (probe_design 4)', 'no such layer sent');
    // a refusal for now: wait and ask again for the same slot and scene, not the next one
    toClient(op.c, { ev: 'error', op: 'hud_probe', reason: 'the last hud probe ended less than 10000 ms ago' });
    s = await frame(w);
    let op2 = await waitOp(w, (x) => x.op === 'hud_probe', 15000);
    ok(op2 && pairOf(op2.m) === pairOf(m), T + ': refused for now (the last probe ended < 10 s ago): asks again for the same slot and scene', op2 ? pairOf(op2.m) + ' after ' + pairOf(m) : 'not asked again in 15 s');
    if (!op2) return;
    op = op2;
    s = await shown(w, op);
    ok(s.has(/Метка на HUD · ещё 1[01] с/), T + ': shown: "Метка на HUD · ещё 11 с"', clip(s.all.filter((x) => /Метка|Шаг|ещё/.test(x)).join(' / ')));
    ok(s.has(/^Шаг \d+ из \d+$/) && s.has(/слот 0x3[0-9a-f]{2}/), T + ': "Шаг N из M" and "слот 0x… · сцена 0x…"', clip(s.all.filter((x) => /Шаг|слот/.test(x)).join(' / ')));
    checkFrame(s, { view: 'p10', state: 'probe shown' });
    s = await endBack(w, op, 'shown', 'its 13000 ms are over');
    ok(find(s, /Следующий/) >= 0, T + ': after "back" the next step can start');
    ok(find(s, /Предыдущий/) >= 0, T + ': "‹ Предыдущий" on step 2 and later');
    // the next step; refused for this slot: shown as refused, never asked again
    const asked = [pairOf(op.m)];
    s = await press(w, s, /Следующий/);
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!ok(op && asked.indexOf(pairOf(op.m)) < 0, T + ': "Следующий ›" asks for another slot or scene', op ? pairOf(op.m) : 'nothing')) return;
    asked.push(pairOf(op.m));
    const refused = pairOf(op.m);
    toClient(op.c, { ev: 'error', op: 'hud_probe', reason: 'slot 0x' + op.m.slot.toString(16) + ' is not in the latest slot table' });
    s = await frame(w);
    ok(s.has(/Шаг отклонён/), T + ': refused for this slot: "Шаг отклонён: …"', clip(s.all.filter((x) => /Шаг|отклон/.test(x)).join(' / ')));
    let op3 = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!op3) { s = await frame(w); const n = find(s, NEXT); if (n >= 0) { s = await pressAt(w, s, n); op3 = await waitOp(w, (x) => x.op === 'hud_probe', 3000); } }
    ok(op3 && pairOf(op3.m) !== refused, T + ': after a refusal for this slot the run goes on with another one', op3 ? pairOf(op3.m) : 'nothing asked');
    if (!op3) return;
    // Stop while shown: hud_probe_end with its id
    s = await shown(w, op3);
    s = await press(w, s, /Стоп/);
    let end = await waitOp(w, (x) => x.op === 'hud_probe_end', 1000);
    ok(end && end.m.id === op3.m.id, T + ': "Стоп" ends the running probe (hud_probe_end with its id)', end ? JSON.stringify(end.m) : 'none sent');
    s = await endBack(w, op3, 'cut_short', 'ended by the client');
    ok(s.has(/Остановлено — нажмите «Повторить шаг»/), T + ': after "Стоп": "Остановлено — нажмите «Повторить шаг»"', clip(s.all.filter((x) => /Останов|Шаг/.test(x)).join(' / ')));
    ok(s.label(find(s, NEXT)) === 'Повторить шаг' && find(s, /Пропустить шаг/) >= 0, T + ': a stopped step: the main button is "Повторить шаг", and "Пропустить шаг" is there',
        s.targets.map((g, j) => s.label(j)).join(' / '));
    // P left during a probe: ended at once; the step is asked again by "Повторить шаг" (not skipped)
    s = await press(w, s, NEXT);
    op = await start();
    ok(op && pairOf(op.m) === pairOf(op3.m), T + ': "Повторить шаг" after "Стоп" asks for the same slot and scene again', op ? pairOf(op.m) + ' after ' + pairOf(op3.m) : 'nothing asked');
    if (op) {
        ok(confirms === 1, T + ': not asked again on later steps', 'questions ' + confirms);
        s = await shown(w, op);
        setDrive(w, 'D', 0);
        end = await waitOp(w, (x) => x.op === 'hud_probe_end', 2500);
        ok(!!end, T + ': out of P during a probe: hud_probe_end within 2.5 s', 'none sent');
        s = await endBack(w, op, 'cut_short', 'ended by the client');
        setDrive(w, 'P', 0);
        await clock.tick(2100);
        s = await frame(w);
        ok(s.label(find(s, NEXT)) === 'Повторить шаг', T + ': a step cut short by driving off: "Повторить шаг", not the next step', s.label(find(s, NEXT)));
    } else fail(T, 'no probe after "Остановлено"');
    // leaving the view during a probe: ended
    s = await frame(w);
    if (find(s, NEXT) >= 0) {
        s = await press(w, s, NEXT);
        op = await start();
        if (op) {
            s = await shown(w, op);
            await back(w);
            end = await waitOp(w, (x) => x.op === 'hud_probe_end', 1000);
            ok(!!end, T + ': leaving "Проверки" during a probe ends it (hud_probe_end)', 'none sent');
            await endBack(w, op, 'cut_short', 'ended by the client');
        }
    }
    // a step that ended well, then the display service went away: the run stops there
    s = await open(w, 'p10');
    if (find(s, NEXT) >= 0) {
        s = await press(w, s, NEXT);
        op = await start();
        if (op) {
            s = await shown(w, op);
            s = await endBack(w, op, 'shown', 'its 13000 ms are over');
            toClient(op.c, stepEv(op, 'ended', { result: 'display_gone', reason: 'the display service went away', shown_ms: 11000 }));
            await clock.tick(200);
            s = await frame(w);
            const more = await waitOp(w, (x) => x.op === 'hud_probe', 30000);
            ok(!more, T + ': display_gone (a second "ended" after "back"): the run stops, nothing more asked', more ? 'asked ' + pairOf(more.m) : '');
            s = await frame(w);
            ok(s.has(/Остановлено|Мигнули/), T + ': after display_gone the panel says the run stopped', clip(s.all.filter((x) => /Шаг|Останов|Мигнул|Готов/.test(x)).join(' / ')));
            checkFrame(s, { view: 'p10', state: 'probe display_gone' });
        } else fail(T, 'no probe for the display_gone case');
    }
}

/**
 * The run to its end with scenes in use (the cluster's theme holds 0x010004f8, Maps on cluster 0x010004f0): a step that
 * ended so is never "all done", says what to do, is asked again by "Повторить шаг" (waiting for the scene then), can be
 * left by "Пропустить шаг", and after the last step "К шагу N" goes back to it; all done only once every step came to an
 * answer (then T2 goes: probeDone). And a "for now" refusal says what it waits for.
 */
async function probeScenes() {
    const T = 'probe run to the end';
    const w = await makeWorld({ name: 'probe scenes', lang: 'ru', hud: '480x240', probe: 1 });
    if (!w.page) return;
    setDrive(w, 'P', 0);
    let s = await open(w, 'p10');
    const pressNext = async () => {
        s = await frame(w);
        const i = s.keys.indexOf('confirm:yes');
        if (i >= 0) s = await pressAt(w, s, i);
        s = await press(w, s, NEXT);
        const j = s.keys.indexOf('confirm:yes');
        if (j >= 0) s = await pressAt(w, s, j);
    };
    const line = () => clip(s.all.filter((x) => /Шаг|Жду|сцен|Все шаги|Остались|Остановлено/.test(x)).join(' / '), 200);
    await pressNext();          // the reference (no probe, 12 s): to its end
    for (let i = 0; i < 52; i++) await clock.tick(250);
    s = await frame(w);
    ok(s.has(/Шаг пройден — нажмите «Следующий»/), T + ': the reference step to its end: "Шаг пройден — нажмите «Следующий»"', line());
    let op, sawWait = false, inUse = 0, total = 0;
    for (let k = 0; k < 14; k++) {
        await pressNext();
        op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
        if (!op) { fail(T, 'no probe asked at step ' + w.page.probe.step + ': ' + line()); return; }
        total = w.page.probe.state().total;
        if (!sawWait && op.m.slot === 0x350) {
            // BMW's own content in the slot (a route): waits and says what to do
            toClient(op.c, { ev: 'error', op: 'hud_probe', reason: 'slot 0x350 shows 0x1000c01 (stock): not probed while it does' });
            s = await frame(w);
            ok(s.has(/Жду: там картинка BMW/), T + ': a "for now" refusal (BMW\'s route in the slot): "Жду: там картинка BMW … шаг начнётся сам"', line());
            sawWait = true;
            op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
            if (!op) { fail(T, 'not asked again after a "for now" refusal'); return; }
        }
        if (op.m.scene === 0x10004f0 && !inUse) {
            toClient(op.c, { ev: 'error', op: 'hud_probe', reason: "scene 0x10004f0 is target map's, which is in use" });
            s = await frame(w);
            ok(s.has(/«Карты на приборах»/) && s.has(/Повторить шаг/), T + ': the map\'s scene in use: "Эту сцену держат «Карты на приборах»: закройте их и нажмите «Повторить шаг»"', line());
            inUse++;
            s = await press(w, s, /Пропустить шаг/);
            op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
            if (!op) { fail(T, '"Пропустить шаг" asked for nothing'); return; }
        }
        if (op.m.scene === 0x10004f8) {
            toClient(op.c, { ev: 'error', op: 'hud_probe', reason: "scene 0x10004f8 is target panel's, which is in use" });
            s = await frame(w);
            break;
        }
        s = await shown(w, op);
        s = await endBack(w, op, 'shown', 'its 13000 ms are over');
    }
    const st = w.page.probe.state();
    ok(st.step === total && !s.has(/Все шаги пройдены/) && !w.page.status.get('probeDone'), T + ': the last step refused (the cluster\'s scene in use): not "Все шаги пройдены", T2 stays',
        'step ' + st.step + '/' + total + ', ' + line() + ', probeDone ' + w.page.status.get('probeDone'));
    ok(s.has(/тема приборов/) && s.has(/выключите/), T + ': the cluster\'s scene in use: "Эту сцену держит тема приборов: выключите её на главном и нажмите «Повторить шаг»"', line());
    checkFrame(s, { view: 'p10', state: 'probe scene in use' });
    ok(s.label(find(s, NEXT)) === 'Повторить шаг' && find(s, /Пропустить шаг/) >= 0, T + ': there: "Повторить шаг" and "Пропустить шаг"', s.targets.map((g, j) => s.label(j)).join(' / '));
    // the driver turned the theme off: "Повторить шаг"; in use a moment longer: waited for
    const pair = pairOf(op.m);
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    ok(op && pairOf(op.m) === pair, T + ': "Повторить шаг" asks for the same scene again', op ? pairOf(op.m) : 'nothing');
    if (!op) return;
    toClient(op.c, { ev: 'error', op: 'hud_probe', reason: "scene 0x10004f8 is target panel's, which is in use" });
    s = await frame(w);
    ok(s.has(/Жду, пока освободится сцена/), T + ': asked again after "in use": waits for the scene ("Жду, пока освободится сцена…")', line());
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!op) { fail(T, 'not asked again while waiting for the scene'); return; }
    s = await shown(w, op);
    s = await endBack(w, op, 'shown', 'its 13000 ms are over');
    ok(s.has(/Шаг пройден\. Остались шаги: 8/) && s.label(find(s, NEXT)) === 'К шагу 8', T + ': the last step done, one left: "Шаг пройден. Остались шаги: 8" and "К шагу 8"',
        line() + ' / ' + s.label(find(s, NEXT)));
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    ok(op && op.m.scene === 0x10004f0, T + ': "К шагу 8" asks for the step left (scene 0x10004f0)', op ? pairOf(op.m) : 'nothing');
    if (!op) return;
    s = await shown(w, op);
    s = await endBack(w, op, 'shown', 'its 13000 ms are over');
    ok(s.has(/Все шаги пройдены/) && !!w.page.status.get('probeDone') && s.label(find(s, NEXT)) === 'Начать заново',
        T + ': every step came to an answer: "Все шаги пройдены — спасибо!", T2 done (probeDone), "Начать заново"', line() + ', probeDone ' + w.page.status.get('probeDone'));
    checkFrame(s, { view: 'p10', state: 'probe all done' });
}

/**
 * 0.28.0: a step that ended with nothing on the HUD says «Шаг не показан» and why. "slot 0x… shows 0x… (stock)" before
 * the picture ever showed (on the F40 cluster-render's own scene still listed right after our release, steps 8 and 10 of
 * 14.12) is «место ещё занято картинкой» and the step stays to do («Повторить шаг»); the car's "not shown" is an answer
 * (the next step); the same words after the picture showed are a cut, an answer too.
 */
async function probeHeld() {
    const T = 'probe step not shown';
    const w = await makeWorld({ name: 'probe held', lang: 'ru', hud: '480x240', probe: 1 });
    if (!w.page) return;
    setDrive(w, 'P', 0);
    let s = await open(w, 'p10');
    const pressNext = async () => {
        s = await frame(w);
        const i = s.keys.indexOf('confirm:yes');
        if (i >= 0) s = await pressAt(w, s, i);
        s = await press(w, s, NEXT);
        const j = s.keys.indexOf('confirm:yes');
        if (j >= 0) s = await pressAt(w, s, j);
    };
    const line = () => clip(s.all.filter((x) => /Шаг|Жду|место|машина|Остались|Остановлено/.test(x)).join(' / '), 200);
    await pressNext();          // the reference (no probe, 12 s): to its end
    for (let i = 0; i < 52; i++) await clock.tick(250);
    await pressNext();
    let op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!op) { fail(T, 'no probe asked: ' + line()); return; }
    const pair = pairOf(op.m), n = w.page.probe.state().step;
    toClient(op.c, stepEv(op, 'moving', { left_ms: 13000 })); await clock.tick(300);
    s = await endBack(w, op, 'not_shown', 'slot 0x' + op.m.slot.toString(16) + ' shows 0x1000400 (stock)');
    ok(s.has(/^Шаг не показан: место ещё занято картинкой$/), T + ': "shows 0x1000400 (stock)" before anything showed: "Шаг не показан: место ещё занято картинкой"', line());
    ok(s.label(find(s, NEXT)) === 'Повторить шаг' && w.page.probe.res[n - 1] === 'open', T + ': there the step stays to do: "Повторить шаг" (not an answer)',
        s.label(find(s, NEXT)) + ', ' + w.page.probe.res[n - 1]);
    checkFrame(s, { view: 'p10', state: 'probe step held' });
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    ok(op && pairOf(op.m) === pair, T + ': "Повторить шаг" asks for the same slot and scene again', op ? pairOf(op.m) : 'nothing');
    if (!op) return;
    // a fixed cluster-render: our own scene still leaving when the step's time ran out: still held, still to do
    toClient(op.c, stepEv(op, 'moving', { left_ms: 13000 })); await clock.tick(300);
    s = await endBack(w, op, 'not_shown', 'slot 0x' + op.m.slot.toString(16) + ' still shows 0x1000400 (hud\'s own, leaving) after 3000 ms');
    ok(s.has(/^Шаг не показан: место ещё занято картинкой$/) && s.label(find(s, NEXT)) === 'Повторить шаг' && w.page.probe.res[n - 1] === 'open',
        T + ': "still shows 0x1000400 (hud\'s own, leaving)": the place still held, the step still to do', line() + ', ' + w.page.probe.res[n - 1]);
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    ok(op && pairOf(op.m) === pair, T + ': "Повторить шаг" again: the same slot and scene', op ? pairOf(op.m) : 'nothing');
    if (!op) return;
    s = await shown(w, op);
    s = await endBack(w, op, 'shown', 'its 13000 ms are over');
    ok(s.has(/Шаг пройден/) && w.page.probe.res[n - 1] === 'shown', T + ': asked again, it showed: "Шаг пройден"', line());
    // the car's own "not shown": an answer, the run goes on
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!op) { fail(T, 'no next probe: ' + line()); return; }
    const n2 = w.page.probe.state().step;
    toClient(op.c, stepEv(op, 'moving', { left_ms: 13000 })); await clock.tick(300);
    toClient(op.c, stepEv(op, 'asking', { left_ms: 12700 })); await clock.tick(300);
    s = await endBack(w, op, 'not_shown', 'slot 0x' + op.m.slot.toString(16) + ' was not enabled within 3000 ms');
    ok(s.has(/^Шаг не показан: машина её не показала$/) && s.label(find(s, NEXT)) === 'Следующий' && w.page.probe.res[n2 - 1] === 'notShown',
        T + ': the car did not show it: "Шаг не показан: машина её не показала", an answer ("Следующий")', line() + ' / ' + s.label(find(s, NEXT)));
    checkFrame(s, { view: 'p10', state: 'probe step not shown' });
    // shown, then a picture in the slot: a cut (the driver saw it), not "не показан"
    await pressNext();
    op = await waitOp(w, (x) => x.op === 'hud_probe', 3000);
    if (!op) { fail(T, 'no third probe: ' + line()); return; }
    const n3 = w.page.probe.state().step;
    s = await shown(w, op);
    s = await endBack(w, op, 'cut_short', 'slot 0x' + op.m.slot.toString(16) + ' shows 0x1000210 (stock)');
    ok(!s.has(/Шаг не показан/) && s.has(/место ещё занято картинкой/) && w.page.probe.res[n3 - 1] === 'cut', T + ': shown, then cut by a picture in the slot: an answer (cut), not "Шаг не показан"',
        line() + ', ' + w.page.probe.res[n3 - 1]);
    // "not probed while it does" is still "там картинка BMW" (a for-now refusal), not the new words
    ok(PAGE_TEXT.probeWhy('slot 0x350 shows 0x1000c01 (stock): not probed while it does') === 'там картинка BMW' &&
        PAGE_TEXT.probeWhy('slot 0x373 shows 0x1000400 (foreign)') === 'место ещё занято картинкой' &&
        PAGE_TEXT.probeWhy('slot 0x373 still shows 0x1000400 (hud\'s own, leaving) after 3000 ms') === 'место ещё занято картинкой',
        T + ': probeWhy: BMW\'s picture before a probe, the place still held as a step ends (also our own scene still leaving)');
}

/** The probe's picture (HudProbe.paint): the step's number big in each quarter (A, C), the quarters coloured (A). */
function probePicture() {
    const T = 'probe picture';
    let HudProbe;
    try { HudProbe = require(path.join(SHARED, 'hud_probe.js')); } catch (e) { fail(T, e.message); return; }
    const QC = [[0, 255, 0], [0, 255, 255], [255, 255, 0], [255, 0, 255]];
    [[480, 240], [800, 480]].forEach((sz) => {
        const W = sz[0], H = sz[1], hw = Math.floor(W / 2), hh = Math.floor(H / 2);
        const qs = [[0, 0], [hw, 0], [0, hh], [hw, hh]];
        const px = (b, x, y) => { const o = (y * W + x) * 4; return [b[o], b[o + 1], b[o + 2], b[o + 3]]; };
        const count = (b, q, pred) => { let k = 0; for (let y = q[1] + 6; y < q[1] + hh - 6; y++) for (let x = q[0] + 6; x < q[0] + hw - 6; x++) if (pred(px(b, x, y))) k++; return k; };
        // how tall the number's ink is in a quarter, as a share of the quarter's height
        const tall = (b, q, pred) => { let y0 = -1, y1 = -1; for (let y = q[1] + 6; y < q[1] + hh - 6; y++) for (let x = q[0] + 6; x < q[0] + hw - 6; x++) if (pred(px(b, x, y))) { if (y0 < 0) y0 = y; y1 = y; } return y0 < 0 ? 0 : (y1 - y0 + 1) / hh; };
        ['7', '12'].forEach((n) => {
            const a = HudProbe.paint('A', Number(n), W, H), c = HudProbe.paint('C', Number(n), W, H), bk = HudProbe.paint('B', Number(n), W, H), pr = HudProbe.paint('P', Number(n), W, H);
            const where = W + 'x' + H + ' step ' + n;
            const colOk = qs.every((q, i) => J(px(a, q[0] + 10, q[1] + 10).slice(0, 3)) === J(QC[i]));
            const digitsA = qs.map((q) => tall(a, q, (p) => p[0] < 30 && p[1] < 30 && p[2] < 30 && p[3] === 255));
            ok(colOk && digitsA.every((f) => f > 0.4), T + ' ' + where + ': A: the quarters green, cyan, yellow, magenta, the number black in each, over 40 % of its height', digitsA.map((f) => (f * 100).toFixed(0) + ' %').join(' '));
            const digitsC = qs.map((q, i) => tall(c, q, (p) => p[3] > 200 && J(p.slice(0, 3)) === J(QC[i])));
            const clear = J(px(c, hw / 2, 12)) === J([0, 0, 0, 0]);
            ok(clear && digitsC.every((f) => f > 0.4), T + ' ' + where + ': C: see-through, the number as big in each quarter in its colour', digitsC.map((f) => (f * 100).toFixed(0) + ' %').join(' '));
            // the number stays inside its quarter (none crosses into the next one: the middle lines are clear)
            const crossA = []; for (let y = 6; y < H - 6; y++) { const p = px(c, hw, y); if (p[3] > 0) crossA.push(y); }
            ok(!crossA.length, T + ' ' + where + ': the numbers stay in their quarters', crossA.length + ' px on the middle line');
            const whiteB = qs.slice(0, 1).concat(qs.slice(2)).map((q) => count(bk, q, (p) => p[0] > 30 || p[1] > 30 || p[2] > 30));
            ok(whiteB.every((k) => k === 0) && count(bk, qs[1], (p) => p[0] > 200) > 0, T + ' ' + where + ': B: black, the number small top right only', J(whiteB));
            const mid = (b, q) => { let k = 0; for (let y = q[1] + (hh >> 2); y < q[1] + 3 * (hh >> 2); y++) for (let x = q[0] + (hw >> 2); x < q[0] + 3 * (hw >> 2); x++) if (px(b, x, y)[3] > 0) k++; return k; };
            ok(qs.every((q) => mid(pr, q) === 0) && qs.every((q) => mid(c, q) > 0), T + ' ' + where + ': P (before "shown"): the frame and the small number only, no big numbers');
        });
    });
}

/** Block A: the mirror test runs again once one finished (a spoilt run, a new helper); a status file that cannot be read
 *  is said (the helper's line), with the button there; not installed: no button. */
async function mirrorButton() {
    const T = 'mirror test';
    const put = (x) => fs.writeFileSync(process.env.MIRROR_STATUS, typeof x === 'string' ? x : JSON.stringify(Object.assign({ version: '0.2.0', at: clock.now(), socket: true }, x)));
    const gone = () => { try { fs.unlinkSync(process.env.MIRROR_STATUS); } catch (e) { /* gone */ } };
    const cases = [
        { name: 'one finished', set: () => put({ grab: { state: 'done', stream: [{ name: 'a', geo: '1088x480', fps: 10, fpsMeas: 9.8, cpu: {} }] } }), files: { 'panel/checks.json': { onMigrated: 'x', mirrorDone: '2026-12-01T00:00:00Z' } },
            want: (s) => s.keys.indexOf('test:mirror') >= 0 && s.label(s.keys.indexOf('test:mirror')) === 'Запустить ещё раз' && s.has(/Проверка пройдена/), say: '"Запустить ещё раз" can be pressed, "Проверка пройдена"' },
        { name: 'status unreadable', set: () => put('{"version": "0.2'), want: (s) => s.keys.indexOf('test:mirror') >= 0 && s.has(/status unreadable/), say: 'the button there, the helper\'s line "status unreadable (...)"' },
        { name: 'not installed', set: gone, want: (s) => s.keys.indexOf('test:mirror') < 0 && s.has(/Помощник не установлен/), say: 'no button, "Помощник не установлен"' },
    ];
    for (const c of cases) {
        try {
            c.set();
            const w = await makeWorld({ name: 'mirror ' + c.name, lang: 'ru', files: c.files });
            await clock.tick(1100);
            const s = await open(w, 'p10');
            ok(c.want(s), T + ' (' + c.name + '): ' + c.say, s.targets.map((g, j) => g.key + ' "' + s.label(j) + '"').slice(0, 4).join(', '));
            checkFrame(s, { view: 'p10', state: 'mirror ' + c.name });
        } catch (e) { fail(T + ' (' + c.name + ')', e.message); }
        gone();
    }
}

/** "Не напоминать" in Checks takes the task off the main screen: block A (T1, the mirror), block B (T2, the probe). */
async function noRemind() {
    const cases = [
        { name: 'block B (T2)', o: { hud: '480x240', probe: 1, values: { tankLitres: 50 } }, task: /Опыт с HUD/, right: true },
        { name: 'block A (T1)', o: {}, task: /Нужна одна проверка/, right: false,
            set: () => fs.writeFileSync(process.env.MIRROR_STATUS, JSON.stringify({ version: '0.2.0', at: clock.now(), socket: true, grab: { state: 'waiting' } })),
            after: () => { try { fs.unlinkSync(process.env.MIRROR_STATUS); } catch (e) { /* gone */ } } },
    ];
    for (const c of cases) {
        try {
            if (c.set) c.set();
            const w = await makeWorld(Object.assign({ name: 'no remind ' + c.name, lang: 'ru' }, c.o));
            await clock.tick(1100);
            let s = await frame(w);
            if (!ok(s.has(c.task), 'ru "Не напоминать" ' + c.name + ': the task shows first', clip(statusOf(s)))) { if (c.after) c.after(); continue; }
            s = await open(w, 'p10');
            let i = -1;
            s.targets.forEach((g, j) => { if (/Не напоминать/.test(s.label(j)) && (c.right ? g.x >= 930 : g.x < 930)) i = j; });
            if (!ok(i >= 0, 'ru "Не напоминать" in ' + c.name)) { if (c.after) c.after(); continue; }
            await pressAt(w, s, i);
            s = await goMain(w);
            ok(!s.has(c.task), 'ru "Не напоминать" ' + c.name + ' takes the task off the main screen', clip(statusOf(s)));
        } catch (e) { fail('ru "Не напоминать" ' + c.name, e.message); }
        if (c.after) c.after();
    }
}

/* ---------------- More > Recorder (0.29.0, page_recorder.js; design 8, R3, R4, R6) ---------------- */

const AMBER = '#f0a830';
/** The drawn text that is exactly t (or matches re), or null. */
function textOf(s, re) { return s.texts.find((t) => !t.frame && !t.under && (typeof re === 'string' ? t.s === re : re.test(t.s))) || null; }
/** Every file under dir with its size and time (what "nothing written" compares). */
function treeOf(dir) {
    const out = [];
    (function walk(d) {
        let names = [];
        try { names = fs.readdirSync(d).sort(); } catch (e) { return; }
        names.forEach((n) => {
            const f = path.join(d, n), st = fs.statSync(f);
            if (st.isDirectory()) walk(f); else out.push(path.relative(dir, f) + ' ' + st.size + ' ' + st.mtimeMs);
        });
    })(dir);
    return out.join('\n');
}
/** The tile's value line in More: { text, warn } (null: no tile). */
async function recTile(w) {
    const s = await open(w, 'more'), i = s.keys.indexOf('tile:rec');
    if (i < 0) return null;
    const value = s.inTarget[i].filter((t) => t.size === 22);
    return { text: value.map((t) => t.s).join(' '), warn: value.length > 0 && value.every((t) => t.color === AMBER), s };
}

async function recorderPage() {
    const T = 'Самописец';
    // the wall clock at 2026-12-15 11:30 UTC (14:30 in Moscow, the default zone): "today", "yesterday", "12.12"
    const NOW = Date.UTC(2026, 11, 15, 11, 30);
    const setNow = () => clock.setWall(NOW - clock.now());
    const at = (d, h, m) => Date.UTC(2026, 11, d, h, m);
    const on = { recOn: true };
    const mk = async (name, rec, o) => { setNow(); const w = await makeWorld(Object.assign({ name: 'recorder ' + name, lang: 'ru', values: on, rec }, o)); await clock.tick(50); return w; };
    try {
        // ---- the tile (design 8.2: the first case that applies; amber where it says so) ----
        const tileCases = [
            ['no recorder', null, {}, 'не запустился', true, { recorder: null }],
            ['the recorder broken', (v) => { v.started = false; }, on, 'не запустился', true],
            ['off', null, {}, 'выкл.', false],
            ['cannot write', (v) => { v.rec = 'error'; v.why = 'write'; Object.assign(v.up, { state: 'refused' }); }, on, 'не может писать', true],
            ['refused', (v) => { v.rec = 'rec'; v.up.state = 'refused'; }, on, 'сервер · проблема · 4,2 МБ', true],
            ['tls', (v) => { v.up.state = 'tls'; }, on, 'сервер · проблема · 4,2 МБ', true],
            ['full', (v) => { v.up.state = 'full'; }, on, 'сервер · проблема · 4,2 МБ', true],
            ['recording', (v) => { v.rec = 'rec'; v.up.state = 'noserver'; }, on, 'пишет · 4,2 МБ', false],
            ['no server', (v) => { v.rec = 'wait'; v.up.state = 'noserver'; v.up.host = null; }, on, 'нет сервера · 4,2 МБ', false],
            ['all sent today', (v) => { v.rec = 'wait'; v.store.unsentSegs = 0; v.store.lastSentAt = at(15, 11, 5); v.up.state = 'idle'; }, on, 'отправлено · сегодня в 14:05', false],
            ['all sent yesterday', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(14, 11, 5); v.up.state = 'idle'; }, on, 'отправлено · вчера в 14:05', false],
            ['all sent before', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(12, 11, 5); v.up.state = 'idle'; }, on, 'отправлено · 12.12 в 14:05', false],
            ['all sent, UTC+12 the next day', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(15, 11, 5); v.up.state = 'idle'; }, { recOn: true }, 'отправлено · сегодня в 23:05', false, { clock: { car: 720 } }],
            ['all sent, by a zone set by hand (UTC+12), the car silent', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(15, 11, 5); v.up.state = 'idle'; }, { recOn: true, timeZone: 10024 }, 'отправлено · сегодня в 23:05', false, { clock: { car: null } }],
            ['all sent, the car\'s time not known', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(15, 11, 5); v.up.state = 'idle'; }, { recOn: true }, 'отправлено · сегодня', false, { clock: { car: null } }],
            ['waiting', (v) => { v.rec = 'wait'; v.up.state = 'offline'; }, on, 'ждёт машину · 4,2 МБ', false],
        ];
        for (const c of tileCases) {
            const w = await mk('tile ' + c[0], c[1], Object.assign({ values: c[2] }, c[5]));
            const t = await recTile(w);
            ok(t && t.text === c[3] && t.warn === c[4], T + ' tile (' + c[0] + '): «' + c[3] + '»' + (c[4] ? ', amber' : ''), t ? J({ text: t.text, warn: t.warn }) : 'no tile:rec');
            if (t) checkFrame(t.s, { view: 'more', state: 'recorder tile ' + c[0] });
        }
        {
            const w = await mk('tile en', (v) => { v.rec = 'rec'; }, { lang: 'en' });
            const t = await recTile(w);
            ok(t && t.text === 'recording · 4.2 MB', T + ' tile in English: "recording · 4.2 MB"', t && t.text);
            const w2 = await mk('tile en sent', (v) => { v.store.unsentSegs = 0; v.store.lastSentAt = at(12, 11, 5); v.up.state = 'idle'; }, { lang: 'en' });
            const t2 = await recTile(w2);
            ok(t2 && t2.text === 'sent · Dec 12 at 14:05', T + ' tile in English: "sent · Dec 12 at 14:05"', t2 && t2.text);
        }
        // ---- the view's lines and their colours ----
        const lineCases = [
            ['the trip time', (v) => { v.rec = 'rec'; v.trip = { id: 'x', secs: 754 }; }, on, 'Пишет · 12:34', false],
            ['no space', (v) => { v.rec = 'error'; v.why = 'no_space'; }, on, 'Не могу записать: нет места', true],
            ['flash error', (v) => { v.rec = 'error'; v.why = 'write'; }, on, 'Не могу записать: ошибка флеша', true],
            ['off', (v) => { v.rec = 'wait'; }, {}, 'Не пишет', false],
            ['one trip', (v) => { v.store.trips = 1; }, on, 'На флеше: 4,2 из 32,0 МБ · 1 поездка', false],
            ['five trips', (v) => { v.store.trips = 5; }, on, 'На флеше: 4,2 из 32,0 МБ · 5 поездок', false],
            ['the ring full', (v) => { v.full = true; }, on, 'Флеш заполнен — стираю старые неотправленные поездки', true],
            ['autoStart off', null, { recOn: true, autoStart: false }, /^Пишет, только пока Cat Clusters открыт:/, true],
            ['autoStart off, recording off', null, { autoStart: false }, null, false, /Пишет, только пока/],
            ['no GPS', (v) => { v.gps = 'none'; }, on, 'GPS от машины не приходит — пишу без него', false],
            ['GPS unknown', (v) => { v.gps = 'unknown'; }, on, null, false, /GPS от машины/],
        ].concat(REC_UP.map((u) => ['up ' + u[0], (v) => { v.up.state = u[0]; if (u[0] === 'retry') v.up.http = 502; if (u[0] === 'noserver') v.up.host = null; if (u[0] === 'idle') v.store.lastSentAt = at(15, 11, 5); },
            on, u[1], ['hotspot', 'notrouted', 'dns', 'tls', 'refused', 'full', 'retry'].indexOf(u[0]) >= 0]), [
            ['idle, never sent', (v) => { v.up.state = 'idle'; v.up.lastAt = null; v.store.lastSentAt = null; v.store.unsentSegs = 0; }, on, 'Нечего отправлять', false],
            ['idle, today', (v) => { v.up.state = 'idle'; v.store.lastSentAt = at(15, 11, 5); }, on, 'Всё отправлено · сегодня в 14:05', false],
            ['retry without a status', (v) => { v.up.state = 'retry'; v.up.http = null; }, on, 'Сервер не отвечает — повторю позже', true],
            ['pairing off on the server', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'off' }); }, on, 'Сервер не принимает новые машины', true],
            // UI1: /pair failed (a wrong address, the server down): the reason, never "open pairing"
            ['pairing, the server errs', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'error', http: 404 }); }, on, 'Ошибка сервера 404 — повторю позже', true, /Открыть сопряжение|Ждёт подтверждения/],
            ['pairing, the server errs: the address', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'error', http: 502 }); }, on,
                'Проверьте адрес: только имя сайта, например rec.example.com', false, /Открыть сопряжение/],
            ['pairing, no answer', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'error', http: null }); }, on, 'Сервер не отвечает — повторю позже', true, /Открыть сопряжение/],
            ['pairing, too many waiting', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'busy', http: 429 }); }, on,
                'На сервере слишком много запросов', true, /Открыть сопряжение|Проверьте адрес/],
            ['pairing, too many waiting: what to do', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'busy', http: 429 }); }, on,
                'Отклоните лишние на странице «Машины и сопряжение»', false, /Ждёт подтверждения/],
            ['pairing, the window closed', (v) => { Object.assign(v.up, { state: 'pairing', code: null, why: 'closed', http: 403 }); }, on, 'Ждёт подтверждения на сервере', false, /Проверьте адрес|повторю/],
            ['offline, never paired', (v) => { Object.assign(v.up, { state: 'offline', paired: false }); }, on, 'Код появится, когда у iDrive будет интернет', false],
            ['offline, paired', (v) => { Object.assign(v.up, { state: 'offline', paired: true }); }, on, null, false, /Код появится/],
        ]);
        for (const c of lineCases) {
            const w = await mk('line ' + c[0], c[1], { values: c[2] });
            const s = await open(w, 'p11');
            checkFrame(s, { view: 'p11', state: 'line ' + c[0] });
            if (c[3]) {
                const t = textOf(s, c[3]);
                ok(t && (t.color === AMBER) === c[4], T + ' (' + c[0] + '): «' + String(c[3]).replace(/^\/\^?|\$?\/$/g, '') + '»' + (c[4] ? ' amber' : ''), t ? t.color : 'not drawn: ' + clip(s.all.join(' / '), 300));
            }
            if (c[5]) ok(!s.has(c[5]), T + ' (' + c[0] + '): no ' + c[5], clip(s.all.join(' / '), 200));
        }
        // ---- the pairing code ----
        {
            const w = await mk('pairing', (v) => { Object.assign(v.up, { state: 'pairing', code: '482193', paired: false }); });
            const s = await open(w, 'p11');
            const code = textOf(s, '482 193');
            ok(code && code.size >= 44 && s.has(/^КОД ДЛЯ СЕРВЕРА$/) && s.has(/Откройте rec\.example\.ru на телефоне и нажмите «Принять» рядом с этим кодом/),
                T + ': pairing: «КОД ДЛЯ СЕРВЕРА», the code large as «482 193», «Откройте rec.example.ru на телефоне…»', code ? code.size + ' px' : clip(s.all.join(' / '), 300));
            ok(s.keys.indexOf('rec:send') < 0, T + ': pairing: «Отправить сейчас» can\'t be pressed', s.keys.join(' '));
        }
        // ---- «Отправить сейчас» ----
        {
            const w = await mk('send', (v) => { v.up.state = 'sending'; });
            let s = await open(w, 'p11');
            const n = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:send');
            ok(recCalls(w, n) === 'sendNow', T + ': «Отправить сейчас» calls rec.sendNow()', recCalls(w, n));
            const off = [];
            for (const st of ['none', 'noserver', 'offline', 'hotspot', 'notrouted', 'clock', 'pairing']) {
                const w2 = await mk('send ' + st, (v) => { v.up.state = st; });
                const s2 = await open(w2, 'p11');
                if (s2.keys.indexOf('rec:send') >= 0 || !s2.has(/^Отправить сейчас$/)) off.push(st);
            }
            ok(!off.length, T + ': «Отправить сейчас» drawn but not pressable while none, noserver, offline, hotspot, notrouted, clock, pairing', off.join(', '));
            const w3 = await mk('send nothing', (v) => { v.up.state = 'retry'; v.store.unsentSegs = 0; v.trip = null; });
            const s3 = await open(w3, 'p11');
            const w4 = await mk('send a trip', (v) => { v.up.state = 'idle'; v.store.unsentSegs = 0; v.rec = 'rec'; v.trip = { id: 'x', secs: 5 }; });
            const s4 = await open(w4, 'p11');
            ok(s3.keys.indexOf('rec:send') < 0 && s4.keys.indexOf('rec:send') >= 0, T + ': nothing unsent and no trip: not pressable; a trip open: pressable', s3.keys.join(' ') + ' / ' + s4.keys.join(' '));
        }
        // ---- refused: «Подключить заново» (R6: a new key, the same server, no typing) ----
        {
            const w = await mk('refused', (v) => { v.up.state = 'refused'; v.up.http = 401; });
            let s = await open(w, 'p11');
            const i = s.keys.indexOf('rec:send'), n = w.rec.calls.length;
            ok(i >= 0 && s.label(i) === 'Подключить заново' && !s.has(/задайте сервер заново/), T + ': refused: «Подключить заново» in its place, never «задайте сервер заново»', i >= 0 ? s.label(i) : s.keys.join(' '));
            if (i >= 0) s = await pressAt(w, s, i);
            ok(recCalls(w, n) === 'reconnect' && w.spells.length === 0, T + ': «Подключить заново» calls rec.reconnect(), no keyboard', recCalls(w, n));
        }
        // ---- «Стереть всё», asked first ----
        {
            const w = await mk('wipe');
            let s = await open(w, 'p11');
            const n = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:wipe');
            ok(s.has(/^Стереть все поездки на флеше\?$/) && s.has(/^4,2 МБ, 3 поездки\. Что уже на сервере, там и останется\.$/) && s.keys.indexOf('confirm:yes') >= 0,
                T + ': «Стереть всё» asks «Стереть все поездки на флеше?» with «4,2 МБ, 3 поездки…»', clip(s.all.join(' / '), 300));
            s = await pressKey(w, s, 'confirm:no');
            ok(recCalls(w, n) === '', T + ': «Отмена» erases nothing', recCalls(w, n));
            s = await pressKey(w, s, 'rec:wipe');
            s = await pressKey(w, s, 'confirm:yes');
            await flush();
            s = await frame(w);
            ok(recCalls(w, n) === 'wipe' && s.keys.indexOf('rec:wipe') < 0 && s.has(/На флеше: 0,0 из 32,0 МБ · 0 поездок/), T + ': «Стереть» calls rec.wipe() once; then nothing to erase', recCalls(w, n));
        }
        // ---- the server: «Другой адрес», «Отключить от сервера» asked first ----
        {
            const w = await mk('forget', (v) => { v.up.state = 'idle'; });
            let s = await open(w, 'p11');
            const n = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:server');
            ok(w.page.picker && s.has(/^Другой адрес$/) && s.has(/^Отключить от сервера$/) && w.spells.length === 0, T + ': the server row with an address: a list «Другой адрес», «Отключить от сервера»', clip(s.all.join(' / '), 200));
            s = await pressKey(w, s, 'pick:forget');
            ok(s.has(/^Отключить от сервера rec\.example\.ru\?$/) && s.has(/Поездки останутся на флеше\. Чтобы снова отправлять, задайте сервер и подтвердите код\./) && s.has(/^Отключить$/),
                T + ': «Отключить от сервера» asks «Отключить от сервера rec.example.ru?»', clip(s.all.slice(-8).join(' / '), 300));
            s = await pressKey(w, s, 'confirm:no');
            ok(recCalls(w, n) === '', T + ': «Отмена» keeps the server', recCalls(w, n));
            s = await pressKey(w, s, 'rec:server');
            s = await pressKey(w, s, 'pick:forget');
            s = await pressKey(w, s, 'confirm:yes');
            await flush();
            s = await frame(w);
            ok(recCalls(w, n) === 'forget' && s.has(/^не задан$/) && s.has(/^Сервер не задан — поездки ждут на флеше$/), T + ': «Отключить» calls rec.forget(); the row says «не задан»', recCalls(w, n));
            // «Другой адрес»: the keyboard, then setHost
            w.spellAnswer = 'other.example.ru';
            s = await pressKey(w, s, 'rec:server');
            await flush(); s = await frame(w);
            ok(w.spells.length === 1 && recCalls(w, n) === 'forget, setHost other.example.ru', T + ': with no server the row opens the keyboard at once; its text goes to rec.setHost()', recCalls(w, n));
            const w2 = await mk('another', (v) => { v.up.state = 'idle'; });
            w2.spellAnswer = 'third.example.ru';
            let s2 = await open(w2, 'p11');
            const n2 = w2.rec.calls.length;
            s2 = await pressKey(w2, s2, 'rec:server');
            s2 = await pressKey(w2, s2, 'pick:other');
            await flush(); s2 = await frame(w2);
            ok(w2.spells.length === 1 && recCalls(w2, n2) === 'setHost third.example.ru', T + ': «Другой адрес» opens the keyboard; its text goes to rec.setHost()', recCalls(w2, n2));
        }
        // ---- the keyboard's answers (design 8.3; ctx.spell scripted) ----
        const spellCases = [
            ['OK', 'Rec.Example.RU', 'setHost Rec.Example.RU', null, (s) => s.has(/^rec\.example\.ru$/) && s.has(/^Ждёт подтверждения на сервере$/)],
            ['left without typing', null, '', null],
            ['only spaces', '   ', '', null],
            ['the keyboard failed', new Error('the keyboard failed'), '', 'Клавиатура iDrive не открылась'],
            ['no keyboard in the kit', 'nokit', '', 'Клавиатура iDrive не открылась'],
            ['Cyrillic', 'сервер.рф', 'setHost сервер.рф', 'Наберите адрес латиницей'],
            ['not an address', 'my server', 'setHost my server', 'Это не похоже на адрес сайта'],
            ['plain http', 'http://rec.example.ru', 'setHost http://rec.example.ru', 'Нужен адрес с https'],
            ['setHost throws', 'throws', 'setHost throws', 'Отправка недоступна'],
            ['an unknown refusal', 'odd', 'setHost odd', 'Это не похоже на адрес сайта'],
        ];
        for (const c of spellCases) {
            const w = await mk('keyboard ' + c[0], (v) => { v.up.state = 'noserver'; v.up.host = null; });
            if (c[1] === 'nokit') { delete w.ctx.spell; w.missing.delete('ctx.spell'); }
            else w.spellAnswer = c[1];
            if (c[1] === 'throws') w.rec.setHost = (t) => { w.rec.calls.push(['setHost', t]); throw new Error('setHost broke'); };
            if (c[1] === 'odd') w.rec.setHost = (t) => { w.rec.calls.push(['setHost', t]); return Promise.resolve({ ok: false, why: 'constructor' }); };
            let s = await open(w, 'p11');
            const n = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:server');
            await flush(); await clock.tick(10);
            s = await frame(w);
            const msg = c[3] ? textOf(s, c[3]) : null;
            const okMsg = c[3] ? !!msg && msg.color === AMBER && !s.has(/Наберите один раз латиницей/) : s.has(/^Наберите один раз латиницей — только имя сайта, без паролей\.$/);
            ok(recCalls(w, n) === c[2] && okMsg && (!c[4] || c[4](s)) && (c[1] === 'nokit' || w.spells[0] === 'Адрес сервера'),
                T + ': keyboard ' + c[0] + ': ' + (c[2] || 'no setHost') + (c[3] ? ', «' + c[3] + '» amber' : ', no message'), recCalls(w, n) + ' | ' + J(w.spells) + ' | ' + clip(s.all.join(' / '), 200));
            checkFrame(s, { view: 'p11', state: 'keyboard ' + c[0] });
        }
        // ---- parked only: moving, the row opens nothing ----
        {
            const w = await mk('moving', (v) => { v.up.state = 'idle'; });
            eng(w, 'cluster')._moving = () => true;
            let s = await open(w, 'p11');
            const t = textOf(s, 'Только на стоянке');
            const n = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:server');
            await flush(); s = await frame(w);
            ok(t && t.color === AMBER && !w.page.picker && !w.page.confirm && w.spells.length === 0 && recCalls(w, n) === '', T + ': moving: «Только на стоянке»; the server row opens nothing (no list, no keyboard)',
                (t ? t.color : 'no line') + ' | ' + J(w.spells) + ' | ' + recCalls(w, n));
            const w2 = await mk('moving, no server', (v) => { v.up.state = 'noserver'; v.up.host = null; });
            eng(w2, 'hud')._moving = () => true;
            let s2 = await open(w2, 'p11');
            s2 = await pressKey(w2, s2, 'rec:server');
            ok(w2.spells.length === 0, T + ': moving (the HUD engine\'s speed), no server: no keyboard', J(w2.spells));
            // the list open, then the car moves: «Другой адрес» opens nothing
            const w3 = await mk('moving later', (v) => { v.up.state = 'idle'; });
            let s3 = await open(w3, 'p11');
            s3 = await pressKey(w3, s3, 'rec:server');
            eng(w3, 'cluster')._moving = () => true;
            s3 = await pressKey(w3, s3, 'pick:other');
            ok(w3.spells.length === 0, T + ': the list open, then moving: «Другой адрес» opens no keyboard', J(w3.spells));
        }
        // ---- the switch ----
        {
            const w = await mk('switch', null, { values: {} });
            let s = await open(w, 'p11');
            s = await pressKey(w, s, 'set:recOn');
            const a = w.store.get('recOn');
            s = await pressKey(w, s, 'set:recOn');
            ok(a === true && w.store.get('recOn') === false, T + ': «Записывать поездки» writes recOn (the kit store) on and off', a + ' -> ' + w.store.get('recOn'));
        }
        // ---- rec.pageOpen; nothing written on open or leave ----
        {
            const w = await mk('page open');
            await goMain(w);
            const tree0 = treeOf(w.dir), writes0 = w.store.writes.length, n = w.rec.calls.length;
            let s = await open(w, 'p11');
            const opened = recCalls(w, n);
            s = await pressAt(w, s, 0);                     // ‹ Back
            const closed = recCalls(w, n);
            await open(w, 'p11');
            await back(w);                                  // the controller pushed left
            const tree1 = treeOf(w.dir);
            ok(opened === 'pageOpen true' && closed === 'pageOpen true, pageOpen false' && recCalls(w, n) === 'pageOpen true, pageOpen false, pageOpen true, pageOpen false',
                T + ': opening the view calls rec.pageOpen(true), Back and the controller rec.pageOpen(false), nothing else', recCalls(w, n));
            ok(tree0 === tree1 && w.store.writes.length === writes0, T + ': opening and leaving the view writes nothing (data folder, settings)', w.store.writes.slice(writes0).map((x) => x[0]).join(', ') || 'files changed');
            // a list over it is no leaving; the screen hidden and shown again with it on top: pageOpen(false / true)
            s = await open(w, 'p11');
            const n2 = w.rec.calls.length;
            s = await pressKey(w, s, 'rec:wipe');
            s = await pressKey(w, s, 'confirm:no');
            w.visFns.forEach((fn) => fn('MAIN', false));
            w.visFns.forEach((fn) => fn('MAIN', true));
            ok(recCalls(w, n2) === 'pageOpen false, pageOpen true', T + ': a question over it is no leaving; the screen hidden / shown: pageOpen(false) / pageOpen(true)', recCalls(w, n2));
            await goMain(w);
            const n3 = w.rec.calls.length;
            w.visFns.forEach((fn) => fn('MAIN', false));
            ok(recCalls(w, n3) === '', T + ': the screen hidden on another view: no pageOpen', recCalls(w, n3));
            // the recorder's onChange redraws
            const k0 = w.kicks;
            w.rec.listeners.forEach((fn) => fn());
            ok(w.rec.listeners.length === 1 && w.kicks > k0, T + ': the page listens to rec.onChange() once and redraws', w.rec.listeners.length + ' listeners, kicks ' + (w.kicks - k0));
        }
        // ---- never the key or a position: drawn (every state, the developer details) or logged ----
        {
            const leaks = [];
            const look = (s, where) => s.all.forEach((x) => { if (x.indexOf(REC_KEY.slice(0, 12)) >= 0 || /55[.,]75|37[.,]62/.test(x)) leaks.push(where + ': "' + clip(x) + '"'); });
            for (const st of ['idle', 'pairing', 'refused', 'retry', 'dns']) {
                const w = await mk('canary ' + st, (v) => { v.up.state = st; v.up.code = st === 'pairing' ? '482193' : null; v.rec = 'rec'; v.trip = { id: 'x', secs: 9 }; });
                look(await open(w, 'p11'), st);
                look(await open(w, 'details'), st + ' details');
                look(await open(w, 'more'), st + ' more');
                w.logLines.forEach((x) => { if (x.indexOf(REC_KEY.slice(0, 12)) >= 0 || /55\.75|37\.62/.test(x)) leaks.push(st + ' log: ' + clip(x)); });
            }
            ok(!leaks.length, T + ': the key and the position a view carries are never drawn (view, More, developer details) nor logged', leaks.slice(0, 5).join('; '));
            const w = await mk('details');
            const d = await open(w, 'details');
            ok(d.has(/^Recorder: car-3f9a2c · on · rec off · up sending · q 2 sent - bad 7 lost 0 · 4\.2 of 32\.0 MiB · HTTP 201 · GPS ok$/) && !d.has(/rec\.example\.ru/),
                T + ': developer details: the recorder\'s line (car id, states, queue, cap, HTTP, GPS), not the server', clip(d.all.filter((x) => /Recorder/.test(x)).join(' / ')));
            const wt = await mk('details tls', (v) => { v.up.state = 'tls'; v.up.why = 'date'; v.up.http = null; });
            const dt = await open(wt, 'details');
            ok(dt.has(/ · up tls \(date\) · .* · HTTP - · /), T + ': developer details: the upload\'s why (tls date), no HTTP status as "-"', clip(dt.all.filter((x) => /Recorder/.test(x)).join(' / ')));
            // CAR1: the GPS watch breaker's state, for P1 (an init that never settled holds the one native queue)
            const wh = await mk('details hung', (v) => { v.watch = 'hung'; v.gps = 'unknown'; });
            const dh = await open(wh, 'details');
            const ws = await mk('details skipped', (v) => { v.watch = 'skipped'; v.gps = 'none'; });
            const ds = await open(ws, 'details');
            ok(dh.has(/ · GPS unknown · GPS watch hung: engine units, nav, warnings wait until a restart$/) && ds.has(/ · GPS none · GPS watch hung last run: not watched$/) && !d.has(/watch hung/),
                T + ': developer details: the GPS watch hung now, or last run (skipped); nothing when it settled', clip(dh.all.concat(ds.all).filter((x) => /Recorder/.test(x)).join(' / ')));
            const w0 = await mk('details, no recorder', null, { recorder: null });
            const d0 = await open(w0, 'details');
            ok(d0.has(/^Recorder: did not start \(see the log\)$/), T + ': developer details without a recorder: "did not start"', clip(d0.all.filter((x) => /Recorder/.test(x)).join(' / ')));
        }
        // ---- a recorder that throws: the page goes on (warned once, never an error) ----
        {
            const w = await mk('throws');
            w.rec.view = () => { throw new Error('view broke'); };
            w.rec.pageOpen = () => { throw new Error('pageOpen broke'); };
            const t = await recTile(w);
            const s = await open(w, 'p11');
            await back(w);
            const warns = w.logLines.filter((x) => /recorder (view|pageOpen): .* broke/.test(x));
            ok(t && t.text === 'не запустился' && t.warn && s.has(/^Самописец не запустился$/) && warns.length === 2 && warns.every((x) => /^W /.test(x)),
                T + ': view() and pageOpen() throwing: «не запустился», the page goes on, each warned once', J(t && t.text) + ' | ' + warns.join(' / '));
        }
        // ---- R3: page_recorder.js that does not load: the tile says so, the page goes on ----
        {
            const file = path.join(SHARED, 'page_recorder.js');
            const load0 = Module._load;
            Module._load = function (req, parent) {
                if (/page_recorder$/.test(req) && parent && parent.filename && path.dirname(parent.filename) === SHARED) throw new SyntaxError('Unexpected token (a broken page_recorder.js)');
                return load0.apply(this, arguments);
            };
            // page.js loaded afresh too: a page.js that required page_recorder.js at its top would fail to load here
            const pageFile = path.join(SHARED, 'page.js');
            const cached = require.cache[file], cachedPage = require.cache[pageFile];
            delete require.cache[file];
            delete require.cache[pageFile];
            let w = null;
            try {
                const np = problems.length;
                w = await mk('broken file');
                const t = await recTile(w);
                const d = await open(w, 'details');
                const logged = problems.splice(np).filter((x) => /page_recorder\.js did not load/.test(x));
                ok(t && t.text === 'не запустился' && t.warn && w.page && logged.length === 1 && d.has(/^Recorder: page_recorder\.js did not load/),
                    T + ': page_recorder.js that does not load: the tile «не запустился», the page and Checks go on, one error logged', J(t && { text: t.text, warn: t.warn }) + ' | ' + logged.length);
                if (t) {
                    const more = await open(w, 'more');
                    const s = await pressKey(w, more, 'tile:rec');
                    ok(s.sig === more.sig, T + ': that tile opens nothing (More stays)', s.keys.slice(0, 3).join(' '));
                }
            } finally {
                Module._load = load0;
                if (cached) require.cache[file] = cached;
                if (cachedPage) require.cache[pageFile] = cachedPage;
            }
        }
    } catch (e) { fail(T, e.stack.split('\n').slice(0, 3).join(' | ')); }
    clock.setWall(0);
}

/* ---------------- More > Demo: one demo at a time (the drive, demo_script.js; BMW's warnings, alerts_demo.js) ---------------- */

async function demoButtons() {
    for (const lang of ['ru', 'en']) {
        const T = lang + ' Демо';
        let w;
        try {
            w = await makeWorld({ name: lang + ' demo buttons', lang });
            await clock.tick(1100);
            const c = eng(w, 'cluster'), h = eng(w, 'hud');
            let s = await open(w, 'p9');
            if (!ok(s.keys.indexOf('demo:play') >= 0 && s.keys.indexOf('demo:alerts') >= 0, T + ': both buttons can be pressed', s.keys.join(' '))) continue;
            s = await pressKey(w, s, 'demo:play');
            const drive = c.demoPlaying() && h.demoPlaying();
            s = await pressKey(w, s, 'demo:alerts');
            ok(drive && c.alertsDemoPlaying() && !c.demoPlaying() && !h.demoPlaying(), T + ': "Show BMW warnings" stops the drive demo on both displays and starts on the cluster',
                J({ drive, alerts: c.alertsDemoPlaying(), c: c.demoPlaying(), h: h.demoPlaying() }));
            ok((s.tabs && s.tabs.badges || []).some((b) => b.text === (lang === 'ru' ? 'ДЕМО' : 'DEMO')), T + ': the header says DEMO while BMW\'s warnings play', J(s.tabs && s.tabs.badges));
            if (lang === 'ru') ok(s.has(/^Остановить показ$/) && s.has(/^1 из 10: Машина впереди: внимание$/) && s.has(/^Идёт на приборах · осталось 59 с$/), T + ': "Остановить показ", the step and the time left', clip(s.all.join(' / '), 200));
            await clock.tick(12000);
            s = await frame(w);
            if (lang === 'ru') ok(s.has(/^3 из 10: Пешеход впереди$/), T + ': the step moves on with the show', clip(s.all.join(' / '), 200));
            s = await pressKey(w, s, 'demo:play');
            ok(!c.alertsDemoPlaying() && c.demoPlaying() && h.demoPlaying(), T + ': "Play the demo" stops BMW\'s warnings and plays on both displays');
            s = await pressKey(w, s, 'demo:play');
            s = await pressKey(w, s, 'demo:alerts');
            const ph = w.page.status.phrase({});
            ok(ph.tone === 'demo' && typeof ph.run === 'function', T + ': the main screen\'s line says the warnings demo plays', J(ph.text));
            ph.run();
            ok(!c.alertsDemoPlaying() && !c.demoPlaying(), T + ': pressing that line stops it');
            // the car's own speed: the button goes grey and says why (hud.js alertsDemoBlocked, the real Car)
            c.demo.real.live.speed = 20;
            s = await frame(w);
            ok(s.keys.indexOf('demo:alerts') < 0 && (lang !== 'ru' || s.has(/Остановитесь, чтобы показать демо/)), T + ': at 20 km/h the button can\'t be pressed and says why');
            c.demo.real.live.speed = 0;
        } catch (e) { fail(T, e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
}
const J = (x) => JSON.stringify(x);

/* ---------------- the run ---------------- */

/** UI6: what the docs say of the recorder's page is what the page draws (its tile's place, the flash line, pairing). */
async function recorderDocs() {
    const rd = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return ''; } };
    const ch = rd('CHANGELOG.md'), readme = rd('README.md'), app = rd('apps/cat_clusters/README.md'), pr = rd(path.join('shared', 'page_recorder.js'));
    const w = await makeWorld({ name: 'docs', lang: 'ru', values: { recOn: true } });
    const s = await open(w, 'more');
    const tiles = s.keys.filter((k) => /^tile:/.test(k));
    const n = tiles.indexOf('tile:rec') + 1, prev = tiles[n - 2];
    const nth = n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
    ok(n > 0 && prev === 'tile:demo' && ch.indexOf('a new tile after «Демо» (the ' + nth + '; the grid is now full at ' + tiles.length + ')') > 0 &&
        pr.indexOf("More's " + nth + ' tile, after Demo') > 0 && !/\b12th tile\b|More's 12th/.test(ch + pr),
        'docs: «Самописец» is the ' + nth + ' of ' + tiles.length + ' tiles in More, after «Демо», as the CHANGELOG and page_recorder.js say (UI6)', tiles.join(' '));
    const bullet = (/\*\*«ОТПРАВКА»\*\*[^\n]*/.exec(app) || [''])[0];
    const iOpen = bullet.indexOf('«Открыть сопряжение»'), iCode = bullet.indexOf('6-digit code'), iOk = bullet.indexOf('«Принять»');
    ok(/«На флеше: \d+,\d из 32,0 МБ · \d+ поезд/.test(app) && !/из 32 МБ/.test(app) && iOpen > 0 && iOpen < iCode && iCode < iOk,
        'docs: the app README quotes the flash line as the page draws it (32,0 МБ) and pairing in its order: open pairing, then the code, then «Принять» (UI6)', [iOpen, iCode, iOk].join(' '));
    const recPart = readme.slice(readme.indexOf('## Trip recorder'), readme.indexOf('## Install'));
    ok(/public DNS/.test(recPart) && /publicDns/.test(recPart) && !/Nothing is sent anywhere else/.test(recPart),
        'docs: README names the one other thing that leaves the car (the server\'s name to public DNS, publicDns) (UI6)');
    const unchecked = (/\*\*Not yet checked on a car:\*\*[\s\S]*?\n {2}- \*\*/.exec(ch.slice(Math.max(0, ch.indexOf('**Cat Clusters 0.29.0')))) || [''])[0];   // 0.29.0's entry (0.33.0 has one of its own above it)
    ok(/machine id when the app can read it/.test(ch) && /\/etc\/machine-id/.test(unchecked), 'docs: the car id survives a wipe only if the app can read the machine id; the CHANGELOG lists that as not checked yet (UI6)');
    const shots = (readme + '\n' + app).split('\n').filter((l) => /page-more\.png/.test(l));
    ok(shots.length === 2 && shots.every((l) => /0\.28\.0/.test(l)), 'docs: the More screenshot (11 tiles, no «Самописец») is captioned as 0.28.0\'s until it is retaken (UI6)', shots.join(' | '));
    dispose(w);
}

/**
 * 0.29.1: the real waze.js on the cluster engine, fed Maps on cluster's status as it was on the owner's night of Dec 16
 * (the service restarted in the middle of the phone's stream: "Stream lost", the HUD map gone): the main screen and the
 * map's tile say it, the developer details add the HUD map's state, why and reason (waze-on-cluster 0.16.10); a status
 * without hud_why (0.16.9), without hud_state, and none at all.
 */
async function wazeHud() {
    const T = 'map: the phone\'s stream lost';
    const night = { state: 'idle', target: 'map', reason: 'Stream lost', hud: 1, hud_state: 'idle', hud_why: 'stream_lost',
        hud_reason: 'Stream lost: the stream arrives with nothing decoded since 00:18:22' };
    // the engines are never started here: no poll of the file, want() as _wazeWant would say it for Track
    const feed = (w, j) => { const c = eng(w, 'cluster'); c.waze._poll = () => {}; c.waze.want(true); c.waze._update(j ? c.waze.constructor._statusOf(j) : null); };
    const devLine = (d) => d.all.filter((x) => /^Waze: /.test(x)).join(' / ');
    for (const lang of ['ru', 'en']) {
        const w = await makeWorld({ name: lang + ' ' + T, lang, values: { c_mapInTheme: true } });
        feed(w, night);
        await clock.tick(1100);
        const s = await frame(w);
        const said = lang === 'ru' ? 'пропала карта телефона: переподключите телефон' : 'the phone\'s map is lost: reconnect the phone';
        const head = lang === 'ru' ? 'Всё работает, кроме карты: ' : 'Everything works except the map: ';
        ok(statusOf(s) === head + said && s.all.indexOf(said) >= 0, T + ' (' + lang + '): the main screen says it, and the map\'s tile', clip(statusOf(s)) + ' | ' + clip(s.all.filter((x) => /карт|map/i.test(x)).join(' / '), 200));
        if (lang !== 'ru') { dispose(w); continue; }
        let d = await open(w, 'details');
        ok(devLine(d) === 'Waze: the phone\'s map is lost: reconnect the phone · HUD map: idle stream_lost (Stream lost: the stream arrives with nothing decoded since 00:18:22)',
            T + ': developer details: "Waze: …" then the HUD map\'s state, why and reason', devLine(d));
        const cases = [
            [{ state: 'idle', target: 'map', hud_state: 'showing' }, 'Waze: Waiting for the map · HUD map: showing', 'a 0.16.9 status (hud_state only)'],
            [{ state: 'idle', target: 'map', hud_state: 'showing', hud_why: '', hud_reason: '' }, 'Waze: Waiting for the map · HUD map: showing', 'the HUD map shown (hud_why "")'],
            [{ state: 'idle', target: 'map', hud_state: 'off', hud_why: 'off', hud_reason: '' }, 'Waze: Waiting for the map · HUD map: off', 'the HUD map off (why = state said once)'],
            [{ state: 'idle', target: 'map', hud_state: 'starting', hud_why: 'slot_stock', hud_reason: 'the stock map holds the slot' }, 'Waze: Waiting for the map · HUD map: starting slot_stock (the stock map holds the slot)', 'the slot held by BMW'],
            [{ state: 'idle', target: 'map' }, 'Waze: Waiting for the map', 'a status without hud_state'],
            [null, 'Waze: Maps on cluster isn\'t running', 'no status file'],
        ];
        for (const k of cases) {
            feed(w, k[0]);
            await clock.tick(1100);
            d = await open(w, 'details');
            ok(devLine(d) === k[1], T + ': developer details, ' + k[2] + ': "' + k[1] + '"', devLine(d));
        }
        dispose(w);
    }
}

/**
 * 0.30.0: «Карта ночью» on «Ещё › Вид приборов» (P3): only while the map is in the theme, right under «Карта в теме»,
 * 100 % / 80 % / 60 % in a list, saved as c_mapNight; English «Map at night».
 */
async function mapNightRow() {
    const T = 'map at night';
    const item = APP_JSON.settings.find((x) => x.key === 'c_mapNight');
    ok(!!item && item.default === 100 && JSON.stringify(item.options.map((o) => o[0])) === '[100,80,60]' && PAGE_TEXT && PAGE_TEXT.RU['Map at night'] === 'Карта ночью',
        T + ': app.json c_mapNight 100 / 80 / 60 (100 by default), «Карта ночью» in page_text');
    let w = await makeWorld({ name: T + ' off', lang: 'ru', values: { c_mapInTheme: false } });
    let s = await open(w, 'p3');
    ok(!s.has(/Карта ночью/) && s.keys.indexOf('set:mapNight') < 0, T + ': the map not in the theme: no «Карта ночью»', clip(s.all.join(' / '), 200));
    dispose(w);
    w = await makeWorld({ name: T, lang: 'ru', values: { c_mapInTheme: true } });
    s = await open(w, 'p3');
    checkFrame(s, { view: 'p3' });         // the size, cut, target and Latin checks on the view with the row (reported with the views)
    const i = s.keys.indexOf('set:mapNight'), m = s.keys.indexOf('set:mapInTheme');
    ok(i >= 0 && s.label(i).indexOf('Карта ночью') >= 0 && s.label(i).indexOf('100 %') >= 0 && m >= 0 && s.targets[i].y > s.targets[m].y && Math.abs(s.targets[i].x - s.targets[m].x) < 2,
        T + ': the map in the theme: «Карта ночью · 100 %» under «Карта в теме», in the left column', i >= 0 ? s.label(i) : clip(s.keys.join(' '), 200));
    s = await pressKey(w, s, 'set:mapNight');
    const picks = s.keys.filter((k) => /^pick:\d/.test(k));
    ok(w.page.picker && picks.join(' ') === 'pick:100 pick:80 pick:60' && s.has(/^100 %$/) && s.has(/^80 %$/) && s.has(/^60 %$/), T + ': a list of 100 %, 80 %, 60 %', picks.join(' '));
    s = await pressKey(w, s, 'pick:80');
    const j = s.keys.indexOf('set:mapNight');
    ok(w.store.get('c_mapNight') === 80 && j >= 0 && s.label(j).indexOf('80 %') >= 0 && !w.page.picker, T + ': 80 % picked: saved as c_mapNight 80, the row says it', String(w.store.get('c_mapNight')));
    dispose(w);
    w = await makeWorld({ name: T + ' en', lang: 'en', values: { c_mapInTheme: true, c_mapNight: 60 } });
    s = await open(w, 'p3');
    checkFrame(s, { view: 'p3' });
    const k = s.keys.indexOf('set:mapNight');
    ok(k >= 0 && /Map at night/.test(s.label(k)) && /60 %/.test(s.label(k)), T + ' (en): «Map at night · 60 %»', k >= 0 ? s.label(k) : '');
    dispose(w);
}

/* ---------------- 0.32: «Карта» and «Карта › Ещё» (page_map.js on shared/woc_ctl.js) ---------------- */

/**
 * Puts Maps on cluster's state into a world's woc_ctl.js as its sockets would have brought it: o.W the render's status
 * (waze.js's file, and its socket's last line while ours: o.owner, default true with a W), o.busy (the old app holds the
 * render's socket), o.ps patchd's status (its socket held), o.M the activation marker, o.installed, o.kmh the car's own
 * speed now (o.stillMs standing that long), o.lever, o.rs / o.msg (an answer). No socket is opened here (map_check.js
 * drives the real ones): what is sent goes to w.mapSent.
 */
function mapState(w, o) {
    const wc = w.woc;
    if (!wc) return;
    const WocCtl = require(path.join(SHARED, 'woc_ctl.js'));
    const now = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
    wc._apply = () => {};
    w.mapSent = w.mapSent || [];
    const sock = (which) => ({ write: (d) => { String(d).split('\n').filter(Boolean).forEach((l) => w.mapSent.push(which + ' ' + l)); return true; }, end() {}, destroy() {} });
    const c = eng(w, 'cluster');
    if (o.W !== undefined && c && c.waze) { c.waze.st = o.W ? WocCtl.statusOf(o.W) : null; c.waze.stAt = now(); }
    if (o.W && o.owner !== false && !o.busy) { wc.ctl.sock = sock('ctl'); wc.ctl.owner = true; wc.ctl.st = WocCtl.statusOf(o.W); wc.ctl.stAt = now(); }
    if (o.busy) { wc.ctl.sock = null; wc.ctl.owner = false; wc.ctl.busy = true; }
    if (o.ps) { wc.pt.sock = sock('patch'); wc.pt.kind = 'hold'; wc.ps = o.ps; wc.psAt = now(); }
    wc.files = { at: Infinity, reading: false, marker: o.M || null, installed: o.installed !== false };
    if (o.kmh !== undefined) wc.spd = { sub: null, starting: false, v: o.kmh, at: now(), still: o.kmh < 1 ? now() - (o.stillMs || 10000) : 0, n: 1 };
    if (o.lever !== undefined) w.engines.forEach((e) => { if (e.hud && e.hud.demo && e.hud.demo.real) e.hud.demo.real.live.stage = o.lever; });
    if (o.rs) wc.rs = o.rs;
    if (o.msg) wc.msg = o.msg;
}
// the render's and patchd's statuses the map views are drawn in
const MW = (o) => Object.assign({ ev: 'status', state: 'showing', target: 'map', hosted: 1, reason: '', cluster: 1, hud: 1, hud_state: 'showing', hud_why: '', hud_reason: '',
    hud_width_pct: 57, hud_max_pct: 100, hud_x: 0, hud_y: 0, hud_width_asked: 0, hud_x_asked: 0, hud_y_asked: 0, hud_keep_shown: 0, hud_turn_card: 1, hud_card: 'on',
    hide_bmw_guidance: 0 }, o || {});
const MIRROR = (o) => Object.assign({ source: 'mirror', mirror: 'carplay', mirror_state: 'showing', mirror_why: '', mirror_screen: 'carplay', mirror_crop: 'map', mirror_crop_now: 'route',
    mirror_zoom: 1, mirror_dx: 0, mirror_dy: -2, mirror_fps: 10, mirror_rate: 9.8 }, o || {});
const MPS = (o) => Object.assign({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480', safe: null, mapurl: 'patched', view: 'map', view_applied: 'map',
    removable: true, busy: null, restart: { state: 'idle' }, aa: { state: 'original' }, wifi: { band: '5', iface: 'p2p0', freq: 5745 }, own_settings: false,
    carplay_restart: { possible: true, state: 'idle', left: 5 } }, o || {});
const LOST = { state: 'idle', reason: 'Stream lost', hud_state: 'idle', hud_why: 'stream_lost', hud_reason: 'Stream lost: the stream arrives with nothing decoded since 00:18:22' };

async function mapViews(lang) {
    const R = lang === 'ru';
    const S = [
        { state: 'all well, the HUD on', o: { W: MW(), ps: MPS(), kmh: 0 }, expect: R && [/^в теме Track и на HUD$/, /^HUD: показана$/, /^Размер$/, /стандартный \(57 %\)/, /^Положение$/, /Стрелка манёвра на HUD/, /Поверх окон BMW/] },
        { state: 'the HUD map moved and sized', o: { W: MW({ hud_width_pct: 70, hud_width_asked: 70, hud_x: 30, hud_y: -20, hud_x_asked: 30, hud_y_asked: -20, hud_keep_shown: 1 }), ps: MPS() }, expect: R && [/^70 %$/] },
        { state: 'the copy and the HUD', o: { W: MW(MIRROR()), ps: MPS() }, expect: R && [/^HUD$/, /^Копия$/, /В окне темы/] , tab: 'tab:copy', expectTab: R && [/Копия: идёт, 10 к\/с/, /^Обрезка$/, /Только карта \(авто\)/, /^Крупнее$/, /^Мельче$/, /Масштаб 1, сдвиг 0, -2/, /Кадров в секунду/, /^По центру$/],
            // L-6: one «Сбросить» on the copy's tab (the zoom's); the shift's own is «По центру», as the HUD map's place
            tabCheck: (s) => s.all.filter((x) => x === 'Сбросить').length === 1 || 'two «Сбросить» on the copy\'s tab' },
        { state: 'the copy alone, failed', o: { W: MW(Object.assign(MIRROR({ mirror_state: 'failed', mirror_why: 'no_frames' }), { hud: 0, hud_why: 'off' })), ps: MPS() }, expect: R && [/Копия: не работает: кадры не приходят/] },
        { state: 'the copy, an unknown why', o: { W: MW(Object.assign(MIRROR({ mirror_state: 'retrying', mirror_why: 'brand_new' }), { hud: 0, hud_why: 'off' })), ps: MPS() }, expect: R && [/brand_new/] },
        { state: 'the HUD map lost, restart possible', o: { W: MW(LOST), ps: MPS(), kmh: 0 }, expect: R && [/пропала карта телефона: «Вернуть карту на HUD» или переподключите телефон/, /^Вернуть карту на HUD$/], key: 'restore' },
        { state: 'the cluster map lost', o: { W: MW({ state: 'idle', reason: 'Stream lost: the decoder gave up', hud: 0, hud_why: 'off' }), ps: MPS(), kmh: 0 }, expect: R && [/^Вернуть карту$/], key: 'restore' },
        { state: 'the HUD map lost, woc 0.16.10', o: { W: MW(LOST), ps: MPS({ carplay_restart: undefined }) }, expect: R && [/Обновите «Карты на приборах» или переподключите телефон/], nokey: 'restore' },
        // O-7: «стоим»'s reasons, each in its own words
        { state: 'the HUD map lost, moving', o: { W: MW(LOST), ps: MPS(), kmh: 30 }, expect: R && [/^машина едет$/], nokey: 'restore' },
        { state: 'the HUD map lost, lever in D', o: { W: MW(LOST), ps: MPS(), kmh: 0, lever: 'D' }, expect: R && [/^рычаг не в P$/], nokey: 'restore' },
        { state: 'the HUD map lost, no speed', o: { W: MW(LOST), ps: MPS() }, expect: R && [/^нет скорости машины$/], nokey: 'restore' },
        { state: 'the HUD map lost, a restart refused (limit)', o: { W: MW(LOST), ps: MPS(), kmh: 0, rs: { phase: 'failed', code: 'limit', reason: 'restarted 40 s ago; possible again in 80 s', possibleAt: 0 } },
            pre: (w) => { w.woc.rs.possibleAt = Date.now() + 80000; }, expect: R && [/можно снова через 80 с/, /restarted 40 s ago; possible again in 80 s/], nokey: 'restore' },
        // O-5: patchd cannot restart CarPlay until iDrive restarts: no button, no button named, one wording in both views
        { state: 'the HUD map lost, the restart not possible', o: { W: MW(LOST), ps: MPS({ carplay_restart: { possible: false, blocked: 'the test says the restart entry is not loaded this boot', state: 'idle', left: 5 } }), kmh: 0 },
            expect: R && [/^пропала карта телефона: переподключите телефон$/, /^Перезапуск CarPlay: до перезапуска iDrive нельзя$/], noexpect: [/^Вернуть карту на HUD$/, /больше нельзя/], nokey: 'restore',
            expectMore: R && [/^Перезапуск CarPlay: до перезапуска iDrive нельзя$/] },
        // L-4: refused with nothing newer from patchd: the button off under the refusal
        { state: 'the HUD map lost, refused: not armed', o: { W: MW(LOST), ps: MPS(), kmh: 0, rs: { phase: 'failed', code: 'not-armed', reason: 'the next CarPlay start would come without the map (the test\'s words)', at: 0 } },
            pre: (w) => { w.woc.rs.at = w.woc.psAt + 1; }, expect: R && [/^после перезапуска карты не будет: перезапустите iDrive$/], nokey: 'restore' },
        // L-1: patchd's reason longer than its room: cut with «…», never silently
        { state: 'the HUD map lost, refused: boot limit, a long reason', o: { W: MW(LOST), ps: MPS(), kmh: 0, rs: { phase: 'failed', code: 'boot-limit', at: 0,
            reason: 'five CarPlay restarts were used since the head unit started; the next one only after a real head-unit start, which switching the car off does not give, as the test says at length here' } },
            rawWhole: 'five CarPlay restarts were used since the head unit started; the next one only after a real head-unit start, which switching the car off does not give, as the test says at length here' },
        { state: 'the HUD map lost, restarting', o: { W: MW(LOST), ps: MPS({ busy: 'carplay-restart', carplay_restart: { possible: true, state: 'restarting', left: 4 } }), kmh: 0, rs: { phase: 'restarting' } }, expect: R && [/Перезапускаю CarPlay…/] },
        { state: 'the map back', o: { W: MW(), ps: MPS(), kmh: 0, rs: { phase: 'back' } }, expect: R && [/Карта вернулась/] },
        { state: 'the map not back', o: { W: MW(LOST), ps: MPS({ carplay_restart: { possible: true, state: 'done', left: 4, possibleAt: 0 } }), kmh: 0, rs: { phase: 'notBack' } }, expect: R && [/Карта не вернулась: выключите и включите машину/] },
        { state: 'the old app holds the render', o: { W: MW(), ps: MPS(), busy: true }, expect: R && [/Открыты «Карты на приборах»: закройте их, чтобы менять здесь/], nokey: 'set:show' },
        { state: 'own driver settings', o: { W: MW(), ps: MPS({ own_settings: true }) }, expect: R && [/Свои настройки водителей включены в «Картах на приборах»: меняйте там/], nokey: 'set:show' },
        { state: 'a refused save', o: { W: MW(), ps: MPS(), msg: { kind: 'refused', cmd: 'hud-size', reason: 'HUD width must be 0 or 20-100 %' } }, expect: R && [/«Карты на приборах» не сохранили это/, /HUD width must be 0 or 20-100 %/] },
        { state: 'no patchd', o: { W: MW() }, expect: R && [/нет связи с «Картами на приборах»/] },
        { state: 'not running', o: { W: null }, expect: R && [/^не запущена$/] },
        // L-5: the status line says the same as the card: not installed, not «не запущены»
        { state: 'not installed', o: { W: null, installed: false }, expect: R && [/не установлена: «Карты на приборах» в Store/], main: R && [/^Всё работает, кроме карты: не установлены «Карты на приборах»$/] },
        { state: 'not supported', o: { W: MW({ state: 'unsupported', cluster: 0, hud: 0 }) }, expect: R && [/эта машина не поддерживается/] },
        { state: 'a change waits, parked', o: { W: MW(), ps: MPS({ state: 'unknown', reason: 'carplay runs the original binary until the next head-unit start', pending: 'apply', carplay: 'deferred' }), kmh: 0 },
            expect: R && [/перезапустите iDrive, чтобы закончить/, /^Перезапустить iDrive$/], key: 'reboot' },
        { state: 'a change waits, possible later', o: { W: MW(), ps: MPS({ pending: 'apply', restart: { state: 'failed', code: 'refused', reason: 'nsm refused', possibleAt: 0 } }), kmh: 0 },
            pre: (w) => { w.woc.ps.restart.possibleAt = Date.now() + 5 * 60000; }, expect: R && [/можно снова через 5 мин/, /^nsm refused$/], nokey: 'reboot' },
        { state: 'the marker of this boot, moving', o: { W: MW(), ps: MPS(), M: { action: 'apply', reason: 'x' }, kmh: 40 }, expect: R && [/перезапустите iDrive, чтобы закончить/, /^машина едет$/], nokey: 'reboot' },
        // K-2 / O-4: turning the patch on or off restarts CarPlay where patchd can: a question, parked only
        { state: 'the map off in CarPlay', o: { W: MW({ state: 'idle', hud_why: 'no_phone_stream' }), ps: MPS({ state: 'original', removable: false }), kmh: 0 }, expect: R && [/нужно включить карту/, /^Включить карту$/], key: 'apply',
            press: 'apply', expectPress: R && [/^Включить карту\?$/, /CarPlay сразу перезапустится, где это можно: экран погаснет на 15-20 секунд, телефон подключится сам\./, /Только на стоянке, рычаг в P\./] },
        { state: 'the map out of date', o: { W: MW(), ps: MPS({ mode: 'fifo' }), kmh: 0 }, expect: R && [/нужно обновить карту/, /^Обновить карту$/], key: 'apply', press: 'apply', expectPress: R && [/^Обновить карту\?$/] },
        { state: 'the map out of date, moving', o: { W: MW(), ps: MPS({ mapurl: 'outdated' }), kmh: 40 }, expect: R && [/нужно обновить карту/, /^Обновить карту$/, /^машина едет$/], nokey: 'apply',
            expectMore: R && [/^Выключить карту$/, /^машина едет$/], nokeyMore: 'revert' },
        { state: 'the map turned off, parked', o: { W: MW(), ps: MPS(), kmh: 0 }, morePress: 'revert',
            expectMorePress: R && [/^Выключить карту на приборах\?$/, /CarPlay сразу перезапустится, где это можно/, /Если идёт звонок через CarPlay/] },
        { state: 'recovered', o: { W: MW({ state: 'idle', hud_why: 'no_phone_stream' }), ps: MPS({ state: 'original', recovered: 3, removable: false }), kmh: 0 }, key: 'apply', press: 'apply', expectPress: R && [/Включить карту снова\?/, /iDrive перезапускался с этим патчем, и он был снят сам\./, /CarPlay сразу перезапустится/] },
        // L-3: patchd's operation on the CarPlay patch said by what it does
        { state: 'busy carplay, reverting', o: { W: MW(), ps: MPS({ busy: 'carplay', reason: 'reverting' }) }, expect: R && [/^Выключаю карту…$/], noexpect: [/^Включаю карту…$/] },
        { state: 'busy carplay, applying', o: { W: MW(), ps: MPS({ busy: 'carplay', reason: 'applying' }) }, expect: R && [/^Включаю карту…$/] },
        { state: 'busy carplay, no reason', o: { W: MW(), ps: MPS({ busy: 'carplay', state: 'busy' }) }, expect: R && [/^Идёт операция…$/] },
        // L-2: crowded states: nothing below the page (check 5), the actions kept
        { state: 'crowded: own settings refused, stale, the copy, the cluster map lost', o: { W: MW(Object.assign(MIRROR({ mirror: 'off', mirror_state: 'idle' }), { state: 'idle', reason: 'Stream lost: the decoder gave up', hud: 0, hud_why: 'off' })),
            ps: MPS({ mapurl: 'outdated' }), kmh: 0, msg: { kind: 'own', cmd: 'hud', reason: 'a driver has map settings of his own in Maps on cluster, as the test says here at some length' } }, key: 'apply' },
        { state: 'crowded: stale, the copy, lost, a refused restart and a refused save', o: { W: MW(Object.assign(MIRROR(), { state: 'idle', reason: 'Stream lost: the decoder gave up', hud: 0, hud_why: 'off' })),
            ps: MPS({ mode: 'fifo' }), kmh: 0, rs: { phase: 'failed', code: 'not-patched', at: 0, reason: 'the map patch is not in CarPlay now, the test says: apply it first and try again later' },
            msg: { kind: 'refused', cmd: 'hud', reason: 'the test\'s refusal of a save, long enough to need two lines in the column here' } }, key: 'apply' },
        { state: 'crowded: deferred, the copy, lost, refused: not armed, the head-unit restart failed', o: { W: MW(Object.assign(MIRROR(), { state: 'idle', reason: 'Stream lost: the decoder gave up', hud: 0, hud_why: 'off' })),
            ps: MPS({ carplay: 'deferred', restart: { state: 'failed', code: 'refused', reason: 'the head unit refused the restart, the test says, while something else ran there' } }), kmh: 0,
            rs: { phase: 'failed', code: 'not-armed', at: 0, reason: 'the next CarPlay start would come without the map (the test\'s words)' } }, key: 'reboot' },
        { state: 'built in', o: { W: MW({ cluster: 0, hud: 0 }), ps: MPS({ state: 'original', conflict: 'built in on this cluster (ID7 HIGH)' }) }, expect: R && [/карта уже встроена в приборку/], nokey: 'apply' },
        { state: 'off everywhere', o: { W: MW({ state: 'idle', cluster: 0, hud: 0, hud_why: 'off' }), ps: MPS() }, expect: R && [/^выключена$/, /^Нигде$/] },
        { state: 'frozen', o: { W: MW({ state: 'frozen', hud_why: 'frozen' }), ps: MPS() }, expect: R && [/картинка застыла: переподключите телефон/] },
        // L-6: «HUD» said once
        { state: 'HUD: BMW has it', o: { W: MW({ hud_why: 'slot_stock' }), ps: MPS() }, expect: R && [/^в теме Track · на HUD: сейчас у BMW$/, /^HUD: сейчас у BMW$/] },
        { state: 'HUD shared', o: { W: MW({ hud_why: 'shared', hud_others: 'Cat Clusters' }), ps: MPS() }, expect: R && [/^HUD: показана вместе с Cat Clusters$/] },
        { state: 'not hosted', o: { W: MW({ hosted: 0, hud: 0, hud_why: 'off' }), ps: MPS() }, expect: R && [/^на приборке BMW$/] },
        { state: 'no map from the phone', o: { W: MW({ state: 'idle', hud: 0, hud_why: 'off' }), ps: MPS() }, expect: R && [/нет карты от телефона: включите навигацию в CarPlay/] },
        { state: 'the restart asked', o: { W: MW(LOST), ps: MPS(), kmh: 0 }, key: 'restore', press: 'restore', expectPress: R && [/^Перезапустить CarPlay\?$/, /Экран CarPlay погаснет на 15-20 секунд, телефон подключится сам\./,
            /Если идёт звонок через CarPlay, звук уйдёт из машины или звонок прервётся\./, /Только на стоянке, рычаг в P\./, /^Перезапустить$/, /^Отмена$/], yes: true, expectYes: R && [/Спрашиваю…/] },
    ];
    const FAILING = ['views', 'size', 'glyph', 'latin', 'cut', 'target', 'main', 'back', 'cyrillic', 'chips', 'literal', 'words'];
    const found = () => Array.from(issues.values()).filter((x) => FAILING.indexOf(x.check) >= 0).length;
    const before = found();
    let drawn = 0, sentEarly = 0;
    for (const st of S) {
        const w = await makeWorld({ name: lang + ' map ' + st.state, lang, values: { c_mapInTheme: true, c_hudLayout: 'track', c_byMode: false } });
        try {
            mapState(w, st.o);
            if (st.pre) st.pre(w);
            await clock.tick(200);
            const where = lang + ' map [' + st.state + ']';
            if (st.main) {
                const m0 = await frame(w);
                st.main.forEach((re) => { if (!re.test(statusOf(m0))) issue('words', where + ' main', 'the status line is not ' + re + ' (' + clip(statusOf(m0), 200) + ')'); });
            }
            let s = await open(w, 'map');
            drawn++;
            checkFrame(s, { view: 'map', state: st.state });
            (st.expect || []).forEach((re) => { if (!s.has(re)) issue('words', where, 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
            (st.noexpect || []).forEach((re) => { if (s.has(re)) issue('words', where, 'a line ' + re + ' (it should not be there)'); });
            if (st.rawWhole) {
                const raw = (w.page._mapRaw || []).slice();
                const whole = raw.join(' ').indexOf(st.rawWhole) >= 0, marked = raw.length > 0 && /…$/.test(raw[raw.length - 1]);
                if (!whole && !marked) issue('words', where, 'patchd\'s reason cut with no «…»: ' + clip(raw.join(' | '), 200));
            }
            if (st.key && s.keys.indexOf(st.key) < 0) issue('words', where, 'no target ' + st.key + ' (' + s.keys.join(' ') + ')');
            if (st.nokey && s.keys.indexOf(st.nokey) >= 0) issue('words', where, 'a target ' + st.nokey + ' (it should not take a press here)');
            if (s.targets.length > 30) issue('target', where, s.targets.length + ' targets');
            if (st.tab) {
                s = await pressKey(w, s, st.tab);
                checkFrame(s, { view: 'map', state: st.state + ' ' + st.tab });
                (st.expectTab || []).forEach((re) => { if (!s.has(re)) issue('words', where + ' ' + st.tab, 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
                const tc = st.tabCheck && R ? st.tabCheck(s) : true;
                if (tc !== true) issue('words', where + ' ' + st.tab, String(tc));
            }
            if (st.press) {
                const n = w.mapSent.length;
                s = await pressKey(w, s, st.press);
                checkFrame(s, { view: 'map', state: st.state + ' (asked)' });
                (st.expectPress || []).forEach((re) => { if (!s.has(re)) issue('words', where + ' asked', 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
                if (w.mapSent.length !== n) { sentEarly++; issue('words', where + ' asked', 'sent before the answer: ' + w.mapSent.slice(n).join(' | ')); }
                if (st.yes) {
                    s = await pressKey(w, s, 'confirm:yes');
                    checkFrame(s, { view: 'map', state: st.state + ' (yes)' });
                    (st.expectYes || []).forEach((re) => { if (!s.has(re)) issue('words', where + ' yes', 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
                }
            }
            s = await open(w, 'mapMore');
            checkFrame(s, { view: 'mapMore', state: st.state });
            (st.expectMore || []).forEach((re) => { if (!s.has(re)) issue('words', where + ' more', 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
            if (st.nokeyMore && s.keys.indexOf(st.nokeyMore) >= 0) issue('words', where + ' more', 'a target ' + st.nokeyMore + ' (it should not take a press here)');
            if (st.morePress) {
                const n = w.mapSent.length;
                if (s.keys.indexOf(st.morePress) < 0) issue('words', where + ' more', 'no target ' + st.morePress);
                else {
                    s = await pressKey(w, s, st.morePress);
                    checkFrame(s, { view: 'mapMore', state: st.state + ' (asked)' });
                    (st.expectMorePress || []).forEach((re) => { if (!s.has(re)) issue('words', where + ' more asked', 'no ' + re + ' (' + clip(s.all.join(' / '), 300) + ')'); });
                    if (w.mapSent.length !== n) { sentEarly++; issue('words', where + ' more asked', 'sent before the answer: ' + w.mapSent.slice(n).join(' | ')); }
                }
            }
        } catch (e) { issue('views', lang + ' map ' + st.state, e.message.split('\n')[0]); }
        dispose(w);
    }
    ok(drawn === S.length, lang + ' 0.32 «Карта» and «Карта › Ещё»: drawn in ' + drawn + ' of ' + S.length + ' states (their checks with the views above)', String(drawn));
    ok(!sentEarly, lang + ' 0.32 «Карта»: a question first, nothing sent before its answer', String(sentEarly));
    ok(found() === before, lang + ' 0.32 «Карта»: every state\'s own words where C.6 puts them, and nothing cut, Latin or out of place', (found() - before) + ' new findings, listed with the checks below');
}

/* ---------------- 0.31.0: the developer details' two tabs, «Сигналы» (the signal probe, shared/sig_probe.js) ---------------- */

/**
 * A stand-in signal probe as the page sees it (sig_probe.js rows(), newState(), diag(), retry(), retried(), onChange):
 * rows in SigProbe.ROWS' order with the given states and values; each row also carries what a careless probe might
 * (a made-up position, the recorder's key): never drawn.
 */
function fakeSigProbe(o) {
    o = o || {};
    let SP = null;
    try { SP = require(path.join(SHARED, 'sig_probe.js')); } catch (e) { SP = null; }
    const keys = SP ? SP.ROWS.map((r) => r.key) : [];
    const sig = {
        retries: 0, listeners: [], ns: Object.assign({ Light: 'ok', VSM: 'absent' }, o.ns || {}), done: false,
        rows() {
            return keys.map((k, i) => {
                const st = (o.states || {})[k] || 'data';
                const last = st === 'data' ? ((o.last || {})[k] || 'v' + i + ' 0.000123') : null;
                const n = sig.counts && sig.counts[k] !== undefined ? sig.counts[k] : st === 'data' ? 10 + i : 0;
                return { key: k, label: k, n, last, state: st, pos: { lat: REC_LAT, lon: REC_LON }, key2: REC_KEY };
            });
        },
        newState() { return Object.assign({}, sig.ns); },
        diag() { return 'Signals: 5 of 23 seen · Light ' + sig.ns.Light + ' · VSM ' + sig.ns.VSM; },
        retry() { sig.retries++; sig.done = true; return true; },
        retried() { return sig.done; },
        onChange(fn) { sig.listeners.push(fn); return () => {}; },
    };
    return { sig, keys };
}

/** A world whose page has the probe (as main.js hands it: { recorder, clock, sig }). */
async function sigWorld(name, lang, sig) {
    const w = await makeWorld({ name, lang, hud: '480x240' });
    const Page = pageClass();
    try {
        w.page = new Page(w.ctx, w.engines, { recorder: w.rec, clock: w.clock, sig });
        await Promise.resolve(w.page.start());
    } catch (e) { problem('page start [' + w.name + ']', e && e.stack || e); }
    await flush();
    return w;
}

/** The texts of a frame below the chips, in one string per line (y), left to right. */
function linesOf(s) {
    const by = new Map();
    s.texts.filter((t) => !t.frame && t.x >= 280 && t.y > 120).forEach((t) => { const k = Math.round(t.y); if (!by.has(k)) by.set(k, []); by.get(k).push(t); });
    return Array.from(by.keys()).sort((a, b) => a - b).map((y) => by.get(y).sort((a, b) => a.x - b.x).map((t) => t.s).join(' | '));
}

async function sigDetails() {
    const T = '0.31.0 developer details';
    const ROWS_RU = {
        mode: 'Режим (FES HMI)', fesDyn: 'FES: динамика', fesStrat: 'FES: стратегия', fesDisp: 'FES: дисплей', dsc: 'Кнопка DSC', program: 'Программа КПП', gearbox: 'Состояние КПП',
        ddsGear: 'Передача на HUD BMW', ind: 'Поворотники (лампы)', ind2: 'Поворотники 2', stalk: 'Подрулевой переключатель', cds2Ind: 'Поворотники (CDS2)', autoHold: 'Auto Hold',
        epb: 'Стояночный тормоз (Vehicle2)', acc: 'Круиз / ACC', fullLoad: 'Полный газ', speed: 'Скорость: частота', gLong: 'Продольное g', gLat: 'Боковое g', yaw: 'Рыскание',
        torque: 'Момент: частота', lanes: 'Полосы', newIf: 'Новые интерфейсы',
    };
    const states = { fesDisp: 'absent', ind: 'waiting', ind2: 'skipped', stalk: 'hung', autoHold: 'none', lanes: 'none' };
    const last = { mode: 'SPORT_DYNAMIC', acc: 'sym 3 · set 60', speed: '43 Hz · p99 140 ms · bursts 12 %', fesDyn: '{"aVeryLongMemberName":"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"}' };
    const { sig, keys } = fakeSigProbe({ states, last, ns: { Light: 'ok', VSM: 'absent' } });
    ok(keys.length === 23 && keys.every((k) => ROWS_RU[k]), T + ': sig_probe.js ROWS: the 23 rows the page has words for', keys.join(' '));
    let w = await sigWorld(T + ' ru', 'ru', sig);
    let s = await open(w, 'details');
    checkFrame(s, { view: 'details', state: 'general, probe', dev: true });
    const gi = s.keys.indexOf('details:tab:gen'), si = s.keys.indexOf('details:tab:sig');
    ok(gi === 1 && si === 2 && s.label(gi) === 'Общее' && s.label(si) === 'Сигналы' && s.targets[gi].y === 64 && s.targets[gi].h === 52,
        T + ': two chips at y 64 after Back: «Общее» (details:tab:gen), «Сигналы» (details:tab:sig)', s.keys.slice(0, 4).join(' ') + ' / ' + s.label(gi) + ' / ' + s.label(si));
    ok(s.has(/^Signals: 5 of 23 seen · Light ok · VSM absent$/) && s.has(/^Recorder: /) && !s.has(/^Settings: /) && !s.has(/^Runs: /), T + ': «Общее»: the probe\'s line; no Settings line without restored, no Runs line without diag()',
        clip(s.all.filter((x) => /^(Signals|Settings|Runs|Recorder)/.test(x)).join(' / '), 200));
    const ver = s.texts.find((t) => /^Cat Clusters \d+\.\d+\.\d+/.test(t.s));
    const first = s.texts.filter((t) => !t.frame && t.x >= 290 && t.size === 18).sort((a, b) => a.y - b.y)[0];
    ok(ver && ver.y <= s.bottom - 8 && first && first.y >= 130, T + ': the lines from under the chips; the version above the bottom', (first && first.y) + ' .. ' + (ver ? ver.y : 'none') + ' (bottom ' + s.bottom + ')');
    // the run timer's line (hud.runs.diag, 0.31.0 part A): the process's one timer, as main.js hands both engines
    // ctx.runs (these worlds make none); its own diag() first, then a made-up one; and the settings restored (the
    // kit's store)
    const h = eng(w, 'cluster');
    const Runs = require(path.join(SHARED, 'runs.js'));
    const runs = new Runs({ hub: w.signals, settings: w.store, dataDir: w.dir, log: logger(w, 'runs') });
    w.engines.forEach((e) => { if (e.hud && !e.hud.runs) e.hud.runs = runs; });
    w.signals.feed('statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
    s = await frame(w);
    ok(h && h.runs === runs && s.has(/^Runs: 1 samples, (READY, )?0 done, 0 aborted$/),
        T + ': «Общее»: "Runs: " and the process\'s run timer\'s own diag() (shared/runs.js, one sample through the hub)',
        clip(s.all.filter((x) => /^Runs/.test(x)).join(' / '), 200));
    if (h && h.runs) h.runs.diag = () => '0-100 READY · last 4.93 s ok · best 4.81 s';
    w.store.restored = { from: 'bak', why: 'torn', bytes: 123, bakAt: Date.UTC(2026, 11, 16, 8, 30) };
    s = await frame(w);
    checkFrame(s, { view: 'details', state: 'general, runs, settings restored', dev: true });
    const v2 = s.texts.find((t) => /^Cat Clusters \d+\.\d+\.\d+/.test(t.s));
    ok(s.has(/^Runs: 0-100 READY · last 4\.93 s ok · best 4\.81 s$/) && s.has(/^Settings: restored from settings\.json\.bak, copy of 2026-12-16 08:30 UTC: settings\.json torn \(123 bytes\)$/) &&
        v2 && v2.y <= s.bottom - 8, T + ': «Общее»: "Runs: …" (diag()), "Settings: restored from settings.json.bak …"; the version still above the bottom',
        clip(s.all.filter((x) => /^(Runs|Settings|Cat Clusters)/.test(x)).join(' / '), 300));
    w.store.restored = { from: 'none', why: 'torn', bytes: 0, bakAt: null };
    s = await frame(w);
    ok(s.has(/^Settings: restored nothing: settings\.json torn \(0 bytes\), defaults$/), T + ': both copies torn: "Settings: restored nothing: … defaults"', clip(s.all.filter((x) => /^Settings/.test(x)).join(' / ')));
    w.store.restored = { from: 'bak', why: 'missing', bytes: null, bakAt: Date.UTC(2026, 11, 1, 0, 0) };
    s = await frame(w);
    ok(s.has(/^Settings: restored from settings\.json\.bak, copy of 2026-12-01 00:00 UTC: settings\.json missing$/), T + ': settings.json missing: restored from the copy', clip(s.all.filter((x) => /^Settings/.test(x)).join(' / ')));
    // many lines: they fit (the drive mode check in one line, the language with the version), the version last
    w.store.restored = null;
    if (h) h.modeDiagLines = () => ['Drive mode check: HMI  ' + '{"a":1,"b":2}', 'MDrive  --', 'Engine  --', 'Sport2  --'];
    if (h) h.alertsDiagLine = () => 'BMW warnings: quiet · CC no signal · assist no signal · a long line ' + 'x'.repeat(150) + ' ' + 'y'.repeat(150);
    s = await frame(w);
    const v3 = s.texts.filter((t) => /^Cat Clusters \d+\.\d+\.\d+/.test(t.s));
    const low = s.texts.filter((t) => !t.frame && t.x >= 290 && t.size === 18 && t.y > s.bottom - 8);
    ok(v3.length === 1 && v3[0].y <= s.bottom - 8 && !low.length && s.has(/^Signals: /) && s.has(/^Runs: /), T + ': lines that would not fit: joined, the version and the 0.31.0 lines kept above the bottom',
        clip(linesOf(s).join(' / '), 400));
    if (h) { delete h.modeDiagLines; delete h.alertsDiagLine; if (h.runs) delete h.runs.diag; }
    runs.stop();
    // «Сигналы»
    const k0 = w.kicks;
    s = await pressKey(w, s, 'details:tab:sig');
    checkFrame(s, { view: 'details', state: 'signals', dev: true });
    ok(s.keys.indexOf('details:tab:sig') === 2 && s.targets[2] && s.texts.some((t) => t.s === 'Сигналы' && t.color === '#ffffff'), T + ': «Сигналы» pressed: its chip on', s.keys.join(' '));
    const L = linesOf(s);
    const rowText = (k) => L.find((x) => x.indexOf(ROWS_RU[k] + ' | ') === 0 || x.indexOf(' | ' + ROWS_RU[k] + ' | ') >= 0) || '';
    const cell = (k) => { const x = rowText(k).split(' | '), i = x.indexOf(ROWS_RU[k]); return i >= 0 ? x.slice(i, i + 3) : []; };
    const missingRows = keys.filter((k) => cell(k).length !== 3 || !/^n \d+$/.test(cell(k)[1]));
    ok(!missingRows.length, T + ': «Сигналы»: every row "<label>  n <count>  <value or state>"', missingRows.join(', ') + ' | ' + clip(L.join(' / '), 300));
    const want = { mode: ['n 10', 'SPORT_DYNAMIC'], acc: ['n 24', 'sym 3 · set 60'], speed: ['n 26', '43 Hz · p99 140 ms · bursts 12 %'], fesDisp: ['n 0', 'нет в машине'], ind: ['n 0', 'ждёт'],
        ind2: ['n 0', 'пропущено: зависло в прошлый раз'], stalk: ['n 0', 'зависло'], autoHold: ['n 0', '—'], newIf: ['n 32', 'Light ok · VSM нет в машине'] };
    const bad = Object.keys(want).filter((k) => JSON.stringify(cell(k).slice(1)) !== JSON.stringify(want[k]));
    ok(!bad.length, T + ': the counts, the values and each state: «нет в машине», «ждёт», «пропущено: зависло в прошлый раз», «зависло», «—»; Light and VSM in their row',
        bad.map((k) => k + ' ' + JSON.stringify(cell(k))).join('; '));
    const fd = cell('fesDyn')[2] || '';
    ok(/…$/.test(fd) && fd.length <= 41 && !(s.cuts > 0), T + ': a value too wide for its column is cut by the tab itself (no cut by the page)', fd + ' / cuts ' + s.cuts);
    const rowTexts = s.texts.filter((t) => !t.frame && t.x >= 280 && t.y > 120 && t.y < 420);
    ok(rowTexts.length >= 69 && rowTexts.every((t) => t.size === 18), T + ': the rows at 18 px, two columns', rowTexts.length + ' texts, sizes ' + Array.from(new Set(rowTexts.map((t) => t.size))).join(','));
    const xs = Array.from(new Set(rowTexts.filter((t) => /^n \d+$/.test(t.s)).map((t) => Math.round(t.x))));
    ok(xs.length === 2, T + ': two columns', xs.join(', '));
    ok(s.keys.indexOf('sig:retry') < 0 && !s.has(/Проверить снова|Зависло:/), T + ': «Проверить снова» not shown while Light and VSM are neither skipped nor hung', s.keys.join(' '));
    const leak = s.all.concat(L).join('\n');
    ok(leak.indexOf(REC_KEY) < 0 && leak.indexOf(String(REC_LAT)) < 0 && leak.indexOf(String(REC_LON)) < 0, T + ': the recorder\'s key and a position a row carries are never drawn');
    // the counts run from the app's start (it outlives the head unit's sleeps): a million and more drawn short, whole
    sig.counts = { mode: 999999, fesDyn: 1000000, fesStrat: 12345678, epb: 2000000000 };
    s = await frame(w);
    checkFrame(s, { view: 'details', state: 'signals, counts of a million and more', dev: true });
    const L2 = linesOf(s);
    const count = (k) => { const x = (L2.find((y) => y.indexOf(ROWS_RU[k] + ' | ') === 0 || y.indexOf(' | ' + ROWS_RU[k] + ' | ') >= 0) || '').split(' | '), i = x.indexOf(ROWS_RU[k]); return i >= 0 ? x[i + 1] : null; };
    const big = { mode: 'n 999999', fesDyn: 'n 1.0M', fesStrat: 'n 12M', epb: 'n 2.0G' };
    ok(Object.keys(big).every((k) => count(k) === big[k]) && !(s.cuts > 0), T + ': counts of a million and more: «n 1.0M», «n 12M», «n 2.0G», never cut (n 999999 whole)',
        JSON.stringify(Object.keys(big).map((k) => count(k))) + ' / cuts ' + s.cuts + ' ' + JSON.stringify(s.cutList || []));
    delete sig.counts;
    s = await frame(w);
    // drawn again every second while the tab is open (each frame sets the next one)
    const ticks = [];
    for (let i = 0; i < 3; i++) { const k1 = w.kicks; await clock.tick(1001); ticks.push(w.kicks - k1); s = await frame(w); }
    ok(k0 >= 0 && ticks.every((n) => n >= 1), T + ': the tab is drawn again every second', ticks.join(', ') + ' kicks a second');
    // skipped (hung in the last run): «Проверить снова», pressed: retry(); then «Проверю при следующем запуске»
    sig.ns = { Light: 'skipped', VSM: 'skipped' };
    s = await frame(w);
    checkFrame(s, { view: 'details', state: 'signals, skipped', dev: true });
    const ri = s.keys.indexOf('sig:retry');
    ok(ri >= 0 && s.label(ri) === 'Проверить снова' && s.targets[ri].h >= 56 && s.targets[ri].y + s.targets[ri].h <= s.bottom && !s.has(/Зависло:/),
        T + ': skipped: «Проверить снова» (sig:retry), no hung line', s.keys.join(' '));
    s = await pressKey(w, s, 'sig:retry');
    ok(sig.retries === 1 && s.keys.indexOf('sig:retry') < 0 && s.has(/^Проверю при следующем запуске$/), T + ': pressed: retry() once; «Проверю при следующем запуске» in its place', sig.retries + ' ' + s.keys.join(' '));
    // hung now: the line of what waits, and the button
    sig.done = false;
    sig.ns = { Light: 'hung', VSM: 'pending' };
    s = await frame(w);
    checkFrame(s, { view: 'details', state: 'signals, hung', dev: true });
    ok(s.has(/^Зависло: блоки мотора, навигация и предупреждения ждут перезапуска$/) && s.keys.indexOf('sig:retry') >= 0 && s.has(/Light зависло · VSM pending/),
        T + ': hung: «Зависло: блоки мотора, навигация и предупреждения ждут перезапуска», the button', clip(L.concat(s.all.filter((x) => /Зависло|Проверить/.test(x))).slice(-3).join(' / ')));
    // reopened: «Общее» first; Back from the tab goes back to Checks
    const b = await back(w);
    ok(b.closed === true, T + ': onBack() from «Сигналы» closes the view');
    s = await open(w, 'details');
    ok(s.texts.some((t) => t.s === 'Общее' && t.color === '#ffffff') && s.has(/^Signals: /), T + ': opened again: «Общее» first');
    dispose(w);
    // English: the same keys, the English words
    w = await sigWorld(T + ' en', 'en', fakeSigProbe({ states, last }).sig);
    s = await open(w, 'details');
    s = await pressKey(w, s, 'details:tab:sig');
    checkFrame(s, { view: 'details', state: 'signals en', dev: true });
    const LE = linesOf(s).join(' / ');
    ok(/Drive mode \(FES HMI\) \| n 10 \| SPORT_DYNAMIC/.test(LE) && /FES display \| n 0 \| not in the car/.test(LE) && /Indicators \(lamps\) \| n 0 \| waiting/.test(LE) &&
        /Parking brake \(Vehicle2\)/.test(LE) && /Cruise \/ ACC/.test(LE) && /Gear on BMW's HUD/.test(LE) && s.has(/^(General|Signals)$/), T + ' (en): the rows in English', clip(LE, 300));
    dispose(w);
    // no probe (it did not start): both tabs say so
    w = await sigWorld(T + ' no probe', 'ru', null);
    s = await open(w, 'details');
    ok(s.has(/^Signals: the probe did not start \(see the log\)$/), T + ': no probe: «Общее» says it did not start');
    s = await pressKey(w, s, 'details:tab:sig');
    checkFrame(s, { view: 'details', state: 'signals, no probe', dev: true });
    ok(s.has(/^Проба сигналов не запустилась \(см\. журнал\)$/) && s.keys.indexOf('sig:retry') < 0, T + ': no probe: «Сигналы» says it did not start');
    dispose(w);
    // the real probe (sig_probe.js on a stand-in hub whose config lacks a field): its rows on the tab
    let SP = null;
    try { SP = require(path.join(SHARED, 'sig_probe.js')); } catch (e) { SP = null; }
    if (!ok(!!SP, T + ': shared/sig_probe.js loads')) return;
    const handlers = {};
    const hub = {
        watch: (iface, inst, hs) => { handlers[iface] = Object.assign(handlers[iface] || {}, hs); return Promise.resolve({ iface, available: true, error: null }); },
        loadConfig: (iface) => { const f = (APP_JSON.signals[iface] || null); if (!f) throw new Error('no config'); const o = {}; Object.keys(f).filter((k) => k[0] !== '_' && k !== 'statusFESDisplay').forEach((k) => { o[k] = {}; }); return { fields: o }; },
    };
    w = await makeWorld({ name: T + ' real probe', lang: 'ru', hud: '480x240' });
    const probe = new SP({ hub, settings: w.store, dataDir: w.dir, version: '0.31.0', log: logger(w, 'sig') });
    const Page = pageClass();
    w.page = new Page(w.ctx, w.engines, { recorder: w.rec, clock: w.clock, sig: probe });
    await Promise.resolve(w.page.start());
    handlers['de.bmw.infotainment.drivingexcitement.FES'].statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'COMFORT' });
    handlers['de.bmw.infotainment.misc.MDrive'].dataDisplayGearbox({ displayProgramGearbox: 'S_MINUS_PROGRAMM' });
    s = await open(w, 'details');
    ok(s.has(/^Signals: 2 of 23 seen · Light off · VSM off$/), T + ': the real probe\'s line in «Общее»', clip(s.all.filter((x) => /^Signals/.test(x)).join(' / ')));
    s = await pressKey(w, s, 'details:tab:sig');
    checkFrame(s, { view: 'details', state: 'signals, real probe', dev: true });
    const LR = linesOf(s).join(' / ');
    ok(/Режим \(FES HMI\) \| n 1 \| COMFORT/.test(LR) && /Программа КПП \| n 1 \| S \(S_MINUS_PROGRAMM\)/.test(LR) && /FES: дисплей \| n 0 \| нет в машине/.test(LR) &&
        /Поворотники \(лампы\) \| n 0 \| ждёт/.test(LR) && /Скорость: частота \| n 0 \| —/.test(LR), T + ': the real probe\'s rows: values, «нет в машине» (not in its config), «ждёт» (Light before the lazy group), «—»', clip(LR, 400));
    probe.stop();
    dispose(w);
}

/**
 * I2 (0.31.0 integration): the kit's own settings store (kit/runtime/mgu.js Settings, from its source as kitSettings
 * takes it) over a data folder with a torn settings.json and a good settings.json.bak, handed to the page as ctx.settings
 * (main.js gives the kit's store as it is): its values come from the copy, settings.json.torn keeps the torn bytes, and
 * «Общее» says "Settings: restored from settings.json.bak, copy of <UTC>: settings.json torn (N bytes)".
 */
/* ---------------- 0.35: «Проверки › Подробности › Bluetooth» (the helper's Bluetooth probe) ---------------- */

/** A result of the helper's probe (tools/carplay-mirror/bt_probe.js), as its status carries it: BlueZ on a UART. */
function btResult(at) {
    return {
        v: 1, at, ms: 41, errors: [], trigger: 'start',
        kernel: { release: '4.14.198-apl', modules: ['bluetooth', 'hci_uart', 'btbcm', 'bcmdhd'], protocols: ['L2CAP', 'HCI'], config: ['BT', 'BT_LE', 'BT_HCIUART_BCM'], procNet: ['hci', 'l2cap'], sockets: { hci: 2, l2cap: 3 } },
        hci: { present: true, links: 2, debugfs: '/sys/kernel/debug', hosts: [{ name: 'hci0', bus: 'uart', where: 'dw-apb-uart.10/serial0/serial0-0', driver: 'hci_uart_bcm', rfkill: { type: 'bluetooth', name: 'hci0', state: '1', soft: '0', hard: '0' },
            links: 2, uevent: 'DEVTYPE=host', dbg: { manufacturer: '15', hci_version: '9', hci_revision: '4096', features: '0: 0xbf 0xfe 0xcf 0xfe 0xdb 0xff 0x7b 0x87 LE: 0xff 0x49 0x01 0x00 0x00 0x00 0x00 0x00' } }] },
        rfkill: [{ type: 'bluetooth', name: 'hci0', state: '1', soft: '0', hard: '0' }, { type: 'wlan', name: 'phy0', state: '1', soft: '0', hard: '0' }],
        uart: [{ port: 'S2', uart: '16550A', tx: 4423411, rx: 9123441, flags: 'RTS|CTS|DTR|DSR' }], ttyDrivers: ['serial /dev/ttyS'],
        wifi: [{ name: 'wlan0', driver: 'bcmdhd', bus: 'pci', id: '14e4:4359', oper: 'up' }, { name: 'p2p-wlan0-0', driver: 'bcmdhd', bus: 'pci', id: '14e4:4359', oper: 'up' }],
        fw: { 'bcm/4359': ['4359b1.clm_blob', 'BCM4359C0.hcd', 'nvram.txt', 'rtecdc.bin'] }, wicome: ['libpal_bt.so', 'libpal_wifi.so'],
        bluez: { bins: ['/usr/libexec/bluetooth/bluetoothd'], varLib: 1, conf: true, unit: true, activation: true },
        procScan: { pids: 212, denied: 0, mapsRead: 180, found: 4 },
        procs: [{ name: 'connhelper', pid: 707, exe: '/usr/bin/connhelper', libs: ['wicome/libpal_bt.so', 'wicome/libpal_wifi.so'], tty: [], dev: [], socks: { l2cap: 1 } },
            { name: 'bluetoothd', pid: 512, exe: '/usr/libexec/bluetooth/bluetoothd', libs: [], tty: [], dev: ['rfkill'], socks: { hci: 2 } },
            { name: 'btattach', pid: 800, exe: '/usr/bin/btattach', libs: [], tty: ['ttyS2'], dev: [], socks: {} }],
        dbus: { socket: '/var/run/dbus/system_bus_socket', err: null, names: 61, wellKnown: ['org.bluez', 'org.freedesktop.DBus', 'org.freedesktop.systemd1'],
            bt: [{ name: 'org.bluez', pid: 512, comm: 'bluetoothd' }],
            bluez: { running: true, activatable: true, owner: { pid: 512, comm: 'bluetoothd' }, err: null,
                adapters: [{ path: 'hci0', powered: true, discoverable: false, pairable: false, discovering: false, roles: ['central', 'peripheral'], uuids: 9, ifaces: ['GattManager1', 'LEAdvertisingManager1', 'Media1'] }],
                devices: { known: 2, paired: 1, trusted: 1, connected: 1, connectedRandom: 0, connectedPublic: 1, profiles: ['iAP2', 'HFP', 'A2DP'], resolved: 1, gattServices: 0 } } },
        verdict: { stack: 'bluez', central: 'bluez-dbus', sameChip: 'likely', bluezPid: 512, palBy: ['connhelper 707'], ttyBy: ['btattach ttyS2'], carplayP2p: ['p2p-wlan0-0'] },
    };
}

/**
 * 0.35: the third tab of «Подробности для разработчика», «Bluetooth» (page_checks.js btTab, mirror_probe.js btState /
 * btLines), and the helper's line on «Проверки»: the chip, each state's note (read only; running; no result yet; helper
 * 0.2.0; not installed; the helper's error), the probe's lines at 18 px above the bottom, «Проверить снова» (bt:retry)
 * asking the helper {"op":"bt"} on its socket, the tab asking by itself for an old result and not for a fresh one,
 * every result into the app's log once, nothing shaped like an address drawn or logged.
 */
async function btViews() {
    const T = '0.35 Bluetooth';
    const net = require('net');
    const ST = process.env.MIRROR_STATUS, CTL = process.env.MIRROR_CTL;
    const asked = [];
    let answer = true;
    try { fs.unlinkSync(CTL); } catch (e) { /* not there */ }
    const srv = net.createServer((c) => {
        let b = '';
        c.setEncoding('utf8');
        c.on('error', () => {});
        c.on('data', (d) => {
            b += d;
            if (b.indexOf('\n') < 0) return;
            try { asked.push(JSON.parse(b)); } catch (e) { asked.push(b); }
            if (answer) c.end(JSON.stringify({ type: 'ok', op: 'bt', started: true }) + '\n'); else c.end(JSON.stringify({ type: 'error', op: 'bt', error: 'bt probe did not load: x' }) + '\n');
        });
    });
    await new Promise((res) => srv.listen(CTL, res));
    const realWait = (ms) => new Promise((res) => REAL.setTimeout(res, ms));
    const put = (o) => fs.writeFileSync(ST, JSON.stringify(Object.assign({ version: '0.3.0', at: clock.now(), socket: true, grab: null, carplay: {}, bt: null, btBusy: null }, o)));
    const gone = () => { try { fs.unlinkSync(ST); } catch (e) { /* gone */ } };
    const addr = /([0-9a-f]{2}[:_-]){5}[0-9a-f]{2}/i;
    const note = (s) => (s.texts.find((t) => !t.frame && t.size === 20 && t.y > 130 && t.y < 170 && t.x >= 290) || {}).s || '';
    try {
        put({ bt: btResult(clock.now() - 30000) });
        let w = await makeWorld({ name: T + ' ru', lang: 'ru', hud: '480x240', files: { 'panel/checks.json': { onMigrated: 'x', mirrorDone: '2026-12-01T00:00:00Z' } } });
        await clock.tick(1100);
        let s = await open(w, 'p10');
        checkFrame(s, { view: 'p10', state: 'bt line' });
        ok(s.has(/^BT: BlueZ · hci0 uart links 2 · BLE bluez-dbus · \d+ s ago$/) && s.has(/^Helper 0\.3\.0/), T + ': «Проверки»: the helper\'s second line is the probe\'s verdict',
            clip(s.all.filter((x) => /^(Helper|BT)/.test(x)).join(' / '), 200));
        s = await open(w, 'details');
        const bi = s.keys.indexOf('details:tab:bt');
        ok(bi === 3 && s.label(bi) === 'Bluetooth' && s.targets[bi].y === 64 && s.keys.indexOf('bt:retry') < 0, T + ': a third chip «Bluetooth» after «Общее» and «Сигналы»; «Общее» first', s.keys.slice(0, 5).join(' '));
        s = await pressKey(w, s, 'details:tab:bt');
        await realWait(80);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth', dev: true });
        ok(!asked.length, T + ': a result 30 s old: opening the tab asks nothing', JSON.stringify(asked));
        ok(note(s) === 'Только чтение: без сопряжения, поиска и подключения. Сфотографируйте этот экран.' && s.has(/^BT probe \d+ s ago · start, 41 ms · helper 0\.3\.0$/) &&
            s.has(/^Verdict: stack bluez · BLE central bluez-dbus · same chip as Wi-Fi: likely · CarPlay P2P up: p2p-wlan0-0$/) && s.has(/^BlueZ devices: 2 known, 1 paired, 1 connected/) && s.has(/^hci: hci0 uart /),
            T + ': the note (read only, the photo), then the probe\'s lines: the time, the verdict, D-Bus, BlueZ, hci', note(s) + ' | ' + clip(linesOf(s).join(' / '), 300));
        const ri = s.keys.indexOf('bt:retry');
        ok(ri >= 0 && s.label(ri) === 'Проверить снова' && s.targets[ri].y === 64 && s.targets[ri].h >= 56 && s.targets[ri].x + s.targets[ri].w <= 1584 + 1,
            T + ': «Проверить снова» (bt:retry) right of the chips', ri >= 0 ? JSON.stringify(s.targets[ri]) : s.keys.join(' '));
        const t18 = s.texts.filter((t) => !t.frame && t.x >= 290 && t.size === 18);
        ok(t18.length >= 12 && t18.every((t) => t.y <= s.bottom - 8 && t.y >= 170) && !(s.cuts > 0), T + ': the lines at 18 px, under the note, above the bottom, none cut',
            t18.length + ' lines, ' + (t18.length ? Math.round(t18[0].y) + '..' + Math.round(t18[t18.length - 1].y) : '-') + ' (bottom ' + s.bottom + '), cuts ' + s.cuts);
        // «Проверить снова»: the helper asked
        s = await pressKey(w, s, 'bt:retry');
        await realWait(120);
        s = await frame(w);
        ok(asked.length === 1 && asked[0] && asked[0].op === 'bt', T + ': «Проверить снова» asks the helper {"op":"bt"} on its socket', JSON.stringify(asked));
        // the log: every line of the result once, nothing shaped like an address
        const logged = w.logLines.filter((l) => / bt probe: /.test(l));
        ok(logged.length >= 12 && logged.some((l) => /bt probe: Verdict: stack bluez/.test(l)) && new Set(logged).size === logged.length, T + ': every line of a result into the app\'s log, once',
            logged.length + ' | ' + clip(logged.slice(0, 2).join(' / '), 200));
        ok(!s.all.some((x) => addr.test(x)) && !w.logLines.some((x) => addr.test(x)), T + ': nothing shaped like an address drawn or logged');
        // running: «Проверяю Bluetooth…» on the button, no target
        put({ bt: btResult(clock.now() - 30000), btBusy: { since: clock.now(), trigger: 'app' } });
        await clock.tick(1100);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth running', dev: true });
        ok(s.keys.indexOf('bt:retry') < 0 && s.has('Проверяю Bluetooth…') && s.has(/ · running again…$/), T + ': running: «Проверяю Bluetooth…», the button off', s.keys.join(' '));
        // an old result (10 min): opening the tab asks by itself
        put({ bt: btResult(clock.now() - 600000) });
        await clock.tick(1100);
        s = await pressKey(w, await frame(w), 'details:tab:gen');
        s = await pressKey(w, s, 'details:tab:bt');
        await realWait(120);
        ok(asked.length === 2 && asked[1].op === 'bt', T + ': a result 10 min old: opening the tab asks the helper by itself', JSON.stringify(asked));
        // an earlier start's result: asked too
        put({ bt: Object.assign(btResult(clock.now() - 5000), { old: true }) });
        await clock.tick(1100);
        s = await pressKey(w, await frame(w), 'details:tab:gen');
        s = await pressKey(w, s, 'details:tab:bt');
        await realWait(120);
        s = await frame(w);
        ok(asked.length === 3 && s.has(/^BT probe \d+ s ago \(an earlier start of the helper\)/), T + ': a result of an earlier start of the helper: said, and asked again', asked.length + ' | ' + clip(linesOf(s)[0] || '', 120));
        // no result yet
        put({ bt: null });
        await clock.tick(1100);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth no result', dev: true });
        ok(note(s) === 'Результата пока нет: помощник проверяет через 2,5 минуты после запуска ГУ' && s.keys.indexOf('bt:retry') >= 0 && !s.texts.some((t) => !t.frame && t.size === 18 && t.x >= 290),
            T + ': no result yet: said, «Проверить снова» there, no lines', note(s));
        // the helper refuses (its probe did not load): its words
        answer = false;
        s = await pressKey(w, s, 'bt:retry');
        await realWait(120);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth helper error', dev: true });
        ok(note(s) === 'Ошибка помощника: bt probe did not load: x', T + ': the helper refuses: «Ошибка помощника: …» with its words', note(s));
        answer = true;
        // helper 0.2.0 (no bt in its status)
        fs.writeFileSync(ST, JSON.stringify({ version: '0.2.0', at: clock.now(), socket: true }));
        w.page.btMsg = null;
        await clock.tick(1100);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth helper 0.2.0', dev: true });
        ok(note(s) === 'Для этой проверки нужен помощник 0.3.0: обновите Cat Clusters в Store' && s.keys.indexOf('bt:retry') < 0, T + ': helper 0.2.0: «нужен помощник 0.3.0», no button', note(s) + ' | ' + s.keys.join(' '));
        // not installed
        gone();
        await clock.tick(1100);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth no helper', dev: true });
        ok(/^Помощник не установлен/.test(note(s)) && s.keys.indexOf('bt:retry') < 0, T + ': no helper: «Помощник не установлен…», no button', note(s));
        // the helper's socket gone: the error
        put({ bt: btResult(clock.now() - 30000) });
        await new Promise((res) => srv.close(res));
        await clock.tick(1100);
        s = await pressKey(w, await frame(w), 'bt:retry');
        await realWait(120);
        s = await frame(w);
        ok(/^Ошибка помощника: (ENOENT|ECONNREFUSED)$/.test(note(s)), T + ': the helper\'s socket gone: «Ошибка помощника: ENOENT»', note(s));
        // English
        w = await makeWorld({ name: T + ' en', lang: 'en', hud: '800x480' });
        await clock.tick(1100);
        s = await open(w, 'details');
        s = await pressKey(w, s, 'details:tab:bt');
        await realWait(80);
        s = await frame(w);
        checkFrame(s, { view: 'details', state: 'bluetooth en', dev: true });
        ok(note(s) === 'Read only: no pairing, scanning or connecting. Photograph this screen.' && s.has(/^Verdict: stack bluez/), T + ' (en): the note and the lines', note(s));
    } catch (e) { fail(T, e.stack.split('\n').slice(0, 3).join(' | ')); } finally {
        try { srv.close(); } catch (e) { /* closed */ }
        gone();
    }
}

async function settingsRestored() {
    const T = 'I2 settings restored (the kit\'s store)';
    const dir = fs.mkdtempSync(path.join(TMP, 'data', 'i2'));
    const good = JSON.stringify({ c_hudLayout: 'drag', units: 'metric', _themeV: 2 }, null, 1);
    const torn = good.slice(0, Math.floor(good.length / 2));
    fs.writeFileSync(path.join(dir, 'settings.json.bak'), good);
    fs.writeFileSync(path.join(dir, 'settings.json'), torn);
    const at = Date.UTC(2026, 11, 16, 7, 45);
    fs.utimesSync(path.join(dir, 'settings.json.bak'), at / 1000, at / 1000);
    const Settings = kitSettings(dir);
    const store = new Settings(APP_JSON.settings);
    const r = store.restored;
    let tornKept = null, mainNow = null;
    try { tornKept = fs.readFileSync(path.join(dir, 'settings.json.torn'), 'utf8'); } catch (e) { tornKept = null; }
    try { mainNow = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); } catch (e) { mainNow = null; }
    ok(r && r.from === 'bak' && r.why === 'torn' && r.bytes === Buffer.byteLength(torn) && store.get('c_hudLayout') === 'drag' && tornKept === torn &&
        mainNow && mainNow.c_hudLayout === 'drag', T + ': torn settings.json, good .bak: the values from the copy, settings.json written back, the torn one kept as .torn',
        JSON.stringify([r, store.get('c_hudLayout'), tornKept === torn, mainNow && mainNow.c_hudLayout]));
    const w = await makeWorld({ name: T, lang: 'ru', hud: '480x240', dir, store });
    const s = await open(w, 'details');
    checkFrame(s, { view: 'details', state: 'general, the kit\'s store restored', dev: true });
    ok(w.ctx.settings === store && s.has(new RegExp('^Settings: restored from settings\\.json\\.bak, copy of 2026-12-16 07:45 UTC: settings\\.json torn \\(' + Buffer.byteLength(torn) + ' bytes\\)$')),
        T + ': «Общее» says "Settings: restored from settings.json.bak, copy of 2026-12-16 07:45 UTC: settings.json torn (' + Buffer.byteLength(torn) + ' bytes)"',
        clip(s.all.filter((x) => /^Settings/.test(x)).join(' / ') || s.all.slice(-6).join(' / '), 300));
    dispose(w);
}

/* ---------------- 0.33.0: «Камеры» and «Камеры: страны» in their states (CONTRACT-CAMS §V.6, §V.9) ---------------- */

/** The card's line on the main screen: { text, color } (the cams target's texts), or null. */
function camsCard(s, w) {
    const m = classifyMain(s, w);
    if (m.cams < 0) return null;
    const t = s.inTarget[m.cams].filter((x) => !/^(Камеры|Cameras)$/.test(x.s));
    return t.length ? { text: t[0].s, color: t[0].color } : { text: '', color: null };
}
const CAMS_TONE = { amber: '#f0a830', grey: '#8a96a8', green: '#7fd3a0' };
/** A text the view drew, whole or wrapped over lines (the pattern's ^ and $ then hold for the whole text, not a line). */
function camsHas(s, re) {
    if (s.has(re)) return true;
    const loose = new RegExp(re.source.replace(/^\^/, '').replace(/\$$/, ''), re.flags);
    return loose.test(s.joined);
}
async function camsViews(lang) {
    const R = lang === 'ru';
    const now = () => Date.now();
    const pos = (o) => (v) => Object.assign(v.pos, o);
    const dl = (o) => (v) => Object.assign(v.dl, o);
    const day = (ms) => { const d = new Date(ms + 180 * 60000); return ('0' + d.getUTCDate()).slice(-2) + '.' + ('0' + (d.getUTCMonth() + 1)).slice(-2); };
    // A. the card, each row of the table (the first that applies)
    const CARD = [
        ['no service', null, null, R ? /^не запустились$/ : /^failed to start$/, 'amber'],
        ['the service broken', (v) => { v.broken = true; }, null, R ? /^не запустились$/ : /^failed to start$/, 'amber'],
        ['cameras off', null, { camsOn: false }, R ? /^выключены$/ : /^switched off$/, 'grey'],
        ['no base', (v) => { v.data.src = 'none'; }, null, R ? /^нет базы камер$/ : /^no camera base$/, 'amber'],
        ['loading', (v) => { v.data.src = 'loading'; }, null, R ? /^загружаю базу…$/ : /^loading the base…$/, 'grey'],
        ['no position', pos({ state: 'none' }), null, R ? /^нет позиции от машины$/ : /^no position from the car$/, 'amber'],
        ['hung', pos({ state: 'hung' }), null, R ? /^нет позиции от машины$/ : /^no position from the car$/, 'amber'],
        ['skipped', pos({ state: 'skipped' }), null, R ? /^нет позиции от машины$/ : /^no position from the car$/, 'amber'],
        ['HUD only, nowhere', null, { camsWhere: 'hud' }, R ? /^вкл\. · на HUD негде показать$/ : /^on · nowhere to show on the HUD$/, 'amber', (w) => { w.cams.show.route = () => ({ r: 'none', why: 'nowhere' }); }],
        ['waiting', pos({ state: 'waiting' }), null, R ? /^ждём позицию от машины$/ : /^waiting for the car's position$/, 'grey'],
        ['quiet, no fix yet', pos({ state: 'quiet', ageS: null }), null, R ? /^ждём позицию от машины$/ : /^waiting for the car's position$/, 'grey'],
        // O-1: fixes came on the move and the car stands now (it may send none standing): not «ждём», the base's line
        ['quiet, standing', pos({ state: 'quiet', ageS: 40, still: true }), null, R ? new RegExp('^вкл\\. · база от ' + day(now() - 26 * 3600000).replace('.', '\\.') + '$') : /^on · base of \d\d\.\d\d$/, 'green'],
        ['built-in base', (v) => { v.data.src = 'base'; v.data.built = '2026-12-16T21:21:00Z'; }, null, R ? /^вкл\. · только Сербия и соседи$/ : /^on · only Serbia and neighbours$/, 'green'],
        ['old base', (v) => { v.data.ageDays = 8; v.data.checked = now() - 8 * 86400000; }, null, R ? new RegExp('^вкл\\. · база не обновлялась с ' + day(now() - 8 * 86400000).replace('.', '\\.') + '$') : /^on · base not updated since \d\d\.\d\d$/, 'amber'],
        ['the server\'s base', null, null, R ? new RegExp('^вкл\\. · база от ' + day(now() - 26 * 3600000).replace('.', '\\.') + '$') : /^on · base of \d\d\.\d\d$/, 'green'],
    ];
    for (const c of CARD) {
        const where = lang + ' main [cams card: ' + c[0] + ']';
        try {
            const w = await makeWorld({ name: where, lang, values: c[2] || undefined, cams: c[0] === 'no service' ? null : c[1] || undefined });
            if (!w.page) continue;
            if (c[5]) c[5](w);
            await clock.tick(1100);
            const s = await frame(w);
            checkFrame(s, { view: 'main', state: 'cams ' + c[0], fits508: true });
            const card = camsCard(s, w);
            if (!card) { issue('cams', where, 'no card «Камеры»'); continue; }
            if (!c[3].test(card.text)) issue('cams', where, 'the line is "' + card.text + '" (' + c[3] + ')');
            else if (String(card.color).toLowerCase() !== CAMS_TONE[c[4]]) issue('cams', where, 'the line "' + card.text + '" in ' + card.color + ' (' + c[4] + ')');
        } catch (e) { issue('cams', where, e.message.split('\n')[0]); }
    }
    // B-F. the view «Камеры» in its states: [state, set view, must have, must not have, targets, values, set view too, no targets, set world]
    const V = [
        ['position ok 3 Hz', null, [R ? /^Позиция от машины: есть$/ : /^Position from the car: yes$/, R ? /^из навигации, 3 раза в секунду$/ : /^from navigation, 3 times a second$/]],
        ['position ok 1.2 Hz', pos({ hz: { nav: 1.2, gnss: 1 } }), [R ? /^из навигации, раз в секунду$/ : /^from navigation, once a second$/]],
        ['position ok 5 Hz', pos({ hz: { nav: 5, gnss: 1 } }), [R ? /^из навигации, 5 раз в секунду$/ : /^from navigation, 5 times a second$/]],
        ['position from GPS', pos({ src: 'gnss' }), [R ? /^из GPS, раз в секунду$/ : /^from GPS, once a second$/]],
        ['position waiting', pos({ state: 'waiting', src: null }), [R ? /^Позиция от машины: ждём$/ : /: waiting$/, R ? /^подключаюсь к машине…$/ : /^connecting to the car…$/]],
        ['position pending', pos({ state: 'pending', src: null }), [R ? /^подключаюсь к машине…$/ : /^connecting to the car…$/]],
        ['position quiet, none yet', pos({ state: 'quiet', ageS: null }), [R ? /^Позиция от машины: ждём$/ : /: waiting$/, R ? /^машина ещё не прислала координаты; появятся в пути$/ : /^the car has sent no coordinates yet/]],
        ['position quiet, standing', pos({ state: 'quiet', ageS: 300, still: true }), [R ? /^Позиция от машины: есть$/ : /: yes$/, R ? /^стоим — координаты приходили в пути$/ : /^standing: coordinates came on the move$/], [/пропала|lost|: ждём|: waiting/]],
        ['position lost 12 s', pos({ state: 'quiet', ageS: 12 }), [R ? /^Позиция от машины: пропала$/ : /: lost$/, R ? /^нет координат 12 с: туннель или помехи$/ : /^no coordinates for 12 s: a tunnel or interference$/]],
        ['position lost 2 min', pos({ state: 'quiet', ageS: 130 }), [R ? /^нет координат 2 мин: туннель или помехи$/ : /^no coordinates for 2 min/]],
        ['position none', pos({ state: 'none', src: null }), [R ? /^Позиция от машины: нет$/ : /: none$/, R ? /^машина не присылает координаты — предупреждений не будет$/ : /^the car sends no coordinates/]],
        ['position absent', pos({ state: 'absent', src: null }), [R ? /^машина не даёт координаты приложениям — предупреждений не будет$/ : /^the car gives apps no coordinates/]],
        ['position error', pos({ state: 'error', src: null }), [R ? /^машина не даёт координаты приложениям — предупреждений не будет$/ : /^the car gives apps no coordinates/]],
        ['position hung', pos({ state: 'hung', src: null }), [R ? /^подписка зависла — перезапустите iDrive: кнопку громкости держать около 30 с$/ : /^the watch hung: restart iDrive/]],
        ['position joined', pos({ state: 'skipped', joined: true, ageS: 1 }), [R ? /^Позиция от машины: есть$/ : /: yes$/, R ? /^через подписку самописца$/ : /^through the trip recorder's watch$/]],
        ['position skipped', pos({ state: 'skipped', src: null }), [R ? /^Позиция от машины: нет$/ : /: none$/, R ? /^подписка зависла в прошлый раз; проверять — стоя$/ : /^it hung last time; try it parked$/, R ? /^Проверить снова$/ : /^Try again$/], null, ['cams:retry']],
        // C-3: on the move (the engines' own «parked»: alerts_demo.js parkedWhy) the button is off, with why
        ['position skipped, moving', pos({ state: 'skipped', src: null }), [R ? /^Проверить снова$/ : /^Try again$/, R ? /^Поставьте рычаг в P и остановитесь$/ : /^Put the lever in P and stop$/], null, null, null, null, ['cams:retry'],
            (w) => { ['cluster', 'hud'].forEach((id) => { const e = eng(w, id); if (e && e.camsDemo) e.camsDemo.parkedWhy = () => 'moving'; if (e && e.alertsDemo) e.alertsDemo.parkedWhy = () => 'moving'; }); }],
        ['position off', null, [R ? /^Позиция от машины: не спрашиваю$/ : /: not asked$/, R ? /^камеры выключены$/ : /^cameras are off$/], null, null, { camsOn: false }, (v) => { v.pos.state = 'off'; v.dl.state = 'off'; }],
        // the update's tail of R2b
        ['update: no server', dl({ state: 'noserver' }), [R ? / · сервер не задан: «Ещё › Самописец › Сервер»$/ : / · no server: More › Recorder › Server$/], null, null, null, null, ['cams:check']],
        ['update: pairing', dl({ state: 'pairing' }), [R ? / · сервер ещё не принял машину: «Ещё › Самописец»$/ : /not accepted the car yet/], null, null, null, null, ['cams:check']],
        ['update: busy', dl({ state: 'busy', canCheck: false }), [R ? / · загружаю новую базу…$/ : / · downloading a new base…$/, R ? /^загружаю…$/ : /^downloading…$/], null, null, null, null, ['cams:check']],
        ['update: none_yet', dl({ state: 'wait', why: 'none_yet' }), [R ? / · на сервере базы ещё нет, проверю через час$/ : /no base on the server yet/]],
        ['update: server_off', dl({ state: 'wait', why: 'server_off' }), [R ? / · на сервере камеры выключены$/ : /cameras are off on the server/]],
        ['update: server_old', dl({ state: 'wait', why: 'server_old' }), [R ? / · сервер без камер: обновите его$/ : /the server has no cameras/]],
        ['update: no_set', dl({ state: 'wait', why: 'no_set' }), [R ? / · на сервере нет нужного набора$/ : /no set for the car/]],
        ['update: too_big', dl({ state: 'wait', why: 'too_big' }), [R ? / · база с сервера больше 2 МБ — не беру$/ : /over 2 MB/]],
        ['update: bad_sha', dl({ state: 'wait', why: 'bad_sha' }), [R ? / · база пришла с ошибкой, повторю через час$/ : /came broken/]],
        ['update: not_gzip', dl({ state: 'wait', why: 'not_gzip' }), [R ? / · база пришла с ошибкой, повторю через час$/ : /came broken/]],
        ['update: bad_pack', dl({ state: 'wait', why: 'bad_pack:cc' }), [R ? / · база с сервера не читается: обновите Cat Clusters$/ : /cannot read the server's base/]],
        ['update: format', dl({ state: 'wait', why: 'format' }), [R ? / · база с сервера не читается: обновите Cat Clusters$/ : /cannot read the server's base/]],
        ['update: disk', dl({ state: 'wait', why: 'disk' }), [R ? / · не могу сохранить базу: нет места$/ : /no space/]],
        ['update: memory', dl({ state: 'wait', why: 'memory' }), [R ? / · новой базе не хватит памяти — работаю на прежней$/ : /not enough memory for the new base/]],
        ['update: crashed', dl({ state: 'wait', why: 'crashed' }), [R ? / · прошлая загрузка базы оборвалась — жду новую с сервера$/ : /broke off/]],
        ['update: net, offline', dl({ state: 'wait', why: 'net', up: 'offline' }), [R ? / · нет интернета — обновлю, когда появится$/ : / · no internet: updating when it comes$/]],
        ['update: refused', dl({ state: 'wait', why: 'refused', up: 'refused' }), [R ? / · сервер не принял машину$/ : /did not accept the car/]],
        ['update: tls', dl({ state: 'wait', why: 'tls', up: 'tls' }), [R ? / · сертификат сервера не подошёл$/ : /certificate/]],
        ['update: due', dl({ state: 'due', up: 'idle' }), [R ? / · обновлю, когда будет связь$/ : /updating when there is a link/]],
        ['update: checked yesterday', dl({ state: 'ok', checked: now() - 30 * 3600000 }), [R ? / · проверена вчера$/ : / · checked yesterday$/]],
        ['update: checked days ago', dl({ state: 'ok', checked: now() - 4 * 86400000 }), [R ? / · проверена \d\d\.\d\d$/ : / · checked on \d\d\.\d\d$/]],
        ['update: wait a minute', dl({ canCheck: false }), [R ? /^только что проверял — через минуту$/ : /^checked a moment ago: in a minute$/], null, null, null, null, ['cams:check']],
        // the base's line
        ['the built-in base', (v) => { Object.assign(v.data, { src: 'base', set: '', serial: null, built: '2026-12-16T21:21:00Z', rows: 3372, countries: 9, ageDays: 2 }); },
            [R ? /^База: встроенная, OpenStreetMap на 16\.12\.2026$/ : /^Base: built in, OpenStreetMap of 16\.12\.2026$/, R ? /^3 372 камеры в 9 странах · Сербия и соседи; остальная Европа — с вашего сервера\.$/ : /^3,372 cameras · 9 countries · Serbia and neighbours/]],
        ['the built-in base, old', (v) => { Object.assign(v.data, { src: 'base', built: '2026-09-01T00:00:00Z', ageDays: 108 }); }, [R ? /^, старая$/ : /^, old$/]],
        ['the server\'s base, old', (v) => { v.data.ageDays = 9; v.data.checked = now() - 9 * 86400000; }, [R ? /^, старая$/ : /^, old$/]],
        ['no base', (v) => { Object.assign(v.data, { src: 'none', rows: 0, countries: 0 }); v.dl.state = 'noserver'; }, [R ? /^Базы нет$/ : /^No base$/, R ? /^Нет базы камер$/ : /^No camera base$/, R ? /^Подключите сервер: «Ещё › Самописец › Сервер»\.$/ : /^Pair the server/]],
        ['no base, none yet', (v) => { Object.assign(v.data, { src: 'none', rows: 0, countries: 0 }); Object.assign(v.dl, { state: 'wait', why: 'none_yet' }); }, [R ? /^Сервер ещё не прислал базу\.$/ : /^The server has not sent a base yet\.$/]],
        ['loading', (v) => { v.data.src = 'loading'; }, [R ? /^Загружаю базу…$/ : /^Loading the base…$/, R ? /^База: загружаю…$/ : /^Base: loading…$/]],
        // the left column's state
        ['cameras off', (v) => { v.pos.state = 'off'; v.dl.state = 'off'; }, [R ? /^Выключены$/ : /^Switched off$/, R ? /^Включите, чтобы предупреждать о камерах впереди\.$/ : /^Turn on to be warned/], null, null, { camsOn: false }],
        ['only the cluster', null, [R ? /^только на приборке$/ : /^on the cluster only$/, R ? /^На HUD: не показываю$/ : /^On the HUD: not shown$/], null, null, { camsWhere: 'cluster' }],
        ['only the HUD, nowhere', null, [R ? /^Вкл\., но на HUD негде показать$/ : /^On, but nowhere on the HUD$/, R ? /^На HUD: негде — HUD выключен, карты на нём нет$/ : /^On the HUD: nowhere/], null, null, { camsWhere: 'hud' }, null, null, (w) => { w.cams.show.route = () => ({ r: 'none', why: 'nowhere' }); }],
        // R4, where on the HUD
        ['HUD: woc', null, [R ? /^На HUD: рисуют «Карты на приборах»$/ : /^On the HUD: drawn by Maps on cluster$/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'woc', hudCam: 'on' }); }],
        ['HUD: woc without data', null, [R ? /^На HUD: «Карты на приборах» не видят данных$/ : /gets no data/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'woc', hudCam: 'stale' }); w.cams.show.extras = { wrote: { cam: 'point' }, code: () => null }; }],
        ['HUD: own', null, [R ? /^На HUD: в раскладке Daily$/ : /^On the HUD: in the Daily layout$/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'own', name: 'Daily' }); }],
        ['HUD: woc 0.17', null, [R ? /^На HUD: обновите «Карты на приборах» до 0\.18$/ : /update Maps on cluster to 0\.18/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'none', why: 'oldWoc' }); }],
        ['HUD: directions off', null, [R ? /^На HUD: включите «Подсказки поворотов» в «Ещё › Вид HUD»$/ : /Turn directions/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'none', why: 'navOff' }); }],
        ['HUD: the folder taken', null, [R ? /^На HUD: папка занята другим приложением$/ : /belongs to another app/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'none', why: 'foreign' }); }],
        ['HUD: the file not written', null, [R ? /^На HUD: не могу записать файл для «Карт на приборах»$/ : /^On the HUD: cannot write the file for Maps on cluster$/], null, null, null, null, null, (w) => { w.cams.show.route = () => ({ r: 'none', why: 'write', file: 'ENOSPC' }); }],
        // the show's button: why not, stopped by itself
        ['show: cameras off', null, [R ? /^камеры выключены$/ : /^cameras are off$/], null, null, { camsOn: false }],
        ['show: only the HUD', null, [R ? /^на приборке не показываю: «Показывать на» — HUD$/ : /^not on the cluster: Show on is HUD$/], null, null, { camsWhere: 'hud' }],
        ['show: moving', null, [R ? /^Остановитесь, чтобы показать демо$/ : /^Stop the car to play the demo$/], null, null, null, null, null, (w) => { eng(w, 'cluster').camsDemoBlocked = () => 'moving'; }],
        ['show: a real BMW message', null, [R ? /^Сейчас на приборах настоящее сообщение BMW$/ : /real BMW message/], null, null, null, null, null, (w) => { eng(w, 'cluster').camsDemoBlocked = () => 'real'; }],
        ['show: stopped, cameras off', null, [R ? /^Показ остановлен: камеры выключены$/ : /^Stopped: the cameras went off$/], null, null, null, null, null, (w) => { eng(w, 'cluster').camsDemoEnded = () => ({ why: 'x', key: 'camsOff', at: Date.now(), ago: 1000 }); }],
    ];
    for (const st of V) {
        const where = lang + ' cams [' + st[0] + ']';
        try {
            const w = await makeWorld({ name: where, lang, values: st[5] || undefined, cams: (v, svc, x) => { if (st[1]) st[1](v, svc, x); if (st[6]) st[6](v, svc, x); } });
            if (!w.page) continue;
            if (st[8]) st[8](w);
            await clock.tick(1100);
            const s = await open(w, 'cams');
            checkFrame(s, { view: 'cams', state: st[0] });
            (st[2] || []).forEach((re) => { if (!camsHas(s, re)) issue('cams', where, 'no ' + re); });
            (st[3] || []).forEach((re) => { if (s.has(re)) issue('cams', where, 'says ' + re); });
            (st[4] || []).forEach((k) => { if (s.keys.indexOf(k) < 0) issue('cams', where, 'no target ' + k); });
            (st[7] || []).forEach((k) => { if (s.keys.indexOf(k) >= 0) issue('cams', where, 'a target ' + k + ' (it must not be pressed now)'); });
            if (s.joined.indexOf(REC_KEY) >= 0 || /55[.,]75|37[.,]62/.test(s.joined)) issue('cams', where, 'a key or a position drawn');
            // L-6: a menu path in «…» with › and «Cat Clusters» never broken between lines
            s.texts.map((t) => String(t.s)).forEach((t) => {
                const open = t.lastIndexOf('«') > t.lastIndexOf('»') && / › /.test(t.slice(t.lastIndexOf('«')) + ' › ');
                if ((open && t.slice(t.lastIndexOf('«')).indexOf('›') >= 0) || / ›$/.test(t) || /(^| )Cat$/.test(t)) issue('cams', where, 'a line breaks a menu path or the name: "' + t + '"');
            });
            if (st[0] === 'position skipped, moving') {
                // pressed anyway (a stale frame): nothing happens
                const before = w.cams.svc.calls.filter((c) => c === 'retryPos').length;
                const b = s.targets.find((g) => g.key === 'cams:retry');
                if (b && typeof b.fn === 'function') { try { b.fn(); } catch (e) { /* seen below */ } }
                if (w.cams.svc.calls.filter((c) => c === 'retryPos').length !== before) issue('cams', where, '«Проверить снова» called retryPos() on the move');
            }
            if (/skipped$/.test(st[0])) {
                // «Проверить снова»: the service's retryPos() in this process, then the state goes its usual way
                const s2 = await pressKey(w, s, 'cams:retry');
                if (w.cams.svc.calls.indexOf('retryPos') < 0) issue('cams', where, '«Проверить снова» did not call retryPos()');
                if (!s2.has(R ? /^подключаюсь к машине…$/ : /^connecting to the car…$/) || s2.keys.indexOf('cams:retry') >= 0) issue('cams', where, 'after «Проверить снова»: not «подключаюсь к машине…» without the button');
                checkFrame(s2, { view: 'cams', state: st[0] + ', pressed' });
            }
            if (st[0] === 'position ok 3 Hz') {
                // «Обновить базу сейчас»: checkNow(); the answer 'wait' leaves it off with its note
                w.cams.svc.checkAnswer = 'wait';
                const s2 = await pressKey(w, s, 'cams:check');
                if (w.cams.svc.calls.indexOf('checkNow') < 0) issue('cams', where, '«Обновить базу сейчас» did not call checkNow()');
                if (s2.keys.indexOf('cams:check') >= 0 || !s2.has(R ? /^только что проверял — через минуту$/ : /^checked a moment ago: in a minute$/)) issue('cams', where, 'after checkNow() said wait: the button still on, or no «только что проверял»');
            }
        } catch (e) { issue('cams', where, e.message.split('\n')[0]); }
    }
    // «Показать на приборке» on the real cluster engine: it starts, says its step, stops
    try {
        const w = await makeWorld({ name: lang + ' cams show', lang });
        await clock.tick(1100);
        let s = await open(w, 'cams');
        const c = eng(w, 'cluster');
        const why = c.camsDemoBlocked();
        s = await pressKey(w, s, 'camsDemo');
        await clock.tick(5900);
        s = await frame(w);
        checkFrame(s, { view: 'cams', state: 'show playing' });
        ok(why === null && c.camsDemoPlaying() && s.has(R ? /^Остановить показ$/ : /^Stop the show$/) && s.has(R ? /^Шаг 2 из 5: быстрее лимита$/ : /^Step 2 of 5: over the limit$/),
            lang + ': «Показать на приборке» starts the cameras\' show on the cluster: «Остановить показ», «Шаг 2 из 5: быстрее лимита» at 6 s', String(why) + ' ' + c.camsDemoPlaying());
        s = await pressKey(w, s, 'camsDemo');
        ok(!c.camsDemoPlaying() && s.has(R ? /^Показать на приборке$/ : /^Show on the cluster$/), lang + ': pressed again, it stops');
    } catch (e) { fail(lang + ' cams show', e.message.split('\n')[0]); }
    // E. «Камеры: страны» on the sets of §V.6 (nothing cut, nothing past the bottom, no empty glyph: checkFrame), both HUDs
    const mode = (cc, m, mob) => (v) => { const x = v.countries.find((y) => y.cc === cc); x.mode = m; if (mob !== undefined) x.mobile = mob; if (x.rows === 0 && m !== 'off') x.rows = 120; };
    const SETS = [
        ['the server\'s defaults', null, [R ? /^ПРЕДУПРЕЖДАЮ \(37\)$/ : /^WARNING \(37\)$/, R ? /^Франция, Монако: точное место показывать нельзя, вместо него — участок дороги\.$/ : /^France, Monaco: the exact place/,
            R ? /^Норвегия: о мобильных камерах предупреждать нельзя\.$/ : /^Norway: mobile cameras may not be warned of\.$/, R ? /Швейцария: запрещено полностью, даже в телефоне\. Лихтенштейн — считаем так/ : /Liechtenstein: taken as the/,
            R ? /Босния и Герцеговина, Северная Македония, Словакия, Кипр: закон неясен/ : /Bosnia and Herzegovina, North Macedonia, Slovakia, Cyprus: the law is/, R ? /^КАК ВКЛЮЧИТЬ$/ : /^HOW TO TURN ON$/,
            R ? /Дания \(\?\) · 25/ : /Denmark \(\?\) · 25/, R ? /^· N — камер в базе меньше 100: почти пусто, смотрите на знаки\.$/ : /fewer than 100 cameras/], [/хотя там запрещено|banned there:/]],
        ['all 56 in their defaults', (v) => { v.countries.forEach((x) => { if (x.mode !== 'off') x.rows = 300; }); }, [R ? /^ПРЕДУПРЕЖДАЮ \(40\)$/ : /^WARNING \(40\)$/]],
        ['BA and SK on', (v) => { mode('BA', 'warn')(v); mode('SK', 'warn')(v); }, [R ? /Босния и Герцеговина\* \(\?\)/ : /Bosnia and Herzegovina\* \(\?\)/, R ? /^\* включено на вашем сервере$/ : /^\* turned on at your server$/,
            R ? /Северная Македония, Кипр: закон неясен — выключено по умолчанию\./ : /North Macedonia, Cyprus: the law is unclear/], [/хотя там запрещено|banned there:/]],
        ['DE on', mode('DE', 'warn'), [R ? /хотя там запрещено: Германия\./ : /though it is banned there: Germany\./], [/водителю нельзя|may not use it/]],
        ['FR warn, NO mobile, DE on', (v) => { mode('FR', 'warn')(v); mode('NO', 'warn', true)(v); mode('DE', 'warn')(v); },
            [R ? /хотя там запрещено: Германия, Франция \(точные места\), Норвегия \(мобильные\)\./ : /banned there: Germany, France \(exact places\), Norway \(mobile\)\./]],
        ['MC zone only', mode('FR', 'warn'), [R ? /^Монако: точное место показывать нельзя/ : /^Monaco: the exact place/]],
        ['it_bz', (v) => { v.data.note = 'it_bz'; }, [R ? /^Италия: мобильные места не показываю — на вашем сервере включены посты дня Южного Тироля \(«Источники»\)\.$/ : /^Italy: no mobile spots/]],
        ['every country warn, 25 rows', (v) => { v.countries.forEach((x) => { x.mode = 'warn'; x.mobile = true; x.rows = 25; }); }, [R ? /Сербия · 25/ : /Serbia · 25/, R ? /^· N — камер в базе меньше 100/ : /fewer than 100/]],
        ['a country off at the owner\'s server', mode('AT', 'off'), [R ? /^Австрия: выключено на вашем сервере\.$/ : /^Austria: turned off at your server\.$/]],
        ['the built-in base', (v) => { v.data.src = 'base'; v.data.attr = '© OpenStreetMap contributors, ODbL'; v.countries.forEach((x) => { if (['RS', 'HR', 'HU', 'GR', 'RO', 'SI', 'BG', 'AL', 'ME'].indexOf(x.cc) < 0) x.rows = 0; }); },
            [R ? /^Остальные страны — с базой с вашего сервера\.$/ : /^Other countries come with your server's base\.$/]],
    ];
    for (const hud of ['800x480', '480x240']) {
        for (const st of SETS) {
            const where = lang + ' camsCountries [' + st[0] + ' ' + hud + ']';
            try {
                const w = await makeWorld({ name: where, lang, hud, cams: st[1] || undefined });
                if (!w.page) continue;
                await clock.tick(1100);
                const s = await open(w, 'camsCountries');
                checkFrame(s, { view: 'camsCountries', state: st[0] });
                (st[2] || []).forEach((re) => { if (!camsHas(s, re)) issue('cams', where, 'no ' + re); });
                (st[3] || []).forEach((re) => { if (s.has(re)) issue('cams', where, 'says ' + re); });
                if (s.targets.length !== 1) issue('cams', where, s.targets.length + ' targets (only «‹ Назад»)');
                const low = s.texts.filter((t) => !t.frame).reduce((a, t) => Math.max(a, t.y + t.size * 0.25), 0);
                if (low > s.bottom + 1) issue('cams', where, 'a text under the bottom (' + Math.round(low) + ' > ' + s.bottom + ')');
            } catch (e) { issue('cams', where, e.message.split('\n')[0]); }
        }
    }
    // no base: one line instead of the columns
    try {
        const w = await makeWorld({ name: lang + ' camsCountries no base', lang, cams: (v) => { v.data.src = 'none'; } });
        await clock.tick(1100);
        const s = await open(w, 'camsCountries');
        checkFrame(s, { view: 'camsCountries', state: 'no base' });
        ok(s.has(R ? /^Базы нет — список стран появится вместе с ней\.$/ : /^No base: the list of countries comes with it\.$/) && !s.has(R ? /ПРЕДУПРЕЖДАЮ/ : /WARNING/), lang + ': «Камеры: страны» without a base: «Базы нет — список стран появится вместе с ней.»');
    } catch (e) { fail(lang + ' camsCountries no base', e.message.split('\n')[0]); }
    // the developer details: «Cams: …» after «Runs», and without the cameras «Cams: did not start (see the log)»
    for (const none of [false, true]) {
        try {
            const w = await makeWorld({ name: lang + ' details cams ' + none, lang, cams: none ? null : undefined });
            await clock.tick(1100);
            const s = await open(w, 'details');
            const re = none ? /^Cams: did not start \(see the log\)$/ : /^Cams: on \(both\) · position ok 3\.1\/s nav · base server europe #57 43159, built \d{4}-\d\d-\d\d · sync ok \d{4}-\d\d-\d\d \d\d:\d\d · HUD /;
            ok(s.has(re), lang + ': «Подробности»: ' + (none ? 'Cams: did not start' : 'the line Cams: on (both) · position … · base … · sync … · HUD …'), clip(s.all.filter((x) => /^Cams/.test(x)).join(' | '), 200));
        } catch (e) { fail(lang + ' details cams', e.message.split('\n')[0]); }
    }
}

/* ---------------- 0.34.0: «Ещё › G-метр» › «Шар перегрузок» (Track's G-ball, the cluster's c_gBall) ---------------- */

/** The G-ball's note as the view draws it: the grey lines under its row (x 292, baselines 150 and 178). */
function gBallNote(s) { return s.texts.filter((t) => !t.frame && Math.abs(t.x - 292) <= 1 && t.y > 130 && t.y < 200).map((t) => t.s); }
/** The settings that changed between two copies of a world's store values. */
function storeDiff(a, b) { return Object.keys(Object.assign({}, a, b)).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])); }
/** The chip with key k lit (its text white on blue) or not; null when there is no such chip. */
function chipLit(s, k) { const i = s.keys.indexOf(k); if (i < 0) return null; const t = s.inTarget[i][0]; return !!t && String(t.color).toLowerCase() === '#ffffff'; }
// the eight notes (CONTRACT-034 §G.6, first match), the demo's SPORT that must not count as the car's (nor hide the car's
// own mode, said while the demo plays), and ECO PRO
const GBALL_NOTES = [
    ['never', { c_gBall: 'never' }, null, 'Track как раньше: музыка или поездка.', 'Track as before: music or the trip.'],
    ['always, GT3 now', { c_gBall: 'always', c_byMode: false, c_hudLayout: 'gt3' }, null, 'Шар есть только в теме Track. Сейчас: GT3.', 'The ball is only in the Track theme. Now: GT3.'],
    ['always', { c_gBall: 'always' }, null, 'Шар в Track всегда, вместо музыки и поездки.', 'The ball is in Track always, instead of music and the trip.'],
    ['M in SPORT', { c_byMode: true, c_inSport: 'm' }, null, 'В SPORT у вас тема M: шар есть только в Track.', 'In SPORT your theme is M: the ball is only in Track.'],
    ['a mode not known', {}, (c) => { c.driveRaw = 'X9'; }, 'Машина присылает незнакомый режим езды. Если в SPORT шара нет, выберите «всегда».',
        'The car sends a drive mode we do not know. If there is no ball in SPORT, pick "always".'],
    ['no mode yet', {}, null, 'Машина пока не сообщила режим езды. Если в SPORT шара нет, выберите «всегда».', 'The car has not said its drive mode yet. If there is no ball in SPORT, pick "always".'],
    ['no mode yet, the demo in SPORT', {}, (c) => { c._demoHooks().drive('sport'); }, 'Машина пока не сообщила режим езды. Если в SPORT шара нет, выберите «всегда».',
        'The car has not said its drive mode yet. If there is no ball in SPORT, pick "always".'],
    ['SPORT', {}, (c) => { c._driveMode('sport', null, 1); }, 'Сейчас SPORT: шар в Track вместо музыки и поездки.', 'SPORT now: the ball is in Track instead of music and the trip.'],
    ['COMFORT', {}, (c) => { c._driveMode('comfort', null, 0); }, 'Сейчас COMFORT. Шар появится в Track в SPORT; если нет — выберите «всегда».',
        'COMFORT now. The ball shows in Track in SPORT; if not, pick "always".'],
    ['COMFORT from the car, the demo in SPORT', {}, (c) => { c._demoHooks().drive('sport'); c._driveMode('comfort', null, 0); },
        'Сейчас COMFORT. Шар появится в Track в SPORT; если нет — выберите «всегда».', 'COMFORT now. The ball shows in Track in SPORT; if not, pick "always".'],
    ['ECO PRO', {}, (c) => { c._driveMode('eco', null, 2); }, 'Сейчас ECO PRO. Шар появится в Track в SPORT; если нет — выберите «всегда».',
        'ECO PRO now. The ball shows in Track in SPORT; if not, pick "always".'],
];
async function gBallViews() {
    const T = '0.34.0 G-ball';
    // G-P7 app.json, main.js and the kit's catalog
    const set = APP_JSON.settings, at = set.findIndex((x) => x.key === 'c_gBall');
    ok(at > 0 && JSON.stringify(set[at]) === JSON.stringify({ key: 'c_gBall', label: 'Cluster: G-ball in Track', type: 'choice', default: 'sport', options: [['sport', 'In SPORT'], ['always', 'Always'], ['never', 'Never']] }) &&
        set[at - 1].key === 'c_badgeBMW' && set[at + 1].key === 'h_on', T + ' G-P7: app.json c_gBall (in SPORT by default, always, never), right after c_badgeBMW', JSON.stringify(set[at]));
    ok(ENGINES.cluster.own.indexOf('gBall') >= 0 && ENGINES.hud.own.indexOf('gBall') < 0 && SHARED_KEYS.indexOf('gBall') < 0, T + ' G-P7: main.js: "gBall" the cluster\'s own, not the HUD\'s, not shared');
    i18n.forceLanguage('ru');
    const cat = [['Cluster: G-ball in Track', 'Приборы: шар перегрузок в Track'], ['In SPORT', 'В SPORT'], ['Always', 'Всегда'], ['Never', 'Никогда']].filter((x) => i18n.t(x[0]) !== x[1]);
    const camWords = [];
    set.filter((x) => /^cams/.test(x.key) && !x.hidden).forEach((x) => { camWords.push(x.label); (x.options || []).forEach((o) => camWords.push(String(o[1]))); });
    const camList = Array.from(new Set(camWords)), camBad = camList.filter((x) => latinLeft(i18n.t(x)) || (i18n.t(x) === x && x !== 'HUD'));
    i18n.forceLanguage('en');
    ok(!cat.length && camList.length === 19 && !camBad.length, T + ' G-P7: the kit\'s catalog (All settings): «Приборы: шар перегрузок в Track», «В SPORT», «Всегда», «Никогда»; the 19 cameras\' labels still Russian',
        JSON.stringify([cat, camList.length, camBad]));
    // G-P1 the row: «Шар перегрузок», three chips, the one set lit; a press writes c_gBall alone
    let w = await makeWorld({ name: T + ' row', lang: 'ru' });
    await clock.tick(1100);
    let s = await open(w, 'p7');
    checkFrame(s, { view: 'p7', state: 'G-ball' });
    const row = s.texts.find((t) => !t.frame && t.s === 'Шар перегрузок');
    const chips = ['sport', 'always', 'never'].map((v) => 'opt:gBall:' + v), labels = chips.map((k) => s.keys.indexOf(k) >= 0 ? s.label(s.keys.indexOf(k)) : null);
    ok(!!row && row.y === 98 && JSON.stringify(s.keys.slice(1, 4)) === JSON.stringify(chips) && JSON.stringify(labels) === JSON.stringify(['в SPORT', 'всегда', 'никогда']) &&
        chipLit(s, chips[0]) === true && chipLit(s, chips[1]) === false && chipLit(s, chips[2]) === false,
        T + ' G-P1: «Ещё › G-метр» starts with «Шар перегрузок» and «в SPORT» (lit), «всегда», «никогда»', JSON.stringify([row && row.y, s.keys.slice(0, 5), labels]));
    const pressed = [];
    for (const v of ['always', 'never', 'sport']) {
        const before = Object.assign({}, w.store.values);
        s = await pressKey(w, s, 'opt:gBall:' + v);
        const diff = storeDiff(before, w.store.values);
        pressed.push([v, diff.join(','), w.store.get('c_gBall'), chips.map((k) => chipLit(s, k))]);
    }
    ok(pressed.every((p, i) => p[1] === 'c_gBall' && p[2] === p[0] && JSON.stringify(p[3]) === JSON.stringify([2, 0, 1].map((j) => j === i))),
        T + ' G-P1: each chip writes c_gBall alone and lights itself', JSON.stringify(pressed));
    // G-P3 the scale and the trail: two lists side by side, «1,2 g» and «2 с»; a pick writes its own key alone
    const ri = s.keys.indexOf('set:gRange'), ti = s.keys.indexOf('set:gTrail');
    const rowsOk = ri >= 0 && ti >= 0 && /Шкала/.test(s.label(ri)) && /1,2 g/.test(s.label(ri)) && /След/.test(s.label(ti)) && /2 с/.test(s.label(ti)) &&
        s.targets[ri].y === s.targets[ti].y && s.targets[ti].x > s.targets[ri].x;
    s = await pressKey(w, s, 'set:gRange');
    const rPicks = s.keys.filter((k) => /^pick:\d/.test(k)), rTexts = rPicks.map((k) => s.label(s.keys.indexOf(k)));
    let before = Object.assign({}, w.store.values);
    s = await pressKey(w, s, 'pick:1.5');
    const rDiff = storeDiff(before, w.store.values);
    s = await pressKey(w, s, 'set:gTrail');
    const tPicks = s.keys.filter((k) => /^pick:\d/.test(k)), tTexts = tPicks.map((k) => s.label(s.keys.indexOf(k)));
    before = Object.assign({}, w.store.values);
    s = await pressKey(w, s, 'pick:4');
    const tDiff = storeDiff(before, w.store.values);
    ok(rowsOk && rPicks.join(' ') === 'pick:0.8 pick:1 pick:1.2 pick:1.5 pick:2' && rTexts.join(' / ') === '0,8 g / 1,0 g / 1,2 g / 1,5 g / 2,0 g' && rDiff.join() === 'gRange' &&
        w.store.get('gRange') === 1.5 && tPicks.join(' ') === 'pick:0 pick:1 pick:2 pick:4' && tTexts.join(' / ') === 'выкл. / 1 с / 2 с / 4 с' && tDiff.join() === 'gTrail' && w.store.get('gTrail') === 4,
        T + ' G-P3: «Шкала · 1,2 g» and «След · 2 с» side by side; their lists are the options (0,8-2,0 g; выкл., 1, 2, 4 с); a pick writes gRange / gTrail alone',
        JSON.stringify([rowsOk, rTexts, rDiff, tTexts, tDiff]));
    dispose(w);
    // G-P2 / G-P6 every note in Russian and English, two lines at most, the view under the software path's 512 px
    const notes = [], low = [];
    for (const lang of ['ru', 'en']) {
        for (const n of GBALL_NOTES) {
            w = await makeWorld({ name: T + ' ' + lang + ' ' + n[0], lang, hud: lang === 'ru' ? '480x240' : '800x480', values: n[1] });
            if (!w.page) { notes.push(lang + ' ' + n[0] + ': no page'); continue; }
            if (n[2]) n[2](eng(w, 'cluster'));
            await clock.tick(1100);
            s = await open(w, 'p7');
            checkFrame(s, { view: 'p7', state: 'G-ball: ' + n[0] });
            const got = gBallNote(s), want = lang === 'ru' ? n[3] : n[4];
            if (got.length > 2 || got.join(' ') !== want) notes.push(lang + ' ' + n[0] + ': ' + JSON.stringify(got));
            const bottom = Math.max.apply(null, s.texts.filter((t) => !t.frame && t.x < 292 + 820).map((t) => { const b = box(t); return b.y + b.h; }));
            const tb = Math.max.apply(null, s.targets.filter((g) => g.x < 292 + 820).map((g) => g.y + g.h));
            if (bottom > 512 || tb > 512) low.push(lang + ' ' + n[0] + ' ' + Math.round(bottom) + '/' + Math.round(tb));
            dispose(w);
        }
    }
    ok(!notes.length, T + ' G-P2: the eleven states\' notes (never; always out of Track; always; another theme in SPORT; a mode not known; no mode yet, also with the demo in SPORT; SPORT; COMFORT, also from the car while the demo plays SPORT; ECO PRO) in Russian and English, whole in two lines at most',
        notes.slice(0, 6).join(' | '));
    // every note above is one line at 820 px (the longest, «Машина присылает…», 819 px): a note of two lines, made up here
    // (note 6 twice over), moves the rest 28 px down; the card still ends above 512 px
    const K6 = 'The car has not said its drive mode yet. If there is no ball in SPORT, pick "always".', ru6 = PAGE_TEXT.RU[K6];
    PAGE_TEXT.RU[K6] = ru6 + ' ' + ru6;
    try {
        w = await makeWorld({ name: T + ' a note of two lines', lang: 'ru', hud: '480x240' });
        await clock.tick(1100);
        s = await open(w, 'p7');
        const two = gBallNote(s), b2 = Math.max.apply(null, s.texts.filter((t) => !t.frame && t.x < 292 + 820).map((t) => { const b = box(t); return b.y + b.h; }));
        const card = s.targets[s.keys.indexOf('g:reset')];
        if (two.length !== 2 || b2 > 512 || !card || card.y !== 336 + 10) low.push('two lines: ' + two.length + ' lines, bottom ' + Math.round(b2) + ', Reset at ' + (card && card.y));
        dispose(w);
    } finally { PAGE_TEXT.RU[K6] = ru6; }
    ok(!low.length, T + ' G-P6: the view\'s left column ends above 512 px (the software path\'s bottom) with a note of one line and of two (the card at 336)', low.join(' | '));
    // G-P4 no cluster engine: no G-ball row; the scale and the trail first
    w = await makeWorld({ name: T + ' no cluster', lang: 'ru', noCluster: true });
    await clock.tick(1100);
    s = await open(w, 'p7');
    checkFrame(s, { view: 'p7', state: 'G-ball, no cluster engine' });
    const r4 = s.keys.indexOf('set:gRange');
    ok(!s.keys.some((k) => /^opt:gBall:/.test(k)) && !s.has(/Шар перегрузок/) && r4 === 1 && s.targets[r4].y === 56, T + ' G-P4: no cluster engine: no «Шар перегрузок» row, «Шкала» first at y 56',
        JSON.stringify(s.keys.slice(0, 4)));
    // G-P5 the tile on «Ещё»: the ball's choice and the scale; without the cluster engine as before
    const tile = async (o) => {
        const x = await makeWorld(Object.assign({ name: T + ' tile ' + JSON.stringify(o), lang: 'ru' }, o));
        await clock.tick(1100);
        const m = await open(x, 'more'), i = find(m, /G-метр/), t = i >= 0 ? m.label(i) : '';
        dispose(x);
        return t;
    };
    const tiles = [await tile({}), await tile({ values: { c_gBall: 'always' } }), await tile({ values: { c_gBall: 'never' } }), await tile({ noCluster: true })];
    ok(/шар в SPORT · шкала 1,2 g$/.test(tiles[0]) && /шар всегда · шкала 1,2 g$/.test(tiles[1]) && /без шара · шкала 1,2 g$/.test(tiles[2]) && /шкала 1,2 g · след 2 с$/.test(tiles[3]),
        T + ' G-P5: the «G-метр» tile: «шар в SPORT · шкала 1,2 g», «шар всегда · …», «без шара · …»; without the cluster engine «шкала 1,2 g · след 2 с»', JSON.stringify(tiles));
    dispose(w);
}

/* ---------------- 0.34.0 H-C: «Карта на HUD», the Auto layout, the HUD engine stepping aside (CONTRACT-034 §C.5, §C.10) ---------------- */

const SMART_GREY = '#8a96a8', SMART_AMBER = '#f0a830';
/** As main.js and Maps on cluster 0.19 would have it: the cluster's waze.js has the render's status (fresh), the HUD
 *  engine reads it through wocPeer and steps aside, or comes back, at once (hud.js _wocCheck). */
function wocHold(w, status) {
    const c = eng(w, 'cluster'), h = eng(w, 'hud');
    const WocCtl = require(path.join(SHARED, 'woc_ctl.js'));
    const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
    if (c && c.waze) { c.waze.st = WocCtl.statusOf(status); c.waze.stAt = mono(); }
    if (h && c) { h.wocPeer = c; h._wocCheck(); }
}
/** The texts drawn in colour col (lowercase hex) that match re. */
function inColour(s, re, col) { return s.texts.filter((t) => !t.frame && re.test(t.s) && String(t.color).toLowerCase() === col); }
async function smartHudViews(lang) {
    const R = lang === 'ru', T = lang + ' 0.34.0 «Карта на HUD» and Auto';
    const seen = [];                     // every text of this part's frames (Russian: no «огни»)
    const frameOf = async (w, name, view, state) => {
        const s = view === 'main' ? await goMain(w) : await open(w, view);
        checkFrame(s, { view, state });
        s.all.forEach((x) => seen.push(x));
        return s;
    };
    const base = { c_mapInTheme: true, c_hudLayout: 'track', c_byMode: false, h_byMode: false };
    // 1. «Карта»: the row by the render's field, and «Только с маршрутом»'s hint and «Поставить «Авто»» by the HUD's layout
    const HUDS = [['Daily', { h_hudLayout: 'daily' }, R ? 'Без маршрута — раскладка Daily' : 'Without a route: the Daily layout', true],
        ['Auto', { h_hudLayout: 'auto' }, R ? 'Без маршрута — раскладка «Авто»' : 'Without a route: the Auto layout', false],
        ['by mode', { h_byMode: true }, R ? 'Без маршрута — как в «Темах по режимам»' : 'Without a route: as in Themes by mode', false],
        ['HUD off', { h_on: false }, R ? 'Без маршрута — штатный HUD, без камер' : 'Without a route: BMW\'s HUD, no cameras', true],
        ['HUD off, no cameras', { h_on: false, camsOn: false }, R ? 'Без маршрута — штатный HUD BMW' : 'Without a route: BMW\'s own HUD', true],
        ['Daily, directions off', { h_hudLayout: 'daily', h_navDirections: 'off' }, R ? 'Без маршрута камер на HUD нет' : 'Without a route: no cameras on the HUD', true],
        ['a calibration (grid)', { h_hudLayout: 'grid' }, R ? 'Без маршрута камер на HUD нет' : 'Without a route: no cameras on the HUD', true],
        ['Daily, directions off, cameras only on the cluster', { h_hudLayout: 'daily', h_navDirections: 'off', camsWhere: 'cluster' }, R ? 'Без маршрута — раскладка Daily' : 'Without a route: the Daily layout', true]];
    const WHEN = [['no field (0.18)', null], ['always', 'always'], ['route', 'route']];
    const bad = [];
    let views = 0;
    for (const hd of HUDS) for (const wh of WHEN) {
        if (hd[0].indexOf(',') > 0 && wh[1] !== 'route') continue;
        const where = T + ' «Карта» [' + hd[0] + ', ' + wh[0] + ']';
        const w = await makeWorld({ name: where, lang, values: Object.assign({}, base, hd[1]) });
        try {
            const W = MW(wh[1] ? { hud_map_when: wh[1], hud_why: wh[1] === 'route' ? 'no_route' : '', hud_state: wh[1] === 'route' ? 'off' : 'showing', hud_card: wh[1] === 'route' ? 'no_map' : 'on' } : {});
            mapState(w, { W, ps: MPS(), kmh: 0 });
            await clock.tick(200);
            const s = await frameOf(w, where, 'map', 'smart ' + hd[0] + ' ' + wh[0]);
            views++;
            const row = s.keys.indexOf('set:hudMapWhen') >= 0, btn = s.keys.indexOf('set:hudAuto') >= 0, hint = s.has(hd[2]);
            const val = wh[1] === 'route' ? (R ? 'Только с маршрутом' : 'Only with a route') : (R ? 'Всегда' : 'Always');
            if (s.keys[0] !== 'back') bad.push(where + ': the first target ' + s.keys[0]);
            if (!wh[1] && (row || btn || s.has(/Без маршрута|Without a route/))) bad.push(where + ': a row or a hint without the field');
            if (wh[1] && (!row || !s.has(R ? 'Карта на HUD' : 'Map on the HUD') || !s.has(val))) bad.push(where + ': no row «' + val + '»');
            if (wh[1] === 'always' && (btn || s.has(/Без маршрута|Without a route/))) bad.push(where + ': a hint or a button with «Всегда»');
            if (wh[1] === 'route' && (!hint || btn !== hd[3])) bad.push(where + ': hint ' + hint + ' («' + hd[2] + '»), button ' + btn + ' (want ' + hd[3] + ')');
            if (wh[1] === 'route' && !inColour(s, R ? /^HUD: нет маршрута, карта будет с маршрутом$/ : /^HUD: no route, the map comes with one$/, SMART_GREY).length) bad.push(where + ': «HUD: нет маршрута…» not grey');
            if (s.targets.length > 30) bad.push(where + ': ' + s.targets.length + ' targets');
            // a press: «Карта на HUD» -> «Только с маршрутом» sends the render one line, patchd none; «Поставить «Авто»» picks Auto
            if (hd[0] === 'Daily' && wh[1] === 'always') {
                const n = w.mapSent.length;
                let s2 = await pressKey(w, s, 'set:hudMapWhen');
                s2 = await pressKey(w, s2, 'pick:route');
                const sent = w.mapSent.slice(n);
                if (J(sent) !== J(['ctl {"cmd":"hud_map","when":"route"}'])) bad.push(where + ': «Только с маршрутом» sent ' + J(sent));
            }
            if (hd[0] === 'Daily' && wh[1] === 'route') {
                const n = w.mapSent.length;
                await pressKey(w, s, 'set:hudAuto');
                if (w.store.get('h_hudLayout') !== 'auto' || w.mapSent.length !== n) bad.push(where + ': «Поставить «Авто»»: h_hudLayout ' + w.store.get('h_hudLayout') + ', sent ' + J(w.mapSent.slice(n)));
            }
        } catch (e) { bad.push(where + ': ' + e.message.split('\n')[0]); }
        dispose(w);
    }
    ok(!bad.length, T + ': «Карта» with Maps on cluster 0.19 (and 0.18: no row) x the HUD\'s layout: the row, «Без маршрута …» and «Поставить «Авто»» by C.5 (' + views + ' views); a press sends one line to the render', bad.slice(0, 6).join('; '));
    // 1a. the «HUD: …» line at route_wait (up to a minute at each render start) and route_soon (3 s at a route's start):
    // grey like no_route (C.5), not amber: neither is a fault
    const badW = [];
    for (const why of [['route_wait', R ? /^HUD: проверяем, есть ли маршрут \(до минуты\)$/ : /^HUD: checking for a route \(a minute at most\)$/],
        ['route_soon', R ? /^HUD: маршрут есть, карта сейчас будет$/ : /^HUD: a route runs, the map is coming$/]]) {
        const where = T + ' «Карта» [Daily, route, ' + why[0] + ']';
        const w = await makeWorld({ name: where, lang, values: Object.assign({}, base, { h_hudLayout: 'daily' }) });
        try {
            mapState(w, { W: MW({ hud_map_when: 'route', hud_why: why[0], hud_state: 'off', hud_card: 'no_map' }), ps: MPS(), kmh: 0 });
            await clock.tick(200);
            const s = await frameOf(w, where, 'map', 'smart ' + why[0]);
            if (inColour(s, why[1], SMART_GREY).length !== 1) badW.push(where + ': the HUD line not once in grey: ' + clip(s.texts.filter((t) => why[1].test(t.s)).map((t) => t.color).join(','), 80));
        } catch (e) { badW.push(where + ': ' + e.message.split('\n')[0]); }
        dispose(w);
    }
    ok(!badW.length, T + ': «Карта»: «HUD: …» at route_wait and route_soon in grey (C.5), not amber', badW.join('; '));
    // 1b. the same with the copy (chips «HUD · Копия», K-7): nothing of the HUD's block below the page's bottom less 4 px
    const bad2 = [];
    for (const hd of HUDS.slice(0, 4)) {
        const where = T + ' «Карта» with the copy [' + hd[0] + ', route]';
        const w = await makeWorld({ name: where, lang, values: Object.assign({}, base, hd[1]) });
        try {
            mapState(w, { W: MW(Object.assign(MIRROR(), { hud_map_when: 'route', hud_why: 'no_route', hud_state: 'off', hud_card: 'no_map' })), ps: MPS(), kmh: 0 });
            await clock.tick(200);
            const s = await frameOf(w, where, 'map', 'smart copy ' + hd[0]);
            const XR = 292 + (1584 - 292 - 24) / 2 + 24, B = s.bottom - 4;
            const low = s.targets.filter((g) => g.x >= XR - 1 && g.y + g.h > B).map((g) => g.key)
                .concat(s.texts.filter((t) => !t.frame && box(t).x >= XR - 1 && box(t).y + box(t).h > B).map((t) => '"' + t.s + '"'));
            if (!s.has(hd[2]) || s.keys.indexOf('tab:hud') < 0 || low.length) bad2.push(where + ': ' + J(low) + (s.has(hd[2]) ? '' : ' (no hint)'));
        } catch (e) { bad2.push(where + ': ' + e.message.split('\n')[0]); }
        dispose(w);
    }
    ok(!bad2.length, T + ': «Карта» with the copy\'s chips and «Только с маршрутом»: the HUD\'s block (row, hint and button in one row) ends above the page\'s bottom less 4 px', bad2.join('; '));
    // 1c. after a CarPlay restart with no route: «Маршрута нет: карта вернётся с маршрутом», grey
    {
        const where = T + ' «Карта» noRoute';
        const w = await makeWorld({ name: where, lang, values: base });
        try {
            mapState(w, { W: MW({ hud_map_when: 'route', hud_why: 'no_route', hud_state: 'off' }), ps: MPS(), kmh: 0, rs: { phase: 'noRoute', at: 0 } });
            await clock.tick(200);
            const s = await frameOf(w, where, 'map', 'smart noRoute');
            ok(inColour(s, R ? /^Маршрута нет: карта вернётся с маршрутом$/ : /^No route now: the map comes back with one$/, SMART_GREY).length === 1, T + ': after a CarPlay restart with no route, «Маршрута нет: карта вернётся с маршрутом» in grey', clip(s.all.join(' / '), 300));
        } catch (e) { ok(false, T + ': «Карта» noRoute', e.message); }
        dispose(w);
    }
    // 2. the main screen: Auto's name and line; the line «· для режима ECO PRO» whole; stepped aside for the map
    {
        const where = T + ' main Auto';
        let w = await makeWorld({ name: where, lang, values: Object.assign({}, base, { h_hudLayout: 'auto' }) });
        let s = await frameOf(w, where, 'main', 'smart Auto');
        const tagLine = R ? 'холодное масло, лампы при полном газе, разгон, шины' : 'cold oil, lights at full throttle, runs, tyres';
        ok(s.has(R ? /^Авто$/ : /^Auto$/) && s.all.indexOf(tagLine) >= 0, T + ': the HUD card on Auto: «' + (R ? 'Авто' : 'Auto') + '», «' + tagLine + '»', clip(s.all.join(' / '), 300));
        dispose(w);
        w = await makeWorld({ name: where + ' ECO PRO', lang, values: Object.assign({}, base, { h_byMode: true, h_inComfort: 'daily', h_inSport: 'sport', h_inEco: 'auto' }) });
        eng(w, 'hud').driveMode = 'eco';
        s = await frameOf(w, where, 'main', 'smart Auto ECO PRO');
        const tail = tagLine + (R ? ' · для режима ECO PRO' : ' · for ECO PRO mode');
        ok(s.all.indexOf(tail) >= 0 && !(s.cutList || []).some((x) => x.indexOf(tagLine.slice(0, 12)) >= 0), T + ': «Темы по режимам» with Auto in ECO PRO, driving in ECO PRO: «' + tail + '» whole', clip(s.all.join(' / '), 300));
        dispose(w);
        // the HUD engine stepped aside for Maps on cluster's map: the card's line, the phrase «… · HUD: карта», the targets as ever
        w = await makeWorld({ name: where + ' stepped aside', lang, values: Object.assign({}, base, { h_hudLayout: 'daily' }) });
        wocHold(w, MW({ hud_map_when: 'route', hud_why: 'route_soon', hud_state: 'off', hud_card: 'no_map' }));
        await clock.tick(200);
        s = await frameOf(w, where, 'main', 'smart stepped aside');
        mainChecks(w, s, 'smart stepped aside');
        const h = eng(w, 'hud');
        ok(h.wocHeld === true && h.activeName === 'off' && inColour(s, R ? /^Сейчас на HUD карта: идёт маршрут$/ : /^The map has the HUD now: a route runs$/, SMART_GREY).length === 1 &&
            (R ? /^Всё работает · .*HUD: карта$/ : /^Everything works · .*HUD: the map$/).test(statusOf(s)) && s.has(/^Daily$/),
        T + ': the HUD stepped aside for the map: under the HUD card «' + (R ? 'Сейчас на HUD карта: идёт маршрут' : 'The map has the HUD now: a route runs') + '» (grey), the phrase «… · HUD: ' + (R ? 'карта' : 'the map') + '»',
        clip(statusOf(s) + ' / ' + s.all.join(' / '), 300));
        dispose(w);
        // the route runs and Maps on cluster's map went (final review F-owner-1): BMW's own HUD is on the glass, so the HUD
        // card says the map's reason in amber and the phrase «Всё работает, кроме карты: …»; a map up or coming: as above
        const LOST = [['stream_lost', { hud_why: 'stream_lost', hud_state: 'idle' }, R ? 'пропала карта телефона' : 'the phone\'s map is lost'],
            ['slot_stock', { hud_why: 'slot_stock', hud_state: 'starting' }, R ? 'сейчас у BMW' : 'BMW has it now'],
            ['under_alert', { hud_why: 'under_alert', hud_state: 'showing' }, R ? 'под предупреждением BMW' : 'under a BMW warning'],
            ['no_renderer, away', { hud_why: 'no_renderer', hud_state: 'error' }, R ? 'Cluster renderer не на связи' : 'Cluster renderer is not answering'],
            ['no_picture (coming)', { hud_why: 'no_picture', hud_state: 'starting' }, null],
            ['no_renderer while starting (coming)', { hud_why: 'no_renderer', hud_state: 'starting' }, null],
            ['the map up', { hud_why: '', hud_state: 'showing', hud_card: 'on' }, null]];
        const badL = [];
        for (const c of LOST) {
            const at = where + ' map lost [' + c[0] + ']';
            w = await makeWorld({ name: at, lang, values: Object.assign({}, base, { h_hudLayout: 'daily' }) });
            try {
                const W = MW(Object.assign({ hud_map_when: 'route', hud_card: 'no_map' }, c[1]));
                mapState(w, { W, ps: MPS(), kmh: 0 });
                wocHold(w, W);
                await clock.tick(1100);
                wocHold(w, W);
                s = await frameOf(w, at, 'main', 'smart map lost ' + c[0]);
                mainChecks(w, s, 'smart map lost ' + c[0]);
                const hh = eng(w, 'hud'), ph = statusOf(s);
                const grey = inColour(s, R ? /^Сейчас на HUD карта: идёт маршрут$/ : /^The map has the HUD now: a route runs$/, SMART_GREY).length;
                const amber = s.texts.filter((t) => !t.frame && c[2] && t.s === 'HUD: ' + c[2] && String(t.color).toLowerCase() === SMART_AMBER).length;
                if (hh.wocHeld !== true || hh.activeName !== 'off') badL.push(c[0] + ': wocHeld ' + hh.wocHeld + ', ' + hh.activeName);
                else if (c[2] && (grey || amber !== 1 || ph !== (R ? 'Всё работает, кроме карты: ' : 'Everything works except the map: ') + c[2])) badL.push(c[0] + ': grey ' + grey + ', amber ' + amber + ', «' + ph + '»');
                else if (!c[2] && (grey !== 1 || !(R ? /^Всё работает · .*HUD: карта$/ : /^Everything works · .*HUD: the map$/).test(ph))) badL.push(c[0] + ': grey ' + grey + ', «' + ph + '»');
            } catch (e) { badL.push(c[0] + ': ' + e.message.split('\n')[0]); }
            dispose(w);
        }
        ok(!badL.length, T + ': the map lost during a route (stream_lost, slot_stock, under_alert, no_renderer away): under the HUD card «HUD: …» in amber, the phrase «' +
            (R ? 'Всё работает, кроме карты: …' : 'Everything works except the map: …') + '», no «' + (R ? 'Сейчас на HUD карта' : 'The map has the HUD now') + '»; the map up or coming: as before', badL.join('; '));
    }
    // 3. «Камеры» with the smart HUD (the real cams_show.js route): own on Auto by its id; smart grey; noRoom, mapLost amber
    const CAMS = [
        ['own on Auto', { h_hudLayout: 'auto' }, null, R ? /^На HUD: в раскладке Авто$/ : /^On the HUD: in the Auto layout$/, '#7fd3a0', null],
        ['smart (route_soon), on the HUD', { h_hudLayout: 'daily', camsWhere: 'hud' }, { hud_why: 'route_soon', hud_state: 'off', hud_cam: 'absent' },
            R ? /^На HUD: сейчас карта «Карт на приборах»$/ : /^On the HUD: Maps on cluster's map now$/, SMART_GREY, [R ? /^вкл\. · на HUD сейчас карта$/ : /^on · the map has the HUD now$/, 'grey', R ? /^Вкл\.: на HUD сейчас карта$/ : /^On: the map has the HUD now$/]],
        ['noRoom, on the HUD', { h_hudLayout: 'daily', camsWhere: 'hud' }, { hud_why: '', hud_cam: 'no_room' },
            R ? /^На HUD: нет места под картой «Карт на приборах»$/ : /^On the HUD: no room under Maps on cluster's map$/, SMART_AMBER, [R ? /^вкл\. · на HUD негде показать$/ : /^on · nowhere to show on the HUD$/, 'amber', null]],
        ['mapLost, on the HUD', { h_hudLayout: 'daily', camsWhere: 'hud' }, { hud_why: 'stream_lost', hud_state: 'idle', state: 'idle', reason: 'Stream lost' },
            R ? /^На HUD: карта пропала — камеры на HUD нет$/ : /^On the HUD: the map is lost, no camera on the HUD$/, SMART_AMBER, [R ? /^вкл\. · на HUD негде показать$/ : /^on · nowhere to show on the HUD$/, 'amber', null]],
        ['mapLost, everywhere', { h_hudLayout: 'daily', camsWhere: 'both' }, { hud_why: 'stream_lost', hud_state: 'idle', state: 'idle', reason: 'Stream lost' },
            R ? /^На HUD: карта пропала — камеры на HUD нет$/ : /^On the HUD: the map is lost, no camera on the HUD$/, SMART_AMBER, null],
    ];
    const bad3 = [];
    for (const c of CAMS) {
        const where = T + ' «Камеры» [' + c[0] + ']';
        const w = await makeWorld({ name: where, lang, values: Object.assign({}, base, c[1]), cams: () => {} });
        try {
            if (c[2]) wocHold(w, MW(Object.assign({ hud_map_when: 'route', hud_card: 'no_map' }, c[2])));
            await clock.tick(1100);
            if (c[2]) wocHold(w, MW(Object.assign({ hud_map_when: 'route', hud_card: 'no_map' }, c[2])));     // fresh again (waze.js reads it every second)
            const m = await frameOf(w, where, 'main', 'smart cams ' + c[0]);
            const card = camsCard(m, w);
            if (c[5] && (!card || !c[5][0].test(card.text) || String(card.color).toLowerCase() !== CAMS_TONE[c[5][1]])) bad3.push(where + ': the card ' + J(card));
            if (c[2]) wocHold(w, MW(Object.assign({ hud_map_when: 'route', hud_card: 'no_map' }, c[2])));
            const s = await frameOf(w, where, 'cams', 'smart cams ' + c[0]);
            const r = w.cams.show.route(true);
            if (!inColour(s, c[3], c[4]).length) bad3.push(where + ': no ' + c[3] + ' in ' + c[4] + ' (route ' + J(r) + '; ' + clip(s.all.filter((x) => /HUD/.test(x)).join(' / '), 200) + ')');
            if (c[5] && c[5][2] && !inColour(s, c[5][2], SMART_GREY).length) bad3.push(where + ': the state not ' + c[5][2] + ' in grey');
            // the left column's state and «На HUD: …» (not the show's own «Показывать на» note, 0.33's)
            const amberHud = s.texts.filter((t) => !t.frame && /^(На HUD:|On the HUD:|Вкл|On[,:])/.test(t.s) && String(t.color).toLowerCase() === SMART_AMBER).map((t) => t.s);
            if (c[0].indexOf('smart') === 0 && amberHud.length) bad3.push(where + ': amber about the HUD in the seconds before the map: ' + J(amberHud));
        } catch (e) { bad3.push(where + ': ' + e.message.split('\n')[0]); }
        dispose(w);
    }
    ok(!bad3.length, T + ': «Камеры» with the smart HUD (cams_show.js\'s own route): own on Auto «в раскладке Авто»; route_soon grey, card and view without amber; no room and a lost map amber', bad3.join('; '));
    // 4. the words: «Авто» one value; no «огни» anywhere here; the gallery's Auto has a picture at both sizes
    if (R) {
        ok(PAGE_TEXT && PAGE_TEXT.RU && PAGE_TEXT.RU.Auto === 'Авто' && PAGE_TEXT.themeName('hud', 'auto') === 'Авто', T + ': RU «Auto» is «Авто», themeName(\'hud\', \'auto\') says it', J(PAGE_TEXT && PAGE_TEXT.RU && PAGE_TEXT.RU.Auto));
        const fire = seen.filter((x) => /огни/i.test(x));
        ok(!fire.length, T + ': nowhere «огни» (the page says «лампы»)', J(fire.slice(0, 3)));
        let pv = [];
        try { const P = require(path.join(SHARED, 'previews.js')); pv = [P.get('auto', 'small', 'hud'), P.get('auto', 'big', 'hud'), P.get('auto@480x240', 'small', 'hud'), P.get('auto@480x240', 'big', 'hud')]; } catch (e) { pv = [String(e)]; }
        ok(pv.length === 4 && pv.every((p) => p && p.w > 0 && p.h > 0), T + ': the gallery\'s Auto card has a picture (hud/previews/auto.json, auto@480x240.json)', J(pv));
    }
}

/* ---------------- 0.34: «Что нового» (shared/page_news.js) ---------------- */
function newsMod() { try { return require(path.join(SHARED, 'page_news.js')); } catch (e) { return null; } }
const NEWS_PRIOR = { 'panel/checks.json': { onMigrated: '2026-12-01T00:00:00.000Z', f40Asked: '2026-12-13T00:00:00.000Z', f40EngineAsked: '2026-12-13T00:00:00.000Z' } };
function newsFile(w) { try { return JSON.parse(fs.readFileSync(path.join(w.dir, 'panel', 'news.json'), 'utf8')); } catch (e) { return 'unreadable: ' + e.code; } }
async function newsChecks() {
    const NW = newsMod(), T = 'N «Что нового»';
    if (!NW) { skip(T, 'no shared/page_news.js'); return; }
    const J = JSON.stringify, latest = NW.NEWS[0].v;
    // each check on its own: a throw inside one fails that one by its name, and the next ones still run
    const sub = async (name, fn) => { try { await fn(T + ': ' + name); } catch (e) { fail(T + ': ' + name, String(e && e.message || e).split('\n')[0]); } };
    const visit = async (w, ms) => { w.visFns.forEach((fn) => fn('MAIN', false)); await clock.tick(ms); w.visFns.forEach((fn) => fn('MAIN', true)); return frame(w); };
    const armed = (o) => makeWorld(Object.assign({ name: T, lang: 'ru', newsArmed: true, hud: '480x240', values: { tankLitres: 50, engineNm: 450, engineKw: 225, c_badge: 'M135i' } }, o, { files: Object.assign({}, NEWS_PRIOR, (o && o.files) || {}) }));
    const lineOf = (s) => /Обновлено до|Updated to/.test(statusOf(s));
    // the notes in one language: [{ v, head, items, todo }] (texts worked out now, as the view draws them)
    const notesIn = (lang) => {
        i18n.forceLanguage(lang);
        try { return NW.NEWS.map((n) => ({ v: n.v, head: n.head(), items: n.items(), todo: n.todo() })); } finally { i18n.forceLanguage('en'); }
    };
    // N9a the notes: newest first, the newest is app.json's version, KEEP 4 (0.35, 0.34, 0.33, 0.32), each 1-5 lines and at most 2 to do
    await sub('the notes newest first, the newest of app.json\'s version, KEEP 4 (0.35, 0.34, 0.33, 0.32; no 0.31), 1-5 lines and 0-2 to do each, in en and ru', (name) => {
        const bad = [];
        NW.NEWS.forEach((n, i) => { if (i && NW.cmp(NW.NEWS[i - 1].v, n.v) <= 0) bad.push('order ' + NW.NEWS[i - 1].v + ' ' + n.v); });
        const mm = (v) => String(v).split('.').slice(0, 2).join('.');
        if (mm(latest) !== mm(APP_JSON.version)) bad.push('newest ' + latest + ' for app.json ' + APP_JSON.version);
        if (NW.KEEP !== 4 || NW.NEWS.length > NW.KEEP) bad.push(NW.NEWS.length + ' versions, KEEP ' + NW.KEEP + ' (4: this one and the 3 before it)');
        if (J(NW.NEWS.map((n) => n.v)) !== J(['0.35', '0.34', '0.33', '0.32'])) bad.push('the versions ' + NW.NEWS.map((n) => n.v).join(' ') + ' (0.35 0.34 0.33 0.32)');
        ['ru', 'en'].forEach((lang) => {
            notesIn(lang).forEach((n) => {
                if (!(n.items.length >= 1 && n.items.length <= 5)) bad.push(lang + ' ' + n.v + ' ' + n.items.length + ' lines');
                if (n.todo.length > 2) bad.push(lang + ' ' + n.v + ' ' + n.todo.length + ' to do');
                if (!n.head || n.items.some((it) => !it[0] || !it[1]) || n.todo.some((x) => !x)) bad.push(lang + ' ' + n.v + ' an empty text');
            });
        });
        ok(!bad.length, name + ' (' + latest + ')', bad.join(', '));
    });
    // every menu name in the notes is the page's own: menu(...) keys are RU keys some page file draws with L('key')
    await sub('every menu name in the notes is a name the page draws', (name) => {
        const src = fs.readFileSync(path.join(SHARED, 'page_news.js'), 'utf8'), keys = [];
        (src.match(/\bmenu\(([^)]*)\)/g) || []).forEach((m) => { (m.match(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g) || []).forEach((q) => keys.push(q.slice(1, -1).replace(/\\'/g, "'"))); });
        const lits = new Set();
        fs.readdirSync(SHARED).filter((f) => /^page.*\.js$/.test(f)).forEach((f) => {
            const t = fs.readFileSync(path.join(SHARED, f), 'utf8'), re = /\bL\(\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")/g;
            let m; while ((m = re.exec(t))) lits.add((m[1] !== undefined ? m[1] : m[2]).replace(/\\(['"\\])/g, '$1'));
        });
        const RU = (PAGE_TEXT && PAGE_TEXT.RU) || {};
        const lost = Array.from(new Set(keys)).filter((k) => !Object.prototype.hasOwnProperty.call(RU, k) || !lits.has(k));
        ok(keys.length >= 10 && !lost.length, name + ' (' + new Set(keys).size + ' keys)', lost.join(', '));
    });
    // N9c the words of the review (18.12): 0.34's line 3 names the layout «Авто»; no «огни» anywhere; no «макет» in 0.33's
    await sub('the Russian notes: 0.34\'s line 3 begins «Новая раскладка HUD «Авто»:», no «огни» in any line, no «макет» in 0.33\'s', (name) => {
        const ru = notesIn('ru'), bad = [];
        const n34 = ru.find((n) => n.v === '0.34'), n33 = ru.find((n) => n.v === '0.33');
        if (!n34 || !n34.items[2] || n34.items[2][0].indexOf('Новая раскладка HUD «Авто»:') !== 0) bad.push('0.34 line 3: ' + (n34 && n34.items[2] ? n34.items[2][0] : 'none'));
        const all = (n) => [n.head].concat(...n.items, n.todo);
        ru.forEach((n) => all(n).forEach((t) => { if (/огни/i.test(t)) bad.push(n.v + ' «огни»: ' + t); }));
        if (!n33) bad.push('no 0.33');
        else all(n33).forEach((t) => { if (/макет/i.test(t)) bad.push('0.33 «макет»: ' + t); });
        ok(!bad.length, name, bad.join(' | '));
    });
    // N9d the cameras' notes (0.33): the red's default is app.json's, the woc version the plate's, the countries as the page has them
    await sub('the cameras\' notes (0.33): «Порог красного (по умолчанию N км/ч):» with camsTol\'s default, Maps on cluster 0.18, Bosnia and North Macedonia off, the border, «Общее» (0.34 «Сигналы»)', (name) => {
        const bad = [], tol = (APP_JSON.settings.find((x) => x.key === 'camsTol') || {}).default;
        if (NW.RED_KMH !== tol) bad.push('RED_KMH ' + NW.RED_KMH + ', camsTol ' + tol);
        if (NW.WOC_CAMS !== '0.18') bad.push('WOC_CAMS ' + NW.WOC_CAMS);
        i18n.forceLanguage('ru');
        let mCountries = '', mWarn = '', mGeneral = '', mSignals = '';
        try {
            const q = (k) => '«' + PAGE_TEXT.L(k) + '»';
            mCountries = q('Cameras') + ' › ' + q('Countries'); mWarn = q('Cameras') + ' › ' + q('Warn of speed cameras'); mGeneral = '› ' + q('General'); mSignals = '› ' + q('Signals');
        } finally { i18n.forceLanguage('en'); }
        const ru = notesIn('ru'), n = ru.find((x) => x.v === '0.33'), n34 = ru.find((x) => x.v === '0.34');
        if (!n || n.items.length !== 5 || n.todo.length !== 2) bad.push('0.33: ' + (n ? n.items.length + ' lines, ' + n.todo.length + ' to do' : 'none'));
        else {
            const it = n.items;
            if (it[1][1].indexOf('Порог красного (по умолчанию ' + tol + ' км/ч):') !== 0) bad.push('line 2 where: ' + it[1][1]);
            if (!/нужны «Карты на приборах» 0\.18$/.test(it[2][1])) bad.push('line 3 where: ' + it[2][1]);
            if (/вся Европа/.test(it[3][0])) bad.push('line 4: ' + it[3][0]);
            if (it[3][1].indexOf('Босния и Северная Македония выключены') < 0 || it[3][1].slice(-mCountries.length) !== mCountries) bad.push('line 4 where: ' + it[3][1]);
            if (!['Германия', 'Швейцария', 'Лихтенштейн', 'Турция'].every((c) => it[4][0].indexOf(c) >= 0) || !/Лихтенштейн — считаем так же/.test(it[4][0])) bad.push('line 5: ' + it[4][0]);
            if (it[4][1].indexOf('Едете туда — выключите до границы:') !== 0 || it[4][1].slice(-mWarn.length) !== mWarn) bad.push('line 5 where: ' + it[4][1]);
            if (n.todo[1].slice(-mGeneral.length) !== mGeneral) bad.push('to do 2: ' + n.todo[1]);
        }
        if (!n34 || !n34.todo[1] || n34.todo[1].slice(-mSignals.length) !== mSignals) bad.push('0.34 to do 2: ' + (n34 && n34.todo[1]));
        ok(!bad.length, name, bad.join(' | '));
    });
    // N10 never on the cluster or the HUD: only page.js loads page_news.js; the engines' files name none of it
    await sub('only page.js loads page_news.js; the cluster and HUD engines (and the cameras\' display) name none of it', (name) => {
        const who = fs.readdirSync(SHARED).filter((f) => f.endsWith('.js') && f !== 'page_news.js' && /require\(['"]\.\/page_news['"]\)/.test(fs.readFileSync(path.join(SHARED, f), 'utf8')));
        const eng = ['hud.js', 'hud_text.js', 'hud_nav.js', 'hud_data.js', 'shaders.js', 'cams_show.js', 'cam_draw.js', 'hud_extras.js']
            .filter((f) => fs.existsSync(path.join(SHARED, f)) && /page_news|What's new|Что нового/.test(fs.readFileSync(path.join(SHARED, f), 'utf8')));
        ok(J(who) === '["page.js"]' && !eng.length, name, J(who) + ' ' + J(eng));
    });
    // N3 a new data folder (no earlier page): no line, the notes counted as read
    await sub('a new install (no checks.json before): no line, news.json read', async (name) => {
        const w = await makeWorld({ name: T + ' fresh', lang: 'ru', hud: '480x240', values: { tankLitres: 50, engineNm: 450, engineKw: 225, c_badge: 'M135i' } });
        const s = await frame(w), f = newsFile(w);
        ok(!lineOf(s) && J(f) === J({ v: 1, seen: latest, shown: 0, done: true }), name, statusOf(s) + ' | ' + J(f));
    });
    // N2 an update: the line (its grey tail the newest notes' head), first place, 12 places; a press opens the view and
    // ends it, also at the next start. The heads are worked out before the worlds: notesIn() leaves the language en
    const heads = { ru: notesIn('ru')[0].head, en: notesIn('en')[0].head };
    for (const lang of ['ru', 'en']) {
        const want = lang === 'ru' ? 'Обновлено до ' + latest + ' · Что нового' : 'Updated to ' + latest + ' · What\'s new', wantTail = '· ' + heads[lang];
        await sub(lang + ': after an update «' + want + '» is the main screen\'s line, its first place (12 places); it opens the view, news.json done; gone then and at the next start', async (name) => {
            const w = await armed({ name: T + ' armed ' + lang, lang });
            let s = await frame(w);
            const m = classifyMain(s, w);
            const onLine = s.texts.filter((t) => !t.frame && t.y > 50 && t.y <= 100);
            const line = onLine.filter((t) => t.size === 28).map((t) => t.s).join(''), tail = onLine.filter((t) => t.size !== 28).map((t) => t.s).join('');
            checkFrame(s, { view: 'main', state: 'news line', fits508: true });
            mainChecks(w, s, 'news line');
            const first = line === want && tail === wantTail && m.task === 0 && s.keys[0] === 'news' && s.targets.length === 12;
            s = await pressKey(w, s, 'news');
            const view = s.has(lang === 'ru' ? /^ЧТО ДЕЛАТЬ$/ : /^WHAT TO DO$/), done = newsFile(w).done === true;
            s = await goMain(w);
            const again = await makeWorld({ name: T + ' again ' + lang, lang, dir: w.dir });
            const s2 = await frame(again);
            ok(first && view && done && !lineOf(s) && !lineOf(s2), name, line + ' ' + tail + (tail === wantTail ? '' : ' (want ' + wantTail + ')') + ' | ' + s.keys.slice(0, 2).join(' ') + ' | view ' + view + ' done ' + done + ' | ' + statusOf(s) + ' | ' + statusOf(s2));
        });
    }
    // N16 the cameras' card and the line together: the controller's order, 12 places, the line's key first
    await sub('with «Камеры» and the line: the controller goes task c.toggle c.prev c.pic c.next h.toggle h.prev h.pic h.next map cams more, the first key news, 12 places', async (name) => {
        const w = await armed({ name: T + ' order' });
        const s = await frame(w), m = classifyMain(s, w);
        const want = 'task c.toggle c.prev c.pic c.next h.toggle h.prev h.pic h.next map cams more';
        ok(!!(w.page.camsPage && w.page.newsPage) && lineOf(s) && m.order.join(' ') === want && s.keys[0] === 'news' && s.targets.length === 12, name,
            (w.page.camsPage ? 'cams' : 'no cams') + ' ' + (w.page.newsPage ? 'news' : 'no news') + ' | ' + m.order.join(' ') + ' | ' + s.keys[0] + ' | ' + s.targets.length);
    });
    // N4 the line counts visits (once a visit, 10 min apart), 5 at most; then it goes by itself
    await sub('a visit counts once, a return within 10 min not again; shown on the 5th visit, gone on the 6th', async (name) => {
        const w = await armed({ name: T + ' visits' });
        let s = await frame(w);
        const shown = () => newsFile(w).shown;
        const a = [shown()];
        s = await frame(w); a.push(shown());
        s = await visit(w, 60000); a.push(shown(), lineOf(s));
        for (let i = 0; i < 4; i++) { s = await visit(w, NW.GAP_MS); a.push(shown()); }
        const fifth = lineOf(s);
        s = await visit(w, NW.GAP_MS);
        ok(NW.MAX_SHOWN === 5 && NW.GAP_MS === 600000 && J(a) === J([1, 1, 1, true, 2, 3, 4, 5]) && fifth && !lineOf(s) && newsFile(w).done === false, name, J(a) + ' ' + fifth + ' | ' + statusOf(s));
    });
    // N5 from More: «Что нового» last, a dot while armed; opening it ends the line
    await sub('More › «Что нового» (its last place, a dot while the line is on) opens the view, back to More; the main screen\'s line is gone', async (name) => {
        // the dot is read off the pill as drawn: armed, a blue circle r 6 inside it (an arc in the frame's recording, as
        // the kit's Recorder writes circle(): op ARC, r0 0, r1 6, 0 to 360, C.blueHi) and the pill 22 px wider on its left
        // (the dot's room), its right edge and its words where they are without the dot; once read, and on a new
        // install, neither the dot nor its room
        const blue = rec.pack('#5aa2ff');
        const dotIn = (f, g) => {
            const u = f.words, fl = new Float32Array(u.buffer, u.byteOffset, u.length);
            for (let j = 0; j + 8 <= u.length; j++) {
                if (u[j] === rec.OP.ARC && fl[j + 3] === 0 && fl[j + 4] === 6 && fl[j + 5] === 0 && fl[j + 6] === 360 && u[j + 7] === blue &&
                    fl[j + 1] > g.x && fl[j + 1] < g.x + g.w && fl[j + 2] > g.y && fl[j + 2] < g.y + g.h) return true;
            }
            return false;
        };
        const pill = (f) => {
            const k = f.keys.indexOf('news'), t = k < 0 ? null : f.inTarget[k].find((x) => /^Что нового$/.test(x.s));
            return k < 0 ? null : { x: f.targets[k].x, w: f.targets[k].w, tx: t ? t.x : NaN, dot: dotIn(f, f.targets[k]) };
        };
        const at = (p) => (p ? p.x + '+' + p.w + ' words at ' + p.tx + (p.dot ? ' dot' : ' no dot') : 'none');
        const w = await armed({ name: T + ' more' });
        let s = await open(w, 'more');
        const i = s.keys.indexOf('news'), last = i === s.keys.length - 1, pA = pill(s);
        s = await pressKey(w, s, 'news');
        const opened = s.has(/^ЧТО ДЕЛАТЬ$/);
        s = (await back(w)).s;
        const pD = pill(s), s2 = await goMain(w), done = newsFile(w).done === true;
        const fresh = await makeWorld({ name: T + ' more fresh', lang: 'ru', hud: '480x240', values: { tankLitres: 50, engineNm: 450, engineKw: 225, c_badge: 'M135i' } });
        const pF = pill(await open(fresh, 'more'));
        const dot = !!(pA && pD && pF) && pA.dot && !pD.dot && !pF.dot &&
            pA.w === pD.w + 22 && pA.x + pA.w === pD.x + pD.w && pA.tx === pD.tx && pF.x === pD.x && pF.w === pD.w;
        ok(last && dot && opened && s.keys.indexOf('news') >= 0 && !lineOf(s2) && done, name,
            i + ' dot ' + dot + ' (pill armed ' + at(pA) + ', read ' + at(pD) + ', new install ' + at(pF) + ') ' + opened + ' | ' + statusOf(s2));
    });
    // N6 news.json as it may be found
    await sub('news.json older, this one, done, newer (left as it is), torn, a list, null, another shape: the line as it should be, one warning for a bad file', async (name) => {
        const rows = [
            ['an older version read', { v: 1, seen: '0.32', shown: 3, done: true }, true],
            ['this one, 2 visits', { v: 1, seen: latest, shown: 2, done: false }, true],
            ['this one, 5 visits', { v: 1, seen: latest, shown: 5, done: false }, false],
            ['this one, opened', { v: 1, seen: latest, shown: 0, done: true }, false],
            ['a newer one (going back)', { v: 1, seen: '9.99', shown: 0, done: true }, false],
            ['torn', '{"v":1,"seen":', true], ['a list', '[]', true], ['null', 'null', true], ['v 2', { v: 2, seen: latest, shown: 0, done: true }, true],
            ['seen a number', { v: 1, seen: 34, shown: 0, done: true }, true],
        ];
        const bad = [];
        for (const r of rows) {
            const np = problems.length;
            const w = await armed({ name: T + ' file ' + r[0], files: { 'panel/news.json': r[1] } });
            const s = await frame(w), line = lineOf(s), f = newsFile(w);
            if (line !== r[2]) bad.push(r[0] + ': line ' + line);
            if (r[2] && (f.seen !== latest || typeof f.shown !== 'number')) bad.push(r[0] + ': ' + J(f));
            if (!r[2] && fs.readFileSync(path.join(w.dir, 'panel', 'news.json'), 'utf8') !== (typeof r[1] === 'string' ? r[1] : J(r[1]))) bad.push(r[0] + ': the file rewritten');
            if (problems.length > np) bad.push(r[0] + ': ' + problems.slice(np).join(' / '));
            const warns = w.logLines.filter((x) => /^W .*news\.json unreadable/.test(x)).length;
            if (warns !== (['torn', 'a list', 'null', 'v 2', 'seen a number'].indexOf(r[0]) >= 0 ? 1 : 0)) bad.push(r[0] + ': ' + warns + ' warnings');
        }
        ok(!bad.length, name, bad.join('; '));
    });
    // N6b a folder where the file goes: the page goes on, the line until opened (in memory), at most a warning a kind
    await sub('news.json a folder: the line, opened, gone; no throw, at most a warning a kind', async (name) => {
        const w = await armed({ name: T + ' folder' });
        try { fs.unlinkSync(path.join(w.dir, 'panel', 'news.json')); } catch (e) { /* none */ }
        fs.mkdirSync(path.join(w.dir, 'panel', 'news.json'));
        const np = problems.length;
        const w2 = await armed({ name: T + ' folder 2', dir: w.dir });
        let s = await frame(w2);
        const l1 = lineOf(s);
        s = await pressKey(w2, s, 'news');
        s = await goMain(w2);
        const ws = w2.logLines.filter((x) => /^W .*news\.json/.test(x));
        ok(l1 && !lineOf(s) && problems.length === np && ws.length >= 1 && ws.length <= 2, name, l1 + ' ' + statusOf(s) + ' | ' + ws.join(' / '));
    });
    // N7 the write: news.json.tmp, write, fsync, close, rename; a failing one leaves the old file, one warning per new error
    {
        const dir = fs.mkdtempSync(path.join(TMP, 'news'));
        fs.mkdirSync(path.join(dir, 'panel'));
        fs.writeFileSync(path.join(dir, 'panel', 'checks.json'), '{}');
        fs.writeFileSync(path.join(dir, 'panel', 'news.json.tmp'), 'half');
        const calls = [], warns = [];
        let failRename = false, st = null;
        const spy = new Proxy(fs, { get(t, k) {
            if (['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'unlinkSync'].indexOf(k) < 0) return t[k];
            return function () { calls.push(k + (typeof arguments[0] === 'string' ? ' ' + path.basename(arguments[0]) : '')); if (k === 'renameSync' && failRename) throw new Error('EROFS: read-only'); return t[k].apply(t, arguments); };
        } });
        const log = { info() {}, warn: (x) => warns.push(x), error: (x) => warns.push(x) };
        await sub('a left-over news.json.tmp removed; the write: tmp, write, fsync, close, rename', (name) => {
            st = NW.load({ dataDir: dir, log }, { fs: spy });
            const order = calls.join(', ');
            ok(order === 'unlinkSync news.json.tmp, openSync news.json.tmp, writeSync, fsyncSync, closeSync, renameSync news.json.tmp' && st.done === false && !fs.existsSync(path.join(dir, 'panel', 'news.json.tmp')), name, order);
        });
        await sub('a write that fails leaves the old file and no .tmp, one warning for the same error', (name) => {
            calls.length = 0; failRename = true;
            const p = { news: st, open() {} };
            NW.opened(p); st.done = false; NW.opened(p);
            const kept = JSON.parse(fs.readFileSync(path.join(dir, 'panel', 'news.json'), 'utf8'));
            ok(kept.done === false && warns.filter((x) => /not saved/.test(x)).length === 1 && !fs.existsSync(path.join(dir, 'panel', 'news.json.tmp')), name, J(kept) + ' | ' + warns.join(' / '));
        });
        await sub('a start with nothing new writes nothing', (name) => {
            calls.length = 0; failRename = false;
            NW.load({ dataDir: dir, log }, { fs: spy });
            ok(calls.join(', ') === 'unlinkSync news.json.tmp', name, calls.join(', '));
        });
        await sub('versions compared as numbers', (name) => ok(NW.cmp('0.10', '0.9') > 0 && NW.cmp('0.34.1', '0.34') > 0 && NW.cmp('0.34', '0.34.0') === 0 && NW.cmp('1.0', '0.99') > 0, name));
    }
    // N8 every version's notes fit the view: en and ru, both HUD sizes, nothing cut, nothing under the bottom
    await sub('every version\'s notes drawn whole in the view (en, ru; 800x480, 480x240): 4 chips newest first, nothing cut or under the bottom', async (name) => {
        const bad = [];
        for (const lang of ['ru', 'en']) for (const hud of ['800x480', '480x240']) {
            const w = await makeWorld({ name: T + ' view ' + lang + ' ' + hud, lang, hud });
            let s = await open(w, 'news');
            const chips = s.keys.filter((k) => /^news:v:/.test(k)).map((k) => k.slice(7));
            if (J(chips) !== J(NW.NEWS.slice(0, 4).map((n) => n.v)) || s.keys.length !== 1 + chips.length) bad.push(lang + ' ' + hud + ' chips ' + J(chips) + ' / ' + s.keys.join(' '));
            for (const v of chips) {
                s = await pressKey(w, s, 'news:v:' + v);
                checkFrame(s, { view: 'news', state: 'v' + v });
                const low = s.texts.filter((t) => !t.frame && t.y + t.size * 0.22 > s.bottom - 4).map((t) => t.s);
                if (low.length) bad.push(lang + ' ' + hud + ' ' + v + ' under the bottom: ' + low.join(' / '));
                if (s.cuts) bad.push(lang + ' ' + hud + ' ' + v + ' cut: ' + s.cutList.join(' / '));
                const n = NW.NEWS.find((x) => x.v === v), items = s.texts.filter((t) => t.size === 24 && t.font === 'bold' && t.x === 320).length;
                i18n.forceLanguage(lang);
                if (items !== n.items().length) bad.push(lang + ' ' + v + ' ' + items + ' lines drawn of ' + n.items().length);
            }
        }
        ok(!bad.length, name, bad.join('; '));
    });
    // N11-N14 where the line gives way: the software path, a demo playing, a fault; and it comes before the tasks
    await sub('no line on the software path (nothing to press), no visit counted', async (name) => {
        const w = await armed({ name: T + ' soft', path: 'soft' });
        const s = await frame(w);
        ok(!lineOf(s) && newsFile(w).shown === 0, name, statusOf(s) + ' | ' + J(newsFile(w)));
    });
    await sub('a demo playing keeps its line (its stop); the line after it', async (name) => {
        const w = await armed({ name: T + ' demo' });
        w.engines.forEach((e) => { if (e.hud) { e.hud.demoPlaying = () => true; e.hud.demoLeft = () => 42000; } });
        const s = await frame(w);
        w.engines.forEach((e) => { if (e.hud) e.hud.demoPlaying = () => false; });
        const s2 = await frame(w);
        ok(/Идёт демо/.test(statusOf(s)) && lineOf(s2), name, statusOf(s) + ' | ' + statusOf(s2));
    });
    // N12b the cameras' show («Показать на приборке», 0.33.0) in P: the header says DEMO, so no line over it; the line after it
    await sub('the cameras\' show playing (in P): no line, the phrase not «Обновлено»; the show over: the line first', async (name) => {
        const w = await armed({ name: T + ' cams show' });
        await clock.tick(1100);
        const c = eng(w, 'cluster'), why = c.camsDemoBlocked(), started = c.playCamsDemo();
        const s = await frame(w), playing = c.camsDemoPlaying();
        await clock.tick(28000);
        const s2 = await frame(w);
        ok(why === null && started && playing && !lineOf(s) && !/Обновлено/.test(statusOf(s)) && !c.camsDemoPlaying() && lineOf(s2) && s2.keys[0] === 'news', name,
            String(why) + ' ' + started + ' ' + playing + ' | ' + statusOf(s) + ' | ' + c.camsDemoPlaying() + ' ' + statusOf(s2));
    });
    await sub('a fault before the line', async (name) => {
        const w = await armed({ name: T + ' fault', noHud: true });
        const s = await frame(w);
        ok(/HUD не запустился/.test(statusOf(s)), name, statusOf(s));
    });
    await sub('the line before a task; the task after it', async (name) => {
        const w = await armed({ name: T + ' task', files: { 'hud/hud_size.json': { seen: ['800x480', '480x240'], last: '480x240', reset: '2026-12-13T10:00:00.000Z' } } });
        let s = await frame(w);
        const first = statusOf(s), was = lineOf(s) && s.keys[0] === 'news';
        if (was) { s = await pressKey(w, s, 'news'); s = await goMain(w); }
        ok(was && /Проверьте, где HUD на стекле/.test(statusOf(s)), name, first + ' | ' + statusOf(s));
    });
    // N15 page_news.js that does not load: no line, More and the main screen as in 0.33, the page goes on, one error
    await sub('page_news.js that does not load: no line, More with its 13 places, the main screen 11, one error logged', async (name) => {
        const file = path.join(SHARED, 'page_news.js'), pageFile = path.join(SHARED, 'page.js');
        const load0 = Module._load;
        Module._load = function (req, parent) {
            if (/page_news$/.test(req) && parent && parent.filename && path.dirname(parent.filename) === SHARED) throw new SyntaxError('Unexpected token (a broken page_news.js)');
            return load0.apply(this, arguments);
        };
        const cached = require.cache[file], cachedPage = require.cache[pageFile];
        delete require.cache[file]; delete require.cache[pageFile];
        try {
            const np = problems.length;
            const w = await armed({ name: T + ' broken' });
            if (!w.page) { fail(name, 'the page did not start: ' + problems.slice(np).join(' / ').slice(0, 200)); return; }
            const s = await frame(w), main = s.targets.length, more = await open(w, 'more');
            const logged = problems.splice(np).filter((x) => /page_news\.js did not load/.test(x));
            ok(!lineOf(s) && main === 11 && more.targets.length === 13 && more.keys.indexOf('news') < 0 && logged.length === 1, name, statusOf(s) + ' | main ' + main + ' | more ' + more.targets.length + ' | ' + logged.length);
        } finally {
            Module._load = load0;
            if (cached) require.cache[file] = cached;
            if (cachedPage) require.cache[pageFile] = cachedPage;
        }
    });
}

async function main() {
    const t0 = REAL.hrtime();
    const files = ['page.js', 'page_text.js', 'page_views.js', 'page_checks.js', 'page_status.js', 'pick_sheet.js', 'hud_probe.js', 'page_recorder.js'];
    info('shared/', files.map((f) => f + (fs.existsSync(path.join(SHARED, f)) ? '' : ' (missing)')).join(', '));
    if (!ENGINES || !SHARED_KEYS) { fail('apps/cat_clusters/main.js', 'ENGINES / SHARED not readable'); return finish(t0); }
    const PT = PAGE_TEXT = optional('page_text.js');
    appJson();
    try { await settingsGone(); } catch (e) { fail('0.30.0 settings', e.stack.split('\n').slice(0, 3).join(' | ')); }
    node8Apis();
    kitCatalog();
    atlasBoxes(PT);
    dictionary(PT);
    // the Russian run first: it finds the targets by the spec's words and keeps their keys for the English one
    for (const run of [['ru', '800x480'], ['ru', '480x240'], ['en', '800x480'], ['en', '480x240']]) {
        try { await traverse(run[0], run[1]); } catch (e) { fail('views ' + run.join(' '), e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
    for (const lang of ['ru', 'en']) {
        try { await viewStates(lang); } catch (e) { fail('view states ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
        try { await arrowsAndSwitches(lang); } catch (e) { fail('check 7 ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
        try { await states(lang); } catch (e) { fail('states ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
        try { await softwarePath(lang); } catch (e) { fail('check 9 ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
    try { await migration(); } catch (e) { fail('check 11', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await calibrationKeys(); } catch (e) { fail('calibration', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await languageSwitch(); } catch (e) { fail('the page language', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await probePanel(); } catch (e) { fail('probe panel', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await probeScenes(); } catch (e) { fail('probe run to the end', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await probeHeld(); } catch (e) { fail('probe step not shown', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { probePicture(); } catch (e) { fail('probe picture', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await mirrorButton(); } catch (e) { fail('mirror test', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await noRemind(); } catch (e) { fail('Не напоминать', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await demoButtons(); } catch (e) { fail('Демо', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await recorderPage(); } catch (e) { fail('Самописец', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await recorderDocs(); } catch (e) { fail('Самописец docs', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await wazeHud(); } catch (e) { fail('map: the phone\'s stream lost', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await mapNightRow(); } catch (e) { fail('map at night', e.stack.split('\n').slice(0, 3).join(' | ')); }
    for (const lang of ['ru', 'en']) {
        try { await mapViews(lang); } catch (e) { fail('0.32 «Карта» ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
    try { await sigDetails(); } catch (e) { fail('0.31.0 developer details', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await btViews(); } catch (e) { fail('0.35 Bluetooth', e.stack.split('\n').slice(0, 3).join(' | ')); }
    for (const lang of ['ru', 'en']) {
        try { await camsViews(lang); } catch (e) { fail('0.33.0 «Камеры» ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
    try { await gBallViews(); } catch (e) { fail('0.34.0 G-ball', e.stack.split('\n').slice(0, 3).join(' | ')); }
    for (const lang of ['ru', 'en']) {
        try { await smartHudViews(lang); } catch (e) { fail('0.34.0 «Карта на HUD» and Auto ' + lang, e.stack.split('\n').slice(0, 3).join(' | ')); }
    }
    try { await settingsRestored(); } catch (e) { fail('I2 settings restored', e.stack.split('\n').slice(0, 3).join(' | ')); }
    try { await newsChecks(); } catch (e) { fail('0.34 «Что нового»', e.stack.split('\n').slice(0, 3).join(' | ')); }
    return finish(t0);
}

let PAGE_TEXT = null;
function finish(t0) {
    if (CURRENT) dispose(CURRENT);
    if (PAGE_TEXT && typeof PAGE_TEXT.missing === 'function') {
        const all = PAGE_TEXT.missing() || [], miss = all.filter((k) => THEME_NAMES.indexOf(k) < 0);
        if (all.length > miss.length) info('page_text.missing() lists theme names L() was asked for (they stay Latin, so harmless)', all.filter((k) => THEME_NAMES.indexOf(k) >= 0).join(', '));
        ok(!miss.length, 'check 10: RU had every key L() was asked for while the Russian page drew (page_text.missing())', miss.slice(0, 30).map((k) => '"' + clip(k) + '"').join(', '));
    }
    const n = seenViews.size;
    report('views', 'every view opens (by the spec\'s Russian words; the English run by the same keys)', n + ' views and states');
    report('size', 'check 1: no text under 20 px (18 on the developer details and the mirror lines)', counts.texts + ' texts');
    report('glyph', 'check 2: every character is in its atlas (no "?")');
    report('latin', 'check 3: Russian page: no Latin but the allowed names');
    report('cut', 'check 4: nothing cut or past its button');
    report('target', 'check 5: targets inside the view, high enough, unique, at most 30', counts.targets + ' targets');
    report('main', 'check 5: the main screen 11 targets (12 with a task or «Что нового»; 10 / 11 without page_cams.js) in the spec\'s order, "More" 14, galleries 14 / 14, the recorder 5');
    report('back', 'check 6: "‹ Назад" first on every view, onBack() back to its parent');
    report('cyrillic', 'check 8: English page: no Cyrillic');
    report('chips', 'header: no tabs, only the DEMO chips');
    report('literal', 'L5: every page text drawn literal (page_text.L(), not the kit\'s t())');
    report('words', 'the spec\'s Russian words where it puts them');
    report('cams', '0.33.0 «Камеры»: the card\'s every row, the view\'s position, update, base, HUD and show states, «Проверить снова», «Обновить базу сейчас», «Камеры: страны» on every set (both HUDs)');
    issuesOf('target52').slice(0, VERBOSE ? 100 : 8).forEach((x) => info('52-55 px target (chips and Back only)', x.msg + ' [' + x.where.join('; ') + ']'));
    issuesOf('cutinfo').slice(0, 8).forEach((x) => info('"…" in a list (the kit\'s sheet)', x.msg));
    ok(!problems.length, 'no errors logged by the page or the engines, no exceptions', problems.slice(0, 12).join('\n    ') + (problems.length > 12 ? '\n    and ' + (problems.length - 12) + ' more' : ''));
    if (PNG_DIR) {
        try { fs.mkdirSync(PNG_DIR); } catch (e) { /* there */ }
        const { Canvas } = require(path.join(KIT, 'canvas.js'));
        const names = new Set();
        PNGS.forEach((p) => {
            if (names.has(p.name)) return;
            names.add(p.name);
            try {
                const cv = new Canvas(p.s.width, p.s.bottom + 8);
                rec.play(p.s.words, cv);
                fs.writeFileSync(path.join(PNG_DIR, p.name + '.png'), cv.png());
            } catch (e) { info('png ' + p.name, e.message); }
        });
        info('pictures', names.size + ' in ' + PNG_DIR);
    }
    const dt = REAL.hrtime(t0);
    console.log('\n' + passed + ' ok, ' + failed + ' failed, ' + skipped + ' skipped (' + (dt[0] + dt[1] / 1e9).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
// (for a test of this checker itself: node -e "require('./tools/page_check.js')._")
else module.exports = { _: { makeWorld, frame, press, pressAt, pressKey, open, find, back, clock, toClient, setDrive, waitOp, stepEv, shown, endBack, flush } };
