// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D scene made a step a turn of the event loop, so that the app's
// heartbeat and lease timers run in between: the same scene as made at
// once, checked and warmed ahead, and whatever may happen part way.
const assert = require('assert');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const preview = require('../tools/preview3d');

const road = { width: 3.6, offset: 0.1, sign: 1, sides: [{ id: 8, center: 3.6, width: 3.6 }], acc: true, gap: 2,
    assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
    cars: [{ id: 3, kind: 'large', lane: 7, x: 30, lateral: 0, width: 2.4, following: true, alpha: 1 }] };
const base = { active: true, on: true, road, stamp: 1, assist: null, turn: null, metres: null, routing: true, final: null,
    projected: false, warning: null, speed: 47, geometry: null, bendRoad: false };
const off = Object.assign({}, base, { active: false, on: false, road: null, stamp: null });
function rig(steps) {
    const c = preview.recorder(() => 0), queue = [], warn = [], events = [];
    c.sceneRefresh = (epoch, discard) => { c.ops.push({ o: { op: 'scene_refresh', epoch, discard } }); return true; };
    const d = new Drive3D(c, { info() {}, warn: (m) => warn.push(m), event: (e) => events.push(e) },
        steps === false ? undefined : (f) => queue.push(f));
    d.ready();
    const r = { c, d, queue, warn, events,
        turn() { const f = queue.shift(); if (f) f(); return !!f; },
        all() { let n = 0; while (r.turn()) assert(++n < 200, 'the steps end'); return n; },
        // Up to the scene's first objects on the renderer.
        partWay() { while (!d.scene.partial) assert(r.turn(), 'the scene is begun'); r.turn(); r.turn();
            assert(d.scene.partial && c.ops.length && !d.built); },
        // Refs made on the renderer and not dropped.
        left(upTo) {
            const live = new Set();
            for (const e of c.ops.slice(0, upTo)) {
                if (!e.o || e.o.ref === undefined) continue;
                if (['layer', 'canvas', 'asset', 'value'].includes(e.o.op)) live.add(e.o.ref);
                if (e.o.op === 'drop') live.delete(e.o.ref);
            }
            return live;
        } };
    return r;
}
// What was sent, but for the write times.
const sent = (c) => c.ops.map((e) => JSON.stringify([e.o, e.bin, e.b]));

