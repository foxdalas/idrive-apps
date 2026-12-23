// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// SlopeHudDiApp, ManeuverPanelView and LaneGuidingView. The panel's
// top-left pivot is (17,15) relative to its padded 320 x 96 texture.
const ENTER = 500, LANES_IN = 1000;
// Full sHUD enters from (-21,-43). The 030 slot needs a shorter
// vertical travel to keep the first visible frame inside the grid.
const START = { x: -21, y: -10, scale: .75 };
const progress = (ms, duration) => Math.min(1, Math.max(0, ms / duration));
function pose(ms) {
    const t = progress(ms, ENTER);
    return { x: START.x - START.x * t, y: START.y - START.y * t,
        scale: START.scale + (1 - START.scale) * t, alpha: t };
}
// A replacement uses the same slot. Never carry the previous arrow
// forward while the new direction is already in force.
function tracks(replace) {
    if (replace) return [
        { property:'translate', keys:[[0,-12,-7,0],[100,-6,-4,0],[220,-2,-1,0],[340,-.5,-.25,0],[ENTER,0,0,0]] },
        { property:'scale', keys:[[0,.86,.86,1],[100,.928,.928,1],[220,.975,.975,1],[340,.995,.995,1],[ENTER,1,1,1]] }
    ];
    return [
        { property: 'translate', keys: [[0, START.x, START.y, 0], [ENTER, 0, 0, 0]] },
        { property: 'scale', keys: [[0, START.scale, START.scale, 1], [ENTER, 1, 1, 1]] }
    ];
}
function step(m) {
    // Relabelling a street or ticking down the range is not a new step.
    // ProjectedModesApp derives its visual key from ManeuverType.
    // Keep the 030 event ID separate for lane invalidation.
    if (m.projected) return ['projected', m.kind, m.dir, m.side].join('|');
    if (Number.isSafeInteger(m.uid) && m.uid > 0) return 'uid/' + m.uid;
    return [m.kind, m.dir, m.geom, m.exit, m.exitAngle, m.side, m.flag, m.stop].join('|');
}

// The renderer grants the turn only while opacity is positive. Begin
// below one 8-bit alpha level and keep the grant throughout the fade.
const MIN = 0.001;
function opacity(ms, duration) {
    return Math.max(MIN, Math.round(255 * progress(ms, duration)) / 255);
}
module.exports = { ENTER, LANES_IN, MIN, pose, tracks, step, opacity };
