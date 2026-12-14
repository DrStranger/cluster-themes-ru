'use strict';
/**
 * dids.js - read numbers with UDS ReadDataByIdentifier (0x22) over kit/diag.js.
 *
 * DIDs differ between models, so each value has a list of candidates; the first
 * one that answers with a plausible number wins and is tried first next time.
 *
 *   candidate = { ecu, did: 'F40F', bytes: 1, at: 0, factor: 1, offset: -40, min, max }
 *     raw = 'bytes' big-endian bytes from 'at' (0 = first data byte after the DID),
 *     value = raw * factor + offset, outside min..max = not plausible; signed: true = raw is
 *     two's complement (e.g. a torque that can be negative)
 *     bit: k = only bit k of raw (0 or 1), before factor / offset (a status flag)
 *     invalid: n = raw n is the unit's "no value" (e.g. 255 for a 1-byte temperature): nothing, as out of range
 *   or { ecu, obd: '0F', ... }: the same PID with OBD service 01 instead of 0x22 F4xx
 *     (for engine units that refuse the F4xx identifiers with NRC 31); 'at' counts from the
 *     first data byte after the PID
 *   const rd = new DidReader(diag, { ecu: 0x12 });
 *   const v = await rd.value('iat', cfg.iat);      // number or null
 *   rd.raws['18:F40F'] -> { t, ok, value, bytes, why, nrc, silent, err }   (for a diagnostics view; nrc: the unit's
 *     refusal code, silent: no reply, err: the link itself failed or dropped it, the unit was never asked)
 *   rd.pick.iat        -> index of the candidate that answered last
 *   await rd.monitor(0x12, 0xA2) -> OBD service 06 test results (misfire counts of cylinder 1)
 *   await rd.supported(0x12, 0xA0) -> the monitor ids A1..C0 the unit has, e.g. [0xA1, 0xA2, ...]
 */
const { hex, NRC } = require('./diag');

class DidReader {
    constructor(diag, defaults) {
        this.diag = diag;
        this.ecu = defaults && defaults.ecu;
        this.raws = {};
        this.pick = {};
    }

    key(c) { return (c.ecu == null ? this.ecu : c.ecu) + ':' + DidReader.label(c); }

    /** What a candidate reads, for keys and the diagnostics views: 'F40F' or 'OBD 0F'. */
    static label(c) { return c.obd ? 'OBD ' + String(c.obd).toUpperCase() : c.did; }

    /** Read one candidate; returns the value or null (reason in raws). */
    async read(c) {
        const ecu = c.ecu == null ? this.ecu : c.ecu, obd = c.obd ? parseInt(c.obd, 16) : null, did = obd === null ? parseInt(c.did, 16) : null;
        const r = { t: Date.now(), ok: false, value: null, bytes: '', why: '' };
        this.raws[this.key(c)] = r;
        // ours: the positive reply for this DID / PID, or a refusal of the same service
        const sid = obd === null ? 0x22 : 0x01;
        const accept = (u) => (obd === null ? u[0] === 0x62 && ((u[1] << 8) | u[2]) === did : u[0] === 0x41 && u[1] === obd) || (u[0] === 0x7F && u[1] === sid);
        let uds;
        try { uds = await this.diag.physical(ecu, sid, obd === null ? [did >> 8, did & 0xFF] : [obd], c.timeoutMs || 4000, accept, c.diagOpts); } catch (e) { r.why = String(e.message || e); r.err = true; return null; }
        if (uds === undefined) { r.why = 'cancelled'; r.err = true; return null; }      // dropped from the link's queue, never sent
        if (!uds) { r.why = 'no reply'; r.silent = true; return null; }
        r.bytes = uds.map((x) => hex(x)).join(' ');
        if (uds[0] === 0x7F) { r.nrc = uds[2]; r.why = 'NRC ' + hex(uds[2]) + (NRC[uds[2]] ? ' ' + NRC[uds[2]] : ''); return null; }
        const at = (obd === null ? 3 : 2) + (c.at || 0), n = c.bytes || 1;
        if (uds.length < at + n) { r.why = 'reply too short'; return null; }
        let raw = 0;
        for (let i = 0; i < n; i++) raw = raw * 256 + uds[at + i];
        if (c.signed && raw >= Math.pow(2, 8 * n - 1)) raw -= Math.pow(2, 8 * n);      // two's complement
        if (c.bit != null) raw = (raw >> c.bit) & 1;                                    // one flag of the value
        if (c.invalid != null && raw === c.invalid) { r.why = 'no value (' + raw + ')'; return null; }
        const v = raw * (c.factor == null ? 1 : c.factor) + (c.offset || 0);
        r.value = v;
        if ((c.min != null && v < c.min) || (c.max != null && v > c.max)) { r.why = 'out of range'; return null; }
        r.ok = true;
        return v;
    }

