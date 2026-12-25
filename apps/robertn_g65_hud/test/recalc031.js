// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A BMW route recalculation keeps the turn that was shown, as SlopeHud
// keeps its high-guiding state, for RECALC_MS (3 s), then hides. No
// artwork. Only after an active BMW route, never for a phone route or
// the first calculation.
const assert = require('assert');
const Nav = require('../package/javascript/nav');
const Projection = require('../package/javascript/projection');
const { context } = require('./fixture');

const { Tracker, RECALC_MS } = Nav;
assert.strictEqual(RECALC_MS, 3000, "SlopeHud's delayHiding");
// The tracker.
{
    const t = Tracker();
    t.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 0);
    assert.strictEqual(t.recalculating(10), null, 'the first calculation is not a recalculation');
    t.field('guidance', 'guidanceState', 'ACTIVE', 100);
    t.field('guidance', 'guidanceState', 1, 1000);
    assert(!t.routing());
    const r = t.recalculating(1500);
    assert(r && r.since === 1000);
    assert.strictEqual(t.recalculating(1000 + RECALC_MS), null, 'a long recalculation expires');
    t.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 1600);
    assert.strictEqual(t.recalculating(1700).since, 1000, 'a repeat does not renew the lease');
    t.field('guidance', 'guidanceState', 'ACTIVE', 2000);
    assert.strictEqual(t.recalculating(2000), null, 'the new route ends it');
    assert(t.routing());
    t.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 3000);
    assert(t.recalculating(3100));
    t.field('guidance', 'available', false, 3200);
    assert.strictEqual(t.recalculating(3300), null, 'a lost provider ends it');
    t.field('guidance', 'guidanceState', 'INACTIVE', 3400);
    t.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 3500);
    assert.strictEqual(t.recalculating(3600), null, 'a cancelled route is not recalculated');
    // A phone route never reports one: guidanceState stays INACTIVE, and
    // a BMW state change under a phone route is not the phone's.
    const p = Tracker();
    p.field('carplay', 'projectedGuidanceActive', true, 0);
    p.field('guidance', 'guidanceState', 'ACTIVE', 10);
    p.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 20);
    assert.strictEqual(p.recalculating(30), null);
    // A phone taking the route, even briefly, ends a BMW recalculation:
    // it never returns when the phone lets go (2da8946 review).
    for (const [src, field] of [['carplay', 'projectedGuidanceActive'], ['androidauto', 'projectedGuidanceActive'],
        ['guidance', 'guidingProvider']]) {
        const q = Tracker();
        q.field('guidance', 'guidanceState', 'ACTIVE', 1);
        q.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 10);
        assert(q.recalculating(15), src);
        if (field === 'guidingProvider') { q.field(src, field, 'CAR_PLAY', 20); q.field(src, field, 'NONE', 30); }
        else { q.field(src, field, true, 20); q.field(src, field, false, 30); }
        assert.strictEqual(q.recalculating(40), null, src + ': an owner change ends it');
        q.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 50);
        assert.strictEqual(q.recalculating(60), null, src + ': only the original ACTIVE transition starts one');
    }
    // A phone source going away is an owner change too.
    const a = Tracker();
    a.field('guidance', 'guidanceState', 'ACTIVE', 1);
    a.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 10);
    a.field('carplay', 'available', false, 20);
    assert.strictEqual(a.recalculating(30), null);
}

// The decision: the previous turn, the same object, or nothing.
{
    const recalc = { since: 0, epoch: 4 };
    const shown = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 3 };
    const hud = { setting: (k) => k !== 'positionMarker', client: { ready: true, g65: true },
        sources: { block: () => null, traffic: { view: () => null } },
        programme: { state: 'turn', turn: shown },
        directions: { routing: () => false, camera: () => null, curve: () => null, view: () => ({ show: null }),
            recalculating: () => recalc } };
    const p = Projection.decision(hud);
    assert.strictEqual(p.state, 'turn');
    assert.strictEqual(p.turn, shown, 'the turn that was shown, unchanged');
    assert.strictEqual(p.recalc, true);
    hud.programme = { state: 'no-marker' };
    assert.notStrictEqual(Projection.decision(hud).state, 'turn', 'nothing shown: nothing held');
    hud.programme = { state: 'turn', turn: shown };
    hud.directions.recalculating = () => null;
    assert.notStrictEqual(Projection.decision(hud).state, 'turn', 'expired: the slot is released');
    hud.directions.recalculating = () => recalc;
    hud.setting = (k) => k === 'navDirections' ? 'off' : k !== 'positionMarker';
    assert.notStrictEqual(Projection.decision(hud).state, 'turn', 'guidance off shows nothing');
}

