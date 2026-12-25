// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65's own-lane arrow: which lane it points out (the navigation's
// target lane, else the first BEST lane, else the nearest POSSIBLE one),
// where it stands, and that the renderer moves it: no pixels for a frame.
const assert = require('assert');
const { target } = require('../package/javascript/ccp030');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW } = require('../package/javascript/context030');
const G65 = require('../package/javascript/g65030');
const nav = require('../package/javascript/nav');
const { harness } = require('./harness');
const { Glass } = require('./overlay_glass');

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

// Pixels: over the icons of the car's own lane, 19 x 20 from y 13.
const art = new Art030();
const centre = (px) => {
    let sum = 0, n = 0, top = ROW.h, bottom = -1;
    for (let y = 0; y < ROW.h; ++y) for (let x = 0; x < ROW.w; ++x) {
        const i = (y * ROW.w + x) * 4;
        if (px[i + 3] === 255 && px[i] === 0 && px[i + 1] === 136 && px[i + 2] === 255) { sum += x; n++; top = Math.min(top, y); bottom = Math.max(bottom, y); }
    }
    return n ? { x: sum / n, top, bottom } : null;
};
{
    const lanes = [lane(), lane(), lane(true)];
    const c = [0, 1, 2].map((ccp) => centre(laneStrip(art, row(lanes, 2, { ccp }))));
    c.forEach((p, i) => {
        const left = 1 + G65.OFFSET[3] + 36 * i + 7;
        assert(Math.abs(p.x - (left + 9)) < .6, 'lane ' + i + ': ' + p.x);
        assert(p.top >= 1 + 13 && p.bottom < 1 + 33, JSON.stringify(p));
    });
    assert.strictEqual(centre(laneStrip(art, row(lanes, 2))), null, 'no car lane, no arrow');
    const ten = row(Array.from({ length: 10 }, (_, i) => lane(i === 9)), 9, { ccp: 0 });
    assert.strictEqual(centre(laneStrip(art, ten)), null, 'the car lane outside the drawn window: none');
}

// On the HUD: it slides up, its copy runs, it glides to another lane, and
// the display does all of it: the sheet's pixels go once.
{
    const h = harness({ roadView: false, laneBargraph: true, motion: true });
    const glass = new Glass(h.client, () => h.clock.now);
    const show = (ccp) => { h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'First Street', routeEpoch: 1, src: 'events',
        uid: 2, native: true, lanes: row([lane(), lane(), lane(true)], 2, { ccp }) }; };
    const run = (ms) => { for (let t = 0; t < ms; t += 50) { h.tick(50); glass.answer(); } };
    const frames = () => glass.log.filter((m) => m.op === 'frame').length;
    show(0); run(100);
    const n = frames();
    run(4000);
    assert(glass.look('row', h.clock.now).ghost[1] >= 0 && glass.look('row', h.clock.now).own[2] === 1);
    show(1); run(4000);
    assert.strictEqual(glass.look('row', h.clock.now).own[0], G65.OFFSET[3] + 36 + 7);
    assert.strictEqual(frames(), n, 'no pixels for the motion');
    h.ctx.settings.set('laneCcp', false); run(100);
    assert.strictEqual(glass.look('row', h.clock.now).own[2], 0, 'the setting off: no arrow');
    h.ctx.cleanup();
}
console.log('PASS own-lane arrow: target, BEST or nearest POSSIBLE lane, over its own lane, moved without a pixel sent');
