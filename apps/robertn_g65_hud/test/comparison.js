// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The geometry tab is an independently timed reconstruction. These are
// the numeric targets for the first panel, with and without a successor.
const assert = require('assert');
const { donorPose, rowSample } = require('../tools/motion');
const pose = t => donorPose(t, 500, 4800, 500, 6800, 7500);
assert.deepStrictEqual(pose(500).incoming, [0, -21, -43, .75]);
assert.deepStrictEqual(pose(750).incoming, [.5, -10.5, -21.5, .875]);
assert.deepStrictEqual(pose(4800).outgoing, [1, 0, 0, 1]);
assert.deepStrictEqual(pose(5050).outgoing, [.5, 14, 28.5, 7 / 6]);
assert.deepStrictEqual(pose(5050).incoming, pose(750).incoming);
assert.deepStrictEqual(pose(5300).outgoing, [0, 28, 57, 4 / 3]);
assert.strictEqual(pose(7750).incoming[0], .5);
assert.strictEqual(pose(8000).incoming[0], 0);
for (let t = 0; t <= 8200; t += 10) {
    const p = pose(t);
    const [main, donor] = rowSample(t, 4800, p.laneAlpha, p.laneAlpha);
    if (t >= 4600 && t < 5300) assert(main === 0 && donor === 0);
    if (t >= 4800 && t <= 5300) assert(Math.abs(p.incoming[0] + p.outgoing[0] - 1) < 1e-8);
    if (t >= 1500 && t < 6800) assert.strictEqual(p.laneAlpha, 1);
    assert([main, donor, p.incoming[0], p.outgoing[0], p.laneAlpha].every(a => a >= 0 && a <= 1));
}
assert.deepStrictEqual(rowSample(4350, 4800, 1, 1), [0, .5]);
assert.deepStrictEqual(rowSample(5800, 4800, 1, 1), [128 / 255, .5]);
assert.strictEqual(pose(7050).laneAlpha, .5);
console.log('PASS donor entrance, simultaneous exit, final fade and two lane event schedules');
