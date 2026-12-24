// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Records what the G65 HUD app (apps/robertn_g65_hud) writes to the service
// during a drive, for test/g65_bench.cpp to replay (make bench):
//
//   node tools/g65_trace.js OUT [SECONDS] [APP_DIR] [drive|still]
//
// The whole app runs against build/host/host_service (the guarded HUD of
// 030), on the app's own test bus (its test/fixture.js). The drive: the 3D
// road view on, a Traffic030 sample every 100 ms with the ego's offset in
// its lane and the followed car moving, guidance active with the distance
// to the turn falling once a second, a new turn every 8 s and the lane row
// changing every 4 s. `still` records the car standing instead: the same
// scene with every sample the same (the ego in the middle of its lane, the
// followed car 32 m ahead), no guidance. A proxy socket between the two
// keeps every write of the app with its time.
//
// The trace: "CRTRACE1", then for each write u32 ms since the first | u32
// length | the bytes (little-endian).
const fs = require('fs'), net = require('net'), path = require('path');

const OUT = process.argv[2], SECONDS = +(process.argv[3] || 40);
const APP = path.resolve(process.argv[4] || path.join(__dirname, '../../../apps/robertn_g65_hud'));
const STILL = process.argv[5] === 'still';
if (!OUT || !(SECONDS > 0) || (process.argv[5] && !STILL && process.argv[5] !== 'drive')) {
    console.error('usage: node g65_trace.js OUT [SECONDS] [APP_DIR] [drive|still]');
    process.exit(2);
}
const F = require(path.join(APP, 'test/fixture'));
const Projection = require(path.join(APP, 'package/javascript/projection'));
const { until } = F;

// What the test bus gives the app's own Traffic030 playout: lanes and cars.
function bus(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: .2, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}
// The Traffic030 view the 3D scene is fed (traffic030.js view()), a new
// sample every 100 ms: the playout knows which side is left only after two
// lane changes, so the bus alone leaves the lane offset out.
function view(stamp) {
    const t = STILL ? 0 : stamp / 10;
    return { width: 3.6, offset: .35 * Math.sin(t * .6), sign: 1,
        sides: [{ id: 8, center: 3.6, width: 3.6 }, { id: 6, center: -3.6, width: 3.6 }], acc: true, gap: 2,
        assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
        cars: [{ id: 3, kind: 'car', lane: 7, x: 32 + 9 * Math.sin(t * .4), lateral: 0, width: 1.9, following: true, alpha: 1 }] };
}
const OTHER_LANES = { rows: [{ recommendedCarPositionLaneIndex: 1, lanes: [
    { isHighlighted: true, directionsToFollow: ['LEFT'] }, { otherDirections: ['STRAIGHT_ON'] }] }] };

(async () => {
    const ctx = F.context(), service = await F.host(ctx, true);
    const chunks = [];
    let first = 0, feed = null, tick = null;
    const proxy = net.createServer((app) => {
        const s = net.connect(service.socket);
        app.on('data', (b) => {
            if (!first) first = Date.now();
            chunks.push([Date.now() - first, Buffer.from(b)]);
            s.write(b);
        });
        s.on('data', (b) => app.write(b));
        app.on('close', () => s.destroy());
        s.on('close', () => app.destroy());
        app.on('error', () => {});
        s.on('error', () => {});
    });
    const proxied = path.join(ctx.dataDir, 'proxy.sock');
    await new Promise((ok) => proxy.listen(proxied, ok));
    process.env.HUD_CLUSTER_SOCKET = proxied;
    const h = new Projection(ctx);
    const frame = h.drive3d.frame.bind(h.drive3d), t3 = Date.now();
    h.drive3d.frame = (i, now) => {
        if (i.on && i.road) {
            const stamp = Math.floor((Date.now() - t3) / 100);
            i = Object.assign({}, i, { stamp, road: view(stamp) });
        }
        frame(i, now);
    };
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'the app connected');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'the app idle');
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'the road subscription');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', bus(Date.now() - start)), 100);
        await until(() => h.drive3d.shown && h.drawn(), 'the 3D road shown', 8000);
        if (!STILL) ctx.emit('guidanceState', 'ACTIVE');
        let metres = 900, n = 0;
        if (!STILL) tick = setInterval(() => {
            metres = metres > 50 ? metres - 25 : 900;
            n++;
            const right = n % 16 < 8;
            const step = F.turn(right ? 'RIGHT' : 'LEFT', String(metres), right ? 'First Street' : 'Second Street');
            step.intersection.uid = 70 + Math.floor(n / 8);
            ctx.emit('conclusiveDart', { maneuver: step });
            ctx.emit('rawPositionData', F.FIX);
            if (n % 4 === 0) ctx.emit('currentLaneGuiding', n % 8 ? F.LANES : OTHER_LANES, '.Guidance');
        }, 1000);
        await new Promise((ok) => setTimeout(ok, SECONDS * 1000));
        const parts = [Buffer.from('CRTRACE1')];
        for (const [ms, b] of chunks) {
            const head = Buffer.alloc(8);
            head.writeUInt32LE(ms, 0);
            head.writeUInt32LE(b.length, 4);
            parts.push(head, b);
        }
        fs.writeFileSync(OUT, Buffer.concat(parts));
        console.log('g65_trace: ' + chunks.length + ' writes, ' + chunks.reduce((a, c) => a + c[1].length, 0) + ' bytes in ' +
            chunks[chunks.length - 1][0] + ' ms' + (ctx.errors.length ? ', ' + ctx.errors.length + ' app errors' : ''));
        if (ctx.errors.length) process.exitCode = 1;
    } finally {
        clearInterval(feed);
        clearInterval(tick);
        h.stop();
        proxy.close();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
