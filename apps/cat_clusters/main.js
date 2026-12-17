'use strict';
/**
 * Cat Clusters: redraws the iDrive 7 instrument cluster (the 1920x720 "panel" target) in a theme and puts custom
 * widgets on the windshield HUD (the "hud" target: 800x480 on G-series cars, 480x240 on F-series cars with the HUD
 * Mid 1.5, as cluster-render's hello says; docs/F_SERIES_HUD.md), both through cluster-render. It replaces Cluster
 * Themes RU and HUD Widgets RU: the same engine (shared/hud.js) runs twice in this one process, once per display.
 *
 * The center screen is the app's own page (shared/page.js, a canvas screen) with a Cluster / HUD switch: the themes
 * and layouts with their pictures, which drive mode shows which, and each display's settings. Each choice is saved in
 * the app's data/settings.json by the kit; the engines listen and redraw at once. They keep running after the page is
 * closed (OAP apps stay up in the background), so the page is only needed for changes. The kit's own settings list
 * stays one tap away (the bar's All settings).
 *
 * One settings store, one view of it per engine (shared/settings_view.js): the cluster's own settings are saved as
 * c_<key>, the HUD's as h_<key>, the ones both use (units, clock, redline...) under their plain names. Each engine sees
 * its own and the shared ones under the plain names hud.js has always read, so 'hudLayout' is its own display's
 * choice, the other display's keys don't exist for it, and a change to one display's setting rebuilds only that one.
 * A key no longer in app.json (0.30.0: timeZone) is in neither list: the engines never see it, the kit keeps it in
 * settings.json as it was (a step back to an older version finds it). Hidden ones (tempUnits, pressureUnits, powerUnits,
 * demo: no row) are still read.
 *
 * One clock for the process (shared/car_clock.js, 0.30.0): the local time as the car's cluster shows it (the head unit
 * runs on UTC), read by both engines (ctx.clock: the clock, night colours, holidays), the trip recorder (tz_min) and the
 * page («Машина и единицы»). Made first, in the same pass, so its KombiIF field joins the engines' one subscription.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const HudApp = require('./hud');
const Page = require('./page');
const SettingsView = require('./settings_view');
const SignalHub = require('./signal_hub');

/**
 * The two engines. prefix: how the store names its own settings. dir: its data folder under data/ (slots, runs,
 * shift learning, screen memo, layout overrides: the same file names in both, so never one folder). hello: the name
 * its connections give cluster-render; each engine its own, so cluster-render's loss guard sees two apps as it did
 * before the merge and a HUD that upsets the cluster never takes the cluster theme with it into quarantine (all of one
 * engine's connections keep one name, so a display goes and comes back whole).
 */
const ENGINES = {
    cluster: {
        name: 'Cluster', prefix: 'c_', dir: 'panel', hello: 'cat_clusters', tag: '[cluster]',
        own: ['on', 'hudLayout', 'byMode', 'inComfort', 'inSport', 'inEco', 'inHybrid', 'inElectric', 'showBoost', 'mapInTheme',
            'bmwAlerts', 'keepStrip', 'cameraNotch', 'nightDim', 'badge', 'badgeBMW', 'mapNight'],
    },
    hud: {
        name: 'HUD', prefix: 'h_', dir: 'hud', hello: 'cat_clusters_hud', tag: '[hud]',
        own: ['on', 'hudLayout', 'byMode', 'inComfort', 'inSport', 'inEco', 'hudTheme', 'dayTheme', 'showClock', 'showOil',
            'showCoolant', 'showBoost', 'navDirections', 'hudX', 'hudY', 'hudScale'],
    },
};
const ORDER = ['cluster', 'hud'];   // the page's order; the cluster also starts first and polls the engine unit for both
/** The settings both engines read, stored without a prefix (app.json lists them after the two blocks). */
const SHARED = ['units', 'tempUnits', 'pressureUnits', 'powerUnits', 'clock', 'tankLitres', 'engineNm', 'engineKw', 'redline',
    'shiftBefore', 'coldGuard', 'shiftCue', 'smartTemps', 'holiday', 'warnOil', 'warnCoolant', 'warnBoost', 'gFlipLat',
    'gFlipLong', 'gRange', 'gTrail', 'autoStart', 'demo'];

