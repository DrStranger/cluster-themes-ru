'use strict';
/**
 * tyres.js - each tyre against BMW's own target pressure (Cat Clusters 0.30.0, the cluster engine: Track's tyre block).
 *
 * The target: TPMS statusTargetTyrePressure (targetPressureTyreFLH ...), the same scale as the pressures (hud.js
 * _tyreBar; outside 1..6 bar: none). Whether BMW's target allows for the tyre's temperature is not known for this car,
 * so until a drive shows it, a tyre's shortfall is the smaller of two readings:
 *   tgt - p     the pressure as it is (right when the target follows the tyre's temperature)
 *   tgt - p20   the pressure brought to 20 C at a constant volume, (p + 1.013) x 293.15 / (T + 273.15) - 1.013 (right when
 *               the target is a cold one)
 * so a cold morning tyre (2.2 bar at -5 C against 2.5) and a hot one under a target that already allows for its heat (2.7
 * at 40 C against 2.7) are no loss. The mode learns itself on a drive: a tyre LEARN_DT C warmer than at the drive's
 * first reading with its target LEARN_DTGT bar higher: the target follows the temperature ('hot': the pressure as it
 * is); as warm with the target the same (within SAME_TGT): the target is a cold one ('cold': p20). Kept in
 * <data>/tyre_target.json (a temporary file and a rename; a broken file counts as none), one log line when it changes.
 * Without a temperature only a 'hot' target is compared.
 *
 * Colours (Track's t*_p, "tyreTone": the corner): a shortfall of AMBER_AT bar or more amber (AMBER, 255,176,0; a lasting
 * reading, not a passing warning: with the night colours on, hud.js dims it as the theme's warm, to 191,132,0, so a soft
 * tyre never outshines the dimmed cluster or a red alarm), RED_AT or more the theme's "hot" red; each goes again HYST
 * under where it came. No target or no pressure: the widget's own colour, as before.
 * The morning card (the theme's notification box, bmw_alerts.js "own", behind any BMW warning and the demos): once a
 * drive (hud.js driveSeq), after CARD_FROM_MS of driving and before CARD_TO_MS, when a tyre is amber or red by the
 * smaller shortfall (whatever the mode), CARD_MS long: «ШИНЫ» / «Давление ниже нормы» / «Передняя левая: 2,1 из 2,5 бар»
 * (the worst tyre; in psi when the pressures show in psi). No target: no card. No "all good" card.
 *
 *   const w = new Watch({ file, log })
 *   w.tone(corner, tgt, p, t, role) -> the colour for the pressure (AMBER, 'hot' or role)
 *   w.tick(now, { seq, tripMs, demo, blocked, psi, corners: { FL: { tgt, p, t } ... } })   once a second: learning, the card
 *   w.note(now) -> the card { kind, red, head, title, sub, hud } while it shows, else null (hud, 0.34.0: "TYRE FL 2.1/2.5",
 *                  psi "TYRE FL 30/36": the HUD's Auto layout's line, hud_auto.js)
 *   w.logTarget(tgt, t)   a target came: its first values and each change, with the tyres' temperatures (20 lines)
 * Plain Node 8, never throws.
 */
const fs = require('fs');

const ATM = 1.013;                // bar: gauge pressure to absolute
const K0 = 273.15;
const AMBER_AT = 0.15, RED_AT = 0.3, HYST = 0.05;          // bar under the target
const LEARN_DT = 15, LEARN_DTGT = 0.1, SAME_TGT = 0.05;   // C, bar, bar
const CARD_FROM_MS = 60000, CARD_TO_MS = 600000, CARD_MS = 8000;
// 0.34.0: the card's pressure on the HUD (Latin fonts): 2.1 (bar) or 30 (psi), a dot as the HUD's numbers
const hudFmt = (bar, psi) => (psi ? String(Math.round(bar * 14.5038)) : bar.toFixed(1));
const AMBER = [255, 176, 0, 255];
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const NAMES = { FL: 'Передняя левая', FR: 'Передняя правая', RL: 'Задняя левая', RR: 'Задняя правая' };
const LOG_MAX = 20;
const isNum = (v) => typeof v === 'number' && isFinite(v);

