// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 assistance states (SAND DriverAssistanceLongitudinal/Lateral) from
// the SichtAbsicht codes the app already validates (assistance030.states:
// acc, follow, left, right, change). Our mapping, by meaning (data-map
// §4.1, §4.2); 030 has no HOO, CP60, BRAKE_ONLY or GO_REQUEST distinct
// from REQUEST_START_DRIVING, and no next-left/right lane states.
const KEEP_DISTANCE = ['UNKNOWN', 'OFF', 'ACTIVE', 'TAKE_OVER_REQUEST', 'OVERRIDE', 'BRAKE_ONLY', 'HOO', 'CP60',
    'CP60_TAKE_OVER_REQUEST', 'CP60_TRACK_END', 'GO_REQUEST', 'STANDBY'];
const KEEP_LANE = ['ACTIVE', 'STANDBY', 'LANE_CHANGE_ACTIVE', 'WARNING', 'MISUSE', 'INACTIVE'];

// SichtAbsicht accState OFF 0, ACTIVE 1, OVERRULED 2, TAKE_OVER_REQUEST 3,
// STANDBY 4; followingState REQUEST_START_DRIVING 2 → GO_REQUEST,
// TAKE_OVER_REQUEST 4 → TAKE_OVER_REQUEST.
function keepDistance(s) {
    if (!s) return 'UNKNOWN';
    if (s.acc === 3 || s.follow === 4) return 'TAKE_OVER_REQUEST';
    switch (s.acc) {
    case 0: return 'OFF';
    case 1: return s.follow === 2 ? 'GO_REQUEST' : s.follow === 3 ? 'OVERRIDE' : 'ACTIVE';
    case 2: return 'OVERRIDE';
    case 4: return 'STANDBY';
    default: return 'UNKNOWN';
    }
}
// LsaLaneMarkingDisplay NOT_VISIBLE 0, VISIBLE 1, VISIBLE_REDUCED 2,
// WARNING_LANE_CHANGE 3, WARNING_LANE_DEPARTURE 4; a running lane change
// (lsaManeuver LANE_CHANGE_LEFT 1 / RIGHT 2) makes that side
// LANE_CHANGE_ACTIVE.
function keepLane(display, side, change) {
    if ((side === 'left' && change === 1) || (side === 'right' && change === 2)) return 'LANE_CHANGE_ACTIVE';
    switch (display) {
    case 1: return 'ACTIVE';
    case 2: return 'STANDBY';
    case 3: case 4: return 'WARNING';
    default: return 'INACTIVE';
    }
}
function lateral(s) {
    if (!s) return { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    const left = keepLane(s.left, 'left', s.change), right = keepLane(s.right, 'right', s.change);
    return { left, right, nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
}
const lsaActive = (l) => ['ACTIVE', 'LANE_CHANGE_ACTIVE', 'WARNING'].indexOf(l.left) >= 0 ||
    ['ACTIVE', 'LANE_CHANGE_ACTIVE', 'WARNING'].indexOf(l.right) >= 0;
module.exports = { KEEP_DISTANCE, KEEP_LANE, keepDistance, keepLane, lateral, lsaActive };
