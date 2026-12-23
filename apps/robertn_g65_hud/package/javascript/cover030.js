// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// "Hide BMW speed (test)": an opaque black box over KOMBI's own speed and
// limit sign (x 157-397, y 286-377 of the 800 x 480 HUD slot) with a 6 px
// margin, a 2 px dim white outline just outside it and a TEST label to its
// right, outside the box. On the HUD black emits no light, so if our layer
// is drawn above KOMBI's, the speed disappears; if KOMBI's is drawn above
// ours, it stays. The test only tells which.
//
// The layer keeps a clear 1 px border. The Cluster renderer accepts this
// exact rectangle as a handoff part only while the app flags the test
// (hud_test, layer.h).
const { Canvas } = require('./kit/canvas');
const G65 = require('./g65030');

const KOMBI = { x0: 157, y0: 286, x1: 397, y1: 377 };   // inclusive
const MARGIN = 6, LINE = 2;
const COVER = { x: 148, y: 277, w: 322, h: 110, fps: 1, hud_instruction: 1 };
const BOX = { x: KOMBI.x0 - MARGIN, y: KOMBI.y0 - MARGIN,
    w: KOMBI.x1 - KOMBI.x0 + 1 + 2 * MARGIN, h: KOMBI.y1 - KOMBI.y0 + 1 + 2 * MARGIN };
const DIM = [255, 255, 255, 110];
const LABEL = [255, 255, 255, 160];

let cached;
function picture() {
    if (cached) return cached;
    const cv = new Canvas(COVER.w, COVER.h);
    const x = BOX.x - COVER.x, y = BOX.y - COVER.y;
    // The outline, then the box over its inside: exactly 2 px of outline.
    cv.fillRect(x - LINE, y - LINE, BOX.w + 2 * LINE, BOX.h + 2 * LINE, DIM);
    for (let j = y; j < y + BOX.h; ++j) cv.d.fill(0, (j * COVER.w + x) * 4, (j * COVER.w + x + BOX.w) * 4);
    for (let j = y; j < y + BOX.h; ++j) for (let i = x; i < x + BOX.w; ++i) cv.d[(j * COVER.w + i) * 4 + 3] = 255;
    const face = G65.get().faces.standard, lx = x + BOX.w + LINE + 4;
    face.draw(cv, 'TEST', lx, face.baseline(y + (BOX.h - face.lineHeight) / 2), COVER.w - 1 - lx, LABEL, true);
    cached = Buffer.from(cv.d);
    return cached;
}

module.exports = { COVER, BOX, KOMBI, picture };
