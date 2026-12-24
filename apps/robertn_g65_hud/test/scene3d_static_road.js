// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 camera crane, the renderer adapter and the static road (STATIC
// scene type), down to the messages sent and, where a headless Chromium
// is present, an approximate WebGL render of them (tools/preview3d.js).
const assert = require('assert');
const camera = require('../package/javascript/scene3d/camera');
const { partState, layout, geometryBody } = require('../package/javascript/scene3d/adapter');
const road = require('../package/javascript/scene3d/road');
const { SceneTypes } = require('../package/javascript/scene3d/scenetype');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const pack = require('../package/javascript/scene3d/pack').open();
const preview = require('../tools/preview3d');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-3), a + ' vs ' + b);
// Part A §2.3 / §2.4: the crane values and the road at the frame edges.
const TABLE = { DEFAULT: [20.4079, 4.4901, 83.2573, -22.4464, 6.518, -11.58, 206.3],
    MANEUVER: [31.4173, 14.4670, 121.0691, -18.4646, 30.246, -12.35, 79.2],
    PREVIEW: [23.9132, 4.9855, 124.3815, -34.7505, 10.809, -17.86, 369.4],
    HIGHWAY: [12.8376, 3.1084, 333.0789, -85.4060, 18.061, -42.45, 633.1] };
for (const s of Object.keys(TABLE)) {
    const c = camera.crane(camera.STATES[s]), t = TABLE[s];
    near(c.hfov, t[0]); near(c.pitch, t[1]); near(c.distance, t[2]); near(c.originX, t[3]); near(c.position[1], t[4]);
    near(-camera.roadAt(c, 240), t[5], 0.01); near(-camera.roadAt(c, 0), t[6], 0.1);
}
// The look-at point (Origin) is the frame centre.
const def = camera.crane(camera.STATES.DEFAULT);
const mid = camera.pixel(def, [def.originX, 0, 0]);
near(mid[0], 400); near(mid[1], 120);

// G65 render states map one to one onto part fields.
const cover = partState(pack.element('Mesh_Cover').state);
assert.deepStrictEqual([cover.blend_src, cover.blend_dst, cover.blend_op_alpha, cover.depth_func, cover.depth_write, cover.cull],
    ['zero', 'one_minus_src_alpha', 'reverse_subtract', 'less', 0, 'none']);
assert.strictEqual(partState(pack.element('Mesh_BoundaryMarkings').state).depth, 0);
// Extra attributes pack into free components without the extension.
const alc = layout({ Position: 'xyz', TextureCoordinate: 'xy', TextureCoordinate2: 'xy', Color: 'xyz', TextureCoordinate1: 'x' }, false);
assert.strictEqual(alc.mask, 7);
assert.strictEqual(alc.macros.Color, 'a_color.xyz');
assert.ok(/a_normal|a_color\.w/.test(alc.macros.TextureCoordinate2 + alc.macros.TextureCoordinate1));
const ext = layout({ Position: 'xyz', TextureCoordinate1: 'xy' }, true);
assert.strictEqual(ext.macros.TextureCoordinate1, 'a_texcoord1.xy');
const body = geometryBody(7, 2, pack.mesh('UnitPlane'), layout({ Position: 'xyz', TextureCoordinate: 'xy' }, false));
assert.strictEqual(body.length, 17 + 4 * 5 * 4 + 6 * 2);
assert.deepStrictEqual([body.readUInt32LE(0), body.readUInt32LE(4), body.readUInt32LE(8), body.readUInt32LE(12), body[16]], [7, 2, 4, 6, 2]);

// The generic road: one 3.5 m lane from 200 m behind to 150 m ahead,
// SOLID markings 0.275 m wide, 0.10 m ridge, phase −(gap / 2)·(T / 18)
// for the profile's dash period T (scene: 9 m, 0.333 painted).
const D = road.CONFIG.dashLength, G = road.CONFIG.dashSpacing, TD = D + G, PH = -(G / 2) * (TD / 18);
const m = road.build(road.staticModel(150));
assert.deepStrictEqual([m.lanes.length, m.background.length, m.markings.length, m.highlight.length], [2, 4, 4, 1]);
const mk = m.markings[0];
assert.deepStrictEqual(mk.slice(0, 2), [200, 1.75]);
near(mk[8], 0.1); assert.strictEqual(mk[9], road.MARK.Solid + 100);   // outer near(mk[10], 200); near(mk[11], 0.275); near(mk[12], PH);
near(m.markings[1][12], PH + 200);
// Whole periods, rounded to the nearer one.
const whole = (L) => (L - L % TD + (L % TD > TD / 2 ? TD : 0)) / L;
near(road.dashScale('DASHED', 100), whole(100));
near(road.dashScale('DASHED', 120), whole(120));

// Scene types (Part C §6.1): EMPTY → STATIC over 1 s; STATIC → DYNAMIC
// through 700 ms of TRANSIENT; BASIC in 200 ms.
const st = new SceneTypes();
const on = { roadVisible: true, adas: true };
let s = st.update(on, 0);
assert.deepStrictEqual([s.type, s.ms, s.brightness, s.colorize, s.length], ['STATIC', 1000, 1, [1, 0, 0], 150]);
s = st.update(Object.assign({ dynamicActive: true }, on), 5000);
assert.deepStrictEqual([s.type, s.ms, s.brightness, s.maskAll], ['TRANSIENT', 700, 0, 1]);
assert.strictEqual(st.tick(5600), null);
s = st.tick(5700);
assert.deepStrictEqual([s.type, s.ms, s.colorize], ['DYNAMIC', 700, [0, 1, 0]]);
s = st.update({ roadVisible: true, lateralWarning: true }, 9000);
assert.deepStrictEqual([s.type, s.length], ['BASIC', 20]);
s = st.update({ roadVisible: false }, 9500);
assert.deepStrictEqual([s.type, s.ms, s.brightness], ['EMPTY', 200, 0]);

