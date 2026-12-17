'use strict';
/**
 * smart_temps.js - temperatures that speak up only when they matter (both apps), after cauliflowermossgrape's
 * Redline readouts (apps/redline/hud.js readoutsFor / TEMPS, README "Readouts", MIT).
 *
 * Bands (always in deg C, whatever is shown):
 *   oil      cold under 60 (blue), warming 60..80 (yellow; 80 = the cold guard's warm oil), hot over "warnOil" (red;
 *            130 when that warning is Off)
 *   coolant  cold under 60 (blue), hot over "warnCoolant" (red; 112 when that warning is Off)
 *   outside  3 and under: blue (ice is possible). Always, whatever the setting.
 * Anything else is normal: no colour of its own.
 *
 * Setting "smartTemps" ("Show temperatures only when they matter", on by default). While it is on:
 *  - a text with "showWhen": "abnormal" is empty while its temperature is normal (or not known yet). Its temperature
 *    is the one its text shows: {{oil}}, {{coolant}}, or a readout slot token ({{slot:N}}, {{slotHeadU:N}}, ...: the
 *    sensor that slot shows); "abnormal:oil" / "abnormal:coolant" names it (a plain label such as "OIL"). A slot
 *    showing anything but oil or coolant is never hidden. Outside and intake are never hidden.
 *  - an oil / coolant value is drawn in its band's colour (a hot one still flashes while over its warning limit).
 *  - bumping: an oil or coolant temperature over its hot limit that nothing on screen shows takes over the last
 *    shown readout slot with a plain reading (not engine speed, speed, the shift point or a temperature), until it
 *    is back under; the driver's own pick is kept (slots.json is not touched).
 *
 *   smartTemps.hidden(hud, w) -> true: draw the text empty
 *   smartTemps.role(hud, w, role) -> the colour role (or rgba) to draw it in
 *   smartTemps.bumpTick(hud) -> sets hud.slotBumps { slot id: sensor id } (once a second is plenty)
 *
 * 0.30.0, the limits of the warm-up line and of the hot cells, in one place (hud.js SLOT_ZONES takes them too, so a
 * cell's bar and its number change colour at the same reading):
 *   WARM  oil 80, gearbox oil 50 (C): under these the engine / the gearbox is cold.
 *   HOT   gearbox oil 120, rear axle drive 100, charge air 60 (C): over these the number is red in any cell or text
 *         that shows it, whatever "smartTemps" says, back to its colour 1 C under (no flicker at the limit).
 *   smartTemps.warmLine(st, now, oil, gbox, o) -> { text, cold }: Track's bottom strip ({{warmLine}}) while the engine
 *     is cold: "WARM-UP · OIL 54° · GEARBOX 22°" (no gearbox part while it isn't known), shown once the oil is known on
 *     this drive and while the oil is under WARM.oil or the gearbox under WARM.gearboxOil. A gearbox silent for
 *     GBOX_QUIET_MS counts as warm (its last reading is kept until then). When both are warm: "WARM" for WARM_SHOW_MS,
 *     once, then nothing for the rest of the drive: a latch, so the oil going 79, 80, 79 never brings the line back; a
 *     drive started warm shows neither. st: the state the engine keeps ({} at first); o.seq: the drive's number (hud.js
 *     driveSeq: a new drive resets the latch), o.f: degrees in F, o.demo: demo data (the line from its values, the
 *     latch untouched). cold: drawn in the colour the oil's own number has (warmRole: role() of an {{oil}} text: with
 *     "smartTemps" on the cold blue under 60 C, the theme's warming yellow from 60; else, and with the oil warm and the
 *     gearbox not, the widget's own colour), else in the widget's colour: one reading, one colour.
 *   smartTemps.warmRole(hud, base) -> that colour (a role or rgba; base: the widget's colour role).
 * Plain Node 8 (the car's 8.16.2).
 */
const { VERDICT, LIGHTS } = require('./hud_themes');

