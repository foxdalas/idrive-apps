// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The speed-test cover beside the 3D driving scene, on the real host
// renderer (High3, guarded HUD): the cover's reservation is equality with
// its one rectangle, so while it is up the scene's mesh and effect layers
// and their canvases are all taken (no refusal of any kind), and the
// scene stays inside the G65 frame [0,800) x [46,286), never reaching
// KOMBI's speed and limit at y >= 286.
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const Cover = require('../package/javascript/cover030');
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
        lanes: [{ laneId: 7, available: true, centerY: .2, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}

(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const sent = [], refused = [];
    const send = h.client.send.bind(h.client);
    h.client.send = (m) => { if (m.op === 'canvas' || m.op === 'layer') sent.push(m); return send(m); };
    h.client.on('scene_refused', (op, ref, reason) => refused.push('scene ' + op + ' ' + ref + ' ' + reason));
    h.client.on('refused', (op, ref, reason) => refused.push(op + ' ' + ref + ' ' + reason));
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && h.client.g65Frame && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        ctx.settings.set('roadView', true);
        ctx.settings.set('hideSpeedTest', true);
        await until(() => ctx.handlers.cyclicSceneUpdate && ctx.handlers.drivingDirection, 'road and direction watched');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        ctx.emit('drivingDirection', { drivingDirectionConfirmed: 0 }, 'SpeedAcceleration');
        await until(() => h.pictures.has('cover') && h.pictures.get('cover').shown && h.drive3d.shown, 'cover and 3D scene up', 6000);
        await wait(300);
        assert(h.pictures.has('cover') && h.client.hudTest, 'the cover stays up beside the scene');
        assert.deepStrictEqual(refused, [], 'nothing refused while the cover is up');
        // More of the scene while the cover stands: the scene's own HUD
        // mesh and effect layers and a mesh in its canvas, sent again
        // under new refs, are taken (the reservation is the cover's one
        // rectangle, not the area around it).
        const coverRef = h.pictures.get('cover').ref, expired = [];
        h.client.on('expired', (ref) => expired.push(ref));
        const again = sent.filter((m) => m.op === 'layer' && (m.kind === 'mesh' || m.kind === 'effect'))
            .filter((m, i, all) => !m.canvas || all.findIndex((x) => x.canvas) === i)
            .map((m, i) => Object.assign({}, m, { ref: 900000 + i }));
        assert(again.length >= 3 && again.some((m) => m.canvas) && again.some((m) => !m.canvas && m.kind === 'effect'),
            'HUD mesh and effect and a canvas mesh: ' + again.map((m) => m.kind + (m.canvas ? '@canvas' : '')));
        assert(h.client.layers.has(coverRef) && !expired.includes(coverRef), 'the cover is up as they come');
        const before = refused.length;
        // Tracked as scene objects, so their events reach scene_layer and scene_refused.
        const states = new Map();
        h.client.on('scene_layer', (ref, state) => states.set(ref, state));
        again.forEach((m) => { h.client.tracked.add(m.ref); send(m); });
        await wait(300);
        assert.deepStrictEqual(refused.slice(before).filter((r) => / 9000\d\d /.test(r + ' ')), [],
            'scene layers beside the cover taken');
        assert(again.every((m) => states.has(m.ref)), 'each answered with a layer state: ' + again.map((m) => m.ref + ':' + states.get(m.ref)));
        assert(!expired.includes(coverRef) || h.client.hudTest === false, 'the cover is not removed for them');
        again.forEach((m) => send({ op: 'drop', ref: m.ref }));
        // The check above sees a refusal of such a ref: the cover's own
        // rectangle as a plain mesh is refused.
        h.client.tracked.add(900099);
        send(Object.assign({}, again.find((m) => !m.canvas && m.kind === 'mesh'), { ref: 900099 }, Cover.COVER));
        await until(() => refused.some((r) => / 900099 /.test(r + ' ')), 'a mesh at the cover rectangle refused', 1000);
        // The scene's layers drawn straight onto the HUD (its composite of
        // the offscreen canvases); the canvases themselves are offscreen,
        // in their own pixels, at most the frame's size.
        const onHud = sent.filter((m) => m.op === 'layer' && !m.canvas && (m.kind === 'mesh' || m.kind === 'effect'));
        const inCanvas = sent.filter((m) => m.op === 'layer' && m.canvas && (m.kind === 'mesh' || m.kind === 'effect'));
        const canvases = sent.filter((m) => m.op === 'canvas');
        assert(onHud.length >= 2 && inCanvas.length > 10 && canvases.length >= 1,
            'the scene: ' + onHud.length + ' on the HUD, ' + inCanvas.length + ' in canvases, ' + canvases.length + ' canvases');
        for (const m of onHud) {
            const x = m.x || 0, y = m.y || 0;
            assert(Number.isInteger(m.w) && Number.isInteger(m.h), 'sized: ' + m.ref);
            assert(x >= 0 && x + m.w <= 800 && y >= 46 && y + m.h <= 286,
                'inside the G65 frame, clear of KOMBI: ' + JSON.stringify([m.kind, x, y, m.w, m.h]));
            assert(!(x === Cover.COVER.x && y === Cover.COVER.y && m.w === Cover.COVER.w && m.h === Cover.COVER.h), 'not the cover rect');
        }
        for (const m of canvases) assert(m.w <= 800 && m.h <= 240, 'canvas at most the frame: ' + [m.w, m.h]);
        const meshes = onHud.concat(inCanvas), scene3d = onHud;
        console.log('PASS cover beside 3D: ' + meshes.length + ' mesh/effect layers and ' + scene3d.length +
            ' on the HUD taken while the cover is up, all in [0,800) x [46,286)');
    } catch (e) {
        console.error(ctx.notes.slice(-12).join('\n'));
        console.error(service.log().split('\n').slice(-12).join('\n'));
        throw e;
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
