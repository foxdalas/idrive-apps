// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Lane row extras: the second row, the countdown bar and the car's own
// lane. Each appears only on consistent data and goes with its source.
const assert = require('assert');
const nav = require('../package/javascript/nav');
const Lanes030 = require('../package/javascript/lanes030');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, laneView, ROW } = require('../package/javascript/context030');

const art = new Art030();
const LANES = [{ otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] },
    { isHighlighted: true, directionsToFollow: ['RIGHT'] }];
const NEXT = [{ isHighlighted: true, directionsToFollow: ['LEFT'] }, { otherDirections: ['STRAIGHT_ON'] }];
const msg = (bar, ccp, next) => ({ carPositionLaneIndex: ccp,
    rows: [{ lanes: LANES, bargraphProgress: bar }].concat(next ? [{ lanes: next }] : []) });
const turn = { kind: 'turn', dir: 'RIGHT' };

// Second row: decoded only when valid on its own, never instead of the first.
{
    assert.deepStrictEqual(nav.decodeLanes(msg(0, 0, NEXT)).next, nav.decodeLanes({ rows: [{ lanes: NEXT }] }));
    assert(!nav.decodeLanes(msg(0, 0, [{ otherDirections: ['LEFT'] }, { otherDirections: ['RIGHT'] }])).next,
        'a second row without a recommendation is dropped');
    assert(!nav.decodeLanes(msg(0, 0, [{ isHighlighted: true, directionsToFollow: ['LEFT'] }])).next, 'one lane');
    assert(!('next' in nav.decodeLanes(msg(0, 0))));
    assert.strictEqual(nav.decodeLanes({ rows: [{ lanes: [{}] }, { lanes: NEXT }] }), null);
}

function guidance() {
    const l = new Lanes030();
    const feed = (v, now) => l.update('guidance', v, nav.decodeLanes(v), false, now);
    return { l, feed, read: (now) => l.select(turn, now, true) };
}

// The 23 December drive: a CarPlay route, the index always outside 0..n
// and a bar flat at 0. Nothing extra is drawn, the diagnostics stay.
{
    const l = new Lanes030();
    for (let t = 0; t < 60; ++t) {
        const v = msg(0, 7);
        l.update('phone', v, nav.decodeLanes(v), true, t * 1000);
        const row = l.select(turn, t * 1000, true);
        assert(row && row.bar === undefined && row.ccp === undefined);
    }
    const s = l.report();
    assert.strictEqual(s.trend, 'flat');
    assert.strictEqual(s.lane_pos, 'outside');
    assert.deepStrictEqual([s.lane_idx, s.lane_n], [7, 3]);
    // The same values on BMW guidance draw nothing either.
    const g = guidance();
    for (let t = 0; t < 60; ++t) g.feed(msg(0, 7), t * 1000);
    assert.strictEqual(g.read(60000).bar, undefined);
    assert.strictEqual(g.read(60000).ccp, undefined);
}

// Countdown: two same-direction changes, monotone, quantised, leased.
{
    const g = guidance();
    g.feed(msg(200, null), 0);
    assert.strictEqual(g.read(0).bar, undefined, 'one sample is no trend');
    g.feed(msg(190, null), 1000);
    assert.strictEqual(g.read(1000).bar, undefined, 'one change is not yet a trend');
    g.feed(msg(160, null), 2000);
    const shown = JSON.stringify(g.read(2000));
    assert.strictEqual(g.read(2000).bar, Math.round(160 / 255 * 16) / 16);
    g.feed(msg(158, null), 2500);
    assert.strictEqual(JSON.stringify(g.read(2500)), shown, 'a small step keeps the key');
    g.feed(msg(158, null), 2600);
    assert(g.read(2500 + Lanes030.BAR_MS - 100).bar !== undefined, "a repeat does not renew, the last change counts");
    assert.strictEqual(g.read(2500 + Lanes030.BAR_MS).bar, undefined, 'a frozen bar expires');
    g.feed(msg(170, null), 6000);
    assert.strictEqual(g.read(6000).bar, undefined, 'a reversal is mixed and hidden');
    g.feed(msg(100, null), 7000);
    assert.strictEqual(g.read(7000).bar, undefined, 'mixed stays hidden for this junction');
    // A new junction (another layout) starts over; a rising value drains.
    const v = (bar) => ({ rows: [{ lanes: NEXT, bargraphProgress: bar }] });
    for (const [bar, t] of [[10, 8000], [60, 9000], [120, 10000]]) g.l.update('guidance', v(bar), nav.decodeLanes(v(bar)), false, t);
    assert.strictEqual(g.l.select({ kind: 'turn', dir: 'LEFT' }, 10000, true).bar, Math.round((1 - 120 / 255) * 16) / 16);
    // A withdrawn row takes the bar with it.
    g.feed({ rows: [] }, 11000);
    assert.strictEqual(g.read(11000), null);
    // Invalid values never draw.
    const h = guidance();
    for (const [bar, t] of [[300, 0], [-1, 1000], ['x', 2000]]) h.feed(msg(bar, null), t);
    assert.strictEqual(h.read(2000).bar, undefined);
}