    /** Try a value's candidates, starting with the one that worked last. */
    async value(name, list) {
        list = list || [];
        const start = this.pick[name] || 0;
        for (let k = 0; k < list.length; k++) {
            const i = (start + k) % list.length;
            const v = await this.read(list[i]);
            if (v !== null) { this.pick[name] = i; return v; }
        }
        return null;
    }

    /**
     * On-board monitor results (OBD service 06, e.g. misfire counts): the test results of one
     * monitor id (mid, e.g. 0xA2 = cylinder 1 misfire) as [{ tid, unit, value, min, max }], or
     * null (reason in raws[key]). Each record in the 0x46 reply is MID TID UaSID value(2) min(2) max(2).
     * With did: true it asks UDS 0x22 F6<mid> instead (engines that only speak UDS); its records
     * have no MID byte.
     */
    async monitor(ecu, mid, did) {
        const uds = await this.ask06(ecu, mid, did), r = this.raws[this.monitorKey(ecu, mid, did)];
        if (!uds) return null;
        const out = [], size = did ? 8 : 9;
        for (let i = did ? 3 : 1; i + size <= uds.length; i += size) {
            const o = did ? i : i + 1;                      // skip the repeated MID in service 06 records
            if (!did && uds[i] !== mid) break;
            out.push({ tid: uds[o], unit: uds[o + 1], value: (uds[o + 2] << 8) | uds[o + 3], min: (uds[o + 4] << 8) | uds[o + 5], max: (uds[o + 6] << 8) | uds[o + 7] });
        }
        if (!out.length) { r.why = 'no test results'; return null; }
        r.ok = true;
        return out;
    }

    /**
     * Which monitor ids the unit supports: mid 0xA0 answers with a bit map of A1..C0 (first byte,
     * top bit = A1). Returns the ids, or null.
     */
    async supported(ecu, mid, did) {
        const uds = await this.ask06(ecu, mid, did), r = this.raws[this.monitorKey(ecu, mid, did)];
        const at = did ? 3 : 2;
        if (!uds) return null;
        if (uds.length < at + 4) { r.why = 'reply too short'; return null; }
        const out = [];
        for (let i = 0; i < 32; i++) if (uds[at + (i >> 3)] & (0x80 >> (i & 7))) out.push(mid + 1 + i);
        r.ok = true;
        return out;
    }

    /** raws key of a monitor id: '18:MID A2', or '18:F6A2' for the UDS form. */
    monitorKey(ecu, mid, did) { return (ecu == null ? this.ecu : ecu) + ':' + (did ? 'F6' : 'MID ') + hex(mid); }

    /** Ask for one monitor id (service 06, or UDS 22 F6xx): the positive reply, or null (reason in raws). */
    async ask06(ecu, mid, did) {
        ecu = ecu == null ? this.ecu : ecu;
        const r = { t: Date.now(), ok: false, value: null, bytes: '', why: '' };
        this.raws[this.monitorKey(ecu, mid, did)] = r;
        const sid = did ? 0x22 : 0x06;
        const accept = (u) => (did ? u[0] === 0x62 && u[1] === 0xF6 && u[2] === mid : u[0] === 0x46 && u[1] === mid) || (u[0] === 0x7F && u[1] === sid);
        let uds;
        try { uds = await this.diag.physical(ecu, sid, did ? [0xF6, mid] : [mid], 4000, accept); } catch (e) { r.why = String(e.message || e); return null; }
        if (!uds) { r.why = 'no reply'; return null; }
        r.bytes = uds.map((x) => hex(x)).join(' ');
        if (uds[0] === 0x7F) { r.why = 'NRC ' + hex(uds[2]) + (NRC[uds[2]] ? ' ' + NRC[uds[2]] : ''); return null; }
        return uds;
    }
}

