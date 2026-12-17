'use strict';
/**
 * car_clock.js - the local time, as the car shows it (Cat Clusters 0.30.0; one per process, made by main.js).
 *
 * The head unit's own clock runs on UTC and it has no time zone of its own (its `date` says UTC; issues #6, #8: the
 * clock 5 to 7 hours ahead in the US), so the clock on the themes, the night colours, the holidays, the recorder's
 * tz_min and the page's times all follow the time the instrument cluster shows: KombiIF instance 1, statusShowTimeDate
 * (displayHour, displayMinute, displaySecond, displayDateDay, displayDateWeekDay, displayDateMonth, displayDateYear,
 * statusDisplayClockTimeDate), in the time zone and summer time set in iDrive. Seen on the F40 (the Dec 13-14 2026 log
 * of the phone-map app: four values, each UTC+1, the cluster 4-5 s behind; the arrival time CarPlay gave agreed).
 * The offset: the shown date and time read as UTC, less Date.now(), to the nearest 15 minutes; taken only when the
 * status is odd (the cluster shows the time; even: --:--, 15: not filled in), every field is in range, the result is
 * -720..+840 and the head unit's clock is past CLOCK_FLOOR_MS (2026-01-01: the first seconds after a cold start it
 * stands at the firmware's build time). Worked out again at each value; the watch lives as long as the process, through
 * the sleeps (S3; the getter is read again whenever KombiIF comes back). A 9-byte value (the wire's order: hour, minute,
 * second, day, weekday, month, year high and low byte, status) is read the same way.
 *
 * Which offset, source():
 *   'manual'  the time zone the owner set by hand before 0.30.0 (the "timeZone" setting is gone from the schema, its
 *             value stays in settings.json and is read raw: a number, not -9999 "Not set" nor 10014, the old default,
 *             that tz.offset() knows), until the car agrees: then legacyDone goes into clock.json and the car leads for
 *             good. While the two differ the hand-set one stays, the page offers «Часы машины 13:57 · взять их»
 *             (adopt()), and the log says each pair once;
 *   'car'     the car's last good value;
 *   'saved'   none yet this run: the last good one, kept in <data>/clock.json ({ offset, at, legacyDone, zone }, written
 *             through a temporary file and a rename; a broken file counts as none); only while the zone kept with it
 *             (if one is) has that offset now: after summer time came or went it counts as none (--:--) until the car
 *             speaks, never an hour off;
 *   null      nothing known: the clock shows --:--, the recorder writes tz_min null, the page «Часы: ждём машину».
 * A wrong hour is never shown silently. Every change of offset or source is one log line ("clock: UTC+1 from the car
 * (was ...)").
 * The car's zone (zoneOf, kept in clock.json with each value of the car): the kept one while its offset now is the
 * car's; else the zones of tz.ZONES whose offset now is the car's, less those the car's own history rules out (it has
 * shown this offset since clock.json's "at": a zone whose offset then was another is not the car's, so Kaliningrad's
 * +120 all year is not Central Europe's summer); of two left the one with summer time (Central Europe for +120 in
 * summer, Eastern Europe for +120 in winter and +180 in summer, US Central for -360 in winter); else none (and a zone
 * kept from before is dropped).
 * place(): where the sun is worked out (the night colours, the Auto theme, the map at night): the middle of the zone set
 * by hand while its offset is the one in use (it leads, or the car agrees: the owner's choice; not after «взять их»),
 * else the car's zone above, else tz.place(offset); null while no offset is known (the callers then take it as day,
 * not a guess at the middle of the US). So the summer's +120 stays Central Europe, not 30 degrees east (night an hour
 * early).
 *
 *   const clock = new CarClock({ hub, settings, dataDir, log })   // hub.watch made here, in the engines' pass
 *   clock.offset(t) -> minutes east of UTC | null (t: the UTC ms a hand-set zone's summer time is looked up for)
 *   clock.source() -> 'manual' | 'car' | 'saved' | null      clock.carNow() -> { h, m } of the car's time | null
 *   clock.mismatch() -> { car, manual } while they differ     clock.adopt(): the car's from now on
 *   clock.place() -> { lat, lon } | null     clock.diag() -> one English line (Developer details)      clock.onChange(fn)
 * Tests only: now(), fs. Never throws: a clock that fails is no clock (offset() null). Plain Node 8, core modules only.
 */
