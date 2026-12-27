// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// When BMW withholds its road view on a route, the generic lane stands in:
// only then, only while BMW keeps saying so in new frames, never over a
// warning, and without a blink when the road returns.
const assert = require('assert');
const { harness } = require('./harness');
const { scene } = require('./events030');
const { valid } = require('../package/javascript/hud_log');
const { hud, nav, clock, ctx, tick } = harness({ roadView: true, bmwCameras: false });
const turn = { kind: 'turn', dir: 'LEFT', dist: '900', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 3 };
let input = null, warned = false, source = 1000;
hud.drive3d.frame = (i) => { input = i; };
const t = hud.sources.traffic, now = () => clock.now, events = [];
hud.sources.now = t.now = now;
hud.sources.view030.warning = () => warned;
hud.log.event = (e) => events.push(e);
const time = (ms) => scene(ms).sourceTimeStamp;   // one source clock for all frames
// One frame every 80 ms, as the car sends them, for ms.
const feed = (make, ms) => {
    for (const to = clock.now + ms; clock.now < to;) { t.push(make(source += 80)); tick(80); }
    return input.generic;
};
const reduced = (at) => ({ displayState: 2, sourceTimeStamp: time(at), detectedObjects: [] });
const warning = (at) => Object.assign(reduced(at), { detectedObjects: [{ highlighting: 2 }] });
const quiet = (ms) => { for (const to = clock.now + ms; clock.now < to;) tick(50); return input.generic; };

tick();
t.enable(true);
assert.strictEqual(feed(reduced, 400), false, 'no route, no road');
nav.show = turn;
assert.strictEqual(feed(reduced, 400), true);
assert.deepStrictEqual([input.on, input.road, input.cut], [true, null, false], 'the scene is wanted, with no road');
// The red light the car stands at has its stop line on this road too.
hud.sources.lights.stop = () => 2;
assert.strictEqual(feed(reduced, 80) && input.stop, 2);
nav.show = null; tick();
assert.deepStrictEqual([input.on, input.stop], [false, null], 'no road, no line');
nav.show = turn;
// A long reduced stretch, then the feed stops: a second later it is no word.
assert.strictEqual(feed(reduced, 70000), true);
assert.strictEqual(quiet(800), true);
assert.strictEqual(quiet(400), false, 'one old frame does not hold it');
assert.strictEqual(quiet(60000), false);
// Back in the feed, and through to BMW's own road without a gap.
assert.strictEqual(feed(reduced, 400), true);
let gap = 0;
for (let i = 0; i < 40 && !input.road; ++i) { t.push(scene(source += 80)); tick(80); if (!input.road && !input.generic) gap++; }
assert(input.road && !input.generic && !gap, 'held until the road is there: ' + gap);
// A warning empties the road at once; a frame from before it, or the same
// one again, does not bring it back. A newer one does.
assert.strictEqual(feed(reduced, 400), true);
const old = source;
assert.strictEqual(feed(warning, 80), false);
assert.strictEqual(input.cut, true, 'with no fade');
for (const at of [old, old - 5000, source]) {
    t.push(reduced(at)); tick();
    assert.strictEqual(input.generic, false, 'a replay clears no warning');
}
assert.strictEqual(feed(reduced, 80), true);
// Nothing but a valid frame newer than the warning ends it, whatever comes
// and however fast: late full frames, one batch of them, one with no time.
const warnedAt = source + 80;
feed(warning, 80);
const since = clock.now;
const stands = (why) => { tick(); assert.deepStrictEqual([input.cut, input.on, t.status], [true, false, 'warning'], why); };
for (let i = 0; i < 20; ++i) { t.push(scene(warnedAt - 3000 + 80 * i)); tick(80); stands('late full frames'); }
for (let i = 0; i < 20; ++i) t.push(scene(warnedAt - 1520 + 80 * i));
stands('a batch in one tick, up to the warning itself');
t.push({ displayState: 2 }); stands('no time');
t.push({ displayState: 1, sourceTimeStamp: time(warnedAt + 40) }); stands('newer, not valid');
t.expired(); stands('the renderer dropped the road');
quiet(3000); stands('silence');
source = warnedAt + clock.now - since;   // the source ran on meanwhile
t.push(scene(source += 80)); tick(80);
assert.strictEqual(input.cut, false, 'a newer valid frame');
for (let i = 0; i < 40 && !input.road; ++i) { t.push(scene(source += 80)); tick(80); }
assert(input.road, 'and the road is back');
feed(warning, 80);
t.clear('down');
t.push(reduced(500)); tick();
assert.deepStrictEqual([input.cut, input.generic], [false, true], 'a new provider, a new clock');
t.clear('down');
assert.strictEqual(feed(reduced, 80), true);
// Frames without a time of their own say nothing, and the log says so.
quiet(1200);
t.push({ displayState: 2 }); tick();
assert.strictEqual(input.generic, false);
assert(events.includes('road.unstamped') && valid('road.unstamped'));
// The provider went and came back: its clock may start again.
t.clear('down');
t.push(reduced(500)); tick();
assert.strictEqual(input.generic, true);
source = 1000;
for (const s of ['hidden', 'stale', 'down', 'invalid']) {
    feed(reduced, 160);
    t.clear(s); tick();
    assert.strictEqual(input.generic, false, s + ' empties the road');
    t.status = 'wait'; tick();
    assert.strictEqual(input.generic, false, 'and nothing brings it back but BMW');
}
assert.strictEqual(feed(reduced, 160), true);
warned = true;
assert.strictEqual(feed(reduced, 80), false, 'the lateral assistant warns');
assert.strictEqual(input.cut, true);
warned = false;
assert.strictEqual(feed(reduced, 80), true);
ctx.settings.set('roadView', false);
assert.strictEqual(quiet(100), false, 'Road view off');
console.log('PASS the generic lane stands in only while BMW says it withholds the road on a route');