/** The pressure p (bar) at tyre temperature t (C) brought to 20 C at a constant volume. */
function p20(p, t) { return (p + ATM) * (20 + K0) / (t + K0) - ATM; }

/**
 * How far under its target a tyre is (bar, negative: over it), by mode 'hot' / 'cold' (see the header), else the smaller
 * of the two; null without a target or a pressure, or without a temperature unless the mode is 'hot'.
 */
function shortfall(tgt, p, t, mode) {
    if (!isNum(tgt) || !isNum(p)) return null;
    const asIs = tgt - p;
    if (mode === 'hot') return asIs;
    if (!isNum(t)) return null;
    const cold = tgt - p20(p, t);
    return mode === 'cold' ? cold : Math.min(asIs, cold);
}

/** The colour step for a shortfall: null (as before), 'amber', 'red'; was: the step before (it leaves HYST lower). */
function step(def, was) {
    if (!isNum(def)) return null;
    def = Math.round(def * 1000) / 1000;      // 2.5 - 2.2 is 0.2999...: the car's 0.1 steps compared as they are
    if (def >= RED_AT || (was === 'red' && def >= RED_AT - HYST)) return 'red';
    if (def >= AMBER_AT || (was && def >= AMBER_AT - HYST)) return 'amber';
    return null;
}

/** A pressure as the card writes it: bar with a decimal comma, or whole psi. */
function fmt(bar, psi) { return psi ? String(Math.round(bar * 14.5038)) : bar.toFixed(1).replace('.', ','); }

class Watch {
    constructor(o) {
        o = o || {};
        this.file = o.file || null;
        this.log = o.log || { info() {} };
        this.mode = null;          // 'hot' | 'cold' | null (not known yet)
        this.steps = {};           // corner -> the colour step shown
        this.seq = null;           // the drive the baselines are from
        this.base = {};            // corner -> { t, tgt }: the drive's first reading with both
        this.card = { seq: null, at: null, done: false, note: null };
        this.logs = 0;
        this.logKey = '';
        try {
            const j = this.file ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : null;
            if (j && (j.mode === 'hot' || j.mode === 'cold')) this.mode = j.mode;
        } catch (e) { /* none yet, or broken: as none */ }
    }

    /** The colour of corner c's pressure: AMBER, 'hot', or role (no target, no pressure, no shortfall). */
    tone(c, tgt, p, t, role) {
        try {
            const s = step(shortfall(tgt, p, t, this.mode), this.steps[c] || null);
            this.steps[c] = s;
            return s === 'red' ? 'hot' : s === 'amber' ? AMBER : role;
        } catch (e) { return role; }
    }

    /** Once a second (hud.js _tyreTick): the target's mode from this drive's readings, and the morning card. */
    tick(now, o) {
        try {
            o = o || {};
            const corners = o.corners || {}, seq = isNum(o.seq) ? o.seq : 0;
            if (seq !== this.seq) { this.seq = seq; this.base = {}; }
            if (!o.demo) this._learn(corners);
            this._card(now, o, corners, seq);
        } catch (e) { /* the next second */ }
    }

    _learn(corners) {
        CORNERS.forEach((c) => {
            const k = corners[c] || {};
            if (!isNum(k.t) || !isNum(k.tgt)) return;
            const b = this.base[c];
            if (!b) { this.base[c] = { t: k.t, tgt: k.tgt }; return; }
            const dt = k.t - b.t, dtgt = Math.round((k.tgt - b.tgt) * 1000) / 1000;   // 2.8 - 2.7 is 0.0999...: rounded
            if (dt < LEARN_DT) return;
            const mode = dtgt >= LEARN_DTGT ? 'hot' : Math.abs(dtgt) < SAME_TGT ? 'cold' : null;
            if (!mode || mode === this.mode) return;
            this.mode = mode;
            this.log.info('tyre targets ' + (mode === 'hot' ? 'follow the tyre temperature' : 'are for a cold tyre') + ' (' + c + ' ' +
                Math.round(dt) + ' C warmer, target ' + (dtgt >= 0 ? '+' : '') + dtgt.toFixed(2) + ' bar): the colours compare ' +
                (mode === 'hot' ? 'the pressure as it is' : 'the pressure at 20 C'));
            this._save();
        });
    }

