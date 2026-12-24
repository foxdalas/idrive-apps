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

// Waits end when their condition holds; the limit only bounds a failure.
const SLOW = 20000, ATTEMPTS = 4;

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
        await until(() => h.client.ready && h.client.g65Frame && ctx.handlers.rawPositionData, 'ready', SLOW);
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        ctx.settings.set('roadView', true);
        ctx.settings.set('hideSpeedTest', true);
        await until(() => ctx.handlers.cyclicSceneUpdate && ctx.handlers.drivingDirection, 'road and direction watched', SLOW);
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        const step = F.turn('RIGHT', '500');
        step.intersection.uid = 76;
        ctx.emit('guidanceState', 'ACTIVE');
        ctx.emit('conclusiveDart', { maneuver: step });
        ctx.emit('drivingDirection', { drivingDirectionConfirmed: 0 }, 'SpeedAcceleration');
        // The cover's and the scene's leases are short (500 ms): when this
        // process or the renderer is held up for longer (a loaded host),
        // the renderer takes the cover or hides the scene and the app
        // makes them again. A lapse is a fact of the host, not of what
        // is tested here, so everything below waits on the renderer's
        // answers, never on a sleep, and a step during which a lease
        // lapsed is void and done again on the new cover and scene, at
        // most ATTEMPTS times: a cover that goes whenever the scene's
        // layers come still fails.
        let lapses = 0;
        const expired = [];
        // What this test sent beside the scene. A scene made again must
        // not find them holding the old scene's canvas: they go at once.
        let probes = [];
        const clearProbes = () => {
            probes.forEach((ref) => { send({ op: 'drop', ref }); h.client.tracked.delete(ref); });
            probes = [];
        };
        const probe = (m) => { h.client.tracked.add(m.ref); probes.push(m.ref); send(m); };
        h.client.on('expired', (ref) => { expired.push(ref); lapses++; clearProbes(); });
        h.client.on('scene_expired', () => { lapses++; clearProbes(); });
        const states = new Map();
        h.client.on('scene_layer', (ref, state) => states.set(ref, state));
        const answered = (ref) => states.has(ref) || refused.some((r) => r.indexOf(' ' + ref + ' ') >= 0);
        const covered = () => h.pictures.has('cover') && h.pictures.get('cover').shown && h.client.hudTest;
        const up = () => covered() && h.drive3d.shown;
        // A step on a standing cover and scene: attempt(coverRef, n) sends
        // and returns the refs whose answers end it, then check(coverRef,
        // refs) asserts. Void when a lease lapsed or the app took its
        // cover back (no fresh speed after a stall) meanwhile.
        const beside = async (what, attempt, check) => {
            for (let n = 0; n < ATTEMPTS; ++n) {
                await until(() => up() || h.drive3d.off, 'cover and 3D scene up (' + what + ', attempt ' + (n + 1) + ')', SLOW);
                assert(up(), 'the 3D scene is on: ' + JSON.stringify(refused));
                clearProbes();
                const at = lapses, coverRef = h.pictures.get('cover').ref;
                const refs = attempt(coverRef, n);
                await until(() => lapses !== at || refs.every(answered), what + ': answered', SLOW);
                // Our answers came after everything sent before them was
                // handled, so a removal or refusal caused by it is in by now.
                const cover = h.pictures.get('cover');
                if (lapses === at && cover && cover.ref === coverRef) return check(coverRef, refs);
                console.error('cover3d034: a lease lapsed during "' + what + '" (attempt ' + (n + 1) + '): again');
            }
            throw new Error(what + ': a lease lapsed in each of ' + ATTEMPTS + ' attempts');
        };
        // More of the scene while the cover stands: the scene's own HUD
        // mesh and effect layers and a mesh in its canvas, sent again
        // under new refs, are taken (the reservation is the cover's one
        // rectangle, not the area around it). Only the standing scene's
        // layers: a scene made again has new canvases.
        const live = () => sent.filter((m) => m.op === 'layer' && (m.kind === 'mesh' || m.kind === 'effect') &&
            h.client.tracked.has(m.ref) && (!m.canvas || h.client.tracked.has(m.canvas)));
        let extra = [];
        await beside('scene layers beside the cover', (coverRef, n) => {
            assert.deepStrictEqual(refused, [], 'nothing refused while the cover is up');
            extra = live().filter((m, i, all) => !m.canvas || all.findIndex((x) => x.canvas) === i)
                .map((m, i) => Object.assign({}, m, { ref: 900000 + n * 100 + i }));
            assert(extra.length >= 3 && extra.some((m) => m.canvas) && extra.some((m) => !m.canvas && m.kind === 'effect'),
                'HUD mesh and effect and a canvas mesh: ' + extra.map((m) => m.kind + (m.canvas ? '@canvas' : '')));
            assert(h.client.layers.has(coverRef) && !expired.includes(coverRef), 'the cover is up as they come');
            // Tracked as scene objects, so their events reach scene_layer and scene_refused.
            extra.forEach(probe);
            return extra.map((m) => m.ref);
        }, (coverRef) => {
            assert.deepStrictEqual(refused, [], 'scene layers beside the cover taken, nothing refused while the cover is up');
            assert(extra.every((m) => states.has(m.ref)), 'each answered with a layer state: ' + extra.map((m) => m.ref + ':' + states.get(m.ref)));
            assert(up() && h.client.layers.has(coverRef) && !expired.includes(coverRef),
                'the cover stays up beside the scene and is not removed for them');
        });
        // The check above sees a refusal of such a ref: the cover's own
        // rectangle as a plain mesh is refused. (That refusal ends the 3D
        // scene, as any refusal of a scene object does: the last step.)
        await beside('a mesh at the cover rectangle', (coverRef, n) => {
            const ref = 900900 + n;
            probe(Object.assign({}, live().find((m) => !m.canvas && m.kind === 'mesh'), { ref }, Cover.COVER));
            return [ref];
        }, (coverRef, refs) => {
            assert(refused.some((r) => r.indexOf(' ' + refs[0] + ' ') >= 0) && !states.has(refs[0]),
                'a mesh at the cover rectangle refused: ' + states.get(refs[0]) + ' ' + JSON.stringify(refused));
            assert(covered(), 'the cover stays');
        });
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
