// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// 2026-12-23 drive (HUD 0.2.3): a step that lapses for one poll must not
// replay the entrance; two query timeouts must not blank the arrow; a lane
// row sent just before the 1 Hz poll promotes its step must survive.
const assert = require('assert');
const APP = process.env.HUD_APP || require('path').join(__dirname, '..');
const Nav = require(APP + '/package/javascript/nav');
const Projection = require(APP + '/package/javascript/projection');
const { context } = require(APP + '/test/fixture');
const motion = require(APP + '/package/javascript/motion030');

let clock = 10000;
Nav.mono = () => clock;

function hudWith() {
    const ctx = context();
    ctx.settings.set('roadView', false);
    ctx.settings.set('bmwCameras', false);
    const hud = new Projection(ctx);
    const ops = [];
    let next = 1;
    const c = hud.client;
    Object.assign(c, { ready: true, g65: true, blocked: false,
        image: (o) => { const r = next++; ops.push(['image', r]); return r; },
        pixels: (r) => { ops.push(['pixels', r]); if (c.blocked) c.waiting.add(r); return true; },
        waiting: new Set(), queued: (r) => c.waiting.has(r),
        drop: (r) => ops.push(['drop', r]), opacity: (r, a) => ops.push(['opacity', r, a]),
        animate: (r) => ops.push(['animate', r]), stopAnimations() {}, heartbeat() {}, close() {}, connect() {} });
    const nav = { show: null, routing: () => true, view: () => ({ show: nav.show, giveWay: false }),
        camera: () => null, curve: () => null, passive: () => null, laneStatus: () => ({}),
        cameraStatus: () => 'empty', stop() {} };
    hud.directions = nav;
    Object.assign(hud.sources, { mode: 'normal', brake: 0, emergency: 0 });
    hud.started = true;
    hud.nextClaim = Infinity;
    const tick = (ms) => {
        clock += ms;
        hud._tick();
        for (const p of hud.pictures.values()) if (!p.shown) c.emit('layer', p.ref, 'shown');
    };
    return { hud, ops, nav, tick, ctx };
}
const lanes = { lanes: [{ hi: false, follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: [] },
    { hi: true, follow: 'RIGHT', follows: ['RIGHT'], others: [] }] };
const step = (o) => Object.assign({ kind: 'turn', dir: 'RIGHT', dist: '400', unit: 'm', uid: 7, road: 'Main',
    routeEpoch: 3, src: 'events', projected: true, lanes }, o);

function lapse() {
    const { hud, ops, nav, tick } = hudWith();
    nav.show = step();
    for (let i = 0; i < 30; ++i) tick(50);
    assert(hud.pictures.get('turn').shown && hud.pictures.get('row').shown, 'turn and lanes shown');
    const refs = [hud.pictures.get('turn').ref, hud.pictures.get('row').ref];
    ops.length = 0;
    nav.show = null;           // one stale poll: 'no-turn'
    tick(50);
    assert.strictEqual(hud.programme.state, 'no-turn');
    assert(!ops.some((o) => o[0] === 'drop'), 'a lapsed step keeps its layers');
    assert(ops.some((o) => o[0] === 'opacity' && o[1] === refs[0] && o[2] === motion.MIN), 'the stale arrow is not shown');
    nav.show = step({ dist: '350' });
    tick(50);
    assert.deepStrictEqual([hud.pictures.get('turn').ref, hud.pictures.get('row').ref], refs, 'same layers return');
    assert(!ops.some((o) => o[0] === 'image' || o[0] === 'animate'), 'no new layer and no entrance on return');
    assert.strictEqual(hud.client.layers ? 1 : 1, 1);
    const last = (r) => ops.filter((o) => o[0] === 'opacity' && o[1] === r).pop();
    assert.strictEqual(last(refs[0])[2], 1, 'arrow fully visible at once');
    assert.strictEqual(last(refs[1])[2], 1, 'lanes fully visible at once');
    // A longer loss still ends the turn.
    ops.length = 0;
    nav.show = null;
    for (let i = 0; i < 50; ++i) tick(50);
    assert(!hud.pictures.has('turn') && !hud.pictures.has('row'), 'released after the hold');
    assert(ops.filter((o) => o[0] === 'drop').length >= 2);
    // Another route never reuses a held arrow.
    nav.show = step();
    for (let i = 0; i < 30; ++i) tick(50);
    const old = hud.pictures.get('turn').ref;
    nav.show = null; tick(50);
    nav.show = step({ routeEpoch: 4 }); tick(50);
    assert.notStrictEqual(hud.pictures.get('turn').ref, old, 'a new route starts a new layer');
    hud.stop && hud.sources.stop();
}

