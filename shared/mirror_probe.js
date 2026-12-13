'use strict';
/**
 * mirror_probe.js - the app's side of the CarPlay mirror helper (Store tool cat-clusters-mirror, root; Cat Clusters
 * requires it, so the Store installs it with the app).
 *
 * The tool writes its status to /run/cat-clusters-mirror/status.json and takes one-line JSON requests on
 * ctl.sock there (tools/carplay-mirror/probe.js). The app reads the status when the cluster's Map tab asks (at most once a
 * second, never in the background) and turns it into short lines for a photo; request() sends one request.
 * MIRROR_STATUS / MIRROR_CTL point elsewhere on the bench.
 */
const fs = require('fs');
const net = require('net');

const STATUS = process.env.MIRROR_STATUS || '/run/cat-clusters-mirror/status.json';
const CTL = process.env.MIRROR_CTL || '/run/cat-clusters-mirror/ctl.sock';
const STALE_MS = 15000;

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

module.exports = { lines, busy, request, read };
