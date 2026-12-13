'use strict';
/**
 * Layouts ({ schemaVersion: 2, name, theme?, widgets[] }), for the HUD or the cluster. The built-in ones are
 * <target>/layouts/<name>.json: panel/ for the cluster, hud/ for the HUD (packed into panel.pack and hud.pack by
 * the build; the two have layouts of the same name, track, sport..., that are not the same). A file of the same
 * name in the engine's data folder, <data>/layouts/<name>.json, overrides it: that is
 * where scripts/deploy.sh pushes an edited layout, and the folder is watched, so
 * the engine picks it up without a restart. The engines have data folders of their own (data/panel, data/hud), so
 * an edit reaches only the one it is for. Which layout shows is the "hudLayout"
 * setting. Every layout is checked before use; a bad one is refused with the reason.
 *
 * Sized layouts (the F-series 480x240 HUD, docs/F_SERIES_HUD.md 5): <name>@<W>x<H>.json, hand-made in that target's
 * px, with "size": [W, H]; the data folder's wins over the built-in one. They are never theme names (a name has no
 * "@"): the engine asks for one by the layout's name and the HUD's size from cluster-render's hello (hud_fit.js).
 *   load(name)                the design-size layout (a file whose "size" is another one is refused)
 *   loadSized(name, size)     the <name>@WxH layout checked for that size, null when there is none
 *   sizedFile(name, size)     { where: 'data' | 'builtin', file: '<name>@WxH.json' } or null (not read)
 * Optional layout keys: "size" [W, H] (must be the size it is checked for) and "k" (0.25..2, the shaders' px scale).
 */
const fs = require('fs');
const path = require('path');
const hudData = require('./hud_data');
const visible = require('./visible');
const sensors = require('./sensors');

const TYPES = {
    text: ['text', 'font'],
    scale: ['font'],
    stripe: [],
    shiftbar: [],
    arc: ['signal', 'min', 'max'],
    revbar: ['barH'],
    lights: [],
    badge: ['text', 'font', 'tone'],
    fill: [],
    box: [],
    grid: [],
    gridlabels: ['font'],
    segbar: ['signal', 'max'],
    mdash: [],
    sdash: ['geo', 'k', 'band', 'ticks', 'fuelSeg', 'oilSeg', 'strip', 'topEnd'],
    mview: ['path', 'scale', 'dial', 'dialAng', 'line'],
    vdash: ['tach', 'segs'],
    mtach: ['side', 'y0', 'y8', 'ym', 'xm', 'kTop', 'kBot', 'wBot', 'wTop'],
    icon: ['icon'],
    swatch: [],
    swatchimg: [],
    boxes: ['boxes'],
    atext: ['text', 'font'],
    dial: ['measure'],
    meter: ['signal', 'min', 'max'],
    gmeter: [],
    tiles: ['tiles'],
    revarc: ['center', 'r', 'start', 'sweep'],
    ribbon: ['curve', 'span'],
    deco: [],
    nav: [],
};
const CLASSES = ['ambient', 'content', 'overlay', 'alert'];
// a layout's name: never an "@" (a sized file's suffix is ours, not part of the name)
const NAME = /^[a-z0-9_-]+$/i;
const sameSize = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

class Layouts {
    /**
     * size: the target's [w, h] (800x480 HUD, 1920x720 cluster); widgets must fit on it. target: 'panel' or 'hud',
     * whose built-in layouts these are (by the size when not given).
     */
    constructor(dataDir, log, size, target) {
        this.size = size || [800, 480];
        this.target = target || (this.size[0] === 1920 ? 'panel' : 'hud');
        this.data = hudData.of(this.target);
        this.dir = path.join(dataDir, 'layouts');
        this.log = log;
        this.changeListeners = [];
        this._watch();
    }

    /** The layout called `name`, checked for the design size; throws with the reason when it can't be used. */
    load(name) {
        if (!NAME.test(String(name))) throw new Error('bad layout name "' + name + '"');
        const own = path.join(this.dir, name + '.json');
        let raw;
        if (fs.existsSync(own)) {
            try {
                raw = JSON.parse(fs.readFileSync(own, 'utf8'));
            } catch (e) {
                throw new Error('layouts/' + name + '.json is not valid JSON (' + e.message + ')');
            }
        } else {
            raw = this.data.json('layouts/' + name + '.json');
            if (!raw || !Object.keys(raw).length) throw new Error('there is no layout "' + name + '"');
        }
        this._validate(raw, name);
        // Warn (never refuse) about widgets the driver cannot see: under the hood, under BMW's
        // gear box or belt light on the cluster, outside the windshield window on the HUD.
        // once per warning per run: layouts are loaded again and again (previews, the page), and repeating the same
        // lines rotated the app's log away in seconds on the car (Nov 10 2026)
        if (!this._warned) this._warned = new Set();
        visible.check(raw.widgets, this.target).forEach((w) => {
            const line = 'layout "' + name + '": ' + w;
            if (this._warned.has(line)) return;
            this._warned.add(line);
            this.log.warn(line);
        });
        return raw;
    }

    /** Whether the data folder has its own <name>.json (an override of the design-size layout). */
    ownFile(name) {
        return NAME.test(String(name)) && fs.existsSync(path.join(this.dir, name + '.json'));
    }

    /** '<name>@WxH.json' and where it is (the data folder's first), or null when neither has one. Not read. */
    sizedFile(name, size) {
        const key = visible.sizeKey(size);
        if (!NAME.test(String(name)) || !key) return null;
        const file = name + '@' + key + '.json';
        if (fs.existsSync(path.join(this.dir, file))) return { where: 'data', file };
        let builtin = false;
        try { builtin = this.data.has ? !!this.data.has('layouts/' + file) : false; } catch (e) { builtin = false; }
        return builtin ? { where: 'builtin', file } : null;
    }

