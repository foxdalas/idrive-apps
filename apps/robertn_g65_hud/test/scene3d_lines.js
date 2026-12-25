// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The ego lane's painted lines: from a LaneBoundaries message as the car
// sent it on the drive of 25 Dec 2026 (its masks, degrees, places) to the
// marking the road draws; how long a type is held; the double lines' sides;
// and the dashes that come with the road.
const assert = require('assert');
const G = require('../package/javascript/geometry030');
const L = require('../package/javascript/lines030');
const { LaneLines } = require('../package/javascript/scene3d/lines');
const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
const { Gaps } = require('../package/javascript/scene3d/gaps');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const road = require('../package/javascript/scene3d/road');
const { recorder } = require('../tools/preview3d');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), a + ' vs ' + b);
let tick = 100;
const entry = (x, y, angle, k, length, o) => Object.assign({ laneBoundaryInvalidFlags: 254, modelQualifier: 0,
    pointSegment1: { commonPoint2DInvalidFlags: 252, x, y }, baseSegment1: { commonClothoidBaseInvalidFlags: 252, angle, curvature: k },
    parametersSegment1: { commonClothoidParametersInvalidFlags: 252, curvatureChange: 0, validLength: length } }, o);
const props = (type) => ({ laneBoundaryPropertiesInvalidFlags: 254, typeInfo: { laneBoundaryTypeInfoInvalidFlags: 252, type } });
const message = (list, types) => ({ counter: ++tick, timestamp: tick * 50, eventDataQualifier: 0, extendedQualifier: 0,
    laneBoundaryFront: list, laneBoundaryPropertiesFront: types.map(props) });

// 1. The masks, member by member. -------------------------------------------
for (const [name, good, bad] of [['pair', [0, 252], [1, 2, 3, 4, 253, 254, 255, 124]], ['segment', [0, 240], [1, 8, 16, 241, 248, 255]],
    ['line', [0, 254, 248, 250, 6], [1, 8, 249, 255, 128]]]) {
    for (const m of good) assert.strictEqual(L.flags[name](m), true, name + ' ' + m);
    for (const m of bad.concat([-1, 256, 0.5, '252', null, undefined])) assert.strictEqual(L.flags[name](m), false, name + ' ' + m);
}

// 2. A message of the drive: four lines, each at its place. -------------------
const drive = [entry(0, 1.29, 1.4551, 0.004717, 51.9), entry(8.69, -1.43, 3.9161, -0.005338, 39.9),
    entry(14.93, 5.32, 5.4949, -0.002388, 36.9), entry(0, -5.1, 0, 0, 30)];
let r = G.inspect(2, message(drive, [1, 2, 'DASHED', 255]));
assert.deepStrictEqual(['left', 'right', 'nextLeft', 'nextRight'].map((n) => r.lines[n].type), ['DASHED', 'SOLID', 'DASHED', null]);
near(r.lines.left.y, 1.29);
// It starts 8.7 m ahead: beside the car it is where LaneBoundariesLegacy had it (-2.2 m).
near(r.lines.right.y, -2.2, 0.03);
assert.strictEqual(r.lines.left.length, 51.9);
// Not filled, flagged, far ahead or without a place: no line.
r = G.inspect(2, message([drive[0], entry(0, -1.7, 0, 0, 40, { laneBoundaryInvalidFlags: 255 }), entry(30, -1.7, 0, 0, 40), null], [2, 2, 2, 2]));
assert.deepStrictEqual([r.lines.left.type, r.lines.right], ['SOLID', null]);
r = G.inspect(2, message([entry(0, 1.7, 0, 0, 40, { modelQualifier: 2 }), entry(0, -1.7, 0, 0, 40)], []));
assert.deepStrictEqual([r.lines.left, r.lines.right.type], [null, null]);

