// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The page's few pictures, made once in memory: the backdrop (a quarter
// size, drawn stretched by the renderer: smooth gradients scale without
// loss) and a soft round glow in the accent colour, the light behind the
// focus, a switched-on switch and the selected group.

// Backdrop: a deep blue-black, lit from below right and faintly from top
// left, with a touch of noise against banding. Opaque RGBA.
function backdrop(w, h) {
    const d = new Uint8Array(w * h * 4);
    let seed = 0x2545f491;
    const noise = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296) - 0.5; };
    const glow = (x, y, cx, cy, rx, ry) => { const dx = (x - cx) / rx, dy = (y - cy) / ry; return Math.exp(-(dx * dx + dy * dy)); };
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
        const u = x / (w - 1), v = y / (h - 1);
        // base: #04070e at the top to #020409 at the bottom
        let r = 4 - 2 * v, g = 7 - 3 * v, b = 14 - 5 * v;
        const low = glow(u, v, 0.74, 1.18, 0.55, 0.62), high = glow(u, v, 0.08, -0.2, 0.42, 0.5);
        r += 10 * low + 3 * high; g += 40 * low + 12 * high; b += 84 * low + 28 * high;
        const i = (y * w + x) * 4, n = noise() * 1.6;
        d[i] = Math.max(0, Math.min(255, Math.round(r + n)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round(g + n)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round(b + n)));
        d[i + 3] = 255;
    }
    return d;
}

// A round glow, premultiplied RGBA: a gaussian falling to nothing at the edge.
function glow(size, rgb) {
    const d = new Uint8Array(size * size * 4), c = (size - 1) / 2;
    for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) {
        const dx = (x - c) / c, dy = (y - c) / c, r2 = dx * dx + dy * dy;
        const a = r2 >= 1 ? 0 : Math.exp(-4.2 * r2) * (1 - r2);
        const i = (y * size + x) * 4;
        d[i] = Math.round(rgb[0] * a); d[i + 1] = Math.round(rgb[1] * a); d[i + 2] = Math.round(rgb[2] * a);
        d[i + 3] = Math.round(255 * a);
    }
    return d;
}

module.exports = { backdrop, glow };
