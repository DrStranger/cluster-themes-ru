'use strict';
// SPDX-License-Identifier: MIT
/**
 * bt_probe.js - the Bluetooth probe of the Cat Clusters helper (root): which Bluetooth stack the head unit runs, and
 * whether a root helper could be a BLE central (for a RaceBox) without touching CarPlay. READ ONLY:
 *  - it reads /proc and /sys (only there; never a /dev node), and lists a few folders (/lib/firmware, /usr/lib/wicome,
 *    /var/lib/bluetooth: a count only);
 *  - it asks the system D-Bus through dbus_lite.js, whose calls are fixed to the bus daemon's own questions and
 *    ObjectManager.GetManagedObjects, always with NO_AUTO_START: BlueZ is asked only when it already runs, by its unique
 *    name, so a call can never start it;
 *  - no Bluetooth socket, no rfkill, no hci tool, no child process, no pairing, scanning or connecting, nothing written.
 * Never kept or returned: an address, a device's name or alias, a device's D-Bus path (they carry the address), the car's
 * Bluetooth name, a link key. Only counts, flags, profile names, process and library names.
 *
 * run({ root, busPaths, timeoutMs }, cb(result)): root prefixes every path (the bench's fake tree); never throws.
 * Node 8.16.2: no ?. ?? or catch without a binding.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const dbus = require('./dbus_lite');

const SCHEMA = 1;
const MAX_PROCS = 16, MAX_LIBS = 10, MAX_NAMES = 80, MAX_LIST = 30;
// a library or binary of a Bluetooth stack (BlueZ, Broadcom BSA / BTE, BMW's wicome PAL)
const BT_LIB = /(\/wicome\/|bluetooth|bluez|btstack|libbt|bt_|_bt\b|_bt\.|bsa|hci|a2dp|avrcp|hfp|obex|iap2?)/i;
const BT_NAME = /(blue|bluez|^bt|bt$|bt_|_bt|bsa|hci|wicome|connhelper|obex|ofono|iap|carplay|hostapd|wpa_sup|p2p)/i;
const BT_BUS_NAME = /(blue|bluez|\.bt|bt\.|obex|ofono|hfp|handsfree|phone|wicome|connhelper|iap|carplay|wifi|wlan|p2p|connectivity)/i;
const TTY = /^\/dev\/(tty(S|HS|MFD|AMA|BT|THS|mxc|USB|ACM|LP)\d+|ttyBT\w*)$/;
const BT_DEV = /^\/dev\/(rfkill|vhci|uhid|hci\w*|bt\w*|btusb\w*)$/;
const BT_PROTO = ['hci', 'l2cap', 'rfcomm', 'sco', 'bnep', 'hidp'];
const MODULE = /^(bluetooth\w*|hci_\w+|bt(bcm|usb|intel|rtl|qca|sdio|mrvl|ti|uart|bcm)\w*|bnep|rfcomm|hidp|bcmdhd\w*|dhd\w*|brcm\w+|cfg80211|\w*blue\w*)$/;
// profiles by service UUID (the 16-bit ones in the Bluetooth base UUID)
const UUID16 = {
    '1101': 'SPP', '1108': 'HSP', '1112': 'HSP', '110a': 'A2DP', '110b': 'A2DP', '110d': 'A2DP', '110c': 'AVRCP', '110e': 'AVRCP', '110f': 'AVRCP',
    '111e': 'HFP', '111f': 'HFP', '112f': 'PBAP', '1130': 'PBAP', '1132': 'MAP', '1133': 'MAP', '1134': 'MAP', '1115': 'PAN', '1116': 'PAN', '1117': 'PAN',
    '1124': 'HID', '1200': 'PnP', '1800': 'GAP', '1801': 'GATT', '180a': 'DIS', '180f': 'Battery',
};
const UUID128 = { '00000000-deca-fade-deca-deafdecacaff': 'iAP2', '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'NUS' };
const BINS = ['/usr/libexec/bluetooth/bluetoothd', '/usr/lib/bluetooth/bluetoothd', '/usr/sbin/bluetoothd', '/usr/bin/bluetoothctl', '/usr/bin/btmgmt',
    '/usr/bin/hciconfig', '/usr/bin/hcitool', '/usr/bin/gatttool', '/usr/bin/btgatt-client', '/usr/bin/btmon', '/usr/bin/dbus-send', '/usr/bin/busctl', '/usr/bin/gdbus', '/usr/bin/python3'];
const BLUEZ_FILES = { conf: '/etc/bluetooth/main.conf', unit: '/lib/systemd/system/bluetooth.service', activation: '/usr/share/dbus-1/system-services/org.bluez.service' };
const FW_DIRS = ['/lib/firmware/bcm/4359', '/lib/firmware/brcm', '/lib/firmware/bcm'];
const WICOME = '/usr/lib/wicome';

const cut = (s, n) => String(s === undefined || s === null ? '' : s).slice(0, n);
/** No address-like text in what is kept (MAC, BlueZ's dev_XX_XX_... form). */
const clean = (s, n) => cut(s, n || 200).replace(/([0-9a-f]{2}[:_-]){5}[0-9a-f]{2}/gi, '<addr>');

