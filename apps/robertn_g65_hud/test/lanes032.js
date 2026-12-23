// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's 32 px lane arrows (LaneGuidingView), at native size while
// the row fits the strip, scaled down only for a wider row. The strip
// stays inside its High3 rectangle, below the turn.
const assert = require('assert');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW, TURN, CCP_TOP } = require('../package/javascript/context030');
const G65 = require('../package/javascript/g65030');
const nav = require('../package/javascript/nav');

// LaneGuidingView in the G65 frame, unscaled at (0,46) of our slot.
assert.deepStrictEqual([ROW.x, ROW.y, ROW.w, ROW.h], [512, 243, 288, 58], 'from (513,244), with a clear 1 px border');
const X = 1, Y = 1;
assert(ROW.x > 397 && ROW.x + ROW.w <= 800 && ROW.y + ROW.h <= 480, 'right of the KOMBI speed area, inside the slot');
const art = new Art030();
const row = (n, extra) => Object.assign(nav.decodeLanes({ rows: [{ lanes: Array.from({ length: n }, (_, i) =>
    i === n - 1 ? { isHighlighted: true, directionsToFollow: ['STRAIGHT_ON'] } : { otherDirections: ['STRAIGHT_ON'] }) }] }), extra);
const at = (px, x, y) => Array.from(px.slice((y * ROW.w + x) * 4, (y * ROW.w + x) * 4 + 4));
function extent(px, test, y0, y1) {
    let top = ROW.h, bottom = -1, left = ROW.w, right = -1;
    for (let y = y0 || 0; y < (y1 || ROW.h); ++y) for (let x = 0; x < ROW.w; ++x) if (test(at(px, x, y))) {
        top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
    }
    return { top, bottom, left, right };
}
const white = (p) => p[0] > 240 && p[1] > 240 && p[2] > 240 && p[3] > 200;
const plate = (p) => p[3] > 0;
// The first icon at the G65's offset for the count (513 + offset); the
// icons are 32 px, 36 apart (4 px between them), on a backplate with 2 px padding.
for (const n of [2, 3, 4, 5, 6]) {
    const strip = laneStrip(art, row(n)), e = extent(strip, plate);
    assert.strictEqual(e.left, X + G65.OFFSET[n] - 2, n + ' lanes: offset, less the padding');
    assert.strictEqual(e.right, X + G65.OFFSET[n] + n * 36 - 4 + 2 - 1, n + ' lanes: width');
    assert(e.top === Y && e.bottom === Y + 34, n + ' lanes: 35 high ' + JSON.stringify(e));
    const arrow = extent(strip, white);
    assert(arrow.left >= X + G65.OFFSET[n] + (n - 1) * 36 && arrow.right < X + G65.OFFSET[n] + (n - 1) * 36 + 32, n + ' lanes: the last icon in its cell');
    assert(arrow.bottom - arrow.top >= 20, n + ' lanes: a 32 px icon');
}
// Seven lanes: from the left edge, inside.
const seven = extent(laneStrip(art, row(7)), plate);
assert(seven.left === X && seven.right < ROW.w - 1, JSON.stringify(seven));
// The own-lane arrow (19 x 20) below the row, in the CCP tokens.
const marked = laneStrip(art, row(4, { ccp: 3 }));
const blue = extent(marked, (p) => p[3] > 200 && p[0] === 0 && p[1] === 136 && p[2] === 255);
assert(blue.top >= CCP_TOP && blue.bottom < CCP_TOP + 20 && blue.right - blue.left <= 18, 'own-lane arrow ' + JSON.stringify(blue));
const cx = X + G65.OFFSET[4] + 3 * 36 + 16;
assert(Math.abs((blue.left + blue.right) / 2 - cx) <= 1, 'under its lane');
for (let x = 0; x < ROW.w; ++x) assert(!marked[((CCP_TOP - 1) * ROW.w + x) * 4 + 3], 'clear row above the own-lane arrow');
assert.deepStrictEqual(laneStrip(art, row(4)).slice(0, CCP_TOP * ROW.w * 4), marked.slice(0, CCP_TOP * ROW.w * 4), 'the lanes never move for it');
// Below the turn: the panels end above the row.
assert(ROW.y >= TURN.y + TURN.h, 'the row starts below the panels');
console.log('PASS the G65 lane row: offsets by count, 32 px icons 36 apart on the backplate, the CCP arrow below, inside the slot');
