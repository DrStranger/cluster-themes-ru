'use strict';
/**
 * Bench launcher: runs the BUILT app (dist/<id>, made by kit/tools/build.py, the
 * same build the Store runs on the car) inside the kit's stubbed head unit (kit/tools/hu-stub.js,
 * live mode). No BMW SDK, no SOME/IP:
 *
 *  - The center-screen page is hu-stub's fake RHMI. A setting from the bench panel is sent the way
 *    the car's HMI sends it: an 'action' on the SET_<KEY> component (the drop-down's row, or a
 *    checkbox press), so the kit's own wireSettings() handles it and saves bench/.data/<id>/settings.json.
 *  - The status row (ctx.ui.text('STATUS', ...)) is reported to the page.
 *  - Manual signals go in as RAW SOME/IP values through hu.feed, the scaling car.js undoes on the
 *    car; the FES boost field too. Demo mode is the kit's sim.js (the "demo" setting). The cluster's time
 *    (KombiIF statusShowTimeDate) is the Mac's local time, so the clocks follow it (shared/car_clock.js).
 *  - HUD_CLUSTER_SOCKET points hud.js at the bench's fake cluster-render socket.
 *
 * Cat Clusters Studio (bench/studio/API.md §7, §8), all bench only: every HudApp engine is kept (the cluster and the
 * HUD), and each one reports itself (engineUp), what it drew after every rebuild (engineReport: layers per connection,
 * sheets, pixel memory, what is shown or hidden now) and, every 250 ms, what is hidden now (visible). The studio can
 * force night (sun.isNight, not the clock), show a my_* layout or an in-memory draft over the settings' choice (checked
 * by the engine's own Layouts._validate first), hold the HUD at its layout's own place while it is edited, patch the
 * manual values (with waves evaluated here every 50 ms), and start the demo or the shift-light test on both engines
 * with the speed held at 0. No car code is changed: the engine class is wrapped as it is loaded.
 *
 * BMW's warnings on the cluster (bench only): BENCH_FAKE_ALERT=<name> (or the IPC message fakeAlert, POST
 * /api/bench/alert) shows one fixed notification in the cluster theme, without the demo and without the DEMO tag, for
 * a layout's screenshots: collision, prewarning, pedestrian, animal, cross, cross_right (the longest title), wheel,
 * evade, takeover, cc_amber, cc_red, or a step id of shared/alerts_demo.js; off / none / '' clears it. It sits behind a
 * real one (the studio's «Предупреждение» toggle) and behind the BMW warnings demo, and touches no signal. The IPC
 * message alertsDemo { play, at (s), step (index or id), hold } starts or stops the demo itself on the cluster engine;
 * hold parks the car for it (speed 0 and the lever at P, as the demo needs: alerts_demo.js) and the reply's at is where
 * it really started (clamped to 0-58 s).
 *
 * The speed camera (0.33.0, bench only): BENCH_FAKE_CAM=<preset> (or the IPC message fakeCam, POST /api/bench/cam) puts one
 * camera into the app's own camera service (its status(), shared/cams.js §3.1, as the core would give it) and drives
 * past the lever (the cameras show nothing in P), so the cluster's box, Track's map head and the HUD show what
 * shared/cams_show.js makes of it: point_n, point_a, point_r (60 at 56, 64, 72 km/h, 350 m), nolimit, red_light,
 * avg_ahead, avg_n, avg_r (inside a section), zone_ahead, zone (a stretch), circle (inside a zone's circle), mobile,
 * unofficial, estimate, ticket; off / none / '' clears it. Nothing of it is in the app.
 *
 * The HUD's size comes from cluster-render's hello (the F40's is 480x240, docs/F_SERIES_HUD.md): an engine reports
 * its size, its design size and where its layout came from (design, hand-made "@WxH", or fitted), a draft for
 * another size than the design's carries "size" and is served by the engine's loadSized, and the studio asks the
 * engine how it resolves a theme at the size now (IPC resolve). Engines from before 0.25.0 have none of that: they
 * report their fixed size and the design source.
 *
 * Run by bench/server.js as a forked child: node bench/run-app.js <stage dir> <data dir>
 * Node 8.16.2 compatible (the car's Node; .cache/node8 when it exists): no ?., ??, object spread, catch without a
 * binding, flat, Object.fromEntries, Promise finally, mkdirSync recursive, trimStart, global URL or class fields.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const stage = process.argv[2], dataDir = process.argv[3];
if (!stage || !dataDir) { console.error('usage: run-app.js <dist/<id>> <data dir>'); process.exit(2); }

const send = (m) => { if (process.connected) process.send(m); };
const fmt = (a) => a.map((x) => (x && x.stack) ? x.stack : (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ');
const tag = '[' + path.basename(stage) + '] ';
const log = {
    info: (...a) => console.log(tag + fmt(a)),
    warn: (...a) => console.warn(tag + 'WARN ' + fmt(a)),
    error: (...a) => console.warn(tag + 'ERROR ' + fmt(a)),
    debug: () => {},
};
// As on the car, an uncaught exception ends the app (kit/mgu.js): the bench shows the exit.
process.on('uncaughtException', (e) => { log.error('uncaught (the car would exit the app here): ' + (e && e.stack || e)); process.exit(1); });

try { fs.mkdirSync(dataDir); } catch (e) { /* there */ }
const { headUnit } = require(path.join(__dirname, '..', 'kit', 'tools', 'hu-stub.js'));
// BENCH_NO_SCREENS=1: started as the car starts an "autostart" app, without its screens (issue #16)
const hu = headUnit(stage, { live: true, dataDir, log, image: () => Promise.resolve(), noScreens: process.env.BENCH_NO_SCREENS === '1' });
const { spec, settings, ui } = hu;
// a stand-in for BMW's guidance service (the HUD's directions), driven by POST /nav (fake-nav.js)
const fakeNav = require('./fake-nav').install(hu, log);

/* ---------------- the studio's hold on the engines (bench only) ---------------- */