/* ---------------- reading, only under /proc and /sys ---------------- */

function Fs(root) {
    const R = root || '';
    const at = (p) => R + p;
    let big = null;          // one buffer for the big files of a run (/proc/<pid>/maps), not one per process
    return {
        /** At most max bytes of a /proc or /sys file (procfs says 0 bytes for its files): null when unreadable. */
        read(p, max, shared) {
            if (p.indexOf('/proc/') !== 0 && p.indexOf('/sys/') !== 0) return null;
            let fd = null;
            try {
                fd = fs.openSync(at(p), fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0));
                if (!fs.fstatSync(fd).isFile()) return null;
                const lim = max || 4096;
                let b;
                if (shared) { if (!big || big.length < lim) big = Buffer.allocUnsafe(lim); b = big; } else b = Buffer.alloc(lim);
                let n = 0;
                for (;;) { const k = fs.readSync(fd, b, n, lim - n, null); if (k <= 0) break; n += k; if (n >= lim) break; }
                return b.slice(0, n);
            } catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
        },
        text(p, max, shared) { const b = this.read(p, max, shared); return b ? b.toString('utf8') : null; },
        list(p) { try { return fs.readdirSync(at(p)); } catch (e) { return null; } },
        link(p) { try { return fs.readlinkSync(at(p)); } catch (e) { return null; } },
        exists(p) { try { fs.lstatSync(at(p)); return true; } catch (e) { return false; } },
    };
}

/* ---------------- the kernel's side ---------------- */

/** Socket inodes of the Bluetooth protocols (/proc/net/<proto>: "sk RefCnt Rmem Wmem User Inode Parent"). */
function btSockets(F, out) {
    const ino = {};
    out.kernel = out.kernel || {};
    out.kernel.procNet = [];
    out.kernel.sockets = {};
    BT_PROTO.forEach((p) => {
        const t = F.text('/proc/net/' + p, 65536);
        if (t === null) return;
        out.kernel.procNet.push(p);
        const rows = t.split('\n').slice(1).filter((l) => l.trim());
        out.kernel.sockets[p] = rows.length;
        rows.forEach((l) => { const x = l.trim().split(/\s+/); if (x[5] && /^\d+$/.test(x[5])) ino[x[5]] = p; });
    });
    return ino;
}

function kernel(F, out) {
    const ver = F.text('/proc/version', 256);
    out.kernel = { release: ver ? cut(ver.split(/\s+/)[2], 40) : null, modules: [], protocols: [], config: null };
    const mods = F.text('/proc/modules', 262144);
    if (mods) out.kernel.modules = mods.split('\n').map((l) => l.split(' ')[0]).filter((n) => n && MODULE.test(n)).slice(0, MAX_LIST);
    const prot = F.text('/proc/net/protocols', 65536);
    if (prot) out.kernel.protocols = prot.split('\n').slice(1).map((l) => l.split(/\s+/)[0]).filter((n) => /^(HCI|L2CAP|RFCOMM|SCO|BNEP|HIDP|BLUETOOTH)$/i.test(n));
    const gz = F.read('/proc/config.gz', 1048576);
    if (gz) {
        try {
            const cfg = zlib.gunzipSync(gz).toString('utf8');
            out.kernel.config = cfg.split('\n').filter((l) => /^CONFIG_BT(_\w+)?=[ym]$/.test(l)).map((l) => l.replace(/^CONFIG_/, '').replace(/=y$/, '').replace(/=m$/, ' m')).slice(0, 40);
        } catch (e) { out.kernel.config = ['unreadable: ' + cut(e.message, 60)]; }
    }
}

