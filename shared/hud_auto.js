'use strict';
/**
 * hud_auto.js - the HUD's smart mode and its Auto layout (Cat Clusters 0.34.0). No drawing, no timers, no files here.
 *
 * Smart mode: Maps on cluster 0.19 can keep its HUD map for routes only ("Карта на HUD: Только с маршрутом", its status
 * field hud_map_when "route"). It then has nothing on the HUD without a route (hud_why no_route, or route_wait while it
 * does not know yet whether one runs), says route_soon at least 3 s before its map comes, and takes its map away before
 * it says no_route again. So the HUD engine (hud.js _wocCheck, the HUD's own engine only) draws nothing at all while
 * wocYield() holds, whatever layout is picked, and draws its layout again once the status says no_route or route_wait:
 * the glass never has both. A render without the field (0.18 and older), "always", or its HUD map off: never (as 0.33).
 *   smartOn(st)    Maps on cluster's status (shared/waze.js st, its map fields) says hud_map_when route and hud 1
 *   wocYield(st)   smartOn and hud_why is not one of FREE: the map has the HUD or comes in a moment
 *   wocMap(st)     while wocYield: the map 'up', 'coming' or 'lost' (a route runs, the map went); '' otherwise
 *
 * The Auto layout (hud/layouts/auto.json, auto@480x240.json): almost nothing while all is well (BMW's own speed and
 * sign), the oil while the engine is cold, the shift lights, gear and SHIFT for FULL_HOLD_MS after a full-throttle stab
 * (the signal probe's detector, sig_probe.js fullLoadAt), and one event line.
 *   autoState(mem, nowMs, monoNow, o) -> { cold, full, line }
 *     mem      the caller's own latch for the warm-up (smart_temps.js warmLine; one a drive, o.seq)
 *     nowMs, monoNow   the same steady clock (ms): warmLine measures its waits as differences, full the stab's age
 *     o        { oil, gbox (C), seq (the drive), demo (demo data: nothing latched), fullLoadAt (the probe's steady ms
 *              of the stab's last full-load sample, or null), runText (the run card's HUD line, runs.js hudText, or ''),
 *              tyre (the cluster's tyre card, tyres.js note: its .hud line, or null) }
 *     cold     the oil (or the gearbox) still cold
 *     full     a full-load stab now or less than FULL_HOLD_MS ago
 *     line     the first that applies: the run's result, a tyre low on pressure, ENGINE WARM (once a drive, and only
 *              after a cold start); '' otherwise. Latin capitals: the HUD's fonts have no Cyrillic.
 * Plain Node 8 (the car's 8.16.2), core modules only; every function answers, none throws.
 */
const smartTemps = require('./smart_temps');

const FREE = ['no_route', 'route_wait'];     // hud_why codes that leave the HUD to us (nothing of the render's there)
const FULL_HOLD_MS = 6000;                   // the lights, gear and SHIFT this long after a full-throttle stab
const WARM_LINE = 'ENGINE WARM';
const NONE = Object.freeze({ cold: false, full: false, line: '' });
const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Maps on cluster 0.19 keeps its HUD map for routes (hud_map_when route) and the HUD setting is on. */
function smartOn(st) {
    try {
        const m = st && st.map;
        return !!(m && m.hud_map_when === 'route' && m.hud === 1);
    } catch (e) { return false; }
}

/** The HUD engine draws nothing now: smart, and the map has the HUD or comes in a moment (any hud_why but FREE). */
function wocYield(st) {
    try { return smartOn(st) && FREE.indexOf(st.map.hud_why) < 0; } catch (e) { return false; }
}

/**
 * While wocYield: Maps on cluster's HUD map 'up' (on the HUD: hud_why '' or shared), 'coming' (route_soon; no_picture just
 * after it opened; no_renderer while its HUD state is still starting) or 'lost' (a route runs and the map went: stream_lost,
 * frozen, slot_*, ...: BMW's own HUD meanwhile). '' when not yielding. The same split as cams_show.js _route's smart / mapLost.
 */
function wocMap(st) {
    try {
        if (!wocYield(st)) return '';
        const why = st.map.hud_why, hs = st.hud && typeof st.hud.state === 'string' ? st.hud.state : '';
        if (why === '' || why === 'shared') return 'up';
        return why === 'route_soon' || why === 'no_picture' || (why === 'no_renderer' && hs === 'starting') ? 'coming' : 'lost';
    } catch (e) { return ''; }
}

/** What the Auto layout shows now (see the header). */
function autoState(mem, nowMs, monoNow, o) {
    try {
        o = o || {};
        const w = smartTemps.warmLine(mem && typeof mem === 'object' ? mem : {}, nowMs, o.oil, o.gbox, { seq: o.seq, demo: !!o.demo });
        const cold = !!(w && w.cold), warm = !!(w && w.text === 'WARM');
        const at = o.fullLoadAt;
        const full = isNum(at) && isNum(monoNow) && monoNow >= at && monoNow - at <= FULL_HOLD_MS;
        const run = typeof o.runText === 'string' ? o.runText : '';
        const tyre = o.tyre && typeof o.tyre.hud === 'string' ? o.tyre.hud : '';
        return { cold, full, line: run || tyre || (warm ? WARM_LINE : '') };
    } catch (e) { return { cold: NONE.cold, full: NONE.full, line: NONE.line }; }
}

module.exports = { smartOn, wocYield, wocMap, autoState, FREE, FULL_HOLD_MS, WARM_LINE };
