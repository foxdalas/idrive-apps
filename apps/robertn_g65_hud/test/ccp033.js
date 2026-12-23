// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's CCP arrow: under the car's own lane, moving over 2500 ms to
// the navigation's target lane, else the first BEST lane, else the
// nearest POSSIBLE one. It redraws the strip only while it moves.
const assert = require('assert');
const { CcpMotion, target, MOVE_MS } = require('../package/javascript/ccp030');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW, CCP_TOP } = require('../package/javascript/context030');
const nav = require('../package/javascript/nav');
const { harness } = require('./harness');

assert.strictEqual(MOVE_MS, 2500);
const lane = (hi, follow, info) => hi ? { isHighlighted: true, directionsToFollow: [follow || 'STRAIGHT_ON'], additionalLaneInfo: info }
    : follow ? { directionsToFollow: [follow], otherDirections: ['STRAIGHT_ON'], additionalLaneInfo: info }
        : { otherDirections: ['STRAIGHT_ON'], additionalLaneInfo: info };
const row = (lanes, rec, extra) => Object.assign(nav.decodeLanes({ rows: [{ lanes, recommendedCarPositionLaneIndex: rec }] }), extra);

// The target lane.
assert.strictEqual(target(row([lane(), lane(true), lane(true)], 2, { ccp: 0 })), 2, 'the navigation target first');
assert.strictEqual(target(row([lane(), lane(true), lane(true)], 255, { ccp: 0 })), 1, 'else the first BEST lane');
{
    // No usable BEST lane in the drawn window: the POSSIBLE lane nearest to the car.
    const r = row([lane(), lane(false, 'LEFT'), lane(), lane(), lane(false, 'LEFT'), lane(true)], null, { ccp: 3 });
    r.lanes[5].hi = false;
    r.lanes[5].follows = [];
    assert.strictEqual(target(r), 4);
    r.lanes[4].follows = [];
    assert.strictEqual(target(r), 1);
    r.lanes[1].info = 'BLOCKED';
    assert.strictEqual(target(r), null, 'else none');
}
{
    // Ten lanes: a target outside the seven drawn never counts.
    const lanes = Array.from({ length: 10 }, (_, i) => lane(i === 9));
    const r = row(lanes, 0, { ccp: 8 });
    assert.strictEqual(target(r), 9);
}

// The motion: from the car's lane, opacity 0.75 to 1 by 15 %, the move
// between 15 and 85 %, then at rest under the target.
{
    const m = new CcpMotion(), r = row([lane(), lane(), lane(true)], 2, { ccp: 0 });
    const f0 = m.frame(r, 1000, true);
    assert.deepStrictEqual([f0.pos, f0.alpha, f0.moving], [0, .75, true]);
    const early = m.frame(r, 1000 + .15 * MOVE_MS, true);
    assert.deepStrictEqual([early.pos, early.alpha], [0, 1]);
    const mid = m.frame(r, 1000 + MOVE_MS / 2, true);
    assert(mid.pos > .9 && mid.pos < 1.1 && mid.moving, JSON.stringify(mid));
    const late = m.frame(r, 1000 + .85 * MOVE_MS, true);
    assert.strictEqual(late.pos, 2);
    const rest = m.frame(r, 1000 + MOVE_MS, true);
    assert.deepStrictEqual([rest.pos, rest.alpha, rest.moving], [2, 1, false]);
    assert.strictEqual(m.frame(r, 99999, true).key, rest.key, 'at rest the frame stays the same');
    // The car moves over: a new pair starts from its new lane.
    const next = m.frame(Object.assign({}, r, { ccp: 1 }), 100000, true);
    assert.deepStrictEqual([next.pos, next.moving], [1, true]);
    // In the target lane: no move.
    const there = m.frame(Object.assign({}, r, { ccp: 2 }), 100100, true);
    assert.deepStrictEqual([there.pos, there.alpha, there.moving], [2, 1, false]);
    // Motion off: it jumps.
    const off = new CcpMotion().frame(r, 0, false);
    assert.deepStrictEqual([off.pos, off.alpha, off.moving], [2, 1, false]);
    assert.strictEqual(new CcpMotion().frame(row([lane(), lane(true)], 1), 0, true), null, 'no car lane, no arrow');
    const ten = row(Array.from({ length: 10 }, (_, i) => lane(i === 9)), 9, { ccp: 0 });
    assert.strictEqual(new CcpMotion().frame(ten, 0, true), null, 'the car lane outside the drawn window: none');
}

// Pixels: the arrow sits under the lane of its frame.
const art = new Art030();
const centre = (px) => {
    let sum = 0, n = 0;
    for (let y = CCP_TOP; y < ROW.h; ++y) for (let x = 0; x < ROW.w; ++x) {
        const i = (y * ROW.w + x) * 4;
        if (px[i + 3] > 128 && px[i + 2] > 200 && px[i] < 120) { sum += x; n++; }
    }
    return n ? sum / n : null;
};
{
    const r = row([lane(), lane(), lane(true)], 2, { ccp: 0 });
    const a = centre(laneStrip(art, r, { pos: 0, alpha: 1 })), b = centre(laneStrip(art, r, { pos: 1, alpha: 1 })),
        c = centre(laneStrip(art, r, { pos: 2, alpha: 1 }));
    assert(a < b && b < c && Math.abs((c - b) - (b - a)) < 1.5, [a, b, c].join());
    assert.strictEqual(centre(laneStrip(art, r)), c, 'at rest: under the target');
    const dim = laneStrip(art, r, { pos: 0, alpha: .75 }), full = laneStrip(art, r, { pos: 0, alpha: 1 });
    let lower = 0;
    for (let i = CCP_TOP * ROW.w * 4 + 3; i < dim.length; i += 4) if (dim[i] < full[i]) lower++;
    assert(lower > 10, 'the first frame is dimmer');
}

// On the HUD: the strip redraws while the arrow moves, then never again.
function drive(settings) {
    const h = harness(Object.assign({ roadView: false, laneCcp: true }, settings));
    const lanes = row([lane(), lane(), lane(true)], 2, { ccp: 0 });
    h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'First Street', routeEpoch: 1, src: 'events',
        uid: 2, native: true, lanes };
    const writes = () => { const pic = h.hud.pictures.get('row'); return pic ? h.ops.filter((o) => o[0] === 'pixels' && o[1] === pic.ref).length : 0; };
    const counts = [];
    h.tick();
    for (let t = 0; t <= MOVE_MS + 1000; t += 50) { h.tick(); counts.push(writes()); }
    const last = h.last('row');
    h.ctx.cleanup();
    return { counts, last };
}
{
    const on = drive({ motion: true });
    const atRest = on.counts[Math.ceil(MOVE_MS / 50) + 2];
    assert(atRest > 20, 'redrawn while it moves: ' + atRest);
    assert.strictEqual(on.counts[on.counts.length - 1], atRest, 'no redraw at rest');
    const off = drive({ motion: false });
    assert(off.counts[off.counts.length - 1] <= 2, 'motion off: drawn at its place at once, ' + off.counts[off.counts.length - 1]);
    assert(on.last.equals(off.last), 'both end under the target lane');
    const none = drive({ laneCcp: false, motion: true });
    assert.strictEqual(centre(none.last), null, 'the setting off: no arrow');
}
console.log('PASS own-lane arrow: target, BEST or nearest POSSIBLE lane, 2500 ms move, redraws only while moving');
