// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Chevron tightness, as SlopeHud maps curveSeverity (0 default, 1-2 min,
// 3-4 medium, 5+ max). On 030 the severity comes from the ADAS curve
// profile radius, polled at most once a second while a bend is up and
// the car moves. No data: default chevrons, logged once.
const assert = require('assert');
const A = require('../package/javascript/adas030');
const { Art030 } = require('../package/javascript/art030');
const { context, layout } = require('../package/javascript/context030');
const { harness } = require('./harness');
const assert0 = require('assert');
const A030 = require('../package/javascript/adas030').Adas030;
assert0.strictEqual(A030.READABLE, false, 'navigation.ADAS is not read on 030');
A030.READABLE = true; // exercise the dormant path
const manifest = require('../package/manifest.json');

assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, null].map(A.tightness),
    ['default', 'min', 'min', 'medium', 'medium', 'max', 'max', 'default']);
const radius = (r1, l1, r2, l2, r3, l3) => ({ radius1NavGraph2: r1, radius1LengthNavGraph2: l1, radius2NavGraph2: r2,
    radius2LengthNavGraph2: l2, radius3NavGraph2: r3, radius3LengthNavGraph2: l3, counterNavGraph2RadiusProfile: 1 });
const segs = A.profile(radius(60, 100, 9, 80, 30, 300));
assert.deepStrictEqual(segs, [{ value: 600, from: 0, to: 100 }, { value: 90, from: 100, to: 180 }, { value: 300, from: 180, to: 480 }]);
assert.strictEqual(A.radiusAt(segs, 0), 90, 'the tightest segment that reaches the bend');
assert.strictEqual(A.radiusAt(segs, 190), 300);
assert.strictEqual(A.profile(radius(0, 0, 255, 0, 0, 0)), null, '0 and 255 are no value');
assert.strictEqual(A.profile(null), null);
// Only confirmed coverage: a missing, 0 or 65535 length covers nothing
// and ends the list.
assert.strictEqual(A.profile(radius(12, 0, 3, 50, 3, 50)), null, 'no length ends the list');
assert.strictEqual(A.profile(radius(12, 65535, 3, 50, 3, 50)), null);
assert.deepStrictEqual(A.profile(radius(12, 40, 3, undefined, 3, 50)), [{ value: 120, from: 0, to: 40 }]);
assert.strictEqual(A.radiusAt(A.profile(radius(12, 40, 0, 0, 0, 0)), 180), null, 'beyond the coverage: nothing');
assert.strictEqual(A.radiusAt(null, 0), null);
assert.deepStrictEqual([600, 400, 250, 150, 100, 60, 30].map(A.severityOf), [0, 1, 2, 3, 4, 5, 6]);

