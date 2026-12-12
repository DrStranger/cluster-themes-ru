'use strict';
// SPDX-License-Identifier: MIT
/**
 * someip_desc.js - the SOME/IP interface descriptions the probe's SOME/IP child builds its proxies from.
 *
 * An OAP app gets its descriptions from its own oap_<uid>/someipInterfaces/ (generated at install from its manifest
 * against the unit's catalog, kit/runtime/signals.js). A root tool has none of its own, so it looks for one that
 * holds what it needs: first the firmware's own (root-owned, on the read-only rootfs), then any app's. A file is
 * used only when it names the service id and the instance and has every event and field getter / notifier needed.
 * For CarPlayManager a description built in from known numbers is the last resort.
 */
const fs = require('fs');
const path = require('path');

const ROOT_DIRS = (process.env.MIRROR_DESC_DIRS ? process.env.MIRROR_DESC_DIRS.split(':') : [
    '/usr/lib/oap-mainapp/src-gen', '/usr/lib/oap-mainapp/src-gen/someip', '/usr/lib/oap-mainapp21/src-gen/someip']);
const OAP = process.env.MIRROR_OAP_DIR || '/var/opt/public/oap';
const MAX = 2 * 1048576;

const IFACES = {
    cpm: { name: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', inst: 'CarPlayManagerInst1', sid: 0xFB61,
        events: ['onScreenChange'], fields: ['projectedGuidanceActive'] },
    ctx: { name: 'de.bmw.infotainment.hmi.hmicontext.HMIContext', inst: 'HMI_CID', sid: 0xB038,
        events: [], fields: ['currentGraphicalContext', 'currentSplitScreenState', 'currentActiveApplication'] },
};

// CarPlayManager as known from a G20 (service 0xFB61 v0.5, instance CarPlayManagerInst1 = 128, onScreenChange event
// 0x8005 in group 5 with PROJECTED 0 / NATIVE 1, projectedGuidanceActive getter 2 and event 0x8002 in group 2):
// numbers from isaakbruno2/carplay-map-cluster producer/carplay-map-cluster.js:275-281 (MPL-2.0); the service id
// also in jaimeen77-cmyk/apps services.txt. Used only when no description on the unit has all of it.
const BUILT_IN = {
    cpm: { name: 'CarPlayManager', serviceId: 0xFB61, version: { major: 0, minor: 5 }, instances: { CarPlayManagerInst1: 128 }, methods: {},
        fields: { projectedGuidanceActive: { schema: { t: 'Bool' }, getter: { id: 2 }, event: { id: 0x8002, groups: [2] } } },
        events: { onScreenChange: { id: 0x8005, groups: [5], schema: { t: 'Enum', e: { PROJECTED: 0, NATIVE: 1 } } } },
        eventGroups: { fields: { 32770: [2] }, events: { 32773: [5] } } },
};

/** A regular, size-limited JSON file, never through a symlink; or null. */
function readJson(f) {
    let fd = null;
    try {
        fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));   // never blocks on a FIFO
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > MAX) return null;
        const b = Buffer.alloc(st.size);
        fs.readSync(fd, b, 0, st.size, 0);
        return JSON.parse(b.toString('utf8'));
    } catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}

/** What a description lacks for an interface spec ([] = usable). */
function missing(d, spec) {
    const out = [];
    if (!d || typeof d !== 'object') return ['not a description'];
    if (d.serviceId !== spec.sid) out.push('service id ' + d.serviceId);
    if (!d.instances || typeof d.instances[spec.inst] !== 'number') out.push('instance ' + spec.inst);
    spec.events.forEach((e) => { if (!d.events || !d.events[e]) out.push('event ' + e); });
    spec.fields.forEach((f) => { const fd = d.fields && d.fields[f]; if (!fd || !(fd.getter || fd.event)) out.push('field ' + f); });
    return out;
}

function candidates(name) {
    const file = name.replace(/\./g, '_') + '.json';
    const out = ROOT_DIRS.map((d) => ({ f: path.join(d, file), from: 'src-gen' }));
    try {
        fs.readdirSync(OAP).filter((d) => /^oap_\d+$/.test(d)).sort().forEach((d) => out.push({ f: path.join(OAP, d, 'someipInterfaces', file), from: d }));
    } catch (e) { /* no apps folder */ }
    return out;
}

/** { desc, from, label } of a usable description for IFACES[key], or { desc: null, why }. */
function find(key) {
    const spec = IFACES[key];
    let best = null;
    for (const c of candidates(spec.name)) {
        const d = readJson(c.f);
        if (!d) continue;
        const m = missing(d, spec);
        if (!m.length) return { desc: d, from: c.from, label: label(d, spec, c.from) };
        if (!best || m.length < best.m.length) best = { m, from: c.from };
    }
    if (BUILT_IN[key]) return { desc: BUILT_IN[key], from: 'built-in', label: label(BUILT_IN[key], spec, 'built-in') };
    return { desc: null, why: best ? best.from + ' lacks ' + best.m.join(', ') : 'no description on the unit' };
}

function label(d, spec, from) {
    const v = d.version ? ' v' + d.version.major + '.' + d.version.minor : '';
    return from + ' 0x' + Number(d.serviceId).toString(16) + v + ' ' + spec.inst + '=' + d.instances[spec.inst];
}

module.exports = { IFACES, BUILT_IN, find, missing, readJson };
