'use strict';
/**
 * hud_fit_check.js - checks the HUD's layouts for the HUD sizes cluster-render can say (docs/F_SERIES_HUD.md 12):
 *
 *   node tools/hud_fit_check.js [--verbose] [--partial]
 *
 * One line per check ("ok", "FAIL", "skip", "info"), exit 1 on any failure.
 *   1. The design path is unchanged: every built-in 800x480 HUD layout resolves as itself, no fit at 800x480, the
 *      visibility warnings are today's to the byte, the 800x480 geometry is HUD_WINDOW / HUD_BMW.
 *   2. Every hand-made <name>@480x240.json (the 12 themes, grid and wincal): the hard rules of 10.2 for a theme (inside
 *      the window less 6 px, 6 px from BMW's items, no image widgets over each other, palette fonts in boxes tall enough,
 *      at most 8 layers a connection with the DEMO tag and 2 MiB of images, no {{speed}}), the calibration rules for
 *      grid and wincal (inside the target, 8 layers a connection, 4 MiB, fonts resolve); the base's name, slot ids from
 *      the base's and every slot token declared; no visibility warning; every font resolves. A missing file fails,
 *      or is skipped with --partial (while the layouts are being written).
 *   3. The fit: every built-in theme fitted to 480x240 and 353x203 is valid there, inside the target, its fonts resolve,
 *      its nav at least 150x57, at most 8 layers a connection (spread as the engine does); its parts under or near
 *      BMW's items and its image overlaps are counted, not failed.
 *   2b. (0.30.0) Daily 480x240's arrival row ({{eta}}): over the directions, off with them, in the palette's label@15 and a
 *      box tall enough, the longest arrival in its width as drawn ("dropTail": whole parts from the end, ARRIVE and the
 *      hour never cut, also 12 h with two-digit hours and 4-digit km), clear of the clock, the oil and the nav, inside the window less
 *      6 px and 6 px off BMW's items, at most 8 layers a connection with the DEMO tag with it and with the directions off.
 *   2c. (0.31.0) Daily 480x240's run card (run_card, {{runCard}}: shared/runs.js hudText): in the arrival's place, only
 *      while a card shows ("showWhen" runCard, the arrival "!runCard"), label@15 with spacing 1, right, "runTone"; the
 *      longest line of every kind, time (the slowest that still gets a card) and ending in its 200 px, every character in
 *      the font, clear of every other text that can show with it, at most 8 layers a connection with the DEMO tag.
 *   2d. (0.34.0) Auto (auto@480x240.json, auto.json; shared/hud_auto.js): the widgets and their "showWhen" (the lights,
 *      gear and SHIFT at full load; the oil can, bar and figure while cold and not at full load; the event line and the
 *      directions always), inside the window less 6 px and off BMW's items, the event line clear of the lights, gear and
 *      SHIFT, in label@15 (800x480: label) with spacing 1 in a box tall enough, "navHide"; the directions at least 150x57,
 *      "nearOnly", off with «Подсказки поворотов: выкл.»; one icon (the oil can), no image over another; at most 8
 *      layers a connection with the DEMO tag at either size. auto@480x240 goes through 2 with the other themes.
 *   4. Units: the client's parseTargets, derived fonts (glyph set, cell height, tabular digits), a baked file winning,
 *      capHeight / minPx, the palette's ink, the proportional geometry, the fit moving a stacked label and value apart
 *      and growing a small nav, a nav's "nearOnly" asking the directions with near.
 *   5. (0.36.0) The cluster themes' map windows: Track, GT3, Sport, M view and Vector open and close theirs without a
 *      rebuild ("mapLive": no widget toggled on mapUp, an image widget that swaps with the map on a layer of its own, no
 *      framed box that comes and goes, none filled over the hole); M builds again (both its versions at once would not fit).
 *      On the engine (cluster-render faked): GT3 and Sport built with the map down, the map up and down again: no
 *      rebuild, the same layers, the hole cut and closed, the no-map parts hidden and the map parts shown and back; at
 *      most 8 layers a connection with the DEMO tag and "Map at night" 80 %, at most 10 MiB of pixel memory.
 *   6. (0.36.0) The drive mode in every {{mode}} / {{modeS}} text box, both targets: the longest name fits its box in
 *      the font it is drawn in ("fit" as the engine picks it, never cut by "ellipsis"), every character in that font;
 *      {{modeS}} (SPORT+, SPORT IND, ECO PRO IND...) only where the full name does not fit. The names are the engine's
 *      own when it resolves {{modeS}}, else the expected ones (skip line). 6b: every text with a unit ({{u:...}}) drawn as
 *      itself in metric and in US units (Ribbon's average said «km-h»).
 *   7. (0.36.0) The layouts' notes ("_about") name no generator script or file under design/ that is not in the
 *      repository (panel track.json: its generator's move is checked elsewhere).
 *   8. (0.36.0) Every cluster font is drawn by a layout or named by the engine, and tools/bake_fonts.py bakes exactly
 *      the cluster fonts there are (m_val and m_unit were neither).
 *   9. (0.36.0) The gallery pictures (tools/previews.py), both targets and the 480x240 HUD: one for every theme,
 *      shot in metric units ("units": "metric"), its big and small pictures whole.
 * Also run node tools/shader_budget.js and the ES2017 check on the car files.
 *
 * It loads shared/ from the repo as the car does: "./kit/<x>" asked by a file in shared/ is kit/runtime/<x>.js, and a
 * data folder shared/hud (shared/panel) is apps/cat_clusters/hud (panel). Layouts get a temporary data folder.
 * Plain Node 8 (the car's 8.16.2): no optional chaining, no ??, no object spread, no dependencies.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const PARTIAL = process.argv.indexOf('--partial') >= 0;

/* ---------------- the car's module layout ---------------- */

const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) {
        return realResolve.call(this, path.join(ROOT, 'kit', 'runtime', m[1]), parent, isMain, opts);
    }
    return realResolve.call(this, req, parent, isMain, opts);
};
// a baked font for test 4 (served as fonts/label@199.json: small.json, so it shows which one won)
const FAKE_BAKED = 'label@199';   // a size no layout uses
const pack = require(path.join(ROOT, 'kit', 'runtime', 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => {
    const own = path.dirname(dir) === SHARED;
    const d = packOpen(own ? path.join(APP, path.basename(dir)) : dir);
    if (!own || path.basename(dir) !== 'hud') return d;
    const json = d.json, has = d.has;
    d.json = (rel) => (rel === 'fonts/' + FAKE_BAKED + '.json' ? json('fonts/small.json') : json(rel));
    d.has = (rel) => rel === 'fonts/' + FAKE_BAKED + '.json' || has(rel);
    return d;
};

const visible = require(path.join(SHARED, 'visible.js'));
const hudFit = require(path.join(SHARED, 'hud_fit.js'));
const Layouts = require(path.join(SHARED, 'layouts.js'));
const text = require(path.join(SHARED, 'hud_text.js')).of('hud');
const DemoShow = require(path.join(SHARED, 'demo_script.js'));
const HudApp = require(path.join(SHARED, 'hud.js'));
const parseTargets = require(path.join(SHARED, 'cluster_render_client.js')).parseTargets;

/* ---------------- output ---------------- */

let failed = 0, passed = 0, skipped = 0;
function line(kind, what, why) { console.log(kind + ' ' + what + (why ? ': ' + why : '')); }
function ok(cond, what, why) {
    if (cond) { passed++; line('ok  ', what, VERBOSE ? why : ''); } else { failed++; line('FAIL', what, why); }
    return cond;
}
function skip(what, why) { skipped++; line('skip', what, why); }
function info(what, why) { line('info', what, why); }
function detail(s) { if (VERBOSE) console.log('       ' + s); }

/* ---------------- what the checks share ---------------- */

const DESIGN = [800, 480], F40 = [480, 240], IDRIVE8 = [353, 203];
const THEMES = ['track', 'sport', 'redline', 'shiftonly', 'boost', 'mview', 'daily', 'minimal', 'cruise', 'retro', 'vector', 'warmup', 'auto'];
const CAL = ['grid', 'wincal'];
const IMAGE_TYPES = HudApp.IMAGE_TYPES;
const BUDGET = HudApp.LAYER_BUDGET;
// a palette font's least text box height (docs/F_SERIES_HUD.md 7: a derived font can be 1 px taller than a baked one)
const MIN_BOX_H = { 'label@15': 20, 'mid@20': 23, 'mid@24': 27, 'big@26': 26, 'big@30': 30, 'hero@44': 35, 'hero@56': 43,
    'd7_mid@20': 24, 'd7_hero@48': 52, 'np_title@18': 22, 'np_small@16': 20 };
const SLOT_TOKEN = /\{\{slot(?:Head|HeadS|HeadU|Unit|Suffix)?:([^}]+)\}\}/g;

const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const defaults = {};
(spec.settings || []).forEach((s) => { defaults[s.key] = s.default; });
/** A HUD setting's default (its h_ key, else the shared one). */
function setting(k) { return defaults['h_' + k] !== undefined ? defaults['h_' + k] : defaults[k]; }
/** hud.js _toggleOn on the defaults. */
function toggleOn(t) {
    const not = t.charAt(0) === '!';
    const k = not ? t.slice(1) : t, eq = k.indexOf('=');
    const on = eq > 0 ? String(setting(k.slice(0, eq))) === k.slice(eq + 1) : setting(k) !== false;
    return not ? !on : on;
}
const isNum = (v) => typeof v === 'number' && isFinite(v);
const rectsOf = (w) => (Array.isArray(w.boxes) ? w.boxes : Array.isArray(w.tiles) ? w.tiles : [w])
    .filter((b) => b && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h))
    .map((b) => ({ id: b === w ? String(w.id) : w.id + '.' + b.id, x: b.x, y: b.y, w: b.w, h: b.h }));
