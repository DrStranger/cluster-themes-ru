'use strict';
// SPDX-License-Identifier: MIT
/**
 * dbus_lite.js - a tiny read-only client of the system D-Bus for the Bluetooth probe (bt_probe.js), core modules only.
 *
 * It speaks the wire protocol itself (little-endian, AUTH EXTERNAL over a unix socket): nothing to install on the head
 * unit, no child process. What it may send is fixed here (READ_ONLY): the bus daemon's own questions (Hello, ListNames,
 * ListActivatableNames, GetNameOwner, GetConnectionUnixProcessID) and ObjectManager.GetManagedObjects. Any other member
 * is refused before a byte goes out: no method that changes a BT or D-Bus object can be called through it. Every call
 * carries NO_AUTO_START, so a name that is not running is never started by a call.
 *
 * Node 8.16.2: no ?. ?? or catch without a binding; 64-bit integers come back as Numbers.
 */
const net = require('net');

const READ_ONLY = {
    'org.freedesktop.DBus': ['Hello', 'ListNames', 'ListActivatableNames', 'GetNameOwner', 'GetConnectionUnixProcessID'],
    'org.freedesktop.DBus.ObjectManager': ['GetManagedObjects'],
};
const FLAG_NO_AUTO_START = 0x2;
const MAX_MESSAGE = 4 * 1024 * 1024;
const BUS_DEFAULT = ['/var/run/dbus/system_bus_socket', '/run/dbus/system_bus_socket'];

/** The member may be sent (READ_ONLY). */
function allowed(iface, member) { return !!(READ_ONLY[iface] && READ_ONLY[iface].indexOf(member) >= 0); }

/* ---------------- signatures ---------------- */

/** One complete type from sig at i: { t, i } where t is 'y'... or { a: t }, { s: [t...] }, { k, v } (dict entry). */
function parseOne(sig, i) {
    const c = sig[i];
    if (c === undefined) throw new Error('signature ends early');
    if ('ybnqiuxtdsoghv'.indexOf(c) >= 0) return { t: c, i: i + 1 };
    if (c === 'a') { const r = parseOne(sig, i + 1); return { t: { a: r.t }, i: r.i }; }
    if (c === '(') {
        const list = [];
        let j = i + 1;
        while (sig[j] !== ')') { if (j >= sig.length) throw new Error('signature: no )'); const r = parseOne(sig, j); list.push(r.t); j = r.i; }
        return { t: { s: list }, i: j + 1 };
    }
    if (c === '{') {
        const k = parseOne(sig, i + 1), v = parseOne(sig, k.i);
        if (sig[v.i] !== '}') throw new Error('signature: no }');
        return { t: { k: k.t, v: v.t }, i: v.i + 1 };
    }
    throw new Error('signature: unknown type ' + c);
}
function parseSig(sig) {
    const out = [];
    let i = 0;
    while (i < sig.length) { const r = parseOne(sig, i); out.push(r.t); i = r.i; }
    return out;
}
function alignOf(t) {
    if (typeof t === 'string') return { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, h: 4, v: 1 }[t];
    if (t.a) return 4;
    return 8;      // struct, dict entry
}

/* ---------------- writing ---------------- */

class Writer {
    constructor() { this.parts = []; this.len = 0; }
    raw(b) { this.parts.push(b); this.len += b.length; }
    pad(n) { const p = (n - (this.len % n)) % n; if (p) this.raw(Buffer.alloc(p)); }
    u8(v) { this.raw(Buffer.from([v & 0xff])); }
    u32(v) { this.pad(4); const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); this.raw(b); }
    str(s) { const b = Buffer.from(String(s), 'utf8'); this.u32(b.length); this.raw(b); this.raw(Buffer.alloc(1)); }
    sig(s) { const b = Buffer.from(String(s), 'ascii'); this.u8(b.length); this.raw(b); this.raw(Buffer.alloc(1)); }
    buf() { return Buffer.concat(this.parts, this.len); }
}
/** Only what the probe sends: strings (s, o, g), uint32 (u) and the header's a(yv). */
function writeValue(w, t, v) {
    if (t === 's' || t === 'o') w.str(v);
    else if (t === 'g') w.sig(v);
    else if (t === 'u') w.u32(v);
    else if (t === 'y') w.u8(v);
    else throw new Error('dbus_lite writes no ' + JSON.stringify(t));
}

