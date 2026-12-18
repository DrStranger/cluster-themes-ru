'use strict';
/**
 * bt_probe_check.js - checks the root helper's Bluetooth probe (tools/carplay-mirror/bt_probe.js, dbus_lite.js, its
 * wiring in probe.js) and the app's lines of it (shared/mirror_probe.js btState / btLine / btLines / btLog):
 *
 *   node tools/bt_probe_check.js [--verbose]
 *
 * On a fake head unit (a /proc and /sys tree in a temporary folder) and a fake system D-Bus (a unix socket that speaks
 * the wire protocol): BlueZ on a UART controller beside a Broadcom Wi-Fi; a vendor stack (libpal_bt.so, a raw UART, no
 * kernel HCI) with org.bluez only activatable; no bus; a bus that never answers; a refused auth; garbage. And:
 *   - read only: dbus_lite refuses every member but its fixed list before a byte goes out, every call carries
 *     NO_AUTO_START, BlueZ is asked only when it runs and only by its unique name, and never anything on a vendor bus;
 *     the probe reads nothing outside /proc and /sys (not a /dev node, not /etc), and its files hold no write, no
 *     child process, no socket of their own but the bus's;
 *   - private: no address (in any form), no device name or alias, no device path, no link key, no name of a
 *     /var/lib/bluetooth entry in the result, the journal line or the app's lines and log;
 *   - bounded: the result is small, the probe ends within its time when the bus is silent;
 *   - the wire: the test's own marshaller and dbus_lite's reader agree on every type the probe meets;
 *   - probe.js 0.3.0 as a process (MIRROR_RUN / MIRROR_VAR in the temporary folder): {"op":"bt"} starts one, a second
 *     within 10 s is "fresh", the status and bt-last.json carry it, the journal has its line.
 * One line per check ("ok", "FAIL"), exit 1 on any failure. Node 8.16.2 or later; core modules only.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HELPER = path.join(ROOT, 'tools', 'carplay-mirror');
const dbus = require(path.join(HELPER, 'dbus_lite.js'));
const bt = require(path.join(HELPER, 'bt_probe.js'));
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-probe-'));

let passed = 0, failed = 0;
function ok(cond, what, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + what); return; }
    failed++;
    console.log('FAIL ' + what + (detail !== undefined ? '  [' + String(detail).slice(0, 600) + ']' : ''));
}

/* ---------------- the test's own D-Bus marshaller (to answer as a bus would) ---------------- */

const ALIGN = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, h: 4, v: 1, a: 4, '(': 8, '{': 8 };
class W {
    constructor() { this.b = []; this.n = 0; }
    put(buf) { this.b.push(buf); this.n += buf.length; }
    pad(k) { const p = (k - (this.n % k)) % k; if (p) this.put(Buffer.alloc(p)); }
    buf() { return Buffer.concat(this.b, this.n); }
}
/** One complete type at sig[i]: its end. */
function typeEnd(sig, i) {
    const c = sig[i];
    if (c === 'a') return typeEnd(sig, i + 1);
    if (c === '(' || c === '{') { let j = i + 1; const close = c === '(' ? ')' : '}'; while (sig[j] !== close) j = typeEnd(sig, j); return j + 1; }
    return i + 1;
}
function put(w, sig, v) {
    const c = sig[0];
    w.pad(ALIGN[c]);
    let b;
    switch (c) {
        case 'y': w.put(Buffer.from([v])); return;
        case 'b': b = Buffer.alloc(4); b.writeUInt32LE(v ? 1 : 0, 0); w.put(b); return;
        case 'n': b = Buffer.alloc(2); b.writeInt16LE(v, 0); w.put(b); return;
        case 'q': b = Buffer.alloc(2); b.writeUInt16LE(v, 0); w.put(b); return;
        case 'i': b = Buffer.alloc(4); b.writeInt32LE(v, 0); w.put(b); return;
        case 'u': case 'h': b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); w.put(b); return;
        case 'x': case 't': {
            b = Buffer.alloc(8);
            const hi = Math.floor(v / 4294967296), lo = v - hi * 4294967296;
            b.writeUInt32LE(lo >>> 0, 0);
            if (c === 'x') b.writeInt32LE(hi, 4); else b.writeUInt32LE(hi >>> 0, 4);
            w.put(b); return;
        }
        case 'd': b = Buffer.alloc(8); b.writeDoubleLE(v, 0); w.put(b); return;
        case 's': case 'o': { const s = Buffer.from(v, 'utf8'); b = Buffer.alloc(4); b.writeUInt32LE(s.length, 0); w.put(b); w.put(s); w.put(Buffer.alloc(1)); return; }
        case 'g': { const s = Buffer.from(v, 'ascii'); w.put(Buffer.from([s.length])); w.put(s); w.put(Buffer.alloc(1)); return; }
        case 'v': put(w, 'g', v[0]); put(w, v[0], v[1]); return;
        case 'a': {
            const el = sig.slice(1, typeEnd(sig, 1));
            const lenAt = w.n;
            b = Buffer.alloc(4); w.put(b);
            w.pad(ALIGN[el[0]]);
            const start = w.n;
            if (el[0] === '{') {
                const ks = el.slice(1, typeEnd(el, 1)), vs = el.slice(1 + ks.length, el.length - 1);
                Object.keys(v).forEach((k) => { w.pad(8); put(w, ks, ks === 'q' || ks === 'u' || ks === 'y' ? +k : k); put(w, vs, v[k]); });
            } else v.forEach((x) => put(w, el, x));
            b.writeUInt32LE(w.n - start, 0);
            void lenAt;
            return;
        }
        case '(': {
            let j = 1, k = 0;
            while (sig[j] !== ')') { const e = typeEnd(sig, j); put(w, sig.slice(j, e), v[k++]); j = e; }
            return;
        }
        default: throw new Error('test marshaller: ' + c);
    }
}
function splitSig(sig) { const out = []; let i = 0; while (i < sig.length) { const e = typeEnd(sig, i); out.push(sig.slice(i, e)); i = e; } return out; }
let srvSerial = 1000;
/** A whole message from the bus: type 2 (return), 3 (error) or 4 (signal). */
function message(type, o) {
    const body = new W();
    splitSig(o.sig || '').forEach((t, k) => put(body, t, o.args[k]));
    const bb = body.buf();
    const fields = [];
    if (o.path) fields.push([1, ['o', o.path]]);
    if (o.iface) fields.push([2, ['s', o.iface]]);
    if (o.member) fields.push([3, ['s', o.member]]);
    if (o.error) fields.push([4, ['s', o.error]]);
    if (o.reply) fields.push([5, ['u', o.reply]]);
    if (o.dest) fields.push([6, ['s', o.dest]]);
    fields.push([7, ['s', 'org.freedesktop.DBus']]);
    if (o.sig) fields.push([8, ['g', o.sig]]);
    const h = new W();
    h.put(Buffer.from([0x6c, type, 0, 1]));
    const n = Buffer.alloc(8); n.writeUInt32LE(bb.length, 0); n.writeUInt32LE(++srvSerial, 4); h.put(n);
    put(h, 'a(yv)', fields);
    h.pad(8);
    h.put(bb);
    return h.buf();
}

/* ---------------- a fake system bus ---------------- */

/**
 * answer(call) -> { sig, args } | { error, text } | 'silent'; the bus records every call (member, iface, path, dest,
 * flags). opts: { auth: 'ok' | 'reject', garbage: true }.
 */
