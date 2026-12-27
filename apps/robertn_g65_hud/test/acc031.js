// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 ACC states in the road view: active, standby and override, with
// the selected gap level. Two matching, consistent frames, gone with the
// road on the same tick, switchable, never a takeover request and never
// a drive-off prompt.
const assert = require('assert');
const { scene } = require('./events030');
const { Traffic030, DRY_MS } = require('../package/javascript/traffic030');
const { Art030 } = require('../package/javascript/art030');
const { layout, context } = require('../package/javascript/context030');
const { assist, states } = require('../package/javascript/assistance030');
const { decision } = require('../package/javascript/projection');
const { Sources030 } = require('../package/javascript/sources030');
const fixture = require('./fixture');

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
assert.strictEqual(assist(st('ACTIVE', 'FOLLOWING'), st('ACTIVE', 'FOLLOWING')), 'active');
assert.strictEqual(assist(st('OVERRULED', 'OVERRULED'), st('OVERRULED', 'OVERRULED')), 'override');
// The drive-off request is the car's prompt: nothing can tell it is clear.
assert.strictEqual(assist(st('ACTIVE', 'REQUEST_START_DRIVING'), st('ACTIVE', 'REQUEST_START_DRIVING')), null);
assert.strictEqual(assist(st('OVERRULED', 'REQUEST_START_DRIVING'), st('OVERRULED', 'REQUEST_START_DRIVING')), null);
// Contradictory pairs draw nothing (2da8946 review: OFF with OVERRULED).
for (const [a, f] of [['OFF', 'OVERRULED'], ['OFF', 'FOLLOWING'], ['OFF', 'REQUEST_START_DRIVING'], ['STANDBY', 'FOLLOWING'],
    ['STANDBY', 'OVERRULED'], ['STANDBY', 'REQUEST_START_DRIVING'], [0, 3], [4, 1]])
    assert.strictEqual(assist(st(a, f), st(a, f)), null, a + '/' + f);
assert.strictEqual(assist(st('OFF', 'NOT_FOLLOWING'), st('OFF', 'NOT_FOLLOWING')), null);
assert.strictEqual(assist(st('ACTIVE', 'NOT_FOLLOWING'), st('STANDBY', 'NOT_FOLLOWING')), null, 'one frame is not enough');
assert.strictEqual(assist(st('ACTIVE', 'NOT_FOLLOWING'), null), null);

