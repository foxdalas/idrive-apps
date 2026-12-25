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
// A panel's soft background: solid 20 px in, then a straight ramp to
// nothing 8 px past its edge, no outline; the kept copy is the same.
{
    const P = G65.PRIMARY, first = G65.panelCanvas(1), again = G65.panelCanvas(1), cv = first.cv;
    assert.deepStrictEqual([first.past, cv.w, cv.h], [8, P.w + 16, P.h + 16]);
    assert(G65.bytes(cv).equals(G65.bytes(again.cv)) && cv.d !== again.cv.d, 'a copy of its own each time');
    const at = (x, y) => cv.d[((y + 8) * cv.w + x + 8) * 4 + 3], mid = 32;
    assert.strictEqual(at(143, mid), 204, 'the token\'s 80 %');
    assert.strictEqual(at(20, mid), at(143, mid), 'solid from 20 px in');
    for (let x = -8; x < 20; ++x) {
        // A stop's own alpha times (1 - its place): even colour, so the ramp alone.
        const t = (20 - x - .5) / 28;
        assert(Math.abs(at(x, mid) - 204 * (1 - t)) <= 1.5, 'ramp at ' + x + ': ' + at(x, mid));
    }
    for (let i = 0; i < cv.d.length; i += 4) assert(!cv.d[i] && !cv.d[i + 1] && !cv.d[i + 2], 'black alone');
    const small = G65.panelCanvas(.75);
    assert.deepStrictEqual([small.past, small.cv.w, small.cv.h], [6, 227, 61]);
}
console.log('PASS G65 pack: pinned, packaged, 140 arrows, 98 lane icons, four faces at the SHUD tokens with kerning, every manoeuvre mapped');
