// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Names and numbers are both used by 030 SDK bindings.
const marking = ['NOT_VISIBLE','VISIBLE','VISIBLE_REDUCED','VISIBLE_WARNING_LANE_CHANGE','VISIBLE_WARNING_LANE_DEPARTURE'];
const maneuver = ['NO_MANEUVER','LANE_CHANGE_LEFT','LANE_CHANGE_RIGHT','LANE_CHANGE_SEARCH_LEFT','LANE_CHANGE_SEARCH_RIGHT'];
const acc = ['OFF','ACTIVE','OVERRULED','TAKE_OVER_REQUEST','STANDBY'];
const following = ['NOT_FOLLOWING','FOLLOWING','REQUEST_START_DRIVING','OVERRULED','TAKE_OVER_REQUEST'];
const gaps = ['INVALID','ONE_STEP','TWO_STEPS','THREE_STEPS','FOUR_STEPS'];
function code(table, v) {
    return Number.isInteger(v) && v >= 0 && v < table.length ? v : table.indexOf(v);
}
function states(ego) {
    const l = ego.lsaState || {}, a = ego.accState || {};
    return { left: code(marking, l.laneMarkingDisplayLeft), right: code(marking, l.laneMarkingDisplayRight),
        change: code(maneuver, l.lsaManeuver), acc: code(acc, a.accState),
        follow: code(following, a.followingState), gap: code(gaps, a.desiredDistanceSteps) };
}
// The G65's non-safety ACC states, from two consecutive frames. A
// takeover request never gets here: the whole road view is withdrawn.
// Only consistent pairs count. Following states need an engaged ACC
// (ACTIVE or OVERRULED); STANDBY never follows; OFF shows nothing.
// REQUEST_START_DRIVING is the car's prompt to the driver: nothing here
// can tell that driving off is clear, so it draws nothing.
function assist(state, previous) {
    if (!previous || previous.acc !== state.acc || previous.follow !== state.follow) return null;
    const { acc, follow } = state;
    if (acc === 1) return follow === 0 || follow === 1 ? 'active' : follow === 3 ? 'override' : null;
    if (acc === 2) return follow === 0 || follow === 1 || follow === 3 ? 'override' : null;
    if (acc === 4) return follow === 0 ? 'standby' : null;
    return null;
}
function relativeSpeed(o, ego) {
    const a = o.absoluteVelocityX, b = ego.absoluteVelocityX;
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 100 ? a-b : null;
}
// Monotone cubic interpolation, constrained to both measured positions.
// Ignore velocity when its sign or scale disagrees with displacement.
function longitudinal(a, b, t, ms) {
    const dx = b.x - a.x, linear = a.x + dx*t;
    if (!dx || a.v == null || b.v == null) return linear;
    const m = ms / (1000*dx), p = m*a.v, q = m*b.v;
    if (p < 0 || q < 0 || p+q < 1 || p+q > 3) return linear;
    return a.x + dx*(t*t*(3-2*t) + t*(1-t)*((1-t)*p-t*q));
}
// Learn the lateral convention only from two completed, opposite BMW
// changes between adjacent, continuously observed lanes. No persistence.
class Axis {
    constructor() { this.reset(); }
    reset() { this.sign = 0; this.vote = null; this.pending = null; }
    observe(r) {
        const change = r.state.change, prior = this.pending;
        if (prior && prior.from !== r.lane) {
            const to = prior.sides.find((l) => l.id === r.lane);
            const back = r.sides.find((l) => l.id === prior.from);
            if (!prior.confirmed || !to || !back || Math.abs(to.center + back.center) > .4 ||
                (change && change !== prior.change)) { this.reset(); return; }
            if (prior.to !== undefined && prior.to !== r.lane) { this.reset(); return; }
            if (prior.to === undefined) { prior.to = r.lane; return; }
            if (change !== 0) return;
            this.pending = null;
            const sign = Math.sign(to.center) * (prior.change === 1 ? -1 : 1);
            if (this.vote && this.vote.sign !== sign) { this.reset(); return; }
            if (this.vote && this.vote.change !== prior.change) this.sign = sign;
            this.vote = { sign, change: prior.change };
        } else if (change === 1 || change === 2) {
            const confirmed = !!(prior && prior.from === r.lane && prior.change === change &&
                prior.sides.length && r.sides.length && prior.to === undefined);
            this.pending = { change, from:r.lane, sides:r.sides, confirmed };
        } else this.pending = null;
    }
}
module.exports = { states, assist, longitudinal, relativeSpeed, Axis };
