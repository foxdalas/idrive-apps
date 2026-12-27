// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D road along the car's map (roadahead030.js), as the G65's runs along
// its own: the line's points go to the renderer once, and only the car's place
// on it moves. Every road-frame shader (glsl.js roadToScene) takes metres ahead
// of the car as metres along the line, so the lanes, the ACC carpet, the cars,
// the lane lines and the route ribbon turn a corner or go round a roundabout
// together, and the road just driven turns away behind.
//
// Sent: POINTS points, STEP metres apart, from BACK metres behind the car; a
// new window every MOVE metres or with a new line. And one value, played by the
// renderer (u_along): the car's metres from the window's first point, the metre
// from which the road is drawn straight on, and the line's share, 0 to 1,
// against the camera's bend (bend.js).
//
// No step is a jump:
//  - the car goes at its speed; the place the map gives pulls it over by up to
//    PULL of that speed, never back;
//  - a longer line is the same up to the old one's end; the road past it turns
//    into place over MORPH_MS. A line that parts from the old one ahead: first
//    straight on from there, then the new one;
//  - none, or another one right at the car: over to the camera's bend.
const POINTS = 54, STEP = 4, BACK = 40, MOVE = 24;
const MORPH_MS = 600, SEND_MS = 200, HOLD_MS = 1000, PULL = 0.3, SNAP = 12;
// Two lines are the same where they are no further apart than this.
const SAME = 2, NEAR = 12;
const MOST = POINTS * STEP;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const apart = (a, b) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
const turnBy = (a, b) => { const d = b - a; return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); };