// The poll: only when wanted, at most once a second, unchanged replies
// cost no decoding, no data is logged once.
(async () => {
    const asked = [];
    let reply = radius(9, 400, 0, 0, 0, 0), clock = 0;
    const notes = [];
    const ctx = { log: { info: (l) => notes.push(l) }, signals: { proxy: (iface, inst) => {
        asked.push(['proxy', iface, inst]);
        return Promise.resolve({ getValue: (f) => { asked.push(f); return Promise.resolve(reply); } });
    } } };
    const adas = new A.Adas030(ctx, () => clock);
    const flush = () => new Promise((ok) => setImmediate(ok));
    assert(!adas.poll(false, 0), 'not wanted: nothing is asked');
    assert(adas.poll(true, 0));
    await flush(); await flush();
    assert.deepStrictEqual(asked, [['proxy', A.IFACE, '1'], 'curveProfileNavGraph2', 'estimatedSpeedProfileNavGraph2']);
    assert.strictEqual(adas.severity(50, 0), 4, '90 m: medium');
    assert(!adas.poll(true, 500), 'not before a second');
    assert(adas.poll(true, 1000));
    await flush(); await flush();
    assert.strictEqual(asked.length, 5, 'the proxy is reused');
    clock = 1000;
    assert.strictEqual(adas.severity(50, 1000), 4);
    assert.strictEqual(adas.severity(50, 1000 + A.TTL_MS), null, 'expired');
    reply = null;
    for (const t of [2000, 3000]) { adas.poll(true, t); await flush(); await flush(); }
    assert.strictEqual(adas.severity(50, 3000), null);
    assert.strictEqual(notes.filter((l) => /curveProfileNavGraph2: no data/.test(l)).length, 1, 'logged once');
    assert.strictEqual(notes.filter((l) => /curveProfileNavGraph2 \{/.test(l)).length, 1, 'the raw profile once');

    // A proxy without data: the default chevrons, and the radius
    // decides the picture only through the tightness.
    const art = new Art030();
    const bend = { kind: 'curve', side: 'left', range: 120, dist: '120', unit: 'm' };
    const pictures = ['default', 'min', 'medium', 'max'].map((t) =>
        context(art, layout(null, Object.assign({}, bend, { tightness: t }), true)).toString('base64'));
    assert.strictEqual(new Set(pictures).size, 4, 'four variants');
    assert.strictEqual(pictures[0], context(art, layout(null, bend, true)).toString('base64'));

    // On the HUD.
    const h = harness({ roadView: false });
    let calls = 0;
    h.ctx.signals.proxy = () => Promise.resolve({ getValue: () => { calls++; return Promise.resolve(radius(5, 300, 0, 0, 0, 0)); } });
    h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 4 };
    h.tick();
    assert.strictEqual(calls, 0, 'no bend, no poll');
    h.nav.curve = bend;
    h.tick();
    await flush(); await flush();
    h.tick();
    assert.strictEqual(h.hud.programme.panel.tightness, 'max', '50 m radius');
    for (let i = 0; i < 10; ++i) h.tick();
    await flush(); await flush();
    assert.strictEqual(calls, 2, 'one poll a second, two getters');
    h.hud.sources.traffic.speed = () => 0;
    h.tick(1000);
    await flush(); await flush();
    assert.strictEqual(calls, 2, 'standing: no poll');
    h.hud.sources.traffic.speed = () => 20;
    h.tick();
    await flush(); await flush();
    assert.strictEqual(calls, 4);
    // A new route drops the profile: nothing until it is read again.
    let waiting = [];
    const answer = (v) => { const w = waiting; waiting = []; for (const ok of w) ok(v); };
    h.ctx.signals.proxy = () => Promise.resolve({ getValue: () => new Promise((ok) => { waiting.push(ok); }) });
    h.hud.adas.stop(); h.hud.adas = new A.Adas030(h.ctx, () => require('../package/javascript/nav').mono());
    h.tick(); await flush(); await flush();
    const pending = waiting; waiting = [];
    h.nav.show = Object.assign({}, h.nav.show, { routeEpoch: 2, uid: 7 });
    h.nav.curve = Object.assign({}, bend, { side: 'right' });
    h.tick();
    for (const ok of pending) ok(radius(5, 300, 0, 0, 0, 0));
    await flush(); await flush();
    h.tick();
    assert.strictEqual(h.hud.programme.panel.tightness, undefined, 'a late reply for the old route is ignored');
    assert.strictEqual(waiting.length, 0, 'one request in flight: the new route waits for the old one and 1 s');
    h.tick(1000); await flush(); await flush();
    answer(radius(5, 300, 0, 0, 0, 0)); await flush(); await flush();
    h.tick();
    // A held bend (range 0) keeps what was read for it, reads nothing.
    assert.strictEqual(h.hud.programme.panel.tightness, 'max');
    h.nav.curve = Object.assign({}, h.nav.curve, { held: true, range: 0, inside: true, dist: null, unit: null });
    h.hud.adas.severity = () => { throw new Error('a held bend reads nothing'); };
    h.tick();
    assert.strictEqual(h.hud.programme.panel.tightness, 'max', 'held: the tightness last read');
    h.ctx.cleanup();
    // A stop while the proxy is being made: the late proxy is shut down
    // and nothing is asked.
    {
        let ready, shut = 0, got = 0;
        const a = new A.Adas030({ signals: { proxy: () => new Promise((r) => { ready = r; }) } }, () => 5000);
        a.poll(true, 5000);
        await flush();
        a.stop();
        ready({ shutdown: () => shut++, getValue: () => { got++; return Promise.resolve(radius(5, 300, 0, 0, 0, 0)); } });
        await flush(); await flush(); await flush();
        assert.deepStrictEqual([got, shut, a.proxy, a.severity(50, 5000)], [0, 1, null, null]);
        assert(!a.poll(true, 9000), 'stopped: no poll');
    }
    // Rapid visibility toggles: 20 ticks in 1 s, the bend shown every
    // other one, the first proxy resolving late. The data resets each
    // time, the transport never: one proxy, one request a second.
    {
        const g = harness({ roadView: true, motion: false });
        let made = 0, getters = 0, shuts = 0;
        const resolvers = [];
        g.ctx.signals.proxy = () => new Promise((ok) => { made++; resolvers.push(() => ok({
            getValue: () => { getters++; return Promise.resolve(null); }, shutdown: () => shuts++ })); });
        g.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 4 };
        for (let i = 0; i < 20; i++) {
            g.nav.curve = i % 2 ? null : bend;
            g.tick(50); await flush();
            if (i === 2) { resolvers.reverse().forEach((fn) => fn()); await flush(); }
        }
        assert.deepStrictEqual([made, getters], [1, 0], 'one proxy; its stale generation asks nothing');
        const proxy = g.hud.adas.proxy;
        for (let i = 0; i < 40; i++) { g.nav.curve = i % 2 ? null : bend; g.tick(50); await flush(); await flush(); }
        assert.strictEqual(made, 1, 'still one proxy');
        assert.strictEqual(g.hud.adas.proxy, proxy);
        assert(getters <= 2 * 2 + 2, 'at most one request a second: ' + getters);
        g.hud.adas.stop(); await flush();
        assert.strictEqual(shuts, 1, 'the one proxy shut down');
        g.ctx.cleanup();
    }
    // A late second proxy never replaces or duplicates the first.
    {
        const resolvers = [], shut = [];
        const a = new A.Adas030({ signals: { proxy: () => new Promise((ok) => resolvers.push(ok)) } }, () => 0);
        a.poll(true, 0); await flush();
        a.asking = false; a.next = 0;   // a second creation forced while the first is pending
        a.poll(true, 0); await flush();
        resolvers[1]({ id: 2, shutdown: () => shut.push(2), getValue: () => Promise.resolve(null) });
        await flush(); await flush();
        resolvers[0]({ id: 1, shutdown: () => shut.push(1), getValue: () => Promise.resolve(null) });
        await flush(); await flush();
        assert.deepStrictEqual([a.proxy.id, shut], [2, [1]], 'the late one is shut down');
        a.stop(); await flush();
        assert.deepStrictEqual(shut, [1, 2]);
    }
    assert.strictEqual(manifest.proxies[A.IFACE], undefined, 'navigation.ADAS is not in the manifest: the app manager refuses a read of its setter-only fields');
    console.log('PASS chevron tightness from the ADAS curve radius: mapped, polled at 1 Hz only while needed, four variants');
})().catch((e) => { console.error(e); process.exit(1); });