const fs = require('fs');
const path = require('path');
let tz = null;
try { tz = require('./tz'); } catch (e) { tz = null; }
let F = null;
try { F = require('./rec_format'); } catch (e) { F = null; }

const KOMBI = 'de.bmw.infotainment.KombiIF';
const FIELD = 'statusShowTimeDate';
const isNum = (v) => typeof v === 'number' && isFinite(v);
const intIn = (v, lo, hi) => typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;
const CLOCK_FLOOR_MS = F && isNum(F.CLOCK_FLOOR_MS) ? F.CLOCK_FLOOR_MS : 1767225600000;   // 2026-01-01T00:00:00Z
const UNFILLED = 15;              // statusDisplayClockTimeDate: not filled in
const QUARTER_MS = 900000;
const AUTO = -9999;               // the old setting's "Not set"
const OLD_DEFAULT = 10014;        // the old setting's default (Moscow): never told from one left alone
const FILE = 'clock.json';

/** Minutes east of UTC that a statusShowTimeDate value says at UTC ms now, or null (see the top). */
function offsetOf(v, now) {
    let o = v;
    if (o && (Array.isArray(o) || ArrayBuffer.isView(o)) && o.length === 9) {
        o = { displayHour: o[0], displayMinute: o[1], displaySecond: o[2], displayDateDay: o[3], displayDateMonth: o[5],
            displayDateYear: o[6] * 256 + o[7], statusDisplayClockTimeDate: o[8] };
    }
    if (!o || typeof o !== 'object') return null;
    const st = o.statusDisplayClockTimeDate;
    if (!intIn(st, 0, 255) || st === UNFILLED || st % 2 !== 1) return null;
    if (!isNum(now) || now < CLOCK_FLOOR_MS) return null;
    const h = o.displayHour, mi = o.displayMinute, d = o.displayDateDay, mo = o.displayDateMonth, y = o.displayDateYear;
    const s = o.displaySecond === undefined || o.displaySecond === null ? 0 : o.displaySecond;
    if (!intIn(h, 0, 23) || !intIn(mi, 0, 59) || !intIn(s, 0, 60) || !intIn(d, 1, 31) || !intIn(mo, 1, 12) || !intIn(y, 2000, 2099)) return null;
    const ms = Date.UTC(y, mo - 1, d, h, mi, Math.min(s, 59));
    const back = new Date(ms);
    if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null;      // 31.02
    const m = Math.round((ms - now) / QUARTER_MS) * 15;
    return m >= -720 && m <= 840 ? m + 0 : null;
}

/** "UTC+1", "UTC-3:30", "UTC" for minutes. */
function utcText(m) {
    if (!isNum(m)) return '?';
    if (m === 0) return 'UTC';
    const a = Math.abs(m), h = Math.floor(a / 60), mm = a % 60;
    return 'UTC' + (m < 0 ? '-' : '+') + h + (mm ? ':' + (mm < 10 ? '0' : '') + mm : '');
}

function describe(p) {
    if (!p || p.source === null || !isNum(p.offset)) return 'unknown, the clock shows --:--';
    return utcText(p.offset) + (p.source === 'car' ? ' from the car' : p.source === 'saved' ? ' as last seen from the car' : ' by the zone set by hand');
}

