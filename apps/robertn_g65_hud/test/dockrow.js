// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The dock row as the renderer hears of it: the G65's places and motion,
// each move one message, nothing over KOMBI's speed, and no old number left
// on the glass whatever fails.
const assert = require('assert');
const { DockRow, ROW, PART, MOVES, GAUGE, GAUGE_AT, GAUGE_END, digits, bezier } = require('../package/javascript/dockrow030');
const { DockData030 } = require('../package/javascript/dockdata030');
const { valid } = require('../package/javascript/hud_log');
const preview = require('../tools/preview3d');
const { harness } = require('./harness');

const kmh = (value) => ({ value, unit: 'km/h' });
const cruise = (state, value, over) => Object.assign({ state, value, unit: 'km/h', icon: 'acc', auto: false }, over);
const NONE = { state: 'none' };
function rig() {
    const r = { now: 0, events: [], warned: [] };
    const c = r.c = Object.assign(preview.recorder(() => r.now), { lease: 500, g65Frame: true, expiredEpoch: null });
    r.row = new DockRow(c, { info() {}, warn: (m) => r.warned.push(m) }, (n) => r.events.push(n));
    r.go = (now, view, over) => {
        r.now = now;
        const from = c.ops.length;
        r.row.settle();
        r.row.frame(Object.assign({ active: true, motion: true, view: Object.assign({ speed: null, cruise: null, limit: null }, view) }, over), now);
        return c.ops.slice(from).map((o) => o.o).filter(Boolean);
    };
    // What the renderer has of a part's uniform or a group's opacity.
    r.uniform = (part, name) => c.ops.map((o) => o.o).filter((o) => o && o.op === 'uniform' && o.part === PART[part] && o.name === name).pop().v;
    r.alpha = (group) => {
        const ref = r.row.alpha[group].ref, of = c.ops.map((o) => o.o).filter((o) => o && o.ref === ref && (o.op === 'value' || o.op === 'animate'));
        return of[of.length - 1];
    };
    return r;
}
const cells = (text) => { const v = text.split(' ').map(Number); return [0, 4, 8].filter((i) => v[i + 2]).map((i) => v.slice(i, i + 3)); };

