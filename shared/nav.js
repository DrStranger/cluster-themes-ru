'use strict';
/**
 * Ported from cauliflowermossgrape/idrive7-apps Redline (MIT), directions by its authors
 * (apps/redline/nav.js at 23ead63, with the subscription and query part of apps/redline/navlog.js).
 * HUD Widgets' "nav" widget (hud.js) draws what this file says to show; hud_nav.js draws the picture.
 *
 * The data side: what BMW's guidance service says about the next turn and the lanes, decoded into one small object
 * the HUD draws. Read-only: subscriptions and one query method (GuidanceEventList.queryContent), never a write.
 *
 * Where it comes from (proven by Redline on a G21 with CarPlay / Apple Maps, 2026-11-09; Waze over CarPlay sends the
 * car no turns, checked 2026-11-10; BMW's own navigation and Android Auto not yet seen):
 *   - GuidanceEventList.queryContent (asked here once a second while a route runs and the directions are on):
 *     viewContent[0].eventsInView[], each a union keyed by its kind (intersection, branch, roundabout,
 *     destinationManeuver, ...). The first is the next turn; a second one, when there, is the turn after it.
 *   - Guidance.currentLaneGuiding and ProjectedModeGuiding.currentLaneGuiding (the same rows, ~1 Hz while lanes
 *     apply; rows: [] when none).
 *   - Guidance.conclusiveDart, the same union under .maneuver: BMW's own navigation (CarPlay leaves it empty).
 *   - Whether a route runs: Guidance.guidanceState / guidingProvider, CarPlay's and Android Auto's
 *     projectedGuidanceActive (guidanceState stays INACTIVE during CarPlay routes).
 * The interfaces are the ones jaimeen77's Cluster Redline reads (jaimeen77-cmyk/apps, MPL-2.0); none of its code
 * is used, the decoder is Redline's own, written from the replies a car sent.
 * Second source (0.28.0, fromWoc / pick below): Maps on cluster's (waze-on-cluster's) own next turn from its status
 * file, taken only while BMW's event list gives none and only fresh; never a street name.
 *
 * The object (null when there's nothing to show):
 *   { kind, dir, geom, exit, exitAngle, side, flag, stop, dist: '450', unit: 'm', road, lanes, unreliable, then, t, src }
 *   kind: 'turn' (dir: TurnDirection: STRAIGHT_ON, LEFT, SLIGHT_LEFT, HARD_LEFT, UTURN_LEFT, the right ones, NONE),
 *         'branch' (dir: BranchType: BRANCH_LEFT, FORK_RIGHT, TRIPLE_FORK_STRAIGHT, HIGHWAY_OUT_RIGHT, OVERPASS...),
 *           both with geom: detailedGeometry (ManeuverGeometry: EXIT_RIGHT_TAKE_LEFT, THREE_WAY_FORK_TAKE_CENTER...)
 *           when the car gives one (null for UNDEFINED, the only value seen yet),
 *         'roundabout' (exit: the exit's number, exitAngle as the car gives it, side: the traffic side 'left' / 'right'),
 *         'keep' (dir LEFT / RIGHT: along the main road), 'lanechange' (dir LEFT / RIGHT),
 *         'destination' (dir: LEFT / CENTER / RIGHT / NOT_DIGITIZED; flag false: a stopover, stop its number),
 *         'transport' (dir FERRY / CAR_TRAIN: onto a ferry or a car train),
 *         'follow' (a kind not in the car's catalog: "follow the route")
 *   Not turns, skipped, so they never stand in for the next turn: points of interest, lane rows, traffic, route
 *   segments, tunnels, borders, toll gates, passive manoeuvres (straight through), speed cameras and limits,
 *   dangerous curves, school zones, placeholders (GAP / LOADING_INDICATOR).
 *   dist, unit: as the car formats them ('1' 'km', '450' 'm'); null when it gives none
 *   lanes: { lanes: [{ follow, others: [], hi, info }], rec, markers } or null
 *   src: 'events' (the event list), 'dart' (BMW's own navigation) or 'woc' (Maps on cluster's, fromWoc; via: whose)
 *
 * Safety (all Redline's): a turn older than STALE_MS (3 s) isn't shown; a reply asked before the route ended or
 * changed hands is dropped; no arrow while two phones claim a route; a direction the car's catalog doesn't name is
 * the "follow the route" dot, never a guessed arrow; the event list is asked once a second only while a route runs
 * and the directions are wanted (probe below), with a back-off after failures. view() also works out Redline's
 * "give way to BMW's card" (BMW's own navigation with no readable turn for 15 s); HUD Widgets only logs it (hud.js).
 * Never throws: everything is caught. Street names never go to the log (their length only).
 *
 * Arrival (0.30.0, Track's map window "ARRIVE 18:42 · 23 MIN · 12 KM", the HUD's {{eta}}): Guidance.finalDestinationInfo
 * (the route's last destination: the time left, travelTime in s, the arrival's hour and minute as the phone or BMW's
 * navigation gives them, and the distance; seen on the owner's F40 with CarPlay in waze-on-cluster's log of Dec 13-14
 * 2026, every 20-40 s while a route runs). decodeDest walks the decoded value (the member names are logged once, never
 * a value: the destination is where the driver goes): travelTime from 1 s to 4 days, a nested { hour, minute } whose
 * "invalid" is not set, the distance as formattedDistance ({ distance, unit }). Anything else, no route, the route's
 * end or another phone taking it over (not its start: the value may come just before): none.
 * eta(now, offset) checks the hour against the head unit's local time (offset: minutes east of UTC, hud.js
 * _localOffset) plus the time left when the value came (as waze-on-cluster's card does): within ARRIVE_SLACK_S its
 * hour, off by whole quarter hours (a time zone) the local time plus the time left, else or with no local time no
 * arrival time at all (the minutes and the distance still). The minutes count down between values by the steady clock.
 * The distance: the value's, else the event list's distance to the destination while its turn is fresh, else none.
 */


const STALE_MS = 3000;       // a turn or lanes older than this aren't shown
const NEAR_M = 1000;         // "Near turns": under this ("1 km" is not yet; lanes always)
const TRAVEL_MAX_S = 4 * 24 * 3600;   // finalDestinationInfo: a time left over this is no time (0xffffffff: no route)
const ARRIVE_SLACK_S = 120;  // the arrival's hour agrees with the local time plus the time left within this

const UNITS = { KM: 'km', METER: 'm', MILE_UK: 'mi', MILE_US: 'mi', YARD: 'yd', FEET: 'ft' };
const UNIT_M = { km: 1000, m: 1, mi: 1609.344, yd: 0.9144, ft: 0.3048 };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : null);

/*
 * The enums that decide an arrow, from the car's catalog (navigation.GuidingTypes, CommonTypes.DistanceUnit):
 * index = the number a firmware might send instead of the name. A value that is neither a name nor one of these
 * numbers gives no direction (the "follow the route" dot), never a guessed arrow.
 */