class CarClock {
    constructor(o) {
        this.broken = false;
        this.listeners = [];
        this.log = null;
        this.car = null;                  // { offset, at }: the car's last good value this run
        this.saved = null;                // clock.json, checked
        this.seen = null;                 // the last value as it came (diag)
        this.refused = {};                // why values were refused: kind -> count (the first of each logged)
        this.pairs = {};                  // "hand|car" pairs said in the log
        this.last = { offset: undefined, source: undefined };
        this.lastMm = '';
        try { this._init(o && typeof o === 'object' ? o : {}); } catch (e) {
            this.broken = true;
            this._say('warn', 'clock: did not start: ' + (e && e.message || e));
        }
    }

    _init(o) {
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.settings = o.settings && typeof o.settings.get === 'function' ? o.settings : null;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.fs = o.fs || fs;
        this.file = typeof o.dataDir === 'string' && o.dataDir ? path.join(o.dataDir, FILE) : null;
        this.saved = this._read();
        this._settle();
        if (o.hub && typeof o.hub.watch === 'function') {
            const h = {};
            h[FIELD] = (v) => this._value(v);
            const w = o.hub.watch(KOMBI, '1', h, this.log);
            if (w && typeof w.then === 'function') w.then(null, (e) => this._say('warn', 'clock: the cluster\'s time not watched: ' + (e && e.message || e)));
        }
    }

    /* ---------------- what the others ask ---------------- */

    /** Minutes east of UTC now (a hand-set zone's summer time at t when given), or null: the clock shows --:--. */
    offset(t) {
        if (this.broken) return null;
        try { return this._pick(t).offset; } catch (e) { return null; }
    }

    /** 'manual' | 'car' | 'saved' | null (see the top). */
    source() {
        if (this.broken) return null;
        try { return this._pick().source; } catch (e) { return null; }
    }

    /** The car's time now, { h, m }, by its last value this run; null without one. */
    carNow() {
        try {
            if (this.broken || !this.car) return null;
            const d = new Date(this.now() + this.car.offset * 60000);
            return { h: d.getUTCHours(), m: d.getUTCMinutes() };
        } catch (e) { return null; }
    }

    /** { car, manual } (minutes) while the zone set by hand leads and the car says otherwise; else null. */
    mismatch() {
        try {
            if (this.broken || !this.car || this._done()) return null;
            const man = this._manual();
            if (man === null) return null;
            const mo = tz.offset(man, this.now());
            return isNum(mo) && mo !== this.car.offset ? { car: this.car.offset, manual: mo } : null;
        } catch (e) { return null; }
    }

    /** The page's «взять их»: the car's time from now on (legacyDone kept). */
    adopt() {
        try {
            if (this.broken) return;
            if (!this._done()) {
                this._save({ legacyDone: true });
                this._say('info', 'clock: the car\'s time taken on the page');
            }
            this._settle();
        } catch (e) { this._say('warn', 'clock: adopt: ' + (e && e.message || e)); }
    }

    /** Where the sun is worked out: { lat, lon }, or null while no offset is known (see the top). */
    place() {
        try {
            if (this.broken || !tz) return null;
            const now = this.now();
            const off = this.offset(now);
            if (!isNum(off)) return null;
            const man = this._manual();
            if (man !== null && tz.offset(man, now) === off) { const p = tz.place(man); if (p) return p; }
            const z = this._zoneOf(off, now);
            return (z !== null ? tz.place(z) : null) || tz.place(off) || null;
        } catch (e) { return null; }
    }

