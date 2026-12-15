'use strict';
/**
 * The studio's manual signals (bench/studio/API.md §4): which keys a patch may carry (every one run-app.js feeds),
 * what a value may be (a number, a string, a bool, an array of numbers for ccNumbers, null to delete, or a wave
 * object run-app evaluates every 50 ms), and what each situation toggle turns into. Bench only.
 */

const KEYS = ['rpm', 'speed', 'gear', 'gLat', 'gLong', 'oil', 'coolant', 'boost', 'torque', 'fuelL', 'range', 'ambient',
    'tyreP', 'tyreT', 'program', 'condition', 'mEngine', 'mediaTitle', 'mediaArtist', 'mediaElapsed', 'mediaTotal',
    'ccNumbers', 'ccName', 'ccRed', 'wbk', 'wbkSymbol'];
// a scenario's "signals" leaves these to its music and alert toggles
const TOGGLE_ONLY = /^(media|cc|wbk)/;

const NAV = ['off', 'turn', 'roundabout', 'lanes', 'then', 'uturn', 'woc', 'woc_roundabout'];
const ALERT = ['off', 'amber', 'red', 'both'];
const DRIVE = { comfort: 4, sport: 1, eco: 7 };          // FES actualValueModeDrivingExperience wire numbers
const DRIVE_OF = { 4: 'comfort', 1: 'sport', 7: 'eco' };

const num = (v) => typeof v === 'number' && isFinite(v);

/** Why a wave object is bad, or null. */
function waveError(v) {
    if (['sine', 'saw', 'steps'].indexOf(v.wave) < 0) return 'wave must be sine, saw or steps';
    if (!num(v.min) || !num(v.max)) return 'a wave needs numbers min and max';
    if (!num(v.period) || v.period < 200) return 'a wave needs a period of at least 200 ms';
    if (v.phase !== undefined && !(num(v.phase) && v.phase >= 0 && v.phase <= 1)) return 'a wave phase is 0..1';
    if (v.wave === 'steps' && !(Array.isArray(v.values) && v.values.length && v.values.every(num))) return 'a steps wave needs values: [numbers]';
    const extra = Object.keys(v).filter((k) => ['wave', 'min', 'max', 'period', 'phase', 'values'].indexOf(k) < 0);
    if (extra.length) return 'a wave has no key ' + extra[0];
    return null;
}

const isWave = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && typeof v.wave === 'string';

/** Why one value is bad for key k, or null. */
function valueError(k, v) {
    if (v === null || typeof v === 'boolean' || typeof v === 'string' || num(v)) return null;
    if (Array.isArray(v)) return k === 'ccNumbers' && v.every(num) && v.length <= 3 ? null : k + ': only ccNumbers is a list (of up to 3 numbers)';
    if (isWave(v)) { const e = waveError(v); return e ? k + ': ' + e : null; }
    return k + ': not a number, text, list or wave';
}

/** Why a patch is bad ('' when fine). opts.scenario: also refuse the keys only toggles set. */
function patchError(p, opts) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return 'patch must be an object';
    for (const k of Object.keys(p)) {
        if (KEYS.indexOf(k) < 0) return 'no signal "' + k + '"';
        if (opts && opts.scenario && TOGGLE_ONLY.test(k)) return '"' + k + '" comes from the music and alert toggles';
        const e = valueError(k, p[k]);
        if (e) return e;
    }
    return '';
}

/** The patch for the music toggle: true, false or a scenario's { title, artist, elapsed, total, moving }. */
function musicPatch(m) {
    if (m === false) return { mediaTitle: '', mediaArtist: '', mediaElapsed: null, mediaTotal: null };
    if (m === true) return { mediaTitle: 'Летний вечер', mediaArtist: 'Тестовая группа', mediaTotal: 214, mediaElapsed: { wave: 'saw', min: 0, max: 214, period: 214000 } };
    const total = num(m.total) ? m.total : 214, el = num(m.elapsed) ? m.elapsed : 0;
    return {
        mediaTitle: String(m.title || ''), mediaArtist: String(m.artist || ''), mediaTotal: total,
        mediaElapsed: m.moving !== false && total > el ? { wave: 'saw', min: el, max: total, period: Math.max(200, (total - el) * 1000) } : el,
    };
}
function musicError(m) {
    if (m === true || m === false) return null;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return 'music must be true, false or { title, artist, elapsed, total, moving }';
    if (m.title !== undefined && typeof m.title !== 'string') return 'music.title must be text';
    if (m.artist !== undefined && typeof m.artist !== 'string') return 'music.artist must be text';
    if (m.elapsed !== undefined && !num(m.elapsed)) return 'music.elapsed must be a number';
    if (m.total !== undefined && !num(m.total)) return 'music.total must be a number';
    if (m.moving !== undefined && typeof m.moving !== 'boolean') return 'music.moving must be true or false';
    return null;
}

const COLLISION = 'COLLISION_WARNING_VEHICLE';
/** The patch for an alert toggle value. */
function alertPatch(a) {
    if (a === 'amber') return { ccNumbers: [40], ccName: 'Давление в шинах', ccRed: false, wbk: 0 };
    if (a === 'red') return { ccNumbers: [], wbk: 2, wbkSymbol: COLLISION };
    if (a === 'both') return { ccNumbers: [40], ccName: 'Давление в шинах', ccRed: false, wbk: 2, wbkSymbol: COLLISION };
    return { ccNumbers: [], ccName: null, ccRed: null, wbk: 0, wbkSymbol: null };
}
/** What an engineer's /signals values show of the alert toggle. */
function alertOf(v) {
    const cc = Array.isArray(v.ccNumbers) && v.ccNumbers.some((n) => n > 0), red = v.wbk === 1 || v.wbk === 2;
    return cc && red ? 'both' : red ? 'red' : cc ? 'amber' : 'off';
}

module.exports = { KEYS, NAV, ALERT, DRIVE, DRIVE_OF, COLLISION, isWave, patchError, valueError, musicPatch, musicError, alertPatch, alertOf };