const COLD = 60, WARM_OIL = 80, ICE = 3;
const WARM = { oil: WARM_OIL, gearboxOil: 50 };                          // C: under these it is cold (0.30.0)
const HOT = { gearboxOil: 120, rearAxleTemp: 100, chargeAirTemp: 60 };    // C: over these the number is red (0.30.0)
const HOT_BACK = 1;                    // C under its limit before a hot reading loses its red
const WARM_SHOW_MS = 5000;             // "WARM", once, when both are warm
const GBOX_QUIET_MS = 120000;          // a gearbox silent this long counts as warm
const HOT_DEFAULT = { oil: 130, coolant: 112 };          // Redline's, when our warning is Off (0)
const WARN_KEY = { oil: 'warnOil', coolant: 'warnCoolant' };
const BAND_COLOR = { cold: VERDICT.COLD, warm: LIGHTS.yellow.concat([255]), ice: VERDICT.COLD };
const HIDES = { oil: true, coolant: true };
// never bumped out of their slot: what a driver reads to drive
const KEEP = { rpm: true, speed: true, shiftAt: true, oil: true, coolant: true };
const VALUE_TOKENS = /\{\{(slot:[A-Za-z0-9]+|oil|coolant|ambient|ambientN|gearboxOil|rearAxleTemp|chargeAirTemp)\}\}/;
const isNum = (v) => typeof v === 'number' && isFinite(v);

function on(hud) { return !!hud.ctx.settings.item('smartTemps') && hud.setting('smartTemps') === true; }

/** The temperature (sensor id) a text widget is about, or null. */
function tempOf(hud, w) {
    const sw = typeof w.showWhen === 'string' ? w.showWhen : '';
    if (sw.indexOf('abnormal:') === 0) return sw.slice(9);
    const t = String(w.text || '');
    const m = t.match(/\{\{slot(?:Head|HeadU|HeadS|Unit|Suffix)?:([A-Za-z0-9]+)\}\}/);
    if (m) { const sn = hud.slotSensor(hud.activeName, m[1], hud.layoutSlots); return sn ? sn.id : null; }
    if (t.indexOf('{{oil}}') >= 0) return 'oil';
    if (t.indexOf('{{coolant}}') >= 0) return 'coolant';
    if (t.indexOf('{{ambient}}') >= 0 || t.indexOf('{{ambientN}}') >= 0) return 'ambient';
    const h = t.match(/\{\{(gearboxOil|rearAxleTemp|chargeAirTemp)\}\}/);
    return h ? h[1] : null;
}

/** 'cold' | 'warm' | 'hot' | 'ice' | null (normal, or no reading) for a sensor id now. */
function band(hud, id) {
    const v = hud._raw(id);
    if (!isNum(v)) return null;
    if (id === 'ambient') return v <= ICE ? 'ice' : null;
    if (HOT[id] !== undefined) {
        // red past its limit, kept until HOT_BACK under it
        const was = !!(hud.hotTemps && hud.hotTemps[id]), hot = v > HOT[id] || (was && v > HOT[id] - HOT_BACK);
        (hud.hotTemps || (hud.hotTemps = {}))[id] = hot;
        return hot ? 'hot' : null;
    }
    if (!WARN_KEY[id]) return null;
    const lim = hud.setting(WARN_KEY[id]), hot = isNum(lim) && lim > 0 ? lim : HOT_DEFAULT[id];
    if (v > hot) return 'hot';
    if (v < COLD) return 'cold';
    if (id === 'oil' && v < WARM_OIL) return 'warm';
    return null;
}

function hidden(hud, w) {
    if (typeof w.showWhen !== 'string' || w.showWhen.indexOf('abnormal') !== 0 || !on(hud)) return false;
    const id = tempOf(hud, w);
    return !!HIDES[id] && band(hud, id) === null;
}

function role(hud, w, r) {
    if (r !== (w.color || 'fg')) return r;              // something else (a grade, the shift point) already coloured it
    if (!VALUE_TOKENS.test(String(w.text || ''))) return r;   // a label: keeps its colour
    const id = tempOf(hud, w), b = id ? band(hud, id) : null;
    if (b === 'ice') return BAND_COLOR.ice;              // always
    if (b === 'hot' && HOT[id] !== undefined) return 'hot';   // a hot gearbox, rear axle drive or charge air: always (0.30.0)
    if (!b || !on(hud)) return r;
    // hot: steady red only when no warning limit is set; over a set limit the usual flash (hud.js) shows it
    if (b === 'hot') return hud._warning(w) && w.warnFlash !== false ? r : 'hot';
    if (b === 'warm' && hud.theme && hud.theme.warm) return 'warm';    // the theme's own (dimmed at night)
    return BAND_COLOR[b];
}