/** Where a sysfs device sits: uart, usb, sdio, pci, virtual or other, and its last folders (no address in them). */
function busOf(link) {
    const s = String(link || '');
    const kind = /\/usb\d|\/\d+-\d/.test(s) ? 'usb' : /serial|tty|uart|hsu|dw-apb/i.test(s) ? 'uart' : /mmc|sdio/i.test(s) ? 'sdio'
        : /\/virtual\//.test(s) ? 'virtual' : /pci/.test(s) ? 'pci' : s ? 'other' : null;
    const parts = s.split('/').filter((x) => x && x !== '..' && x !== 'bluetooth');
    return { kind, where: clean(parts.slice(-4, -1).join('/'), 120) };
}

function sysfs(F, out) {
    const names = F.list('/sys/class/bluetooth');
    out.hci = { present: names !== null, hosts: [], links: 0 };
    (names || []).forEach((n) => {
        if (/^hci\d+:\d+$/.test(n)) { out.hci.links++; return; }
        if (!/^hci\d+$/.test(n)) return;
        const base = '/sys/class/bluetooth/' + n;
        const link = F.link(base);
        const b = busOf(link);
        const drv = F.link(base + '/device/driver');
        const h = { name: n, bus: b.kind, where: b.where, driver: drv ? cut(path.basename(drv), 40) : null, rfkill: null, links: 0, uevent: null, dbg: null };
        (names || []).forEach((m) => { if (m.indexOf(n + ':') === 0) h.links++; });
        const ue = F.text(base + '/uevent', 1024);
        if (ue) h.uevent = ue.split('\n').filter((l) => /^(DEVTYPE|DRIVER)=/.test(l)).map((l) => cut(l, 40)).join(' ') || null;
        (F.list(base) || []).filter((x) => /^rfkill\d+$/.test(x)).slice(0, 1).forEach((r) => { h.rfkill = rfkillOf(F, base + '/' + r); });
        out.hci.hosts.push(h);
    });
    out.hci.hosts = out.hci.hosts.slice(0, 4);
    out.rfkill = (F.list('/sys/class/rfkill') || []).filter((x) => /^rfkill\d+$/.test(x)).slice(0, 8).map((r) => rfkillOf(F, '/sys/class/rfkill/' + r));
    // debugfs (when mounted): the controller's maker and version; never its keys, lists or addresses
    const mounts = F.text('/proc/mounts', 65536) || '';
    const dm = /^\S+\s+(\S+)\s+debugfs\s/m.exec(mounts);
    out.hci.debugfs = dm ? cut(dm[1], 60) : null;
    if (dm) out.hci.hosts.forEach((h) => {
        if (dm[1].indexOf('/sys/') !== 0) { h.dbg = 'debugfs not under /sys: not read'; return; }
        const d = {};
        ['manufacturer', 'hci_version', 'hci_revision', 'features'].forEach((k) => {
            const t = F.text(dm[1] + '/bluetooth/' + h.name + '/' + k, 512);
            if (t !== null) d[k] = clean(t.trim().replace(/\s+/g, ' '), 160);
        });
        h.dbg = Object.keys(d).length ? d : 'no access';
    });
}
function rfkillOf(F, base) {
    const r = {};
    ['type', 'name', 'state', 'soft', 'hard'].forEach((k) => { const t = F.text(base + '/' + k, 64); if (t !== null) r[k] = cut(t.trim(), 32); });
    return r;
}

/** The serial ports with traffic (/proc/tty/driver/serial, root only) and the tty drivers. */
function serial(F, out) {
    const t = F.text('/proc/tty/driver/serial', 65536);
    out.uart = t === null ? null : t.split('\n').map((l) => {
        const m = /^\s*(\d+):\s*uart:(\S+).*?\btx:(\d+)\s+rx:(\d+)(.*)$/.exec(l);
        if (!m || m[2] === 'unknown') return null;
        const flags = (m[5].match(/\b(RTS|CTS|DTR|DSR|CD|RI|fe:\d+|pe:\d+|brk:\d+|oe:\d+)\b/g) || []).join('|');
        return { port: 'S' + m[1], uart: cut(m[2], 16), tx: +m[3], rx: +m[4], flags: cut(flags, 60) };
    }).filter(Boolean).slice(0, 12);
    const d = F.text('/proc/tty/drivers', 16384);
    out.ttyDrivers = d ? d.split('\n').map((l) => l.trim().split(/\s+/).slice(0, 2).join(' ')).filter((x) => x && /serial|hs|uart|bt|blue|tty[A-Z]/i.test(x)).slice(0, 12) : null;
}

