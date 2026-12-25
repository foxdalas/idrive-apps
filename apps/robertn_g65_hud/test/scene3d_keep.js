// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A lapsed 3D lease with a renderer that keeps the scene through it (hello
// scene_keep). In the drive of 25 Dec 2026 (HUD 0.6.9) each of 82 lapses in
// five minutes had the whole scene made again, about 1 MB, which starved the
// head unit into the next lapse, and dropped the HUD to BMW's content on the
// way. Now nothing is dropped or made: the scene is brought up to date while
// hidden and shows again as it is. First against a recorder, then the whole
// app against the real host renderer.
const assert = require('assert');
const preview = require('../tools/preview3d');
const Projection = require('../package/javascript/projection');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const F = require('./fixture');
const { context, host, until, wait } = F;

const road = (offset) => ({ width: 3.6, offset, sign: 1, sides: [], cars: [], acc: false, gap: 0, alpha: 1 });
const base = { active: true, on: true, icon: true, road: road(0), stamp: 1, turn: null, metres: null, assist: null,
    routing: false, projected: false, final: null, warning: null };
function rig() {
    const c = preview.recorder(() => 0), events = [], answers = [];
    Object.assign(c, { keep: true, lease: 500, sceneRefresh: (epoch, discard) => { answers.push([epoch, discard]); return true; } });
    const d = new Drive3D(c, { info() {}, warn() {}, event: (e) => events.push(e) });
    d.ready();
    const go = (at, o) => { const n = c.ops.length; d.frame(Object.assign({}, base, o), at); d.answer(at); return c.ops.slice(n).filter((e) => e.o).map((e) => e.o.op); };
    return { c, d, events, answers, go };
}
{
    const { c, d, events, answers, go } = rig();
    go(0);
    assert(d.built);
    c.emit('scene_layer', d.scene.driveLayer, 'shown');
    go(1000, { stamp: 2 });
    assert(d.up);
    c.emit('scene_expired', 1);
    assert(!d.up && d.state === 'hidden' && d.built, 'hidden, not gone');
    // The sample drawn before the app stood still does not bring it back.
    go(1600, { stamp: 2 });
    assert.deepStrictEqual(answers, [], 'not from the old sample');
    const ops = go(1650, { stamp: 3, road: road(0.5) });
    assert.deepStrictEqual(answers, [[1, undefined]], 'answered, nothing discarded, once the new one is drawn');
    assert(!ops.some((o) => ['layer', 'canvas', 'drop', 'part'].includes(o)), 'nothing made or dropped: ' + ops);
    assert(d.up, 'shown again');
    // Drawn just before the lapse was known: the app runs, answered at once.
    go(1700, { stamp: 4 });
    c.emit('scene_expired', 2);
    go(1750, { stamp: 4 });
    assert.strictEqual(answers.length, 2);
    // No road, or the projection stopped: there is no old one to show.
    c.emit('scene_expired', 3);
    go(5000, { on: false, road: null, stamp: null });
    assert.strictEqual(answers.length, 3);
    c.emit('scene_expired', 4);
    go(5050, { active: false });
    assert(!d.built && answers.length === 4, 'the lapse is answered with nothing up: the dock row waits for it');
    assert.deepStrictEqual(events.filter((e) => /lapsed|answered/.test(e)).length, 8);
    c.emit('scene_expired', 5);
    d.disconnected();
    d.answer(6000);
    assert.strictEqual(answers.length, 4, 'gone with the connection');
}
// The road feed ended while the app stood still: the road drawn before it is
// gone when the scene shows again, not faded out in view, whether it was
// there, already fading, or has a generic road to follow.
for (const kind of ['icon', 'fading', 'generic', 'changing']) {
    const { c, d, answers, go } = rig(), none = { road: null, stamp: null };
    const after = kind === 'generic' || kind === 'changing' ? Object.assign({ routing: true, generic: true }, none) : Object.assign({ on: false }, none);
    go(0);
    c.emit('scene_layer', d.scene.driveLayer, 'shown');
    go(1000, { stamp: 2 }); go(2000, { stamp: 3 }); go(2500, { stamp: 4 });
    assert(d.shown && d.scene._brightAt(2500) > 0.9);
    // The tick that runs before the lapse is known starts the ordinary way out.
    if (kind === 'fading' || kind === 'changing') { go(3100, after); assert(d.scene._brightAt(3110) > 0.5); }
    c.emit('scene_expired', 1);
    const rows = [], road3d = d.scene.road.bind(d.scene);
    d.scene.road = (m) => { rows.push(m.lanes.length); return road3d(m); };
    go(3120, after);
    assert.strictEqual(answers.length, 1, kind);
    assert.strictEqual(d.type, 'EMPTY', kind);
    assert.strictEqual(d.scene._brightAt(3120), 0, kind + ': dark as it shows again');
    assert.strictEqual(rows[rows.length - 1], 0, kind + ': and its lanes gone');
    go(3170, after);
    assert.strictEqual(d.type, kind === 'generic' || kind === 'changing' ? 'STATIC' : 'EMPTY', kind);
}
{
    // A lapse while the scene is made: the making goes on.
    const { c, d, answers } = rig(), turns = [];
    d.later = (f) => turns.push(f);
    d.frame(base, 0);
    turns.shift()();
    assert(d.making);
    c.emit('scene_expired', 1);
    assert(d.making, 'still being made');
    d.answer(50);
    assert.strictEqual(answers.length, 1);
    while (turns.length) turns.shift()();
    d.frame(base, 100);
    assert(d.built && !d.off);
}

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, absoluteVelocityX: 0,
            lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }], detectedObjects: [] } };
}
function stall(ms) { const t = Date.now(); while (Date.now() - t < ms) { /* the app does nothing else */ } }
const count = (log, re) => (log.match(re) || []).length;
(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx), refused = [], targets = [];
    h.client.on('scene_refused', (op, ref, why) => refused.push(op + ': ' + why));
    h.client.on('dock_refused', (op, ref, why) => refused.push('dock ' + op + ': ' + why));
    h.client.on('target', (t, s) => { if (t === 'hud') targets.push(s); });
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        assert.strictEqual(h.client.keep, true, 'the renderer keeps the scene');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road watched');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        await until(() => h.drive3d.shown && h.drawn() && h.overlay.visible, 'turn and road', 8000);
        await wait(1500);
        const refs = JSON.stringify(h.drive3d.scene.adapter.refs), sent = h.client.sentBytes;
        targets.length = 0;
        // Three in a row, as on the road.
        for (let n = 1; n <= 3; n++) {
            stall(1600);
            await until(() => count(service.log(), /3D lease lapsed/g) === n, 'lapse ' + n, 2000);
            const t = Date.now();
            await until(() => count(service.log(), /3D lease renewed at epoch \d+: client \d+'s composites shown again/g) === n && h.drive3d.shown,
                'back ' + n, 2000);
            assert(Date.now() - t < 600, 'back in ' + (Date.now() - t) + ' ms');
            await wait(700);
        }
        assert.strictEqual(JSON.stringify(h.drive3d.scene.adapter.refs), refs, 'the same scene all along');
        assert(h.client.sentBytes - sent < 400000, 'not sent again: ' + (h.client.sentBytes - sent) + ' bytes');
        assert.deepStrictEqual(refused, []);
        assert(!targets.some((s) => s !== 'shown'), 'the HUD stayed ours: ' + targets.join(' '));
        assert(h.overlay.visible && !h.overlay.failed && !h.drive3d.off);
        console.log('scene3d_keep ok');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
