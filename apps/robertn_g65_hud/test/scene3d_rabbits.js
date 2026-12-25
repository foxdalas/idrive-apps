// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 rabbits (sHUD mode): 030 classes onto G65 models, the four roles'
// placement and marker states, the baked class models, the messages, and
// (with a headless Chromium) an approximate render.
const assert = require('assert');
const R = require('../package/javascript/scene3d/rabbits');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const camera = require('../package/javascript/scene3d/camera');
const preview = require('../tools/preview3d');
const scenes = require('../tools/preview3d-scenes');

// Every SichtAbsicht class, by name and by number.
const want = { MOTORBIKE: 4, MOPED: 4, CYCLIST: 14, CAR_WITHOUT_TRAILER: 1, CAR_WITH_TRAILER: 1, VAN: 2, TRUCK: 3, TRUCK_WITH_TRAILER: 3, BUS: 3 };
Object.keys(want).forEach((k, i) => { assert.strictEqual(R.vehicleId(k), want[k], k); assert.strictEqual(R.vehicleId(i), want[k], k + ' ' + i); });
assert.strictEqual(R.vehicleId('RESERVED_0'), 1);
assert.deepStrictEqual(R.marker('TAKE_OVER_REQUEST'), { marker: 'RED', body: 'RED', blink: true });
assert.deepStrictEqual(R.marker('OVERRIDE'), { marker: 'WHITE', body: 'NONE', blink: false });
assert.deepStrictEqual(R.marker('OFF').marker, 'NONE');
// Placement: ego-like at least 11.75 m; whole lanes; 95 m only in STATIC.
assert.deepStrictEqual(R.place({ x: 5, y: 0.2, lane: 'EGO' }, true, 'DYNAMIC'), { x: 11.75, y: 0, heading: 0 });
const left = R.place({ x: 40, y: 3.4, lane: 'LEFT' }, false, 'DYNAMIC');
assert.ok(Math.abs(left.x - Math.hypot(40, 3.4)) < 1e-9 && left.y === 3.5);
assert.strictEqual(R.place({ x: 140, y: 0, lane: 'EGO' }, true, 'STATIC').x, 95);
assert.strictEqual(R.place({ x: 140, y: 0, lane: 'EGO' }, true, 'DYNAMIC').x, 140);
assert.deepStrictEqual(R.place({ x: -4, y: -3.4, lane: 'RIGHT' }, false, 'DYNAMIC'), { x: -4, y: -3.5, heading: 0 });

let now = 0;
const c = preview.recorder(() => now);
const sc = new Scene3D(c, { info() {}, warn() {} });
sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
sc.build();
// Every model bakes, small enough for one part each.
for (const id of Object.keys(R.MODELS).map(Number)) {
    const m = sc.rabbits.model(id);
    assert.ok(m.body && m.body.indices.length > 100 && m.shadow && m.texture, R.MODELS[id]);
    assert.ok(m.body.vertices < 65536 && m.body.indices.length + (m.wheels ? m.wheels.indices.length : 0) < 196605, R.MODELS[id]);
}
assert.strictEqual(sc.rabbits.model(1).body.indices.length, 26232);   // the sedan body alone
const layers = c.ops.filter((e) => e.o && e.o.op === 'layer' && e.o.z >= 290 && e.o.z < 300);
assert.strictEqual(layers.length, 4);
const main = { x: 30, y: 0, lane: 'EGO', classification: 'CAR_WITHOUT_TRAILER', state: 'ACTIVE' };
let before = c.ops.length;
sc.rabbits.update([main, null, null, null], 'DYNAMIC', 0);
const geo = c.ops.slice(before).filter((e) => e.bin === 0x4d).length;
assert.strictEqual(geo, 4, 'shadow, bracket, body, tyres');
before = c.ops.length;
sc.rabbits.update([Object.assign({}, main), null, null, null], 'DYNAMIC', 100);
assert.strictEqual(c.ops.length, before, 'same rabbit: nothing sent');
sc.rabbits.update([Object.assign({}, main, { state: 'TAKE_OVER_REQUEST' }), null, null, null], 'DYNAMIC', 200);
const blink = c.ops.slice(before).filter((e) => e.o && e.o.op === 'animate' && e.o.loop === 1);
assert.strictEqual(blink.length, 4, 'body, tyres, shadow and bracket blink');
assert.ok(/1000:/.test(blink[0].o.keys));
before = c.ops.length;
sc.rabbits.update([null, null, null, null], 'DYNAMIC', 300);
const hide = c.ops.slice(before).filter((e) => e.o && e.o.name === 'u_count' && e.o.v === '0');
assert.strictEqual(hide.length, 4, 'a vanished role hides at once');
before = c.ops.length;
sc.rabbits.update([Object.assign({}, main, { classification: 'BUS' }), null, null, null], 'DYNAMIC', 400);
now += 1500;   // geometry is replaced at most so often (adapter.js GEOMETRY_MS)
sc.adapter.tick(now);
assert.ok(c.ops.slice(before).filter((e) => e.bin === 0x4d).length >= 3, 'class change: new geometry');

if (preview.chrome()) {
    const r = scenes.run(scenes.SCENES.find((s) => s.name === 'dynamic-road-2-cars'));
    assert.deepStrictEqual(r.errors, []);
    let lit = 0;
    for (let y = 100; y < 160; ++y) for (let x = 360; x < 420; ++x) {
        const i = (y * 800 + x) * 4;
        if (r.rgba[i] + r.rgba[i + 1] + r.rgba[i + 2] > 200) lit++;
    }
    assert.ok(lit > 200, 'the ACC target car is drawn: ' + lit);
} else console.log('scene3d_rabbits: no headless Chromium, render check skipped');
console.log('scene3d_rabbits ok');