function fakeBus(sockPath, answer, opts) {
    const o = opts || {};
    const calls = [];
    const server = net.createServer((sock) => {
        let phase = 'auth', text = '', buf = Buffer.alloc(0);
        sock.on('error', () => {});
        sock.on('data', (d) => {
            if (phase === 'auth') {
                text += d.toString('latin1');
                if (text.indexOf('BEGIN\r\n') >= 0) {
                    const rest = Buffer.from(text.slice(text.indexOf('BEGIN\r\n') + 7), 'latin1');
                    phase = 'open';
                    if (o.garbage) { sock.write(Buffer.from('ffffffffffffffffffffffffffffffff', 'hex')); return; }
                    d = rest;
                    if (!d.length) return;
                } else {
                    if (/AUTH EXTERNAL [0-9a-f]+\r\n/.test(text) && text.indexOf('OK') < 0 && !sock.authed) {
                        sock.authed = true;
                        sock.write(o.auth === 'reject' ? 'REJECTED EXTERNAL\r\n' : 'OK 0123456789abcdef0123456789abcdef\r\n');
                    }
                    return;
                }
            }
            buf = Buffer.concat([buf, d]);
            for (;;) {
                const n = dbus.messageLength(buf);
                if (!n) break;
                const m = dbus.decode(buf.slice(0, n));
                buf = buf.slice(n);
                calls.push({ member: m.member, iface: m.iface, path: m.path, dest: m.dest, flags: m.flags, body: m.body });
                if (m.member === 'Hello') {
                    sock.write(message(2, { reply: m.serial, dest: ':1.99', sig: 's', args: [':1.99'] }));
                    sock.write(message(4, { path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'NameAcquired', dest: ':1.99', sig: 's', args: [':1.99'] }));
                    continue;
                }
                const a = answer(m);
                if (a === 'silent') continue;
                if (a && a.error) sock.write(message(3, { reply: m.serial, dest: ':1.99', error: a.error, sig: 's', args: [a.text || 'no'] }));
                else sock.write(message(2, { reply: m.serial, dest: ':1.99', sig: (a && a.sig) || '', args: (a && a.args) || [] }));
            }
        });
    });
    return new Promise((res) => server.listen(sockPath, () => res({ server, calls, close: () => new Promise((r) => server.close(() => r())) })));
}

/* ---------------- a fake head unit ---------------- */

const MAC1 = 'AA:BB:CC:DD:EE:01', MAC2 = '11:22:33:44:55:66', MAC3 = '77:88:99:AA:BB:CC';
const SECRETS = [MAC1, MAC2, MAC3, MAC1.replace(/:/g, '_'), MAC2.replace(/:/g, '_'), MAC3.replace(/:/g, '_'), 'Owner Phone', 'BMW 12345', 'RaceBox Mini S 1234',
    '0123456789abcdef0123456789abcdef', 'dev_', 'secret-link-key'];

