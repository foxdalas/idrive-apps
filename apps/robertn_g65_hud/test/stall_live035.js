// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
(async () => {
    // The real thing: the app stops for 3 s, the renderer hides it and shows
    // it again at its next word, the same client with the same layers. Then
    // for 5.6 s: the renderer drops it, and the recording says so once it is
    // back. Stopped, it times nothing.
    const F = require('./fixture'), Projection = require('../package/javascript/projection'), { stalls } = require('../package/javascript/stall030');
    const { scene } = require('./events030');
    const ctx = F.context(), host = await F.host(ctx, true), hud = new Projection(ctx);
    ctx.settings.set('roadView', true);
    ctx.settings.set('recordRoad', true);
    hud.start();
    await F.until(() => hud.client.ready && ctx.handlers.rawPositionData, 'ready');
    ctx.clear();
    ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
    await F.until(() => ctx.handlers.cyclicSceneUpdate && stalls.on, 'recording');
    const t0 = Date.now(), feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - t0)), 50);
    await F.wait(600);
    const stall = (ms) => { const stop = Date.now() + ms; while (Date.now() < stop) { /* the stall */ } };
    let cut = 0;
    hud.client.on('disconnected', () => { cut++; });
    await F.until(() => hud.drive3d.shown, 'the road', 5000);
    const refs = hud.drive3d.scene, asked = host.log().split('asking for scene').length;
    stall(3200);
    await F.until(() => /heartbeat back after 3\d{3} ms/.test(host.log()) && /geo16 9,10,\d{4},/.test(host.log()), 'back, and the stall told', 5000);
    await F.until(() => hud.drive3d.shown, 'the road again', 3000);
    assert(!cut && hud.drive3d.scene === refs, 'no reconnection, the same scene');
    assert.strictEqual(host.log().split('asking for scene').length, asked, 'the slot was never given back');
    assert(!/heartbeat expired/.test(host.log()));
    stall(5600);
    await F.until(() => /heartbeat expired/.test(host.log()) && /geo16 9,10,\d{4},/.test(host.log().split('heartbeat expired').pop()), 'the stall, after the reconnection', 12000);
    clearInterval(feed);
    hud.stop();
    assert(!stalls.on && !stalls.timer && !stalls.rows.length);
    await host.close();
    ctx.cleanup();
    console.log('PASS a stall of 3 s keeps the client, its scene and the slot; a longer one is recorded across the reconnection it causes');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
