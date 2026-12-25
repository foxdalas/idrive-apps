// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 camera state machine, guiding ribbon and manoeuvre points: their
// logic, the renderer keys they send and (with a headless Chromium) an
// approximate render.
const assert = require('assert');
const C = require('../package/javascript/scene3d/camstate');
const ribbon = require('../package/javascript/scene3d/ribbon');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const camera = require('../package/javascript/scene3d/camera');
const preview = require('../tools/preview3d');
const scenes = require('../tools/preview3d-scenes');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), a + ' vs ' + b);
const dyn = (g, o) => Object.assign({ guidance: g, projected: false, scene: 'DYNAMIC', laneLayer: false, joyRoadbook: false, living: false }, o);
// Requested state (§3.2).
assert.strictEqual(C.requested(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 1 })).state, 'MANEUVER');
assert.strictEqual(C.requested(dyn({ mode: 'HIGHWAY_CAM', remaining: 300, uid: 1 }, { laneLayer: true })).state, 'PREVIEW');
assert.strictEqual(C.requested(dyn({ mode: 'HIGHWAY_CAM', remaining: 300, uid: 1 })).state, 'HIGHWAY');
assert.strictEqual(C.requested(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 1 }, { scene: 'STATIC' })).state, 'DEFAULT');
assert.strictEqual(C.requested(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 1 }, { projected: true })).state, 'DEFAULT');
assert.strictEqual(C.requested(dyn(null, { joyRoadbook: true })).state, 'PREVIEW');
assert.strictEqual(C.requested(dyn(null, { joyRoadbook: true, living: true })).state, 'DEFAULT');
// Manoeuvre progress: a 300 m manoeuvre ramps from 100 m to 233.3 m passed.
near(C.progress(300, 100), 0); near(C.progress(300, 166.67), 0.5, 1e-4); near(C.progress(300, 233.34), 1);
near(C.progress(150, 50), 0.5);

let cs = new C.CameraStates();
let r = cs.update(dyn(null), 0, 0);
assert.deepStrictEqual([r.state, r.ms], ['DEFAULT', 0]);            // the first state snaps
r = cs.update(dyn({ mode: 'PREVIEW_CAM', remaining: 500, uid: 2 }), 0, 100);
assert.deepStrictEqual([r.state, r.ms], ['PREVIEW', 3000]);
assert.deepStrictEqual(r.keys[r.keys.length - 1].slice(1), C.PARAMS.PREVIEW);
cs.update(dyn({ mode: 'HIGHWAY_CAM', remaining: 900, uid: 3 }), 0, 5000);
r = cs.update(dyn(null), 0, 9000);
assert.deepStrictEqual([r.state, r.ms], ['DEFAULT', 7000]);         // leaving HIGHWAY
// A scene built on the way to a manoeuvre starts from the default view and
// closes in on the way, as one that was there before.
cs = new C.CameraStates();
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 1000, uid: 7 }), 0, 0);
assert.deepStrictEqual([r.state, r.ms, r.keys[0].slice(1)], ['MANEUVER', 0, C.PARAMS.DEFAULT]);
assert.strictEqual(cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 900, uid: 7 }), 100, 5000), null);
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 0, uid: 7 }), 900, 50000);
r.keys[r.keys.length - 1].slice(1).forEach((v, k) => near(v, C.PARAMS.MANEUVER[k]));
// Into MANEUVER: 80 ms segments as the car passes; x² for distance.
cs = new C.CameraStates();
cs.update(dyn(null), 0, 0);
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 7 }), 0, 100);
assert.deepStrictEqual([r.state, r.ms], ['MANEUVER', 0]);           // 300 m: held until 100 m passed
near(r.keys[0][1], C.PARAMS.DEFAULT[0]);
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 200, uid: 7 }), 166.67, 200);
assert.strictEqual(r.ms, 80);
const D = C.PARAMS.DEFAULT, M = C.PARAMS.MANEUVER, last = r.keys[r.keys.length - 1];
near(last[1], D[0] + (M[0] - D[0]) * 0.25, 1e-3);                  // x² at x = .5
near(last[3], D[2] + (M[2] - D[2]) * 0.125, 1e-4);                 // x³ for pitch
// Multi-manoeuvre preview: a new manoeuvre > 80 m away previews for 3 s.
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 150, uid: 8 }), 0, 1000);
assert.strictEqual(r.state, 'PREVIEW');
assert.strictEqual(cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 150, uid: 8 }), 5, 2000), null);
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 140, uid: 8 }), 5, 4100);
assert.strictEqual(r.state, 'MANEUVER');                           // the 3 s ran out
r = cs.update(dyn({ mode: 'MANEUVER_CAM', remaining: 75, uid: 9 }), 0, 5000);
assert.ok(!r || r.state === 'MANEUVER', 'no preview at 80 m or less');
// The preview runs out while the car stands: no new distance needed.
{
    const p = new C.CameraStates();
    p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 60, uid: 1 }), 0, 0);
    p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 2 }), 0, 100);
    assert.ok(!p.due(3000) && p.due(3100));
    const back = p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 300, uid: 2 }), 0, 3100);
    assert.ok(back.state === 'MANEUVER' && !p.due(3100));
}
// A segment cut short goes on from where the camera is, not from where it
// was going; so do the values linked to it.
{
    const p = new C.CameraStates(), link = new C.Linked({ DEFAULT: [0], MANEUVER: [1] });
    link.step(p.update(dyn(null), 0, 0));
    link.step(p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 150, uid: 1 }), 0, 10));
    const one = p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 100, uid: 1 }), 50, 100);
    const a = link.step(one), two = p.update(dyn({ mode: 'MANEUVER_CAM', remaining: 75, uid: 1 }), 25, 140), b = link.step(two);
    near(a[a.length - 1][1], 0.5);
    near(two.xs[0][1], 0.25, 0.02);
    near(b[0][1], 0.25, 0.02);
    near(b[b.length - 1][1], 0.75);
}

