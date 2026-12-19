'use strict';
/**
 * page.js - Cat Clusters' own centre-screen page (docs: the simple interface, ui_spec 3): one main screen for both
 * displays, everything else behind one door, More.
 *
 *   new Page(ctx, [
 *       { id: 'cluster', name: 'Cluster', hud, settings, cfg },   // hud: its HudApp (null: it failed to start)
 *       { id: 'hud', name: 'HUD', hud, settings, cfg },           // settings: its SettingsView (settings_view.js)
 *   ], { recorder }).start();                                       // the trip recorder (shared/recorder.js) or null
 *
 * The main screen: a line of state (page_status.js), a card per display (its picture, the arrows change the theme at
 * once, the picture opens the gallery, an on / off switch), the map's card «Карта» (page_map.js, loaded with care, 0.32:
 * it opens «Карта» and «Карта › Ещё»; Maps on cluster's sockets through opts.woc, shared/woc_ctl.js), the cameras' card
 * «Камеры» (page_cams.js, loaded with care, 0.33.0: it opens «Камеры» and «Камеры: страны»; the cameras' display through
 * page.cams or opts.cams, shared/cams_show.js; without page_cams.js the bottom row is 0.32's), and More. After an
 * update the line of state reads «Обновлено до … · Что нового» (page_news.js, loaded with care, 0.34: after a fault,
 * before the tasks, never over a demo; the controller's first place) until the notes are opened or five visits went by;
 * More's header has «Что нового ›» (the controller's last place there). More's
 * tiles open the sub-pages (page_views.js), the Recorder (page_recorder.js, loaded with care), «Сервер»
 * (page_server.js, 0.36) and «О приложении» (page_about.js, 0.36: what runs, the kit's own settings list, the door to
 * the developer mode of page_dev.js and its view «Разработчик»; each loaded with care).
 *
 * Views are a stack here: main > gallery | More > sub-page > (gallery | badge | about > dev); a list of
 * choices (picker) or a question (confirm) goes over any view. "‹ Back" is each view's first place (the HMI's own
 * back arrow always closes the app); the controller pushed left with nothing left of it closes the top layer
 * (ctx.onBack), and on the main screen leaves the app as BMW's screens do. A long list (time zone, tank) is a sheet of
 * the kit's (pick_sheet.js).
 *
 * Drawn on the kit's canvas screen (kit/runtime/display.js). Where the kit runs the screen (mgu-render with touch:
 * cv.own) every tap or press lands on a target (cv.target), in the order they are drawn. Without it the same drawing
 * goes to the HMI as a picture: the main screen only, without the arrows, switches, More and tasks, and a line saying
 * the HMI's "All settings" button under it changes things.
 *
 * Every text is drawn literal:true in the page's own words (page_text.js L(), English keys; the kit's t() would turn
 * the theme "Redline" into a Russian word). this.cuts counts the texts cut to fit in the last frame (tools/page_check.js).
 * Theme pictures: previews.js. The look (the palette, the text sizes, the rows, the card, ‹ ›, ✓, More's icons): page_style.js.
 * Plain Node 8 (the car's 8.16.2).
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const previews = require('./previews');
const PT = require('./page_text');
const views = require('./page_views');
const PageStatus = require('./page_status');
const { pickSheet } = require('./pick_sheet');
const S = require('./page_style');

const L = PT.L;
const W = 1600, H = 520;
const A = G.withAlpha;
const C = S.C, SZ = S.SZ, ROW = S.ROW;  // the look and its small pieces: page_style.js
const glass = S.card, chevron = S.chevron, check = S.check, icon = S.icon;
const X1 = S.X1;
const BODY = S.X;                      // a sub-page's body: x 292..1584 (left of it: Back, the title and a hint)
// the drive modes: the setting, the name as on the console, the car's name for it (hud.js driveMode / drivePhev)
const MODES = [['inComfort', 'COMFORT', 'comfort'], ['inSport', 'SPORT', 'sport'], ['inEco', 'ECO PRO', 'eco']];
// 0.36.0: SPORT INDIVIDUAL's cell (the cluster's c_inSportInd), after SPORT, once the car has said it or it has its own theme;
// its app.json options are only "same" (each option costs a string in 33 RHMI locale files): the themes are SPORT's (looks)
const SPORT_IND = ['inSportInd', 'SPORT INDIVIDUAL', 'sport'];
// the cells whose "same" is another mode's theme (offered first in the gallery), and its words
const SAME_KEYS = { inHybrid: 'Same as the drive mode', inElectric: 'Same as the drive mode', inSportInd: 'Same as SPORT' };
const PHEV_MODES = [['inHybrid', 'HYBRID', 'hybrid'], ['inElectric', 'ELECTRIC', 'electric']];
const MODE_KEY = { comfort: 'inComfort', sport: 'inSport', eco: 'inEco' };
const PHEV_KEY = { hybrid: 'inHybrid', electric: 'inElectric' };
const CALS = ['grid', 'mapcal', 'wincal'];      // the calibration pictures (About > Developer > Calibration)
// 0.36.0: their names (no longer app.json options: not in the kit's list or BMW's, only the developer's «Калибровка»)
const CAL_NAMES = { grid: 'Calibration grid', mapcal: 'Map calibration', wincal: 'Window calibration' };
const MODE_NAME = { inComfort: 'COMFORT', inSport: 'SPORT', inSportInd: 'SPORT INDIVIDUAL', inEco: 'ECO PRO', inHybrid: 'HYBRID', inElectric: 'ELECTRIC' };
const TONE = { fault: C.amber, news: C.blueHi, task: C.amber, demo: C.blueHi, wait: C.blueHi, map: C.amber, ok: C.green, off: C.dim };

// the kit's own chrome (header, bar, Settings sheet) in BMW blue, to match the page (page_style.js KIT_THEME)
Object.assign(themes.THEMES.m_tricolour, S.KIT_THEME);

const VIEWS = Object.assign({}, views.VIEWS);

/**
 * 0.36: «О приложении» (page_about.js), the developer mode (page_dev.js) and «Сервер» (page_server.js), loaded here
 * with care as the map's are: their VIEWS merged; null when one did not load (its tile then says so, the page goes on).
 */
function extraPage(name, log) {
    try {
        const m = require('./' + name);
        if (m && m.VIEWS) Object.keys(m.VIEWS).forEach((k) => { VIEWS[k] = m.VIEWS[k]; });
        return m || null;
    } catch (e) {
        try { log.error('page: ' + name + '.js did not load: ' + (e && e.stack || e)); } catch (x) { /* no log */ }
        return null;
    }
}

/**
 * «Карта» (page_map.js, 0.32): the main screen's map card and the views «Карта» and «Карта › Ещё», loaded here with care
 * as the recorder's are: null when it did not load (the main screen then keeps 0.31's «Карта в теме» row).
 */
function mapPage(log) {
    try {
        const m = require('./page_map');
        if (m && m.VIEWS) Object.keys(m.VIEWS).forEach((k) => { VIEWS[k] = m.VIEWS[k]; });
        return m && typeof m.card === 'function' ? m : null;
    } catch (e) {
        try { log.error('page: page_map.js did not load: ' + (e && e.stack || e)); } catch (x) { /* no log */ }
        return null;
    }
}

/**
 * «Камеры» (page_cams.js, 0.33.0): the main screen's card between «Карта» and «Ещё» and the views «Камеры» and
 * «Камеры: страны», loaded here with care: null when it did not load (the bottom row is then 0.32's: «Карта», «Ещё»).
 */
function camsPage(log) {
    try {
        const m = require('./page_cams');
        if (m && m.VIEWS) Object.keys(m.VIEWS).forEach((k) => { VIEWS[k] = m.VIEWS[k]; });
        return m && typeof m.card === 'function' ? m : null;
    } catch (e) {
        try { log.error('page: page_cams.js did not load: ' + (e && e.stack || e)); } catch (x) { /* no log */ }
        return null;
    }
}

