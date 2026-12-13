'use strict';
/**
 * The bench's pages (bench/studio/API.md §2): the studio (bench/studio/index.html and its files, with a strict CSP),
 * and the engineer page (bench/page.html, served byte-for-byte as it is on disk with one fetch shim put in after
 * <head>, because it POSTs text bodies and every POST now has to say application/json). Bench only.
 */
const fs = require('fs');
const path = require('path');

const SHIM = "<script>(function(){var f=window.fetch;window.fetch=function(u,o){if(o&&o.method&&o.method!=='GET'){o=Object.assign({},o);o.headers=Object.assign({'content-type':'application/json'},o.headers||{});if(o.body===undefined||o.body===null)o.body='{}';}return f.call(window,u,o);};})();</script>";
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const STUDIO_HEADERS = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', svg: 'image/svg+xml', png: 'image/png' };
const FILE = /^[a-z0-9_-]+\.(js|css|html|svg|png)$/;
// files in bench/studio/ the browser never gets (server code)
const PRIVATE = { 'routes.js': true };

function make(benchDir) {
    const studioDir = path.join(benchDir, 'studio');

    function notFound(res) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); }

    /** GET /engineer (and / with only=1): page.html with the shim. */
    function engineer(res) {
        let html;
        try { html = fs.readFileSync(path.join(benchDir, 'page.html'), 'utf8'); } catch (e) { return notFound(res); }
        const m = /<head[^>]*>/i.exec(html);
        const out = m ? html.slice(0, m.index + m[0].length) + SHIM + html.slice(m.index + m[0].length) : SHIM + html;
        // no other site may frame it (its buttons drive the bench, and a framed page's fetches pass the Origin check)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
            'content-security-policy': "frame-ancestors 'none'" });
        res.end(out);
    }

    /** GET /: the studio, or a short note while its page isn't there yet. */
    function index(res) {
        const f = path.join(studioDir, 'index.html');
        let html;
        try { html = fs.readFileSync(f); } catch (e) {
            html = Buffer.from('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Cat Clusters Studio</title>' +
                '<body style="font:16px system-ui;background:#111;color:#ddd;padding:40px">' +
                '<h1>Cat Clusters Studio</h1><p>Страницы студии ещё нет (bench/studio/index.html).</p>' +
                '<p><a style="color:#8cf" href="/engineer">Инженерный режим</a></p></body></html>');
        }
        res.writeHead(200, Object.assign({ 'content-type': TYPES.html, 'cache-control': 'no-store' }, STUDIO_HEADERS));
        res.end(html);
    }

    /** GET /studio/<file>: one level, a known type, inside bench/studio/. */
    function file(res, name) {
        const m = FILE.exec(name);
        if (!m || PRIVATE[name]) return notFound(res);
        const f = path.join(studioDir, name);
        let real;
        try { real = fs.realpathSync(f); } catch (e) { return notFound(res); }
        const root = fs.realpathSync(studioDir);
        if (path.dirname(real) !== root) return notFound(res);
        // read whole before the 200 goes out (the files are small): a file gone or unreadable is a 404, never an
        // unhandled stream error that would take the server down
        let buf;
        try {
            if (!fs.statSync(real).isFile()) return notFound(res);
            buf = fs.readFileSync(real);
        } catch (e) { return notFound(res); }
        const type = m[1];
        const headers = { 'content-type': TYPES[type], 'x-content-type-options': 'nosniff' };
        if (type === 'html') Object.assign(headers, STUDIO_HEADERS);
        headers['cache-control'] = type === 'js' || type === 'css' || type === 'html' ? 'no-store' : 'no-cache';
        res.writeHead(200, headers);
        res.end(buf);
    }

    return { engineer, index, file };
}

module.exports = { make, SHIM, CSP };
