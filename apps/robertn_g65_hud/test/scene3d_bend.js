// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The bend of the 3D road from the car's lane clothoid, on synthetic 030
// samples: only a wholly valid message gives a shape (any nonzero mask,
// a reduced qualifier: none), what a rejection logs and how often, the
// shape's own subscriptions, the filter (smooth, clamped, held, eased
// back), the pose value's keys, and that without a shape the scene sends
// what it always did. Where a headless Chromium is present, the bent
// road is drawn (tools/preview3d.js; G65_SHOTS=<dir> keeps the pictures).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('../package/javascript/geometry030');
const B = require('../package/javascript/scene3d/bend');
const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
const { Gaps } = require('../package/javascript/scene3d/gaps');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const { Sources030 } = require('../package/javascript/sources030');
const glsl = require('../package/javascript/scene3d/glsl');
const preview = require('../tools/preview3d');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-9), a + ' vs ' + b);
const ok = { eventDataQualifier: 0, extendedQualifier: 0 };
const seg = (o) => Object.assign({ invalid_flags: 0, angle: 0.01, curvature: 0.004, curvature_change: 0.00003, valid_length: 80 }, o);
const model = (lane, segment, top) => Object.assign({}, ok, top, { egoLane: Object.assign({ invalidFlags: 0,
    centerLine: { numSegments: 1, startPoint: { commonPoint2DInvalidFlags: 0, x: 0, y: 0.2 }, segments: [seg(segment)] } }, lane),
leftLane: { invalidFlags: 255 }, rightLane: { invalidFlags: 255 } });
const edge = (o, base, params) => Object.assign({ laneBoundaryInvalidFlags: 0, modelQualifier: 0,
    baseSegment1: Object.assign({ commonClothoidBaseInvalidFlags: 0, angle: 0.02, curvature: 0.002 }, base),
    parametersSegment1: Object.assign({ commonClothoidParametersInvalidFlags: 0, curvatureChange: 0, validLength: 60 }, params) }, o);
const bounds = (edges, top) => Object.assign({}, ok, top, { laneBoundaryFront: edges });

