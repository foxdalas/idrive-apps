// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 ego-pose filter, the dynamic road from SichtAbsicht, the
// RoadOutputAssistedDrivingView decoder and its 030 gaps, and how often
// recorded drives make the head unit send road rows and pose keys.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EgoPose, WEIGHTS } = require('../package/javascript/scene3d/egopose');
const { DynamicRoad, lanesOf } = require('../package/javascript/scene3d/dynamic');
const { Pad030, COORD } = require('../package/javascript/scene3d/pad030');
const { Gaps } = require('../package/javascript/scene3d/gaps');
const road = require('../package/javascript/scene3d/road');
const { Traffic030 } = require('../package/javascript/traffic030');
const { decode } = require('../tools/replay-road');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), a + ' vs ' + b);
const lines = [];
const log = { info: (m) => lines.push(m), warn: (m) => lines.push(m) };

// Stage A on a straight path: 0.8 d0 + 0.2 d (d0 = 20 m/s × 80 ms).
const straightPath = [[-100, 0], [500, 0]];
let p = new EgoPose();
let r = p.update({ x: 0, y: 0, heading: 0, speed: 20, source: 'HIGH', path: straightPath, pathId: 1 });
near(r.pose[0], 3 + 0.7 * 20);                 // look-ahead 3 + 0.7 v
assert.strictEqual(r.keys, null);              // HIGH: no interpolation
r = p.update({ x: 10, y: 0, heading: 0, speed: 20, source: 'HIGH', path: straightPath, pathId: 1 });
near(r.pose[0], 0.8 * 1.6 + 0.2 * 10 + 17);
r = p.update({ x: 200, y: 0, heading: 0, speed: 20, source: 'HIGH', path: straightPath, pathId: 1 });
near(r.pose[0], 200 + 17);                     // diverged by > 50: measured
// The chord heading on a 45° path, ±clamp(v, 10, 30) around the point.
p = new EgoPose();
r = p.update({ x: 0, y: 0, heading: 0, speed: 5, source: 'HIGH', path: [[-50, -50], [100, 100]], pathId: 2 });
near(r.pose[2], 45, 1e-9);
// LOW: residual weights 1, .67, .34, .01, 0 over 100 ms, heading wrapped.
p = new EgoPose();
p.update({ x: 0, y: 0, heading: 179, source: 'LOW' });
r = p.update({ x: 0, y: 2, heading: -179, source: 'LOW' });
assert.deepStrictEqual(r.keys.map((k) => k[0]), WEIGHTS.map((w) => w[0]));
near(r.keys[0][2], 0); near(r.keys[1][2], 2 - 0.67 * 2); near(r.keys[4][2], 2);
near(r.keys[0][3], -181); near(r.keys[4][3], -179);
assert.strictEqual(p.update({ x: 0, y: 2.05, heading: -179, source: 'LOW' }).keys, null);   // < 0.1
assert.strictEqual(p.update({ x: 0, y: 150, heading: -179, source: 'LOW' }).keys, null);    // > 100
p = new EgoPose();
p.update({ x: 0, y: 0, heading: 0, speed: 0, source: 'LOW', path: straightPath, pathId: 1 });
assert.strictEqual(p.update({ x: 0, y: 5, heading: 0, source: 'LOW', path: null }).keys, null); // MPP gone

