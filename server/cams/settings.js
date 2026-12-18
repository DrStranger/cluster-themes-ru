'use strict';
/**
 * settings.js - the camera base's tables and the owner's files, read the same way by both sides: the builder
 * (cams/main.js) and the receiver's module (lib/cams_web.js, which writes data/cams/in/*). Every clean*() takes what
 * came from a file and keeps only well-formed fields, so a broken or hand-edited file never breaks a pass.
 *
 *   countries.json   the 56 countries and territories: default mode, mobile, legal note, tier, fetch, bbox
 *   sources.json     the sources: licence, attribution, role, merge radius, schedule, urls; default (false: off until
 *                    the owner switches it on, South Tyrol's mobile checks of the day; else on); kind "file": camera
 *                    files the owner supplies in in/paid/<dir>/ (files.js), with warnDays / maxDays for their age
 *   in/settings.json { v, countries: { RS: { mode, mobile, fetch } }, sources: { osm: true }, accept: [{source, cc, held}],
 *                      refresh_n, at }                                                              (owner's overrides)
 *   in/manual.json   { v, items: [{ id, type, lat, lon, end_lat?, end_lon?, maxspeed, bearing, bidir, cc, unofficial, note, at }] }
 *   in/marks.json    { v, marks: [{ id, car, t, lat, lon, hdg, kmh, kind, k?, trip?, recv, state, decided?, rec?, hide? }] }
 */
const COUNTRIES = require('./countries.json').countries;
const SOURCES = require('./sources.json').sources;

const BY_CC = {};
COUNTRIES.forEach((c) => { BY_CC[c.cc] = c; });
const SRC = {};
SOURCES.forEach((s) => { SRC[s.id] = s; });
const MODES = ['warn', 'zone', 'off'];
const TYPES = ['fixed', 'red_light', 'average_section', 'mobile_zone', 'zone'];
const KINDS = ['camera', 'not_here', 'mobile'];
const BALKANS = ['RS', 'HR', 'BA', 'ME', 'MK', 'AL', 'XK', 'SI', 'BG', 'RO', 'GR', 'HU'];
/** Merge priority (lower wins). paid: a licensed base the owner supplies as files (SCDB), below his own records, the
 * official feeds and OpenStreetMap (18.12.2026): a merged camera keeps their id, place, bearing and limit, so the car's
 * «камеры нет» marks and the owner's hides, which name cameras by id, stay valid; the paid file adds its limit where
 * none is known. */
const ROLE_RANK = { own: 0, official: 1, curated: 2, osm: 3, paid: 3.5, other: 4 };
/**
 * The caps (bytes) of the builder's files the receiver reads (data/cams/out): what the real files need with room to
 * spare, no more, because dense JSON swells about 22 times when parsed (review S-2 of 17.12.2026). The builder warns
 * when a file it writes is over its cap (the receiver would take it for missing).
 */
const OUT_MAX = Object.freeze({ status: 1048576, summary: 1048576, marks_view: 1048576, cc_grid: 2 * 1048576, current: 262144 });

const CC_RE = /^[A-Z]{2}$/;
const SRC_RE = /^[a-z][a-z0-9_]{1,15}$/;
const HELD_RE = /^[a-z0-9_-]{6,60}$/;
const MAN_RE = /^[0-9a-f]{12}$/;
const MARK_RE = /^[a-z0-9-]{8,40}$/;
const CAR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const TRIP_RE = /^[A-Za-z0-9][A-Za-z0-9-]{5,63}$/;
const SET_RE = /^[a-z]{2}$|^(balkans|europe)$/;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const okLat = (v) => isNum(v) && v >= -90 && v <= 90;
const okLon = (v) => isNum(v) && v >= -180 && v <= 180;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanSettings(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const out = { v: 1, countries: {}, sources: {}, accept: [], refresh_n: 0, at: isNum(o.at) ? o.at : 0 };
    const cs = o.countries && typeof o.countries === 'object' ? o.countries : {};
    Object.keys(cs).forEach((cc) => {
        if (!BY_CC[cc] || !cs[cc] || typeof cs[cc] !== 'object') return;
        const x = cs[cc], y = {};
        if (MODES.indexOf(x.mode) >= 0) y.mode = x.mode;
        if (typeof x.mobile === 'boolean') y.mobile = x.mobile;
        if (typeof x.fetch === 'boolean') y.fetch = x.fetch;
        if (Object.keys(y).length) out.countries[cc] = y;
    });
    const ss = o.sources && typeof o.sources === 'object' ? o.sources : {};
    Object.keys(ss).forEach((id) => { if (SRC[id] && typeof ss[id] === 'boolean') out.sources[id] = ss[id]; });
    (Array.isArray(o.accept) ? o.accept : []).slice(-50).forEach((a) => {
        if (a && SRC[a.source] && (CC_RE.test(a.cc) || a.cc === '*') && HELD_RE.test(String(a.held))) out.accept.push({ source: a.source, cc: a.cc, held: a.held });
    });
    if (Number.isInteger(o.refresh_n) && o.refresh_n >= 0) out.refresh_n = o.refresh_n;
    return out;
}

