// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Idle cost: repeated notifications that change nothing do not run a HUD
// tick, a real change still ticks synchronously, and with nothing on the
// glass, or the ego icon alone, the timer only renews the heartbeat until
// traffic or a route appears.
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const { context, host, wait, until, FIX } = require('./fixture');

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1 }, lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'NONE' }] } };
}

(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    let ticks = 0;
    const tick = h._tick.bind(h);
    h._tick = () => { ticks++; return tick(); };
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'idle');

        // Repeated equal notifications: no tick of their own.
        let before = ticks;
        for (let i = 0; i < 50; i++) {
            ctx.emit('rawPositionData', FIX);
            ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 0 });
            ctx.emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 0 });
        }
        assert(ticks - before <= 1, 'repeated notifications ticked ' + (ticks - before) + ' times');

        // A change still ticks at once: a BMW warning withdraws synchronously.
        before = ticks;
        ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 2 });
        assert.strictEqual(ticks, before + 1);
        assert.strictEqual(h.programme.state, 'warning');
        ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 0 });
        assert.strictEqual(h.programme.state, 'no-marker');

        // Nothing on the glass: the timer runs at most every 250 ms and the
        // heartbeat is still renewed.
        await wait(300);
        before = ticks;
        const pulsed = h.pulsed;
        await wait(1500);
        assert(ticks - before <= 8, 'idle ticks ' + (ticks - before) + ' in 1.5 s');
        assert(h.pulsed > pulsed, 'heartbeat renewed while idle');
        assert(h.client.ready);

        // Position marker on: a fix that went stale and returns ticks at once.
        ctx.settings.set('positionMarker', true);
        await until(() => h.programme.state === 'marker', 'marker');
        const fix = setInterval(() => ctx.emit('rawPositionData', FIX), 500);
        // The icon alone, still, for three seconds: every 100 ms, the
        // heartbeat with it, and not every 50.
        await wait(3300);
        assert.strictEqual(h.programme.state, 'marker');
        before = ticks;
        let pulses = 0;
        const beat = h.client.heartbeat;
        h.client.heartbeat = function () { pulses++; return beat.apply(this, arguments); };
        await wait(1000);
        assert(ticks - before >= 6 && ticks - before <= 11, 'ticks with the icon alone ' + (ticks - before) + ' in 1 s');
        assert(pulses >= 5, 'heartbeats ' + pulses + ' in 1 s');
        h.client.heartbeat = beat;
        // The first sample of a road ticks at once and brings the beat back.
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        await wait(3300);
        assert.strictEqual(h.timerMs, 100);
        before = ticks;
        ctx.emit('cyclicSceneUpdate', scene(0));
        assert.strictEqual(ticks, before + 1, 'the first sample ticks');
        assert.strictEqual(h.timerMs, 50);
        clearInterval(fix);
        ctx.settings.set('roadView', false);
        ctx.settings.set('positionMarker', false);
        await until(() => h.programme.state === 'no-marker', 'idle again');

        // Road view: the first live traffic sample brings the 50 ms tick back.
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        const start = Date.now();
        const feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        try {
            await until(() => h.drive3d.shown, 'road shown', 3000);
            before = ticks;
            await wait(1000);
            assert(ticks - before >= 14, 'moving road ticks ' + (ticks - before) + ' in 1 s');
        } finally { clearInterval(feed); }
        console.log('PASS idle HUD skips repeated notifications and slows its timer with nothing on the glass');
    } finally {
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
