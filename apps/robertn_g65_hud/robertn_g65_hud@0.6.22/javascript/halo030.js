// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud draws every 2D overlay over a soft dark halo (BlurBackground:
// size 80 for the manoeuvre panels, 52 for the chevrons) to keep it
// legible over a bright scene. It is not a real-time blur. Here it is
// baked into a picture once, when the picture is drawn: black, densest
// next to the content and gone at `size` pixels from it.
//
// The halo stays inside the content's bounding box, feathered towards its
// edges, so a picture keeps its measured extent (its clear outer pixels
// and its distance from the BMW nodes). On the HUD, black adds no light: the halo only darkens BMW
// content the picture is drawn over.
const PANEL = 80, CHEVRONS = 52;
// FEATHER: the halo fades out over this many pixels towards the box edge.
// STRENGTH: the G65 token maneuverPanelBackground (#000000 at 0xCC).
const STRENGTH = require('./tokens030').token('contentcolors_navigation_guiding_maneuverpanelbackground').stops[0][1][3] / 255;
const SOLID = 64, FEATHER = 10;

// Distance to the nearest pixel with alpha >= SOLID, two-pass chamfer
// (3-4 weights), in pixels. Only inside [x0,x1) x [y0,y1).
function distances(d, w, x0, y0, x1, y1) {
    const W = x1 - x0, H = y1 - y0, out = new Float32Array(W * H), far = 1e6;
    for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x)
        out[y * W + x] = d[((y + y0) * w + x + x0) * 4 + 3] >= SOLID ? 0 : far;
    for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
        const i = y * W + x;
        let v = out[i];
        if (!v) continue;
        if (x) v = Math.min(v, out[i - 1] + 3);
        if (y) {
            v = Math.min(v, out[i - W] + 3);
            if (x) v = Math.min(v, out[i - W - 1] + 4);
            if (x + 1 < W) v = Math.min(v, out[i - W + 1] + 4);
        }
        out[i] = v;
    }
    for (let y = H - 1; y >= 0; --y) for (let x = W - 1; x >= 0; --x) {
        const i = y * W + x;
        let v = out[i];
        if (!v) continue;
        if (x + 1 < W) v = Math.min(v, out[i + 1] + 3);
        if (y + 1 < H) {
            v = Math.min(v, out[i + W] + 3);
            if (x + 1 < W) v = Math.min(v, out[i + W + 1] + 4);
            if (x) v = Math.min(v, out[i + W - 1] + 4);
        }
        out[i] = v;
    }
    for (let i = 0; i < out.length; ++i) out[i] /= 3;
    return out;
}

// A copy of an RGBA picture (w x h) with the halo behind its content.
// strength scales the halo, for a picture that fades in.
function halo(d, w, h, size, strength) {
    const k = STRENGTH * (strength == null ? 1 : Math.max(0, Math.min(1, strength)));
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
        if (!d[(y * w + x) * 4 + 3]) continue;
        if (x < x0) x0 = x; if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y; if (y >= y1) y1 = y + 1;
    }
    const out = Buffer.from(d.buffer ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : d);
    if (x1 <= x0 || !k) return out;
    const dist = distances(d, w, x0, y0, x1, y1), W = x1 - x0;
    for (let y = y0; y < y1; ++y) for (let x = x0; x < x1; ++x) {
        const t = dist[(y - y0) * W + x - x0];
        if (t >= size) continue;
        const j = (y * w + x) * 4, a = out[j + 3] / 255;
        if (a >= 1) continue;
        const edge = Math.min(x - x0 + .5, x1 - x - .5, y - y0 + .5, y1 - y - .5) / FEATHER;
        const f = 1 - t / size, back = k * f * f * Math.min(1, edge);
        // Content over a black backdrop of alpha `back`.
        const alpha = a + back * (1 - a);
        if (alpha <= 0) continue;
        for (let c = 0; c < 3; ++c) out[j + c] = Math.round(out[j + c] * a / alpha);
        out[j + 3] = Math.round(alpha * 255);
    }
    return out;
}
module.exports = { halo, distances, PANEL, CHEVRONS, STRENGTH };
