// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Recorded drives (test/playout030.log): the playout buffer keeps the road
// on the glass through the head unit's real stalls, never draws a vehicle
// past its lease or one the next sample no longer has. Then the HUD keeps
// its context layer across a short gap and re-creates it once, without a
// fade-in, after a renderer expiry.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Traffic030, PLAYOUT, DRY_MS, FRESH_MS } = require('../package/javascript/traffic030');
const { decode } = require('../tools/replay-road');
const Projection = require('../package/javascript/projection');
const { context, host, wait, until } = require('./fixture');

function drives() {
    const out = [];
    for (const line of fs.readFileSync(path.join(__dirname, 'playout030.log'), 'utf8').split('\n')) {
        if (line.startsWith('# drive')) out.push({ name: line.slice(2), rows: [] });
        const m = /G65 road16 ([0-9,;-]+)$/.exec(line);
        if (m && out.length) for (const row of m[1].split(';')) {
            const item = decode(row);
            assert(item, 'fixture row ' + row);
            out[out.length - 1].rows.push(item);
        }
    }
    return out;
}
for (const drive of drives()) {
    let now = 0;
    const t = new Traffic030(() => now);
    t.enable(true);
    const rows = drive.rows, seen = [];
    let eligible = 0, shown = 0, toggles = 0, was = false, vehicles = 0, ghosts = 0;
    for (let i = 0; i < rows.length; ++i) {
        const r = rows[i], next = rows[i + 1];
        now = r.at;
        if (r.scene) {
            t.push(r.scene);
            seen.push({ stamp: r.scene.sourceTimeStamp.seconds * 1000 + r.scene.sourceTimeStamp.nanoSeconds / 1e6,
                ids: new Set(r.scene.detectedObjects.map((o) => o.objectId)) });
        } else t.clear(r.reason);
        const until = next ? next.at : now + 50;
        const counted = r.scene && next && next.scene && next.seq === r.seq + 1;
        for (let tick = now; tick < until; tick += 20) {
            now = tick;
            const v = t.view(true, true);
            const on = !!(v && v.alpha > 0);
            if (counted && tick - r.at < 1000) {
                eligible += 20;
                if (on) shown += 20;
                if (on !== was) toggles++;
                was = on;
            }
            if (!v) continue;
            const point = t.point(now);
            const ahead = seen.find((s) => s.stamp > point);
            for (const car of v.cars) {
                if (!(car.alpha > 0)) continue;
                vehicles++;
                const last = seen.filter((s) => s.ids.has(car.id) && s.stamp <= point + FRESH_MS).pop();
                assert(last && now < t.origin + last.stamp + PLAYOUT + FRESH_MS, drive.name + ': vehicle past its lease');
                const dryMs = point - seen.filter((s) => s.stamp <= point).pop().stamp;
                assert(!t.dry || (dryMs <= DRY_MS && car.alpha <= 1 - dryMs / DRY_MS + 1e-9),
                    drive.name + ': vehicle at ' + car.alpha + ' ' + dryMs + ' ms into a dry spell');
                if (ahead && !ahead.ids.has(car.id)) ghosts++;
            }
        }
    }
    const share = shown / eligible;
    console.log(drive.name + ': shown ' + (100 * share).toFixed(1) + '% of ' + (eligible / 1000).toFixed(1) +
        ' s, ' + toggles + ' toggles, ' + vehicles + ' vehicle ticks, ' + ghosts + ' ghosts');
    // 0.2.6 on the same rows: 25.8% / 4 toggles and 88.6% / 19 toggles.
    // Drive 1 has frames over a second late, beyond PLAYOUT + FRESH_MS:
    // those are never drawn, so part of that minute stays dark by design.
    const floor = drive.name.startsWith('drive 1, 14:49') ? { share: .40, toggles: 6 } :
        drive.name.startsWith('drive 1, 14:56') ? { share: .80, toggles: 8 } : { share: .94, toggles: 2 };
    assert(share >= floor.share, drive.name + ' shown ' + share);
    assert(toggles <= floor.toggles, drive.name + ' toggles ' + toggles);
    assert.strictEqual(ghosts, 0, drive.name + ': a vehicle the next sample no longer has');
}
console.log('PASS recorded stalls stay on the glass without stale or ghost vehicles');

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1 }, lanes: [{ laneId: 7, available: true, centerY: .2, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24 - (ms % 4000) / 400, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'NONE' }] } };
}
(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    let created = 0;
    const image = h.client.image.bind(h.client);
    h.client.image = (o) => { created++; return image(o); };
    let feed = null;
    const start = Date.now();
    const play = () => { feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 80); };
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'idle');
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        play();
        await until(() => h.pictures.has('context') && h.programme.road && h.programme.road.alpha === 1, 'road shown', 4000);
        const ref = h.pictures.get('context').ref;
        const before = created;
        // A 600 ms gap inside the hold: the same layer, no drop, no fade.
        clearInterval(feed);
        const end = Date.now() + 600;
        while (Date.now() < end) {
            await wait(20);
            assert(h.pictures.has('context') && h.pictures.get('context').ref === ref, 'context layer kept');
            assert(h.programme.road && h.programme.road.alpha > .5, 'no fade-out on a short gap');
        }
        play();
        await wait(1000);
        assert.strictEqual(h.pictures.get('context').ref, ref);
        assert.strictEqual(created, before, 'no layer re-created on a gap shorter than the hold');
        assert(!h.sources.traffic.recovering, 'no continuity gate after a short gap');
        // A renderer expiry while the buffer still holds samples: one new
        // layer at once, full opacity, no gate.
        h.client.layers.delete(ref);
        h.client.emit('expired', ref);
        await until(() => h.pictures.has('context'), 're-created after expiry', 500);
        assert.notStrictEqual(h.pictures.get('context').ref, ref);
        assert.strictEqual(created, before + 1);
        assert(!h.sources.traffic.recovering && h.programme.road.alpha === 1, 'no fade-in after an expiry ' + h.sources.traffic.recovering + ' ' + h.programme.road.alpha);
        // A real outage (2.6 s): the layer goes and the gate applies.
        clearInterval(feed);
        await until(() => !h.pictures.has('context'), 'outage clears the road', 3000);
        assert(h.sources.traffic.recovering, 'gate after an outage');
        play();
        await until(() => h.pictures.has('context'), 'road back after the outage', 3000);
        console.log('PASS context layer kept across a short gap, one re-creation after expiry, gate only after an outage');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
