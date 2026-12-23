// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's panel swap: one 500 ms animation in which the old arrow
// leaves diagonally (28 px right, 57 px down) growing to 1.333 scale
// while the new one comes in from 21 px left at 0.75 scale. Every new
// step gets the same 500 ms, near or far from the turn.
const assert = require('assert');
const motion = require('../package/javascript/motion030');
assert.strictEqual(motion.ENTER, 500);
assert.deepStrictEqual(motion.EXIT_TO, { x: 28, y: 57, scale: 4 / 3 });
for (const [near, urgent] of [[false, false], [true, false], [true, true]])
    assert.strictEqual(motion.duration(true, near, urgent), 500, 'one duration ' + near + urgent);
assert.deepStrictEqual(motion.tracks().map((t) => [t.property, t.keys[0], t.keys[t.keys.length - 1]]), [
    ['translate', [0, -21, -10, 0], [500, 0, 0, 0]], ['scale', [0, .75, .75, 1], [500, 1, 1, 1]]
]);
// A single white square in the icon cell, centred on (46,48).
function square(size) {
    const d = Buffer.alloc(320 * 96 * 4);
    for (let y = 48 - size / 2; y < 48 + size / 2; ++y) for (let x = 46 - size / 2; x < 46 + size / 2; ++x)
        d.fill(255, (y * 320 + x) * 4, (y * 320 + x + 1) * 4);
    return d;
}
function centroid(f) {
    let n = 0, sx = 0, sy = 0, lo = 96, hi = -1;
    for (let y = 0; y < 96; ++y) for (let x = 0; x < 82; ++x) {
        const a = f[(y * 320 + x) * 4 + 3];
        if (a) { n += a; sx += a * x; sy += a * y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    }
    return { n, x: sx / n, y: sy / n, rows: hi - lo + 1 };
}
const blank = Buffer.alloc(320 * 96 * 4), old = square(20);
const start = centroid(motion.handoff(old, blank, 0)), mid = centroid(motion.handoff(old, blank, 150));
// It moves right and down, about 2:1 down, and grows.
assert(mid.x - start.x > 6 && mid.y - start.y > 13, JSON.stringify([start, mid]));
assert(Math.abs((mid.y - start.y) / (mid.x - start.x) - 57 / 28) < .3);
assert(mid.rows > start.rows, 'the old arrow grows');
// Both arrows share the 500 ms: the old one is gone by the end.
assert.strictEqual(centroid(motion.handoff(old, blank, 499)).n < start.n / 50, true);
assert(motion.handoff(old, square(10), 500).equals(square(10)));
// The new one starts left of its place.
const enter = centroid(motion.handoff(blank, square(20), 0));
assert(enter.x < 46 - 15 && enter.rows < 20, JSON.stringify(enter));
console.log('PASS one 500 ms swap: the old arrow leaves diagonally at up to 1.333x while the new one enters');
