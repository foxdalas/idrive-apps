// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The call card: ConnectivityAggregator's aggregate call state and the
// VoiceCall instances, the 1 Hz fallback poll, the lost ring, the card's
// place with and without a route, the setting, and no caller in the log.
const assert = require('assert');
const { Calls030, stateOf, clock, AGG, CALL, RING_MS } = require('../package/javascript/calls030');
const { context: fixture } = require('./fixture');
const { harness } = require('./harness');
const { callCard, layout, context, SOLO, COMPANION } = require('../package/javascript/context030');
const { Art030 } = require('../package/javascript/art030');
const { token } = require('../package/javascript/tokens030');
const manifest = require('../package/manifest.json');
const spec = require('../package/javascript/kit/app-spec.json');

const settle = () => new Promise((r) => setImmediate(r));
const NAME = 'Anna Secret', NUMBER = '+49 170 5550199';

assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 'ACTIVE', 'x', null].map(stateOf),
    ['disconnected', 'incoming', 'active', 'dialing', 'held', null, 'active', null, null]);
assert.deepStrictEqual([0, 59, 61, 754, 3600, 3725].map(clock), ['0:00', '0:59', '1:01', '12:34', '1:00:00', '1:02:05']);
const setting = spec.settings.find((s) => s.key === 'calls');
assert(setting && setting.type === 'bool' && setting.default === true, 'Calls on the HUD: a checkbox, on');
assert.deepStrictEqual(manifest.proxies[AGG], { instances: '1', attributes: { aggregatedCallState: 'rs' } });
assert.deepStrictEqual(manifest.proxies[CALL].instances, ['Call1', 'Call2', 'Call3', 'Call4', 'Call5', 'Call6', 'Call7', 'Call8', 'Call9']);
for (const f of ['state', 'name', 'number', 'duration']) assert(manifest.proxies[CALL].attributes[f].includes('s'), f);

async function calls() {
    const ctx = fixture(), t = { now: 50000 };
    let changes = 0;
    const c = new Calls030(ctx, () => changes++, () => t.now);
    c.start();
    clearInterval(c.timer);
    await settle();
    const agg = ctx.calls.find((s) => s.iface === AGG);
    const reads = [];
    agg.proxy = { getValue: (f, ms) => { reads.push([f, ms, t.now]); return Promise.resolve(2); } };
    const inst = (n) => ctx.calls.filter((s) => s.iface === CALL && s.instance === 'Call' + n && !s.closed)[0];
    return { ctx, c, t, agg, reads, inst, changes: () => changes };
}

