'use strict';
/**
 * route.js - the recorder's turn columns (Cat Clusters 0.36, server/CAMS.md «Replay») read back from a segment: the
 * route the car had at each sample, for the replay (main.js). The columns are found by their names in the segment's
 * own header, never by shared/rec_format.js's list: this reads segments of a car that has them whether or not the
 * receiver's copy of rec_format.js knows them yet (an unknown column is "a column added later" to its parser).
 *
 *   const RT = require('./route');
 *   const ix = RT.index(cols)       the header's positions of the 15 columns (-1 where missing)
 *   RT.turnOf(cols | ix, row)       undefined: no turn data in this row (no 'turn' column, or its cell empty);
 *                                   null: the car knew no manoeuvre ('none'); else the route object r the car's
 *                                   matcher took at that moment: { kind, str, m, exact, step, age, exitDeg, angle,
 *                                   side, state, src, next: { kind, gap } | null } (every number null when empty)
 *   RT.yawOf(ix, row)               the yaw rate (deg/s) or null;  RT.indicatorOf(ix, row): the raw text or null
 *
 * Only for rows whose 'turn' fresh bit is set (a sample); between samples r.age grows by the rows' mono_ms difference
 * (main.js). Never throws; nothing here logs.
 */
const F = require('../../shared/rec_format');

/** The turn columns (63-75) and the two motion columns (76, 77) of format 1, in file order. */
const TURN_COLS = ['turn', 'turn_dist', 'turn_m', 'turn_m_exact', 'turn_step_m', 'turn_age_ms', 'turn_exit_deg', 'turn_angle', 'turn_side',
    'route_state', 'turn_src', 'turn2', 'turn2_gap_m'];
const MOTION_COLS = ['yaw_dps', 'indicator'];
const COLS = TURN_COLS.concat(MOTION_COLS);

const cache = new WeakMap();

/** { name: position in the header, or -1 }, for a header array (cached per array) or an index already made. */
function index(cols) {
    if (cols && !Array.isArray(cols) && typeof cols === 'object' && typeof cols.turn === 'number') return cols;
    if (!Array.isArray(cols)) { const ix = {}; COLS.forEach((k) => { ix[k] = -1; }); return ix; }
    let ix = cache.get(cols);
    if (!ix) {
        ix = {};
        COLS.forEach((k) => { ix[k] = cols.indexOf(k); });
        cache.set(cols, ix);
    }
    return ix;
}

const cellOf = (ix, row, k) => (ix[k] >= 0 && row && typeof row[ix[k]] === 'string' ? row[ix[k]] : '');
const num = (s) => F.cellNumber(s);
const word = (s, re, max) => { const w = String(s || '').toLowerCase().replace(re, ''); return w.slice(0, max); };

/** The route at a sample row (see the top). */
function turnOf(cols, row) {
    try {
        const ix = index(cols);
        if (ix.turn < 0) return undefined;
        const k = cellOf(ix, row, 'turn');
        if (k === '') return undefined;
        const kind = word(k, /[^a-z_]/g, 24);
        if (kind === '' || kind === 'none') return null;
        const m = num(cellOf(ix, row, 'turn_m'));
        const side = cellOf(ix, row, 'turn_side'), state = cellOf(ix, row, 'route_state');
        const k2 = word(cellOf(ix, row, 'turn2'), /[^a-z_]/g, 24);
        return {
            kind,
            str: cellOf(ix, row, 'turn_dist'),
            m,
            exact: m !== null && cellOf(ix, row, 'turn_m_exact') === '1',
            step: num(cellOf(ix, row, 'turn_step_m')),
            age: num(cellOf(ix, row, 'turn_age_ms')),
            exitDeg: num(cellOf(ix, row, 'turn_exit_deg')),
            angle: num(cellOf(ix, row, 'turn_angle')),
            side: side === 'right' || side === 'left' ? side : null,
            state: state === 'guiding' || state === 'rerouting' ? state : null,
            src: word(cellOf(ix, row, 'turn_src'), /[^a-z]/g, 12),
            next: k2 && k2 !== 'none' ? { kind: k2, gap: num(cellOf(ix, row, 'turn2_gap_m')) } : null,
        };
    } catch (e) {
        return undefined;
    }
}

function yawOf(cols, row) { try { return num(cellOf(index(cols), row, 'yaw_dps')); } catch (e) { return null; } }
function indicatorOf(cols, row) { try { const s = cellOf(index(cols), row, 'indicator'); return s === '' ? null : s; } catch (e) { return null; } }

module.exports = { TURN_COLS, MOTION_COLS, COLS, index, turnOf, yawOf, indicatorOf };