/** mkdir -p (Node 8 has no recursive mkdir). */
function mkdirp(d) {
    if (fs.existsSync(d)) return;
    mkdirp(path.dirname(d));
    try { fs.mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}
function mk(root, rel, content) {
    const f = path.join(root, rel);
    mkdirp(path.dirname(f));
    if (content !== undefined) fs.writeFileSync(f, content);
}
function ln(root, rel, target) {
    const f = path.join(root, rel);
    mkdirp(path.dirname(f));
    fs.symlinkSync(target, f);
}
function proc(root, pid, comm, exe, maps, fds) {
    mk(root, 'proc/' + pid + '/comm', comm + '\n');
    if (exe) ln(root, 'proc/' + pid + '/exe', exe);
    mk(root, 'proc/' + pid + '/maps', (maps || []).map((l, i) => '7f000000' + i + '000-7f000000' + i + 'fff r-xp 00000000 b3:02 ' + (100 + i) + '    ' + l).join('\n') + '\n');
    mkdirp(path.join(root, 'proc', String(pid), 'fd'));
    (fds || []).forEach((t, i) => ln(root, 'proc/' + pid + '/fd/' + i, t));
}
const NET_HDR = 'sk               RefCnt Rmem   Wmem   User   Inode  Parent\n';
const sockRow = (ino) => 'ffff8800aabbcc00 2      0      0      0      ' + ino + '   0\n';

/** The head unit as BlueZ on a UART controller beside a Broadcom PCIe Wi-Fi (an assumption to test with, not a fact). */
function treeBluez(root) {
    mk(root, 'proc/version', 'Linux version 4.14.198-apl (builder@build) (gcc version 7.3.0) #1 SMP PREEMPT\n');
    mk(root, 'proc/modules', 'bluetooth 409600 12 hci_uart,btbcm,bnep,rfcomm, Live 0x0\nhci_uart 94208 0 - Live 0x0\nbtbcm 16384 1 hci_uart, Live 0x0\nrfcomm 65536 4 - Live 0x0\nbnep 20480 2 - Live 0x0\nbcmdhd 1200000 0 - Live 0x0\nbtrfs 1 0 - Live 0x0\nsnd 1 0 - Live 0x0\n');
    mk(root, 'proc/net/protocols', 'protocol  size sockets  memory press maxhdr  slab module     cl co di\nRFCOMM     840      1      -1   NI       0   no   rfcomm      n  n  n\nL2CAP      824      3      -1   NI       0   no   bluetooth   n  n  n\nHCI        888      2      -1   NI       0   no   bluetooth   n  n  n\nTCP       2112     40    1024   no     320   yes  kernel      y  y  y\n');
    mk(root, 'proc/net/hci', NET_HDR + sockRow(1001) + sockRow(1002));
    mk(root, 'proc/net/l2cap', NET_HDR + sockRow(2001) + sockRow(2002));
    mk(root, 'proc/net/rfcomm', NET_HDR + sockRow(3001));
    mk(root, 'proc/net/sco', NET_HDR);
    mk(root, 'proc/config.gz', zlib.gzipSync('CONFIG_BT=y\nCONFIG_BT_BREDR=y\nCONFIG_BT_LE=y\nCONFIG_BT_HCIUART=m\nCONFIG_BT_HCIUART_BCM=y\nCONFIG_BTRFS_FS=y\nCONFIG_BTT=y\n# CONFIG_BT_HIDP is not set\n'));
    mk(root, 'proc/mounts', 'sysfs /sys sysfs rw 0 0\ndebugfs /sys/kernel/debug debugfs rw,relatime 0 0\n');
    mk(root, 'proc/tty/driver/serial', 'serinfo:1.0 driver revision:\n0: uart:16550A mmio:0x91524000 irq:4 tx:1234 rx:0 RTS|DTR\n1: uart:unknown port:00000000 irq:0\n2: uart:16550A mmio:0x91526000 irq:5 tx:4423411 rx:9123441 RTS|CTS|DTR|DSR\n');
    mk(root, 'proc/tty/drivers', '/dev/tty             /dev/tty        5       0 system:/dev/tty\nserial               /dev/ttyS       4 64-111 serial\npty_slave            /dev/pts      136 0-1048575 pty:slave\n');
    const dev = 'sys/devices/pci0000:00/0000:00:18.2/dw-apb-uart.10/serial0/serial0-0';
    ln(root, dev + '/driver', '../../../../../../bus/serial/drivers/hci_uart_bcm');
    mk(root, dev + '/bluetooth/hci0/uevent', 'DEVTYPE=host\n');
    ln(root, dev + '/bluetooth/hci0/device', '../../../serial0-0');
    mk(root, dev + '/bluetooth/hci0/name', 'BMW 12345\n');         // never read: not in the allowlist
    ['type:bluetooth', 'name:hci0', 'state:1', 'soft:0', 'hard:0'].forEach((kv) => { const x = kv.split(':'); mk(root, dev + '/bluetooth/hci0/rfkill0/' + x[0], x[1] + '\n'); });
    ln(root, 'sys/class/bluetooth/hci0', '../../' + dev.slice(4) + '/bluetooth/hci0');
    ln(root, 'sys/class/bluetooth/hci0:11', '../../' + dev.slice(4) + '/bluetooth/hci0/hci0:11');
    ln(root, 'sys/class/bluetooth/hci0:12', '../../' + dev.slice(4) + '/bluetooth/hci0/hci0:12');
    ln(root, 'sys/class/rfkill/rfkill0', '../../' + dev.slice(4) + '/bluetooth/hci0/rfkill0');
    ['type:wlan', 'name:phy0', 'state:1', 'soft:0', 'hard:0'].forEach((kv) => { const x = kv.split(':'); mk(root, 'sys/devices/virtual/rfkill1/' + x[0], x[1] + '\n'); });
    ln(root, 'sys/class/rfkill/rfkill1', '../../devices/virtual/rfkill1');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/manufacturer', '15\n');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/hci_version', '9\n');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/hci_revision', '4096\n');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/features', '0: 0xbf 0xfe 0xcf 0xfe 0xdb 0xff 0x7b 0x87\nLE: 0xff 0x49 0x01 0x00 0x00 0x00 0x00 0x00\n');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/link_keys', MAC2 + ' 3 secret-link-key 4\n');
    mk(root, 'sys/kernel/debug/bluetooth/hci0/identity', MAC1 + ' (type 0)\n');
    wifiTree(root);
    mk(root, 'lib/firmware/bcm/4359/rtecdc.bin', 'x');
    mk(root, 'lib/firmware/bcm/4359/nvram.txt', 'x');
    mk(root, 'lib/firmware/bcm/4359/BCM4359C0.hcd', 'x');
    mk(root, 'usr/lib/wicome/libpal_bt.so', 'x');
    mk(root, 'usr/lib/wicome/libpal_wifi.so', 'x');
    mk(root, 'usr/libexec/bluetooth/bluetoothd', 'x');
    mk(root, 'usr/bin/bluetoothctl', 'x');
    mk(root, 'etc/bluetooth/main.conf', '[General]\nName = BMW 12345\n');
    mk(root, 'usr/share/dbus-1/system-services/org.bluez.service', 'x');
    mkdirp(path.join(root, 'var/lib/bluetooth', MAC1, MAC2));
    proc(root, 1, 'systemd', '/lib/systemd/systemd', ['/lib/libc-2.27.so', '/lib/libsystemd.so.0']);
    proc(root, 512, 'bluetoothd', '/usr/libexec/bluetooth/bluetoothd', ['/lib/libc-2.27.so', '/usr/lib/libdbus-1.so.3'], ['socket:[1001]', 'socket:[1002]', '/dev/rfkill', 'socket:[555]']);
    proc(root, 707, 'connhelper', '/usr/bin/connhelper', ['/lib/libc-2.27.so', '/usr/lib/wicome/libpal_bt.so', '/usr/lib/wicome/libpal_wifi.so', '/usr/lib/libbluetooth.so.3'], ['socket:[2001]', 'socket:[3001]', 'pipe:[9]']);
    proc(root, 800, 'btattach', '/usr/bin/btattach', ['/lib/libc-2.27.so'], ['/dev/ttyS2']);
    proc(root, 900, 'node', '/usr/bin/node', ['/lib/libc-2.27.so', '/usr/lib/libstdc++.so.6'], ['/dev/tty', '/dev/null', 'socket:[777]']);
    proc(root, 901, 'getty', '/sbin/agetty', ['/lib/libc-2.27.so'], ['/dev/ttyS0']);
    mkdirp(path.join(root, 'proc', '2'));         // a kernel thread: no exe
    mk(root, 'proc/2/comm', 'kthreadd\n');
}
function wifiTree(root) {
    const pci = 'sys/devices/pci0000:00/0000:00:13.0/0000:01:00.0';
    mk(root, pci + '/vendor', '0x14e4\n');
    mk(root, pci + '/device', '0x4359\n');
    ln(root, pci + '/driver', '../../../../bus/pci/drivers/bcmdhd');
    ['wlan0', 'p2p-wlan0-0', 'p2p-wlan0-1'].forEach((n, i) => {
        mk(root, pci + '/net/' + n + '/operstate', (i === 2 ? 'down' : 'up') + '\n');
        mk(root, pci + '/net/' + n + '/address', MAC3.toLowerCase() + '\n');      // never read
        ln(root, pci + '/net/' + n + '/device', '../../../0000:01:00.0');
        ln(root, 'sys/class/net/' + n, '../../' + pci.slice(4) + '/net/' + n);
    });
    mk(root, 'sys/devices/virtual/net/lo/operstate', 'unknown\n');
    ln(root, 'sys/class/net/lo', '../../devices/virtual/net/lo');
}
/** A vendor stack: no kernel HCI, connhelper with libpal_bt.so on the raw UART; org.bluez only activatable. */
function treeVendor(root) {
    mk(root, 'proc/version', 'Linux version 4.14.198-apl (builder@build) #1 SMP\n');
    mk(root, 'proc/modules', 'bcmdhd 1200000 0 - Live 0x0\nsnd 1 0 - Live 0x0\n');
    mk(root, 'proc/net/protocols', 'protocol  size sockets  memory press maxhdr  slab module     cl co di\nTCP       2112     40    1024   no     320   yes  kernel      y  y  y\n');
    mk(root, 'proc/mounts', 'sysfs /sys sysfs rw 0 0\n');
    mk(root, 'proc/tty/driver/serial', 'serinfo:1.0 driver revision:\n2: uart:16550A mmio:0x91526000 irq:5 tx:4423411 rx:9123441 RTS|CTS|DTR|DSR\n');
    wifiTree(root);
    mk(root, 'usr/lib/wicome/libpal_bt.so', 'x');
    proc(root, 1, 'systemd', '/lib/systemd/systemd', ['/lib/libc-2.27.so']);
    proc(root, 707, 'connhelper', '/usr/bin/connhelper', ['/lib/libc-2.27.so', '/usr/lib/wicome/libpal_bt.so'], ['/dev/ttyS2', 'socket:[5]']);
    proc(root, 708, 'iap2d', '/usr/bin/iap2d', ['/lib/libc-2.27.so'], []);
}

/* ---------------- the buses' answers ---------------- */

