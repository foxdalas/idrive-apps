// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What keeps the road whole when the head unit is busy: the dashes are sent
// with the time they stand for (`since`), so a message that waited does not
// make them jump, and the road and the car on it are marked to outlive a
// lapse of the 3D lease a little (`scene_long`), nothing of other cars or
// warnings. A renderer that offers neither is sent neither.
const assert = require('assert');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const preview = require('../tools/preview3d');

const road = { width: 3.5, sign: 1, offset: 0.1, sides: [], cars: [], acc: false, gap: 0 };
function drive(caps) {
    let now = 5000.25;
    const c = preview.recorder(() => now);
    c.caps = Object.assign({}, c.caps, caps);
    const d = new Drive3D(c, { info() {}, warn(m) { throw new Error(m); } });
    d.ready();
    for (let i = 0; i < 60; ++i, now += 50)
        d.frame({ active: true, on: true, road, stamp: i, turn: null, metres: null, routing: false, projected: false, final: null, warning: null, speed: 10 + i / 20,
            lines: { at: now, left: { type: 'DASHED', y: 1.75, length: 50 }, right: { type: 'SOLID', y: -1.75, length: 50 }, nextLeft: null, nextRight: null } }, now);
    return { c, d };
}
const { c, d } = drive({ animation_since: 1, scene_long: 2400 }), s = d.scene;
const dashes = c.ops.filter((e) => e.o && e.o.op === 'animate' && e.o.ref === s.dashVal.ref);
assert.ok(dashes.length > 3);
for (const e of dashes) assert.strictEqual(e.o.since, Math.round(e.t), 'as of the tick that worked it out');
// The phase goes on: each starts where the last one is at that moment.
const at = (e, t) => { const k = e.o.keys.split(' ').map((x) => x.split(':').map(Number)), l = k[k.length - 1]; return k[0][1] + (l[1] - k[0][1]) * (t - e.t) / l[0]; };
for (let i = 1; i < dashes.length; ++i) {
    const jump = at(dashes[i - 1], dashes[i].t) - at(dashes[i], dashes[i].t);
    assert.ok(Math.abs(jump - Math.round(jump)) < 1e-3, 'no jump: ' + jump);
}
assert.ok(c.ops.filter((e) => e.o && e.o.op === 'animate' && e.o.ref !== s.dashVal.ref).every((e) => e.o.since === undefined));
const long = new Set(c.ops.filter((e) => e.o && e.o.op === 'layer' && e.o.scene_long === 1).map((e) => e.o.ref));
const ref = (l) => (typeof l === 'number' ? l : l.ref);
const stays = [s.maskLayer, s.driveLayer, s.vignetteLayer, s.icon.layer, s.icon.shadowLayer, s.ribbon.layer].concat(Array.from(s.roadLayers.values()));
assert.deepStrictEqual(Array.from(long).sort(), stays.map(ref).sort(), 'the road, the car on it and the route along it');
for (const l of [s.carpet.layer, s.carpet.goLayer, s.lateral.rga, s.lateral.lcw, s.lateral.lsa, s.lateral.hoo, s.lateral.alc]) assert.ok(!long.has(ref(l)));
assert.ok(c.ops.every((e) => !e.o || e.o.long === undefined));

const old = drive({ animation_since: undefined, scene_long: undefined });
assert.ok(old.c.ops.every((e) => !e.o || (e.o.since === undefined && e.o.scene_long === undefined && e.o.long === undefined)));
console.log('scene3d_since ok');