const force = { panel: null, hud: null };       // a my_* or the draft's name, shown over the settings' choice (_chosenName)
const drafts = { panel: null, hud: null };      // { name, layout }: the studio's draft, served from memory by layouts.load
const quietUntil = { panel: 0, hud: 0 };        // the folder watch's rebuild after a studio save is skipped until then
// night forced on (true) or off (false) through sun.isNight; null = the real clock. BENCH_NIGHT: the server's state at fork
let nightForce = process.env.BENCH_NIGHT === '1' ? true : process.env.BENCH_NIGHT === '0' ? false : null;
let editHud = false;                            // the HUD layout is being edited: no hudX / hudY / hudScale (JSON px = screen px)
let hold = false;                               // the manual speed is held at 0 (the demo show, the shift-light test)
let park = false;                               // ... and the lever at P (the BMW warnings demo starts only in P: alerts_demo.js)
// the fixed BMW warning on the cluster (BENCH_FAKE_ALERT, IPC fakeAlert): its name, '' for none
let fakeAlert = String(process.env.BENCH_FAKE_ALERT || '').trim();
// the speed camera (BENCH_FAKE_CAM, IPC fakeCam): its preset, '' for none (camPreset)
let fakeCam = String(process.env.BENCH_FAKE_CAM || '').trim();
const CAM = (cam, o) => Object.assign({ kind: 'fixed', phase: 'ahead', m: 350, warn: 500, len: 0, drS: 0, lim: 60, q: 2, dir: true, unofficial: false, cc: 'RS' }, cam || {}, o || {});
const SEC = (o) => Object.assign({ phase: 'in', avg: 128, lim: 130, left: 4200, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 120 }, o || {});
/** The status a preset gives (shared/cams.js status(): cam, sec, speed), or null for no such preset. */
const CAM_PRESETS = {
    point_n: { cam: CAM(), speed: 56 }, point_a: { cam: CAM(), speed: 64 }, point_r: { cam: CAM({ m: 120 }), speed: 72 },
    nolimit: { cam: CAM({ lim: 0, m: 240 }), speed: 72 }, red_light: { cam: CAM({ kind: 'red', lim: 0, m: 120 }), speed: 45 },
    avg_ahead: { cam: CAM({ kind: 'section', lim: 130, m: 350, warn: 900, len: 12500 }), speed: 128 }, avg_n: { cam: null, sec: SEC({ avg: 124 }), speed: 133 },
    avg_r: { cam: null, sec: SEC({ avg: 141 }), speed: 140 }, zone_ahead: { cam: CAM({ kind: 'zone', m: 820, warn: 1000, len: 2000, lim: 90, cc: 'FR' }), speed: 88 },
    zone: { cam: CAM({ kind: 'zone', phase: 'in', m: 1210, warn: null, len: 2000, lim: 90, cc: 'FR' }), speed: 95 },
    circle: { cam: CAM({ kind: 'zone', phase: 'in', m: null, warn: null, len: 300, lim: 50, dir: false, cc: 'FR' }), speed: 48 },
    mobile: { cam: CAM({ kind: 'mobile', phase: 'in', m: null, warn: null, len: 1000, lim: 50 }), speed: 54 },
    unofficial: { cam: CAM({ kind: 'section', lim: 130, m: 350, warn: 900, len: 12500, unofficial: true, cc: 'RS' }), speed: 128 },
    estimate: { cam: CAM({ drS: 6 }), speed: 58 }, ticket: { cam: null, sec: SEC({ avg: 137, left: null, len: 0, unofficial: true, corridor: 'A1', ticket: true }), speed: 140 },
};
function camPreset(name) {
    const p = CAM_PRESETS[name];
    return p ? { v: 1, seq: 1, on: true, cam: p.cam || null, sec: p.sec || null, speed: p.speed } : null;
}
/** The fake camera into the app's camera display (hud.cams: shared/cams_show.js, main.js sets it after the engines). */
let camHooked = null;
function camHook() {
    const show = huds.map((h) => h.cams).find((x) => x && x.cams) || null;
    if (!show || camHooked === show) return;
    camHooked = show;
    const svc = show.cams, status = svc.status.bind(svc), stage = show.hooks.stage;
    svc.status = () => (fakeCam && camPreset(fakeCam) ? camPreset(fakeCam) : status());
    show.hooks.stage = () => (fakeCam && camPreset(fakeCam) ? 'D' : stage ? stage() : undefined);
    if (fakeCam) log.info('bench: fake speed camera ' + fakeCam);
}
setInterval(() => { try { camHook(); } catch (e) { /* the app not up yet */ } }, 1000);
// the widget types drawn as pixels: a copy of hud.js IMAGE_TYPES (shared/hud.js, "const IMAGE_TYPES"); keep the two in step
const IMAGE_TYPES = { text: true, scale: true, stripe: true, badge: true, gridlabels: true, icon: true, swatchimg: true, nav: true, garland: true };
const MODE_KEY = { comfort: 'inComfort', sport: 'inSport', eco: 'inEco' };
const PHEV_KEY = { hybrid: 'inHybrid', electric: 'inElectric' };
const engineMade = (id) => id === 'demo_tag' || /^garland_/.test(String(id));
const isNum = (v) => typeof v === 'number' && isFinite(v);
const sameSize = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];
const keyOf = (s) => (Array.isArray(s) ? s[0] + 'x' + s[1] : String(s));
/** The size the engine draws at now (from the hello; its design size before one, or on an engine before 0.25.0). */
const sizeOf = (eng) => (Array.isArray(eng.size) ? eng.size.slice() : [0, 0]);
/** The size its layouts are made for without "@" (TARGET_SIZES: 800x480 for the HUD, 1920x720 for the cluster). */
const designOf = (eng) => (Array.isArray(eng.design) ? eng.design.slice() : sizeOf(eng));
/** A my_ theme the engine can draw now: a file for its size ("<name>@<WxH>.json") or a design file (fitted then). */
function hasFile(eng, name) {
    if (!/^my_[a-z0-9_]+$/.test(name)) return false;
    if (fs.existsSync(path.join(eng.layouts.dir, name + '.json'))) return true;
    return !sameSize(sizeOf(eng), designOf(eng)) && fs.existsSync(path.join(eng.layouts.dir, name + '@' + keyOf(sizeOf(eng)) + '.json'));
}
/** A draft served for `size`: one without "size" for the design size, one with it for that size. */
const draftFor = (eng, d, size) => (d.layout && d.layout.size !== undefined ? sameSize(d.layout.size, size) : sameSize(size, designOf(eng)));

// the engine's own modules (the same instances it loaded: one resolved file, one module)
const JS = path.join(stage, 'source', 'javascript');
const mods = {};
function engineModule(name) {
    if (mods[name] === undefined) {
        try { mods[name] = require(path.join(JS, name + '.js')); } catch (e) { log.warn('bench: cannot load ' + name + '.js from the build: ' + e.message); mods[name] = null; }
    }
    return mods[name];
}

// the app's HudApp instances (Cat Clusters runs two: the cluster on 'panel' and the HUD on 'hud'). The values the
// page shows come from the first one (the cluster); demo and shift-test commands go to every engine.
let hud = null;
const huds = [], statuses = {};
const engineOf = (target) => huds.find((h) => h.target === target) || null;

/** The settings key a theme tap sets on the car's page (shared/page.js lookKey): the drive mode's own while it changes with it. */
function lookKey(eng) {
    const S = eng.ctx.settings;
    const pk = PHEV_KEY[eng.drivePhev];
    const k = pk && S.item(pk) && S.get(pk) !== 'same' ? pk : MODE_KEY[eng.driveMode];
    return eng.setting('byMode') === true && k ? k : 'hudLayout';
}