/**
 * DidPoller - several values from the car's units over ONE read-only link, one request at a time, each at its own pace.
 * The caller owns the link and the timer: it calls step() when nothing else of its own is on the link.
 *
 *   const p = new DidPoller(new DidReader(link), log, { ready: () => link.ready, baro: () => kPa, names: { '0F23A0': 'GSAW02FH' } });
 *   p.add({ key: 'gearboxOil', list: [candidates], everyMs: 5000, want: () => shown, put: (v, c) => ... });
 *   p.due(now)          -> true when a row wants asking now
 *   await p.step(now)   -> asks the most overdue row (its candidates in turn, from the one that answered last); true if it asked
 *   p.summary()         -> 'gearboxOil 403D 72, rearTorque 401D silent, lambda 5889 -, ...' (a diagnostics line)
 *
 * A candidate is a DidReader one (did | obd, bytes, at, factor, offset, signed, bit, min, max) with an ecu, plus:
 *   byIndex: { '<SGBD index>': { offset, factor } }  scaling by the unit's variant: its 22 F150 is read once first; a unit
 *            whose index is not in the table skips the candidate (a scaling is never guessed)
 *   baro: true   the value minus the outside air pressure (opts.baro(), kPa) in bar: an absolute pressure made relative
 *   abs: true    the value's size (a sign the unit's description leaves open)
 *   timeoutMs    how long to wait for the unit (opts.timeoutMs, else TIMEOUT_MS: the link is shared, a silent unit must
 *                not hold it for DidReader's 4 s)
 * Rules (each logged once):
 *   - a candidate the unit refuses REFUSED_MAX times (NRC 11 / 12 / 31 / 33 / 7E / 7F: no such service or identifier,
 *     or not for us; or a reply too short) is not asked again; a row with none left is dropped
 *   - a unit that answered is asked its SGBD index (22 F150) once, as a step of its own, for the log
 *   - a unit that did not answer SILENT_AFTER times in a row is asked once a SLOW_MS (any row of it) until it answers;
 *     one that never answered is given up after GIVE_UP such tries; a step ends at the first silence (one wait at most:
 *     the caller's own reads, boost, come next on the link)
 *   - a unit's SGBD index is asked only while a row of that unit is wanted
 *   - the link failing (not up, a transport refusal) is not the unit's silence: the row just waits for its next turn
 *   - the first answer of each candidate is logged with its raw bytes
 * Never throws: a reply that cannot be read is a refusal.
 */
// refusals that never change for a read-only tester in the default session: no such service / sub-function / identifier,
// security access needed, not in this session
const REFUSED = { 0x11: true, 0x12: true, 0x31: true, 0x33: true, 0x7E: true, 0x7F: true };
const REFUSED_MAX = 3, SILENT_AFTER = 3, SLOW_MS = 60000, GIVE_UP = 5, TIMEOUT_MS = 1000;

class DidPoller {
    constructor(reader, log, opts) {
        this.rd = reader; this.log = log; this.opts = opts || {};
        this.rows = [];
        this.units = {};             // ecu -> { miss, slowTries, answered, gone, askedAt, index, indexTries }
    }

    /** row: { key, list, everyMs, want(), put(v, c) }; returns the row. */
    add(row) {
        const r = { key: row.key, everyMs: row.everyMs || 5000, want: row.want || (() => true), put: row.put || (() => {}), at: 0, pick: 0, gone: false,
            cands: (row.list || []).filter((c) => c && (c.did || c.obd)).map((c) => ({ c, refused: 0, gone: false, logged: false, last: '' })) };
        if (!r.cands.length) r.gone = true;
        this.rows.push(r);
        return r;
    }

    unit(ecu) { return this.units[ecu] || (this.units[ecu] = { miss: 0, slowTries: 0, answered: false, gone: false, askedAt: 0, index: undefined, indexTries: 0 }); }

    /** Can this candidate be asked now (not dropped, its unit not given up, a quiet unit only once a SLOW_MS)? */
    _usable(k, now) {
        if (k.gone) return false;
        const u = this.unit(k.c.ecu);
        if (u.gone) return false;
        return u.miss < SILENT_AFTER || now - u.askedAt >= SLOW_MS;
    }

    _ready() { return !this.opts.ready || !!this.opts.ready(); }

    /** The row wants asking (its want() true; a want that throws is a no). */
    _wants(r) {
        try { return !!r.want(); } catch (e) { return false; }
    }