    _save() {
        if (!this.file) return;
        try {
            const tmp = this.file + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify({ mode: this.mode, at: Date.now() }));
            fs.renameSync(tmp, this.file);
        } catch (e) { /* kept in memory */ }
    }

    _card(now, o, corners, seq) {
        const k = this.card;
        if (k.seq !== seq) { k.seq = seq; k.at = null; k.done = false; k.note = null; }
        if (k.at !== null) {
            if (now - k.at >= CARD_MS || now < k.at) { k.at = null; k.note = null; k.done = true; }
            return;
        }
        if (k.done || o.demo || o.blocked || !isNum(o.tripMs) || o.tripMs < CARD_FROM_MS || o.tripMs > CARD_TO_MS) return;
        // the worst tyre by the smaller shortfall, whatever the mode: a cold tyre never makes a card
        let worst = null;
        CORNERS.forEach((c) => {
            const x = corners[c] || {}, d0 = shortfall(x.tgt, x.p, x.t, null), def = isNum(d0) ? Math.round(d0 * 1000) / 1000 : null;
            if (isNum(def) && def >= AMBER_AT && (!worst || def > worst.def)) worst = { c, def, p: x.p, tgt: x.tgt };
        });
        if (!worst) return;
        k.at = now;
        k.done = true;
        k.note = { kind: 'tyres', red: worst.def >= RED_AT, head: 'ШИНЫ', title: 'Давление ниже нормы',
            sub: NAMES[worst.c] + ': ' + fmt(worst.p, o.psi) + ' из ' + fmt(worst.tgt, o.psi) + (o.psi ? ' psi' : ' бар'),
            // 0.34.0: the HUD's Auto layout says it in Latin, a dot for the decimal, as the HUD's numbers (hud_auto.js)
            hud: 'TYRE ' + worst.c + ' ' + hudFmt(worst.p, o.psi) + '/' + hudFmt(worst.tgt, o.psi) };
        this.log.info('tyre card: ' + worst.c + ' ' + worst.p.toFixed(2) + ' of ' + worst.tgt.toFixed(2) + ' bar (' + worst.def.toFixed(2) + ' under, at 20 C or as it is)');
    }

    /** The card while it shows, else null. */
    note(now) {
        const k = this.card;
        return k.at !== null && k.note && now >= k.at && now - k.at < CARD_MS ? k.note : null;
    }

    /** A target came (bar per corner, null none) with the tyres' temperatures: its first values and changes, 20 lines. */
    logTarget(tgt, t) {
        try {
            const key = CORNERS.map((c) => (isNum(tgt[c]) ? tgt[c].toFixed(2) : '-')).join(' ');
            if (key === this.logKey || this.logs >= LOG_MAX) return;
            this.logKey = key;
            this.logs++;
            this.log.info('tyre targets: ' + CORNERS.map((c) => c + ' ' + (isNum(tgt[c]) ? tgt[c].toFixed(2) : '-')).join(' ') + ' bar (tyres ' +
                CORNERS.map((c) => (isNum(t[c]) ? Math.round(t[c]) : '-')).join(' ') + ' C)');
        } catch (e) { /* no line */ }
    }
}

module.exports = { Watch, p20, shortfall, step, fmt, AMBER, AMBER_AT, RED_AT, HYST, CARD_FROM_MS, CARD_TO_MS, CARD_MS, LEARN_DT, LEARN_DTGT, NAMES };