/** The ids of the engine's widgets that draw nothing now (the same test hud.js draws texts by). */
function hiddenNow(eng) {
    const st = engineModule('smart_temps'), out = [];
    eng.widgets.forEach((x, id) => {
        const w = x && x.w;
        if (!w || engineMade(id)) return;
        let hid = false;
        try { hid = !eng._shownNow(w) || !!(w.navHide && eng.navShown) || (w.type === 'text' && !!(st && st.hidden(eng, w))); } catch (e) { hid = false; }
        if (hid) out.push(id);
    });
    return out;
}

/** The report's fields that change without a rebuild (the drive mode, the settings' choice): a change sends it again. */
function modeSig(eng) {
    return JSON.stringify([eng.driveMode || null, eng.setting('byMode') === true, lookKey(eng), eng._chosenName(), force[eng.target],
        eng.setting('hudLayout'), eng.setting('inComfort'), eng.setting('inSport'), eng.setting('inEco'), eng.setting('on') !== false]);
}

/** What the engine drew, from its own state, after a rebuild (bench/studio/API.md §8). */
function reportOf(eng, ms) {
    const target = eng.target, active = eng.activeName || null;
    eng.__modeSig = modeSig(eng);
    const drawn = active && active !== 'off' && !eng.problem && !eng.__threw;
    const shown = [], added = [];
    (drawn && Array.isArray(eng.shown) ? eng.shown : []).forEach((w) => {
        if (!w || w.id === undefined || engineMade(w.id) || shown.indexOf(w.id) >= 0) return;
        shown.push(w.id);
    });
    const sheets = eng.sheets || [], widgets = [];
    const res = eng.resolved && eng.resolved.name === active ? eng.resolved : null;
    const geo = eng.geo && eng.geo.window ? eng.geo : null;
    eng.widgets.forEach((x, id) => {
        if (engineMade(id)) added.push(id);
        const w = (x && x.w) || {};
        widgets.push({ id, type: w.type, ci: x.ci, ref: x.ref, sheet: x.sheet ? sheets.indexOf(x.sheet) : -1, x: w.x, y: w.y, w: w.w, h: w.h });
    });
    const refs = eng._layerRefs(), counts = [];
    refs.forEach((r) => { while (counts.length <= r.ci) counts.push(0); counts[r.ci]++; });
    const loaded = eng.__loaded && eng.__loaded.name === active ? eng.__loaded.title : null;
    return {
        t: 'engineReport', target, app: eng.ctx.spec.id, seq: eng.__seq, at: Date.now(), ms,
        ready: !!(eng.client && eng.client.ready), active, chosen: eng._chosenName(), forced: force[target],
        draft: !!(drafts[target] && drafts[target].name === active),
        label: eng._layoutLabel(active), title: typeof loaded === 'string' ? loaded : null,
        problem: eng.problem || eng.__threw || null, refused: eng.refused || null,
        theme: eng.themeName || null, layoutTheme: eng.layoutTheme || null, night: !!(eng.nightOn || eng.themeName === 'night'),
        driveMode: eng.driveMode || null, byMode: eng.setting('byMode') === true, lookKey: lookKey(eng),
        on: eng.setting('on') !== false,      // the page's on / off switch (c_on / h_on, 0.26.0): off draws BMW's own
        hudLayout: eng.setting('hudLayout'),
        modes: { comfort: eng.setting('inComfort'), sport: eng.setting('inSport'), eco: eng.setting('inEco') },
        slots: drawn ? (eng.layoutSlots || []) : [],
        shown, added, hiddenNow: hiddenNow(eng), widgets,
        sheets: sheets.map((s, i) => ({ i, ci: s.ci, ref: s.ref, klass: s.klass, z: s.z, x: s.x, y: s.y, w: s.w, h: s.h, ids: (s.members || []).map((m) => m.id) })),
        effects: widgets.filter((w) => w.sheet === -1 && !IMAGE_TYPES[w.type]).map((w) => ({ id: w.id, type: w.type, w: w.w, h: w.h })),
        counts, layers: refs.length, pixelBytes: eng.pixelBytes || 0, place: eng.placeInfo(),
        editHud: editHud && target === 'hud', notes: (eng.__notes || []).slice(0, 50),
        // the size it draws at, its layouts' design size, and where the layout came from: 'design', 'hand' (an "@WxH"
        // file) or 'fit' (the design one made smaller, fitK); layoutK: the layout's "k" (the shaders' px scale)
        size: sizeOf(eng), design: designOf(eng), source: res ? res.source || 'design' : (drawn ? 'design' : null),
        fitK: res && isNum(res.fitK) ? res.fitK : null, layoutK: isNum(eng.layoutK) ? eng.layoutK : 1,
        geometry: geo ? { window: geo.window, estimated: !!geo.estimated } : null,
    };
}