const ENUMS = {
    TurnDirection: ['NONE', 'STRAIGHT_ON', 'LEFT', 'SLIGHT_LEFT', 'HARD_LEFT', 'RIGHT', 'SLIGHT_RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT', 'UTURN_LEFT'],
    BranchType: [null, 'BRANCH_LEFT', 'BRANCH_RIGHT', 'HIGHWAY_IN_LEFT', 'HIGHWAY_IN_RIGHT', 'HIGHWAY_IN_STRAIGHT', 'HIGHWAY_OUT_LEFT', 'HIGHWAY_OUT_RIGHT',
        'HIGHWAY_OUT_STRAIGHT', 'FORK_LEFT', 'FORK_RIGHT', 'TRIPLE_FORK_LEFT', 'TRIPLE_FORK_RIGHT', 'TRIPLE_FORK_STRAIGHT', 'OVERPASS', 'UNDERPASS'],
    Side: [null, 'LEFT', 'RIGHT'],
    DestinationPosition: [null, 'LEFT', 'CENTER', 'RIGHT', 'NOT_DIGITIZED'],
    MainRoadDirection: ['LEFT', 'RIGHT'],
    VehicleTransportationType: ['FERRY', 'CAR_TRAIN'],
    AdditionalLaneInfo: ['NONE', 'ELLIPSIS', 'BUS', 'HOV', 'SCOOTER', 'BIKE', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH', 'BLOCKED'],
    LaneMarker: [null, 'SOLID', 'DASHED'],
    DistanceUnit: ['NONE', 'KM', 'MILE_UK', 'MILE_US', 'METER', 'YARD', 'FEET'],
    ProjectedModeGuidingProvider: ['NONE', 'CAR_PLAY', 'ANDROID_AUTO', 'CAR_LIFE', 'OTHER'],
    ManeuverGeometry: [null, 'TWO_WAY_FORK_TAKE_LEFT', 'TWO_WAY_FORK_TAKE_RIGHT', 'THREE_WAY_FORK_TAKE_LEFT', 'THREE_WAY_FORK_TAKE_CENTER',
        'THREE_WAY_FORK_TAKE_RIGHT', 'EXIT_LEFT_TAKE_LEFT', 'EXIT_LEFT_TAKE_RIGHT', 'EXIT_RIGHT_TAKE_LEFT', 'EXIT_RIGHT_TAKE_RIGHT',
        'EXIT_LEFT_TWO_WAY_FORK_TAKE_LEFT_LEFT', 'EXIT_LEFT_TWO_WAY_FORK_TAKE_LEFT_RIGHT', 'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_LEFT',
        'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_RIGHT', 'TWO_WAY_FORK_OVERPASS_LEFT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_LEFT_TAKE_RIGHT',
        'TWO_WAY_FORK_OVERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_RIGHT_TAKE_RIGHT', 'TWO_WAY_FORK_UNDERPASS_LEFT_TAKE_LEFT',
        'TWO_WAY_FORK_UNDERPASS_LEFT_TAKE_RIGHT', 'TWO_WAY_FORK_UNDERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_UNDERPASS_RIGHT_TAKE_RIGHT',
        'TWO_WAY_FORK_OVERPASS_LEFT_UNDERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_LEFT_UNDERPASS_RIGHT_TAKE_RIGHT',
        'TWO_WAY_FORK_UNDERPASS_LEFT_OVERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_UNDERPASS_LEFT_OVERPASS_RIGHT_TAKE_RIGHT',
        'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_LEFT', 'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_CENTER', 'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_RIGHT',
        'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_LEFT', 'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_CENTER', 'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_RIGHT'],
};
/** An enum value as its catalog name, or null (not a name or number of that enum). */
function enumOf(type, v) {
    const names = ENUMS[type];
    if (typeof v === 'string') return names.indexOf(v) >= 0 ? v : null;
    if (typeof v === 'number' && v >= 0 && v < names.length && v === Math.floor(v)) return names[v];
    return null;
}

/** The union's kind and its body: { kind, body } for { intersection: {...} } (null / undefined members ignored). */
function unionOf(e) {
    if (!isObj(e)) return null;
    const keys = Object.keys(e).filter((k) => isObj(e[k]));
    if (keys.length !== 1) return null;
    return { kind: keys[0], body: e[keys[0]] };
}

/** The street (or exit) name: the description's text pieces joined. '' when none. */
function roadOf(b) {
    const els = b && b.description && Array.isArray(b.description.elements) ? b.description.elements : [];
    return els.map((x) => (x && typeof x.text === 'string' ? x.text : '')).filter((s) => s).join(' ').trim();
}

/** Text safe for one log line or the HUD's fonts: no control characters, any space as a plain one. */
function safeLog(t) { return String(t).replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, ' ').trim(); }
const FRACTIONS = { '\u00bd': '.5', '\u00bc': '.25', '\u00be': '.75' };
/**
 * formattedDistance as the car gives it: { dist: '450', unit: 'm', uk }; unit NONE (or unknown): no distance.
 * The text made safe: control characters out, odd spaces plain, fractions (\u00bd mi) as decimals, a unit the car
 * put in the text too ("0 m") taken out. uk: UK miles and yards (the "then" gap in yards, not feet).
 */
function distOf(b) {
    const f = b && b.formattedDistance, unitName = f ? enumOf('DistanceUnit', f.unit) : null;
    let d = f ? str(f.distance) : null;
    const u = unitName ? UNITS[unitName] : null;
    if (d !== null) {
        d = safeLog(d).replace(/^(\d*)([\u00bd\u00bc\u00be])/, (x, n, fr) => (n || '0') + FRACTIONS[fr]);
        if (u) d = d.replace(new RegExp('\\s*' + u + '$', 'i'), '').trim();
    }
    if (!d || !u || !/\d/.test(d)) return { dist: null, unit: null, uk: false };
    return { dist: d, unit: u, uk: unitName === 'MILE_UK' || unitName === 'YARD' };
}

/** About how far, in metres, from the car's own text ('0,5' km = 500 m); null if it can't be read. */
function metres(m) {
    if (!m || !m.dist || !m.unit) return null;
    // "1,234" and "1 234" (thousands) are 1234, "1,5" (a decimal comma) is 1.5
    const t = String(m.dist).trim(), v = parseFloat(/^\d{1,3}([, ]\d{3})+$/.test(t) ? t.replace(/[, ]/g, '') : t.replace(',', '.'));
    return isFinite(v) ? v * UNIT_M[m.unit] : null;
}

/** The value's member names, nested ones as a.b (no values: the log's line), at most 400 characters. */
function memberNames(v) {
    const out = [];
    const walk = (o, pre, depth) => {
        if (!isObj(o) || depth > 4) return;
        Object.keys(o).forEach((k) => { out.push(pre + k); walk(o[k], pre + k + '.', depth + 1); });
    };
    try { walk(v, '', 0); } catch (e) { /* what there is */ }
    return out.join(' ').slice(0, 400);
}

/**
 * Guidance.finalDestinationInfo as { travel (s), hm: { h, m, s } | null, dist: { dist, unit } | null }, or null (no
 * route, or nothing readable): travelTime 1 s .. TRAVEL_MAX_S, a nested { hour, minute (, seconds) } not marked invalid,
 * the distance from a nested formattedDistance / { distance, unit } (distOf). Walks at most 4 levels.
 */
function decodeDest(v) {
    if (!isObj(v)) return null;
    let travel = null, hm = null, dist = null;
    const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
    const walk = (o, depth) => {
        if (!isObj(o) || depth > 4) return;
        if (travel === null && num(o.travelTime) !== null) travel = o.travelTime;
        if (hm === null && num(o.hour) !== null && num(o.minute) !== null) {
            const bad = Object.keys(o).some((k) => /invalid/i.test(k) && (o[k] === true || o[k] === 1));
            const sec = num(o.seconds) !== null ? o.seconds : num(o.second) !== null ? o.second : 0;
            hm = bad || o.hour < 0 || o.hour > 23 || o.minute < 0 || o.minute > 59 || sec < 0 || sec > 59 ? false : { h: o.hour, m: o.minute, s: sec };
        }
        if (dist === null) {
            const f = isObj(o.formattedDistance) ? o.formattedDistance : o.distance !== undefined && o.unit !== undefined ? o : null;
            if (f) { const d = distOf({ formattedDistance: f }); if (d.dist) dist = { dist: d.dist, unit: d.unit }; }
        }
        Object.keys(o).forEach((k) => { if (isObj(o[k])) walk(o[k], depth + 1); });
    };
    walk(v, 0);
    if (travel === null || travel < 1 || travel > TRAVEL_MAX_S || !hm) return null;
    return { travel: Math.round(travel), hm, dist };
}

/*
 * Union members (GuidanceEventUnion, 22 in the car's catalog) that aren't a manoeuvre: skipped. Most aren't asked
 * for (eventQuery's includedTypes), but if one comes it mustn't hide the turn after it.
 */
const SKIP = { pointOfInterest: 1, laneGuiding: 1, trafficEvent: 1, trafficFlowItem: 1, routeSegmentItem: 1, placeholderElement: 1,
    tunnel: 1, border: 1, tollgate: 1, passiveManeuver: 1, speedLimitAssist: 1, speedLimit: 1, speedCamera: 1, speedSectionCamera: 1,
    dangerousCurve: 1, schoolZone: 1 };
/** detailedGeometry when it says something (not UNDEFINED / NONE / missing). */
function geomOf(b) { return enumOf('ManeuverGeometry', b.detailedGeometry); }


/**
 * One route event (an eventsInView item, or conclusiveDart.maneuver) as Redline's object, without t / src / lanes.
 * null for kinds that aren't a manoeuvre (lane rows, points of interest, empty).
 */
