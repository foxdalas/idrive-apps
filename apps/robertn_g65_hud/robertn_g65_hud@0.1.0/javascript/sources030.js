// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Notification fields in the 030.016.002 catalogue. Some bindings deliver
// enum names, others the raw value. A reserved value never means "clear".
const fields = require('./hud/fields030.json');
const { mono } = require('./nav');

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

class Sources030 {
    constructor(ctx, changed, clock) {
        this.ctx = ctx;
        this.now = clock || mono;
        this.changed = changed;
        this.mode = 'waiting-hud';
        this.fixed = null;
        this.brake = this.emergency = null;
        this.stopped = false;
        this.subs = [];
    }
    start() {
        this.watch('KombiIF', '1', {
            statusHUDSelection: (v) => { this.mode = hudMode(v); }
        }, () => { this.mode = 'waiting-hud'; });
        this.watch('navigation.positioning.Positioning', 'Main_Instance', {
            rawPositionData: (v) => { this.fixed = validFix(v) ? this.now() : null; }
        }, () => { this.fixed = null; });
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
    // A warning removes the whole optional composition, including the
    // telemetry profiles. Never manufacture a stage of an emergency stop.
    block() {
        if (this.brake > 0 || this.emergency > 0) return 'warning';
        if (this.mode !== 'normal') return this.mode;
        if (this.brake !== 0 || this.emergency !== 0) return 'waiting-alerts';
        return '';
    }
    positionReady() {
        const age = this.now() - this.fixed;
        return this.fixed !== null && age >= 0 && age < 2500;
    }
    watch(name, instance, handlers, reset) {
        const changed = (fn) => (v) => {
            if (this.stopped) return;
            fn(v);
            this.changed();
        };
        const hooks = {};
        Object.keys(handlers).forEach((key) => { hooks[key] = changed(handlers[key]); });
        const down = changed(reset);
        const opts = { availability: (up) => { if (!up) down(); } };
        const { signals, log } = this.ctx;
        const fail = () => { if (!this.stopped) { down(); log.warn('HUD signal unavailable: ' + name); } };
        Promise.resolve().then(() => signals.watch('de.bmw.infotainment.' + name, instance, hooks, log, opts)).then((sub) => {
            if (this.stopped) return sub.shutdown();
            this.subs.push(sub);
            if (sub.error) fail();
        }).catch(fail);
    }
    stop() {
        this.stopped = true;
        this.subs.splice(0).forEach((s) => s.shutdown());
    }
}

module.exports = { Sources030, hudMode, validFix };