/** The engine class, wrapped as the app loads it: the studio's hooks (bench only, the car's code is untouched). */
function wrapEngine(Base) {
    class Wrapped extends Base {
        constructor(ctx) {
            super(ctx);
            const self = this;
            huds.push(this);
            if (!hud) hud = this;
            this.__seq = 0;
            this.__ms = 0;
            this.__notes = [];
            this.__capture = false;
            this.__loaded = null;
            // the engine's own warnings and errors during a rebuild go into its report
            ['warn', 'error'].forEach((lvl) => {
                const real = self.log[lvl];
                if (typeof real !== 'function') return;
                self.log[lvl] = function () {
                    if (self.__capture) { try { self.__notes.push({ level: lvl, text: fmt(Array.prototype.slice.call(arguments)) }); } catch (e) { /* never in the way */ } }
                    return real.apply(this, arguments);
                };
            });
            // the studio's draft is served from memory under its name; everything else as the engine loads it. A draft
            // with "size" (a HUD of another size) is served by loadSized for that size, one without by load
            const L = this.layouts, realLoad = L.load.bind(L), realOn = L.onChange.bind(L);
            L.load = function (name) {
                const d = drafts[self.target];
                const raw = d && name === d.name && draftFor(self, d, designOf(self)) ? JSON.parse(JSON.stringify(d.layout)) : realLoad(name);
                if (self.__capture) self.__loaded = { name, title: raw && raw.name };
                return raw;
            };
            const sizedDraft = (name, size) => {
                const d = drafts[self.target];
                return d && name === d.name && d.layout && d.layout.size !== undefined && sameSize(d.layout.size, size) ? d : null;
            };
            if (typeof L.loadSized === 'function') {
                const realSized = L.loadSized.bind(L);
                L.loadSized = function (name, size) {
                    const d = sizedDraft(name, size);
                    const raw = d ? JSON.parse(JSON.stringify(d.layout)) : realSized(name, size);
                    if (self.__capture && raw) self.__loaded = { name, title: raw.name };
                    return raw;
                };
            }
            // the engine asks where a sized layout is before it loads one (hud_fit.resolve): the draft is "in the data folder"
            if (typeof L.sizedFile === 'function') {
                const realWhere = L.sizedFile.bind(L);
                L.sizedFile = function (name, size) {
                    return sizedDraft(name, size) ? { where: 'data', file: name + '@' + keyOf(size) + '.json' } : realWhere(name, size);
                };
            }
            // a save from the studio writes the file the draft already shows: skip the folder watch's rebuild for it
            const quiet = (cb) => function () { if (Date.now() < quietUntil[self.target]) return undefined; return cb.apply(this, arguments); };
            L.changeListeners.forEach((cb, i) => { L.changeListeners[i] = quiet(cb); });
            L.onChange = (cb) => realOn(quiet(cb));
            // the status line, per display
            this.onStatus((s) => {
                statuses[self.target] = s;
                // each engine's status already starts with its own label ("Cluster on …", "HUD: …")
                const all = huds.length > 1 ? huds.map((h) => statuses[h.target] || '').filter(Boolean).join(' | ') : s;
                status = all;
                send({ t: 'status', s: all, byTarget: Object.assign({}, statuses) });
            });
            this.__upSize = keyOf(sizeOf(this));
            engineUp(this, false);
            // the fixed BMW warning (BENCH_FAKE_ALERT): behind the car's own and the demo's, the setting still rules
            if (this.alerts) {
                const A = this.alerts, realNow = A.now.bind(A);
                A.now = function () { const n = realNow(); return n || (A.enabled() ? fakeNote() : null); };
                if (fakeAlert) fakeNote(true);
            }
        }
        _chosenName(own) { return force[this.target] || super._chosenName(own); }
        _offset() { return editHud && this.target === 'hud' ? { x: 0, y: 0 } : super._offset(); }
        _scale() { return editHud && this.target === 'hud' ? 1 : super._scale(); }
        _rebuildInner() {
            const t0 = Date.now();
            this.__notes = [];
            this.__loaded = null;
            this.__threw = null;
            this.__capture = true;
            try {
                return super._rebuildInner();
            } catch (e) {
                // hud.js _guard logs it only after this report went out: note it here, so a draft that throws is refused
                // and the check doesn't call an empty display «Влезает»
                this.__threw = String((e && e.message) || e);
                this.__notes.push({ level: 'error', text: 'hud rebuild: ' + this.__threw });   // the stack goes to the log (_guard)
                throw e;
            } finally {
                this.__capture = false;
                this.__ms = Date.now() - t0;
                this.__seq++;
                // a new size from a hello: engineUp again first, so the server knows it before the report
                try { if (keyOf(sizeOf(this)) !== this.__upSize) { this.__upSize = keyOf(sizeOf(this)); engineUp(this, true); } } catch (e) { /* the report still goes */ }
                try { send(reportOf(this, this.__ms)); } catch (e) { log.warn('bench: engine report failed: ' + (e && e.stack || e)); }
            }
        }
    }
    Wrapped.__bench = true;
    return Wrapped;
}

/** The fixed notification BENCH_FAKE_ALERT / fakeAlert names (shared/alerts_demo.js fixed()), or null; say: log it. */
let fakeCache = { name: null, note: null };
function fakeNote(say) {
    if (!fakeAlert) return null;
    if (fakeCache.name !== fakeAlert) {
        const AD = engineModule('alerts_demo'), n = AD && AD.fixed ? AD.fixed(fakeAlert) : undefined;
        fakeCache = { name: fakeAlert, note: n || null };
        if (n === undefined) log.warn('bench: BENCH_FAKE_ALERT "' + fakeAlert + '": no such alert (' + (AD && AD.FIXED ? Object.keys(AD.FIXED).concat(['cross_right']).join(', ') : 'alerts_demo.js missing') + ')');
        else say = true;
    }
    if (say && fakeCache.note) log.info('bench: fixed BMW warning on the cluster: ' + fakeAlert + ' (' + fakeCache.note.head + ' / ' + fakeCache.note.title + (fakeCache.note.sub ? ' / ' + fakeCache.note.sub : '') + ')');
    return fakeCache.note ? Object.assign({}, fakeCache.note) : null;
}

/** engineUp (API.md §7.3): who the engine is, its size now and its design size; again: sent after a size change. */
function engineUp(eng, again) {
    send({ t: 'engineUp', target: eng.target, app: eng.ctx.spec.id, label: eng.label, size: sizeOf(eng), design: designOf(eng),
        prefix: eng.ctx.settings.prefix, layoutsDir: eng.layouts.dir, again: !!again });
}

const realModuleLoad = Module._load;
Module._load = function (req) {
    const m = realModuleLoad.apply(this, arguments);
    // night without touching the clock: only sun.isNight answers the studio's choice (hud.js _themeName, _nightDim)
    if (req === './sun' && m && typeof m.isNight === 'function' && !m.__bench) {
        const real = m.isNight;
        m.isNight = function (now, lat, lon) { return nightForce === null ? real(now, lat, lon) : nightForce; };
        m.__bench = true;
        return m;
    }
    if (req === './hud' && typeof m === 'function' && !m.__bench) {
        if (!m.__benchWrapped) m.__benchWrapped = wrapEngine(m);
        return m.__benchWrapped;
    }
    return m;
};

// the center screen's status row
let status = '';
const text = ui.text;
ui.text = (n, t, row, cell) => {
    if (n === 'STATUS' && !row) { status = String(t); send({ t: 'status', s: status }); }
    return text(n, t, row, cell);
};

const sendSettings = () => send({ t: 'settings', schema: spec.settings, values: Object.assign({}, settings.values) });
settings.onChange(sendSettings);

/** A setting from the panel, pressed on the fake HMI as the car's HMI would. */
// a bool already pressed toward a value whose click the stub hasn't run yet (it runs it in a microtask): two presses
// in one IPC read (the map toggle and its replay on engineUp) must not toggle it twice
const pressedTo = {};
function press(key, value) {
    const s = settings.item(key);
    if (!s) return log.warn('bench: no setting ' + key);
    const comp = ui.comp('SET_' + key.toUpperCase());
    if (s.type === 'bool') {
        const now = pressedTo[key] !== undefined ? pressedTo[key] : !!settings.get(key);
        if (now !== !!value) {                                              // a checkbox press toggles
            pressedTo[key] = !!value;
            comp.emit('action', {});
            Promise.resolve().then(() => { delete pressedTo[key]; });      // after the stub's own microtask
        }
        return;
    }
    const rows = s.type === 'choice' ? s.options.map((o) => o[0]) : s.steps;
    const row = rows.indexOf(value);
    if (row < 0) return log.warn('bench: ' + key + ' has no value ' + JSON.stringify(value));
    comp.emit('action', { row });
}

/* ---------------- manual signals ---------------- */