// What the car says is not there is not drawn; what it leaves unsaid
// (the status, on a car nobody has read it from) is no such statement.
const said = (o, t, len) => { const m = message([entry(0, 1.7, 0, 0.005, len || 40, o), entry(0, -1.7, 0, 0.005, 40)], [2, 1]);
    Object.assign(m.laneBoundaryPropertiesFront[0].typeInfo, t); return G.inspect(2, m); };
for (const o of [{}, { statusMeasurement: 255 }, { statusMeasurement: 2, existenceProbability: 0.4 }, { existenceProbability: 40 }])
    assert.deepStrictEqual([said(o).lines.left.type, said(o).shape.k], ['SOLID', 0.005], JSON.stringify(o));
r = said({ existenceProbability: 0 });
assert.deepStrictEqual([r.lines.left, r.lines.right.type, r.shape], [null, 'DASHED', undefined]);
assert.strictEqual(said({ laneBoundaryInvalidFlags: 255, existenceProbability: 0 }).lines.left, null);
assert.strictEqual(said({}, { existenceProbability: 0 }).lines.left.type, null, 'a line, its type not there');
assert.strictEqual(said({}, { laneBoundaryTypeInfoInvalidFlags: 255, existenceProbability: 0 }).lines.left.type, 'SOLID');
for (const s of [4, 5, 'ELEMENT_PREDICTED']) assert.deepStrictEqual([said({ statusMeasurement: s }).lines.left.type, said({ statusMeasurement: s }).lines.left.y], [null, 1.7]);
for (const len of [1e20, 1001, Infinity]) assert.strictEqual(said({}, {}, len).lines.left, null, 'length ' + len);

// 3. The types, by number and name; a double line by its side. ----------------
const T = (v) => [L.sandType(v, true), L.sandType(v, false)];
assert.deepStrictEqual([0, 1, 2, 3, 4, 6, 8, 9, 10, 11, 12, 255, -1, 'SOLID', 'SIGNAL_UNFILLED', undefined].map((v) => T(v)[0]),
    [null, 'DASHED', 'SOLID', 'DASHED', 'ROAD_EDGE', 'DOUBLE_LINE_SOLID_SOLID', 'DOUBLE_LINE_SOLID_SOLID', 'CURB', 'ROAD_EDGE', 'ROAD_EDGE',
        null, null, null, 'SOLID', null, null]);
// Crossable: the dashed one is the ego's, its left half seen forwards the left.
for (const v of [5, 7]) assert.deepStrictEqual(T(v), ['DOUBLE_LINE_SOLID_DASHED', 'DOUBLE_LINE_DASHED_SOLID']);

