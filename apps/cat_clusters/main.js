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
 * The signal probe (shared/sig_probe.js, 0.31.0): what the car really sends, for the «Сигналы» tab of the developer
 * details and the log's 'sig ...' lines. Made after the trip recorder, in the same pass (its fields join the one
 * subscription per interface; its handlers come last); its lazy group (Light, VSM: new and _optional, lazy_watch.js)
 * waits 15 s and for every watch to settle. The engines hand it their drives' start and end (hud.js onDrive).
 *
 * One clock for the process (shared/car_clock.js, 0.30.0): the local time as the car's cluster shows it (the head unit
 * runs on UTC), read by both engines (ctx.clock: the clock, night colours, holidays), the trip recorder (tz_min) and the
 * page («Машина и единицы»). Made first, in the same pass, so its KombiIF field joins the engines' one subscription.
 *
 * One link to Maps on cluster for the process (shared/woc_ctl.js, 0.32): the page's «Карта» section talks to that app's
 * render (ctl.sock, one owner: held only while the view is seen) and its patch daemon (patch.sock), only on the owner's
 * presses (docs/CONTROL.md). Made with the engines, after them; it does nothing until the page shows the map.
 *
 * One run timer for the process (shared/runs.js, 0.31.0): 0-100 and 80-120 km/h timed on the car's own speed samples
 * by the monotonic clock, made in the same pass (its Vehicle2 field joins the engines' subscription). Both engines read
 * it (ctx.runs: the Drag theme, the card in the cluster's warnings box, the HUD's run card); its conditions at a start
 * come from the cluster's engine (else the HUD's); every finished run goes to the trip recorder's meta (addRun).
 *
 * One link to the owner's server for the process (0.33.0): the trip recorder's store and uploader, made by
 * TripRecorder.uplink() with the arguments the recorder always gave them, before the recorder, which gets them; the
 * cameras (next) add their job to the same uploader. Should the recorder not start, the link still runs when data/rec
 * is there from before. One position service (shared/position.js, 0.33.0): made in the same pass, before the recorder
 * starts (its snapshot of the GPS watch breakers), and idle until it is wanted.
 *
 * One camera service for the process (shared/cams.js, 0.33.0): made after the recorder and the position, before the
 * signal probe, in the same pass (its Vehicle2 field joins the engines' subscription); started after the engines (the
 * base from the flash or the built-in one, the position wanted and the link's job only while «Камеры: предупреждать»
 * is on). What the driver sees of them (shared/cams_show.js, 0.33.0): one model for the cluster's warnings box, Track's map
 * head, the HUD (our own layout's directions window, or the file shared/hud_extras.js writes for Maps on cluster's HUD
 * card), made right after the service with the same hub-free hooks (the car's lever, the demos, the cluster's waze.js,
 * the HUD engine's window), given to both engines (hud.cams) and the page (page.cams); its timer only while «Камеры:
 * предупреждать» is on; both engines' drives go to it as to the probe (one line «cams trip:» a drive); at the exit the
 * file goes.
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
            'bmwAlerts', 'keepStrip', 'cameraNotch', 'nightDim', 'badge', 'badgeBMW', 'mapNight', 'gBall',   // gBall: 0.34.0, Track's G-ball (c_gBall)
            'inSportInd'],                 // 0.36.0: SPORT INDIVIDUAL's own theme (c_inSportInd, "same": SPORT's)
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
    'gFlipLong', 'gRange', 'gTrail', 'autoStart', 'demo',
    // 0.33.0, the speed cameras (shared/cams.js, shared/cams_show.js; hud.js rebuilds nothing on them)
    'camsOn', 'camsWhere', 'camsFixed', 'camsRed', 'camsAvg', 'camsMobile', 'camsWarn', 'camsTol'];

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
        look: { name: 'Layouts', style: 'cards', tags: { daily: 'gear · clock · oil', sport: 'rev bar · temps · boost', redline: 'shift lights · shift score', minimal: 'round BMW speed', shiftonly: 'lights · gear', boost: 'boost · peak', warmup: 'oil · coolant · intake', track: 'lights · G-meter', cruise: 'range · trip', retro: 'amber digital', mview: 'rev band · km/h', vector: 'lights · now playing', auto: 'cold oil · lights at full throttle · runs · tyres' } },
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
 * The ctx an engine gets: hud.js reads only log, settings, signals, spec (config, id), dataDir, clock (the process's
 * car_clock.js, or null) and runs (the process's shared/runs.js, or null) from it, so the screens (ui, display, loop)
 * stay out and the same works from background() and start(). spec.id is the engine's hello name (hud.js _clientAt and
 * the layer status match in _stallsFromStatus read it from here); spec.config is the shared config with the engine's
 * own block (config.cluster or config.hud) laid over it.
 */