function decodeEvent(e) {
    const u = unionOf(e);
    if (!u) return null;
    const b = u.body, d = distOf(b);
    if (SKIP[u.kind]) return null;
    const dtd = Number(b.distanceToDestination);
    const m = { kind: null, dir: null, geom: null, exit: null, exitAngle: null, side: null, flag: null, stop: null, dist: d.dist, unit: d.unit, uk: d.uk, road: roadOf(b), unreliable: b.unreliable === true,
        dtd: isFinite(dtd) && dtd >= 0 ? dtd : null };
    switch (u.kind) {
    case 'intersection':
        m.kind = 'turn'; m.dir = enumOf('TurnDirection', b.direction) || 'NONE'; m.geom = geomOf(b);
        break;
    case 'branch':
        m.kind = 'branch'; m.dir = enumOf('BranchType', b.branchType) || 'NONE'; m.geom = geomOf(b);
        break;
    case 'roundabout': {
        m.kind = 'roundabout';
        const n = Number(b.exitNumber), a = Number(b.exitAngle);
        // UInt8 / UInt16 in the catalog: 255 / 65535-like values are "unknown", not exit 255 or a 15 degree angle
        m.exit = isFinite(n) && n > 0 && n < 100 ? Math.round(n) : null;
        m.exitAngle = isFinite(a) && a >= -360 && a <= 720 ? ((a % 360) + 360) % 360 : null;
        // driveDirection: the traffic side (LEFT: drive on the left, clockwise roundabouts; seen: LEFT on the drive, in
        // Australia, with a lane for right turns and U-turns). exitAngle: degrees clockwise from straight on (hud-nav.js)
        // missing or unknown: left (the only side seen on a car yet; the arrow still points at the exit's angle)
        m.side = enumOf('Side', b.driveDirection) === 'RIGHT' ? 'right' : 'left';
        break;
    }
    case 'alongMainRoad':
        m.kind = 'keep'; m.dir = enumOf('MainRoadDirection', b.mainRoadDirection) || 'NONE';
        break;
    case 'laneChange':
        m.kind = 'lanechange'; m.dir = enumOf('Side', b.changeSide) || 'NONE';
        break;
    case 'destinationManeuver':
        m.kind = 'destination'; m.dir = enumOf('DestinationPosition', b.position) || 'CENTER';
        // a stopover on the way: isCheckeredFlag false (the drive's destination: true)
        m.flag = b.isCheckeredFlag !== false;
        m.stop = isFinite(Number(b.stopOverNumber)) && Number(b.stopOverNumber) > 0 ? Math.round(Number(b.stopOverNumber)) : null;
        break;
    case 'vehicleTransportation':
        m.kind = 'transport'; m.dir = enumOf('VehicleTransportationType', b.type) || 'FERRY';
        break;
    default:
        // a kind newer than the catalog: shown as "follow the route" (a dot) if it has a distance, logged by kind
        if (!b.formattedDistance) return null;
        m.kind = 'follow'; m.dir = u.kind;
    }
    return m;
}

/**
 * A queryContent reply: { ok, error, events: [decoded...], raw: number of events }. ok false: an error reply or no
 * view (the turn isn't known; not the same as "no turns ahead").
 */
function decodeEvents(reply) {
    const out = { ok: false, error: null, events: [], raw: 0, uids: [] };
    if (!isObj(reply)) { out.error = 'no reply'; return out; }
    const err = reply.GuidanceEventListError;
    if (err !== undefined && err !== 'NO_ERROR' && err !== 0) { out.error = String(err); return out; }
    const v = Array.isArray(reply.viewContent) ? reply.viewContent[0] : null;
    const evs = v && Array.isArray(v.eventsInView) ? v.eventsInView : null;
    if (!evs) { out.error = 'no view'; return out; }
    out.ok = true; out.raw = evs.length;
    evs.forEach((e) => {
        const body = e && isObj(e.maneuver) ? e.maneuver : e, m = decodeEvent(body);
        if (!m) return;
        // each event's uid (CarPlay numbers its turns 1, 2, 3...: an older turn has a smaller one), null without
        const u = unionOf(body), uid = u && u.body ? Number(u.body.uid) : NaN;
        out.events.push(m); out.uids.push(isFinite(uid) ? uid : null);
    });
    return out;
}

/** The kinds in a reply (the union keys), for the log. */
function kindsOf(reply) {
    const v = isObj(reply) && Array.isArray(reply.viewContent) ? reply.viewContent[0] : null;
    const evs = v && Array.isArray(v.eventsInView) ? v.eventsInView : [];
    return evs.map((e) => { const u = unionOf(e && isObj(e.maneuver) ? e.maneuver : e); return u ? u.kind : '?'; });
}

/** Guidance.conclusiveDart: its manoeuvre, or null (CarPlay leaves it at an empty pointOfInterest). */
function decodeDart(v) {
    return isObj(v) && isObj(v.maneuver) ? decodeEvent(v.maneuver) : null;
}

/**
 * currentLaneGuiding: { lanes: [{ follow, others, hi, info }], rec, markers } for the first row, or null (no rows).
 *   follow: the arrow to take in that lane (NONE: none, the lane isn't for this route), others: its other arrows,
 *   hi: highlighted (a lane to be in), info: additionalLaneInfo (NONE, bus, HOV...), rec: the recommended lane's
 *   index, markers: the lines between lanes (DASHED / SOLID), one more than lanes.
 */
function decodeLanes(v) {
    const row = isObj(v) && Array.isArray(v.rows) ? v.rows[0] : null;
    if (!isObj(row) || !Array.isArray(row.lanes) || !row.lanes.length) return null;
    // at most 16 (the HUD shows 6 of them, round the ones to take: hud-nav.js laneWindow)
    const lanes = row.lanes.slice(0, 16).map((l) => {
        l = isObj(l) ? l : {};
        // the arrows to take: directionsToFollow (a lane can be for straight on and right), else directionToFollow
        const list = (a) => (Array.isArray(a) ? a : []).map((x) => enumOf('TurnDirection', x)).filter((s) => s && s !== 'NONE');
        let follows = list(l.directionsToFollow);
        const one = enumOf('TurnDirection', l.directionToFollow) || 'NONE';
        if (one !== 'NONE' && follows.indexOf(one) < 0) follows = [one].concat(follows);
        const others = list(l.otherDirections).filter((s) => follows.indexOf(s) < 0);
        return { follow: follows[0] || 'NONE', follows: follows, others: others, hi: l.isHighlighted === true, info: enumOf('AdditionalLaneInfo', l.additionalLaneInfo) || 'NONE' };
    });
    const rec = Number(row.recommendedCarPositionLaneIndex);
    return {
        lanes: lanes,
        rec: isFinite(rec) && rec >= 0 && rec < lanes.length ? rec : null,
        markers: Array.isArray(row.laneMarkers) ? row.laneMarkers.map((x) => enumOf('LaneMarker', x)) : [],
    };
}

/** A route for certain: BMW's guidance active, or the phone's (CarPlay / Android Auto) guiding. */
function routeSure(r) { return r.state === 'ACTIVE' || r.state === 2 || r.carplay === true || r.aa === true; }
/**
 * Two phones and no telling whose turns these are: both say they're guiding, or BMW names one as the provider while
 * the other says it's guiding (the check jaimeen77's Cluster Redline makes: "navigation_provider_mismatch").
 * No arrow then (it could be the other phone's route), and no giving way either: the tach stays.
 */
function phonesMismatch(r) {
    if (r.carplay === true && r.aa === true) return true;
    return (r.provider === 'CAR_PLAY' && r.aa === true && r.carplay !== true) || (r.provider === 'ANDROID_AUTO' && r.carplay === true && r.aa !== true);
}
/** True while some navigation runs: BMW's own, or the phone's (CarPlay / Android Auto). */
function routingOf(r) {
    return r.state === 'ACTIVE' || r.state === 2 || r.carplay === true || r.aa === true ||
        (r.provider !== null && r.provider !== undefined && r.provider !== 'NONE' && r.provider !== 0);
}