// Own lane: only after an observed 0 and another in-range value since
// the last gap, stable for two notifications, confirmed within CCP_MS,
// never after an out-of-range value.
{
    const g = guidance();
    for (let t = 0; t < 5; ++t) g.feed(msg(0, 2), t * 1000);
    assert.strictEqual(g.read(5000).ccp, undefined, 'a constant index proves nothing');
    g.feed(msg(0, 1), 5000);
    g.feed(msg(0, 1), 6000);
    assert.strictEqual(g.read(6000).ccp, undefined, 'two in-range values without a 0 could be one-based');
    g.feed(msg(0, 0), 7000);
    assert.strictEqual(g.read(7000).ccp, undefined, 'a changed index waits one notification');
    g.feed(msg(0, 1), 8000);
    assert.strictEqual(g.read(8000).ccp, undefined, 'a changed index waits one notification');
    g.feed(msg(0, 1), 9000);
    assert.strictEqual(g.read(9000).ccp, 1);
    assert.strictEqual(g.read(9000 + Lanes030.CCP_MS - 1).ccp, 1);
    assert.strictEqual(g.read(9000 + Lanes030.CCP_MS).ccp, undefined, 'unconfirmed for CCP_MS: withdrawn');
    assert.strictEqual(g.read(8999).ccp, undefined, 'a confirmation from the future is not fresh');
    g.feed(msg(0, 255), 10000);
    assert.strictEqual(g.read(10000).ccp, undefined, '255 is unknown');
    g.feed(msg(0, 2), 11000);
    g.feed(msg(0, 2), 12000);
    assert.strictEqual(g.read(12000).ccp, 2);
    // A silence: stability and learning start over.
    g.feed(msg(0, 2), 12000 + Lanes030.CCP_MS);
    g.feed(msg(0, 2), 13000 + Lanes030.CCP_MS);
    assert.strictEqual(g.read(13000 + Lanes030.CCP_MS).ccp, undefined, 'after a gap a 0 must be seen again');
    let t = 14000 + Lanes030.CCP_MS;
    g.feed(msg(0, 0), t); g.feed(msg(0, 2), t + 500); g.feed(msg(0, 2), t + 1000);
    assert.strictEqual(g.read(t + 1000).ccp, 2, 'relearned');
    t += 2000;
    g.feed(msg(0, 3), t);
    g.feed(msg(0, 2), t + 500);
    g.feed(msg(0, 2), t + 1000);
    assert.strictEqual(g.read(t + 1000).ccp, undefined, 'one out-of-range value disables it for the route');
    g.l.reset();
    g.feed(msg(0, 0), 30000); g.feed(msg(0, 1), 31000); g.feed(msg(0, 1), 32000);
    assert.strictEqual(g.read(32000).ccp, 1, 'a new route learns again');
    // A phone row never carries a position, even with a live index.
    const l = new Lanes030();
    for (const [i, t] of [[0, 0], [1, 1000], [1, 2000]]) l.update('phone', msg(0, i), nav.decodeLanes(msg(0, i)), true, t);
    assert.strictEqual(l.select(turn, 2000, true).ccp, undefined);
}

