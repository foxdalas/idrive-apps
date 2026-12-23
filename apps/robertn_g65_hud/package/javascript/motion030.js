// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// SlopeHudDiApp, ManeuverPanelView and LaneGuidingView. The panel's
// top-left pivot is (17,15) relative to its padded 320 x 96 texture.
const ENTER = 500, EXIT = 150, LANES_IN = 1000;
// Full sHUD enters from (-21,-43). The 030 slot needs a shorter
// vertical travel to keep the first visible frame inside the grid.
const START = { x: -21, y: -10, scale: .75 };
const progress = (ms, duration) => Math.min(1, Math.max(0, ms / duration));
function pose(ms) {
    const t = progress(ms, ENTER);
    return { x: START.x - START.x * t, y: START.y - START.y * t,
        scale: START.scale + (1 - START.scale) * t, alpha: t };
}
// SlopeHud's AnimatedContent on the manoeuvre uid: one 500 ms animation
// in which the old panel fades out while it grows to 1.333 and moves 28 px
// right and 57 px down, and the new one fades in from 0.75 scale 21 px to
// the left (and, on High3, 10 px up). A confirmed successor shares one
// 320 x 96 texture for it. Only the arrows move: the incoming distance and
// street appear at once, with the new arrow; the old text goes at once.
// The departing arrow is clipped at the texture's edge.
const EXIT_TO = { x: 28, y: 57, scale: 4 / 3 };
function handoff(before, after, elapsed, floor) {
    if (elapsed >= ENTER) return after;
    const frame = Buffer.from(after);
    const u = progress(elapsed, ENTER), e = 1 - (1 - u) * (1 - u);
    const low = floor == null ? .55 : floor;
    // Clear the icon cell, then draw the outgoing arrow and the incoming
    // one over it.
    for (let y = 0; y < 96; ++y) frame.fill(0, y * 320 * 4, (y * 320 + 82) * 4);
    const layers = [
        { src: before, scale: 1 + (EXIT_TO.scale - 1) * u, cx: 46 + EXIT_TO.x * u, cy: 48 + EXIT_TO.y * u, alpha: .65 * (1 - u) },
        { src: after, scale: START.scale + (1 - START.scale) * e, cx: 46 + START.x * (1 - e), cy: 48 + START.y * (1 - e),
            alpha: low + (1 - low) * u }
    ];
    for (const l of layers) {
        if (l.alpha <= 0) continue;
        for (let y = 0; y < 96; ++y) {
            const sy = Math.floor(48 + (y + .5 - l.cy) / l.scale);
            if (sy < 0 || sy >= 96) continue;
            for (let x = 0, j = y * 320 * 4; x < 82; ++x, j += 4) {
                const sx = Math.floor(46 + (x + .5 - l.cx) / l.scale);
                if (sx < 0 || sx >= 82) continue;
                const i = (sy * 320 + sx) * 4, a = l.src[i + 3] * l.alpha / 255;
                if (!a) continue;
                const b = frame[j + 3] / 255, out = a + b * (1 - a);
                for (let c = 0; c < 3; ++c) frame[j + c] = Math.round((l.src[i + c] * a + frame[j + c] * b * (1 - a)) / out);
                frame[j + 3] = Math.round(out * 255);
            }
        }
    }
    return frame;
}
// One 500 ms animation for every new step, as in SlopeHud. The opacity
// floors in Projection keep a replacement legible from its first frame.
// The lane row keeps its shorter entrances close to the turn.
function duration(primary, near, urgent) {
    return primary ? ENTER : (urgent ? 300 : near ? 600 : LANES_IN);
}
function tracks() {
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
    const gs = m && !m.unreliable && m.kind !== 'follow' && m.kind !== 'recalc' && m.guidingStep;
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
    return !!m && m.kind !== 'recalc' && m.kind !== 'follow' && !m.unreliable &&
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

// A revised strip never shows revoked guidance. Fade just the new
// coverage. Existing lines and unchanged arrows remain at full contrast.
function revise(before, after, elapsed, near) {
    if (elapsed >= LANES_IN) return after;
    const frame = Buffer.from(after);
    const fade = (near ? .20 : .45)*(1-progress(elapsed,LANES_IN));
    for (let i=3; i<after.length; i+=4) {
        const gain = after[i]-before[i];
        if (gain>0) frame[i] -= Math.round(gain*fade);
    }
    return frame;
}
module.exports = { duration, EXIT, EXIT_TO, revise, handoff, camera, phase, hidesBends, GS_RANK, PASSED_MS, ENTER, LANES_IN, MIN, pose, tracks, step, opacity };
