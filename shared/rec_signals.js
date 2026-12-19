'use strict';
/**
 * rec_signals.js - what the trip recorder (Cat Clusters 0.29.0 «Самописец», shared/recorder.js) hears from the car: its
 * watches on the one SignalHub, the decoders of every field into rec_format's columns, the held value of every column
 * with its hold rule, the 'fresh' bits and the update counts.
 *
 * Watches (the hub joins them to the engines' one subscription per interface, so nothing new is asked of the car):
 *   CDS, CDS2, Vehicle2, FES, VehicleInformation, BasicDataSet, KombiIF, Vehicle, MDrive, TPMS (pollMs 10000),
 *   EnvironmentalInformation, VehicleCondition: made at once, in the same pass as the engines (watchCore).
 *   Positioning ('Main_Instance') currentLocation and GPSData GPSPositionCAN / GPSPositionExtendedCAN: new in 0.29.0
 *   and _optional. Watched lazily (watchNew): only once the recorder is on, only after every watch and proxy the hub
 *   had begun by then has settled (looked at again until no new one appears: nav's come a moment later), and once per
 *   process: kit/runtime/signals.js runs every native step through one queue, so a new interface's init that never
 *   settled would otherwise hold up the engines' subscriptions behind it. The residual risk: an init that never
 *   settles still holds every native step queued after it (hub.call, so the engine units' values; nav's later
 *   watches; the cluster's on-demand warnings watch) until the app restarts. So: the 30 s watchdog says so (onHung:
 *   the page's developer line), and the recorder keeps a breaker file (newQueue / newDone: written just before they
 *   are queued, removed once they settled; still there at the next start: they are skipped, skipNew).
 *
 * Hold rules:
 *   E  a SOME/IP value (fields are notified on change only, so its age means nothing): held until the car's own "no
 *      value" marker, a notification without the member, its interface's provider going away, or a sleep. Values are
 *      kept across trips while the head unit stays awake: the fresh mask says a held value is not new. After every
 *      cell is emptied (back on after off, a sleep), the fields with a getter are read again (refetch) and those with
 *      none (NO_GETTER: the gear, lever, program, allowed revs, outside temperature, vehicle state...) take back their
 *      last notification when it came since the last sleep and their provider is there (replay): their handlers keep
 *      it even while off, one assignment a notification.
 *   U  an engine-unit value (put(id, v), through hud.js's one DidPoller): held max(10 s, 4 x its pace), then empty.
 *   gearbox_oil_temp_c: the engine units' gearboxOil while at most 15 s old, else BasicDataSet's gearbox oil once it
 *      has moved by 1 C since the process started (hud.js's rule), else empty.
 *   boost_fes_kpa (E, the sport display) and boost_dme_kpa (U, the engine unit through hook 'boost') are two columns.
 *
 * An update (a fresh bit, a count in meta.upd) is a sample decoded into a value or the car's "no value" marker; a
 * U value going stale or a provider going away empties a cell without being one.
 * The route's next turn (0.36, turnTick: the recorder's turn source, waze.js turnNow() of the cluster's engine, each
 * tick): a sample whenever the source hands another object than the last sample's (waze.js makes one at each 1 Hz
 * poll) or none any more; it sets the 13 turn columns from nav.js routeOf and the 3 sent ones (Maps on cluster
 * 0.20's own metres as sent) (each an update; empty where it knows nothing). No nav.js: they stay empty. yaw_dps and
 * indicator (CDS2): rule E, as g_lat; nothing reads them yet.
 * Decoders only read the struct the hub hands every watcher (it is the engines' object too): never written.
 * Logs carry shapes and counts only: the first value of each new field as member names and types (every leaf replaced,
 * strings included, but for coordinatesValid, heightValid, status and the fix bits), never a coordinate or a place name.
 * Plain Node 8 (the car's 8.16.2). Nothing here throws to a caller or into a SOME/IP callback.
 */
const F = require('./rec_format');

let Car = null;          // kit/runtime/car.js: gearOf, stageOf, selectionOf, conditionOf (guarded: the columns stay empty without)
try { Car = require('./kit/car'); } catch (e) { Car = null; }
let sensors = null;      // shared/sensors.js POLL: the theme's pace of each engine-unit value (for its hold time)
try { sensors = require('./sensors'); } catch (e) { sensors = null; }
let Nav = null;          // shared/nav.js routeOf: the turn columns (guarded: they stay empty without)
try { Nav = require('./nav'); } catch (e) { Nav = null; }

const IF = Object.freeze({
    CDS: 'de.bmw.infotainment.vehicle.CDS',
    CDS2: 'de.bmw.infotainment.vehicle.CDS2',
    V2: 'de.bmw.infotainment.vehicle.Vehicle2',
    FES: 'de.bmw.infotainment.drivingexcitement.FES',
    VI: 'de.bmw.infrastructure.VehicleInformation',
    BDS: 'de.bmw.infrastructure.analytics.BasicDataSet',
    KOMBI: 'de.bmw.infotainment.KombiIF',
    VEH: 'de.bmw.infotainment.vehicle.Vehicle',
    MDRIVE: 'de.bmw.infotainment.misc.MDrive',
    TPMS: 'de.bmw.infotainment.vehicle.TPMS',
    ENV: 'de.bmw.infrastructure.EnvironmentalInformation',
    VC: 'de.bmw.infrastructure.VehicleCondition',
    POS: 'de.bmw.infotainment.navigation.positioning.Positioning',
    GPS: 'de.bmw.infotainment.GPSData',
});
/** [iface, instance, fields, pollMs]: watched at once, in this order (the engines watch all of them too). */
const CORE = Object.freeze([
    [IF.CDS, '1', ['statusEngineSpeed2', 'statusEngineTemperature']],
    [IF.CDS2, '1', ['statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter', 'statusYawVelocityVehicle', 'statusIndicate']],
    [IF.V2, '1', ['statusCarSpeed2']],
    [IF.FES, '1', ['statusSwitchDriveDynamicSport2', 'statusActualValueTorque2', 'statusVehicleDynamicEngine', 'statusFESVehicleDynamicSwitchHMI']],
    [IF.VI, '1', ['statusGearboxDrive', 'DataPowerTrain2', 'DataPowerTrain2CRC']],
    [IF.BDS, '1', ['basicDataSet']],
    [IF.KOMBI, '1', ['statusRangeTankStatus']],
    [IF.VEH, '1', ['statusNewCurrentUnitsStatusExt']],
    [IF.MDRIVE, '1', ['dataDisplayGearbox']],
    [IF.TPMS, '1', ['statusTyrePressure', 'statusTyreTemperature'], 10000],
    [IF.ENV, '1', ['ExteriorTemperature']],
    [IF.VC, '1', ['VehicleCondition']],
].map(Object.freeze));
/** The new, optional interfaces: watched lazily (see the top). AcceleratorPedal is not in 0.29.0. */
const NEW = Object.freeze([
    [IF.POS, 'Main_Instance', ['currentLocation']],
    [IF.GPS, '1', ['GPSPositionCAN', 'GPSPositionExtendedCAN']],
].map(Object.freeze));
/** Fields whose first value is logged as a shape (new in 0.29.0, or a member new to us). */
const SHAPE_FIELDS = { [IF.POS + '|currentLocation']: true, [IF.GPS + '|GPSPositionCAN']: true, [IF.GPS + '|GPSPositionExtendedCAN']: true,
    [IF.KOMBI + '|statusRangeTankStatus']: true };
