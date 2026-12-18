'use strict';
/**
 * mirror_probe.js - the app's side of the CarPlay mirror helper (Store tool cat-clusters-mirror, root; Cat Clusters
 * requires it, so the Store installs it with the app).
 *
 * The tool writes its status to /run/cat-clusters-mirror/status.json and takes one-line JSON requests on
 * ctl.sock there (tools/carplay-mirror/probe.js). The app reads the status when the cluster's Map tab asks (at most once a
 * second, never in the background) and turns it into short lines for a photo; request() sends one request.
 * MIRROR_STATUS / MIRROR_CTL point elsewhere on the bench.
 *
 * 0.35, the helper's Bluetooth probe (helper 0.3.0, tools/carplay-mirror/bt_probe.js, read only): btState() for the
 * page, btLine() (one line, after the helper's own in lines(): More › Checks), btLines() (all of it: Developer details ›
 * Bluetooth), btLog(log) (all of it into the app's log, once per result). Latin, as the helper's lines; any text shaped
 * like a Bluetooth address is masked here too (the helper keeps none).
 */
const fs = require('fs');
const net = require('net');

const STATUS = process.env.MIRROR_STATUS || '/run/cat-clusters-mirror/status.json';
const CTL = process.env.MIRROR_CTL || '/run/cat-clusters-mirror/ctl.sock';
const STALE_MS = 15000;
const BT_HELPER = '0.3.0';

let cache = null, cacheAt = 0, cacheErr = null;

/** The tool's status, read again at most once a second: { s, err }. */
function read() {
    const t = Date.now();
    if (t - cacheAt < 1000) return { s: cache, err: cacheErr };
    cacheAt = t;
    try { cache = JSON.parse(fs.readFileSync(STATUS, 'utf8')); cacheErr = null; } catch (e) { cache = null; cacheErr = e.code || String(e.message || e).slice(0, 40); }
    return { s: cache, err: cacheErr };
}

const n1 = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : '-');
const kb = (b) => (typeof b === 'number' ? Math.round(b / 1024) + ' KB' : '-');

/** The lines for the Map tab (Latin: the page's font may lack Cyrillic). */
function lines() {
    const r = read(), s = r.s;
    if (!s) return ['CarPlay mirror helper: ' + (r.err === 'ENOENT' ? 'not installed or not running (Store: Cat Clusters CarPlay mirror, then restart)' : 'status unreadable (' + r.err + ')')];
    const out = [];
    const age = Date.now() - (s.at || 0);
    out.push('Helper ' + s.version + (age > STALE_MS ? ' (not answering for ' + Math.round(age / 1000) + ' s)' : '') +
        (s.busy ? ' · running ' + s.busy.op + ' ' + (s.busy.step || '') : '') + (s.socket ? '' : ' · no request socket'));
    out.push(btLine(s));
    const g = s.grab;
    if (!g) out.push('Grab: not checked yet (waits 2 minutes after the head unit starts)');
    else {
        if (g.state && g.state !== 'done' && g.state !== 'running') out.push('Grab: ' + g.state);
        const j = g.jpeg, raw = g.raw;
        out.push('Grab: ' + (j ? (j.bytes ? 'jpeg ok ' + j.w + 'x' + j.h + ' ' + j.ms + ' ms ' + kb(j.bytes) : 'jpeg failed (' + (j.code === null ? j.signal : j.code) + ') ' + String(j.err || '').slice(0, 50)) : 'jpeg -') +
            (raw ? '; raw ' + raw.bytes + ' B' + (raw.alphaMin !== undefined ? ' A=' + raw.alphaMin + (raw.alphaMax !== raw.alphaMin ? '-' + raw.alphaMax : '') + (raw.dark ? ' dark' : '') : '') : ''));
        if (g.geo && g.geo.length) out.push('Grab geo: ' + g.geo.map((e) => e.req + ' ' + (e.verdict || (e.bytes ? 's' + e.stride : 'failed'))).join('; '));
        (g.stream || []).forEach((x) => {
            const c = x.cpu || {};
            out.push('Grab ' + x.name + ' ' + x.geo + '@' + x.fps + ': ' + n1(x.fpsMeas) + ' fps, cpu g' + n1(c.grabber) + ' n' + n1(c.node) + ' w' + n1(c.winston) + ' s' + n1(c.system) + '%, ' +
                n1(x.tempBefore) + '>' + n1(x.tempAfter) + 'C' + (x.alignErr ? ', align err ' + x.alignErr : '') + (x.stopped && x.stopped !== 'done' ? ', ' + String(x.stopped).slice(0, 40) : ''));
        });
        if (g.help && g.help.text) out.push('Grabber help: ' + g.help.text.replace(/\s+/g, ' ').slice(0, 90));
    }
    const c = s.carplay || {};
    const counts = Object.keys(c.screenN || {}).map((k) => k + 'x' + c.screenN[k]).join(' ');
    out.push('CarPlay screen: ' + (c.lib && c.lib.indexOf('missing') === 0 ? 'someip ' + c.lib.slice(0, 60)
        : (c.screen || 'no event yet') + (counts ? ' (' + counts + ')' : '') + ' · guidance ' + (c.guidanceSeq || (c.guidance === null ? '-' : c.guidance)) +
        (c.ctx ? ' · ctx ' + (c.ctx.vc !== undefined ? c.ctx.vc : c.ctx.raw) : '') + ' · ' + ((c.desc && c.desc.cpm) || 'no desc') + (c.step ? ' · at ' + c.step : '')));
    const errs = (s.errors || []).concat(c.errors || []);
    if (errs.length) out.splice(1, 0, 'Helper err: ' + errs[errs.length - 1].slice(0, 100));
    const h = out.findIndex((l) => l.indexOf('Grabber help: ') === 0);
    if (h >= 0) out.push(out.splice(h, 1)[0]);      // the help text last: the first to go when the page is short
    return out;
}

