// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D driving scene in the HUD: Drive3D turns 030 samples, guidance
// and the bend warning into scene inputs, builds the scene only while the
// HUD draws and drops all of it otherwise; with the host renderer the
// Projection shows the road as the 3D scene, accepted without a refusal.
const assert = require('assert');
const { Drive3D, roles, guidance } = require('../package/javascript/scene3d/drive');
const preview = require('../tools/preview3d');
const Projection = require('../package/javascript/projection');
const { context, host, until } = require('./fixture');

// Roles: the FOLLOWING car in the ego lane is the ACC main target. The
// road is Traffic030's view as it is (traffic030.js view()).
const road = { width: 3.6, offset: 0.1, sign: 1, sides: [{ id: 8, center: 3.6, width: 3.6 }], acc: true, gap: 2,
    assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
    cars: [{ id: 3, kind: 'large', lane: 7, x: 30, lateral: 0, width: 2.4, following: true, alpha: 1 }] };
const { keepDistance, lateralOf } = require('../package/javascript/scene3d/drive');
assert.strictEqual(keepDistance(road), 'ACTIVE');
assert.strictEqual(keepDistance(Object.assign({}, road, { assist: 'override' })), 'OVERRIDE');
assert.strictEqual(keepDistance(Object.assign({}, road, { assist: null })), 'OFF');
// The car asks the driver to take over: its target is red, as the G65's.
const taken = Object.assign({}, road, { acc: false, assist: 'takeover', left: 4 });
assert.strictEqual(keepDistance(taken), 'TAKE_OVER_REQUEST');
assert.strictEqual(roles(taken)[0].state, 'TAKE_OVER_REQUEST');
assert.strictEqual(lateralOf(taken).left, 'WARNING');
assert.deepStrictEqual(lateralOf(Object.assign({}, road, { change: 1 })),
    { left: 'LANE_CHANGE_ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' });
// A FOLLOWING car in a side lane is not the main target.
assert.deepStrictEqual(roles(Object.assign({}, road, { cars: [Object.assign({}, road.cars[0], { lane: 8 })] })),
    [null, null, null, null]);
assert.deepStrictEqual(roles(road)[0], { x: 30, y: 0, lane: 'EGO', classification: 'TRUCK', state: 'ACTIVE' });
assert.deepStrictEqual(roles(Object.assign({}, road, { cars: [Object.assign({}, road.cars[0], { following: false })] })),
    [null, null, null, null]);
assert.deepStrictEqual(guidance({ uid: 4 }, 180), { mode: 'MANEUVER_CAM', remaining: 180, uid: 4 });
assert.strictEqual(guidance({ uid: 4 }, null), null);

let now = 0;
const c = preview.recorder(() => now);
const notes = [];
const d = new Drive3D(c, { info: (m) => notes.push(m), warn: (m) => notes.push(m) });
d.ready();
const base = { active: true, on: true, road, stamp: 1, turn: null, metres: null, routing: true, projected: false,
    final: null, warning: null };