let serial = 0;
/** A METHOD_CALL message: { path, iface, member, dest, sig, args }; NO_AUTO_START always. */
function encodeCall(m) {
    if (!allowed(m.iface, m.member)) throw new Error('not a read-only call: ' + m.iface + '.' + m.member);
    serial = (serial % 0x7fffffff) + 1;
    const body = new Writer();
    const types = parseSig(m.sig || '');
    types.forEach((t, k) => writeValue(body, t, (m.args || [])[k]));
    const fields = [[1, 'o', m.path], [2, 's', m.iface], [3, 's', m.member]];
    if (m.dest) fields.push([6, 's', m.dest]);
    if (m.sig) fields.push([8, 'g', m.sig]);
    const h = new Writer();
    h.u8(0x6c); h.u8(1); h.u8(FLAG_NO_AUTO_START); h.u8(1);
    const b = body.buf();
    h.u32(b.length); h.u32(serial);
    // a(yv): the length, then each struct at 8
    const arr = new Writer();
    fields.forEach((f) => { arr.pad(8); arr.u8(f[0]); arr.sig(f[1]); writeValue(arr, f[1], f[2]); });
    const ab = arr.buf();
    h.u32(ab.length);
    h.pad(8);       // 16 bytes so far: already aligned
    h.raw(ab);
    h.pad(8);
    h.raw(b);
    return { serial, buf: h.buf() };
}

/* ---------------- reading ---------------- */

class Reader {
    constructor(buf, pos) { this.b = buf; this.p = pos || 0; this.base = 0; }
    align(n) { const r = (this.p - this.base) % n; if (r) this.p += n - r; if (this.p > this.b.length) throw new Error('message ends early'); }
    need(n) { if (this.p + n > this.b.length) throw new Error('message ends early'); }
    value(t, depth) {
        if ((depth || 0) > 32) throw new Error('nested too deep');
        const d = (depth || 0) + 1;
        if (typeof t === 'string') {
            this.align(alignOf(t));
            switch (t) {
                case 'y': this.need(1); return this.b[this.p++];
                case 'b': this.need(4); { const v = this.b.readUInt32LE(this.p); this.p += 4; return v !== 0; }
                case 'n': this.need(2); { const v = this.b.readInt16LE(this.p); this.p += 2; return v; }
                case 'q': this.need(2); { const v = this.b.readUInt16LE(this.p); this.p += 2; return v; }
                case 'i': this.need(4); { const v = this.b.readInt32LE(this.p); this.p += 4; return v; }
                case 'u': case 'h': this.need(4); { const v = this.b.readUInt32LE(this.p); this.p += 4; return v; }
                case 'x': this.need(8); { const lo = this.b.readUInt32LE(this.p), hi = this.b.readInt32LE(this.p + 4); this.p += 8; return hi * 4294967296 + lo; }
                case 't': this.need(8); { const lo = this.b.readUInt32LE(this.p), hi = this.b.readUInt32LE(this.p + 4); this.p += 8; return hi * 4294967296 + lo; }
                case 'd': this.need(8); { const v = this.b.readDoubleLE(this.p); this.p += 8; return v; }
                case 's': case 'o': {
                    this.need(4);
                    const n = this.b.readUInt32LE(this.p); this.p += 4;
                    this.need(n + 1);
                    const s = this.b.toString('utf8', this.p, this.p + n); this.p += n + 1;
                    return s;
                }
                case 'g': {
                    this.need(1);
                    const n = this.b[this.p++];
                    this.need(n + 1);
                    const s = this.b.toString('ascii', this.p, this.p + n); this.p += n + 1;
                    return s;
                }
                case 'v': {
                    const sig = this.value('g', d);
                    const ts = parseSig(sig);
                    if (ts.length !== 1) throw new Error('variant of ' + ts.length + ' types');
                    return { sig, value: this.value(ts[0], d) };
                }
                default: throw new Error('type ' + t);
            }
        }
        if (t.a) {
            this.align(4);
            this.need(4);
            const n = this.b.readUInt32LE(this.p); this.p += 4;
            if (n > MAX_MESSAGE) throw new Error('array too long');
            this.align(alignOf(t.a));
            const end = this.p + n;
            if (end > this.b.length) throw new Error('message ends early');
            const dict = !!(t.a.k);
            const out = dict ? {} : [];
            while (this.p < end) {
                if (dict) { this.align(8); const k = this.value(t.a.k, d); out[String(k)] = this.value(t.a.v, d); }
                else out.push(this.value(t.a, d));
            }
            if (this.p !== end) throw new Error('array overrun');
            return out;
        }
        if (t.s) { this.align(8); return t.s.map((x) => this.value(x, d)); }
        if (t.k) { this.align(8); return [this.value(t.k, d), this.value(t.v, d)]; }
        throw new Error('type ' + JSON.stringify(t));
    }
}