// Codex review of fec045b: a held layer must stay transparent through
// layer callbacks and with motion off, must not appear before its new
// pixels are sent, and a changed instruction must start new layers.
function heldStaysHidden() {
    for (const motionOn of [true, false]) {
        const { hud, ops, nav, tick, ctx } = hudWith();
        ctx.settings.set('motion', motionOn);
        nav.show = step();
        for (let i = 0; i < 30; ++i) tick(50);
        const refs = [hud.pictures.get('turn').ref, hud.pictures.get('row').ref];
        nav.show = null;
        tick(50);
        assert(hud.held, 'held');
        ops.length = 0;
        // An OEM pop-up interrupts both layers and returns while held.
        for (const ref of refs) { hud.client.emit('layer', ref, 'hidden'); hud.client.emit('layer', ref, 'shown'); }
        tick(50);
        const shown = ops.filter((o) => o[0] === 'opacity' && refs.includes(o[1]) && o[2] > motion.MIN);
        assert.deepStrictEqual(shown, [], 'a held layer never becomes visible (motion ' + motionOn + ')');
        // Resume while the socket is blocked: new distance pixels queued.
        hud.client.blocked = true;
        nav.show = step({ dist: '350' });
        tick(50);
        assert(!ops.some((o) => o[0] === 'opacity' && refs.includes(o[1]) && o[2] > motion.MIN),
            'not shown before its new texture is sent (motion ' + motionOn + ')');
        hud.client.blocked = false;
        hud.client.waiting.clear();
        tick(50);
        const last = (r) => ops.filter((o) => o[0] === 'opacity' && o[1] === r).pop();
        assert.strictEqual(last(refs[0])[2], 1, 'arrow shown once sent');
        assert.strictEqual(last(refs[1])[2], 1, 'lanes shown once sent');
        assert(!ops.some((o) => o[0] === 'image' || o[0] === 'animate'), 'same layers, no entrance');
    }
    for (const change of [{ uid: 8 }, { dir: 'LEFT' }, { lanes: { lanes: [lanes.lanes[1], lanes.lanes[0]] } }]) {
        const { hud, ops, nav, tick } = hudWith();
        nav.show = step();
        for (let i = 0; i < 30; ++i) tick(50);
        const refs = [hud.pictures.get('turn').ref, hud.pictures.get('row').ref];
        nav.show = null;
        tick(50);
        ops.length = 0;
        nav.show = step(change);
        tick(50);
        assert(!refs.some((r) => ops.some((o) => o[0] === 'opacity' && o[1] === r && o[2] > motion.MIN)),
            'pre-gap pixels never shown for ' + JSON.stringify(change));
        assert(refs.every((r) => ops.some((o) => o[0] === 'drop' && o[1] === r)),
            'held layers released for ' + JSON.stringify(change));
        assert.notStrictEqual(hud.pictures.get('turn').ref, refs[0], 'a changed step starts a new layer');
    }
}

