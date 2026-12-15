'use strict';
/**
 * limits.js - how much the cars may ask at once (API.md "Limits"): per car perCarInFlight uploads at a time and a
 * token bucket of perCarRate requests per second with a burst of perCarBurst; globalInFlight uploads at a time for all
 * cars. Over a limit: 429 rate_limited with Retry-After (the car backs off).
 */

class Limits {
    constructor(cfg) {
        this.cfg = cfg;
        this.global = 0;
        this.cars = new Map();       // car -> { inFlight, tokens, at }
    }
    _car(car) {
        let c = this.cars.get(car);
        if (!c) {
            if (this.cars.size > 10000) this.cars.clear();
            c = { inFlight: 0, tokens: this.cfg.perCarBurst, at: this.cfg.now() };
            this.cars.set(car, c);
        }
        const now = this.cfg.now();
        // a clock stepped back (NTP) refills nothing, and takes nothing either
        c.tokens = Math.min(this.cfg.perCarBurst, c.tokens + Math.max(0, now - c.at) / 1000 * this.cfg.perCarRate);
        c.at = now;
        return c;
    }
    /**
     * Before an upload's body is read: { ok: true, done() } when it may go on (call done() when it is over), else
     * { ok: false, wait: seconds }.
     */
    take(car) {
        if (this.global >= this.cfg.globalInFlight) return { ok: false, wait: 1 };
        const c = this._car(car);
        if (c.inFlight >= this.cfg.perCarInFlight) return { ok: false, wait: 1 };
        if (c.tokens < 1) return { ok: false, wait: Math.max(1, Math.ceil((1 - c.tokens) / this.cfg.perCarRate)) };
        c.tokens -= 1;
        c.inFlight++;
        this.global++;
        let done = false;
        return {
            ok: true,
            done: () => {
                if (done) return;
                done = true;
                c.inFlight--;
                this.global--;
            }
        };
    }
}

module.exports = { Limits };
