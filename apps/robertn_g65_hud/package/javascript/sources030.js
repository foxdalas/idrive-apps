// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Notification fields in the 030.016.002 catalogue. Some bindings deliver
// enum names, others the raw value. A reserved value never means "clear".
const fields = require('./hud/fields030.json');
const { mono } = require('./nav');
const VehicleState = require('./vehicle_state');
const { Geometry, RoadShape } = require('./geometry030');
const { Traffic030 } = require('./traffic030');
const DV = require('./drivingview030');

function value(frame, name) {
    const raw = frame && frame[name];
    const table = fields[name];
    if (typeof raw === 'string' && Object.prototype.hasOwnProperty.call(table, raw)) return table[raw];
    return Number.isInteger(raw) && Object.keys(table).some((k) => table[k] === raw) ? raw : -1;
}

function hudMode(v) {
    if (value(v, 'statusBacklightHUD3') !== 2) return 'hud-off';
    const radio = value(v, 'statusSelectionRadiobuttonHUD');
    const page = value(v, 'statusStandscreenHUD');
    const sport = value(v, 'statusSportDisplayHUD');
    const extra = value(v, 'statusAdditionalDisplayHUD');
    if ((radio !== 1 && radio !== 2) || page !== 0 || sport < 0 || sport > 1 || extra < 0 || extra > 3) return 'hud-mode';
    return 'normal';
}

function validFix(v) {
    const type = value(v, 'fixType'), p = v && v.position;
    return !!((type === 2 || type === 3) && p && p.coordinatesValid === true &&
        Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
        Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180);
}

