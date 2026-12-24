// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the 030 feed lacks for a G65 scene element (g65scene/data-map.md),
// logged once per run when the element first meets it. Nothing invented
// is drawn in its place: the element shows what the data supports, or
// nothing.
const GAPS = {
    'pad.coordinate': 'road: RoadOutputAssistedDrivingView Coordinate (UInt16) has no known scale or origin; its boundary geometry and ego position are logged raw and not drawn',
    'pad.absent': 'road: RoadOutputAssistedDrivingView sends no road; lanes come from SichtAbsicht (straight, lane-relative)',
    'road.curvature': 'road: 030 gives no usable curvature (RoadModel and LaneBoundaries arrive flagged invalid); lanes are straight',
    'road.boundaryType': 'road: SichtAbsicht has no boundary type or colour; boundaries take the G65 UNKNOWN type, which paints no marking (lane surfaces and edge bands only)',
    'road.length': 'road: SichtAbsicht gives no lane length; lanes reach the G65 dynamic length (150 m)',
    'road.mpp': 'road: no most probable path in 030 lanes; the MPP highlight is not drawn',
    'road.ramps': 'road: SichtAbsicht has no lane types; ramps are not drawn',
    'road.sign': 'road: the SichtAbsicht lateral sign is learnt from lane changes; neighbour lanes wait for it',
    'pose.odometry': 'pose: no odometry or previous-geometry transform in 030; lateral moves are interpolated (LOW) between samples',
    'icon.warning': 'icon: no CurveAhead warning level in 030; derived from the bend speed profile (our formula)',
    'icon.yaw': 'icon: yaw rate and steering angle units and signs are unverified',
    'acc.distanceBars': 'acc: no bars-triggered flag in 030',
    'acc.hoo': 'acc: hands-off (HOO/CP60) state only approximate from SichtAbsicht',
    'rabbit.heading': 'rabbits: SichtAbsicht gives no object heading; rabbits face along the lane',
    'rabbit.class': 'rabbits: 030 has no pedestrian, animal, K-car, tuk-tuk or SUV class',
    'rabbit.roles': 'rabbits: 030 names no ACC auxiliary target or lane-guiding object ahead; those two roles stay empty',
    'rabbit.target': 'rabbits: 030 has no ACC main-target id; the main target is the object SichtAbsicht marks FOLLOWING',
    'rabbit.height': 'rabbits: object position has no height; rabbits stand on the road',
    'ribbon.trajectory': 'ribbon: no ManeuverDescription trajectory in 030; the lane-change ribbon follows lane centres',
    'ribbon.spline': 'ribbon: navigation gives no spline points; the ribbon follows the road model centre line',
    'camera.highway': 'camera: no HIGHWAY_CAM request in 030 guidance',
    'lsa.nextLanes': 'lsa: no next-left/right lane states in 030',
    'lcw.nonAcute': 'lcw: the non-acute lane change warning has no G65 counterpart; not drawn',
    'alc.state': 'alc: ALC states only approximate from SichtAbsicht lsaManeuver (no blocked state, no ALG state, no lane-change target or progression); the big arrow stays on the next lane centre 20 m ahead',
    'rga.state': 'rga: the emergency-corridor state (AssistedDrivingViewLateralFunctionInput lsaState 21/22) is not read; the RGA band and its offsets are not drawn',
    'lsa.style': 'lsa: no keepLaneStyle (HOO, CP60) source read; lines take the NORMAL style and no hands-off wall is drawn',
    'lcw.source': 'lcw: the lane change warning (AssistedDrivingViewLateralCollisionAvoidance) is not read; no LCW band is drawn',
    'stopline': 'stop line and UCC: no stop line or traffic-light phase in 030'
};
class Gaps {
    constructor(log) {
        this.log = log;
        this.seen = new Set();
    }
    hit(id) {
        if (this.seen.has(id)) return;
        if (!GAPS[id]) throw new Error('unknown 030 gap ' + id);
        this.seen.add(id);
        if (this.log) this.log.info('3D scene 030 gap: ' + GAPS[id]);
    }
}
module.exports = { Gaps, GAPS };