/** The interfaces whose loss cuts or ends the trip (the others' loss only empties their cells). */
const TRIP_PROVIDERS = Object.freeze([IF.CDS, IF.V2, IF.KOMBI]);
/**
 * The fields notified only, with no getter (app.json "s" without "r": the build keeps only the access asked for, and the
 * other iDrive 7 apps ask no getter of them either): refetch() cannot read them, so their last notification is kept
 * (keep / replay; rec_check holds this list to app.json).
 */
const NO_GETTER = Object.freeze([[IF.VI, 'statusGearboxDrive'], [IF.VI, 'DataPowerTrain2'], [IF.VI, 'DataPowerTrain2CRC'], [IF.BDS, 'basicDataSet'],
    [IF.MDRIVE, 'dataDisplayGearbox'], [IF.ENV, 'ExteriorTemperature'], [IF.VC, 'VehicleCondition']].reduce((o, x) => { o[x[0] + '|' + x[1]] = true; return o; }, {}));
const KEEP_JUMP_MS = 5000;              // a kept notification is taken back while Date.now() - mono has moved less than this

const N = F.COLUMNS.length;
const I = F.INDEX;
const GEAR_OIL = I.gearbox_oil_temp_c;
const GEAR_OIL_UDS_MS = 15000;          // the engine units' gearbox oil wins while at most this old
const U_MIN_STALE_MS = 10000;           // U hold: max(this, 4 x the value's pace)
// paces of the hook values hud.js reads itself (not sensors.js POLL rows): boost each 400 ms tick, intake every 2 s,
// fuelPct every 10 s, baro once a minute
const HOOK_PACE = { boost: 400, intake: 2000, fuelPct: 10000, baro: 60000 };
// hook id -> [column index, factor to the column's unit]: 'boost' and 'boostTarget' come in bar (relative), the
// columns are kPa; the rest in the column's unit (sensors.js units: C, bar, V, L, Nm, %, rpm, deg; baro kPa)
const UDS = {};
F.COLUMNS.forEach((c, i) => { if (c.uds) UDS[c.uds] = [i, c.uds === 'boost' || c.uds === 'boostTarget' ? 100 : 1]; });
const UDS_STALE = {};
Object.keys(UDS).forEach((id) => {
    const c = F.COLUMNS[UDS[id][0]];
    const poll = sensors && sensors.POLL && sensors.POLL[id] ? sensors.POLL[id].every : 0;
    const pace = Math.max(poll || 0, c.pace || 0, HOOK_PACE[id] || 0) || 5000;
    UDS_STALE[id] = Math.max(U_MIN_STALE_MS, 4 * pace);
});

// the route's turn columns, in this order (turnTick); routeOf's fields for each
const TURN_KEYS = Object.freeze(['turn', 'turn_dist', 'turn_m', 'turn_m_exact', 'turn_step_m', 'turn_age_ms', 'turn_exit_deg', 'turn_angle', 'turn_side',
    'route_state', 'turn_src', 'turn2', 'turn2_gap_m']);
const TURN_COLS = Object.freeze(TURN_KEYS.map((k) => I[k]));
// Maps on cluster 0.20's own metres as sent, sampled with the turn whether the gate takes them or not (nav.js WOC_OWN_M)
const SENT_KEYS = Object.freeze(['turn_m_sent', 'turn_m_sent_exact', 'turn_m_sent_age_ms']);
const SENT_COLS = Object.freeze(SENT_KEYS.map((k) => I[k]));
const DIST_FRAC = { '½': '.5', '¼': '.25', '¾': '.75' };
/** The shown distance as a cell: no spaces, ',' as '.', a fraction as nav.js distOf writes it ('½ mi' -> 0.5mi); null for none. */
function distCell(s) {
    if (typeof s !== 'string') return null;
    const t = s.trim().replace(/^(\d*)([½¼¾])/, (x, n, fr) => (n || '0') + DIST_FRAC[fr]).replace(/\s+/g, '').replace(/,/g, '.');
    return t || null;
}
/** The turn columns' values (TURN_KEYS order) of a status turn w and its routeOf r. */
function turnVals(w, r) {
    if (!w) return TURN_KEYS.map(() => null);
    if (!r) return TURN_KEYS.map((k, j) => (j === 0 ? 'none' : null));
    const n = r.next;
    return [r.kind, distCell(r.str), r.m, r.m === null ? null : r.exact ? 1 : 0, r.step, r.age, r.exitDeg, r.angle, r.side, r.state, r.src || null,
        n ? n.kind : null, n ? n.gap : null];
}

/** The sent columns' values (SENT_KEYS order): routeOf with the status's own metres (ownM), all null without them. */
function sentVals(w, wall) {
    const r = w && typeof Nav.wocOwnM === 'function' && Nav.wocOwnM(w) ? Nav.routeOf(w, wall, { ownM: true }) : null;
    return r && r.m !== null ? [r.m, r.exact ? 1 : 0, r.age] : SENT_KEYS.map(() => null);
}

