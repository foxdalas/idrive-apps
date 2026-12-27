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
// sideways by the ego's offset from the lane centre. A lane that comes or
// goes sweeps in or out from ahead (lanesweep.js). The type of the ego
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
const { LaneSweep, LANE } = require('./lanesweep');

const BEHIND = 200, OFFSET_STEP = 0.005, REAR = 48;

// The lanes beside the ego lane, by their side: { left, right }, IDs or null.
function sidesOf(r) {
    const sign = r.sign || 0, out = { left: null, right: null };
    if (sign) for (const s of r.sides || []) out[sign * s.center > 0 ? 'left' : 'right'] = s.id === undefined ? -1 : s.id;
    return out;
}
// Lanes (left to right) in the ego lane frame: [{ centre, width }].
function lanesFor(left, right) {
    const list = [];
    for (let i = left; i >= -right; --i) list.push(Object.assign({ centre: LANE * i, width: LANE }, i ? {} : { ego: true }));
    return list;
}
function lanesOf(r) {
    const s = sidesOf(r);
    return lanesFor(s.left === null ? 0 : 1, s.right === null ? 0 : 1);
}
// A straight road model (road.js) for those lanes; split: ahead of the
// ego in PIECES pieces, for the shaders to bend. lines: the types of the
// ego lane's two lines and of the next one on each side. swept: the stretch
// just behind the ego is a piece of its own, for a sweep to pass over.
const NO_LINES = { left: 'UNKNOWN', right: 'UNKNOWN', nextLeft: 'UNKNOWN', nextRight: 'UNKNOWN' };
function model(lanes, length, split, lines, swept) {
    const along = (y) => {
        const out = swept ? [spline.straight([-BEHIND, y], [-REAR, y]), spline.straight([-REAR, y], [0, y])] :
            [spline.straight([-BEHIND, y], [0, y])];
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
        this.sweep = new LaneSweep();
        this.sides = { left: null, right: null };
        this.shown = null;
        this.swept = false;
    }
    reset() {
        this.key = null;
        this.offset = null;
        this.lane = null;
        this.heading = 0;
        this.split = this.swept = false;
        this.shown = null;
        this.sweep.reset();
        this.pose.reset();
    }
    // r: Traffic030 view, or null. Returns what changed:
    // { model?: road model, sweep?: { edges, keys } (lanesweep.js), pose?: { pose: [Px, Pz, θ], keys } }.
    // bend: the road's bend (bend.js RoadBend: split, heading), or none.
    // lines: the lines' types (lines.js), or none. now: ms; without it
    // lanes come and go at once.
    update(r, bend, lines, now) {
        if (!r) { this.reset(); return {}; }
        const split = !!(bend && bend.split), heading = bend && bend.heading || 0;
        if (!split) this.gaps.hit('road.curvature');
        const seen = lines || NO_LINES;
        if (seen.left === 'UNKNOWN' && seen.right === 'UNKNOWN') this.gaps.hit('road.boundaryType');
        for (const g of ['pad.absent', 'road.length', 'road.mpp', 'road.ramps', 'pose.odometry']) this.gaps.hit(g);
        const out = {};
        const sides = sidesOf(r), before = this.sides;
        // Gone over to the lane beside, the road stays where it is.
        const step = this.lane === null || r.lane === this.lane ? 0 : r.lane === before.left || sides.right === this.lane ? 1 :
            r.lane === before.right || sides.left === this.lane ? -1 : 0;
        this.sides = sides;
        const sweep = this.sweep.update(sides.left === null ? 0 : 1, sides.right === null ? 0 : 1, step, now);
        if (sweep) {
            this.shown = sweep;
            this.swept = this.swept || sweep.moving;
            out.sweep = { edges: sweep.edges, keys: sweep.keys };
        }
        const lanes = lanesFor(this.shown.left, this.shown.right), cut = split || this.swept;
        const key = JSON.stringify(lanes) + (split ? '+' : '') + (this.swept ? '~' : '') +
            [seen.left, seen.right, seen.nextLeft, seen.nextRight].join();
        if (key !== this.key) {
            this.key = key;
            this.split = split;
            out.model = model(lanes, LENGTH.DYNAMIC, cut, seen, this.swept);
        }
        // Ego lateral position in the lane frame (left positive): −offset.
        const y = -(r.offset || 0) * LANE / r.width || 0;
        // Another lane is another frame: the pose goes on from where the car
        // is on the road, or is there at once if nobody knows.
        if (r.lane !== this.lane) {
            this.lane = r.lane;
            if (step) this.pose.shift(step * LANE);
            else this.pose.reset();
        }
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