/** Wi-Fi and the P2P links (CarPlay's): driver, bus, PCI id, state; never an address. */
function wifi(F, out) {
    const order = (n) => (/^wlan/.test(n) ? '0' : '1') + n;
    out.wifi = (F.list('/sys/class/net') || []).filter((n) => /^(wlan|p2p|wl)/.test(n)).sort((a, b) => (order(a) < order(b) ? -1 : 1)).slice(0, 8).map((n) => {
        const base = '/sys/class/net/' + n;
        const dev = F.link(base), drv = F.link(base + '/device/driver');
        const v = F.text(base + '/device/vendor', 16), d = F.text(base + '/device/device', 16), op = F.text(base + '/operstate', 16);
        return { name: n, driver: drv ? cut(path.basename(drv), 32) : null, bus: dev ? busOf(dev).kind : null,
            id: v && d ? v.trim().replace(/^0x/, '') + ':' + d.trim().replace(/^0x/, '') : null, oper: op ? op.trim() : null };
    });
}

function files(F, out) {
    out.fw = {};
    FW_DIRS.forEach((d) => { const l = F.list(d); if (l) out.fw[d.replace('/lib/firmware/', '')] = l.filter((x) => !/^\./.test(x)).sort().slice(0, MAX_LIST).map((x) => cut(x, 60)); });
    const w = F.list(WICOME);
    out.wicome = w ? w.sort().slice(0, 40).map((x) => cut(x, 60)) : null;
    const vl = F.list('/var/lib/bluetooth');
    out.bluez = { bins: BINS.filter((b) => F.exists(b)), varLib: vl ? vl.length : null };
    Object.keys(BLUEZ_FILES).forEach((k) => { out.bluez[k] = F.exists(BLUEZ_FILES[k]); });
}

/* ---------------- processes (in steps: the helper's socket stays answered) ---------------- */

function procs(F, ino, out, done) {
    const pids = (F.list('/proc') || []).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b);
    const found = [];
    let i = 0;
    out.procScan = { pids: pids.length, denied: 0, mapsRead: 0 };
    const one = (pid) => {
        const base = '/proc/' + pid;
        const exe = F.link(base + '/exe');
        if (!exe) return;                       // a kernel thread, or gone
        const comm = (F.text(base + '/comm', 64) || '').trim();
        const p = { name: cut(comm, 32), pid: +pid, exe: cut(exe.replace(/ \(deleted\)$/, ''), 80), libs: [], tty: [], dev: [], socks: {} };
        const maps = F.text(base + '/maps', 2097152, true);
        if (maps === null) out.procScan.denied++;
        else {
            out.procScan.mapsRead++;
            const seen = {};
            maps.split('\n').forEach((l) => {
                const k = l.indexOf('/');
                if (k < 0) return;
                const f = l.slice(k);
                if (!/\.so(\.|$)/.test(f) && f.indexOf('/wicome/') < 0) return;
                if (!BT_LIB.test(f)) return;
                const bn = f.indexOf('/wicome/') >= 0 ? 'wicome/' + path.basename(f) : path.basename(f);
                if (!seen[bn]) { seen[bn] = 1; p.libs.push(cut(bn, 48)); }
            });
            p.libs = p.libs.slice(0, MAX_LIBS);
        }
        const fds = F.list(base + '/fd');
        (fds || []).slice(0, 4096).forEach((fd) => {
            const t = F.link(base + '/fd/' + fd);
            if (!t) return;
            if (TTY.test(t)) { if (p.tty.indexOf(t.slice(5)) < 0) p.tty.push(t.slice(5)); } else if (BT_DEV.test(t)) { if (p.dev.indexOf(t.slice(5)) < 0) p.dev.push(t.slice(5)); } else {
                const m = /^socket:\[(\d+)\]$/.exec(t);
                if (m && ino[m[1]]) p.socks[ino[m[1]]] = (p.socks[ino[m[1]]] || 0) + 1;
            }
        });
        const hit = BT_NAME.test(comm) || BT_NAME.test(path.basename(exe)) || p.libs.length || p.dev.length || Object.keys(p.socks).length ||
            (p.tty.length && !/^(getty|agetty|login|sh|bash|systemd)/.test(comm));
        if (hit) found.push(p);
    };
    const step = () => {
        const end = Math.min(pids.length, i + 24);
        for (; i < end; i++) { try { one(pids[i]); } catch (e) { out.procScan.denied++; } }
        if (i < pids.length) { setImmediate(step); return; }
        // the Bluetooth ones first (a stack's library, a Bluetooth socket or device), then by name
        const score = (p) => (p.libs.length ? 4 : 0) + (Object.keys(p.socks).length ? 4 : 0) + (p.dev.length ? 2 : 0) + (p.tty.length ? 1 : 0);
        out.procs = found.sort((a, b) => score(b) - score(a) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.pid - b.pid)).slice(0, MAX_PROCS);
        out.procScan.found = found.length;
        done();
    };
    step();
}

