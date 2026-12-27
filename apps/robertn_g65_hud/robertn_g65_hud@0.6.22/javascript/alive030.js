// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The alive counters of SpeedAcceleration: 0 to 14 and round again. With so
// few values a step says little: a few old messages said over and over go
// "forward" as well, the last to the first past 14. What tells them apart
// is how many messages a round takes. Fourteen or fewer different ones
// never make a whole round in single steps, and eight or fewer pass a round
// at least every eighth message.
const ROUND = 15, WINDOW = 8, GAP_MS = 1000;
class Alive {
    constructor() { this.clear(); }
    clear() {
        this.last = null;
        this.at = 0;
        this.single = 0;    // single steps in a row
        this.steps = [];
    }
    // The counter of a message. True when it moved within GAP_MS.
    take(n, now) {
        if (!Number.isInteger(n) || n < 0 || n >= ROUND) { this.clear(); return false; }
        const age = now - this.at;
        if (this.last === null || !(age >= 0 && age < GAP_MS)) {
            this.clear();
            this.last = n;
            this.at = now;
            return false;
        }
        const step = (n - this.last + ROUND) % ROUND;
        if (!step) return false;
        this.last = n;
        this.at = now;
        this.single = step === 1 ? this.single + 1 : 0;
        this.steps.push(step);
        if (this.steps.length > WINDOW) this.steps.shift();
        return true;
    }
    // A whole round without one missing: nothing old can look like it, and
    // a lost message costs a round.
    get proven() { return this.single >= ROUND; }
    // Good enough for a picture: some may be lost.
    get running() { return this.steps.length === WINDOW && this.steps.reduce((a, b) => a + b, 0) < ROUND; }
}
module.exports = { Alive, ROUND, WINDOW };