function engineCtx(base, id, settings, signals, clock, runs) {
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
        runs: runs || null,
    };
}

let engines = null;
/** The signal probe (shared/sig_probe.js, 0.31.0), made with the engines; null when it did not start (the tab says so). */
let probe = null;
/** The car's clock (shared/car_clock.js), one for the process; null when it did not start (the clocks show --:--). */
let clock = null;
/** The trip recorder «Самописец» (shared/recorder.js), made with the engines; null when it did not start. */
let recorder = null;
/** The link (0.33.0): { store, up } from TripRecorder.uplink(), the recorder's and the cameras'; null when not made. */
let link = null;
/** The car's position (shared/position.js, 0.33.0), made with the engines, idle until wanted; null when it did not start. */
let position = null;
/** The speed cameras (shared/cams.js, 0.33.0), made with the engines; null when they did not start. */
let cams = null;
/** What the driver sees of them (shared/cams_show.js, 0.33.0) and its HUD file's writer (shared/hud_extras.js); null: none. */
let camsShow = null;
let hudExtras = null;
/** The run timer (shared/runs.js), one for the process, made with the engines; null when it did not start (Drag: 0.00). */
let runs = null;
/** Maps on cluster's link (shared/woc_ctl.js, 0.32) for the page's «Карта»; null when it did not start (the card says so). */
let woc = null;
/** 0.36: the Store's updater link (shared/store_link.js) for «Карта › Ещё»'s update of Maps on cluster; null: none. */
let updater = null;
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
    // the run timer, in this same pass (its Vehicle2 field joins the engines' subscription); required here, not at the
    // top: a broken module never stops the engines (the Drag theme shows 0.00 without it). Its own log lines start
    // with 'sig run', untagged.
    try {
        const Runs = require('./runs');
        runs = new Runs({ hub, settings: base.settings, dataDir: base.dataDir, log: base.log });
        if (runs.broken) { base.log.error('[runs] the run timer failed to start'); runs = null; }
    } catch (err) {
        base.log.error('[runs] the run timer failed to start: ' + (err && err.stack || err));
        runs = null;
    }
    engines = ORDER.map((id) => {
        const e = ENGINES[id];
        const settings = new SettingsView(base.settings, { prefix: e.prefix, own: e.own, shared: SHARED });
        const ctx = engineCtx(base, id, settings, hub, clock, runs);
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
        // the link first (store and uploader, as the recorder makes them), then the recorder with it
        if (typeof TripRecorder.uplink === 'function') {
            link = TripRecorder.uplink({ dataDir: base.dataDir, spec: base.spec, log: tagged(base.log, '[rec]'), Uploader, tripOpen: () => !!(recorder && recorder.trip) });
        }
        recorder = new TripRecorder({ hub, settings: base.settings, log: tagged(base.log, '[rec]'), dataDir: base.dataDir, spec: base.spec, Uploader, clock,
            store: link && link.store ? link.store : undefined, uplink: link && link.up ? link.up : undefined });
        if (recorder.broken) {
            // its constructor caught and logged why; the page then shows «не запустился»
            base.log.error('[rec] recorder failed to start');
            recorder = null;
        } else {
            const hooks = recorder.hooks();
            engines.forEach((en) => { if (en.hud) en.hud.recHooks = hooks; });
            // the route's next turn for the turn columns (0.36): the same status as the cameras' route gate
            if (typeof recorder.setTurnSource === 'function') recorder.setTurnSource(() => { const h = engines[0] && engines[0].hud; return h && h.waze ? h.waze.turnNow() : null; });
        }
    } catch (err) {
        base.log.error('[rec] recorder failed to start: ' + (err && err.stack || err));
        recorder = null;
    }
    // the car's position (shared/position.js, 0.33.0): in this same pass, before the recorder starts (its snapshot of
    // both GPS watch breakers sees an old data/rec/.newwatch before the recorder removes it); it watches nothing until
    // it is wanted. Required here, not at the top: a broken module never stops the engines.
    try {
        const Position = require('./position');
        // «Проверить снова»'s native step waits for the car parked (the engines' own rule: the real lever in P, or no lever
        // and under 3 km/h; alerts_demo.js parkedWhy)
        const parked = () => {
            const h = (engines[0] && engines[0].hud) || (engines[1] && engines[1].hud) || null;
            const d = h && (h.camsDemo || h.alertsDemo);
            return d && typeof d.parkedWhy === 'function' ? d.parkedWhy() === null : false;
        };
        position = new Position({ hub, dataDir: base.dataDir, version: (base.spec && base.spec.version) || '', log: tagged(base.log, '[cams]'),
            LazyWatch: require('./lazy_watch'), RecSignals: require('./rec_signals'), parked });
        if (position.broken) { base.log.error('[cams] the position service failed to start'); position = null; } else {
            const ps = position;
            process.on('exit', () => { try { ps.stop(); } catch (err) { /* exiting anyway */ } });
        }
    } catch (err) {
        base.log.error('[cams] the position service failed to start: ' + (err && err.stack || err));
        position = null;
    }
    // the speed cameras (shared/cams.js, 0.33.0): in this same pass, after the recorder and the position, before the
    // probe (its Vehicle2 field joins the engines' one subscription); nothing on disk, no timer until start() below.
    // Required here, not at the top: a broken module never stops the engines.
    try {
        const Cams = require('./cams');
        // the route's next turn for the matcher's route gate (0.36): Maps on cluster's status, the cluster's waze.js
        cams = new Cams({ hub, settings: base.settings, dataDir: base.dataDir, appDir: __dirname, version: (base.spec && base.spec.version) || '',
            log: tagged(base.log, '[cams]'), position, uplink: link && link.up ? link.up : null, countries: require('./cams_countries'),
            route: () => { const h = engines[0] && engines[0].hud; return h && h.waze ? h.waze.turnNow() : null; } });
        if (cams.broken) { base.log.error('[cams] the camera service failed to start'); cams = null; }
    } catch (err) {
        base.log.error('[cams] the camera service failed to start: ' + (err && err.stack || err));
        cams = null;
    }
    // what the driver sees of the cameras (shared/cams_show.js) and the file for Maps on cluster's HUD card
    // (shared/hud_extras.js): made here, idle until started after the engines; required here, never at the top
    try {
        const HudExtras = require('./hud_extras');
        hudExtras = new HudExtras({ log: tagged(base.log, '[cams]') });
    } catch (err) {
        base.log.error('[cams] the HUD file did not load: ' + (err && err.stack || err));
        hudExtras = null;
    }
    try {
        const CamsShow = require('./cams_show');
        const eng = (i) => (engines[i] && engines[i].hud) || null;
        camsShow = new CamsShow({ cams, settings: base.settings, log: tagged(base.log, '[cams]'), extras: hudExtras, hooks: {
            // the real car's lever (never the drive demo's), any demo playing (no camera then), Maps on cluster's
            // status (the cluster's waze.js), whether our own HUD's directions window can carry it
            stage: () => { const h = eng(0) || eng(1); return h && h.demo && h.demo.real && h.demo.real.live ? h.demo.real.live.stage : undefined; },
            demo: () => [eng(0), eng(1)].some((h) => !!h && ((h.demoPlaying && h.demoPlaying()) || (h.alertsDemoPlaying && h.alertsDemoPlaying()) || (h.camsDemoPlaying && h.camsDemoPlaying()))),
            waze: () => { const h = eng(0); return h && h.waze ? h.waze : null; },
            hud: () => { const h = eng(1); return h && typeof h.camsCanShow === 'function' ? h.camsCanShow() : null; },
        } });
    } catch (err) {
        base.log.error('[cams] the cameras\' display failed to start: ' + (err && err.stack || err));
        camsShow = null;
    }
    // the signal probe (shared/sig_probe.js): after the recorder, in this same synchronous pass, so its fields join the
    // one subscription per interface and its handlers come last. Required here, not at the top: a broken probe never
    // stops the engines. Its log lines start with 'sig ' (the plain log, no tag in front).
    try {
        const SigProbe = require('./sig_probe');
        probe = new SigProbe({ hub, settings: base.settings, dataDir: base.dataDir, version: (base.spec && base.spec.version) || '', log: base.log,
            modeName: HudApp.driveModeLabel });   // 0.36.0: the drive mode row's name beside the raw value
        if (probe.broken) { base.log.error('[sig] signal probe failed to start'); probe = null; }
    } catch (err) {
        base.log.error('[sig] signal probe failed to start: ' + (err && err.stack || err));
        probe = null;
    }
    const cluster = engines[0].hud, hud = engines[1].hud;
    // the cameras for the engines: the cluster's warnings box, Track's map head, the HUD's window (cams_show.js)
    engines.forEach((en) => { if (en.hud) en.hud.cams = camsShow; });
    // one engine-unit poller for both: the diagnostic link turns a request away while another is out, so two would
    // keep delaying each other. The cluster's asks for whatever either shows and hands both the values (hud.js _startDme).
    if (cluster && hud) { cluster.dmePeers = [hud]; hud.dmeOff = true; }
    // a real BMW warning (the cluster's to see) stops the drive demo on both displays (hud.js _tick)
    if (cluster && hud) cluster.demoPeers = [hud];
    // each engine's drives (hud.js _trip, DriveSpan) to the probe and to the cameras' display: each keeps one trip open,
    // the other engine's same event is the same trip (0.33.0: also without the probe)
    engines.forEach((en) => { if ((probe || camsShow) && en.hud) en.hud.onDrive = (ev) => { if (probe) probe.drive(ev); if (camsShow) camsShow.drive(ev); }; });
    // Maps on cluster's own next turn (its status file, read by the cluster's waze.js) for the HUD's nav widget too,
    // while BMW's guidance lists none (hud.js _wocTurn)
    if (cluster && hud) hud.wocPeer = cluster;
    // 0.34 smart HUD: Maps on cluster's status (the cluster's waze.js) tells the HUD engine at once when its HUD map comes or
    // goes (hud.js _wocCheck); the signal probe's full-load stabs for the HUD's Auto layout (hud.js loadPeer)
    if (cluster && hud && cluster.waze) cluster.waze.onHud = () => { if (hud.wocPeer) hud._guard('smart HUD', () => hud._wocCheck()); };
    if (hud && probe) hud.loadPeer = probe;
    // the run timer: the drive at a start from the cluster's engine (else the HUD's; the drive demo's mode is not the
    // car's: its kept one), every finished run to the trip recorder's meta, its timer gone at the exit
    if (runs) {
        try {
            runs.conditions = () => {
                const h = (engines[0] && engines[0].hud) || (engines[1] && engines[1].hud);
                if (!h) return null;
                const keep = h.demoKeep, live = (h.car && h.car.live) || {};
                return { mode: keep ? keep.mode : h.driveMode, phev: keep ? keep.phev : h.drivePhev, prog: h.program || null,
                    gear: live.gear, amb: h.ambient, oil: live.oil };
            };
            runs.onRun((r) => { if (recorder) recorder.addRun(r); });
            const rn = runs;
            process.on('exit', () => { try { rn.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) { base.log.error('[runs] ' + (err && err.stack || err)); }
    }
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
    // the probe's timers and its lazy group (after the engines started); a trip still open gets its summary at the exit
    if (probe) {
        try {
            probe.start();
            const sig = probe;
            process.on('exit', () => { try { sig.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            base.log.error('[sig] signal probe failed to start: ' + (err && err.stack || err));
            // onDrive stays (the cameras' display): its call to the probe goes quiet by itself
            probe = null;
            if (engines[1].hud) engines[1].hud.loadPeer = null;       // 0.34: the Auto layout's lights without the probe: none
        }
    }
    // Maps on cluster's link for the page's «Карта» (shared/woc_ctl.js, 0.32): made once here, idle until the page shows the
    // map (no socket, no timer, no file read before that). Required here, not at the top: a broken module never stops
    // the engines. The car's speed for its «parked» rule comes through the hub (read every second only while a «Карта»
    // view is seen); the lever and the gear from the engine's real Car (never the drive demo's); its log lines start
    // with 'map: ', untagged.
    try {
        const WocCtl = require('./woc_ctl');
        const eng = () => (engines[0] && engines[0].hud) || (engines[1] && engines[1].hud) || null;
        const real = () => { const h = eng(); return h && h.demo && h.demo.real && h.demo.real.live ? h.demo.real.live : null; };
        woc = new WocCtl({
            log: base.log, hub,
            waze: () => { const c = engines[0] && engines[0].hud; return c && c.waze ? c.waze : null; },
            motion: {
                demo: () => { const h = eng(); if (!h) return false; const d = h.car && h.car.data ? h.car.data() : null; return !!(d && d.demo) || !!(h.demoPlaying && h.demoPlaying()); },
                stage: () => { const r = real(); return r ? r.stage : undefined; },
                gear: () => { const r = real(); return r ? r.gear : undefined; },
            },
        });
        const wc = woc;
        process.on('exit', () => { try { wc.close(); } catch (err) { /* exiting anyway */ } });
    } catch (err) {
        base.log.error('[map] the map link failed to start: ' + (err && err.stack || err));
        woc = null;
    }
    // 0.36: the Store's updater for one request, Maps on cluster's update, on the owner's press only, parked by the map
    // link's rule (shared/store_link.js); idle until «Карта › Ещё» shows, its log lines start with 'store: '
    if (woc) {
        try {
            const StoreLink = require('./store_link');
            const wc = woc;
            updater = new StoreLink({ log: base.log, parked: () => wc.parked(), app: { id: (base.spec && base.spec.id) || 'cat_clusters', version: (base.spec && base.spec.version) || '' } });
            const up = updater;
            process.on('exit', () => { try { up.close(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            base.log.error('[map] the Store link failed to start: ' + (err && err.stack || err));
            updater = null;
        }
    }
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
    // no recorder (not made, or its start failed): the link still runs when data/rec is there from before (a server
    // set, segments waiting); stopped at the exit
    if (!recorder && link && link.store && link.up) {
        try {
            let had = false;
            try { had = typeof link.store.dir === 'string' && fs.existsSync(link.store.dir); } catch (err) { had = false; }
            if (had) {
                link.store.start();
                link.up.start();
                const up = link.up;
                process.on('exit', () => { try { up.stop(); } catch (err) { /* exiting anyway */ } });
            }
        } catch (err) { base.log.error('[rec] the link failed to start: ' + (err && err.stack || err)); }
    }
    // the cameras, after the engines and the link: the base, the position wanted and the job (only while camsOn)
    if (cams) {
        try {
            cams.start();
            const cm = cams;
            process.on('exit', () => { try { cm.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            base.log.error('[cams] the camera service failed to start: ' + (err && err.stack || err));
            if (camsShow) camsShow.cams = null;
            cams = null;
        }
    }
    // the cameras' display after the service: its timer while camsOn, the drive's line and the file at the exit
    if (camsShow) {
        try {
            camsShow.start();
            const cs = camsShow;
            process.on('exit', () => { try { cs.stop(); } catch (err) { /* exiting anyway */ } });
        } catch (err) {
            base.log.error('[cams] the cameras\' display failed to start: ' + (err && err.stack || err));
            engines.forEach((en) => { if (en.hud) en.hud.cams = null; });
            camsShow = null;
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
        // recorder: «Ещё › Самописец» (null when it did not start: the tile then says so); clock: «Машина и единицы»;
        // sig: the developer details' «Сигналы» tab (null: it says the probe did not start); woc: «Карта» (Maps on
        // cluster's sockets, null: the card says it has no link); cams: the speed cameras' display (cams_show.js: the
        // card «Камеры», its views, «Подробности»; null: «не запустились»), set before start(); updater (0.36): «Карта ›
        // Ещё»'s update of Maps on cluster through the Store (null: the row is not there), set before start() as well
        const page = new Page(ctx, list, { recorder, clock, sig: probe, woc });
        page.cams = camsShow;
        page.updater = updater;
        page.start();
    },
});
