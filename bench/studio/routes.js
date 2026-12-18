'use strict';
/**
 * Cat Clusters Studio, the server side (bench/studio/API.md): the studio's state (situation, toggles, drive mode,
 * what is being edited), the /api/* routes, the messages to and from bench/run-app.js (IPC with a rid and a 5 s
 * timeout), the engine reports passed on to the page with the shader budget added, and the «Проверка для машины»
 * verdicts. server.js makes one with studio(ctx) and calls its hooks; it stays the fake cluster-render and the
 * engineer page's server. Bench only, never on the car.
 *
 * ctx: { ROOT, DATA_DIR, PORT, APP_ID, BENCH_DIR, log(level, text), send(obj, res?), child() (the app process or
 * null), state { signals, drive, fakeNav } (server.js replays these to a new app), sceneChanged(), restartApp(why),
 * settings() (the app's last settings message), waze (lib/waze.js or null), build() (the last build event),
 * hudSize() (the HUD's [w, h] in the bench's hello now: BENCH_HUD or POST /api/bench/hud), hudInfo() ({ size, key,
 * estimated, targets, geometry }) }.
 *
 * On a HUD of another size than the design's 800x480 (the F40's 480x240, docs/F_SERIES_HUD.md §11) the themes are
 * the "<name>@<WxH>" versions in target px: a hand-made one from a file, else the 800x480 one fitted by the engine
 * (IPC resolve). The constructor edits that version and saves my_<name>@<WxH>.json next to any my_<name>.json.
 */
const fs = require('fs');
const path = require('path');
const sec = require('./lib/security');
const sig = require('./lib/signals');
const scenariosLib = require('./lib/scenarios');
const resourcesLib = require('./lib/resources');
const layoutsLib = require('./lib/layouts');
const check = require('./lib/check');

const TARGETS = sec.TARGETS;
const hudgeo = require('./lib/hudgeo');
const SIZES = hudgeo.DESIGN;            // the design sizes: the cluster's, and the HUD's layouts without "@"
const keyOf = hudgeo.sizeKey, sameSize = hudgeo.sameSize;
const IPC_MS = 5000;
const RED_REARM_MS = 15000, REARM_GAP_MS = 300;
const MAX_WIDGETS = 400;
const RESERVED = (id) => id === 'demo_tag' || /^garland_/.test(id);

/** An error a route throws: answered as { error: code, message } with that status. */
function httpError(status, code, message, extra) {
    const e = new Error(message || sec.MESSAGES[code] || code);
    e.status = status; e.code = code; e.ru = message || null; e.extra = extra || null;
    return e;
}

