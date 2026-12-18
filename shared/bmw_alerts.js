'use strict';
/**
 * bmw_alerts.js - BMW's own warnings as the theme's notifications, drawn over the theme (Cluster Themes RU).
 *
 * The theme's panel layer lies over everything BMW draws on the cluster but the telltales and the gear box
 * (cluster-render.conf: "over the gauges and under the telltales", verified on a car), so BMW's Check Control
 * pop-ups and its collision warnings are hidden under the theme while their chime still sounds. The theme shows
 * them itself instead, in its own style, over its own layers (a layout's "alert_*" widgets: showWhen "alertUp",
 * "alertRed", "alertAmber"; tokens {{alertHead}}, {{alertTitle}}, {{alertSub}}).
 *
 * - Collision warnings: DisplayDataServer.functionalLibraryData (what BMW's HUD shows): the warn-brake coordinator's
 *   mode (pre-warning, warning) and symbol (a car ahead, a person left / right / ahead, an animal, cross traffic...).
 *   Shown while on and HOLD_MS after. Also the red steering wheel (take the wheel), the evasive steering aid and a
 *   critical assistant symbol. Red.
 * - Check Control: KombiIF.statusMenuCCMessage lists (numberCheckControlMessage1..3) the message the cluster pops up
 *   for, as long as it pops up (a G20, Nov 27 2026: james10424/idrive7-custom, MIT). Shown while listed. A number
 *   that stays listed after its pop-up has gone (275 on that G20) is shown LASTING_MS; any number still listed after
 *   STUCK_MS counts as such a lasting one from then on. 0 is none, 65534 an empty slot, 65535 not available. The
 *   text: the name the cluster gives the number (KombiInterface_2 ccList / newCCMessage cCShortName and cCColor,
 *   read for a few seconds when a number is new, as cauliflowermossgrape's Fault Scanner reads them, MIT; kept in
 *   the data folder), else "Message N". Amber, red when the cluster says red.
 * One at a time: a collision warning first, then an assistant's, then the newest Check Control message.
 *
 * new BmwAlerts({ log, enabled: () => bool, readNames: (onName) => stop(), store: { load(), save(obj) }, clean: (text) => text
 *   the fonts can draw })
 * alerts.cc(msg), alerts.assist(msg): the signals; alerts.now(): the notification showing, or null:
 * { kind, red, head, title, sub }; alerts.diag(): the settings page's line.
 * alerts.realNow(): the car's own notification only; alerts.enabled(): the setting.
 *
 * The BMW warnings demo (alerts_demo.js, the page's "Show BMW warnings") sets alerts.demo: now() gives its notification
 * only while the car has none of its own, and a real warning or a fresh Check Control message stops it at once. The
 * demo touches nothing here: no names read or kept, no timers, nothing logged as a BMW warning.
 * Our own notes (0.30.0, the tyre card: tyres.js) come after them: alerts.own, a function giving a note or null, is asked
 * only while neither the car nor the demo has one, and like the demo only while the setting is on (one box, one switch).
 * The speed camera (0.33.0, shared/cams_show.js) comes last: alerts.cam, a function giving its note or null (hud.js sets
 * it), asked only while there is nothing else, and also with the setting off (the cameras have their own switch). A
 * real BMW notification keeps it away even where the setting hides that one: BMW first, always. It is never real: it
 * stops no demo and never shows in realNow(). The cameras' own show (alerts_demo.js with opts.ownSwitch) plays with the
 * setting off too. camNow(): the camera's note unless a real one is there; camAhead(): that note is a camera ahead (the
 * tyres' card waits for one, hud.js _tyreTick), asked without starting anything.
 * BmwAlerts.ccNote(n, nm, more): a Check Control notification (the real path's and the demo's).
 */

const LASTING = [275];                         // numbers known to stay listed after their pop-up
const LASTING_MS = 12000;
const STUCK_MS = 30000;
const HOLD_MS = 3000;
const ASSIST_MAX_MS = 20000;                   // a warning on longer than this is stuck: hidden until it changes
const NAMES_MS = 8000;                         // how long the cluster's message names are listened to, a new number
const NAMES_GRACE_MS = 60000;                  // never in the first minute after the app starts (the car waking up)

const listedNumber = (n) => typeof n === 'number' && n > 0 && n < 65534;
const is = (v, name, num) => v === name || v === num;   // enum values come as names or wire numbers