/* ---------------- the Bluetooth probe (helper 0.3.0) ---------------- */

/** Version a is at least b ('0.3.0'). */
function atLeast(a, b) {
    const x = String(a || '0').split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return true;
}
const mask = (t) => String(t === undefined || t === null ? '' : t).replace(/([0-9a-f]{2}[:_-]){5}[0-9a-f]{2}/gi, '<addr>');
const yn = (v) => (v === true ? 'on' : v === false ? 'off' : '-');
function ago(at) {
    const s = Math.max(0, Math.round((Date.now() - at) / 1000));
    return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
}
const STACK = { bluez: 'BlueZ', 'kernel-hci': 'kernel HCI, no BlueZ', vendor: 'vendor stack, no kernel HCI', 'none-found': 'no stack found' };

/**
 * The probe's state for the page: { helper: 'missing' | 'unreadable' | 'old' | 'ok', version, busy, r (the result or
 * null), old (from an earlier start of the helper), err }.
 */
function btState() {
    const rd = read(), s = rd.s;
    if (!s) return { helper: rd.err === 'ENOENT' ? 'missing' : 'unreadable', err: rd.err, busy: false, r: null };
    // a helper before 0.3.0 has no "bt" in its status
    if (!('bt' in s) || !atLeast(s.version, BT_HELPER)) return { helper: 'old', version: s.version, busy: false, r: null };
    const r = s.bt && typeof s.bt === 'object' && s.bt.verdict ? s.bt : null;
    return { helper: 'ok', version: s.version, busy: !!s.btBusy, r, old: !!(r && r.old) };
}

/** One line (More › Checks, under the helper's): the verdict, or why there is none. */
function btLine(s) {
    if (!('bt' in s) || !atLeast(s.version, BT_HELPER)) return 'BT probe: needs helper ' + BT_HELPER + ' (update Cat Clusters)';
    const r = s.bt && s.bt.verdict ? s.bt : null;
    if (!r) return s.btBusy ? 'BT probe: running…' : 'BT probe: waits 2.5 min after the head unit starts';
    const v = r.verdict, h = r.hci && r.hci.hosts && r.hci.hosts[0];
    return mask('BT: ' + (STACK[v.stack] || v.stack) + ' · ' + (h ? h.name + ' ' + (h.bus || '?') + ' links ' + r.hci.links : 'no hci') +
        ' · BLE ' + v.central + (s.btBusy ? ' · running…' : ' · ' + ago(r.at)) + (r.old ? ' (earlier start)' : ''));
}

