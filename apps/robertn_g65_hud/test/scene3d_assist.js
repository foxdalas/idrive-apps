// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 elements the 030 assistance state drives (drivingview030.js
// through Drive3D): the ALC arrow, the emergency-corridor band, the LCW
// bands, the hands-off walls, the lane-guiding and lane change warning
// rabbits, the lane states and the lane layer. Each appears with its
// input and goes with it, and when its data goes stale.
const assert = require('assert');
const { Drive3D, roles: roles3, arrowOf, laneOf, lateralOf, laneChangeOf, ID_RABBITS } = require('../package/javascript/scene3d/drive');
// The ID rabbits are off until a drive verifies the ID spaces; their
// logic is tested with them on.
const roles = (r, v) => roles3(r, v, true);
assert.strictEqual(ID_RABBITS, false);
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
assert.deepStrictEqual(who[3], { x: 45, y: 0, lane: 'LEFT', classification: 'TRUCK', state: 'ACTIVE' });
assert.strictEqual(roles(road, { lcw: { side: 'NONE', ids: [41] } })[3], null);
assert.deepStrictEqual(roles(road, null), roles3(road), 'nothing fresh: as before');
assert.deepStrictEqual(roles3(road, { alg, lcw: { side: 'LEFT', ids: [41] } }), roles3(road), 'off by default');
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
d.idRabbits = true;
d.ready();
const base = { active: true, on: true, road, turn: null, metres: null, routing: false, projected: false, final: null, warning: null };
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
assert(sc().rabbits.slots[2].shown, 'the lane-guiding rabbit');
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
assert(sc().rabbits.slots[3].shown, 'the LCW rabbit');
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

// The lane layer on a motorway, only with lanes beside the ego lane.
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
assert(!d.laneLayer, 'no side lanes: none');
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
    dd.idRabbits = true;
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
// Default: the LCW band shows, its rabbit does not; the matches are logged.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const log = [];
    const dd = new Drive3D(rc, { info: (m) => log.push(m), warn: (m) => log.push(m) });
    dd.ready();
    for (let k = 0; k < 3; ++k) {
        t += 50;
        dd.frame(Object.assign({}, base, { stamp: k + 1, assist: { alg, lcw: { side: 'LEFT', ids: [41, 77], nonAcute: false } } }), t);
    }
    assert(dd.scene.lateral.st.lcw[0].op.to === 1, 'the LCW band');
    assert(!dd.scene.rabbits.slots[2].shown && !dd.scene.rabbits.slots[3].shown, 'no ID rabbits');
    const ids = log.filter((m) => /^3D scene ids: /.test(m));
    assert.deepStrictEqual(ids, ['3D scene ids: alg 41 LEFT: found in LEFT; lcw 41 LEFT: found in LEFT; lcw 77 LEFT: not among 3,41'],
        'logged once on change');
    assert(log.some((m) => /030 gap: rabbits: no lane-guiding or lane change warning rabbit/.test(m)));
}
console.log('scene3d_assist ok');