// manual signals as raw SOME/IP values (a copy of kit/runtime/car.js SCALE; FES boost from hud.js)
const SCALE = { rpm: [0.25, 0], speed: [0.015625, 0], accel: [0.002, -65], temp: [1, -48], torque: [0.5, -1023.5], boost: [0.01, 0] };
const raw = (k, v) => Math.round((v - SCALE[k][1]) / SCALE[k][0]);
let mode = 'demo', manual = {}, waves = {}, drive = null;
const isWave = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && typeof v.wave === 'string';
/** One key of the manual values: a plain value drops its wave, a wave replaces the value, null deletes both. */
function setValue(k, v, now) {
    if (v === null || v === undefined) { delete manual[k]; delete waves[k]; return; }
    if (isWave(v)) { waves[k] = { w: v, since: now }; delete manual[k]; return; }
    manual[k] = v;
    delete waves[k];
}
/** A wave's value now: f = frac((now - since) / period + phase). */
function waveAt(s, now) {
    const w = s.w, per = Math.max(200, Number(w.period) || 1000), min = Number(w.min) || 0, max = Number(w.max) || 0;
    let f = ((now - s.since) / per + (Number(w.phase) || 0)) % 1;
    if (f < 0) f += 1;
    if (w.wave === 'saw') return min + (max - min) * f;
    if (w.wave === 'steps') {
        const vs = Array.isArray(w.values) && w.values.length ? w.values : [min];
        return vs[Math.min(vs.length - 1, Math.floor(f * vs.length))];
    }
    return (min + max) / 2 + (max - min) / 2 * Math.sin(2 * Math.PI * f);
}
/** The manual values now: plain ones, waves evaluated, the speed held at 0 while the studio asks. */
function current() {
    const now = Date.now(), v = Object.assign({}, manual);
    Object.keys(waves).forEach((k) => { v[k] = waveAt(waves[k], now); });
    if (hold) v.speed = 0;
    if (park) v.gear = 0;                 // gear 0: N_OR_P, the lever P (below)
    return v;
}
const feedSpeed0 = () => hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
const feedP = () => hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualGearDrive: 'N_OR_P', statusActualStageDrive: 'P' });

// the drive mode buttons, sent once a second as the car does on change (wire numbers: 1 Sport, 4 Comfort, 7 Eco Pro)
setInterval(() => { if (drive !== null) hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: drive }); }, 1000);
// the cluster's time (shared/car_clock.js, 0.30.0): the Mac's own local time, shown (status 1), as the car's cluster shows
// iDrive's; once a second in both modes (the manual values' beat sends it too), else the Studio's clocks say --:--
function feedClock() {
    const lt = new Date();
    hu.feed('de.bmw.infotainment.KombiIF', 'statusShowTimeDate', { displayHour: lt.getHours(), displayMinute: lt.getMinutes(), displaySecond: lt.getSeconds(),
        displayDateDay: lt.getDate(), displayDateWeekDay: ((lt.getDay() + 6) % 7) + 1, displayDateMonth: lt.getMonth() + 1, displayDateYear: lt.getFullYear(), statusDisplayClockTimeDate: 1 });
}
setInterval(() => { if (mode !== 'manual') feedClock(); }, 1000);
setInterval(() => {
    if (mode !== 'manual') return;
    const v = current(), num = (k, d) => (typeof v[k] === 'number' && isFinite(v[k]) ? v[k] : d);
    const g = Math.round(num('gear', 0));
    hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: raw('rpm', num('rpm', 0)) });
    hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: raw('speed', num('speed', 0)) });
    hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: raw('accel', num('gLong', 0) * 9.80665) });
    hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: raw('accel', num('gLat', 0) * 9.80665) });
    hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', { temperatureEngineDrive: raw('temp', num('coolant', 90)), temperatureEngineOilDrive: raw('temp', num('oil', 100)) });
    hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualGearDrive: g > 0 ? 'G' + g : 'N_OR_P', statusActualStageDrive: g > 0 ? 'D' : 'P' });
    hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', { actualValueTorqueCrankshaft: raw('torque', num('torque', 0)) });
    hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusSwitchDriveDynamicSport2', { displayBoostPressure: raw('boost', Math.max(0, num('boost', 0))) });
    hu.feed('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', { fluidLevelFuelTank: Math.round(num('fuelL', 40)), range: Math.round(num('range', 450)) });
    feedClock();
    // BMW's vehicle state (the switch-off guard, shared/vehicle_state.js), only when the POST carries `condition`
    // (a number such as 10, 12, 5, or a name such as 'FAHREN'): without it the app sees no state, as on an older car
    if (v.condition !== undefined && v.condition !== null) hu.feed('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', { statusConditionVehicle: v.condition });
    hu.feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: Math.round((num('ambient', 22) + 40) / 0.5) });
    // the car's display units (bar, C), so the tyre values below read as 0.1 bar and C + 40; the shifter programme from `program` (S / M)
    hu.feed('de.bmw.infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', { unitOfMeasurementAirPressure: 1, unitOfMeasurementTemperature: 1 });
    // an M car's M Setup engine mode (issue #8), only when the POST carries `mEngine` (1 / 'KOMFORT', 2 / 'SPORT', 3 / 'SPORT_PLUS')
    if (v.mEngine !== undefined && v.mEngine !== null) hu.feed('de.bmw.infotainment.misc.MDrive', 'controlDisplayMSystems', { controlDisplayEngineMode: v.mEngine });
    hu.feed('de.bmw.infotainment.misc.MDrive', 'dataDisplayGearbox', { displayProgramGearbox: v.program === 'S' ? 'S_MINUS_PROGRAMM' : v.program === 'M' ? 'M_MINUS_PROGRAMM' : 'D_PROGRAMM' });
    // now playing (HmiMediaState, as the head unit sends it), only when the POST carries `mediaTitle`;
    // mediaElapsed / mediaTotal in seconds, sent as ms
    if (typeof v.mediaTitle === 'string') {
        const MS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
        hu.feed(MS, 'playerMetadata', { sink: 'FRONT', menuEntry: 1, trackId: 7, uiType: 'TWO_LINES', firstLineText: v.mediaTitle,
            firstLineType: 'TITLE', secondLineText: String(v.mediaArtist || ''), secondLineType: 'ARTIST', threeRowText: '' });
        hu.feed(MS, 'trackProgress', { sink: 'FRONT', menuEntry: 1, trackId: 7, elapsed: Math.round(num('mediaElapsed', 0) * 1000),
            total: Math.round(num('mediaTotal', 0) * 1000), hasProgress: true, isSeekable: true });
    }
    // BMW's Check Control list (KombiIF statusMenuCCMessage), only when the POST carries `ccNumbers` ([40] while a pop-up
    // shows, [] after), and the collision warning (functionalLibraryData), only with `wbk` (0 off, 1 pre-warning, 2 warning)
    // the cluster's name for the first number (KombiInterface_2 ccList, as Fault Scanner reads it), with `ccName` (and `ccRed`)
    if (Array.isArray(v.ccNumbers) && v.ccNumbers[0] && typeof v.ccName === 'string') {
        hu.feed('de.bmw.infotainment.KombiInterface_2', 'ccList', [{ cCIdentifer: v.ccNumbers[0], cCShortName: v.ccName, cCColor: v.ccRed ? 'RED' : 'YELLOW' }]);
    }
    if (Array.isArray(v.ccNumbers)) {
        const n = v.ccNumbers;
        hu.feed('de.bmw.infotainment.KombiIF', 'statusMenuCCMessage', { numberCheckControlMessage1: n[0] || 0, numberCheckControlMessage2: n[1] || 0, numberCheckControlMessage3: n[2] || 0 });
    }
    if (v.wbk !== undefined && v.wbk !== null) {
        hu.feed('de.bmw.infotainment.displaydataserver.DisplayDataServer', 'functionalLibraryData', { warnBrakeCoordinator: { modeWBK: v.wbk,
            symbolWBK: v.wbk ? (v.wbkSymbol || 'COLLISION_WARNING_VEHICLE') : 'LDM_WBK_OFF' } });
    }
    // tyres (TPMS, the fields the car answers a read with): pressure in 0.1 bar, temperature raw - 40 C; the rear pair a notch higher
    const tp = Math.round(num('tyreP', 2.3) * 10), tt = Math.round(num('tyreT', 24) + 40);
    hu.feed('de.bmw.infotainment.vehicle.TPMS', 'statusTyrePressure', { actualValuePressureTyreFLH: tp, actualValuePressureTyreFRH: tp, actualValuePressureTyreRLH: tp + 2, actualValuePressureTyreRRH: tp + 2 });
    hu.feed('de.bmw.infotainment.vehicle.TPMS', 'statusTyreTemperature', { actualValueTemperatureTyreFLH: tt, actualValueTemperatureTyreFRH: tt, actualValueTemperatureTyreRLH: tt + 3, actualValueTemperatureTyreRRH: tt + 3 });
}, 50);

