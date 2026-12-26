// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Lanes that come and go on the dynamic road (dynamic.js).
//
// On the G65 the road is map geometry: a lane that begins does so ahead,
// widening from the edge of the one beside it, and the place comes towards
// the car and passes it; a lane that ends narrows ahead in the same way.
// Nothing fades. SichtAbsicht only says which lanes lie beside the car now,
// so a lane is known when the G65's would already be there. The place where
// the road changes its width then runs from the far end of the road to
// behind the car in MS, the time the G65 gives a change of the road, evenly
// over the screen under its AccelerateDecelerate curve. A lane that is
// taken back meanwhile goes the way it came.
//
// The rows hold every lane that shows during it; the vertex shaders keep
// each point between the road's edges (road.js inLanes): `edges` [left near
// the car, left ahead, right near, right ahead], metres from the middle of
// the ego lane, and `front` (left, right), where near ends, the change
// taking TAPER metres.
const { ease } = require('./anim');

const LANE = 3.5, MS = 1000, STEP_MS = 40, TAPER = 30;
// The front's way: from the end of the road to out of sight behind the car.
// VIEW is how far behind the car the screen's vanishing scale starts.
const FAR = 150, NEAR = -40, VIEW = 70;
const NONE = [1e4, 1e4, 1e4, 1e4];
// The front at a share u of its way, even steps on the screen.
const place = (u) => 1 / (1 / (FAR + VIEW) + (1 / (NEAR + VIEW) - 1 / (FAR + VIEW)) * u) - VIEW;

class Side {
    constructor() { this.set(null); }
    set(edge) {
        this.near = this.ahead = edge;
        this.u0 = this.u1 = 1;
        this.start = 0;
        this.ms = 0;
    }
    get goal() { return this.u1 ? this.ahead : this.near; }
    moving(now) { return this.near !== this.ahead && now - this.start < this.ms; }
    at(now) { return this.ms > 0 ? this.u0 + (this.u1 - this.u0) * ease((now - this.start) / this.ms) : this.u1; }
    // Returns whether anything changed.
    go(edge, now) {
        if (this.near !== this.ahead && !this.moving(now)) {
            this.set(this.goal);
            if (edge === this.goal) return true;
        }
        if (edge === this.goal) return false;
        if (this.moving(now)) {
            const back = edge === this.near ? 0 : edge === this.ahead ? 1 : null;
            if (back === null) this.set(edge);
            else {
                const u = this.at(now);
                Object.assign(this, { u0: u, u1: back, start: now, ms: Math.abs(back - u) * MS });
            }
            return true;
        }
        Object.assign(this, { near: this.goal, ahead: edge, u0: 0, u1: 1, start: now, ms: MS });
        return true;
    }
}

class LaneSweep {
    constructor() { this.left = new Side(); this.right = new Side(); }
    reset() { this.left.set(null); this.right.set(null); }
    // left, right: how many lanes lie on each side; step: the lanes the car
    // went over since the last call (left positive), the road staying where
    // it is; now: ms, or undefined for no movement. Returns null when
    // nothing changed, else { left, right (lanes to have rows for), moving,
    // edges, keys (of u_front) }.
    update(left, right, step, now) {
        let changed = false;
        for (const [s, n, by] of [[this.left, left, -step], [this.right, right, step]]) {
            const edge = LANE / 2 + LANE * n;
            if (s.goal === null || now === undefined) {
                changed = changed || s.goal !== edge;
                s.set(edge);
                continue;
            }
            if (by) {
                s.set(Math.max(LANE / 2, s.goal + LANE * by));
                changed = true;
            }
            changed = s.go(edge, now) || changed;
        }
        return changed ? this._out(now) : null;
    }
    _out(now) {
        const l = this.left, r = this.right, lanes = (s) => Math.round((Math.max(s.near, s.ahead) - LANE / 2) / LANE);
        const rest = Math.max(l.moving(now) ? l.start + l.ms - now : 0, r.moving(now) ? r.start + r.ms - now : 0);
        const n = Math.ceil(rest / STEP_MS), keys = [];
        for (let i = 0; i <= n; ++i) {
            const t = n ? rest * i / n : 0;
            keys.push([t, place(l.at(now + t)), place(r.at(now + t)), TAPER]);
        }
        return { left: lanes(l), right: lanes(r), moving: rest > 0, edges: [l.near, l.ahead, r.near, r.ahead], keys };
    }
}
const REST = [NEAR, NEAR, TAPER];
module.exports = { LaneSweep, LANE, MS, FAR, NEAR, TAPER, NONE, REST, place };
