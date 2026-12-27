// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The bend of the dynamic road, from the car's own lane clothoid
// (geometry030.js: only a message whose qualifiers say available and
// whose masks mark every member read as valid gives a shape).
//
// The scene draws one arc: every vertex shader bends the road frame about
// the ego by a curvature (glsl.js roadToScene, u_pose.w), so the lanes,
// the ACC carpet, the cars, the lane lines and the route ribbon turn
// together, and a change is one animated number for the renderer. This
// module makes that number:
//
//  - the clothoid k + c·s as the arc that meets it LOOK metres ahead, L
//    no further than the clothoid is valid: k + c·L/3 has the clothoid's
//    lateral offset at L in the small-angle approximation (y = k·x²/2 +
//    c·x³/6). That is a choice of one number for one arc, not a
//    calibration: nearer and further than L the arc is off the clothoid,
//    and nothing has been fitted against a car;
//  - weighed down for a short valid length (nothing below MIN_LENGTH,
//    all from FULL_LENGTH), clamped to ±K_MAX;
//  - low-passed (TAU_MS) and slew-limited (SLEW a second), so a jump in
//    the input is a turn of the road, not a pop;
//  - a sample older than FRESH_MS is not followed: the last target holds
//    for HOLD_MS, then the road eases back to straight by the same filter;
//  - sent when it moved by K_STEP, at most every SEND_MS, as a linear move
//    the renderer plays.
//
// The lane heading turns the road about the ego the same way (the pose's
// own heading, dynamic.js), filtered alike and clamped to ±HEADING_MAX.
//
// Drawn with the "Bend the road" setting on (the default, drive.js);
// otherwise the number is telemetry for the log.
//
// CAL: the signs, left positive as the G65's SAND geometry has them. The
// drive of 25 Dec 2026 confirms both: the arc drawn from the camera's two
// lines went the way the car then turned in 19 of its 26 recorded bends
// (over 5 degrees in the 15 to 40 m ahead; RoadModel's in 54 of 65), and
// a line's distance changed as its angle says in 209 of 234 samples.
const CAL = { curvatureSign: 1, headingSign: 1, heading: true };
const K_MAX = 0.01, LOOK = 60, MIN_LENGTH = 15, FULL_LENGTH = 45;
const FRESH_MS = 400, HOLD_MS = 1000, TAU_MS = 350, SLEW = 0.012, SEND_MS = 200, K_STEP = 0.00001;
const HEADING_MAX = 8, HEADING_STEP = 0.1, DT_MAX = 250;
// Road pieces ahead of the ego once the road bends (dynamic.js): the road
// meshes have four segments a piece, so 150 m bends in 3.4 m steps, and
// three lanes' boundaries still fit one part (4 x 12 rows of 50).
const PIECES = 11;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// The arc for a shape (geometry030.js shapeOf), 1/m; 0 when unusable.
function arc(s) {
    if (!s || !Number.isFinite(s.k) || !(s.length >= MIN_LENGTH)) return 0;
    const L = Math.min(LOOK, s.length), c = Number.isFinite(s.c) ? s.c : 0;
    const gain = clamp((s.length - MIN_LENGTH) / (FULL_LENGTH - MIN_LENGTH), 0, 1);
    return clamp(CAL.curvatureSign * gain * (s.k + c * L / 3), -K_MAX, K_MAX);
}
// The lane's heading from the ego for a shape, degrees left.
function headingOf(s) {
    if (!CAL.heading || !s || s.heading === null || !Number.isFinite(s.heading) || !(s.length >= MIN_LENGTH)) return 0;
    return clamp(CAL.headingSign * s.heading * 180 / Math.PI, -HEADING_MAX, HEADING_MAX);
}
// The shape to draw with a manoeuvre ahead. The camera's lane goes on along
// the road the car is about to leave: in the drive of 25 Dec 2026 (17:11:09)
// it bent right into a left turn, and the route's ribbon with it. Of the
// bends it saw within 60 m of a turn the car then went the way of 4 in 10,
// of all others 25 in 30. So within TURN_NEAR of a manoeuvre the road does
// not bend against it, nor at all within ROUND_NEAR of a roundabout, whose
// entry says nothing of the way out.
const TURN_NEAR = 100, ROUND_NEAR = 60;
function beforeTurn(s, turn, metres) {
    if (!s || !turn || !Number.isFinite(metres) || metres > TURN_NEAR) return s;
    const straight = () => Object.assign({}, s, { k: 0, c: 0, heading: 0 });
    if (turn.kind === 'roundabout') return metres > ROUND_NEAR ? s : straight();
    const side = /LEFT/.test(turn.dir) ? 1 : /RIGHT/.test(turn.dir) ? -1 : 0;
    return side && (arc(s) * side < 0 || headingOf(s) * side < 0) ? straight() : s;
}
class RoadBend {
    constructor() { this.reset(); }
    // The road is straight again at once (a new scene, the generic road).
    reset() {
        this.k = 0;
        this.h = 0;
        this.target = 0;
        this.targetH = 0;
        this.goodAt = null;
        this.last = null;
        this.sent = 0;
        this.sentAt = -Infinity;
        this.split = false;
        this.state = 'straight';
    }
    // The filtered lane heading, degrees left, in HEADING_STEP steps.
    get heading() { return Math.round(this.h / HEADING_STEP) * HEADING_STEP || 0; }
    // shape: the newest valid one with its arrival time `at`, or null.
    // Returns { k, ms }: move the bend to k over ms; or null.
    update(shape, now) {
        const fresh = !!(shape && Number.isFinite(shape.at) && now >= shape.at && now - shape.at < FRESH_MS);
        if (fresh) {
            this.target = arc(shape);
            this.targetH = headingOf(shape);
            this.goodAt = now;
            this.state = 'following';
        } else if (this.goodAt !== null && now - this.goodAt < HOLD_MS && now >= this.goodAt) this.state = 'holding';
        else {
            this.target = 0;
            this.targetH = 0;
            this.goodAt = null;
            this.state = this.k === 0 && this.h === 0 ? 'straight' : 'easing';
        }
        const dt = this.last === null ? 0 : clamp(now - this.last, 0, DT_MAX);
        this.last = now;
        if (dt > 0) {
            const f = 1 - Math.exp(-dt / TAU_MS), most = SLEW * dt / 1000;
            this.k += clamp((this.target - this.k) * f, -most, most);
            this.h += (this.targetH - this.h) * f;
            // Home: no endless tail towards straight.
            if (this.target === 0 && Math.abs(this.k) < K_STEP / 2) this.k = 0;
            if (this.targetH === 0 && Math.abs(this.h) < HEADING_STEP / 2) this.h = 0;
        }
        if (this.k !== 0 || this.target !== 0) this.split = true;
        if (now - this.sentAt < SEND_MS) return null;
        if (Math.abs(this.k - this.sent) < K_STEP && !(this.k === 0 && this.sent !== 0)) return null;
        this.sent = this.k;
        this.sentAt = now;
        return { k: this.k, ms: SEND_MS };
    }
}
module.exports = { RoadBend, beforeTurn, TURN_NEAR, ROUND_NEAR, arc, headingOf, CAL, K_MAX, LOOK, MIN_LENGTH, FULL_LENGTH, FRESH_MS, HOLD_MS, TAU_MS, SLEW, SEND_MS,
    K_STEP, HEADING_MAX, PIECES };
