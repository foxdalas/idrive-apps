// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's second panel: whenever navigation lists two manoeuvres, at
// 0.75 scale of the first, with its own distance and street; the measured
// gap stands in when navigation gives no distance.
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
const box = (px) => { let r = -1, b = -1; for (let y = 0; y < G65.PRIMARY.y; ++y) for (let x = 0; x < W; ++x) if (px[(y * W + x) * 4 + 3] > 200) { r = Math.max(r, x); b = Math.max(b, y); } return [r, b]; };
assert.deepStrictEqual(box(alone), [-1, -1], 'one manoeuvre: no secondary panel');
const big = art.turn(Object.assign({}, first, { road: '', then: { kind: 'turn', dir: 'LEFT', gap: null } }), true);
// Its solid core ends 20 px (at 0.75) inside its edge.
assert(Math.abs(box(big)[0] - (G65.SECONDARY_AT.x + (286 - 20) * .75)) <= 2, 'secondary panel 0.75 wide: ' + box(big));
// Its icon: the G65 arrow baked at 39 px, inside its 0.75 icon box.
let ink = 0;
for (let y = 5; y < 45; ++y) for (let x = 5; x < 45; ++x) { const i = (y * W + x) * 4; if (big[i + 3] > 200 && big[i] > 200) ink++; }
assert(ink > 100, 'second arrow drawn: ' + ink);
// Its label, in the secondary panel's text area (x 65..286 at 0.75): the
// second manoeuvre's own distance; without one, the measured gap; blank
// only with neither. In the second panel's own colour, not white.
const sec = G65.SECOND;
const text = (px) => {
    let n = 0, white = 0, dim = 0;
    const x0 = G65.SECONDARY_AT.x + Math.ceil(65 * .75), x1 = G65.SECONDARY_AT.x + Math.floor(286 * .75) - 2;
    for (let y = G65.SECONDARY_AT.y + 2; y < G65.SECONDARY_AT.y + 47; ++y) for (let x = x0; x < x1; ++x) {
        const i = (y * W + x) * 4;
        if (px[i + 3] < 200 || px[i] + px[i + 1] + px[i + 2] < 150) continue;
        n++;
        if (px[i] > 245 && px[i + 1] > 245 && px[i + 2] > 245) white++;
        if (Math.abs(px[i] - sec[0]) < 40 && Math.abs(px[i + 2] - sec[2]) < 40) dim++;
    }
    return { n, white, dim };
};
const then = (t) => art.turn(Object.assign({}, first, { then: Object.assign({ kind: 'turn', dir: 'LEFT' }, t) }), true);
const measured = text(then({ gap: 140 })), own = text(then({ gap: null, dist: '750', unit: 'm' })), none = text(then({ gap: null }));
assert(measured.n > 40, 'the measured gap: ' + JSON.stringify(measured));
assert(own.n > 40, 'no gap: the second manoeuvre\'s own distance: ' + JSON.stringify(own));
assert.strictEqual(none.n, 0, 'neither: blank');
assert(!then({ gap: null, dist: '750', unit: 'm' }).equals(then({ gap: null, dist: '900', unit: 'm' })), 'its own distance printed');
assert(then({ gap: 140, dist: '750', unit: 'm' }).equals(then({ gap: 900, dist: '750', unit: 'm' })), 'its own distance first');
assert(!then({ dist: '750', unit: 'm', road: 'Side' }).equals(then({ dist: '750', unit: 'm' })), 'and its street');
for (const t of [measured, own]) assert(t.white === 0 && t.dim > t.n / 2, 'secondary text colour: ' + JSON.stringify(t));
console.log('PASS secondary panel whenever two manoeuvres are listed, the G65 panel at 0.75, with its own distance and street, or the measured gap, in its own colour');
