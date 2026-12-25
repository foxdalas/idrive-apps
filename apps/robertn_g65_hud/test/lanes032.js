// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65's lane row (LaneGuidingView): 32 px icons at the offset for the
// count, on nothing, with the own-lane arrow over them.
const assert = require('assert');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW, TURN } = require('../package/javascript/context030');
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
const any = (p) => p[3] > 8;
// The first icon at the G65's offset for the count (513 + offset); the
// icons are 32 px, 36 apart (4 px between them), with nothing behind them.
for (const n of [2, 3, 4, 5, 6]) {
    const strip = laneStrip(art, row(n)), e = extent(strip, any), left = X + G65.OFFSET[n];
    assert(e.left >= left && e.right < left + n * 36 - 4, n + ' lanes: from the offset, to the last icon ' + JSON.stringify(e));
    assert(e.top >= Y && e.bottom < Y + 32, n + ' lanes: 32 high ' + JSON.stringify(e));
    for (let i = 1; i < n; ++i) for (let y = 0; y < ROW.h; ++y) for (let x = left + i * 36 - 4; x < left + i * 36; ++x)
        assert(!at(strip, x, y)[3], n + ' lanes: clear between the icons');
    const arrow = extent(strip, white);
    assert(arrow.left >= X + G65.OFFSET[n] + (n - 1) * 36 && arrow.right < X + G65.OFFSET[n] + (n - 1) * 36 + 32, n + ' lanes: the last icon in its cell');
    assert(arrow.bottom - arrow.top >= 20, n + ' lanes: a 32 px icon');
}
// Seven lanes: from the left edge, inside.
const seven = extent(laneStrip(art, row(7)), any);
assert(seven.left >= X && seven.left < X + 32 && seven.right < ROW.w - 1, JSON.stringify(seven));
// The own-lane arrow (19 x 20) over its lane's icon, from y 13.
const marked = laneStrip(art, row(4, { ccp: 3 })), plain = laneStrip(art, row(4));
const blue = extent(marked, (p) => p[3] > 200 && p[0] === 0 && p[1] === 136 && p[2] === 255);
assert(blue.top >= Y + 13 && blue.bottom < Y + 33 && blue.right - blue.left <= 18, 'own-lane arrow ' + JSON.stringify(blue));
assert(Math.abs((blue.left + blue.right) / 2 - (X + G65.OFFSET[4] + 3 * 36 + 16)) <= 1, 'over its lane');
for (let y = 0; y < ROW.h; ++y) for (let x = 0; x < ROW.w; ++x) if (y < Y + 12 || x < X + G65.OFFSET[4] + 3 * 36)
    assert.deepStrictEqual(at(marked, x, y), at(plain, x, y), 'the lanes never change for it');
// The bargraph, 11 x 30 at the place after the last lane, y 3: its filled
// part from the top.
{
    const bar = laneStrip(art, row(3, { bar: .5 })), x = X + G65.OFFSET[3] + 3 * 36, C = G65.C;
    assert.deepStrictEqual(at(bar, x, Y + 3), [0, 0, 0, 255]);
    assert.deepStrictEqual(at(bar, x + 5, Y + 6), C.barActive.slice(0, 4).map(Math.round));
    assert.notDeepStrictEqual(at(bar, x + 5, Y + 28), at(bar, x + 5, Y + 6), 'the rest inactive');
    assert(!at(bar, x + 5, Y + 2)[3] && !at(bar, x + 5, Y + 33)[3]);
}
// Below the turn: the panels end above the row.
assert(ROW.y >= TURN.y + TURN.h, 'the row starts below the panels');
console.log('PASS the G65 lane row: offsets by count, 32 px icons 36 apart, the own-lane arrow over them, the bargraph after them');