const UUID = (x) => '0000' + x + '-0000-1000-8000-00805f9b34fb';
function bluezObjects() {
    const v = (sig, x) => [sig, x];
    return {
        '/org/bluez': { 'org.bluez.AgentManager1': {}, 'org.bluez.ProfileManager1': {} },
        '/org/bluez/hci0': {
            'org.freedesktop.DBus.Introspectable': {},
            'org.bluez.Adapter1': { Address: v('s', MAC1), AddressType: v('s', 'public'), Name: v('s', 'BMW 12345'), Alias: v('s', 'BMW 12345'), Class: v('u', 0x200408),
                Powered: v('b', true), Discoverable: v('b', false), DiscoverableTimeout: v('u', 180), Pairable: v('b', false), Discovering: v('b', false),
                UUIDs: v('as', [UUID('1801'), UUID('111f'), UUID('110a')]), Modalias: v('s', 'usb:v1D6Bp0246d0537'), Roles: v('as', ['central', 'peripheral']) },
            'org.bluez.GattManager1': {}, 'org.bluez.LEAdvertisingManager1': { ActiveInstances: v('y', 0), SupportedInstances: v('y', 5), SupportedIncludes: v('as', ['tx-power']) },
            'org.bluez.Media1': {},
        },
        ['/org/bluez/hci0/dev_' + MAC2.replace(/:/g, '_')]: {
            'org.bluez.Device1': { Address: v('s', MAC2), AddressType: v('s', 'public'), Name: v('s', 'Owner Phone'), Alias: v('s', 'Owner Phone'), Class: v('u', 0x7a020c),
                Paired: v('b', true), Trusted: v('b', true), Blocked: v('b', false), Connected: v('b', true), ServicesResolved: v('b', true), RSSI: v('n', -60), TxPower: v('n', 4),
                UUIDs: v('as', ['00000000-deca-fade-deca-deafdecacaff', UUID('111f'), UUID('110a'), UUID('110e')]),
                ManufacturerData: v('a{qv}', { 76: ['ay', [1, 2, 3]] }), Adapter: v('o', '/org/bluez/hci0'), Seen: v('t', 1795973991123), Weight: v('d', 1.5), Off: v('x', -5) },
            'org.freedesktop.DBus.Properties': {},
        },
        ['/org/bluez/hci0/dev_' + MAC2.replace(/:/g, '_') + '/service0010']: { 'org.bluez.GattService1': { UUID: v('s', UUID('1801')), Primary: v('b', true) } },
        ['/org/bluez/hci0/dev_' + MAC3.replace(/:/g, '_')]: {
            'org.bluez.Device1': { Address: v('s', MAC3), AddressType: v('s', 'random'), Name: v('s', 'RaceBox Mini S 1234'), Paired: v('b', false), Connected: v('b', false),
                UUIDs: v('as', ['6e400001-b5a3-f393-e0a9-e50e24dcca9e']) },
        },
    };
}
function answerBluez(m) {
    if (m.member === 'ListNames') return { sig: 'as', args: [[':1.0', ':1.7', ':1.9', 'org.freedesktop.DBus', 'org.bluez', 'org.ofono', 'org.freedesktop.systemd1', 'com.example.connhelper']] };
    if (m.member === 'ListActivatableNames') return { sig: 'as', args: [['org.freedesktop.DBus', 'org.bluez', 'org.freedesktop.systemd1']] };
    if (m.member === 'GetNameOwner') {
        const own = { 'org.bluez': ':1.7', 'org.ofono': ':1.9', 'com.example.connhelper': ':1.0' }[m.body[0]];
        return own ? { sig: 's', args: [own] } : { error: 'org.freedesktop.DBus.Error.NameHasNoOwner', text: 'no owner' };
    }
    if (m.member === 'GetConnectionUnixProcessID') return { sig: 'u', args: [{ ':1.7': 512, ':1.9': 99999, ':1.0': 707 }[m.body[0]] || 0] };
    if (m.member === 'GetManagedObjects') return { sig: 'a{oa{sa{sv}}}', args: [bluezObjects()] };
    return { error: 'org.freedesktop.DBus.Error.UnknownMethod', text: 'no ' + m.member };
}
function answerVendor(m) {
    if (m.member === 'ListNames') return { sig: 'as', args: [[':1.0', ':1.3', 'org.freedesktop.DBus', 'org.freedesktop.systemd1', 'com.example.connhelper']] };
    if (m.member === 'ListActivatableNames') return { sig: 'as', args: [['org.freedesktop.DBus', 'org.bluez']] };
    if (m.member === 'GetNameOwner') return m.body[0] === 'com.example.connhelper' ? { sig: 's', args: [':1.3'] } : { error: 'org.freedesktop.DBus.Error.NameHasNoOwner', text: 'no' };
    if (m.member === 'GetConnectionUnixProcessID') return { sig: 'u', args: [707] };
    return { error: 'org.freedesktop.DBus.Error.UnknownMethod', text: 'no ' + m.member };
}

const runProbe = (o) => new Promise((res) => bt.run(o, res));
const leaks = (text) => SECRETS.filter((s) => text.indexOf(s) >= 0 || text.toLowerCase().indexOf(s.toLowerCase()) >= 0);

/* ---------------- the checks ---------------- */