// Where a phone's route may leave the map's likely path: the metre of the line
// from which the road is drawn straight on, or null where they agree. BEFORE
// metres before the manoeuvre to PAST after it (GENTLE for a fork, an exit or a
// slight turn) the line turns over TURN_OFF to the side the phone names, or no
// more than that where it says straight on; through a roundabout it comes out,
// straight for OUT metres, at the angle the phone gives for the exit.
const BEFORE = 15, PAST = 35, GENTLE = 70, TURN_OFF = 0.26, OUT = 15, EXIT = 0.45, LOOK = 150;
function leaves(line, s, turn, metres) {
    if (!turn || !turn.projected || !Number.isFinite(metres) || metres >= LOOK) return null;
    const from = s + metres - BEFORE, h = (x) => -turnBy(line.heading(from), line.heading(x));
    if (turn.kind === 'roundabout') {
        if (Number.isFinite(turn.exitAngle)) {
            const want = turnBy(turn.exitAngle * Math.PI / 180, 0);
            for (let x = s + metres + 15; x + OUT <= Math.min(line.end, s + metres + 130); x += 5)
                if (Math.abs(turnBy(want, h(x))) < EXIT && Math.abs(turnBy(h(x), h(x + OUT))) < 0.1 && (Math.abs(want) > 0.5 || round(line, from, x))) return null;
        }
        return from;
    }
    const past = h(s + metres + (turn.kind === 'branch' || /SLIGHT/.test(turn.dir) ? GENTLE : PAST));
    if (/STRAIGHT/.test(turn.dir)) return Math.abs(past) < TURN_OFF ? null : from;
    const side = /LEFT/.test(turn.dir) ? 1 : /RIGHT/.test(turn.dir) ? -1 : 0;
    return side && past * side > TURN_OFF ? null : from;
}
// Whether the line bends both ways there, as the way straight over does round
// an island: a line that only goes straight on is not known to.
function round(line, a, b) {
    let left = 0, right = 0;
    for (let x = a; x < b; x += 4) {
        const t = -turnBy(line.heading(x), line.heading(x + 4));
        if (t > 0) left += t;
        else right -= t;
    }
    return left > 0.3 && right > 0.3;
}
// The metre two lines part at, or null: not known to.
function part(a, b, s) {
    for (let x = Math.max(a.start, b.start, s - BACK); x <= Math.min(a.end, b.end); x += STEP) if (apart(a.point(x), b.point(x)) > SAME) return x - STEP;
    return null;
}
// A number that moves to its target at an even pace.
class Track {
    constructor(v) { this.set(v); }
    set(v) { this.from = this.to = v; this.start = this.ms = 0; }
    at(now) { return this.ms > 0 ? this.from + (this.to - this.from) * clamp((now - this.start) / this.ms, 0, 1) : this.to; }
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
        this.first = null;              // the s of the window's first point
        this.sentAt = -Infinity;
        // The manoeuvre: which, the metres last given and the s it is at by
        // them; the cut in use, and since when it should be another.
        this.turn = { id: null, metres: null, at: 0, cut: null, next: null, since: null };
    }
    // Whether any of the road is drawn from it, and whether all is.
    get on() { return this.line !== null; }
    whole(now) { return this.on && this.share.to === 1 && this.share.at(now) === 1; }
    // p: roadahead030.js profile(), or null. speed: m/s, or null. Returns what
    // to send: { points (POINTS pairs)?, keys [[ms, along, straight from, share]] }, or null.
    update(p, speed, turn, metres, now) {
        const dt = this.last === null ? 0 : clamp(now - this.last, 0, HOLD_MS) / 1000;
        this.last = now;
        this.s += this.v * dt;
        let send = false, points = null;
        if (this.line && this.share.to === 0 && this.share.at(now) === 0) this.line = null;
        if (p && !this.line) {
            this.reset();
            this.last = now;
            this.line = p.line;
            this.s = p.s;
            this.cut.set(this._end(p, turn, metres, now));
            this.share.go(1, MORPH_MS, now);
            send = true;
        } else if (p && this.line) {
            if (p.line !== this.line) {
                const at = part(this.line, p.line, this.s);
                if (Math.abs(p.s - this.s) > SNAP || (at !== null && at < this.s + NEAR)) send = this.share.go(0, MORPH_MS, now) || send;
                else if (at === null || this.cut.at(now) <= at + 0.5) {
                    const end = this.cut.at(now);
                    this.line = p.line;
                    this.cut.set(Math.min(end, this.line.end));
                    this.first = null;
                } else send = this.cut.go(at, MORPH_MS, now) || send;
            } else if (Math.abs(p.s - this.s) > SNAP) send = this.share.go(0, MORPH_MS, now) || send;
            if (p.line === this.line && Math.abs(p.s - this.s) <= SNAP) {
                send = this.share.go(1, MORPH_MS, now) || send;
                send = this.cut.go(this._end(p, turn, metres, now), MORPH_MS, now) || send;
            }
        } else if (this.line) send = this.share.go(0, MORPH_MS, now) || send;
        if (!this.line) return null;
        if (this.first === null || this.s - this.first > BACK + MOVE || this.s - this.first < BACK - STEP) {
            this.first = Math.floor((this.s - BACK) / STEP) * STEP;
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
        const v = Number.isFinite(speed) && speed > 0 ? speed : 0, was = this.v;
        this.v = v + (p && p.line === this.line ? clamp(p.s - this.s, -PULL * v, PULL * v) : 0);
        if (!send && was === 0 && this.v === 0) return null;
        this.sentAt = now;
        // A key wherever something stops moving, and one as far as it may go on.
        const times = new Set([0, HOLD_MS]);
        for (const t of [this.share, this.cut]) if (t.ms > 0 && t.start + t.ms > now) times.add(Math.min(HOLD_MS, Math.round(t.start + t.ms - now)));
        const keys = Array.from(times).sort((a, b) => a - b).map((ms) => [ms, this.s - this.first + this.v * ms / 1000,
            clamp(this.cut.at(now + ms) - this.first, 0, MOST - STEP), this.share.at(now + ms)]);
        return points ? { points, keys } : { keys };
    }
    // The metre the road is straight on from: the line's end, or where a
    // phone's route may leave it. Whether one manoeuvre's does has to stay the
    // same for HOLD_MS / 2; where, goes with the distance. A phone gives that
    // in steps, so the place is worked out when a new one comes and kept.
    _end(p, turn, metres, now) {
        const t = this.turn, id = turn && turn.projected ? [turn.kind, turn.dir, turn.exitAngle].join() : null;
        if (id !== t.id || metres !== t.metres) { t.id = id; t.metres = metres; t.at = p.s + metres; }
        const to = leaves(p.line, p.s, turn, Number.isFinite(metres) ? t.at - p.s : metres), next = to === null ? null : id;
        if ((to === null) === (t.cut === null) && (to === null || next === t.next)) {
            t.since = null;
            t.next = next;
            if (to !== null && Math.abs(to - t.cut) > 1) t.cut = to;
        } else if (t.since === null || next !== t.next) { t.since = now; t.next = next; }
        if (t.since !== null && (now - t.since >= HOLD_MS / 2 || this.share.at(now) === 0)) { t.cut = to; t.since = null; }
        return t.cut === null ? p.line.end : Math.min(p.line.end, t.cut);
    }
}
module.exports = { MapLine, Track, leaves, part, POINTS, STEP, BACK, MOVE, MORPH_MS, SEND_MS, HOLD_MS, PULL, SNAP };
