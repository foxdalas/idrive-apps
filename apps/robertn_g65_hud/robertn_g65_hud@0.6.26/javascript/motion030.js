// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// SlopeHudDiApp's guidance rules: which step is shown, its phase and the
// 2D view's camera. The overlays' animations are in overlay030.js.
const ENTER = 500;
function step(m) {
    // Relabelling a street or ticking down the range is not a new step.
    // ProjectedModesApp derives its visual key from ManeuverType.
    // Keep the 030 event ID separate for lane invalidation.
    if (m.projected) return ['projected', m.kind, m.dir, m.side].join('|');
    if (Number.isSafeInteger(m.uid) && m.uid > 0) return 'uid/' + m.uid;
    return [m.kind, m.dir, m.geom, m.exit, m.exitAngle, m.side, m.flag, m.stop].join('|');
}

// The renderer grants the turn only while its opacity is positive: a held
// one stays below one 8-bit alpha level.
const MIN = 0.001;
// SlopeHud takes the phase from navigation. The 030 sends the GuidancePanel
// guidingStep. The mapping of GS steps to the donor's phases is
// unverified: GS0 and GS1 are read as PREANNOUNCEMENT, GS2 (from 3 km,
// as in ProjectedModesApp) as ANNOUNCEMENT, GS31 as HIGH_GUIDING and GS32
// as HIGH_GUIDING_DETAIL. To stay safe with a wrong mapping, a step may
// move the phase at most one rank away from the displayed distance.
const GS_RANK = { GS0: 0, GS1: 0, GS2: 1, GS31: 2, GS32: 3 };
// Without a step, use displayed ranges, with separate retreat thresholds
// to tolerate distance rounding at a boundary. A crossed threshold is
// never evidence that a junction has been passed.
const phases = ['PREANNOUNCEMENT', 'ANNOUNCEMENT', 'HIGH_GUIDING', 'HIGH_GUIDING_DETAIL'];
function phase(previous, m, distance) {
    const result = distancePhase(previous, m, distance);
    const gs = m && !m.unreliable && m.kind !== 'follow' && m.guidingStep;
    if (!Object.prototype.hasOwnProperty.call(GS_RANK, gs)) return result;
    const near = phases.indexOf(result.name), rank = near < 0 ? GS_RANK[gs] :
        Math.min(near + 1, Math.max(near - 1, GS_RANK[gs]));
    // raw: the step as received, for the log; agree: the distance agrees.
    return { name:phases[rank], passed:result.passed, raw:gs, agree:near === GS_RANK[gs] };
}
// The donor hides its chevrons when the first manoeuvre is in these phases.
// PASSED lasts the donor's 3 s delayHiding after a promotion.
const PASSED_MS = 3000;
function hidesBends(m, phaseName, passed) {
    return !!m && m.kind !== 'follow' && !m.unreliable &&
        (passed || phaseName === 'HIGH_GUIDING_DETAIL');
}
function distancePhase(previous, m, distance) {
    if (!m || m.unreliable || m.kind === 'follow') return { name:'NONE', passed:false };
    const continuous = previous && !previous.unreliable && previous.routeEpoch === m.routeEpoch &&
        previous.src === m.src && previous.projected === m.projected;
    const same = continuous && step(previous) === step(m) && previous.uid === m.uid &&
        (m.uid || previous.road === m.road);
    // Retire the old cue only on promotion of its explicitly listed
    // successor. Ordinary reroutes never qualify for an exit animation.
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
    // Limit rapid travel and settle small changes without a hard stop.
    const delta=target-from;
    const advance=Math.abs(delta) <= .015 ? Math.min(Math.abs(delta),limit) :
        Math.min(limit, Math.abs(delta)*(1-Math.exp(-limit*12)));
    const zoom=Math.abs(delta)<=limit && Math.abs(delta)-advance<.01 ? target : from+Math.sign(delta)*advance;
    return { key, initial, mode, until, at:now, zoom };
}

module.exports = { camera, phase, hidesBends, GS_RANK, PASSED_MS, ENTER, MIN, step };
