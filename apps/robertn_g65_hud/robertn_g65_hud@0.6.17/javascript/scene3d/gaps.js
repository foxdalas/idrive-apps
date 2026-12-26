// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the 030 feed lacks for a G65 scene element (g65scene/data-map.md),
// logged once per run when the element first meets it. Nothing invented
// is drawn in its place: the element shows what the data supports, or
// nothing. What 030 does carry (drivingview030.js) is no gap: its source
// logs its own raw values, and its silence, instead.
const GAPS = {
    'pad.coordinate': 'road: RoadOutputAssistedDrivingView Coordinate (UInt16) has no known scale or origin; its boundary geometry and ego position are logged raw and not drawn',
    'pad.absent': 'road: RoadOutputAssistedDrivingView sends no road; lanes come from SichtAbsicht (straight, lane-relative)',
    'road.curvature': 'road: no valid lane clothoid from 030 yet; lanes are straight until one arrives',
    'road.boundaryType': 'road: the camera has named no line of the ego lane yet; such boundaries take the G65 UNKNOWN type, which paints no marking (lane surfaces and edge bands only)',
    'road.length': 'road: SichtAbsicht gives no lane length; lanes reach the G65 dynamic length (150 m)',
    'road.mpp': 'road: no most probable path in 030 lanes; the MPP highlight is not drawn',
    'road.ramps': 'road: SichtAbsicht has no lane types; ramps are not drawn',
    'pose.odometry': 'pose: no odometry or previous-geometry transform in 030; lateral moves are interpolated (LOW) between samples',
    'icon.warning': 'icon: no CurveAhead warning level in 030; derived from the bend speed profile (our formula)',
    'icon.yaw': 'icon: no yaw rate or steering angle this drive has proven yet (turning030.js); the icon stays level until one is',
    'acc.distanceBars': 'acc: no bars-triggered flag in 030',
    'acc.hoo': 'acc: hands-off (HOO/CP60) state only approximate from SichtAbsicht',
    'rabbit.heading': 'rabbits: SichtAbsicht gives no object heading (ObjectListSuAAR may: only recorded); rabbits face along the lane',
    'rabbit.class': 'rabbits: SichtAbsicht has no pedestrian, animal, K-car, tuk-tuk or SUV class (ObjectListSuAAR has pedestrians: only recorded)',
    'rabbit.roles': 'rabbits: 030 names no ACC auxiliary target; that role stays empty',
    'rabbit.ids': 'rabbits: 030 does not say that the lane-guiding and lane change warning object IDs are SichtAbsicht\'s; each rabbit shows only while its ID is proven on the drive, logged as "3D scene ids"',
    'rabbit.target': 'rabbits: 030 has no ACC main-target id; the main target is the object SichtAbsicht marks FOLLOWING',
    'rabbit.height': 'rabbits: object position has no height; rabbits stand on the road',
    'ribbon.trajectory': 'ribbon: no ManeuverDescription trajectory in 030; the lane-change ribbon follows lane centres',
    'ribbon.spline': 'ribbon: navigation gives no spline points; the ribbon follows the road model centre line',
    'camera.highway': 'camera: no HIGHWAY_CAM request in 030 guidance',
    'lsa.nextLanes': 'lsa: no next-left/right lane states in 030',
    'lsa.cp60': 'lsa: no CP60 lane-keeping style in 030 (displayHooSymbol gives HOO and HOO_AVAILABLE only)',
    'alc.target': 'alc: no lane-change target object or progression in 030; the big arrow stays on the next lane centre 20 m ahead',
    'street.distance': 'road: the ego position in its lane segment is unknown (Coordinate has no scale), so the distance to the next street type counts from the ego segment start',
    'lcw.nonAcute': 'lcw: the non-acute lane change warning has no G65 counterpart; not drawn',
    'stopline': 'stop line: 030 has none; its place is worked out from the red light the camera sees (lights030.js), a yellow light and signs show none'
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
