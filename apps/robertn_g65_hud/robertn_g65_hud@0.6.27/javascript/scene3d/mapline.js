// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D road along the car's map (roadahead030.js), as the G65's runs along
// its own: the line's points go to the renderer once, and only the car's place
// on it moves. Every road-frame shader (glsl.js roadToScene) takes metres ahead
// of the car as metres along the line, so the lanes, the ACC carpet, the cars,
// the lane lines and the route ribbon turn a corner or go round a roundabout
// together, and the road just driven turns away behind.
//
// Where the car stands on it and which way it looks is the G65's (scene-spec
// Part C 2 B): LOOK metres and LOOK_S seconds of its way ahead of its place, and
// along the chord from as many metres behind that to as many ahead as it goes in
// a second, TURN_MIN to TURN_MAX. So the road turns before the car is in the
// bend, and evenly.
//
// Sent: POINTS points, STEP metres apart, from BACK metres behind that place; a
// new window every MOVE metres or with a new line. And one value, played by the
// renderer (u_along): the place's metres from the window's first point, the metre
// the road ends at (straight on to there and no further, glsl.js ON), the line's share, 0 to 1, against the
// camera's bend (bend.js), and the way the car looks, radians from the points' x
// to their y.
//
// No step is a jump:
//  - the car goes at its speed; the place the map gives pulls it over by up to
//    PULL of that speed;
//  - a longer line is the same up to the old one's end; the road past it is there
//    at once, as the G65's is, and the ribbon grows on along it (ribbon.js grow).
//    A line that parts from the old one ahead: first back to there, then the new
//    one;
//  - none: over to the camera's bend.
// Only another road right at the car takes the old one's place at once.
// A scene that begins with a line has it at once.
const { ease } = require('./anim');
const POINTS = 54, STEP = 4, BACK = 40, MOVE = 24;
const MORPH_MS = 600, SEND_MS = 200, HOLD_MS = 1000, PULL = 0.3, SNAP = 12;
// The road goes straight on past its known end to this far ahead of the car.
const ON = 20;
// The G65's frame interpolation of a new pose (scene-spec Part C 2 C): what more
// of the road becomes known is there within it.
const POSE_MS = 100;
const LOOK = 3, LOOK_S = 0.7, TURN_MIN = 10, TURN_MAX = 30;
// A key every KEY_MS, left out where the ones beside it say as much to within
// these: metres, metres, share, radians.
const KEY_MS = 100, FINE = [0.02, 0.5, 0.002, 0.001];
// Two lines are the same where they are no further apart than this.
const SAME = 2, NEAR = 12;
const MOST = POINTS * STEP;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const apart = (a, b) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
// The metre two lines part at, or null: not known to.
function part(a, b, s) {
    for (let x = Math.max(a.start, b.start, s - BACK); x <= Math.min(a.end, b.end); x += STEP) if (apart(a.point(x), b.point(x)) > SAME) return x - STEP;
    return null;
}
// A number that moves to its target: eased as all the G65's animations are, or
// at an even pace.
class Track {
    constructor(v, even) { this.even = !!even; this.set(v); }
    set(v) { this.from = this.to = v; this.start = this.ms = 0; }
    at(now) {
        const t = this.ms > 0 ? clamp((now - this.start) / this.ms, 0, 1) : 1;
        return t < 1 ? this.from + (this.to - this.from) * (this.even ? t : ease(t)) : this.to;
    }
    moving(now) { return this.ms > 0 && now < this.start + this.ms; }
    go(to, ms, now) {
        if (to === this.to) return false;
        this.from = this.at(now);
        this.to = to;
        this.start = now;
        this.ms = ms;
        return true;
    }
}
class MapLine {
    constructor() { this.reset(); }
    // The camera's bend alone, at once.
    reset() {
        this.line = null;
        this.s = this.v = 0;
        this.last = null;
        this.share = new Track(0);
        this.cut = new Track(0);
        // Metres ahead of the car the road is seen from, and half the chord.
        this.look = new Track(LOOK, true);
        this.half = new Track(TURN_MIN, true);
        this.begun = false;
        this.first = null;              // the s of the window's first point
        this.grew = null;
        this.sentAt = -Infinity;
    }
    // Metres ahead of the car the road is known for.
    known(now) { return this.cut.at(now) - this.s - this.look.at(now); }
    // Where the road ended before more of it became known, once; else null.
    grown() { const g = this.grew; this.grew = null; return g; }
    // Whether any of the road is drawn from it, and whether all is.
    get on() { return this.line !== null; }
    whole(now) { return this.on && this.share.to === 1 && this.share.at(now) === 1; }
    // The way the car looks with these metres and cut, as an angle near `was`.
    _heading(at, half, cut, was) {
        const l = this.line, end = Math.min(cut, l.end);
        const on = (s) => {
            const p = l.point(Math.min(s, end)), over = s - end;
            if (over <= 0) return p;
            const h = l.heading(end);
            return [p[0] + over * Math.sin(h), p[1] + over * Math.cos(h)];
        };
        const a = on(at - half), b = on(at + half), h = Math.atan2(b[1] - a[1], b[0] - a[0]);
        return was === null ? h : h - 2 * Math.PI * Math.round((h - was) / (2 * Math.PI));
    }
    // p: roadahead030.js profile(), or null. speed: m/s, or null. Returns what
    // to send: { points (POINTS pairs)?, keys [[ms, along, straight from, share, heading]] }, or null.
    update(p, speed, now) {
        const dt = this.last === null ? 0 : clamp(now - this.last, 0, HOLD_MS) / 1000, begun = this.begun;
        this.last = now;
        this.begun = true;
        this.s += this.v * dt;
        const v = Number.isFinite(speed) && speed > 0 ? speed : 0, look = LOOK + LOOK_S * v, half = clamp(v, TURN_MIN, TURN_MAX);
        let send = false, points = null;
        if (this.line && this.share.to === 0 && this.share.at(now) === 0) this.line = null;
        if (p && !this.line) {
            this.reset();
            this.begun = true;
            this.last = now;
            this.line = p.line;
            this.s = p.s;
            this.cut.set(p.line.end);
            this.look.set(look);
            this.half.set(half);
            if (begun) this.share.go(1, MORPH_MS, now);
            else this.share.set(1);
            send = true;
        } else if (p && this.line) {
            if (p.line !== this.line) {
                const at = part(this.line, p.line, this.s);
                if (at !== null && at < this.s + NEAR) {
                    // Another road right at the car: the G65 puts the new one
                    // in the old one's place.
                    this.line = p.line;
                    this.s = p.s;
                    this.cut.set(p.line.end);
                    this.first = null;
                } else if (Math.abs(p.s - this.s) > SNAP) send = this.share.go(0, MORPH_MS, now) || send;
                else if (at === null || this.cut.at(now) <= at + 0.5) {
                    const end = this.cut.at(now);
                    this.line = p.line;
                    this.cut.set(Math.min(end, this.line.end));
                    this.first = null;
                } else send = this.cut.go(at, MORPH_MS, now) || send;
            } else if (Math.abs(p.s - this.s) > SNAP) send = this.share.go(0, MORPH_MS, now) || send;
            if (p.line === this.line && Math.abs(p.s - this.s) <= SNAP) {
                send = this.share.go(1, MORPH_MS, now) || send;
                const more = p.line.end > this.cut.at(now);
                // In sight, the route's ribbon grows on from where it ended.
                if (more && this.known(now) < MOST) this.grew = this.known(now);
                send = this.cut.go(p.line.end, more ? POSE_MS : MORPH_MS, now) || send;
            }
        } else if (this.line) send = this.share.go(0, MORPH_MS, now) || send;
        if (!this.line) return null;
        const place = this.s + this.look.at(now);
        if (this.first === null || place - this.first > BACK + MOVE || place - this.first < BACK - STEP) {
            this.first = Math.floor((place - BACK) / STEP) * STEP;
            points = [];
            const o = this.line.point(this.s);
            for (let i = 0; i < POINTS; i++) {
                const q = this.line.point(this.first + i * STEP);
                points.push([q[0] - o[0], q[1] - o[1]]);
            }
            send = true;
        }
        if (!send && now - this.sentAt < SEND_MS) return null;
        // The pace changes only with what is sent: until then the renderer
        // plays the one before, and so does this.s.
        const was = this.v;
        this.v = v + (p && p.line === this.line ? clamp(p.s - this.s, -PULL * v, PULL * v) : 0);
        const seen = this.look.go(look, SEND_MS, now);
        this.half.go(half, SEND_MS, now);
        if (!send && !seen && was === 0 && this.v === 0) return null;
        this.sentAt = now;
        return points ? { points, keys: this._keys(now) } : { keys: this._keys(now) };
    }
    // As far as the car may go on before the next.
    _keys(now) {
        const tracks = [this.share, this.cut, this.look, this.half], still = this.v === 0 && !tracks.some((t) => t.moving(now)), times = new Set([0, HOLD_MS]);
        if (!still) for (let t = KEY_MS; t < HOLD_MS; t += KEY_MS) times.add(t);
        for (const t of tracks) if (t.moving(now)) times.add(Math.min(HOLD_MS, Math.round(t.start + t.ms - now)));
        let h = null;
        const all = Array.from(times).sort((a, b) => a - b).map((ms) => {
            const place = this.s + this.look.at(now + ms) + this.v * ms / 1000, cut = this.cut.at(now + ms);
            h = this._heading(place, this.half.at(now + ms), cut, h);
            return [ms, place - this.first, clamp(cut - this.first, 0, MOST - STEP), this.share.at(now + ms), h];
        });
        const out = [all[0]];
        for (let i = 1; i + 1 < all.length; i++) {
            const a = out[out.length - 1], b = all[i], c = all[i + 1], f = (b[0] - a[0]) / (c[0] - a[0]);
            if (FINE.some((e, k) => Math.abs(a[k + 1] + (c[k + 1] - a[k + 1]) * f - b[k + 1]) > e)) out.push(b);
        }
        return out.concat([all[all.length - 1]]);
    }
}
module.exports = { MapLine, Track, part, ON, POINTS, STEP, BACK, MOVE, MORPH_MS, SEND_MS, HOLD_MS, PULL, SNAP, LOOK, LOOK_S, TURN_MIN, TURN_MAX };
