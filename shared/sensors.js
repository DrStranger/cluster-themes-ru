'use strict';
/**
 * sensors.js - what a readout slot can show (both apps). Only values the car really sends us (hud.js reads them);
 * nothing is made up. A layout names its slots ("slots": [{ id, where, default }]) and its text widgets show
 *   {{slot:<id>}}      the value            {{slotHead:<id>}}   the name, upper case (the box's heading)
 *   {{slotUnit:<id>}}  the unit, upper case {{slotSuffix:<id>}} '°' for temperatures, else nothing
 *   {{slotHeadU:<id>}} the name and, unless the value carries a °, its unit ("FUEL %": a slot with no unit box)
 *   {{slotHeadS:<id>}} the short name where a theme has less room ("short", else the name: M's slot rows)
 * The pick per layout and slot is kept in <data>/slots.json (hud.js slotSensor / setSlot).
 *
 * Each sensor: id, name (the page), cat (the page's chips), head (upper case, the cluster's heading fonts), tok (a
 * hud.js token, the value; digits, '.', ':' and '-' only, so it fits every value font), unit(us) (upper case; its
 * .kind says which units setting `us` comes from, see imperial).
 * Plain Node 8 (the car's 8.16.2).
 */
const CATS = ['Engine', 'Temps', 'Chassis', 'Fuel', 'Tyres', 'Drive'];
const T = (us) => (us ? '°F' : '°C');
const P = (us) => (us ? 'PSI' : 'BAR');
const KW = (us) => (us ? 'HP' : 'KW');
T.kind = 'temp'; P.kind = 'pressure'; KW.kind = 'power';      // which units setting their `us` follows (imperial below)

/**
 * Whether `kind` ('temp', 'pressure', 'power', anything else = speed) shows in US units. get(key) -> a setting. Each kind
 * follows the one "units" setting (us: mph, °F, psi, hp) unless its own Temperature, Pressure or Power setting says
 * otherwise (issues #24, #32, #37: mph with °C and psi in the UK, km/h with hp). Those three are hidden since 0.30.0
 * (no row; "speed", Match speed, by default): a choice saved before is kept and still read.
 */
function imperial(get, kind) {
    const v = kind === 'temp' ? get('tempUnits') : kind === 'pressure' ? get('pressureUnits') : kind === 'power' ? get('powerUnits') : null;
    if (v === 'f' || v === 'psi' || v === 'hp') return true;
    if (v === 'c' || v === 'bar' || v === 'kw') return false;
    return get('units') === 'us';
}