const fontsOfW = (w) => [w.font].concat(Array.isArray(w.fit) ? w.fit : []).filter((f) => typeof f === 'string');
const hit = (a, b) => a.x < b[2] && a.x + a.w > b[0] && a.y < b[3] && a.y + a.h > b[1];

/**
 * The layers a layout needs on `size` as the engine plans them (defaults for the toggles; every theme its widgets
 * name, the worst one counted), with the DEMO tag when `demo`: { counts, imageBytes, theme }.
 */
function budget(layout, size, demo, fitted) {
    const geo = visible.hudGeometry(size), area = size[0] * size[1];
    const themes = [layout.theme || setting('dayTheme') || 'classic'];
    (layout.widgets || []).forEach((w) => (Array.isArray(w.themes) ? w.themes : []).forEach((t) => { if (themes.indexOf(t) < 0) themes.push(t); }));
    let worst = null;
    // a fitted layout first spreads every widget, one layer left for the DEMO tag (hud.js _resolveLayout)
    if (fitted) hudFit.spread(layout.widgets, (l) => HudApp.planBudget(l, size, isNum(layout.packWaste) ? layout.packWaste : Infinity).counts, BUDGET - 1, 4);
    themes.forEach((th) => {
        const shown = layout.widgets.filter((w) => !(w.toggle && !toggleOn(w.toggle)) && !(w.themes && w.themes.indexOf(th) < 0));
        const waste = isNum(layout.packWaste) ? layout.packWaste : Infinity;
        // then the shown ones, as the engine does (hud.js _rebuildInner)
        if (fitted) hudFit.spread(shown, (l) => HudApp.planBudget(l, size, waste).counts, BUDGET, 4);
        if (demo) {
            const self = { _connOf: HudApp.prototype._connOf };
            const tag = DemoShow.tagWidget('hud', shown, (l) => {
                const p = HudApp.prototype._plan.call(self, l, Math.floor(area / 4), waste);
                const counts = HudApp.prototype._connCounts.call(self, p);
                return { over: counts.some((k) => k > BUDGET), layers: p.length, px: p.reduce((a, e) => a + (e.kind === 'sheet' ? e.w * e.h : 0), 0) };
            }, geo);
            if (tag) shown.push(tag);
        }
        const b = HudApp.planBudget(shown, size, waste);
        const most = Math.max.apply(null, b.counts.concat([0]));
        if (!worst || most > worst.most || (most === worst.most && b.imageBytes > worst.imageBytes)) {
            worst = { most, counts: b.counts, imageBytes: b.imageBytes, theme: th };
        }
    });
    return worst;
}

/** Every font of a layout loads (baked, the base, or derived): the names that don't. */
function badFonts(layout) {
    const bad = [];
    (layout.widgets || []).forEach((w) => fontsOfW(w).forEach((f) => {
        try { text.loadFont(f); } catch (e) { if (bad.indexOf(f) < 0) bad.push(f); }
    }));
    return bad;
}

/** 0.24.0's HUD visibility check (visible.js before the hello size), for the "today's strings" comparison. */
function check024(widgets) {
    const out = [], win = { x: 120, y: 100, w: 560, h: 280 }, B = [120, 235, 350, 380];
    const all = [];
    widgets.forEach((w) => {
        const sub = w && (w.boxes || w.tiles);
        if (Array.isArray(sub)) sub.forEach((b) => { if (b) all.push(Object.assign({}, b, { id: w.id + '.' + b.id })); });
        else all.push(w);
    });
    all.forEach((w) => {
        if (!w || typeof w.x !== 'number' || typeof w.y !== 'number' || typeof w.w !== 'number' || typeof w.h !== 'number') return;
        const id = String(w.id);
        const d = Math.max(win.x - w.x, win.y - w.y, (w.x + w.w) - (win.x + win.w), (w.y + w.h) - (win.y + win.h));
        if (d > 0) out.push(id + ': ' + Math.ceil(d) + ' px outside the visible HUD window ' + win.x + ',' + win.y + ' ' + win.w + 'x' + win.h);
        if (w.x < B[2] && w.x + w.w > B[0] && w.y < B[3] && w.y + w.h > B[1]) {
            out.push(id + ': under BMW\'s own speed / Sport rev band x' + B[0] + '-' + B[2] + ' y' + B[1] + '-' + B[3]);
        }
    });
    return out;
}

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hud_fit_check-'));
const layouts = new Layouts(tmp, quiet, DESIGN.slice(), 'hud');
const builtinDir = path.join(APP, 'hud', 'layouts');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const designNames = fs.readdirSync(builtinDir).filter((f) => /^[a-z0-9_-]+\.json$/i.test(f)).map((f) => f.replace(/\.json$/, '')).sort();

/* ---------------- 1. the design path ---------------- */

function designPath() {
    console.log('# 1. the 800x480 path is unchanged');
    ok(hudFit.plan(DESIGN, DESIGN) === null, 'plan(800x480, 800x480) is null');
    const g = visible.hudGeometry(DESIGN);
    ok(JSON.stringify(g.window) === JSON.stringify(visible.HUD_WINDOW), 'hudGeometry(800x480).window is HUD_WINDOW', JSON.stringify(g.window));
    ok(JSON.stringify(g.bmw[0].box) === JSON.stringify(visible.HUD_BMW) && g.bmw.length === 1 && g.estimated === false && g.margin === 0,
        'hudGeometry(800x480): one BMW box, HUD_BMW, measured', JSON.stringify(g.bmw));
    const geo = visible.hudGeometry(DESIGN);
    designNames.forEach((name) => {
        const file = readJson(path.join(builtinDir, name + '.json'));
        let r = null, err = null;
        try { r = hudFit.resolve({ name, layouts, text, design: DESIGN, size: DESIGN, geo, plan: null, cal: CAL.indexOf(name) >= 0 }); } catch (e) { err = e.message; }
        ok(!!r && r.source === 'design' && JSON.stringify(r.layout) === JSON.stringify(file), name + ': resolves at 800x480 as itself', err || (r && r.source));
        const w = file.widgets;
        // the widgets moved about too, so the warnings have something to say
        const moved = w.map((x) => Object.assign({}, x, { x: x.x - 130, y: x.y + 60 }));
        const same = [w, moved].every((ws) => {
            const a = JSON.stringify(check024(ws)), b = JSON.stringify(visible.check(ws, 'hud')), c = JSON.stringify(visible.check(ws, 'hud', DESIGN));
            return a === b && a === c;
        });
        ok(same, name + ': visibility warnings as in 0.24.0', check024(moved).length + ' lines compared');
    });
}

/* ---------------- 2. the hand-made 480x240 layouts ---------------- */