const PRESS_UNITS = { 1: 'BAR', 2: 'KPA', 3: 'PSI' }, TEMP_UNITS = { 1: 'C', 2: 'F' };
const PRESS_TO_BAR = { BAR: 1, KPA: 0.01, PSI: 1 / 14.5038 };
const PSI_KPA = 6.89476;
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
const BDS_SPLIT_OK = { 2: true, 10: true, SIGNALWERT_IST_GUELTIG: true, SIGNALWERT_IST_GUELTIG__REKALIBRIERUNGSBEDARF: true };
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const G = 9.80665;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const num = (v) => (isNum(v) ? v : null);
const short = (iface) => String(iface).split('.').pop();
const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const member = (v, k) => (v && typeof v === 'object' ? v[k] : undefined);

/** An enum as the binding hands it: a name or a wire number (or { name } / { value }); null for anything else. */
function enumVal(x) {
    if (typeof x === 'string') return x;
    if (isNum(x)) return x;
    if (x && typeof x === 'object') {
        if (typeof x.name === 'string') return x.name;
        if (isNum(x.value)) return x.value;
    }
    return null;
}
/** raw x factor + offset, or null for no number, the "no value" marker (invalid) or anything from invalidFrom up. */
function scaled(raw, factor, offset, invalid, invalidFrom) {
    if (!isNum(raw) || raw === invalid || (invalidFrom !== undefined && raw >= invalidFrom)) return null;
    return raw * factor + offset;
}
const unitName = (map, v) => {
    const x = enumVal(v);
    if (x === null) return null;
    return map[x] || (Object.keys(map).some((k) => map[k] === x) ? x : null);
};
/** A GPSData CAN coordinate: (raw - 2^31) / 3 600 000 degrees; none for 4294967293 and up or 2147483647. */
function canDeg(raw, limit) {
    if (!isNum(raw) || raw < 0 || raw >= 4294967293 || raw === 2147483647) return null;
    const d = (raw - 2147483648) / 3600000;
    return Math.abs(d) <= limit ? d : null;
}

/** The recorder's own state the decoders keep (never the hub's struct). */
function newState() {
    return { press: null, temp: null, psiSeen: false, gbGear: false, gbStage: false, bdsFirst: null, bdsMoved: false };
}

/* ---------------- decoders: (v, st) -> { column key: value | null }; '_bdsOil' feeds the gearbox oil rule ---------------- */

function tyreBar(raw, st) {
    if (!isNum(raw) || raw < 0 || raw >= 65532) return null;
    const v = raw / 10, k = PRESS_TO_BAR[st.press];
    if (k) return v * k;
    if (v >= 0.5 && v <= 6) return v;
    if (v >= 7 && v < 60) { st.psiSeen = true; return v / 14.5038; }
    if (v >= 60 && v <= 600) return v / 100;
    return v;
}
function tyreC(raw, st) {
    if (!isNum(raw) || raw < 0 || raw >= 65535) return null;
    const v = raw - 40, f = st.temp ? st.temp === 'F' : st.psiSeen;
    return f ? (v - 32) * 5 / 9 : v;
}

/**
 * CDS2 statusIndicate as the car sends it, not yet decoded (a probe drive will tell its members): a number as it is; an
 * object's number and boolean members (and those one level in), in their order, booleans 1 / 0, numbers rounded,
 * joined by ':' (the cell keeps 24 characters); null for nothing of that.
 */
function indicatorRaw(v) {
    if (isNum(v)) return v;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = [];
    const walk = (o, depth) => {
        const keys = Object.keys(o);
        for (let i = 0; i < keys.length && i < 32 && out.length < 24; i++) {
            const x = o[keys[i]];
            if (typeof x === 'boolean') out.push(x ? 1 : 0);
            else if (isNum(x)) out.push(Math.round(x));
            else if (depth < 2 && x && typeof x === 'object' && !Array.isArray(x)) walk(x, depth + 1);
        }
    };
    walk(v, 1);
    return out.length ? out.join(':') : null;
}