// what the app actually sees, so the page shows demo values too; plus the show's time left and the shift-light test per display
setInterval(() => {
    if (!hud) return;
    const d = hud.car.data(), out = {};
    ['rpm', 'speed', 'oil', 'coolant', 'gear', 'gLong', 'gLat', 'torque'].forEach((n) => { out[n] = d[n] === undefined ? null : d[n]; });
    out.boost = hud._boost();
    out.fuelL = hud.fuelL; out.range = hud.rangeKm; out.ambient = hud.ambient;
    const demo = {}, shiftTest = {};
    let alertsDemo = 0, alertsStep = null;
    huds.forEach((h) => {
        try { demo[h.target] = h.demoLeft(); } catch (e) { demo[h.target] = 0; }
        shiftTest[h.target] = !!h.shiftTesting();
        // the BMW warnings demo (the cluster engine only; engines before 0.27.0 have none)
        try { if (h.alertsDemoPlaying && h.alertsDemoPlaying()) { alertsDemo = h.alertsDemoLeft(); alertsStep = h.alertsDemoStep(); } } catch (e) { /* none */ }
    });
    send({ t: 'values', mode, values: out, demo, shiftTest, hold, alertsDemo, alertsStep, fakeAlert: fakeAlert || null });
}, 250);

// what each engine hides now (media, map, alerts, abnormal temperatures...) and where the HUD sits: sent when it changes.
// The drive mode or a setting that changed without a rebuild (the same theme in both modes) sends the last report again,
// with the same seq, so the page's «Comfort → Track» and the theme a click sets stay right.
setInterval(() => huds.forEach((h) => {
    try {
        if (h.__seq > 0 && modeSig(h) !== h.__modeSig) send(reportOf(h, h.__ms));
    } catch (e) { /* the next one */ }
    try {
        const v = { t: 'visible', target: h.target, seq: h.__seq || 0, hiddenNow: hiddenNow(h), place: h.placeInfo(), refused: h.refused || null,
            ready: !!(h.client && h.client.ready), active: h.activeName || null };
        const j = JSON.stringify(v);
        if (j !== h.__visible) { h.__visible = j; send(v); }
    } catch (e) { /* the next one */ }
}), 250);

/* ---------------- the speed held at 0 (the studio's demo and shift-light buttons) ---------------- */

let holdTimer = null, holdUntil = 0;
/** The speed held at 0 for ms (lever: the lever at P too) while a demo or the shift-light test runs. */
function holdSpeed(ms, lever) {
    hold = true;
    holdUntil = Math.max(holdUntil, Date.now() + ms);
    feedSpeed0();                         // synchronous: the engines see a standing car before the show is asked to start
    if (lever) { park = true; feedP(); }  // ... parked in P (the BMW warnings demo)
    if (holdTimer) return;
    holdTimer = setInterval(() => {
        const busy = huds.some((h) => h.demoPlaying() || h.shiftTesting() || !!(h.alertsDemoPlaying && h.alertsDemoPlaying()));
        if (!busy || Date.now() > holdUntil) releaseHold();
    }, 250);
}
function releaseHold() {
    hold = false;
    park = false;
    holdUntil = 0;
    clearInterval(holdTimer); holdTimer = null;
}

/* ---------------- the studio's commands ---------------- */

const reply = (m, o) => { if (m.rid !== undefined) send(Object.assign({ t: 'reply', rid: m.rid }, o)); };

/**
 * The engine's own checks of a layout, without applying it: [] or the errors (English, as the engine words them). A
 * layout with "size" is for a HUD of that size: it must be the size the engine draws at now, and is validated against
 * it (one without, against the design size).
 */
function validate(eng, name, layout) {
    const errors = [];
    let copy;
    try { copy = JSON.parse(JSON.stringify(layout)); } catch (e) { return ['layout "' + name + '": ' + e.message]; }
    const said = copy && typeof copy === 'object' ? copy.size : undefined;
    if (Array.isArray(said) && said.length === 2 && !sameSize(said, sizeOf(eng))) {
        return ['layout "' + name + '": this layout is for ' + keyOf(said) + ', the HUD is ' + keyOf(sizeOf(eng)) + ' now'];
    }
    const size = said !== undefined ? said : designOf(eng);
    try { eng.layouts._validate(copy, name, size); } catch (e) { errors.push(e && e.message || String(e)); }
    const icons = engineModule('icons'), ICONS = (icons && icons.ICONS) || {};
    const list = copy && Array.isArray(copy.widgets) ? copy.widgets : [];
    list.forEach((w) => {
        if (!w || typeof w !== 'object') return;
        const fonts = [];
        if (w.font !== undefined) fonts.push(w.font);
        if (Array.isArray(w.fit)) w.fit.forEach((f) => fonts.push(f));
        fonts.forEach((f) => {
            try { eng.text.loadFont(f); } catch (e) { errors.push('layout "' + name + '": widget "' + w.id + '": no font "' + f + '" on this display'); }
        });
        if (w.type === 'icon' && !Object.prototype.hasOwnProperty.call(ICONS, w.icon)) errors.push('layout "' + name + '": widget "' + w.id + '": no icon "' + w.icon + '"');
        // fields the engine reads only in some states (hud.js filters by toggle, then by theme): a wrong type there
        // would pass a draft now and break the display later (a toggle switched on, another theme)
        if (w.themes !== undefined && !(Array.isArray(w.themes) && w.themes.every((t) => typeof t === 'string'))) errors.push('layout "' + name + '": widget "' + w.id + '": themes must be a list of theme names');
        if (w.toggle !== undefined && typeof w.toggle !== 'string') errors.push('layout "' + name + '": widget "' + w.id + '": toggle must be a setting name');
        if (engineMade(w.id)) errors.push('layout "' + name + '": widget id "' + w.id + '" belongs to the engine');
    });
    return errors;
}

