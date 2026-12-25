// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A turn on the HUD while the 3D scene is made again, on the real host
// renderer (High3, guarded HUD). The renderer counts our turn as a HUD
// hand-off only while the HUD holds no other layer of ours, and a change
// of that gives the HUD up for its quiet interval ("yielded to a
// pop-up"). So a scene made again (after a write backlog, after a lapsed
// 3D lease) is made before the old one goes: the turn stays shown and no
// yield is logged.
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
const yields = (log) => (log.match(/INCIDENT target hud lost: yielded to a pop-up/g) || []).length;

(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const targets = [];
    h.client.on('target', (t, s) => { if (t === 'hud') targets.push(s); });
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
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        await until(() => h.drive3d.shown && h.drawn() && h.pictures.has('turn'), 'turn and 3D scene shown', 8000);
        await wait(2000);
        const base = yields(service.log());
        const turnRef = h.pictures.get('turn').ref;
        // A write backlog: set aside, made again 5 s later.
        targets.length = 0;
        h.drive3d.scene.adapter.lost = true;
        await until(() => !h.drive3d.built, 'set aside', 1000);
        await until(() => h.drive3d.built, 'made again', 8000).catch((e) => { console.error('built', h.drive3d.built, 'off', h.drive3d.off, 'lost', h.drive3d.scene.adapter.lost, ctx.notes.slice(-5)); throw e; });
        await until(() => h.drive3d.shown, 'shown again', 4000);
        await wait(2500);
        // A lapsed 3D lease: the app stalls, the renderer hides the scene,
        // it is answered and made again.
        const t = Date.now();
        while (Date.now() - t < 1600) { /* stall */ }
        await until(() => /3D lease renewed at epoch 1/.test(service.log()), 'lease answered', 2000);
        await until(() => h.drive3d.shown, 'shown after the lapse', 6000);
        await wait(2500);
        assert.strictEqual(yields(service.log()), base, 'no yield to a pop-up');
        assert(!targets.some((s) => s !== 'shown'), 'the HUD stayed shown: ' + targets.join(' '));
        assert(h.pictures.has('turn') && h.pictures.get('turn').ref === turnRef && h.pictures.get('turn').shown, 'the turn stays');
        assert.strictEqual(h.lastTarget, 'slot.shown');
        console.log('scene3d_handoff ok');
    } catch (e) {
        console.error(service.log().split('\n').filter((l) => !/ layer \d+ on hud| asset \d+ on hud| canvas \d+ on hud/.test(l)).slice(-25).join('\n'));
        throw e;
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
