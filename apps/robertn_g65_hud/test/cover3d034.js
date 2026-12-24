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
// The renderer's leases, and a stall long enough to lapse one: the app's
// heartbeats are at most 100 ms apart and its tick 50 ms.
const LEASE_MS = 500, STALL_MS = LEASE_MS - 150;
// How long after a stall its lapse can still show: by then the app's next
// heartbeats have renewed the leases.
const FRESH_MS = LEASE_MS / 2;

(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const sent = [], refused = [];
    const send = h.client.send.bind(h.client);
    h.client.send = (m) => { if (m.op === 'canvas' || m.op === 'layer') sent.push(m); return send(m); };
    h.client.on('scene_refused', (op, ref, reason) => refused.push('scene ' + op + ' ' + ref + ' ' + reason));
    h.client.on('refused', (op, ref, reason) => refused.push(op + ' ' + ref + ' ' + reason));
    let feed = null, monitor = null;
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
        // The cover's and the scene's leases are short (LEASE_MS): when
        // this process or the renderer is held up for about that long (a
        // loaded host), the renderer takes the cover or hides the scene
        // and the app makes them again. Such a lapse is a fact of the
        // host, not of what is tested here: everything below waits on the
        // renderer's answers, never on a sleep, and a step during which a
        // lease lapsed is done again on the new cover and scene, at most
        // ATTEMPTS times. But only a lapse that is proven: the stall that
        // explains it was measured here (this process's own timer, or the
        // renderer's answer to a ping on its stdin, late by STALL_MS),
        // inside the same attempt, and the loss was seen during it or
        // within FRESH_MS of its end.
        // A cover or scene that goes without one fails the test at once.
        const stalls = [], losses = [];
        let beat = Date.now(), pinged = 0, pingedAt = 0, ponged = 0, watched = 0;
        const taken = new Set();
        service.p.stdout.on('data', (b) => {
            if (!/budget/.test(String(b)) || ponged === pinged) return;
            const now = Date.now();
            if (now - pingedAt >= STALL_MS) stalls.push({ from: pingedAt, to: now, who: 'the renderer answered late' });
            ponged = pinged;
        });
        monitor = setInterval(() => {
            const now = Date.now();
            if (now - beat >= STALL_MS) stalls.push({ from: beat, to: now, who: 'this process was held up' });
            beat = now;
            // The cover gone or another one, and not by the renderer's
            // word: the app took it back. Stamped when first seen.
            const cover = h.pictures.get('cover'), ref = cover ? cover.ref : 0;
            if (watched && ref !== watched && !taken.has(watched)) losses.push({ what: 'the app took its cover ' + watched + ' back', at: now });
            watched = ref;
            if (ponged === pinged && now - pingedAt >= 100) { pinged++; pingedAt = now; service.command('budget'); }
        }, 20);
        // Every stall up to now is on record: a ping sent from here on is answered.
        const measured = async () => {
            const from = pinged;
            await until(() => ponged > from, 'the renderer answers a ping', SLOW);
        };
        // The stall a loss seen at `at` came from: one it fell into or
        // followed at once. Stalls from before the current attempt are
        // gone by then (beside() forgets them once the cover and scene
        // stand again), so an old stall never excuses a later loss.
        const explained = (at) => stalls.find((x) => x.from <= at && at <= x.to + FRESH_MS);
        // What this test sent beside the scene. A scene made again must
        // not find them holding the old scene's canvas: they go at once.
        let probes = [];
        const clearProbes = () => {
            probes.forEach((ref) => { send({ op: 'drop', ref }); h.client.tracked.delete(ref); });
            probes = [];
        };
        const probe = (m) => { h.client.tracked.add(m.ref); probes.push(m.ref); send(m); };
        // The renderer took the standing cover, or hid the standing scene
        // (a new epoch). Before the app's own listeners, which forget them.
        let epoch = 0;
        h.client.prependListener('expired', (ref) => {
            const cover = h.pictures.get('cover');
            if (!cover || cover.ref !== ref) return;
            taken.add(ref);
            losses.push({ what: 'the renderer took the cover ' + ref, at: Date.now() });
            clearProbes();
        });
        h.client.prependListener('scene_expired', (e) => {
            assert(e > epoch, 'a new scene epoch: ' + e + ' after ' + epoch);
            epoch = e;
            losses.push({ what: 'the renderer hid the scene (epoch ' + e + ')', at: Date.now() });
            clearProbes();
        });
        // Each probe's first answer, and how many losses there were by then.
        const answers = new Map();
        const answer = (ref, kind, detail) => { if (!answers.has(ref)) answers.set(ref, { kind, detail, losses: losses.length }); };
        h.client.on('scene_layer', (ref, state) => answer(ref, 'taken', state));
        h.client.on('scene_refused', (op, ref, reason) => answer(ref, 'refused', reason));
        const covered = () => h.pictures.has('cover') && h.pictures.get('cover').shown && h.client.hudTest;
        const up = () => covered() && h.drive3d.shown;
        let judged = 0;
        // Every loss so far has its stall, or the test fails.
        const judge = async (what) => {
            await measured();
            const all = losses.slice(judged);
            judged = losses.length;
            for (const loss of all) {
                const stall = explained(loss.at);
                assert(stall, what + ': ' + loss.what + ' with no stall to explain it (stalls of ' + STALL_MS + ' ms or more: ' +
                    JSON.stringify(stalls.map((x) => [x.who, x.to - x.from])) + ')');
                console.error('cover3d034: ' + loss.what + '; ' + stall.who + ' for ' + (stall.to - stall.from) + ' ms');
            }
            return all.length;
        };
        // A step on a standing cover and scene: attempt(coverRef, n) sends
        // probes and returns their refs; each is expected 'taken' or
        // 'refused'; check(coverRef, refs, standing) asserts the rest. A
        // probe answered before any loss is held to its expectation
        // whether or not the step is then done again. standing: the step
        // counts only if nothing was lost by its end; otherwise it counts
        // once every probe was answered before the first loss (the last
        // step's refusal ends the scene: it cannot be done twice).
        const beside = async (what, expected, standing, attempt, check) => {
            for (let n = 0; n < ATTEMPTS; ++n) {
                await until(() => up() || h.drive3d.off, 'cover and 3D scene up (' + what + ', attempt ' + (n + 1) + ')', SLOW);
                assert(up(), 'the 3D scene is on: ' + JSON.stringify(refused));
                await judge('before "' + what + '"');
                if (!up()) continue;
                // The cover and scene stand, their leases fresh: what was
                // measured before this explains nothing from here on.
                stalls.length = 0;
                clearProbes();
                const at = losses.length, coverRef = h.pictures.get('cover').ref;
                const refs = attempt(coverRef, n);
                await until(() => losses.length !== at || refs.every((ref) => answers.has(ref)), what + ': answered', SLOW);
                // Our answers came after everything sent before them was
                // handled, so a removal or refusal caused by it is in by now.
                for (const ref of refs) {
                    const a = answers.get(ref);
                    if (a && a.losses === at) assert.strictEqual(a.kind, expected, what + ': probe ' + ref + ' ' + a.kind + ' (' + a.detail + ')');
                }
                const inTime = refs.every((ref) => answers.has(ref) && answers.get(ref).losses === at);
                // One more look by the timer, so a cover just gone is on record.
                const seen = beat;
                await until(() => beat !== seen, 'the timer', SLOW);
                const lost = await judge('during "' + what + '"');
                if (!lost || (!standing && inTime)) return check(coverRef, refs, !lost);
                console.error('cover3d034: "' + what + '" again (attempt ' + (n + 1) + ' void)');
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
        await beside('scene layers beside the cover', 'taken', true, (coverRef, n) => {
            assert.deepStrictEqual(refused, [], 'nothing refused while the cover is up');
            extra = live().filter((m, i, all) => !m.canvas || all.findIndex((x) => x.canvas) === i)
                .map((m, i) => Object.assign({}, m, { ref: 900000 + n * 100 + i }));
            assert(extra.length >= 3 && extra.some((m) => m.canvas) && extra.some((m) => !m.canvas && m.kind === 'effect'),
                'HUD mesh and effect and a canvas mesh: ' + extra.map((m) => m.kind + (m.canvas ? '@canvas' : '')));
            assert(h.client.layers.has(coverRef), 'the cover is up as they come');
            // Tracked as scene objects, so their events reach scene_layer and scene_refused.
            extra.forEach(probe);
            return extra.map((m) => m.ref);
        }, (coverRef) => {
            assert.deepStrictEqual(refused, [], 'scene layers beside the cover taken, nothing refused while the cover is up');
            assert(extra.every((m) => answers.get(m.ref).kind === 'taken'), 'each answered with a layer state');
            assert(up() && h.client.layers.has(coverRef), 'the cover stays up beside the scene and is not removed for them');
        });
        // The check above sees a refusal of such a ref: the cover's own
        // rectangle as a plain mesh is refused. (That refusal ends the 3D
        // scene, as any refusal of a scene object does: the last step.)
        await beside('a mesh at the cover rectangle', 'refused', false, (coverRef, n) => {
            const ref = 900900 + n;
            probe(Object.assign({}, live().find((m) => !m.canvas && m.kind === 'mesh'), { ref }, Cover.COVER));
            return [ref];
        }, (coverRef, refs, standing) => {
            assert(refused.some((r) => r.indexOf(' ' + refs[0] + ' ') >= 0), 'a mesh at the cover rectangle refused: ' + JSON.stringify(refused));
            if (standing) assert(covered(), 'the cover stays');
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
        clearInterval(monitor);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