/*
 * "Then": the turn after the next, when it comes close behind it (to be in the right lane for both: two lanes turn
 * right and the next turn is left: the left one of them). CarPlay sends a second turn only when Apple Maps shows
 * its own "Then" (the 2026-11-09 drive: a motorway exit then a right turn, straight on then right, a roundabout then
 * the destination), with no distance (unit NONE, rawDistance a fixed 500, the same distance to the destination):
 * shown as it comes. With a distance (BMW's own navigation lists every turn), shown only within THEN_M.
 */
const THEN_M = 150;          // 11 s at 50 km/h: time to pick the lane for both turns
/*
 * Two things the 2026-11-09 drive showed CarPlay doing (redline-nav-carplay-2026-11-09.txt), both seen on the HUD as
 * a "then" that made no sense (2026-11-10 drive: a roundabout straight on, "then" a left / right):
 *   - just after a turn, for one reply, the turn just made listed after the new one (07:27:33: straight on, "then"
 *     the right just taken). Its uid is older (smaller) than the new turn's: dropped (staleThen).
 *   - after a straight on, the turn after it however far it is (07:27:35: straight on, "then" a motorway exit 5.1 km
 *     on). The phone gives no gap (the second turn carries the first's distance to the destination). The two real
 *     "then"s of the drive came after a turn (an exit, then right 360 m on; a roundabout, then the destination
 *     250 m on). So with no gap known, no "then" after a straight on (a roundabout's straight-on exit included).
 */
const STRAIGHT_DEG = 30;     // a roundabout exit within this of straight on counts as straight on
/** Whether m goes straight on (no turn to make: its "then", with no gap, may be far away). */
function straightOn(m) {
    if (!m) return false;
    if (m.kind === 'turn') return m.dir === 'STRAIGHT_ON';
    if (m.kind === 'roundabout' && typeof m.exitAngle === 'number') return Math.min(m.exitAngle, 360 - m.exitAngle) <= STRAIGHT_DEG;
    return false;
}
/** Whether the second event is older than the first (the turn just made, still listed): uids from decodeEvents. */
function staleThen(uids) {
    return !!uids && typeof uids[0] === 'number' && typeof uids[1] === 'number' && uids[1] < uids[0];
}
/** The hint for the turn after a: { kind, dir, ..., gap: metres between them or null }, or null (none, or too far). */
function thenOf(a, b) {
    if (!a || !b || b.kind === 'follow') return null;
    const same = [a.kind, a.dir, a.geom, a.exit, a.road].join('|') === [b.kind, b.dir, b.geom, b.exit, b.road].join('|');
    // how far apart: shown only from the distances to the destination (exact); the turns' own texts are rounded
    // (300 m / 1.1 km), good enough to decide, not to print
    let gap = null, shown = false;
    if (a.dtd !== null && b.dtd !== null && a.dtd - b.dtd > 0) { gap = a.dtd - b.dtd; shown = true; }
    else if (metres(a) !== null && metres(b) !== null && metres(b) >= metres(a)) gap = metres(b) - metres(a);
    if (same && (gap === null || gap <= 0)) return null;           // the same turn listed twice
    // no distance at all: the phone decided it's close (it sends a second turn only then)
    if (gap === null) return b.dist === null && !straightOn(a) ? Object.assign({}, b, { gap: null }) : null;
    return gap <= THEN_M ? Object.assign({}, b, { gap: shown ? gap : null }) : null;
}

/** One short log line for a manoeuvre, without the street (its length only). */
function describe(m) {
    if (!m) return 'none';
    const kindOf = (x) => (x.kind === 'roundabout' ? 'roundabout exit ' + (x.exit || '?') + (x.exitAngle !== null && x.exitAngle !== undefined ? ' at ' + x.exitAngle : '') + ' (' + x.side + ')'
        : x.kind + ' ' + x.dir + (x.geom ? ' ' + x.geom : '') + (x.kind === 'destination' && x.flag === false ? ' stopover ' + (x.stop || '?') : ''));
    const what = kindOf(m);
    return what + ' ' + (m.dist ? safeLog(m.dist) + ' ' + m.unit : '-') + (m.road ? ' <' + m.road.length + ' chars>' : '') +
        (m.lanes ? ' lanes ' + m.lanes.lanes.map((l) => (l.hi ? '*' : '') + l.follow).join(',') : '') + (m.unreliable ? ' unreliable' : '') +
        (m.then ? ' then ' + kindOf(m.then) + (m.then.gap !== null ? ' after ' + Math.round(m.then.gap) + ' m' : '') : '');
}

/*
 * Giving way, and why it's rare and lasts for the route (2026-11-09 lifecycle review, cluster-render's README):
 * when Redline drops its layers the HUD slot stays mapped, empty and transparent for hud_linger_ms (3 s, after a
 * 250 ms fade): nothing shows, neither the tach nor BMW's card. Then BMW's card (parked behind Redline) is shown,
 * and Redline asking again is parked behind it until BMW unmaps it, at the route's end. So:
 *   - Redline gives way only after GIVE_WAY_MS with no readable turn on a route for certain, counted from the
 *     latest of the route's start, the last readable turn and the directions coming back on: short gaps (a slow or
 *     failed call, a reply without a turn, the shared native queue busy) show the tach without an arrow, never a
 *     stale one, and never blank the HUD.
 *   - Never for a guide whose turns it has read this drive (2026-11-10: a U-turn in a cul-de-sac, Apple Maps
 *     working out the new route for over 15 s, Redline gave way and BMW's card stuck on "Calculating Route" for the
 *     rest of the trip). Its turns will come again: the tach without an arrow until they do.
 *   - Once it has given way it stays out for the route (no flapping, no blank gaps): until the route ends, or no
 *     reply at all has come for BACK_MS (CarPlay unplugged with its "guiding" flag left on). Coming back while
 *     BMW's card is up only parks Redline behind it.
 */
const GIVE_WAY_MS = 15000;
const BACK_MS = 60000;
/** A clock that never jumps (the head unit's time is set from GPS, backwards or forwards): ms. */
function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/**
 * The state behind the HUD's directions: fed the values as they come (with the time), asked for what to show.
 * now is a parameter everywhere so the tests can drive the clock.
 */