/** The warm-up line's colour while it shows a cold engine (see the header): the oil number's own; base: the widget's. */
function warmRole(hud, base) {
    const b = base || 'fg';
    return role(hud, { text: '{{oil}}', color: b }, b);
}

/** Which shown readout slot shows a hot temperature that is on screen nowhere else (see the header). */
function bumpTick(hud) {
    const was = hud.slotBumps || {};
    const now = {};
    if (on(hud) && hud.activeName && hud.activeName !== 'off') {
        const shown = hud.shown || [], slots = [], direct = {};
        shown.forEach((w) => {
            const t = String(w.text || ''), re = /\{\{slot:([A-Za-z0-9]+)\}\}/g;
            let m;
            while ((m = re.exec(t))) if (slots.indexOf(m[1]) < 0) slots.push(m[1]);
            if (t.indexOf('{{oil}}') >= 0) direct.oil = true;
            if (t.indexOf('{{coolant}}') >= 0) direct.coolant = true;
        });
        const order = (hud.layoutSlots || []).map((s) => s.id).filter((id) => slots.indexOf(id) >= 0);
        const pick = {};
        order.forEach((id) => { const sn = hud.slotSensor(hud.activeName, id, hud.layoutSlots, true); pick[id] = sn ? sn.id : null; });
        ['oil', 'coolant'].forEach((id) => {
            if (band(hud, id) !== 'hot' || direct[id] || order.some((s) => pick[s] === id)) return;
            const keep = Object.keys(was).find((s) => was[s] === id && order.indexOf(s) >= 0);
            if (keep) { now[keep] = id; return; }
            for (let i = order.length - 1; i >= 0; i--) {
                const s = order[i];
                if (now[s] || KEEP[pick[s]]) continue;
                now[s] = id;
                hud.log.info('smart temps: ' + id + ' is hot, shown in readout slot ' + s + ' instead of ' + (pick[s] || 'nothing') + ' until it cools');
                break;
            }
        });
    }
    if (JSON.stringify(now) !== JSON.stringify(was)) {
        if (!Object.keys(now).length && Object.keys(was).length) hud.log.info('smart temps: readout slots back to their own picks');
        hud.slotBumps = now;
        hud.widgets.forEach((x) => { x.last = null; });
    }
}

/** Track's warm-up line (see the header): { text, cold }. Never throws. */
function warmLine(st, now, oil, gbox, o) {
    o = o || {};
    const none = { text: '', cold: false };
    try {
        const deg = (c) => Math.round(o.f ? c * 9 / 5 + 32 : c) + '\u00b0';
        const text = (g) => 'WARM-UP \u00b7 OIL ' + deg(oil) + (isNum(g) ? ' \u00b7 GEARBOX ' + deg(g) : '');
        if (o.demo) {
            // demo data: the line from its values, nothing latched
            if (!isNum(oil)) return none;
            const g = isNum(gbox) ? gbox : null;
            return oil < WARM.oil || (g !== null && g < WARM.gearboxOil) ? { text: text(g), cold: true } : none;
        }
        const seq = isNum(o.seq) ? o.seq : 0;
        if (st.seq !== seq) { st.seq = seq; st.shown = false; st.done = false; st.warmAt = null; st.g = null; st.gAt = null; st.oilAt = null; }
        if (isNum(gbox)) { st.g = gbox; st.gAt = now; }
        if (!st.done && isNum(oil)) {
            if (st.oilAt === null) st.oilAt = now;
            // the gearbox's last reading while it is under GBOX_QUIET_MS old; not heard at all yet: wait as long for it
            const g = st.gAt !== null && now - st.gAt <= GBOX_QUIET_MS ? st.g : null;
            const waiting = st.gAt === null && now - st.oilAt < GBOX_QUIET_MS;
            if (oil < WARM.oil || (g !== null && g < WARM.gearboxOil)) { st.shown = true; return { text: text(g), cold: true }; }
            if (waiting) return none;
            st.done = true;
            st.warmAt = st.shown ? now : null;          // started warm: no "WARM"
        }
        return st.warmAt !== null && now - st.warmAt < WARM_SHOW_MS ? { text: 'WARM', cold: false } : none;
    } catch (e) { return none; }
}

module.exports = { hidden, role, bumpTick, band, tempOf, warmLine, warmRole, WARM, HOT, BANDS: { COLD, WARM_OIL, ICE, HOT_DEFAULT },
    WARM_SHOW_MS, GBOX_QUIET_MS, HOT_BACK };
