// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
(async () => {
    // The real thing: the app stops for 3 s, the renderer drops it, and the
    // recording says so once it is back. Stopped, it times nothing.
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
    const stop = Date.now() + 3200;
    while (Date.now() < stop) { /* the stall */ }
    await F.until(() => /heartbeat expired/.test(host.log()) && /geo16 9,10,\d{4},/.test(host.log().split('heartbeat expired').pop()), 'the stall, after the reconnection', 12000);
    clearInterval(feed);
    hud.stop();
    assert(!stalls.on && !stalls.timer && !stalls.rows.length);
    await host.close();
    ctx.cleanup();
    console.log('PASS a stall is recorded across the reconnection it causes');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