// 4. Held for the metres the camera had seen. ---------------------------------
{
    let now = 0;
    const h = new LaneLines();
    const seen = (left, right, o) => Object.assign({ at: now, left: left && Object.assign({ y: 1.7, length: 40 }, left),
        right: right && Object.assign({ y: -1.7, length: 40 }, right), nextLeft: null, nextRight: null }, o);
    const D = { type: 'DASHED' }, S = { type: 'SOLID' };
    const step = (m, v, ms) => { now += ms === undefined ? 100 : ms; const t = h.update(m && Object.assign(m, { at: now }), v, now); return t.left + ' ' + t.right; };
    assert.strictEqual(step(null, 10), 'UNKNOWN UNKNOWN');
    assert.strictEqual(step(seen(D, S), 10), 'UNKNOWN UNKNOWN', 'one message is not enough');
    assert.strictEqual(step(seen(D, S), 10), 'DASHED SOLID');
    // Lost: held for the 40 m, at 10 m/s 4 s.
    let t = 0;
    while (step(null, 10) === 'DASHED SOLID') t += 100;
    assert.ok(t >= 3800 && t <= 4000, 'held ' + t + ' ms');
    assert.strictEqual(step(null, 10), 'UNKNOWN UNKNOWN');
    // Standing it stays.
    step(seen(D, S), 0); step(seen(D, S), 0);
    for (let i = 0; i < 600; ++i) assert.strictEqual(step(null, 0), 'DASHED SOLID');
    // The speed unknown: the last one counts on.
    step(null, 20); t = 0;
    while (step(null, null) === 'DASHED SOLID') t += 100;
    assert.ok(t >= 1600 && t <= 1900, 'held ' + t + ' ms');
    // One message of another type changes nothing; two do.
    step(seen(D, S), 10); step(seen(D, S), 10);
    assert.strictEqual(step(seen(S, S), 10), 'DASHED SOLID');
    assert.strictEqual(step(seen(D, S), 10), 'DASHED SOLID');
    assert.strictEqual(step(seen(S, S), 10), 'DASHED SOLID');
    assert.strictEqual(step(seen(S, S), 10), 'SOLID SOLID');
    // Neither a type not said nor one that changes every time renews what
    // is held: it runs out with its 40 m, as if unseen.
    for (const say of [() => ({ type: null }), (i) => (i % 2 ? D : S)]) {
        h.reset(); step(seen(S, S), 10); step(seen(S, S), 10); t = 0;
        while (step(seen(say(t / 100), say(t / 100)), 10) === 'SOLID SOLID') t += 100;
        assert.ok(t >= 3800 && t <= 4000, 'held ' + t + ' ms');
    }
    // Two messages with a gap between them are no agreement.
    h.reset(); step(seen(S, S), 10);
    assert.strictEqual(step(seen(S, S), 10, 500), 'UNKNOWN UNKNOWN');
    assert.strictEqual(step(seen(S, S), 10), 'SOLID SOLID');
    // The app stood still for 10 s and the car did not: nothing is held.
    // It did stand: all is.
    step(null, 0);
    assert.strictEqual(step(null, 0, 10000), 'SOLID SOLID');
    assert.strictEqual(step(null, 5, 10000), 'UNKNOWN UNKNOWN');
    // Nor after 10 s without a speed, the last one known 0.
    step(seen(S, S), 0); step(seen(S, S), 0);
    for (let i = 0; i < 100; ++i) step(null, null);
    assert.strictEqual(step(null, 5), 'UNKNOWN UNKNOWN');
    // Missed for a message, then 3.5 m further: another line.
    h.reset(); step(seen(S, S), 10); step(seen(S, S), 10);
    step(seen(null, S), 10);
    assert.strictEqual(step(seen({ type: 'DASHED', y: 5.2 }, S), 10), 'UNKNOWN UNKNOWN');
    h.reset(); step(seen(S, S), 10); step(seen(S, S), 10);
    // A lane change: the lines are others, nothing of the old ones stays.
    assert.strictEqual(step(seen({ type: 'DASHED', y: 3.4 }, { type: 'DASHED', y: -0.2 }), 10), 'UNKNOWN UNKNOWN');
    assert.strictEqual(step(seen({ type: 'DASHED', y: 3.4 }, { type: 'DASHED', y: -0.2 }), 10), 'DASHED DASHED');
    // The same message again counts once.
    h.reset(); now += 100;
    const same = seen(D, S);
    h.update(same, 0, now); assert.strictEqual(h.update(same, 0, now + 50).left, 'UNKNOWN');
}