const LIST = [
    { id: 'rpm', name: 'Engine speed', cat: 'Engine', head: 'RPM', tok: 'rpm', unit: () => '' },
    { id: 'boost', name: 'Boost', cat: 'Engine', head: 'BOOST', tok: 'boost', unit: P },
    { id: 'torque', name: 'Engine torque', cat: 'Engine', head: 'TORQUE', tok: 'torque', unit: (us) => (us ? 'LB-FT' : 'NM') },
    { id: 'power', name: 'Power', cat: 'Engine', head: 'POWER', tok: 'power', unit: KW },
    { id: 'torquePct', name: 'Torque, % of max', cat: 'Engine', head: 'TORQUE', tok: 'torquePct', unit: () => '%' },
    { id: 'powerPct', name: 'Power, % of max', cat: 'Engine', head: 'POWER', tok: 'powerPct', unit: () => '%' },
    { id: 'oil', name: 'Oil temperature', cat: 'Temps', head: 'OIL', tok: 'oil', unit: T, suffix: '°' },
    { id: 'coolant', name: 'Coolant temperature', cat: 'Temps', head: 'COOLANT', tok: 'coolant', unit: T, suffix: '°' },
    { id: 'intake', name: 'Intake air temperature', cat: 'Temps', head: 'INTAKE', tok: 'intake', unit: T, suffix: '°' },
    { id: 'ambient', name: 'Outside temperature', cat: 'Temps', head: 'OUTSIDE', tok: 'ambientN', unit: T, suffix: '°' },
    { id: 'speed', name: 'Speed', cat: 'Chassis', head: 'SPEED', tok: 'speed', unit: (us) => (us ? 'MPH' : 'KM/H') },
    { id: 'gLat', name: 'Cornering g', cat: 'Chassis', head: 'LAT G', tok: 'gLat', unit: () => 'G' },
    { id: 'gLong', name: 'Braking / accel g', cat: 'Chassis', head: 'LONG G', tok: 'gLong', unit: () => 'G' },
    { id: 'fuel', name: 'Fuel level', cat: 'Fuel', head: 'FUEL', tok: 'fuelPct', unit: () => '%' },
    { id: 'range', name: 'Range', cat: 'Fuel', head: 'RANGE', tok: 'range', unit: (us) => (us ? 'MI' : 'KM') },
    // plug-in hybrids (330e, X5 45e ...): the high-voltage battery's charge, read from its battery unit (hud.js HV_SOC)
    { id: 'hvSoc', name: 'Hybrid battery (plug-in hybrids)', cat: 'Fuel', head: 'BATTERY', tok: 'hvSoc', unit: () => '%' },
    { id: 'tyrePFL', name: 'Tyre pressure, front left', cat: 'Tyres', head: 'FL', tok: 'tyreP:FL', unit: P },
    { id: 'tyrePFR', name: 'Tyre pressure, front right', cat: 'Tyres', head: 'FR', tok: 'tyreP:FR', unit: P },
    { id: 'tyrePRL', name: 'Tyre pressure, rear left', cat: 'Tyres', head: 'RL', tok: 'tyreP:RL', unit: P },
    { id: 'tyrePRR', name: 'Tyre pressure, rear right', cat: 'Tyres', head: 'RR', tok: 'tyreP:RR', unit: P },
    { id: 'tyreTFL', name: 'Tyre temperature, front left', cat: 'Tyres', head: 'FL', tok: 'tyreT:FL', unit: T, suffix: '°' },
    { id: 'tyreTFR', name: 'Tyre temperature, front right', cat: 'Tyres', head: 'FR', tok: 'tyreT:FR', unit: T, suffix: '°' },
    { id: 'tyreTRL', name: 'Tyre temperature, rear left', cat: 'Tyres', head: 'RL', tok: 'tyreT:RL', unit: T, suffix: '°' },
    { id: 'tyreTRR', name: 'Tyre temperature, rear right', cat: 'Tyres', head: 'RR', tok: 'tyreT:RR', unit: T, suffix: '°' },
    { id: 'shiftAt', name: 'Shift point', cat: 'Drive', head: 'SHIFT AT', tok: 'shiftAt', unit: () => '' },
    { id: 'lastShift', name: 'Last shift', cat: 'Drive', head: 'LAST SHIFT', short: 'SHIFTED', tok: 'lastShift', unit: () => '' },
    { id: 'time', name: 'Clock', cat: 'Drive', head: 'TIME', tok: 'time', unit: null },
    // Dec 2026 (0.27.0): more of the car's own values, read only while a readout shows them (hud.js _startDme, POLL below;
    // the head unit's own signals where it has them). Not checked on a car yet: a unit that doesn't answer leaves a dash.
    { id: 'gearboxOil', name: 'Gearbox oil temperature', cat: 'Temps', head: 'GEARBOX', tok: 'gearboxOil', unit: T, suffix: '°' },
    { id: 'rearAxleTemp', name: 'Rear axle drive temperature (xDrive clutch)', cat: 'Temps', head: 'REAR AXLE', tok: 'rearAxleTemp', unit: T, suffix: '°' },
    { id: 'chargeAirTemp', name: 'Charge air temperature (after the intercooler)', cat: 'Temps', head: 'CHARGE AIR', tok: 'chargeAirTemp', unit: T, suffix: '°' },
    { id: 'exhaustTemp', name: 'Exhaust temperature after the catalyst (modelled)', cat: 'Temps', head: 'EXHAUST', tok: 'exhaustTemp', unit: T, suffix: '°' },
    { id: 'radiatorOutTemp', name: 'Coolant at the radiator outlet', cat: 'Temps', head: 'RADIATOR', tok: 'radiatorOutTemp', unit: T, suffix: '°' },
    { id: 'oilPressure', name: 'Engine oil pressure', cat: 'Engine', head: 'OIL PRESS', tok: 'oilPressure', unit: P },
    { id: 'oilLevel', name: 'Engine oil level above minimum', cat: 'Engine', head: 'OIL LEVEL', tok: 'oilLevel', unit: () => 'L' },
    { id: 'batteryVoltage', name: 'Battery voltage (12 V)', cat: 'Engine', head: 'VOLTAGE', tok: 'batteryVoltage', unit: () => 'V' },
    { id: 'boostTarget', name: 'Boost target', cat: 'Engine', head: 'BOOST TGT', tok: 'boostTarget', unit: P },
    { id: 'ignitionTiming', name: 'Ignition timing', cat: 'Engine', head: 'TIMING', tok: 'ignitionTiming', unit: () => '°', suffix: '°' },
    { id: 'knockRetard', name: 'Knock retard', cat: 'Engine', head: 'KNOCK', tok: 'knockRetard', unit: () => '°', suffix: '°' },
    { id: 'revLimit', name: 'Allowed engine speed (from the engine)', cat: 'Engine', head: 'REV LIMIT', tok: 'revLimit', unit: () => 'RPM' },
    { id: 'fuelRail', name: 'Fuel rail pressure', cat: 'Fuel', head: 'RAIL', tok: 'fuelRail', unit: P },
    { id: 'lambda', name: 'Lambda (air-fuel ratio)', cat: 'Fuel', head: 'LAMBDA', tok: 'lambda', unit: () => '' },
    { id: 'brakePressure', name: 'Brake pressure', cat: 'Chassis', head: 'BRAKE', tok: 'brakePressure', unit: P },
    { id: 'rearTorque', name: 'Torque to the rear axle', cat: 'Drive', head: 'REAR TORQUE', tok: 'rearTorque', unit: (us) => (us ? 'LB-FT' : 'NM') },
    { id: 'xdriveClutchLoad', name: 'xDrive clutch load', cat: 'Drive', head: 'XDRIVE CLUTCH', tok: 'xdriveClutchLoad', unit: () => '%' },
    { id: 'awdSplit', name: 'xDrive split, rear share', cat: 'Drive', head: 'REAR SHARE', tok: 'awdSplit', unit: () => '%' },
];