const DECODE = {};
const dec = (iface, field, fn) => { DECODE[iface + '|' + field] = fn; };
dec(IF.V2, 'statusCarSpeed2', (v) => ({ speed_kmh: scaled(member(v, 'speedVehicleCentreOfGravity'), 1 / 64, 0, 65535) }));
dec(IF.CDS, 'statusEngineSpeed2', (v) => ({ rpm: scaled(member(v, 'actualValueRPMEngineCrankshaft'), 0.25, 0, 65535) }));
dec(IF.CDS, 'statusEngineTemperature', (v) => ({
    coolant_temp_c: scaled(member(v, 'temperatureEngineDrive'), 1, -48, 255),
    oil_temp_c: scaled(member(v, 'temperatureEngineOilDrive'), 1, -48, 255),
}));
const gOf = (raw) => { const a = scaled(raw, 0.002, -65, 65535); return a === null ? null : a / G; };
dec(IF.CDS2, 'statusLongitudinalAccelerationMassCenter', (v) => ({ g_long: gOf(member(v, 'longitudinalAccelerationCentreOfGravity')) }));
dec(IF.CDS2, 'statusLateralAccelerationMassCenter', (v) => ({ g_lat: gOf(member(v, 'lateralAccelerationCentreOfGravity')) }));
dec(IF.CDS2, 'statusYawVelocityVehicle', (v) => ({ yaw_dps: scaled(member(v, 'yawVelocityVehicle'), 0.005, -163.84, 65535) }));
dec(IF.CDS2, 'statusIndicate', (v) => ({ indicator: indicatorRaw(v) }));
dec(IF.FES, 'statusSwitchDriveDynamicSport2', (v, st) => {
    const raw = member(v, 'displayBoostPressure');
    if (!isNum(raw) || raw === 255) return { boost_fes_kpa: null };
    // 0.01 bar (= 1 kPa) per step; a car set to psi sends 0.1 psi per step
    return { boost_fes_kpa: st.press === 'PSI' ? raw * 0.1 * PSI_KPA : raw };
});
dec(IF.FES, 'statusActualValueTorque2', (v) => ({ torque_nm: scaled(member(v, 'actualValueTorqueCrankshaft'), 0.5, -1023.5, 65535, 4095) }));
const pct150 = (x) => (isNum(x) && x >= 0 && x <= 150 ? x : null);
dec(IF.FES, 'statusVehicleDynamicEngine', (v) => ({ power_pct: pct150(member(v, 'displaySportEnginePower')), torque_pct: pct150(member(v, 'displaySportEngineTorque')) }));
dec(IF.FES, 'statusFESVehicleDynamicSwitchHMI', (v) => ({ drive_mode: enumVal(member(v, 'actualValueModeDrivingExperience')) }));
dec(IF.VI, 'statusGearboxDrive', (v, st) => {
    if (!Car) return {};
    const g = Car.gearOf ? Car.gearOf(enumVal(member(v, 'statusActualGearDrive'))) : undefined;
    const s = Car.stageOf ? Car.stageOf(enumVal(member(v, 'statusActualStageDrive'))) : undefined;
    if (isNum(g)) st.gbGear = true;
    if (typeof s === 'string') st.gbStage = true;
    const out = {};
    // this field has the column once it has given a value; until then DataPowerTrain2's selection fills it
    if (st.gbGear) out.gear = isNum(g) ? g : null;
    if (st.gbStage) out.lever = typeof s === 'string' ? s : null;
    return out;
});
dec(IF.VI, 'DataPowerTrain2', (v, st) => {
    if (!Car || !Car.selectionOf) return {};
    const sel = Car.selectionOf(enumVal(member(v, 'statusGearSelectionDrive')));
    const out = {};
    if (!st.gbGear) out.gear = sel ? sel.gear : null;
    if (!st.gbStage) out.lever = sel && typeof sel.stage === 'string' ? sel.stage : null;
    return out;
});
dec(IF.VI, 'DataPowerTrain2CRC', (v) => {
    const raw = member(v, 'rPMEngineMaximumAllowed');
    return { rev_max_rpm: isNum(raw) && raw !== 255 && raw * 50 >= 2000 && raw * 50 <= 9000 ? raw * 50 : null };
});
dec(IF.BDS, 'basicDataSet', (v, st) => {
    const out = {};
    const oil = member(v, 'valueTemperatureTransmissionOil');
    if (isNum(oil) && oil !== 255 && oil - 48 >= -40 && oil - 48 <= 160) {
        const c = oil - 48;
        if (st.bdsFirst === null) st.bdsFirst = c;
        if (!st.bdsMoved && Math.abs(c - st.bdsFirst) >= 1) st.bdsMoved = true;
        out._bdsOil = st.bdsMoved ? c : null;
    } else out._bdsOil = null;
    const split = member(v, 'valueDistributionLongitudinalTorqueRearAxisFrontAxis');
    const q = enumVal(member(v, 'qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis'));
    const qOk = !own(v, 'qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis') || member(v, 'qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis') === null || (q !== null && BDS_SPLIT_OK[q]);
    out.awd_rear_pct = isNum(split) && split !== 0 && split !== 65535 && split > 0 && split <= 10000 && qOk ? split / 100 : null;
    return out;
});
dec(IF.KOMBI, 'statusRangeTankStatus', (v) => {
    const f = member(v, 'fluidLevelFuelTank'), r = member(v, 'range'), m = member(v, 'mileageKilometre');
    return {
        fuel_l: isNum(f) && f >= 0 && f < 255 ? f : null,
        range_km: isNum(r) && r >= 0 && r < 4095 ? r : null,
        odo_km: isNum(m) && m >= 0 && m < 16777215 ? m : null,
    };
});
dec(IF.VEH, 'statusNewCurrentUnitsStatusExt', (v, st) => {
    st.press = unitName(PRESS_UNITS, member(v, 'unitOfMeasurementAirPressure'));
    st.temp = unitName(TEMP_UNITS, member(v, 'unitOfMeasurementTemperature'));
    return {};
});
dec(IF.MDRIVE, 'dataDisplayGearbox', (v) => {
    const raw = enumVal(member(v, 'displayProgramGearbox'));
    return { program: raw === null ? null : PROGRAMS[raw] || (raw === 0 || /^D/i.test(String(raw)) ? 'D' : null) };
});
dec(IF.TPMS, 'statusTyrePressure', (v, st) => {
    const out = {};
    CORNERS.forEach((k) => { out['tyre_press_' + k.toLowerCase() + '_bar'] = tyreBar(member(v, 'actualValuePressureTyre' + k + 'H'), st); });
    return out;
});
dec(IF.TPMS, 'statusTyreTemperature', (v, st) => {
    const out = {};
    CORNERS.forEach((k) => { out['tyre_temp_' + k.toLowerCase() + '_c'] = tyreC(member(v, 'actualValueTemperatureTyre' + k + 'H'), st); });
    return out;
});
dec(IF.ENV, 'ExteriorTemperature', (v) => ({ ambient_temp_c: scaled(member(v, 'temperatureExterior'), 0.5, -40, 255) }));
dec(IF.VC, 'VehicleCondition', (v) => {
    if (!Car || !Car.conditionOf) return {};
    const n = Car.conditionOf(enumVal(member(v, 'statusConditionVehicle')));
    return { vstate: isNum(n) ? n : null };
});
dec(IF.POS, 'currentLocation', (v) => {
    const lat = num(member(v, 'latitude')), lon = num(member(v, 'longitude'));
    const ok = member(v, 'coordinatesValid') !== false && lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    const h = member(v, 'height');
    let alt = null;
    if (member(v, 'heightValid') !== false) alt = h && typeof h === 'object' ? num(h.rawLengthMeter) : num(h);
    if (alt !== null && (alt < -1000 || alt > 10000)) alt = null;
    const hd = num(member(v, 'heading'));
    return { lat: ok ? lat : null, lon: ok ? lon : null, alt_m: alt, heading_deg: hd !== null && hd >= 0 && hd <= 360 ? hd : null,
        map_status: enumVal(member(v, 'status')) };
});
dec(IF.GPS, 'GPSPositionCAN', (v) => {
    let lat = canDeg(member(v, 'statusGPSLatitudeCAN'), 90), lon = canDeg(member(v, 'statusGPSLongitudeCAN'), 180);
    if (lat === 0 && lon === 0) { lat = null; lon = null; }
    return { gnss_lat: lat, gnss_lon: lon };
});
dec(IF.GPS, 'GPSPositionExtendedCAN', (v) => {
    const q = member(v, 'statusQualityPositionGPSCAN');
    const okq = isNum(q) && q >= 0 && q !== 4095;
    return {
        gps_fix: okq ? ((q & 256) ? 3 : (q & 128) ? 2 : 0) : null,
        gps_dr: okq ? ((q & 32) ? 1 : 0) : null,
        gnss_heading_raw: num(member(v, 'statusHeadingGPSCAN')),
        gnss_speed_raw: num(member(v, 'speedGPSCAN')),
        gnss_height_raw: num(member(v, 'statusHeightGPSCAN')),
    };
});
/** The columns each interface fills (a provider that goes away empties them); rec_check holds the decoders to it. */
const IFACE_COLS = {};
[[IF.CDS, 'rpm coolant_temp_c oil_temp_c'], [IF.CDS2, 'g_long g_lat yaw_dps indicator'], [IF.V2, 'speed_kmh'],
    [IF.FES, 'boost_fes_kpa torque_nm power_pct torque_pct drive_mode'], [IF.VI, 'gear lever rev_max_rpm'], [IF.BDS, 'awd_rear_pct'],
    [IF.KOMBI, 'fuel_l range_km odo_km'], [IF.VEH, ''], [IF.MDRIVE, 'program'],
    [IF.TPMS, 'tyre_press_fl_bar tyre_press_fr_bar tyre_press_rl_bar tyre_press_rr_bar tyre_temp_fl_c tyre_temp_fr_c tyre_temp_rl_c tyre_temp_rr_c'],
    [IF.ENV, 'ambient_temp_c'], [IF.VC, 'vstate'], [IF.POS, 'lat lon alt_m heading_deg map_status'],
    [IF.GPS, 'gnss_lat gnss_lon gps_fix gps_dr gnss_heading_raw gnss_speed_raw gnss_height_raw']].forEach((x) => {
    IFACE_COLS[x[0]] = Object.freeze(x[1] ? x[1].split(' ').map((k) => I[k]) : []);
});