// Rendering: each element changes pixels, its setting removes it, and
// the strip keeps its size. A too-wide second row is left out.
{
    const base = nav.decodeLanes(msg(0, 0, NEXT));
    const plain = laneStrip(art, laneView(base, { next: false }));
    const all = laneStrip(art, Object.assign({}, base, { bar: .5, ccp: 2 }));
    assert.strictEqual(all.length, ROW.w * ROW.h * 4);
    for (const extra of [{ bar: .5 }, { ccp: 2 }, {}]) {
        const strip = laneStrip(art, Object.assign({}, base, extra));
        assert(!strip.equals(plain), JSON.stringify(extra));
    }
    assert(!laneStrip(art, Object.assign({}, base, { bar: .25 })).equals(laneStrip(art, Object.assign({}, base, { bar: .75 }))));
    const off = laneView(Object.assign({}, base, { bar: .5, ccp: 2 }), { bar: false, next: false, ccp: false });
    assert.deepStrictEqual(Object.keys(off).sort(), ['lanes', 'markers', 'rec']);
    assert(laneStrip(art, off).equals(plain));
    const same = Object.assign({}, base);
    assert.strictEqual(laneView(same, { bar: true, next: true, ccp: true }), same, 'no copy when nothing is off');
    // Seven lanes leave no room beside the first row.
    const seven = nav.decodeLanes({ rows: [{ lanes: Array.from({ length: 7 }, (_, i) =>
        i === 6 ? { isHighlighted: true, directionToFollow: 5 } : { otherDirections: [1] }) }, { lanes: NEXT }] });
    assert(seven.next);
    assert(laneStrip(art, seven).equals(laneStrip(art, laneView(seven, { next: false }))));
    // A position outside the seven-lane window draws nothing.
    const wide = nav.decodeLanes({ rows: [{ lanes: Array.from({ length: 10 }, (_, i) =>
        i === 9 ? { isHighlighted: true, directionToFollow: 5 } : { otherDirections: [1] }) }] });
    assert(laneStrip(art, Object.assign({}, wide, { ccp: 0 })).equals(laneStrip(art, Object.assign({}, wide, { ccpRoom: true }))));
    assert(!laneStrip(art, Object.assign({}, wide, { ccp: 9 })).equals(laneStrip(art, wide)));
}
// Route owner, not the lane source: on a CarPlay or Android Auto route
// BMW's guidance mirror can carry the row before any phone lane packet.
// Its bar and index are never learned or drawn (2da8946 review).
function drive(owner) {
    const t = nav.Tracker();
    if (owner === 'BMW') t.field('guidance', 'guidanceState', 'ACTIVE', 0);
    else t.field(owner === 'CAR_PLAY' ? 'carplay' : 'androidauto', 'projectedGuidanceActive', true, 0);
    const reply = (now) => t.events({ viewContent: [{ eventsInView: [{ maneuver: { intersection: { direction: 'RIGHT', uid: 1,
        formattedDistance: { distance: '300', unit: 'METER' }, description: { elements: [{ text: 'Main' }] } } } }] }] }, now, now - 100);
    reply(500);
    for (let i = 0; i < 3; i++) t.field('guidance', 'currentLaneGuiding', msg(200 - i * 30, i > 0 ? 1 : 0, NEXT), 600 + 100 * i);
    reply(1000);
    return t.current(1000);
}
{
    const own = drive('BMW');
    assert.deepStrictEqual([own.lanes.bar, own.lanes.ccp, !!own.lanes.next], [Math.round(140 / 255 * 16) / 16, 1, true]);
    for (const owner of ['CAR_PLAY', 'ANDROID_AUTO']) {
        const m = drive(owner);
        assert(m.lanes && m.lanes.lanes.length === 3, owner + ': the mirrored row still shows');
        assert.strictEqual(m.lanes.bar, undefined, owner + ': no bar');
        assert.strictEqual(m.lanes.ccp, undefined, owner + ': no own-lane marker');
    }
    // Without the owner's word the selection draws neither.
    const g = guidance();
    g.feed(msg(200, 0), 0); g.feed(msg(170, 1), 100); g.feed(msg(140, 1), 200);
    const row = g.l.select(turn, 300);
    assert(row.bar === undefined && row.ccp === undefined);
}

// Every extra has its own lease. The same step refreshed every second with
// no lane packet keeps its first row, never a stale bar, marker or next row.
{
    const t = nav.Tracker();
    t.field('guidance', 'guidanceState', 'ACTIVE', 0);
    const reply = (now) => t.events({ viewContent: [{ eventsInView: [{ maneuver: { intersection: { direction: 'RIGHT', uid: 1,
        formattedDistance: { distance: '300', unit: 'METER' }, description: { elements: [{ text: 'Main' }] } } } }] }] }, now, now - 100);
    reply(500);
    for (let i = 0; i < 3; i++) t.field('guidance', 'currentLaneGuiding', msg(200 - i * 30, i > 0 ? 1 : 0, NEXT), 600 + 100 * i);
    const at = (now) => { reply(now); return t.current(now).lanes; };
    let l = at(1000);
    assert(l.bar !== undefined && l.ccp === 1 && l.next);
    l = at(800 + Lanes030.CCP_MS);
    assert(l.ccp === undefined && l.bar === undefined && l.next, 'marker and bar gone, the next row still fresh');
    l = at(800 + Lanes030.NEXT_MS);
    assert(l.lanes.length === 3 && l.next === undefined, 'the next row lapses; the first row stays with its step');
    l = at(61000);
    assert(l.lanes.length === 3 && l.bar === undefined && l.ccp === undefined && l.next === undefined);
}

// The learning gap counts valid observations only: 10 s of the unknown
// value 255 (or out-of-window values) is a gap, and the learnt 0 is lost.
{
    const g = guidance();
    g.feed(msg(200, 0), 0); g.feed(msg(160, 1), 100); g.feed(msg(120, 1), 200);
    assert.strictEqual(g.read(200).ccp, 1);
    for (let t = 1000; t <= 10000; t += 1000) g.feed(msg(120, 255), t);
    g.feed(msg(120, 1), 11000); g.feed(msg(120, 1), 11100);
    assert.strictEqual(g.read(11100).ccp, undefined, '255 does not keep the learnt 0 alive');
    g.feed(msg(120, 0), 11200); g.feed(msg(120, 1), 11300); g.feed(msg(120, 1), 11400);
    assert.strictEqual(g.read(11400).ccp, 1, 'relearned from a new 0');
    // A short 255 run within CCP_MS keeps the learning, not the stability.
    g.feed(msg(120, 255), 12000);
    g.feed(msg(120, 1), 12500);
    assert.strictEqual(g.read(12500).ccp, undefined, 'one notification after 255 is not yet stable');
    g.feed(msg(120, 1), 12600);
    assert.strictEqual(g.read(12600).ccp, 1);
}

console.log('PASS second lane row, countdown bar and own lane: gated, leased, keyed and switchable');