let now = 0;
const t = new Traffic030(() => now, { playout: 0 });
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
assert.strictEqual(road.go, false, 'the request waits for a second frame');
road = send('ACTIVE', 'REQUEST_START_DRIVING', 'TWO_STEPS');
assert.deepStrictEqual([road.assist, road.assistGap, road.go], [null, 0, true]);
const go = draw(road);
road = send('OFF', 'OVERRULED', 'THREE_STEPS');
road = send('OFF', 'OVERRULED', 'THREE_STEPS');
assert.deepStrictEqual([road.assist, road.assistGap], [null, 0], 'OFF with OVERRULED draws no override bars');
road = send('OFF', 'NOT_FOLLOWING', 'INVALID');
road = send('OFF', 'NOT_FOLLOWING', 'INVALID');
assert.strictEqual(road.assist, null);
const off = draw(road);
const all = [active, standby, override, off];
for (let i = 0; i < all.length; ++i) for (let j = i + 1; j < all.length; ++j) assert(!all[i].equals(all[j]), i + '/' + j);
assert.strictEqual(road.go, false);
assert(go.equals(off), 'the 2D road shows the drive-off request as the plain road; the 3D scene has its waves');
assert(draw(road).equals(off), 'the same plan draws the same pixels');
// A takeover request, named or numeric, in either field: the road stays and
// says so from its first frame, as the G65's scene shows it.
for (const [a, f] of [['TAKE_OVER_REQUEST', 'NOT_FOLLOWING'], ['ACTIVE', 'TAKE_OVER_REQUEST'], [3, 1], [1, 4],
    ['TAKE_OVER_REQUEST', 'FOLLOWING'], [3, 'TAKE_OVER_REQUEST']]) {
    send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS');
    assert(send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS').assist === 'active');
    now += 50; t.push(frame(now, a, f, 'TWO_STEPS'));
    assert(t.view(false), a + '/' + f);
    assert.strictEqual(t.road.assist, 'takeover', a + '/' + f);
    assert.strictEqual(send(a, f, 'TWO_STEPS').assist, 'takeover', a + '/' + f);
    assert.strictEqual(send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS').assist, null, 'taken back: at once');
}
// A source whose clock starts again from below: a run of its frames is
// believed, whatever was before; a queue read at once, or frames that go
// slower or faster than time, are not.
{
    const { ClockRun, RUN, RUN_MS } = require('../package/javascript/clockrun030');
    const make = () => new ClockRun((a, b) => a > b && a - b < 1000, (r, at) => Math.abs((r.last - r.first) - (at - r.from)) <= 500);
    const go = (c, n, step, own, from) => { let r = null, at = 0; for (let i = 0; i < n && !r; ++i) r = c.step((from || 0) + i * own, at = i * step); return r && { r, at }; };
    const run = go(make(), RUN + 5, 50, 50);
    assert(run && run.at >= RUN_MS && run.r.n === RUN && run.r.least === 0);
    assert.strictEqual(go(make(), 300, 0, 50), null, 'read at once');
    assert.strictEqual(go(make(), 300, 50, 2), null, 'hardly moves');
    assert.strictEqual(go(make(), 300, 50, 950), null, 'runs away');
    assert.strictEqual(go(make(), 300, 50, 1050), null, 'leaps');
    const c = make();
    assert.strictEqual(go(c, RUN - 1, 50, 50), null);
    c.clear();
    assert.strictEqual(c.step(RUN * 50, RUN * 50), null, 'interrupted: from the start');
    // The road and what withholds it go by the new clock.
    const x = new Traffic030(() => now), old = now + 100000;
    x.enable(true);
    x.push(frame(old, 4, 0));
    for (let i = 1; i <= RUN + 20; ++i) { now += 50; x.push(frame(i * 50, 4, 0)); }
    assert(x.view(false), 'the road is back');
    x.push(Object.assign(frame((RUN + 21) * 50, 4, 0), { displayState: 2 }));
    assert(x.withholds(), 'a newer word of the new clock');
    x.push(frame(old + 50, 4, 0));
    x.push(frame(old + 100, 3, 0));
    assert.strictEqual(x.view(false), null, 'and none of the one before');
}
// A queue of frames from before, with a takeover that is over: none of it is
// drawn, in none of the views (Codex, review of 25005254).
{
    const x = new Traffic030(() => now), at = now, base = now + 100000;
    x.enable(true);
    for (let i = 0; i < 160; ++i) {
        now += 50;
        x.push(frame(base + i * 50, i < 80 ? 3 : 1, 0));
        const r = x.view(false, true);
        if (i > 1) assert.strictEqual(r.assist === 'takeover', x.road.assist === 'takeover' && i < 90);
    }
    for (let i = 0; i < 60; ++i) {
        now += 50;
        x.push(frame(base + 20 * 50 + i * 50, 3, 0));
        for (const args of [[false], [true], [false, true]]) {
            const r = x.view(args[0], args[1]);
            assert(!r || r.assist !== 'takeover', 'a warning of long ago: ' + i);
        }
    }
    assert(now > at);
}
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
// The ACC cue goes with the vehicles, on the same view() call: drawn
// only while the road's vehicles are visible, gone the moment they are,
// within the playout delay plus DRY_MS of the last frame.
{
    const v = new Traffic030(() => now, { playout: 100 });
    v.enable(true);
    for (let k = 0; k < 8; ++k) { now += 50; v.push(frame(now, 'ACTIVE', 'NOT_FOLLOWING', 'TWO_STEPS')); }
    const step = now;
    let seen = false;
    for (; now < step + 2000; now += 10) {
        const r = v.view(false);
        if (r && r.assist) { assert(v.vis > 0, 'a cue only with visible vehicles'); seen = true; continue; }
        assert(!r || (r.assistGap === 0 && !r.cars.length), 'the cue and the vehicles go together');
        break;
    }
    assert(seen, 'the cue was shown');
    assert(now <= step + 100 + DRY_MS + 10, 'gone within playout + DRY_MS: ' + (now - step));
}
// A withdrawal arriving through the cyclic watch ticks the HUD at once.
(async () => {
    const ctx = fixture.context();
    let ticks = 0;
    const src = new Sources030(ctx, () => { ++ticks; }, () => now);
    src.start();
    src.roadView(true);
    await new Promise((r) => setTimeout(r, 10));
    const push = (a, f) => { now += 50; ctx.emit('cyclicSceneUpdate', frame(now, a, f, 'TWO_STEPS')); };
    push('ACTIVE', 'NOT_FOLLOWING'); push('ACTIVE', 'NOT_FOLLOWING'); push('ACTIVE', 'NOT_FOLLOWING');
    assert.strictEqual(src.traffic.road.assist, 'active');
    const before = ticks;
    push('ACTIVE', 'NOT_FOLLOWING');
    assert.strictEqual(ticks, before, 'an ordinary cyclic frame waits for the regular tick');
    push('STANDBY', 'NOT_FOLLOWING');
    assert.strictEqual(ticks, before + 1, 'an ACC cue that goes ticks at once');
    push('STANDBY', 'NOT_FOLLOWING'); push('STANDBY', 'NOT_FOLLOWING');
    push('TAKE_OVER_REQUEST', 'NOT_FOLLOWING');
    assert.strictEqual(src.traffic.road.assist, 'takeover', 'a takeover request leaves the road');
    src.stop();
    ctx.cleanup();
    console.log('PASS ACC active, standby and override: consistent, confirmed, leased, withdrawn at once and switchable');
})().catch((e) => { console.error(e); process.exit(1); });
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
// The playout delay never replays an ACC cue the car has ended, and a
// short pulse never shows: the delayed sample and the newest confirmed
// state must both allow a cue. Checked on the rendered bytes, default delay.
{
    const render = (v) => context(art, layout(v, null, true));
    const bare = (v) => render(Object.assign({}, v, { assist: null, assistGap: 0, acc: false, gap: 0 }));
    for (const [a, f] of [['OFF', 'NOT_FOLLOWING'], ['ACTIVE', 'REQUEST_START_DRIVING'], ['OFF', 'OVERRULED'],
        ['TAKE_OVER_REQUEST', 'NOT_FOLLOWING']]) {
        let ms = 0;
        const d = new Traffic030(() => ms);
        d.enable(true);
        for (; ms < 1500; ms += 50) d.push(frame(ms, 'ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS'));
        for (; ms <= 1950; ms += 50) {
            d.push(frame(ms, a, f, 'THREE_STEPS'));
            for (const motion of [true, false]) {
                const v = d.view(motion, true);
                assert(!v || v.assist !== 'active', a + '/' + f + ': an ended active cue played out at ' + ms);
                if (v && v.assist !== 'go') assert(render(v).equals(bare(v)), a + '/' + f + ': ACC pixels at ' + ms);
            }
        }
    }
    let ms = 0;
    const d = new Traffic030(() => ms);
    d.enable(true);
    for (; ms <= 2000; ms += 50) {
        d.push(frame(ms, ms === 1000 || ms === 1050 ? 'ACTIVE' : 'OFF', 'NOT_FOLLOWING', 'THREE_STEPS'));
        for (const motion of [true, false]) {
            const v = d.view(motion, true);
            assert(!v || (!v.assist && render(v).equals(bare(v))), 'a 100 ms ACC pulse drew a cue at ' + ms);
        }
    }
}
console.log('PASS ACC cues follow the newest confirmed state through the playout delay');