/**
 * decode(iface, field, v, st) -> { key: value | null } (st: the decoders' state, newState(); kept between calls).
 * Never throws; never writes v.
 */
function decode(iface, field, v, st) {
    const fn = DECODE[iface + '|' + field];
    if (!fn) return {};
    try { return fn(v, st || newState()) || {}; } catch (e) { return {}; }
}

/* ---------------- shapes for the log (privacy: every leaf a type, but a few flags) ---------------- */

const SHAPE_KEEP = { coordinatesValid: true, heightValid: true, status: true };
const safeKey = (k) => String(k).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40);
function keptLeaf(x) {
    if (typeof x === 'boolean') return String(x);
    if (isNum(x)) return String(x);
    if (typeof x === 'string' && /^[A-Z0-9_]{1,40}$/.test(x)) return x;          // an enum name
    if (x && typeof x === 'object' && !Array.isArray(x)) {
        const e = enumVal(x);
        if (e !== null && (isNum(e) || /^[A-Z0-9_]{1,40}$/.test(e))) return String(e);
    }
    return x === null ? 'null' : typeof x;
}
function qualityBits(q) {
    if (!isNum(q)) return q === null ? 'null' : typeof q;
    if (q === 4095) return 'none (4095)';
    return 'dr ' + ((q >> 5) & 1) + ' 2d ' + ((q >> 7) & 1) + ' 3d ' + ((q >> 8) & 1);
}
/** A value's shape: member names and types; every leaf replaced by its type (strings too), but the few kept flags. */
function shape(v, depth) {
    const d = depth || 0;
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array(' + v.length + ')';
    if (Buffer.isBuffer(v) || ArrayBuffer.isView(v)) return 'bytes(' + v.length + ')';
    if (typeof v !== 'object') return typeof v;
    if (d >= 3) return 'object';
    const keys = Object.keys(v);
    const parts = keys.slice(0, 24).map((k) => {
        const x = v[k];
        const s = SHAPE_KEEP[k] ? keptLeaf(x) : k === 'statusQualityPositionGPSCAN' ? qualityBits(x) : shape(x, d + 1);
        return safeKey(k) + ': ' + s;
    });
    if (keys.length > 24) parts.push('... ' + (keys.length - 24) + ' more');
    return '{' + parts.join(', ') + '}';
}

/* ---------------- the held values ---------------- */

