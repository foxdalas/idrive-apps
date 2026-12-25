// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app stalls past the 1200 ms 3D lease at the two moments of the drive
// of 25 Dec 2026 (HUD 0.6.8) that took the road and the G65 panels away
// for the rest of it, on the real host renderer:
//   16:20:38  the turn's overlay is made while the lapse waits for its
//             answer: the renderer refused its binds;
//   16:20:48  the 3D scene is being made: a layer is refused, and all
//             that is sent for it after that with "no such layer".
// Neither is a failure: once the lapse is answered both are made.
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const F = require('./fixture');
const { context, host, until, wait } = F;

if (!process.env.HUD_TEST_SERVICE) {
    const dir = require('path').resolve(__dirname, '../../../native/cluster-render');
    require('child_process').execFileSync('make', ['-C', dir, 'build/host/host_service'], { stdio: 'inherit' });
}
function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, absoluteVelocityX: 0,
            lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }], detectedObjects: [] } };
}
function stall(ms) { const t = Date.now(); while (Date.now() - t < ms) { /* the app does nothing else */ } }
const lapses = (log) => (log.match(/3D lease lapsed/g) || []).length;

async function run(name, fn) {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road watched');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        await fn(h, ctx, service);
        console.log(name + ' ok');
    } catch (e) {
        console.error(name + ': 3D off ' + h.drive3d.off + ', overlay failed ' + h.overlay.failed);
        throw e;
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
}
(async () => {
    // Each step of the making in turn is the one that comes after a stall.
    for (const at of [1, 3, 6]) await run('stall while the scene is made, step ' + at, async (h, ctx, service) => {
        const d = h.drive3d, later = d.later;
        let left = at;
        d.later = (step) => later(() => {
            if (d.scene.partial && left && !--left) stall(1600);
            step();
        });
        await until(() => lapses(service.log()) === 1, 'the lapse', 8000);
        await until(() => d.shown && h.drawn(), 'the road after all', 8000);
        assert.strictEqual(d.off, null);
    });
    await run('a turn comes with a stall', async (h, ctx, service) => {
        await until(() => h.drive3d.shown && h.drawn(), 'the road', 8000);
        await wait(500);
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        stall(1600);
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        h._tick();
        assert(h.overlay.sheet, 'the overlay is made before the lapse is known');
        await until(() => lapses(service.log()) === 1, 'the lapse', 2000);
        await until(() => h.overlay.visible && h.drive3d.shown, 'the panels and the road', 8000);
        await wait(1500);
        assert.strictEqual(h.overlay.failed, null);
        assert.strictEqual(h.drive3d.off, null);
        assert(h.overlay.visible && h.drive3d.shown);
        assert.strictEqual(lapses(service.log()), 1);
    });
    console.log('scene3d_stall ok');
})().catch((e) => { console.error(e); process.exit(1); });