/** All of the probe, in the order it matters (Developer details › Bluetooth; the log). */
function btLines(st) {
    const b = st || btState();
    const r = b.r;
    if (!r) return [];
    const out = [];
    const v = r.verdict || {};
    out.push('BT probe ' + ago(r.at) + (r.old ? ' (an earlier start of the helper)' : '') + ' · ' + (r.trigger || '-') + ', ' + r.ms + ' ms · helper ' + b.version + (b.busy ? ' · running again…' : ''));
    out.push('Verdict: stack ' + v.stack + ' · BLE central ' + v.central + ' · same chip as Wi-Fi: ' + v.sameChip +
        (v.carplayP2p && v.carplayP2p.length ? ' · CarPlay P2P up: ' + v.carplayP2p.join(' ') : ' · no P2P link up'));
    const z = r.dbus && r.dbus.bluez;
    const d = r.dbus || {};
    const btn = (d.bt || []).map((x) => x.name + (x.comm ? ' (' + x.comm + ' ' + x.pid + ')' : x.pid ? ' (' + x.pid + ')' : ''));
    out.push('D-Bus: ' + (d.err ? 'error ' + d.err : d.names + ' names') + ' · org.bluez ' + (z ? (z.running ? 'running' + (z.owner ? ' (' + (z.owner.comm || '?') + ' ' + z.owner.pid + ')' : '') : z.activatable ? 'activatable, not running' : 'none') : '-') +
        (btn.length ? ' · BT-ish: ' + btn.join(', ') : ''));
    if (z && z.err) out.push('BlueZ: ' + z.err);
    (z && z.adapters || []).forEach((a) => {
        out.push('BlueZ ' + a.path + ': powered ' + yn(a.powered) + ', discovering ' + yn(a.discovering) + ', discoverable ' + yn(a.discoverable) + ', pairable ' + yn(a.pairable) +
            ', roles ' + (a.roles ? a.roles.join('+') || 'none' : 'n/a') + (a.ifaces && a.ifaces.length ? ' · ' + a.ifaces.join(' ') : ''));
    });
    if (z && z.devices) {
        const dv = z.devices;
        out.push('BlueZ devices: ' + dv.known + ' known, ' + dv.paired + ' paired, ' + dv.connected + ' connected (public ' + dv.connectedPublic + ', random ' + dv.connectedRandom +
            ', resolved ' + dv.resolved + ')' + (dv.profiles.length ? ' · ' + dv.profiles.join(' ') : '') + ' · GATT services ' + dv.gattServices);
    }
    const hc = r.hci || {};
    const hosts = (hc.hosts || []).map((h) => h.name + ' ' + (h.bus || '?') + (h.where ? ' ' + h.where : '') + (h.driver ? ' drv ' + h.driver : '') +
        (h.rfkill ? ' rfkill ' + (h.rfkill.state || '?') + ' soft ' + (h.rfkill.soft || '?') + ' hard ' + (h.rfkill.hard || '?') : '') + ' links ' + h.links +
        (h.dbg && typeof h.dbg === 'object' ? ' · ' + Object.keys(h.dbg).map((k) => k + ' ' + h.dbg[k]).join(', ') : h.dbg ? ' · ' + h.dbg : ''));
    out.push('hci: ' + (hosts.length ? hosts.join('; ') : hc.present ? 'none in /sys/class/bluetooth' : 'no /sys/class/bluetooth') + ' · links ' + (hc.links || 0) + (hc.debugfs ? '' : ' · no debugfs'));
    const k = r.kernel || {};
    const sk = Object.keys(k.sockets || {}).map((p) => p + ' ' + k.sockets[p]).join(' ');
    out.push('Kernel ' + (k.release || '?') + ': modules ' + ((k.modules || []).join(' ') || 'none') + ' · protocols ' + ((k.protocols || []).join(' ') || 'none') +
        ' · BT sockets ' + (sk || 'none') + (k.config ? ' · config ' + (k.config.join(' ') || 'no BT') : ' · no config.gz'));
    if (v.palBy && v.palBy.length) out.push('libpal_bt.so in: ' + v.palBy.join(', '));
    out.push('wicome: ' + (r.wicome ? r.wicome.join(' ') || 'empty' : 'no /usr/lib/wicome'));
    const fw = r.fw || {};
    if (Object.keys(fw).length) out.push('Firmware: ' + Object.keys(fw).map((x) => x + ': ' + fw[x].join(' ')).join(' · '));
    if (r.uart) out.push('UART: ' + (r.uart.map((u) => u.port + ' ' + u.uart + ' tx ' + u.tx + ' rx ' + u.rx + (u.flags ? ' ' + u.flags : '')).join('; ') || 'none') +
        (r.ttyDrivers && r.ttyDrivers.length ? ' · drivers ' + r.ttyDrivers.join(', ') : ''));
    else out.push('UART: /proc/tty/driver/serial unreadable');
    out.push('Wi-Fi: ' + ((r.wifi || []).map((w) => w.name + ' ' + (w.driver || '?') + ' ' + (w.bus || '?') + (w.id ? ' ' + w.id : '') + ' ' + (w.oper || '?')).join('; ') || 'none'));
    if ((r.rfkill || []).length) out.push('rfkill: ' + r.rfkill.map((x) => (x.name || '?') + ' ' + (x.type || '?') + ' ' + (x.state || '?')).join('; '));
    const bz = r.bluez || {};
    out.push('BlueZ files: ' + ((bz.bins || []).map((x) => x.split('/').pop()).join(' ') || 'no tools') + ' · /var/lib/bluetooth ' + (bz.varLib === null || bz.varLib === undefined ? 'none' : bz.varLib + ' entries') +
        ' · main.conf ' + yn(bz.conf) + ', unit ' + yn(bz.unit) + ', activation ' + yn(bz.activation));
    // the processes last on the screen (up to 16 on the car): the log has every line anyway
    if (r.procScan) out.push('Processes: ' + r.procScan.pids + ' seen, maps read ' + r.procScan.mapsRead + ', denied ' + r.procScan.denied + ', BT-ish ' + (r.procScan.found || 0));
    (r.procs || []).forEach((p) => {
        const so = Object.keys(p.socks || {}).map((x) => x + ' ' + p.socks[x]).join(' ');
        out.push('Proc ' + p.name + ' ' + p.pid + ' ' + p.exe + (p.libs.length ? ' · libs ' + p.libs.join(' ') : '') + (p.tty.length ? ' · tty ' + p.tty.join(' ') : '') +
            (p.dev.length ? ' · dev ' + p.dev.join(' ') : '') + (so ? ' · socks ' + so : ''));
    });
    if (d.wellKnown && d.wellKnown.length) out.push('D-Bus names: ' + d.wellKnown.join(' '));
    if (r.errors && r.errors.length) out.push('Errors: ' + r.errors.join('; '));
    return out.map(mask);
}

