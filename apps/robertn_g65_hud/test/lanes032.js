// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's 32 px lane arrows (LaneGuidingView), at native size while
// the row fits the strip, scaled down only for a wider row. The strip
// stays inside its High3 rectangle, below the turn.
const assert = require('assert');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW, TURN, CCP_TOP } = require('../package/javascript/context030');
const nav = require('../package/javascript/nav');

assert.deepStrictEqual([ROW.x, ROW.y, ROW.w, ROW.h], [460, 172, 220, 31]);
assert(ROW.x > 458 && ROW.y + ROW.h <= 204 && ROW.x + ROW.w <= 680, 'clear of the High3 nodes and inside the grid');
const art = new Art030();
const row = (n, extra) => Object.assign(nav.decodeLanes({ rows: [{ lanes: Array.from({ length: n }, (_, i) =>
    i === n - 1 ? { isHighlighted: true, directionsToFollow: ['STRAIGHT_ON'] } : { otherDirections: ['STRAIGHT_ON'] }) }] }), extra);
// The height of the straight-on arrow: rows with coverage in one lane.
function extent(px) {
    let top = ROW.h, bottom = -1, left = ROW.w, right = -1;
    for (let y = 0; y < ROW.h; ++y) for (let x = 0; x < ROW.w; ++x) if (px[(y * ROW.w + x) * 4 + 3] > 0) {
        top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
    }
    return { top, bottom, left, right };
}
// The donor's coverage at native size: a straight copy of rows 5..30.
const donor = art.lanes(row(3));
for (const n of [2, 3, 4, 5, 6]) {
    const strip = laneStrip(art, row(n)), e = extent(strip);
    assert(e.top >= 1 && e.bottom <= 26 && e.left >= 1 && e.right <= ROW.w - 2, n + ' lanes inside ' + JSON.stringify(e));
    assert(e.bottom - e.top >= 22, n + ' lanes: 32 px masks, ' + (e.bottom - e.top + 1) + ' rows of arrow');
}
{
    const strip = laneStrip(art, row(3));
    let same = true;
    for (let y = 1; y <= 26; ++y) for (let x = 1; x < ROW.w - 1; ++x)
        if (strip[(y * ROW.w + x) * 4 + 3] !== donor[((y + 4) * 320 + x + 57) * 4 + 3]) same = false;
    assert(same, 'native size: the donor pixels unchanged');
}
// Seven lanes do not fit at 32 px: scaled to fit, still inside.
const seven = extent(laneStrip(art, row(7)));
assert(seven.left >= 1 && seven.right <= ROW.w - 2 && seven.bottom < 26, JSON.stringify(seven));
// The own-lane arrow sits below the arrows, after a clear row: with it
// on, the arrows are drawn at CCP_SCALE to make room inside the strip.
const marked = laneStrip(art, row(4, { ccp: 3 }));
let blue = 0;
for (let y = CCP_TOP; y < ROW.h - 1; ++y) for (let x = 0; x < ROW.w; ++x)
    if (marked[(y * ROW.w + x) * 4 + 2] > 200 && marked[(y * ROW.w + x) * 4] < 120) blue++;
assert(blue > 12, 'own-lane arrow drawn');
for (let x = 0; x < ROW.w; ++x) assert(!marked[((CCP_TOP - 1) * ROW.w + x) * 4 + 3], 'clear row above the own-lane arrow');
const room = extent(laneStrip(art, row(4, { ccpRoom: true })));
assert(room.bottom < CCP_TOP - 1 && room.bottom - room.top >= 15, 'room kept before the lane is known ' + JSON.stringify(room));
// Below the turn: the turn's pictures end above the strip.
assert(ROW.y > TURN.y + 74, 'the strip starts below the lowest turn row');
console.log('PASS 32 px lane arrows at native size up to six lanes, scaled to fit beyond, marker below, inside the High3 strip');
