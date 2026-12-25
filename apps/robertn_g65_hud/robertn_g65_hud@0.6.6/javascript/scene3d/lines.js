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
// A type is taken once two messages in a row agree, no more than GAP_MS
// apart, and only such agreement on the type that is held renews its
// metres: a line whose type is not said, or said differently, lets it run
// out. A line that jumps sideways by more than JUMP from where it was last
// seen is another line (a lane change): both sides start again.
//
// A message counts only within FRESH_MS of its arrival and once. The last
// known speed stands in for an unknown one for BLIND_MS; then how far the
// car has driven is anyone's guess, a standstill's too, and the lines go.
const AGREE = 2, JUMP = 1.5, SPEED_MAX = 70, GAP_MS = 400, FRESH_MS = 400, BLIND_MS = 2000;
const SIDES = ['left', 'right', 'nextLeft', 'nextRight'];
const side = () => ({ type: 'UNKNOWN', metres: 0, y: null, cand: null, n: 0 });

class LaneLines {
    constructor() { this.reset(); }
    reset() {
        this.at = null;
        this.last = null;
        this.speed = 0;
        this.blind = 0;
        this.sides = { left: side(), right: side(), nextLeft: side(), nextRight: side() };
    }
    // The metres driven since the last call, rather too many than too few:
    // over a gap the faster of the speeds at its ends. While the speed is
    // unknown the last one counts on; known again and higher, it counts
    // for that time too.
    _driven(speed, now) {
        const dt = this.last === null ? 0 : Math.max(0, now - this.last), before = this.speed;
        this.last = now;
        if (!Number.isFinite(speed)) {
            this.blind += dt;
            return before * dt / 1000;
        }
        this.speed = Math.min(SPEED_MAX, Math.abs(speed));
        const more = Math.max(0, this.speed - before) * this.blind;
        this.blind = 0;
        return (Math.max(before, this.speed) * dt + more) / 1000;
    }
    // seen: the newest message's lines ({ at, left, ... }) or null; speed:
    // m/s, or null while unknown. Returns the types { left, right,
    // nextLeft, nextRight }.
    update(seen, speed, now) {
        const metres = this._driven(speed, now);
        for (const n of SIDES) {
            const s = this.sides[n];
            s.metres = Math.max(0, s.metres - metres);
            if (this.blind > BLIND_MS) { s.metres = 0; this._doubt(s); }
            if (!s.metres) s.type = 'UNKNOWN';
        }
        if (seen && (this.at === null || seen.at > this.at) && now >= seen.at && now - seen.at <= FRESH_MS && this.blind <= BLIND_MS) {
            if (this.at !== null && seen.at - this.at > GAP_MS) for (const n of SIDES) this._doubt(this.sides[n]);
            this.at = seen.at;
            this._take(seen);
        }
        const out = {};
        for (const n of SIDES) out[n] = this.sides[n].type;
        return out;
    }
    // What was said so far no longer counts towards an agreement.
    _doubt(s) { s.cand = null; s.n = 0; }
    _take(seen) {
        const jumped = (n) => { const s = this.sides[n], l = seen[n]; return !!l && s.y !== null && Math.abs(l.y - s.y) > JUMP; };
        if (jumped('left') || jumped('right')) for (const n of SIDES) this.sides[n] = side();
        for (const n of SIDES) {
            const l = seen[n];
            // Not seen: its place is kept, to know it from another line.
            if (!l) { this._doubt(this.sides[n]); continue; }
            // Another line on that side beyond the ego lane's own.
            if (jumped(n)) this.sides[n] = side();
            const s = this.sides[n];
            s.y = l.y;
            if (l.type === null) { this._doubt(s); continue; }
            s.n = l.type === s.cand ? s.n + 1 : 1;
            s.cand = l.type;
            if (s.n < AGREE) continue;
            s.metres = s.type === s.cand ? Math.max(s.metres, l.length) : l.length;
            s.type = s.cand;
        }
    }
}
module.exports = { LaneLines, AGREE, JUMP, FRESH_MS, BLIND_MS };