/**
 * «Что нового» (page_news.js, 0.34): the main screen's line after an update, More's «Что нового ›» and the view, loaded
 * here with care as the map's are: null when it did not load (then no line and no button; the page goes on).
 */
function newsPage(log) {
    try {
        const m = require('./page_news');
        if (m && m.VIEWS) Object.keys(m.VIEWS).forEach((k) => { VIEWS[k] = m.VIEWS[k]; });
        return m && typeof m.load === 'function' ? m : null;
    } catch (e) {
        try { log.error('page: page_news.js did not load: ' + (e && e.stack || e)); } catch (x) { /* no log */ }
        return null;
    }
}

/**
 * The trip recorder's tile and view (page_recorder.js), loaded here with care: a file that does not load must never stop
 * the page (an uncaught throw ends the app, and the car then wipes its data). null when it did not load; its tile then
 * says so. require() keeps a module that loaded, and tries again one that did not.
 */
function recorderPage(log) {
    try {
        const m = require('./page_recorder');
        if (m && m.VIEWS) Object.keys(m.VIEWS).forEach((k) => { VIEWS[k] = m.VIEWS[k]; });
        return m && typeof m.tiles === 'function' ? m : null;
    } catch (e) {
        try { log.error('page: page_recorder.js did not load: ' + (e && e.stack || e)); } catch (x) { /* no log */ }
        return null;
    }
}

class Page {
    /**
     * engines: the cluster's, then the HUD's (see the top). One whose hud is null failed: its card says so.
     * opts: { recorder } the trip recorder (shared/recorder.js), null when it failed to start (its tile says so);
     * { clock } the car's clock (shared/car_clock.js), null when it failed to start («Машина и единицы» says it waits).
     */
    constructor(ctx, engines, opts) {
        this.ctx = ctx;
        this.rec = (opts && opts.recorder) || null;
        this.clock = (opts && opts.clock) || null;
        this.sig = (opts && opts.sig) || null;
        // Maps on cluster's link (shared/woc_ctl.js, made once by main.js), null when it did not start
        this.woc = (opts && opts.woc) || null;
        // 0.36: the Store's updater (shared/store_link.js) for «Карта › Ещё»'s update of Maps on cluster, null: none (main.js
        // sets page.updater before start(); a test's world gives it as opts.updater)
        this.updater = (opts && opts.updater) || null;
        // the speed cameras' display (shared/cams_show.js, 0.33.0; main.js sets page.cams before start()), null: none
        this.cams = (opts && opts.cams) || null;
        this.recPage = recorderPage(ctx.log);
        this.mapPage = mapPage(ctx.log);
        this.camsPage = camsPage(ctx.log);
        // «Что нового»: its state read here, before PageStatus.start() writes checks.json (an earlier page's checks.json
        // is how an update from before the notes is told from a new install)
        this.newsPage = newsPage(ctx.log);
        this.devPage = extraPage('page_dev', ctx.log);
        this.aboutPage = extraPage('page_about', ctx.log);
        this.serverPage = extraPage('page_server', ctx.log);
        this.news = null;
        if (this.newsPage) { try { this.news = this.newsPage.load(ctx); } catch (e) { ctx.log.warn('page: news: ' + e); } }
        this.seen = true;                // the screen is seen (ctx.ui.onVisible 'MAIN'): «Карта» holds its sockets only then
        this.E = {};
        (engines || []).filter(Boolean).forEach((e) => {
            const id = e.id === 'cluster' ? 'cluster' : 'hud';
            this.E[id] = {
                id, name: e.name || (id === 'cluster' ? 'Cluster' : 'HUD'), hud: e.hud || null,
                settings: e.settings || (e.hud && e.hud.ctx && e.hud.ctx.settings) || null,
                cfg: e.cfg || {},
            };
        });
        this.order = ['cluster', 'hud'].filter((id) => this.E[id]);
        this.live = this.order.map((id) => this.E[id]).filter((e) => e.hud);
        this.stack = [{ v: 'main' }];
        this.picker = null;              // { title, options: [[value, label]], value, set } over the view
        this.confirm = null;             // { title, lines, yes, no, run, onNo } over the view
        this.loop = null;
        this.gpu = false;                // the last frame was drawn where the kit runs the screen
        this.cuts = 0; this.cutList = [];
        this.status = new PageStatus(this);
    }

    start() {
        const ctx = this.ctx;
        if (!this.live.length) { ctx.log.error('page: no engine to show'); return; }
        this.loop = ctx.loop('MAIN', 10, () => this.render());
        // the kit's whole store: a change to either engine's keys, or to a shared one, redraws
        ctx.settings.onChange(() => this.kick());
        // the frame moved, or the language changed (display.refreshLanguage calls it too): drawn again
        if (ctx.onLayout) ctx.onLayout(() => this.kick());
        this.live.forEach((e) => { if (e.hud.onStatus) e.hud.onStatus(() => this.kick()); });
        // the recorder says when its view changed (at most once a second)
        if (this.rec && typeof this.rec.onChange === 'function') {
            try { this.rec.onChange(() => this.kick()); } catch (e) { ctx.log.warn('page: recorder onChange: ' + e); }
        }
        // the car's clock: its time known, or the zone set by hand met by the car (the «Часы» line)
        if (this.clock && typeof this.clock.onChange === 'function') {
            try { this.clock.onChange(() => this.kick()); } catch (e) { ctx.log.warn('page: clock onChange: ' + e); }
        }
        // the settings are More's last tile here: no Settings tab of the kit's where it runs the screen (the HMI's
        // bar keeps its "All settings" button on the picture path)
        if (ctx.hideButton) ctx.hideButton('BTN_SETTINGS');
        if (ctx.onBack) ctx.onBack(() => this.back());
        // Maps on cluster's link: what it hears redraws the page
        if (this.woc && typeof this.woc.listen === 'function') {
            try { this.woc.listen(() => this.kick()); } catch (e) { ctx.log.warn('page: map link: ' + e); }
        }
        if (ctx.ui && typeof ctx.ui.isVisible === 'function') { try { this.seen = ctx.ui.isVisible('MAIN') !== false; } catch (e) { this.seen = true; } }
        // the screen closed (the app left, another screen over it): the view on top hears it (the recorder's polls the
        // server faster only while its view is seen)
        if (ctx.ui && ctx.ui.onVisible) ctx.ui.onVisible((name, v) => {
            if (name !== 'MAIN') return;
            this.seen = !!v;
            if (!v) this._news('hidden');
            const top = this.top(), def = VIEWS[top.v];
            if (def && def.shown) { try { def.shown(this, top, !!v); } catch (e) { this.ctx.log.warn('page shown ' + top.v + ': ' + e); } }
            if (v && top.v === 'main') this._mapPeek();
        });
        this.status.start();
        if (this.seen) this._mapPeek();
        this.render();
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }
    /** The main screen's «Что нового» line (page_status.js asks): null when none, or page_news.js did not load. */
    newsPhrase() { return this._news('phrase') || null; }
    /** page_news.js fn(this), never a throw into the page (one warning per kind). */
    _news(fn) {
        if (!this.newsPage) return null;
        try { return this.newsPage[fn](this); } catch (e) {
            const k = '_newsWarned_' + fn;
            if (!this[k]) { this[k] = true; this.ctx.log.warn('page: news ' + fn + ': ' + e); }
            return null;
        }
    }
    theme() { return this.ctx.theme(); }