// Ribbon length (§7.1).
assert.strictEqual(ribbon.ribbonLength(150, { short: true }), 9);
assert.strictEqual(ribbon.ribbonLength(150, { final: 80 }), 81);
assert.strictEqual(ribbon.ribbonLength(50, { final: 80 }), 50);
assert.deepStrictEqual(ribbon.pointOn([[0, 0], [100, 0]], 40), [40, 0]);
assert.strictEqual(ribbon.pointOn([[0, 0], [100, 0]], 140), null);

let now = 0;
const c = preview.recorder(() => now);
const sc = new Scene3D(c, { info() {}, warn() {} });
sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
sc.build();
const route = { visible: true, path: [[0, 0], [150, 0]], route: { short: false, final: 80, secondaryStart: null }, laneChange: false, points: [80, 120], ms: 1000 };
let before = c.ops.length;
sc.ribbon.update(route, 0);
let sent = c.ops.slice(before).filter((e) => e.o).map((e) => e.o);
const grow = sent.find((o) => o.name === 'u_Distance');
assert.ok(/^0:0 .* 540:81$/.test(grow.keys), 'grows at 150 m/s: ' + grow.keys);
assert.ok(sent.some((o) => o.name === 'u_GlobalOpacity' && /1000:1$/.test(o.keys)));
assert.strictEqual(sent.filter((o) => o.name === 'u_count' && o.ref === sc.ribbon.points.ref && o.v === '1').length, 1, 'only the point on the ribbon');
before = c.ops.length;
sc.ribbon.update(route, 100);
assert.strictEqual(c.ops.length, before, 'same route: nothing sent');
sc.ribbon.update(Object.assign({}, route, { laneChange: true }), 200);
const loop = c.ops.slice(before).find((e) => e.o && e.o.name === 'u_HighlightAnimation');
assert.ok(loop.o.loop === 1 && /2500:1$/.test(loop.o.keys));
sc.ribbon.update(Object.assign({}, route, { visible: false }), 300);
before = c.ops.length;
sc.ribbon.tick(1300);
assert.ok(c.ops.slice(before).some((e) => e.o && e.o.name === 'u_Distance' && preview.keysOf(e.o) === '0:0'), 'faded out: grows again next time');
// The camera drives the boundary widths and the icon scale.
before = c.ops.length;
sc.road(require('../package/javascript/scene3d/road').staticModel(150));
sc.cameraInput(dyn(null), 0, 0);
sc.cameraInput(dyn({ mode: 'MANEUVER_CAM', remaining: 100, uid: 1 }), 0, 10);
sc.cameraInput(dyn({ mode: 'MANEUVER_CAM', remaining: 50, uid: 1 }), 50, 100);
let ws = c.ops.slice(before).filter((e) => e.o && e.o.name === 'u_wscale');
const parse = (k) => k.split(' ').map((x) => x.split(/[:,]/).map(Number));
let wk = parse(ws[ws.length - 1].o.keys);
[[0, 0.8, 0.9], [80, 0.95, 1.275]].forEach((k, n) => k.forEach((v, j) => near(wk[n ? wk.length - 1 : 0][j], v, 1e-5)));
sc.cameraInput(dyn({ mode: 'MANEUVER_CAM', remaining: 30, uid: 1 }), 20, 200);
ws = c.ops.slice(before).filter((e) => e.o && e.o.name === 'u_wscale');
wk = parse(ws[ws.length - 1].o.keys);
[80, 1, 1.4].forEach((v, j) => near(wk[wk.length - 1][j], v, 1e-5));   // MANEUVER reached

if (preview.chrome()) {
    const out = scenes.run(scenes.SCENES.find((s) => s.name === 'ribbon'));
    assert.deepStrictEqual(out.errors, []);
    const px = (x, y) => Array.from(out.rgba.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3));
    const b = px(393, 150);
    assert.ok(b[2] > 150 && b[2] > b[0] + 80, 'a blue ribbon ahead: ' + b);
} else console.log('scene3d_ribbon_camera: no headless Chromium, render check skipped');
console.log('scene3d_ribbon_camera ok');