/**
 * Where the values above that the car only gives through diagnostics come from: read-only UDS 22 (kit/readonly-diag)
 * from the F40 M135i's units, candidates in turn (kit/dids.js DidPoller: the first that answers is asked first next
 * time, one the unit refuses 3 times is dropped, a silent unit is asked once a minute). every: ms between two asks
 * while a readout shows it (and never in demo). Scalings from BMW's own unit descriptions (SGBDs: DME8FF_R, GSAW01 /
 * GSAW02FH / GSAW02FP the Aisin gearbox, LMV_F45 the xDrive clutch, DSC_10 / DSC_25 / DSC_G20), read for facts only.
 * An app.json config.dme.<id> list replaces a list here (to correct a scaling on a car without a new build).
 * Units: 0x12 DME (engine), 0x18 EGS (gearbox, Aisin: not the ZF 8HP's 6000 / DA12), 0x19 LMV (xDrive clutch at the
 * rear axle), 0x29 DSC (brakes). Values in deg C, bar (relative where baro: true), V, litres, Nm, %, rpm, deg.
 */
const DME = 0x12, EGS = 0x18, LMV = 0x19, DSC = 0x29;
const POLL = {
    gearboxOil: { every: 5000, list: [
        { ecu: EGS, did: '403D', bytes: 1, at: 0, factor: 1, offset: -40, min: -40, max: 160, note: 'EGS oil temperature (GSAW01 OIL_TEMPERATURE_LESEN; GSAW02 its fault records\' Getriebeoeltemperatur), C + 40' },
        { ecu: EGS, did: '4451', bytes: 1, at: 0, factor: 1, offset: -40, min: -40, max: 160, note: 'EGS GSAW02 CANSIG_TEMP_TROI, C + 40' },
        { ecu: EGS, did: '4092', bytes: 1, at: 0, factor: 1, min: -40, max: 160, byIndex: { '0F1C80': { offset: -40 }, '0F23A0': { offset: -60 }, '0F23A8': { offset: -60 } },
            note: 'EGS ATF sensor 1: C + 60 on GSAW02FH / FP, C + 40 on GSAW01 (by the unit\'s index, 22 F150)' },
        { ecu: DME, did: '4650', bytes: 1, at: 0, factor: 0.75, offset: -48, min: -40, max: 160, invalid: 255, note: 'DME TEMP_GETRIEBE, x 0.75 - 48 (255: none)' },
    ] },
    rearAxleTemp: { every: 5000, list: [
        { ecu: LMV, did: '4018', bytes: 2, at: 0, factor: 0.1, offset: -273.15, min: -40, max: 200, note: 'LMV_F45 clutch housing temperature, 0.1 K (documented as a fault record value)' },
    ] },
    rearTorque: { every: 500, list: [
        { ecu: LMV, did: '401D', bytes: 2, at: 0, factor: 1, offset: 0, min: 0, max: 3000, note: 'LMV_F45 MOMENT_ESTIMATED, the clutch torque now, Nm' },
    ] },
    xdriveClutchLoad: { every: 2000, list: [
        { ecu: LMV, did: '403A', bytes: 2, at: 0, signed: true, factor: 1, offset: 0, min: -1, max: 200, note: 'LMV_F45 STRS_CLUTCH, the clutch stress level, %' },
    ] },
    revLimit: { every: 5000, list: [
        { ecu: DME, did: '5544', bytes: 1, at: 0, factor: 50, offset: 0, min: 2000, max: 9000, note: 'DME BUS_MAX_DREHZAHL_VERBRMOT, the allowed maximum it sends the cluster (RPM_ENG_MAX_ALW), x 50' },
        { ecu: EGS, did: '4286', bytes: 1, at: 0, factor: 50, offset: 0, min: 2000, max: 9000, note: 'EGS GSAW02 CANSIG_RPM_ENG_MAX_ALW, x 50' },
    ] },
    oilPressure: { every: 1000, list: [
        { ecu: DME, did: '586F', bytes: 2, at: 0, signed: true, factor: 0.001, offset: 0, min: -0.5, max: 12, note: 'DME OELDRUCK, hPa (gauge or absolute is not stated: with the engine off about 0 means gauge)' },
        { ecu: DME, did: '4436', bytes: 2, at: 0, factor: 0.001, offset: 0, min: 0.5, max: 13, baro: true, note: 'DME oil pressure absolute, hPa, minus the outside air' },
    ] },
    chargeAirTemp: { every: 2000, list: [
        { ecu: DME, did: '59D4', bytes: 2, at: 0, factor: 0.0234375, offset: -273.15, min: -35, max: 130, note: 'DME intake air before the throttle (after the intercooler), measured' },
        { ecu: DME, did: 'F477', bytes: 1, at: 1, factor: 1, offset: -40, min: -35, max: 130, note: 'OBD PID 77 charge air cooler temperature, C + 40' },
        { ecu: DME, did: '580F', bytes: 1, at: 0, factor: 0.75, offset: -48, min: -35, max: 130, invalid: 255, note: 'DME ITANS, x 0.75 - 48 (255: none)' },
    ] },
    exhaustTemp: { every: 2000, list: [
        { ecu: DME, did: '582F', bytes: 2, at: 0, signed: true, factor: 0.1, offset: -273.14, min: -40, max: 1100, note: 'DME exhaust after the catalyst (model), 0.1 K' },
        { ecu: DME, did: '5896', bytes: 2, at: 0, signed: true, factor: 0.1, offset: -273.14, min: -40, max: 1100, note: 'DME after the catalyst (model), 0.1 K' },
        { ecu: DME, did: '579B', bytes: 2, at: 0, signed: true, factor: 0.1, offset: -273.14, min: -40, max: 1100, note: 'DME particulate filter (model; cars with one), 0.1 K' },
    ] },
    batteryVoltage: { every: 2000, list: [
        { ecu: DME, did: '5853', bytes: 2, at: 0, factor: 0.001, offset: 0, min: 8, max: 16.5, note: 'DME BATT_SPANNUNG (the battery sensor), mV' },
        { ecu: DME, did: 'F442', bytes: 2, at: 0, factor: 0.001, offset: 0, min: 8, max: 16.5, note: 'OBD PID 42 control module voltage, mV' },
        { ecu: DME, obd: '42', bytes: 2, at: 0, factor: 0.001, offset: 0, min: 8, max: 16.5, note: 'OBD service 01 PID 42 (same as F442)' },
        { ecu: DME, did: '59A7', bytes: 2, at: 0, factor: 0.001, offset: 0, min: 8, max: 16.5, note: 'DME terminal voltage, mV' },
    ] },
    oilLevel: { every: 60000, list: [
        { ecu: DME, did: '5811', bytes: 1, at: 0, factor: 0.01, offset: 0, min: 0, max: 2.5, note: 'DME oil level above the minimum, cl (shown in litres)' },
        { ecu: DME, did: '442F', bytes: 1, at: 0, factor: 0.01, offset: 0, min: 0, max: 2.5, note: 'DME the same, another identifier' },
    ] },
    fuelRail: { every: 1000, list: [
        { ecu: DME, did: '5658', bytes: 2, at: 0, factor: 0.02, offset: 0, min: 20, max: 400, note: 'DME rail pressure absolute, 0.002 MPa' },
        { ecu: DME, did: '58EF', bytes: 2, at: 0, factor: 0.005, offset: 0, min: 20, max: 400, note: 'DME rail pressure, 0.0005 MPa' },
        { ecu: DME, did: 'F423', bytes: 2, at: 0, factor: 0.1, offset: 0, min: 20, max: 400, note: 'OBD PID 23 fuel rail gauge pressure, 10 kPa' },
    ] },
    ignitionTiming: { every: 500, list: [
        { ecu: DME, did: '59FA', bytes: 1, at: 0, signed: true, factor: 0.75, offset: 0, min: -30, max: 60, note: 'DME ignition angle, 0.75 deg crank' },
        { ecu: DME, did: 'F40E', bytes: 1, at: 0, factor: 0.5, offset: -64, min: -30, max: 60, note: 'OBD PID 0E timing advance, x 0.5 - 64' },
    ] },
    knockRetard: { every: 500, list: [
        { ecu: DME, did: '554C', bytes: 1, at: 0, signed: true, factor: 0.375, offset: 0, min: -25, max: 25, abs: true, note: 'DME mean knock control retard of the cylinders, 0.375 deg crank (its sign is not documented: shown as a size)' },
    ] },
    boostTarget: { every: 1000, list: [
        { ecu: DME, did: '4AB0', bytes: 2, at: 0, factor: 10 / 256 / 1000, offset: 0, min: 0.2, max: 4, baro: true, note: 'DME boost target, absolute, 10/256 hPa, minus the outside air' },
        { ecu: DME, did: 'F470', bytes: 2, at: 1, factor: 0.03125 / 100, offset: 0, min: 0.2, max: 4, baro: true, note: 'OBD PID 70 commanded boost A, 1/32 kPa absolute, minus the outside air' },
    ] },
    radiatorOutTemp: { every: 5000, list: [
        { ecu: DME, did: '5890', bytes: 1, at: 0, factor: 0.75, offset: -48, min: -40, max: 130, invalid: 255, note: 'DME coolant at the radiator outlet, x 0.75 - 48 (255: none)' },
    ] },
    brakePressure: { every: 500, list: [
        { ecu: DSC, did: 'DBE5', bytes: 2, at: 0, signed: true, factor: 0.1, offset: 0, min: -5, max: 250, note: 'DSC pressure sensors: circuit 1 (the master cylinder), 0.1 bar' },
    ] },
    lambda: { every: 1000, list: [
        { ecu: DME, did: '5889', bytes: 2, at: 0, factor: 1 / 4096, offset: 0, min: 0.6, max: 1.6, note: 'DME lambda bank 1, 16/65536 (fuel cut-off reads out of range: a dash)' },
    ] },
};
// the units' SGBD indexes (22 F150) the log names (BMW's index list, facts only)
const UNIT_NAMES = {
    '0F1C80': 'GSAW01', '0F23A0': 'GSAW02FH', '0F23A8': 'GSAW02FP', '0F2190': 'LMV_F45', '0F29D0': 'LMV_U06', '0F2180': 'LMV_G11',
    '0F1BD0': 'DSC_10', '0F1620': 'DSC_25', '0F2510': 'DSC_G20', '0F28E0': 'DME9FF_R', '0F2E00': 'DME98_R',
};
['0F2422', '0F2424', '0F2426', '0F2427', '0F2428', '0F2429', '0F242A', '0F242C', '0F242E', '0F2460', '0F25A0', '0F25A2', '0F26B4',
    '0F26B8', '0F26BC', '0F26E0', '0F26E4', '0F26E8', '0F2930'].forEach((i) => { UNIT_NAMES[i] = 'DME8FF_R'; });
const BY_ID = {};
LIST.forEach((s) => { BY_ID[s.id] = s; });

module.exports = { CATS, LIST, get: (id) => BY_ID[id] || null, imperial, POLL, UNIT_NAMES };