// The messages: road canvas cleared opaque black, the driving canvas
// with depth, the masking composite on the frame (0, 46, 800, 240), and
// the road layers in the road canvas in G65 draw order.
let now = 0;
const c = preview.recorder(() => now);
const sc = new Scene3D(c, { info() {}, warn() {} });
sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
assert.ok(sc.build());
sc.sceneType(new SceneTypes().update(on, 0), 0);
const ops = c.ops.filter((e) => e.o).map((e) => e.o);
const canv = ops.filter((o) => o.op === 'canvas');
// The G65 driving frame as PROTOCOL.md "Canvas passes" lays it out: R and
// D 4-sampled, D in R's buffers.
assert.deepStrictEqual(canv.map((o) => [o.w, o.h, o.depth, o.samples, o.clear]), [[800, 240, 1, 4, '0 0 0 1'], [800, 240, 1, 4, '0 0 0 0']]);
assert.strictEqual(canv[1].share, canv[0].ref);
assert.strictEqual(canv[0].share, undefined);
// Every part's shaders within the display's uniform vectors (256 / 224).
const { vectors } = require('../package/javascript/scene3d/adapter');
for (const o of ops.filter((x) => x.op === 'part')) assert.ok(vectors(o.vs) <= 256 && vectors(o.fs) <= 224, 'part ' + o.ref + '/' + o.part);
assert.strictEqual(vectors('uniform mat4 u_mvp;\n// uniform vec4 x[9];\n#define N 3\nuniform vec4 a[10], b;\nuniform sampler2D s;\n'), 15);
const layers = ops.filter((o) => o.op === 'layer');
assert.deepStrictEqual([layers[0].x, layers[0].y, layers[0].w, layers[0].h], [0, 46, 800, 240]);
const inR = layers.filter((o) => o.canvas === canv[0].ref).map((o) => o.z);
assert.deepStrictEqual(inR, [100, 150, 200, 300, 350]);
assert.ok(ops.some((o) => o.op === 'animate' && o.ref === sc.brightVal.ref && /1000:1$/.test(o.keys)));
assert.ok(c.ops.filter((e) => e.bin === 0x4d).length >= 6);
// No uniform is sent twice with the same value.
const seen = new Set();
for (const o of ops.filter((x) => x.op === 'uniform' && !/^u_i\d|u_count/.test(x.name))) {
    const k = o.ref + ':' + o.part + ':' + o.name + ':' + o.v;
    assert.ok(!seen.has(k), k);
    seen.add(k);
}

if (preview.chrome()) {
    now = 2000;
    const r = preview.render(c.ops, now);
    assert.deepStrictEqual(r.errors, []);
    const px = (x, y) => Array.from(r.rgba.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3));
    // Lane surface at the bottom centre, a marking near x 320, dark sky.
    // (the scene's TarmacDark, 5 7 16, above the rows the vignette darkens)
    assert.ok(px(400, 240)[2] > 12, 'no road at the bottom centre: ' + px(400, 240));
    assert.ok(px(400, 50).every((v) => v < 8), 'the screen mask leaves the top dark');
    assert.ok(px(100, 270).every((v) => v < 8), 'nothing beside the road');
} else console.log('scene3d_static_road: no headless Chromium, render check skipped');
console.log('scene3d_static_road ok');
// The renderer's part_set and canvas share when its hello has them, the
// older protocol's stand-ins (u_count in the shader, own buffers) when not.
{
    const { Adapter } = require('../package/javascript/scene3d/adapter');
    const run = (caps) => {
        const sent = [], notes = [];
        const cl = { caps, send: (o) => sent.push(o), sendBinary() {}, sceneRef: (() => { let r = 100; return () => ++r; })() };
        const ad = new Adapter(cl, { info() {}, warn: (t) => notes.push(t) });
        const R = ad.canvas({ w: 8, h: 8, depth: 1, samples: 4 });
        ad.canvas({ w: 8, h: 8, depth: 1, samples: 4, share: R });
        const l = ad.mesh({});
        ad.part(l, 1, { vs: 'void main(){}', fs: 'out vec4 o; void main(){}', state: { depthFunc: 'Disabled', cull: 'Disabled', blending: { opColor: 'Disabled' } }, instances: 4 });
        ad.count(l, 1, 3);
        return { sent, notes };
    };
    const now = run({ part_set: 1, canvas_share: 1, canvas_samples: 4 });
    assert.ok(now.sent.some((o) => o.op === 'part_set' && o.count === 3));
    assert.strictEqual(now.sent.find((o) => o.op === 'part').count, 0);
    assert.strictEqual(now.sent.filter((o) => o.op === 'canvas')[1].share, 101);
    assert.strictEqual(now.notes.length, 0);
    const old = run({});
    assert.ok(!old.sent.some((o) => o.op === 'part_set'));
    assert.ok(old.sent.some((o) => o.op === 'uniform' && o.name === 'u_count' && o.v === '3'));
    assert.strictEqual(old.sent.filter((o) => o.op === 'canvas')[1].share, undefined);
    assert.strictEqual(old.notes.length, 2);
    console.log('scene3d adapter caps ok');
}