// Between the G65's frame and KOMBI's speed, and never over it.
assert.deepStrictEqual([ROW.y, ROW.y + ROW.h], [236, 286]);
assert(ROW.x >= 0 && ROW.x + ROW.w <= 520);
// Digits: a leading and a trailing 1 move, the width stays.
{
    const f = (v) => digits('speed', v).cells.map((c) => c[0]), a = f(111), b = digits('speed', 888);
    assert.strictEqual(digits('speed', 111).width, b.width);
    assert(Math.abs(a[0] - f(11)[0]) < 1e-9 && a[2] - a[1] < a[1] - (a[0] - 1.3 * 2.4375) + 1e-9);
    assert.strictEqual(digits('speed', 1).cells[0][0] < a[0], true, 'alone it does not move');
}
// StandardEasy, and the moves' times.
{
    const e = bezier(0.3, 0, 0.5, 1);
    assert(Math.abs(e(0.5) - 0.62) < 0.05 && e(0) === 0 && e(1) === 1);
    const at = (k) => k.map((x) => x[0]);
    assert.deepStrictEqual([at(MOVES.increase)[5], at(MOVES.increase)[6], at(MOVES.increase).pop()], [50, 100, 400]);
    assert.deepStrictEqual([at(MOVES.change)[5], at(MOVES.change)[6], at(MOVES.change).pop()], [100, 200, 450]);
    assert.deepStrictEqual([MOVES.increase[5][2], MOVES.decrease[5][2], MOVES.change[5][3]], [-6, 6, 0.9]);
    assert.deepStrictEqual(GAUGE[GAUGE.length - 1].slice(1), [-225, 270, 0, 0]);
    for (const k of Object.keys(MOVES).map((n) => MOVES[n]).concat([GAUGE]))
        assert(k.every((x, i) => !i || x[0] > k[i - 1][0]), 'keys ascend');
}
// Nothing to show makes nothing; a steady picture sends nothing.
{
    const r = rig();
    assert.deepStrictEqual(r.go(0, {}), []);
    assert(r.go(50, { speed: kmh(87), limit: kmh(50) }).length > 20);
    assert.deepStrictEqual(r.events, ['built']);
    const layers = r.c.ops.map((o) => o.o).filter((o) => o && o.op === 'layer');
    assert.deepStrictEqual(layers.map((o) => [o.kind, o.x, o.y, o.w, o.h, o.hud_instruction]), [['mesh', 180, 236, 340, 50, undefined]]);
    for (let t = 1000; t < 2000; t += 50) r.go(t, { speed: kmh(87), limit: kmh(50) });
    assert.deepStrictEqual(r.go(2000, { speed: kmh(87), limit: kmh(50) }), []);
    assert.strictEqual(r.go(2050, { speed: kmh(88), limit: kmh(50) }).length, 1, 'a new speed is one message');
    // The speed goes the moment it is not known; the unit with it.
    r.go(2100, { limit: kmh(50) });
    assert.deepStrictEqual([cells(r.uniform('speed', 'u_cell')), cells(r.uniform('unit', 'u_cell'))], [[], []]);
}
// The set speed: ACC fades in after its delay, the gauge plays then.
{
    const r = rig();
    r.go(0, { speed: kmh(50), cruise: NONE });
    const ops = r.go(100, { speed: kmh(50), cruise: cruise('active', 50) });
    assert.strictEqual(r.alpha('set').keys, '0:0 467:0 1066:1');
    const gauge = ops.filter((o) => o.op === 'animate' && o.name === 'u_gauge')[0];
    assert(gauge.keys.includes(GAUGE_AT + ':-275,0,-135,0') && gauge.part === PART.gauge);
    assert.strictEqual(ops.filter((o) => o.name === 'u_show' && o.op === 'animate')[0].keys.split(' ')[0], '0:0');
    assert(!ops.some((o) => o.op === 'animate' && o.name === 'u_move'), 'a new number does not nudge');
    // Up, down, and by the car itself; colours at once.
    const keys = (o) => o.filter((x) => x.name === 'u_move')[0].keys;
    assert(keys(r.go(3000, { speed: kmh(50), cruise: cruise('active', 60) })).includes('50:0,-6,1,0'));
    assert(keys(r.go(3100, { speed: kmh(50), cruise: cruise('active', 55) })).includes('50:0,6,1,0'), 'a new one starts over');
    assert(keys(r.go(5000, { speed: kmh(50), cruise: cruise('active', 70, { auto: true }) })).includes('0.89999'));
    const grey = r.go(6000, { speed: kmh(50), cruise: cruise('standby', 70) });
    assert(grey.some((o) => o.name === 'u_colour') && !grey.some((o) => o.op === 'animate'));
    // Standby to active: the still gauge stays until the other starts.
    const back = r.go(8000, { speed: kmh(50), cruise: cruise('active', 70) });
    assert(back.filter((o) => o.name === 'u_show')[0].keys.startsWith('0:1 ' + GAUGE_AT + ':1 '));
    assert(!back.some((o) => o.op === 'animate' && o.ref === r.row.alpha.set.ref), 'no fade');
    // Off: 500 ms, the number stays in it. Unknown: at once.
    r.go(8000 + GAUGE_END + 500, { speed: kmh(50), cruise: cruise('active', 70) });
    r.go(10000, { speed: kmh(50), cruise: NONE });
    assert.strictEqual(r.alpha('set').keys, '0:1 500:0');
    assert.strictEqual(cells(r.uniform('set', 'u_cell')).length, 2);
    r.go(10100, { speed: kmh(50), cruise: null });
    assert.strictEqual(r.alpha('set').v, '0');
    assert.deepStrictEqual(cells(r.uniform('set', 'u_cell')), []);
}
// The sign: beside the set speed's box or in its place, by the G65's x.
{
    const r = rig(), left = () => 180 + Number(r.uniform('disc', 'u_box').split(' ')[0]);
    r.go(0, { speed: kmh(50), limit: kmh(100) });
    assert.deepStrictEqual([left(), r.alpha('sign').keys], [289, '0:0 500:1']);
    r.go(1000, { speed: kmh(50), limit: kmh(100), cruise: cruise('standby', 50) });
    assert.strictEqual(left(), 190);
    const n = r.c.ops.length;
    r.go(1100, { speed: kmh(50), limit: kmh(70), cruise: cruise('standby', 50) });
    assert(!r.c.ops.slice(n).some((o) => o.o.op === 'animate'), 'a new value is no move');
    r.go(2000, { speed: kmh(50), limit: { none: true }, cruise: cruise('standby', 50) });
    assert.strictEqual(r.alpha('sign').keys, '0:1 500:0');
    r.go(2100, { speed: kmh(50), limit: null, cruise: cruise('standby', 50) });
    assert.strictEqual(r.alpha('sign').v, '0', 'unknown ends the fade');
    // All gone: the layer hides, so the row alone never keeps the HUD.
    const hid = r.go(5000, {});
    assert(hid.some((o) => o.op === 'set' && o.visible === 0));
}
// With Animate off nothing moves.
{
    const r = rig();
    for (const [t, v] of [[0, { cruise: cruise('active', 50), limit: kmh(50) }], [100, { cruise: cruise('active', 60), limit: { none: true } }], [200, { cruise: NONE }]])
        r.go(t, Object.assign({ speed: kmh(50) }, v), { motion: false });
    assert(!r.c.ops.some((o) => o.o && o.o.op === 'animate'));
}
// Withdrawn, disconnected, refused, a lapsed lease, a backlog.
{
    const r = rig(), v = { speed: kmh(50) };
    r.go(0, v);
    const gone = r.go(50, v, { active: false });
    assert(gone.length && gone.every((o) => o.op === 'drop') && r.row.layer === null);
    r.go(100, v);
    r.c.expiredEpoch = 3;
    r.c.emit('scene_expired', 3);
    r.row.settle();
    assert.strictEqual(r.row.layer, null, 'gone before anyone answers the lapse');
    assert.deepStrictEqual(r.go(150, v), [], 'nothing is made before it is answered');
    r.c.expiredEpoch = null;
    assert(r.go(200, v).length);
    r.row.adapter.lost = true;
    assert(r.go(250, v).every((o) => o.op === 'drop'));
    assert.deepStrictEqual(r.go(1000, v), []);
    assert(r.go(5300, v).length);
    const scene = [];
    r.c.on('scene_refused', () => scene.push(1));
    r.c.emit('dock_refused', 'part', 5, 'no');
    assert.deepStrictEqual([r.row.layer, r.row.unable(), scene.length, r.go(6000, v)], [null, 'left out by the renderer', 0, []]);
    // Made again after 5 s, then 10 s; the third failure is the last word.
    assert.deepStrictEqual(r.go(10950, v), []);
    assert(r.go(11000, v).length && r.row.layer, 'made again');
    r.c.emit('dock_refused', 'part', 5, 'no');
    r.go(11050, v);
    assert.deepStrictEqual(r.go(21000, v), []);
    assert(r.go(21050, v).length && r.row.layer, 'and again');
    r.c.emit('dock_refused', 'part', 5, 'no');
    for (const t of [21100, 60000, 200000]) assert.deepStrictEqual(r.go(t, v), []);
    r.row.disconnected();
    r.row.ready();
    assert(r.go(200100, v).length);
    r.c.lease = 0;
    assert(r.go(200200, v).every((o) => o.op === 'drop'), 'never without the lease');
    for (const e of r.events) assert(valid('dockrow.' + e), e);
}
// The client names the row's events apart from the 3D scene's.
{
    const { ClusterRender } = require('../package/javascript/cluster_render_client'), c = new ClusterRender('probe', '/nowhere'), seen = [];
    c.sock = { destroy() { throw new Error('closed'); } };
    const say = (o) => { const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(5); h.writeUInt32LE(b.length + 1, 0); h[4] = 0x4a; c._data(Buffer.concat([h, b])); };
    for (const n of ['scene_layer', 'dock_layer', 'scene_refused', 'dock_refused']) c.on(n, (a, b) => seen.push([n, a, b]));
    const mine = c.sceneRef('dock'), scene = c.sceneRef();
    for (const ref of [mine, scene]) { say({ ev: 'layer', ref, state: 'shown' }); say({ ev: 'error', op: 'part', ref, reason: 'no' }); }
    assert.deepStrictEqual(seen, [['dock_layer', mine, 'shown'], ['dock_refused', 'part', mine], ['scene_layer', scene, 'shown'], ['scene_refused', 'part', scene]]);
    c.retire(mine);
    say({ ev: 'layer', ref: mine, state: 'shown' });
    assert.strictEqual(seen.length, 4);
}
// In the HUD: off by default, only beside what the HUD draws, gone with a
// BMW warning, and the status line names what is missing.
{
    const h = harness({ roadView: false, positionMarker: true }), { hud, client } = h, seen = [];
    Object.assign(client, { caps: preview.recorder(() => 0).caps, lease: 500, expiredEpoch: null, send: () => true, sendBinary: () => true });
    new (require('./overlay_glass').Glass)(client, () => h.clock.now);
    client.partSet = undefined;   // the scene's own way past this fake
    // The scene is made in this turn of the event loop.
    hud.drive3d.later = null;
    hud.drive3d.ready();
    assert.strictEqual(h.ctx.settings.get('dockRow'), false);
    h.ctx.log.event = (e) => seen.push(e);
    const src = hud.sources, watched = [];
    src.now = () => h.clock.now;
    src.dock = new DockData030(() => h.clock.now, h.ctx.log);
    src.watch = (name, instance, handlers) => { const w = { name, handlers }; watched.push(w); return () => { w.closed = true; }; };
    src.positionReady = () => true;
    const dock = () => watched.filter((w) => /StatusDisplayXAD|TrafficSignDisplayControl/.test(w.name) && !w.closed);
    h.tick();
    assert.strictEqual(dock().length, 0, 'not read while off');
    h.ctx.settings.set('dockRow', true);
    h.tick();
    assert.strictEqual(dock().length, 2);
    let n = 0;
    const drive = (ticks) => { for (let i = 0; i < ticks; ++i) { dock()[0].handlers.statusDisplaySpeed({ counter: ++n, displayedValueSpeed: 50, unitSpeed: 0 }); h.tick(); } };
    drive(4);
    assert.strictEqual(hud.programme.state, 'marker');
    assert(hud.dockRow.layer, 'shown');
    hud.drawn = () => true;
    assert.strictEqual(hud.statusText(), 'Speed row: set speed no signal, limit no signal');
    assert(seen.includes('dockrow.no-limit') && !seen.some((e) => /50/.test(e)));
    // A number the car never sends is noted once, not every minute.
    const notes = () => seen.filter((e) => e === 'dockrow.no-limit').length, before = notes();
    drive(2500);
    assert.strictEqual(notes(), before);
    src.brake = 1;
    h.tick();
    assert.strictEqual(hud.dockRow.layer, null, 'a BMW warning');
    assert.strictEqual(dock().length, 0);
    src.brake = 0;
    h.tick();
    drive(4);
    assert(!hud.dockRow.layer, 'its numbers are looked at first');
    drive(6);
    assert(hud.dockRow.layer);
    // The road's own warnings too.
    src.traffic.status = 'warning';
    h.tick();
    assert.strictEqual(hud.dockRow.layer, null);
    src.traffic.status = 'down';
    drive(2);
    assert(hud.dockRow.layer);
    // The car asks the driver to take over.
    const xcc = (over) => dock()[1].handlers.displayDriverAssistanceLongitudinal({ counter: ++n, invalidFlag: 0, activeFuncLongitudinal: 0, valueRequestedSpeed: 0,
        dispXCC: { dispXCCStatus: 0, driverTakeOverRequest: over }, dispSLD: { dispSLDStatus: 0 }, dispRequestedSpeed: { dispRequestedSpeedStatus: 0 }, StatusSLA: 0, DispHDC: 0 });
    const TURN = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
    for (const turn of [null, TURN]) {
        h.nav.show = turn;
        drive(4);
        assert.strictEqual(hud.programme.state, turn ? 'turn' : 'marker');
        assert(hud.dockRow.layer && hud.drive3d.built);
        xcc(true); xcc(true);
        h.tick(1);
        assert.strictEqual(hud.programme.state, 'warning', 'a takeover request');
        assert(!hud.dockRow.layer && !hud.drive3d.built && !hud.pictures.size && !hud.overlay.active && !hud.held, 'nothing of ours');
        drive(30);
        assert.strictEqual(hud.programme.state, 'warning');
        assert.strictEqual(dock().length, 2, 'still read');
        // After so long without a word a run of them ends it.
        xcc(false); xcc(false); h.tick(1);
        assert.strictEqual(hud.programme.state, 'warning');
        for (let i = 0; i < 70; ++i) { xcc(false); drive(1); }
        drive(10);   // its numbers are checked again first
        assert(hud.dockRow.layer && hud.drive3d.built, 'and back');
    }
    // A short one: nothing from before it, and nothing for 300 ms.
    for (const ms of [50, 100, 150]) {
        xcc(true); h.tick(1);
        assert(!hud.dockRow.layer);
        drive(ms / 50);
        xcc(false);
        const from = h.clock.now;
        for (let i = 0; !hud.dockRow.layer && i < 40; ++i) drive(1);
        assert(hud.dockRow.layer && h.clock.now - from >= 300 && h.clock.now - from <= 450, ms + ': back after ' + (h.clock.now - from));
    }
    h.nav.show = null;
    for (let i = 0; i < 60; ++i) drive(1);
    // Never alone: no turn to show, or no scene.
    const { directions } = hud, was = directions.routing, view = directions.view;
    directions.routing = () => true;
    directions.view = () => ({ show: null, giveWay: true });
    drive(4);
    assert.strictEqual(hud.programme.state, 'no-turn');
    assert.strictEqual(hud.dockRow.layer, null, 'no turn: not for the row');
    directions.routing = was; directions.view = view;
    drive(4);
    assert(hud.dockRow.layer);
    hud.drive3d.fail('a test');
    drive(4);
    assert.strictEqual(hud.programme.state, 'marker');
    assert.strictEqual(hud.dockRow.layer, null, 'no scene: no row');
    hud.drive3d.ready();
    drive(12);
    assert(hud.dockRow.layer);
    for (let i = 0; i < 14; ++i) h.tick();
    assert.deepStrictEqual(cells('' + hud.dockRow.sent['speed.u_cell'].replace(/[[\]]/g, '').replace(/,/g, ' ')), [], 'silent: gone');
    h.ctx.settings.set('dockRow', false);
    h.tick();
    assert.strictEqual(hud.dockRow.layer, null);
    assert.strictEqual(hud.speedTestOn, false, 'nothing to do with the speed test');
}
// The shaders compile, and it looks the same to a display that comes late.
if (preview.chrome()) {
    const r = rig(), v = { speed: kmh(112), cruise: cruise('active', 120), limit: kmh(100) };
    r.go(0, { speed: kmh(112), cruise: NONE });
    r.go(100, v);
    for (let t = 200; t < 3000; t += 100) r.go(t, v);
    const a = preview.render(r.c.ops, 4000), b = preview.render(r.c.ops, 4000, true);
    assert.deepStrictEqual([a.errors, b.errors], [[], []]);
    assert(a.rgba.equals(b.rgba));
    let lit = 0;
    for (let i = 0; i < a.rgba.length; i += 4) {
        if (!(a.rgba[i] | a.rgba[i + 1] | a.rgba[i + 2])) continue;
        const y = Math.floor(i / 3200);
        assert(y >= 236 && y < 286, 'only in the dock band: ' + y);
        lit++;
    }
    assert(lit > 1500, String(lit));
}
console.log('PASS the G65 dock row: places, motion, and no old number');
