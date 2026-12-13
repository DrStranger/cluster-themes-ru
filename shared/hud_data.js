'use strict';
/**
 * The engines' data folders (fonts, built-in layouts, previews), one per target: panel/ for the cluster and hud/ for
 * the HUD. The two hold different files under the same names (fonts big and small, layouts track, sport...), so
 * each engine reads only its own. The kit's build packs each folder into <folder>.pack next to this file; kit/pack.js
 * reads the pack, or the plain folder when there is none (running from apps/ on the Mac). json(rel) returns {} for a
 * missing file.
 *
 *   of(target) -> the data of 'panel' (the cluster), any other target: 'hud'
 *
 * Opened once per process: both engines run in one, and a pack keeps its own cache of the parts it inflated.
 */
const path = require('path');
const pack = require('./kit/pack');

const opened = Object.create(null);

/** The folder name of `target`'s data: 'panel' or 'hud'. */
function dirOf(target) { return target === 'panel' ? 'panel' : 'hud'; }

function of(target) {
    const dir = dirOf(target);
    if (!opened[dir]) opened[dir] = pack.open(path.join(__dirname, dir));
    return opened[dir];
}

module.exports = { of, dirOf };