    /** One line for Developer details (English; offsets and zone codes only). */
    diag() {
        try {
            if (this.broken) return 'Clock: did not start (see the log)';
            const p = this._pick(), man = this._manual(), v = this.seen;
            const shown = v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v)
                ? ' · cluster ' + [v.displayHour, v.displayMinute].map((x) => (intIn(x, 0, 99) ? (x < 10 ? '0' : '') + x : '?')).join(':') + ' status ' + v.statusDisplayClockTimeDate
                : v ? ' · cluster value of ' + (v.length || '?') + ' bytes' : ' · nothing from the cluster yet';
            const refused = Object.keys(this.refused).map((k) => k + ' x' + this.refused[k]).join(', ');
            return 'Clock: ' + describe(p) + shown + (refused ? ' (refused: ' + refused + ')' : '') +
                (man !== null ? ' · set by hand ' + man + (this._done() ? ', the car took over' : '') : '') +
                (this.saved ? ' · kept ' + utcText(this.saved.offset) + (this.saved.zone ? ', zone ' + this.saved.zone : '') : ' · nothing kept');
        } catch (e) { return 'Clock: ' + (e && e.message || e); }
    }

    /** fn() when the offset, its source or the mismatch changes. Returns an unsubscribe. */
    onChange(fn) {
        if (typeof fn !== 'function') return () => {};
        this.listeners.push(fn);
        return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); };
    }

    /* ---------------- inside ---------------- */

    /** A statusShowTimeDate from the car. */
    _value(v) {
        try {
            if (this.broken) return;
            const now = this.now();
            this.seen = v;
            const m = offsetOf(v, now);
            if (m === null) { this._refused(v, now); return; }
            this.car = { offset: m, at: now };
            if (!this.saved || this.saved.offset !== m) this._save({ offset: m, at: now });
            this._zoneOf(m, now);             // the car's zone kept with it (a cold start after summer time came: --:--)
            this._settle();
        } catch (e) { this._say('warn', 'clock: a value: ' + (e && e.message || e)); }
    }

    /** Why a value was not taken, the first of each kind to the log (shapes and numbers, no more). */
    _refused(v, now) {
        const o = v && typeof v === 'object' ? v : {};
        const st = Array.isArray(o) || ArrayBuffer.isView(o) ? o[8] : o.statusDisplayClockTimeDate;
        const kind = !isNum(now) || now < CLOCK_FLOOR_MS ? 'the head unit\'s clock not set yet' : st === UNFILLED ? 'not filled in' : intIn(st, 0, 255) && st % 2 === 0 ? 'the cluster shows --:--' : 'out of range';
        this.refused[kind] = (this.refused[kind] || 0) + 1;
        if (this.refused[kind] === 1) this._say('info', 'clock: a cluster time not taken (' + kind + '): ' + JSON.stringify(v).slice(0, 200));
    }

    /** The zone set by hand before 0.30.0 (see the top), or null. */
    _manual() {
        let v;
        try { v = this.settings ? this.settings.get('timeZone') : undefined; } catch (e) { v = undefined; }
        if (!tz || !isNum(v) || v === AUTO || v === OLD_DEFAULT) return null;
        return isNum(tz.offset(v)) ? v : null;
    }

    _done() { return !!(this.saved && this.saved.legacyDone === true); }

    /** { offset, source } now (t: the UTC ms for a hand-set zone's summer time). */
    _pick(t) {
        const now = isNum(t) ? t : this.now();
        const man = this._manual();
        if (man !== null && !this._done()) {
            const mo = tz.offset(man, now);
            if (isNum(mo)) return { offset: mo, source: 'manual' };
        }
        if (this.car) return { offset: this.car.offset, source: 'car' };
        if (this.saved && isNum(this.saved.offset)) {
            // its zone has another offset now (summer time came or went since): none, not the hour before
            const zo = this.saved.zone && tz ? tz.offset(this.saved.zone, now) : null;
            if (isNum(zo) && zo !== this.saved.offset) return { offset: null, source: null };
            return { offset: this.saved.offset, source: 'saved' };
        }
        return { offset: null, source: null };
    }

    /** The zone of tz.ZONES the car's offset off names at now, kept in clock.json; null when none or two (see the top). */
    _zoneOf(off, now) {
        if (!tz || !isNum(off) || !isNum(now)) return null;
        const s = this.saved, kept = s ? s.zone : null;
        if (kept && tz.offset(kept, now) === off) return kept;
        let zones = Object.keys(tz.ZONES).map(Number).filter((z) => tz.offset(z, now) === off);
        if (s && s.offset === off && isNum(s.at) && s.at < now) zones = zones.filter((z) => tz.offset(z, s.at) === off);
        if (zones.length > 1) { const dst = zones.filter((z) => !!tz.ZONES[z][2]); if (dst.length === 1) zones = dst; }
        const z = zones.length === 1 ? zones[0] : null;
        if (kept !== z) this._save({ zone: z });       // none: a zone kept from before goes (it would void the kept offset)
        return z;
    }

    /** After a value or a press: the hand-set zone met by the car, the log, the listeners. */
    _settle() {
        const now = this.now();
        const man = this._manual();
        if (man !== null && this.car && !this._done()) {
            const mo = tz.offset(man, now);
            if (mo === this.car.offset) {
                this._save({ legacyDone: true });
                this._say('info', 'clock: the car\'s time agrees with the zone set by hand (' + utcText(mo) + '): the car\'s from now on');
            } else {
                const key = mo + '|' + this.car.offset;
                if (!this.pairs[key] && Object.keys(this.pairs).length < 20) {
                    this.pairs[key] = true;
                    this._say('info', 'clock: the car shows ' + utcText(this.car.offset) + ', the zone set by hand ' + utcText(mo) + ': the hand-set one stays until the page takes the car\'s');
                }
            }
        }
        let changed = false;
        const p = this._pick(now);
        if (p.offset !== this.last.offset || p.source !== this.last.source) {
            const was = this.last.source === undefined ? '' : ' (was ' + describe(this.last) + ')';
            this.last = p;
            this._say('info', 'clock: ' + describe(p) + was);
            changed = true;
        }
        const mm = this.mismatch(), mk = mm ? mm.manual + '|' + mm.car : '';
        if (mk !== this.lastMm) { this.lastMm = mk; changed = true; }
        if (changed) this.listeners.slice().forEach((fn) => { try { fn(); } catch (e) { this._say('warn', 'clock: a listener: ' + (e && e.message || e)); } });
    }

    /** clock.json, checked; null when it is not there or broken (logged once). */
    _read() {
        if (!this.file) return null;
        let text;
        try { text = this.fs.readFileSync(this.file, 'utf8'); } catch (e) { return null; }
        try {
            const o = JSON.parse(text);
            if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('not an object');
            const off = intIn(o.offset, -720, 840) && o.offset % 15 === 0 ? o.offset : null;
            const zone = tz && intIn(o.zone, 10000, 10999) && tz.ZONES[o.zone] ? o.zone : null;
            return { offset: off, at: isNum(o.at) ? o.at : null, legacyDone: o.legacyDone === true, zone };
        } catch (e) {
            this._say('warn', 'clock: ' + FILE + ' unreadable, taken as none (' + (e && e.message || e) + ')');
            return null;
        }
    }

    /** clock.json with patch laid over it: a temporary file, then a rename. */
    _save(patch) {
        const o = Object.assign({ offset: null, at: null, legacyDone: false, zone: null }, this.saved || {}, patch);
        this.saved = o;
        if (!this.file) return;
        const tmp = this.file + '.tmp';
        try {
            this.fs.writeFileSync(tmp, JSON.stringify(o) + '\n');
            this.fs.renameSync(tmp, this.file);
        } catch (e) {
            this._say('warn', 'clock: ' + FILE + ' not written: ' + (e && e.message || e));
            try { this.fs.unlinkSync(tmp); } catch (x) { /* not there */ }
        }
    }

    _say(level, text) {
        try { if (this.log) (this.log[level] || this.log.info).call(this.log, text); } catch (e) { /* a log never stops the clock */ }
    }
}

CarClock.offsetOf = offsetOf;
CarClock.utcText = utcText;
CarClock.CLOCK_FLOOR_MS = CLOCK_FLOOR_MS;
CarClock.KOMBI = KOMBI;
CarClock.FIELD = FIELD;
CarClock.FILE = FILE;
module.exports = CarClock;