let btLoggedAt = null;
/** Every line into the app's log, once per result (the page calls it when it reads the status). */
function btLog(log) {
    const b = btState();
    if (!b.r || b.r.at === btLoggedAt || !log) return false;
    btLoggedAt = b.r.at;
    try { btLines(b).forEach((l) => log.info('bt probe: ' + l.slice(0, 600))); } catch (e) { /* no log */ }
    return true;
}

/** The tool is busy with a check now. */
function busy() { const s = read().s; return !!(s && s.busy); }

/** One request ({ op }); cb(error | null, answer). */
function request(q, cb) {
    let done = false, buf = '';
    const end = (e, a) => { if (done) return; done = true; try { sock.destroy(); } catch (x) { /* gone */ } cb(e, a); };
    const sock = net.connect(CTL);
    sock.setEncoding('utf8');
    sock.setTimeout(2000, () => end(new Error('no answer')));
    sock.on('connect', () => sock.write(JSON.stringify(q) + '\n'));
    sock.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { let a = null; try { a = JSON.parse(buf.slice(0, i)); } catch (e) { a = null; } end(a && a.type === 'ok' ? null : new Error((a && a.error) || 'bad answer'), a); } });
    sock.on('error', (e) => end(new Error(e.code || e.message)));
    cacheAt = 0;     // the status read afresh next time
}

module.exports = { lines, busy, request, read, btState, btLine, btLines, btLog, BT_HELPER };