// 5. On the road: each side its own marking. ----------------------------------
const view = { width: 3.5, sign: 1, offset: 0, sides: [], cars: [] };
{
    const d = new DynamicRoad(new Gaps(null)), plain = d.update(view).model;
    assert.deepStrictEqual(plain.boundaries.map((b) => b.type), ['UNKNOWN', 'UNKNOWN']);
    const u = d.update(view, null, { left: 'DASHED', right: 'SOLID', nextLeft: 'UNKNOWN', nextRight: 'UNKNOWN' });
    assert.ok(u.model, 'another line makes the rows again');
    const rows = road.build(u.model);
    // Row: 8 numbers of place (Z + left), height, type (+100 outer).
    const at = (z) => rows.markings.filter((m) => Math.sign(m[1]) === z).map((m) => m[9] % 100);
    assert.ok(at(1).length && at(1).every((t) => t === road.MARK.Dashed) && at(-1).every((t) => t === road.MARK.Solid));
    near(rows.dashPeriod, (road.CONFIG.dashLength + road.CONFIG.dashSpacing) / road.dashScale('DASHED', 350));
    assert.strictEqual(road.build(plain).dashPeriod, null);
    // With lanes on both sides the ego's lines stay the ego's.
    const three = d.update(Object.assign({}, view, { sides: [{ id: 1, center: 3.5, width: 3.5 }, { id: 3, center: -3.5, width: 3.5 }] }), null,
        { left: 'DASHED', right: 'SOLID', nextLeft: 'CURB', nextRight: 'ROAD_EDGE' }).model;
    assert.deepStrictEqual(three.boundaries.map((b) => b.type), ['CURB', 'DASHED', 'SOLID', 'ROAD_EDGE']);
}

// 6. The dashes come with the road. -------------------------------------------
{
    let now = 0;
    const c = recorder(() => now), scene = new Scene3D(c, { info() {}, warn(m) { throw new Error(m); } });
    scene.build();
    const d = new DynamicRoad(new Gaps(null)), ref = scene.dashVal.ref;
    const sent = () => c.ops.splice(0).map((x) => x.o).filter((o) => o && o.ref === ref);
    const keys = (o) => o.keys.split(' ').map((k) => k.split(':').map(Number));
    scene.dynamic(d.update(view, null, { left: 'SOLID', right: 'SOLID' }), now);
    sent();
    scene.travel(20, now);
    assert.strictEqual(sent().length, 0, 'no dashes: nothing moves');
    scene.dynamic(d.update(view, null, { left: 'DASHED', right: 'SOLID' }), now);
    sent();
    scene.travel(20, now);
    const period = scene.state.road.dashPeriod;
    let k = keys(sent()[0]);
    // Forward along the road's own coordinate is towards the car.
    near((k[1][1] - k[0][1]) * period / (k[1][0] / 1000), 20, 0.01);
    // A steady speed: only the next stretch. Each goes on where the last
    // one was at that moment (whole periods look the same): no dash jumps.
    let n = 0, run = { k, at: 0 };
    const goesOn = (o) => {
        const q = keys(o), at = run.k[0][1] + (run.k[1][1] - run.k[0][1]) * (now - run.at) / run.k[1][0], off = Math.abs(at - q[0][1]) % 1;
        near(Math.min(off, 1 - off), 0, 0.002);
        run = { k: q, at: now };
    };
    for (; now < 60000; now += 50) { scene.travel(20 + 0.1 * Math.sin(now), now); for (const o of sent()) { n++; goesOn(o); } }
    assert.ok(n >= 3 && n <= 5, n + ' sends in a minute');
    // Another speed goes on from the same place, no more often than 250 ms.
    n = 0;
    for (let v = 20; now < 64000; now += 50) { v = Math.max(5, v - 0.2); scene.travel(v, now); for (const o of sent()) { n++; goesOn(o); } }
    assert.ok(n >= 8 && n <= 17, n + ' sends while braking');
    // Standing: still, and nothing more sent.
    scene.travel(0, now); assert.strictEqual(sent().filter((o) => o.op === 'animate').length, 0);
    for (let i = 0; i < 100; ++i) scene.travel(0, now += 50);
    assert.strictEqual(sent().length, 0);
    // About to stand, the speed to and fro: no flood of starts and stops.
    for (let i = 0; i < 20; ++i) scene.travel(i % 2 ? 0.29 : 0.31, now += 50);
    assert.strictEqual(sent().length, 0);
    for (let i = 0; i < 20; ++i) scene.travel(i % 2 ? 0 : 1, now += 50);
    assert.ok(sent().filter((o) => o.op === 'animate').length <= 8);
}