/* ---------------- the system D-Bus ---------------- */

function variantValue(v) { return v && typeof v === 'object' && 'sig' in v ? v.value : v; }
function profileOf(u) {
    const s = String(u || '').toLowerCase();
    if (UUID128[s]) return UUID128[s];
    const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(s);
    return m ? UUID16[m[1]] || null : null;
}
/** GetManagedObjects' a{oa{sa{sv}}} as counts and flags: the adapters (their path is hciN), the devices counted. */
function bluezSummary(objs) {
    const adapters = [], dev = { known: 0, paired: 0, trusted: 0, connected: 0, connectedRandom: 0, connectedPublic: 0, profiles: [], resolved: 0, gattServices: 0 };
    Object.keys(objs || {}).forEach((p) => {
        const ifs = objs[p] || {};
        const names = Object.keys(ifs);
        if (ifs['org.bluez.Adapter1']) {
            const a = ifs['org.bluez.Adapter1'], g = (k) => variantValue(a[k]);
            const roles = g('Roles');
            adapters.push({ path: /^\/org\/bluez\/hci\d+$/.test(p) ? p.slice(11) : 'adapter', powered: g('Powered'), discoverable: g('Discoverable'), pairable: g('Pairable'),
                discovering: g('Discovering'), roles: Array.isArray(roles) ? roles.slice(0, 4).map((r) => cut(r, 16)) : null,
                uuids: Array.isArray(g('UUIDs')) ? g('UUIDs').length : null,
                ifaces: names.filter((n) => /^org\.bluez\./.test(n) && n !== 'org.bluez.Adapter1').map((n) => n.slice(10)).slice(0, 10) });
        }
        if (ifs['org.bluez.Device1']) {
            const d = ifs['org.bluez.Device1'], g = (k) => variantValue(d[k]);
            dev.known++;
            if (g('Paired') === true) dev.paired++;
            if (g('Trusted') === true) dev.trusted++;
            if (g('Connected') === true) {
                dev.connected++;
                if (g('AddressType') === 'random') dev.connectedRandom++; else dev.connectedPublic++;
                if (g('ServicesResolved') === true) dev.resolved++;
                (Array.isArray(g('UUIDs')) ? g('UUIDs') : []).forEach((u) => { const pr = profileOf(u); if (pr && dev.profiles.indexOf(pr) < 0) dev.profiles.push(pr); });
            }
        }
        if (ifs['org.bluez.GattService1']) dev.gattServices++;
    });
    return { adapters: adapters.slice(0, 4), devices: dev };
}

