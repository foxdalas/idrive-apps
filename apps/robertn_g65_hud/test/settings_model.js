// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The drawn settings page's content and focus: every setting on exactly
// one row, with its own kind and options; text that fits its place; the
// focus walking rows across groups and remembering each group's row; the
// live preview following the settings, and its cost.
const assert = require('assert');
const SPEC = require('../package/javascript/kit/app-spec.json');
const { groups, lacks, Focus } = require('../package/javascript/settings/model');
const Faces = require('../package/javascript/settings/faces');
const View = require('../package/javascript/settings/view');
const Preview = require('../package/javascript/settings/preview');
const { Art030 } = require('../package/javascript/art030');
const { Ops, colour } = require('../package/javascript/settings/ops');
const { Animator, emphasized } = require('../package/javascript/settings/animator');

const list = groups(SPEC);
const keys = [];
for (const g of list) for (const r of g.rows) if (r.key) keys.push(r.key);
// A developer switch (roadBend, dockRow, lightDrawing) is on the classic list only: the
// Road view group is full at four rows.
assert.deepStrictEqual(keys.slice().sort(), SPEC.settings.filter((s) => !s.developer).map((s) => s.key).sort(), 'every setting once');
assert.strictEqual(new Set(keys).size, keys.length);
for (const g of list) {
    assert(g.rows.length >= 1 && g.rows.length <= 4, g.name + ': fits without scrolling');
    for (const r of g.rows) {
        assert(r.label && r.desc && r.help, r.label);
        if (r.key) assert.strictEqual(r.kind, r.item.type === 'choice' ? 'choice' : 'bool');
        if (r.needs) assert(keys.includes(r.needs), r.key + ' needs ' + r.needs);
        if (r.needsValue) assert(SPEC.settings.find((s) => s.key === r.needs).options.some((o) => o[0] === r.needsValue));
    }
}
assert.deepStrictEqual(list.find((g) => g.id === 'navigation').rows[0].options.map((o) => o.value), ['route', 'near', 'off']);
assert.throws(() => groups({ settings: [] }), /No setting/);

// Text fits: labels and descriptions beside their controls, group names,
// help in four lines.
const { faces, atlas } = Faces.load();
assert(atlas.w === 1024 && atlas.h <= 2048, 'atlas ' + atlas.w + 'x' + atlas.h);
for (const g of list) {
    assert(Faces.measure(faces.label, g.name) <= View.NAV.w - 100, g.name);
    assert(Faces.measure(faces.caption, g.hint) <= View.NAV.w - 100, g.hint);
    for (const r of g.rows) {
        let room = View.ROWS.w - 56;
        if (r.kind === 'bool') room -= View.SWITCH.w + 24;
        if (r.kind === 'choice') room -= View.segments(faces, r).w + 24;
        if (r.kind === 'action') room -= r.id === 'demoCall' ? View.SWITCH.w + 24 : 40;
        if (r.kind !== 'info') {
            assert(Faces.measure(faces.label, r.label) <= room, 'label fits: ' + r.label);
            assert(Faces.measure(faces.body, r.desc) <= room, 'description fits: ' + r.desc);
            if (r.needsText) assert(Faces.measure(faces.body, r.needsText) <= room, 'fits: ' + r.needsText);
        }
        const lines = Faces.wrap(faces.body, r.help, View.SIDE.w - 8, 4);
        assert(lines.length <= 4 && lines.every((l) => Faces.measure(faces.body, l) <= View.SIDE.w - 8), 'help fits: ' + r.label);
        assert(!/…/.test(lines.join(' ')), 'help not cut: ' + r.label);
    }
}
// Accents fold to the base letter; unknown characters drop out.
assert.deepStrictEqual(Faces.chars(faces.body, 'Ŝ✓a'), [0x15c, 0x61]);
assert.strictEqual(Faces.chars(faces.label, 'Straße').length, 6);

// Focus.
const f = new Focus(list);
assert.strictEqual(f.current().key, 'projection');
assert(f.move(3) && f.current().key === 'autoStart');
assert(f.move(1) && f.group === 1 && f.row === 0, 'runs on into the next group');
assert(f.move(-1) && f.group === 0 && f.row === 3);
assert(!f.move(-10) || (f.group === 0 && f.row === 0));
assert(!f.move(-1), 'stops at the top');
f.select(2, 2);
f.switchGroup(1);
assert.deepStrictEqual([f.group, f.row], [3, 0]);
f.switchGroup(-1);
assert.deepStrictEqual([f.group, f.row], [2, 2], 'each group keeps its row');
f.select(6, 0);
assert(!f.switchGroup(1), 'no group after About');
f.move(100);
assert.deepStrictEqual([f.group, f.row], [6, 3], 'stops at the last row');
// The groups end above the page's edge.
assert(View.navY(list.length - 1) + View.NAV.item <= View.BOX.h - 20, 'the last group fits');
// The personal colours: a cell each, all within their row.
{
    const row = list.find((g) => g.id === 'look').rows[1], seg = View.segments(faces, row), T = require('../package/javascript/tokens030');
    assert.strictEqual(seg.parts.length, 20);
    assert.strictEqual(new Set(seg.parts.map((s) => s.x + ',' + s.y)).size, 20);
    for (const s of seg.parts) {
        assert.strictEqual(s.colour, T.accents[s.value]);
        assert(s.y >= 0 && s.y + s.h <= View.ROWS.h && s.x + s.w <= View.ROWS.x + View.ROWS.w, s.value);
    }
    assert(lacks(row, () => 'efficient') && !lacks(row, () => 'personal'));
}

