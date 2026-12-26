// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The red light ahead and its stop line: which light counts, where the line
// is, what the scene draws and when, and one subscription for it.
const assert = require('assert');
const { Lights030, UNIT, BEYOND, LEASE_MS } = require('../package/javascript/lights030');
const { StopLine, CFG, place, STRETCH_MS } = require('../package/javascript/scene3d/stopline');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const { length } = require('../package/javascript/scene3d/acc');
const { recorder } = require('../tools/preview3d');

const light = (id, x, colour, more) => Object.assign({ trafficLightID: id, trafficLightPositionX: x, trafficLightPositionY: 124, trafficLightPositionZ: 55,
    trafficLightStatus: 0, trafficLightArrow: 0, trafficLightIndicateDirection: 0, trafficLightColor: colour, qualityRecognitionTrafficLight: 3 }, more);
const none = light(63, 255, 15);
const near = (a, b, e) => assert(a !== null && Math.abs(a - b) <= (e || 1e-6), a + ' for ' + b);
function feed(list, speed) {
    const s = { t: 1000, v: speed || 0 };
    s.l = new Lights030(() => s.t, () => s.v);
    for (const m of list) { s.l.take(m); s.t += 50; }
    return s;
}
// Red, from the second message on; the line stands before the light.
assert.strictEqual(feed([light(1, 100, 0)]).l.stop(), null);
near(feed([light(1, 100, 0), light(1, 100, 0)]).l.stop(), 100 * UNIT - BEYOND);
near(feed([light(1, 12, 0), light(1, 12, 0)]).l.stop(), 0);
// No light for our whole road, too far, another colour, no light at all.
for (const bad of [{ trafficLightArrow: 2 }, { trafficLightIndicateDirection: 1 }, { trafficLightColor: 2 }, { trafficLightColor: 15 }, { trafficLightColor: 1 },
    { trafficLightPositionX: 252 }, { trafficLightPositionX: 255 }, { trafficLightPositionX: undefined }, { trafficLightID: 63 }, { trafficLightID: 'a' }])
    assert.strictEqual(feed([0, 0, 0].map(() => light(1, 100, 0, bad))).l.stop(), null, JSON.stringify(bad));