    /** A candidate as it is asked: with the poller's timeout unless it has its own. */
    _timed(c) { return c.timeoutMs ? c : Object.assign({}, c, { timeoutMs: this.opts.timeoutMs || TIMEOUT_MS }); }

    /** The most overdue row that wants asking now, or null. */
    _next(now) {
        if (!this._ready()) return null;
        let best = null, score = 0;
        this.rows.forEach((r) => {
            if (r.gone || now - r.at < r.everyMs) return;
            if (!this._wants(r) || !r.cands.some((k) => this._usable(k, now))) return;
            const s = r.at ? (now - r.at) / r.everyMs : Infinity;
            if (!best || s > score) { best = r; score = s; }
        });
        return best;
    }

    /** A unit that answered and whose SGBD index is not known yet (asked as a step of its own), or null; only while a
     *  row that asks this unit is wanted (nothing shown: nothing asked, not even this). */
    _indexDue(now) {
        if (this.opts.logIndex === false || !this._ready()) return null;
        const e = Object.keys(this.units).find((x) => {
            const u = this.units[x];
            if (!(u.answered && !u.gone && u.index === undefined && !u.indexAsking && (u.miss < SILENT_AFTER || now - u.askedAt >= SLOW_MS))) return false;
            return this.rows.some((r) => !r.gone && r.cands.some((k) => !k.gone && String(k.c.ecu) === x) && this._wants(r));
        });
        return e === undefined ? null : Number(e);
    }

    due(now) { return this._indexDue(now) !== null || !!this._next(now); }

    async step(now) {
        // a unit that answered and whose variant is not known yet: its index first (one request, once)
        const ask = this._indexDue(now);
        if (ask !== null) { await this._index(ask, now); return true; }
        const row = this._next(now);
        if (!row) return false;
        row.at = now;
        const n = row.cands.length;
        for (let i = 0; i < n; i++) {
            const at = (row.pick + i) % n, k = row.cands[at];
            if (!this._usable(k, now)) continue;
            const v = await this._read(row, k, now);
            if (v !== null) {
                row.pick = at;
                try { row.put(v, k.c); } catch (e) { this.log.warn('poll ' + row.key + ': ' + (e && e.message || e)); }
                return true;
            }
            if (k.linkDown || k.silent) return true;   // the link failed or the unit is silent: nothing else this turn
        }
        if (!row.gone && row.cands.every((k) => k.gone)) {
            row.gone = true;
            this.log.info('poll ' + row.key + ': no unit has it (' + row.cands.map((k) => DidPoller.label(k.c) + ' ' + k.last).join('; ') + '), not asked again');
        }
        return true;
    }

    /** 'EGS? 18 4092' style label of a candidate for the log. */
    static label(c) { return hex(c.ecu == null ? 0 : c.ecu) + ' ' + (c.obd ? 'OBD ' + String(c.obd).toUpperCase() : String(c.did).toUpperCase()); }

    /** Read one candidate: the finished value, or null (and the bookkeeping of why). */
    async _read(row, k, now) {
        k.linkDown = false; k.silent = false;
        const u = this.unit(k.c.ecu);
        let c = k.c;
        if (c.byIndex) {
            const idx = await this._index(c.ecu, now);
            if (idx === null) { k.linkDown = !!u.indexDown; k.silent = !!u.indexSilent; return null; }      // not known yet: the next turn
            const v = c.byIndex[idx];
            if (!v) {
                k.gone = true; k.last = 'index ' + (idx || 'none');
                this.log.info('poll ' + row.key + ': ' + DidPoller.label(c) + ' not asked: its scaling is not known for unit index ' + (idx || 'none'));
                return null;
            }
            c = Object.assign({}, c, v);
        }
        u.askedAt = now;
        let val = await this.rd.read(this._timed(c));
        const r = this.rd.raws[this.rd.key(c)] || {};
        if (val === null) {
            k.last = r.why || '?';
            if (r.err) { k.linkDown = true; return null; }
            if (r.silent) { this._miss(c.ecu); k.silent = true; return null; }
            this._heard(c.ecu, now);
            if (r.nrc === undefined && r.why !== 'reply too short') return null;    // out of range: asked again next time
            if (r.nrc !== undefined && !REFUSED[r.nrc]) return null;               // busy, conditions not correct...: later
            if (++k.refused >= REFUSED_MAX) {
                k.gone = true;
                this.log.info('poll ' + row.key + ': ' + DidPoller.label(c) + ' refused ' + REFUSED_MAX + ' times (' + r.why + '), not asked again');
            }
            return null;
        }
        this._heard(c.ecu, now);
        k.refused = 0;
        if (c.baro) { const b = this.opts.baro ? this.opts.baro() : 101.3; val -= (typeof b === 'number' && isFinite(b) ? b : 101.3) / 100; }
        if (c.abs) val = Math.abs(val);
        if (!k.logged) {
            k.logged = true;
            this.log.info('raw ' + row.key + ': ' + DidPoller.label(c) + ' -> ' + (r.bytes || '?') + ' = ' + (Math.round(val * 1000) / 1000));
        }
        k.last = String(Math.round(val * 100) / 100);
        return val;
    }