// Nothing wanted: nothing built.
d.frame(Object.assign({}, base, { on: false, road: null }), now);
assert.strictEqual(c.ops.length, 0);
d.frame(base, now);
// Built and wanted, but shown only once the renderer shows the frame layer.
assert(d.built && d.wanted && !d.shown && d.type === 'DYNAMIC');
c.emit('scene_layer', d.scene.driveLayer, 'waiting', 'target waiting');
assert(!d.shown);
c.emit('scene_layer', d.scene.driveLayer, 'shown', '');
assert(d.shown);
const layers = c.ops.filter((e) => e.o && e.o.op === 'layer').length;
assert(layers > 10, 'scene built: ' + layers + ' layers');
// The same sample again: the scene sends nothing for it.
now += 50;
let before = c.ops.filter((e) => e.o).length;
d.frame(base, now);
const again = c.ops.filter((e) => e.o).slice(before).filter((e) => e.o.op !== 'geometry' && e.o.op !== 'animate');
assert.deepStrictEqual(again.map((e) => e.o.op + ' ' + (e.o.name || '')), [], 'same sample: no scene message');
// Another theme: the road's colours alone, in the next frame.
{
    const themes = require('../package/javascript/tokens030');
    const sent = () => c.ops.slice(before).filter((e) => e.o && e.o.op !== 'geometry' && e.o.op !== 'animate');
    themes.use('sport');
    now += 50;
    before = c.ops.length;
    d.frame(base, now);
    const ops = sent();
    assert(ops.length > 0, 'the theme reaches the road');
    for (const e of ops) assert(e.o.op === 'uniform' && /tarmac|lanemarking|colou?r/i.test(e.o.name), e.o.op + ' ' + e.o.name);
    before = c.ops.length;
    now += 50;
    d.frame(base, now);
    assert.strictEqual(sent().length, 0, 'once');
    themes.use(themes.DEFAULT);
    now += 50;
    d.frame(base, now);
}
// A turn 150 m ahead moves the camera towards MANEUVER.
now += 50;
before = c.ops.length;
d.frame(Object.assign({}, base, { turn: { uid: 9 }, metres: 150, routing: true }), now);
now += 50;
d.frame(Object.assign({}, base, { turn: { uid: 9 }, metres: 120, routing: true }), now);
assert(c.ops.slice(before).some((e) => e.o && e.o.op === 'animate' && e.o.ref === d.scene.camVal.ref), 'camera moves');
assert(c.ops.some((e) => e.o && e.o.name === 'u_Distance' && e.o.ref === d.scene.ribbon.layer.ref), 'route ribbon');
// No route and no road: the G65's EMPTY scene, the ego icon alone, up but
// not a road; the road comes into the same scene and leaves the icon.
{
    let at = 0;
    const rec = preview.recorder(() => at), g = new Drive3D(rec, { info() {}, warn() {} });
    const parked = Object.assign({}, base, { on: false, road: null, stamp: null, icon: true });
    const run = (i, ms) => { for (const to = at + ms; at < to;) { at += 50; g.frame(typeof i === 'function' ? i(at) : i, at); } };
    const lanes = () => g.scene.state.road ? g.scene.state.road.lanes.length : 0;
    g.ready();
    run(parked, 100);
    rec.emit('scene_layer', g.scene.driveLayer, 'shown', '');
    assert(g.built && g.up && !g.shown && g.type === 'EMPTY' && lanes() === 0, 'the icon alone');
    const icon = g.scene.icon, layer = g.scene.driveLayer;
    assert(icon.layer || icon.layers || icon.body, 'with its icon');
    run((t) => Object.assign({}, base, { icon: true, stamp: t }), 2500);
    assert(g.shown && lanes() > 0 && g.scene.driveLayer === layer, 'the road in the same scene');
    run(parked, 2500);
    assert(g.up && !g.shown && lanes() === 0 && g.scene.driveLayer === layer, 'the icon alone again');
    // Neither wanted any more: a road fades first, then the scene goes.
    run((t) => Object.assign({}, base, { icon: true, stamp: t }), 2500);
    const off = Object.assign({}, parked, { icon: false });
    run(off, 100);
    assert(g.built && lanes() > 0, 'fading');
    run(off, 2000);
    assert(!g.built && !g.up, 'gone');
    run(parked, 100);
    assert(g.built);
    run(Object.assign({}, parked, { active: false }), 50);
    assert(!g.built, 'not drawing: nothing of it');
}
// BMW withholds its road on a route: the generic lane, straight, through
// 700 ms of TRANSIENT, with no ribbon and no dashes moving; and back.
{
    let at = 0;
    const g = new Drive3D(preview.recorder(() => at), { info() {}, warn() {} });
    const route = Object.assign({}, base, { turn: { uid: 9 }, metres: 900, routing: true, bendRoad: true,
        geometry: { k: 0.004, c: 0, angle: 0, length: 80, source: 1 } });
    const none = Object.assign({}, route, { road: null, stamp: null, geometry: null, generic: true });
    const run = (i, ms) => { for (const to = at + ms; at < to;) { at += 50; g.frame(typeof i === 'function' ? i(at) : i, at); } };
    const models = [];
    const send = g.scene.road.bind(g.scene);
    g.scene.road = (m) => { models.push([g.type, m.fading]); return send(m); };
    g.ready();
    run((t) => Object.assign({}, route, { stamp: t }), 2000);
    assert.strictEqual(g.type, 'DYNAMIC');
    run(none, 600);
    assert.strictEqual(g.type, 'TRANSIENT');
    run(none, 1000);
    assert.strictEqual(g.type, 'STATIC');
    assert(g.wanted && g.scene.state.bend.every((k) => k === 0), 'shown, and straight whatever the last road did');
    assert.deepStrictEqual(models[models.length - 1], ['STATIC', 'static']);
    const count = models.length;
    run((t) => Object.assign({}, route, { stamp: t }), 600);
    assert.strictEqual(g.type, 'TRANSIENT');
    assert.strictEqual(models.length, count, 'the generic road fades out as itself');
    run((t) => Object.assign({}, route, { stamp: t }), 500);
    assert.strictEqual(g.type, 'DYNAMIC');
    assert.strictEqual(models[models.length - 1][1], 'dynamic');
    // An ordinary withdrawal fades, from the generic lane and from BMW's own road.
    const road3 = () => g.scene.state.road ? g.scene.state.road.lanes.length : 0;
    const gone = Object.assign({}, none, { on: false, generic: false });
    for (const from of [none, (t) => Object.assign({}, route, { stamp: t })]) {
        run(from, 2500);
        assert(road3() > 0 && g.type !== 'EMPTY');
        run(gone, 100);
        assert(g.type === 'EMPTY' && road3() > 0, 'an ordinary withdrawal fades');
    }
    run(none, 2500);
    // Without a route, or without the word for it: empty, as before.
    run(Object.assign({}, none, { generic: false }), 1500);
    assert.strictEqual(g.type, 'EMPTY');
}
// Not drawing (another mode, another app): every object dropped once.
before = c.ops.length;
d.frame(Object.assign({}, base, { active: false }), now);
const drops = c.ops.slice(before).filter((e) => e.o && e.o.op === 'drop').length;
const made = new Set(c.ops.slice(0, before).filter((e) => e.o && ['layer', 'canvas', 'asset', 'value'].includes(e.o.op))
    .map((e) => e.o.ref)).size;