class RecSignals {
    /**
     * opts: hub (the SignalHub), log, mono() (ms), now() (wall ms), active() (the recorder is on: handlers return at once
     * otherwise, but for a notify-only field's keep), err(kind, e) (a once-in-10-minutes log), onLost(iface, t) /
     * onBack(iface, t) (a provider going and coming back),
     * setTimeout / clearTimeout (the 30 s watchdog of the new watches), newQueue() (just before the new watches are
     * queued: synchronous), newDone() (every new watch settled), newHung() (the watchdog found one queued and not
     * settled). Touches nothing until watchCore().
     */
    constructor(opts) {
        const o = opts || {};
        this.hub = o.hub || null;
        this.log = o.log || null;
        this.mono = typeof o.mono === 'function' ? o.mono : () => 0;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.active = typeof o.active === 'function' ? o.active : () => true;
        this.errFn = typeof o.err === 'function' ? o.err : () => {};
        this.onLost = typeof o.onLost === 'function' ? o.onLost : () => {};
        this.onBack = typeof o.onBack === 'function' ? o.onBack : () => {};
        this.newQueue = typeof o.newQueue === 'function' ? o.newQueue : () => {};
        this.newDone = typeof o.newDone === 'function' ? o.newDone : () => {};
        this.newHungFn = typeof o.newHung === 'function' ? o.newHung : () => {};
        this.setTimeout = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
        this.clearTimeout = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
        this.st = newState();
        this.val = new Array(N).fill(null);        // the held values (null: unknown)
        this.cell = new Array(N).fill('');         // their cell strings, made when a value changes
        this.at = new Array(N).fill(-Infinity);    // mono ms of the last update
        this.flag = new Array(N).fill(0);          // updated since the last row
        this.upd = new Array(N).fill(0);           // updates since the segment began
        this.minute = new Array(N).fill(0);        // updates since the last rates line
        this.staleAt = new Array(N).fill(Infinity);   // U values: empty from this mono ms on
        this.udsOil = null; this.udsOilAt = -Infinity; this.bdsOil = null;   // the gearbox oil rule
        this.fesValAt = -Infinity;                 // the last valid sport display boost (the boost rule of want())
        this.geoAt = -Infinity;                    // the last valid position (lat / lon or the GNSS ones)
        this.subs = {};                            // iface -> the hub's watch result
        this.avail = {};                           // iface -> its provider's last known availability
        this.coreReady = [];                       // the core watches' promises
        this.newState = {};                        // new iface -> 'off' | 'waiting' | 'pending' | 'ok' | 'error' | 'skipped'
        NEW.forEach((w) => { this.newState[w[0]] = 'off'; });
        this.newAsked = false;
        this.skipNew = false;                      // the breaker (the recorder): not watched this run
        this.newHung = false;                      // the watchdog found a new watch queued and not settled
        this.newDoneAt = null;                     // mono ms when every new watch had settled
        this.shaped = {};
        this.handlerCache = {};
        this.kept = {};                            // 'iface|field' (NO_GETTER) -> { v, t, off }: its last notification
        this.turnLast = null;                      // the turn source's object of the last turn sample (turnTick)
    }

    /**
     * The route's next turn, each tick (the recorder's turn source: waze.js turnNow(), w; wall: Date.now(), t: mono): a
     * sample when w is another object than the last sample's, or null after one: the 13 turn columns from nav.js
     * routeOf(w, wall), each an update ('none' in turn when the status names no turn; all empty for null), and the 3
     * sent columns (Maps on cluster 0.20's own metres, their exactness and age; empty without them). -> sampled.
     */
    turnTick(w, wall, t) {
        const x = w && typeof w === 'object' ? w : null;
        if (x === this.turnLast || !Nav) return false;
        this.turnLast = x;
        const v = turnVals(x, x ? Nav.routeOf(x, wall) : null);
        for (let j = 0; j < TURN_COLS.length; j++) this.set(TURN_COLS[j], v[j], t);
        const s = sentVals(x, wall);
        for (let j = 0; j < SENT_COLS.length; j++) this.set(SENT_COLS[j], s[j], t);
        return true;
    }

    /** The core watches, at once (the constructor of TripRecorder, in the engines' pass). */
    watchCore() {
        CORE.forEach((w) => { this.coreReady.push(this._watch(w)); });
        return this.coreReady;
    }

    /** The watches and proxies the hub has begun (and ours) that are not in seen yet; they join it. */
    _startupNotSeen(seen) {
        const out = [];
        const add = (p) => { if (p && typeof p.then === 'function' && !seen.has(p)) { seen.add(p); out.push(p); } };
        try {
            const m = this.hub && this.hub.watches, px = this.hub && this.hub.proxies;
            if (m && typeof m.forEach === 'function') m.forEach((e) => { if (e) add(e.ready); });
            if (px && typeof px.forEach === 'function') px.forEach(add);
        } catch (e) { /* what was found so far */ }
        this.coreReady.forEach(add);
        return out;
    }

    /**
     * The new interfaces, once per process (never with skipNew: the breaker): after every watch and proxy the hub has
     * begun has settled, looked at again until no new one appears (at most 20 rounds). newQueue() runs synchronously
     * just before they are queued. Returns nothing; their results arrive later. A 30 s watchdog logs a watch that has
     * not settled, and calls newHung() when one of ours is queued and not settled (the native queue is held).
     */
    watchNew() {
        if (this.newAsked) return;
        this.newAsked = true;
        if (this.skipNew) {
            NEW.forEach((w) => { this.newState[w[0]] = 'skipped'; });
            this._say('warn', 'rec: Positioning and GPSData not watched: their watch hung in the last run (recording off and on: tried again at the next start)');
            return;
        }
        NEW.forEach((w) => { this.newState[w[0]] = 'waiting'; });
        // every watch and proxy the hub has begun (the engines' and ours): their native steps come first; then again,
        // for those begun meanwhile (nav's first watches come a microtask or a moment after the engines')
        const seen = new Set();
        const settleAll = (round) => {
            const list = this._startupNotSeen(seen);
            if (!list.length || round >= 20) return Promise.resolve();
            return Promise.all(list.map((p) => Promise.resolve(p).then(() => null, () => null))).then(() => settleAll(round + 1));
        };
        let dog = null;
        try {
            dog = this.setTimeout(() => {
                try {
                    let queued = false;
                    NEW.forEach((w) => {
                        const s = this.newState[w[0]];
                        if (s === 'pending') queued = true;
                        if (s === 'waiting' || s === 'pending') this._say('warn', 'rec: ' + short(w[0]) + ' watch still pending' + (s === 'waiting' ? ' (waiting for the startup watches)' : ''));
                    });
                    if (queued) {
                        this.newHung = true;
                        this._say('warn', 'rec: the native queue is held behind it: engine-unit values, nav and the warnings watch wait until the app restarts');
                        this.newHungFn();
                    }
                } catch (e) { this.errFn('watchdog', e); }
            }, 30000);
            if (dog && typeof dog.unref === 'function') dog.unref();
        } catch (e) { dog = null; }
        settleAll(0).then(() => {
            try { this.newQueue(); } catch (e) { this.errFn('newQueue', e); }
            NEW.forEach((w) => {
                this.newState[w[0]] = 'pending';
                this._watch(w).then((res) => {
                    this.newState[w[0]] = res && !res.error ? 'ok' : 'error';
                    this._say('info', 'rec: ' + short(w[0]) + (res && !res.error ? ' subscribed' : ' not available: ' + String(res && res.error).slice(0, 120)));
                    if (NEW.every((x) => this.newState[x[0]] === 'ok' || this.newState[x[0]] === 'error')) {
                        try { this.newDoneAt = this.mono(); } catch (e) { this.newDoneAt = 0; }
                        this.newHung = false;
                        if (dog) { try { this.clearTimeout(dog); } catch (e) { /* gone */ } }
                        try { this.newDone(); } catch (e) { this.errFn('newDone', e); }
                    }
                }).catch((e) => this.errFn('watchNew', e));
            });
        }).catch((e) => this.errFn('watchNew', e));
    }

