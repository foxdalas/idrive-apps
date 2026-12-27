// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// RoadOutputAssistedDrivingView (030 sid 12718): the lane-level road the
// G65's RoadGeometryHigh comes closest to.
//
// Calibration (three recorded drives on 0.2.3–0.2.6 and test/playout030.log):
//  - roadSegmentUpdate was never delivered (our geometry trace read -5,
//    "no event", in every one of ~10,000 polls), so the UInt16
//    Coordinate fields (boundaryGeometry x/y, egoVehiclePositionUpdate
//    posX/posY) could not be fitted against anything. The 030 metadata
//    gives them no unit, origin, bias or invalid pattern either.
//    → COORD below stays null and those fields are logged raw (once per
//    run, a few samples) so a drive with the event can fit them.
//  - centerline x, y, heading and curvature are Float (mean, std_dev):
//    taken as metres and radians like the G65 SAND geometry (medium
//    confidence: the type says Float, the unit is the G65's).
//  - segmentLength and existenceProbability are Double; not needed.
// If a drive shows the event, fit COORD = { scale, offsetX, offsetY }
// from boundary points against the Float centre lines (half a lane each
// side) and set it here; everything else follows.
const COORD = null;
const spline = require('./spline');

const QUAL_OK = (q) => q === 0 || q === 'EVENT_DATA_AVAILABLE' || q === 1 || q === 'EVENT_DATA_AVAILABLE_REDUCED';
const BOUNDARY = ['UNKNOWN', 'DASHED', 'SOLID', 'DOTTED', 'DOUBLE_LINE_UNKNOWN', 'DOUBLE_LINE_SOLID_DASHED',
    'DOUBLE_LINE_DASHED_SOLID', 'DOUBLE_LINE_SOLID_SOLID', 'DOUBLE_LINE_DASHED_DASHED', 'FISHBONE_DASHED',
    'FISHBONE_SOLID', 'ROAD_EDGE', 'ROAD_EDGE', 'SNOW_EDGE', 'CURB', 'STRUCTURED', 'CONES', 'PARKING_CARS'];
const enumName = (v, list) => typeof v === 'string' ? v : list[v] || 'UNKNOWN';
const coord = (u, axis) => COORD ? (u - (axis ? COORD.offsetY : COORD.offsetX)) * COORD.scale : null;

class Pad030 {
    constructor(gaps, log) {
        this.gaps = gaps;
        this.log = log;
        this.rawLeft = 3;
        this.road = null;
        this.ego = null;
    }
    _raw(kind, v) {
        if (this.rawLeft <= 0 || !this.log) return;
        this.rawLeft--;
        this.log.info('3D scene pad030 raw ' + kind + ' ' + JSON.stringify(v).slice(0, 600));
    }
    // egoVehiclePositionUpdate: posX/posY raw until COORD is known.
    position(v) {
        if (!v || !QUAL_OK(v.eventDataQualifier) || !v.newPosition) return null;
        const p = v.newPosition;
        this._raw('ego', { posX: p.posX, posY: p.posY, heading: p.heading, lane: p.egoLaneId });
        if (!COORD) { this.gaps.hit('pad.coordinate'); return null; }
        this.ego = { x: coord(p.posX, 0), y: coord(p.posY, 1), heading: p.heading, lane: p.egoLaneId };
        return this.ego;
    }
    // roadSegmentUpdate → { paths: ego and MPP centre lines in metres,
    // model: road.js lanes and boundaries (only with COORD) }.
    segments(v) {
        if (!v || !QUAL_OK(v.eventDataQualifier) || !v.data || !Array.isArray(v.data.laneSegments)) return null;
        const d = v.data, segs = d.laneSegments, ego = segs[d.egoVehicleLaneSegmentIndex];
        if (!ego) return null;
        const line = (s) => (s.centerline || []).filter((p) => p && p.x && p.y && Number.isFinite(p.x.mean) &&
            Number.isFinite(p.y.mean)).map((p) => [p.x.mean, p.y.mean]);
        const bnd = (d.laneBoundaries || [])[ego.leftLaneBoundaryIndex];
        this._raw('road', { ego: line(ego).slice(0, 4), boundary: bnd && (bnd.boundaryGeometry || []).slice(0, 4) });
        const mpp = segs.filter((s) => s.isPartOfMpp).map(line).reduce((a, b) => a.concat(b), []);
        const out = { egoPath: line(ego), mpp: mpp.length > 1 ? mpp : null, model: null };
        if (!COORD) { this.gaps.hit('pad.coordinate'); return out; }
        const lanes = [], boundaries = [];
        const pieces = (b) => spline.chain((b.boundaryGeometry || []).map((p) => [coord(p.x, 0), coord(p.y, 1)]));
        for (const s of segs) {
            if (s.laneType === 5 || s.laneType === 'ONCOMING') continue;
            const L = d.laneBoundaries[s.leftLaneBoundaryIndex], R = d.laneBoundaries[s.rightLaneBoundaryIndex];
            if (!L || !R) continue;
            const left = pieces(L), right = pieces(R);
            lanes.push({ left, right, mpp: !!s.isPartOfMpp });
            for (const [b, p, outer] of [[L, left, s.leftLaneSegmentIndex === 65535], [R, right, s.rightLaneSegmentIndex === 65535]]) {
                boundaries.push({ pieces: p, type: enumName(b.boundaryProperty && b.boundaryProperty.type && b.boundaryProperty.type.value, BOUNDARY), outer });
            }
        }
        out.model = { lanes, boundaries, highlight: [], fading: 'dynamic' };
        return out;
    }
}
module.exports = { Pad030, COORD };
