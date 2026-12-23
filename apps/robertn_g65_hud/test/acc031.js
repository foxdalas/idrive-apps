// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 ACC states in the road view: active, standby, override and the
// resume prompt, with the selected gap level. Two matching frames, gone
// with the road, switchable, and never a takeover request.
const assert = require('assert');
const { scene } = require('./events030');
const { Traffic030 } = require('../package/javascript/traffic030');
const { Art030 } = require('../package/javascript/art030');
const { layout, context } = require('../package/javascript/context030');
const { assist, states } = require('../package/javascript/assistance030');
const { decision } = require('../package/javascript/projection');

const art = new Art030();
// No target vehicle: the gap level is the only cue.
function frame(ms, acc, follow, gap) {
    const s = scene(ms);
    s.detectedObjects = [];
    s.egoVehicle.accState = { accState: acc, followingState: follow, desiredDistanceSteps: gap };
    return s;
}
const st = (acc, follow) => states({ accState: { accState: acc, followingState: follow } });
assert.strictEqual(assist(st('ACTIVE', 'NOT_FOLLOWING'), st('ACTIVE', 'NOT_FOLLOWING')), 'active');
assert.strictEqual(assist(st('STANDBY', 'NOT_FOLLOWING'), st('STANDBY', 'NOT_FOLLOWING')), 'standby');
assert.strictEqual(assist(st('OVERRULED', 'NOT_FOLLOWING'), st('OVERRULED', 'NOT_FOLLOWING')), 'override');
assert.strictEqual(assist(st('ACTIVE', 'OVERRULED'), st('ACTIVE', 'OVERRULED')), 'override');
assert.strictEqual(assist(st('ACTIVE', 'REQUEST_START_DRIVING'), st('ACTIVE', 'REQUEST_START_DRIVING')), 'go');
assert.strictEqual(assist(st('OFF', 'NOT_FOLLOWING'), st('OFF', 'NOT_FOLLOWING')), null);
assert.strictEqual(assist(st('ACTIVE', 'NOT_FOLLOWING'), st('STANDBY', 'NOT_FOLLOWING')), null, 'one frame is not enough');
assert.strictEqual(assist(st('ACTIVE', 'NOT_FOLLOWING'), null), null);

let now = 0;
const t = new Traffic030(() => now, { playout: 100 });
t.enable(true);
const send = (acc, follow, gap) => { now += 50; t.push(frame(now, acc, follow, gap)); return t.view(false); };
const draw = (road) => context(art, layout(road, null, true));
send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS');
let road = send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS');
assert.deepStrictEqual([road.assist, road.assistGap], ['active', 3]);
const active = draw(road);
road = send('STANDBY', 'NOT_FOLLOWING', 'THREE_STEPS');
assert.strictEqual(road.assist, null, 'a change waits for a second frame');
road = send('STANDBY', 'NOT_FOLLOWING', 'THREE_STEPS');
assert.strictEqual(road.assist, 'standby');
const standby = draw(road);
road = send('OVERRULED', 'NOT_FOLLOWING', 'TWO_STEPS');
road = send('OVERRULED', 'NOT_FOLLOWING', 'TWO_STEPS');
assert.deepStrictEqual([road.assist, road.assistGap], ['override', 2]);
const override = draw(road);
road = send('ACTIVE', 'REQUEST_START_DRIVING', 'TWO_STEPS');
road = send('ACTIVE', 'REQUEST_START_DRIVING', 'TWO_STEPS');
assert.deepStrictEqual([road.assist, road.assistGap], ['go', 0]);
const go = draw(road);
road = send('OFF', 'NOT_FOLLOWING', 'INVALID');
road = send('OFF', 'NOT_FOLLOWING', 'INVALID');
assert.strictEqual(road.assist, null);
const off = draw(road);
const all = [active, standby, override, go, off];
for (let i = 0; i < all.length; ++i) for (let j = i + 1; j < all.length; ++j) assert(!all[i].equals(all[j]), i + '/' + j);
assert(draw(road).equals(off), 'the same plan draws the same pixels');
// A takeover request withdraws the whole road view: never drawn here.
now += 50; t.push(frame(now, 'TAKE_OVER_REQUEST', 'NOT_FOLLOWING', 'TWO_STEPS'));
assert.strictEqual(t.view(false), null);
assert.strictEqual(t.status, 'warning');
// A late frame (lease expired) keeps no ACC state.
const u = new Traffic030(() => now, { playout: 100 });
u.enable(true);
for (let k = 0; k < 4; ++k) { now += 50; u.push(frame(now, 'ACTIVE', 'NOT_FOLLOWING', 'ONE_STEP')); }
assert.strictEqual(u.view(false).assist, 'active');
Traffic030.SHOW_HELD = true;
now += 400;
const held = u.view(false);
assert(!held || (held.assist === null && held.assistGap === 0));
Traffic030.SHOW_HELD = false;
// The setting removes every ACC cue, the existing target brackets included.
{
    const lane = { width: 3.5, cars: [], left: 1, right: 1, sides: [], assist: 'active', assistGap: 3, acc: true, gap: 2 };
    const hud = (on) => ({ setting: (k) => k === 'navDirections' ? 'off' : k === 'accStatus' ? on : k !== 'positionMarker',
        client: { ready: true, g65: true }, claimBy: null,
        sources: { block: () => null, traffic: { view: () => lane } },
        directions: { routing: () => false, camera: () => null, curve: () => null, view: () => ({ show: null }) } });
    assert.strictEqual(decision(hud(true)).road, lane);
    const stripped = decision(hud(false)).road;
    assert.deepStrictEqual([stripped.assist, stripped.assistGap, stripped.acc, stripped.gap], [null, 0, false, 0]);
}
console.log('PASS ACC active, standby, override and resume prompt: confirmed, leased and switchable');