function Tracker() {
    const route = { state: null, provider: null, carplay: false, aa: false, since: null, sureSince: -Infinity, resetAt: -Infinity, sureSeen: false };
    let turn = null, turnAt = 0, dart = null, dartAt = 0, lanes = null, lanesAt = -Infinity, lastErr = null;
    // the last readable turn (giving way counts from it), the last reply of any kind, the current turn's identity
    let lastTurnAt = -Infinity, lastDataAt = -Infinity, turnKey = '';
    // given way for this route; when the directions were last asked for (coming back on after a pause restarts the count)
    let gaveWay = false, lastViewAt = -Infinity, resumedAt = -Infinity;
    // the route's arrival (finalDestinationInfo, decodeDest) with the steady and the wall clock when it came
    let dest = null;
    // the guides whose turns Redline has read this drive (CAR_PLAY, ANDROID_AUTO, BMW): never given way to again
    const readable = {};
    // a phone left named as the provider after its route was cancelled, on a car that sends the phones' "guiding"
    // flags (sureSeen) with that flag off: it's BMW's own route now, not the phone's (2026-11-10 review: BMW's nav
    // started after a cancelled CarPlay route counted as CarPlay, read this drive, so Redline never gave way to it)
    const phoneOff = (p) => route.sureSeen && ((p === 'CAR_PLAY' && !route.carplay) || (p === 'ANDROID_AUTO' && !route.aa));
    const guide = () => {
        if (route.carplay) return 'CAR_PLAY';
        if (route.aa) return 'ANDROID_AUTO';
        const p = route.provider && route.provider !== 'NONE' && route.provider !== 0 ? String(route.provider) : 'BMW';
        return phoneOff(p) ? 'BMW' : p;
    };
    const keyOf = (m) => (m ? [m.kind, m.dir, m.geom, m.exit, m.exitAngle, m.road].join('|') : '');
    const seen = (m, now) => {
        if (!m) return;
        readable[guide()] = true;
        const k = keyOf(m), before = lastTurnAt;
        lastTurnAt = now;
        if (k === turnKey) return;
        // a new turn (a reroute, or the last one passed): lanes from before the old turn was last confirmed were the
        // old turn's (2026-11-09 review: a reroute to a U-turn kept the old turn's lanes for 3 s)
        if (turnKey !== '' && lanesAt <= before) lanes = null;
        turnKey = k;
    };
    /** Showing needs a route: once CarPlay / Android Auto / BMW said for certain, that; else the provider will do. */
    const routing = () => (route.sureSeen ? routeSure(route) : routingOf(route));
    // keepDest: a route's start keeps an arrival that came just before it
    const reset = (now, keepDest) => { turn = null; dart = null; lanes = null; turnKey = ''; route.resetAt = now; if (!keepDest) dest = null; };
    const self = {
        /** A field of one of the sources (navlog.js's names): guidance / phone / carplay / androidauto; 'available'. */
        field(src, name, v, now) {
            const was = routing(), wasSure = routeSure(route), oldProvider = route.provider;
            if (name === 'available') {
                // a source gone: its route flags with it (the car may not send "not guiding" first)
                if (v !== false) return;
                if (src === 'carplay') route.carplay = false;
                else if (src === 'androidauto') route.aa = false;
                else if (src === 'guidance') { route.state = null; route.provider = null; dart = null; }
            } else if (src === 'guidance' && name === 'guidanceState') route.state = v;
            // by name or number (the catalog's ProjectedModeGuidingProvider); something else kept as it came
            else if (src === 'guidance' && name === 'guidingProvider') route.provider = v === null || v === undefined ? null : enumOf('ProjectedModeGuidingProvider', v) || String(v);
            else if (name === 'projectedGuidanceActive') route[src === 'carplay' ? 'carplay' : 'aa'] = v === true;
            else if (name === 'conclusiveDart') { dart = decodeDart(v); dartAt = now; seen(dart, now); }
            else if (name === 'currentLaneGuiding') { lanes = decodeLanes(v); lanesAt = now; }
            else if (name === 'finalDestinationInfo') { const d = decodeDest(v); dest = d ? Object.assign(d, { at: now, wall: Date.now() }) : null; }
            if (routeSure(route)) route.sureSeen = true;
            // the phone named as the provider says it isn't guiding (CarPlay can stay the provider after a cancel,
            // also when Redline starts after it): its flag counts from now on, the provider alone no longer does
            if (name === 'projectedGuidanceActive' && v === false && route.provider === (src === 'carplay' ? 'CAR_PLAY' : 'ANDROID_AUTO')) route.sureSeen = true;
            // giving way counts from when the route became certain, not from the provider (it may be set long before)
            if (routeSure(route) && !wasSure) route.sureSince = now;
            const is = routing();
            if (is && !was) route.since = now;
            // the route ended (or stopped being certain: the provider may stay CAR_PLAY after a cancel) or changed
            // hands: nothing old comes back, nor a reply asked for before it; giving way is over
            if ((was && !is) || (wasSure && !routeSure(route)) || route.provider !== oldProvider) {
                // the arrival goes with the route's end and with one phone handing it to another, not with its start or a
                // provider named for a route already running (the value may have come just before)
                const none = (p) => p === null || p === undefined || p === 'NONE' || p === 0;
                reset(now, !((was && !is) || (wasSure && !routeSure(route)) || (!none(oldProvider) && !none(route.provider))));
                // (sureSeen stays: a car that sends "guiding" flags always does, so the provider alone never counts again)
                if (!is) { route.since = null; gaveWay = false; }
                // another provider took the route (BMW to the phone, or back): its turns may be readable, so giving
                // way starts over and counts from now
                else if (route.provider !== oldProvider) { gaveWay = false; route.sureSince = now; }
            }
        },
        /**
         * A queryContent reply; askedAt: when it was asked. One asked before the route ended or changed hands
         * (a 900 ms query in flight) is dropped: it would put the old route's arrow back.
         */
        events(reply, now, askedAt) {
            if (typeof askedAt === 'number' && askedAt <= route.resetAt) return { ok: false, error: 'from before the route changed', events: [], raw: 0, stale: true };
            const r = decodeEvents(reply);
            if (!r.ok) { lastErr = r.error; return r; }
            lastErr = null; lastDataAt = now;
            turn = r.events[0] ? Object.assign({}, r.events[0], { then: staleThen(r.uids) ? null : thenOf(r.events[0], r.events[1]) }) : null; turnAt = now;
            seen(turn, now);
            return r;
        },
        /** The query failed (timeout, refused): the old turn just goes stale. */
        failed(err) { lastErr = String(err); },
        routing: routing,
        /** The next turn, with its lanes, or null. Phone turns first, then BMW's own. */
        current(now) {
            // BMW's own turn is only sent when it changes (standing at the lights it doesn't): fresh while its
            // guidance is active
            const dartOk = dart && (now - dartAt <= STALE_MS || route.state === 'ACTIVE' || route.state === 2);
            let m = turn && now - turnAt <= STALE_MS ? turn : dartOk ? dart : null;
            if (!m) return null;
            // lanes stay with their turn (the car may send them only when they change); rows: [], the route ending or
            // a new turn clear them
            m = Object.assign({}, m, { lanes: lanes, t: m === turn ? turnAt : dartAt, src: m === turn ? 'events' : 'dart' });
            return m;
        },
        /**
         * What the HUD does: { show: object | null, giveWay }. mode: 'off' | 'route' | 'near'.
         * giveWay: Redline out of the way for BMW's card (see above).
         */
        view(mode, now) {
            // asked again after a pause (the HUD or its directions were off, Comfort hid it): the count starts again
            if (now - lastViewAt > 2000) resumedAt = now;
            lastViewAt = now;
            if (mode === 'off') return { show: null, giveWay: false };
            if (!routing()) { gaveWay = false; return { show: null, giveWay: false }; }
            if (phonesMismatch(route)) return { show: null, giveWay: false, mismatch: true };
            if (gaveWay) {
                // out for the route; back when nothing has answered for BACK_MS (a flag left on by a phone that's gone)
                if (now - Math.max(lastDataAt, route.sureSince, resumedAt) < BACK_MS) return { show: null, giveWay: true };
                gaveWay = false; resumedAt = now;
            }
            const m = self.current(now);
            if (!m) {
                // never for a phone's route (CarPlay, Android Auto): BMW's card for it is drawn from the same turns
                // Redline reads, so with none readable there's no card either, and stepping aside left the HUD empty
                // (2026-11-10, issue #91: Waze guiding, Cluster functions' map held off too). The tach stays, no arrow.
                const g = guide();
                if (g !== 'CAR_PLAY' && g !== 'ANDROID_AUTO' && routeSure(route) && !readable[g] && now - Math.max(route.sureSince, lastTurnAt, resumedAt) >= GIVE_WAY_MS) gaveWay = true;
                return { show: null, giveWay: gaveWay };
            }
            if (mode === 'near') {
                const d = metres(m);
                if (!m.lanes && (d === null || d >= NEAR_M)) return { show: null, giveWay: false };
            }
            return { show: m, giveWay: false };
        },
        error: () => lastErr,
        /**
         * The arrival now: { arrive: minute of the day (local) or null, left: whole minutes (1 at least), dist: metres or
         * null }, or null (no route, no arrival). offset: the local time's minutes east of UTC, null when not known.
         */
        eta(now, offset) {
            if (!dest || !routing()) return null;
            const leftS = dest.travel - Math.max(0, now - dest.at) / 1000;
            const out = { arrive: null, left: Math.max(1, Math.round(leftS / 60)), dist: null };
            if (typeof offset === 'number' && isFinite(offset)) {
                // the local time of day when the value came, plus the time left, against the value's own hour
                const sod = ((Math.floor((dest.wall + offset * 60000) / 1000) % 86400) + 86400) % 86400;
                const got = dest.hm.h * 3600 + dest.hm.m * 60 + dest.hm.s, want = (sod + dest.travel) % 86400;
                let d = ((got - want) % 86400 + 86400) % 86400;
                if (d > 43200) d -= 86400;
                const ad = Math.abs(d), q = ad % 900, toQuarter = Math.min(q, 900 - q);
                if (ad <= ARRIVE_SLACK_S) out.arrive = dest.hm.h * 60 + dest.hm.m;
                else if (ad >= 900 && toQuarter <= ARRIVE_SLACK_S) out.arrive = (Math.floor(sod / 60) + Math.floor(dest.travel / 60)) % 1440;
            }
            const m = dest.dist ? metres(dest.dist) : null;
            if (m !== null && m >= 0) out.dist = m;
            else if (turn && now - turnAt <= STALE_MS && typeof turn.dtd === 'number') out.dist = turn.dtd;
            return out;
        },
    };
    return self;
}