    /* ---------------- views ---------------- */
    top() { return this.stack[this.stack.length - 1]; }
    /** Open view v ({ v: 'gallery' | 'more' | a VIEWS id, ...its own fields }) over the one shown. */
    open(v) {
        this._leaving(this.top());
        this.stack.push(v);
        this.picker = null; this.confirm = null;
        const def = VIEWS[v.v];
        if (def && def.open) { try { def.open(this, v); } catch (e) { this.ctx.log.warn('page open ' + v.v + ': ' + e); } }
        this.kick();
    }
    /** ctx.onBack and "‹ Back": the top layer closes (question, list, view); false on the main screen. */
    back() {
        if (this.confirm) { this.confirm = null; this.kick(); return true; }
        if (this.picker) { this.picker = null; this.kick(); return true; }
        if (this.stack.length > 1) {
            const v = this.stack.pop();
            this._leaving(v);
            this._resumed(this.top());
            this.kick();
            return true;
        }
        return false;
    }
    /** A view is the one shown again (the one over it closed): its resume hook; the main screen: the map's peek. */
    _resumed(v) {
        const def = v && VIEWS[v.v];
        if (def && def.resume) { try { def.resume(this, v); } catch (e) { this.ctx.log.warn('page resume ' + v.v + ': ' + e); } }
        if (v && v.v === 'main' && this.seen) this._mapPeek();
    }
    /** The main screen in view: patchd's status looked at, if the last is old (page_map.js peek: at most once in 5 min). */
    _mapPeek() {
        if (!this.mapPage || !this.woc) return;
        try { this.mapPage.peek(this); } catch (e) { this.ctx.log.warn('page: map peek: ' + e); }
    }
    /** A view stops being the one shown (closed, or another opened over it). */
    _leaving(v) {
        const def = v && VIEWS[v.v];
        if (def && def.leave) { try { def.leave(this, v); } catch (e) { this.ctx.log.warn('page leave ' + v.v + ': ' + e); } }
    }

    /** A list of choices over the view (up to 8): options [[value, label]], set(value). */
    pick(o) { this.picker = o; this.kick(); }
    /** A long list (more than 8): the kit's sheet; the picker where there is no sheet. */
    sheet(o) {
        const opened = this.ctx.sheet && this.ctx.sheet(pickSheet({
            key: o.key, title: o.title, value: o.value, back: L('Back'),
            rows: o.options.map((x) => ({ value: x[0], label: x[1] })),
            pick: (v) => { o.set(v); this.kick(); },
        }));
        if (!opened) this.pick(o);
    }
    /** A question over the view: { title, lines, yes, no, run, onNo }. */
    ask(q) { this.confirm = q; this.kick(); }