/** What each section of the page shows (page.js reads it as this.cfg), as the two apps had it. */
const CFG = {
    cluster: {
        what: 'cluster',
        look: { name: 'Themes', style: 'hero', tags: { gt3: 'race dash', m: 'M8 style', mview: 'M3 / M5 look', vector: 'music panel', sport: 'Live Cockpit', minimal: 'just the speed', track: 'tyres + temps', drag: '0-60 timer', rally: 'rev arc · G-meter', retro80s: '80s digital', cruise: 'calm · trip', dyno: 'safety tiles', ribbon: 'calm · holidays' } },
        tabs: ['look', 'readouts', 'badge', 'map', 'alerts', 'gmeter', 'settings'],
        // the drive mode check's candidates app.json listens to (issue #8; shared/hud.js modeDiagLines)
        modeCheck: ['HMI', 'MDrive', 'Engine', 'Sport2'],
    },
    hud: {
        what: 'HUD',
        look: { name: 'Layouts', style: 'cards', tags: { daily: 'gear · clock · oil', sport: 'rev bar · temps · boost', redline: 'shift lights · shift score', minimal: 'round BMW speed', shiftonly: 'lights · gear', boost: 'boost · peak', warmup: 'oil · coolant · intake', track: 'lights · G-meter', cruise: 'range · trip', retro: 'amber digital', mview: 'rev band · km/h', vector: 'lights · now playing' } },
        tabs: ['look', 'readouts', 'position', 'colours', 'alerts', 'gmeter', 'settings'],
        // Engine too: the merged manifest has FES statusVehicleDynamicEngine, which only the cluster app had
        modeCheck: ['HMI', 'MDrive', 'Engine', 'Sport2'],
    },
};

/** The app's log with the engine's tag in front: both engines write one data/cat_clusters.log, with the same layout names. */
function tagged(log, tag) {
    const out = {};
    ['error', 'warn', 'info', 'debug'].forEach((lvl) => {
        out[lvl] = (...a) => (log[lvl] || log.info).apply(log, [tag].concat(a));
    });
    return out;
}

