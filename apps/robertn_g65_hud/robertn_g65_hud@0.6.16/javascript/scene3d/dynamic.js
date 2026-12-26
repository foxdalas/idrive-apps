// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The DYNAMIC road from SichtAbsicht (030 sid 64265), through the app's
// validated playout buffer (traffic030.js view(false)).
//
// SichtAbsicht gives the lanes from left to right (traffic030.js) and the
// car's place as a share of its lane. Every lane is drawn LANE metres wide,
// as the G65's generated ones are and as all else in the scene (cars beside,
// lane-keeping lines, arrow) takes them to be: the measured width swings by
// centimetres from one sample to the next. There is no curvature, length, boundary type or path, so the road is
// straight, lane-relative, built in the ego lane's frame, and moved
// sideways by the ego's offset from the lane centre. The type of the ego
// lane's lines is the camera's (lines.js); one it does not know is the
// G65's UNKNOWN, which paints nothing. The road geometry (uniform rows)
// changes only when the lane set or a line's type
// changes; the offset is streamed as the road pose value, interpolated
// between samples as the G65 LOW source is (egopose.js), and skipped
// when it moved by less than 5 mm.
//
// With a valid lane clothoid from the car (bend.js) the road bends: the
// vertex shaders do it (glsl.js roadToScene), so the rows stay those of
// the straight road, only cut into PIECES pieces ahead of the ego
// once (the road meshes have four segments a piece), and the pose takes
// the lane's heading.
const spline = require('./spline');
const { EgoPose } = require('./egopose');
const { LENGTH } = require('./scenetype');
const { PIECES } = require('./bend');

const BEHIND = 200, OFFSET_STEP = 0.005, LANE = 3.5;

// Lanes (left to right) in the ego lane frame: [{ centre, width }].
function lanesOf(r) {
    const sign = r.sign || 0;
    const list = [{ centre: 0, width: LANE, ego: true }];
    if (sign) for (const s of r.sides || []) list.push({ centre: sign * s.center > 0 ? LANE : -LANE, width: LANE });
    return list.sort((a, b) => b.centre - a.centre);
}
// A straight road model (road.js) for those lanes; split: ahead of the
// ego in PIECES pieces, for the shaders to bend. lines: the types of the
// ego lane's two lines and of the next one on each side.
const NO_LINES = { left: 'UNKNOWN', right: 'UNKNOWN', nextLeft: 'UNKNOWN', nextRight: 'UNKNOWN' };
function model(lanes, length, split, lines) {
    const along = (y) => {
        const out = [spline.straight([-BEHIND, y], [0, y])];
        const n = split ? PIECES : 1;
        for (let i = 0; i < n; ++i) out.push(spline.straight([length * i / n, y], [length * (i + 1) / n, y]));
        return out;
    };
    const out = { lanes: [], boundaries: [], highlight: [], fading: 'dynamic' };
    // Boundary i is the left edge of lane i.
    const ego = lanes.findIndex((l) => l.ego), at = lines || NO_LINES;
    const type = (i) => i === ego ? at.left : i === ego + 1 ? at.right : i === ego - 1 ? at.nextLeft : i === ego + 2 ? at.nextRight : 'UNKNOWN';
    lanes.forEach((l, i) => {
        const left = along(l.centre + l.width / 2), right = along(l.centre - l.width / 2);
        out.lanes.push({ left, right });
        // Shared edges once: each lane's right edge, plus the leftmost left.
        if (i === 0) out.boundaries.push({ pieces: left, type: type(0), outer: true });
        out.boundaries.push({ pieces: right, type: type(i + 1), outer: i === lanes.length - 1 });
    });
    return out;
}
class DynamicRoad {
    constructor(gaps) {
        this.gaps = gaps;
        this.pose = new EgoPose();
        this.key = null;
        this.offset = null;
        this.lane = null;
        this.heading = 0;
        this.split = false;
    }
    reset() { this.key = null; this.offset = null; this.heading = 0; this.split = false; this.pose.reset(); }
    // r: Traffic030 view, or null. Returns what changed:
    // { model?: road model, pose?: { pose: [Px, Pz, θ], keys } }.
    // bend: the road's bend (bend.js RoadBend: split, heading), or none.
    // lines: the lines' types (lines.js), or none.
    update(r, bend, lines) {
        if (!r) { this.reset(); return {}; }
        const split = !!(bend && bend.split), heading = bend && bend.heading || 0;
        if (!split) this.gaps.hit('road.curvature');
        const seen = lines || NO_LINES;
        if (seen.left === 'UNKNOWN' && seen.right === 'UNKNOWN') this.gaps.hit('road.boundaryType');
        for (const g of ['pad.absent', 'road.length', 'road.mpp', 'road.ramps', 'pose.odometry']) this.gaps.hit(g);
        const out = {};
        const lanes = lanesOf(r), key = JSON.stringify(lanes) + (split ? '+' : '') +
            [seen.left, seen.right, seen.nextLeft, seen.nextRight].join();
        if (key !== this.key) {
            this.key = key;
            this.split = split;
            out.model = model(lanes, LENGTH.DYNAMIC, split, seen);
        }
        // Ego lateral position in the lane frame (left positive): −offset.
        const y = -(r.offset || 0) * LANE / r.width || 0;
        // Another lane is another frame: the pose is there at once, not led
        // over from where it was in the old one.
        if (r.lane !== this.lane) { this.lane = r.lane; this.pose.reset(); }
        // The ego's heading in the lane frame is the lane's from the ego, reversed.
        if (this.offset === null || Math.abs(y - this.offset) >= OFFSET_STEP || heading !== this.heading) {
            this.offset = y;
            this.heading = heading;
            const f = this.pose.update({ x: 0, y, heading: -heading || 0, source: 'LOW', path: null });
            // Scene pose of the road: (ego x, −ego y, −heading).
            out.pose = { pose: [f.pose[0], -f.pose[1], -f.pose[2]],
                keys: f.keys && f.keys.map((k) => [k[0], k[1], -k[2], -k[3]]) };
        }
        return out;
    }
}
module.exports = { DynamicRoad, lanesOf, model };
