#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The own-lane arrow's coverage, for DART in g65030.js:
//
//   node tools/bake-ccp.js
//
// prints the base64 the app ships. Two planes of w x h bytes, how many of a
// pixel's 8 x 8 samples (0..64) are inside the outline and how many within
// half a pixel of it. Drawn on the head unit it held up the first turn.
const zlib = require('zlib');

const W = 21, H = 22, N = 8;
// The arrow, 19 x 20: an upward dart with a notched rear, filled and then
// stroked 1 px wide; here with a clear pixel all round.
const DART = [[[9.5, 1.083], [5.509, 8.675], [4.335, 10.71], [.507, 18.866]],
    [[.507, 18.866], [.48, 18.93], [.53, 18.94], [.569, 18.916]],
    [[.569, 18.916], [4.153, 17.31], [6.449, 16.345], [9.5, 15.249]],
    [[9.5, 15.249], [12.473, 16.267], [14.847, 17.31], [18.431, 18.916]],
    [[18.431, 18.916], [18.47, 18.94], [18.52, 18.93], [18.493, 18.866]],
    [[18.493, 18.866], [14.665, 10.71], [13.413, 8.675], [9.5, 1.083]]];
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function coverage() {
    const pts = [], out = Buffer.alloc(W * H * 2);
    for (const c of DART) for (let i = 0; i < 16; ++i) {
        const t = i / 16, u = 1 - t, b = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        pts.push([0, 1].map((k) => 1 + b[0] * c[0][k] + b[1] * c[1][k] + b[2] * c[2][k] + b[3] * c[3][k]));
    }
    const n = pts.length;
    for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
        let fill = 0, line = 0;
        for (let j = 0; j < N; ++j) for (let i = 0; i < N; ++i) {
            const px = x + (i + .5) / N, py = y + (j + .5) / N;
            let inside = false, near = Infinity;
            for (let a = 0, b = n - 1; a < n; b = a++) {
                const p = pts[a], q = pts[b], dx = q[0] - p[0], dy = q[1] - p[1];
                if ((p[1] > py) !== (q[1] > py) && px < dx * (py - p[1]) / dy + p[0]) inside = !inside;
                const len = dx * dx + dy * dy, t = len ? clamp(((px - p[0]) * dx + (py - p[1]) * dy) / len) : 0;
                near = Math.min(near, (px - p[0] - dx * t) ** 2 + (py - p[1] - dy * t) ** 2);
            }
            if (inside) fill++;
            if (near <= .25) line++;
        }
        out[y * W + x] = fill;
        out[W * H + y * W + x] = line;
    }
    return out;
}
module.exports = { coverage, W, H };
if (require.main === module) console.log(zlib.deflateSync(coverage(), { level: 9 }).toString('base64'));
