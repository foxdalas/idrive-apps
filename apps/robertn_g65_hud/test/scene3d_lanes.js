// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Lanes that come and go on the 3D road (lanesweep.js): they sweep in and
// out from ahead, one taken back goes the way it came, a lane change leaves
// the road where it is, and the display gets rows, edges and front together.
const assert = require('assert');
const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
const { LaneSweep, MS, FAR, NEAR, TAPER, REST, NONE, place } = require('../package/javascript/scene3d/lanesweep');
const road3d = require('../package/javascript/scene3d/road');

const last = (keys) => keys[keys.length - 1];
const close = (a, b, why) => assert(Math.abs(a - b) < 1e-6, (why || '') + ' ' + a + ' for ' + b);

// The front's way: from the end of the road to behind the car, forwards.
close(place(0), FAR);
close(place(1), NEAR);
for (let u = .05; u <= 1; u += .05) assert(place(u) < place(u - .05));
assert.deepStrictEqual(REST, [NEAR, NEAR, TAPER]);

// The first road is there at once; a lane then comes from ahead in MS.
{
    const s = new LaneSweep();
    let o = s.update(0, 0, 0, 0);
    assert.deepStrictEqual([o.left, o.right, o.moving, o.keys.length], [0, 0, false, 1]);
    assert.strictEqual(s.update(0, 0, 0, 80), null, 'nothing new, nothing sent');
    o = s.update(1, 0, 0, 100);
    assert.deepStrictEqual([o.left, o.right, o.moving, o.edges], [1, 0, true, [1.75, 5.25, 1.75, 1.75]]);
    close(o.keys[0][1], FAR);
    close(last(o.keys)[1], NEAR);
    close(last(o.keys)[0], MS);
    assert(o.keys.every((k) => k[2] === last(o.keys)[2]), 'the other side stands still');
    assert.strictEqual(s.update(1, 0, 0, 500), null, 'not again while it runs');
    // Over: its edges settle, nothing jumps.
    o = s.update(1, 0, 0, 1200);
    assert.deepStrictEqual([o.moving, o.edges.slice(0, 2)], [false, [5.25, 5.25]]);
    assert.strictEqual(s.update(1, 0, 0, 1300), null);
    // It ends: the rows keep it until the change has passed the car.
    o = s.update(0, 0, 0, 2000);
    assert.deepStrictEqual([o.left, o.edges.slice(0, 2)], [1, [5.25, 1.75]]);
    o = s.update(0, 0, 0, 3100);
    assert.deepStrictEqual([o.left, o.edges.slice(0, 2)], [0, [1.75, 1.75]]);
}
// Taken back half way: back from where it is, in the time it took.
{
    const s = new LaneSweep();
    s.update(0, 0, 0, 0);
    const go = s.update(0, 1, 0, 100), at = go.keys.find((k) => k[0] >= 400), back = s.update(0, 0, 0, 100 + at[0]);
    close(back.keys[0][2], at[2], 'no jump');
    close(last(back.keys)[2], FAR);
    assert(last(back.keys)[0] < MS / 2);
    assert.deepStrictEqual(back.edges, go.edges);
    assert.deepStrictEqual(s.update(0, 0, 0, 2000).edges.slice(2), [1.75, 1.75]);
}
// Into the left lane, the old one still beside: the same road, no sweep.
{
    const s = new LaneSweep();
    s.update(1, 0, 0, 0);
    let o = s.update(0, 1, 1, 100);
    assert.deepStrictEqual([o.left, o.right, o.moving, o.edges], [0, 1, false, [1.75, 1.75, 5.25, 5.25]]);
    // Back, and the lane left is not reported any more: it ends ahead.
    o = s.update(0, 0, -1, 200);
    assert.deepStrictEqual([o.left, o.right, o.moving, o.edges], [1, 0, true, [5.25, 1.75, 1.75, 1.75]]);
}
// Without a clock lanes come and go at once.
{
    const s = new LaneSweep();
    s.update(0, 0, 0);
    assert.strictEqual(s.update(1, 1, 0).moving, false);
}
// The road: every lane during a sweep has rows, in pieces short enough.
const view = (lane, sides, offset) => ({ lane, width: 3, sign: 1, offset: offset || 0, sides: sides.map(([id, left]) => ({ id, center: left * 3, width: 3 })) });
{
    const d = new DynamicRoad({ hit() {} });
    let o = d.update(view(1, []), null, null, 0);
    assert.strictEqual(o.model.lanes.length, 1);
    assert.strictEqual(o.model.lanes[0].left.length, 2, 'no more pieces than a still road needs');
    o = d.update(view(1, [[4, 1]]), null, null, 100);
    assert(o.sweep && o.model.lanes.length === 2 && o.model.lanes[0].left.length > 10);
    o = d.update(view(1, []), null, null, 2000);
    assert.strictEqual(o.model, undefined, 'the lane stays in the rows while it ends');
    assert.strictEqual(d.update(view(1, []), null, null, 3100).model.lanes.length, 1);
    // A lane change: the pose goes on from the same place on the road.
    d.update(view(1, [[4, 1]], -1.2), null, null, 5000);
    const p = d.update(view(4, [[1, -1]], 1.5), null, null, 5080).pose;
    close(p.keys[0][2], -(1.4 - 3.5));
    // The road gone and back: it is there at once.
    d.update(null);
    assert.strictEqual(d.update(view(4, []), null, null, 9000).sweep.keys.length, 1);
}
assert.deepStrictEqual(NONE.map((v) => v > 1000), [true, true, true, true]);
for (const e of road3d.ELEMENTS) if (/u_front/.test(e.vs)) assert(/u_edge/.test(e.vs) && /inLanes\(/.test(e.vs), e.key);
console.log('scene3d_lanes ok');
