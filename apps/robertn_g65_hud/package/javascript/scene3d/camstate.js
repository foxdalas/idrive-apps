// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 camera state machine (scene-spec Part A §3; donor algo
// "Camera"), our own code. It turns guidance samples into the resulting
// camera state and hands the renderer keys for u_cam = (L, d + τ, β, η):
// a time-based change is one key list (3000 ms, 7000 ms leaving HIGHWAY,
// AccelerateDecelerate, per-parameter curves); the MANEUVER approach is
// an 80 ms segment each time its distance progress moves.
const camera = require('./camera');
const anim = require('./anim');

const EARLIEST = 200, FRACTION = 2 / 3, PREVIEW_MS = 3000, PREVIEW_MIN = 80, ABORT_BELOW = 70;
const SEGMENT_MS = 80, STEP_MS = 33, MIN_PROGRESS = 0.005;
const PARAMS = {};
for (const s of Object.keys(camera.STATES)) PARAMS[s] = camera.params(camera.STATES[s]);

// Requested state for one sample (§3.2). i: { guidance: { mode, remaining,
// uid } | null, projected, scene, laneLayer, joyRoadbook, living }.
function requested(i) {
    let st = { state: 'DEFAULT', remaining: 0, uid: 0 };
    const g = i.guidance;
    if (g && !i.projected && i.scene === 'DYNAMIC') {
        const map = { MANEUVER_CAM: 'MANEUVER', PREVIEW_CAM: 'PREVIEW', HIGHWAY_CAM: i.laneLayer ? 'PREVIEW' : 'HIGHWAY' };
        if (map[g.mode]) st = { state: map[g.mode], remaining: g.remaining, uid: g.uid };
    }
    if (i.joyRoadbook && !i.living && st.state !== 'MANEUVER') st.state = 'PREVIEW';
    return st;
}
function progress(initial, passed) {
    if (!(initial > 0)) return 1;
    const skip = Math.max(0, initial - EARLIEST), D = Math.min(initial, EARLIEST);
    return Math.min(1, Math.max(0, passed - skip) / (D * FRACTION));
}
// F per parameter (§3.5): [other, pitch].
function curves(from, to) {
    if (to === 'MANEUVER') return [(x) => x * x, (x) => x * x * x];
    if (from === 'MANEUVER' && to === 'PREVIEW') return [(x) => 1 - (x - 1) * (x - 1), (x) => (x - 1) * (x - 1) * (x - 1) + 1];
    return [(x) => x, (x) => x];
}