/*
 * The second source (Cat Clusters 0.28.0): Maps on cluster's own next turn, from its status file
 * (/run/waze-on-cluster/status.json, about once a second; shared/waze.js reads it). waze-on-cluster takes it from the
 * phone's own guidance (CarPlay's iAP2 route guidance hook, Android Auto's navigation status) or, failing that, from
 * BMW's route box (the same guidance service as above), and writes no street names:
 *   "turn": its kind on the control socket (none, straight, slight_left, left, sharp_left, slight_right, right,
 *           sharp_right, uturn, uturn_right, keep_left, keep_right, exit_left, exit_right, roundabout, arrive,
 *           arrive_left, arrive_right, other), "turn_exit_deg" (a roundabout's exit, degrees clockwise from straight on:
 *           -90 left, 90 right, 180 back; its roundabouts are driven anticlockwise, as where traffic keeps right),
 *   "turn_dist": the distance as shown ("200 m", "1.5 km"; "" none), "turn_src": carplay | aa | bmw | "",
 *   "turn_age_ms": ms since the turn was last set or confirmed when the file was written (-1: none).
 * Used by the nav widget only while BMW's event list gives it nothing, and only fresh (STALE_MS, Redline's rule): the
 * turn of a route BMW's guidance doesn't list (Google Maps over CarPlay on an F40 is not proven to fill it).
 */
const WOC_KINDS = {
    straight: { kind: 'turn', dir: 'STRAIGHT_ON' },
    slight_left: { kind: 'turn', dir: 'SLIGHT_LEFT' }, left: { kind: 'turn', dir: 'LEFT' }, sharp_left: { kind: 'turn', dir: 'HARD_LEFT' },
    slight_right: { kind: 'turn', dir: 'SLIGHT_RIGHT' }, right: { kind: 'turn', dir: 'RIGHT' }, sharp_right: { kind: 'turn', dir: 'HARD_RIGHT' },
    // back over the left (traffic keeps right), back over the right (traffic keeps left)
    uturn: { kind: 'turn', dir: 'UTURN_LEFT' }, uturn_right: { kind: 'turn', dir: 'UTURN_RIGHT' },
    // a fork's branch, the other one dim (hud_nav.js forkOf), as waze-on-cluster's own card draws it
    keep_left: { kind: 'branch', dir: 'FORK_LEFT' }, keep_right: { kind: 'branch', dir: 'FORK_RIGHT' },
    // off a motorway, the motorway dim
    exit_left: { kind: 'branch', dir: 'HIGHWAY_OUT_LEFT' }, exit_right: { kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT' },
    roundabout: { kind: 'roundabout' },
    arrive: { kind: 'destination', dir: 'CENTER' }, arrive_left: { kind: 'destination', dir: 'LEFT' }, arrive_right: { kind: 'destination', dir: 'RIGHT' },
};
const WOC_UNITS = { km: 'km', m: 'm', mi: 'mi', yd: 'yd', ft: 'ft' };
/** "200 m" / "1,5 km" / "½ mi" as { dist, unit, uk }; a text with no unit (or none) gives no distance, as distOf. */
function wocDist(t) {
    const s = typeof t === 'string' ? safeLog(t) : '';
    const r = /^(\d[\d.,\s]*|[½¼¾]|\d+[½¼¾])\s*(km|m|mi|yd|ft)$/i.exec(s);
    if (!r) return { dist: null, unit: null, uk: false };
    const d = r[1].trim().replace(/^(\d*)([½¼¾])/, (x, n, fr) => (n || '0') + FRACTIONS[fr]);
    const unit = WOC_UNITS[r[2].toLowerCase()];
    return d && /\d/.test(d) && d.length <= 12 ? { dist: d, unit: unit, uk: unit === 'yd' } : { dist: null, unit: null, uk: false };
}
/**
 * Maps on cluster's turn (its status fields, the file's write time at: ms) as this file's object, or null: none, a
 * kind it doesn't name ("none", "", -1), or STALE_MS old by now (turn_age_ms plus the file's own age). A kind newer than
 * this list is the "follow the route" dot, never a guessed arrow. src 'woc', via: whose turn it was (carplay, aa, bmw).
 */
function fromWoc(st, now, at) {
    if (!isObj(st) || typeof st.turn !== 'string') return null;
    const name = st.turn.trim().toLowerCase();
    if (!name || name === 'none') return null;
    const age0 = st.turn_age_ms;
    if (typeof age0 !== 'number' || !isFinite(age0) || age0 < 0) return null;
    const t = typeof now === 'number' ? now : Date.now();
    const written = typeof at === 'number' && isFinite(at) ? Math.max(0, t - at) : 0;
    const age = age0 + written;
    if (age >= STALE_MS) return null;
    const k = WOC_KINDS[name] || { kind: 'follow', dir: name.replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'other' };
    const d = wocDist(st.turn_dist);
    const m = { kind: k.kind, dir: k.dir || null, geom: null, exit: null, exitAngle: null, side: null, flag: null, stop: null,
        dist: d.dist, unit: d.unit, uk: d.uk, road: '', unreliable: false, dtd: null, lanes: null, then: null, t: t - age, src: 'woc',
        via: typeof st.turn_src === 'string' ? st.turn_src.replace(/[^a-z]/gi, '').slice(0, 12) : '' };
    if (m.kind === 'roundabout') {
        const a = Number(st.turn_exit_deg);
        m.exitAngle = isFinite(a) && a >= -360 && a <= 720 ? ((Math.round(a) % 360) + 360) % 360 : null;
        m.side = 'right';
    }
    if (m.kind === 'destination') m.flag = true;
    return m;
}

/*
 * The route's next turn for the speed cameras' route gate (shared/cams_match.js setRoute) and the trip recorder's turn
 * columns (Cat Clusters 0.36). Maps on cluster 0.20 adds to the five fields above (turn format 2, "turn_v": 2):
 * "turn_kind" (the kind, a roundabout also where traffic keeps left, which "turn" calls other), "turn_m" (metres to
 * the turn as received, -1 none), "turn_m_exact" (1: the phone's own metres, 0: worked out from the shown text),
 * "turn_m_age_ms" (ms since that value came), "turn_angle" (the exit road's angle, degrees clockwise from straight
 * on, null none), "turn_side" (the side traffic keeps to there: right, left, ''), "route_state" (guiding, rerouting,
 * ''), "turn2" and "turn2_gap_m" (the turn after it and the metres between them). An older one has none of them.
 */
const WOC_FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
// Maps on cluster's own metres (turn_m, turn_m_exact, turn_m_age_ms): taken only while this is true. Off in 0.36: in
// the route sim they gave the city turn 75 false warnings of 493 where the gate allows 73 (the shown text's: 73), so
// the gate keeps the text's metres it was measured with. The recorder's turn_m is the gate's (the text's); its
// turn_m_sent columns keep Maps on cluster's own as sent, for the server's replay to measure them on real drives.
const WOC_OWN_M = false;
/**
 * The shown distance ("200 m", "1,5 km", "0.3 mi", "½ mi", "300 yd", "250 ft") as { m, step } or null: m in
 * metres, step the display's likely rounding step there in metres (m: 1 when the value is no multiple of 5, under
 * 100 m 10, a multiple of 50 50, else 10; km: 100 with a decimal, under 10 km 500, else 1000; mi: a fraction 0.25 mi,
 * a decimal 0.1 mi, else 0.5 mi; yd: 50 or 10 yd; ft: 100 or 50 ft).
 */
function wocMetres(t) {
    if (typeof t !== 'string') return null;
    const r = /^\s*(\d+(?:[.,]\d+)?|\d*[½¼¾])\s*(km|m|mi|yd|ft)\s*$/i.exec(t);
    if (!r) return null;
    const unit = r[2].toLowerCase();
    let num = r[1], dec = 0, v;
    const fm = /^(\d*)([½¼¾])$/.exec(num);
    if (fm) { v = (fm[1] ? Number(fm[1]) : 0) + WOC_FRAC[fm[2]]; dec = -1; } else {
        num = num.replace(',', '.');
        v = Number(num);
        const p = num.indexOf('.');
        dec = p < 0 ? 0 : num.length - p - 1;
    }
    if (!isFinite(v) || v < 0) return null;
    const m = v * UNIT_M[unit];
    let step;
    if (unit === 'm') step = Math.round(m) % 5 !== 0 ? 1 : m < 100 ? 10 : (Math.round(m) % 50 === 0 ? 50 : 10);
    else if (unit === 'km') step = dec >= 1 ? 100 : (v < 10 ? 500 : 1000);
    else if (unit === 'mi') step = dec === -1 ? 0.25 * UNIT_M.mi : dec >= 1 ? 0.1 * UNIT_M.mi : 0.5 * UNIT_M.mi;
    else if (unit === 'yd') step = (Math.round(v) % 50 === 0 ? 50 : 10) * UNIT_M.yd;
    else step = (Math.round(v) % 100 === 0 ? 100 : 50) * UNIT_M.ft;
    return { m, step };
}
const finite = (v) => typeof v === 'number' && isFinite(v);
/** v to 4 decimals: what the recorder's turn_m cell gives back, to the bit (the server's replay). */
const q4 = (v) => Math.round(v * 1e4) / 1e4;
/** Whether a status turn carries Maps on cluster's own metres (turn format 2, turn_m 0 or more). */
const wocOwnM = (w) => isObj(w) && finite(w.turn_v) && w.turn_v >= 2 && finite(w.turn_m) && w.turn_m >= 0;
/** Degrees as -179..180, or null for no number or one outside -360..720. */
function wocDeg(a) {
    if (!finite(a) || a < -360 || a > 720) return null;
    const e = ((a % 360) + 360) % 360;
    return e > 180 ? e - 360 : e;
}
const wocKind = (s) => (typeof s === 'string' ? s.trim().toLowerCase().replace(/[^a-z_]/g, '').slice(0, 24) : '');
/**
 * Maps on cluster's turn (waze.js turnNow(): its status fields with at, the file's write time) as the route the
 * cameras and the recorder read, or null: no object, no "turn", a kind none or empty, or turn_age_ms not a number
 * of 0 or more. -> { kind, str (the shown text), exact, m, step, age (ms: the value's age plus the file's own by
 * wallNow), exitDeg (roundabouts), angle, side, state, src, next: { kind, gap } | null }; a field it doesn't know
 * null. m from turn_m only with WOC_OWN_M (opts.ownM: the checks and the recorder's turn_m_sent), else from the
 * text, to 4 decimals as the recorder's turn_m cell gives it back (16,1 km is 16100.000000000002 m before it; the
 * steps come back as they are). Never throws; judges no freshness (the caller does, by age).
 */
function routeOf(w, wallNow, opts) {
    try {
        const ownM = opts && typeof opts.ownM === 'boolean' ? opts.ownM : WOC_OWN_M;
        if (!isObj(w) || typeof w.turn !== 'string') return null;
        const v2 = finite(w.turn_v) && w.turn_v >= 2;
        const kind = wocKind(v2 && typeof w.turn_kind === 'string' ? w.turn_kind : w.turn);
        if (!kind || kind === 'none') return null;
        const a0 = w.turn_age_ms;
        if (!finite(a0) || a0 < 0) return null;
        const str = typeof w.turn_dist === 'string' ? w.turn_dist.slice(0, 24) : '';
        const d = wocMetres(str);
        const mOwn = ownM && wocOwnM(w);
        const exact = mOwn && w.turn_m_exact === 1;
        const m = mOwn ? w.turn_m : d ? q4(d.m) : null;
        const step = d ? d.step : exact ? 10 : null;
        const ageOwn = mOwn && finite(w.turn_m_age_ms) && w.turn_m_age_ms >= 0 ? w.turn_m_age_ms : a0;
        const written = finite(wallNow) && finite(w.at) ? Math.max(0, wallNow - w.at) : 0;
        const angle = v2 ? wocDeg(w.turn_angle) : null;
        let exitDeg = null;
        if (kind === 'roundabout') exitDeg = v2 && angle !== null ? angle : wocDeg(w.turn_exit_deg);
        const one = (v, a, b) => (v === a || v === b ? v : null);
        const k2 = v2 ? wocKind(w.turn2) : '';
        return {
            kind, str, exact, m, step, age: ageOwn + written, exitDeg, angle,
            side: v2 ? one(w.turn_side, 'right', 'left') : null, state: v2 ? one(w.route_state, 'guiding', 'rerouting') : null,
            src: typeof w.turn_src === 'string' ? w.turn_src.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12) : '',
            next: k2 && k2 !== 'none' ? { kind: k2, gap: finite(w.turn2_gap_m) && w.turn2_gap_m >= 0 ? w.turn2_gap_m : null } : null,
        };
    } catch (e) { return null; }
}