assert.strictEqual(drops, made, 'all ' + made + ' objects dropped');
assert(!d.built && !d.shown);
// Every dropped ref retired from the client's tracked set.
assert.strictEqual(new Set(c.retired).size, made, 'refs retired');

// Lease expiry on the same sample (Traffic030's lane-only hold): the
// cars and the ACC cue go at once, without waiting for a new stamp.
{
    let t = 0;
    const rc = preview.recorder(() => t);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    const seen = [];
    const upd = dd.scene.rabbits.update.bind(dd.scene.rabbits);
    dd.scene.rabbits.update = (r, ty, at) => { seen.push([at, !!r[0]]); return upd(r, ty, at); };
    for (let k = 0; k < 24; ++k) {
        t = k * 100;
        dd.frame(Object.assign({}, base, { stamp: Math.min(t, 1100),
            road: k <= 11 ? road : Object.assign({}, road, { cars: [], acc: false, assist: null }) }), t);
    }
    assert.deepStrictEqual(seen[seen.length - 1], [1200, false], 'withdrawn on the same stamp');
    assert(!dd.scene.rabbits.slots[0].shown, 'no stale rabbit');
    const op = rc.ops.filter((e) => e.o && e.o.name === 'u_GlobalOpacity' &&
        e.o.ref === dd.scene.carpet.layer.ref).pop().o;
    assert.strictEqual(preview.keysOf(op), '0:0', 'the ACC carpet cut at once');
    // A car Traffic030 has faded to nothing is not a rabbit.
    assert.deepStrictEqual(roles(Object.assign({}, road, { cars: [Object.assign({}, road.cars[0], { alpha: 0 })] })),
        [null, null, null, null]);
}
// A red light's stop line comes and goes between two samples of the road:
// the carpet ends at it at once, and at the car ahead again.
{
    let t = 0;
    const dd = new Drive3D(preview.recorder(() => t), { info() {}, warn() {} });
    dd.ready();
    dd.frame(base, t);
    for (const [stamp, stop, end] of [[1, null, 30], [1, 10, 14], [2, 10, 14], [2, null, 30], [3, null, 30]]) {
        dd.frame(Object.assign({}, base, { stamp, stop }), t += 50);
        assert.strictEqual(!!dd.scene.stopLine.at, stop !== null);
        assert.strictEqual(dd.scene.carpet.target.L, end, 'stamp ' + stamp + ' stop ' + stop);
    }
    // The car slows down to stand before it, and BMW withholds its road: the
    // line stays, over the change to the generic road and on it, and back
    // again. Not without a road, and not over a warning.
    const on = Object.assign({}, base, { stop: 2, routing: true }), none = { road: null, stamp: null, on: false };
    const run = (o, ms) => { let blinks = 0; for (const to = t + ms; t < to;) { dd.frame(Object.assign({}, on, o), t += 50); if (!dd.scene.stopLine.at) blinks++; } return [dd.type, blinks]; };
    assert.deepStrictEqual(run({ stamp: 4 }, 200), ['DYNAMIC', 0]);
    assert.deepStrictEqual(run(Object.assign({}, none, { on: true, generic: true }), 300), ['TRANSIENT', 0]);
    assert.deepStrictEqual(run(Object.assign({}, none, { on: true, generic: true }), 40000), ['STATIC', 0]);
    assert.deepStrictEqual(run({ stamp: 5 }, 300), ['TRANSIENT', 0]);
    assert.deepStrictEqual(run({ stamp: 6 }, 2000), ['DYNAMIC', 0]);
    assert.deepStrictEqual(run(Object.assign({ cut: true }, none), 50), ['EMPTY', 1]);
}
// Preflight: a display linking 128 vertex vectors refuses the mask part;
// nothing is made and only the 3D scene stops.
{
    const rc = preview.recorder(() => 0);
    rc.caps = Object.assign({}, rc.caps, { uniform_vectors: 128 });
    const warn = [];
    const dd = new Drive3D(rc, { info() {}, warn: (m) => warn.push(m) });
    dd.ready();
    dd.frame(base, 0);
    assert.strictEqual(rc.ops.length, 0, 'nothing sent: ' + rc.ops.length);
    assert(!dd.built && !dd.shown && /3D scene off: error: part 1 of layer/.test(warn.join('\n')), warn.join('\n'));
    dd.frame(base, 100);
    assert.strictEqual(rc.ops.length, 0, 'stays off until the renderer reconnects');
}
// A refusal drops the scene (refs retired) behind a hidden stand-in layer
// that keeps the HUD hand-off as it was, and keeps it off; the stand-in
// goes when the projection stops.
{
    const rc = preview.recorder(() => 0);
    const warn = [];
    const dd = new Drive3D(rc, { info() {}, warn: (m) => warn.push(m) });
    dd.ready();
    dd.frame(base, 0);
    assert(dd.built);
    rc.emit('scene_refused', 'part', dd.scene.ribbon.layer.ref, 'the part\'s vertex shader\'s uniforms take 300 vectors');
    assert(!dd.built && /3D scene off: the renderer refused part/.test(warn.join('\n')));
    const ops = rc.ops.filter((e) => e.o).map((e) => e.o);
    const anchor = ops.find((o) => o.op === 'layer' && o.visible === 0);
    assert(anchor && anchor.ref === dd.anchor, 'a hidden stand-in');
    const firstDrop = ops.findIndex((o) => o.op === 'drop');
    assert(firstDrop > ops.indexOf(anchor), 'the stand-in before the drops');
    const made = ops.filter((o) => o.op === 'layer' && o !== anchor).map((o) => o.ref);
    assert(made.every((r) => rc.retired.includes(r)) && !rc.retired.includes(anchor.ref), 'scene refs retired');
    const n = rc.ops.length;
    dd.frame(base, 100);
    assert.strictEqual(rc.ops.length, n);
    dd.frame(Object.assign({}, base, { active: false }), 150);
    assert(rc.ops.slice(n).some((e) => e.o && e.o.op === 'drop' && e.o.ref === anchor.ref) && !dd.anchor, 'the stand-in goes when not drawing');
    dd.disconnected();
    dd.ready();
    dd.frame(base, 200);
    assert(dd.built, 'made again on a new connection');
}
// A failure is not the last word: made again 5 s later, then 10 s; the
// third in a row is. A minute on the display starts the count over.
{
    const rc = preview.recorder(() => 0);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    const refuse = () => rc.emit('scene_refused', 'part', dd.scene.ribbon.layer.ref, 'a passing trouble');
    const run = (from, to) => { for (let t = from; t <= to; t += 50) dd.frame(base, t); };
    dd.ready();
    dd.frame(base, 0);
    refuse();
    run(50, 5000);
    assert(!dd.built && dd.state === 'off');
    run(5050, 5100);
    assert(dd.built, 'made again after 5 s');
    refuse();
    run(5150, 15100);
    assert(!dd.built);
    run(15150, 15200);
    assert(dd.built, 'made again after 10 s');
    dd.accepted = true;
    run(15250, 75300);
    assert.strictEqual(dd.fails, 0, 'a minute shown');
    for (const wait of [5000, 10000]) { refuse(); run(100000, 100000 + wait); assert(dd.built, 'after ' + wait); }
    refuse();
    run(200000, 260000);
    assert(!dd.built, 'three in a row: off until the renderer connects again');
}
// A write backlog: the scene is dropped behind its stand-in and made
// again after 5 s; only then does the stand-in go.
{
    const rc = preview.recorder(() => 0);
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    dd.frame(base, 0);
    rc.sock = {};
    rc.send = (o, force) => { if (force) rc.ops.push({ o }); return !!force; };
    dd.frame(Object.assign({}, base, { stamp: 2, warning: 50 }), 100);
    assert(dd.scene.adapter.lost);
    let at = rc.ops.length;
    dd.frame(base, 200);
    assert(!dd.built, 'dropped');
    assert(dd.anchor && rc.ops.slice(at).some((e) => e.o && e.o.op === 'drop'), 'dropped behind a stand-in');
    const anchorRef = dd.anchor;
    rc.send = (o) => { rc.ops.push({ o }); return true; };
    dd.frame(base, 3000);
    assert(!dd.built, 'not before 5 s');
    at = rc.ops.length;
    dd.frame(base, 5300);
    assert(dd.built && !dd.scene.adapter.lost, 'made again');
    const after = rc.ops.slice(at).filter((e) => e.o).map((e) => e.o.op);
    const dropAt = rc.ops.slice(at).filter((e) => e.o).findIndex((e) => e.o.op === 'drop' && e.o.ref === anchorRef);
    assert(after.indexOf('layer') >= 0 && dropAt > after.indexOf('layer') && !dd.anchor, 'the stand-in goes after the new scene is made');
}
// A lapsed lease: the old scene dropped before the answer (discard), and
// made again only from a sample newer than the last one drawn.
{
    const rc = preview.recorder(() => 0);
    const sent = [];
    rc.sceneRefresh = (epoch, discard) => { sent.push({ epoch, discard }); rc.ops.push({ o: { op: 'scene_refresh', epoch, discard } }); return true; };
    const dd = new Drive3D(rc, { info() {}, warn() {} });
    dd.ready();
    dd.frame(base, 0);
    assert(dd.built);
    const old = new Set(dd.scene.adapter.refs.layer);
    let at = rc.ops.length;
    rc.emit('scene_expired', 1);
    assert(!dd.shown);
    dd.frame(base, 100);
    const after = rc.ops.slice(at).filter((e) => e.o).map((e) => e.o);
    const answer = after.findIndex((o) => o.op === 'scene_refresh');
    assert.deepStrictEqual(sent, [{ epoch: 1, discard: true }]);
    assert(after.slice(0, answer).filter((o) => o.op === 'drop' && old.has(o.ref)).length === old.size, 'old layers dropped before the answer');
    assert(!after.slice(answer).some((o) => old.has(o.ref)), 'nothing to the old scene after it');
    assert(!dd.built, 'not made from the sample already drawn');
    dd.frame(Object.assign({}, base, { active: false }), 150);
    dd.frame(base, 200);
    assert(dd.built, 'a projection that stopped and came back: made as usual');
    rc.emit('scene_expired', 2);
    dd.frame(base, 300);
    assert(!dd.built);
    dd.frame(Object.assign({}, base, { stamp: 7 }), 350);
    assert(dd.built && dd.sample === 7, 'made from the new sample');
}
assert(notes.some((n) => /030 gap: rabbits/.test(n)) && notes.some((n) => /030 gap: lsa/.test(n)), 'gaps logged');
assert.strictEqual(notes.filter((n) => /030 gap: lsa: no next/.test(n)).length, 1, 'each gap once');

