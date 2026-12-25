// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The type of the ego lane's lines for the dynamic road (dynamic.js), from
// what the camera saw (lines030.js).
//
// The G65 has the type from its map: a boundary keeps it for as long as it
// runs. The camera loses a line for a moment (a worn patch, a car over it),
// but it had seen it `length` metres ahead: the type stays until the car
// has driven those metres, and a line nobody sees any more goes back to
// UNKNOWN, which paints nothing. Standing still loses nothing.
//
// A type is taken once two messages in a row agree. A line that jumps
// sideways by more than JUMP is another line (a lane change): both sides
// start again.
const AGREE = 2, JUMP = 1.5, SPEED_MAX = 70, STEP_MAX = 1000;
const SIDES = ['left', 'right', 'nextLeft', 'nextRight'];
const side = () => ({ type: 'UNKNOWN', metres: 0, y: null, cand: null, n: 0 });

class LaneLines {
    constructor() { this.reset(); }
    reset() {
        this.at = null;
        this.last = null;
        this.speed = 0;
        this.sides = { left: side(), right: side(), nextLeft: side(), nextRight: side() };
    }
    // seen: the newest message's lines ({ at, left, ... }) or null; speed:
    // m/s, null while unknown (the last one counts on). Returns the types
    // { left, right, nextLeft, nextRight }.
    update(seen, speed, now) {
        if (Number.isFinite(speed)) this.speed = Math.min(SPEED_MAX, Math.abs(speed));
        const dt = this.last === null ? 0 : Math.max(0, Math.min(STEP_MAX, now - this.last));
        this.last = now;
        for (const n of SIDES) {
            const s = this.sides[n];
            s.metres -= this.speed * dt / 1000;
            if (s.metres <= 0) this.sides[n] = Object.assign(side(), { cand: s.cand, n: s.n, y: s.y });
        }
        if (seen && seen.at !== this.at) {
            this.at = seen.at;
            this._take(seen);
        }
        const out = {};
        for (const n of SIDES) out[n] = this.sides[n].type;
        return out;
    }
    _take(seen) {
        const jumped = (n) => { const s = this.sides[n], l = seen[n]; return !!l && s.y !== null && Math.abs(l.y - s.y) > JUMP; };
        if (jumped('left') || jumped('right')) for (const n of SIDES) this.sides[n] = side();
        for (const n of SIDES) {
            const l = seen[n];
            let s = this.sides[n];
            if (!l) { s.cand = null; s.n = 0; s.y = null; continue; }
            // Another line on that side beyond the ego lane's own.
            if (jumped(n)) s = this.sides[n] = side();
            s.y = l.y;
            // Seen, its type not said: what is held of it runs on.
            if (l.type === null) { s.cand = null; s.n = 0; } else if (l.type === s.cand) s.n++;
            else { s.cand = l.type; s.n = 1; }
            if (s.n >= AGREE) s.type = s.cand;
            if (s.type !== 'UNKNOWN') s.metres = Math.max(s.metres, l.length);
        }
    }
}
module.exports = { LaneLines, AGREE, JUMP };