function handMade() {
    console.log('# 2. the hand-made 480x240 layouts');
    const geo = visible.hudGeometry(F40), win = geo.window, m = geo.margin;
    const lim = { x0: win.x + m, y0: win.y + m, x1: win.x + win.w - m, y1: win.y + win.h - m };
    const palette = hudFit.PALETTE['480x240'];
    const options = ((spec.settings || []).find((s) => s.key === 'h_hudLayout') || {}).options || [];
    ok(options.every((o) => String(o[0]).indexOf('@') < 0), 'app.json layout options are the 800x480 names (no @)');
    THEMES.concat(CAL).forEach((name) => {
        const file = name + '@480x240.json', full = path.join(builtinDir, file), cal = CAL.indexOf(name) >= 0;
        if (!fs.existsSync(full)) {
            if (PARTIAL) skip(file, 'not written yet');
            else ok(false, file + ' exists', 'missing');
            return;
        }
        let raw;
        try { raw = readJson(full); } catch (e) { ok(false, file + ' is JSON', e.message); return; }
        const base = readJson(path.join(builtinDir, name + '.json'));
        const problems = [], notes = [];
        // valid for 480x240, and loaded the way the engine loads it
        try { layouts._validate(JSON.parse(JSON.stringify(raw)), name, F40); } catch (e) { problems.push(e.message); }
        let loaded = null;
        try { loaded = layouts.loadSized(name, F40); } catch (e) { problems.push('loadSized: ' + e.message); }
        if (!loaded) problems.push('loadSized gives nothing');
        // and the engine takes it at 480x240 (hud_fit resolve: the hand-made one, not the fit)
        try {
            const r = hudFit.resolve({ name, layouts, text, design: DESIGN, size: F40, geo, plan: hudFit.plan(DESIGN, F40), cal });
            if (r.source !== 'hand') problems.push('resolves as ' + r.source + ', not hand');
        } catch (e) { problems.push('resolve: ' + e.message); }
        if (!(Array.isArray(raw.size) && raw.size[0] === 480 && raw.size[1] === 240)) problems.push('"size" must be [480, 240]');
        if (raw.name !== base.name) problems.push('name "' + raw.name + '" is not the base\'s "' + base.name + '"');
        // slots: the base's ids only, and every slot a widget names declared
        const baseIds = (base.slots || []).map((s) => String(s.id)), ids = (raw.slots || []).map((s) => String(s.id));
        ids.forEach((id) => { if (baseIds.indexOf(id) < 0) problems.push('slot "' + id + '" is not one of ' + name + '.json\'s'); });
        (raw.widgets || []).forEach((w) => {
            const want = [];
            if (w.slot !== undefined) want.push(String(w.slot));
            (Array.isArray(w.tiles) ? w.tiles : []).forEach((t) => { if (t && t.slot !== undefined) want.push(String(t.slot)); });
            String(w.text || '').replace(SLOT_TOKEN, (all, id) => { want.push(id); return all; });
            want.forEach((id) => { if (ids.indexOf(id) < 0) problems.push(w.id + ': slot "' + id + '" is not declared'); });
            if (w.id === 'demo_tag' || /^garland_/.test(String(w.id))) problems.push(w.id + ': the engine makes this one');
            if (w.exclusive) problems.push(w.id + ': exclusive');
        });
        const bf = badFonts(raw);
        if (bf.length) problems.push('fonts that do not load: ' + bf.join(', '));
        if (cal) {
            (raw.widgets || []).forEach((w) => rectsOf(w).forEach((r) => {
                if (r.x < 0 || r.y < 0 || r.x + r.w > 480 || r.y + r.h > 240) problems.push(r.id + ': off the 480x240 target');
            }));
            const b = budget(raw, F40, false);
            if (b.most > BUDGET) problems.push(b.most + ' layers on a connection (' + b.counts.join(' + ') + ')');
            if (b.imageBytes > 4 * 1048576) problems.push('images ' + (b.imageBytes / 1048576).toFixed(2) + ' MiB, over 4');
            notes.push(b.counts.join(' + ') + ' layers, ' + (b.imageBytes / 1048576).toFixed(2) + ' MiB');
        } else {
            (raw.widgets || []).forEach((w) => {
                // 1. inside the window less the margin; 2. the margin from BMW's items
                rectsOf(w).forEach((r) => {
                    if (r.x < lim.x0 || r.y < lim.y0 || r.x + r.w > lim.x1 || r.y + r.h > lim.y1) {
                        problems.push(r.id + ' ' + r.x + ',' + r.y + ' ' + r.w + 'x' + r.h + ': outside ' + lim.x0 + '..' + lim.x1 + ' x ' + lim.y0 + '..' + lim.y1);
                    }
                    geo.bmw.forEach((it) => {
                        const q = it.box;
                        if (hit(r, [q[0] - m, q[1] - m, q[2] + m, q[3] + m])) problems.push(r.id + ': within ' + m + ' px of BMW\'s ' + it.name);
                    });
                });
                // 4. palette fonts, boxes tall enough
                fontsOfW(w).forEach((f) => { if (palette.indexOf(f) < 0) problems.push(w.id + ': font "' + f + '" is not in the 480x240 palette'); });
                if (w.type === 'text' && MIN_BOX_H[w.font] && w.h < MIN_BOX_H[w.font]) problems.push(w.id + ': h ' + w.h + ' under ' + MIN_BOX_H[w.font] + ' for ' + w.font);
                // 6. no own speed readout
                if (/\{\{speed\}\}/.test(String(w.text || ''))) problems.push(w.id + ': shows {{speed}} (BMW\'s speed is on top anyway)');
            });
            // 3. image widgets over each other
            hudFit.overlaps(raw.widgets).forEach((pr) => problems.push('image widgets ' + pr[0] + ' and ' + pr[1] + ' overlap'));
            // 5. layers and memory, with the DEMO tag
            const b = budget(raw, F40, true);
            if (b.most > BUDGET) problems.push(b.most + ' layers on a connection with the DEMO tag (' + b.counts.join(' + ') + ', theme ' + b.theme + ')');
            if (b.imageBytes > 2 * 1048576) problems.push('images ' + (b.imageBytes / 1048576).toFixed(2) + ' MiB, over 2');
            notes.push(b.counts.join(' + ') + ' layers with the DEMO tag, ' + (b.imageBytes / 1048576).toFixed(2) + ' MiB');
            const warn = visible.check(raw.widgets, 'hud', F40);
            warn.forEach((x) => problems.push('visibility: ' + x));
        }
        ok(!problems.length, file + (cal ? ' (calibration rules)' : ' (10.2 rules)'), problems.length ? problems.join('; ') : notes.join(', '));
        if (VERBOSE && problems.length) problems.forEach(detail);
    });
}

/* ---------------- 2b. Daily 480x240's arrival row (0.30.0) ---------------- */

function etaRow() {
    console.log('# 2b. Daily 480x240: the arrival over the directions');
    const raw = readJson(path.join(builtinDir, 'daily@480x240.json'));
    const ew = (raw.widgets || []).find((w) => w.text === '{{eta}}'), nav = (raw.widgets || []).find((w) => w.type === 'nav');
    if (!ok(!!ew && !!nav, 'daily@480x240: an {{eta}} text and the nav')) return;
    const geo = visible.hudGeometry(F40), win = geo.window, m = geo.margin;
    const inWin = ew.x >= win.x + m && ew.y >= win.y + m && ew.x + ew.w <= win.x + win.w - m && ew.y + ew.h <= win.y + win.h - m;
    const offBmw = geo.bmw.every((it) => !hit(ew, [it.box[0] - m, it.box[1] - m, it.box[2] + m, it.box[3] + m]));
    ok(ew.toggle === nav.toggle && ew.toggle === '!navDirections=off' && hudFit.PALETTE['480x240'].indexOf(ew.font) >= 0 && ew.h >= (MIN_BOX_H[ew.font] || 0) &&
        ew.y + ew.h <= nav.y && ew.x === nav.x && ew.w === nav.w && inWin && offBmw,
        'daily@480x240 eta: over the nav, as wide, off with the directions, ' + ew.font + ' in a box tall enough, inside the window less ' + m + ' px, ' + m + ' px off BMW\'s items',
        JSON.stringify([ew.x, ew.y, ew.w, ew.h]));
    // the arrival as Track writes it (ARRIVE, the hour, the time left, the distance): what the HUD draws of it ("dropTail":
    // whole parts from the end) fits, keeps ARRIVE and the whole hour (12 h, two-digit hours, 4-digit km: the review's L-2)
    const longest = ['ARRIVE 18:42 \u00b7 23 MIN \u00b7 12 KM', 'ARRIVE 12:42 PM \u00b7 13 H 05 \u00b7 1250 KM', 'ARRIVE 10:13 AM \u00b7 11 H 05 \u00b7 1050 KM',
        'ARRIVE 10:59 PM \u00b7 10 H 05 \u00b7 780 MI', 'ARRIVE 18:42 \u00b7 99 H 59 \u00b7 9999 KM', 'ARRIVE 10:59 PM \u00b7 59 MIN \u00b7 850 M', 'ARRIVE 9:05 \u00b7 5 MIN \u00b7 850 M',
        '99 H 59 \u00b7 9999 KM'];
    const meas = (t) => text.measure(t, ew.font, ew.spacing || 0), drawn = longest.map((t) => HudApp.dropTail(t, ew, meas));
    const g = text.loadFont(ew.font).metrics.glyphs, widths = drawn.map((t) => Math.ceil(meas(t)));
    const kept = drawn.every((t, i) => { const m = /^(ARRIVE [0-9:]+(?: [AP]M)?)/.exec(longest[i]); return !m || t.indexOf(m[1]) === 0; });
    ok(ew.dropTail === ' \u00b7 ' && widths.every((x) => x <= ew.w) && kept && drawn[0] === 'ARRIVE 18:42 \u00b7 23 MIN' && drawn[2] === 'ARRIVE 10:13 AM' &&
        !longest.join('').split('').some((ch) => ch !== ' ' && !g[ch]),
        'daily@480x240 eta: the longest arrivals in ' + ew.w + ' px as drawn (' + widths.join(' / ') + '), ARRIVE and the whole hour kept ("dropTail"), every character in ' + ew.font,
        drawn.join(' | '));
    const pairs = hudFit.overlaps(raw.widgets).filter((pr) => pr.indexOf(ew.id) >= 0);
    ok(!pairs.length && !(raw.widgets || []).some((w) => w !== ew && w.type === 'text' && !(w.toggle && !toggleOn(w.toggle)) && !hudFit.apart(ew, w) && hit(ew, [w.x, w.y, w.x + w.w, w.y + w.h])),
        'daily@480x240 eta: clear of every other text (the clock, the oil, the greeting)', JSON.stringify(pairs));
    const b = budget(raw, F40, true);
    const off = JSON.parse(JSON.stringify(raw));
    off.widgets = off.widgets.filter((w) => w.toggle !== '!navDirections=off');
    const b2 = budget(off, F40, true);
    ok(b.most <= BUDGET && b2.most <= BUDGET, 'daily@480x240 with the arrival: at most ' + BUDGET + ' layers a connection with the DEMO tag (' + b.counts.join(' + ') + '; directions off ' + b2.counts.join(' + ') + ')');
}

