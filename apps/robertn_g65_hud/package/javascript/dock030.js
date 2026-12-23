// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's dock (DockImageView): the 50 px band at the bottom of the
// G65's 800 x 240 viewport, a mask filled with the theme's dock colour
// (surface_dock_defaultone). It carries no data; it grounds the scene.
// The mask is the G65 donor's, its first 40 rows (all of its coverage is
// in rows 0..34).
//
// Placed as in the G65 frame (G65_FRAME, frame030.js): G65 top 190, 8 px
// above the lane row (198), so slot rows [236,276) of the band's
// [236,286). The layer is 40 rows, the mask's coverage (the band's last
// 10 rows are empty). KOMBI's own speed and limit sign (y 286-377) stay
// clear. Cluster renderer accepts this rectangle as a dock part.
const zlib = require('zlib');
const { G65_FRAME } = require('./frame030');

const DOCK = { x: G65_FRAME.x, y: G65_FRAME.y + 190, w: 800, h: 40, fps: 5, z: -1, hud_instruction: 1 };
const MASK = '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';
let mask;
function coverage() {
    if (!mask) {
        mask = zlib.inflateSync(Buffer.from(MASK, 'base64'));
        if (mask.length !== DOCK.w * DOCK.h) throw new Error('Invalid dock mask');
    }
    return mask;
}
// The band in one colour, [r, g, b]: pre-rendered once per colour.
const cache = new Map();
function band(rgb) {
    const key = rgb.join(',');
    if (cache.has(key)) return cache.get(key);
    const m = coverage(), out = Buffer.alloc(m.length * 4);
    for (let i = 0; i < m.length; ++i) {
        if (!m[i]) continue;
        out[i * 4] = rgb[0]; out[i * 4 + 1] = rgb[1]; out[i * 4 + 2] = rgb[2]; out[i * 4 + 3] = m[i];
    }
    cache.set(key, out);
    return out;
}
module.exports = { DOCK, band, coverage };