function onDraft(m) {
    const eng = engineOf(m.target), name = String(m.name || '');
    const out = (o) => send(Object.assign({ t: 'draftResult', rid: m.rid, target: m.target, ok: false, errors: [], warnings: [], ms: 0, seq: eng ? eng.__seq : 0 }, o));
    if (!eng) return out({ errors: ['no engine draws on ' + m.target] });
    if (!/^[a-z0-9_]{1,48}$/.test(name)) return out({ errors: ['bad draft name "' + name + '"'] });
    const errors = validate(eng, name, m.layout);
    if (errors.length) return out({ errors });
    const prev = drafts[eng.target], prevForce = force[eng.target];
    drafts[eng.target] = { name, layout: JSON.parse(JSON.stringify(m.layout)) };
    force[eng.target] = name;
    eng._rebuild();
    const notes = eng.__notes || [];
    // the engine could not draw it (an exception while making a layer, a layout it refused): back to the last good one
    const broke = notes.filter((n) => n.level === 'error').map((n) => n.text);
    if (eng.problem) broke.unshift(eng.problem);
    else if (eng.__threw && !broke.length) broke.push(eng.__threw);
    if (broke.length) {
        drafts[eng.target] = prev;
        force[eng.target] = prev ? prev.name : prevForce;
        eng._rebuild();
        return out({ errors: broke });
    }
    const visible = engineModule('visible');
    const warnings = (visible ? visible.check(m.layout.widgets, eng.target, sizeOf(eng)) : []).concat(notes.map((n) => n.text));
    out({ ok: true, warnings, ms: eng.__ms, seq: eng.__seq });
}

function onDraftEnd(m) {
    const eng = engineOf(m.target);
    if (!eng) return reply(m, { ok: false, error: 'no engine draws on ' + m.target });
    const d = drafts[eng.target], name = d ? d.name : String(m.name || '');
    drafts[eng.target] = null;
    force[eng.target] = hasFile(eng, name) ? name : null;
    eng._rebuild();
    reply(m, { ok: true, showing: eng._chosenName() });
}

function onSave(m) {
    const eng = engineOf(m.target);
    if (!eng) return reply(m, { ok: false, errors: ['no engine draws on ' + m.target], dir: null });
    const errors = validate(eng, String(m.name || ''), m.layout);
    if (!errors.length) quietUntil[eng.target] = Date.now() + 1500;
    reply(m, { ok: !errors.length, errors, dir: eng.layouts.dir });
}

function onLook(m) {
    const eng = engineOf(m.target), name = String(m.name || '');
    if (!eng) return reply(m, { ok: false, error: 'no engine draws on ' + m.target });
    if (/^my_/.test(name)) {
        if (!hasFile(eng, name)) {
            return reply(m, { ok: false, error: 'no ' + name + '.json' + (sameSize(sizeOf(eng), designOf(eng)) ? '' : ' or ' + name + '@' + keyOf(sizeOf(eng)) + '.json') + ' in ' + eng.layouts.dir });
        }
        force[eng.target] = name;
        eng._rebuild();
        return reply(m, { ok: true, how: 'force', name });
    }
    const wasForced = force[eng.target];
    force[eng.target] = null;
    const S = eng.ctx.settings, key = lookKey(eng), full = S._toStore(key), item = S.item(key);
    if (!full || !item || !(item.options || []).some((o) => o[0] === name)) {
        if (wasForced) eng._rebuild();
        return reply(m, { ok: false, error: name + ' is not a choice of ' + (full || key) });
    }
    press(full, name);
    // a theme picked turns the display on, as on the car's page (page.js chooseLayout): the switch c_on / h_on off makes
    // the engine draw nothing (hud.js _chosenName) whatever the theme
    const onFull = S._toStore('on');
    if (eng.setting('on') === false && onFull && S.item('on')) press(onFull, true);
    // pressing the value that is already set changes nothing: rebuild when the theme shown is not the one chosen
    setImmediate(() => { if (eng._layoutName() !== eng.activeName) eng._rebuild(); });
    reply(m, { ok: true, how: 'setting', key: full });
}

/**
 * How the engine resolves a theme at its size now (hud.js _resolveLayout: the design file, a hand-made "@WxH" one,
 * or the design one fitted), without drawing it. Reply { ok, layout (a copy, without _fit), source, size, fitK, file }.
 */
function onResolve(m) {
    const eng = engineOf(m.target), name = String(m.name || '');
    if (!eng) return reply(m, { ok: false, error: 'no engine draws on ' + m.target });
    if (!/^[a-z0-9_]{1,48}$/.test(name)) return reply(m, { ok: false, error: 'bad layout name "' + name + '"' });
    let r;
    try {
        r = typeof eng._resolveLayout === 'function' ? eng._resolveLayout(name) : { layout: eng.layouts.load(name), source: 'design', fit: null };
    } catch (e) { return reply(m, { ok: false, error: String((e && e.message) || e) }); }
    if (!r || !r.layout) return reply(m, { ok: false, error: 'layout "' + name + '": nothing resolved' });
    const layout = JSON.parse(JSON.stringify(r.layout));
    delete layout._fit;
    reply(m, { ok: true, layout, source: r.source || 'design', size: sizeOf(eng), fitK: r.fit && isNum(r.fit.k) ? r.fit.k : null, file: r.file || null });
}

/** The studio's forced theme set without a rebuild (the HUD's size switch: its clients reconnect and rebuild anyway). */
function onForce(m) {
    const eng = engineOf(m.target);
    if (!eng) return;
    const name = typeof m.name === 'string' && /^my_[a-z0-9_]+$/.test(m.name) ? m.name : null;
    force[eng.target] = name;
}

function onDemo(m) {
    const results = {};
    if (m.play && m.hold) holdSpeed(65000);
    huds.forEach((h) => {
        const name = h.target === 'panel' ? 'cluster' : 'hud';
        if (m.play) {
            const ok = h.playDemo(Number(m.at) || 0);
            results[h.target] = ok ? 'started' : (h.demoBlocked() || 'moving');
            log.info('bench: play demo on the ' + name + ' ' + (ok ? 'started' : 'refused (' + results[h.target] + ')'));
        } else { h.stopDemo(); results[h.target] = 'stopped'; }
    });
    if (!m.play) releaseHold();
    reply(m, { ok: true, results });
}