/* ---------------- 2c. Daily 480x240's run card (0.31.0) ---------------- */

function runCardRow() {
    console.log('# 2c. Daily 480x240: the run card in the arrival\'s place');
    const raw = readJson(path.join(builtinDir, 'daily@480x240.json'));
    const rc = (raw.widgets || []).find((w) => w.id === 'run_card'), ew = (raw.widgets || []).find((w) => w.text === '{{eta}}');
    if (!ok(!!rc && !!ew, 'daily@480x240: a run_card text and the arrival')) return;
    ok(rc.type === 'text' && rc.text === '{{runCard}}' && JSON.stringify([rc.x, rc.y, rc.w, rc.h]) === JSON.stringify([236, 96, 200, 20]) &&
        JSON.stringify([ew.x, ew.y, ew.w, ew.h]) === JSON.stringify([rc.x, rc.y, rc.w, rc.h]) && rc.font === 'label@15' && rc.spacing === 1 &&
        rc.align === 'right' && rc.class === 'overlay' && rc.color === 'fg' && rc.runTone === true && rc.showWhen === 'runCard' && !rc.toggle,
        'daily@480x240 run_card: {{runCard}} at 236,96 200x20 (the arrival\'s place), label@15, spacing 1, right, overlay, fg, "runTone", only while a card shows, whatever the directions',
        JSON.stringify(rc));
    ok(ew.showWhen === '!runCard' && hudFit.apart(rc, ew), 'daily@480x240 eta: "showWhen" "!runCard" (never drawn with the card)', JSON.stringify(ew.showWhen));
    // the longest line: every kind, every time from the quickest believable to the slowest that still gets a card, each ending
    const Runs = require(path.join(SHARED, 'runs.js'));
    const meas = (t) => text.measure(t, rc.font, rc.spacing || 0), g = text.loadFont(rc.font).metrics.glyphs;
    let worst = { w: 0, s: '' };
    const lack = {};
    ['0-100', '80-120', '0-60mph'].forEach((k) => {
        for (let i = 150; i <= Math.round(Runs.CARD_MAX_S[k] * 100); i++) {
            const t = i / 100;
            [{ best: 'new', prev: t + 0.5 }, { best: 'first' }, { best: 'no', prev: t }, { best: 'no', prev: Runs.CARD_MAX_S[k] }, { q: 'low', best: 'no' }].forEach((e) => {
                const s = Runs.hudText(Object.assign({ k, t, q: 'ok', prev: null }, e));
                s.split('').forEach((ch) => { if (ch !== ' ' && !g[ch]) lack[ch] = true; });
                const w = Math.ceil(meas(s));
                if (w > worst.w) worst = { w, s };
            });
        }
    });
    const ex = ['0-100 4.93 \u00b7 NEW BEST', '80-120 12.3 \u00b7 BEST 12.3', '0-60 4.93 \u00b7 FIRST', '0-100 4.93 \u00b7 LOW RATE'];
    const got = [Runs.hudText({ k: '0-100', t: 4.93, q: 'ok', best: 'new', prev: 5.02 }), Runs.hudText({ k: '80-120', t: 12.3, q: 'ok', best: 'no', prev: 12.3 }),
        Runs.hudText({ k: '0-60mph', t: 4.93, q: 'ok', best: 'first', prev: null }), Runs.hudText({ k: '0-100', t: 4.93, q: 'low', best: 'no', prev: 4.81 })];
    ok(JSON.stringify(got) === JSON.stringify(ex), 'daily@480x240 run_card: the words (NEW BEST, BEST 12.3 from 10 s with one decimal, FIRST, LOW RATE; 0-60 on us)', got.join(' | '));
    ok(worst.w <= rc.w && !Object.keys(lack).length, 'daily@480x240 run_card: the longest line ' + worst.w + ' px of ' + rc.w + ' («' + worst.s + '»), every character in ' + rc.font,
        Object.keys(lack).join(''));
    const others = (raw.widgets || []).filter((w) => w !== rc && w.type === 'text' && !(w.toggle && !toggleOn(w.toggle)) && !hudFit.apart(rc, w) && hit(rc, [w.x, w.y, w.x + w.w, w.y + w.h]));
    ok(!others.length && !hudFit.overlaps(raw.widgets).some((pr) => pr.indexOf(rc.id) >= 0), 'daily@480x240 run_card: clear of every text that can show with it', others.map((w) => w.id).join(', '));
    const b = budget(raw, F40, true);
    ok(b.most <= BUDGET, 'daily@480x240 with the run card: at most ' + BUDGET + ' layers a connection with the DEMO tag (' + b.counts.join(' + ') + ')');
}

/* ---------------- 2d. Auto (0.34.0) ---------------- */

function autoLayout() {
    console.log('# 2d. Auto (0.34.0): the smart HUD\'s layout');
    const small = readJson(path.join(builtinDir, 'auto@480x240.json')), big = readJson(path.join(builtinDir, 'auto.json'));
    const by = (l, id) => (l.widgets || []).find((w) => w.id === id);
    const SW = { lights: 'fullLoad', gear: 'fullLoad', shift: 'fullLoad', oil_icon: ['cold', '!fullLoad'], oil_bar: ['cold', '!fullLoad'], oil: ['cold', '!fullLoad'],
        event: undefined, nav: undefined };
    [[small, 'auto@480x240', 'label@15'], [big, 'auto', 'label']].forEach((x) => {
        const l = x[0], name = x[1], font = x[2];
        const wrong = Object.keys(SW).filter((id) => { const w = by(l, id); return !w || JSON.stringify(w.showWhen) !== JSON.stringify(SW[id]) || w.class !== 'overlay'; });
        const extra = (l.widgets || []).filter((w) => !Object.prototype.hasOwnProperty.call(SW, w.id)).map((w) => w.id);
        ok(!wrong.length && !extra.length && l.name === 'Auto', name + ': its eight widgets, all overlay, "showWhen" as the contract (lights, gear, SHIFT: fullLoad; the oil row: cold and !fullLoad; the event line and the directions: none)',
            wrong.concat(extra).join(', '));
        const ev = by(l, 'event'), nav = by(l, 'nav');
        if (!ev || !nav) return;
        const clear = ['lights', 'gear', 'shift'].filter((id) => { const w = by(l, id); return w && hit(ev, [w.x, w.y, w.x + w.w, w.y + w.h]); });
        ok(!clear.length, name + ': the event line clear of the lights, the gear and SHIFT', clear.join(', '));
        ok(ev.type === 'text' && ev.text === '{{autoLine}}' && ev.font === font && ev.spacing === 1 && ev.h >= (MIN_BOX_H[ev.font] || 20) && ev.navHide === true && ev.runTone === true && ev.align === 'left',
            name + ': the event line {{autoLine}} in ' + font + ' (it has / and the middle dot), spacing 1, ' + ev.h + ' px tall, left, "navHide", "runTone"', JSON.stringify(ev));
        ok(nav.type === 'nav' && nav.w >= 150 && nav.h >= 57 && nav.nearOnly === true && nav.toggle === '!navDirections=off' && nav.z === 20,
            name + ': the directions ' + nav.w + 'x' + nav.h + ' (at least 150x57), "nearOnly", off with «Подсказки поворотов: выкл.», z 20', JSON.stringify(nav));
        const icons = (l.widgets || []).filter((w) => w.type === 'icon').map((w) => w.id + ':' + w.icon);
        ok(JSON.stringify(icons) === JSON.stringify(['oil_icon:oilcan']) && JSON.stringify(hudFit.overlaps(l.widgets)) === '[]',
            name + ': one icon, the oil can (no tyre icon under the directions), no image widget over another', JSON.stringify([icons, hudFit.overlaps(l.widgets)]));
        const b = budget(l, name === 'auto' ? DESIGN : F40, true);
        ok(b.most <= BUDGET, name + ': at most ' + BUDGET + ' layers a connection with the DEMO tag (' + b.counts.join(' + ') + ', ' + (b.imageBytes / 1048576).toFixed(2) + ' MiB)');
    });
    const geo = visible.hudGeometry(F40), win = geo.window, m = geo.margin;
    const out = (small.widgets || []).filter((w) => w.x < win.x + m || w.y < win.y + m || w.x + w.w > win.x + win.w - m || w.y + w.h > win.y + win.h - m ||
        geo.bmw.some((it) => hit(w, [it.box[0] - m, it.box[1] - m, it.box[2] + m, it.box[3] + m]))).map((w) => w.id);
    ok(!out.length, 'auto@480x240: every widget inside the window less ' + m + ' px and ' + m + ' px off BMW\'s items', out.join(', '));
}

/* ---------------- 3. the fit ---------------- */

