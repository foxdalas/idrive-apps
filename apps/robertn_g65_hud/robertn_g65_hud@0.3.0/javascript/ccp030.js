// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's CCP arrow (current car position) under the lane row. It
// starts under the car's own lane and moves over MOVE_MS to the lane the
// navigation wants: its target lane, else the first BEST lane, else the
// POSSIBLE lane nearest to the car's. On 030 the target is
// recommendedCarPositionLaneIndex, a BEST lane is a highlighted one and a
// POSSIBLE lane is one that is not highlighted, has a direction of its own
// and is neither blocked nor an ellipsis.
//
// Our reading of the timing: the arrow appears at 0.75 opacity under the
// car's lane, is fully opaque by 15 % of the time, travels between 15 and
// 85 % with an ease in and out, and then rests under the target. It moves
// once for each new pair of car lane and target. The motion setting off,
// or no target, shows it at its final place at once.
const { laneWindow } = require('./hud_nav');
const MOVE_MS = 2500;
const HOLD = .15, ARRIVE = .85, DIM = .75;

function usable(lane) {
    return !!lane && lane.info !== 'BLOCKED' && lane.info !== 'ELLIPSIS';
}

// The lanes drawn: [from, to) of the full row (seven at most).
function shown(lanes) {
    const w = laneWindow(lanes), from = w.from || 0;
    return { from, to: from + w.lanes.length };
}

// The lane the arrow goes to, as a full-row index, or null. Only a lane
// the strip draws counts: the arrow never leaves the row.
function target(lanes) {
    if (!lanes || !Array.isArray(lanes.lanes)) return null;
    const list = lanes.lanes, { from, to } = shown(lanes);
    const ok = (i) => i >= from && i < to && usable(list[i]);
    if (Number.isInteger(lanes.rec) && ok(lanes.rec)) return lanes.rec;
    for (let i = from; i < to; ++i) if (list[i].hi && ok(i)) return i;
    const own = lanes.ccp;
    if (!Number.isInteger(own)) return null;
    let best = null;
    for (let i = from; i < to; ++i) {
        const lane = list[i];
        if (lane.hi || !ok(i) || !(lane.follows && lane.follows.length)) continue;
        if (best === null || Math.abs(i - own) < Math.abs(best - own)) best = i;
    }
    return best;
}

const ease = (t) => t * t * (3 - 2 * t);
const clamp = (v) => Math.max(0, Math.min(1, v));

class CcpMotion {
    constructor() { this.reset(); }
    reset() {
        this.pair = null;
        this.from = this.to = null;
        this.at = null;
        return null;
    }
    // The arrow's frame for this row now: { pos, alpha, moving, key }, or
    // null when the car's lane is unknown. pos is a full-row lane index,
    // quantised with alpha so a frame only redraws when it looks different.
    frame(lanes, now, animate) {
        const own = lanes && lanes.ccp;
        if (!Number.isInteger(own)) return this.reset();
        // The car's lane outside the drawn window: no arrow at all.
        const { from, to: end } = shown(lanes);
        if (own < from || own >= end) return this.reset();
        const aim = target(lanes);
        const to = aim === null ? own : aim;
        const pair = own + '>' + to;
        if (pair !== this.pair) {
            this.pair = pair;
            this.to = to;
            this.from = animate && to !== own ? own : to;
            this.at = now;
        } else if (!animate) this.from = this.to;
        const t = this.from === this.to ? 1 : clamp((now - this.at) / MOVE_MS);
        const pos = this.from + (this.to - this.from) * ease(clamp((t - HOLD) / (ARRIVE - HOLD)));
        const alpha = DIM + (1 - DIM) * clamp(t / HOLD);
        const q = { pos: Math.round(pos * 25) / 25, alpha: Math.round(alpha * 16) / 16, moving: t < 1 };
        q.key = q.pos + ',' + q.alpha;
        return q;
    }
}
module.exports = { CcpMotion, target, MOVE_MS };
