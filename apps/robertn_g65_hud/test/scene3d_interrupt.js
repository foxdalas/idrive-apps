// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A lapse whose teardown is interrupted (Codex's probe, HUD 0.6.2): with
// the real host_service, as a renderer without scene_keep, the app stalls 900 ms, the service hides the 3D
// scene, and the teardown that answers it throws once at the first
// canvas. The app must try again, drop the canvases in order, and show
// the scene made again, without turning 3D off.
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const { context, host, until, older } = require('./fixture');

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}
const lapses = (log) => (log.match(/3D lease lapsed after (\d+) ms/g) || []).map((l) => +/(\d+) ms/.exec(l)[1]);
(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    older(h.client);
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
        // The teardown after the lapse throws once, at the first canvas it
        // drops: the retry must drop the rest newest first (a shared canvas
        // before the one it borrows), each once, or the renderer keeps the
        // old canvases and refuses the new scene's (8 MB canvas budget).
        const a = h.drive3d.scene.adapter, drop = a._drop.bind(a), canvases = a.refs.canvas.slice();
        assert(canvases.length >= 2, 'two canvases: ' + canvases);
        const dropped = [];
        let once = true;
        a._drop = function (ref) {
            if (canvases.includes(ref)) {
                // Only in the answer to the lapse: an error in another teardown
                // has the app wait 5 s by design (drive.js fail()).
                if (once && expired.length) { once = false; throw new Error('one teardown interruption'); }
                dropped.push(ref);
            }
            return drop(ref);
        };
        // The app stalls for 1600 ms: the service hides the scene 1200 ms
        // after the last renewal and says so with an epoch.
        // No tick runs before that event is read: one could take the scene
        // down on its own, with no lapse to answer.
        const tick = h._tick;
        h._tick = function () { if (expired.length) { delete h._tick; return tick.call(h); } };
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
        assert(!once, 'the teardown was interrupted');
        assert.deepStrictEqual(expired, [1], 'one lapse');
        assert.strictEqual(lapses(service.log()).length, 1);
        assert.deepStrictEqual(refused, [], 'the renderer takes the scene');
        assert(h.drive3d.shown && !h.drive3d.off);
        assert.deepStrictEqual(dropped, canvases.slice().reverse(), 'canvases dropped newest first, each once: ' + dropped);
        console.log('scene3d_interrupt ok');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
