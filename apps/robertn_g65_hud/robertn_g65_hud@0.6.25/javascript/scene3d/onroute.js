// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Whether the map's likely path is on the phone's route. The G65 draws its
// road, and the route's ribbon on it, only while that is so (scene-spec Part C
// 6.1); else its plain straight lane. BMW's own route is the map's. A phone says
// no more than its next manoeuvre, so that is compared with the line of the
// likely path (roadahead030.js) once it is within LOOK metres, which is as far
// as the road is drawn: the side it turns to, or at a roundabout the exit's
// angle.
const { moved } = require('../roadahead030');
const RAD = Math.PI / 180;
// The line's direction from BEFORE metres before the manoeuvre to PAST after it
// (GENTLE for a fork, an exit or a slight turn) turns by TURN_OFF to the side the
// phone names, or by no more than that where it says straight on. Out of a
// roundabout it goes straight for OUT metres, within ROUND of its start, at the
// angle the phone gives, to within EXIT.
// Phones give the distance in steps of up to 50 m, seconds apart: a turn counts
// up to SHIFT metres before or after its place, and the road only does not go
// straight on where it bends over all of STRAIGHT.
const SHIFT = [0, -10, 10, -20, 20, -30, 30], STRAIGHT = [0, -10, 10, -20], ROUND_SHIFT = [0, -10, -20, -30];
const LOOK = 150, BEFORE = 15, PAST = 35, GENTLE = 70, TURN_OFF = 0.26, OUT = 15, ROUND = 130, EXIT = 0.45;
// Another answer has to stay the same for SETTLE_MS. Once off the route, the
// path is on it again when it goes another way than the wrong one, or the car
// has gone that way; NEAR metres before the manoeuvre the next one no longer
// says anything about it. A step or a distance that is missing says nothing either
// way. With no line for LOST_MS nothing is known, but for a manoeuvre the path was
// seen to miss as long as no other one is named. Another route starts anew.
const SETTLE_MS = 500, NEAR = 40, LOST_MS = 5000, SAME = 5, AGAIN = 30;

const turnBy = (a, b) => { const d = b - a; return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); };
// How far past a manoeuvre the way it leads shows.
const past = (turn) => turn.kind === 'roundabout' ? ROUND : turn.kind === 'branch' || /SLIGHT/.test(turn.dir) ? GENTLE : PAST;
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
// Whether the line takes the manoeuvre at its metre `at`: true, false, or null
// where not enough of it is known. Only a turn, a fork and a roundabout can
// lead off the likely path.
function takes(line, at, turn) {
    if (!turn || !turn.projected || !['turn', 'branch', 'roundabout'].includes(turn.kind)) return true;
    // The turn, left positive, from `from` to x.
    const h = (x, from) => -turnBy(line.heading(from), line.heading(x));
    if (turn.kind === 'roundabout') {
        if (!Number.isFinite(turn.exitAngle)) return false;
        const want = turnBy(turn.exitAngle * RAD, 0);
        for (const from of ROUND_SHIFT.map((d) => at + d - BEFORE)) for (let x = at + 15; x + OUT <= Math.min(line.end, at + ROUND); x += 5)
            if (Math.abs(turnBy(want, h(x, from))) < EXIT && Math.abs(h(x + OUT, x)) < 0.1 && (Math.abs(want) > 0.5 || round(line, from, x))) return true;
        return line.end < at + ROUND ? null : false;
    }
    if (line.end < at + past(turn)) return null;
    const by = (d) => h(at + d + past(turn), at + d - BEFORE);
    if (/STRAIGHT/.test(turn.dir)) return STRAIGHT.some((d) => Math.abs(by(d)) < TURN_OFF);
    const side = /LEFT/.test(turn.dir) ? 1 : /RIGHT/.test(turn.dir) ? -1 : 0;
    return !!side && SHIFT.some((d) => by(d) * side > TURN_OFF);
}
class OnRoute {
    constructor() { this.reset(); }
    // On the route until something says otherwise, which counts at once.
    reset() {
        this.route = null;                          // whose the manoeuvres are
        this.on = true;
        this.first = true;
        this.id = this.metres = this.at = null;     // the manoeuvre, its metres as last given and its place by them
        this.since = null;
        this.s = null;
        this.wrong = null;                          // a place on the wrong way, from the line's origin, `past` metres after the manoeuvre
        this.seen = null;
        this.asked = { line: null, at: null, id: null, is: null };
    }
    // takes(), worked out once for a line, a manoeuvre and its place.
    _takes(line, turn) {
        const a = this.asked;
        if (a.line !== line || a.at !== this.at || a.id !== this.id) this.asked = { line, at: this.at, id: this.id, is: takes(line, this.at, turn) };
        return this.asked.is;
    }
    // p: roadahead030.js profile(), or null; metres: to the manoeuvre, as the
    // phone gives it, in steps. Either and the turn may be missing for a while.
    update(p, turn, metres, now) {
        if (turn) {
            const route = turn.projected ? turn.routeEpoch || 0 : 'BMW';
            if (this.route !== null && route !== this.route) this.reset();
            this.route = route;
            if (!turn.projected) return this.on;
        }
        const given = !!turn && Number.isFinite(metres), id = turn ? [turn.kind, turn.dir, turn.exitAngle].join() : null;
        const next = given && (id !== this.id || metres > this.metres + AGAIN);
        if (!p) {
            if (this.wrong && !next) this.seen = now;
            else if (this.seen === null || now - this.seen > LOST_MS) this.reset();
            return this.on;
        }
        this.seen = now;
        // Its place is worked out when a new distance comes, and kept: also
        // where the line starts anew and its metres mean another place.
        if (this.s !== null && Math.abs(p.s - this.s) > AGAIN) this.at += p.s - this.s;
        this.s = p.s;
        if (next || (given && metres !== this.metres)) this.at = p.s + metres;
        if (next) this.since = null;
        const w = this.wrong;
        if (w) {
            const f = p.line.find(moved(w.place, w.origin, p.line.origin));
            // The path no longer goes that way, or the car has gone along it:
            // what is to be said of the next manoeuvre counts at once. Not
            // where the line ends short of it: more of it may come.
            if (!f || (f.off > SAME && f.s < p.line.end - 1) || f.s < p.s) this._set(null);
            // Passed, or as good as: what comes after says nothing about it.
            else if (next && p.s > f.s - w.past - NEAR) w.passed = true;
        }
        if (!given) {
            this.since = null;
            this.first = false;
            return this.on;
        }
        this.id = id;
        this.metres = metres;
        if (this.wrong && this.wrong.passed) return this.on;
        const is = this.at - p.s < LOOK ? this._takes(p.line, turn) : true;
        if (is === null || is === this.on) this.since = null;
        else {
            if (this.since === null) this.since = now;
            if (this.first || now - this.since >= SETTLE_MS) {
                const by = Math.min(past(turn), GENTLE);
                this._set(is ? null : { place: p.line.point(this.at + by), origin: p.line.origin, past: by, passed: false });
            }
        }
        if (is !== null) this.first = false;
        return this.on;
    }
    _set(wrong) {
        this.wrong = wrong;
        this.on = this.first = !wrong;
        this.since = null;
    }
}
module.exports = { OnRoute, takes, LOOK, SETTLE_MS, LOST_MS };
