'use strict';
/**
 * util.js - what the feed adapters share: text in the old code pages (cp1250 for Poland, Latin-1 for France) without
 * ICU, a CSV line splitter, numbers with a decimal comma, GeoJSON geometry, a record template.
 */
const G = require('../geo');

/* windows-1250, 0x80..0xFF (0 where the code page has no character) */
const CP1250 = [
    0x20AC, 0, 0x201A, 0, 0x201E, 0x2026, 0x2020, 0x2021, 0, 0x2030, 0x0160, 0x2039, 0x015A, 0x0164, 0x017D, 0x0179,
    0, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0, 0x2122, 0x0161, 0x203A, 0x015B, 0x0165, 0x017E, 0x017A,
    0x00A0, 0x02C7, 0x02D8, 0x0141, 0x00A4, 0x0104, 0x00A6, 0x00A7, 0x00A8, 0x00A9, 0x015E, 0x00AB, 0x00AC, 0x00AD, 0x00AE, 0x017B,
    0x00B0, 0x00B1, 0x02DB, 0x0142, 0x00B4, 0x00B5, 0x00B6, 0x00B7, 0x00B8, 0x0105, 0x015F, 0x00BB, 0x013D, 0x02DD, 0x013E, 0x017C,
    0x0154, 0x00C1, 0x00C2, 0x0102, 0x00C4, 0x0139, 0x0106, 0x00C7, 0x010C, 0x00C9, 0x0118, 0x00CB, 0x011A, 0x00CD, 0x00CE, 0x010E,
    0x0110, 0x0143, 0x0147, 0x00D3, 0x00D4, 0x0150, 0x00D6, 0x00D7, 0x0158, 0x016E, 0x00DA, 0x0170, 0x00DC, 0x00DD, 0x0162, 0x00DF,
    0x0155, 0x00E1, 0x00E2, 0x0103, 0x00E4, 0x013A, 0x0107, 0x00E7, 0x010D, 0x00E9, 0x0119, 0x00EB, 0x011B, 0x00ED, 0x00EE, 0x010F,
    0x0111, 0x0144, 0x0148, 0x00F3, 0x00F4, 0x0151, 0x00F6, 0x00F7, 0x0159, 0x016F, 0x00FA, 0x0171, 0x00FC, 0x00FD, 0x0163, 0x02D9
];

function cp1250(buf) {
    let s = '';
    for (let i = 0; i < buf.length; i++) {
        const b = buf[i];
        s += b < 0x80 ? String.fromCharCode(b) : String.fromCharCode(CP1250[b - 0x80] || 0xFFFD);
    }
    return s;
}

/** Text of a feed: UTF-8 when it is valid UTF-8 (a BOM dropped), else the code page given. */
function text(buf, codepage) {
    const b = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF ? buf.slice(3) : buf;
    const u = b.toString('utf8');
    if (u.indexOf('�') < 0 && /[\u0080-￿]/.test(u)) return u;
    if (codepage === 'cp1250') return cp1250(b);
    return b.toString('latin1');
}

/** One CSV line with separator sep, "quoted" fields allowed. */
function splitLine(line, sep) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) {
            if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
        } else if (c === '"' && cur === '') q = true;
        else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out;
}

function lines(s) {
    return s.split(/\r?\n/).filter((l) => l.trim() !== '');
}

/** "49,97644444" or "+45.361" -> number, or NaN. */
function num(s) {
    const t = String(s === undefined || s === null ? '' : s).trim().replace(/^\+/, '').replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

const okPt = (lat, lon) => isFinite(lat) && isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 && !(lat === 0 && lon === 0);

/** A record of a feed with the fields every record has. */
function rec(source, ref, lat, lon, cc, fetched, conf) {
    return {
        id: source.split('_')[0] + ':' + ref, source, ref: String(ref), lat: G.r6(lat), lon: G.r6(lon), type: 'fixed', maxspeed: 0, bearing: null, bidir: false,
        road: null, country: cc, edited: null, fetched, conf
    };
}

/** A section record from a polyline [[lat, lon], ...] in driving order. */
function section(r, line) {
    const a = line[0], b = line[line.length - 1];
    r.type = 'average_section';
    r.lat = G.r6(a[0]);
    r.lon = G.r6(a[1]);
    r.bearing = G.norm(G.bearing(a[0], a[1], b[0], b[1]));
    r.section = { end_lat: G.r6(b[0]), end_lon: G.r6(b[1]), len_m: Math.round(G.lineLen(line)), line: G.thin(line, 32), unofficial: false, corridor: null, ord: null };
    return r;
}

/** GeoJSON coordinates [lon, lat(, z)] of a LineString / MultiLineString -> [[lat, lon], ...] (the parts joined). */
function geoLine(g) {
    if (!g || !Array.isArray(g.coordinates)) return null;
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
    if (!parts) return null;
    const out = [];
    parts.forEach((p) => (Array.isArray(p) ? p : []).forEach((c) => { if (Array.isArray(c) && okPt(c[1], c[0])) out.push([c[1], c[0]]); }));
    return out.length >= 2 ? out : null;
}

function geoPoint(g) {
    if (!g || !Array.isArray(g.coordinates)) return null;
    const c = g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' && Array.isArray(g.coordinates[0]) ? g.coordinates[0] : null;
    return c && okPt(c[1], c[0]) ? [c[1], c[0]] : null;
}

/** 0.9 for an official feed, 0.7 when its file is older than a year. */
function officialConf(feedDate, nowMs) {
    const t = Date.parse(feedDate || '');
    return isFinite(t) && nowMs - t > 365.25 * 86400000 ? 0.7 : 0.9;
}

/** A JSON answer of a portal -> the object, or throws { code: 'bad_json' }. */
function json(buf) {
    try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw Object.assign(new Error('bad json'), { code: 'bad_json' }); }
}

module.exports = { cp1250, text, splitLine, lines, num, okPt, rec, section, geoLine, geoPoint, officialConf, json };