/** The settings in force: the tables with the owner's overrides. -> { countries: { RS: {...row, mode, mobile, fetch} }, sources: { id: on } } */
function effective(settings) {
    const s = cleanSettings(settings);
    const countries = {};
    COUNTRIES.forEach((c) => { countries[c.cc] = Object.assign({}, c, s.countries[c.cc] || {}); });
    const sources = {};
    SOURCES.forEach((x) => { sources[x.id] = s.sources[x.id] !== undefined ? s.sources[x.id] : x.default !== false; });
    return { countries, sources, accept: s.accept, refresh_n: s.refresh_n };
}

/** The countries whose bbox holds the point (bboxes overlap at borders: Zagreb is in Slovenia's too). */
const inBox = (b, lat, lon) => !(lat < b[0] || lat > b[2] || lon < b[1] || lon > b[3]);
const boxesOf = (c) => (Array.isArray(c.boxes) ? c.boxes : [c.bbox]);
function candidates(lat, lon) {
    return COUNTRIES.filter((c) => boxesOf(c).some((b) => inBox(b, lat, lon))).map((c) => c.cc);
}

/**
 * The country of a point near a border, from the builder's grid of where each country's cameras are (out/cc_grid.json:
 * { cell: 0.05, cells: { '<i>:<j>': 'RS' | '*' } }): the one candidate country with cameras within 2 cells (~10 km),
 * else null.
 */
function countryByGrid(grid, lat, lon, cands) {
    if (!grid || !grid.cells || typeof grid.cells !== 'object' || !(grid.cell > 0)) return null;
    const ci = Math.floor(lat / grid.cell), cj = Math.floor(lon / grid.cell);
    const found = new Set();
    for (let i = ci - 2; i <= ci + 2; i++) {
        for (let j = cj - 2; j <= cj + 2; j++) {
            const v = grid.cells[i + ':' + j];
            if (typeof v === 'string' && BY_CC[v] && (!cands || cands.indexOf(v) >= 0)) found.add(v);
        }
    }
    return found.size === 1 ? Array.from(found)[0] : null;
}

/** The country a point is in, by the smallest bbox that holds it (a guess: borders are not followed; see candidates). */
function guessCountry(lat, lon) {
    let best = null, area = Infinity;
    COUNTRIES.forEach((c) => boxesOf(c).forEach((b) => {
        if (!inBox(b, lat, lon)) return;
        const a = (b[2] - b[0]) * (b[3] - b[1]);
        if (a < area) { area = a; best = c.cc; }
    }));
    return best;
}

/** "44.81234, 20.45678" (also with ';' or a space, or a decimal comma with a ';' between) -> [lat, lon] or null. */
function parsePoint(s) {
    if (typeof s !== 'string') return null;
    const t = s.trim();
    if (t.length > 60) return null;
    let m = /^(-?\d{1,2}(?:\.\d{1,8})?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d{1,8})?)$/.exec(t);
    if (!m) {
        m = /^(-?\d{1,2}(?:,\d{1,8})?)\s*;\s*(-?\d{1,3}(?:,\d{1,8})?)$/.exec(t);
        if (m) m = [m[0], m[1].replace(',', '.'), m[2].replace(',', '.')];
    }
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    if (!okLat(lat) || !okLon(lon)) return null;
    return [r6(lat), r6(lon)];
}

