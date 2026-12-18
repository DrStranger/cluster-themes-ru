'use strict';
/**
 * g_ball.js - Track's G-ball (Cat Clusters 0.34.0): the corner detector and the words of the G-ball box on the cluster.
 *
 *   const c = new GBall.Corners();
 *   c.feed(lat, kmh, t)   one reading: lat in g (the car's sign, + left), kmh the car's speed, t a monotonic ms (hud.js:
 *                         its DriveSpan's mono). Returns the corner that just ended and counted ({ peak, ms, side, n }) or null
 *   c.last                the last corner that counted this drive, or null;  c.n  how many this drive
 *   c.reset()             a new drive, the page's Reset;  c.save() / c.load(s)  the drive's own put aside while the drive demo plays
 *   GBall.word(key, best, corners)   a line of the box: 'lat' «Пик вбок 0,92 g», 'acc' «Пик разгона 0,62 g», 'brk'
 *                         «Пик торможения 0,86 g» (this drive's peaks, hud.js gBest: left / right / accel / brake, as the
 *                         page's «Рекорды этой поездки»), 'corner' «0,78 g»; «—» for no value yet; '' for an unknown key
 *
 * A corner: |lat| over CORNER_G for more than CORNER_MS while the car moves at MIN_KMH or more. A dip to CORNER_G or under
 * that lasts less than GAP_MS is part of it (a kerb, a bump); its end is where the dip began. Its peak is the most |lat|
 * in it, its side the sign's ('left' for +). A change of sign ends it and starts the next one (an S-bend is two). Under
 * MIN_KMH (or no speed) ends it at once. No reading for more than STALE_MS, a lat that is no number, or the clock going
 * back: the corner under way is dropped, never counted. Plain Node 8 (the car's 8.16.2); never throws.
 */
const CORNER_G = 0.3;
const CORNER_MS = 1500;
const GAP_MS = 250;
const MIN_KMH = 10;
const STALE_MS = 1000;
const SHOW_MIN = 0.05;          // a peak under this is no peak yet («—»)

const isNum = (v) => typeof v === 'number' && isFinite(v);

class Corners {
    constructor() { this.reset(); }

    reset() {
        this.cur = null;          // { t0, peak, sign, below (ms the dip began, or null) }
        this.at = null;           // ms of the last reading
        this.last = null;
        this.n = 0;
    }

    feed(lat, kmh, t) {
        try {
            if (!isNum(t)) return null;
            if (this.at !== null && t < this.at) { this.cur = null; this.at = t; return null; }
            const gap = this.at === null ? 0 : t - this.at;
            this.at = t;
            if (this.cur && gap > STALE_MS) this.cur = null;
            if (!isNum(lat)) { this.cur = null; return null; }
            if (!isNum(kmh) || kmh < MIN_KMH) return this._end(this.cur && this.cur.below !== null ? this.cur.below : t);
            const a = Math.abs(lat), sign = lat > 0 ? 1 : -1;
            const c = this.cur;
            if (a > CORNER_G) {
                if (c && c.sign !== sign) {
                    const done = this._end(c.below !== null ? c.below : t);
                    this.cur = { t0: t, peak: a, sign, below: null };
                    return done;
                }
                if (c) { if (a > c.peak) c.peak = a; c.below = null; return null; }
                this.cur = { t0: t, peak: a, sign, below: null };
                return null;
            }
            if (!c) return null;
            if (c.below === null) { c.below = t; return null; }
            return t - c.below >= GAP_MS ? this._end(c.below) : null;
        } catch (e) { this.cur = null; return null; }
    }

    /** The corner under way ends at tEnd: counted when it lasted more than CORNER_MS. */
    _end(tEnd) {
        const c = this.cur;
        this.cur = null;
        if (!c) return null;
        const ms = tEnd - c.t0;
        if (!(ms > CORNER_MS)) return null;
        this.n++;
        this.last = { peak: c.peak, ms, side: c.sign > 0 ? 'left' : 'right', n: this.n };
        return this.last;
    }

    save() { return { last: this.last ? Object.assign({}, this.last) : null, n: this.n }; }

    load(s) {
        this.cur = null; this.at = null;
        this.last = s && s.last ? Object.assign({}, s.last) : null;
        this.n = s && isNum(s.n) ? s.n : 0;
    }
}

/** 0.92 -> «0,92 g» (the cluster's Russian, as the run card's «4,93 с»). */
function gText(v) { return v.toFixed(2).replace('.', ',') + ' g'; }

// this drive's peaks, as the page names them (page_text.js «Рекорды этой поездки»: «Разгон», «Торможение», «Пик»)
const LABEL = Object.freeze({ lat: 'Пик вбок', acc: 'Пик разгона', brk: 'Пик торможения' });

function word(key, best, corners) {
    try {
        if (key === 'corner') return corners && corners.last && isNum(corners.last.peak) ? gText(corners.last.peak) : '—';
        if (!Object.prototype.hasOwnProperty.call(LABEL, key)) return '';
        const b = best || {};
        const v = key === 'lat' ? Math.max(b.left || 0, b.right || 0) : key === 'acc' ? b.accel : b.brake;
        return LABEL[key] + ' ' + (isNum(v) && v >= SHOW_MIN ? gText(v) : '—');
    } catch (e) { return ''; }
}

module.exports = { Corners, word, gText, CORNER_G, CORNER_MS, GAP_MS, MIN_KMH, STALE_MS, SHOW_MIN };
