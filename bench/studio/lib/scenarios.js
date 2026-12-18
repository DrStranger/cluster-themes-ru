'use strict';
/**
 * The studio's situations: bench/scenarios/<id>.json (bench/studio/API.md §12), read again on each request. A file that
 * fails the schema is skipped with a log error. Bench only.
 */
const fs = require('fs');
const path = require('path');
const sig = require('./signals');

const ID = /^[a-z0-9_]+$/;
const KNOWN = ['id', 'title', 'hint', 'order', 'default', 'signals', 'drive', 'night', 'music', 'nav', 'map', 'alert', 'woc', 'cam'];
const WOC_KEY = /^[a-z_]{1,32}$/;

/** Why scenario s (from file <id>.json) is bad, or null. */
function scenarioError(s, id) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return 'not an object';
    if (s.id !== id || !ID.test(id)) return 'id must be "' + id + '" (the file name), a-z 0-9 _';
    if (typeof s.title !== 'string' || !s.title) return 'needs a title';
    if (typeof s.hint !== 'string') return 'needs a hint';
    if (typeof s.order !== 'number' || !isFinite(s.order)) return 'needs a number order';
    if (s.default !== undefined && typeof s.default !== 'boolean') return 'default must be true or false';
    const extra = Object.keys(s).filter((k) => KNOWN.indexOf(k) < 0);
    if (extra.length) return 'unknown key "' + extra[0] + '"';
    if (s.signals !== undefined) { const e = sig.patchError(s.signals, { scenario: true }); if (e) return 'signals: ' + e; }
    if (s.drive !== undefined && s.drive !== null && !sig.DRIVE[s.drive]) return 'drive must be comfort, sport, eco or null';
    if (s.night !== undefined && typeof s.night !== 'boolean') return 'night must be true or false';
    if (s.music !== undefined) { const e = sig.musicError(s.music); if (e) return e; }
    if (s.nav !== undefined && sig.NAV.indexOf(s.nav) < 0) return 'nav must be one of ' + sig.NAV.join(', ');
    if (s.map !== undefined && typeof s.map !== 'boolean') return 'map must be true or false';
    if (s.alert !== undefined && sig.ALERT.indexOf(s.alert) < 0) return 'alert must be one of ' + sig.ALERT.join(', ');
    // 0.33.0: a speed camera (bench/run-app.js CAM_PRESETS)
    if (s.cam !== undefined && (typeof s.cam !== 'string' || !/^[a-z_]{1,24}$/.test(s.cam))) return 'cam must be a camera preset (a-z _)';
    // 0.32: Maps on cluster's status fields laid over the fake's (flat: strings and numbers only, as the render's line)
    if (s.woc !== undefined) {
        if (!s.woc || typeof s.woc !== 'object' || Array.isArray(s.woc)) return 'woc must be an object of status fields';
        const bad = Object.keys(s.woc).filter((k) => !WOC_KEY.test(k) || (typeof s.woc[k] !== 'string' && typeof s.woc[k] !== 'number'));
        if (bad.length) return 'woc: "' + bad[0] + '" must be a status field (a-z _) with a string or a number';
    }
    return null;
}

/** Every good scenario in dir, sorted by order. log(level, text) gets the bad ones. */
function load(dir, log) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).sort(); } catch (e) { log('error', 'studio: no scenarios folder ' + dir); return []; }
    const out = [];
    files.forEach((f) => {
        const id = f.slice(0, -5);
        let s;
        try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { log('error', 'studio: scenarios/' + f + ' is not JSON (' + e.message + '), skipped'); return; }
        const err = scenarioError(s, id);
        if (err) { log('error', 'studio: scenarios/' + f + ': ' + err + ', skipped'); return; }
        out.push(s);
    });
    out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
    const defs = out.filter((s) => s.default === true);
    if (defs.length !== 1) log('error', 'studio: ' + defs.length + ' scenarios say "default": true, there should be exactly one');
    return out;
}

module.exports = { load, scenarioError };
