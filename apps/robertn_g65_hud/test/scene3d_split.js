// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A lapsed 3D lease answered while our later writes are held back, on the
// real host renderer (High3, guarded HUD) with a turn on the HUD: the app
// stalls 1600 ms, the renderer hides the scene (scene_expired), and every
// write after the answer (scene_refresh with the epoch) reaches it only
// 60 or 140 ms later. No layer of the old scene may show again, and the
// new scene shows only from a sample newer than the last one drawn.
// A renderer without scene_keep; with it nothing is dropped (scene3d_keep.js).
// Also: the projection not drawing when the lapse is answered, and no
// new sample after it.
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

// mode: 'split' (feed runs), 'inactive' (a BMW warning when the lapse is
// answered, gone 1 s later), 'stale' (no new sample for 1.5 s after it).
async function run(mode, delay) {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    F.older(h.client);
    const targets = [];
    h.client.on('target', (t, s) => { if (t === 'hud') targets.push(s); });
    let feed = null, start = 0;
    const feeding = () => { feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50); };
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        assert.strictEqual(h.client.caps.scene_discard, 1, 'the renderer takes discard');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road watched');
        start = Date.now();
        feeding();
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        await until(() => h.drive3d.shown && h.drawn() && h.pictures.has('turn'), 'turn and 3D scene shown', 8000);
        await wait(1500);
        const base = yields(service.log());
        targets.length = 0;
        const turnRef = h.pictures.get('turn').ref;
        // Every layer of the old scene, and the layer events the renderer
        // sends for them, read off the socket.
        const old = new Set(h.drive3d.scene.adapter.refs.layer);
        const oldShown = [], newShown = [];
        let expiredAt = 0, buf = Buffer.alloc(0);
        const sock = h.client.sock;
        sock.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            while (buf.length >= 4 && buf.length >= buf.readUInt32LE(0) + 4) {
                const size = buf.readUInt32LE(0) + 4;
                if (buf[4] === 0x4a) {
                    const o = JSON.parse(buf.toString('utf8', 5, size));
                    if (o.ev === 'scene_expired') expiredAt = Date.now();
                    if (o.ev === 'layer' && o.state === 'shown' && expiredAt) {
                        if (old.has(o.ref)) oldShown.push(o.ref);
                        else if (o.ref === h.drive3d.scene.driveLayer) newShown.push([o.ref, h.drive3d.sample]);
                    }
                }
                buf = buf.subarray(size);
            }
        });
        // Every write after the answer reaches the renderer `delay` ms later.
        const refresh = h.client.sceneRefresh.bind(h.client);
        let stale = null, answered = null;
        h.client.sceneRefresh = (e, discard) => {
            answered = { epoch: e, discard, built: h.drive3d.built };
            const ok = refresh(e, discard);
            sock.cork();
            setTimeout(() => sock.uncork(), delay);
            return ok;
        };
        stale = h.drive3d.sample;
        if (mode === 'stale') clearInterval(feed);
        const t = Date.now();
        while (Date.now() - t < 1600) { /* stall */ }
        if (mode === 'inactive') ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 2 });
        await until(() => answered, 'lapse answered', 2000);
        assert(answered.discard && !answered.built, 'answered with discard after the old scene went');
        await until(() => /3D lease renewed at epoch 1: client \d+'s composites left hidden \(discard\)/.test(service.log()),
            'discard taken', 2000);
        if (mode === 'inactive') {
            await wait(1000);
            assert(!h.drive3d.built, 'nothing made while the projection does not draw');
            ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 0 });
        } else if (mode === 'stale') {
            await wait(300);
            assert(!h.drive3d.built || h.drive3d.sample !== stale, 'not made from the old sample');
            await wait(1200);
            feeding();
        }
        await until(() => h.drive3d.shown && newShown.length, 'the new scene shown', 8000);
        assert(newShown.every(([, sample]) => sample !== stale), 'the new scene from new data: ' + JSON.stringify(newShown) + ' vs ' + stale);
        await wait(1000);
        assert.deepStrictEqual(oldShown, [], 'no layer of the old scene shown again');
        if (mode === 'split') {
            assert.strictEqual(yields(service.log()), base, 'no yield to a pop-up');
            assert(!targets.some((s) => s !== 'shown'), 'the HUD stayed shown: ' + targets.join(' '));
            assert(h.pictures.has('turn') && h.pictures.get('turn').ref === turnRef, 'the turn stays');
        }
        console.log('scene3d_split ' + mode + ' ' + delay + ' ms ok');
    } catch (e) {
        console.error(service.log().split('\n').filter((l) => !/ layer \d+ on hud| asset \d+ on hud| canvas \d+ on hud/.test(l)).slice(-20).join('\n'));
        throw e;
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
}

(async () => {
    await run('split', 60);
    await run('split', 140);
    await run('inactive', 60);
    await run('stale', 60);
})().catch((e) => { console.error(e); process.exit(1); });
