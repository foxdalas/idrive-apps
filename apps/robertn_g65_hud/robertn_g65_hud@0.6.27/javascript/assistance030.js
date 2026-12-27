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
// The car asks the driver to take over, in either field.
const takeover = (s) => s.acc === 3 || s.follow === 4;
// The G65's ACC states, from two consecutive frames; a takeover request
// counts from its first one.
// Only consistent pairs count. Following states need an engaged ACC
// (ACTIVE or OVERRULED); STANDBY never follows; OFF shows nothing.
// REQUEST_START_DRIVING is the car's prompt to the driver: nothing here
// can tell that driving off is clear, so it draws nothing.
function assist(state, previous) {
    if (takeover(state)) return 'takeover';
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
module.exports = { states, assist, takeover, longitudinal, relativeSpeed };
