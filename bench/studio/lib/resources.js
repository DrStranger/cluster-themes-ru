'use strict';
/**
 * What the studio reads of the app and the car code, never writing any of it (bench/studio/API.md §5.1): the theme
 * lists from apps/cat_clusters/app.json, the layout pictures, the fonts, and the modules of shared/ and tools/ the
 * server requires (themes, icons, shaders, the shader budget, the visibility check). Those come through fresh(),
 * whose cache is dropped on each app restart, so an edit there shows without restarting the bench. Bench only.
 */
const fs = require('fs');
const path = require('path');
const png = require('./png');

const PREFIX = { panel: 'c_', hud: 'h_' };

function make(root, appId) {
    const appDir = path.join(root, 'apps', appId);
    const memo = new Map();       // key -> { stamp, value }
    const remember = (key, stamp, fn) => {
        const m = memo.get(key);
        if (m && m.stamp === stamp) return m.value;
        const value = fn();
        memo.set(key, { stamp, value });
        return value;
    };
    const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };

    // shared/ and tools/ modules, fresh after each app restart
    const FRESH = {
        themes: path.join(root, 'shared', 'hud_themes.js'),
        icons: path.join(root, 'shared', 'icons.js'),
        shaders: path.join(root, 'shared', 'shaders.js'),
        calibration: path.join(root, 'shared', 'calibration.js'),
        visible: path.join(root, 'shared', 'visible.js'),
        budget: path.join(root, 'tools', 'shader_budget.js'),
    };
    function fresh(name) { return require(FRESH[name]); }
    function dropCache() {
        Object.keys(FRESH).forEach((k) => { delete require.cache[require.resolve(FRESH[k])]; });
        memo.clear();
    }

    function appJson() {
        const f = path.join(appDir, 'app.json');
        return remember('app.json', mtime(f), () => JSON.parse(fs.readFileSync(f, 'utf8')));
    }
    /** The schema entry of a store key (c_inSport...), or null. */
    function settingItem(key) {
        try { return (appJson().settings || []).find((s) => s.key === key) || null; } catch (e) { return null; }
    }
    /** [{ name, title }] of a target's themes: the <prefix>inSport options without the calibration ones and off. */
    function builtins(target) {
        const it = settingItem(PREFIX[target] + 'inSport');
        return ((it && it.options) || []).filter((o) => o[0] !== 'off').map((o) => ({ name: o[0], title: o[1] }));
    }
    function titleOf(target, name) {
        if (name === 'off') return 'Выключено';
        const b = builtins(target).find((x) => x.name === name);
        if (b) return b.title;
        const it = settingItem(PREFIX[target] + 'hudLayout');
        const o = it && (it.options || []).find((x) => x[0] === name);
        return o ? o[1] : name;
    }

    const layoutFile = (target, name) => path.join(appDir, target, 'layouts', name + '.json');
    const previewFile = (target, name) => path.join(appDir, target, 'previews', name + '.json');
    function hasPreview(target, name) { return fs.existsSync(previewFile(target, name)); }
    /** PNG bytes and their etag for one picture, or null. size: small | big | full (full: the HUD only). */
    function previewPng(target, name, size) {
        const f = previewFile(target, name), t = mtime(f);
        if (!t) return null;
        return remember('png:' + target + ':' + name + ':' + size, t, () => {
            const p = JSON.parse(fs.readFileSync(f, 'utf8'))[size];
            if (!p) return null;
            return { bytes: png.fromPreview(p), etag: '"' + Math.round(t).toString(36) + '-' + size + '"' };
        });
    }
    /** A built-in layout's JSON from apps/, or null. */
    function builtinLayout(target, name) {
        const f = layoutFile(target, name), t = mtime(f);
        if (!t) return null;
        return remember('layout:' + f, t, () => JSON.parse(fs.readFileSync(f, 'utf8')));
    }

    /** The target's fonts without their atlases (API.md §5.1). */
    function fonts(target) {
        const dir = path.join(appDir, target, 'fonts');
        let files = [];
        try { files = fs.readdirSync(dir).filter((f) => /^[a-z0-9_]+\.json$/.test(f)).sort(); } catch (e) { return []; }
        return files.map((f) => remember('font:' + target + ':' + f, mtime(path.join(dir, f)), () => {
            const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
            const keys = Object.keys(j.glyphs || {}), adv = {};
            keys.forEach((ch) => { adv[ch] = j.glyphs[ch].advance; });
            const glyphs = keys.join('');
            return { name: f.slice(0, -5), size: j.size, cellHeight: j.cellHeight, baseline: j.baseline, source: j.source || null,
                glyphs, adv, cyrillic: /[А-Яа-яЁё]/.test(glyphs) };
        }));
    }

    /** Every theme's colour roles (keys whose value is 4 numbers), and the HUD's own theme names. */
    function themes() {
        const T = fresh('themes').THEMES, out = {};
        Object.keys(T).forEach((k) => {
            const roles = {};
            Object.keys(T[k]).forEach((r) => {
                const v = T[k][r];
                if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number')) roles[r] = v;
            });
            out[k] = { name: T[k].name || k, roles };
        });
        const it = settingItem('h_hudTheme');
        const hudThemes = ((it && it.options) || []).map((o) => o[0]).filter((k) => k !== 'auto' && out[k]);
        return { themes: out, hudThemes: hudThemes.length ? hudThemes : ['classic', 'm', 'night'] };
    }
    function icons() { return Object.keys(fresh('icons').ICONS); }

    /** The shader budget of one effect widget: { level, text }. */
    function shaderLevel(type, w, h, target) {
        return remember('shader:' + type + ':' + w + ':' + h + ':' + target, 0, () => {
            try {
                const src = type === 'swatch' ? fresh('calibration').SWATCH : fresh('shaders')[type];
                if (!src) return { level: 'ok', text: 'no shader for ' + type };
                const b = fresh('budget').layer(src, w, h, target);
                return { level: b.level, text: b.text };
            } catch (e) { return { level: 'ok', text: 'shader budget failed: ' + e.message }; }
        });
    }

    return { PREFIX, appDir, fresh, dropCache, appJson, settingItem, builtins, titleOf, layoutFile, hasPreview, previewPng,
        builtinLayout, fonts, themes, icons, shaderLevel, mtime };
}

module.exports = { make, PREFIX };