// SichtAbsicht view → lanes in the ego lane frame (left positive once
// the sign is known), the road model, the pose.
const view = { width: 3.52, sign: -1, offset: 0.3, sides: [{ id: 2, center: -3.4, width: 3.3 }], cars: [] };
assert.deepStrictEqual(lanesOf(view).map((l) => [l.centre, l.width]), [[3.4, 3.3], [0, 3.5]].map((a) => a.map((v) => Math.round(v / 0.05) * 0.05)));
assert.deepStrictEqual(lanesOf(Object.assign({}, view, { sign: 0 })).length, 1);
const gaps = new Gaps(log);
const dyn = new DynamicRoad(gaps);
let u = dyn.update(view);
const rows = road.build(u.model);
assert.deepStrictEqual([rows.lanes.length, rows.markings.length, rows.highlight.length, rows.ramps.length], [4, 6, 0, 0]);
assert.strictEqual(rows.markings[0][9] % 100, road.MARK.Unknown);
assert.deepStrictEqual(u.pose.pose, [0, 0.3, -0]);   // lane centre 0.3 m left of the ego
assert.strictEqual(u.pose.keys, null);
assert.deepStrictEqual(dyn.update(Object.assign({}, view, { width: 3.51 })), {});      // nothing moved
u = dyn.update(Object.assign({}, view, { offset: 0.6 }));
assert.ok(!u.model && u.pose.keys, 'an offset move streams pose keys only');
near(u.pose.keys[0][2], 0.3); near(u.pose.keys[4][2], 0.6);
assert.ok(lines.filter((l) => /030 gap: road: SichtAbsicht has no boundary type/.test(l)).length === 1, 'each gap once');

// RoadOutputAssistedDrivingView: centre lines in metres; Coordinate
// fields uncalibrated (COORD null): logged raw a few times, not drawn.
assert.strictEqual(COORD, null);
const pad = new Pad030(gaps, log);
const pt = (x, y) => ({ x: { mean: x, std_dev: 0 }, y: { mean: y, std_dev: 0 }, heading: { mean: 0 }, curvature: { mean: 0 } });
const seg = { eventDataQualifier: 0, data: { egoVehicleLaneSegmentIndex: 0, laneSegments: [{ isPartOfMpp: true,
    centerline: [pt(0, 0), pt(50, 1)], leftLaneBoundaryIndex: 0, rightLaneBoundaryIndex: 1 }],
laneBoundaries: [{ boundaryGeometry: [{ x: 32768, y: 32800 }] }, { boundaryGeometry: [] }] } };
for (let i = 0; i < 5; ++i) {
    const o = pad.segments(seg);
    assert.deepStrictEqual(o.egoPath, [[0, 0], [50, 1]]);
    assert.strictEqual(o.model, null);
}
assert.strictEqual(pad.position({ eventDataQualifier: 0, newPosition: { posX: 1, posY: 2, heading: 0.1 } }), null);
assert.strictEqual(lines.filter((l) => /pad030 raw/.test(l)).length, 3);
assert.strictEqual(lines.filter((l) => /Coordinate \(UInt16\) has no known scale/.test(l)).length, 1);

// Recorded drives: rows are re-sent only when lanes change, the pose at
// most once per SichtAbsicht sample.
const drives = [];
for (const line of fs.readFileSync(path.join(__dirname, 'playout030.log'), 'utf8').split('\n')) {
    if (line.startsWith('# drive')) drives.push([]);
    const m = /G65 road16 ([0-9,;-]+)$/.exec(line);
    if (m && drives.length) for (const row of m[1].split(';')) drives[drives.length - 1].push(decode(row));
}
for (const rowsOf of drives) {
    let now = 0, samples = 0, models = 0, poses = 0;
    const t = new Traffic030(() => now), d = new DynamicRoad(new Gaps(null));
    t.enable(true);
    for (const row of rowsOf) {
        now = row.at;
        if (row.scene) { t.push(row.scene); samples++; } else t.clear(row.reason);
        const v = t.view(false, true);
        const o = d.update(v && v.alpha > 0 ? v : null);
        if (o.model) models++;
        if (o.pose) poses++;
    }
    if (process.env.G65_STATS) console.log('drive: samples', samples, 'road rebuilds', models, 'pose sends', poses, 'span s', ((rowsOf[rowsOf.length - 1].at - rowsOf[0].at) / 1000).toFixed(1));
    assert.ok(samples > 50);
    assert.ok(poses <= samples, poses + ' pose sends for ' + samples + ' samples');
    assert.ok(models <= samples / 4, models + ' road rebuilds for ' + samples + ' samples');
}
console.log('scene3d_dynamic ok');
