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
// phone names, or by no more than that where it says straight on. Of a
// roundabout, the way the line leaves it is compared with the angle the phone
// gives (exitOf): phones round it to the likes of 0 and 180, so only another exit
// altogether, more than EXIT off, is off the route.
// Phones give the distance in steps of up to 50 m, seconds apart: a turn counts
// up to SHIFT metres before or after its place, and the road only does not go
// straight on where it bends over all of STRAIGHT.
const SHIFT = [0, -10, 10, -20, 20, -30, 30], STRAIGHT = [0, -10, 10, -20];
const LOOK = 150, BEFORE = 15, PAST = 35, GENTLE = 70, TURN_OFF = 0.26, ROUND = 130, EXIT = 1;
// The roundabout: looked for from RING_FROM metres before its place, begun within
// RING_IN after it, over by RING_MOST. A way round bends by RING_BEND a metre at
// least and RING_LEAST in all; the way out is over within RING_OUT.
const RING_FROM = 25, RING_IN = 45, RING_MOST = 330, RING_BEND = 1 / 50, RING_LEAST = 0.4, RING_FLAT = 16, RING_OUT = 24;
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
// Which way the line leaves the roundabout at its metre `at`, left positive from
// the way it came; null where not enough of it is known, NaN where the line
// ends in the ring. The way round is the
// first long bend against the way in: to the left where one drives on the right.
// The road out bends the other way again; what it does after that is its own.
function exitOf(line, at, side) {
    const sign = side === 'left' ? -1 : 1, a = at - RING_FROM, from = line.heading(a), out = Math.min(line.end, at + RING_MOST);
    const h = (x) => -sign * turnBy(from, line.heading(x));
    let was = h(a), turned = was, best = was, bent = null, last = null, low = was;
    for (let x = a + 2; x <= out; x += 2) {
        // Added up, so that a way back is not taken for one the other way.
        const now = h(x), d = turnBy(was, now), next = turned + d;
        was = now;
        if (last === null) {
            // The way in, up to where it begins to go round; the map's ring has
            // straight pieces up to RING_FLAT long.
            if (d > RING_BEND * 2) {
                if (bent === null) best = turned;
                bent = x;
            } else if (bent !== null && (d < -RING_BEND * 2 || x - bent > RING_FLAT)) {
                if (turned - best > RING_LEAST) { last = bent; low = turned; }
                bent = null;
            }
            if (last === null && bent === null) {
                if (x > at + RING_IN) return sign * low;
                low = Math.min(low, next);
            }
        }
        if (last !== null) {
            if (x > last + RING_OUT || next > low + 0.02) return sign * low;
            low = Math.min(low, next);
        }
        turned = next;
    }
    return last !== null || (bent !== null && turned - best > RING_LEAST) ? NaN : null;
}
// Whether the line takes the manoeuvre at its metre `at`: true, false, or null
// where not enough of it is known. Only a turn, a fork and a roundabout can
// lead off the likely path.
// p: roadahead030.js profile(), what it says of a roundabout, or missing.
function takes(line, at, turn, p) {
    if (!turn || !turn.projected || !['turn', 'branch', 'roundabout'].includes(turn.kind)) return true;
    // The line is led the phone's way already.
    if (p && p.exit) return true;
    // The turn, left positive, from `from` to x.
    const h = (x, from) => -turnBy(line.heading(from), line.heading(x));
    if (turn.kind === 'roundabout') {
        if (!Number.isFinite(turn.exitAngle)) return false;
        const is = exitOf(line, at, turn.side);
        // All of the path, and it does not come out again.
        if (is !== is) return p && p.whole ? false : null;
        return is === null ? null : Math.abs(turnBy(is, turnBy(turn.exitAngle * RAD, 0))) < EXIT;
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
        this.fine = true;
        this.loop = false;                          // it goes round a roundabout, the exit not known
        this.first = true;
        this.id = this.metres = this.at = null;     // the manoeuvre, its metres as last given and its place by them
        this.since = null;
        this.s = null;
        this.wrong = null;                          // a place on the wrong way, from the line's origin, `past` metres after the manoeuvre
        this.seen = null;
        this.asked = { line: null, at: null, id: null, exit: null, is: null };
    }
    get on() { return this.fine && !this.loop; }
    // takes(), worked out once for a line, a manoeuvre and its place.
    _takes(p, turn) {
        const a = this.asked, line = p.line, exit = [p.exit, p.whole].join();
        if (a.line !== line || a.at !== this.at || a.id !== this.id || a.exit !== exit) this.asked = { line, at: this.at, id: this.id, exit, is: takes(line, this.at, turn, p) };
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
        // Nobody drives round and round. Over once the path is known to go elsewhere.
        if (Number.isFinite(p.loop)) this.loop = p.loop - p.s < LOOK;
        else if (p.exit || p.whole !== false) this.loop = false;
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
        const is = this.at - p.s < LOOK ? this._takes(p, turn) : true;
        if (is === null || is === this.fine) this.since = null;
        else {
            if (this.since === null) this.since = now;
            if (this.first || now - this.since >= SETTLE_MS) {
                // Not past the line's end: it would be on no line then.
                const by = Math.min(past(turn), GENTLE, Math.max(0, p.line.end - 1 - this.at));
                this._set(is ? null : { place: p.line.point(this.at + by), origin: p.line.origin, past: by, passed: false });
            }
        }
        if (is !== null) this.first = false;
        return this.on;
    }
    _set(wrong) {
        this.wrong = wrong;
        this.fine = this.first = !wrong;
        this.since = null;
    }
}
module.exports = { OnRoute, takes, LOOK, SETTLE_MS, LOST_MS };