// the warn-brake coordinator's symbols (LDM_WBK_OFF 0 ... NO_ENTRY_VEHICULAR_TRAFFIC_SIGN 18, INVALID 255)
const WBK_SYMBOLS = ['LDM_WBK_OFF', 'PERSON_MIDDLE_NEAR', 'PERSON_MIDDLE_FAR', 'PERSON_LEFT', 'PERSON_RIGHT', 'PERSON_MIDDLE_RIGHT',
    'PERSON_MIDDLE_LEFT', 'PERSON_LEFT_RIGHT', 'PERSON_LEFT_RIGHT_MIDDLE', 'ANIMAL_LEFT', 'ANIMAL_RIGHT', 'COLLISION_WARNING_VEHICLE',
    'OBJECT_WARNING', 'CROSSTRAFFIC_LEFT', 'CROSSTRAFFIC_RIGHT', 'GIVE_WAY_SIGN', 'STOP_SIGN', 'TRAFFIC_LIGHT', 'NO_ENTRY_VEHICULAR_TRAFFIC_SIGN'];
const WBK_TEXT = {
    PERSON_MIDDLE_NEAR: 'Пешеход впереди', PERSON_MIDDLE_FAR: 'Пешеход впереди', PERSON_LEFT: 'Пешеход слева', PERSON_RIGHT: 'Пешеход справа',
    PERSON_MIDDLE_RIGHT: 'Пешеход впереди справа', PERSON_MIDDLE_LEFT: 'Пешеход впереди слева', PERSON_LEFT_RIGHT: 'Пешеходы слева и справа',
    PERSON_LEFT_RIGHT_MIDDLE: 'Пешеходы впереди', ANIMAL_LEFT: 'Животное слева', ANIMAL_RIGHT: 'Животное справа',
    COLLISION_WARNING_VEHICLE: 'Машина впереди', OBJECT_WARNING: 'Препятствие впереди', CROSSTRAFFIC_LEFT: 'Поперечное движение слева',
    CROSSTRAFFIC_RIGHT: 'Поперечное движение справа', GIVE_WAY_SIGN: 'Уступите дорогу', STOP_SIGN: 'Знак «Стоп»', TRAFFIC_LIGHT: 'Светофор',
    NO_ENTRY_VEHICULAR_TRAFFIC_SIGN: 'Въезд запрещён',
};
const symbolName = (s) => (typeof s === 'number' ? WBK_SYMBOLS[s] : String(s || ''));