function busProbe(opts, out, done) {
    const paths = opts.busPaths || dbus.systemBusPaths();
    const F = opts.F;
    const sockPath = paths.find((p) => { try { return fs.statSync(p).isSocket(); } catch (e) { return false; } });
    out.dbus = { socket: sockPath || null, err: null, names: null, wellKnown: [], bt: [], bluez: null };
    if (!sockPath) { out.dbus.err = 'no system bus socket'; done(); return; }
    let finished = false;
    // a bus that comes after the time is up is closed too (never left open)
    const end = (bus) => { if (bus) bus.close(); if (finished) return; finished = true; clearTimeout(guard); done(); };
    // the whole bus part within its time, whatever answers
    const guard = setTimeout(() => { out.dbus.err = out.dbus.err || 'bus part over its time'; end(null); }, (opts.timeoutMs || 3000) * 4);
    dbus.connect({ path: sockPath, timeoutMs: opts.timeoutMs || 3000 }, (err, bus) => {
        if (err) { out.dbus.err = cut(err.message, 120); end(null); return; }
        if (finished) { bus.close(); return; }
        const D = { path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', dest: 'org.freedesktop.DBus' };
        const ask = (member, sig, args, cb) => bus.call(Object.assign({}, D, { member, sig, args }), cb);
        ask('ListNames', '', [], (e1, b1) => {
            if (e1) { out.dbus.err = cut(e1.message, 120); end(bus); return; }
            const all = Array.isArray(b1 && b1[0]) ? b1[0] : [];
            const wk = all.filter((n) => n[0] !== ':').sort();
            out.dbus.names = all.length;
            out.dbus.wellKnown = wk.slice(0, MAX_NAMES).map((n) => cut(n, 80));
            ask('ListActivatableNames', '', [], (e2, b2) => {
                const act = !e2 && Array.isArray(b2 && b2[0]) ? b2[0] : [];
                const btNames = wk.filter((n) => BT_BUS_NAME.test(n)).slice(0, 12);
                const bluezUp = wk.indexOf('org.bluez') >= 0;
                out.dbus.bluez = { running: bluezUp, activatable: act.indexOf('org.bluez') >= 0, owner: null, err: null, adapters: null, devices: null };
                let k = 0;
                const nextName = () => {
                    if (k >= btNames.length) { askBluez(); return; }
                    const n = btNames[k++];
                    ask('GetNameOwner', 's', [n], (e3, b3) => {
                        const uniq = !e3 && b3 ? b3[0] : null;
                        if (!uniq) { out.dbus.bt.push({ name: n, pid: null, comm: null }); nextName(); return; }
                        ask('GetConnectionUnixProcessID', 's', [uniq], (e4, b4) => {
                            const pid = !e4 && b4 ? b4[0] : null;
                            const comm = pid ? (F.text('/proc/' + pid + '/comm', 64) || '').trim() || null : null;
                            out.dbus.bt.push({ name: n, pid, comm: comm ? cut(comm, 32) : null, unique: n === 'org.bluez' ? uniq : undefined });
                            nextName();
                        });
                    });
                };
                const askBluez = () => {
                    const z = out.dbus.bt.find((x) => x.name === 'org.bluez');
                    const uniq = z ? z.unique : null;
                    out.dbus.bt.forEach((x) => { delete x.unique; });
                    if (!bluezUp || !uniq) { end(bus); return; }
                    out.dbus.bluez.owner = { pid: z.pid, comm: z.comm };
                    // to the unique name it runs under (never the well-known one: nothing gets started)
                    bus.call({ path: '/', iface: 'org.freedesktop.DBus.ObjectManager', member: 'GetManagedObjects', dest: uniq }, (e5, b5) => {
                        if (e5) { out.dbus.bluez.err = cut(e5.message, 120); end(bus); return; }
                        const s = bluezSummary(b5 && b5[0]);
                        out.dbus.bluez.adapters = s.adapters;
                        out.dbus.bluez.devices = s.devices;
                        end(bus);
                    });
                };
                nextName();
            });
        });
    });
}

/* ---------------- the verdict ---------------- */

function verdict(out) {
    const procs = out.procs || [];
    const bluezProc = procs.find((p) => p.name === 'bluetoothd' || /\/bluetoothd$/.test(p.exe));
    const bluezBus = !!(out.dbus && out.dbus.bluez && out.dbus.bluez.running);
    const hosts = (out.hci && out.hci.hosts) || [];
    const pal = procs.filter((p) => p.libs.some((l) => /pal_bt/.test(l)));
    const ttyHolders = procs.filter((p) => p.tty.length);
    let stack;
    if (bluezProc || bluezBus) stack = 'bluez';
    else if (hosts.length) stack = 'kernel-hci';
    else if (pal.length || ttyHolders.length) stack = 'vendor';
    else stack = 'none-found';
    const ad = bluezBus && out.dbus.bluez.adapters && out.dbus.bluez.adapters[0];
    let central;
    if (stack === 'bluez' && ad) central = ad.powered === true ? (ad.roles ? (ad.roles.indexOf('central') >= 0 ? 'bluez-dbus' : 'bluez-no-central-role') : 'bluez-dbus?') : 'bluez-off';
    else if (stack === 'bluez') central = 'bluez-unasked';
    else if (stack === 'kernel-hci') central = 'raw-hci-only';
    else if (stack === 'vendor') central = 'vendor-only';
    else central = 'unknown';
    const w = (out.wifi || []).find((x) => /^wlan/.test(x.name)) || {};
    const comboWifi = /dhd|brcm|bcm/i.test(w.driver || '') || /4359/.test(w.id || '') || !!(out.fw && out.fw['bcm/4359']);
    const h = hosts[0];
    let sameChip;
    if (h && h.bus === 'usb') sameChip = 'unlikely';
    else if (h && comboWifi && (h.bus === 'uart' || h.bus === 'sdio' || h.bus === 'pci')) sameChip = 'likely';
    else if (!h && comboWifi && ttyHolders.length) sameChip = 'likely-vendor-uart';
    else sameChip = 'unknown';
    const p2p = (out.wifi || []).filter((x) => /^p2p/.test(x.name) && x.oper === 'up').map((x) => x.name);
    return { stack, central, sameChip, bluezPid: bluezProc ? bluezProc.pid : null, palBy: pal.slice(0, 4).map((p) => p.name + ' ' + p.pid), ttyBy: ttyHolders.slice(0, 4).map((p) => p.name + ' ' + p.tty.join('+')), carplayP2p: p2p };
}

/* ---------------- the run ---------------- */

/** One probe; cb(result) once, within about 4 x timeoutMs + the process scan; never throws. */
function run(opts, cb) {
    const o = Object.assign({ root: '', timeoutMs: 3000 }, opts || {});
    const F = Fs(o.root);
    o.F = F;
    const t0 = Date.now();
    const out = { v: SCHEMA, at: t0, ms: 0, errors: [] };
    let called = false;
    const finish = () => {
        if (called) return;
        called = true;
        try { out.verdict = verdict(out); } catch (e) { out.errors.push('verdict: ' + cut(e.message, 100)); }
        out.ms = Date.now() - t0;
        cb(out);
    };
    const part = (name, fn) => { try { fn(); } catch (e) { out.errors.push(name + ': ' + cut(e.message, 100)); } };
    let ino = {};
    part('kernel', () => kernel(F, out));
    part('sockets', () => { ino = btSockets(F, out); });
    part('sysfs', () => sysfs(F, out));
    part('serial', () => serial(F, out));
    part('wifi', () => wifi(F, out));
    part('files', () => files(F, out));
    try {
        procs(F, ino, out, () => {
            try { busProbe(o, out, finish); } catch (e) { out.errors.push('dbus: ' + cut(e.message, 100)); finish(); }
        });
    } catch (e) { out.errors.push('procs: ' + cut(e.message, 100)); finish(); }
}

/** One line for the journal (no address, no name). */
function summary(r) {
    if (!r || !r.verdict) return 'bt probe: no result';
    const v = r.verdict, h = r.hci && r.hci.hosts && r.hci.hosts[0];
    const z = r.dbus && r.dbus.bluez;
    return 'bt probe: stack ' + v.stack + ' · central ' + v.central + ' · same chip ' + v.sameChip +
        ' · hci ' + (h ? h.name + ' ' + h.bus + (h.driver ? ' ' + h.driver : '') + ' links ' + r.hci.links : (r.hci && r.hci.present ? 'none' : 'no class')) +
        ' · dbus ' + (r.dbus ? (r.dbus.err ? 'err ' + r.dbus.err : r.dbus.names + ' names, bluez ' + (z && z.running ? 'running' : z && z.activatable ? 'activatable' : 'no')) : '-') +
        (z && z.devices ? ' · devices ' + z.devices.connected + ' connected (' + z.devices.profiles.join('+') + ')' : '') +
        (v.palBy.length ? ' · libpal_bt in ' + v.palBy.join(', ') : '') + ' · ' + r.ms + ' ms';
}

module.exports = { run, summary, bluezSummary, verdict, profileOf, busOf, clean, SCHEMA };