// 1. Validation: a shape only from a wholly valid message. ----------------
let r = G.inspect(1, model());
assert.strictEqual(r.k, 100400);
assert.deepStrictEqual(r.shape, { k: 0.004, c: 0.00003, heading: 0.01, length: 80, offset: 0.2 });
// Every nonzero mask is rejected, whatever the bit, with the field's code
// and the value found there. No bit of these masks is defined anywhere.
for (const mask of [1, 2, 4, 8, 16, 32, 64, 128, 255, 3, 'x', null, undefined, 0.5]) {
    r = G.inspect(1, model({ invalidFlags: mask }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 8, mask, undefined], 'egoLane.invalidFlags ' + mask);
    r = G.inspect(1, model({}, { invalid_flags: mask }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 12, mask, undefined], 'invalid_flags ' + mask);
    r = G.inspect(2, bounds([edge({ laneBoundaryInvalidFlags: mask })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 16, mask, undefined], 'laneBoundaryInvalidFlags ' + mask);
    r = G.inspect(2, bounds([edge({}, { commonClothoidBaseInvalidFlags: mask })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 21, mask, undefined], 'base flags ' + mask);
}
for (const mask of [1, 2, 128, 255]) {
    r = G.inspect(2, bounds([edge({}, {}, { commonClothoidParametersInvalidFlags: mask })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 18, mask, undefined], 'parameter flags ' + mask);
}
// The qualifiers are their own enums: reduced (1), unavailable (2) and
// invalid (255) reject the message, by number or by name.
for (const q of [1, 2, 255, 'EVENT_DATA_AVAILABLE_REDUCED', 'EVENT_DATA_NOT_AVAILABLE', undefined]) {
    r = G.inspect(1, model({}, {}, { eventDataQualifier: q }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-3, 1, q, undefined]);
}
r = G.inspect(1, model({}, {}, { extendedQualifier: 'SENSOR_BLOCKED' }));
assert.deepStrictEqual([r.code, r.value], [2, 'SENSOR_BLOCKED']);
assert.ok(G.inspect(1, model({}, {}, { eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE' })).shape);
// Members out of bounds: no change, no heading; an absurd length, no shape.
r = G.inspect(1, model({}, { curvature_change: 1, angle: 3 }));
assert.deepStrictEqual([r.shape.c, r.shape.heading], [0, null]);
assert.strictEqual(G.inspect(1, model({}, { valid_length: 1e6 })).shape, null);
assert.strictEqual(G.inspect(1, model({}, { curvature: NaN })).code, 23);
// LaneBoundaries: the mean of the boundaries that are valid outright; one
// whose model qualifier is reduced, unfilled or missing gives a recording
// sample as before, but no shape.
r = G.inspect(2, bounds([edge({ laneBoundaryInvalidFlags: 16 }), edge({}, { curvature: 0.002 }), edge({}, { curvature: 0.004 }, { validLength: 40 }),
    edge({ modelQualifier: 1 }, { curvature: 0.1 })]));
assert.strictEqual(r.k, 100200);
near(r.shape.k, 0.003); near(r.shape.length, 40); near(r.shape.heading, 0.02);
for (const q of [1, 2, 255, 'LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED', undefined]) {
    r = G.inspect(2, bounds([edge({ modelQualifier: q })]));
    assert.deepStrictEqual([r.k, r.shape], [100200, undefined], 'modelQualifier ' + q);
}
assert.ok(G.inspect(2, bounds([edge({ modelQualifier: 'LANE_BOUNDARY_MODEL_AVAILABLE' })])).shape);

// 2. The rejection log: field, value, qualifiers and masks; rate-limited. --
{
    let now = 0;
    const lines = [];
    const shapes = new G.Shapes(() => now, { info: (m) => lines.push(m) });
    const feed = (i, v) => shapes.take(i, v, G.inspect(i, v));
    const bad = model({ invalidFlags: 4 });
    bad.leftLane = { invalidFlags: 0 };
    feed(1, bad);
    assert.deepStrictEqual(lines, ['road geometry RoadModel rejected at egoLane.invalidFlags=4: event=0 extended=0 ' +
        'egoLane.invalidFlags=4 left=0 right=255 numSegments=1 segments.invalid_flags=0 startPoint=0']);
    assert.strictEqual(shapes.shape(), null);
    // The same picture, 1000 times in the next five minutes: no line.
    for (let i = 0; i < 1000; ++i) { now += 250; feed(1, bad); }
    assert.strictEqual(lines.length, 1);
    // A different value within 10 s of a line waits; then it is logged.
    now = G.LOG_REPEAT_MS - 5000;
    feed(1, model({ invalidFlags: 6 }));
    assert.strictEqual(lines.length, 2);
    now += 1000;
    feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 2, 'one line a source in 10 s');
    now += G.LOG_MS;
    feed(1, model({ invalidFlags: 7 }));
    assert.ok(/rejected at egoLane.invalidFlags=7: /.test(lines[2]));
    // Unchanged: once more after five minutes.
    now += G.LOG_REPEAT_MS - 1; feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 3);
    now += 1; feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 4);
    // The other source has its own turn: every entry's mask and qualifier.
    feed(2, bounds([edge({ laneBoundaryInvalidFlags: 16, modelQualifier: 'LANE_BOUNDARY_MODEL_NOT_AVAILABLE' }),
        edge({ laneBoundaryInvalidFlags: 255, modelQualifier: 255 }, { commonClothoidBaseInvalidFlags: 3 }, { commonClothoidParametersInvalidFlags: 2 })],
    { extendedQualifier: 0, laneRecognitionFront: { laneRecognitionInvalidFlags: 1 } }));
    assert.strictEqual(lines[4], 'road geometry LaneBoundaries rejected at laneBoundaryInvalidFlags=16: event=0 extended=0 ' +
        'laneBoundaryInvalidFlags=16/255 modelQualifier=LANE_BOUNDARY_MODEL_NOT_AVAILABLE/255 base=0/3 parameters=0/2 recognition=1');
    // A rejected qualifier names its value; an acceptance is logged too.
    now += G.LOG_MS;
    feed(1, model({}, {}, { eventDataQualifier: 'EVENT_DATA_AVAILABLE_REDUCED' }));
    assert.ok(/RoadModel rejected at eventDataQualifier=EVENT_DATA_AVAILABLE_REDUCED: event=EVENT_DATA_AVAILABLE_REDUCED extended=0 /.test(lines[5]), lines[5]);
    now += G.LOG_MS;
    feed(1, model());
    assert.ok(/^road geometry RoadModel accepted: event=0 extended=0 egoLane.invalidFlags=0 /.test(lines[6]), lines[6]);
    assert.strictEqual(shapes.shape().k, 0.004);
    // Nothing of the payload: no curvature, no coordinate, no odd string.
    now += G.LOG_MS;
    feed(1, model({ invalidFlags: 'secret 48.1,11.5' }));
    assert.ok(/invalidFlags=\?: .* egoLane.invalidFlags=\? /.test(lines[7]) && !/secret|48\.1|0\.004/.test(lines.join('\n')));
    // A run's cap.
    for (let i = 0; i < 200; ++i) { now += G.LOG_MS; feed(1, model({ invalidFlags: i % 250 + 1 })); }
    assert.strictEqual(lines.length, G.LOG_LINES);
    assert.ok(/\(last line this run\)$/.test(lines[lines.length - 1]));
    // No log given: nothing thrown.
    new G.Shapes(() => 0).take(1, bad, G.inspect(1, bad));
}

// 3. The shape's freshness and its own subscriptions. ----------------------
{
    let now = 0;
    const subs = [];
    const owner = { now: () => now, watch: (name, inst, handlers, reset) => {
        const s = { name, handlers, reset, closed: false };
        subs.push(s);
        return () => { s.closed = true; };
    } };
    const open = () => subs.filter((s) => !s.closed).map((s) => s.name.split('.').pop());
    const w = new G.RoadShape(owner);
    assert.deepStrictEqual(open(), ['DAADataServer'], 'RoadModel alone at first');
    assert.strictEqual(w.shape(), null);
    subs[0].handlers.RoadModel(model());
    assert.deepStrictEqual([w.shape().k, w.shape().source, w.shape().at], [0.004, 1, 0]);
    now = G.SHAPE_FRESH_MS - 1; assert.ok(w.shape());
    now = G.SHAPE_FRESH_MS; assert.strictEqual(w.shape(), null, 'a stale shape is none');
    // An invalid message withdraws the shape at once.
    subs[0].handlers.RoadModel(model()); assert.ok(w.shape());
    subs[0].handlers.RoadModel(model({ invalidFlags: 1 })); assert.strictEqual(w.shape(), null);
    // No valid RoadModel for 3 s: LaneBoundaries is watched as well.
    now += G.FALLBACK_MS; w.shape();
    assert.deepStrictEqual(open(), ['DAADataServer', 'LaneBoundaries']);
    subs[1].handlers.LaneBoundaries(bounds([edge()]));
    assert.deepStrictEqual([w.shape().k, w.shape().source], [0.002, 2]);
    // RoadModel valid for 3 s again: it leads, and LaneBoundaries goes.
    for (let t = 0; t <= G.FALLBACK_MS; t += 100) { now += 100; subs[0].handlers.RoadModel(model()); assert.strictEqual(w.shape().source, 1); }
    assert.deepStrictEqual(open(), ['DAADataServer']);
    // The provider gone: no shape.
    subs[0].reset('down');
    assert.strictEqual(w.shape(), null);
    w.close();
    assert.deepStrictEqual(open(), []);
}
// Sources030: watched only while the scene wants it; the recorder's
// subscriptions serve it while recording (never two on one event).
{
    let t = 0;
    const calls = [];
    const ctx = { log: { info() {}, warn() {}, error() {} }, signals: { watch: (name, inst, hooks) => {
        const s = { name, hooks, closed: false, shutdown() { s.closed = true; } };
        calls.push(s);
        return s;
    } } };
    const src = new Sources030(ctx, () => {}, () => t);
    const open = (re) => calls.filter((s) => !s.closed && re.test(s.name)).length;
    const settle = () => new Promise((res) => setTimeout(res, 5));
    (async () => {
        assert.strictEqual(src.shape(), null);
        await settle();
        assert.strictEqual(calls.length, 0, 'Road view off: nothing watched');
        src.roadShape(true);
        src.roadShape(true);
        await settle();
        assert.deepStrictEqual([open(/DAADataServer$/), open(/LaneBoundaries$/), calls.length], [1, 0, 1]);
        calls[0].hooks.RoadModel(model());
        assert.strictEqual(src.shape().k, 0.004);
        src.recordGeometry(true);
        await settle();
        assert.strictEqual(open(/DAADataServer$/), 1, 'the recorder takes the subscription over');
        assert.ok(calls[0].closed && !src.shapeWatch && src.geometry);
        calls.filter((s) => !s.closed && /DAADataServer$/.test(s.name))[0].hooks.RoadModel(model({}, { curvature: -0.003 }));
        assert.strictEqual(src.shape().k, -0.003, 'the recorder feeds the shape');
        src.recordGeometry(false);
        await settle();
        assert.deepStrictEqual([open(/DAADataServer$/), !!src.shapeWatch], [1, true]);
        src.roadShape(false);
        await settle();
        assert.strictEqual(calls.filter((s) => !s.closed).length, 0);
        assert.strictEqual(src.shape(), null);
        src.stop();
    })().catch((e) => { console.error(e); process.exit(1); });
}

// 4. The filter. -----------------------------------------------------------
// The arc: k + c·L/3 at L = min(60, length); weighed by the valid length;
// clamped.
near(B.arc({ k: 0.004, c: 0.00003, length: 80 }), 0.004 + 0.00003 * 60 / 3);
near(B.arc({ k: 0.004, c: 0, length: 30 }), 0.004 * (30 - 15) / 30);
assert.strictEqual(B.arc({ k: 0.004, c: 0, length: 14 }), 0);
assert.strictEqual(B.arc({ k: 0.5, c: 0, length: 80 }), B.K_MAX);
assert.strictEqual(B.arc({ k: -0.5, c: 0, length: 80 }), -B.K_MAX);
assert.strictEqual(B.arc(null), 0);
near(B.headingOf({ heading: 0.05, length: 80 }), 0.05 * 180 / Math.PI);
assert.strictEqual(B.headingOf({ heading: 1, length: 80 }), B.HEADING_MAX);
assert.strictEqual(B.headingOf({ heading: null, length: 80 }), 0);
{
    const b = new B.RoadBend();
    let now = 1000, sends = [], prev = 0, worst = 0;
    const step = (shape) => {
        const m = b.update(shape, now);
        worst = Math.max(worst, Math.abs(b.k - prev));
        prev = b.k;
        if (m) sends.push([now, m.k, m.ms]);
        now += 50;
    };
    const shape = (k, age) => ({ k, c: 0, heading: 0.02, length: 80, at: now - (age || 0) });
    // No shape: straight, nothing sent, the rows not split.
    for (let i = 0; i < 20; ++i) step(null);
    assert.deepStrictEqual([b.k, b.split, b.state, sends.length], [0, false, 'straight', 0]);
    // A step of the input to 0.006: the bend rises smoothly, never by more
    // than the slew limit a tick, to the target; a send at most every 200 ms.
    for (let i = 0; i < 60; ++i) step(shape(0.006));
    assert.ok(worst <= B.SLEW * 0.05 + 1e-12, 'slew ' + worst);
    near(b.k, 0.006, 1e-4);
    assert.ok(b.split && b.state === 'following');
    assert.ok(sends.length >= 5 && sends.length <= 16, sends.length + ' sends');
    for (let i = 1; i < sends.length; ++i) {
        assert.ok(sends[i][0] - sends[i - 1][0] >= B.SEND_MS);
        assert.ok(sends[i][1] > sends[i - 1][1], 'monotone');
    }
    near(b.heading, 1.1, 0.06);
    // Steady: nothing more is sent.
    let n = sends.length;
    for (let i = 0; i < 40; ++i) step(shape(0.006));
    assert.ok(sends.length - n <= 2, 'a steady bend is not re-sent');
    // Beyond the clamp: ±K_MAX at most.
    for (let i = 0; i < 100; ++i) step(shape(0.3));
    near(b.k, B.K_MAX, 1e-4);
    assert.ok(sends.every((s) => Math.abs(s[1]) <= B.K_MAX));
    for (let i = 0; i < 100; ++i) step(shape(0.006));
    // The shape goes (invalid): held for 1 s, then eased back to exactly 0.
    n = sends.length;
    const at = now;
    for (let i = 0; i < 19; ++i) step(null);
    assert.ok(b.state === 'holding' && Math.abs(b.k - 0.006) < 2e-4 && sends.length - n <= 1, 'held for ' + (now - at) + ' ms');
    worst = 0;
    for (let i = 0; i < 100; ++i) step(null);
    assert.deepStrictEqual([b.k, b.heading, b.state], [0, 0, 'straight']);
    assert.ok(worst <= B.SLEW * 0.05 + 1e-12, 'eased, not dropped');
    assert.strictEqual(sends[sends.length - 1][1], 0, 'the last send is straight');
    assert.ok(sends.length - n >= 4, 'eased over several sends');
    // A stale shape (its arrival older than 400 ms) is no shape.
    for (let i = 0; i < 40; ++i) step(shape(0.01, 500));
    assert.deepStrictEqual([b.k, b.state], [0, 'straight']);
    // Unfinite input: straight.
    for (let i = 0; i < 40; ++i) step({ k: NaN, c: 0, heading: 0, length: 80, at: now });
    assert.strictEqual(b.k, 0);
    // A long gap between ticks does not jump: dt is capped.
    b.update(shape(0.02), now); now += 60000; b.update(shape(0.02), now);
    assert.ok(Math.abs(b.k) <= B.SLEW * 0.3 + 1e-12);
    b.reset();
    assert.deepStrictEqual([b.k, b.split, b.sent], [0, false, 0]);
}

// 5. The road rows and the pose. -------------------------------------------
{
    const view = { width: 3.5, sign: 1, offset: 0.2, sides: [{ id: 2, center: 3.5, width: 3.5 }], cars: [] };
    const d = new DynamicRoad(new Gaps(null));
    const plain = d.update(view);
    const same = new DynamicRoad(new Gaps(null)).update(view, { split: false, heading: 0 });
    assert.deepStrictEqual(same, plain, 'no bend: the rows and the pose as ever');
    assert.strictEqual(plain.model.lanes[0].left.length, 2);
    // Bent: 150 m ahead in 11 pieces, the pose turned by the heading.
    const u = d.update(view, { split: true, heading: 1.5 });
    assert.strictEqual(u.model.lanes[0].left.length, 12);
    near(u.model.lanes[0].left[1][3][0], 150 / 11); near(u.model.lanes[0].left[2][0][0], 150 / 11);
    assert.deepStrictEqual(u.model.lanes[0].left[11][3], [150, plain.model.lanes[0].left[1][3][1]]);
    near(u.pose.keys[u.pose.keys.length - 1][3], 1.5);   // scene θ = the lane's heading, left positive
    assert.deepStrictEqual(d.update(view, { split: true, heading: 1.5 }), {}, 'unchanged: nothing sent');
}
// The shader: the road frame bent along an arc (the GLSL's maths, in JS).
{
    assert.ok(/u_pose\.w/.test(glsl.POSE) && /if \(k != 0\.0 && d > 0\.0\)/.test(glsl.POSE), 'no bend: the old path');
    const sinc = (x) => Math.abs(x) < 0.001 ? 1 - x * x / 6 : Math.sin(x) / x;
    const bent = (d, n, k) => {
        const dc = Math.min(d, 1 / Math.abs(k)), a = k * dc, h = sinc(a / 2);
        return [dc * sinc(a) + (d - dc) * Math.cos(a) - n * Math.sin(a), 0.5 * k * dc * dc * h * h + (d - dc) * Math.sin(a) + n * Math.cos(a)];
    };
    // On a circle of radius 1/k about (0, 1/k), lanes keep their width.
    for (const [d, n] of [[10, 0], [50, 1.75], [90, -1.75]]) {
        const p = bent(d, n, 0.01);
        near(Math.hypot(p[0], p[1] - 100), 100 - n, 1e-9);
    }
    // Past one radian the road runs on straight: no curl.
    const a = bent(100, 0, 0.02), b2 = bent(150, 0, 0.02);
    near(Math.atan2(b2[1] - a[1], b2[0] - a[0]), 1, 1e-9);
    near(bent(20, 0, 1e-6)[1], 0.5e-6 * 400, 1e-9);
}

// 6. The scene: nothing new without a shape, pose keys with one. -----------
const road = { width: 3.6, offset: 0.1, sign: 1, sides: [{ id: 8, center: 3.6, width: 3.6 }, { id: 6, center: -3.6, width: 3.6 }], acc: true, gap: 2,
    assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
    cars: [{ id: 3, kind: 'car', lane: 7, x: 40, lateral: 0, width: 2, following: true, alpha: 1 }] };
const base = { active: true, on: true, road, turn: null, metres: null, routing: false, projected: false, final: null, warning: null };
// A drive of `ms` with a shape per tick from `geometry(t)`; the client's ops.
function drive(ms, geometry, tail) {
    let now = 0;
    const c = preview.recorder(() => now);
    const d = new Drive3D(c, { info() {}, warn(m) { throw new Error(m); } });
    d.ready();
    for (; now <= ms; now += 50) {
        const i = Object.assign({}, base, { stamp: Math.floor(now / 100), road: Object.assign({}, road, { offset: 0.1 + 0.3 * Math.sin(now / 900) }) });
        if (geometry) i.geometry = geometry(now);
        d.frame(i, now);
        if (now === 0) c.emit('scene_layer', d.scene.driveLayer, 'shown', '');
    }
    if (tail) tail(d, c, () => now);
    return { c, d, end: now };
}
const text = (c) => JSON.stringify(c.ops.map((e) => e.o || e.b));
// Geometry never there, null, or only ever invalid (so never a shape):
// byte for byte the same messages.
const none = drive(6000, null), nil = drive(6000, () => null), stale = drive(6000, (t) => ({ k: 0.01, c: 0, heading: 0.1, length: 80, at: t - 1000 }));
assert.strictEqual(text(nil.c), text(none.c));
assert.strictEqual(text(stale.c), text(none.c), 'a stale shape changes nothing');
assert.ok(!none.d.bend.split && none.d.scene.state.bend === 0);
const poseKeys = (run) => run.c.ops.filter((e) => e.o && e.o.op === 'animate' && e.o.ref === run.d.scene.poseVal.ref)
    .map((e) => ({ t: e.t, keys: e.o.keys.split(' ').map((k) => { const [ms, v] = k.split(':'); return [+ms].concat(v.split(',').map(Number)); }) }));
assert.ok(poseKeys(none).every((a) => a.keys.every((k) => k[4] === 0)), 'straight: bend 0 in every key');
// A left bend arriving at 2 s, gone (invalid) at 6 s.
const shapeAt = (t) => (t >= 2000 && t < 6000 ? { k: 0.006, c: 0, heading: 0.03, length: 90, at: t } : null);
const bentRun = drive(12000, shapeAt);
{
    const anims = poseKeys(bentRun), d = bentRun.d;
    // The rows are split before the first bend key.
    const ops = bentRun.c.ops;
    const firstBend = ops.findIndex((e) => e.o && e.o.op === 'animate' && e.o.ref === d.scene.poseVal.ref && / [^ ]*:[^ ]*,[^,0][^ ]*$|,(?!0( |$))[^, ]+( |$)/.test(e.o.keys) &&
        e.o.keys.split(' ').some((k) => +k.split(',')[3] !== 0));
    assert.ok(firstBend > 0);
    const lanes = d.scene.roadLayers.get('lanes');
    assert.ok(ops.slice(0, firstBend).some((e) => e.o && e.o.op === 'uniform' && e.o.ref === lanes.ref && e.o.name === 'u_i0' && e.t >= 2000),
        'rows split before the bend');
    // The bend the renderer plays: continuous from key to key and send to
    // send (each starts where the last one is at that moment), within the
    // clamp, reaching the arc, and back at exactly 0 at the end.
    const at = (a, t) => { const ks = a.keys, ms = t - a.t; let i = 1; while (i < ks.length - 1 && ks[i][0] < ms) ++i;
        if (ks.length === 1 || ms <= ks[0][0]) return ks[0][4];
        if (ms >= ks[ks.length - 1][0]) return ks[ks.length - 1][4];
        const p = ks[i - 1], q = ks[i]; return p[4] + (q[4] - p[4]) * (ms - p[0]) / (q[0] - p[0]); };
    let peak = 0;
    for (let i = 1; i < anims.length; ++i) {
        const was = at(anims[i - 1], anims[i].t), is = anims[i].keys[0][4];
        assert.ok(Math.abs(was - is) < 1e-6, 'no jump at ' + anims[i].t + ': ' + was + ' to ' + is);
        for (const k of anims[i].keys) { assert.ok(Math.abs(k[4]) <= B.K_MAX); peak = Math.max(peak, k[4]); }
    }
    near(peak, 0.006, 2e-4);
    const during = anims.filter((a) => a.t > 4500 && a.t < 6000);
    assert.ok(during.every((a) => Math.abs(a.keys[a.keys.length - 1][4] - 0.006) < 3e-4), 'steady in the bend');
    assert.ok(during.some((a) => Math.abs(a.keys[a.keys.length - 1][3] - 0.03 * 180 / Math.PI) < 0.11), 'turned by the heading');
    // Held to 7 s, then eased: still bent at 7.2 s, straight by 12 s.
    assert.ok(at(anims.filter((a) => a.t <= 7000).pop(), 7000) > 0.0055, 'held for a second');
    const last = anims[anims.length - 1];
    assert.deepStrictEqual([last.keys[last.keys.length - 1][4], last.keys[last.keys.length - 1][3]], [0, 0]);
    assert.ok(anims.filter((a) => a.t > 7000 && a.keys[0][4] > 0).length >= 4, 'eased back over several moves');
    assert.strictEqual(d.scene.state.bend, 0);
    // The offset still moves the road: x, z from SichtAbsicht in the same keys.
    assert.ok(anims.some((a) => a.t > 3000 && a.keys.length > 2 && a.keys[0][2] !== a.keys[a.keys.length - 1][2]));
    // Cheap: at most one pose animation a tick, no row upload after the split.
    assert.ok(anims.length <= 12000 / 50 + 1);
    const rows = ops.filter((e) => e.o && e.o.op === 'uniform' && e.o.ref === lanes.ref && e.o.name === 'u_i0');
    assert.strictEqual(rows.length, 2, 'rows sent twice: straight, then split');
    // Nothing else of the scene differs from the straight drive: the same
    // layers, parts, links and visibility (the bend moves vertices only;
    // the road's rows are more, in the same parts).
    const roads = new Set(Array.from(d.scene.roadLayers.values()).map((l) => l.ref));
    const kinds = (run) => run.c.ops.filter((e) => e.o && ['layer', 'part', 'canvas', 'value', 'link', 'bind', 'set', 'part_set', 'drop'].includes(e.o.op) &&
        !(e.o.op === 'part_set' && roads.has(e.o.ref))).map((e) => JSON.stringify(e.o));
    assert.deepStrictEqual(kinds(bentRun), kinds(drive(12000, null)), 'same scene objects and visibility');
}
// The view withdrawn (a takeover: no road) and the generic road: straight
// at once, and the next dynamic road starts straight.
{
    let now = 0;
    const c = preview.recorder(() => now);
    const d = new Drive3D(c, { info() {}, warn(m) { throw new Error(m); } });
    d.ready();
    const g = () => ({ k: 0.01, c: 0, heading: 0, length: 90, at: now });
    for (; now <= 4000; now += 50) d.frame(Object.assign({}, base, { stamp: now, geometry: g() }), now);
    assert.ok(d.scene.state.bend > 0.009);
    // The road withdrawn: it fades out as it was (no move during the fade).
    const poses = () => c.ops.filter((e) => e.o && e.o.op === 'animate' && e.o.ref === d.scene.poseVal.ref);
    let n = poses().length;
    for (const end = now + 3000; now <= end; now += 50) d.frame(Object.assign({}, base, { road: null, stamp: now, geometry: g() }), now);
    assert.deepStrictEqual([d.type, poses().length], ['EMPTY', n]);
    // Back, without a shape: it starts straight, at once.
    d.frame(Object.assign({}, base, { stamp: now }), now);
    assert.deepStrictEqual([d.type, d.scene.state.bend, d.bend.k, d.bend.split], ['DYNAMIC', 0, 0, false]);
    assert.ok(poses().length > n && poses().slice(n).every((e) => e.o.keys.split(' ').every((k) => +k.split(',')[3] === 0)));
    // The generic road (scene.pose) is straight too.
    d.scene.bend(0.01, 0, now);
    d.scene.pose([0, 0, 0], 0);
    assert.strictEqual(d.scene.state.bend, 0);
    assert.strictEqual(poses().pop().o.keys, '0:0,0,0,0');
    // Not drawing: all dropped; built again straight.
    now += 50;
    d.frame(Object.assign({}, base, { active: false }), now);
    assert.ok(!d.built);
    now += 50;
    d.frame(Object.assign({}, base, { stamp: now }), now);
    assert.ok(d.built);
    assert.strictEqual(c.ops.filter((e) => e.o && e.o.op === 'value' && e.o.ref === d.scene.poseVal.ref).pop().o.v.split(' ')[3], '0');
}

// 7. Pictures (approximate WebGL preview of the very messages). ------------
if (preview.chrome()) {
    const shots = process.env.G65_SHOTS;
    const shot = (name, k, heading) => {
        const run = drive(5000, k === null ? null : (t) => ({ k, c: 0, heading: heading || 0, length: 120, at: t }));
        const r = preview.render(run.c.ops, run.end + 500);
        assert.deepStrictEqual(r.errors, [], name);
        if (shots) fs.writeFileSync(path.join(shots, 'road-bend-' + name + '.png'), preview.png(800, 480, r.rgba));
        return r.rgba;
    };
    // The road's lit pixels' mean x in a row of the frame.
    const centre = (rgba, y) => {
        let sum = 0, n = 0;
        for (let x = 0; x < 800; ++x) { const o = (y * 800 + x) * 4; if (rgba[o] + rgba[o + 1] + rgba[o + 2] > 40) { sum += x; n++; } }
        return n ? sum / n : null;
    };
    const straight = shot('straight', null), left = shot('left', 0.006), right = shot('right', -0.006), tight = shot('left-clamped', 0.5);
    shot('left-heading', 0.004, 0.05);
    const far = 46 + 70, nearRow = 46 + 225;
    const s = centre(straight, far), l = centre(left, far), rr = centre(right, far);
    assert.ok(s !== null && l !== null && rr !== null, 'road at the far row');
    assert.ok(l < s - 15 && rr > s + 15, 'far: left ' + l + ' straight ' + s + ' right ' + rr);
    near(l + rr, 2 * s, 12);                                   // mirrored
    // The near field stays put: the ego's lane is where it was.
    assert.ok(Math.abs(centre(left, nearRow) - centre(straight, nearRow)) < 6, 'near field unmoved');
    assert.ok(centre(tight, nearRow) !== null, 'clamped: the road is still under the ego');
} else console.log('scene3d_bend: no headless Chromium, render check skipped');
console.log('scene3d_bend ok');