// On the HUD: the turn stays in place of a blank and gives way to the new route.
{
    let clock = 10000;
    Nav.mono = () => clock;
    const ctx = context();
    ctx.settings.set('roadView', false);
    ctx.settings.set('bmwCameras', false);
    const hud = new Projection(ctx);
    const ops = [];
    let next = 1;
    const c = hud.client;
    Object.assign(c, { ready: true, g65: true,
        image: () => { const r = next++; ops.push(['image', r]); return r; },
        pixels: (r) => { ops.push(['pixels', r]); return true; }, queued: () => false,
        drop: (r) => ops.push(['drop', r]), opacity() {}, animate() {}, stopAnimations() {}, heartbeat() {}, close() {}, connect() {} });
    const nav = { show: null, recalc: null, routing: () => !!nav.show, view: () => ({ show: nav.show, giveWay: false }),
        recalculating: () => nav.recalc, camera: () => null, curve: () => null, passive: () => null, laneStatus: () => ({}),
        cameraStatus: () => 'empty', stop() {} };
    hud.directions = nav;
    Object.assign(hud.sources, { mode: 'normal', brake: 0, emergency: 0 });
    hud.started = true;
    hud.nextClaim = Infinity;
    const tick = () => {
        clock += 50;
        hud._tick();
        for (const p of hud.pictures.values()) if (!p.shown) c.emit('layer', p.ref, 'shown');
    };
    nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 5 };
    for (let i = 0; i < 5; ++i) tick();
    assert.strictEqual(hud.statusText(), 'Turn guidance');
    nav.show = null;
    nav.recalc = { since: clock, epoch: 2 };
    tick();
    assert.strictEqual(hud.programme.turn.dir, 'RIGHT', 'the last turn stays');
    assert(hud.pictures.has('turn'));
    assert.strictEqual(hud.statusText(), 'Recalculating route');
    const writes = ops.filter((o) => o[0] === 'pixels').length;
    for (let i = 0; i < 20; ++i) tick();
    assert.strictEqual(ops.filter((o) => o[0] === 'pixels').length, writes, 'no redraw while it holds');
    nav.recalc = null;
    nav.show = { kind: 'turn', dir: 'LEFT', dist: '200', unit: 'm', road: 'B', routeEpoch: 3, src: 'events', uid: 9 };
    tick();
    assert.strictEqual(hud.programme.turn.dir, 'LEFT');
    nav.show = null;
    nav.recalc = { since: clock, epoch: 4 };
    tick();
    nav.recalc = null;
    tick();
    assert(!hud.pictures.has('turn'), 'an expired recalculation clears the slot');
}
// A route being worked out: BMW's own word for it, or a confirmed route
// that has named no step since it began. Never a leftover provider, never
// two phones at once, and at most CALC_MS.
{
    const { CALC_MS, GIVE_WAY_MS } = Nav;
    const b = new Nav.Tracker();
    assert.strictEqual(b.calculating(5), null, 'no route');
    b.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 10);
    b.field('guidance', 'guidanceState', 1, 500);
    assert.strictEqual(b.calculating(600).since, 10, 'the first calculation, and a repeat does not renew it');
    assert.strictEqual(b.calculating(10 + CALC_MS), null, 'not for ever');
    b.field('guidance', 'guidanceState', 'ACTIVE', 2000);
    assert.strictEqual(b.calculating(2100).since, 2000, 'active, but no step named yet');
    b.view('route', 2100);
    for (let t = 3000; t <= 2000 + GIVE_WAY_MS; t += 1000) b.view('route', t);
    assert(b.view('route', 2200 + GIVE_WAY_MS).giveWay);
    assert.strictEqual(b.calculating(2200 + GIVE_WAY_MS), null, 'BMW\'s own guidance after giving way');
    b.field('guidance', 'guidanceState', 'INACTIVE', 20000);
    assert.strictEqual(b.calculating(20001), null, 'a cancelled route');

    const p = new Nav.Tracker();
    p.field('guidance', 'guidingProvider', 'CAR_PLAY', 1);
    assert.strictEqual(p.calculating(5), null, 'a provider alone is no route');
    p.field('carplay', 'projectedGuidanceActive', true, 100);
    assert.strictEqual(p.calculating(150).since, 100, 'a phone\'s route before its first step');
    p.field('androidauto', 'projectedGuidanceActive', true, 200);
    assert.strictEqual(p.calculating(250), null, 'two phones: no telling');

    // BMW calculating while a phone owns the route: once the phone's route
    // is cancelled only a new word from BMW counts.
    for (const [src, name] of [['carplay', 'CAR_PLAY'], ['androidauto', 'ANDROID_AUTO']]) {
        const c = new Nav.Tracker();
        c.field('guidance', 'guidingProvider', name, 1);
        c.field(src, 'projectedGuidanceActive', true, 10);
        c.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 20);
        c.field(src, 'projectedGuidanceActive', false, 1000);
        assert.strictEqual(c.calculating(1100), null, name + ': cancelled');
        c.field('guidance', 'guidingProvider', 'NONE', 1200);
        assert.strictEqual(c.calculating(1300), null, name + ': no owner');
        c.field('guidance', 'guidanceState', 'CALCULATING_ROUTE', 1400);
        assert.strictEqual(c.calculating(1500).since, 1400, name + ': BMW\'s own now');
        c.field(src, 'projectedGuidanceActive', true, 1600);
        c.field(src, 'projectedGuidanceActive', false, 1700);
        assert.strictEqual(c.calculating(1800), null, name + ': a phone in between ends it');
    }
}

