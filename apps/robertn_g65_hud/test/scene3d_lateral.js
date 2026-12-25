// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 lateral elements: LSA lines and hands-off walls, LCW bands, the
// emergency-corridor band and the ALC arrow: their logic, the renderer
// messages they send and (with a headless Chromium) an approximate render.
const assert = require('assert');
const L = require('../package/javascript/scene3d/lateral');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const camera = require('../package/javascript/scene3d/camera');
const pack = require('../package/javascript/scene3d/pack').open();
const preview = require('../tools/preview3d');
const scenes = require('../tools/preview3d-scenes');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), a + ' vs ' + b);
// Colour per state (§4.5).
assert.strictEqual(L.lsaColour('ACTIVE', 'INACTIVE', 'NORMAL', false), 'ACTIVE');
assert.strictEqual(L.lsaColour('ACTIVE', 'INACTIVE', 'HOO', false), 'HOO');
assert.strictEqual(L.lsaColour('ACTIVE', 'INACTIVE', 'NORMAL', true), 'RGA');
assert.strictEqual(L.lsaColour('WARNING', 'INACTIVE', 'CP60', false), 'WARNING_ACUTE');
assert.strictEqual(L.lsaColour('STANDBY', 'INACTIVE', 'NORMAL', false), 'INACTIVE');
assert.strictEqual(L.lsaColour('INACTIVE', 'WARNING', 'NORMAL', false), 'WARNING');   // next wins
assert.strictEqual(L.lsaColour('INACTIVE', 'INACTIVE', 'NORMAL', false), 'OFF');
// The mixer gives the ADAS tokens: the theme's (6BF653), and the scene
// file's own for the reference captures (C0FF00).
const hex = (c) => c.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
const { fromFile } = require('../package/javascript/scene3d/tokens');
const yellow = L.lsaMix(pack, 'WARNING', 'surface');
assert.strictEqual(hex(L.lsaMix(pack, 'ACTIVE', 'edge')), '6bf653');
fromFile(true);
assert.strictEqual(hex(L.lsaMix(pack, 'ACTIVE', 'edge')), 'c0ff00');
fromFile(false);
assert.ok(yellow[0] > 0.9 && yellow[2] < 0.1, 'warning surface yellow: ' + yellow);
// Arrow (§6.2) and the 030 lane-change mapping.
assert.deepStrictEqual(L.arrow('ACTIVE_LEFT', 'OFF'), { visible: true, colour: 'GREEN', dir: 1, size: 'BIG' });
assert.deepStrictEqual(L.arrow('SEARCH_RIGHT', 'OFF'), { visible: true, colour: 'GREY', dir: -1, size: 'SMALL' });
assert.strictEqual(L.arrow('OFF', 'OFF').visible, false);
assert.deepStrictEqual([1, 2, 3, 4, 0].map(L.laneChange030), ['ACTIVE_LEFT', 'ACTIVE_RIGHT', 'SEARCH_LEFT', 'SEARCH_RIGHT', 'OFF']);
// Strips sit on the lane edge, cut to length, in scene axes (−x ahead).
const s = L.strip(null, 1.75, 70);
assert.strictEqual(s.count, 1);
near(s.total, 70, 1e-6);
assert.deepStrictEqual([s.i0[0], s.i0[1], s.i1[2], s.i1[3]].map((v) => Math.round(v * 100) / 100 + 0), [0, 1.75, -70, 1.75]);

