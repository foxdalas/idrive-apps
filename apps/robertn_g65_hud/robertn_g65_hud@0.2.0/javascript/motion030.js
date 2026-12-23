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
// The 030 does not supply SlopeHud's phase. Use displayed ranges, with
// separate retreat thresholds to tolerate distance rounding at a boundary.
// A crossed threshold is never evidence that a junction has been passed.
const phases = ['PREANNOUNCEMENT', 'ANNOUNCEMENT', 'HIGH_GUIDING', 'HIGH_GUIDING_DETAIL'];
function phase(previous, m, distance) {
    if (!m || m.unreliable || m.kind === 'follow') return { name:'NONE', passed:false };
    const continuous = previous && !previous.unreliable && previous.routeEpoch === m.routeEpoch &&
        previous.src === m.src && previous.projected === m.projected;
    const same = continuous && step(previous) === step(m) && previous.uid === m.uid &&
        (m.uid || previous.road === m.road);
    // Retire the old cue only on promotion of its explicitly listed
    // successor. Never carry the old pixels across this transition.
    const passed = !!(continuous && previous.successor && !previous.successor.unreliable &&
        previous.uid > 0 && m.uid > previous.uid && m.uid === previous.successor.uid &&
        previous.successor.kind === m.kind && previous.successor.dir === m.dir);
    if (!Number.isFinite(distance) || distance < 0) return { name:'NONE', passed };
    const prior = same ? phases.indexOf(previous.phase) : -1;
    const rank = distance <= (prior >= 3 ? 100 : 80) ? 3 :
        distance <= (prior >= 2 ? 350 : 300) ? 2 :
        distance <= (prior >= 1 ? 3200 : 3000) ? 1 : 0;
    return { name:phases[rank], passed };
}

// CameraStateUseCase, SlopeHudDiApp 4.62.12. The 030 supplies rounded
// distance updates, not a continuous road position. Interpolate the view
// only, never the navigation distance or a detected object's position.
function camera(last, turn, passed, metres, now) {
    if (!turn || turn.unreliable || !Number.isFinite(metres) || metres < 0) return null;
    const key = JSON.stringify([turn.routeEpoch, turn.src, turn.projected, turn.uid, step(turn)]);
    const same = last && key === last.key;
    const initial = Math.min(200, Math.max(1, metres, same ? last.initial : 0));
    let until = same ? last.until : 0;
    if (passed && last && last.mode === 'maneuver' && metres > 80 && metres <= 200)
        until = now + 3000;
    if (metres < 70 || metres > 200 || now >= until) until = 0;
    const mode = until ? 'preview' : metres > 200 ? 'highway' : 'maneuver';
    const target = mode === 'preview' ? -.35 : Math.min(1, Math.max(0, (initial-metres)/(initial*2/3)));
    // A short route may start inside the approach zone. No inferred
    // distance travelled before the first observation.
    const from = last ? last.zoom : 0;
    const limit = last ? Math.min(100, Math.max(0, now-last.at)) / 500 : 0;
    const zoom = from + Math.max(-limit, Math.min(limit, target-from));
    return { key, initial, mode, until, at:now, zoom };
}

module.exports = { camera, phase, ENTER, LANES_IN, MIN, pose, tracks, step, opacity };
