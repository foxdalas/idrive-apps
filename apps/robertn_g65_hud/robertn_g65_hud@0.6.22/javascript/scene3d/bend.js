// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The bend of the dynamic road: from the car's map where it is sure of the
// road (roadahead030.js), else from the camera's lane clothoid
// (geometry030.js: only a message whose qualifiers say available and whose
// masks mark every member read as valid gives a shape).
//
// The road ahead is SECTIONS sections of one curvature each (EDGES), as the
// G65's follows its map geometry from piece to piece. Every vertex shader
// bends the road frame about the ego by them (glsl.js roadToScene: u_pose.w
// the first, u_bend the others), so the lanes, the ACC carpet, the cars, the
// lane lines and the route ribbon turn together, and a change is two
// animated values for the renderer. This module makes them:
//
//  - the map's as they are; the clothoid k + c*s by its mean over each
//    section up to its valid length, straight on from there. What the
//    camera does not see is not drawn as if it did: one arc drawn on to
//    150 m from the 35 to 50 m it saw was the wrong road in the drive of
//    27 Dec 2026, and its limit of 100 m radius too wide for a town's bends;
//  - a short clothoid weighed down (nothing below MIN_LENGTH, all from
//    FULL_LENGTH), each section clamped to K_MAX and the whole turn to
//    TURN_MAX, from where the road runs on straight, so it never curls back;
//  - low-passed (TAU_MS) and slew-limited (SLEW a second), so a jump in
//    the input is a turn of the road, not a pop;
//  - a sample older than FRESH_MS is not followed: the last target holds
//    for HOLD_MS, then the road eases back to straight by the same filter;
//  - sent when one moved by K_STEP, at most every SEND_MS, as a linear move
//    the renderer plays.
//
// The lane heading turns the road about the ego the same way (the pose's
// own heading, dynamic.js), filtered alike and clamped to ±HEADING_MAX.
//
// Drawn with the "Bend the road" setting on (the default, drive.js);
// otherwise they are telemetry for the log.
//
// CAL: the signs, left positive as the G65's SAND geometry has them. The
// drive of 25 Dec 2026 confirms both: the arc drawn from the camera's two
// lines went the way the car then turned in 19 of its 26 recorded bends
// (over 5 degrees in the 15 to 40 m ahead; RoadModel's in 54 of 65), and
// a line's distance changed as its angle says in 209 of 234 samples.
const CAL = { curvatureSign: 1, headingSign: 1, heading: true };
// Where the sections begin and end, metres ahead of the ego: short where the
// road is large in the picture.
const EDGES = [0, 12, 28, 50, 85, 150];
const SECTIONS = EDGES.length - 1;
const K_MAX = 0.07, TURN_MAX = 1, LOOK = 60, MIN_LENGTH = 15, FULL_LENGTH = 30;
const FRESH_MS = 400, HOLD_MS = 1000, SEND_MS = 200, K_STEP = 0.00005;
// The map's sections move by as the car goes; the camera's jump about.
const TAU_MS = 350, SLEW = 0.02, MAP_TAU_MS = 200, MAP_SLEW = 0.08;
const HEADING_MAX = 8, HEADING_STEP = 0.1, DT_MAX = 250;
// Road pieces ahead of the ego once the road bends (dynamic.js): the road
// meshes have four segments a piece, so 150 m bends in 3.4 m steps, and
// three lanes' boundaries still fit one part (4 x 12 rows of 50).
const PIECES = 11;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const straight = () => EDGES.slice(1).map(() => 0);
// Sections no tighter than K_MAX, all together no more than TURN_MAX.
function limit(ks) {
    let a = 0;
    return ks.map((k, i) => {
        const l = EDGES[i + 1] - EDGES[i], to = clamp(a + clamp(Number.isFinite(k) ? k : 0, -K_MAX, K_MAX) * l, -TURN_MAX, TURN_MAX), out = (to - a) / l;
        a = to;
        return out || 0;
    });
}
// The sections of a shape: the map's (ks), or of the clothoid
// (geometry030.js shapeOf); straight when unusable.
function sectionsOf(s) {
    if (s && s.ks) return limit(s.ks);
    if (!s || !Number.isFinite(s.k) || !(s.length >= MIN_LENGTH)) return straight();
    const c = Number.isFinite(s.c) ? s.c : 0, gain = CAL.curvatureSign * clamp((s.length - MIN_LENGTH) / (FULL_LENGTH - MIN_LENGTH), 0, 1);
    const turned = (x) => s.k * x + c * x * x / 2;
    return limit(EDGES.slice(1).map((e, i) => {
        const from = Math.min(EDGES[i], s.length), to = Math.min(e, s.length);
        return gain * (turned(to) - turned(from)) / (e - EDGES[i]);
    }));
}
// The one arc that meets a clothoid LOOK metres ahead, 1/m: which way it goes.
function arc(s) {
    if (!s || !Number.isFinite(s.k) || !(s.length >= MIN_LENGTH)) return 0;
    return CAL.curvatureSign * (s.k + (Number.isFinite(s.c) ? s.c : 0) * Math.min(LOOK, s.length) / 3);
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
    const none = () => Object.assign({}, s, { k: 0, c: 0, heading: 0 });
    if (turn.kind === 'roundabout') return metres > ROUND_NEAR ? s : none();
    const side = /LEFT/.test(turn.dir) ? 1 : /RIGHT/.test(turn.dir) ? -1 : 0;
    return side && (arc(s) * side < 0 || headingOf(s) * side < 0) ? none() : s;
}
// The map's sections with a phone's manoeuvre ahead: the map goes on along
// the road it takes for likely, the phone's route may turn off. Unless the
// map turns the same way there (over TURN_OFF from BEFORE metres before it to
// PAST after), the road is drawn straight on from the manoeuvre.
const BEFORE = 15, PAST = 35, TURN_OFF = 0.26;
function toTurn(p, turn, metres) {
    if (!p || !turn || !turn.projected || !Number.isFinite(metres) || metres >= EDGES[SECTIONS]) return p;
    const side = /LEFT/.test(turn.dir) ? 1 : /RIGHT/.test(turn.dir) ? -1 : 0;
    const over = (a, b) => Math.max(0, b - a);
    const there = p.ks.reduce((n, k, i) => n + k * over(Math.max(EDGES[i], metres - BEFORE), Math.min(EDGES[i + 1], metres + PAST)), 0);
    if (turn.kind !== 'roundabout' && side && there * side > TURN_OFF) return p;
    const end = Math.max(0, metres - BEFORE);
    return Object.assign({}, p, { ks: p.ks.map((k, i) => k * over(EDGES[i], Math.min(EDGES[i + 1], end)) / (EDGES[i + 1] - EDGES[i])) });
}
class RoadBend {
    constructor() { this.reset(); }
    // The road is straight again at once (a new scene, the generic road).
    reset() {
        this.ks = straight();
        this.h = 0;
        this.target = straight();
        this.map = false;
        this.targetH = 0;
        this.goodAt = null;
        this.last = null;
        this.sent = straight();
        this.sentAt = -Infinity;
        this.split = false;
        this.state = 'straight';
    }
    // The bend at the car, 1/m; and whether any of the road is bent.
    get k() { return this.ks[0]; }
    get bent() { return this.ks.some((k) => k !== 0); }
    // The filtered lane heading, degrees left, in HEADING_STEP steps.
    get heading() { return Math.round(this.h / HEADING_STEP) * HEADING_STEP || 0; }
    // shape: the newest valid one with its arrival time `at`, or null.
    // Returns { ks, ms }: move the sections there over ms; or null.
    update(shape, now) {
        const fresh = !!(shape && Number.isFinite(shape.at) && now >= shape.at && now - shape.at < FRESH_MS);
        if (fresh) {
            this.target = sectionsOf(shape);
            this.map = !!shape.ks;
            this.targetH = headingOf(shape);
            this.goodAt = now;
            this.state = 'following';
        } else if (this.goodAt !== null && now - this.goodAt < HOLD_MS && now >= this.goodAt) this.state = 'holding';
        else {
            this.target = straight();
            this.targetH = 0;
            this.goodAt = null;
            this.state = !this.bent && this.h === 0 ? 'straight' : 'easing';
        }
        const dt = this.last === null ? 0 : clamp(now - this.last, 0, DT_MAX);
        this.last = now;
        if (dt > 0) {
            const f = 1 - Math.exp(-dt / TAU_MS), g = this.map ? 1 - Math.exp(-dt / MAP_TAU_MS) : f;
            const most = (this.map ? MAP_SLEW : SLEW) * dt / 1000;
            // Home: no endless tail towards straight.
            this.ks = this.ks.map((k, i) => {
                const to = k + clamp((this.target[i] - k) * g, -most, most);
                return this.target[i] === 0 && Math.abs(to) < K_STEP / 2 ? 0 : to;
            });
            this.h += (this.targetH - this.h) * f;
            if (this.targetH === 0 && Math.abs(this.h) < HEADING_STEP / 2) this.h = 0;
        }
        if (this.bent || this.target.some((k) => k !== 0)) this.split = true;
        if (now - this.sentAt < SEND_MS) return null;
        if (!this.ks.some((k, i) => Math.abs(k - this.sent[i]) >= K_STEP || (k === 0 && this.sent[i] !== 0))) return null;
        this.sent = this.ks;
        this.sentAt = now;
        return { ks: this.ks, ms: SEND_MS };
    }
}
module.exports = { RoadBend, beforeTurn, toTurn, TURN_NEAR, ROUND_NEAR, arc, sectionsOf, limit, headingOf, CAL, EDGES, K_MAX, TURN_MAX, LOOK, MIN_LENGTH, FULL_LENGTH, FRESH_MS, HOLD_MS, TAU_MS, SLEW, SEND_MS,
    K_STEP, HEADING_MAX, PIECES };
