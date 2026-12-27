// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 elements the 030 assistance state drives (drivingview030.js
// through Drive3D): the ALC arrow, the emergency-corridor band, the LCW
// bands, the hands-off walls, the lane-guiding and lane change warning
// rabbits, the lane states and the lane layer. Each appears with its
// input and goes with it, and when its data goes stale.
const assert = require('assert');
const { Drive3D, roles: roles3, arrowOf, laneOf, lateralOf, laneChangeOf, IdProof, ID_PROOF } = require('../package/javascript/scene3d/drive');
// The ID rabbits show only for IDs the run has proven; the rest of their
// logic is tested with every match let through.
const roles = (r, v) => roles3(r, v, () => true);
const DV = require('../package/javascript/drivingview030');
const preview = require('../tools/preview3d');

// Traffic030's view: the ego lane, one lane on the left (sign known), the
// followed car and a car in the left lane.
const road = { width: 3.6, offset: 0, sign: 1, sides: [{ id: 8, center: 3.6, width: 3.6 }], acc: true, gap: 2,
    assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
    cars: [{ id: 3, kind: 'car', lane: 7, x: 30, lateral: 0, width: 1.8, following: true, alpha: 1 },
        { id: 41, kind: 'large', lane: 8, x: 45, lateral: 3.6, width: 2.4, following: false, alpha: 1 }] };

