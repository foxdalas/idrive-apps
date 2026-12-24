// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The call card fails closed: a caller from an earlier session is never
// shown, a late getter reply never brings a card back, a call that nothing
// confirms ends, the provider going ends it, and with the setting off
// nothing is watched or kept. The VoiceCall fields are read (rs) as well
// as subscribed.
const assert = require('assert');
const { Calls030, AGG, CALL, LOST_MS, POLL_MS } = require('../package/javascript/calls030');
const { context: fixture } = require('./fixture');
const { harness } = require('./harness');
const manifest = require('../package/manifest.json');
const context030 = require('../package/javascript/context030');
const { Art030 } = require('../package/javascript/art030');

const settle = () => new Promise((r) => setImmediate(r));
for (const f of ['state', 'name', 'number', 'duration']) assert.strictEqual(manifest.proxies[CALL].attributes[f], 'rs', f);

async function setup() {
    const ctx = fixture(), t = { now: 50000 };
    const c = new Calls030(ctx, () => {}, () => t.now);
    c.start();
    clearInterval(c.timer);
    await settle();
    const agg = ctx.calls.find((s) => s.iface === AGG);
    const inst = (n) => ctx.calls.filter((s) => s.iface === CALL && s.instance === 'Call' + n && !s.closed)[0];
    return { ctx, c, t, agg, inst };
}

