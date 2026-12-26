// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The lane the G65's own-lane arrow points out (LaneGuidingViewModel): its
// target lane, else the first BEST lane, else the POSSIBLE lane nearest to
// the car's. On 030 the target is recommendedCarPositionLaneIndex, a BEST
// lane is a highlighted one and a POSSIBLE lane is one that is not
// highlighted, has a direction of its own and is neither blocked nor an
// ellipsis. The arrow itself moves in overlay030.js.
const { laneWindow } = require('./hud_nav');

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

module.exports = { target };