/** The length of the first whole message in buf, or 0 while it is not all there. */
function messageLength(buf) {
    if (buf.length < 16) return 0;
    if (buf[0] !== 0x6c) throw new Error('not little-endian');
    const bodyLen = buf.readUInt32LE(4), fieldsLen = buf.readUInt32LE(12);
    const head = 16 + fieldsLen + ((8 - ((16 + fieldsLen) % 8)) % 8);
    const total = head + bodyLen;
    if (total > MAX_MESSAGE) throw new Error('message of ' + total + ' bytes');
    return buf.length >= total ? total : 0;
}
/** One whole message: { type, flags, serial, replySerial, errorName, sender, sig, body: [values] }. */
function decode(buf) {
    const r = new Reader(buf, 0);
    const type = buf[1], flags = buf[2];
    const bodyLen = buf.readUInt32LE(4), ser = buf.readUInt32LE(8);
    r.p = 12;
    const fields = r.value({ a: { s: ['y', 'v'] } });
    const m = { type, flags, serial: ser, path: null, iface: null, member: null, dest: null, replySerial: null, errorName: null, sender: null, sig: '', body: [] };
    fields.forEach((f) => {
        const code = f[0], v = f[1] && f[1].value;
        if (code === 1) m.path = v;
        else if (code === 2) m.iface = v;
        else if (code === 3) m.member = v;
        else if (code === 6) m.dest = v;
        else if (code === 5) m.replySerial = v;
        else if (code === 4) m.errorName = v;
        else if (code === 7) m.sender = v;
        else if (code === 8) m.sig = v;
    });
    r.align(8);
    const start = r.p;
    if (start + bodyLen > buf.length) throw new Error('message ends early');
    const br = new Reader(buf.slice(start, start + bodyLen), 0);
    m.body = parseSig(m.sig).map((t) => br.value(t));
    return m;
}

/* ---------------- the connection ---------------- */

/**
 * connect({ path, timeoutMs }, cb(err, bus)): the system bus, AUTH EXTERNAL as this process's uid, then Hello.
 * bus.call({ path, iface, member, dest, sig, args }, cb(err, body)); bus.close().
 */