// On the HUD: the card has the turn's own layer, so the slot is never
// empty between the start of a route and its first turn.
{
    const { harness } = require('./harness');
    const h = harness({ roadView: false, bmwCameras: false, motion: true });
    let calc = null;
    h.hud.directions.calculating = () => calc;
    h.nav.routing = () => true;
    h.tick();
    assert.strictEqual(h.hud.programme.state, 'no-turn', 'a route that is not being worked out stays as it was');
    calc = { since: h.clock.now, epoch: 1 };
    h.tick();
    const pic = h.hud.pictures.get('turn');
    assert(pic && h.images.get(pic.ref).hud_instruction, 'a hand-off part, as a turn is');
    assert.strictEqual(h.hud.statusText(), 'Calculating route');
    const writes = () => h.ops.filter((o) => o[0] === 'pixels' && o[1] === pic.ref).length;
    const before = writes();
    for (let i = 0; i < 30; ++i) h.tick();
    assert(writes() - before >= 2 && writes() - before <= 4, 'the dots move twice a second, nothing else is sent');
    h.nav.show = { kind: 'turn', dir: 'LEFT', dist: '200', unit: 'm', road: 'B', routeEpoch: 1, src: 'events', uid: 9 };
    h.tick();
    assert.strictEqual(h.hud.pictures.get('turn'), pic, 'the first turn takes over the same layer');
    assert(!h.ops.some((o) => o[0] === 'drop' && o[1] === pic.ref));
    assert.strictEqual(h.hud.programme.turn.dir, 'LEFT');
    h.nav.show = null;
    h.ctx.settings.set('navDirections', 'near');
    h.tick();
    assert.notStrictEqual(h.hud.programme.calculating, true, 'near turns only: BMW\'s panel is wanted until then');
    h.ctx.settings.set('navDirections', 'off');
    h.tick();
    assert.notStrictEqual(h.hud.programme.state, 'turn');
}
console.log('PASS recalculation keeps the last turn for 3 s, expires and yields to the new route');
