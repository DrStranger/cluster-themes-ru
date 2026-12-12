'use strict';
// SPDX-License-Identifier: MIT
/**
 * someip_child.js - the probe's SOME/IP part, in a child process (child_process.fork from probe.js).
 *
 * Only this process loads the native someip module: a native call that never returns (the binding has deadlocked
 * inside apps before, kit/runtime/signals.js) or a crash takes only the child, which the parent kills and starts
 * again; the service itself never exits. Read only: proxies, availability, events, getters. No methods, no setters:
 * CarPlayManager's methods switch the screen and HMIControl changes the HMI.
 *
 * To the parent (IPC): { ev: 'lib', ok, from | error }, { ev: 'desc', key, label | why }, { ev: 'step', key, name },
 * { ev: 'avail', key, a }, { ev: 'value', key, name, via, v }, { ev: 'err', key, name, e }, { ev: 'hb' } every 5 s.
 * The library may write to stdout: data goes only over IPC.
 */
const descs = require('./someip_desc');

const send = (m) => { try { process.send(m); } catch (e) { /* parent gone */ } };
const msg = (e) => String((e && e.message) || e).slice(0, 160);

/** A plain, small copy of a value for IPC and JSON (a Map as an object, a Buffer as hex, at most 32 entries). */
function plain(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined || typeof v !== 'object') return v;
    if (depth > 4) return '...';
    if (Buffer.isBuffer(v)) return { hex: v.slice(0, 32).toString('hex') };
    if (typeof Map !== 'undefined' && v instanceof Map) { const o = {}; let n = 0; v.forEach((x, k) => { if (n++ < 32) o[String(k)] = plain(x, depth + 1); }); return o; }
    if (Array.isArray(v)) return v.slice(0, 32).map((x) => plain(x, depth + 1));
    const o = {};
    Object.keys(v).slice(0, 32).forEach((k) => { o[k] = plain(v[k], depth + 1); });
    return o;
}

// one native step at a time, each in its own tick (as the SDK does)
let chain = Promise.resolve();
function tick(fn) {
    const run = () => new Promise((resolve, reject) => setImmediate(() => { try { Promise.resolve(fn()).then(resolve, reject); } catch (e) { reject(e); } }));
    const p = chain.then(run, run);
    chain = p.catch(() => {});
    return p;
}

function loadLib() {
    const errs = [];
    const ids = (process.env.MIRROR_SOMEIP ? [process.env.MIRROR_SOMEIP] : []).concat(['/usr/lib/someip.node', 'someip']);
    for (const id of ids) {
        try { return { lib: require(id), from: id }; } catch (e) { errs.push(id + ': ' + msg(e).slice(0, 100)); }
    }
    return { lib: null, error: errs.join('; ') };
}

const proxies = [];

async function watch(lib, key, desc, spec) {
    send({ ev: 'step', key, name: 'buildProxy' });
    const p = await tick(() => lib.buildProxy(desc, spec.inst));
    proxies.push(p);
    send({ ev: 'step', key, name: 'init' });
    await tick(() => p.init());
    const readAll = () => spec.fields.forEach((f) => {
        const fd = desc.fields && desc.fields[f];
        if (!fd || !fd.getter) return;
        Promise.resolve().then(() => p.getValue(f, 3000)).then((v) => send({ ev: 'value', key, name: f, via: 'get', v: plain(v) }),
            (e) => send({ ev: 'err', key, name: f, e: msg(e) }));
    });
    send({ ev: 'step', key, name: 'availability' });
    await tick(() => {
        try {
            const r = p.subscribeToAvailability((a) => { send({ ev: 'avail', key, a: !!a }); if (a) setImmediate(readAll); });
            return r && r.then ? r.then(null, (e) => send({ ev: 'err', key, name: 'availability', e: msg(e) })) : r;
        } catch (e) { send({ ev: 'err', key, name: 'availability', e: msg(e) }); return null; }
    });
    const subs = spec.events.concat(spec.fields.filter((f) => desc.fields && desc.fields[f] && desc.fields[f].event));
    for (const n of subs) {
        send({ ev: 'step', key, name: 'subscribe ' + n });
        await tick(() => {
            try {
                const r = p.subscribe({ name: n, onReceive: (v) => send({ ev: 'value', key, name: n, via: 'event', v: plain(v) }) });
                return r && r.then ? r.then(null, (e) => send({ ev: 'err', key, name: n, e: msg(e) })) : r;
            } catch (e) { send({ ev: 'err', key, name: n, e: msg(e) }); return null; }
        });
    }
    send({ ev: 'step', key, name: 'ready' });
    Promise.resolve(p.isAvailable ? p.isAvailable() : false).then((a) => { if (a) { send({ ev: 'avail', key, a: true }); readAll(); } }, () => {});
}

async function main() {
    setInterval(() => send({ ev: 'hb' }), 5000);
    const L = loadLib();
    send(L.lib ? { ev: 'lib', ok: true, from: L.from } : { ev: 'lib', ok: false, error: L.error });
    if (!L.lib) return;      // nothing to do: stay alive (the parent keeps the line on the page)
    for (const key of ['cpm', 'ctx']) {
        const d = descs.find(key);
        send(d.desc ? { ev: 'desc', key, label: d.label } : { ev: 'desc', key, why: d.why });
        if (!d.desc) continue;
        try { await watch(L.lib, key, d.desc, descs.IFACES[key]); } catch (e) { send({ ev: 'step', key, name: 'failed' }); send({ ev: 'err', key, name: 'setup', e: msg(e) }); }   // a failure, not a hang: the parent lets the child live
    }
}

process.on('SIGTERM', () => {
    Promise.all(proxies.map((p) => Promise.resolve().then(() => p.shutdown && p.shutdown()).catch(() => {})))
        .then(() => process.exit(0), () => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
});
process.on('uncaughtException', (e) => send({ ev: 'err', key: 'child', name: 'uncaught', e: msg(e) }));
process.on('unhandledRejection', (e) => send({ ev: 'err', key: 'child', name: 'rejection', e: msg(e) }));
main().catch((e) => send({ ev: 'err', key: 'child', name: 'main', e: msg(e) }));
