// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 ego-pose filter, our own code from the behaviour described in
// the donor notes (algo/algorithms.md "Ego pose", "Between samples") and
// AppSettingsModel.roadPositionConfig:
//
//  1. Stage A along the most probable path: predict d0 = speed / 12.5
//     (one 80 ms input), blend with the measured travel d as
//     0.8 d0 + 0.2 d, take d itself when the two differ by more than 50.
//  2. Look ahead 3 + 0.7 speed metres along the path (staticOffset/100 +
//     max(timeOffset, 0) speed / 1000); heading from the chord between
//     the points clamp(speed, 10, 30) metres behind and ahead of it.
//  3. LOW source only: interpolate from the previous pose with residual
//     weights 1, .67, .34, .01, 0 at 33 ms steps over 100 ms. Not across
//     a nonempty → empty path, not when a component jumps by more than
//     100 m / 200°, nor when none moved by 0.1. HIGH sets the pose.
//
// The interpolation is handed to the renderer as value keys, so the
// head unit does one step per input and none per frame.
const CFG = { staticOffset: 300, timeOffset: 700, headingMul: 1, headingMin: 10, headingMax: 30,
    interpolation: true, minPos: 0.1, maxPos: 100, minHeading: 0.1, maxHeading: 200,
    influence: 0.2, divergence: 50, inputMs: 80 };
const WEIGHTS = [[0, 1], [33, 0.67], [66, 0.34], [99, 0.01], [100, 0]];

const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// A polyline path [[x, y], …] with cumulative lengths.
function path(points) {
    const s = [0];
    for (let i = 1; i < points.length; ++i) s.push(s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    return { points, s, length: s[s.length - 1] };
}
// Nearest point of the path: arc length.
function project(p, q) {
    let best = Infinity, at = 0;
    for (let i = 1; i < p.points.length; ++i) {
        const a = p.points[i - 1], b = p.points[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? clamp(((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2, 0, 1) : 0;
        const x = a[0] + dx * t, y = a[1] + dy * t, d = (x - q[0]) ** 2 + (y - q[1]) ** 2;
        if (d < best) { best = d; at = p.s[i - 1] + t * Math.sqrt(l2); }
    }
    return at;
}
// The point at arc length s (extended straight past the ends).
function pointAt(p, s) {
    const n = p.points.length;
    let i = 1;
    while (i < n - 1 && p.s[i] < s) ++i;
    const a = p.points[i - 1], b = p.points[i], l = p.s[i] - p.s[i - 1] || 1, t = (s - p.s[i - 1]) / l;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

class EgoPose {
    constructor(cfg) {
        this.cfg = Object.assign({}, CFG, cfg);
        this.reset();
    }
    reset() { this.prev = null; this.filtered = null; }
    // The road's frame moved sideways by y metres: the next pose starts from
    // the same place on the road.
    shift(y) { if (this.prev) this.prev = [this.prev[0], this.prev[1] - y, this.prev[2]]; }
    // fix: { x, y, heading (deg), speed (m/s), source: 'LOW'|'HIGH',
    // path: [[x, y], …] most probable path or null, pathId }.
    // Returns { pose: [x, y, heading], keys: [[ms, x, y, heading], …] | null }.
    update(fix) {
        const c = this.cfg, v = Math.max(0, fix.speed || 0);
        let pose = [fix.x, fix.y, fix.heading];
        const mpp = fix.path && fix.path.length > 1 ? path(fix.path) : null;
        if (mpp) {
            const s = project(mpp, [fix.x, fix.y]);
            let sf = s;
            const f = this.filtered;
            if (f && f.pathId === fix.pathId) {
                const s0 = project(mpp, f.point);
                const d = s - s0, d0 = v * c.inputMs / 1000;
                const blended = (1 - c.influence) * d0 + c.influence * d;
                sf = Math.abs(blended - d) > c.divergence ? s : s0 + blended;
            }
            const point = pointAt(mpp, sf);
            this.filtered = { pathId: fix.pathId, point };
            const ahead = sf + c.staticOffset / 100 + Math.max(c.timeOffset, 0) * v / 1000;
            const h = clamp(v * c.headingMul, c.headingMin, c.headingMax);
            const a = pointAt(mpp, ahead - h), b = pointAt(mpp, ahead + h);
            const p = pointAt(mpp, ahead);
            pose = [p[0], p[1], Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI];
        } else this.filtered = null;
        const prev = this.prev, hadPath = this.hadPath;
        this.prev = pose;
        this.hadPath = !!mpp;
        if (fix.source !== 'LOW' || !c.interpolation || !prev || (hadPath && !mpp)) return { pose, keys: null };
        const dx = prev[0] - pose[0], dy = prev[1] - pose[1], dh = -wrap(pose[2] - prev[2]);
        if (Math.abs(dx) > c.maxPos || Math.abs(dy) > c.maxPos || Math.abs(dh) > c.maxHeading) return { pose, keys: null };
        if (Math.abs(dx) < c.minPos && Math.abs(dy) < c.minPos && Math.abs(dh) < c.minHeading) return { pose, keys: null };
        return { pose, keys: WEIGHTS.map(([ms, w]) => [ms, pose[0] + w * dx, pose[1] + w * dy, pose[2] + w * dh]) };
    }
}
module.exports = { EgoPose, CFG, WEIGHTS, path, project, pointAt, wrap };
