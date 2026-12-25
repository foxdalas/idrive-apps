// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D lease (native/cluster-render PROTOCOL.md "3D lease") and part_set
// as the app's client sends them: first against a fake socket, then the
// whole app against the real host_service (stall, hidden, resumed by the
// epoch; no lapse while it runs).
const assert = require('assert');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const Projection = require('../package/javascript/projection');
const { context, host, until } = require('./fixture');

// A client on a socket that keeps what is written.
function fake(hello) {
    const c = new ClusterRender('robertn_g65_hud', '/nonexistent');
    const out = [];
    c.sock = { destroyed: false, writableLength: 0, write(b) { out.push(JSON.parse(b.toString('utf8', 5))); return true; }, destroy() {} };
    const ev = (o) => {
        const b = Buffer.from(JSON.stringify(o)), m = Buffer.alloc(5 + b.length);
        m.writeUInt32LE(b.length + 1, 0);
        m[4] = 0x4a;
        b.copy(m, 5);
        c._data(m);
    };
    ev(Object.assign({ ev: 'hello', g65_hud: 1, g65_context: 1, g65_split: 1, guarded_hud: 2, backend: 'id7',
        targets: 'hud:800x480', part_set: 1 }, hello));
    return { c, out, ev };
}
{
    // No lease on an older service: no timer, scene_refresh never sent.
    const { c } = fake({});
    assert.strictEqual(c.lease, 0);
    c.sceneRef();
    assert(!c.refreshTimer);
    assert.strictEqual(c.sceneRefresh(1), false);
    c.close();
}
{
    const { c, out, ev } = fake({ scene_lease: 500 });
    assert.strictEqual(c.lease, 500);
    const ref = c.sceneRef();
    assert(c.refreshTimer, 'refreshes while connected');
    // part_set: bounded by the part's instances and the order range.
    c.send({ op: 'part', ref, part: 1, instances: 4 });
    assert.strictEqual(c.partSet(ref, 1, { count: 5 }), false);
    assert.strictEqual(c.partSet(ref, 1, { order: 1001 }), false);
    assert.strictEqual(c.partSet(ref, 2, { count: 1 }), false, 'no such part');
    assert.strictEqual(c.partSet(ref, 1, { count: 3 }), true);
    const first = out[out.length - 1];
    assert.deepStrictEqual([first.op, first.count, first.seq > 0], ['part_set', 3, true]);
    assert.strictEqual(c.partSet(ref, 1, { order: 7 }), true);
    // The service refuses the first: what we hold is its state plus the
    // later update, and a refusal for the lease is no scene failure.
    const refused = [];
    c.on('scene_refused', (op) => refused.push(op));
    ev({ ev: 'error', op: 'part_set', ref, part: 1, seq: first.seq, visible: 1, count: 0,
        reason: 'the 3D lease lapsed: refused until scene_refresh with epoch 1' });
    assert.deepStrictEqual(c.drawn(ref, 1), { op: 'part_set', ref, part: 1, visible: 1, count: 0, order: 7 });
    assert.deepStrictEqual(refused, []);
    ev({ ev: 'error', op: 'uniform', ref, reason: 'no such uniform' });
    assert.deepStrictEqual(refused, ['uniform']);
    // A lapse: no plain refresh until answered with its epoch.
    let expired = null;
    c.on('scene_expired', (e) => { expired = e; });
    ev({ ev: 'scene_expired', epoch: 3 });
    assert.strictEqual(expired, 3);
    assert.strictEqual(c.expiredEpoch, 3);
    assert(c.sceneRefresh(3, true));
    assert.deepStrictEqual(out[out.length - 1], { op: 'scene_refresh', epoch: 3 }, 'no discard to a service without it');
    c.caps.scene_discard = 1;
    ev({ ev: 'scene_expired', epoch: 4 });
    assert(c.sceneRefresh(4, true));
    assert.deepStrictEqual(out[out.length - 1], { op: 'scene_refresh', epoch: 4, discard: 1 });
    assert.strictEqual(c.expiredEpoch, null);
    c.retire(ref);
    assert(c.refreshTimer, 'still refreshed without objects (the renderer would spin)');
    c.close();
    assert(!c.refreshTimer, 'closed: no refresh');
}

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}
// A large write carries renewals inside it: a scene_refresh after every
// 32 KB while the lease is held, none while a lapse waits for its answer
// and none without a lease, so a renderer reading a slow scene build meets
// one well inside its 500 ms.
{
    const { c, out, ev } = fake({ scene_lease: 500 });
    const ref = c.sceneRef();
    const big = 'x'.repeat(4000);
    for (let i = 0; i < 40; i++) c.send({ op: 'set', ref, name: big });
    const ops = out.map((o) => o.op);
    const renewals = ops.filter((o) => o === 'scene_refresh').length;
    assert(renewals >= 4 && renewals <= 6, renewals + ' renewals in 160 KB');
    let run = 0, longest = 0;
    for (const o of ops) { run = o === 'scene_refresh' ? 0 : run + 1; longest = Math.max(longest, run); }
    assert(longest <= 9, 'at most 9 messages (36 KB) between renewals: ' + longest);
    ev({ ev: 'scene_expired', epoch: 1 });
    const n = out.length;
    for (let i = 0; i < 40; i++) c.send({ op: 'set', ref, name: big });
    assert.strictEqual(out.slice(n).filter((o) => o.op === 'scene_refresh').length, 0, 'none while the lapse waits');
    c.close();
    const plain = fake({});
    for (let i = 0; i < 40; i++) plain.c.send({ op: 'set', ref: 1, name: big });
    assert.strictEqual(plain.out.filter((o) => o.op === 'scene_refresh').length, 0, 'none without a lease');
    plain.c.close();
}
// A lapse is always answered and the scene made again, through frame():
// a teardown that throws once is tried again, then the scene is built
// from fresh data; one that keeps throwing turns the 3D scene off after
// three more tries, never before the lapse is answered.
{
    const { Drive3D } = require('../package/javascript/scene3d/drive');
    const road = { width: 3.6, offset: 0, sign: 1, sides: [], cars: [], acc: false, gap: 0, alpha: 1 };
    const run = (throws) => {
        const events = [], answers = [];
        const client = { on() {}, sceneRefresh: (e, d) => { answers.push([e, d]); return true; } };
        const d = new Drive3D(client, { info() {}, warn() {}, event: (e) => events.push(e) });
        d.ready();
        d.built = true;
        d.expired = 3;
        let tears = 0, builds = 0;
        d.scene.teardown = () => { if (++tears <= throws) throw new Error('once'); };
        d.scene.able = () => { ++builds; return false; };   // asked before each making
        let t = 1000;
        for (let k = 0; k < 40; k++, t += 100)
            d.frame({ active: true, on: true, road, stamp: k + 1, turn: null, metres: null, routing: false,
                projected: false, final: null, warning: null }, t);
        return { events, answers, tears, builds, off: d.off };
    };
    const once = run(1);
    assert.deepStrictEqual(once.answers, [[3, true]], 'answered once');
    assert.strictEqual(once.tears, 2, 'torn down again once');
    assert(once.builds > 0, 'made again from fresh data');
    assert.strictEqual(once.off, null, 'not off after one failed teardown');
    assert.deepStrictEqual(once.events, ['scene.answered']);
    const always = run(Infinity);
    assert.deepStrictEqual(always.answers, [[3, true]]);
    assert.strictEqual(always.builds, 0, 'nothing made while the old scene stays');
    assert(/could not be removed/.test(always.off), 'off after the tries: ' + always.off);
    assert.deepStrictEqual(always.events.slice(0, 2), ['scene.answered', 'scene.error']);
}
// dropAll after a throw: the next try drops the rest in the same order
// (newest first, layers before canvases), each ref once.
{
    const { Adapter } = require('../package/javascript/scene3d/adapter');
    const sent = [];
    let fail = 3;
    const client = { send: (o) => { if (o.op === 'drop' && --fail === 0) throw new Error('once'); if (o.op === 'drop') sent.push(o.ref); return true; },
        retire() {} };
    const a = new Adapter(client, { info() {}, warn() {} });
    a.refs.layer = [1, 2, 3];
    a.refs.canvas = [4, 5];
    a.refs.asset = [6];
    a.refs.value = [];
    assert.throws(() => a.dropAll(), /once/);
    a.dropAll();
    assert.deepStrictEqual(sent, [3, 2, 1, 5, 4, 6], 'each ref once, the order kept, the failed one retried: ' + sent);
}
const lapses = (log) => (log.match(/3D lease lapsed after (\d+) ms/g) || []).map((l) => +/(\d+) ms/.exec(l)[1]);
(async () => {
    {
        // The timer: a refresh about every 200 ms, none while a lapse waits.
        const { c, out, ev } = fake({ scene_lease: 500 });
        await new Promise((r) => setTimeout(r, 450));
        const n = out.filter((o) => o.op === 'scene_refresh').length;
        assert(n === 2, n + ' refreshes in 450 ms');
        ev({ ev: 'scene_expired', epoch: 1 });
        await new Promise((r) => setTimeout(r, 450));
        assert.strictEqual(out.filter((o) => o.op === 'scene_refresh').length, n);
        c.close();
    }
    {
        // Behind a scene build the renewal still goes into the queue; only
        // a reader that stopped (8 MB untaken) gets none.
        const { c, out } = fake({ scene_lease: 500 });
        c.sock.writableLength = 4 * 1024 * 1024;
        await new Promise((r) => setTimeout(r, 450));
        const n = out.filter((o) => o.op === 'scene_refresh').length;
        assert(n === 2, n + ' refreshes in 450 ms behind 4 MB');
        c.sock.writableLength = 8 * 1024 * 1024 + 1;
        await new Promise((r) => setTimeout(r, 450));
        assert.strictEqual(out.filter((o) => o.op === 'scene_refresh').length, n, 'none to a stopped reader');
        c.close();
    }
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const refused = [], expired = [], states = new Map();
    h.client.on('scene_refused', (op, ref, reason) => refused.push(op + ' ' + ref + ' ' + reason));
    h.client.on('scene_expired', (e) => expired.push(e));
    h.client.on('scene_layer', (ref, state) => states.set(ref, state));
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        assert.strictEqual(h.client.lease, 1200, 'the service leases 3D composites');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'idle');
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        await until(() => h.drive3d.shown && h.drawn(), '3D road shown', 6000);
        // Running: 200 ms refreshes hold the lease, no flapping.
        await new Promise((r) => setTimeout(r, 2500));
        assert.deepStrictEqual(expired, [], 'no lapse while the app runs');
        assert.deepStrictEqual(lapses(service.log()), []);
        assert(h.drive3d.shown);
        // The app stalls for 1600 ms: the service hides the scene 1200 ms
        // after the last renewal and says so with an epoch.
        const t = Date.now();
        while (Date.now() - t < 1600) { /* stall */ }
        await until(() => expired.length === 1, 'scene_expired', 1000);
        const lapse = lapses(service.log());
        assert.strictEqual(lapse.length, 1);
        assert(lapse[0] >= 1200 && lapse[0] < 1400, 'hidden ' + lapse[0] + ' ms after the last renewal');
        // Resumed by the epoch: made again and shown, nothing refused as a
        // failure.
        await until(() => /3D lease renewed at epoch 1/.test(service.log()), 'refresh with the epoch', 2000);
        await until(() => h.drive3d.shown && states.get(h.drive3d.scene.driveLayer) === 'shown', 'shown again', 6000);
        await new Promise((r) => setTimeout(r, 1500));
        assert.deepStrictEqual(expired, [1], 'one lapse');
        assert.strictEqual(lapses(service.log()).length, 1);
        assert.deepStrictEqual(refused, [], 'the renderer takes the scene');
        assert(h.drive3d.shown && !h.drive3d.off);
        console.log('scene3d_lease ok');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
