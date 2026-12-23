// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D driving scene in the HUD: Drive3D turns 030 samples, guidance
// and the bend warning into scene inputs, builds the scene only while the
// HUD draws and drops all of it otherwise; with the host renderer the
// Projection shows the road as the 3D scene, accepted without a refusal.
const assert = require('assert');
const { Drive3D, roles, guidance } = require('../package/javascript/scene3d/drive');
const preview = require('../tools/preview3d');
const Projection = require('../package/javascript/projection');
const { context, host, until } = require('./fixture');

// Roles: the FOLLOWING car in the ego lane is the ACC main target.
const road = { lane: 7, width: 3.6, offset: 0.1, sign: 1, sides: [], acc: true, assist: 'active',
    cars: [{ id: 3, kind: 'large', lane: 7, x: 30, lateral: 0, width: 2.4, following: true }],
    state: { left: 1, right: 1, change: 0, acc: 1, follow: 1, gap: 2 } };
assert.deepStrictEqual(roles(road)[0], { x: 30, y: 0, lane: 'EGO', classification: 'TRUCK', state: 'ACTIVE' });
assert.deepStrictEqual(roles(Object.assign({}, road, { cars: [Object.assign({}, road.cars[0], { following: false })] })),
    [null, null, null, null]);
assert.deepStrictEqual(guidance({ uid: 4 }, 180), { mode: 'MANEUVER_CAM', remaining: 180, uid: 4 });
assert.strictEqual(guidance({ uid: 4 }, null), null);

let now = 0;
const c = preview.recorder(() => now);
const notes = [];
const d = new Drive3D(c, { info: (m) => notes.push(m), warn: (m) => notes.push(m) });
d.ready();
const base = { active: true, on: true, road, stamp: 1, turn: null, metres: null, routing: false, projected: false,
    final: null, warning: null };
// Nothing wanted: nothing built.
d.frame(Object.assign({}, base, { on: false, road: null }), now);
assert.strictEqual(c.ops.length, 0);
d.frame(base, now);
assert(d.built && d.shown && d.type === 'DYNAMIC');
const layers = c.ops.filter((e) => e.o && e.o.op === 'layer').length;
assert(layers > 10, 'scene built: ' + layers + ' layers');
// The same sample again: the scene sends nothing for it.
now += 50;
let before = c.ops.filter((e) => e.o).length;
d.frame(base, now);
const again = c.ops.filter((e) => e.o).slice(before).filter((e) => e.o.op !== 'geometry' && e.o.op !== 'animate');
assert.deepStrictEqual(again.map((e) => e.o.op + ' ' + (e.o.name || '')), [], 'same sample: no scene message');
// A turn 150 m ahead moves the camera towards MANEUVER.
now += 50;
before = c.ops.length;
d.frame(Object.assign({}, base, { turn: { uid: 9 }, metres: 150, routing: true }), now);
now += 50;
d.frame(Object.assign({}, base, { turn: { uid: 9 }, metres: 120, routing: true }), now);
assert(c.ops.slice(before).some((e) => e.o && e.o.op === 'animate' && e.o.ref === d.scene.camVal.ref), 'camera moves');
assert(c.ops.slice(before).some((e) => e.o && e.o.name === 'u_Distance' && e.o.ref === d.scene.ribbon.layer.ref), 'route ribbon');
// Not drawing (a BMW warning, another app): every object dropped once.
before = c.ops.length;
d.frame(Object.assign({}, base, { active: false }), now);
const drops = c.ops.slice(before).filter((e) => e.o && e.o.op === 'drop').length;
const made = new Set(c.ops.slice(0, before).filter((e) => e.o && ['layer', 'canvas', 'asset', 'value'].includes(e.o.op))
    .map((e) => e.o.ref)).size;
assert.strictEqual(drops, made, 'all ' + made + ' objects dropped');
assert(!d.built && !d.shown);
assert(notes.some((n) => /030 gap: rabbits/.test(n)) && notes.some((n) => /030 gap: lsa/.test(n)), 'gaps logged');
assert.strictEqual(notes.filter((n) => /030 gap: lsa: no next/.test(n)).length, 1, 'each gap once');

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: .2, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}
(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const refused = [];
    h.client.on('scene_refused', (op, ref, reason) => refused.push(op + ' ' + ref + ' ' + reason));
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'idle');
        assert(!h.drive3d.built, 'nothing built before a road');
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        await until(() => h.drive3d.shown && h.drawn(), '3D road shown', 4000);
        assert(!h.pictures.has('context'), 'no 2D road picture');
        await new Promise((r) => setTimeout(r, 300));
        assert.deepStrictEqual(refused, [], 'the renderer takes the scene');
        ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 2 });
        assert.strictEqual(h.programme.state, 'warning');
        assert(!h.drive3d.built, 'a BMW warning drops the scene');
        console.log('scene3d_drive ok');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
