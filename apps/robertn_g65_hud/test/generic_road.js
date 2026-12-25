// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// When BMW withholds its road view on a route, the generic lane stands in:
// only then, not over a warning, and without a blink when the road returns.
const assert = require('assert');
const { harness } = require('./harness');
const { hud, nav, clock, ctx, tick } = harness({ roadView: true, bmwCameras: false });
const turn = { kind: 'turn', dir: 'LEFT', dist: '900', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 3 };
const seen = [];
hud.drive3d.frame = (i) => { seen.push([!!i.on, !!i.generic, i.road]); };
const t = hud.sources.traffic;
t.view = () => null;
Object.defineProperty(t, 'active', { value: true, writable: true });
let warned = false;
hud.sources.view030.warning = () => warned;
const now = (status, ms) => { t.status = status; tick(ms); return seen[seen.length - 1][1]; };
assert.strictEqual(now('reduced'), false, 'no route, no road');
nav.show = turn;
assert.strictEqual(now('wait'), false, 'nothing to hold yet');
for (const s of ['reduced', 'geometry']) assert.strictEqual(now(s), true, s);
assert.deepStrictEqual(seen[seen.length - 1], [true, true, null], 'the scene is wanted, with no road');
assert.strictEqual(now('wait'), true, 'held while the road is taken up again');
assert.strictEqual(now('lanes', 1000), true);
assert.strictEqual(now('wait', 2500), false, 'no longer than 3 s');
assert.strictEqual(now('wait'), false);
for (const s of ['warning', 'hidden', 'stale', 'down', 'invalid']) {
    assert.strictEqual(now('reduced'), true);
    assert.strictEqual(now(s), false, s + ' empties the road at once');
    assert.strictEqual(now('wait'), false, 'and nothing brings it back but BMW');
}
now('reduced');
warned = true;
assert.strictEqual(now('reduced'), false, 'the lateral assistant warns');
warned = false;
assert.strictEqual(now('reduced'), true);
ctx.settings.set('roadView', false);
assert.strictEqual(now('reduced'), false, 'Road view off');
assert(clock.now > 0);
console.log('PASS the generic lane stands in only where BMW withholds the road on a route');