function wireChecks() {
    // the read-only list, exactly
    ok(JSON.stringify(dbus.READ_ONLY) === JSON.stringify({ 'org.freedesktop.DBus': ['Hello', 'ListNames', 'ListActivatableNames', 'GetNameOwner', 'GetConnectionUnixProcessID'],
        'org.freedesktop.DBus.ObjectManager': ['GetManagedObjects'] }), 'dbus_lite: the read-only list is the bus daemon\'s five questions and GetManagedObjects', JSON.stringify(dbus.READ_ONLY));
    const refused = [['org.bluez.Adapter1', 'StartDiscovery'], ['org.bluez.Adapter1', 'SetDiscoveryFilter'], ['org.bluez.Adapter1', 'RemoveDevice'], ['org.bluez.Device1', 'Connect'],
        ['org.bluez.Device1', 'Pair'], ['org.bluez.Device1', 'ConnectProfile'], ['org.bluez.GattCharacteristic1', 'StartNotify'], ['org.bluez.GattCharacteristic1', 'WriteValue'],
        ['org.bluez.AgentManager1', 'RegisterAgent'], ['org.bluez.LEAdvertisingManager1', 'RegisterAdvertisement'], ['org.freedesktop.DBus.Properties', 'Set'],
        ['org.freedesktop.DBus.Properties', 'Get'], ['org.freedesktop.DBus', 'RequestName'], ['org.freedesktop.DBus', 'StartServiceByName'], ['org.freedesktop.DBus', 'AddMatch'],
        ['org.freedesktop.DBus', 'UpdateActivationEnvironment'], ['org.freedesktop.systemd1.Manager', 'StartUnit'], ['org.freedesktop.DBus.Introspectable', 'Introspect']];
    const through = refused.filter((x) => { try { dbus.encodeCall({ path: '/', iface: x[0], member: x[1], dest: 'org.bluez' }); return true; } catch (e) { return !/not a read-only call/.test(e.message); } });
    ok(!through.length, 'dbus_lite: ' + refused.length + ' members that change or start something (StartDiscovery, Connect, Pair, WriteValue, Properties.Set, StartServiceByName...) are refused before encoding', through.map((x) => x.join('.')).join(', '));
    const calls = [['org.freedesktop.DBus', 'Hello', '', []], ['org.freedesktop.DBus', 'GetNameOwner', 's', ['org.bluez']], ['org.freedesktop.DBus', 'GetConnectionUnixProcessID', 's', [':1.7']],
        ['org.freedesktop.DBus.ObjectManager', 'GetManagedObjects', '', []]];
    const enc = calls.map((c) => dbus.encodeCall({ path: '/org/freedesktop/DBus', iface: c[0], member: c[1], dest: ':1.7', sig: c[2], args: c[3] }));
    ok(enc.every((e) => (e.buf[2] & dbus.FLAG_NO_AUTO_START) && e.buf[1] === 1 && e.buf[0] === 0x6c), 'dbus_lite: every call is a METHOD_CALL with NO_AUTO_START', enc.map((e) => e.buf[2]).join(' '));
    const back = enc.map((e) => dbus.decode(e.buf));
    ok(back[1].member === 'GetNameOwner' && back[1].iface === 'org.freedesktop.DBus' && back[1].dest === ':1.7' && back[1].body[0] === 'org.bluez' && back[1].path === '/org/freedesktop/DBus',
        'dbus_lite: its own call reads back (path, interface, member, destination, body)', JSON.stringify(back[1]));
    // the test's marshaller and dbus_lite's reader on every type the probe meets
    const cases = [['y', 7], ['b', true], ['n', -12345], ['q', 65000], ['i', -2000000000], ['u', 4000000000], ['x', -5], ['t', 1795973991123], ['d', 1.5], ['s', 'Grüße'], ['o', '/org/bluez/hci0'],
        ['g', 'a{sv}'], ['as', ['a', 'bc', '']], ['ay', [1, 2, 255]], ['a{sv}', { A: ['s', 'x'], B: ['b', false], C: ['as', ['p']] }], ['(ysu)', [1, 'two', 3]], ['a{qv}', { 76: ['ay', [9]] }],
        ['a{oa{sa{sv}}}', { '/a': { 'i.f': { P: ['u', 1] } }, '/b': {} }], ['v', ['(sb)', ['z', true]]]];
    const bad = cases.filter((c) => {
        try {
            const w = new W(); put(w, c[0], c[1]);
            const got = new dbus.Reader(w.buf(), 0).value(dbus.parseSig(c[0])[0]);
            const want = JSON.stringify(c[1], (k, x) => x), have = JSON.stringify(got, (k, x) => (x && typeof x === 'object' && 'sig' in x && 'value' in x ? [x.sig, x.value] : x));
            return want !== have;
        } catch (e) { return true; }
    });
    ok(!bad.length, 'dbus_lite reader: ' + cases.length + ' types round-trip with the test\'s marshaller (y b n q i u x t d s o g, arrays, dicts, structs, variants, a{oa{sa{sv}}})', bad.map((c) => c[0]).join(' '));
    let threw = 0;
    try { dbus.messageLength(Buffer.from('6c020001ffffff7f0100000000000000', 'hex')); } catch (e) { threw++; }
    try { dbus.decode(Buffer.from('6c020001000000000100000040000000', 'hex')); } catch (e) { threw++; }
    ok(threw === 2, 'dbus_lite: a message over 4 MB, or one whose fields run past it, throws (the connection then fails, it does not grow)', threw);
    ok(JSON.stringify(dbus.systemBusPaths({ DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=/run/x/bus' })) === '["/run/x/bus"]' && dbus.systemBusPaths({}).indexOf('/var/run/dbus/system_bus_socket') === 0,
        'dbus_lite: the bus from DBUS_SYSTEM_BUS_ADDRESS, else /var/run/dbus/system_bus_socket, /run/dbus/system_bus_socket', JSON.stringify(dbus.systemBusPaths({})));
}

function sourceChecks() {
    const files = ['bt_probe.js', 'dbus_lite.js'].map((f) => [f, fs.readFileSync(path.join(HELPER, f), 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '')]);
    const banned = /\b(writeFile|writeSync|appendFile|unlink|rmdir|mkdir|rename|chmod|chown|symlink|truncate|createWriteStream|child_process|spawn|execFile|execSync|fork)\b|\.write\(\s*(?!enc\.buf|'BEGIN|Buffer\.concat\(\[Buffer\.alloc\(1\))/;
    const bad = files.filter((f) => banned.test(f[1])).map((f) => f[0] + ': ' + (banned.exec(f[1]) || [''])[0]);
    ok(!bad.length, 'the probe\'s files write nothing and start no process (no fs write, unlink, mkdir, rename, chmod; no child_process); the socket writes are the auth, BEGIN and encoded calls', bad.join(', '));
    const req = files.map((f) => (f[1].match(/require\('([^']+)'\)/g) || []).join(' ')).join(' ');
    ok(req === "require('fs') require('path') require('zlib') require('./dbus_lite') require('net')", 'the probe requires only fs, path, zlib, net and dbus_lite', req);
    const opens = files.map((f) => (f[1].match(/openSync\(/g) || []).length).reduce((a, b) => a + b, 0);
    ok(opens === 1 && /fs\.constants\.O_RDONLY \| \(fs\.constants\.O_NONBLOCK \|\| 0\) \| \(fs\.constants\.O_NOFOLLOW \|\| 0\)/.test(files[0][1]), 'bt_probe.js opens files in one place, read only, non-blocking, never through a last symlink', opens);
    ok(!/StartDiscovery|Connect\b|Pair\b|RegisterAgent|WriteValue|StartNotify|hciconfig\s|btmgmt\s|rfkill\s+(un)?block/.test(files[0][1] + files[1][1]), 'no BlueZ action, hci tool or rfkill command named in the probe\'s code');
}

async function readOnlyFs() {
    const root = path.join(TMP, 'ro');
    treeBluez(root);
    mk(root, 'etc/passwd', 'root:x:0:0\n');
    mk(root, 'dev/ttyS2', 'never');
    const r = await runProbe({ root, busPaths: [path.join(TMP, 'none.sock')], timeoutMs: 300 });
    ok(r && r.verdict, 'a probe without a bus still ends with a verdict', JSON.stringify(r && r.errors));
    // a reader that records every path the probe opens: only /proc and /sys; lists of /lib/firmware, /usr/lib/wicome, /var/lib/bluetooth
    const seen = [], listed = [];
    const realOpen = fs.openSync, realList = fs.readdirSync;
    fs.openSync = function (p) { seen.push(String(p)); return realOpen.apply(fs, arguments); };
    fs.readdirSync = function (p) { listed.push(String(p)); return realList.apply(fs, arguments); };
    let r2;
    try { r2 = await runProbe({ root, busPaths: [path.join(TMP, 'none.sock')], timeoutMs: 300 }); } finally { fs.openSync = realOpen; fs.readdirSync = realList; }
    const outside = seen.map((p) => p.slice(root.length)).filter((p) => p.indexOf('/proc/') !== 0 && p.indexOf('/sys/') !== 0);
    ok(seen.length > 20 && !outside.length, 'the probe opens only files under /proc and /sys (' + seen.length + ' opens; never /dev, never /etc)', outside.join(', '));
    const keysRead = seen.filter((p) => /link_keys|identity|hci0\/name$|\/address$|main\.conf/.test(p));
    ok(!keysRead.length, 'never read: debugfs link_keys and identity, the controller\'s name, an interface\'s address, main.conf', keysRead.join(', '));
    const lists = listed.map((p) => p.slice(root.length)).filter((p) => !/^\/(proc|sys)(\/|$)/.test(p));
    ok(lists.every((p) => /^\/(lib\/firmware\/(bcm\/4359|brcm|bcm)|usr\/lib\/wicome|var\/lib\/bluetooth)$/.test(p)), 'outside /proc and /sys it only lists /lib/firmware, /usr/lib/wicome and /var/lib/bluetooth', lists.join(', '));
    ok(r2 && r2.verdict && r2.verdict.stack === r.verdict.stack, 'the same verdict the second time', r2 && JSON.stringify(r2.verdict));
}

async function bluezCase() {
    const root = path.join(TMP, 'bluez');
    treeBluez(root);
    const sock = path.join(TMP, 'bluez.sock');
    const bus = await fakeBus(sock, answerBluez);
    const t0 = Date.now();
    const r = await runProbe({ root, busPaths: [path.join(TMP, 'nope.sock'), sock], timeoutMs: 1000 });
    await bus.close();
    const v = r.verdict || {};
    ok(v.stack === 'bluez' && v.central === 'bluez-dbus' && v.sameChip === 'likely' && v.bluezPid === 512, 'BlueZ on a UART controller beside Broadcom Wi-Fi: stack bluez, BLE central bluez-dbus, same chip likely', JSON.stringify(v));
    ok(JSON.stringify(v.carplayP2p) === '["p2p-wlan0-0"]', 'the P2P links up (CarPlay\'s) named; one down left out', JSON.stringify(v.carplayP2p));
    const h = (r.hci && r.hci.hosts && r.hci.hosts[0]) || {};
    ok(h.name === 'hci0' && h.bus === 'uart' && h.where === 'dw-apb-uart.10/serial0/serial0-0' && h.driver === 'hci_uart_bcm' && h.links === 2 && r.hci.links === 2 && h.uevent === 'DEVTYPE=host',
        'hci0: on the UART (dw-apb-uart.10/serial0/serial0-0), driver hci_uart_bcm, 2 links (hci0:11, hci0:12)', JSON.stringify(h));
    ok(h.rfkill && h.rfkill.state === '1' && h.rfkill.soft === '0' && h.dbg && h.dbg.manufacturer === '15' && h.dbg.hci_version === '9' && /^0: 0xbf/.test(h.dbg.features),
        'hci0: rfkill unblocked; debugfs: manufacturer 15, HCI version 9, features', JSON.stringify(h.rfkill) + ' ' + JSON.stringify(h.dbg));
    const k = r.kernel || {};
    ok(k.release === '4.14.198-apl' && k.modules.join(' ') === 'bluetooth hci_uart btbcm rfcomm bnep bcmdhd' && k.protocols.join(' ') === 'RFCOMM L2CAP HCI',
        'kernel: release, the Bluetooth and Wi-Fi modules (not btrfs), the BT protocols', JSON.stringify(k));
    ok(JSON.stringify(k.config) === '["BT","BT_BREDR","BT_LE","BT_HCIUART m","BT_HCIUART_BCM"]' && JSON.stringify(k.sockets) === '{"hci":2,"l2cap":2,"rfcomm":1,"sco":0}',
        'kernel: config.gz BT options (not BTRFS, BTT), the BT sockets per protocol', JSON.stringify(k.config) + ' ' + JSON.stringify(k.sockets));
    const by = {};
    (r.procs || []).forEach((p) => { by[p.name] = p; });
    ok(by.bluetoothd && JSON.stringify(by.bluetoothd.socks) === '{"hci":2}' && by.bluetoothd.dev.join() === 'rfkill', 'bluetoothd: its 2 HCI sockets and /dev/rfkill', JSON.stringify(by.bluetoothd));
    ok(by.connhelper && by.connhelper.libs.join(' ') === 'wicome/libpal_bt.so wicome/libpal_wifi.so libbluetooth.so.3' && JSON.stringify(by.connhelper.socks) === '{"l2cap":1,"rfcomm":1}',
        'connhelper: libpal_bt.so and the wicome libraries it maps, its L2CAP and RFCOMM sockets', JSON.stringify(by.connhelper));
    ok(by.btattach && by.btattach.tty.join() === 'ttyS2' && !by.getty && !by.systemd && !by.node && !by.kthreadd, 'btattach on ttyS2 listed; getty on a console, systemd, node and kernel threads not',
        (r.procs || []).map((p) => p.name).join(' '));
    ok((r.procs || [])[0] && ['bluetoothd', 'connhelper'].indexOf(r.procs[0].name) >= 0, 'the Bluetooth processes first', (r.procs || []).map((p) => p.name).join(' '));
    ok(r.uart && r.uart.length === 2 && r.uart[1].port === 'S2' && r.uart[1].tx === 4423411 && r.uart[1].flags === 'RTS|CTS|DTR|DSR', 'UART: the ports with a chip, traffic and lines (S2 busy)', JSON.stringify(r.uart));
    const wl = (r.wifi || []).find((x) => x.name === 'wlan0') || {};
    ok(wl.driver === 'bcmdhd' && wl.bus === 'pci' && wl.id === '14e4:4359' && wl.oper === 'up' && (r.wifi || []).length === 3, 'Wi-Fi: wlan0 bcmdhd on PCI 14e4:4359, its two P2P links; lo left out', JSON.stringify(r.wifi));
    ok(r.bluez && r.bluez.varLib === 1 && r.bluez.conf === true && r.bluez.activation === true && r.bluez.bins.join(' ') === '/usr/libexec/bluetooth/bluetoothd /usr/bin/bluetoothctl',
        'BlueZ files: bluetoothd, bluetoothctl, main.conf, the activation file; /var/lib/bluetooth counted (1), never named', JSON.stringify(r.bluez));
    ok(r.wicome && r.wicome.join(' ') === 'libpal_bt.so libpal_wifi.so' && r.fw && r.fw['bcm/4359'] && r.fw['bcm/4359'].indexOf('BCM4359C0.hcd') >= 0, 'wicome libraries and the 4359 firmware named', JSON.stringify(r.wicome) + ' ' + JSON.stringify(r.fw));
    const d = r.dbus || {}, z = d.bluez || {};
    ok(d.names === 8 && d.wellKnown.indexOf('org.bluez') >= 0 && !d.wellKnown.some((n) => n[0] === ':'), 'D-Bus: 8 names, the well-known ones kept (no unique names)', JSON.stringify(d.wellKnown));
    const bluezRow = (d.bt || []).find((x) => x.name === 'org.bluez') || {};
    ok(z.running === true && z.activatable === true && z.owner && z.owner.pid === 512 && z.owner.comm === 'bluetoothd' && bluezRow.pid === 512 && !('unique' in bluezRow),
        'D-Bus: org.bluez running, owned by bluetoothd 512 (and activatable)', JSON.stringify(z.owner) + ' ' + JSON.stringify(d.bt));
    const a = (z.adapters || [])[0] || {};
    ok(a.path === 'hci0' && a.powered === true && a.discovering === false && a.discoverable === false && a.pairable === false && a.roles.join() === 'central,peripheral' && a.uuids === 3 &&
        a.ifaces.join(' ') === 'GattManager1 LEAdvertisingManager1 Media1', 'BlueZ adapter: powered, not discovering, roles central+peripheral, LE advertising and GATT managers', JSON.stringify(a));
    const dv = z.devices || {};
    ok(dv.known === 2 && dv.paired === 1 && dv.connected === 1 && dv.connectedPublic === 1 && dv.connectedRandom === 0 && dv.resolved === 1 && dv.gattServices === 1 &&
        dv.profiles.join(' ') === 'iAP2 HFP A2DP AVRCP', 'BlueZ devices: 2 known, 1 paired, 1 connected (public), its profiles iAP2 HFP A2DP AVRCP; the RaceBox-like one not connected', JSON.stringify(dv));
    // read only on the bus
    const members = bus.calls.map((c) => c.member);
    ok(bus.calls.every((c) => (c.flags & 2) && dbus.allowed(c.iface, c.member)), 'the bus saw only read-only calls, each with NO_AUTO_START', bus.calls.map((c) => c.iface + '.' + c.member + ' ' + c.flags).join(', '));
    const gmo = bus.calls.filter((c) => c.member === 'GetManagedObjects');
    ok(gmo.length === 1 && gmo[0].dest === ':1.7' && gmo[0].path === '/' && !bus.calls.some((c) => c.dest === 'org.bluez'), 'BlueZ asked once, by its unique name (:1.7), never by org.bluez', JSON.stringify(gmo));
    ok(members[0] === 'Hello' && members.filter((x) => x === 'ListNames').length === 1, 'Hello first, ListNames once', members.join(' '));
    const json = JSON.stringify(r), line = bt.summary(r);
    ok(!leaks(json).length && !leaks(line).length, 'private: no address in any form, no device or car name, no device path, no link key in the result or the journal line', leaks(json + line).join(', '));
    ok(json.length < 12000, 'the result is small (' + json.length + ' bytes, under 12 KB)', json.length);
    ok(/^bt probe: stack bluez · central bluez-dbus · same chip likely · hci hci0 uart hci_uart_bcm links 2 · dbus 8 names, bluez running · devices 1 connected \(iAP2\+HFP\+A2DP\+AVRCP\) · libpal_bt in connhelper 707 · \d+ ms$/.test(line),
        'the journal line', line);
    ok(Date.now() - t0 < 5000, 'done in ' + (Date.now() - t0) + ' ms');
    return r;
}

async function vendorCase() {
    const root = path.join(TMP, 'vendor');
    treeVendor(root);
    const sock = path.join(TMP, 'vendor.sock');
    const bus = await fakeBus(sock, answerVendor);
    const r = await runProbe({ root, busPaths: [sock], timeoutMs: 1000 });
    await bus.close();
    const v = r.verdict || {};
    ok(v.stack === 'vendor' && v.central === 'vendor-only' && v.sameChip === 'likely-vendor-uart' && v.palBy.join() === 'connhelper 707' && v.ttyBy.join() === 'connhelper ttyS2',
        'a vendor stack (no kernel HCI, connhelper with libpal_bt.so on ttyS2): stack vendor, BLE central vendor-only, same chip likely (vendor UART)', JSON.stringify(v));
    ok(r.hci && r.hci.present === false && r.hci.hosts.length === 0 && r.kernel.procNet.length === 0 && !r.kernel.protocols.length, 'no /sys/class/bluetooth, no BT protocol in the kernel', JSON.stringify(r.hci) + ' ' + JSON.stringify(r.kernel));
    const z = r.dbus && r.dbus.bluez;
    ok(z && z.running === false && z.activatable === true && z.adapters === null, 'org.bluez only activatable: said so, nothing asked of it', JSON.stringify(z));
    ok(!bus.calls.some((c) => c.dest === 'org.bluez' || c.member === 'GetManagedObjects' || (c.body || []).indexOf('org.bluez') >= 0) && bus.calls.every((c) => c.flags & 2),
        'a name that is not running is never called or asked about (it would be started): no org.bluez in any call', bus.calls.map((c) => c.member + ' ' + JSON.stringify(c.body)).join(', '));
    const cx = (r.dbus.bt || []).find((x) => x.name === 'com.example.connhelper') || {};
    ok(cx.pid === 707 && cx.comm === 'connhelper', 'a BT-ish bus name and the process that owns it', JSON.stringify(r.dbus.bt));
    const iap = (r.procs || []).find((p) => p.name === 'iap2d');
    ok(!!iap, 'a process named like a BT / CarPlay one is listed even without a library or device', (r.procs || []).map((p) => p.name).join(' '));
    return r;
}

async function badBuses() {
    const root = path.join(TMP, 'bad');
    treeVendor(root);
    let r = await runProbe({ root, busPaths: [path.join(TMP, 'missing.sock')], timeoutMs: 300 });
    ok(r.dbus && r.dbus.socket === null && r.dbus.err === 'no system bus socket' && r.verdict, 'no bus socket: said so, the rest of the probe stands', JSON.stringify(r.dbus));
    // a bus that answers Hello and the names, then never GetManagedObjects
    const root2 = path.join(TMP, 'bad2');
    treeBluez(root2);
    const s1 = path.join(TMP, 'silent.sock');
    const b1 = await fakeBus(s1, (m) => (m.member === 'GetManagedObjects' ? 'silent' : answerBluez(m)));
    let t0 = Date.now();
    r = await runProbe({ root: root2, busPaths: [s1], timeoutMs: 300 });
    let ms = Date.now() - t0;
    await b1.close();
    ok(r.dbus.bluez && /no answer to GetManagedObjects in 300 ms/.test(r.dbus.bluez.err) && r.verdict.stack === 'bluez' && r.verdict.central === 'bluez-unasked' && ms < 3000,
        'BlueZ silent: its call times out (' + ms + ' ms), the verdict says it was not asked', JSON.stringify(r.dbus.bluez) + ' ' + JSON.stringify(r.verdict));
    // a bus that never answers anything after the auth
    const s2 = path.join(TMP, 'mute.sock');
    const b2 = await fakeBus(s2, () => 'silent');
    t0 = Date.now();
    r = await runProbe({ root: root2, busPaths: [s2], timeoutMs: 300 });
    ms = Date.now() - t0;
    await b2.close();
    ok(/no answer to ListNames in 300 ms/.test(r.dbus.err) && ms < 3000, 'a bus that answers nothing after Hello: ListNames times out, the probe ends (' + ms + ' ms)', r.dbus.err);
    const s3 = path.join(TMP, 'deaf.sock');
    const deaf = net.createServer((c) => { c.on('error', () => {}); c.resume(); });     // reads, never answers
    await new Promise((res) => deaf.listen(s3, res));
    t0 = Date.now();
    r = await runProbe({ root: root2, busPaths: [s3], timeoutMs: 300 });
    ms = Date.now() - t0;
    await new Promise((res) => deaf.close(res));
    ok(/no answer from the bus in 300 ms/.test(r.dbus.err) && ms < 3000, 'a socket that never answers the auth: the probe ends (' + ms + ' ms)', r.dbus.err);
    const s4 = path.join(TMP, 'reject.sock');
    const b4 = await fakeBus(s4, answerBluez, { auth: 'reject' });
    r = await runProbe({ root: root2, busPaths: [s4], timeoutMs: 300 });
    await b4.close();
    ok(/^auth refused: REJECTED/.test(r.dbus.err), 'a refused auth: said so', r.dbus.err);
    const s5 = path.join(TMP, 'garbage.sock');
    const b5 = await fakeBus(s5, answerBluez, { garbage: true });
    r = await runProbe({ root: root2, busPaths: [s5], timeoutMs: 300 });
    await b5.close();
    ok(/^bad message: /.test(r.dbus.err) || /closed|no answer/.test(r.dbus.err), 'garbage from the bus: a clean error, no throw', r.dbus.err);
}

/** The app's lines of a result (shared/mirror_probe.js): Checks' one line, Developer details' lines, the log. */
async function appLines(rb, rv) {
    const st = path.join(TMP, 'status.json');
    process.env.MIRROR_STATUS = st;
    process.env.MIRROR_CTL = path.join(TMP, 'ctl.sock');
    const mp = require(path.join(ROOT, 'shared', 'mirror_probe.js'));
    const put = (o) => { fs.writeFileSync(st, JSON.stringify(Object.assign({ version: '0.3.0', at: Date.now(), socket: true, grab: null, carplay: {} }, o))); };
    const wait = () => new Promise((res) => setTimeout(res, 1100));     // read() keeps a status a second
    put({ bt: rb, btBusy: null });
    await wait();
    let s = mp.btState();
    ok(s.helper === 'ok' && s.r && !s.busy && !s.old, 'btState: helper ok with a result', JSON.stringify(Object.assign({}, s, { r: !!s.r })));
    const line = mp.lines()[1];
    ok(/^BT: BlueZ · hci0 uart links 2 · BLE bluez-dbus · \d+ s ago$/.test(line), 'Checks: the helper\'s second line is the verdict', line);
    const all = mp.btLines();
    const has = (re) => all.some((l) => re.test(l));
    ok(/^BT probe \d+ s ago · -, \d+ ms · helper 0\.3\.0$/.test(all[0]) && /^Verdict: stack bluez · BLE central bluez-dbus · same chip as Wi-Fi: likely · CarPlay P2P up: p2p-wlan0-0$/.test(all[1]),
        'Developer details: the time, then the verdict first', all.slice(0, 2).join(' / '));
    ok(has(/^D-Bus: 8 names · org\.bluez running \(bluetoothd 512\) · BT-ish: /) && has(/^BlueZ hci0: powered on, discovering off, discoverable off, pairable off, roles central\+peripheral · GattManager1/) &&
        has(/^BlueZ devices: 2 known, 1 paired, 1 connected \(public 1, random 0, resolved 1\) · iAP2 HFP A2DP AVRCP · GATT services 1$/) &&
        has(/^hci: hci0 uart dw-apb-uart\.10\/serial0\/serial0-0 drv hci_uart_bcm rfkill 1 soft 0 hard 0 links 2 · manufacturer 15, hci_version 9/) &&
        has(/^Kernel 4\.14\.198-apl: modules bluetooth hci_uart btbcm rfcomm bnep bcmdhd · protocols RFCOMM L2CAP HCI · BT sockets hci 2 l2cap 2 rfcomm 1 sco 0 · config BT /) &&
        has(/^libpal_bt\.so in: connhelper 707$/) && has(/^Proc bluetoothd 512 \/usr\/libexec\/bluetooth\/bluetoothd · dev rfkill · socks hci 2$/) && has(/^UART: S0 16550A tx 1234 rx 0 RTS\|DTR; S2 16550A tx 4423411 rx 9123441 RTS\|CTS\|DTR\|DSR · drivers serial \/dev\/ttyS$/) &&
        has(/^Wi-Fi: wlan0 bcmdhd pci 14e4:4359 up; p2p-wlan0-0 /) && has(/^BlueZ files: bluetoothd bluetoothctl · \/var\/lib\/bluetooth 1 entries · main\.conf on, unit off, activation on$/) && has(/^wicome: libpal_bt\.so libpal_wifi\.so$/),
        'Developer details: D-Bus, BlueZ adapter and devices, hci, kernel, libpal_bt, processes, UART, Wi-Fi, files', all.join('\n'));
    // the log: every line once per result, nothing private
    const logged = [];
    const log = { info: (m) => logged.push(m) };
    ok(mp.btLog(log) === true && mp.btLog(log) === false && logged.length === all.length && logged.every((m) => /^bt probe: /.test(m)), 'btLog: every line into the app\'s log once per result', logged.length + ' / ' + all.length);
    ok(!leaks(all.join('\n') + line + logged.join('\n')).length, 'private: nothing of an address or a name in the app\'s lines or its log', leaks(all.join('\n') + logged.join('\n')).join(', '));
    // a result whose text had an address in it after all: masked by the app too
    const dirty = JSON.parse(JSON.stringify(rb));
    dirty.procs[0].exe = '/usr/bin/x_' + MAC2;
    put({ bt: dirty });
    await wait();
    ok(!leaks(mp.btLines().join('\n')).length && mp.btLines().some((l) => /<addr>/.test(l)), 'an address-shaped text that came anyway is masked by the app', mp.btLines().filter((l) => /x_/.test(l)).join(' '));
    put({ bt: rv, btBusy: { since: Date.now(), trigger: 'app' } });
    await wait();
    s = mp.btState();
    ok(s.busy && /^BT: vendor stack, no kernel HCI · no hci · BLE vendor-only · running…$/.test(mp.lines()[1]) && / · running again…$/.test(mp.btLines()[0]), 'running again: said on both', mp.lines()[1]);
    put({ bt: Object.assign({}, rv, { old: true }), btBusy: null });
    await wait();
    ok(mp.btState().old && / \(earlier start\)$/.test(mp.lines()[1]), 'a result of an earlier start of the helper: said so', mp.lines()[1]);
    put({ bt: null, btBusy: null });
    await wait();
    ok(mp.btState().helper === 'ok' && !mp.btState().r && mp.lines()[1] === 'BT probe: waits 2.5 min after the head unit starts' && !mp.btLines().length, 'no result yet: the wait said, no lines', mp.lines()[1]);
    put({ bt: null, btBusy: { since: 1 } });
    await wait();
    ok(mp.lines()[1] === 'BT probe: running…', 'the first probe running', mp.lines()[1]);
    fs.writeFileSync(st, JSON.stringify({ version: '0.2.0', at: Date.now(), socket: true }));
    await wait();
    ok(mp.btState().helper === 'old' && mp.lines()[1] === 'BT probe: needs helper 0.3.0 (update Cat Clusters)', 'helper 0.2.0 (no bt in its status): needs 0.3.0', mp.lines()[1]);
    fs.unlinkSync(st);
    await wait();
    ok(mp.btState().helper === 'missing' && mp.lines().length === 1, 'no helper: btState says missing, Checks keeps its one line', JSON.stringify(mp.btState()));
}

/** probe.js 0.3.0 as a process: {"op":"bt"}, "fresh", the status, bt-last.json, the journal line. */
async function helperProcess() {
    const run = path.join(TMP, 'run'), vard = path.join(TMP, 'var');
    fs.mkdirSync(run); fs.mkdirSync(vard);
    const env = Object.assign({}, process.env, { MIRROR_RUN: run, MIRROR_VAR: vard, MIRROR_OAP_DIR: path.join(TMP, 'oap'), MIRROR_QUICK_AFTER: '999999999', MIRROR_BT_AFTER: '999999999' });
    const child = cp.spawn(process.execPath, [path.join(HELPER, 'probe.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let outText = '';
    child.stdout.on('data', (d) => { outText += d; });
    child.stderr.on('data', (d) => { outText += d; });
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const ask = (q) => new Promise((res) => {
        const c = net.connect(path.join(run, 'ctl.sock'));
        let b = '';
        c.on('connect', () => c.write(JSON.stringify(q) + '\n'));
        c.on('data', (d) => { b += d; });
        c.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res({ raw: b }); } });
        c.on('error', (e) => res({ error: e.code }));
    });
    try {
        for (let i = 0; i < 50 && !fs.existsSync(path.join(run, 'ctl.sock')); i++) await sleep(100);
        const st0 = JSON.parse(fs.readFileSync(path.join(run, 'status.json'), 'utf8'));
        ok(st0.version === '0.3.0' && 'bt' in st0 && st0.bt === null && st0.btBusy === null, 'probe.js 0.3.0: its status has bt (null before the first probe)', JSON.stringify({ v: st0.version, bt: st0.bt }));
        const a1 = await ask({ op: 'bt' });
        ok(a1.type === 'ok' && a1.started === true, '{"op":"bt"}: a probe starts', JSON.stringify(a1));
        let st = null;
        for (let i = 0; i < 60; i++) { await sleep(250); try { st = JSON.parse(fs.readFileSync(path.join(run, 'status.json'), 'utf8')); } catch (e) { st = null; } if (st && st.bt && st.bt.verdict && !st.btBusy) break; }
        ok(st && st.bt && st.bt.verdict && st.bt.trigger === 'app' && !st.btBusy, 'the status carries the result (trigger app)', st && JSON.stringify(st.bt && st.bt.verdict));
        const last = JSON.parse(fs.readFileSync(path.join(vard, 'bt-last.json'), 'utf8'));
        ok(last.verdict && last.at === st.bt.at, 'bt-last.json keeps it', last.at);
        const a2 = await ask({ op: 'bt' });
        ok(a2.type === 'ok' && a2.started === false && a2.why === 'fresh', 'a second {"op":"bt"} within 10 s: "fresh", none started', JSON.stringify(a2));
        await sleep(300);
        ok(/ bt probe: stack /.test(outText), 'the journal has the probe\'s line', outText.split('\n').filter((l) => /bt probe/.test(l)).join(' | ').slice(0, 300));
    } finally { child.kill('SIGTERM'); await sleep(700); }
    // a restart shows the last one, marked old, until its own
    const child2 = cp.spawn(process.execPath, [path.join(HELPER, 'probe.js')], { env, stdio: 'ignore' });
    try {
        let st = null;
        for (let i = 0; i < 50; i++) { await sleep(100); try { st = JSON.parse(fs.readFileSync(path.join(run, 'status.json'), 'utf8')); } catch (e) { st = null; } if (st && st.pid === child2.pid) break; }
        ok(st && st.pid === child2.pid && st.bt && st.bt.old === true && st.bt.verdict, 'after a restart: the last result, marked old', st && JSON.stringify({ pid: st.pid, old: st.bt && st.bt.old }));
    } finally { child2.kill('SIGTERM'); await sleep(700); }
}

async function main() {
    wireChecks();
    sourceChecks();
    try { await readOnlyFs(); } catch (e) { ok(false, 'read-only file checks', e.stack); }
    let rb = null, rv = null;
    try { rb = await bluezCase(); } catch (e) { ok(false, 'the BlueZ case', e.stack); }
    try { rv = await vendorCase(); } catch (e) { ok(false, 'the vendor case', e.stack); }
    try { await badBuses(); } catch (e) { ok(false, 'bad buses', e.stack); }
    if (rb && rv) { try { await appLines(rb, rv); } catch (e) { ok(false, 'the app\'s lines', e.stack); } }
    try { await helperProcess(); } catch (e) { ok(false, 'probe.js as a process', e.stack); }
    cp.spawnSync('rm', ['-rf', TMP]);
    console.log((failed ? '' : 'ok   ') + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}
main();