    /**
     * The layout `name` made for a target of `size` ([w, h]): <data>/layouts/<name>@WxH.json, else the built-in one,
     * checked for that size (it must say "size": [w, h]); null when there is none. Throws like load().
     */
    loadSized(name, size) {
        if (!NAME.test(String(name))) throw new Error('bad layout name "' + name + '"');
        const where = this.sizedFile(name, size);
        if (!where) return null;
        let raw;
        if (where.where === 'data') {
            try {
                raw = JSON.parse(fs.readFileSync(path.join(this.dir, where.file), 'utf8'));
            } catch (e) {
                throw new Error('layouts/' + where.file + ' is not valid JSON (' + e.message + ')');
            }
        } else {
            raw = this.data.json('layouts/' + where.file);
            if (!raw || !Object.keys(raw).length) return null;
        }
        this._validate(raw, name, size);
        if (!sameSize(raw.size, size)) throw new Error('layout "' + name + '": ' + where.file + ' needs "size": [' + size[0] + ', ' + size[1] + ']');
        if (!this._warned) this._warned = new Set();
        visible.check(raw.widgets, this.target, size).forEach((w) => {
            const line = 'layout "' + name + '" (' + where.file + '): ' + w;
            if (this._warned.has(line)) return;
            this._warned.add(line);
            this.log.warn(line);
        });
        return raw;
    }

    /** Checks a layout for a target of `size` (default the design size); throws with the reason. */
    _validate(p, name, size) {
        const sz = Array.isArray(size) && size.length >= 2 ? size : this.size;
        const bad = (why) => { throw new Error('layout "' + name + '": ' + why); };
        if (!p || typeof p !== 'object') bad('not an object');
        if (p.schemaVersion !== 2) bad('schemaVersion must be 2 (got ' + p.schemaVersion + ')');
        if (!Array.isArray(p.widgets)) bad('missing widgets array');
        if (p.size !== undefined) {
            if (!(Array.isArray(p.size) && p.size.length === 2 && p.size.every((n) => Number.isInteger(n) && n > 0))) bad('"size" must be [width, height] in px');
            if (!sameSize(p.size, sz)) bad('this layout is for ' + p.size[0] + 'x' + p.size[1] + ', not the ' + sz[0] + 'x' + sz[1] + ' display');
        }
        if (p.k !== undefined && !(typeof p.k === 'number' && isFinite(p.k) && p.k >= 0.25 && p.k <= 2)) bad('"k" must be a number 0.25..2');
        if (p.slots !== undefined) {
            if (!Array.isArray(p.slots)) bad('"slots" must be a list');
            p.slots.forEach((sl, i) => {
                if (!sl || !sl.id) bad('slots[' + i + '] has no id');
                if (!sensors.get(sl.default)) bad('slot "' + sl.id + '": default "' + sl.default + '" is not a sensor (shared/sensors.js)');
            });
        }
        const ids = {};
        p.widgets.forEach((w, i) => {
            const at = 'widgets[' + i + '] ("' + w.id + '")';
            if (!w.id) bad('widgets[' + i + '] has no id');
            if (ids[w.id]) bad('two widgets are called "' + w.id + '"');
            ids[w.id] = true;
            if (!TYPES[w.type]) bad(at + ' has unknown type "' + w.type + '"');
            ['x', 'y', 'w', 'h'].forEach((k) => { if (typeof w[k] !== 'number' || w[k] < 0) bad(at + ' needs a number ' + k); });
            if (w.x + w.w > sz[0] || w.y + w.h > sz[1]) bad(at + ' runs off the ' + sz[0] + 'x' + sz[1] + ' display');
            if (w.class && CLASSES.indexOf(w.class) < 0) bad(at + ' has unknown class "' + w.class + '"');
            if (w.exclusive) bad(at + ' sets exclusive, which would hide everything under it (the CarPlay / Android Auto map too)');
            if (w.conn !== undefined && !(Number.isInteger(w.conn) && w.conn >= 0 && w.conn <= 3)) bad(at + ' "conn" must be 0..3 (the connection to cluster-render)');
            if (w.toggle !== undefined && !/^!?[a-zA-Z0-9_]+(=[a-zA-Z0-9_]+)?$/.test(String(w.toggle))) bad(at + ' has a bad toggle "' + w.toggle + '"');
            if (w.hole !== undefined && !(Array.isArray(w.hole) && w.hole.length === 4 && w.hole.every((n) => typeof n === 'number'))) bad(at + ' "hole" must be [x, y, w, h]');
            TYPES[w.type].forEach((k) => { if (w[k] === undefined) bad(at + ' (' + w.type + ') needs "' + k + '"'); });
        });
    }

    /** cb() after <data>/layouts/ changes on disk. */
    onChange(cb) { this.changeListeners.push(cb); }

    _watch() {
        try { fs.mkdirSync(this.dir); } catch (e) { /* there already, or the data folder is read-only */ }
        try {
            fs.watch(this.dir, { persistent: false }, () => {
                // debounce: an rsync push touches several files in quick succession
                clearTimeout(this._timer);
                this._timer = setTimeout(() => {
                    this.log.info('layouts/ changed on disk, reloading');
                    this.changeListeners.forEach((cb) => { try { cb(); } catch (e) { this.log.warn('layouts listener: ' + e); } });
                }, 300);
            });
        } catch (e) {
            this.log.warn('layouts: cannot watch ' + this.dir + ' (' + e.message + '); a pushed layout shows after an app restart');
        }
    }
}

module.exports = Layouts;
