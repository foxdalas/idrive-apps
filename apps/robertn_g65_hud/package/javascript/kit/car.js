'use strict';
// Live fields only. Event-only values expire on loss of the provider.
const SCALE = {
    rpm: { factor: 0.25, offset: 0, invalid: 65535 },
    speed: { factor: 0.015625, offset: 0, invalid: 65535 },
    accel: { factor: 0.002, offset: -65, invalid: 65535 },
    temp: { factor: 1, offset: -48, invalid: 255 },
    // 12 bit, 0.5 Nm per bit with 0 Nm at raw 2047 (negative = engine braking), 4095 = 'no value'
    torque: { factor: 0.5, offset: -1023.5, invalid: 65535, invalidFrom: 4095 },
};
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
// the binding may hand enums over as names or as wire numbers (G1 = 3 ... G10 = 12, R = 1, N_OR_P = 2)
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
// selector position (statusActualStageDrive): names or wire numbers (P = 1, R = 2, N = 3, D = 4);
// the gear field alone can't tell P from N (both N_OR_P)
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
const stageOf = (x) => STAGES[x];
/**
 * The shifter programme (D / S / M) from the gearbox status, when the car puts one there: field names differ
 * between cars, so every selector-like field is looked at, enum names or on/off flags (after
 * cauliflowermossgrape's car_vitals, MIT). 'D' when nothing says S or M.
 */
function programOf(o) {
    for (const k of Object.keys(o || {})) {
        if (k === 'statusActualGearDrive' || /StageDrive/.test(k) || !/select|lever|position|program|mode|range|manual|sport|tip/i.test(k)) continue;
        const v = o[k];
        if (v === true || v === 1) { if (/manual|tip/i.test(k)) return 'M'; if (/sport/i.test(k)) return 'S'; continue; }
        const x = String(v).toUpperCase();
        if (/NOT|INACTIVE|INVALID|SIGNAL|UNKNOWN|OFF|NO_/.test(x)) continue;
        if (/MANU|TIPP|^M$|^M_|_M$|^M\d/.test(x)) return 'M';
        if (/SPORT|^S$|_S$|^DS$/.test(x)) return 'S';
    }
    return 'D';
}
// VehicleCondition.statusConditionVehicle (BMW's vehicle state): names or wire numbers -> number.
// 5 = WOHNEN (living, no ignition), 7 = PRUEFEN_ANALYSE_DIAGNOSE (ignition on), 8 = drive
// readiness starting, 10 = FAHREN (drive-ready / READY, also with the engine off on a hybrid),
// 12 = drive readiness ending; 15 = no value.
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const conditionOf = (x) => { const n = typeof x === 'number' ? x : CONDITIONS[x]; return n >= 1 && n <= 12 ? n : undefined; };
/**
 * DataPowerTrain2.statusGearSelectionDrive: P / R / N and the engaged gear in one enum, names or
 * wire numbers (N = 1, R = 2, P = 3, NP = 4, _1 = 5 ... _9 = 13) -> { stage, gear } or undefined.
 * Some cars never send statusGearboxDrive; this field comes in another event group.
 */
function selectionOf(x) {
    const n = typeof x === 'number' ? x : { N: 1, R: 2, P: 3, NP: 4 }[x] || (/^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : undefined);
    if (n === 1) return { stage: 'N', gear: 0 };
    if (n === 2) return { stage: 'R', gear: -1 };
    if (n === 3) return { stage: 'P', gear: 0 };
    if (n === 4) return { stage: undefined, gear: 0 };              // N or P, not told apart
    if (n >= 5 && n <= 13) return { stage: 'D', gear: n - 4 };
    return undefined;                                               // initialising / invalid
}

// app.json "signals" entries per group (copy into the app)
const SIGNALS = {
    rpm: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2'],
    temps: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature'],
    speed: ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    accel: ['de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter'],
    gear: ['de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', 'DataPowerTrain2'],
    torque: ['de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2'],
    condition: ['de.bmw.infrastructure.VehicleCondition', 'VehicleCondition'],
};

const FRESH = { speed: 2500, rpm: 2500, gLong: 1000, gLat: 1000, torque: 2500 };
function mono() {
    const t = process.hrtime();
    return t[0] * 1000 + t[1] / 1e6;
}

