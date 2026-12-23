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
    ['translate', [0, -21, -43, 0], [500, 0, 0, 0]], ['scale', [0, .75, .75, 1], [500, 1, 1, 1]]
]);
// A single white square in the primary panel's icon cell (7,7) 52 x 52.
const G65 = require('../package/javascript/g65030');
const W = G65.TURN.w, H = G65.TURN.h, P = G65.PRIMARY, CX = P.x + 33, CY = P.y + 33;
function square(size) {
    const d = Buffer.alloc(W * H * 4);
    for (let y = CY - size / 2; y < CY + size / 2; ++y) for (let x = CX - size / 2; x < CX + size / 2; ++x)
        d.fill(255, (y * W + x) * 4, (y * W + x + 1) * 4);
    return d;
}
function centroid(f) {
    let n = 0, sx = 0, sy = 0, lo = H, hi = -1;
    for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
        const a = f[(y * W + x) * 4 + 3];
        if (a) { n += a; sx += a * x; sy += a * y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    }
    return { n, x: sx / n, y: sy / n, rows: hi - lo + 1 };
}
const blank = Buffer.alloc(W * H * 4), old = square(20);
const start = centroid(motion.handoff(old, blank, 0)), mid = centroid(motion.handoff(old, blank, 150));
// It moves right and down, about 2:1 down, and grows (about the panel's corner).
assert(mid.x - start.x > 6 && mid.y - start.y > 13, JSON.stringify([start, mid]));
assert(Math.abs((mid.y - start.y) / (mid.x - start.x) - (57 + 33 * (1 / 3)) / (28 + 33 * (1 / 3))) < .4, JSON.stringify([start, mid]));
assert(mid.rows > start.rows, 'the old arrow grows');
// Both share the 500 ms: the old one is gone by the end.
assert.strictEqual(centroid(motion.handoff(old, blank, 499)).n < start.n / 50, true);
assert(motion.handoff(old, square(10), 500).equals(square(10)));
// The new one starts at the secondary panel's place, at 0.75.
const enter = centroid(motion.handoff(blank, square(20), 0));
assert(Math.abs(enter.x - (P.x - 21 + 33 * .75)) < 1.5 && Math.abs(enter.y - (P.y - 43 + 33 * .75)) < 1.5 && enter.rows <= 16, JSON.stringify(enter));
console.log('PASS one 500 ms swap: the old panel leaves diagonally at up to 1.333x while the new one enters from the secondary place');