(async () => {
    // Watched: the aggregate always, the VoiceCall instances only during a call.
    {
        const { ctx, c, t, agg, reads, inst } = await calls();
        assert.strictEqual(ctx.calls.length, 1);
        assert.strictEqual(c.card(), null);
        agg.fields.aggregatedCallState(1);
        await settle();
        assert.strictEqual(ctx.calls.filter((s) => s.iface === CALL).length, 9, 'Call1..Call9 while a call is on');
        inst(2).fields.state(1);
        inst(2).fields.name(NAME);
        inst(2).fields.number(NUMBER);
        assert.deepStrictEqual(c.card(), { kind: 'call', state: 'incoming', label: NAME, seconds: null });
        inst(2).fields.name('');
        assert.strictEqual(c.card().label, NUMBER, 'no name: the number');
        inst(2).fields.name(NAME);
        // A notified aggregate: no poll. Silent for a second: one read a second.
        t.now += 500; c.tick();
        assert.strictEqual(reads.length, 0);
        t.now += 600; c.tick();
        assert.strictEqual(reads.length, 1);
        t.now += 300; c.tick();
        assert.strictEqual(reads.length, 2, 'once a tick, a tick a second');
        await settle();
        assert.strictEqual(c.state, 'active', 'the getter reply moves it on');
        inst(2).fields.state(2);
        // The call time: VoiceCall.duration when given, else since ACTIVE.
        assert.strictEqual(c.card().seconds, 0);
        t.now += 4200;
        assert.strictEqual(c.card().seconds, 4);
        inst(2).fields.duration(100);
        t.now += 2500;
        assert.deepStrictEqual(c.card(), { kind: 'call', state: 'active', label: NAME, seconds: 102 });
        agg.fields.aggregatedCallState(4);
        inst(2).fields.state(4);
        assert.strictEqual(c.card().state, 'held');
        agg.fields.aggregatedCallState(0);
        assert.strictEqual(c.card(), null);
        t.now += 29000; c.tick();
        assert(inst(2), 'kept a while for a second call');
        t.now += 2000; c.tick();
        assert.strictEqual(inst(2), undefined, 'then the instances go');
        const log = ctx.notes.join('\n');
        assert(!log.includes('Anna') && !log.includes('5550199'), 'never the caller in the log');
        assert.deepStrictEqual(ctx.notes.filter((l) => l.startsWith('call:')),
            ['call: disconnected -> incoming', 'call: incoming -> active', 'call: active -> held', 'call: held -> disconnected']);
        c.stop();
    }
    // A ring that nothing confirms for 90 s ends.
    {
        const { ctx, c, t, agg, reads } = await calls();
        agg.proxy = { getValue: () => { reads.push(t.now); return Promise.resolve(1); } };
        agg.fields.aggregatedCallState(1);
        t.now += RING_MS - 1000; c.tick();
        await settle();
        assert.strictEqual(c.state, 'incoming', 'a getter reply is no news');
        t.now += 1000; c.tick();
        assert.strictEqual(c.state, 'disconnected');
        assert(ctx.notes.includes('call: incoming -> disconnected (no update for 90 s)'));
        c.stop();
    }

    // The card: SlopeHud's panel grammar in the G65 tokens.
    const art = new Art030();
    const at = (px, x, y) => Array.from(px.slice((y * SOLO.w + x) * 4, (y * SOLO.w + x) * 4 + 4));
    const count = (px, rgb, x0, x1) => {
        let n = 0;
        for (let y = 0; y < SOLO.h; ++y) for (let x = x0; x < x1; ++x) {
            const p = at(px, x, y);
            if (p[3] > 200 && p[0] === rgb[0] && p[1] === rgb[1] && p[2] === rgb[2]) n++;
        }
        return n;
    };
    const green = token('global_fn_green');
    const draw = (card) => context(art, layout(null, Object.assign({ kind: 'call' }, card), true));
    const active = draw({ state: 'active', label: NAME, seconds: 754 });
    assert(count(active, green, 0, 50) > 60, 'talking: a green handset');
    assert(count(active, [255, 255, 255], 50, SOLO.w) > 60, 'the call time in white');
    assert(count(active, token('textcolors_secondary'), 50, SOLO.w) > 30, 'the caller below in the secondary colour');
    const ring = draw({ state: 'incoming', label: NAME, seconds: null });
    assert.strictEqual(count(ring, green, 0, SOLO.w), 0);
    assert(count(ring, [255, 255, 255], 0, 50) > 60, 'ringing: a white handset');
    assert.notDeepStrictEqual(ring, draw({ state: 'dialing', label: NAME, seconds: null }), 'dialing: its own icon');
    assert.notDeepStrictEqual(draw({ state: 'held', label: NAME, seconds: 61 }), draw({ state: 'active', label: NAME, seconds: 61 }));
    assert.strictEqual(typeof callCard, 'function');
    const empty = draw({ state: 'incoming', label: '', seconds: null });
    assert.strictEqual(count(empty, [255, 255, 255], 50, SOLO.w), 0, 'no caller: no text');

    // In the projection: the companion place beside the turn, SOLO without.
    {
        const h = harness();
        const { hud, nav, tick, images } = h;
        hud.calls.start();
        clearInterval(hud.calls.timer);
        await settle();
        const agg = h.ctx.calls.find((s) => s.iface === AGG);
        agg.fields.aggregatedCallState(2);
        await settle();
        h.ctx.calls.find((s) => s.iface === CALL && s.instance === 'Call1').fields.state(2);
        h.ctx.calls.find((s) => s.iface === CALL && s.instance === 'Call1').fields.name(NAME);
        tick();
        const rect = (name) => {
            const p = hud.pictures.get(name), o = p && images.get(p.ref);
            return o && { x: o.x, y: o.y, w: o.w, h: o.h };
        };
        const place = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
        assert.strictEqual(hud.programme.state, 'context');
        assert.strictEqual(hud.programme.panel.kind, 'call');
        assert.deepStrictEqual(rect('context'), place(SOLO), 'no route: the SOLO place');
        nav.show = { kind: 'turn', dir: 'RIGHT', dist: '400', unit: 'm', uid: 7, road: 'Main', routeEpoch: 3, src: 'events' };
        tick();
        assert.strictEqual(hud.programme.state, 'turn');
        assert(hud.pictures.has('turn'), 'the turn arrow stays');
        assert.deepStrictEqual(rect('context'), place(COMPANION), 'with a route: the companion place');
        assert.strictEqual(images.get(hud.pictures.get('context').ref).hud_instruction, 1, 'part of the over-stock handoff');
        // A camera alert keeps its place; the call comes back after it.
        nav.camera = { kind: 'single', dist: '300', unit: 'm' };
        tick();
        assert.notStrictEqual(hud.programme.panel.kind, 'call');
        nav.camera = null;
        tick();
        assert.strictEqual(hud.programme.panel.kind, 'call');
        // Switched off: no card.
        h.ctx.settings.set('calls', false);
        tick();
        assert.strictEqual(hud.programme.panel, null);
        assert(!hud.pictures.has('context'));
        assert(agg.closed && !hud.calls.running, 'off: nothing watched');
        assert(hud.calls.calls.every((c) => !c.name && !c.number && c.duration == null), 'off: nothing of the call kept');
        h.ctx.settings.set('calls', true);
        tick();
        assert(!hud.pictures.has('context'), 'on again: nothing until the car says so again');
        await settle();
        clearInterval(hud.calls.timer);
        const agg2 = h.ctx.calls.filter((s) => s.iface === AGG).pop();
        assert(agg2 !== agg && !agg2.closed);
        agg2.fields.aggregatedCallState(2);
        await settle();
        tick();
        assert(hud.pictures.has('context'));
        agg2.fields.aggregatedCallState(0);
        tick();
        assert(!hud.pictures.has('context'), 'call over: the card goes');
        assert(!h.ctx.notes.join('\n').includes('Anna'));
        hud.calls.stop();
    }
    console.log('PASS call card: aggregate notifier, VoiceCall while a call is on, 1 Hz fallback, 90 s ring, places, setting, no caller logged');
})().catch((e) => { console.error(e); process.exit(1); });