    /** One hub.watch with our handlers: a Promise of its result (never rejects; { error } on failure). */
    _watch(w) {
        const iface = w[0], inst = w[1], fields = w[2], pollMs = w[3];
        const handlers = {};
        fields.forEach((f) => { handlers[f] = this.handler(iface, f); });
        let p;
        try {
            p = Promise.resolve(this.hub.watch(iface, inst, handlers, this.log, pollMs ? { pollMs } : undefined));
        } catch (e) { p = Promise.reject(e); }
        return p.then((res) => {
            const r = res && typeof res === 'object' ? res : { error: 'no answer' };
            this.subs[iface] = r;
            if (r.error) this._say('info', 'rec: ' + short(iface) + ' error: ' + String(r.error).slice(0, 120));
            return r;
        }, (e) => {
            const r = { error: String(e && e.message || e) };
            this.subs[iface] = r;
            this.errFn('watch ' + short(iface), e);
            return r;
        });
    }

    /**
     * The hub's handler for one field (the same function each time it is asked). Off, it returns at once; a field with
     * no getter (NO_GETTER, notified on change only, a few times a trip) first keeps its struct, on or off: replay().
     */
    handler(iface, field) {
        const k = iface + '|' + field;
        if (!this.handlerCache[k]) {
            const keep = NO_GETTER[k] === true;
            this.handlerCache[k] = (v) => {
                if (keep) this._keep(k, v);
                if (!this.active()) return;
                try { this.apply(iface, field, v, this.mono()); } catch (e) { this.errFn('decode ' + short(iface) + '.' + field, e); }
            };
        }
        return this.handlerCache[k];
    }

    /** A notify-only field's last struct (only read later, never written), with its mono time and Date.now() - mono. */
    _keep(k, v) {
        try {
            const t = this.mono(), off = this.now() - t;
            const s = this.kept[k] || (this.kept[k] = { v: null, t: 0, off: 0 });
            s.v = v; s.t = t; s.off = off;
        } catch (e) { delete this.kept[k]; }
    }

    /**
     * After clearAll() (back on after off, or a sleep): the notify-only fields (NO_GETTER) take back their last
     * notification as held values (E: held until a "no value", the provider gone or a sleep), with the time they came:
     * no fresh bit, no update count. Only while their provider is there now and the head unit has not slept since (Date.now()
     * - mono within KEEP_JUMP_MS of what it was then: mono stops in S3); any other kept one is dropped. Their provider
     * going and coming back while the recorder was off is not seen (the provider sends its fields again as it comes back).
     * -> the count taken back. Never throws.
     */
    replay() {
        let n = 0, t = NaN, off = NaN;
        try { t = this.mono(); off = this.now() - t; } catch (e) { return 0; }
        CORE.forEach((w) => {
            const iface = w[0], r = this.subs[iface];
            let here = false;
            try { here = !!(r && !r.error && r.available); } catch (e) { here = false; }
            w[2].forEach((f) => {
                const k = iface + '|' + f, s = this.kept[k];
                if (!s) return;
                if (!here || !(Math.abs(s.off - off) < KEEP_JUMP_MS) || !(s.t <= t)) { delete this.kept[k]; return; }
                try { this.apply(iface, f, s.v, s.t, true); n++; } catch (e) { this.errFn('replay ' + short(iface) + '.' + f, e); }
            });
        });
        return n;
    }

    /** One notification: decode it and take every column it gives (held: a kept one taken back, replay()). */
    apply(iface, field, v, t, held) {
        if (SHAPE_FIELDS[iface + '|' + field] && !this.shaped[iface + '|' + field]) {
            this.shaped[iface + '|' + field] = true;
            this._say('info', 'rec: first ' + short(iface) + '.' + field + ': ' + shape(v).slice(0, 600));
        }
        const fn = DECODE[iface + '|' + field];
        if (!fn) return;
        const out = fn(v, this.st) || {};
        Object.keys(out).forEach((key) => {
            if (key === '_bdsOil') { this._bdsOil(out[key], t, held); return; }
            const i = I[key];
            if (i === undefined) return;
            this.set(i, out[key], t, held);
            if (key === 'boost_fes_kpa' && out[key] !== null) this.fesValAt = t;
            if ((key === 'lat' || key === 'gnss_lat') && out[key] !== null) this.geoAt = t;
        });
    }

    /**
     * An update of column i: the value (null: the car's "no value"), its cell string when it changed, the bits. held:
     * a value taken back (replay()), not an update: no fresh bit, no count.
     */
    set(i, v, t, held) {
        const c = F.COLUMNS[i];
        let x = v;
        if (c.type === 'text') { if (!(typeof x === 'string' || isNum(x))) x = null; } else if (!isNum(x)) x = null;
        if (x !== this.val[i]) { this.val[i] = x; this.cell[i] = x === null ? '' : F.cell(c, x); }
        this.at[i] = t;
        if (!held) {
            this.flag[i] = 1;
            this.upd[i]++;
            this.minute[i]++;
        }
        if (i !== GEAR_OIL) this.staleAt[i] = Infinity;
    }

    /** Empty column i without an update (a stale U value, a provider gone, a sleep). */
    _empty(i) {
        if (this.val[i] !== null) { this.val[i] = null; this.cell[i] = ''; }
        this.staleAt[i] = Infinity;
    }

    /** BasicDataSet's gearbox oil: the column only while the engine units' one is not fresh. */
    _bdsOil(v, t, held) {
        this.bdsOil = isNum(v) ? v : null;
        if (!(this.udsOil !== null && t - this.udsOilAt <= GEAR_OIL_UDS_MS)) this.set(GEAR_OIL, this.bdsOil, t, held);
    }