// 7. The whole way: messages in, the marking in the scene's ops. ----------------
{
    let now = 0;
    const c = recorder(() => now), lines = [], log = { info: (m) => lines.push(m), warn: (m) => { throw new Error(m); } };
    const d3 = new Drive3D(c, log);
    d3.ready();
    const shapes = new G.Shapes(() => now);
    for (let i = 0; i < 100; ++i) {
        now += 50;
        const m = message(drive, [1, 2, 0, 255]);
        shapes.take(2, m, G.inspect(2, m));
        d3.frame({ active: true, on: true, road: view, stamp: i, turn: null, metres: null, assist: null, geometry: shapes.shape(), lines: shapes.lines(),
            speed: 15, bendRoad: true, routing: false, projected: false, final: null, warning: null }, now);
    }
    assert.strictEqual(d3.off, null);
    assert.ok(lines.some((m) => /^3D scene lines DASHED \| SOLID, seen at 1\.29 m \| -2\.2/.test(m)), lines.join('\n'));
    assert.deepStrictEqual(Array.from(new Set(d3.scene.state.road.markings.map((m) => m[9] % 100))).sort(), [road.MARK.Dashed, road.MARK.Solid]);
    assert.ok(c.ops.some((x) => x.o && x.o.op === 'animate' && x.o.ref === d3.scene.dashVal.ref), 'the dashes move');
    // The same traffic sample on: the lines still run out, and come back.
    const paint = () => Array.from(new Set(d3.scene.state.road.markings.map((m) => m[9] % 100))).sort().join();
    const on = (l) => { now += 50; d3.frame({ active: true, on: true, road: view, stamp: 99, turn: null, metres: null, assist: null, geometry: null,
        lines: l, speed: 15, bendRoad: true, routing: false, projected: false, final: null, warning: null }, now); };
    for (let i = 0; i < 100; ++i) on(null);
    assert.strictEqual(paint(), String(road.MARK.Unknown === undefined ? '' : road.MARK.Unknown));
    for (let i = 0; i < 3; ++i) { const m = message(drive, [1, 2, 0, 255]); shapes.take(2, m, G.inspect(2, m)); on(shapes.lines()); }
    assert.strictEqual(paint(), [road.MARK.Dashed, road.MARK.Solid].sort().join());
}
// An unknown speed is not a standstill: the last one stands in for it for
// BLIND_MS, a stop's too, and a confirmed stop keeps the line. A message
// counts once, in order and only while fresh.
{
    const { BLIND_MS, FRESH_MS } = require('../package/javascript/scene3d/lines');
    const seen = (at) => ({ at, left: { y: 1.75, type: 'SOLID', length: 10 } });
    const start = () => { const l = new LaneLines(); l.update(seen(0), 0, 0); l.update(seen(50), 0, 50); return l; };
    let l = start(), t = 50;
    for (; t < 60000;) l.update(null, 0, t += 50);
    assert.strictEqual(l.update(null, 0, t).left, 'SOLID', 'standing');
    for (const from = t; t < from + BLIND_MS;) assert.strictEqual(l.update(null, null, t += 50).left, 'SOLID');
    assert.strictEqual(l.update(null, null, t += 50).left, 'UNKNOWN', 'too long without a speed');
    l.update(seen(t), null, t); t += 50;
    assert.strictEqual(l.update(seen(t), null, t).left, 'UNKNOWN', 'nor is one taken without it');
    t += 50; l.update(seen(t), 0, t); t += 50;
    assert.strictEqual(l.update(seen(t), 0, t).left, 'SOLID', 'the speed is back');
    for (const at of [50 - 1, 60000 - FRESH_MS - 1, 60001]) {
        l = new LaneLines();
        l.update(seen(0), 0, 0);
        l.update(seen(at), 0, 60000);
        assert.strictEqual(l.update(seen(at), 0, 60000).left, 'UNKNOWN', 'stale or from the future: ' + at);
    }
}
console.log('scene3d_lines ok');
