// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's second panel: whenever navigation lists two manoeuvres, at
// 0.75 scale of the first, with the measured gap when there is one.
const assert = require('assert');
const Nav = require('../package/javascript/nav');
const { Art030, gapLabel } = require('../package/javascript/art030');
const G65 = require('../package/javascript/g65030');

const ev = (uid, dir, dist, dtd) => ({ intersection: { uid, direction: dir, formattedDistance: dist ? { distance: dist, unit: 'METER' } : undefined,
    distanceToDestination: dtd } });
const reply = (...events) => ({ GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: events }] });
// BMW's own route: a second turn 2.4 km after the first.
{
    const t = Nav.Tracker();
    t.field('guidance', 'guidanceState', 'ACTIVE', 0);
    t.events(reply(ev(4, 'RIGHT', '600', 9000), ev(5, 'LEFT', '3000', 6600)), 10, 5);
    const m = t.view('route', 10).show;
    assert(m.then, 'shown beyond 150 m');
    assert.strictEqual(m.then.dir, 'LEFT');
    assert.strictEqual(m.then.gap, 2400);
}
// A phone route: far apart, and without a distance after a straight on.
{
    const t = Nav.Tracker();
    t.field('carplay', 'projectedGuidanceActive', true, 0);
    t.events(reply(ev(7, 'STRAIGHT_ON', '900'), ev(8, 'LEFT')), 10, 5);
    const m = t.view('route', 10).show;
    assert(m.then && m.then.dir === 'LEFT', 'beyond 300 m, no measured gap');
    assert.strictEqual(m.then.gap, null);
    // The step just made, listed after the new one, still never shows.
    t.events(reply(ev(9, 'RIGHT', '400'), ev(8, 'LEFT')), 20, 15);
    assert.strictEqual(t.view('route', 20).show.then, null);
}
// Unreliable, unknown or the same turn twice: no second panel.
assert.strictEqual(Nav.thenOf({ kind: 'turn', dir: 'LEFT', dtd: 500 }, { kind: 'turn', dir: 'RIGHT', unreliable: true, dtd: 100 }), null);
assert.strictEqual(Nav.thenOf({ kind: 'turn', dir: 'LEFT' }, { kind: 'follow', dir: 'x' }), null);
assert.strictEqual(Nav.thenOf({ kind: 'turn', dir: 'LEFT', dtd: null, dist: '50', unit: 'm' }, { kind: 'turn', dir: 'LEFT', dtd: null, dist: '50', unit: 'm' }), null);
// The gap, in the first manoeuvre's units.
assert.deepStrictEqual([[80, 'm'], [2400, 'km'], [12345, 'km'], [100, 'ft'], [100, 'mi', true], [100, 'yd'], [2000, 'mi']]
    .map(([g, u, uk]) => gapLabel(g, u, uk)), ['+80 m', '+2.4 km', '+12.3 km', '+328 ft', '+109 yd', '+109 yd', '+1.2 mi']);
// The secondary panel: the G65's, at 0.75 from (466,118) (G65 (466,72)), with the label.
assert.deepStrictEqual([G65.TURN.x + G65.SECONDARY_AT.x, G65.TURN.y + G65.SECONDARY_AT.y, G65.SECONDARY_AT.scale], [466, 118, .75]);
const art = new Art030();
const first = { kind: 'turn', dir: 'RIGHT', dist: '600', unit: 'm', road: 'Main' };
const alone = art.turn(first, true), pair = art.turn(Object.assign({}, first, { then: { kind: 'turn', dir: 'LEFT', gap: 2400 } }), true);
const far = art.turn(Object.assign({}, first, { then: { kind: 'turn', dir: 'LEFT', gap: 140 } }), true);
assert(!pair.equals(alone) && !pair.equals(far), 'the gap is printed');
const W = G65.TURN.w;
// The secondary panel's box: 286 x 65 at 0.75, above the primary.
const box = (px) => { let r = -1, b = -1; for (let y = 0; y < G65.PRIMARY.y; ++y) for (let x = 0; x < W; ++x) if (px[(y * W + x) * 4 + 3]) { r = Math.max(r, x); b = Math.max(b, y); } return [r, b]; };
assert.deepStrictEqual(box(alone), [-1, -1], 'one manoeuvre: no secondary panel');
const big = art.turn(Object.assign({}, first, { road: '', then: { kind: 'turn', dir: 'LEFT', gap: null } }), true);
assert.strictEqual(box(big)[0], G65.SECONDARY_AT.x + Math.ceil(286 * .75) - 1, 'secondary panel 0.75 wide');
// Its icon: the G65 arrow baked at 39 px, inside its 0.75 icon box.
let ink = 0;
for (let y = 5; y < 45; ++y) for (let x = 5; x < 45; ++x) { const i = (y * W + x) * 4; if (big[i + 3] > 200 && big[i] > 200) ink++; }
assert(ink > 100, 'second arrow drawn: ' + ink);
console.log('PASS secondary panel whenever two manoeuvres are listed, the G65 panel at 0.75, with the measured gap at any distance');
