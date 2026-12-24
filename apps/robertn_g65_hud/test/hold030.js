// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Playout buffer: leases, interpolation bounds, bounded dry spells, the
// continuity gate only after an outage, clock drift and the heartbeat.
const assert = require('assert');
const { Traffic030, PLAYOUT, DRY_MS, LANE_HOLD_MS, FRESH_MS } = require('../package/javascript/traffic030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { scene } = require('./events030');

function stream() {
    let now = 0;
    const t = new Traffic030(() => now);
    t.enable(true);
    const pushed = [];
    const at = (stamp, arrival, x = 24, id = 25) => {
        now = arrival;
        const s = scene(stamp);
        if (id === null) s.detectedObjects = [];
        else Object.assign(s.detectedObjects[0], { objectId: id, positionX: x });
        t.push(s);
        pushed.push({ stamp: 17000 + stamp, id, x });
    };
    return { t, at, pushed, set: (n) => { now = n; }, get now() { return now; } };
}
// Deterministic jitter, 300-500 ms stalls with bursts, ID changes.
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
{
    const s = stream(), { t, pushed } = s;
    let checked = 0, interpolated = 0, dry = 0;
    // Delivery delays while the HUD keeps ticking (the frames queue upstream).
    const arrivals = [];
    for (let k = 0; k < 1500; ++k)
        arrivals.push(Math.max(arrivals[k - 1] || 0, 80 * k + 20 + rnd() * 60 + (k % 53 === 0 ? 380 + rnd() * 250 : 0)));
    for (let k = 0; k < 1500; ++k) {
        const stamp = 80 * k, arrival = arrivals[k];
        const id = 25 + Math.floor(k / 37);              // a new vehicle every ~3 s
        const x = 40 - (k % 37) * .3;
        const next = k + 1 < 1500 ? arrivals[k + 1] : arrival + 80;
        s.at(stamp, arrival, x, k % 211 > 205 ? null : id);
        for (let now = arrival; now < next; now += 20) {
            s.set(now);
            const v = t.view(true, true);
            if (!v) continue;
            const r = t.point(now);
            for (const car of v.cars) {
                if (!(car.alpha > 0)) continue;
                checked++;
                const seen = pushed.filter((p) => p.id === car.id && p.stamp <= r + FRESH_MS);
                const last = seen[seen.length - 1];
                assert(last, 'a drawn vehicle comes from a received sample');
                // Lease: never past stamp + PLAYOUT + FRESH_MS on the wall clock.
                assert(now < t.origin + last.stamp + PLAYOUT + FRESH_MS, 'vehicle drawn past its lease');
                const a = seen.filter((p) => p.stamp <= r).pop(), b = pushed.find((p) => p.stamp > r);
                if (!t.dry && a && b && b.id === car.id && b.stamp - a.stamp < FRESH_MS) {
                    interpolated++;
                    assert(car.x >= Math.min(a.x, b.x) - 1e-9 && car.x <= Math.max(a.x, b.x) + 1e-9,
                        'interpolation stays between the two samples');
                }
                if (t.dry) {
                    dry++;
                    const newest = pushed.filter((p) => p.stamp <= r).pop();
                    const ahead = r - newest.stamp;
                    assert(ahead <= DRY_MS, 'a dry spell is bounded at DRY_MS');
                    assert(car.alpha <= 1 - ahead / DRY_MS + 1e-9, 'vehicles fade from the first dry millisecond');
                }
            }
        }
    }
    assert(checked > 3000 && interpolated > 2500 && dry > 5, [checked, interpolated, dry].join());
    assert.strictEqual(t.recovering, false, 'stalls inside the buffer never arm the continuity gate');
}
// A real outage (2.56 s) clears after the lane hold and arms the gate.
{
    const s = stream(), { t } = s;
    for (let k = 0; k <= 50; ++k) s.at(80 * k, 80 * k + 30);
    const last = 80 * 50 + 30;
    for (let now = last; now < last + 2560; now += 20) {
        s.set(now);
        const v = t.view(true, true);
        const ahead = t.point(now) - 17000 - 4000;
        if (ahead <= DRY_MS + LANE_HOLD_MS - 20) assert(v, 'lanes stay through ' + ahead + ' ms');
        if (v && ahead > DRY_MS) assert.strictEqual(v.cars.length, 0);
        if (ahead > DRY_MS + LANE_HOLD_MS + 20) assert.strictEqual(v, null);
    }
    assert(t.recovering);
    s.at(80 * 83, last + 2560);
    assert.strictEqual(t.view(true, true), null);
    let k = 84;
    for (; !t.view(true, true); ++k) s.at(80 * k, last + 2560 + 80 * (k - 83));
    assert(80 * (k - 84) >= 500, 'continuity on both clocks before the road returns');
}
// Clock drift of +550 ppm for 30 min stays displayable; a +900 ms step
// (beyond PLAYOUT + FRESH_MS) stays hidden until the 1 ms/s rise absorbs it
// and the render point is back between real samples (about 500 s).
{
    const s = stream(), { t } = s;
    let hidden = 0;
    for (let k = 0; k <= 22500; ++k) {
        s.at(80 * k, Math.round(80 * k * 1.00055));
        if (!t.view(true, true)) hidden++;
    }
    assert(hidden < 5, 'drift hid ' + hidden + ' frames');
    const step = stream();
    for (let k = 0; k <= 750; ++k) step.at(80 * k, 80 * k);
    let early = 0, late = 0;
    for (let k = 751; k <= 9500; ++k) {
        step.at(80 * k, 80 * k + 900);
        const v = step.t.view(true, true);
        if (v && 80 * k > 60000 + 2000 && 80 * k < 60000 + 150000) early++;
        if (v && 80 * k > 60000 + 560000) late++;
    }
    assert.strictEqual(early, 0, 'a lasting latency step is not absorbed quickly');
    assert(late > 1000, 'a lasting step is absorbed eventually');
}
// Review regressions, in both motion modes.
for (const animate of [true, false]) {
    // 1. Recovery never lifts the dry limits: a burst after an outage that
    // the render clock has already exhausted never reopens the road.
    const s = stream(), { t } = s;
    s.at(0, 0);
    t.clear('stale');
    for (let k = 1000; k <= 1500; k += 100) s.at(k, 1660);
    for (let now = 1660; now <= 2300; now += 50) {
        s.set(now);
        const v = t.view(animate, true);
        if (!v) continue;
        const ahead = t.point(now) - 17000 - 1500;
        for (const car of v.cars) assert(ahead <= DRY_MS && car.alpha <= Math.min(1, 1 - ahead / DRY_MS) + 1e-9,
            'recovery drew a vehicle ' + ahead + ' ms past the newest sample at ' + car.alpha);
    }
    s.set(2300);
    const late = t.view(animate, true);
    assert(!late || !late.cars.length, 'an 800 ms old vehicle is never drawn');
    // 2. A received withdrawal wins even across a gap too long to interpolate.
    for (const gap of [299, 300, 350]) for (const id of [null, 26]) {
        const w = stream();
        for (let k = 0; k <= 1000; k += 100) w.at(k, k);
        w.at(1000 + gap, 1000 + gap, 24, id);
        w.set(1500);
        const v = w.t.view(animate, true);
        assert(!v || !v.cars.some((c) => c.id === 25), 'withdrawn vehicle drawn after a ' + gap + ' ms gap');
    }
    // 3. Without motion the same leases and fades apply.
    const m = stream();
    for (let k = 0; k <= 1000; k += 100) m.at(k, k);
    m.set(1500);
    const dry = m.t.view(animate, true);
    assert(dry.cars.length === 1 && dry.cars[0].alpha <= .5 + 1e-9 && dry.alpha === 1, 'fading from the first dry ms');
    m.set(1700);
    const lanes = m.t.view(animate, true);
    assert(!lanes.cars.length && lanes.alpha < 1 && lanes.assist === null && !lanes.acc, 'vehicles and cues gone past DRY_MS');
}
// hud_alive is never skipped behind a blocked texture write.
{
    const c = new ClusterRender('/nonexistent');
    const writes = [];
    c.g65 = true;
    c.sock = { destroyed: false, writableLength: 70000, write: (m) => { writes.push(m); return false; } };
    c.blocked = true;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), true);
    assert.strictEqual(writes.length, 1);
    assert(writes[0].toString('utf8', 5).includes('"op":"hud_alive"'));
    // Behind a whole scene build (up to the 4 MB scene backlog) it still
    // goes: the renderer meets it as it reads the build.
    c.sock.writableLength = 4 * 1024 * 1024;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), true, 'heartbeat behind a scene build');
    assert.strictEqual(writes.length, 2);
    c.sock.writableLength = 8 * 1024 * 1024 + 1;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), false, 'a reader that stopped is not flooded');
    // Node 8 (the car's): no writableLength, the backlog is bufferSize.
    c.sock = { destroyed: false, bufferSize: 4 * 1024 * 1024, write: (m) => { writes.push(m); return false; } };
    assert.strictEqual(c.backlog(), 4 * 1024 * 1024);
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), true, 'Node 8: behind a scene build');
    c.sock.bufferSize = 8 * 1024 * 1024 + 1;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), false, 'Node 8: a stopped reader');
    assert.strictEqual(c.send({ op: 'set', ref: 1 }), false, 'Node 8: the scene gate holds too');
    c.sock = { destroyed: false, write: () => true };
    assert.strictEqual(c.backlog(), 0, 'neither a number: 0');
    c.sock = null;
}
// What one turn of the event loop writes leaves in one socket write, in order.
(async () => {
    const c = new ClusterRender('/nonexistent');
    const log = [];
    c.g65 = true;
    c.sock = { destroyed: false, writableLength: 0, cork: () => log.push('cork'), uncork: () => log.push('uncork'),
        write: (m) => { log.push(JSON.parse(m.toString('utf8', 5)).op); return true; } };
    c.heartbeat(true, 'context', true, 'vehicles', 'empty', {});
    c.send({ op: 'value', ref: 3, v: '1 2 3 4' });
    c.send({ op: 'drop', ref: 4 }, true);
    assert.deepStrictEqual(log, ['cork', 'hud_alive', 'value', 'drop']);
    await new Promise((r) => process.nextTick(r));
    c.send({ op: 'value', ref: 3, v: '1 2 3 5' });
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(log, ['cork', 'hud_alive', 'value', 'drop', 'uncork', 'cork', 'value', 'uncork']);
    c.sock = null;
    console.log('PASS playout leases, bounded interpolation and dry spells, outage gate, drift and steps, heartbeat behind textures, one write a turn');
})().catch((e) => { console.error(e); process.exit(1); });