function scene(ms) {
    return { scene: { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1, lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1, lsaManeuver: 0 } },
        lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'FOLLOWING' }] } };
}
(async () => {
    const ctx = context(), service = await host(ctx, true);
    const h = new Projection(ctx);
    const refused = [];
    h.client.on('scene_refused', (op, ref, reason) => refused.push(op + ' ' + ref + ' ' + reason));
    let feed = null;
    try {
        h.start();
        await until(() => h.client.ready && ctx.handlers.rawPositionData, 'ready');
        ctx.clear();
        ctx.emit('VehicleCondition', { statusConditionVehicle: 10 });
        await until(() => h.programme.state === 'no-marker', 'idle');
        assert(!h.drive3d.built, 'nothing built before a road');
        ctx.settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
        const start = Date.now();
        feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        // Shown means shown: the renderer's own state for both layers on
        // the HUD (the guarded HUD waits its 1500 ms quiet interval first).
        const states = new Map();
        h.client.on('scene_layer', (ref, state) => states.set(ref, state));
        await until(() => h.drive3d.shown && h.drawn(), '3D road shown', 6000);
        assert.strictEqual(states.get(h.drive3d.scene.driveLayer), 'shown');
        assert.strictEqual(states.get(h.drive3d.scene.maskLayer.ref), 'shown');
        assert.strictEqual(h.lastTarget, 'slot.shown');
        assert(!h.pictures.has('context'), 'no 2D road picture');
        // The feed stops: the lease runs out on the last sample and the car
        // goes at once, with motion on and off.
        for (const motion of [false, true]) {
            ctx.settings.set('motion', motion);
            await until(() => h.drive3d.scene.rabbits.slots[0].shown, 'rabbit (motion ' + motion + ')', 3000);
            clearInterval(feed);
            await until(() => !h.drive3d.scene.rabbits.slots[0].shown, 'stale rabbit gone (motion ' + motion + ')', 1000);
            feed = setInterval(() => ctx.emit('cyclicSceneUpdate', scene(Date.now() - start)), 50);
        }
        // The assistance state is subscribed with the scene; a takeover from
        // the lateral assistant takes the ego icon alone (G65 §3.6).
        await until(() => ctx.handlers.displaySteeringWheel && ctx.handlers.lateralFunctionInputAssistedDrivingView,
            'assistance subscriptions');
        const wheel = (counter, color) => ({ counter, eventDataQualifier: 0, displayLateralWarning: 0, steeringWheelDisplay: 1,
            steeringWheelColor: color, steeringWheelAnimation: 0, handsOnSymbol: 1 });
        // The first sample only learns the counter, the second is trusted.
        ctx.emit('displaySteeringWheel', wheel(0, 'DISPLAY_ACTIVE_GUIDING'));
        ctx.emit('displaySteeringWheel', wheel(1, 'DISPLAY_WARNING'));
        await until(() => h.drive3d.scene.icon.state.opacity === 0, 'a takeover hides the icon', 2000);
        assert(h.drive3d.shown && h.programme.road, 'the road stays');
        ctx.emit('displaySteeringWheel', wheel(2, 'DISPLAY_ACTIVE_GUIDING'));
        await until(() => h.drive3d.scene.icon.state.opacity === 1, 'the icon back after the takeover', 6000);
        ctx.settings.set('roadView', false);
        await until(() => ctx.handlers.displaySteeringWheel.every((sub) => sub.closed), 'unsubscribed with the road view');
        ctx.settings.set('roadView', true);
        await until(() => h.drive3d.shown, '3D road again', 6000);
        await new Promise((r) => setTimeout(r, 300));
        assert.deepStrictEqual(refused, [], 'the renderer takes the scene');
        ctx.emit('VehicleCondition', { statusConditionVehicle: 15 });
        assert.strictEqual(h.programme.state, 'vehicle');
        assert(!h.drive3d.built, 'another mode drops the scene');
        console.log('scene3d_drive ok');
    } finally {
        clearInterval(feed);
        h.stop();
        await service.close();
        ctx.cleanup();
    }
})().catch((e) => { console.error(e); process.exit(1); });