(async () => {
    // A caller from the last session is not the next one's.
    {
        const { c, t, agg, inst } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        inst(1).fields.state(2);
        inst(1).fields.name('Caller A');
        assert.strictEqual(c.card().label, 'Caller A');
        agg.fields.aggregatedCallState(0);
        t.now += 5000;                                 // within the linger: Call1..9 still watched
        agg.fields.aggregatedCallState(1);
        assert.deepStrictEqual(c.card(), { kind: 'call', state: 'incoming', label: '', seconds: null }, 'no stale caller');
        // A waiting call is not labelled by a call in another state.
        inst(1).fields.state(2);
        inst(1).fields.name('Caller A');
        assert.strictEqual(c.card().label, '', 'exact state only');
        inst(2).fields.state(1);
        inst(2).fields.number('+49 1');
        assert.strictEqual(c.card().label, '+49 1', 'the ringing call itself');
        c.stop();
    }
    // A new session re-reads the instances, and a reply from before it is dropped.
    {
        const { c, t, agg, inst } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        inst(1).fields.state(2);
        const pending = [];
        for (let n = 1; n <= 9; ++n) {
            const s = inst(n);
            s.proxy = { getValue: (f) => new Promise((ok) => pending.push({ n, f, ok })) };
        }
        agg.fields.aggregatedCallState(0);                 // a new session: re-read
        assert(pending.length === 36, 'every field of every instance read again: ' + pending.length);
        const first = pending.splice(0);
        agg.fields.aggregatedCallState(1);                 // and another, before the replies
        first.forEach((p) => p.ok(p.f === 'state' ? 1 : p.f === 'name' ? 'Old' : 5));
        await settle(); await settle();
        assert(c.calls.every((x) => x.name !== 'Old'), 'replies of an earlier session dropped');
        pending.filter((p) => p.n === 3).forEach((p) => p.ok(p.f === 'state' ? 1 : p.f === 'name' ? 'Caller C' : 0));
        await settle(); await settle();
        assert.strictEqual(c.card().label, 'Caller C', 'this session\'s reply read');
        c.stop();
        t.now += 0;
    }
    // A late getter ACTIVE after the notifier's DISCONNECTED: no card.
    {
        const { c, t, agg } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        let reply;
        agg.proxy = { getValue: () => new Promise((ok) => { reply = ok; }) };
        t.now += POLL_MS + 1;
        c.tick();
        assert(reply, 'polled');
        agg.fields.aggregatedCallState(0);
        reply(2);
        await settle(); await settle();
        assert.strictEqual(c.card(), null, 'the stale reply does not resurrect the card');
        c.stop();
    }
    // Active, then nothing (the getter fails too): the card ends after LOST_MS.
    {
        const { ctx, c, t, agg } = await setup();
        agg.fields.aggregatedCallState(2);
        agg.proxy = { getValue: () => Promise.reject(new Error('timeout')) };
        for (let s = 0; s < LOST_MS / 1000 - 1; ++s) { t.now += 1000; c.tick(); await settle(); }
        assert(c.card(), 'still within the bound');
        t.now += 1000; c.tick();
        assert.strictEqual(c.card(), null, 'no update for 10 s: over');
        assert(ctx.notes.includes('call: active -> disconnected (no update for 10 s)'));
        // A getter that answers keeps a long call.
        agg.fields.aggregatedCallState(4);
        agg.proxy = { getValue: () => Promise.resolve(4) };
        for (let s = 0; s < 30; ++s) { t.now += 1000; c.tick(); await settle(); }
        assert.strictEqual(c.card().state, 'held', 'confirmed by the getter: kept');
        // The provider goes: over at once.
        agg.opts.availability(false);
        assert.strictEqual(c.card(), null);
        assert(ctx.notes.includes('call: held -> disconnected (provider unavailable)'));
        c.stop();
    }
    // Calls off from the start: nothing watched, nothing kept; off later: the cache forgets.
    {
        const h = harness({ calls: false });
        h.tick();
        await settle();
        assert(!h.ctx.calls.some((s) => s.iface === AGG || s.iface === CALL), 'off: nothing watched');
        assert.strictEqual(h.hud.calls.card(), null);
        h.ctx.settings.set('calls', true);
        h.tick();
        await settle();
        const agg = h.ctx.calls.find((s) => s.iface === AGG);
        assert(agg && !agg.closed, 'on: the aggregate watched');
        agg.fields.aggregatedCallState(2);
        await settle();
        h.ctx.calls.find((s) => s.iface === CALL && s.instance === 'Call1').fields.state(2);
        h.ctx.calls.find((s) => s.iface === CALL && s.instance === 'Call1').fields.name('Caller Z');
        h.tick();
        assert(h.hud.pictures.has('context'));
        // The panel cache holds the card; switching off empties it.
        const art = new Art030(), plan = context030.layout(null, { kind: 'call', state: 'active', label: 'Caller Z', seconds: 1 }, true);
        const a = context030.context(art, plan);
        context030.forgetCall();
        const b = context030.context(art, plan);
        assert(a.equals(b) && a !== b, 'forgetCall drops the cached card');
        h.ctx.settings.set('calls', false);
        h.tick();
        await settle();
        assert(agg.closed && h.ctx.calls.filter((s) => s.iface === CALL).every((s) => s.closed), 'off: every watch closed');
        assert(h.hud.calls.calls.every((x) => !x.name && !x.number && x.duration == null) && h.hud.calls.state === 'disconnected');
        assert(!h.hud.pictures.has('context'));
        assert(!h.ctx.notes.join('\n').includes('Caller'), 'no caller logged');
        h.ctx.cleanup();
    }
    // Off and on again: nothing from the earlier generation's
    // subscriptions revives an identity.
    {
        const { c, agg, inst } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        const old = inst(1).fields;
        old.state(2);
        old.name('First');
        c.enable(false);
        await settle();
        c.enable(true);
        await settle();
        const agg2 = c.agg;
        assert(agg2 && agg2 !== agg, 'a new aggregate watch');
        agg.fields.aggregatedCallState(2);
        assert.strictEqual(c.card(), null, 'the old aggregate subscription is ignored');
        agg2.fields.aggregatedCallState(2);
        await settle();
        old.state(2);
        old.name('Old callback');
        assert.deepStrictEqual(c.card(), { kind: 'call', state: 'active', label: '', seconds: 0 }, 'no identity from an old subscription');
        c.stop();
    }
    // A watch still being set up when the setting goes off and on again
    // is of an ended generation: shut down, never used.
    {
        const ctx = fixture(), t = { now: 50000 };
        const waits = [];
        const watch = ctx.signals.watch;
        ctx.signals.watch = function () {
            const args = arguments;
            return new Promise((ok) => waits.push(() => ok(watch.apply(ctx.signals, args))));
        };
        const c = new Calls030(ctx, () => {}, () => t.now);
        c.start();
        clearInterval(c.timer);
        await settle();
        const early = waits.splice(0);
        c.enable(false);
        c.enable(true);
        clearInterval(c.timer);
        await settle();
        early.forEach((f) => f());
        await settle(); await settle();
        const first = ctx.calls.filter((x) => x.iface === AGG)[0];
        assert(first && first.closed && c.agg !== first, 'the earlier generation\'s watch shut down on completion');
        waits.splice(0).forEach((f) => f());
        await settle(); await settle();
        assert(c.agg && !c.agg.closed && c.agg !== first, 'this generation\'s watch used');
        c.stop();
    }
    // An instance's identity is per call: disconnected, a late name, then
    // a new call of the same instance does not reuse it; its own name is
    // read again when it starts.
    {
        const { c, agg, inst } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        const s = inst(1);
        s.fields.state(2);
        s.fields.name('Old');
        s.fields.state(0);
        s.fields.name('Late after disconnect');
        s.proxy = { getValue: (f) => Promise.resolve(f === 'name' ? 'New caller' : f === 'state' ? 2 : 0) };
        s.fields.state(2);
        assert.deepStrictEqual(c.card(), { kind: 'call', state: 'active', label: '', seconds: 0 }, 'no late name reused');
        await settle(); await settle();
        assert.strictEqual(c.card().label, 'New caller', 'the new call\'s name read again');
        c.stop();
    }
    // Liveness: only the aggregate and the instance in its state renew it.
    {
        const { c, t, agg, inst } = await setup();
        agg.fields.aggregatedCallState(2);
        await settle();
        inst(1).fields.state(2);
        t.now += 9000;
        inst(1).fields.state(2);                       // Call1 itself, still active: confirms
        t.now += 3000;
        c.tick();
        assert(c.card(), 'confirmed by the matching instance 3 s ago');
        t.now += 6000;
        inst(2).fields.state(0);                       // another instance: renews nothing
        inst(2).fields.name('Other');
        t.now += 2000;
        c.tick();
        assert.strictEqual(c.card(), null, 'an unrelated instance\'s events keep no call alive');
        c.stop();
    }
    console.log('PASS calls fail closed: per-session identity, exact state, stale replies dropped, a 10 s bound, provider loss, nothing kept or watched when off, per-generation subscriptions, per-call instance identity, liveness from the matching call only');
})().catch((e) => { console.error(e); process.exitCode = 1; });