function fitFallback() {
    console.log('# 3. the 800x480 themes fitted (no hand-made file)');
    [F40, IDRIVE8].forEach((size) => {
        const p = hudFit.plan(DESIGN, size), geo = visible.hudGeometry(size), key = visible.sizeKey(size);
        info('plan ' + key, 'k ' + p.k.toFixed(4) + ', ox ' + p.ox.toFixed(1) + ', oy ' + p.oy.toFixed(1) + (geo.estimated ? ', estimated' : ''));
        THEMES.forEach((name) => {
            const base = readJson(path.join(builtinDir, name + '.json'));
            const problems = [];
            let f = null;
            try { f = hudFit.fitLayout(base, p, hudFit.fontsOf(text, geo)); } catch (e) { problems.push('fitLayout: ' + e.message); }
            if (f) {
                if (JSON.stringify(base) !== JSON.stringify(readJson(path.join(builtinDir, name + '.json')))) problems.push('fitLayout changed its input');
                try { layouts._validate(JSON.parse(JSON.stringify(f.layout)), name, size); } catch (e) { problems.push(e.message); }
                f.layout.widgets.forEach((w) => rectsOf(w).forEach((r) => {
                    if (r.x < 0 || r.y < 0 || r.x + r.w > size[0] || r.y + r.h > size[1]) problems.push(r.id + ': off the target');
                }));
                f.layout.widgets.forEach((w) => { if (w.type === 'nav' && (w.w < 150 || w.h < 57)) problems.push(w.id + ': nav smaller than 150x57'); });
                const bf = badFonts(f.layout);
                if (bf.length) problems.push('fonts that do not load: ' + bf.join(', '));
                const b = budget(f.layout, size, true, true);
                if (b.most > BUDGET) problems.push(b.most + ' layers on a connection (' + b.counts.join(' + ') + ')');
                const items = visible.checkItems(f.layout.widgets, 'hud', size).filter((x) => x.kind === 'bmw' || x.kind === 'near');
                const ids = {};
                items.forEach((x) => { ids[x.id] = true; });
                ok(!problems.length, name + ' fitted to ' + key, problems.length ? problems.join('; ')
                    : 'k ' + f.layout.k + ', ' + b.counts.join(' + ') + ' layers, ' + Object.keys(ids).length + ' part' + (Object.keys(ids).length === 1 ? '' : 's') + ' under or near BMW\'s items, ' +
                    f.raised.length + ' fonts at the minimum, ' + hudFit.overlaps(f.layout.widgets).length + ' image overlaps');
                if (VERBOSE) f.notes.forEach(detail);
            } else ok(false, name + ' fitted to ' + key, problems.join('; '));
        });
    });
}

/* ---------------- 4. units ---------------- */