function cleanManualItem(x) {
    if (!x || typeof x !== 'object' || !MAN_RE.test(String(x.id)) || TYPES.indexOf(x.type) < 0 || !okLat(x.lat) || !okLon(x.lon) || !BY_CC[x.cc]) return null;
    const it = {
        id: x.id, type: x.type, lat: r6(x.lat), lon: r6(x.lon), maxspeed: Number.isInteger(x.maxspeed) && x.maxspeed >= 0 && x.maxspeed <= 300 ? x.maxspeed : 0,
        bearing: Number.isInteger(x.bearing) && x.bearing >= 0 && x.bearing <= 359 ? x.bearing : null, bidir: !!x.bidir, cc: x.cc,
        unofficial: !!x.unofficial, note: str(x.note, 80), at: isNum(x.at) ? x.at : 0
    };
    if (it.type === 'average_section') {
        if (!okLat(x.end_lat) || !okLon(x.end_lon)) return null;
        it.end_lat = r6(x.end_lat);
        it.end_lon = r6(x.end_lon);
    }
    return it;
}

function cleanManual(raw) {
    const items = raw && Array.isArray(raw.items) ? raw.items : [];
    return { v: 1, items: items.slice(0, 5000).map(cleanManualItem).filter(Boolean) };
}

/** A mark as the car sent it (API, already checked) or as kept in in/marks.json. */
function cleanMark(x) {
    if (!x || typeof x !== 'object' || !MARK_RE.test(String(x.id)) || !CAR_RE.test(String(x.car)) || !isNum(x.t) || !okLat(x.lat) || !okLon(x.lon) ||
        KINDS.indexOf(x.kind) < 0) return null;
    const m = {
        id: x.id, car: x.car, t: x.t, lat: r6(x.lat), lon: r6(x.lon), hdg: Number.isInteger(x.hdg) && x.hdg >= 0 && x.hdg <= 359 ? x.hdg : null,
        kmh: isNum(x.kmh) && x.kmh >= 0 && x.kmh <= 400 ? Math.round(x.kmh * 10) / 10 : 0, kind: x.kind,
        recv: isNum(x.recv) ? x.recv : 0, state: ['pending', 'accepted', 'rejected', 'returned'].indexOf(x.state) >= 0 ? x.state : 'pending'
    };
    if (Number.isInteger(x.k) && x.k >= 0 && x.k <= 0x7fffffff) m.k = x.k;
    if (typeof x.trip === 'string' && TRIP_RE.test(x.trip)) m.trip = x.trip;
    if (isNum(x.decided)) m.decided = x.decided;
    if (x.rec) {
        const r = cleanManualItem(Object.assign({}, x.rec, { id: '000000000000' }));
        if (r) { delete r.id; m.rec = r; }
    }
    if (typeof x.hide === 'string' && x.hide.length <= 80 && /^[a-z_]{2,12}:[A-Za-z0-9:._-]{1,64}$/.test(x.hide)) m.hide = x.hide;
    return m;
}

function cleanMarks(raw) {
    const marks = raw && Array.isArray(raw.marks) ? raw.marks : [];
    return { v: 1, marks: marks.slice(0, 20000).map(cleanMark).filter(Boolean) };
}

/** Merge priority of a source id: own 0, official 1, curated 2, osm 3, paid 3.5, other 4. */
function rank(source) {
    if (source === 'own') return 0;
    const s = SRC[source];
    return s ? (ROLE_RANK[s.role] !== undefined ? ROLE_RANK[s.role] : 4) : 4;
}
/** The role of a source id ('own' for the owner's records). */
const role = (source) => (source === 'own' ? 'own' : SRC[source] ? SRC[source].role : 'other');
/** A source of camera files the owner supplies (sources.json "kind": "file"). */
const isFile = (source) => !!(SRC[source] && SRC[source].kind === 'file');
/** A licensed base the owner pays for (role paid). */
const isPaid = (source) => role(source) === 'paid';
/** A day list (sources.json lifetimeH: South Tyrol's mobile checks of the day, it_bz): mobile police, not a place. */
const isDayList = (source) => !!(SRC[source] && SRC[source].lifetimeH);

module.exports = {
    OUT_MAX,
    COUNTRIES, SOURCES, BY_CC, SRC, MODES, TYPES, KINDS, BALKANS, CC_RE, SRC_RE, HELD_RE, MAN_RE, MARK_RE, CAR_RE, TRIP_RE, SET_RE,
    ROLE_RANK, cleanSettings, effective, guessCountry, candidates, countryByGrid, parsePoint, cleanManual, cleanManualItem, cleanMarks, cleanMark, rank, role, isFile, isPaid, isDayList, r6
};