class Car {
    constructor(ctx, groups, extra) {
        this.ctx = ctx; this.log = ctx.log;
        const over = (ctx.spec.config && ctx.spec.config.scaling) || {};
        this.S = Object.assign({}, SCALE, over);
        this.live = {}; this.lastCar = 0; this.listeners = [];
        this.stamps = Object.create(null);
        this.closed = false;
        const sc = (k, raw) => {
            const c = this.S[k];
            if (!c || !Number.isInteger(raw) || raw < 0 || raw >= c.invalid || (c.invalidFrom !== undefined && raw >= c.invalidFrom)) return null;
            return raw * c.factor + (c.offset || 0);
        };
        const put = (k, v, tick) => {
            if (this.closed) return;
            if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) {
                delete this.live[k];
                delete this.stamps[k];
                return;
            }
            this.live[k] = v;
            this.stamps[k] = mono();
            this.lastCar = Date.now();
            if (tick) this._emit(this.lastCar);
        };
        const watches = {};
        const add = (iface, field, fn) => { (watches[iface] = watches[iface] || {})[field] = fn; };
        if (groups.includes('rpm')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', (v) => put('rpm', sc('rpm', v.actualValueRPMEngineCrankshaft), true));
        if (groups.includes('temps')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', (v) => { put('coolant', sc('temp', v.temperatureEngineDrive)); put('oil', sc('temp', v.temperatureEngineOilDrive)); });
        if (groups.includes('speed')) add('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', (v) => put('speed', sc('speed', v.speedVehicleCentreOfGravity), true));
        if (groups.includes('accel')) {
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', (v) => { const a = sc('accel', v.longitudinalAccelerationCentreOfGravity); put('gLong', a === null ? null : a / 9.80665, true); });
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', (v) => { const a = sc('accel', v.lateralAccelerationCentreOfGravity); put('gLat', a === null ? null : a / 9.80665); });
        }
        if (groups.includes('gear')) {
            add('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', (v) => {
                const g = gearOf(v.statusActualGearDrive), s = stageOf(v.statusActualStageDrive);
                put('stage', s);
                put('program', programOf(v));
                put('gear', g);
            });
            const selSeen = [];
            add('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', (v) => {
                const raw = v && v.statusGearSelectionDrive, sel = selectionOf(raw);
                if (selSeen.length < 12 && selSeen.indexOf(String(raw)) < 0) { selSeen.push(String(raw)); this.log.info('gear selection: ' + JSON.stringify(raw)); }
                if (!sel) return;
                if (sel.stage !== undefined) put('stage', sel.stage);
                put('gear', sel.gear);
            });
        }
        if (groups.includes('condition')) add('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', (v) => put('condition', conditionOf(v && v.statusConditionVehicle)));
        // negative torque (engine braking while the rpm falls) counts as 0
        if (groups.includes('torque')) add('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', (v) => { const tq = sc('torque', v.actualValueTorqueCrankshaft); put('torque', tq === null ? null : Math.max(0, tq)); });
        // extra[iface].$pollMs: re-read that interface's fields that often (signals.js), for fields the car never notifies
        // extra[iface].$instance: the instance to subscribe (the one its app.json "_instances" names), "1" by default
        // Optional fields outside the standard groups also need to clear on provider loss.
        const pollMs = {}, inst = {}, unavailable = {};
        Object.keys(extra || {}).forEach((iface) => Object.keys(extra[iface]).forEach((f) => {
            if (f === '$pollMs') pollMs[iface] = extra[iface][f];
            else if (f === '$instance') inst[iface] = extra[iface][f];
            else if (f === '$unavailable') unavailable[iface] = extra[iface][f];
            else add(iface, f, extra[iface][f]);
        }));
        // a parked car sends nothing new for minutes (fields are notified on change), so "no data for
        // a while" doesn't mean "no car": once a signal's provider is there, stay on live data
        this.subs = [];
        this.t0 = Date.now();
        const keys = {
            CDS: ['rpm', 'oil', 'coolant'], CDS2: ['gLong', 'gLat'],
            Vehicle2: ['speed'], FES: ['torque'], VehicleCondition: ['condition'],
            VehicleInformation: ['stage', 'program', 'gear']
        };
        Object.keys(watches).forEach((iface) => {
            const name = iface.split('.').pop();
            const opts = { pollMs: pollMs[iface], availability: (up) => {
                if (up || this.closed) return;
                (keys[name] || []).forEach((k) => put(k, null));
                if (unavailable[iface]) unavailable[iface]();
            }};
            ctx.signals.watch(iface, inst[iface] || '1', watches[iface], this.log, opts).then((sub) => {
                if (this.closed) { sub.shutdown(); return; }
                this.subs.push(sub);
                this.log.info('signal ' + name + (sub.error ? ' error: ' + sub.error : ' subscribed'));
            });
        });
    }

    stop() {
        this.closed = true;
        this.subs.splice(0).forEach((s) => s.shutdown());
        this.live = {};
        this.listeners = [];
    }
    carPresent() { return this.subs.some((s) => s.available); }
    data() {
        const d = Object.assign({}, this.live), now = mono();
        for (const k of Object.keys(FRESH)) {
            const age = now - this.stamps[k];
            if (!(age >= 0 && age < FRESH[k])) delete d[k];
        }
        return d;
    }
    onSample(fn, reset) { this.listeners.push({ fn, reset }); }
    _emit(t) {
        const data = this.data();
        this.listeners.forEach((l) => { try { l.fn(data, t); } catch (e) { this.log.warn('sample: ' + e); } });
    }
}

Car.SIGNALS = SIGNALS;
Car.selectionOf = selectionOf;
Car.conditionOf = conditionOf;
module.exports = Car;