function units() {
    console.log('# 4. units');
    const pt = (s) => JSON.stringify(parseTargets(s));
    ok(pt('map:1088x480,panel:1920x720,hud:480x240') === JSON.stringify({ map: [1088, 480], panel: [1920, 720], hud: [480, 240] }), 'parseTargets: the service\'s string', pt('map:1088x480,panel:1920x720,hud:480x240'));
    ok(pt('hud,map,panel') === '{}', 'parseTargets: names without sizes give nothing');
    ok(pt('') === '{}' && pt(undefined) === '{}' && pt(null) === '{}' && pt(42) === '{}', 'parseTargets: empty and non-strings give nothing');
    ok(pt('hud:0x240') === '{}' && pt('hud:480x0') === '{}' && pt('hud:5000x240') === '{}', 'parseTargets: sizes out of 1..4096 give nothing');
    ok(pt(' hud:480x240 , panel ,bad item, map:1088x480') === JSON.stringify({ hud: [480, 240], map: [1088, 480] }), 'parseTargets: spaces and bad items');
    // derived fonts
    ['mid@20', 'big@26', 'hero@44', 'd7_hero@48', 'np_title@18', 'label@30'].forEach((n) => {
        const q = text.parseName(n), f = text.loadFont(n), b = text.loadFont(q.base), r = q.px / b.metrics.size;
        const gs = Object.keys(f.metrics.glyphs).sort().join(''), bs = Object.keys(b.metrics.glyphs).sort().join('');
        const adv = '0123456789'.split('').filter((c) => f.metrics.glyphs[c]).map((c) => f.metrics.glyphs[c].advance);
        const tab = adv.every((a) => a === adv[0]);
        const allH = Object.keys(f.metrics.glyphs).every((c) => f.metrics.glyphs[c].h === f.metrics.cellHeight);
        ok(!text.isBaked(n) ? gs === bs && f.metrics.cellHeight === Math.round(b.metrics.cellHeight * r) && f.metrics.size === q.px && tab && allH : true,
            'derived ' + n + (text.isBaked(n) ? ' (baked, not derived)' : ''), 'cell ' + f.metrics.cellHeight + ', digits ' + adv[0] + ' px, ' + Object.keys(f.metrics.glyphs).length + ' glyphs');
    });
    ok(text.loadFont('label@15') === text.loadFont('label'), 'a px equal to the base\'s size is the base itself');
    const baked = text.loadFont(FAKE_BAKED);
    ok(text.isBaked(FAKE_BAKED) && baked.metrics.size === 13 && !baked.derived, 'a baked file wins over deriving', FAKE_BAKED + ' served as small.json: size ' + baked.metrics.size);
    let threw = 0;
    ['label@3', 'label@201', 'label@', 'nope@20'].forEach((n) => { try { text.loadFont(n); } catch (e) { threw++; } });
    ok(threw === 4, 'bad sized names throw');
    ok(text.capHeight('label') === 11, 'capHeight(label) is 11', String(text.capHeight('label')));
    ok(text.minPx('small', 11) === 16, 'minPx(small, 11) is 16', String(text.minPx('small', 11)));
    const thin = hudFit.PALETTE['480x240'].filter((n) => text.capHeight(n) < visible.hudGeometry(F40).minCapPx);
    ok(!thin.length, 'every 480x240 palette font has ' + visible.hudGeometry(F40).minCapPx + ' px of ink on its digits', thin.length ? 'thin: ' + thin.join(', ')
        : hudFit.PALETTE['480x240'].map((n) => n + ' ' + text.capHeight(n) + (text.isBaked(n) ? ' baked' : '')).join(', '));
    const g8 = visible.hudGeometry(IDRIVE8);
    ok(g8.estimated === true && g8.margin === 6 && g8.minCapPx === 11 && g8.source === 'proportional estimate' && g8.key === '353x203', 'hudGeometry(353x203) is a proportional estimate', JSON.stringify(g8.window));
    const g4 = visible.hudGeometry(F40);
    ok(g4.estimated === true && g4.window.x === 22 && g4.window.y === 54 && g4.window.w === 424 && g4.window.h === 145 && g4.bmw.length === 4, 'hudGeometry(480x240)', JSON.stringify(g4.window));
    ok(JSON.stringify(visible.parseSize('480x240')) === '[480,240]' && visible.parseSize('8x8') === null && visible.parseSize('480x') === null, 'parseSize');
    const p = hudFit.plan(DESIGN, F40);
    ok(Math.abs(p.k - 0.5179) < 0.0001 && Math.abs(p.ox - 26.9) < 0.05 && Math.abs(p.oy - 2.2) < 0.05, 'plan(800x480, 480x240): k 0.5179, ox 26.9, oy 2.2',
        p.k.toFixed(4) + ' ' + p.ox.toFixed(2) + ' ' + p.oy.toFixed(2));
    const mr = hudFit.mapRect(p, { x: 120, y: 100, w: 560, h: 280 });
    ok(mr.x === 89 && mr.y === 54 && mr.w === 290 && mr.h === 145, 'mapRect: the X3 window lands on the F40 one', JSON.stringify(mr));
    ok(hudFit.fontName('big', 26) === 'big@26' && JSON.stringify(hudFit.parseFont('big@26')) === '{"base":"big","px":26}' && hudFit.parseFont('big').px === null, 'fontName / parseFont');
    const ov = hudFit.overlaps([
        { id: 'a', type: 'text', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', type: 'text', x: 5, y: 5, w: 10, h: 10 },
        { id: 'n', type: 'nav', x: 0, y: 0, w: 10, h: 10 }, { id: 'h', type: 'text', x: 2, y: 2, w: 4, h: 4, navHide: true, showWhen: 'media' },
        { id: 'm', type: 'text', x: 2, y: 2, w: 4, h: 4, showWhen: '!media', toggle: 'showOil' }, { id: 'e', type: 'arc', x: 0, y: 0, w: 20, h: 20 },
    ]);
    // n over h: navHide; h with m: media / !media; e: an effect
    ok(JSON.stringify(ov) === JSON.stringify([['a', 'b'], ['a', 'n'], ['a', 'h'], ['a', 'm'], ['b', 'n'], ['b', 'h'], ['b', 'm'], ['n', 'm']]), 'overlaps: navHide, showWhen and effects exempt', JSON.stringify(ov));
    // the fit: a stacked label and value its bigger fonts made overlap go apart; a small nav grows to 150x57 and what
    // it then covers hides near a turn
    const fl = hudFit.fitLayout({ schemaVersion: 2, name: 'T', widgets: [
        { id: 'head', type: 'text', x: 300, y: 300, w: 80, h: 17, font: 'small', text: 'BEST', align: 'right' },
        { id: 'val', type: 'text', x: 300, y: 318, w: 80, h: 20, font: 'label', text: '0.52', align: 'right' },
        { id: 'nav', type: 'nav', x: 480, y: 290, w: 150, h: 57 }] }, hudFit.plan(DESIGN, F40), hudFit.fontsOf(text, visible.hudGeometry(F40)));
    const fw = {};
    fl.layout.widgets.forEach((w) => { fw[w.id] = w; });
    ok(fw.val.y >= fw.head.y + fw.head.h && !fl.overlapping.length, 'fitLayout: a stacked label and value its fonts made overlap go apart',
        JSON.stringify([fw.head.y, fw.head.h, fw.val.y]));
    ok(fw.nav.w === 150 && fw.nav.h === 57 && fw.nav.x >= 22 && fw.nav.x + fw.nav.w <= 446 && fw.nav.y >= 54 && fw.nav.y + fw.nav.h <= 199,
        'fitLayout: a small nav grows to 150x57 inside the window', JSON.stringify([fw.nav.x, fw.nav.y, fw.nav.w, fw.nav.h]));
    // nav "nearOnly": asks the directions with 'near' while the setting says 'route' (and as they are otherwise)
    const asked = [];
    const navOf = (w, mode) => {
        // (no Maps on cluster here: _wocTurn finds no waze.js and gives none, 0.28.0)
        const fake = { theme: { name: 'classic', fg: [255, 255, 255, 255] }, _navMods: HudApp.prototype._navMods, _navMode: () => mode, _wocTurn: HudApp.prototype._wocTurn,
            _navSource: () => ({ view: (m) => { asked.push(m); return { show: null, giveWay: false }; } }) };
        const x = { w, cv: null, c: { pixels: () => {} }, ref: 1, last: null, lastPaint: 0, px: null };
        HudApp.prototype._navCreate.call(Object.assign({}, fake, { _navSource: () => null }), x);
        HudApp.prototype._navUpdate.call(fake, x, 1e6, true);
    };
    navOf({ id: 'n', type: 'nav', nearOnly: true }, 'route'); navOf({ id: 'n', type: 'nav' }, 'route');
    navOf({ id: 'n', type: 'nav', nearOnly: true }, 'off'); navOf({ id: 'n', type: 'nav', nearOnly: true }, 'near');
    ok(JSON.stringify(asked) === '["near","route","off","near"]', 'nav "nearOnly": the directions asked with near instead of route', JSON.stringify(asked));
}

/* ---------------- 5. the cluster themes' map windows (0.36.0) ---------------- */

const PANEL_DIR = path.join(APP, 'panel', 'layouts');
const readPanel = (name) => readJson(path.join(PANEL_DIR, name + '.json'));
const panelNames = () => fs.readdirSync(PANEL_DIR).filter((f) => /^[a-z0-9_-]+\.json$/.test(f)).map((f) => f.replace(/\.json$/, '')).sort();
const J = (x) => JSON.stringify(x);
const swOf = (w) => [].concat(w.showWhen === undefined ? [] : w.showWhen);
const mapSw = (w) => swOf(w).filter((s) => s === 'mapUp' || s === '!mapUp');
// the themes that open their window without a rebuild, and the one that builds again
const LIVE = ['gt3', 'mview', 'sport', 'track', 'vector'], REBUILT = ['m'];

function mapWindows() {
    console.log('# 5. (0.36.0) the cluster themes\' map windows');
    const windows = panelNames().filter((n) => n !== 'mapcal' && readPanel(n).widgets.some((w) => w.holeWhen === 'mapUp'));
    ok(J(windows) === J(LIVE.concat(REBUILT).sort()), 'the themes with a map window: ' + LIVE.join(', ') + ' without a rebuild, ' + REBUILT.join(', ') + ' built again', J(windows));
    LIVE.forEach((name) => {
        const L = readPanel(name), bad = [];
        if (L.mapLive !== true) bad.push('"mapLive" is not true');
        L.widgets.forEach((w) => {
            if (typeof w.toggle === 'string' && w.toggle.indexOf('mapUp') >= 0) bad.push(w.id + ': toggle ' + w.toggle + ' (a rebuild)');
            // a packed sheet is drawn once: an image widget hidden by "showWhen" stays drawn unless it is a layer of its own
            if (mapSw(w).length && IMAGE_TYPES[w.type] && w.type !== 'text' && w.type !== 'nav' && w.own !== true) bad.push(w.id + ': ' + w.type + ' with showWhen ' + J(w.showWhen) + ' in a packed sheet (no "own")');
            // the frame's boxes are sent once: none may come and go with the map, and none filled may lie over the hole
            // (shaders.js BOXES draws them over it: Track's see-through ones, "fill" alpha 0, only outline its window)
            if (w.type === 'boxes') {
                const clear = Array.isArray(w.fill) && w.fill[3] === 0;
                (w.boxes || []).forEach((b) => {
                    if (typeof b.toggle === 'string' && b.toggle.indexOf('mapUp') >= 0) bad.push(w.id + '.' + b.id + ': toggle ' + b.toggle);
                    if (!clear && Array.isArray(w.hole) && hit(b, [w.hole[0], w.hole[1], w.hole[0] + w.hole[2], w.hole[1] + w.hole[3]])) bad.push(w.id + '.' + b.id + ': a filled box over the map hole');
                });
            }
        });
        ok(!bad.length, name + ': opens and closes its window without a rebuild ("mapLive", nothing toggled on mapUp, an image widget that swaps on a layer of its own, no framed box that swaps, none filled over the hole)', bad.join('; '));
    });
    REBUILT.forEach((name) => ok(readPanel(name).mapLive !== true, name + ': built again when the map comes or goes (no "mapLive")'));
    // GT3's gear box: a layer of its own over the frame (the same box, the frame's background), hidden while the map shows
    const G = readPanel('gt3'), gi = G.widgets.findIndex((w) => w.id === 'gear_frame'), gf = G.widgets[gi], fr = G.widgets[0];
    const box = gf && gf.boxes && gf.boxes.length === 1 ? gf.boxes[0] : null;
    ok(!!gf && gi === 1 && fr.id === 'frame' && gf.type === 'boxes' && J(gf.showWhen) === '"!mapUp"' && gf.color === 'bg' && gf.class === fr.class && gf.z === fr.z &&
        (gf.conn || 0) === (fr.conn || 0) && !gf.hole && !!box && J([box.id, box.x, box.y, box.w, box.h, box.head, box.radius]) === J(['gear_box', 540, 206, 840, 450, 36, 4]) &&
        box.x - gf.x >= 2 && box.y - gf.y >= 2 && gf.x + gf.w - box.x - box.w >= 2 && gf.y + gf.h - box.y - box.h >= 2 &&
        J(fr.boxes.map((b) => b.id)) === J(['speed_box', 'rpm_box', 'last_box', 'boost_box', 'shift_box', 'time_box']),
        'gt3: the gear box (540,206 840x450) on gear_frame right after the frame (same class, z, connection, background), its border inside the layer, hidden while the map shows; the frame keeps the six side boxes', J(gf));
}

/** A Cat Clusters cluster engine on a faked cluster-render (nav_check.js 9's way): { h, store, lines }. */
async function clusterEngine(values, made) {
    const APPJ = spec;
    const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    const fromMain = (name) => {
        const at = src.indexOf('const ' + name + ' =');
        let j = src.indexOf('=', at) + 1;
        while (/\s/.test(src[j])) j++;
        const open = src[j], close = open === '{' ? '}' : ']';
        let depth = 0, k = j;
        for (; k < src.length; k++) {
            if (src[k] === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
            if (src[k] === open) depth++; else if (src[k] === close && --depth === 0) break;
        }
        return require('vm').runInNewContext('(' + src.slice(j, k + 1) + ')');
    };
    const ENG = fromMain('ENGINES'), SK = fromMain('SHARED');
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    class Store {
        constructor(schema, vals) { this.byKey = new Map(); schema.forEach((s) => { if (!this.byKey.has(s.key)) this.byKey.set(s.key, s); }); this.values = {}; schema.forEach((s) => { this.values[s.key] = s.default; }); Object.assign(this.values, vals || {}); this.l = []; }
        get(k) { return this.values[k]; }
        set(k, v) { this.values[k] = v; this.l.forEach((fn) => fn(k, v)); }
        onChange(fn) { this.l.push(fn); }
        item(k) { return this.byKey.get(k); }
        display(k) { return String(this.values[k]); }
    }
    const store = new Store(APPJ.settings, Object.assign({ c_on: true, c_byMode: false, c_mapInTheme: true, demo: 'off' }, values));
    const settings = new SettingsView(store, { prefix: 'c_', own: ENG.cluster.own, shared: SK });
    const all = APPJ.config || {}, config = {};
    Object.keys(all).forEach((k) => { if (!ENG[k]) config[k] = all[k]; });
    Object.assign(config, all.cluster);
    // the map's status file and control socket nowhere real (the engine is told when the map is up below)
    config.waze = Object.assign({}, config.waze, { status: path.join(tmp, 'no-waze-status.json'), control: path.join(tmp, 'no-waze.sock') });
    const signals = { watch: () => Promise.resolve({ available: false, proxy: null, error: null, shutdown: () => Promise.resolve() }), proxy: () => Promise.reject(new Error('none')),
        call: () => Promise.reject(new Error('none')), set: () => Promise.reject(new Error('none')), on: () => Promise.resolve(), onAvailable: () => Promise.resolve(), hasNative: () => false };
    const lines = [];
    const dataDir = fs.mkdtempSync(path.join(tmp, 'd'));
    const h = new HudApp({ log: { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('E ' + s), debug() {} }, settings, signals,
        spec: Object.assign({}, APPJ, { id: 'cat_clusters', config }), dataDir, clock: null });
    made.push({ h, dataDir });
    const at = h._clientAt.bind(h);
    h._clientAt = (i) => { const c = at(i); h.clients.forEach((x) => { if (!x.sock) { x.closed = false; x._open(); } }); return c; };
    h.client.closed = false; h.client._open();
    const want = values.c_hudLayout;
    for (let i = 0; i < 40 && h.activeName !== want; i++) await settle();
    await settle();
    return { h, store, lines };
}
const settle = () => new Promise((res) => setImmediate(() => setImmediate(() => setImmediate(res))));
function rmTree(p) {
    try {
        if (fs.statSync(p).isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
    } catch (e) { /* gone */ }
}

async function mapLiveEngine() {
    console.log('# 5b. (0.36.0) GT3 and Sport on the engine: the map up and down without a rebuild');
    const crc = require(path.join(SHARED, 'cluster_render_client.js')), CR = crc.ClusterRender || crc;
    const open0 = CR.prototype._open, write0 = CR.prototype._write;
    CR.prototype._open = function () {
        if (this.closed || this.sock) return;
        this.sock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
        this.connected = true;
        setImmediate(() => this._event({ ev: 'hello', backend: 'id7', proto: 1, targets: 'map:1088x480,panel:1920x720,hud:480x240', host_layers: 1, text: 1, canvas: 1, values: 1 }));
    };
    CR.prototype._write = function () {};
    const made = [];
    try {
        for (const name of ['gt3', 'sport']) {
            const E = await clusterEngine({ c_hudLayout: name, c_mapNight: 80 }, made), h = E.h;
            if (!ok(h.activeName === name && !h.problem && !!h.waze && h.mapLayout === true && h.mapLive === true, name + ': built on the engine, its map window "mapLive"',
                J([h.activeName, h.problem, !!h.waze, h.mapLayout, h.mapLive]))) continue;
            let rebuilds = 0;
            const rb = h._rebuildInner.bind(h);
            h._rebuildInner = () => { rebuilds++; return rb(); };
            const holes = [];
            const hw = h.shown.find((w) => w.holeWhen === 'mapUp' && Array.isArray(w.hole)), hx = h.widgets.get(hw.id);
            const u0 = hx.c.uniform;
            hx.c.uniform = function (ref, n, v, o) { if (ref === hx.ref && n === 'u_hole') holes.push(v[2]); return u0.call(this, ref, n, v, o); };
            h.driveMode = 'comfort';         // a drive mode for the mode texts to show (an empty text reads as hidden below)
            const refs0 = h._layerRefs().map((r) => r.key).join(' ');
            const paint = () => h.widgets.forEach((x) => { try { h._update(x, Date.now(), true); } catch (e) { E.lines.push('E paint ' + x.w.id + ': ' + e.message); } });
            // shown now: a layer of its own by its visibility, a text by what it drew (hud.js _update: "<text>|<role>...")
            const shownNow = (x) => (x.sheet || x.w.type === 'text' ? String(x.last || '').split('|')[0] !== '' : x.vis !== false);
            const swapped = h.shown.filter((w) => mapSw(w).length);
            // texts that are legitimately empty (no shift yet, no verdict) say nothing either way
            const judged = swapped.filter((w) => !(w.type === 'text' && /lastGears|lastShift|verdict/.test(String(w.text))));
            const state = (up) => judged.filter((w) => { const x = h.widgets.get(w.id); return !x || shownNow(x) !== (mapSw(w)[0] === (up ? 'mapUp' : '!mapUp')); }).map((w) => w.id);
            paint();
            const down0 = state(false);
            h.waze.up = true; h.waze.onChange(); await settle(); paint();
            const up = state(true), holeUp = holes.slice(-1)[0];
            h.waze.up = false; h.waze.onChange(); await settle(); paint();
            const down = state(false), holeDown = holes.slice(-1)[0];
            ok(rebuilds === 0 && h._layerRefs().map((r) => r.key).join(' ') === refs0 && holeUp > 0 && holeDown === 0 && holes.length === 2,
                name + ': the map up and down: no rebuild, the same ' + refs0.split(' ').length + ' layers, the hole cut (' + holeUp + ' px wide) and closed', J({ rebuilds, holes }));
            ok(!down0.length && !up.length && !down.length && judged.length >= 10,
                name + ': the ' + judged.length + ' parts that swap with the map: the no-map ones shown and the map ones hidden with it down, the other way round with it up, and back',
                J({ down0, up, down }));
            const counts = {};
            h._layerRefs().forEach((r) => { counts[r.ci] = (counts[r.ci] || 0) + 1; });
            const most = Math.max.apply(null, Object.keys(counts).map((k) => counts[k]));
            ok(most <= BUDGET && !!h.widgets.get('demo_tag') && !!h.widgets.get('map_dim') && h.pixelBytes <= 10 * 1048576,
                name + ': with the DEMO tag and "Map at night" 80 %: at most ' + BUDGET + ' layers a connection (' + Object.keys(counts).sort().map((k) => counts[k]).join(' + ') + '), ' +
                (h.pixelBytes / 1048576).toFixed(2) + ' MiB of pixel memory (10 at most)', J({ counts, demo: !!h.widgets.get('demo_tag'), dim: !!h.widgets.get('map_dim') }));
            ok(!E.lines.some((l) => /^E /.test(l)), name + ': no errors logged', E.lines.filter((l) => /^E /.test(l)).slice(0, 2).join(' | '));
            h._rebuildInner = rb;
        }
    } finally {
        made.forEach((m) => { try { m.h.stop(); } catch (e) { /* stopped */ } rmTree(m.dataDir); });
        CR.prototype._open = open0; CR.prototype._write = write0;
    }
}

/* ---------------- 6. the drive mode in every box (0.36.0) ---------------- */

/** A stand-in for a running engine: the given fields over the engine's own methods, so a token that asks another
 *  method (the mode names through a helper) gets the engine's, not a TypeError. */
function asEngine(fields) { return Object.assign(Object.create(HudApp.prototype), fields); }

/** The drive mode names, full ({{mode}}) and short ({{modeS}}): the engine's own, or null while it has no {{modeS}}. */
function modeNames() {
    const MODES = ['sport', 'comfort', 'eco'], VARIANTS = [null, 'plus', 'individual', 'adaptive'];
    const of = (tok) => {
        const out = [];
        MODES.forEach((m) => VARIANTS.forEach((v) => {
            const fake = asEngine({ setting: () => undefined, _us: () => false, driveMode: m, driveVariant: v, car: { data: () => ({}) } });
            const s = HudApp.prototype._token.call(fake, tok);
            if (out.indexOf(s) < 0) out.push(s);
        }));
        return out;
    };
    const full = of('mode'), short = of('modeS');
    return { full, short: short.some((s) => /\{\{/.test(s)) ? null : short };
}
// what the short names are to be (SPORT+, SPORT IND, ECO PRO IND, ADAPTIVE...), while the engine has none yet
const SHORT_EXPECTED = ['SPORT', 'SPORT+', 'SPORT IND', 'COMFORT', 'COMFORT+', 'COMFORT IND', 'ECO PRO', 'ECO PRO+', 'ECO PRO IND', 'ADAPTIVE'];

function modeBoxes() {
    console.log('# 6. (0.36.0) the drive mode in every {{mode}} / {{modeS}} box, both targets');
    const names = modeNames();
    ok(names.full.length === 10 && names.full.indexOf('ECO PRO INDIVIDUAL') >= 0 && names.full.indexOf('ADAPTIVE') >= 0, 'the full names: ' + names.full.length + ' (ECO PRO INDIVIDUAL the longest kind)', J(names.full));
    let short = names.short;
    if (!short) { skip('{{modeS}} in the engine', 'not there yet: the expected short names measured (' + SHORT_EXPECTED.join(', ') + ')'); short = SHORT_EXPECTED; }
    else ok(short.length === names.full.length && short.every((s, i) => s.length <= names.full[i].length), '{{modeS}}: one short name for each full one, never longer', J(short));
    const TR = { panel: require(path.join(SHARED, 'hud_text.js')).of('panel'), hud: text };
    let boxes = 0;
    ['panel', 'hud'].forEach((t) => {
        const dir = path.join(APP, t, 'layouts'), tr = TR[t];
        fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).sort().forEach((f) => {
            (readJson(path.join(dir, f)).widgets || []).filter((w) => w.type === 'text' && /\{\{modeS?\}\}/.test(String(w.text || ''))).forEach((w) => {
                boxes++;
                const isShort = /\{\{modeS\}\}/.test(w.text);
                // the font the engine draws a text in (hud.js _update: "fit" when too wide or a character is missing)
                const drawn = (s) => {
                    const has = (n) => { const g = tr.loadFont(n).metrics.glyphs; return s.split('').every((ch) => ch === ' ' || g[ch]); };
                    let font = w.font;
                    if (Array.isArray(w.fit) && (tr.measure(s, font, w.spacing || 0) > w.w || !has(font))) font = w.fit.find((n) => has(n) && tr.measure(s, n, w.spacing || 0) <= w.w) || w.fit[w.fit.length - 1];
                    // every character drawn as itself, the space too (a font without one folds it: COMFORT?IND)
                    return { font, px: Math.ceil(tr.measure(s, font, w.spacing || 0)), has: tr.fold(s, font) === s };
                };
                const probs = [];
                let worst = { px: 0, s: '' };
                (isShort ? short : names.full).forEach((m) => {
                    const s = w.text.replace(/\{\{modeS?\}\}/, m), d = drawn(s);
                    if (d.px > worst.px) worst = { px: d.px, s, font: d.font };
                    if (d.px > w.w) probs.push('«' + s + '» ' + d.px + ' px in ' + d.font);
                    if (!d.has) probs.push('«' + s + '»: ' + d.font + ' draws «' + tr.fold(s, d.font) + '»');
                });
                // the short name only where the full one does not fit
                if (isShort && names.full.every((m) => { const d = drawn(w.text.replace(/\{\{modeS\}\}/, m)); return d.px <= w.w && d.has; })) probs.push('{{modeS}} where the full name fits');
                ok(!probs.length, t + '/' + f + ' ' + w.id + ' ' + w.text + ': the longest «' + worst.s + '» ' + worst.px + ' px in ' + w.w + ' (' + worst.font + ')', probs.slice(0, 3).join('; '));
            });
        });
    });
    ok(boxes >= 17, 'drive mode boxes found: ' + boxes);
}

/** 6b. Every text with a unit ({{u:...}}), both targets, in metric and in US units: drawn as itself in its font or
 *  one of its "fit" fonts (Ribbon's average said «km-h»: its font had no /). */
function unitTexts() {
    console.log('# 6b. (0.36.0) the units in every text, metric and US, drawn as themselves');
    const bad = [];
    let n = 0;
    ['panel', 'hud'].forEach((t) => {
        const tr = t === 'hud' ? text : require(path.join(SHARED, 'hud_text.js')).of('panel'), dir = path.join(APP, t, 'layouts');
        fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).sort().forEach((f) => {
            (readJson(path.join(dir, f)).widgets || []).filter((w) => w.type === 'text' && /\{\{u:/.test(String(w.text || ''))).forEach((w) => {
                n++;
                ['metric', 'us'].forEach((u) => {
                    const fake = asEngine({ setting: (k) => (k === 'units' ? u : undefined), _us: () => u === 'us', car: { data: () => ({}) } });
                    const s = String(w.text).replace(/\{\{(u:[a-zA-Z0-9]+)\}\}/g, (all, tok) => HudApp.prototype._token.call(fake, tok)).replace(/\{\{[^}]+\}\}/g, '');
                    if (![w.font].concat(Array.isArray(w.fit) ? w.fit : []).some((fn) => tr.fold(s, fn) === s)) bad.push(t + '/' + f + ' ' + w.id + ' (' + u + '): «' + s + '» drawn «' + tr.fold(s, w.font) + '»');
                });
            });
        });
    });
    ok(n >= 80 && !bad.length, n + ' texts with a unit, each drawn as itself in metric and in US units', bad.slice(0, 4).join('; '));
}

/* ---------------- 7. the layouts' notes (0.36.0) ---------------- */

function aboutNotes() {
    console.log('# 7. (0.36.0) the layouts\' notes name no script or file that is not here');
    const bad = [];
    let n = 0;
    ['panel', 'hud'].forEach((t) => {
        const dir = path.join(APP, t, 'layouts');
        fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).forEach((f) => {
            const a = String(readJson(path.join(dir, f))._about || '');
            n++;
            (a.match(/\b(?:design|tools|scripts)\/[A-Za-z0-9_./-]*[A-Za-z0-9_]/g) || []).forEach((p) => { if (!fs.existsSync(path.join(ROOT, p))) bad.push(t + '/' + f + ': ' + p); });
            if (/\bgen_[a-z0-9_]+\.py\b|regenerat/.test(a)) bad.push(t + '/' + f + ': ' + /\bgen_[a-z0-9_]+\.py\b|regenerat\w*/.exec(a)[0]);
        });
    });
    ok(!bad.length && n >= 40, n + ' layout notes: no generator script and no file under design/, tools/ or scripts/ that the repository does not have', bad.slice(0, 4).join('; ') + (bad.length > 4 ? ' (+' + (bad.length - 4) + ')' : ''));
}

/* ---------------- 8. the cluster fonts (0.36.0) ---------------- */

function clusterFonts() {
    console.log('# 8. (0.36.0) the cluster fonts: every one drawn, baked exactly');
    const files = fs.readdirSync(path.join(APP, 'panel', 'fonts')).filter((f) => /\.json$/.test(f)).map((f) => f.replace(/\.json$/, '')).sort();
    const used = {};
    panelNames().forEach((n) => (readPanel(n).widgets || []).forEach((w) => fontsOfW(w).forEach((f) => { used[f.split('@')[0]] = true; })));
    const code = fs.readdirSync(SHARED).filter((f) => /\.js$/.test(f)).map((f) => fs.readFileSync(path.join(SHARED, f), 'utf8')).join('\n');
    const idle = files.filter((f) => !used[f] && code.indexOf('\'' + f + '\'') < 0);
    ok(!idle.length, files.length + ' cluster fonts, each drawn by a layout or named by the engine', idle.join(', '));
    const bake = fs.readFileSync(path.join(ROOT, 'tools', 'bake_fonts.py'), 'utf8');
    const list = (/\nCLUSTER_FONTS = \[([\s\S]*?)\n\]/.exec(bake) || [])[1] || '';
    const baked = (list.match(/^\s+\('([a-z0-9_]+)',/gm) || []).map((s) => /'([a-z0-9_]+)'/.exec(s)[1]).sort();
    ok(J(baked) === J(files), 'tools/bake_fonts.py bakes exactly the ' + files.length + ' cluster fonts there are',
        J({ notBaked: files.filter((f) => baked.indexOf(f) < 0), noFile: baked.filter((f) => files.indexOf(f) < 0) }));
}

/* ---------------- 9. the gallery pictures (0.36.0) ---------------- */

function galleryPictures() {
    console.log('# 9. (0.36.0) the gallery pictures: one a theme, metric, whole');
    const zlib = require('zlib');
    const SKIP_PIC = ['off', 'grid', 'mapcal', 'wincal'];
    [['panel', 'c_hudLayout', ''], ['hud', 'h_hudLayout', ''], ['hud', 'h_hudLayout', '@480x240']].forEach((x) => {
        const engine = x[0], opts = ((spec.settings || []).find((s) => s.key === x[1]) || {}).options || [];
        const names = opts.map((o) => o[0]).filter((n) => SKIP_PIC.indexOf(n) < 0);
        const bad = [];
        names.forEach((n) => {
            const f = path.join(APP, engine, 'previews', n + x[2] + '.json');
            let p = null;
            try { p = readJson(f); } catch (e) { bad.push(n + x[2] + ': ' + (fs.existsSync(f) ? 'not JSON' : 'missing')); return; }
            if (p.units !== 'metric') bad.push(n + x[2] + ': units ' + J(p.units));
            ['big', 'small'].concat(engine === 'hud' ? ['full'] : []).forEach((k) => {
                const q = p[k];
                let px = null;
                try { px = zlib.inflateSync(Buffer.from(q.z, 'base64')); } catch (e) { px = null; }
                if (!q || !px || px.length !== q.w * q.h * 4) bad.push(n + x[2] + ' ' + k + ': not whole');
            });
        });
        ok(names.length >= 13 && !bad.length, engine + (x[2] ? ' ' + x[2].slice(1) : '') + ': ' + names.length + ' gallery pictures, each shot in metric units (km/h, °C) and whole', bad.slice(0, 4).join('; ') + (bad.length > 4 ? ' (+' + (bad.length - 4) + ')' : ''));
    });
}

/* ---------------- run ---------------- */

(async () => {
    // each part on its own: one that throws is a FAIL, and the parts after it still run
    const parts = [designPath, handMade, etaRow, runCardRow, autoLayout, fitFallback, units, mapWindows, mapLiveEngine,
        modeBoxes, unitTexts, aboutNotes, clusterFonts, galleryPictures];
    for (const part of parts) {
        try { await part(); } catch (e) { failed++; line('FAIL', 'the check itself (' + part.name + ')', e && e.stack || String(e)); }
    }
    // the temporary data folder
    rmTree(tmp);
    console.log((failed ? 'FAILED' : 'passed') + ': ' + passed + ' ok, ' + failed + ' failed' + (skipped ? ', ' + skipped + ' skipped' : ''));
    process.exit(failed ? 1 : 0);
})();