class CameraStates {
    constructor() {
        this.s = { input: 'DEFAULT', result: 'DEFAULT', initial: 0, passed: 0, uid: 0, preview: false };
        this.previewUntil = null;
        this.range = null;        // { from, to, curves, kind }
        this.sent = PARAMS.DEFAULT.slice();
        this.anim = null;         // { keys, start }
        this.track = null;        // { xs, start }: the shared progress
        this.first = true;
    }
    // Where u_cam is now (the last keys sampled at now).
    current(now) { return this.anim ? anim.sample(this.anim.keys, now - this.anim.start) : this.sent; }
    // The shared progress now, along the range it was started on.
    _x(now) { return this.track ? anim.sample(this.track.xs, now - this.track.start)[0] : 1; }
    // The preview between two manoeuvres has run out: to be looked at,
    // whether or not the car has moved.
    due(now) { return this.previewUntil !== null && now >= this.previewUntil; }
    // One sample: travel = metres moved since the last one (or 0).
    // Returns null or { state, keys (u_cam), ms } to send.
    update(i, travel, now) {
        const s = this.s, r = requested(i), prevPreview = s.preview;
        const uidChanged = r.uid !== s.uid;
        if (r.remaining >= 0 && (r.state !== s.input || uidChanged)) {
            const wasManeuver = s.input === 'MANEUVER';
            s.input = r.state; s.initial = r.remaining; s.passed = 0; s.uid = r.uid;
            if (uidChanged && wasManeuver && r.state === 'MANEUVER') {
                if (r.remaining > PREVIEW_MIN) { s.preview = true; this.previewUntil = now + PREVIEW_MS; }
                else s.passed = s.initial;
            }
        } else if (travel) s.passed += travel;
        if (this.previewUntil !== null && now >= this.previewUntil) { this.previewUntil = null; s.preview = false; }
        let result;
        if ((s.preview && s.initial - s.passed < ABORT_BELOW) || (prevPreview && !s.preview)) {
            this.previewUntil = null;
            s.initial -= s.passed; s.passed = 0; s.preview = false;
            result = s.input;
        } else result = s.preview ? 'PREVIEW' : s.input;
        return this._move(result, now);
    }
    _move(result, now) {
        const prev = this.s.result;
        if (this.first) {
            // The first range snaps (start = target).
            this.first = false;
            this.s.result = result;
            // A scene built on the way to a manoeuvre: the default view,
            // which closes in as the car gets there, not the manoeuvre's
            // from however far.
            if (result === 'MANEUVER') {
                this.range = { from: PARAMS.DEFAULT, to: PARAMS[result], curves: curves('DEFAULT', result) };
                const p = this.progressAt = progress(this.s.initial, this.s.passed);
                return this._keys(p, p, 0, now, result, true);
            }
            this.sent = PARAMS[result].slice();
            this.anim = { keys: [[0].concat(this.sent)], start: now };
            this.track = { xs: [[0, 1]], start: now };
            return { state: result, keys: this.anim.keys, xs: this.track.xs, ms: 0, fresh: true, was: 1 };
        }
        if (result !== prev) {
            this.s.result = result;
            const from = this.current(now);
            this.range = { from, to: PARAMS[result], curves: curves(prev, result) };
            if (result !== 'MANEUVER') {
                const ms = prev === 'HIGHWAY' ? 7000 : 3000;
                return this._keys(0, 1, ms, now, result, true);
            }
            this.progressAt = 0;
        }
        if (result === 'MANEUVER') {
            const p = progress(this.s.initial, this.s.passed);
            if (this.range && Math.abs(p - this.progressAt) >= MIN_PROGRESS) {
                // A segment left unfinished goes on from where it is.
                const out = result === prev ? this._keys(this._x(now), p, SEGMENT_MS, now, result) :
                    this._keys(0, p, SEGMENT_MS, now, result, true);
                this.progressAt = p;
                return out;
            }
            // Entered, not yet moving: hold where the camera is.
            if (result !== prev) return this._keys(0, 0, 0, now, result, true);
        }
        return null;
    }
    // u_cam keys for progress a → b over ms, eased (AccelerateDecelerate).
    _keys(a, b, ms, now, state, fresh) {
        const was = this._x(now);
        const R = this.range, n = ms > 0 ? Math.max(1, Math.ceil(ms / STEP_MS)) : 0;
        const keys = [], xs = [];
        for (let k = 0; k <= n; ++k) {
            const x = n ? a + (b - a) * anim.ease(k / n) : b, t = n ? ms * k / n : 0;
            const v = R.from.map((f, j) => f + (R.to[j] - f) * R.curves[j === 2 ? 1 : 0](x));
            keys.push([t].concat(v));
            xs.push([t, x]);
        }
        this.anim = { keys, start: now };
        this.track = { xs, start: now };
        this.sent = keys[keys.length - 1].slice(1);
        // xs: the shared progress for the other camera-linked values
        // (linear in it); fresh: a new range starts with these keys, the
        // last one having got as far as was.
        return { state, keys, xs, ms, fresh: !!fresh, was };
    }
}
// A camera-linked value (per-state table of numbers or vectors), linear
// in the shared progress: step(r) gives its keys for a camstate result.
class Linked {
    constructor(table, state) {
        this.t = table;
        this.cur = [].concat(table[state || 'DEFAULT']);
        this.range = null;
        this.x = 1;
    }
    _at(x) { return this.range.from.map((f, j) => f + (this.range.to[j] - f) * x); }
    step(r) {
        if (r.fresh || !this.range) this.range = { from: this.range ? this._at(r.was === undefined ? 1 : r.was) : this.cur, to: [].concat(this.t[r.state]) };
        this.x = r.xs[r.xs.length - 1][1];
        this.cur = this._at(this.x);
        return r.xs.map(([t, x]) => [t].concat(this._at(x)));
    }
}
module.exports = { Linked, CameraStates, requested, progress, curves, PARAMS };