/*
 * The probe (from Redline's navlog.js, without its log file): the subscriptions, passive, and the event list asked
 * while a route runs.
 */
const SOURCES = [
    { name: 'guidance', iface: 'de.bmw.infotainment.navigation.guiding.Guidance', inst: 'Main_Instance',
        fields: ['guidanceState', 'guidingProvider', 'conclusiveDart', 'currentLaneGuiding', 'finalDestinationInfo'] },
    // where CarPlay / Android Auto hand BMW their lanes (read only; the car's catalog has a getter and a notifier)
    { name: 'phone', iface: 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding', inst: 'Main_Instance',
        fields: ['currentLaneGuiding'] },
    { name: 'carplay', iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', inst: 'CarPlayManagerInst1',
        fields: ['projectedGuidanceActive'] },
    { name: 'androidauto', iface: 'de.bmw.infotainment.sdi.aap.androidautoprojectedmanager.AndroidAutoProjectedManager', inst: 'AndroidAutoProjectedManagerInst1',
        fields: ['projectedGuidanceActive'] },
];
/*
 * Phone navigation: CarPlay hands BMW its turns (ProjectedModeGuiding.updateEventsOnRoute) and they don't reach
 * Guidance.conclusiveDart (Redline's 2026-11-09 drive: provider CAR_PLAY, conclusiveDart still empty). BMW lists them
 * in GuidanceEventList, read with queryContent: the events from the car's position on, turns and lanes included.
 */
const EVENT_LIST = { iface: 'de.bmw.infotainment.navigation.guiding.GuidanceEventList', inst: 'Main_Instance', method: 'queryContent' };
// once a second: a turn shows for STALE_MS after its last reply. One failed call is tried again on the next tick;
// two in a row wait CALL_BACKOFF_MS; FAILS_RECONNECT in a row drop the connection, made again after PROXY_RETRY_MS
// (a provider gone for good holds the shared native queue)
const QUERY_MS = 1000, PROXY_RETRY_MS = 30000, CALL_BACKOFF_MS = 2000, FAILS_RECONNECT = 5;
/** The request: one view from the car's position (CCP), six events, turns, lanes, keep-left/right and destinations. */
function eventQuery() {
    return { viewConfigs: [{
        viewport: { startPoint: { anchorPoint: { standardReferencePoint: 'CCP' }, offsets: [] }, maxElementCount: 6, endPoints: [],
            includedTypes: ['INCLUDE_ACTIVE_MANEUVERS', 'INCLUDE_LANE_GUIDINGS', 'INCLUDE_ALONG_MAIN_ROAD', 'INCLUDE_DESTINATIONS'] },
        options: [], minimumUpdateIntervalMs: 1000, segmentItemRasterLength: 100,
    }] };
}

/**
 * probe(ctx, note, tap, opts): watches the sources and asks the event list; tap(source, field, value, askedAt) for
 * every value (tap('events', 'reply' | 'error', ...) for the event list). opts.wanted(): the directions are on and
 * shown; opts.routing(): a route runs. note(line): a line for the app log (connections, errors; each once).
 * Returns { stop() }.
 */