/** The red warning in functionalLibraryData now, { kind, head, title, sub }, or null for none. */
function assistWarning(v) {
    if (!v || typeof v !== 'object') return null;
    const wbk = v.warnBrakeCoordinator || {};
    const sym = symbolName(wbk.symbolWBK);
    const what = WBK_TEXT[sym] || 'Опасность впереди';
    if (is(wbk.modeWBK, 'LDM_WBK_MODE_WARNING', 2)) return { kind: 'collision', head: 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ', title: what, sub: 'Тормозите' };
    if (is(wbk.modeWBK, 'LDM_WBK_MODE_PREWARNING', 1)) return { kind: 'collision', head: 'ВНИМАНИЕ', title: what, sub: '' };
    // a symbol without a warning mode (a sign the camera read, say) is no collision warning
    const sta = v.trafficJamAssist || {};
    if (is(sta.steeringWheel, 'LDM_STW_RED', 8)) return { kind: 'assist', head: 'АССИСТЕНТ ВОЖДЕНИЯ', title: 'Возьмите руль', sub: '' };
    if (is(sta.staESA, 'LDM_ESA_WARNING_ON', 1)) return { kind: 'assist', head: 'АССИСТЕНТ ВОЖДЕНИЯ', title: 'Помощь при уклонении', sub: '' };
    if (is(v.ldmSymColor, 'LDM_CRITICAL', 4)) return { kind: 'assist', head: 'АССИСТЕНТ ВОЖДЕНИЯ', title: 'Возьмите управление', sub: '' };
    return null;
}

/** Each { id, name, color } a ccList / newCCMessage value holds (the shape varies: walk it). */
function namesIn(v, out) {
    out = out || [];
    if (!v || typeof v !== 'object') return out;
    if (Array.isArray(v)) { v.forEach((x) => namesIn(x, out)); return out; }
    const id = v.cCIdentifer !== undefined ? v.cCIdentifer : v.cCIdentifier;
    const nm = v.cCShortName || v.cCName;
    if (typeof id === 'number' && nm) out.push({ id, name: String(nm).replace(/\s+/g, ' ').trim(), color: v.cCColor });
    Object.keys(v).forEach((k) => { if (v[k] && typeof v[k] === 'object') namesIn(v[k], out); });
    return out;
}
const redColor = (c) => c === 'RED' || c === 1 || c === 'ROT';

/**
 * A Check Control notification: n the message's number (null: none known, the demo's), nm its name { name, red } or
 * null, more how many other messages are listed. Without a name: "Message N" and where to read it; a name without a
 * number (the demo) says where to read it too, so no number of BMW's is made up.
 */
function ccNote(n, nm, more) {
    const num = listedNumber(n);
    const tail = more > 0 ? ' · ещё ' + more : '';
    return { kind: 'cc', red: !!(nm && nm.red), head: 'CHECK CONTROL', title: nm ? nm.name : 'Сообщение BMW' + (num ? ' №' + n : ''),
        sub: (nm && num ? '№' + n : 'Подробности в iDrive: Мой автомобиль') + tail };
}

class BmwAlerts {
    constructor(opts) {
        this.o = opts;
        this.log = opts.log;
        this.listed = [];          // the Check Control numbers listed now
        this.ccShow = [];          // the numbers shown, newest first
        this.lasting = LASTING.slice();
        this.stuck = {};           // number -> timer: still listed after STUCK_MS
        this.lastingTimers = {};   // number -> timer: a lasting number's LASTING_MS
        this.names = {};           // number -> { name, red }: the cluster's own text for it
        this.asked = {};           // numbers whose names were listened for since the app started
        this.t0 = Date.now();
        try {
            const kept = (opts.store && opts.store.load()) || {};
            Object.assign(this.names, kept.names && typeof kept.names === 'object' ? kept.names : kept);
            (Array.isArray(kept.lasting) ? kept.lasting : []).forEach((n) => { if (listedNumber(n) && this.lasting.indexOf(n) < 0) this.lasting.push(n); });
            Object.keys(this.names).forEach((k) => { const v = this.names[k]; if (!v || typeof v.name !== 'string') delete this.names[k]; });
        } catch (e) { /* none kept, or unreadable */ }
        this.namesStop = null; this.namesTimer = null; this.graceTimer = null;
        this.assistAt = 0;         // when the warning on now began
        this.assistOn = null;      // the red warning on now
        this.assistShow = null;    // the one shown (held HOLD_MS after it went)
        this.holdTimer = null;
        this.assistLast = '';      // the last warning seen, with its time, for the page
        this.assistSeen = false;   // functionalLibraryData came at all
        this.ccSeen = false;       // statusMenuCCMessage came at all
        this.raw = 0;              // raw values logged so far
        this.demo = null;          // the BMW warnings demo (alerts_demo.js) while one is made: it sets this itself
        this.own = null;           // our own note (0.30.0: hud.js sets the tyre card's, tyres.js): () => note or null
        this.cam = null;           // the speed camera's note, last (0.33.0: hud.js sets it, cams_show.js): (peek) => note or null
    }

    _on() { return this.o.enabled() !== false; }
    /** "BMW warnings inside the theme" is on. */
    enabled() { return this._on(); }

    /**
     * The notification showing now, or null: the car's own first (with the setting off: nothing over it), the demo's
     * (alerts.demo) only while it has none (the cameras' own show also with the setting off), then ours (the run card,
     * the tyres'), the camera last (with the setting off too).
     */
    now() {
        const on = this._on();
        const r = this._real();
        if (r) return on ? r : null;
        const d = this.demo && this.demo.playing() ? this.demo : null;
        if (d && (on || d.ownSwitch)) return d.note();
        if (on) {
            try { const o = typeof this.own === 'function' ? this.own() || null : null; if (o) return o; } catch (e) { /* none */ }
        }
        return this._cam(false);
    }

    /** The camera's note (alerts.cam), null on none or an error; peek: asked only (nothing started by it). */
    _cam(peek) { try { return typeof this.cam === 'function' ? this.cam(!!peek) || null : null; } catch (e) { return null; } }
    /** The camera's note unless a real BMW one is there (the setting either way). */
    camNow() { return this._real() ? null : this._cam(false); }
    /** A camera ahead is in the box now (not a section, a zone or a mobile spot inside): the tyres' card waits for it. */
    camAhead() { if (this._real()) return false; const n = this._cam(true); return !!(n && n.ahead); }

    /** The car's own notification now (never the demo's), or null. */
    realNow() { return this._on() ? this._real() : null; }

    _real() {
        if (this.assistShow) return Object.assign({ red: true }, this.assistShow);
        // a red message first (brakes, oil...), else the newest
        const n = this.ccShow.find((m) => this.names[m] && this.names[m].red) || this.ccShow[0];
        if (n === undefined) return null;
        return ccNote(n, this.names[n], this.ccShow.length - 1);
    }

    /** A real warning came: the demo gives way at once (not at its next tick). */
    _realCame(why) {
        if (!this.demo || !this.demo.playing()) return;
        try { this.demo.stop(why, 'real'); } catch (e) { this.log.warn('alerts demo stop: ' + e); }
    }

    /* ---------------- Check Control ---------------- */

    cc(msg) {
        this.ccSeen = true;
        const ids = [1, 2, 3].map((i) => msg && msg['numberCheckControlMessage' + i]).filter(listedNumber);
        if (this.raw < 20 && String(ids) !== String(this.listed)) { this.raw++; this.log.info('check control listed: ' + (ids.join(', ') || 'none') + ' ' + JSON.stringify(msg).slice(0, 160)); }
        const before = this.listed;
        this.listed = ids;
        // a number that left the list: gone from the notification, its timers too
        Object.keys(this.stuck).forEach((k) => { if (ids.indexOf(+k) < 0) { clearTimeout(this.stuck[k]); delete this.stuck[k]; } });
        Object.keys(this.lastingTimers).forEach((k) => { if (ids.indexOf(+k) < 0) { clearTimeout(this.lastingTimers[k]); delete this.lastingTimers[k]; } });
        const was = this.ccShow.join();
        this.ccShow = this.ccShow.filter((n) => ids.indexOf(n) >= 0);
        const fresh = ids.filter((n) => before.indexOf(n) < 0);
        fresh.forEach((n) => {
            this.ccShow.unshift(n);
            if (this.lasting.indexOf(n) >= 0) this._hideAfter(n, LASTING_MS);
            else this.stuck[n] = setTimeout(() => {
                delete this.stuck[n];
                if (this.listed.indexOf(n) < 0) return;
                this.lasting.push(n);
                this.log.info('check control ' + n + ' still listed after ' + STUCK_MS / 1000 + ' s: lasting from now on');
                this._save();
                this._drop(n);
            }, STUCK_MS);
        });
        if (fresh.some((n) => !this.names[n] && !this.asked[n])) this._readNames();
        if (this.ccShow.join() !== was) this.log.info('check control shown: ' + (this.ccShow.join(', ') || 'none'));
        if (fresh.length && this._on()) this._realCame('a real BMW message');
    }

    _hideAfter(n, ms) {
        clearTimeout(this.lastingTimers[n]);
        this.lastingTimers[n] = setTimeout(() => { delete this.lastingTimers[n]; this._drop(n); }, ms);
    }

    _drop(n) {
        const i = this.ccShow.indexOf(n);
        if (i < 0) return;
        this.ccShow.splice(i, 1);
        this.log.info('check control ' + n + ' no longer shown (stays listed)');
    }

    /** The cluster's names for its messages, listened to for NAMES_MS (watching the cluster's interface for long
     *  disturbed other apps and the cluster at wake-up, Fault Scanner's notes: never kept on). */
    _readNames() {
        if (this.namesStop || !this.o.readNames || !this._on()) return;
        const wait = NAMES_GRACE_MS - (Date.now() - this.t0);
        if (wait > 0) {          // the car is waking up: later, if a number without a name is still listed then
            if (!this.graceTimer) this.graceTimer = setTimeout(() => { this.graceTimer = null; if (this.listed.some((n) => !this.names[n] && !this.asked[n])) this._readNames(); }, wait);
            return;
        }
        this.listed.forEach((n) => { this.asked[n] = true; });
        try {
            this.namesStop = this.o.readNames((v) => this._names(v)) || (() => {});
        } catch (e) { this.log.warn('check control names: ' + e); this.namesStop = null; return; }
        this.namesTimer = setTimeout(() => this._namesDone(), NAMES_MS);
    }

    _names(v) {
        let got = 0;
        namesIn(v).forEach((e) => {
            const old = this.names[e.id];
            const nm = { name: (this.o.clean ? this.o.clean(e.name) : e.name).trim().slice(0, 60), red: redColor(e.color) };
            if (!nm.name) return;
            if (old && old.name === nm.name && old.red === nm.red) return;
            this.names[e.id] = nm; got++;
        });
        if (got) {
            this.log.info('check control names: ' + got + ' new (' + Object.keys(this.names).length + ' known)');
            this._save();
        }
    }

    _save() { try { if (this.o.store) this.o.store.save({ names: this.names, lasting: this.lasting }); } catch (e) { /* read-only */ } }

    _namesDone() {
        clearTimeout(this.namesTimer); this.namesTimer = null;
        const stop = this.namesStop; this.namesStop = null;
        try { if (stop) stop(); } catch (e) { /* gone */ }
    }

    /* ---------------- collision and assistant warnings ---------------- */

    assist(v) {
        this.assistSeen = true;
        const w = assistWarning(v);
        const key = (x) => (x ? x.kind + '|' + x.head + '|' + x.title : '');
        if (key(w) === key(this.assistOn)) {
            // the same warning for ASSIST_MAX_MS: a stuck value, not a moment of danger; hidden until it changes
            if (w && this.assistShow && Date.now() - this.assistAt > ASSIST_MAX_MS) { this.assistShow = null; this.log.warn('BMW warning on for ' + ASSIST_MAX_MS / 1000 + ' s: hidden until it changes'); }
            return;
        }
        this.assistOn = w;
        this.assistAt = Date.now();
        if (w) {
            const sym = symbolName((v.warnBrakeCoordinator || {}).symbolWBK);   // Latin: the page's font may lack Cyrillic
            this.assistLast = w.kind + (w.kind === 'collision' && sym ? ' ' + sym : '') + ' at ' + new Date().toTimeString().slice(0, 8);
            this.log.warn('BMW warning: ' + w.head + ': ' + w.title + ' ' + JSON.stringify(v && { wbk: v.warnBrakeCoordinator,
                sta: v.trafficJamAssist && { w: v.trafficJamAssist.steeringWheel, esa: v.trafficJamAssist.staESA }, col: v.ldmSymColor }).slice(0, 200));
            clearTimeout(this.holdTimer); this.holdTimer = null;
            this.assistShow = w;
            if (this._on()) this._realCame('a real BMW warning');
        } else {
            this.log.info('BMW warning over');
            clearTimeout(this.holdTimer);
            this.holdTimer = setTimeout(() => { this.holdTimer = null; if (!this.assistOn) this.assistShow = null; }, HOLD_MS);
        }
    }

    /* ---------------- the settings page ---------------- */

    diag() {
        const n = this.realNow();
        const st = this.demo && this.demo.playing() ? this.demo.step() : null;
        return 'BMW warnings: ' + (!this._on() ? 'off' : n ? 'showing ' + n.kind + (n.kind === 'cc' ? ' ' + this.ccShow[0] : '') : 'quiet') +
            ' · CC ' + (this.ccSeen ? (this.listed.join(', ') || 'none') + ', ' + Object.keys(this.names).length + ' names' : 'no signal') +
            ' · assist ' + (this.assistSeen ? (this.assistLast ? 'last ' + this.assistLast : 'quiet') : 'no signal') +
            (st ? ' · demo ' + (st.i + 1) + '/' + st.n + ' ' + st.id : '');
    }

    stop() {
        clearTimeout(this.holdTimer); clearTimeout(this.graceTimer); this._namesDone();
        Object.keys(this.stuck).forEach((k) => clearTimeout(this.stuck[k]));
        Object.keys(this.lastingTimers).forEach((k) => clearTimeout(this.lastingTimers[k]));
    }
}

BmwAlerts.assistWarning = assistWarning;
BmwAlerts.namesIn = namesIn;
BmwAlerts.ccNote = ccNote;
BmwAlerts.WBK_TEXT = WBK_TEXT;
module.exports = BmwAlerts;