    /** A value from the engine units (hook put): id a sensors.js POLL id or boost / intake / fuelPct / baro. */
    put(id, value, t) {
        const u = UDS[id];
        if (!u || !isNum(value)) return;
        const v = value * u[1];
        if (u[0] === GEAR_OIL) { this.udsOil = v; this.udsOilAt = t; this.set(GEAR_OIL, v, t); return; }
        this.set(u[0], v, t);
        this.staleAt[u[0]] = t + UDS_STALE[id];
    }

    /** Each tick: U values past their hold time go empty; the gearbox oil falls back to BasicDataSet's. */
    refresh(t) {
        for (let i = 0; i < N; i++) if (this.staleAt[i] <= t) this._empty(i);
        if (this.udsOil !== null && t - this.udsOilAt > GEAR_OIL_UDS_MS) {
            this.udsOil = null;
            const b = this.bdsOil;
            if (b !== this.val[GEAR_OIL]) { this.val[GEAR_OIL] = b; this.cell[GEAR_OIL] = b === null ? '' : F.cell(F.COLUMNS[GEAR_OIL], b); }
        }
    }

    /** Each tick: a provider that went away empties its interface's cells (onLost), and one that came back (onBack). */
    providers(t) {
        CORE.concat(NEW).forEach((w) => {
            const iface = w[0], r = this.subs[iface];
            if (!r || r.error) return;
            let a = false;
            try { a = !!r.available; } catch (e) { a = false; }
            const was = this.avail[iface];
            this.avail[iface] = a;
            if (was === true && !a) { this.clearIface(iface); this.onLost(iface, t); } else if (was === false && a) this.onBack(iface, t);
        });
    }

    /** Empty every column the interface has filled (its provider went away), and forget what it notified. */
    clearIface(iface) {
        (IFACE_COLS[iface] || []).forEach((i) => this._empty(i));
        Object.keys(this.kept).forEach((k) => { if (k.slice(0, k.indexOf('|')) === iface) delete this.kept[k]; });
        if (iface === IF.BDS) { this.bdsOil = null; if (this.udsOil === null) this._empty(GEAR_OIL); }
        if (iface === IF.FES) this.fesValAt = -Infinity;
    }

    /** Everything unknown (after a sleep: nothing held from before it is trusted). */
    clearAll() {
        for (let i = 0; i < N; i++) { this._empty(i); this.at[i] = -Infinity; this.flag[i] = 0; }
        this.turnLast = null;                      // the next tick samples the turn again
        this.udsOil = null; this.udsOilAt = -Infinity; this.bdsOil = null;
        this.fesValAt = -Infinity; this.geoAt = -Infinity;
    }

    /** The row's 'fresh' cell, and the bits start again. */
    takeFresh() {
        const hex = F.freshHex(this.flag, N);
        for (let i = 0; i < N; i++) this.flag[i] = 0;
        return hex;
    }
    clearFresh() { for (let i = 0; i < N; i++) this.flag[i] = 0; }

    /** The segment's update counts { key: n > 0 }, and the counts start again. */
    takeUpd() {
        const out = {};
        for (let i = 0; i < N; i++) { if (this.upd[i] > 0) out[F.KEYS[i]] = this.upd[i]; this.upd[i] = 0; }
        return out;
    }
    /** 'speed_kmh 598, rpm 601, ...' since the last call (the rates line), and they start again. */
    takeMinute() {
        const parts = [];
        for (let i = 0; i < N; i++) { if (this.minute[i] > 0) parts.push(F.KEYS[i] + ' ' + this.minute[i]); this.minute[i] = 0; }
        return parts.join(', ');
    }

    /** The value of a column by key (null: unknown), and when it was last updated (mono ms). */
    value(key) { const i = I[key]; return i === undefined ? null : this.val[i]; }
    lastAt(key) { const i = I[key]; return i === undefined ? -Infinity : this.at[i]; }

    /**
     * Read once the fields that have a getter, as the hub does for a late watcher: the recorder was switched on while
     * the engines ran, so the steady values (which are notified only on change) are known at once. Never throws.
     */
    refetch() {
        CORE.forEach((w) => {
            const iface = w[0], r = this.subs[iface];
            const p = r && !r.error ? r.proxy : null;
            if (!p || typeof p.getValue !== 'function' || !r.available) return;
            let cfg = null;
            try { cfg = this.hub && typeof this.hub.loadConfig === 'function' ? this.hub.loadConfig(iface) : null; } catch (e) { cfg = null; }
            const fields = (cfg && cfg.fields) || {};
            setImmediate(() => w[2].forEach((f) => {
                if (!fields[f] || !fields[f].getter) return;
                let q;
                try { q = Promise.resolve(p.getValue(f, 3000)); } catch (e) { q = Promise.reject(e); }
                q.then((v) => this.handler(iface, f)(v)).catch(() => {});
            }));
        });
    }

    _say(level, msg) {
        try { if (this.log && typeof this.log[level] === 'function') this.log[level](msg); } catch (e) { /* the log never stops a signal */ }
    }
}

RecSignals.IF = IF;
RecSignals.CORE = CORE;
RecSignals.NEW = NEW;
RecSignals.TRIP_PROVIDERS = TRIP_PROVIDERS;
RecSignals.UDS_STALE = UDS_STALE;
RecSignals.GEAR_OIL_UDS_MS = GEAR_OIL_UDS_MS;
RecSignals.decode = decode;
RecSignals.newState = newState;
RecSignals.shape = shape;
RecSignals.hasCar = () => !!Car;
RecSignals.DECODED = Object.freeze(Object.keys(DECODE));
RecSignals.IFACE_COLS = IFACE_COLS;
RecSignals.NO_GETTER = NO_GETTER;
RecSignals.KEEP_JUMP_MS = KEEP_JUMP_MS;
RecSignals.TURN_KEYS = TURN_KEYS;
RecSignals.SENT_KEYS = SENT_KEYS;
RecSignals.hasNav = () => !!Nav;
RecSignals.indicatorRaw = indicatorRaw;

module.exports = RecSignals;