module.exports = function studio(ctx) {
    const res = resourcesLib.make(ctx.ROOT, ctx.APP_ID);
    const layouts = layoutsLib.make(ctx.DATA_DIR, res);
    const scenariosDir = path.join(ctx.BENCH_DIR, 'scenarios');
    const rel = (f) => path.relative(ctx.ROOT, f).split(path.sep).join('/');

    /* ---------------- the HUD's size ---------------- */

    /** The size a target is drawn at now: the HUD's from the bench's hello, the cluster's design size. */
    const sizeOf = (t) => (t === 'hud' && typeof ctx.hudSize === 'function' ? ctx.hudSize() : SIZES[t].slice());
    /** The 'WxH' of the HUD's size now when it isn't the design's (the suffix of its layouts), else null. */
    const sizedKey = (t) => (t === 'hud' && !sameSize(sizeOf(t), SIZES.hud) ? keyOf(sizeOf(t)) : null);
    const sizeRu = (s) => s[0] + '×' + s[1];
    /** Why a HUD layout can't be drawn at the size now ('' when it can): its "size" must be the size now (absent at 800x480). */
    function sizeError(target, layout) {
        if (target !== 'hud' || !layout || typeof layout !== 'object' || Array.isArray(layout)) return '';
        const now = sizeOf('hud'), s = layout.size;
        const ok = sizedKey('hud') ? sameSize(s, now) : (s === undefined || sameSize(s, SIZES.hud));
        if (ok) return '';
        const said = Array.isArray(s) && s.length === 2 ? sizeRu(s) : s === undefined ? sizeRu(SIZES.hud) : String(JSON.stringify(s)).slice(0, 20);
        return 'Тема для HUD ' + said + ', а сейчас HUD ' + sizeRu(now);
    }
    // the fitted layouts the engine answered (IPC resolve), "<name>@<key>" -> layout: the baseline of a copy of a theme
    // that has no hand-made version for the size
    const fitMemo = new Map();
    /**
     * A layout as the HUD draws it at the size now: { kind, layout, source: 'design'|'hand'|'fit', fitK, file } or null.
     * At the design size the file; else the "@<key>" file (data folder, then built in); else the engine's own fit
     * (IPC resolve: 409 app_not_running without an app). A broken file throws.
     */
    async function layoutAt(target, name) {
        const key = sizedKey(target);
        if (!key) {
            const got = layouts.read(target, name);
            return got ? Object.assign(got, { source: 'design', fitK: null, file: name + '.json' }) : null;
        }
        const hand = layouts.readSized(target, name, key);
        if (hand) return Object.assign(hand, { source: 'hand', fitK: null });
        const design = layouts.read(target, name);
        if (!design) return null;
        const r = await ipc({ t: 'resolve', target, name });
        if (!r.ok) throw httpError(400, 'bad_request', 'Тему «' + name + '» нельзя показать на HUD ' + sizeRu(sizeOf(target)) + ': ' + (r.error || '?'));
        const layout = r.layout && typeof r.layout === 'object' ? r.layout : design.layout;
        if (r.source === 'fit' && !/^my_/.test(name)) fitMemo.set(name + '@' + key, JSON.parse(JSON.stringify(layout)));
        return { kind: design.kind, layout, source: r.source || 'fit', fitK: typeof r.fitK === 'number' ? r.fitK : null, file: name + '.json' };
    }
    /** The layout of a built-in base to compare a theme with at the size now (its "@<key>" file, or its fit), or null. */
    function baseLayout(target, base) {
        const key = sizedKey(target);
        if (!key) return res.builtinLayout(target, base);
        return res.builtinLayout(target, base + '@' + key) || fitMemo.get(base + '@' + key) || null;
    }

    /* ---------------- state ---------------- */

    const studio = {
        scenario: null,
        toggles: { night: false, music: false, nav: 'off', map: false, alert: 'off' },
        drive: null,
        editing: { panel: null, hud: null },   // { name, base, title, id, size: 'WxH' | null (the HUD's file suffix) }
        forced: { panel: null, hud: null },
        hold: false,
        demo: { playing: false },
        alertsDemo: { playing: false },        // the BMW warnings demo on the cluster (shared/alerts_demo.js)
    };
    const lastGood = { panel: null, hud: null };
    // every edit gets an id (studio.editing[t].id): a window whose id is no longer the current one has lost the edit
    // (another window took it over), and its drafts, saves and «Готово» are refused or kept apart
    // (from the clock, so ids keep growing across server restarts: a window's id from before a restart never matches a
    // new edit, and a larger id always means a later edit)
    let editSeq = Date.now();
    const curId = (target) => (studio.editing[target] ? studio.editing[target].id : null);
    const editOf = (target, b) => {
        const ed = studio.editing[target];
        return ed && (b.edit === undefined || b.edit === ed.id) ? ed : null;
    };
    // a layout as the engine draws it: the save dialog only renames it, so name and _studio don't count
    const drawnJson = (l) => { const c = Object.assign({}, l); delete c.name; delete c._studio; return JSON.stringify(c); };
    let engines = {};                                    // target -> engineUp
    let reports = { panel: null, hud: null };            // target -> engineReport (+ shaders)
    let visibles = { panel: null, hud: null };           // target -> latest 'visible'
    let checks = { panel: null, hud: null }, checkJ = { panel: '', hud: '' };
    let statusBy = { panel: '', hud: '' };

    const studioMsg = () => Object.assign({ t: 'studio' }, JSON.parse(JSON.stringify(studio)));
    const broadcastStudio = () => ctx.send(studioMsg());
    const enginesMsg = () => ({ t: 'engines', list: TARGETS.filter((t) => engines[t]).map((t) => {
        const e = engines[t];
        return { target: t, app: e.app, label: e.label, size: e.size, design: e.design || e.size, layoutsDir: e.layoutsDir ? rel(e.layoutsDir) : null };
    }) });

    /* ---------------- talking to run-app ---------------- */

    let ridSeq = 0;
    const pending = new Map();      // rid -> { resolve, reject, timer, child, meta }
    function alive() { const c = ctx.child(); return c && c.connected ? c : null; }
    function toChild(msg) { const c = alive(); if (c) { try { c.send(msg); } catch (e) { /* exiting */ } } }
    /** Sends msg with a rid; resolves with run-app's reply, or rejects (409 app_not_running, 504 timeout). */
    function ipc(msg, meta) {
        const c = alive();
        if (!c) return Promise.reject(httpError(409, 'app_not_running'));
        const rid = ++ridSeq;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { pending.delete(rid); reject(httpError(504, 'timeout')); }, IPC_MS);
            pending.set(rid, { resolve, reject, timer, child: c, meta: meta || null });
            try { c.send(Object.assign({}, msg, { rid })); } catch (e) {
                clearTimeout(timer); pending.delete(rid); reject(httpError(409, 'app_not_running'));
            }
        });
    }

    /* ---------------- signals and toggles ---------------- */

    /** Merge a patch into the manual values (null deletes), and tell the app (API.md §4 patch semantics). */
    function applyPatch(patch) {
        const S = ctx.state;
        const v = (S.signals && S.signals.values) || {};
        Object.keys(patch).forEach((k) => { if (patch[k] === null) delete v[k]; else v[k] = patch[k]; });
        if (!S.signals || S.signals.mode !== 'manual') {
            S.signals = { t: 'signals', mode: 'manual', values: v };
            toChild(S.signals);
        } else {
            S.signals.values = v;
            toChild({ t: 'patch', values: patch });
        }
        studio.toggles.music = typeof v.mediaTitle === 'string' && v.mediaTitle !== '';
        ctx.sceneChanged();          // BMW's own pop-up and warning on the backdrop
    }

    // the red collision warning: BMW drops one that has been on 20 s (bmw_alerts.js), so it is armed again every 15 s
    let redTimer = null, gapTimer = null;
    function stopRearm() { clearInterval(redTimer); redTimer = null; clearTimeout(gapTimer); gapTimer = null; }
    function rearmSoon() {
        clearTimeout(gapTimer);
        gapTimer = setTimeout(() => { gapTimer = null; applyPatch({ wbk: 2, wbkSymbol: sig.COLLISION }); }, REARM_GAP_MS);
    }
    function rearm() { applyPatch({ wbk: 0 }); rearmSoon(); }

    function settingValue(key) { const s = ctx.settings(); return s && s.values ? s.values[key] : undefined; }

    /** Why a toggles object is bad, or ''. */
    function togglesError(t) {
        if (!t || typeof t !== 'object' || Array.isArray(t)) return 'toggles must be an object';
        for (const k of Object.keys(t)) {
            const v = t[k];
            if (k === 'night') { if (v !== true && v !== false && v !== null) return 'night: true or false'; }
            else if (k === 'music') { if (v !== true && v !== false) return 'music: true or false'; }
            else if (k === 'nav') { if (sig.NAV.indexOf(v) < 0) return 'nav: one of ' + sig.NAV.join(', '); }
            else if (k === 'map') { if (v !== true && v !== false) return 'map: true or false'; }
            else if (k === 'alert') { if (sig.ALERT.indexOf(v) < 0) return 'alert: one of ' + sig.ALERT.join(', '); }
            else return 'no toggle "' + k + '"';
        }
        return '';
    }

    /** Applies toggles (any of night, music, nav, map, alert): their patch goes into `patch`, the rest is sent now. */
    function applyToggles(t, patch, after) {
        if (t.night !== undefined) {
            studio.toggles.night = t.night;
            toChild({ t: 'night', value: t.night });
        }
        if (t.music !== undefined) Object.assign(patch, sig.musicPatch(t.music));
        if (t.nav !== undefined) {
            studio.toggles.nav = t.nav;
            ctx.state.fakeNav = { t: 'nav', scenario: t.nav };
            toChild(ctx.state.fakeNav);
        }
        if (t.map !== undefined) {
            studio.toggles.map = t.map;
            if (t.map && settingValue('c_mapInTheme') !== true) toChild({ t: 'set', key: 'c_mapInTheme', value: true });
            if (ctx.waze) ctx.waze.set(t.map ? 'showing' : 'idle');
            else if (t.map) ctx.log('warn', 'studio: no fake Waze (WAZE_STATUS set from outside or BENCH_NO_WAZE=1): the map toggle only sets c_mapInTheme');
        }
        if (t.alert !== undefined) {
            const was = studio.toggles.alert, a = t.alert;
            stopRearm();
            studio.toggles.alert = a;
            if ((a === 'red' || a === 'both') && was === a) {
                // the same again: arm it once more now (off for a moment, then on)
                Object.assign(patch, sig.alertPatch(a), { wbk: 0 });
                after.push(rearmSoon);
            } else Object.assign(patch, sig.alertPatch(a));
            if (a === 'red') redTimer = setInterval(rearm, RED_REARM_MS);
        }
    }

    function setDrive(m) {
        studio.drive = m || null;
        ctx.state.drive = { t: 'drive', value: m ? sig.DRIVE[m] : null };
        toChild(ctx.state.drive);
    }

    function applyScenario(s) {
        const patch = Object.assign({}, s.signals || {}), after = [], t = {};
        ['night', 'music', 'nav', 'map', 'alert'].forEach((k) => { if (s[k] !== undefined) t[k] = s[k]; });
        applyToggles(t, patch, after);
        applyPatch(patch);
        after.forEach((f) => f());
        if (s.drive !== undefined) setDrive(s.drive);
        // 0.32: Maps on cluster's status fields over the fake's (map_lost: the HUD map's stream lost); none: cleared
        if (ctx.waze && ctx.waze.extra) ctx.waze.extra(s.woc || null);
        // 0.33.0: a speed camera (run-app.js CAM_PRESETS, as POST /api/bench/cam); none: off
        ctx.state.fakeCam = typeof s.cam === 'string' ? s.cam : '';
        toChild({ t: 'fakeCam', name: ctx.state.fakeCam });
        studio.scenario = s.id;
    }
    function loadScenarios() { return scenariosLib.load(scenariosDir, ctx.log); }

    /* ---------------- checks ---------------- */

    const myMemo = new Map();      // "<target>/<name>[@<key>]" -> { mtime, json }
    function myJson(target, name, key) {
        const stem = name + (key ? '@' + key : '');
        const f = path.join(layouts.dir(target), stem + '.json'), t = res.mtime(f);
        if (!t) return null;
        const m = myMemo.get(target + '/' + stem);
        if (m && m.mtime === t) return m.json;
        let json = null;
        try { json = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* broken: no visibility check */ }
        myMemo.set(target + '/' + stem, { mtime: t, json });
        return json;
    }
    /**
     * A my_ theme the engine drew fitted (no file for the HUD's size): its widgets where the engine put them (the
     * report's rects, target px) with the design file's class and stripRow, for the visibility check.
     */
    function fittedJson(rep, design) {
        const by = new Map();
        ((design && Array.isArray(design.widgets)) ? design.widgets : []).forEach((w) => { if (w && typeof w === 'object') by.set(String(w.id), w); });
        const widgets = (rep.widgets || []).filter((w) => !RESERVED(String(w.id))).map((w) => {
            const d = by.get(String(w.id)) || {};
            const out = { id: w.id, type: w.type, x: w.x, y: w.y, w: w.w, h: w.h };
            if (d.class !== undefined) out.class = d.class;
            if (d.stripRow !== undefined) out.stripRow = d.stripRow;
            return out;
        });
        return Object.assign({}, design || {}, { widgets });
    }
    const baseOf = (json) => (json && json._studio && typeof json._studio.base === 'string' && sec.isReadName(json._studio.base) ? json._studio.base : null);

    function computeCheck(target) {
        const rep = reports[target], other = reports[target === 'panel' ? 'hud' : 'panel'];
        const key = sizedKey(target);
        let json = null, base = null;
        if (rep) {
            const vis = visibles[target];
            const active = (vis && vis.seq === rep.seq && vis.active) || rep.active;
            const ed = studio.editing[target];
            if (ed && active === ed.name) { json = lastGood[target]; base = ed.base; }
            else if (active && /^my_/.test(active)) {
                const design = myJson(target, active, null);
                if (key && layouts.exists(target, active, key)) json = myJson(target, active, key);
                else if (key && rep.source === 'fit') json = fittedJson(rep, design);
                else json = design;
                base = baseOf(json) || baseOf(design);
            } else if (active && active !== 'off') base = active;
        }
        // a sized theme (the HUD's "@<key>" version) is compared with its base's "@<key>" version
        const baseJson = base ? baseLayout(target, base) : null;
        const size = rep && Array.isArray(rep.size) ? rep.size : sizeOf(target);
        const palette = target === 'hud' && !sameSize(size, SIZES.hud) && json && sameSize(json.size, size) ? res.palette(keyOf(size)) : null;
        return check.verdict({ target, rep, vis: visibles[target], other, shaders: rep ? rep.shaders : [], json, base, baseJson, res, size, palette });
    }
    function recheck() {
        TARGETS.forEach((t) => {
            let c;
            try { c = computeCheck(t); } catch (e) { ctx.log('warn', 'studio: check of ' + t + ' failed: ' + (e && e.stack || e)); return; }
            const j = JSON.stringify(c);
            if (j === checkJ[t]) return;
            checkJ[t] = j; checks[t] = c;
            ctx.send(c);
        });
    }

    /* ---------------- messages from run-app ---------------- */

    function onDraftResult(m, meta) {
        const t = m.target;
        if (m.ok && meta && meta.layout && sec.isTarget(t) && studio.editing[t] && studio.editing[t].name === meta.name &&
            (meta.id === undefined || meta.id === studio.editing[t].id)) {
            lastGood[t] = meta.layout;
            recheck();
        }
        const out = { t: 'draftResult', target: t, rid: m.rid, ok: !!m.ok, errors: m.errors || [], warnings: m.warnings || [], ms: m.ms || 0, seq: m.seq || 0 };
        ctx.send(out);
        return out;
    }

    const replayLater = { panel: false, hud: false };     // the replay waits for the engine's size (its first hello)
    function onEngineUp(m) {
        if (!sec.isTarget(m.target)) return;
        engines[m.target] = m;
        ctx.send(enginesMsg());
        // sent again when the engine's size changed (a new hello): the process is the same, only a replay that waited
        // for this size goes now
        if (m.again === true && !replayLater[m.target]) return;
        // replay what the studio shows on this display: night, then the draft or the forced theme, then the HUD's edit place
        if (m.again !== true) toChild({ t: 'night', value: studio.toggles.night });
        // a new engine is at its design size until cluster-render's hello: a draft or a forced theme of the HUD's size now
        // (480x240) waits for the engineUp that says it
        if (m.target === 'hud' && Array.isArray(m.size) && !sameSize(m.size, sizeOf('hud'))) { replayLater.hud = true; return; }
        replayLater[m.target] = false;
        const ed = studio.editing[m.target];
        if (ed && lastGood[m.target]) {
            ipc({ t: 'draft', target: m.target, name: ed.name, layout: lastGood[m.target] }, { name: ed.name, layout: lastGood[m.target], id: ed.id }).catch(() => {});
        } else if (studio.forced[m.target]) {
            const name = studio.forced[m.target];
            ipc({ t: 'look', target: m.target, name }).then((r) => {
                if (!r.ok && studio.forced[m.target] === name) { studio.forced[m.target] = null; broadcastStudio(); }
            }).catch(() => {});
        }
        if (m.target === 'hud' && ed) toChild({ t: 'editHud', on: true });
        // the map toggle pressed while the app was down (building, restarting): its setting never got there
        // (a bool is pressed only when it differs, so sending it again is harmless)
        if (m.target === 'panel' && studio.toggles.map) toChild({ t: 'set', key: 'c_mapInTheme', value: true });
    }

    function onReport(m) {
        if (!sec.isTarget(m.target)) return;
        const shaders = (m.effects || []).map((e) => {
            const s = res.shaderLevel(e.type, e.w, e.h, m.target);
            return { id: e.id, type: e.type, level: s.level, text: s.text };
        });
        const rep = Object.assign({}, m, { t: 'engineReport', shaders });
        reports[m.target] = rep;
        ctx.send(rep);
        recheck();
    }

    /** run-app's messages; true when handled here (server.js passes the rest on to the page as before). */
    function onMessage(m) {
        if (!m || typeof m !== 'object') return false;
        if ((m.t === 'reply' || m.t === 'draftResult') && m.rid !== undefined) {
            const p = pending.get(m.rid);
            if (p) { pending.delete(m.rid); clearTimeout(p.timer); }
            const out = m.t === 'draftResult' ? onDraftResult(m, p && p.meta) : m;
            if (p) p.resolve(out);
            return true;
        }
        if (m.t === 'engineUp') { onEngineUp(m); return true; }
        if (m.t === 'engineReport') { onReport(m); return true; }
        if (m.t === 'visible') {
            if (sec.isTarget(m.target)) { visibles[m.target] = m; ctx.send(m); recheck(); }
            return true;
        }
        if (m.t === 'values') {
            const playing = !!m.demo && Object.keys(m.demo).some((k) => m.demo[k] > 0), hold = !!m.hold, warns = m.alertsDemo > 0;
            if (playing !== studio.demo.playing || hold !== studio.hold || warns !== studio.alertsDemo.playing) {
                studio.demo = { playing }; studio.hold = hold; studio.alertsDemo = { playing: warns }; broadcastStudio();
            }
            return false;
        }
        if (m.t === 'status') { if (m.byTarget) statusBy = Object.assign({ panel: '', hud: '' }, m.byTarget); return false; }
        return false;
    }

    function resetApp() {
        engines = {};
        replayLater.panel = false; replayLater.hud = false;
        reports = { panel: null, hud: null };
        visibles = { panel: null, hud: null };
        if (studio.demo.playing || studio.hold || studio.alertsDemo.playing) { studio.demo = { playing: false }; studio.alertsDemo = { playing: false }; studio.hold = false; broadcastStudio(); }
        recheck();
    }
    function onExit(c) {
        pending.forEach((p, rid) => {
            if (p.child !== c) return;
            clearTimeout(p.timer); pending.delete(rid);
            p.reject(httpError(409, 'app_not_running'));
        });
        resetApp();
    }

    /* ---------------- the routes ---------------- */

    function needObject(b) { if (!b || typeof b !== 'object' || Array.isArray(b)) throw httpError(400, 'bad_request', 'Нужен JSON-объект'); return b; }
    function needTarget(t) { if (!sec.isTarget(t)) throw httpError(400, 'bad_request', 'target: panel или hud'); return t; }

    function layoutsList() {
        const out = {};
        TARGETS.forEach((t) => {
            const key = sizedKey(t);
            const builtin = res.builtins(t).map((b) => {
                const pic = res.previewName(t, b.name, key);
                return { name: b.name, title: b.title, preview: pic ? '/api/preview/' + t + '/' + pic + '.png' : null,
                    overridden: layouts.overridden(t, b.name, key), source: !key ? 'design' : layouts.hasSized(t, b.name, key) ? 'hand' : 'fit' };
            });
            builtin.push({ name: 'off', title: 'Выключено', preview: null, overridden: false, source: 'design' });
            const r = reports[t];
            out[t] = {
                size: sizeOf(t), key: keyOf(sizeOf(t)), design: SIZES[t].slice(), builtin, mine: layouts.mine(t, key),
                current: r ? { active: r.active, chosen: r.chosen, forced: r.forced, lookKey: r.lookKey, byMode: r.byMode, driveMode: r.driveMode,
                    modes: r.modes, hudLayout: r.hudLayout } : null,
            };
        });
        return out;
    }

    /** Shape checks a draft gets before it goes to the engine: [] or Russian errors. */
    function draftShapeErrors(layout) {
        if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return ['Тема должна быть JSON-объектом'];
        if (Buffer.byteLength(JSON.stringify(layout)) > layoutsLib.MAX_LAYOUT) return ['Тема больше 1 МиБ'];
        const errors = [];
        if (Array.isArray(layout.widgets)) {
            if (layout.widgets.length > MAX_WIDGETS) errors.push('Виджетов ' + layout.widgets.length + ', а можно не больше ' + MAX_WIDGETS);
            layout.widgets.forEach((w) => { if (w && typeof w.id === 'string' && RESERVED(w.id)) errors.push('id "' + w.id + '" занят движком'); });
        }
        return errors;
    }

    function sendDraft(target, name, layout) {
        return ipc({ t: 'draft', target, name, layout }, { name, layout, id: curId(target) });
    }
    /** After a request of an edit that another window took over meanwhile: the display goes back to the new owner's draft. */
    function backToOwner(target) {
        const cur = studio.editing[target];
        if (!cur || !lastGood[target]) return;
        sendDraft(target, cur.name, lastGood[target]).catch(() => {});
        if (target === 'hud') toChild({ t: 'editHud', on: true });
    }

    const GET = {};
    const POST = {};

    /** { size, key, estimated, targets, geometry } of the bench's HUD now. */
    function hudNow() {
        if (typeof ctx.hudInfo === 'function') return ctx.hudInfo();
        const size = sizeOf('hud'), g = hudgeo.geometry(res.freshOr('visible'), size);
        return { size, key: keyOf(size), estimated: !!g.estimated, targets: null, geometry: null };
    }
    GET['/api/state'] = () => ({
        app: ctx.APP_ID, port: ctx.PORT, build: ctx.build(), appState: alive() ? 'running' : 'stopped', studio: studioMsg(),
        hud: (() => { const h = hudNow(); return { size: h.size, key: h.key, estimated: h.estimated }; })(),
        targets: hudNow().targets, geometry: hudNow().geometry,
        engines: TARGETS.filter((t) => engines[t]).map((t) => enginesMsg().list.find((e) => e.target === t)),
        reports: { panel: reports.panel, hud: reports.hud }, checks: { panel: checks.panel, hud: checks.hud },
        visible: { panel: visibles.panel, hud: visibles.hud },
        status: { panel: statusBy.panel || '', hud: statusBy.hud || '' },
    });
    GET['/api/scenarios'] = () => ({ scenarios: loadScenarios().map((s) => ({ id: s.id, title: s.title, hint: s.hint, order: s.order, default: s.default === true })) });
    GET['/api/layouts'] = () => layoutsList();
    GET['/api/themes'] = () => res.themes();
    GET['/api/icons'] = () => ({ icons: res.icons() });

    POST['/api/scenario'] = (b) => {
        if (typeof b.id !== 'string' || !/^[a-z0-9_]+$/.test(b.id)) throw httpError(400, 'bad_request', 'id ситуации: латинские буквы, цифры и _');
        const s = loadScenarios().find((x) => x.id === b.id);
        if (!s) throw httpError(404, 'not_found', 'Нет такой ситуации');
        applyScenario(s);
        broadcastStudio();
        return { ok: true, studio: studioMsg() };
    };
    POST['/api/toggles'] = (b) => {
        const e = togglesError(b);
        if (e) throw httpError(400, 'bad_request', 'Неверный переключатель: ' + e);
        const patch = {}, after = [];
        applyToggles(b, patch, after);
        if (Object.keys(patch).length) applyPatch(patch);
        after.forEach((f) => f());
        broadcastStudio();
        return { ok: true, studio: studioMsg() };
    };
    POST['/api/signals'] = (b) => {
        const e = sig.patchError(b.patch);
        if (e) throw httpError(400, 'bad_request', 'Неверные сигналы: ' + e);
        const music = studio.toggles.music;
        applyPatch(b.patch);
        if (music !== studio.toggles.music) broadcastStudio();
        return { ok: true };
    };
    POST['/api/drive'] = (b) => {
        if (!('mode' in b) || (b.mode !== null && !sig.DRIVE[b.mode])) throw httpError(400, 'bad_request', 'mode: comfort, sport, eco или null');
        setDrive(b.mode);
        broadcastStudio();
        return { ok: true, studio: studioMsg() };
    };
    POST['/api/demo'] = async (b) => {
        const play = b.play !== false, at = Math.max(0, Number(b.at) || 0);
        const r = await ipc({ t: 'demo', play, at, hold: true });
        ctx.log('info', 'studio: ' + (play ? 'play' : 'stop') + ' the demo: ' + JSON.stringify(r.results));
        return { ok: !!r.ok, results: r.results || {} };
    };
    // the BMW warnings demo on the cluster (shared/alerts_demo.js): { play, at: s into it, step: index 0-9 or id }; the
    // speed is held at 0 for it, the drive demo stops first. Reply { ok, result: started | stopped | why not, at: ms, step }
    POST['/api/alerts-demo'] = async (b) => {
        const play = b.play !== false, at = Math.max(0, Number(b.at) || 0);
        if (b.step !== undefined && b.step !== null && typeof b.step !== 'number' && typeof b.step !== 'string') throw httpError(400, 'bad_request', 'step: номер шага (0-9) или его id');
        const r = await ipc({ t: 'alertsDemo', play, at, step: b.step, hold: true });
        ctx.log('info', 'studio: ' + (play ? 'show' : 'stop') + ' the BMW warnings demo: ' + (r.result || r.error));
        if (r.result === 'bad_step') throw httpError(400, 'bad_request', r.error);
        return { ok: !!r.ok, result: r.result || null, at: r.at || 0, step: r.step || null, error: r.error };
    };
    POST['/api/shift-test'] = async () => {
        const r = await ipc({ t: 'shiftTest', hold: true });
        return { ok: !!r.ok, results: r.results || {} };
    };
    POST['/api/restart'] = () => { ctx.restartApp('studio: restart button'); return { ok: true }; };

    POST['/api/look'] = async (b) => {
        const target = needTarget(b.target), name = b.name;
        if (!sec.isReadName(name)) throw httpError(400, 'bad_request', 'Неверное имя темы');
        if (studio.editing[target]) throw httpError(409, 'editing', 'Сначала закончите правку');
        // a my_ theme the HUD can draw now: a file for its size, or a design file (drawn fitted)
        if (/^my_/.test(name) && !layouts.existsFor(target, name, sizedKey(target))) throw httpError(404, 'not_found', 'Нет такой своей темы');
        const r = await ipc({ t: 'look', target, name });
        if (!r.ok) throw httpError(400, 'bad_request', 'Эту тему нельзя показать: ' + (r.error || '?'));
        studio.forced[target] = r.how === 'force' ? name : null;
        broadcastStudio();
        return r.how === 'force' ? { ok: true, how: 'force', name } : { ok: true, how: 'setting', key: r.key };
    };

    POST['/api/edit'] = async (b) => {
        const target = needTarget(b.target);
        // «Продолжить» (another window, or this one before a reload): take the running edit over with its last accepted
        // draft, unsaved changes included; the window that had it gets a new id in 'studio' and lets go
        if (b.resume === true) {
            const cur = studio.editing[target];
            if (!cur) throw httpError(409, 'not_editing', 'Эта тема сейчас не правится');
            if (!alive()) throw httpError(409, 'app_not_running');
            if (lastGood[target]) {
                // unsaved: the draft differs from the saved file (or, never saved, from its base): «Готово» must ask
                const plain = (l) => { const c = JSON.parse(drawnJson(l)); delete c._about; return JSON.stringify(c); };
                let unsaved = true;
                try {
                    const f = (layouts.existsFor(target, cur.name, sizedKey(target)) ? await layoutAt(target, cur.name) : null) || await layoutAt(target, cur.base);
                    if (f) unsaved = plain(f.layout) !== plain(lastGood[target]);
                } catch (e) { /* unreadable: say unsaved */ }
                studio.editing[target] = Object.assign({}, cur, { id: ++editSeq });
                broadcastStudio();
                const seq = reports[target] ? reports[target].seq : 0;
                ctx.log('info', 'studio: editing ' + target + ' ' + cur.name + ' taken over by another window');
                return { ok: true, target, id: editSeq, name: cur.name, title: cur.title, base: cur.base, unsaved, layout: JSON.parse(JSON.stringify(lastGood[target])),
                    draft: { ok: true, errors: [], warnings: [], ms: 0, seq } };
            }
            // no accepted draft to go on from: the saved file, or a fresh copy of the base
            b = { target, from: layouts.existsFor(target, cur.name, sizedKey(target)) ? cur.name : cur.base };
        }
        const from = b.from;
        if (!sec.isReadName(from) || from === 'off') throw httpError(400, 'bad_request', 'Эту тему нельзя изменить');
        // on a HUD of another size: the theme's version for that size, in its px (hand-made, else the engine's fit:
        // IPC, 409 app_not_running without an app)
        const key = sizedKey(target);
        let got;
        try { got = await layoutAt(target, from); } catch (e) {
            if (e && e.status) throw e;
            throw httpError(400, 'bad_request', 'Файл темы испорчен: ' + e.message);
        }
        if (!got) throw httpError(400, 'bad_request', 'Нет такой темы');
        if (!alive()) throw httpError(409, 'app_not_running');
        let name, title, base, layout = got.layout;
        if (got.kind === 'mine') {
            name = from;
            base = baseOf(layout);
            title = (layout._studio && typeof layout._studio.title === 'string' && layout._studio.title) || (typeof layout.name === 'string' && layout.name) || from;
            if (key && got.source !== 'hand') {
                // a my_ theme without a file for this size: its fit becomes my_<name>@<key>.json when saved
                layout = JSON.parse(JSON.stringify(layout));
                layout.size = sizeOf(target);
                layout._studio = Object.assign({}, layout._studio && typeof layout._studio === 'object' ? layout._studio : {}, { size: key });
                delete layout._studio.saved;
            }
        } else {
            const c = layouts.copyName(target, from, key);
            name = c.name;
            base = from;
            title = 'Моя ' + res.titleOf(target, from) + (c.n > 1 ? ' ' + c.n : '');
            layout = JSON.parse(JSON.stringify(layout));
            layout.name = title;
            layout._studio = Object.assign({ base: from, title, created: new Date().toISOString() }, key ? { size: key } : {});
            layout._about = 'Своя тема из Cat Clusters Studio, основа ' + from + (key ? ' (HUD ' + sizeRu(sizeOf(target)) + ')' : '');
            if (key) layout.size = sizeOf(target);
        }
        const was = studio.editing[target], wasGood = lastGood[target], wasForced = studio.forced[target];
        const id = ++editSeq;
        studio.editing[target] = { name, base, title, id, size: key };
        studio.forced[target] = null;
        lastGood[target] = null;
        if (target === 'hud') toChild({ t: 'editHud', on: true });
        let draft;
        try { draft = await sendDraft(target, name, layout); } catch (e) {
            if (curId(target) === id) {                 // (unless another window took it over meanwhile)
                studio.editing[target] = was; lastGood[target] = wasGood; studio.forced[target] = wasForced;
                if (target === 'hud' && !was) toChild({ t: 'editHud', on: false });
            }
            throw e;
        }
        broadcastStudio();
        ctx.log('info', 'studio: editing ' + target + ' ' + name + (key ? '@' + key : '') + (got.kind === 'mine' ? '' : ' (a copy of ' + from + ')') +
            (got.source === 'fit' ? ', from its fit for ' + key : ''));
        return { ok: true, target, id, name, title, base, layout, draft, size: sizeOf(target), source: got.source };
    };

    POST['/api/draft'] = async (b) => {
        const target = needTarget(b.target), ed = editOf(target, b);
        if (!ed || b.name !== ed.name) throw httpError(409, 'not_editing', 'Эта тема сейчас не правится');
        const errors = draftShapeErrors(b.layout);
        const se = errors.length ? '' : sizeError(target, b.layout);
        if (se) errors.push(se);
        if (errors.length) return { ok: false, target, errors, warnings: [], ms: 0, seq: reports[target] ? reports[target].seq : 0 };
        const r = await sendDraft(target, ed.name, b.layout);
        if (curId(target) !== ed.id) {                   // taken over while the engine drew it: not ours to show
            backToOwner(target);
            throw httpError(409, 'not_editing', 'Эту правку уже ведёт другое окно');
        }
        return { ok: r.ok, target, rid: r.rid, errors: r.errors, warnings: r.warnings, ms: r.ms, seq: r.seq };
    };

    POST['/api/edit/end'] = async (b) => {
        const target = needTarget(b.target);
        // «Готово» of a window whose edit another window took over ends nothing
        if (studio.editing[target] && !editOf(target, b)) throw httpError(409, 'not_editing', 'Эту правку уже ведёт другое окно');
        const ed = studio.editing[target];
        const name = ed ? ed.name : null, id = ed ? ed.id : null;
        let showing = null;
        // the HUD's place first, so the report of draftEnd's rebuild already has it back (editHud false)
        if (target === 'hud') toChild({ t: 'editHud', on: false });
        if (alive()) {
            const r = await ipc({ t: 'draftEnd', target, name });
            showing = r.showing || null;
        }
        if (curId(target) !== id) {                      // «Продолжить» in another window meanwhile: that edit goes on
            backToOwner(target);
            return { ok: true, showing: null, takenOver: true };
        }
        studio.editing[target] = null;
        lastGood[target] = null;
        studio.forced[target] = name && layouts.existsFor(target, name, sizedKey(target)) ? name : null;
        broadcastStudio();
        recheck();
        return { ok: true, showing };
    };

    POST['/api/save'] = async (b) => {
        // ed: the edit this save belongs to (a window whose edit was taken over saves as a stranger: no edit, and an
        // existing file needs overwrite)
        const target = needTarget(b.target), name = b.name, ed = editOf(target, b);
        if (!sec.isWriteName(name)) throw httpError(400, 'bad_request', 'Имя файла: my_ и дальше латинские буквы, цифры и _ (до 40)');
        const shape = draftShapeErrors(b.layout);
        if (!shape.length && sizeError(target, b.layout)) shape.push(sizeError(target, b.layout));
        if (shape.length) throw httpError(422, 'invalid', 'Тема не прошла проверку', { errors: shape });
        // the file: my_<name>@<WxH>.json for a layout of a HUD of another size ("size" set, the size now), else my_<name>.json
        const key = target === 'hud' && Array.isArray(b.layout.size) && !sameSize(b.layout.size, SIZES.hud) ? keyOf(b.layout.size) : null;
        if (layouts.exists(target, name, key) && !(ed && ed.name === name) && b.overwrite !== true) throw httpError(409, 'exists', 'Тема с таким именем уже есть');
        // only what the engine drew goes to a file: a document it refused (or never saw) is drawn as a draft first
        if (ed && alive() && (!lastGood[target] || drawnJson(lastGood[target]) !== drawnJson(b.layout))) {
            const d = await sendDraft(target, ed.name, b.layout);
            if (!d.ok) throw httpError(422, 'invalid', 'Движок не принял эту тему', { errors: d.errors || [] });
        }
        const r = await ipc({ t: 'save', target, name, layout: b.layout });
        // still the same edit after the engine's answers? if another window took it over (or ended it) meanwhile, the
        // file is written all the same, but the edit and the display are that window's business
        const still = !!ed && curId(target) === ed.id;
        if (ed && !still) backToOwner(target);
        if (!r.ok) throw httpError(422, 'invalid', 'Тема не прошла проверку движка', { errors: r.errors || [] });
        const layout = JSON.parse(JSON.stringify(b.layout));
        const st = layout._studio && typeof layout._studio === 'object' && !Array.isArray(layout._studio) ? layout._studio : {};
        // the theme's name is what the car's page shows: the gallery title follows it
        const title = typeof layout.name === 'string' && layout.name.trim() ? layout.name.trim() : (typeof st.title === 'string' && st.title) || name;
        if (typeof layout.name !== 'string' || !layout.name.trim()) layout.name = title;
        layout._studio = Object.assign({}, st, { title, saved: new Date().toISOString() });
        if (!layout._studio.base && ed) layout._studio.base = ed.base;
        const engineDir = engines[target] && engines[target].layoutsDir;
        if (!engineDir || path.resolve(r.dir || '') !== path.resolve(engineDir)) throw httpError(400, 'bad_request', 'Движок сообщил другую папку тем: ' + r.dir);
        let w;
        try { w = layouts.write(target, name, layout, engineDir, key); } catch (e) {
            throw httpError(400, 'bad_request', e.code === 'bad_request' ? e.message : 'Не удалось записать тему: ' + e.message);
        }
        myMemo.delete(target + '/' + name + (key ? '@' + key : ''));
        ctx.log('info', 'studio: saved ' + rel(w.file) + ' (history ' + rel(w.history) + ')');
        if (still) {
            const moved = ed.name !== name;
            studio.editing[target] = { name, base: layout._studio.base || ed.base, title, id: ed.id, size: key };
            if (moved) {
                lastGood[target] = null;
                try { await sendDraft(target, name, layout); } catch (e) { ctx.log('warn', 'studio: the draft under the new name ' + name + ' failed: ' + e.message); }
            } else if (lastGood[target]) lastGood[target] = layout;
            broadcastStudio();
        }
        recheck();
        return { ok: true, name, file: rel(w.file), history: rel(w.history) };
    };

    /** GET routes with parameters. */
    async function getParam(url, query) {
        let m = /^\/api\/layout\/([^/]+)\/([^/]+)$/.exec(url);
        if (m) {
            // the theme as the display draws it at its size now (API.md §5.1)
            const target = needTarget(m[1]), name = m[2];
            if (!sec.isReadName(name)) throw httpError(404, 'not_found');
            let got;
            try { got = await layoutAt(target, name); } catch (e) {
                if (e && e.status) throw e;
                throw httpError(400, 'bad_request', 'Файл темы испорчен: ' + e.message);
            }
            if (!got) throw httpError(404, 'not_found', 'Нет такой темы');
            return { json: { target, name, kind: got.kind, layout: got.layout, size: sizeOf(target), source: got.source, fitK: got.fitK, file: got.file } };
        }
        m = /^\/api\/preview\/([^/]+)\/([a-z0-9_]{1,48}(?:@\d{2,4}x\d{2,4})?)\.png$/.exec(url);
        if (m) {
            const target = m[1], name = m[2];
            if (!sec.isTarget(target)) throw httpError(404, 'not_found');
            const q = /(?:^|&)size=([a-z]+)/.exec(query || '');
            const size = q ? q[1] : 'small';
            if (['small', 'big', 'full'].indexOf(size) < 0 || (size === 'full' && target !== 'hud')) throw httpError(404, 'not_found');
            let p = null;
            try { p = res.previewPng(target, name, size); } catch (e) { ctx.log('warn', 'studio: preview ' + target + '/' + name + ': ' + e.message); }
            if (!p) throw httpError(404, 'not_found', 'Нет картинки');
            return { png: p };
        }
        m = /^\/api\/fonts\/([^/]+)$/.exec(url);
        if (m) {
            // with the palette of the HUD's size now (docs/F_SERIES_HUD.md §7): its fonts listed, derived ones included
            const target = needTarget(m[1]), key = sizedKey(target);
            const f = res.freshOr('hud_fit'), now = key ? res.palette(key) : null;
            return { json: { target, size: sizeOf(target), key: keyOf(sizeOf(target)), fonts: res.fonts(target, now),
                palette: target === 'hud' && f && f.PALETTE ? f.PALETTE : null, paletteNow: now } };
        }
        return null;
    }

    /**
     * An /api/* request. body: the parsed JSON of a POST (server.js reads it after the security checks). Always answers.
     */
    async function handle(req, resp, url, query, body) {
        try {
            if (req.method === 'GET') {
                if (GET[url]) return sec.sendJson(resp, 200, GET[url]());
                const r = await getParam(url, query);
                if (r && r.json) return sec.sendJson(resp, 200, r.json);
                if (r && r.png) {
                    if (req.headers['if-none-match'] === r.png.etag) { resp.writeHead(304, { etag: r.png.etag, 'cache-control': 'no-cache' }); return resp.end(); }
                    resp.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache', etag: r.png.etag, 'x-content-type-options': 'nosniff' });
                    return resp.end(r.png.bytes);
                }
                throw httpError(404, 'not_found');
            }
            if (req.method === 'POST' && POST[url]) {
                const out = await POST[url](needObject(body));
                return sec.sendJson(resp, 200, out);
            }
            throw httpError(404, 'not_found');
        } catch (e) {
            if (e && e.status) return sec.sendError(resp, e.status, e.code, e.ru, e.extra);
            ctx.log('error', 'studio: ' + req.method + ' ' + url + ' failed: ' + (e && e.stack || e));
            return sec.sendError(resp, 400, 'bad_request', 'Не получилось: ' + (e && e.message || e));
        }
    }

    /* ---------------- hooks for server.js ---------------- */

    return {
        handle,
        onMessage,
        onExit,
        /** Whether the HUD is being edited (the bench's HUD size can't change then: 409 editing). */
        hudEditing() { return !!studio.editing.hud; },
        /**
         * The bench's HUD size changed (POST /api/bench/hud), before its clients are closed: the HUD's report is old now,
         * and a my_ theme shown on it that has no file the new size can draw lets go (the settings' choice shows).
         */
        onHudSize() {
            reports.hud = null; visibles.hud = null;
            const f = studio.forced.hud;
            if (f && !layouts.existsFor('hud', f, sizedKey('hud'))) {
                studio.forced.hud = null;
                toChild({ t: 'force', target: 'hud', name: null });
            }
            broadcastStudio();
            recheck();
        },
        /** Before the app's first fork: the default situation into the state server.js replays. */
        init() {
            const def = loadScenarios().find((s) => s.default === true);
            if (def) { applyScenario(def); ctx.log('info', 'studio: situation "' + def.title + '" (' + def.id + ')'); }
        },
        /** A new app process is about to start: per-app state goes, shared/ modules are read again. */
        beforeFork() { res.dropCache(); myMemo.clear(); fitMemo.clear(); resetApp(); },
        /** Extra environment for run-app: the night override from the start, so the first build is already right. */
        forkEnv() { const n = studio.toggles.night; return { BENCH_NIGHT: n === true ? '1' : n === false ? '0' : '' }; },
        /** The latest of each studio event, for a page that just connected (after server.js's own burst and 'build'). */
        onConnect(r) {
            ctx.send(enginesMsg(), r);
            TARGETS.forEach((t) => { if (reports[t]) ctx.send(reports[t], r); });
            TARGETS.forEach((t) => { if (visibles[t]) ctx.send(visibles[t], r); });
            TARGETS.forEach((t) => { ctx.send(checks[t] || computeCheck(t), r); });
            ctx.send(studioMsg(), r);
        },
        /** The engineer page replaced the signals (POST /signals). */
        legacySignals() {
            stopRearm();
            const v = (ctx.state.signals && ctx.state.signals.values) || {};
            studio.scenario = null;
            studio.toggles.music = typeof v.mediaTitle === 'string' && v.mediaTitle !== '';
            studio.toggles.alert = sig.alertOf(v);
            broadcastStudio();
        },
        legacyDrive(value) { studio.drive = sig.DRIVE_OF[value] || null; broadcastStudio(); },
        legacyNav(scenario) { studio.toggles.nav = scenario; broadcastStudio(); },
        stop() { stopRearm(); },
    };
};