let now = 0;
const c = preview.recorder(() => now);
const sc = new Scene3D(c, { info() {}, warn() {} });
sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
sc.build();
const ops = (from) => c.ops.slice(from).filter((e) => e.o).map((e) => e.o);
const lat = { left: 'ACTIVE', right: 'WARNING', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
const input = { lateral: lat, style: 'NORMAL', lcw: 'NONE', emergency: 'NONE', laneChange: 'OFF', alg: 'OFF',
    scene: 'DYNAMIC', mask: 'COMBINED_MASK', path: null };
let before = c.ops.length;
sc.lateral.update(input, 0);
let sent = ops(before);
const grow = sent.filter((o) => o.name === 'u_Distance' && o.ref === sc.lateral.lsa.ref);
assert.strictEqual(grow.length, 2);
assert.ok(/^0:0 .* 490:35 .* 980:70$/.test(grow[0].keys), '70 m grows in 980 ms, eased: ' + grow[0].keys);
assert.ok(preview.keysOf(grow[0]).split(' ').some((k) => /^229:8\.98/.test(k)), 'accelerate, decelerate');
assert.ok(sent.some((o) => o.name === 'u_Opacity' && o.ref === sc.lateral.lsa.ref && /500:1$/.test(o.keys)), 'fades in over 500 ms');
assert.ok(!sent.some((o) => o.name === 'u_Opacity' && o.ref === sc.lateral.hoo.ref && /:1$/.test(o.keys)), 'no wall without HOO');
assert.ok(!sent.some((o) => o.ref === sc.lateral.alc.ref && o.name === 'u_count' && o.v === '1'), 'no arrow');
before = c.ops.length;
sc.lateral.update(input, 100);
assert.strictEqual(c.ops.length, before, 'same input: nothing sent');
// 2 m more within the running growth: no restart (3 m tolerance).
sc.lateral.update(Object.assign({}, input, { mask: 'REDUCED_MASK' }), 200);
assert.ok(ops(before).some((o) => o.name === 'u_Distance'), 'a 40 m shrink restarts');
// HOO wall, LCW, arrow.
before = c.ops.length;
sc.lateral.update(Object.assign({}, input, { style: 'HOO', lcw: 'RIGHT', laneChange: 'ACTIVE_LEFT' }), 1000);
sent = ops(before);
const wall = sent.filter((o) => o.ref === sc.lateral.hoo.ref && o.name === 'u_Opacity');
assert.strictEqual(wall.length, 1, 'the left wall only (LCW on the right)');
assert.strictEqual(wall[0].part, 1);
const band = sent.find((o) => o.ref === sc.lateral.lcw.ref && o.name === 'u_Opacity');
assert.ok(band.part === 2 && /200:1$/.test(band.keys), 'right LCW over 200 ms');
const tip = sent.find((o) => o.ref === sc.lateral.alc.ref && o.name === 'u_tip');
assert.ok(/500:-20,3\.5,0,1$/.test(tip.keys), 'big arrow to the next lane: ' + tip.keys);
// The LSA width follows the camera.
before = c.ops.length;
const dyn = (g) => ({ guidance: g, projected: false, scene: 'DYNAMIC', laneLayer: false, joyRoadbook: false, living: false });
sc.cameraInput(dyn(null), 0, 2000);
sc.cameraInput(dyn({ mode: 'PREVIEW_CAM', remaining: 500, uid: 1 }), 0, 2100);
const w = ops(before).filter((o) => o.name === 'u_Width' && o.ref === sc.lateral.lsa.ref);
const wl = w[w.length - 1].keys.split(' ').pop().split(':').map(Number);
assert.strictEqual(wl[0], 3000);
near(wl[1], 0.45, 1e-6);   // PREVIEW: 0.25 × 1.8
// Hidden: faded out, the distance returns to 0.
sc.lateral.update(Object.assign({}, input, { lateral: { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' } }), 3000);
before = c.ops.length;
sc.lateral.tick(3600);
assert.ok(ops(before).some((o) => o.name === 'u_Distance' && preview.keysOf(o) === '0:0'));

if (preview.chrome()) {
    const r = scenes.run(scenes.SCENES.find((x) => x.name === 'lsa-alc'));
    assert.deepStrictEqual(r.errors, []);
    const px = (x, y) => Array.from(r.rgba.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3));
    // The right line's brightest pixel across it (its edges are the
    // bright part, its surface translucent).
    let right = [0, 0, 0];
    for (let x = 430; x <= 452; ++x) if (px(x, 180)[0] > right[0]) right = px(x, 180);
    const arrowPx = px(300, 165);
    assert.ok(right[0] > 150 && right[1] > 120 && right[2] < 90, 'yellow right line: ' + right);
    assert.ok(arrowPx[1] > 150 && arrowPx[1] > arrowPx[0] + 40, 'green arrow: ' + arrowPx);
} else console.log('scene3d_lateral: no headless Chromium, render check skipped');
console.log('scene3d_lateral ok');