// Pure mappings.
assert.strictEqual(laneOf(road, road.cars[1]), 'LEFT');
assert.strictEqual(laneOf(Object.assign({}, road, { sign: -1 }), road.cars[1]), 'RIGHT');
assert.strictEqual(laneOf(road, road.cars[0]), 'EGO');
const alg = { state: 'UPCOMING_LEFT', ahead: 41, behind: null };
let who = roles(road, { alg });
assert.deepStrictEqual(who[2], { x: 45, y: 0, lane: 'LEFT', classification: 'TRUCK', state: 'ACTIVE' });
assert.strictEqual(roles(road, { alg: Object.assign({}, alg, { ahead: 99 }) })[2], null, 'an ID not among the objects: no rabbit');
assert.strictEqual(roles(road, { alg: Object.assign({}, alg, { ahead: 3 }) })[2], null, 'the main target is not the ALG rabbit');
assert.strictEqual(roles(road, { alg: Object.assign({}, alg, { state: 'OFF' }) })[2], null, 'ALG off');
assert.strictEqual(roles(Object.assign({}, road, { assist: null }), { alg })[2], null, 'MarkedState OFF');
assert.strictEqual(roles(Object.assign({}, road, { sign: 0 }), { alg })[2], null, 'outside the lane model');
who = roles(road, { lcw: { side: 'LEFT', ids: [99, 41], nonAcute: false } });
assert.deepStrictEqual(who[3], { x: 45, y: 0, lane: 'LEFT', classification: 'TRUCK', state: 'ACTIVE', secondaryShadow: true });
assert.strictEqual(roles(road, { lcw: { side: 'NONE', ids: [41] } })[3], null);
assert.deepStrictEqual(roles(road, null), roles3(road), 'nothing fresh: as before');
assert.deepStrictEqual(roles3(road, { alg, lcw: { side: 'LEFT', ids: [41] } }), roles3(road), 'not proven: none');
// The side must match (review 1abdcaa: a LEFT alert drew a RIGHT rabbit).
{
    const r = { sign: 1, sides: [{ id: 2, center: -3.5 }], cars: [{ id: 1, lane: 2, x: 23 }] };
    assert.strictEqual(roles(r, { lcw: { side: 'LEFT', ids: [1] } })[3], null, 'LEFT alert, RIGHT object');
    assert.strictEqual(roles(r, { lcw: { side: 'RIGHT', ids: [1] } })[3].lane, 'RIGHT');
    assert.strictEqual(roles(Object.assign({}, r, { sign: 0 }), { lcw: { side: 'RIGHT', ids: [1] } })[3], null, 'unknown side');
    assert.strictEqual(roles(road, { lcw: { side: 'LEFT', ids: [3] } })[3], null, 'never the main target');
    assert.strictEqual(roles(road, { alg: { state: 'UPCOMING_RIGHT', ahead: 41 } })[2], null, 'ALG on the other side');
}
// Lane states: the assistant's when fresh, a lane change on its side.
assert.deepStrictEqual(lateralOf(road, { markings: { left: 'STANDBY', right: 'ACTIVE' } }),
    { left: 'STANDBY', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' });
assert.strictEqual(lateralOf(road, { markings: { left: 'ACTIVE', right: 'ACTIVE' }, laneChange: 'ACTIVE_RIGHT' }).right,
    'LANE_CHANGE_ACTIVE');
assert.strictEqual(laneChangeOf(Object.assign({}, road, { change: 3 }), { laneChange: 'OFF' }), 'SEARCH_LEFT', 'SichtAbsicht unless swa reports one');
assert.strictEqual(laneChangeOf(road, { laneChange: 'BLOCKED_RIGHT' }), 'BLOCKED_RIGHT');
// The arrow: displayArrows' side; the G65 rule's colour and size where it agrees.
assert.strictEqual(arrowOf('ACTIVE_LEFT', 'OFF', null), undefined);
assert.strictEqual(arrowOf('ACTIVE_LEFT', 'OFF', { arrow: { visible: false } }).visible, false);
assert.deepStrictEqual(arrowOf('ACTIVE_LEFT', 'OFF', { arrow: { visible: true, dir: 1, colour: 'GREY', size: 'SMALL' } }),
    { visible: true, colour: 'GREEN', dir: 1, size: 'BIG' });
assert.deepStrictEqual(arrowOf('OFF', 'OFF', { arrow: { visible: true, dir: -1, colour: 'GREY', size: 'SMALL' } }),
    { visible: true, colour: 'GREY', dir: -1, size: 'SMALL' });

let now = 0, stamp = 1;
const c = preview.recorder(() => now);
const notes = [];
const d = new Drive3D(c, { info: (m) => notes.push(m), warn: (m) => notes.push(m) });
d.ready();
const base = { active: true, on: true, road, turn: null, metres: null, routing: true, projected: false, final: null, warning: null };
const frame = (assist) => { now += 50; d.frame(Object.assign({}, base, { stamp: ++stamp, assist }), now); };
const sc = () => d.scene;
const ops = (from) => c.ops.slice(from).filter((e) => e.o).map((e) => e.o);
const last = (from, ref, name, part) => ops(from).filter((o) => o.ref === ref && o.name === name &&
    (part === undefined || o.part === part)).pop();
frame(null);
assert(d.built);
const L = () => sc().lateral;
const alcCount = () => L().alc.parts.get(1).count;
assert.strictEqual(alcCount(), 0, 'no arrow');
assert(!sc().rabbits.slots[2].shown && !sc().rabbits.slots[3].shown);

// ALC arrow from the lane-guiding state, and gone again.
frame({ alg });
assert.strictEqual(alcCount(), 1, 'ALG upcoming: the small grey arrow');
assert(/^GREY1SMALL/.test(L().st.alc.key), L().st.alc.key);
assert(!sc().rabbits.slots[2].shown, 'one sample proves no ID');
for (let k = 1; k < ID_PROOF; ++k) frame({ alg });
assert(sc().rabbits.slots[2].shown, 'the lane-guiding rabbit, once its ID is proven');
frame({ alg: Object.assign({}, alg, { state: 'SELECTED_LEFT' }) });
assert(/^GREY1BIG/.test(L().st.alc.key), 'selected: big');
frame({});
assert.strictEqual(alcCount(), 0, 'unknown: no arrow');
assert(!sc().rabbits.slots[2].shown, 'and no lane-guiding rabbit');
// displayArrows hides an arrow the G65 rule would draw, and draws its own.
frame({ laneChange: 'ACTIVE_LEFT', arrow: { visible: false } });
assert.strictEqual(alcCount(), 0, 'displayArrows: none');
frame({ arrow: { visible: true, dir: -1, colour: 'GREY', size: 'SMALL' } });
assert.strictEqual(alcCount(), 1);
assert(/^GREY-1SMALL/.test(L().st.alc.key));
frame({});
assert.strictEqual(alcCount(), 0);

// RGA band (emergency corridor) on, then off.
let at = c.ops.length;
frame({ emergency: 'LEFT' });
let op = last(at, L().rga.ref, 'u_Opacity', 2);
assert(op && /:0\.5$/.test(op.keys), 'RGA fades in to 0.5: ' + (op && op.keys));
at = c.ops.length;
frame({ emergency: 'NONE' });
// (its own opacity is 0: ending the animations leaves it there)
assert.strictEqual(ops(at).filter((o) => o.ref === L().rga.ref && o.op === 'stop').length, 2, 'RGA gone');

// LCW band on the left with its rabbit; gone with the warning.
at = c.ops.length;
frame({ lcw: { side: 'LEFT', ids: [41], nonAcute: false } });
op = last(at, L().lcw.ref, 'u_Opacity', 1);
assert(op && /200:1$/.test(op.keys), 'left LCW band');
assert(!sc().rabbits.slots[3].shown, 'not proven yet');
for (let k = 1; k < ID_PROOF; ++k) frame({ lcw: { side: 'LEFT', ids: [41], nonAcute: false } });
assert(sc().rabbits.slots[3].shown, 'the LCW rabbit');
assert.strictEqual(sc().rabbits.slots[3].sent['2u_mkGlow'].split(' ')[2], '1.000', 'its bracket has the second shadow');
at = c.ops.length;
frame({ lcw: { side: 'NONE', ids: [], nonAcute: true } });
op = last(at, L().lcw.ref, 'u_Opacity', 1);
assert(op && /:0$/.test(op.keys), 'band fades out');
assert(!sc().rabbits.slots[3].shown);
assert(notes.some((n) => /030 gap: lcw: the non-acute/.test(n)), 'a non-acute warning is a gap');

// Hands-off walls with the HOO style.
at = c.ops.length;
frame({ style: 'HOO' });
op = last(at, L().hoo.ref, 'u_Opacity');
assert(op && /:1$/.test(op.keys), 'HOO walls');
at = c.ops.length;
frame({ style: 'NORMAL' });
op = last(at, L().hoo.ref, 'u_Opacity');
assert(op && /:0$/.test(op.keys), 'walls go');

// The assistant's lane states colour the LSA lines.
frame({ markings: { left: 'STANDBY', right: 'ACTIVE' } });
assert.strictEqual(L().st.side[1].colour, 'ACTIVE');
at = c.ops.length;
frame({ markings: { left: 'INACTIVE', right: 'INACTIVE' } });
assert(/:0$/.test(last(at, L().lsa.ref, 'u_Opacity', 2).keys), 'right line fades out');
frame({});

// The lane layer on a motorway, whatever lanes there are beside the ego lane.
frame({ street: { current: 17, next: null, distance: null } });
assert(d.laneLayer, 'motorway: lane layer');
for (let k = 0; k < 20; ++k) frame({ street: { current: 17, next: null, distance: null } });
assert.deepStrictEqual(d.lastOut.colorize, [0, 0, 1], 'lane layer colours');
assert.strictEqual(d.lastOut.mask, 'COMBINED_MASK');
frame({ street: { current: 10, next: null, distance: null } });
assert(!d.laneLayer, 'rural road: none');
frame({ street: { current: 17, next: null, distance: null } });
now += 50;
d.frame(Object.assign({}, base, { road: Object.assign({}, road, { sign: 0, sides: [] }), stamp: ++stamp,
    assist: { street: { current: 17, next: null, distance: null } } }), now);
assert(d.laneLayer, 'one lane: the layer all the same');
for (let k = 0; k < 20; ++k) frame({});
assert(!d.laneLayer && d.lastOut.colorize[2] === 0, 'unknown street: none');

// End to end: DrivingView030 leases expire, and the elements with them.
{
    let t = 1000;
    const v = new DV.DrivingView030(() => t, null);
    v.enable(true);
    const h = v.handlers();
    const rc = preview.recorder(() => t);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    let s = 1;
    const step = () => { dd.frame(Object.assign({}, base, { stamp: ++s, assist: v.view(t) }), t); t += 50; };
    const lateral = (ms) => ({ stdTimestamp: { seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6, sync_state: 0 },
        lsaFunctionStates: { lsaState: 'RGA_LANEBOUNDARY_RIGHT' }, swaFunctionStates: { swaPhase: 0 },
        algFunctionStates: { algState: 'ALG_STANDBY_LEFT', algObjectIDAhead1: 41 } });
    const hoo = (n) => ({ counter: n, eventDataQualifier: 0, displayHooSymbolPar: 'ACTIVE' });
    step();
    for (let k = 0; k < 10; ++k) { h.lateral(lateral(5000 + 50 * k)); h.hoo(hoo(k)); step(); }
    const lat = dd.scene.lateral;
    assert(dd.scene.rabbits.slots[2].shown && lat.alc.parts.get(1).count === 1 && lat.factor.to === 1, 'shown while fresh');
    assert.strictEqual(lat.st.side[0].hooFade.op.to, 1, 'HOO walls while fresh');
    // The source stops. Within the cutoff all stays; past it all goes.
    const stop = t;
    while (t - stop < DV.TIMED_MS - 100) step();
    assert(dd.scene.rabbits.slots[2].shown && lat.factor.to === 1, 'within the cutoff');
    while (t - stop < DV.TIMED_MS + 100) step();
    assert(!dd.scene.rabbits.slots[2].shown, 'stale: no lane-guiding rabbit');
    assert.strictEqual(lat.alc.parts.get(1).count, 0, 'stale: no arrow');
    assert.strictEqual(lat.factor.to, 0, 'stale: no corridor');
    while (t - stop < DV.FIELD_MS + 100) step();
    assert.strictEqual(lat.st.side[0].hooFade.op.to, 0, 'stale: no HOO walls');
}
// The matches are logged on change, and what the run proves with them.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const log = [], events = [];
    const dd = new Drive3D(rc, { info: (m) => log.push(m), warn: (m) => log.push(m), event: (e) => events.push(e) });
    dd.ready();
    let st = 0;
    const step = (assist, r) => {
        t += 50;
        dd.frame(Object.assign({}, base, { road: r || road, stamp: ++st, assist }), t);
    };
    const both = { alg, lcw: { side: 'LEFT', ids: [41, 77], nonAcute: false } };
    const slots = () => [2, 3].map((k) => dd.scene.rabbits.slots[k].shown);
    for (let k = 0; k < 3; ++k) step(both);
    assert(dd.scene.lateral.st.lcw[0].op.to === 1, 'the LCW band needs no ID');
    assert.deepStrictEqual(slots(), [false, false]);
    const ids = () => log.filter((m) => /^3D scene ids: /.test(m));
    assert.deepStrictEqual(ids(), ['3D scene ids: alg 41 LEFT: found in LEFT; lcw 41 LEFT: found in LEFT; lcw 77 LEFT: not among 3,41'],
        'logged once on change');
    assert(log.some((m) => /030 gap: rabbits: 030 does not say/.test(m)));
    // The same sample again proves nothing.
    for (let k = 0; k < 10; ++k) { t += 50; dd.frame(Object.assign({}, base, { stamp: st, assist: both }), t); }
    assert.deepStrictEqual(slots(), [false, false], 'not a fresh sample');
    step(both); step(both);
    assert.deepStrictEqual(slots(), [true, true], 'proven');
    assert.deepStrictEqual(events.filter((e) => /proven|off/.test(e)), ['scene.alg-proven', 'scene.lcw-proven']);
    // One sample without the car: gone, and to be proven again.
    step(both, Object.assign({}, road, { cars: road.cars.slice(0, 1) }));
    assert.deepStrictEqual(slots(), [false, false]);
    step(both);
    assert.deepStrictEqual(slots(), [false, false], 'from the start again');
    for (let k = 1; k < ID_PROOF; ++k) step(both);
    assert.deepStrictEqual(slots(), [true, true]);
    // The car passes into the ego lane: no rabbit, no contradiction.
    step(both, Object.assign({}, road, { cars: [road.cars[0], Object.assign({}, road.cars[1], { lane: 7, lateral: 0 })] }));
    assert.deepStrictEqual(slots(), [false, false]);
    assert(!events.some((e) => /off/.test(e)));
    // Found on the other side: that role is over for the run, the other not.
    step({ alg: both.alg, lcw: { side: 'RIGHT', ids: [41], nonAcute: false } });
    assert(events.indexOf('scene.lcw-off') >= 0 && events.indexOf('scene.alg-off') < 0);
    for (let k = 0; k < 2 * ID_PROOF; ++k) step(both);
    assert.deepStrictEqual(slots(), [true, false]);
    dd.disconnected();
    dd.ready();
    for (let k = 0; k < 2 * ID_PROOF; ++k) step(both);
    assert.deepStrictEqual(slots(), [true, false], 'a reconnect is the same run');
}
// After a gap nothing is proven any more; a source that was wrong stays off.
{
    const p = new IdProof(), row = (o) => Object.assign({ role: 'lcw', id: 5, side: 'LEFT', lane: 'LEFT', ok: true, car: {} }, o);
    const prove = (from) => { for (let k = 0; k < ID_PROOF; ++k) p.update([row()], from + k * 40); };
    prove(1000);
    assert(p.holds(row()));
    p.update([row()], 1000 + ID_PROOF * 40 + 60000);
    assert(!p.holds(row()), 'a minute later');
    prove(100000);
    assert(p.holds(row()));
    p.update([row({ role: 'alg', lane: 'RIGHT' })], 100500);
    p.reset();
    assert(!p.holds(row()) && p.off.alg === 5);
}
// IdProof by itself: per ID, on its side only.
{
    const p = new IdProof(), car = {};
    const m = (id, ok) => ({ role: 'lcw', id, car: ok ? car : null, lane: ok ? 'LEFT' : null, side: 'LEFT', ok });
    for (let k = 1; k <= ID_PROOF; ++k) p.update([m(1, true), m(2, k > 1)], k);
    assert(p.holds(m(1, true)) && !p.holds(m(2, true)) && !p.holds(m(1, false)));
}
// The emergency corridor moves the road 0.25 m out of it over 500 ms,
// with what lies on it, and the band stays where it is.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    let st = 0;
    const step = (assist, ms) => {
        t += ms || 50;
        const from = rc.ops.length;
        dd.frame(Object.assign({}, base, { stamp: ++st, assist }), t);
        return rc.ops.slice(from).filter((e) => e.o).map((e) => e.o);
    };
    const poses = (out) => out.filter((o) => o.ref === dd.scene.poseVal.ref);
    const end = (o) => preview.keysOf(o).split(' ').pop().split(/[:,]/).map(Number);
    const at = (o, ms) => preview.keysOf(o).split(' ').map((k) => k.split(/[:,]/).map(Number)).find((k) => k[0] >= ms);
    step({});
    for (let k = 0; k < 40; ++k) step({});
    let out = step({ emergency: 'LEFT' });
    let p = poses(out).pop();
    assert.deepStrictEqual(end(p).slice(0, 4), [500, 0, 0.25, 0], 'to the right end over 500 ms: ' + preview.keysOf(p));
    assert(Math.abs(at(p, 250)[2] - 0.125) < 0.02, 'eased');
    const back = out.filter((o) => o.ref === dd.scene.lateral.rga.ref && o.name === 'u_OffsetZ').pop();
    assert(/500:-0\.25$/.test(back.keys), 'the band takes it back');
    // Half way, the corridor ends: from where it is.
    out = step({}, 250);
    p = poses(out).pop();
    const first = preview.keysOf(p).split(' ')[0].split(/[:,]/).map(Number);
    assert(first[2] > 0.1 && first[2] < 0.15 && Math.abs(end(p)[2]) < 1e-6, preview.keysOf(p));
    // A warning over the band and gone again: it is there at once.
    step({ emergency: 'LEFT' });
    for (let k = 0; k < 20; ++k) step({ emergency: 'LEFT' });
    step({ emergency: 'LEFT', lcw: { side: 'LEFT', ids: [], nonAcute: false } });
    out = step({ emergency: 'LEFT' });
    const rga = out.filter((o) => o.ref === dd.scene.lateral.rga.ref && o.name === 'u_Opacity').pop();
    assert(/^0:0\.5$/.test(preview.keysOf(rga)), preview.keysOf(rga));
}
// The big lane change arrow: the road under it at half brightness in
// 500 ms, and back; the light runs along the ribbon meanwhile.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    let st = 0;
    const step = (assist) => {
        t += 50;
        const from = rc.ops.length;
        dd.frame(Object.assign({}, base, { routing: true, stamp: ++st, assist }), t);
        return rc.ops.slice(from).filter((e) => e.o).map((e) => e.o);
    };
    for (let k = 0; k < 40; ++k) step({});
    const bright = (out) => out.filter((o) => o.ref === dd.scene.brightVal.ref).pop();
    let out = step({ laneChange: 'ACTIVE_LEFT' });
    assert(/^0:1 .* 500:0\.5$/.test(bright(out).keys), 'half');
    const light = out.filter((o) => o.name === 'u_HighlightAnimation');
    assert(light.length && light.every((o) => /^0:0 .* 2500:/.test(o.keys) && o.loop), 'the light runs');
    assert.strictEqual(bright(step({ laneChange: 'ACTIVE_LEFT' })), undefined, 'once');
    for (let k = 0; k < 20; ++k) step({ laneChange: 'ACTIVE_LEFT' });
    out = step({ laneChange: 'SEARCH_LEFT' });
    assert(/:1$/.test(bright(out).keys), 'the small arrow leaves the road as it is');
}
// The car asks to drive off: the waves of the G65 go request.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    let st = 0;
    const step = (r) => {
        t += 50;
        const from = rc.ops.length;
        dd.frame(Object.assign({}, base, { road: Object.assign({}, road, r), stamp: ++st, assist: null }), t);
        return rc.ops.slice(from).filter((e) => e.o).map((e) => e.o);
    };
    const go = () => dd.scene.carpet.goLayer, wave = (out) => out.filter((o) => o.ref === go().ref && o.name === 'u_Progress').pop();
    for (let k = 0; k < 40; ++k) step({});
    assert.strictEqual(go().parts.get(1).count, 0);
    let out = step({ go: true, acc: false, assist: null });
    assert(/^0:0 .* 1500:1$/.test(wave(out).keys) && wave(out).loop, 'waves of 1500 ms');
    assert.strictEqual(go().parts.get(1).count, 13);
    assert.strictEqual(dd.scene.carpet.opacity.to, 0.5, 'on the green carpet');
    out = step({ go: true, acc: false, assist: null });
    assert.strictEqual(wave(out), undefined, 'running on');
    out = step({});
    assert.strictEqual(go().parts.get(1).count, 0, 'gone at once');
}
console.log('scene3d_assist ok');
