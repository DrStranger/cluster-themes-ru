'use strict';
/**
 * racebox_upload.js - one file from the owner's browser (server/RACEBOX.md): a streaming multipart/form-data reader
 * (RFC 7578) for the form on /racebox. The pages have no script, so a file comes only as multipart.
 *
 *   const U = require('./racebox_upload');
 *   const r = await U.receive(req, { boundary, cap, fileField: 'file', onData: async (buf) => {...}, beforeFile });
 *   -> { ok, error, fields: { name: value }, filename, bytes }
 *      error: 'too_big' (more than cap bytes in all: reading stopped, the request paused), 'aborted' (the client went
 *      away), 'bad' (not a well-formed body: no closing boundary, a part's headers over 8 KiB, more than 8 parts, a
 *      second file; reading stopped), 'no_file', 'io' (onData rejected), 'csrf' (beforeFile said no: reading stopped)
 *
 * beforeFile(fields) (optional; receiver.js, Receiver 0.34.0): asked once, when the file part's headers are read, with
 * the fields of the parts before it (the old page's form puts the session's _csrf first). false stops at once, before a
 * single byte of the file reaches onData, so nothing is written. A body without a file part asks it at the end.
 *
 * The file's bytes go to onData as they come (awaited: back-pressure); the other fields are kept, 256 bytes each at
 * most. The request is read by its events (never destroyed here), so the caller can still answer. Only core modules;
 * never throws (the promise never rejects).
 */

const HEAD_MAX = 8192;
const FIELD_MAX = 256;
const PARTS_MAX = 8;
const PAD_MAX = 64;                  // spaces after a boundary (RFC 2046 transport padding): more is not a browser
const CRLF2 = Buffer.from('\r\n\r\n');

/** The boundary of a multipart/form-data content type, or null. */
function boundaryOf(contentType) {
    const ct = String(contentType || '');
    if (!/^\s*multipart\/form-data\s*(;|$)/i.test(ct)) return null;
    const m = /;\s*boundary=(?:"([^"]{1,70})"|([^\s;]{1,70}))/i.exec(ct);
    const b = m ? (m[1] || m[2]) : null;
    return b && /^[0-9A-Za-z'()+_,\-./:=? ]{1,70}$/.test(b) && !/ $/.test(b) ? b : null;
}

/** A part's headers -> { name, filename } (filename null for a plain field), or null when not form-data. */
function partHeaders(text) {
    let name = null, filename = null, ok = false;
    text.split('\r\n').forEach((line) => {
        const i = line.indexOf(':');
        if (i < 0) return;
        if (line.slice(0, i).trim().toLowerCase() !== 'content-disposition') return;
        const v = line.slice(i + 1);
        if (!/^\s*form-data\s*(;|$)/i.test(v)) return;
        ok = true;
        const n = /;\s*name="([^"]*)"/i.exec(v) || /;\s*name=([^\s;]+)/i.exec(v);
        const f = /;\s*filename="([^"]*)"/i.exec(v) || /;\s*filename=([^\s;]+)/i.exec(v);
        name = n ? n[1] : null;
        filename = f ? f[1] : null;
    });
    return ok && name !== null ? { name, filename } : null;
}