// In steps: nothing but the scene waits for it, and it is the same scene.
{
    const a = rig(false), b = rig();
    a.d.frame(base, 0);
    assert(a.d.built, 'at once without a later');
    b.d.frame(base, 0);
    assert(!b.d.built && b.queue.length === 1, 'one step a turn');
    b.d.frame(base, 50);
    assert.strictEqual(b.queue.length, 1, 'a frame part way starts nothing');
    const turns = b.all();
    assert(turns >= 12, 'steps: ' + turns);
    assert(!b.d.built && !b.events.length, 'the next frame takes it');
    b.d.frame(base, 0);
    assert(b.d.built && b.events[0] === 'scene.built' && b.events.slice(1).every((e) => /^scene\.road-/.test(e)));
    assert.deepStrictEqual(sent(b.c), sent(a.c), 'the same scene');
}
// Made again with a road it holds: that road is in it.
{
    const r = rig();
    r.d.frame(base, 0);
    r.all();
    r.d.frame(base, 50);
    const roads = Array.from(r.d.scene.roadLayers.keys());
    assert(roads.length, 'a road');
    r.d.scene.teardown();
    for (const s = r.d.scene.making(); !s.next().done;);
    assert.deepStrictEqual(Array.from(r.d.scene.roadLayers.keys()), roads);
}
// Warmed: checked and the models baked with nothing sent; then the scene
// takes fewer steps, and is checked again only for other limits.
{
    const r = rig();
    r.d.warm();
    r.d.warm();
    assert.strictEqual(r.queue.length, 1, 'warmed once');
    r.d.frame(off, 0);
    r.all();
    assert.strictEqual(r.c.ops.length, 0, 'nothing sent: ' + r.c.ops.length);
    assert.deepStrictEqual(Array.from(r.d.scene.rabbits.models.keys()).sort(), [1, 2, 3, 4]);
    r.d.warm();
    assert.strictEqual(r.queue.length, 0, 'nothing left to warm');
    let checks = 0;
    const checking = r.d.scene._make;
    r.d.scene._make = function () { if (this.adapter.dry) checks++; return checking.call(this); };
    const make = () => { r.d.frame(base, 0); r.all(); r.d.frame(base, 0); assert(r.d.built); };
    make();
    assert.strictEqual(checks, 0, 'not checked again');
    r.d.disconnected();
    r.d.ready();
    make();
    assert.strictEqual(checks, 0, 'nor on a new connection with the same limits');
    r.d.disconnected();
    r.c.caps = Object.assign({}, r.c.caps, { uniform_vectors: 512 });
    r.d.ready();
    make();
    assert.strictEqual(checks, 1, 'checked for other limits');
}
// Wanted while being checked: made once that is done. Wanted while the
// models are baked: that waits, and goes on after the scene.
{
    const r = rig();
    r.d.warm();
    r.turn();
    assert(r.d.scene.adapter.dry);
    r.d.frame(base, 0);
    assert.strictEqual(r.c.ops.length, 0);
    while (!r.d.spare) assert(r.turn());
    assert(!r.d.warmed);
    r.d.frame(base, 50);
    r.all();
    r.d.frame(base, 100);
    assert(r.d.built);
    r.d.warm();
    r.all();
    assert(r.d.warmed && r.d.scene.rabbits.models.size >= 4 && r.d.built);
}
// Shown before the last step: known once it is built.
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    r.c.emit('scene_layer', r.d.scene.driveLayer, 'shown');
    assert(!r.d.shown);
    r.all();
    r.d.frame(base, 50);
    assert(r.d.shown);
}
// Part way, the projection stops, the renderer goes, refuses a part or
// takes no more writes: no step follows and nothing is left behind.
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    r.d.frame(off, 50);
    assert.strictEqual(r.left().size, 0, 'dropped');
    const n = r.c.ops.length;
    r.all();
    assert.strictEqual(r.c.ops.length, n, 'no step follows');
    r.d.frame(base, 100);
    r.all();
    r.d.frame(base, 150);
    assert(r.d.built, 'made when wanted again');
}
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    r.d.disconnected();
    const n = r.c.ops.length;
    r.all();
    assert.strictEqual(r.c.ops.length, n);
    r.d.ready();
    r.d.frame(base, 100);
    r.all();
    r.d.frame(base, 150);
    assert(r.d.built);
}
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    r.c.emit('scene_refused', 'part', r.d.scene.driveLayer, 'too large');
    r.all();
    assert(r.d.off && !r.d._made());
    assert.deepStrictEqual(Array.from(r.left()), [r.d.anchor], 'only the stand-in left');
}
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    const send = r.c.send;
    r.c.sock = {};
    r.c.send = (o, force) => (force ? send(o) : false);
    r.turn();
    assert(r.d.scene.adapter.lost);
    r.d.frame(base, 50);
    r.all();
    assert(!r.d._made() && r.events.includes('scene.dropped'));
    r.c.send = send;
    r.d.frame(base, 1000);
    assert(!r.queue.length, 'not before 5 s');
    r.d.frame(base, 5100);
    r.all();
    r.d.frame(base, 5150);
    assert(r.d.built && !r.d.anchor);
}
// The lease lapses part way: not one step more, what was made dropped
// before the answer, and the scene made anew.
{
    const r = rig();
    r.d.frame(base, 0);
    r.partWay();
    const n = r.c.ops.length;
    r.c.emit('scene_expired', 4);
    r.all();
    assert.strictEqual(r.c.ops.length, n, 'nothing sent while lapsed');
    r.d.frame(base, 50);
    const after = r.c.ops.slice(n).map((e) => e.o).filter(Boolean);
    const answer = after.findIndex((o) => o.op === 'scene_refresh');
    assert(answer > 0 && after.slice(0, answer).every((o) => o.op === 'drop'));
    assert.strictEqual(r.left(n + answer).size, 0);
    r.all();
    r.d.frame(base, 100);
    assert(r.d.built);
}
// Stopped while only checked yet, not warmed before: nothing is made. A
// lapse then: answered, and the scene made from the start.
{
    const r = rig();
    r.d.frame(base, 0);
    r.turn();
    assert(r.d.scene.adapter.dry && r.d.making);
    r.d.frame(off, 50);
    r.all();
    assert(!r.c.ops.length && !r.d._made() && !r.d.scene.adapter.dry, 'nothing sent');
    r.d.frame(base, 100);
    r.turn();
    r.c.emit('scene_expired', 5);
    r.all();
    assert.strictEqual(r.c.ops.length, 0, 'nothing sent while lapsed');
    r.d.frame(base, 150);
    r.all();
    assert.strictEqual(r.c.ops[0].o.op, 'scene_refresh', 'answered first');
    r.d.frame(base, 200);
    assert(r.d.built);
}
// The app stops (its client closes without a word), at any point: no step
// follows, and the scene is made on a new connection.
{
    const Projection = require('../package/javascript/projection'), stop = () => {};
    for (const stage of ['checked ahead', 'checked', 'part way', 'built']) {
        const r = rig(), send = r.c.send, bin = r.c.sendBinary;
        if (stage === 'checked ahead') { r.d.warm(); r.turn(); } else r.d.frame(base, 0);
        if (stage === 'checked') r.turn();
        if (stage === 'part way') r.partWay();
        if (stage === 'built') { r.all(); r.d.frame(base, 0); assert(r.d.built); }
        const n = r.c.ops.length;
        Projection.prototype.stop.call({ drive3d: r.d, dockRow: { disconnected: stop }, roadIcons: { stop }, sources: { stop }, calls: { stop }, adas: { stop }, pictures: new Map(),
            client: { close() { r.c.sock = null; r.c.send = r.c.sendBinary = () => false; } }, ctx: { spec: { id: 'probe' } } });
        r.all();
        assert.strictEqual(r.c.ops.length, n, stage);
        assert(!r.d.connected && !r.d._made() && !r.d.job && !r.d.scene.adapter.dry, stage);
        r.d.warm();
        assert(!r.queue.length, stage + ': not warmed while stopped');
        Object.assign(r.c, { send, sendBinary: bin });
        r.d.ready();
        r.d.frame(base, 100);
        r.all();
        r.d.frame(base, 150);
        assert(r.d.built && !r.d.off, stage + ': made again');
    }
}
// An error in a step stops the 3D scene only.
{
    const r = rig();
    r.d.scene.icon.build = () => { throw new Error('no icon'); };
    r.d.frame(base, 0);
    r.all();
    assert(/3D scene off: error: no icon/.test(r.warn.join('\n')) && r.c.ops.length === 0);
    r.d.frame(base, 50);
    r.d.warm();
    assert.strictEqual(r.queue.length, 0, 'stays off');
}
// The lighter drawing under test switched on and off: the scene is made
// again with it, nothing of the old one left, once a switch.
{
    const canvases = (r, from) => r.c.ops.slice(from).filter((e) => e.o && e.o.op === 'canvas').map((e) => [e.o.resolve, e.o.rest_ms, e.o.light]);
    for (const caps of [1, undefined]) {
        const r = rig();
        r.c.caps = Object.assign({}, r.c.caps, { canvas_light: caps });
        r.d.frame(base, 0); r.all(); r.d.frame(base, 50);
        assert.deepStrictEqual(canvases(r, 0), [[undefined, undefined, undefined], [undefined, undefined, undefined]], 'as before');
        const before = r.left(), at = r.c.ops.length, light = Object.assign({}, base, { light: true });
        r.d.frame(light, 100); r.all(); r.d.frame(light, 150); r.d.frame(light, 200);
        assert(r.d.built && !r.d.off);
        const on = caps ? ['filter', 1000, undefined] : [undefined, undefined, undefined];
        assert.deepStrictEqual(canvases(r, at), [on, on]);
        assert.strictEqual(r.warn.filter((w) => /canvas_light/.test(w)).length, caps ? 0 : 1);
        for (const ref of r.left()) assert(!before.has(ref), 'of the old scene: ' + ref);
        const back = r.c.ops.length;
        r.d.frame(base, 250);
        r.turn(); r.d.frame(light, 300);   // switched again part way
        r.all(); r.d.frame(light, 350);
        assert.deepStrictEqual(canvases(r, back).slice(-2), [on, on]);
        assert.strictEqual(r.left().size, before.size, 'one scene');
        assert.deepStrictEqual(r.events.filter((e) => /light|full/.test(e)), ['scene.light', 'scene.full', 'scene.light']);
    }
}
console.log('scene3d_steps: ok');
