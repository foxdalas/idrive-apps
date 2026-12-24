// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A host rasteriser for the settings page's FRAME draw list (the ops of
// mgu-render's PROTOCOL.md that settings/ops.js writes), on the app's own
// kit/canvas.js, for tests and screenshots. Resources come as the page
// sent them: atlases, ramps and pixmaps (premultiplied or opaque RGBA).
const { Canvas } = require('../package/javascript/kit/canvas');
const { OP } = require('../package/javascript/settings/ops');

const col = (u, ga) => [(u >>> 24) & 255, (u >>> 16) & 255, (u >>> 8) & 255, Math.round((u & 255) * ga)];

function image(cv, pix, x, y, w, h, r, ga) {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(cv.w, Math.ceil(x + w)), y1 = Math.min(cv.h, Math.ceil(y + h));
    const sw = pix.w, sh = pix.h, s = pix.d, px = [0, 0, 0, 0];
    const hw = w / 2, hh = h / 2, rr = Math.min(r, hw, hh);
    for (let py = y0; py < y1; py++) {
        const sy = Math.max(0, Math.min(sh - 1, (py + 0.5 - y) * sh / h - 0.5));
        const iy = Math.floor(sy), fy = sy - iy, iy1 = Math.min(sh - 1, iy + 1);
        for (let qx = x0; qx < x1; qx++) {
            let cov = 1;
            if (rr > 0) {
                const qxr = Math.abs(qx + 0.5 - (x + hw)) - (hw - rr), qyr = Math.abs(py + 0.5 - (y + hh)) - (hh - rr);
                const dist = Math.sqrt(Math.max(qxr, 0) ** 2 + Math.max(qyr, 0) ** 2) + Math.min(Math.max(qxr, qyr), 0) - rr;
                cov = Math.max(0, Math.min(1, 0.5 - dist));
                if (!cov) continue;
            }
            const sx = Math.max(0, Math.min(sw - 1, (qx + 0.5 - x) * sw / w - 0.5));
            const ix = Math.floor(sx), fx = sx - ix, ix1 = Math.min(sw - 1, ix + 1);
            const at = (xx, yy, k) => s[(yy * sw + xx) * 4 + k];
            const lerp = (k) => at(ix, iy, k) * (1 - fx) * (1 - fy) + at(ix1, iy, k) * fx * (1 - fy) + at(ix, iy1, k) * (1 - fx) * fy + at(ix1, iy1, k) * fx * fy;
            const a = pix.opaque ? 255 : lerp(3);
            if (a <= 0) continue;
            for (let k = 0; k < 3; ++k) px[k] = pix.opaque ? lerp(k) : Math.min(255, lerp(k) * 255 / a);
            px[3] = a * ga;
            cv._blend(qx, py, px, cov);
        }
    }
}

// res: { atlases: Map id -> { w, h, alpha }, ramps: Map id -> [u32], pixmaps: Map id -> { w, h, d, opaque } }
function rasterise(ops, w, h, res, base) {
    const cv = new Canvas(w, h);
    cv.clear(base || '#000000ff');
    const u = new Uint32Array(ops.buffer, ops.byteOffset, ops.length >> 2), f = new Float32Array(ops.buffer, ops.byteOffset, ops.length >> 2);
    let i = 0, ga = 1;
    const stops = (n) => { const out = []; for (let k = 0; k < n; ++k) { out.push([f[i], col(u[i + 1], ga)]); i += 2; } return out; };
    while (i < u.length) {
        const op = u[i++];
        switch (op) {
            case OP.CLEAR: cv.clear(col(u[i++], 1)); break;
            case OP.RECT: cv.fillRect(f[i], f[i + 1], f[i + 2], f[i + 3], col(u[i + 4], ga)); i += 5; break;
            case OP.GRAD: { const [x, y, ww, hh, n] = [f[i], f[i + 1], f[i + 2], f[i + 3], u[i + 4]]; i += 5; cv.gradientRect(x, y, ww, hh, stops(n)); break; }
            case OP.RRECT: cv.roundRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], col(u[i + 5], ga)); i += 6; break;
            case OP.RSTROKE: cv.strokeRoundRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], col(u[i + 6], ga)); i += 7; break;
            case OP.CARD: { const [x, y, ww, hh, r, n] = [f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], u[i + 5]]; i += 6; cv.card(x, y, ww, hh, r, stops(n)); break; }
            case OP.RAMPRECT: {
                const ramp = res.ramps.get(u[i + 5]);
                if (!ramp) throw new Error('ramp ' + u[i + 5] + ' not sent');
                cv.rampRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], ramp.map((c) => col(c, ga)), f[i + 6], f[i + 7]);
                i += 8; break;
            }
            case OP.ARC: cv.arc(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], col(u[i + 6], ga), { round: !!(u[i + 7] & 1) }); i += 11; break;
            case OP.LINE: cv.line(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], col(u[i + 5], ga)); i += 6; break;
            case OP.QUAD: cv.convex([[f[i], f[i + 1]], [f[i + 2], f[i + 3]], [f[i + 4], f[i + 5]], [f[i + 6], f[i + 7]]], col(u[i + 8], ga)); i += 9; break;
            case OP.GLYPHS: {
                const atlas = res.atlases.get(u[i]), c = col(u[i + 1], ga), n = u[i + 2];
                if (!atlas) throw new Error('atlas ' + u[i] + ' not sent');
                i += 3;
                for (let k = 0; k < n; ++k, i += 8) {
                    const [x, y, gw, gh, u0, v0, u1, v1] = [f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], f[i + 6], f[i + 7]];
                    for (let yy = 0; yy < gh; ++yy) for (let xx = 0; xx < gw; ++xx) {
                        const ax = Math.floor(u0 + (xx + 0.5) * (u1 - u0) / gw), ay = Math.floor(v0 + (yy + 0.5) * (v1 - v0) / gh);
                        const a = atlas.alpha[ay * atlas.w + ax];
                        if (a) cv._blend(Math.round(x) + xx, Math.round(y) + yy, c, a / 255);
                    }
                }
                break;
            }
            case OP.ALPHA: ga = f[i++]; break;
            case OP.IMAGE: {
                const pix = res.pixmaps.get(u[i + 5]);
                if (!pix) throw new Error('pixmap ' + u[i + 5] + ' not sent');
                image(cv, pix, f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], ga);
                i += 6; break;
            }
            default: throw new Error('op ' + op + ' not rasterised');
        }
    }
    return cv;
}

module.exports = { rasterise };