// Whether the road or one of its ACC cues went away.
function withdrawn(before, after) {
    if (!before) return false;
    if (!after) return true;
    return !!(before.assist && !after.assist) || !!(before.acc && !after.acc) || before.assistGap > after.assistGap;
}
// DrivingDirectionVehicleConfirmed: 'standing' only for FAHRZEUG_STEHT,
// 'moving' for the three moving values, null for anything else (an error,
// unfilled, reserved or missing).
const DIRECTIONS = { FAHRZEUG_STEHT: 0, FAHRZEUG_FAEHRT_VORWAERTS: 1, FAHRZEUG_FAEHRT_RUECKWAERTS: 2, FAHRZEUG_FAEHRT: 3 };
function direction(v) {
    const n = typeof v === 'string' ? DIRECTIONS[v] : v;
    if (n === 0) return 'standing';
    if (n === 1 || n === 2 || n === 3) return 'moving';
    return null;
}
// The car's own word on a standstill (VehicleSpeed), whatever its speed's
// unit: near one, not near one, or unknown.
const NEAR = { FAHRZEUG_IM_STILLSTANDSNAHEN_BEREICH: 12, FAHRZEUG_NICHT_IM_STILLSTANDSNAHEN_BEREICH: 13 };
function nearStandstill(v) {
    const s = v && v.statusSpeedVehicleNearStandstill, n = typeof s === 'string' ? NEAR[s] : s;
    return n === 12 ? 'standing' : n === 13 ? 'moving' : null;
}
const NEAR_FRESH_MS = 1000;
class Sources030 {
    constructor(ctx, changed, clock) {
        this.ctx = ctx;
        this.now = clock || mono;
        this.changed = changed;
        this.traffic = new Traffic030(this.now);
        this.view030 = new DV.DrivingView030(this.now, ctx.log);
        this.vehicle = new VehicleState(ctx.log);
        this.mode = 'waiting-hud';
        this.fixed = null;
        this.brake = this.emergency = null;
        this.near = null;
        this.nearAt = -Infinity;
        this.stopped = false;
        this.subs = [];
    }
    start() {
        this.watch('de.bmw.infrastructure.VehicleCondition', '1', {
            VehicleCondition: (v) => this.vehicle.feed(v)
        }, () => this.vehicle.feed({ statusConditionVehicle: 15 }));
        this.watch('KombiIF', '1', {
            statusHUDSelection: (v) => { this.mode = hudMode(v); }
        }, () => { this.mode = 'waiting-hud'; });
        this.watch('navigation.positioning.Positioning', 'Main_Instance', {
            rawPositionData: (v) => {
                this.fixed = validFix(v) ? this.now() : null;
                // Only while recording: the heading's change, never the heading.
                if (this.geometry) this.geometry.heading(this.fixed !== null && v ? v.heading : null);
            }
        }, () => { this.fixed = null; if (this.geometry) this.geometry.heading(null); });
        this.watch('fasus.FASuS', '1', {
            requestWarnBrakeCoordinatorDisplay: (v) => this.alert('brake', value(v, 'requestDisplaySymbol'), 18),
            statusRequestEMS: (v) => this.alert('emergency', value(v, 'requestDisplayCentralEmergencyStop'), 2)
        }, () => {
            this.alert('brake', -1, 18);
            this.alert('emergency', -1, 2);
        });
    }
    alert(key, v, last) {
        if (v >= 0 && v <= last) this[key] = v;
        else if (!(this[key] > 0)) this[key] = null;
    }
    // Withdraw the whole optional composition on a BMW warning.
    block() {
        if (this.brake > 0 || this.emergency > 0) return 'warning';
        if (this.mode !== 'normal') return this.mode;
        if (this.brake !== 0 || this.emergency !== 0) return 'waiting-alerts';
        return this.vehicle.hold() ? 'vehicle' : '';
    }
    // Everything block() and positionReady() depend on.
    signature() {
        return this.mode + '|' + this.brake + '|' + this.emergency + '|' + this.vehicle.hold() + '|' + this.positionReady() +
            '|' + this.direction + '|' + this.near;
    }
    positionReady() {
        const age = this.now() - this.fixed;
        return this.fixed !== null && age >= 0 && age < 2500;
    }
    recordGeometry(enabled) {
        if (enabled && !this.geometry) this.geometry = new Geometry(this.recorder());
        if (!enabled && this.geometry) {
            this.geometry.close();
            this.geometry = null;
        }
        this.street();
        this._shape();
    }
    // The lane clothoid the 3D road bends by (scene3d/bend.js), watched
    // only while the scene wants it: by the recorder's subscriptions while
    // it records, else by RoadShape's own; never both.
    roadShape(enabled) {
        this.shapeWanted = !!enabled;
        this._shape();
    }
    _shape() {
        const own = !!(this.shapeWanted && !this.geometry);
        if (own && !this.shapeWatch) this.shapeWatch = new RoadShape({ now: this.now, log: this.ctx.log,
            watch: (name, instance, handlers, reset, periodic, up) => this.watch(name, instance, handlers, reset, periodic, up) });
        if (!own && this.shapeWatch) {
            this.shapeWatch.close();
            this.shapeWatch = null;
        }
    }
    // The speed limit the car's sign recognition displays, { value, unit }
    // or null. Known only while recording, and drawn nowhere yet.
    speedLimit() { return this.geometry ? this.geometry.record.sign.current() : null; }
    // The newest valid shape, or null.
    shape() {
        const g = this.shapeWanted && (this.geometry || this.shapeWatch);
        return g ? g.shape() : null;
    }
    // The newest lines the camera saw (lines030.js), or null.
    lines() {
        const g = this.shapeWanted && (this.geometry || this.shapeWatch);
        return g ? g.lines() : null;
    }
    // What the geometry recorder watches through: its roadSegmentUpdate
    // also feeds the 3D scene's street type, so the event has one
    // subscription and is decoded once. subs is read live: an unwatch
    // replaces the array.
    recorder() {
        const self = this, d = this.view030, road = DV.IFACE.road, event = DV.EVENT.street;
        return { now: this.now, log: this.ctx && this.ctx.log, get subs() { return self.subs; },
            speed: () => (self.traffic ? self.traffic.speed() : null), watch: (name, instance, handlers, reset, periodic, up) => {
            if (name !== road || !handlers[event]) return this.watch(name, instance, handlers, reset, periodic, up);
            const own = handlers[event];
            return this.watch(name, instance, Object.assign({}, handlers, { [event]: (v) => { own(v); d.shared(v); } }),
                (why) => { reset(why); d.unshared(); }, periodic, up);
        } };
    }
    // The street type's own subscription: while the 3D scene wants it, its
    // rate guard has not tripped and the recorder is not watching the same
    // event. While recording, the recorder's subscription feeds it until
    // the guard trips; never two subscriptions.
    street() {
        const d = this.view030, own = d.active && !d.streetOff && !this.geometry;
        d.sharing = !!(d.active && this.geometry);
        if (own && !this.unwatchStreet) this.unwatchStreet = this.watch(DV.IFACE.road, '1',
            { [DV.EVENT.street]: d.handlers().street }, () => d.clear('street'), true);
        if (!own && this.unwatchStreet) {
            this.unwatchStreet();
            this.unwatchStreet = null;
        }
    }
    roadView(enabled) {
        const t = this.traffic;
        if (enabled === t.active) return;
        t.enable(enabled);
        if (enabled) {
            this.unwatchRoad = this.watch('navigation.sichtabsicht.SichtAbsicht', 'Main_Instance', {
                cyclicSceneUpdate: (v) => { t.push(v); if (this.geometry) this.geometry.scene(v); }
            }, () => t.clear('down'), true);
        } else if (this.unwatchRoad) {
            this.unwatchRoad();
            this.unwatchRoad = null;
        }
    }
    // The assistance display state of the 3D scene (drivingview030.js),
    // subscribed only while the scene wants it. Cyclic like the road: the
    // HUD tick samples it, nothing here ticks.
    drivingView(enabled) {
        const d = this.view030;
        enabled = !!enabled;
        if (enabled !== d.active) {
            d.enable(enabled);
            if (enabled) {
                const h = d.handlers();
                this.unwatchView = [
                    this.watch(DV.IFACE.lateral, '1', { [DV.EVENT.lateral]: h.lateral }, () => d.clear('lateral'), true),
                    this.watch(DV.IFACE.lca, '1', { [DV.EVENT.lca]: h.lca }, () => d.clear('lca'), true),
                    this.watch(DV.IFACE.coordinated, '1', { [DV.FIELD.arrows]: h.arrows, [DV.FIELD.hoo]: h.hoo,
                        [DV.FIELD.markings]: h.markings, [DV.FIELD.wheel]: h.wheel },
                    () => d.clear(['arrows', 'hoo', 'markings', 'wheel']), true)
                ];
            } else {
                for (const f of this.unwatchView || []) f();
                this.unwatchView = null;
            }
        }
        // The street type: its own subscription, the recorder's, or none
        // once its rate guard tripped.
        this.street();
    }
    // chassis.SpeedAcceleration drivingDirection, watched only while a
    // speed-cover test wants it: the car's own confirmed standstill. With
    // it vehicleSpeed, as BMW reduces the road view, and its speed with
    // it, just when the car crawls or stands.
    standstill(enabled) {
        if (enabled === !!this.unwatchDirection) return;
        this.direction = this.near = null;
        if (enabled) {
            this.unwatchDirection = this.watch('de.bmw.chassis.SpeedAcceleration', '1', {
                drivingDirection: (v) => { this.direction = direction(v && v.drivingDirectionConfirmed); },
                vehicleSpeed: (v) => { this.near = nearStandstill(v); this.nearAt = this.now(); }
            }, () => { this.direction = this.near = null; });
        } else {
            this.unwatchDirection();
            this.unwatchDirection = null;
        }
    }
    // 'standing', 'moving' or null: vehicleSpeed's last word, while fresh.
    rest() {
        const age = this.now() - this.nearAt;
        return this.near && age >= 0 && age < NEAR_FRESH_MS ? this.near : null;
    }
    // up: optional, called when the provider becomes available. reset gets
    // 'error' for a failed subscription, 'down' when the provider goes.
    watch(name, instance, handlers, reset, periodic, up) {
        let closed = false, subscription;
        const changed = (fn) => (v) => {
            if (closed || this.stopped) return;
            // Cyclic traffic is sampled by the regular HUD tick, except a
            // withdrawal: a road or an ACC cue that goes, the standstill
            // the speed-cover test rests on, or an assistant's takeover
            // warning that begins, ticks at once.
            if (periodic) {
                const had = this.traffic.road, stood = this.traffic.standing(), warned = this.view030.warning();
                fn(v);
                if (withdrawn(had, this.traffic.road) || (stood && !this.traffic.standing()) ||
                    (!warned && this.view030.warning())) this.changed();
                return;
            }
            // A repeated notification that changes nothing the HUD decides
            // on must not run a whole HUD tick (position and alert fields
            // repeat several times a second). A real change still ticks at
            // once, so a BMW warning withdraws the HUD synchronously.
            const before = this.signature();
            fn(v);
            if (this.signature() !== before) this.changed();
        };
        const hooks = {};
        Object.keys(handlers).forEach((key) => { hooks[key] = changed(handlers[key]); });
        const down = changed(reset);
        const opts = { availability: (a) => { if (!a) down('down'); else if (up) changed(up)(); } };
        const { signals, log } = this.ctx;
        const fail = () => { if (!closed && !this.stopped) { down('error'); log.warn('HUD signal unavailable: ' + name); } };
        Promise.resolve().then(() => signals.watch(name.startsWith('de.bmw.') ? name : 'de.bmw.infotainment.' + name, instance, hooks, log, opts)).then((sub) => {
            if (closed || this.stopped) return sub.shutdown();
            subscription = sub;
            this.subs.push(sub);
            if (sub.error) fail();
        }).catch(fail);
        // Idempotent: a second call, or one after stop() has shut every
        // subscription down, shuts nothing down again.
        return () => {
            if (closed) return;
            closed = true;
            if (subscription && this.subs.includes(subscription)) {
                this.subs = this.subs.filter((s) => s !== subscription);
                subscription.shutdown();
            }
        };
    }
    stop() {
        this.shapeWanted = false;
        this.recordGeometry(false);
        this.stopped = true;
        this.vehicle.stop();
        this.unwatchDirection = null;
        this.direction = null;
        this.unwatchView = this.unwatchStreet = null;
        this.view030.enable(false);
        this.subs.splice(0).forEach((s) => s.shutdown());
    }
}

module.exports = { Sources030, hudMode, validFix, direction };