function probe(ctx, note, tap, opts) {
    const wanted = opts && typeof opts.wanted === 'function' ? opts.wanted : () => true;
    const routing = () => { try { return !!(opts && opts.routing && opts.routing()); } catch (e) { return false; } };
    const want = () => { try { return !!wanted(); } catch (e) { return false; } };
    const tapped = (src, field, v, askedAt) => { try { tap(src, field, v, askedAt); } catch (e) { note('tap error: ' + e); } };
    const subs = [];
    let stopped = false;
    if (!ctx.signals || !ctx.signals.watch) { note('no signals here'); return { stop() {} }; }
    SOURCES.forEach((S) => {
        const handlers = {};
        S.fields.forEach((f) => { handlers[f] = (v) => tapped(S.name, f, v); });
        Promise.resolve().then(() => ctx.signals.watch(S.iface, S.inst, handlers, null)).then((res) => {
            if (stopped) { try { res.shutdown(); } catch (e) { /* gone */ } return; }
            subs.push(res);
            if (res.error) { note(S.name + ' not here: ' + String(res.error).slice(0, 200)); return; }
            note(S.name + ' connected' + (res.available ? ', available' : ', waiting for the provider'));
            // availability changes handed on (a source gone takes its route flags with it)
            let was = res.available;
            if (!was) tapped(S.name, 'available', false);
            const t = setInterval(() => { if (res.available !== was) { was = res.available; tapped(S.name, 'available', was); } }, 2000);
            if (t.unref) t.unref();
            res.timer = t;
        }).catch((e) => note(S.name + ' error: ' + e));
    });
    let elProxy = null, proxyFailedAt = -Infinity, callFailedAt = -Infinity, callFails = 0, asking = false, elErr = '';
    const ask = () => {
        const now = mono();
        if (stopped || asking || !routing() || !want() || !ctx.signals.proxy || !ctx.signals.call) return;
        if (callFails >= 2 && now - callFailedAt < CALL_BACKOFF_MS) return;
        if (!elProxy && now - proxyFailedAt < PROXY_RETRY_MS) return;
        asking = true;
        const askedAt = now;
        Promise.resolve().then(() => {
            if (elProxy) return elProxy;
            return ctx.signals.proxy(EVENT_LIST.iface, EVENT_LIST.inst).then((p) => { elProxy = p; note('events connected'); return p; },
                (e) => { proxyFailedAt = mono(); throw e; });
        }).then((p) => ctx.signals.call(p, EVENT_LIST.method, eventQuery(), 900)).then((reply) => {
            elErr = ''; callFails = 0;
            tapped('events', 'reply', reply, askedAt);
        }).catch((e) => {
            const m = String(e && e.message || e).slice(0, 200);
            if (elProxy) {
                callFailedAt = mono();
                // failing again and again: drop the connection, made again after PROXY_RETRY_MS
                if (++callFails >= FAILS_RECONNECT) {
                    elProxy = null; callFails = 0; proxyFailedAt = mono();
                    // under Cat Clusters' signal hub the proxy is shared and kept: let the next ask build a new one
                    if (typeof ctx.signals.forget === 'function') ctx.signals.forget(EVENT_LIST.iface, EVENT_LIST.inst);
                }
            }
            tapped('events', 'error', m);
            if (m !== elErr) { elErr = m; note('events error: ' + m); }
        }).then(() => { asking = false; });
    };
    const elTimer = setInterval(ask, QUERY_MS);
    if (elTimer.unref) elTimer.unref();
    return {
        stop() {
            stopped = true;
            clearInterval(elTimer);
            subs.forEach((s) => { try { if (s.timer) clearInterval(s.timer); s.shutdown(); } catch (e) { /* gone */ } });
        },
    };
}

/**
 * start(ctx, log, opts): the tracker, fed by the probe. opts.wanted(): the directions are on and a nav widget is
 * shown (the event list is asked only then). Returns { view(mode), routing(), stop() }. Times: mono().
 * The app log gets a line for each new kind of thing shown (the distance counting down isn't one), never a street.
 */
function start(ctx, log, opts) {
    const T = Tracker();
    let lastLine = '', lastErrNote = null, destNamed = false;
    const note = (s) => { try { if (log) log.info('directions: ' + s); } catch (e) { /* no log */ } };
    const tap = (src, name, v, askedAt) => {
        try {
            const now = mono();
            if (src === 'events') {
                if (name === 'reply') {
                    const r = T.events(v, now, askedAt);
                    if (r.stale) return;
                    if (!r.ok && r.error !== lastErrNote) { lastErrNote = r.error; note('event list ' + safeLog(r.error)); }
                } else if (name === 'error') T.failed(v);
                return;
            }
            // the arrival's member names, once (its values never: where the driver goes)
            if (name === 'finalDestinationInfo' && !destNamed && isObj(v)) { destNamed = true; note('arrival (finalDestinationInfo) members: ' + memberNames(v)); }
            T.field(src, name, v, now);
        } catch (e) { note('error ' + e); }
    };
    const P = probe(ctx, note, tap, { wanted: opts && opts.wanted, routing: () => T.routing() });
    return {
        tap: tap,
        view(mode) {
            try {
                const v = T.view(mode, mono());
                const line = v.show ? describe(v.show) : v.giveWay ? 'route without readable turns (Redline would give way to BMW\'s card here; HUD Widgets keeps its layout)' : v.mismatch ? 'two phones, no telling whose route: no arrow' : 'none';
                // the distance counting down isn't a new line: what changed apart from it
                const core = line.replace(/ [\d.,]+ (km|m|mi|yd|ft)\b/, '').replace(/ after \d+ m/, '');
                if (core !== lastLine) { lastLine = core; note(line); }
                return v;
            } catch (e) { return { show: null, giveWay: false }; }
        },
        routing: () => T.routing(),
        /** The arrival now (Tracker eta), offset: minutes east of UTC or null. Never throws. */
        eta(offset) { try { return T.eta(mono(), offset); } catch (e) { return null; } },
        stop() { P.stop(); },
    };
}

/**
 * Which turn the nav widget shows: BMW's (view(): nav.js's own, first) or Maps on cluster's (fromWoc), mode 'route' /
 * 'near' / 'off'. v: view()'s answer, woc: fromWoc()'s object or null. None while two phones claim a route (whose
 * turn it is can't be told), with the directions off, or, in 'near', from 1 km on without lanes.
 * Returns { show, from: 'bmw' | 'woc' | '' }.
 */
function pick(v, woc, mode) {
    const own = v && v.show;
    if (own) return { show: own, from: 'bmw' };
    if (mode === 'off' || !woc || (v && v.mismatch)) return { show: null, from: '' };
    if (mode === 'near') {
        const d = metres(woc);
        if (!woc.lanes && (d === null || d >= NEAR_M)) return { show: null, from: '' };
    }
    return { show: woc, from: 'woc' };
}

/**
 * The arrival as Track's map window and the HUD write it: { at: '18:42' / '6:42 PM' / '', left: '23 MIN' / '1 H 05',
 * dist: '12 KM' / '4.5 KM' / '850 M' / '7.5 MI' / '' }, from eta()'s; h12: the 12-hour clock, us: miles.
 */
function etaText(e, h12, us) {
    const pad = (n) => (n < 10 ? '0' : '') + n;
    let at = '';
    if (e && typeof e.arrive === 'number') {
        const h = Math.floor(e.arrive / 60) % 24, m = e.arrive % 60;
        at = h12 ? ((h % 12) || 12) + ':' + pad(m) + (h < 12 ? ' AM' : ' PM') : pad(h) + ':' + pad(m);
    }
    const left = !e ? '' : e.left < 60 ? e.left + ' MIN' : Math.floor(e.left / 60) + ' H ' + pad(e.left % 60);
    let dist = '';
    if (e && typeof e.dist === 'number' && isFinite(e.dist)) {
        if (us) { const mi = e.dist / UNIT_M.mi; dist = (mi >= 9.95 ? String(Math.round(mi)) : Math.max(0.1, mi).toFixed(1)) + ' MI'; }
        else if (e.dist < 995) dist = Math.round(e.dist / 10) * 10 + ' M';
        else dist = (e.dist >= 9950 ? String(Math.round(e.dist / 1000)) : (e.dist / 1000).toFixed(1)) + ' KM';
    }
    return { at, left, dist };
}

module.exports = { start, probe, mono, Tracker, decodeEvent, decodeEvents, decodeLanes, decodeDart, decodeDest, memberNames, etaText, thenOf, staleThen, straightOn, metres, describe, routingOf,
    fromWoc, wocDist, wocMetres, wocOwnM, routeOf, WOC_OWN_M, pick, STALE_MS, GIVE_WAY_MS, THEN_M, NEAR_M, WOC_KINDS, TRAVEL_MAX_S, ARRIVE_SLACK_S };
