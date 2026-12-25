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
// A takeover request, named or numeric, in either field, withdraws the
// whole road view at once: a warning, never drawn here.
for (const [a, f] of [['TAKE_OVER_REQUEST', 'NOT_FOLLOWING'], ['ACTIVE', 'TAKE_OVER_REQUEST'], [3, 1], [1, 4],
    ['TAKE_OVER_REQUEST', 'FOLLOWING'], [3, 'TAKE_OVER_REQUEST']]) {
    send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS');
    assert(send('ACTIVE', 'NOT_FOLLOWING', 'THREE_STEPS').assist === 'active');
    now += 50; t.push(frame(now, a, f, 'TWO_STEPS'));
    assert.strictEqual(t.view(false), null, a + '/' + f);
    assert.strictEqual(t.status, 'warning', a + '/' + f);
}
// It stands until the car takes it back, whatever the frame shows.
{
    const T = require('../package/javascript/takeover030');
    const make = () => { const x = new Traffic030(() => now); x.enable(true); return x; };
    const say = (x, at, a, f, change) => { const o = frame(at, a, f, 'TWO_STEPS'); if (change) change(o); x.push(o); };
    const HIDDEN = (o) => { o.displayState = 'DO_NOT_DISPLAY'; }, REDUCED = (o) => { o.displayState = 2; };
    const SILENT = (o) => { delete o.egoVehicle.accState; }, STUCK = (o) => { o.sourceTimeStamp = null; };
    for (const show of [null, HIDDEN, REDUCED]) for (const [a, f] of [[3, 0], ['ACTIVE', 'TAKE_OVER_REQUEST'], ['TAKE_OVER_REQUEST', 'FOLLOWING'], [1, 4]]) {
        const x = make(), t0 = now;
        say(x, t0, 1, 0); assert.strictEqual(x.takeover(), false);
        say(x, t0 + 50, a, f, show);
        assert.strictEqual(x.takeover(), true, a + '/' + f);
        say(x, t0, 1, 0); say(x, t0 + 50, 1, 0); say(x, t0 + 100, 1, 0, STUCK); say(x, t0 + 150, 9, 0); say(x, t0 + 200, 1, 0, SILENT);
        x.push(null); x.push({ displayState: 2 });
        assert.strictEqual(x.takeover(), true, 'late, repeated, no time, unreadable, silent');
        say(x, t0 + 250, 4, 0, show);
        assert.strictEqual(x.takeover(), false, 'taken back');
    }
    // A clock set back: a long run of plain words ends it.
    for (const [from, change] of [[-60000, null]]) {
        const x = make(), t0 = now + 100000;
        say(x, t0, 3, 0);
        for (let i = 1; i < T.CLEAR_RUN; ++i) { now += 50; say(x, t0 + from + i * 50, 4, 0, change); }
        assert.strictEqual(x.takeover(), true);
        now += 50; say(x, t0 + from, 9, 0);
        for (let i = 1; i < T.CLEAR_RUN; ++i) { now += 50; say(x, t0 + from + 10000 + i * 50, 4, 0, change); }
        assert.strictEqual(x.takeover(), true, 'interrupted: from the start');
        now += 50; say(x, t0 + from + 10000 + T.CLEAR_RUN * 50, 4, 0, change);
        assert.strictEqual(x.takeover(), false);
        say(x, t0 + 20000, 3, 0); x.clear('down');
        assert.strictEqual(x.takeover(), false, 'the source went away');
    }
    // After such a restart the road goes by the new clock as well, and the
    // next request is an ordinary one. A lane warning is not ended by it.
    for (const lane of [false, true]) {
        const x = make(), t0 = now + 100000;
        const LANE = (o) => { o.egoVehicle.lsaState = { laneMarkingDisplayLeft: 4 }; };
        say(x, t0, 3, 0);
        let c = 0;
        const next = (a, change) => { now += 50; c += 50; say(x, c, a, 0, change); };
        for (let i = 0; i < T.CLEAR_RUN; ++i) { assert.strictEqual(x.takeover(), true); next(4, lane ? LANE : null); }
        assert.strictEqual(x.takeover(), false);
        assert.strictEqual(x.view(false), null, 'nothing from before');
        assert.strictEqual(x.status, 'warning');
        if (lane) {
            say(x, c, 4, 0); say(x, c - 50, 4, 0);
            assert.strictEqual(x.status, 'warning', 'the lane warning stands: a repeat or an older frame');
        }
        for (let i = 0; i < 40; ++i) next(4);
        assert(x.view(false), 'the road is back');
        next(3);
        assert.strictEqual(x.takeover(), true);
        assert.strictEqual(x.view(false), null);
        next(4);
        assert.strictEqual(x.takeover(), false, 'one newer word is enough again');
        for (let i = 0; i < 40; ++i) next(4);
        assert(x.view(false));
    }
    // After a restart a frame of the clock before says nothing but a
    // warning: it ends none, draws nothing and is not the newest.
    {
        const x = make(), old = now + 100000;
        say(x, old - 50, 4, 0); say(x, old, 3, 0);
        let c = 0;
        const next = (a) => { now += 50; c += 50; say(x, c, a, 0); };
        for (let i = 0; i < 100; ++i) next(4);
        assert.strictEqual(x.takeover(), false);
        assert(x.view(false));
        say(x, old - 50, 4, 0);
        assert(x.view(false), 'the road stays the new one');
        next(3);
        for (let i = 0; i < 5; ++i) say(x, old - 50 + i * 60, 4, 0);
        assert.strictEqual(x.takeover(), true, 'not ended by the clock before');
        assert.strictEqual(x.status, 'warning');
        next(4);
        assert.strictEqual(x.takeover(), false);
        say(x, old + 400, 3, 0);
        assert.strictEqual(x.takeover(), true, 'a request always counts');
        for (let i = 1; i < T.CLEAR_RUN; ++i) { next(4); assert.strictEqual(x.takeover(), true, 'of when, nobody knows: a run'); }
        next(4);
        assert.strictEqual(x.takeover(), false);
        for (let i = 0; i < 20; ++i) next(4);
        assert(x.view(false), 'and the clock is still the new one');
        say(x, old + 9000, 4, 0, (o) => { o.egoVehicle.lsaState = { laneMarkingDisplayLeft: 4 }; });
        next(4);
        assert.strictEqual(x.status, 'warning', 'a lane warning too');
        for (let i = 0; i < T.CLEAR_RUN + 20; ++i) next(4);
        assert(x.view(false));
        // The clock really went on: a run of it is believed again.
        next(3);
        for (let i = 1; i <= T.CLEAR_RUN; ++i) { assert.strictEqual(x.takeover(), true); now += 50; say(x, old + 5000 + i * 50, 4, 0); }
        assert.strictEqual(x.takeover(), false);
    }
    // A lane warning alone, over a restart: a run without one ends it, and
    // only valid frames that could have shown one count.
    for (const spoil of [null, (o) => { o.egoVehicle.lsaState = { laneMarkingDisplayRight: 4 }; }, HIDDEN, STUCK, (o) => { o.lanes = null; }]) {
        const x = make(), old = now + 100000;
        say(x, old, 4, 0, (o) => { o.egoVehicle.lsaState = { laneMarkingDisplayLeft: 4 }; });
        assert.strictEqual(x.takeover(), false);
        let c = 0;
        const next = (change) => { now += 50; c += 50; say(x, c, 4, 0, change); };
        for (let i = 1; i < T.CLEAR_RUN; ++i) next();
        assert.strictEqual(x.status, 'warning');
        if (spoil) {
            next(spoil);
            for (let i = 1; i < T.CLEAR_RUN; ++i) next();
            assert.strictEqual(x.status, 'warning', 'interrupted: from the start');
        }
        for (let i = 0; i < 20; ++i) next();
        assert(x.view(false), 'the road is back');
    }
    // A hidden frame ends no lane warning, nor one without the car itself;
    // and the clock before is not taken for the new one little by little,
    // nor when it hardly moves.
    {
        const x = make(), old = now + 100000, LANE = (o) => { o.egoVehicle.lsaState = { laneMarkingDisplayLeft: 4 }; };
        say(x, old, 4, 0, LANE);
        say(x, old + 50, 4, 0, HIDDEN);
        x.push({ displayState: 2, sourceTimeStamp: frame(old + 100, 4, 0).sourceTimeStamp, detectedObjects: [] });
        for (let i = 1; i <= 40; ++i) { now += 50; say(x, i * 50, 4, 0); }
        assert.strictEqual(x.status, 'warning');
        assert.strictEqual(x.view(false), null);
        say(x, old + 150, 4, 0);
        assert.notStrictEqual(x.status, 'warning');
    }
    // A reduced frame without objects can still warn.
    for (const objects of [undefined, null, 5]) {
        const x = make();
        say(x, now, 4, 0, (o) => { o.displayState = 2; o.detectedObjects = objects; o.egoVehicle.lsaState = { laneMarkingDisplayLeft: 4 }; });
        assert.strictEqual(x.status, 'warning');
        assert.strictEqual(x.warned.on, true);
        say(x, now + 50, 4, 0);
        assert.strictEqual(x.warned.on, false);
    }
    for (const steps of [[500], [1050], new Array(10).fill(950), new Array(T.CLEAR_RUN * 2).fill(2)]) {
        const x = make(), old = now + 100000;
        say(x, old, 3, 0);
        let c = 0;
        for (let i = 0; i < 100; ++i) { now += 50; c += 50; say(x, c, 4, 0); }
        assert.strictEqual(x.takeover(), false);
        now += 50; c += 50; say(x, c, 3, 0);
        let s = steps.length > 20 ? old : c;
        for (const d of steps) { now += 50; s += d; say(x, s, 4, 0); }
        assert.strictEqual(x.takeover(), true, steps.length + ' steps of ' + steps[0]);
    }
    // The two clocks may drift apart, either way.
    for (const ppm of [-600, 600]) {
        const x = make(), old = now + 10000000, t0 = now;
        say(x, old, 3, 0);
        const next = (a) => { now += 50; say(x, Math.round((now - t0) * (1 + ppm / 1e6)), a, 0); };
        for (let i = 0; i < 40000; ++i) next(4);
        assert(x.view(false));
        next(3); assert.strictEqual(x.takeover(), true);
        next(4); assert.strictEqual(x.takeover(), false, ppm + ' ppm');
    }
    // And with no warning at all: the next one is an ordinary one.
    {
        const x = make(), old = now + 100000;
        say(x, old, 4, 0);
        for (let i = 1; i <= T.CLEAR_RUN; ++i) { now += 50; say(x, i * 50, 4, 0); }
        now += 50; say(x, 3250, 3, 0); say(x, old, 4, 0);
        assert.strictEqual(x.takeover(), true);
        now += 50; say(x, 3300, 4, 0);
        assert.strictEqual(x.takeover(), false);
    }
    // No word of ACC ends nothing, old or new, nor do old ones read at once.
    for (const [from, change, step] of [[50, SILENT, 50], [-60000, SILENT, 50], [-60000, null, 0]]) {
        const x = make(), t0 = now + 100000;
        say(x, t0, 3, 0);
        for (let i = 1; i < 300; ++i) { now += step; say(x, t0 + from + i * 50, 4, 0, change); }
        assert.strictEqual(x.takeover(), true);
        say(x, t0 + 60000, 4, 0);
        assert.strictEqual(x.takeover(), false);
    }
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
    const s2 = ticks;
    push('TAKE_OVER_REQUEST', 'NOT_FOLLOWING');
    assert.strictEqual(src.traffic.road, null);
    assert.strictEqual(ticks, s2 + 1, 'a takeover request withdraws the road at once');
    // With a lane warning up already it still ticks at once.
    push('ACTIVE', 'NOT_FOLLOWING');
    src.view030.warning = () => true;
    const s3 = ticks;
    push('TAKE_OVER_REQUEST', 'NOT_FOLLOWING');
    assert.strictEqual(ticks, s3 + 1, 'the request ticks beside another warning');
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