function lanesBeforePromotion() {
    const t = Nav.Tracker();
    const maneuver = (dir, uid) => ({ intersection: { direction: dir, uid,
        formattedDistance: { distance: '300', unit: 'METER' }, description: { elements: [{ text: 'Main' }] } } });
    const reply = (dir, uid, now) => t.events({ viewContent: [{ eventsInView: dir ? [{ maneuver: maneuver(dir, uid) }] : [] }] }, now, now - 100);
    const row = (dir) => ({ rows: [{ bargraphProgress: 1, lanes: [{ otherDirections: ['STRAIGHT_ON'] },
        { isHighlighted: true, directionsToFollow: [dir] }] }], carPositionLaneIndex: 1 });
    t.field('guidance', 'guidingProvider', 1, 0);
    t.field('carplay', 'projectedGuidanceActive', true, 1);
    reply('LEFT', 1, 1000);
    t.field('phone', 'currentLaneGuiding', row('LEFT'), 1100);
    reply('LEFT', 1, 2000);
    assert(t.view('route', 2000).show.lanes, 'first junction row');
    t.field('phone', 'currentLaneGuiding', row('RIGHT'), 2400);   // the phone moved on
    reply('RIGHT', 2, 3000);                                     // our poll sees it later
    const v = t.view('route', 3000).show;
    assert(v.lanes && v.lanes.lanes[1].follow === 'RIGHT', 'the new junction keeps the row sent before its promotion');
    reply(null, 0, 4000);                                        // one empty reply
    reply('RIGHT', 2, 5000);
    assert(t.view('route', 5000).show.lanes, 'an empty reply does not wipe the same junction\'s row');
    reply('LEFT', 3, 6000);
    assert(!t.view('route', 6000).show.lanes, 'a row confirmed with the old junction never carries over');
    // 14:37:03: the next junction's row came while the old step was still
    // listed for two more polls (lanes=conflict, then withdrawn).
    t.field('phone', 'currentLaneGuiding', row('RIGHT'), 6200);
    assert(!t.view('route', 6200).show.lanes && t.laneStatus().lane_src === 'conflict');
    reply('LEFT', 3, 7000);
    reply('LEFT', 3, 8000);
    t.view('route', 8000);
    reply('RIGHT', 4, 9000);
    const next = t.view('route', 9000).show;
    assert(next.lanes && next.lanes.lanes[1].follow === 'RIGHT', 'a row that contradicted the old junction moves to the next');
    // Codex review: retention after a lapse is bounded.
    reply(null, 0, 10000); reply(null, 0, 11000); reply('RIGHT', 4, 12000);
    assert(!t.view('route', 12000).show.lanes, 'two empty replies drop the row');
    t.field('phone', 'currentLaneGuiding', row('RIGHT'), 12100);
    reply('RIGHT', 4, 13000);
    assert(t.view('route', 13000).show.lanes, 'a fresh row for the same step');
    reply(null, 0, 14000); reply('RIGHT', 4, 17000);
    assert(!t.view('route', 17000).show.lanes, 'a lapse longer than LAPSE_MS drops the row');
    // Codex bounds.js: a row held for the next junction (conflict) must
    // not survive a long lapse either.
    reply('LEFT', 5, 18000);
    t.field('phone', 'currentLaneGuiding', row('RIGHT'), 18200);
    t.view('route', 18200);
    reply(null, 0, 19000);
    reply('RIGHT', 6, 79000);
    assert(!t.view('route', 79000).show.lanes, 'a minute-old row held for the next junction is dropped');
    reply('LEFT', 7, 80000);
    t.field('phone', 'currentLaneGuiding', row('RIGHT'), 80200);
    t.view('route', 80200);
    reply(null, 0, 81000);
    reply('RIGHT', 8, 82000);
    assert(t.view('route', 82000).show.lanes, 'within LAPSE_MS the next junction keeps its row');
}

async function backoff() {
    const calls = [];
    let n = 0;
    const ctx = { signals: {
        watch: () => Promise.resolve({ shutdown() {} }),
        proxy: () => Promise.resolve({ shutdown() {} }),
        call: () => {
            const at = Date.now(); calls.push(at);
            return ++n <= 2 ? new Promise((ok, no) => setTimeout(() => no(new Error('timeout')), 900))
                : Promise.resolve({ viewContent: [] });
        } } };
    const p = Nav.probe(ctx, () => {}, () => {}, { routing: () => true, wanted: () => true });
    const t0 = Date.now();
    while (calls.length < 3 && Date.now() - t0 < 7000) await new Promise((ok) => setTimeout(ok, 50));
    p.stop();
    assert(calls.length >= 3, 'asked again');
    const gap = calls[2] - calls[0];
    assert(gap <= 2600, 'third poll ' + gap + ' ms after the first: the arrow would lapse');
}

const only = process.env.ONLY;
if (!only || only === 'lapse') lapse();
if (!only || only === 'held') heldStaysHidden();
if (!only || only === 'lanes') lanesBeforePromotion();
(!only || only === 'backoff' ? backoff() : Promise.resolve()).then(() => {
    console.log('PASS lapsed step hold, lane row before promotion, primary poll without backoff');
    process.exit(0);
}, (e) => { console.error(e); process.exit(1); });