for (const bad of [null, undefined, 4, {}]) assert.strictEqual(feed([bad, bad]).l.stop(), null);
// Several lights in turn, a message without one between them.
const R = light(1, 100, 0), G = light(2, 104, 2), G2 = light(3, 200, 2);
near(feed([R, none, R, none]).l.stop(), 40);
assert.strictEqual(feed([R, G, R, G]).l.stop(), null, 'a green one beside it: nobody knows which is ours');
near(feed([R, G2, R, G2]).l.stop(), 40);
assert.strictEqual(feed([light(3, 200, 0), light(1, 100, 2), light(3, 200, 0), light(1, 100, 2)]).l.stop(), null, 'the near one is green');
// Any other colour beside it hides it, from one message; a new red one does
// not place it; a green one coming near counts from where it was last seen.
for (const c of [1, 2, 3, 15, undefined]) assert.strictEqual(feed([R, R, light(2, 104, c)]).l.stop(), null, 'colour ' + c);
assert.strictEqual(feed([R, R, G, light(2, 104, 1)]).l.stop(), null, 'green, then yellow');
near(feed([R, R, light(2, 72, 0)]).l.stop(), 40);
near(feed([R, R, light(2, 72, 0), light(2, 72, 0)]).l.stop(), 26);
assert.strictEqual(feed([R, R, light(2, 140, 2), light(2, 115, 2)]).l.stop(), null);
assert.strictEqual(feed([R, R, light(1, 110, 0), light(2, 136, 2)]).l.stop(), null);
// Its place no longer said: gone.
for (const x of [0, undefined, 252]) assert.strictEqual(feed([R, R, light(1, x, 2)]).l.stop(), null, 'x ' + x);
// It turns green: gone at once. Nothing more of it: gone after the lease.
{
    const s = feed([R, R]);
    s.l.take(light(1, 100, 2));
    assert.strictEqual(s.l.stop(), null);
    const q = feed([R, R]);
    q.t += LEASE_MS - 60;
    near(q.l.stop(), 40);
    q.t += 20;
    assert.strictEqual(q.l.stop(), null);
}
// The car's speed carries it on between messages; one step of its place
// does not make it jump.
{
    const s = feed([R, R], 10);
    s.t += 450;
    near(s.l.stop(), 40 - 5.5 + .125);
    const before = s.l.stop();
    s.l.take(light(1, 94, 0));
    assert(Math.abs(s.l.stop() - before) < 1);
    s.l.lost();
    assert.strictEqual(s.l.stop(), null);
}
// The G65's place for it, and the carpet that ends there.
assert.deepStrictEqual([place(40), place(0), place(7.75), place(200)], [44, CFG.nearest, 11.75, null]);
{
    const lateral = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    const at = (stopLine) => length({ lateral, scene: 'DYNAMIC', mask: 'NO_MASK', target: { x: 60, egoLane: true }, stopLine });
    assert.deepStrictEqual([at(44).carpet, at(44).source, at(70).carpet, at(null).carpet], [44, 'STOPLINE', 60, 60]);
}
// What the renderer gets: shown and gone at once, its place run on.
{
    let now = 0;
    const c = recorder(() => now), scene = new Scene3D(c, { info() {}, warn(m) { throw new Error(m); } });
    scene.build();
    const s = scene.stopLine, ref = s.placeVal.ref, refs = s.layers.map((l) => l.ref);
    const ops = () => c.ops.splice(0).map((x) => x.o).filter((o) => o && (o.ref === ref || refs.indexOf(o.ref) >= 0));
    ops();
    assert.strictEqual(s.update(null, 10, now), null);
    assert.strictEqual(ops().length, 0);
    assert.strictEqual(s.update(40, 10, now), 44);
    let o = ops();
    const run = o.find((x) => x.op === 'animate');
    assert.deepStrictEqual(run.keys.split(' ').map((k) => k.split(':').map(Number)), [[0, 44], [STRETCH_MS, 34]]);
    assert.deepStrictEqual(o.filter((x) => x.op === 'part_set').length, 2, 'both parts');
    for (now = 50; now < 850; now += 50) s.update(40 - now / 100, 10, now);
    assert.strictEqual(ops().length, 0, 'nothing more while it is where it should be');
    now = 950;
    s.update(30.5, 10, now);
    assert.strictEqual(ops().length, 1);
    // Braking: sent again once it is off.
    now = 1300;
    s.update(29.5, 5, now);
    o = ops();
    assert.strictEqual(o.length, 1);
    // It glides there from where it was drawn; no key twice at one time.
    const keys = o[0].keys.split(' ').map((k) => k.split(':').map(Number));
    near(keys[0][1], 31, .01);
    near(keys[keys.length - 1][1], 28.5, .01);
    assert.strictEqual(new Set(keys.map((k) => k[0])).size, keys.length);
    // Another line: there at once.
    s.update(60, 5, now + 50);
    near(Number(ops()[0].keys.split(' ')[0].split(':')[1]), 64, .01);
    // Standing: still.
    now = 3000;
    s.update(0, 0, now);
    ops();
    for (; now < 6000; now += 50) s.update(0, 0, now);
    assert(ops().length <= 1, 'nothing to send while the car stands');
    s.update(null, 0, now);
    assert.deepStrictEqual(ops().filter((x) => x.op === 'part_set').map((x) => x.count), [0, 0]);
}
// One subscription: the recorder's while it records.
{
    const { Sources030 } = require('../package/javascript/sources030');
    const { IFACE } = require('../package/javascript/roadrecord030');
    const src = Object.create(Sources030.prototype);
    let open = 0;
    Object.assign(src, { lights: new Lights030(() => 0, () => 0), geometry: null,
        watch: (name) => { assert.strictEqual(name, IFACE.lights); open++; return () => open--; } });
    src.trafficLights(true); src.trafficLights(true);
    assert.strictEqual(open, 1);
    src.geometry = {}; src._lights();
    assert.strictEqual(open, 0);
    src.geometry = null; src._lights();
    assert.strictEqual(open, 1);
    src.trafficLights(false);
    assert.strictEqual(open, 0);
}
console.log('lights030 ok');