function connect(opts, cb) {
    const o = opts || {};
    const tmo = o.timeoutMs || 3000;
    const sockPath = o.path;
    let done = false, phase = 'auth', inbuf = Buffer.alloc(0), authText = '';
    const pending = {};
    const sock = net.connect(sockPath);
    const fail = (e) => {
        if (phase === 'closed') return;
        phase = 'closed';
        clearTimeout(t0);
        try { sock.destroy(); } catch (x) { /* gone */ }
        Object.keys(pending).forEach((k) => { const p = pending[k]; delete pending[k]; clearTimeout(p.t); p.cb(e); });
        if (!done) { done = true; cb(e); }
    };
    const t0 = setTimeout(() => fail(new Error('no answer from the bus in ' + tmo + ' ms')), tmo);
    sock.on('error', (e) => fail(new Error(e.code || e.message)));
    sock.on('close', () => fail(new Error('bus closed the connection')));
    const bus = {
        unique: null,
        call(m, ccb) {
            if (phase !== 'open') { ccb(new Error('not connected')); return; }
            let enc;
            try { enc = encodeCall(m); } catch (e) { ccb(e); return; }
            const t = setTimeout(() => { if (pending[enc.serial]) { delete pending[enc.serial]; ccb(new Error('no answer to ' + m.member + ' in ' + tmo + ' ms')); } }, tmo);
            pending[enc.serial] = { cb: ccb, t };
            sock.write(enc.buf);
        },
        close() { if (phase !== 'closed') { phase = 'closed'; try { sock.end(); sock.destroy(); } catch (e) { /* gone */ } } },
    };
    const onMessage = (msg) => {
        if (msg.replySerial === null || !pending[msg.replySerial]) return;     // signals (NameAcquired) and strays
        const p = pending[msg.replySerial];
        delete pending[msg.replySerial];
        clearTimeout(p.t);
        if (msg.type === 3) p.cb(new Error((msg.errorName || 'error') + (typeof msg.body[0] === 'string' ? ': ' + msg.body[0].slice(0, 120) : '')));
        else p.cb(null, msg.body);
    };
    sock.on('connect', () => {
        const uid = process.getuid ? process.getuid() : 0;
        sock.write(Buffer.concat([Buffer.alloc(1), Buffer.from('AUTH EXTERNAL ' + Buffer.from(String(uid), 'ascii').toString('hex') + '\r\n', 'ascii')]));
    });
    sock.on('data', (d) => {
        if (phase === 'closed') return;
        if (phase === 'auth') {
            authText += d.toString('latin1');
            if (authText.length > 512) { fail(new Error('auth: answer too long')); return; }
            const nl = authText.indexOf('\r\n');
            if (nl < 0) return;
            const line = authText.slice(0, nl);
            if (!/^OK\b/.test(line)) { fail(new Error('auth refused: ' + line.slice(0, 60))); return; }
            const rest = Buffer.from(authText.slice(nl + 2), 'latin1');
            phase = 'open';
            sock.write('BEGIN\r\n');
            inbuf = rest;
            bus.call({ path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'Hello', dest: 'org.freedesktop.DBus' }, (e, body) => {
                clearTimeout(t0);
                if (e) { fail(e); return; }
                bus.unique = body && body[0];
                if (!done) { done = true; cb(null, bus); }
            });
            if (!inbuf.length) return;
            d = Buffer.alloc(0);
        }
        inbuf = inbuf.length ? Buffer.concat([inbuf, d]) : d;
        try {
            for (;;) {
                const n = messageLength(inbuf);
                if (!n) break;
                const one = inbuf.slice(0, n);
                inbuf = inbuf.slice(n);
                onMessage(decode(one));
            }
        } catch (e) { fail(new Error('bad message: ' + e.message)); }
    });
}

/** The system bus's socket path: DBUS_SYSTEM_BUS_ADDRESS (unix:path=...), else the usual places. */
function systemBusPaths(env) {
    const a = (env || process.env).DBUS_SYSTEM_BUS_ADDRESS;
    const m = a ? /(?:^|;)unix:(?:[^;]*,)?path=([^,;]+)/.exec(a) : null;
    return m ? [m[1]] : BUS_DEFAULT.slice();
}

module.exports = { connect, allowed, encodeCall, decode, messageLength, parseSig, Reader, Writer, systemBusPaths, READ_ONLY, FLAG_NO_AUTO_START };
