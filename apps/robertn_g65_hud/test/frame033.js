// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// One G65 frame for every G65 overlay and the 3D scene: 800 x 240,
// unscaled at (0,46) of the 800 x 480 slot, ending at y 286 where KOMBI's
// own speed and limit sign begin. A slot position is the G65 position
// plus the frame origin.
const assert = require('assert');
const { G65_FRAME, KOMBI } = require('../package/javascript/frame030');
const G65 = require('../package/javascript/g65030');
const { DOCK } = require('../package/javascript/dock030');
const Cover = require('../package/javascript/cover030');
const ctx = require('../package/javascript/context030');

assert.deepStrictEqual(Object.assign({}, G65_FRAME), { x: 0, y: 46, w: 800, h: 240 });
assert.strictEqual(G65_FRAME.y + G65_FRAME.h, KOMBI.y0, 'the frame ends on KOMBI\'s area');
assert.strictEqual(G65.G65_FRAME, G65_FRAME);
const slot = (x, y) => [G65_FRAME.x + x, G65_FRAME.y + y];
// The G65 layout.json positions, 1 px inside each layer.
assert.deepStrictEqual([G65.TURN.x + G65.PRIMARY.x, G65.TURN.y + G65.PRIMARY.y], slot(487, 115), 'primary panel');
assert.deepStrictEqual([G65.TURN.x + G65.SECONDARY_AT.x, G65.TURN.y + G65.SECONDARY_AT.y], slot(466, 72), 'secondary panel');
assert.deepStrictEqual([G65.ROW.x + G65.O.x, G65.ROW.y + G65.O.y], slot(513, 198), 'lane row');
assert.deepStrictEqual([DOCK.x, DOCK.y], slot(0, 190), 'dock band');
assert(DOCK.y + 50 === KOMBI.y0, 'the 50 px dock band ends on KOMBI\'s area');
assert.strictEqual(ctx.TURN, G65.TURN);
assert.strictEqual(ctx.ROW, G65.ROW);
// Everything of the frame's overlays above KOMBI's rows, or right of them.
for (const r of [G65.TURN, DOCK]) assert(r.y + r.h <= KOMBI.y0, JSON.stringify(r));
assert(G65.ROW.x > KOMBI.x1, 'the row (and the CCP below it) right of KOMBI\'s area');
// The one layer below the frame: the row, to y 301, for the CCP under the lanes.
assert.strictEqual(G65.ROW.y + G65.ROW.h, 301);
assert(G65.ROW.y + G65.LANE.ccpTop + G65.LANE.ccp[1] <= G65.ROW.y + G65.ROW.h - 1, 'the CCP inside the row layer');
// The speed-test cover is not part of the frame: it targets KOMBI's area.
assert.deepStrictEqual([Cover.BOX.x, Cover.BOX.y], [KOMBI.x0 - 6, KOMBI.y0 - 6]);
console.log('PASS one G65 frame at (0,46): panels, lane row and dock placed from it, ending on KOMBI\'s area');