    /* ---------------- settings ---------------- */
    /** An engine's setting (its own keys and the shared ones, by its view). */
    get(e, k) {
        if (!e) return undefined;
        if (e.hud && e.hud.setting) return e.hud.setting(k);
        const s = e.settings && e.settings.item ? e.settings.item(k) : null, v = e.settings ? e.settings.get(k) : undefined;
        return v === undefined && s ? s.default : v;
    }
    set(e, k, v) {
        if (!e || !e.settings) return;
        if (e.settings.get(k) !== v) e.settings.set(k, v);
        this.kick();
    }
    item(e, k) { return e && e.settings && e.settings.item ? e.settings.item(k) : undefined; }
    /** The engine the shared settings are read through (either has them). */
    any() { return this.live[0] || this.E[this.order[0]]; }
    sget(k) { return this.get(this.any(), k); }
    sset(k, v) { this.set(this.any(), k, v); }
    sitem(k) { return this.item(this.any(), k); }
    /** A setting of the kit's store not in either view ("uiLanguage"). */
    kget(k) { const s = this.ctx.settings, it = s.item && s.item(k), v = s.get(k); return v === undefined && it ? it.default : v; }
    kset(k, v) { if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v); this.kick(); }

    /** app.json's own label of a choice (English), or the value. */
    optLabel(e, k, v) {
        const s = this.item(e, k), o = s && (s.options || []).find((x) => x[0] === v);
        return o ? o[1] : String(v);
    }
    /** A layout's name where page_text.js has none (calibrations, the data folder's own): app.json's label in the page's words. */
    layoutLabel(e, v) { const s = this.item(e, 'hudLayout'), o = s && (s.options || []).find((x) => x[0] === v); return o ? L(o[1]) : CAL_NAMES[v] ? L(CAL_NAMES[v]) : String(v); }
    themeName(e, v) {
        const known = v === 'off' || v === 'same' || (PT.NAMES && PT.NAMES[e.id === 'hud' ? 'hud' : 'cluster'][v]);
        return known ? PT.themeName(e.id, v) : PT.themeName(e.id, v, this.layoutLabel(e, v));
    }

    /** The drive mode cells: COMFORT, SPORT, ECO PRO, and HYBRID / ELECTRIC on a plug-in hybrid (the cluster's); 0.36.0:
     *  SPORT INDIVIDUAL after SPORT once the car has said it (hud.js sportIndSeen, or sportIndKept: at an earlier start,
     *  kept on the flash) or it has a theme of its own. */
    modes(e) {
        const h = e.hud;
        const phev = this.item(e, 'inHybrid') && ((h && h.phevSeen) || this.get(e, 'inHybrid') !== 'same' || this.get(e, 'inElectric') !== 'same');
        const list = this.sportIndCell(e) ? [MODES[0], MODES[1], SPORT_IND, MODES[2]] : MODES;
        return phev ? list.concat(PHEV_MODES) : list;
    }
    /** 0.36.0: «Темы по режимам» has a SPORT INDIVIDUAL cell (the display has the setting; see modes()). */
    sportIndCell(e) {
        const h = e.hud;
        return !!this.item(e, SPORT_IND[0]) && ((h && (h.sportIndSeen === true || h.sportIndKept === true)) || this.get(e, SPORT_IND[0]) !== 'same');
    }
    /** The key of the mode the car is in: HYBRID / ELECTRIC when that has its own theme, then (0.36.0) SPORT INDIVIDUAL
     *  once its cell shows (its own theme, or «Как в SPORT»: the arrows then give it one, SPORT and SPORT+ keep theirs),
     *  else the drive mode's (as hud.js _chosenName). */
    nowKey(e) {
        const h = e.hud;
        if (!h) return null;
        const pk = PHEV_KEY[h.drivePhev];
        if (pk && this.item(e, pk) && this.get(e, pk) !== 'same') return pk;
        if (h.driveMode === 'sport' && h.driveVariant === 'individual' && this.sportIndCell(e)) return SPORT_IND[0];
        return MODE_KEY[h.driveMode] || null;
    }
    /** A mode's theme as it shows: SPORT INDIVIDUAL's «Как в SPORT» is SPORT's (0.36.0), else the setting as it is. */
    themeOf(e, key) {
        const v = this.get(e, key);
        return key === SPORT_IND[0] && v === 'same' ? this.get(e, 'inSport') : v;
    }
    /** 0.36.0: the words for a cell's "same" (SPORT INDIVIDUAL: SPORT's theme; HYBRID / ELECTRIC: the drive mode's). */
    sameLabel(key) { return L(SAME_KEYS[key] || 'Same as the drive mode'); }
    /** The key the arrows and the gallery set: the mode's own while the theme changes with the drive mode. */
    lookKey(e) {
        const k = this.nowKey(e);
        return this.get(e, 'byMode') === true && k ? k : 'hudLayout';
    }
    /** The themes the arrows go round and the gallery shows (no Off, no calibrations). */
    looks(e) { return ((this.item(e, 'inSport') || {}).options || []).map((o) => o[0]).filter((v) => v !== 'off'); }
    /** The theme picked for now (the card): the mode's own while byMode, else the plain one (SPORT INDIVIDUAL's «Как в
     *  SPORT»: SPORT's). */
    chosen(e) { return this.themeOf(e, this.lookKey(e)); }
    /** The modes have different themes (the card says which mode its theme is for). */
    byModeDiffers(e) {
        if (this.get(e, 'byMode') !== true) return false;
        const vals = this.modes(e).map((m) => this.get(e, m[0])).filter((v) => v !== 'same');
        return vals.some((v) => v !== vals[0]);
    }
    modeName(key) { return MODE_NAME[key] || ''; }

    /**
     * A theme or layout picked on this page (key: hudLayout or a mode's). A theme turns the display on. Before
     * cluster-render 0.5.1 the cluster and the HUD share one screen (screen.js; 0.5.1+ shows both and this never
     * asks): while the other one is drawing, ask first; yes takes the screen, Cancel changes nothing.
     */
    chooseLayout(e, key, v) {
        const on = v !== 'off' && v !== 'same';
        this._takeScreen(e, on ? v : null, () => {
            // from a calibration: the display's own keys back first; a pick for the plain theme then goes where the
            // arrows and the gallery write now (the drive mode's own while the theme changes with the drive mode)
            if (CALS.indexOf(v) < 0 && this.uncal(e) && key === 'hudLayout') key = this.lookKey(e);
            this.set(e, key, v);
            if (on && this.get(e, 'on') === false) this.set(e, 'on', true);
        });
    }
    /** The card's switch (a calibration left so has its display's own theme back: it shows when turned on again). */
    setOn(e, on) {
        this.uncal(e);
        if (!on) { this.set(e, 'on', false); return; }
        this._takeScreen(e, this.chosen(e), () => this.set(e, 'on', true));
    }
    /** "Change the theme with the drive mode" (P1); a calibration left so has its display's own theme back first. */
    setByMode(e, by) {
        this.uncal(e);
        this.set(e, 'byMode', by);
    }
    /**
     * A display leaves its calibration on the page another way than "Remove calibration" (the arrows, the gallery, the
     * switch, "Change the theme with the drive mode"): the theme keys it had before (page_dev.js calOn kept them in
     * checks.json) come back, so the drive-mode switch is on again if it was; and they are forgotten, so a later
     * "Remove calibration" never takes back what was chosen since. True: it was in one, and its keys are back.
     */
    uncal(e) {
        const prev = this.status && this.status.get('calPrev'), k = prev && prev[e.id];
        if (!k) return false;
        const rest = Object.assign({}, prev);
        delete rest[e.id];
        this.status.mark('calPrev', Object.keys(rest).length ? rest : null);
        if (CALS.indexOf(this.get(e, 'hudLayout')) < 0) return false;    // left already (the settings list): nothing to put back
        this.set(e, 'hudLayout', CALS.indexOf(k.hudLayout) < 0 && k.hudLayout !== undefined ? k.hudLayout : (this.item(e, 'hudLayout') || {}).default);
        if (k.byMode !== undefined) this.set(e, 'byMode', k.byMode);
        this.ctx.log.info('page: ' + e.id + ' left its calibration: theme keys back (' + this.get(e, 'hudLayout') + (this.get(e, 'byMode') === true ? ', by drive mode' : '') + ')');
        return true;
    }
    _takeScreen(e, name, go) {
        const scr = e.hud && e.hud.screen;
        if (!name || name === 'off' || !scr || !scr.otherOn || !scr.otherOn()) { if (scr && scr.release) scr.release(); go(); return; }
        const cluster = e.id === 'cluster', t = this.themeName(e, name);
        this.ask({
            title: cluster ? L('HUD is on') : L('Cluster theme is on'),
            lines: [cluster ? L('On this version of Cluster renderer the cluster and HUD do not show together. Turn the HUD off to show {0}?', t)
                : L('On this version of Cluster renderer the cluster and HUD do not show together. Turn the cluster theme off to show {0}?', t)],
            yes: cluster ? L('Turn the HUD off') : L('Turn the theme off'), no: L('Cancel'),
            run: () => { scr.claim(); go(); },
        });
    }
    /** The arrows: the next or the previous theme, round (from a calibration kept on the page: the theme from before it). */
    step(e, d) {
        if (this.uncal(e)) { if (this.get(e, 'on') === false) this.set(e, 'on', true); return; }
        const looks = this.looks(e), key = this.lookKey(e), cur = this.themeOf(e, key);
        if (!looks.length) return;
        let i = looks.indexOf(cur);
        i = i < 0 ? (d > 0 ? 0 : looks.length - 1) : (i + d + looks.length) % looks.length;
        this.chooseLayout(e, key, looks[i]);
    }

    /** The map in the theme, as the main screen and Cluster look say it: { ok, up, text, code }. */
    mapInfo() {
        const e = this.E.cluster, h = e && e.hud;
        if (!h) return { ok: false, up: false, code: 'notRunning', text: PT.wazeText('notRunning') };
        const info = h.waze ? h.waze.info() : { up: false, ok: false, code: 'notRunning', text: '' };
        if (this.get(e, 'mapInTheme') === true && h.activeName && h.activeName !== 'off' && !h.mapLayout) {
            return { ok: false, up: false, code: 'noWindow', text: PT.wazeText('noWindow', this.themeName(e, h.activeName)) };
        }
        // no render and no patchd's socket either: not installed, as the map's card says (page_map.js), not "not running"
        let code = info.code || 'waiting';
        if (code === 'notRunning' && this.woc) { try { if (this.woc.installed() === false) code = 'notInstalled'; } catch (e) { /* as it was */ } }
        return { ok: info.ok !== false, up: !!info.up, code, text: PT.wazeText(code) };
    }

    /* ---------------- drawing ---------------- */
    render() {
        const cv = this.ctx.canvas(W, H);
        // where the kit runs the screen (touch and the controller): cv.own; a recorder without it (a test's) by .chrome
        this.gpu = cv.own === undefined || cv.own === null ? !!cv.chrome : !!cv.own;
        const bottom = G.pageBottom(cv);
        this.cuts = 0; this.cutList = [];
        cv.clear(C.bg);
        // the header: the app's name, no tabs; an amber chip while demo data shows or a demo plays (the drive, or BMW's
        // warnings: alerts_demo.js, on the car's own data)
        const dd = this.live.map((e) => e.hud.car && e.hud.car.data && e.hud.car.data()).filter(Boolean);
        const warns = this.live.some((e) => (e.hud.alertsDemoPlaying && e.hud.alertsDemoPlaying()) || (e.hud.camsDemoPlaying && e.hud.camsDemoPlaying()));
        const demo = warns || dd.some((d) => d.demo), show = warns || dd.some((d) => d.demo && d.demoShow);
        G.frame(cv, this.theme(), [], -1, demo ? [{ text: show ? L('DEMO') : L('DEMO DATA'), color: '#ffb020' }] : []);
        const v = this.gpu ? this.top() : { v: 'main' };
        // the view under an open list or question takes no taps (nor anything on the picture path)
        const target = cv.target;
        if (!this.gpu || this.picker || this.confirm) cv.target = function () { return this; };
        try { this.drawView(cv, v, bottom); } finally { cv.target = target; }
        if (this.gpu && this.picker) this.drawPicker(cv, bottom);
        if (this.gpu && this.confirm) this.drawConfirm(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    drawView(cv, v, bottom) {
        if (v.v === 'main') return this.mainView(cv, bottom);
        if (v.v === 'gallery') return this.galleryView(cv, v, bottom);
        if (v.v === 'more') return this.moreView(cv, v, bottom);
        const def = VIEWS[v.v];
        if (!def) { this.stack.pop(); return this.drawView(cv, this.top(), bottom); }
        this.subFrame(cv, def.title(this, v), def.hint ? def.hint(this, v) : '');
        def.draw(this, cv, v, bottom);
    }

    /* ---------- the main screen (ui_spec 3.1) ---------- */
    mainView(cv, bottom) {
        const gpu = this.gpu;
        const ph = this.status.phrase({ tasks: gpu });
        this.phraseRow(cv, ph, gpu);
        // the line «Обновлено до …» seen on the screen: one visit counted (page_news.js seen())
        if (ph.task === 'news' && gpu && this.seen) this._news('seen');
        const c = this.E.cluster, h = this.E.hud;
        if (c && h && c.hud && h.hud) {
            this.card(cv, c, 16, 102, 852, 318, false);
            this.card(cv, h, 884, 102, 700, 318, false);
        } else {
            const alive = c && c.hud ? c : h, dead = alive === c ? h : c;
            if (alive) this.card(cv, alive, 16, 102, 1568, 318, dead || null);
        }
        if (gpu) {
            if (c && c.hud) this.mapCard(cv, 16, 428, 852, 80);
            // 0.33.0: «Камеры» between «Карта» and «Ещё» (page_cams.js; without it the row is 0.32's)
            if (this.camsPage) {
                this.camsCard(cv, 884, 428, 492, 80);
                this.moreButton(cv, 1392, 428, 192, 80);
            } else this.moreButton(cv, 884, 428, 700, 80);
        } else {
            this.tx(cv, L('To change: the All settings button under the screen'), W / 2, 478, SZ.note, C.dim, { align: 'center', maxW: 1500 });
        }
    }

    /** The line of state: a dot, the phrase, a grey tail; a task or the demo is a place to press (a chevron). */
    phraseRow(cv, ph, gpu) {
        const x = 16, y = 50, w = 1568, h = 44, tone = TONE[ph.tone] || C.dim, act = gpu && ph.run;
        if (act) {
            cv.roundRect(x, y, w, h, 12, A(tone, 0.10));
            cv.strokeRoundRect(x, y, w, h, 12, 2, A(tone, 0.85));
            chevron(cv, x + w - 22, y + h / 2, tone, 8);
        }
        cv.circle(x + 20, y + h / 2, 7, tone);
        const room = w - 40 - (act ? 40 : 12);
        const tw = this.tx(cv, ph.text, x + 38, y + 32, SZ.phrase, ph.tone === 'ok' || ph.tone === 'off' ? C.text : tone, { font: 'bold', maxW: room });
        if (ph.tail && room - tw > 60) this.tx(cv, ph.tail, x + 38 + tw + 12, y + 31, SZ.tail, C.dim, { maxW: room - tw - 12 });
        if (act) cv.target(x, y - 6, w, 56, () => { ph.run(); this.kick(); }, ph.key || 'task', 12);
    }

    /**
     * A display's card: its name and switch, the arrows round the picture, the theme's name and what it is.
     * wide: the other display failed (this card takes the whole width; the other one's line goes in its corner).
     */
    card(cv, e, x, y, w, h, wide) {
        const gpu = this.gpu, hud = e.hud, isHud = e.id === 'hud';
        glass(cv, x, y, w, h, false);
        this.tx(cv, isHud ? L('HUD') : L('CLUSTER'), x + 24, y + 42, SZ.head, '#ffffff', { font: 'bold', maxW: w - 220, spacing: 1 });
        if (!hud) {
            this.tx(cv, isHud ? L('HUD did not start') : L('Cluster did not start'), x + w / 2, y + 160, SZ.name, C.amber, { font: 'bold', align: 'center', maxW: w - 40 });
            this.tx(cv, L('Details: More › About'), x + w / 2, y + 196, SZ.note, C.dim, { align: 'center', maxW: w - 40 });
            return;
        }
        const on = this.get(e, 'on') !== false;
        // the switch (a plain word on the picture path)
        const sw = { x: x + w - 24 - 150, y: y + 8, w: 150, h: 48 };
        if (gpu) {
            switchBig(cv, sw.x, sw.y, sw.w, sw.h, on, on ? L('On') : L('Off'), this);
            cv.target(sw.x, sw.y, sw.w, sw.h + 8, () => this.setOn(e, !on), 'on:' + e.id, 24);
        } else this.tx(cv, on ? L('On') : L('Off'), sw.x + sw.w, y + 40, SZ.note, on ? C.blueHi : C.dim, { align: 'right', font: 'bold', maxW: 150 });
        // the picture between the arrows
        const pw = isHud ? 512 : 507, ph = 190, py = y + 64, px = x + (w - pw) / 2;
        const v = this.chosen(e), shownOff = !on || v === 'off' || v === 'same' || v == null;
        const arrows = gpu && on;
        if (arrows) {
            arrowBtn(cv, x + 12, py, 80, ph, -1);
            cv.target(x + 12, py, 80, ph, () => this.step(e, -1), 'prev:' + e.id, 14);
        }
        if (!on) {
            this.picture(cv, e, v && v !== 'same' && v !== 'off' ? v : 'off', 'big', px, py, pw, ph, 0.35);
        } else this.picture(cv, e, shownOff ? 'off' : v, 'big', px, py, pw, ph);
        if (gpu) cv.target(px, py, pw, ph, () => this.open({ v: 'gallery', eng: e.id, key: this.lookKey(e), from: 'main' }), 'gallery:' + e.id, 10);
        if (arrows) {
            arrowBtn(cv, x + w - 92, py, 80, ph, 1);
            cv.target(x + w - 92, py, 80, ph, () => this.step(e, 1), 'next:' + e.id, 14);
        }
        // the name and the line under it
        const nx = wide ? x + 24 : x + w / 2, al = wide ? 'left' : 'center', nw = wide ? w / 2 - 40 : w - 40;
        let name, line, col = C.dim;
        const key = this.lookKey(e), mode = key !== 'hudLayout' ? this.modeName(key) : '';
        if (!on) { name = PT.themeName(e.id, 'off'); line = isHud ? L('Turn on to show a layout') : L('Turn on to show a theme'); }
        else if (shownOff) { name = PT.themeName(e.id, 'off'); line = mode ? L('in {0} mode, as set in Themes by mode', mode) : PT.themeTag(e.id, 'off'); }
        else {
            name = this.themeName(e, v);
            line = PT.themeTag(e.id, v);
            // 0.36.0: SPORT INDIVIDUAL always (the arrows change its theme alone, not SPORT's)
            if (mode && (this.byModeDiffers(e) || key === SPORT_IND[0])) line = (line ? line + ' ' : '') + L('· for {0} mode', mode);
        }
        if (hud.screen && hud.screen.yielded) {
            line = isHud ? L('The cluster has the screen: press an arrow or the picture to take it back') : L('The HUD has the screen: press an arrow or the picture to take it back');
            col = C.amber;
        } else if (isHud && on && hud.wocHeld) {
            // 0.34 smart HUD: the engine stepped aside for Maps on cluster's map (a route runs): no fault, the layout comes back;
            // a route whose map went (stream_lost, slot_*, ...) leaves BMW's own HUD on the glass: its reason, in amber
            const wm = typeof hud.wocMapNow === 'function' ? hud.wocMapNow() : null;
            if (wm && wm.now === 'lost') { line = L('HUD: {0}', PT.hudWhy(wm.why, wm.others)); col = C.amber; }
            else { line = L('The map has the HUD now: a route runs'); col = C.dim; }
        }
        this.tx(cv, name, nx, y + 286, SZ.name, '#ffffff', { font: 'bold', align: al, maxW: nw });
        if (line) this.tx(cv, line, nx, y + 312, SZ.note, col, { align: al, maxW: nw });
        if (wide) {
            const dead = wide, dh = dead.id === 'hud';
            this.tx(cv, (dh ? L('HUD did not start') : L('Cluster did not start')) + ' · ' + L('Details: More › About'), x + w - 24, y + 312, SZ.note, C.amber, { align: 'right', maxW: w / 2 - 40 });
        }
    }

    /** «Карта» (page_map.js card: its line, a tap opens the view); without page_map.js, what the map does now. */
    mapCard(cv, x, y, w, h) {
        if (this.mapPage) {
            try { this.mapPage.card(this, cv, x, y, w, h); return; } catch (e) { this.ctx.log.warn('page: map card: ' + e); }
        }
        this.mapButton(cv, x, y, w, h);
    }
    /** What the map does now, for a page_map.js that did not load (0.36: no switch here, «Карта в теме» is «Карта»'s alone). */
    mapButton(cv, x, y, w, h) {
        const e = this.E.cluster, on = this.get(e, 'mapInTheme') === true;
        glass(cv, x, y, w, h, false);
        this.tx(cv, L('Map'), x + 24, y + 34, SZ.head, '#ffffff', { font: 'bold', maxW: w - 48 });
        const m = this.mapInfo();
        const col = !m.ok ? C.amber : m.up ? C.live : C.dim;
        this.tx(cv, on ? m.text : PT.wazeText('off'), x + 24, y + 64, SZ.note, on ? col : C.dim, { maxW: w - 48 });
    }

    /** «Камеры» (page_cams.js card: its line, a tap opens the view); a card that throws says so. */
    camsCard(cv, x, y, w, h) {
        try { this.camsPage.card(this, cv, x, y, w, h); } catch (e) {
            this.ctx.log.warn('page: cameras card: ' + e);
            glass(cv, x, y, w, h, false);
            this.tx(cv, L('Cameras'), x + 24, y + 34, SZ.head, '#ffffff', { font: 'bold', maxW: w - 80 });
            cv.target(x, y, w, h, () => this.open({ v: 'cams' }), 'cams', 16);
        }
    }

    /** More: the one door to everything else (0.36: no dot, nothing waits there). */
    moreButton(cv, x, y, w, h) {
        cv.roundRect(x, y, w, h, 16, C.blue);
        this.tx(cv, L('More'), x + 28, y + h / 2 + 10, SZ.name, '#ffffff', { font: 'bold', maxW: w - 120 });
        chevron(cv, x + w - 34, y + h / 2, '#ffffff', 11);
        cv.target(x, y, w, h, () => this.open({ v: 'more' }), 'more', 16);
    }

    /**
     * A theme's picture, letterboxed in its own aspect (black when there is none: BMW's own, or a build without
     * previews). On a HUD of another size than the design one (an F-series 480x240): its picture for that size first
     * (<name>@WxH), else the design one, and (0.36: in the developer mode only) a "fitted" tag on a layout with no
     * version of its own for this size.
     * dim: drawn at that opacity (a display turned off).
     */
    picture(cv, e, name, size, x, y, w, h, dim) {
        cv.roundRect(x, y, w, h, 10, '#000000');
        const hud = e.hud, sz = hud && hud.size, ds = hud && hud.design;
        const other = !!(sz && ds && (sz[0] !== ds[0] || sz[1] !== ds[1])) && name !== 'off' && name !== 'same';
        const target = hud ? hud.target : e.id === 'cluster' ? 'panel' : 'hud';
        const p = name !== 'off' && name !== 'same' && ((other && previews.get(name + '@' + sz[0] + 'x' + sz[1], size, target)) || previews.get(name, size, target));
        if (p) {
            const a = p.w / p.h, b = w / h;
            if (Math.abs(a - b) / b < 0.01) cv.image(p.id, x, y, w, h);
            else if (a > b) cv.image(p.id, x, y + (h - w / a) / 2, w, w / a);
            else cv.image(p.id, x + (w - h * a) / 2, y, h * a, h);
        } else if (name === 'off' || name === 'same') {
            this.tx(cv, 'BMW', x + w / 2, y + h / 2 + 8, Math.min(SZ.row, Math.max(20, h / 4)), C.dim, { align: 'center', font: 'bold', maxW: w - 16 });
        } else this.tx(cv, this.themeName(e, name), x + w / 2, y + h / 2 + 8, SZ.row, C.dim, { align: 'center', maxW: w - 16 });
        // a display turned off: its picture at about a third
        if (dim) cv.roundRect(x, y, w, h, 10, A('#000000', 1 - dim));
        if (other && this.devOn() && hud.layouts && hud.layouts.sizedFile && !hud.layouts.sizedFile(name, sz)) {
            const t = L('fitted'), tw = cv.textWidth(t, SZ.tag, { font: 'bold', literal: true }) + 20;
            cv.roundRect(x + w - tw - 6, y + 6, tw, 28, 14, '#000000c0');
            this.tx(cv, t, x + w - tw / 2 - 6, y + 27, SZ.tag, C.dim, { align: 'center', font: 'bold' });
        }
        cv.strokeRoundRect(x, y, w, h, 10, 1, '#ffffff14');
    }

    /* ---------- the gallery (ui_spec 3.3): 5 x 3 cards, over the main screen or Themes by mode ---------- */
    galleryView(cv, v, bottom) {
        const e = this.E[v.eng];
        if (!e || !e.hud) { this.stack.pop(); return; }
        this.backBtn(cv, 16, 50, 200, 52);
        // "for SPORT mode" from Themes by mode, or from the main screen while the modes have themes of their own
        const isHud = e.id === 'hud', mode = v.key !== 'hudLayout' && (v.from === 'modes' || this.byModeDiffers(e) || v.key === SPORT_IND[0]) ? this.modeName(v.key) : '';
        const title = isHud ? (mode ? L('HUD LAYOUT: FOR {0} MODE', mode) : L('HUD LAYOUT')) : (mode ? L('CLUSTER THEME: FOR {0} MODE', mode) : L('CLUSTER THEME'));
        this.tx(cv, title, 240, 86, SZ.head, '#ffffff', { font: 'bold', maxW: X1 - 240, spacing: 1 });
        let list = this.looks(e);
        if (v.from === 'modes') list = (SAME_KEYS[v.key] ? ['same', 'off'] : ['off']).concat(list);
        // from the main screen (no «Как в SPORT» there): SPORT INDIVIDUAL's «Как в SPORT» marks SPORT's theme (0.36.0)
        const cur = v.from === 'modes' ? this.get(e, v.key) : this.themeOf(e, v.key), x0 = 16 + (1568 - (5 * 316 - 16)) / 2;
        list.slice(0, 15).forEach((name, i) => {
            const x = x0 + (i % 5) * 316, y = 110 + Math.floor(i / 5) * 138, cw = 300, ch = 128, sel = name === cur;
            glass(cv, x, y, cw, ch, sel);
            this.picture(cv, e, name, 'small', x + (cw - 224) / 2, y + 8, 224, 84);
            const label = name === 'off' ? L('Stock BMW') : name === 'same' ? this.sameLabel(v.key) : this.themeName(e, name);
            this.tx(cv, label, x + cw / 2, y + 120, 22, sel ? '#ffffff' : C.text, { align: 'center', font: 'bold', maxW: cw - (sel ? 56 : 20) });
            if (sel) check(cv, x + cw - 22, y + 110, C.blueHi);
            cv.target(x, y, cw, ch, () => {
                // back where it was opened first: the question an older cluster-render needs goes over that
                this.back();
                this.chooseLayout(e, v.key, name);
            }, 'look:' + name, 16);
        });
    }

    /* ---------- More (ui_spec 3.4): 12 tiles, the 4 x 3 grid full ---------- */
    moreView(cv, v, bottom) {
        this.backBtn(cv, 16, 50, 200, 52);
        this.tx(cv, L('More'), 240, 90, 32, '#ffffff', { font: 'bold', maxW: 800 });
        const tiles = views.tiles(this).concat(this.recTiles(), this.moreTiles());
        tiles.forEach((t, i) => {
            const x = 16 + (i % 4) * 396, y = [110, 244, 378][Math.floor(i / 4)] || 378, w = 380, h = 120;
            glass(cv, x, y, w, h, false);
            icon(cv, t.icon, x + w - 38, y + 36, C.blueHi);
            this.tx(cv, t.title, x + 22, y + 44, SZ.head, '#ffffff', { font: 'bold', maxW: w - 84 });
            const lines = this.wrap(cv, t.value || '', SZ.note, w - 44).slice(0, 2);
            lines.forEach((s, k) => this.tx(cv, s, x + 22, y + 78 + k * 27, SZ.note, t.warn ? C.amber : C.dim, { maxW: w - 44 }));
            cv.target(x, y, w, h, () => t.run(), 'tile:' + t.id, 16);
        });
        // «Что нового ›» in the header's right, after the tiles (the controller's last place here)
        if (this.newsPage) { try { this.newsPage.pill(this, cv, X1, 50, 52); } catch (e) { this._newsPillWarned || this.ctx.log.warn('page: news pill: ' + e); this._newsPillWarned = true; } }
    }

    /** The recorder's tile (after Demo); "did not start" when page_recorder.js did not load or its tile threw. */
    recTiles() {
        if (this.recPage) {
            try { return this.recPage.tiles(this); } catch (e) { this.ctx.log.warn('page: recorder tile: ' + e); }
        }
        return [{ id: 'rec', icon: 'rec', title: L('Recorder'), value: L('did not start'), warn: true, run: () => this.kick() }];
    }

    /** The developer mode is on (page_dev.js devOn): the developer's rows show. */
    devOn() {
        if (!this.devPage || typeof this.devPage.devOn !== 'function') return false;
        try { return this.devPage.devOn(this) === true; } catch (e) { return false; }
    }
    /**
     * More's tiles 11 and 12 (0.36): «Сервер» (page_server.js: its line, amber by tileWarn, and its view; when it opens
     * none, the recorder's view) and «О приложении» (page_about.js). A file that did not load: its tile says so.
     */
    moreTiles() {
        const sv = this.serverPage, ab = this.aboutPage;
        let val = '', warn = !sv;
        if (sv) { try { val = sv.tileValue(this) || ''; warn = typeof sv.tileWarn === 'function' && sv.tileWarn(this) === true; } catch (e) { this.ctx.log.warn('page: server tile: ' + e); } }
        const server = { id: 'server', icon: 'server', title: L('Server'), value: sv ? val || L('the link to your own server') : L('did not start'), warn,
            run: () => {
                let done = false;
                try { done = !!(sv && sv.open(this)); } catch (e) { this.ctx.log.warn('page: server open: ' + e); }
                if (!done) this.open({ v: 'rec' });
            } };
        const about = { id: 'about', icon: 'about', title: L('About'), value: ab ? L('versions, the log, all settings') : L('did not start'), warn: !ab,
            run: () => {
                let done = false;
                try { done = !!(ab && ab.open(this)); } catch (e) { this.ctx.log.warn('page: about open: ' + e); }
                if (!done && this.ctx.openSettings) this.ctx.openSettings();
            } };
        return [server, about];
    }

    /** A sub-page's left column: "‹ Back", the title, a hint in grey. */
    subFrame(cv, title, hint) {
        this.backBtn(cv, 16, 56, 252, 64);
        let y = 160;
        this.wrap(cv, title, SZ.name, 252, 'bold').slice(0, 3).forEach((s) => { this.tx(cv, s, 16, y, SZ.name, '#ffffff', { font: 'bold', maxW: 252 }); y += 34; });
        if (hint) this.note(cv, 16, y + 10, hint, 252, { lines: 8 });
    }

    /* ---------------- pieces the views use ---------------- */
    /**
     * Text (y: the baseline), in the page's words as given; o: { font, align, maxW, min, spacing }. Too wide for maxW:
     * smaller, down to min (20, or size if smaller), then cut with "…" (counted in this.cuts).
     */
    tx(cv, s, x, y, size, color, o) {
        o = o || {};
        let str = s == null ? '' : String(s);
        const opt = { font: o.font || 'label', literal: true, spacing: o.spacing || 0, align: o.align };
        let sz = size;
        if (o.maxW > 0 && str) {
            const min = o.min != null ? o.min : Math.min(size, Math.max(20, size - 4));
            while (sz > min && cv.textWidth(str, sz, opt) > o.maxW) sz -= 1;
            if (cv.textWidth(str, sz, opt) > o.maxW) {
                this.cuts++;
                if (this.cutList.length < 40) this.cutList.push(str);
                while (str.length > 1 && cv.textWidth(str + '…', sz, opt) > o.maxW) str = str.slice(0, -1);
                str = str.replace(/\s+$/, '') + '…';
            }
        }
        cv.text(str, x, y, sz, color, opt);
        return cv.textWidth(str, sz, opt);
    }
    /** Words in lines no wider than w. */
    wrap(cv, s, size, w, font) {
        const opt = { font: font || 'label', literal: true };
        const out = [];
        String(s == null ? '' : s).split('\n').forEach((para) => {
            let line = '';
            // a number's thousands ("7 000") stay on one line
            const words = [];
            para.split(' ').forEach((w) => { if (words.length && /\d$/.test(words[words.length - 1]) && /^\d{3}(\D|$)/.test(w)) words[words.length - 1] += ' ' + w; else words.push(w); });
            words.forEach((word) => {
                const t = line ? line + ' ' + word : word;
                if (!line || cv.textWidth(t, size, opt) <= w) line = t;
                else { out.push(line); line = word; }
            });
            if (line || !out.length) out.push(line);
        });
        return out;
    }
    /** A section's name: small, bold, spaced (the text comes upper case from page_text.js). */
    label(cv, x, y, s, w) { this.tx(cv, s, x, y, SZ.label, C.label, { font: 'bold', spacing: 2, maxW: w || 1200, min: 20 }); }
    /** Grey notes, wrapped to w; returns the next line's baseline. o: { lines, color, size } */
    note(cv, x, y, s, w, o) {
        o = o || {};
        const size = o.size || SZ.note;
        const lines = this.wrap(cv, s, size, w).slice(0, o.lines || 6);
        lines.forEach((t, i) => this.tx(cv, t, x, y + i * (size + 6), size, o.color || C.dim, { maxW: w }));
        return y + lines.length * (size + 6);
    }
    glass(cv, x, y, w, h, sel) { glass(cv, x, y, w, h, sel); }
    /** "‹ Back": every view's first place. */
    backBtn(cv, x, y, w, h) {
        cv.roundRect(x, y, w, h, h / 2, '#ffffff14');
        cv.strokeRoundRect(x, y, w, h, h / 2, 1, '#ffffff24');
        chevron(cv, x + 26, y + h / 2, C.text, 9, true);
        this.tx(cv, L('Back'), x + 50, y + h / 2 + 8, SZ.row, C.text, { font: 'bold', maxW: w - 64 });
        cv.target(x, y, w, h, () => this.back(), 'back', h / 2);
    }
    /** A row with a switch; the whole row is the place. */
    toggleRow(cv, x, y, w, text, on, run, key, h) {
        h = h || ROW;
        S.row(cv, x, y, w, h);
        this.tx(cv, text, x + 20, y + h / 2 + 8, SZ.row, C.text, { maxW: w - 140 });
        switchSmall(cv, x + w - 20 - 84, y + (h - 42) / 2, 84, 42, on);
        cv.target(x, y, w, h, run, key, 14);
        return y + h + 8;
    }
    /** A row with its value and a chevron: a list of choices, or another view. */
    pickRow(cv, x, y, w, text, value, run, key, h, o) {
        h = h || ROW; o = o || {};
        S.row(cv, x, y, w, h);
        const vw = value ? Math.min(w * 0.5, cv.textWidth(String(value), SZ.value, { font: 'bold', literal: true })) : 0;
        this.tx(cv, text, x + 20, y + h / 2 + 8, SZ.row, C.text, { maxW: w - 76 - vw - 16 });
        if (value) this.tx(cv, value, x + w - 46, y + h / 2 + 8, SZ.value, o.color || C.value, { align: 'right', font: 'bold', maxW: w * 0.5 });
        chevron(cv, x + w - 24, y + h / 2, C.dim, 8);
        if (run) cv.target(x, y, w, h, run, key, 14);
        return y + h + 8;
    }
    /** A row with a value between - and + (64 x 56 each); down / up null: that way is the end. */
    stepRow(cv, x, y, w, text, value, down, up, key, h) {
        h = h || ROW;
        S.row(cv, x, y, w, h);
        const vw = 150, bx = x + w - 12 - 64, ax = bx - vw - 64, by = y + (h - 56) / 2;
        this.tx(cv, text, x + 20, y + h / 2 + 8, SZ.row, C.text, { maxW: ax - x - 32 });
        stepBtn(cv, ax, by, '-', !!down);
        if (down) cv.target(ax, by, 64, 56, down, 'dn:' + key, 12);
        this.tx(cv, value, ax + 64 + vw / 2, y + h / 2 + 8, SZ.value, C.value, { align: 'center', font: 'bold', maxW: vw - 8 });
        stepBtn(cv, bx, by, '+', !!up);
        if (up) cv.target(bx, by, 64, 56, up, 'up:' + key, 12);
        return y + h + 8;
    }
    /** Chips side by side (52 high); items [{ text, on, run, key }]; o { gap, minW, size, pad }; returns the x after the last. */
    chips(cv, x, y, items, o) {
        o = o || {};
        const size = o.size || 22, pad = o.pad || 36;
        let cx = x;
        items.forEach((it) => {
            const tw = cv.textWidth(String(it.text), size, { font: 'bold', literal: true });
            const w = Math.max(o.minW || 0, tw + pad), h = 52;
            const col = S.chip(cv, cx, y, w, h, it.on);
            this.tx(cv, it.text, cx + w / 2, y + 33 + (size - 22) / 3, size, col, { align: 'center', font: 'bold', maxW: w - 12 });
            if (it.run) cv.target(cx, y, w, h, it.run, it.key, h / 2);
            cx += w + (o.gap || 10);
        });
        return cx;
    }
    /** A button: o { primary, disabled, icon: 'play' | 'stop', size, color } */
    button(cv, x, y, w, h, text, run, key, o) {
        o = o || {};
        const off = !!o.disabled;
        cv.roundRect(x, y, w, h, Math.min(h / 2, 18), off ? '#ffffff0a' : o.primary ? (o.color || C.blue) : '#ffffff17');
        if (!o.primary || off) cv.strokeRoundRect(x, y, w, h, Math.min(h / 2, 18), 1, off ? '#ffffff12' : '#ffffff26');
        const col = off ? '#ffffff40' : '#ffffff';
        let tx = x + w / 2;
        if (o.icon) {
            const ix = x + 30, iy = y + h / 2;
            if (o.icon === 'play') cv.quad([[ix - 8, iy - 12], [ix + 12, iy], [ix + 12, iy], [ix - 8, iy + 12]], col);
            else if (o.icon === 'stop') cv.fillRect(ix - 10, iy - 10, 20, 20, col);
            tx = x + 30 + (w - 30) / 2;
        }
        this.tx(cv, text, tx, y + h / 2 + 8, o.size || SZ.row, col, { align: 'center', font: 'bold', maxW: w - (o.icon ? 64 : 24) });
        if (run && !off) cv.target(x, y, w, h, run, key, Math.min(h / 2, 18));
    }

    /* ---------------- over the view ---------------- */
    /** A list of choices over the view (up to 8): a press on one sets it, a press beside it closes. */
    drawPicker(cv, bottom) {
        const p = this.picker, opts = p.options || [];
        cv.fillRect(0, 36, W, bottom + 20, '#000000b8');
        const w = 720, rh = 60, h = 84 + opts.length * rh, x = (W - w) / 2, y = Math.max(44, (bottom + 40 - h) / 2);
        S.panel(cv, x, y, w, h);
        this.tx(cv, p.title, x + 28, y + 44, 22, C.label, { font: 'bold', spacing: 1, maxW: w - 56 });
        opts.forEach((o, i) => {
            const ry = y + 62 + i * rh, sel = o[0] === p.value;
            if (sel) cv.roundRect(x + 12, ry, w - 24, rh - 4, 12, A(C.blue, 0.35));
            this.tx(cv, o[1], x + 30, ry + 38, SZ.row, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', maxW: w - 110 });
            if (sel) check(cv, x + w - 46, ry + 28, '#ffffff');
            cv.target(x + 12, ry, w - 24, rh - 4, () => { this.picker = null; p.set(o[0]); this.kick(); }, 'pick:' + o[0], 12);
        });
        cv.target(0, 36, W, bottom - 36, () => { this.picker = null; this.kick(); }, 'pick:close');
    }

    /** A question over the view: the answer button, the other one; a press beside it cancels. */
    drawConfirm(cv, bottom) {
        const q = this.confirm, close = () => { this.confirm = null; if (q.onCancel) q.onCancel(); this.kick(); };
        cv.fillRect(0, 36, W, bottom + 20, '#000000b8');
        const w = 760, lines = [];
        (q.lines || []).forEach((s) => this.wrap(cv, s, SZ.row, w - 64).forEach((t) => lines.push(t)));
        const h = 100 + lines.length * 32 + 100, x = (W - w) / 2, y = Math.max(44, (bottom + 40 - h) / 2);
        S.panel(cv, x, y, w, h);
        this.tx(cv, q.title, x + 32, y + 58, SZ.name, '#ffffff', { font: 'bold', maxW: w - 64 });
        lines.forEach((s, i) => this.tx(cv, s, x + 32, y + 104 + i * 32, SZ.row, C.text, { maxW: w - 64 }));
        const bh = 64, by = y + h - bh - 22;
        const yw = Math.max(200, cv.textWidth(q.yes, SZ.row, { font: 'bold', literal: true }) + 60), yx = x + w - 32 - yw;
        this.button(cv, yx, by, yw, bh, q.yes, () => { this.confirm = null; q.run(); this.kick(); }, 'confirm:yes', { primary: true });
        const no = q.no || L('Cancel'), nw = Math.max(180, cv.textWidth(no, SZ.row, { font: 'bold', literal: true }) + 60), nx = yx - 16 - nw;
        this.button(cv, nx, by, nw, bh, no, () => { this.confirm = null; if (q.onNo) q.onNo(); this.kick(); }, 'confirm:no');
        cv.target(0, 36, W, bottom - 36, close, 'confirm:close');
    }
}

/* ---------------- small pieces (the card, ‹ ›, ✓ and More's icons: page_style.js) ---------------- */
/** The card's arrows: a tall button with a big chevron. */
function arrowBtn(cv, x, y, w, h, d) {
    cv.roundRect(x, y, w, h, 14, '#ffffff10');
    cv.strokeRoundRect(x, y, w, h, 14, 1, '#ffffff1a');
    chevron(cv, x + w / 2, y + h / 2, '#ffffff', 18, d < 0);
}
/** The card's on / off switch, 150 x 48, with its word. */
function switchBig(cv, x, y, w, h, on, word, page) {
    cv.roundRect(x, y, w, h, h / 2, on ? C.blue : '#ffffff1f');
    const r = h / 2 - 5;
    cv.circle(on ? x + w - h / 2 : x + h / 2, y + h / 2, r, on ? '#ffffff' : '#c9d1dc');
    const tx = on ? x + (w - h) / 2 + 4 : x + h + (w - h) / 2 - 4;
    page.tx(cv, word, tx, y + h / 2 + 8, 22, on ? '#ffffff' : C.off, { align: 'center', font: 'bold', maxW: w - h - 12 });
}
function switchSmall(cv, x, y, w, h, on) {
    cv.roundRect(x, y, w, h, h / 2, on ? C.blue : '#ffffff1f');
    cv.circle(on ? x + w - h / 2 : x + h / 2, y + h / 2, h / 2 - 5, on ? '#ffffff' : '#c9d1dc');
}
function stepBtn(cv, x, y, sign, live) {
    cv.roundRect(x, y, 64, 56, 12, live ? '#ffffff17' : '#ffffff08');
    const c = live ? C.text : '#ffffff30';
    cv.fillRect(x + 20, y + 26.5, 24, 3, c);
    if (sign === '+') cv.fillRect(x + 30.5, y + 16, 3, 24, c);
}

Page.C = C;
Page.SZ = SZ;
Page.BODY = BODY;
Page.MODES = MODES;
Page.chevron = chevron;
Page.check = check;
module.exports = Page;
