// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Notification fields in the 030.016.002 catalogue. Some bindings deliver
// enum names, others the raw value. A reserved value never means "clear".
const fields = require('./hud/fields030.json');
const { mono } = require('./nav');
const VehicleState = require('./vehicle_state');
const { Geometry, RoadShape } = require('./geometry030');
const { RoadAhead030 } = require('./roadahead030');
const { Traffic030 } = require('./traffic030');
const { Turning030 } = require('./turning030');
const DV = require('./drivingview030');
const { Lights030 } = require('./lights030');
const { IFACE: REC, EVENT: REC_EVENT } = require('./roadrecord030');
const Dock = require('./dockdata030');
const { Alive } = require('./alive030');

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
    return !!(before.assist && !after.assist) || !!(before.go && !after.go) || !!(before.acc && !after.acc) || before.assistGap > after.assistGap;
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
// The car's own word on a standstill (VehicleSpeed). "Near" one is not
// one: standing also takes a raw speed of 0, whatever its unit, with the
// qualifier "valid, secured and plausible". 'invalid' is near a standstill
// without that. Not near one is motion, whatever else the message says.
const NEAR = { FAHRZEUG_IM_STILLSTANDSNAHEN_BEREICH: 12, FAHRZEUG_NICHT_IM_STILLSTANDSNAHEN_BEREICH: 13 };
const SECURED = { SIGNALWERT_IST_GUELTIG_UND_ABGESICHERT_UND_PLAUSIBILISIERT: 1 };
const code = (v, names) => typeof v === 'string' ? names[v] : v;
function nearStandstill(v) {
    const n = v ? code(v.statusSpeedVehicleNearStandstill, NEAR) : null;
    if (n === 13) return 'moving';
    if (n !== 12) return null;
    return code(v.qualifierSpeedVehicleCentreOfGravity, SECURED) === 1 && v.speedVehicleCentreOfGravity === 0 ? 'standing' : 'invalid';
}
const NEAR_FRESH_MS = 1000;
class Sources030 {
    constructor(ctx, changed, clock) {
        this.ctx = ctx;
        this.now = clock || mono;
        this.changed = changed;
        this.traffic = new Traffic030(this.now);
        this.view030 = new DV.DrivingView030(this.now, ctx.log);
        this.dock = new Dock.DockData030(this.now, ctx.log);
        this.vehicle = new VehicleState(ctx.log);
        // Kept through every off and on: what it learnt holds for the run.
        this.turning = new Turning030({ now: () => this.now(), log: ctx.log, speed: () => this.traffic.speed(),
            standing: () => this.traffic.standing(), shape: () => this.shape(),
            watch: (name, handlers, reset) => this.watch(name, '1', handlers, reset, true) });
        this.lights = new Lights030(() => this.now(), () => this.traffic.speed());
        this.mode = 'waiting-hud';
        this.fixed = null;
        this.brake = this.emergency = null;
        this.near = null;
        this.nearAt = -Infinity;
        this.alive = null;
        this.rolled = false;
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
                this._heading(this.fixed !== null && v ? v.heading : null);
            }
        }, () => { this.fixed = null; this._heading(null); });
        this.watch('fasus.FASuS', '1', {
            requestWarnBrakeCoordinatorDisplay: (v) => this.alert('brake', value(v, 'requestDisplaySymbol'), 18),
            statusRequestEMS: (v) => this.alert('emergency', value(v, 'requestDisplayCentralEmergencyStop'), 2)
        }, () => {
            this.alert('brake', -1, 18);
            this.alert('emergency', -1, 2);
        });
    }
    // For the icon's tilt, and while recording: the heading's change,
    // never the heading.
    _heading(h) {
        this.turning.heading(h);
        if (this.geometry) this.geometry.heading(h);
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
        this._lights();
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
    // The road ahead from the car's map (roadahead030.js), for the same bends.
    mapRoad(enabled) {
        if (enabled && !this.ahead && !this.stopped) this.ahead = new RoadAhead030({ now: this.now, log: this.ctx.log, speed: () => this.traffic.speed(), forks: () => this.geometry,
            watch: (name, instance, handlers, reset, periodic, up) => this.watch(name, instance, handlers, reset, periodic, up),
            call: (iface, method, params, ms) => this._call(iface, method, params, ms) });
        if (!enabled && this.ahead) {
            this.ahead.close();
            this.ahead = null;
        }
    }
    // Its bends for the newest place of the car, or null.
    aheadRoad() { return this.ahead ? this.ahead.profile() : null; }
    // What kind of road the car is on, for the G65's lane layer, or null.
    streetType() { return this.ahead ? this.ahead.street() : null; }
    // A query on a source that is watched, over that same connection.
    _call(iface, method, params, ms) {
        const sub = this.subs.filter((s) => s.iface === iface && s.proxy).pop();
        return sub ? this.ctx.signals.call(sub.proxy, method, params, ms) : Promise.reject(new Error('not connected'));
    }
    // The traffic lights the front camera sees (lights030.js), for the
    // scene's stop line: the recorder's subscription while it records, else
    // one of its own; never two.
    trafficLights(enabled) {
        this.lightsWanted = !!enabled;
        this._lights();
    }
    _lights() {
        const own = !!(this.lightsWanted && !this.geometry);
        if (own && !this.unwatchLights) this.unwatchLights = this.watch(REC.lights, '1',
            { [REC_EVENT.lights]: (v) => this.lights.take(v) }, () => this.lights.lost(), true);
        if (!own && this.unwatchLights) {
            this.unwatchLights();
            this.unwatchLights = null;
        }
        if (!this.lightsWanted) this.lights.lost();
    }
    // The speed limit the car's sign recognition displays, { value, unit }
    // or null. Known only while recording, and not what the
    // speed row draws (dockdata030.js).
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
            speed: () => (self.traffic ? self.traffic.speed() : null), turning: this.turning,
            shown: this.shown, load: this.load, route: this.route,
            call: (iface, method, params, ms) => self._call(iface, method, params, ms),
            // The scene asks for the road's shape itself: not asked twice.
            asked: () => !!self.ahead,
            watch: (name, instance, handlers, reset, periodic, up) => {
            if (name === REC.lights && handlers[REC_EVENT.lights]) {
                const own = handlers[REC_EVENT.lights], lights = this.lights;
                return this.watch(name, instance, Object.assign({}, handlers, { [REC_EVENT.lights]: (v) => { own(v); lights.take(v); } }),
                    (why) => { reset(why); lights.lost(); }, periodic, up);
            }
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
                cyclicSceneUpdate: (v) => { t.push(v); if (this.geometry) this.geometry.scene(v, t.why); }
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
    // The dock row's numbers (dockdata030.js), subscribed only while the
    // row is wanted. The HUD tick samples them, nothing here ticks.
    dockRow(enabled) {
        const d = this.dock;
        enabled = !!enabled;
        if (enabled === d.active) return;
        d.enable(enabled);
        for (const f of this.unwatchDock || []) f();
        this.unwatchDock = null;
        if (!enabled) return;
        const h = d.handlers(), { IFACE, FIELD } = Dock;
        this.unwatchDock = [
            this.watch(IFACE.speed, '1', { [FIELD.speed]: h.speed }, () => d.clear('speed'), true),
            this.watch(IFACE.signs, '1', { [FIELD.cruise]: h.cruise, [FIELD.limit]: h.limit }, () => d.clear(['cruise', 'limit']), true)
        ];
    }
    // chassis.SpeedAcceleration drivingDirection, watched only while a
    // speed-cover test wants it: the car's own confirmed standstill. With
    // it vehicleSpeed, as BMW reduces the road view, and its speed with
    // it, just when the car crawls or stands.
    standstill(enabled) {
        if (enabled === !!this.unwatchDirection) return;
        this._forgetStand();
        if (enabled) {
            this.unwatchDirection = this.watch('de.bmw.chassis.SpeedAcceleration', '1', {
                drivingDirection: (v) => {
                    this.direction = direction(v && v.drivingDirectionConfirmed);
                    if (this.direction === 'moving') this.rolled = true;
                },
                vehicleSpeed: (v) => this._vehicleSpeed(v)
            }, () => this._forgetStand());
        } else {
            this.unwatchDirection();
            this.unwatchDirection = null;
        }
    }
    _forgetStand() {
        this.direction = this.near = null;
        this.alive = new Alive();
    }
    // A standstill counts once the message's alive counter has gone a whole
    // round, one by one (alive030.js), and only while it goes on so: this
    // allows our box over BMW's speed. What a message takes back is taken
    // back at once, whatever its counter.
    _vehicleSpeed(v) {
        const near = nearStandstill(v), now = this.now();
        if (near === 'moving') this.rolled = true;
        const news = this.alive.take(v ? v.aliveSpeedVehicle : null, now) && this.alive.proven;
        if (near !== 'standing') this.near = near;
        else if (news) this.near = near;
        else if (!this.alive.proven || this.near !== 'standing') this.near = null;
        if (news || near !== 'standing') this.nearAt = now;
    }
    // 'standing', 'invalid', 'moving' or null: vehicleSpeed's last word,
    // while fresh. No standstill while the road view's speed says, or said
    // within that time, anything else.
    rest() {
        const now = this.now(), age = now - this.nearAt;
        if (!this.near || !(age >= 0 && age < NEAR_FRESH_MS)) return null;
        const other = now - this.traffic.unrestAt;
        return this.near === 'standing' && other >= 0 && other < NEAR_FRESH_MS ? null : this.near;
    }
    // The car asks the driver to take over, or warns of leaving the lane.
    assistWarning() { return this.view030.warning() || this.dock.warning(); }
    // The car asks the driver to take over: nothing of ours is shown.
    takeover() { return this.traffic.takeover() || this.dock.warning(); }
    // Any source said the car moves since the last unlatch().
    moved() { return this.rolled || this.traffic.moved; }
    unlatch() { this.rolled = this.traffic.moved = false; }
    // up: optional, called when the provider becomes available. reset gets
    // 'error' for a failed subscription, 'down' when the provider goes.
    watch(name, instance, handlers, reset, periodic, up) {
        let closed = false, subscription;
        const changed = (fn) => (v) => {
            if (closed || this.stopped) return;
            // Cyclic traffic is sampled by the regular HUD tick, except the
            // first sample of a road, the icon's tilt once proven (the ticks may
            // be slow, projection.js _calm) and a withdrawal: a road or an ACC cue that goes, the standstill
            // the speed-cover test rests on, or an assistant's takeover
            // warning that begins, ticks at once.
            if (periodic) {
                const none = !this.traffic.holds(), level = !this.turning.known(), had = this.traffic.road, stood = this.traffic.standing(), warned = this.assistWarning(), asked = this.takeover();
                const rested = !!this.unwatchDirection && this.rest() === 'standing', moved = this.moved();
                fn(v);
                if ((none && this.traffic.holds()) || (level && this.turning.known()) || withdrawn(had, this.traffic.road) || (stood && !this.traffic.standing()) ||
                    (rested && this.rest() !== 'standing') || (this.unwatchDirection && !moved && this.moved()) ||
                    (!warned && this.assistWarning()) || (!asked && this.takeover())) this.changed();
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
        this.shapeWanted = this.lightsWanted = false;
        this.turning.enable(false);
        this.recordGeometry(false);
        this.mapRoad(false);
        this.stopped = true;
        this.vehicle.stop();
        this.unwatchDirection = null;
        this.direction = null;
        this.unwatchView = this.unwatchStreet = null;
        this.view030.enable(false);
        this.unwatchDock = null;
        this.dock.enable(false);
        this.subs.splice(0).forEach((s) => s.shutdown());
    }
}

module.exports = { Sources030, hudMode, validFix, direction };