// Ops and the animator.
assert.strictEqual(colour('#0088ff'), 0x0088ffff);
assert.strictEqual(colour('#0088ff', 0.5), 0x0088ff80);
const ops = new Ops();
for (let i = 0; i < 20000; ++i) ops.rect(i, 0, 1, 1, '#fff');
assert.strictEqual(ops.bytes().length, 20000 * 6 * 4, 'grows');
assert.strictEqual(emphasized(0), 0);
assert.strictEqual(emphasized(1), 1);
assert(emphasized(0.25) > 0.6, 'decelerating');
let now = 0;
const a = new Animator(() => now);
a.set('x', 0);
a.to('x', 100, 200);
assert(a.busy());
now = 100;
const mid = a.get('x');
assert(mid > 50 && mid < 100);
a.to('x', 0, 200);
assert.strictEqual(a.get('x'), mid, 'a retarget starts where the value is');
now = 400;
assert(!a.busy() && a.get('x') === 0);

// The preview follows the settings and is cheap to redraw.
const values = {};
for (const s of SPEC.settings) values[s.key] = s.default;
const get = (k) => values[k];
const art = new Art030();
const base = Preview.model(get, null, false);
assert(!base.live && base.turn && base.lanes && base.panel.kind === 'single');
values.lanes = false;
assert.strictEqual(Preview.model(get, null, false).lanes, null);
values.lanes = true; values.laneBargraph = false;
assert.strictEqual(Preview.model(get, null, false).lanes.bar, undefined, 'the bar left out');
values.laneBargraph = true;
values.navDirections = 'off';
assert.strictEqual(Preview.model(get, null, false).turn, null);
values.navDirections = 'route';
values.calls = false;
assert.notStrictEqual((Preview.model(get, null, true).panel || {}).kind, 'call', 'no call card with calls off');
values.calls = true;
assert.strictEqual(Preview.model(get, null, true).panel.kind, 'call');
values.roadView = true;
assert(Preview.model(get, null, false).road.acc === true);
values.accStatus = false;
assert(Preview.model(get, null, false).road.acc === false);
values.roadView = false; values.accStatus = true;
values.projection = false;
assert.deepStrictEqual(Preview.model(get, null, false), { off: true });
values.projection = true;
// Live: the running HUD's turn and lanes.
const liveTurn = { kind: 'turn', dir: 'LEFT', dist: '1.2', unit: 'km', road: 'Ringstrasse', lanes: base.turn.lanes };
const hud = { programme: { state: 'turn', turn: liveTurn, panel: null }, calls: { card: () => ({ kind: 'call', state: 'active', label: 'Max', seconds: 75 }) } };
const live = Preview.model(get, hud, false);
assert(live.live && live.turn === liveTurn && live.panel.label === 'Max');
assert.notStrictEqual(Preview.key(live), Preview.key(base));
values.street = false;
assert.notStrictEqual(Preview.key(Preview.model(get, hud, false)), Preview.key(live), 'street names key the picture');
values.street = true;
Preview.render(art, base);
// The fastest of five (a loaded host only slows some down).
let px, ms = Infinity;
for (let i = 0; i < 5; ++i) {
    const t0 = process.hrtime();
    px = Preview.render(art, live);
    const dt = process.hrtime(t0);
    ms = Math.min(ms, dt[0] * 1e3 + dt[1] / 1e6);
}
assert.strictEqual(px.length, Preview.W * Preview.H * 4);
let ink = 0;
for (let i = 3; i < px.length; i += 4) if (px[i]) { ink++; assert(px[i - 1] <= px[i] && px[i - 2] <= px[i] && px[i - 3] <= px[i], 'premultiplied'); }
assert(ink > 2000, 'the turn is drawn');
assert(ms < 150, 'a preview in ' + ms.toFixed(1) + ' ms');
console.log('PASS settings model: ' + keys.length + ' settings in ' + list.length + ' groups, text fits, focus walks and remembers, preview follows the settings (' + ms.toFixed(1) + ' ms)');