/**
 * The BMW warnings demo on the cluster engine (shared/alerts_demo.js): { play, at: seconds into it, step: a step's index
 * (0-9) or id ('person'), hold: the speed held at 0 }. The drive demo stops first on every engine (one at a time).
 * Reply { ok, result: 'started' | 'stopped' | why it can't (hud.js alertsDemoBlocked), at: ms, step }.
 */
function onAlertsDemo(m) {
    const eng = huds.find((h) => typeof h.playAlertsDemo === 'function' && h.alertsDemo);
    if (!eng) return reply(m, { ok: false, result: 'nocluster', error: 'no engine shows BMW warnings (the cluster engine of Cat Clusters 0.27.0 and newer)' });
    if (!m.play) { eng.stopAlertsDemo(); releaseHold(); return reply(m, { ok: true, result: 'stopped' }); }
    const AD = engineModule('alerts_demo');
    let at = 0;
    if (m.step !== undefined && m.step !== null && m.step !== '') {
        const which = /^\d+$/.test(String(m.step)) ? Number(m.step) : String(m.step);
        const ms = AD && AD.stepAt ? AD.stepAt(which) : null;
        if (ms === null) return reply(m, { ok: false, result: 'bad_step', error: 'no step ' + JSON.stringify(m.step) + ' (0-' + ((AD && AD.STEPS ? AD.STEPS.length : 10) - 1) + ' or ' + (AD && AD.STEPS ? AD.STEPS.map((x) => x.id).join(', ') : 'an id') + ')' });
        at = ms;
    } else if (isNum(Number(m.at)) && Number(m.at) > 0) at = Number(m.at) * 1000;
    if (AD && AD.clampAt) at = AD.clampAt(at);               // where the show really starts (0 .. 58 s)
    if (m.hold) holdSpeed(65000, true);                     // parked: speed 0, the lever at P
    huds.forEach((h) => { if (h.demoPlaying()) h.stopDemo(); });
    if (eng.alertsDemoPlaying()) eng.stopAlertsDemo();       // a jump: start again at the new place
    const ok = eng.playAlertsDemo(at);
    const result = ok ? 'started' : (eng.alertsDemoBlocked() || 'moving');
    if (!ok && m.hold) releaseHold();
    log.info('bench: BMW warnings demo ' + (ok ? 'started at ' + (at / 1000) + ' s' : 'refused (' + result + ')'));
    reply(m, { ok: true, result, at, step: ok ? eng.alertsDemoStep() : null });
}

/** The fixed BMW warning (BENCH_FAKE_ALERT): { name } ('' / 'off' clears it). Reply { ok, alert, note }. */
function onFakeAlert(m) {
    const name = String(m.name === null || m.name === undefined ? '' : m.name).trim();
    fakeAlert = name === 'off' || name === 'none' ? '' : name;
    const note = fakeNote(true);
    if (!fakeAlert) log.info('bench: fixed BMW warning off');
    reply(m, { ok: !fakeAlert || !!note, alert: fakeAlert || null, note, error: fakeAlert && !note ? 'no such alert "' + fakeAlert + '"' : undefined });
}

function onFakeCam(m) {
    const name = String(m.name === null || m.name === undefined ? '' : m.name).trim();
    fakeCam = name === 'off' || name === 'none' ? '' : name;
    try { camHook(); } catch (e) { /* later */ }
    const ok = !fakeCam || !!camPreset(fakeCam);
    log.info('bench: fake speed camera ' + (fakeCam || 'off') + (ok ? '' : ' (no such preset)'));
    reply(m, { ok, cam: fakeCam || null, error: ok ? undefined : 'no such preset "' + fakeCam + '": ' + Object.keys(CAM_PRESETS).join(', ') });
}

function onShiftTest(m) {
    const results = {};
    if (m.hold) holdSpeed(8000);
    huds.forEach((h) => { results[h.target] = !!h.testShift(); });
    reply(m, { ok: true, results });
}

process.on('message', (m) => {
    if (!m) return;
    try {
        if (m.t === 'signals') {
            mode = m.mode === 'manual' ? 'manual' : 'demo';
            manual = {}; waves = {};
            const now = Date.now(), vals = m.values || {};
            Object.keys(vals).forEach((k) => setValue(k, vals[k], now));
            // demo drive = the kit's sim; manual = live data (auto: the sim gives way once data arrives)
            const want = mode === 'manual' ? 'off' : 'on';
            // back to the demo drive: the manual car "stops" first (speed 0), else car.js would keep its last manual speed
            // and, over 5 km/h, take it for a moving car (Demo data On gives way to a moving car)
            if (mode !== 'manual') feedSpeed0();
            if (settings.get('demo') !== want) press('demo', want);
        } else if (m.t === 'patch') {
            const now = Date.now(), vals = m.values || {};
            Object.keys(vals).forEach((k) => setValue(k, vals[k], now));
            if (settings.get('demo') !== 'off') press('demo', 'off');
        } else if (m.t === 'set') press(m.key, m.value);
        else if (m.t === 'drive') drive = m.value;
        else if (m.t === 'shiftTest') onShiftTest(m);
        else if (m.t === 'nav') fakeNav.set(m.scenario);
        else if (m.t === 'demo') onDemo(m);
        else if (m.t === 'alertsDemo') onAlertsDemo(m);
        else if (m.t === 'fakeAlert') onFakeAlert(m);
        else if (m.t === 'fakeCam') onFakeCam(m);
        else if (m.t === 'night') {
            const v = m.value === true ? true : m.value === false ? false : null;
            if (v !== nightForce) {
                nightForce = v;
                log.info('bench: night ' + (v === null ? 'by the clock' : v ? 'forced on' : 'forced off'));
                huds.forEach((h) => h._rebuild());
            }
        } else if (m.t === 'look') onLook(m);
        else if (m.t === 'draft') onDraft(m);
        else if (m.t === 'draftEnd') onDraftEnd(m);
        else if (m.t === 'save') onSave(m);
        else if (m.t === 'resolve') onResolve(m);
        else if (m.t === 'force') onForce(m);
        else if (m.t === 'editHud') {
            editHud = !!m.on;
            huds.forEach((h) => { if (h.target === 'hud') h._guard('place', () => h._place()); });
        }
    } catch (e) {
        log.error('bench: message ' + m.t + ' failed: ' + (e && e.stack || e));
        if (m.rid !== undefined) send(m.t === 'draft' ? { t: 'draftResult', rid: m.rid, target: m.target, ok: false, errors: [String(e && e.message || e)], warnings: [], ms: 0, seq: 0 }
            : { t: 'reply', rid: m.rid, ok: false, error: String(e && e.message || e), errors: [String(e && e.message || e)] });
    }
});
process.on('disconnect', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

hu.start();
sendSettings();
log.info('bench: app loaded from ' + path.relative(process.cwd(), stage) + ', data in ' + dataDir);