    _miss(ecu) {
        const u = this.unit(ecu);
        u.miss++;
        if (u.miss === SILENT_AFTER) this.log.info('poll: unit ' + hex(ecu) + ' did not answer ' + SILENT_AFTER + ' times in a row: asked once a minute');
        if (u.miss > SILENT_AFTER && ++u.slowTries >= GIVE_UP && !u.answered && !u.gone) {
            u.gone = true;
            this.log.info('poll: unit ' + hex(ecu) + ' never answered: not asked again until the app starts again');
        }
    }

    _heard(ecu, now) {
        const u = this.unit(ecu);
        if (u.miss >= SILENT_AFTER) this.log.info('poll: unit ' + hex(ecu) + ' answers again');
        u.miss = 0; u.slowTries = 0;
        u.answered = true;          // step() asks its SGBD index next (once), for the log: some scalings depend on it
    }

    /** The unit's SGBD index ('0F23A0'), '' when it has none, null while not known (asked once, again after a silence). */
    async _index(ecu, now) {
        const u = this.unit(ecu);
        u.indexDown = false; u.indexSilent = false;
        if (u.index !== undefined) return u.index;
        if (u.indexAsking) return null;
        if (u.indexTries >= REFUSED_MAX) return '';
        u.indexAsking = true;
        u.indexTries++;
        u.askedAt = now;
        try {
            const v = await this.rd.read(this._timed({ ecu, did: 'F150', bytes: 3, at: 0, factor: 1, offset: 0 }));
            const r = this.rd.raws[this.rd.key({ ecu, did: 'F150' })] || {};
            if (v !== null) {
                this._heard(ecu, now);
                u.index = hex(v, 6);
                const name = this.opts.names && this.opts.names[u.index];
                this.log.info('poll: unit ' + hex(ecu) + ' is SGBD index ' + u.index + (name ? ' (' + name + ')' : ''));
            } else if (r.err) {                                                 // the link, not the unit: not a try (10 at most)
                u.indexDown = true;
                if ((u.indexErrs = (u.indexErrs || 0) + 1) < 10) u.indexTries--;
            } else if (r.silent) { this._miss(ecu); u.indexTries--; u.indexSilent = true; }   // asked again when the unit answers
            else {
                this._heard(ecu, now);
                if (u.indexTries >= REFUSED_MAX || r.nrc !== undefined) u.index = '';
            }
        } finally { u.indexAsking = false; }
        if (u.index === undefined && u.indexTries >= REFUSED_MAX) u.index = '';
        return u.index === undefined ? null : u.index;
    }

    /** One short line: each row's state, for a diagnostics view. */
    summary() {
        return this.rows.map((r) => {
            const k = r.cands[r.pick];
            const u = k ? this.unit(k.c.ecu) : null;
            const st = r.gone ? 'none' : !r.at ? '-' : u && u.gone ? 'unit gone' : u && u.miss >= SILENT_AFTER ? 'silent' : (k && k.last) || '-';
            return r.key + ' ' + (k ? (k.c.obd ? 'OBD ' + k.c.obd : k.c.did) : '') + ' ' + st;
        }).join(', ');
    }
}

DidPoller.REFUSED_MAX = REFUSED_MAX; DidPoller.SILENT_AFTER = SILENT_AFTER; DidPoller.SLOW_MS = SLOW_MS; DidPoller.GIVE_UP = GIVE_UP;
DidPoller.TIMEOUT_MS = TIMEOUT_MS;

module.exports = { DidReader, DidPoller };