/** The last path piece of a browser's file name, cleaned for showing: printable, at most 80 characters. */
function cleanName(s) {
    const base = String(s || '').split(/[\\/]/).pop();
    const t = base.replace(/[\u0000-\u001f\u007f<>"'`&]/g, '_').trim().slice(0, 80);
    return t || 'racebox';
}

function receive(req, opts) {
    const o = opts || {};
    const delim = Buffer.from('\r\n--' + o.boundary);
    const cap = o.cap > 0 ? o.cap : 1024 * 1024;
    const fileField = o.fileField || 'file';
    const fields = Object.create(null);
    let filename = null, fileBytes = 0, total = 0, parts = 0;
    // the body is read as if it began with CRLF, so the first boundary looks like every other one
    let buf = Buffer.from('\r\n');
    let state = 'pre';                      // pre | after | head | data | end
    let cur = null;                         // { name, filename, file, chunks, n }
    let asked = false;                      // beforeFile was asked

    const fail = (error) => ({ ok: false, error, fields, filename, bytes: fileBytes });

    async function emit(piece) {
        if (!cur || !piece.length) return;
        if (cur.file) { fileBytes += piece.length; await o.onData(piece); return; }
        if (cur.n < FIELD_MAX) { const take = piece.slice(0, FIELD_MAX - cur.n); cur.chunks.push(take); cur.n += take.length; }
    }

    function closePart() {
        if (cur && !cur.file) fields[cur.name] = Buffer.concat(cur.chunks).toString('utf8');
        cur = null;
    }

    /** Works through buf; -> null to go on (more bytes needed), or an error code / 'done'. */
    async function step() {
        for (;;) {
            if (state === 'pre') {
                const i = buf.indexOf(delim);
                if (i < 0) { if (buf.length > delim.length) buf = buf.slice(buf.length - delim.length); return null; }
                buf = buf.slice(i + delim.length);
                state = 'after';
            } else if (state === 'after') {
                if (buf.length < 2) return null;
                if (buf[0] === 45 && buf[1] === 45) { closePart(); state = 'end'; return 'done'; }   // "--": the last boundary
                // transport padding (spaces, tabs) may follow a boundary before its CRLF
                let k = 0;
                while (k < buf.length && k <= PAD_MAX && (buf[k] === 32 || buf[k] === 9)) k++;
                if (k > PAD_MAX) return 'bad';
                if (buf.length < k + 2) return null;
                if (buf[k] !== 13 || buf[k + 1] !== 10) return 'bad';
                closePart();
                buf = buf.slice(k + 2);
                state = 'head';
            } else if (state === 'head') {
                const i = buf.indexOf(CRLF2);
                if (i < 0) return buf.length > HEAD_MAX ? 'bad' : null;
                if (i > HEAD_MAX) return 'bad';
                const h = partHeaders(buf.slice(0, i).toString('latin1'));
                buf = buf.slice(i + 4);
                if (++parts > PARTS_MAX || !h) return 'bad';
                const isFile = h.name === fileField && h.filename !== null;
                if (isFile && filename !== null) return 'bad';
                if (isFile && o.beforeFile && !asked) {
                    asked = true;
                    let yes = false;
                    try { yes = o.beforeFile(fields) === true; } catch (e) { yes = false; }
                    if (!yes) return 'csrf';
                }
                if (isFile) filename = cleanName(Buffer.from(h.filename, 'latin1').toString('utf8'));
                cur = { name: h.name, file: isFile, chunks: [], n: 0 };
                state = 'data';
            } else if (state === 'data') {
                const i = buf.indexOf(delim);
                if (i < 0) {
                    const keep = delim.length - 1;
                    if (buf.length > keep) { await emit(buf.slice(0, buf.length - keep)); buf = buf.slice(buf.length - keep); }
                    return null;
                }
                await emit(buf.slice(0, i));
                buf = buf.slice(i + delim.length);
                state = 'after';
            } else return 'done';
        }
    }

    return new Promise((resolve) => {
        let done = false, pending = Promise.resolve();
        const finish = (r) => { if (!done) { done = true; resolve(r); } };
        req.on('data', (chunk) => {
            if (done) return;
            total += chunk.length;
            if (total > cap) { finish(fail('too_big')); try { req.pause(); } catch (e) { /* gone */ } return; }
            if (state === 'end') return;
            req.pause();
            buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
            pending = step().then((r) => {
                if (r === 'bad' || r === 'csrf') { finish(fail(r)); try { req.pause(); } catch (e) { /* gone */ } return; }
                if (!done) req.resume();
            }, () => finish(fail('io')));
        });
        // 'end' may come while the last piece is still being worked through (a paused stream that has ended)
        req.on('end', () => pending.then(() => {
            if (state !== 'end') return finish(fail('bad'));
            if (o.beforeFile && !asked) {
                let yes = false;
                try { yes = o.beforeFile(fields) === true; } catch (e) { yes = false; }
                if (!yes) return finish(fail('csrf'));
            }
            if (filename === null) return finish(fail('no_file'));
            finish({ ok: true, error: null, fields, filename, bytes: fileBytes });
        }));
        req.on('error', () => finish(fail('aborted')));
        req.on('close', () => { if (!req.complete) finish(fail('aborted')); });
    });
}

module.exports = { receive, boundaryOf, partHeaders, cleanName, HEAD_MAX, FIELD_MAX, PARTS_MAX };
