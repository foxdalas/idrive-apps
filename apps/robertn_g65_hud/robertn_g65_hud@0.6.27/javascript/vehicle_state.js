// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Keep the ignition transition guard (based on Redline, MIT) independent
// of telemetry. After the first notification, an unknown state also holds
// back mapping. A service loss must never replay a previous driving state.
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const NOT_SEEN_LOG_MS = 30000;   // no state by then: say once that nothing is held back
const isNum = (v) => typeof v === 'number' && isFinite(v);

class VehicleState {
    constructor(log, onChange) {
        this.log = log;
        this.onChange = onChange || (() => {});
        this.state = undefined;      // the last KNOWN state (number)
        this.known = null;           // null: nothing sent yet; false: the last one sent isn't a state we know
        this.raw = null;
        this.seen = [];              // raw values logged so far (each once)
        this.was = this._key();
        this.timer = setTimeout(() => {
            if (this.known === null) this.log.info('vehicle state: not seen (bench, or a car that does not send it); layers are not held back at switch-off');
        }, NOT_SEEN_LOG_MS);
        if (this.timer.unref) this.timer.unref();
    }

    /** One VehicleCondition notification. */
    feed(v) {
        try {
            const raw = v && v.statusConditionVehicle;
            if (raw === undefined || raw === null) return;
            const value = typeof raw === 'string' ? CONDITIONS[raw] : raw;
            const n = Object.keys(CONDITIONS).some((k) => CONDITIONS[k] === value) ? value : undefined;
            if (this.seen.length < 16 && this.seen.indexOf(String(raw)) < 0) {
                this.seen.push(String(raw));
                this.log.info('vehicle state: ' + JSON.stringify(raw) + (n === undefined ? ' (not known: no new layer while it lasts)' : ''));
            }
            this.raw = raw;
            this.known = n !== undefined;
            if (n !== undefined) this.state = n;
            const k = this._key();
            if (k !== this.was) {
                const before = this.was;
                this.was = k;
                this.log.info('vehicle state ' + this.text() + ': ' + (this.drop() ? 'layers dropped (the car is switching off)'
                    : this.hold() ? 'no new layer until the car is on' : 'layers allowed') + ' (was ' + before + ')');
                this.onChange();
            }
        } catch (e) { this.log.warn('vehicle state: ' + (e && e.message || e)); }
    }

    /** No new layer now: off / parked (5 and lower), drive readiness starting (8) or ending (12), or a state we don't know. */
    hold() {
        const c = this.state;
        return this.known === false || (isNum(c) && (c <= 5 || c === 8 || c === 12));
    }
    /** Drop what is up: drive readiness ending (12) or off (5 and lower), by the last known state (as Redline). */
    drop() {
        const c = this.state;
        return isNum(c) && (c <= 5 || c === 12);
    }
    text() { return this.known === false ? JSON.stringify(this.raw) + ' (not known)' : isNum(this.state) ? String(this.state) : 'not seen'; }
    _key() { return this.drop() ? 'drop' : this.hold() ? 'hold' : 'free'; }
    stop() { clearTimeout(this.timer); }
}

module.exports = VehicleState;