/** One folder level (Node 8 has no recursive mkdir). Not fatal: the engine copes without its files (host preview). */
function mkdirOne(dir, log) {
    try { fs.mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') log.warn('cannot make ' + dir + ': ' + (e && e.message || e)); }
}

/**
 * The ctx an engine gets: hud.js reads only log, settings, signals, spec (config, id), dataDir and clock (the process's
 * car_clock.js, or null) from it, so the screens (ui, display, loop) stay out and the same works from background() and
 * start(). spec.id is the engine's hello name (hud.js _clientAt and the layer status match in _stallsFromStatus read it
 * from here); spec.config is the shared config with the engine's own block (config.cluster or config.hud) laid over it.
 */
function engineCtx(base, id, settings, signals, clock) {
    const e = ENGINES[id];
    const all = (base.spec && base.spec.config) || {};
    const config = {};
    Object.keys(all).forEach((k) => { if (!ENGINES[k]) config[k] = all[k]; });
    Object.assign(config, all[id]);
    return {
        log: tagged(base.log, e.tag),
        settings,
        signals,
        spec: Object.assign({}, base.spec, { id: e.hello, config }),
        dataDir: path.join(base.dataDir, e.dir),
        clock: clock || null,
    };
}

let engines = null;
/** The car's clock (shared/car_clock.js), one for the process; null when it did not start (the clocks show --:--). */
let clock = null;
/** The trip recorder «Самописец» (shared/recorder.js), made with the engines; null when it did not start. */
let recorder = null;
/**
 * Both engines, made once per process: by background() when the car starts the app (app.json "autostart"), or by
 * start() when it was opened first. Returns [{ id, name, hud, settings, cfg }] in ORDER for the page; hud is null for
 * an engine that failed, and the other one draws on (an exit here would count as a crash on the car, and a second
 * one uninstalls the app). The trip recorder is made in the same pass, and never stops the engines when it fails.
 */
function startEngines(base) {
    if (engines) return engines;
    // one SOME/IP subscription per interface for the process: both engines' Cars are made in this one synchronous
    // pass, and the hub subscribes once for all the fields they asked for (shared/signal_hub.js)
    const hub = new SignalHub(base.signals, base.log);
    mkdirOne(base.dataDir, base.log);
    // the car's clock first, in this same pass (its KombiIF field joins the engines' subscription); required here, not
    // at the top: a broken clock module must never stop the engines (they show --:-- without it). It reads the raw
    // store (the "timeZone" an owner set by hand before 0.30.0 is no setting any more) and keeps data/clock.json.
    try {
        const CarClock = require('./car_clock');
        clock = new CarClock({ hub, settings: base.settings, dataDir: base.dataDir, log: tagged(base.log, '[clock]') });
        if (clock.broken) { base.log.error('[clock] the car\'s clock failed to start'); clock = null; }
    } catch (err) {
        base.log.error('[clock] the car\'s clock failed to start: ' + (err && err.stack || err));
        clock = null;
    }
    engines = ORDER.map((id) => {
        const e = ENGINES[id];
        const settings = new SettingsView(base.settings, { prefix: e.prefix, own: e.own, shared: SHARED });
        const ctx = engineCtx(base, id, settings, hub, clock);
        let hud = null;
        try {
            mkdirOne(ctx.dataDir, ctx.log);
            hud = new HudApp(ctx);
        } catch (err) {
            ctx.log.error(e.name + ' failed to start: ' + (err && err.stack || err));
        }
        return { id, name: e.name, hud, settings, cfg: Object.assign({ title: base.spec.title }, CFG[id]) };
    });
    // the trip recorder (shared/recorder.js): made in this same synchronous pass, so its fields join the engines' one
    // subscription per interface (signal_hub.js: the real watch starts on setImmediate). Required here, not at the
    // top: a broken recorder module must never stop the engines. Its engine-unit values come through the hooks of
    // whichever engine polls the unit (hud.js _startDme). Off by default (the setting "recOn"): then it stays idle.
    try {
        const TripRecorder = require('./recorder');
        let Uploader = null;
        try { Uploader = require('./rec_upload'); } catch (err) { base.log.error('[rec] uploader not loaded: ' + (err && err.stack || err)); }
        recorder = new TripRecorder({ hub, settings: base.settings, log: tagged(base.log, '[rec]'), dataDir: base.dataDir, spec: base.spec, Uploader, clock });
        if (recorder.broken) {
            // its constructor caught and logged why; the page then shows «не запустился»
            base.log.error('[rec] recorder failed to start');
            recorder = null;
        } else {
            const hooks = recorder.hooks();
            engines.forEach((en) => { if (en.hud) en.hud.recHooks = hooks; });
        }
    } catch (err) {
        base.log.error('[rec] recorder failed to start: ' + (err && err.stack || err));
        recorder = null;
    }
    const cluster = engines[0].hud, hud = engines[1].hud;
    // one engine-unit poller for both: the diagnostic link turns a request away while another is out, so two would
    // keep delaying each other. The cluster's asks for whatever either shows and hands both the values (hud.js _startDme).
    if (cluster && hud) { cluster.dmePeers = [hud]; hud.dmeOff = true; }
    // a real BMW warning (the cluster's to see) stops the drive demo on both displays (hud.js _tick)
    if (cluster && hud) cluster.demoPeers = [hud];
    // Maps on cluster's own next turn (its status file, read by the cluster's waze.js) for the HUD's nav widget too,
    // while BMW's guidance lists none (hud.js _wocTurn)
    if (cluster && hud) hud.wocPeer = cluster;
    engines.forEach((en) => {
        if (!en.hud) return;
        const log = en.hud.log;
        try {
            en.hud.start();
            const app = en.hud;
            process.on('exit', () => { try { app.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            log.error(en.name + ' failed to start: ' + (err && err.stack || err));
            try { en.hud.stop(); } catch (x) { /* half started */ }
            en.hud = null;
            // the cluster's start failed before the HUD's: the HUD asks the engine unit itself then
            if (en.id === 'cluster' && engines[1].hud) { engines[1].hud.dmeOff = false; engines[1].hud.dmePeers = []; }
            if (en.id === 'hud' && engines[0].hud) engines[0].hud.demoPeers = [];
            if (en.id === 'cluster' && engines[1].hud) engines[1].hud.wocPeer = null;
        }
    });
    // after the engines: the recorder's timer and store (only while "recOn" is on); its open segment is written
    // synchronously at the process's exit
    if (recorder) {
        try {
            recorder.start();
            const rec = recorder;
            process.on('exit', () => { try { rec.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            base.log.error('[rec] recorder failed to start: ' + (err && err.stack || err));
            engines.forEach((en) => { if (en.hud) en.hud.recHooks = null; });
            recorder = null;
        }
    }
    return engines;
}

mgu.run({
    background(bg) {
        // "Start with the car" off: nothing drawn until the app is opened (start() then starts the engines)
        if (bg.settings.get('autoStart') === false) { bg.log.info('Start with the car is off: waiting to be opened'); return null; }
        return startEngines(bg);
    },
    start(ctx) {
        const list = ctx.background || startEngines(ctx);
        if (!list.some((en) => en.hud)) return;
        // the page drops an engine that failed: with one left it shows that one without the Cluster / HUD switch.
        // recorder: «Ещё › Самописец» (null when it did not start: the tile then says so); clock: «Машина и единицы»
        new Page(ctx, list, { recorder, clock }).start();
    },
});
