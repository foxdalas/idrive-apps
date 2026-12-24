// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 artwork pack (hud/g65hud.bin): pinned, shipped in the package,
// the G65 arrows for every manoeuvre we draw, the lane icon sets, and the
// BMW faces at the SHUD type tokens.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G65 = require('../package/javascript/g65030');
const pkg = require('../package/package.json');

assert(pkg.files.indexOf('javascript') >= 0 && fs.existsSync(G65.FILE), 'in the package');
assert.throws(() => G65.load(G65.FILE, '0'.repeat(64)), /Invalid G65 artwork/);
const g = G65.get(), head = g.pack.head;
assert.strictEqual(Object.keys(head.maneuver).length, 140);
assert.strictEqual(Object.keys(head.lanes).length, 98);
for (const n of Object.keys(head.maneuver)) assert.deepStrictEqual([head.maneuver[n].primary[0], head.maneuver[n].secondary[0]], [52, 39], n);
for (const n of Object.keys(head.lanes)) assert.strictEqual(head.lanes[n].icon[0], n.startsWith('first_row') ? 32 : 24, n);
// The SHUD type tokens: size / line height.
const f = g.faces;
assert.deepStrictEqual([f.standard, f.medium, f.number, f.large].map((x) => [x.size, x.lineHeight]), [[22, 30], [24, 33], [24, 33], [41, 56]]);
assert(f.standard.glyphs.has(0x416) && f.standard.glyphs.has(0x1EA0) && f.number.glyphs.has(0x35), 'Cyrillic, Vietnamese, digits');
assert(f.standard.kern.size > 1000, 'pair kerning');
assert(Math.abs(f.number.baseline(0) - 26.04) < .05, 'Compose line box: baseline ' + f.number.baseline(0));
assert.strictEqual(f.standard.measure('AV') < f.standard.measure('A') + f.standard.measure('V'), true, 'AV kerned');
// Every manoeuvre kind we draw has its G65 arrow.
const has = (n) => !!head.maneuver[n];
const name = (m) => G65.maneuverName(m, g.rounds);
for (const dir of ['STRAIGHT_ON', 'SLIGHT_LEFT', 'LEFT', 'HARD_LEFT', 'UTURN_LEFT', 'SLIGHT_RIGHT', 'RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT'])
    assert(has(name({ kind: 'turn', dir })), dir);
for (const kind of ['keep', 'lanechange']) for (const dir of ['LEFT', 'RIGHT']) assert(has(name({ kind, dir })), kind + dir);
assert(has(name({ kind: 'branch', dir: 'HIGHWAY_OUT_LEFT' })) && has(name({ kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT' })));
assert.strictEqual(name({ kind: 'destination', flag: true }), 'maneuver_asset_destination_flag');
assert.strictEqual(name({ kind: 'transport', dir: 'FERRY', unit: 'm' }), 'maneuver_asset_ferry_ece');
assert.strictEqual(name({ kind: 'transport', dir: 'FERRY', unit: 'mi' }), 'maneuver_asset_ferry_us');
assert.strictEqual(name({ kind: 'roundabout', side: 'right', exitAngle: 90 }), 'roundabout_r_90_arrow');
assert.strictEqual(name({ kind: 'roundabout', side: 'right', exitAngle: 125 }), 'roundabout_r_120_arrow');
assert.strictEqual(name({ kind: 'roundabout', side: 'left', exitAngle: 300 }), 'roundabout_l_300_arrow', 'the correctly spelled file');
assert.strictEqual(name({ kind: 'roundabout', side: 'right', exitAngle: 359 }), 'roundabout_r_0_arrow');
assert.strictEqual(name({ kind: 'roundabout', side: 'left', exit: 2 }), 'roundabout_cw_row');
assert.strictEqual(name({ kind: 'turn', dir: 'NONE' }), null, 'none: our own fallback');
for (let a = 0; a < 360; a += 5) for (const side of ['left', 'right']) assert(has(name({ kind: 'roundabout', side, exitAngle: a })));
// Lane icons: single, double and triple sets.
const lane = (dirs) => G65.laneIcons(dirs, 'first_row_', (n) => !!head.lanes[n]);
assert.deepStrictEqual(lane(['LEFT']), [['first_row_single_left', 'LEFT']]);
assert.deepStrictEqual(lane(['STRAIGHT_ON', 'RIGHT']), [['first_row_double_straight_pos_mid', 'STRAIGHT_ON'], ['first_row_double_right_pos_down', 'RIGHT']]);
assert.deepStrictEqual(lane(['LEFT', 'STRAIGHT_ON', 'RIGHT']).map((x) => x[0]),
    ['first_row_triple_straight_long', 'first_row_triple_left_pos_mid', 'first_row_triple_right_pos_mid']);
assert.deepStrictEqual(lane(['SLIGHT_LEFT', 'LEFT']).map((x) => x[0]), ['first_row_double_slant_left_pos_up', 'first_row_double_left_pos_down']);
assert.strictEqual(lane(['LEFT', 'RIGHT', 'UTURN_LEFT']), null, 'three turns: our own arrows');
const dirs = ['STRAIGHT_ON', 'SLIGHT_LEFT', 'LEFT', 'HARD_LEFT', 'UTURN_LEFT', 'SLIGHT_RIGHT', 'RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT'];
for (const a of dirs) { assert(lane([a]), a); for (const b of dirs) if (a !== b) assert(lane([a, b]), a + b); }
// The baking tool is in the repository, not in the unit package.
assert(fs.existsSync(path.join(__dirname, '../tools/bake-g65.py')));
// A panel copied from its kept pixels is the panel blended: on empty
// canvas, over the corner of another panel, over a line through it and on
// a canvas already full, at the primary and the secondary panel's places.
{
    const { Canvas } = require('../package/javascript/kit/canvas');
    const C = { fill: G65.C.panel, outline: G65.C.panelOutline };
    const places = [[G65.PRIMARY.x, G65.PRIMARY.y, 1], [G65.SECONDARY_AT.x, G65.SECONDARY_AT.y, G65.SECONDARY_AT.scale], [-20.5, 70.25, 1]];
    const before = [() => {}, (cv) => cv.fillRect(0, 0, 60, 50, [10, 200, 30, 120]), (cv) => cv.line(0, 0, 310, 110, 3, [255, 255, 255, 200]),
        (cv) => cv.fillRect(0, 0, 310, 110, [0, 0, 0, 255]), (cv) => { cv.d[(60 * 310 + 100) * 4] = 9; }];
    for (let round = 0; round < 2; ++round) for (const [x, y, k] of places) for (const prepare of before) {
        const a = new Canvas(G65.TURN.w, G65.TURN.h), b = new Canvas(G65.TURN.w, G65.TURN.h);
        prepare(a); prepare(b);
        const w = G65.PRIMARY.w * k, h = G65.PRIMARY.h * k;
        G65.panel(a, x, y, w, h, 12 * k, C.fill, C.outline, 1.5 * k);
        G65.blendPanel(b, x, y, w, h, 12 * k, C.fill, C.outline, 1.5 * k, Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)),
            Math.min(b.w, Math.ceil(x + w)), Math.min(b.h, Math.ceil(y + h)));
        assert(Buffer.from(a.d.buffer).equals(Buffer.from(b.d.buffer)), 'panel at ' + [x, y, k] + ' round ' + round);
        assert(a.d.some((v) => v), 'something drawn');
    }
}
console.log('PASS G65 pack: pinned, packaged, 140 arrows, 98 lane icons, four faces at the SHUD tokens with kerning, every manoeuvre mapped');
