'use strict';
/**
 * geo.js - the little geometry the camera builder needs: distances (m), bearings (degrees clockwise from north),
 * points along a bearing, polylines. Spherical earth, good to a few metres at camera distances.
 */
const R = 6371008.8;
const RAD = Math.PI / 180;

function dist(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * RAD, p2 = lat2 * RAD;
    const dp = p2 - p1, dl = (lon2 - lon1) * RAD;
    const a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Initial bearing from 1 to 2, 0..359.999. */
function bearing(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** The point d metres from (lat, lon) along bearing brg. -> [lat, lon] */
function dest(lat, lon, brg, d) {
    const p1 = lat * RAD, l1 = lon * RAD, t = brg * RAD, a = d / R;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(a) + Math.cos(p1) * Math.sin(a) * Math.cos(t));
    const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(a) * Math.cos(p1), Math.cos(a) - Math.sin(p1) * Math.sin(p2));
    return [p2 / RAD, ((l2 / RAD + 540) % 360) - 180];
}

/** |a - b| on the circle, 0..180. */
function angDiff(a, b) {
    const d = Math.abs(((a - b) % 360 + 360) % 360);
    return d > 180 ? 360 - d : d;
}

const norm = (b) => ((Math.round(b) % 360) + 360) % 360;
/** The shortest average-speed section kept (m): shorter ones are a data error or a gantry pair, never a timed stretch. */
const MIN_SECTION_M = 200;
const r6 = (v) => Math.round(v * 1e6) / 1e6;

/** Length of a polyline [[lat, lon], ...] in metres. */
function lineLen(pts) {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    return s;
}

/** At most max points of a polyline, the ends kept, evenly picked. */
function thin(pts, max) {
    if (pts.length <= max) return pts.map((p) => [r6(p[0]), r6(p[1])]);
    const out = [];
    for (let i = 0; i < max; i++) {
        const p = pts[Math.round(i * (pts.length - 1) / (max - 1))];
        out.push([r6(p[0]), r6(p[1])]);
    }
    return out;
}

/**
 * Along-track and cross-track distance (m) of point P from the line starting at A with bearing brg (flat
 * approximation, good for a few km).
 */
function track(aLat, aLon, brg, pLat, pLon) {
    const d = dist(aLat, aLon, pLat, pLon);
    if (d < 0.01) return { along: 0, cross: 0 };
    const b = bearing(aLat, aLon, pLat, pLon);
    const t = (b - brg) * RAD;
    return { along: d * Math.cos(t), cross: d * Math.sin(t) };
}

module.exports = { dist, bearing, dest, angDiff, norm, r6, lineLen, thin, track, R, MIN_SECTION_M };
