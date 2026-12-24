// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The DYNAMIC road from SichtAbsicht (030 sid 64265), through the app's
// validated playout buffer (traffic030.js view(false)).
//
// SichtAbsicht gives lanes as (centerY, width) in metres beside the ego
// lane, with no curvature, length, boundary type or path, so the road is
// straight, lane-relative, built in the ego lane's frame, and moved
// sideways by the ego's offset from the lane centre. The road geometry
// (uniform rows) changes only when the lane set or a width changes by
// 5 cm; the offset is streamed as the road pose value, interpolated
// between samples as the G65 LOW source is (egopose.js), and skipped
// when it moved by less than 5 mm.
const spline = require('./spline');
const { EgoPose } = require('./egopose');
const { LENGTH } = require('./scenetype');

const BEHIND = 200, WIDTH_STEP = 0.05, OFFSET_STEP = 0.005;
const q = (v) => Math.round(v / WIDTH_STEP) * WIDTH_STEP;

// Lanes (left to right) in the ego lane frame: [{ centre, width }].
function lanesOf(r) {
    const sign = r.sign || 0;
    const list = [{ centre: 0, width: q(r.width), ego: true }];
    if (sign) for (const s of r.sides || []) list.push({ centre: q(sign * s.center), width: q(s.width) });
    return list.sort((a, b) => b.centre - a.centre);
}
// A straight road model (road.js) for those lanes.
function model(lanes, length) {
    const along = (y) => [spline.straight([-BEHIND, y], [0, y]), spline.straight([0, y], [length, y])];
    const out = { lanes: [], boundaries: [], highlight: [], fading: 'dynamic' };
    lanes.forEach((l, i) => {
        const left = along(l.centre + l.width / 2), right = along(l.centre - l.width / 2);
        out.lanes.push({ left, right });
        // Shared edges once: each lane's right edge, plus the leftmost left.
        if (i === 0) out.boundaries.push({ pieces: left, type: 'UNKNOWN', outer: true });
        out.boundaries.push({ pieces: right, type: 'UNKNOWN', outer: i === lanes.length - 1 });
    });
    return out;
}
class DynamicRoad {
    constructor(gaps) {
        this.gaps = gaps;
        this.pose = new EgoPose();
        this.key = null;
        this.offset = null;
    }
    reset() { this.key = null; this.offset = null; this.pose.reset(); }
    // r: Traffic030 view, or null. Returns what changed:
    // { model?: road model, pose?: { pose: [Px, Pz, θ], keys } }.
    update(r) {
        if (!r) { this.reset(); return {}; }
        for (const g of ['pad.absent', 'road.curvature', 'road.boundaryType', 'road.length', 'road.mpp', 'road.ramps', 'pose.odometry']) this.gaps.hit(g);
        if (!r.sign) this.gaps.hit('road.sign');
        const out = {};
        const lanes = lanesOf(r), key = JSON.stringify(lanes);
        if (key !== this.key) {
            this.key = key;
            out.model = model(lanes, LENGTH.DYNAMIC);
        }
        // Ego lateral position in the lane frame (left positive): −offset.
        const y = -(r.offset || 0);
        if (this.offset === null || Math.abs(y - this.offset) >= OFFSET_STEP) {
            this.offset = y;
            const f = this.pose.update({ x: 0, y, heading: 0, source: 'LOW', path: null });
            // Scene pose of the road: (ego x, −ego y, −heading).
            out.pose = { pose: [f.pose[0], -f.pose[1], -f.pose[2]],
                keys: f.keys && f.keys.map((k) => [k[0], k[1], -k[2], -k[3]]) };
        }
        return out;
    }
}
module.exports = { DynamicRoad, lanesOf, model };
