// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Optional offline asset build. Pass a directory containing driving.tsv
// and Driving/<index>.bin from the same sHUD_Driving.ramses export.
// No APK, mesh, decoder, GPU or model inference runs on the head unit.
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
if (!root) throw new Error('Expected the sHUD Driving export directory');
const index = new Map(fs.readFileSync(path.join(root, 'driving.tsv'), 'utf8').trim().split('\n')
    .map((row) => row.split('\t')).map(([id, type, name, size]) => [name, { id, type, size }]));
const read = (key, type, count) => {
    const entry = index.get('SAB_' + key);
    if (!entry || +entry.type !== type) throw new Error('Missing ' + key);
    const data = fs.readFileSync(path.join(root, 'Driving', entry.id + '.bin'));
    if (data.length !== +entry.size || data.length % (4 * count)) throw new Error('Shape ' + key);
    const ArrayType = type === 1 ? Float32Array : Uint32Array;
    return new ArrayType(data.buffer, data.byteOffset, data.byteLength / 4);
};
// Retain geometry, normals and per-vertex material classes (including
// the actual lamp clusters). Pitch, lighting and contrast are adapted
// for the 030's small transparent blue lane field.
const clip = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
function illuminate(up, front, color, i, height) {
    if (color[i] > .5) return [255, 48, 62];
    if (color[i + 2] > .5) return [232, 241, 252];
    const rim = clip(front - front * front * front);
    if (color[i + 1] > .5) {
        const glass = clip(up * 1.65 + rim * .9);
        return [19 + 39 * glass, 34 + 59 * glass, 51 + 82 * glass];
    }
    const sky = clip(.05 + height * .38 + up * .25);
    const spec = clip(Math.pow(clip(up), 16) + .56 * rim);
    return [17 + sky * 53 + spec * 133, 31 + sky * 111 + spec * 98, 56 + sky * 160 + spec * 69];
}
function bake(parts, pitch) {
    const verts = [], tris = [];
    const cs = Math.cos(pitch), sn = Math.sin(pitch);
    function mesh(name, sign = 1, scale = 1, x = 0, y = 0, z = 0) {
        const array = (channel, n = 3) => read(name + '_MeshVertexData_a_' + channel, 1, n);
        const pos = array('Position'), norm = array('Normal'), color = array('Color', 4);
        const base = verts.length;
        if (pos.length !== norm.length || pos.length / 3 !== color.length / 4) throw new Error(name);
        for (let i = 0; i < pos.length; i += 3) {
            const px = x + pos[i] * scale, py = y + pos[i + 1] * scale, pz = z + pos[i + 2] * scale;
            const rgb = illuminate(norm[i + 1], norm[i] * cs + norm[i + 1] * sn, color, i / 3 * 4, py);
            verts.push([sign * pz, px * sn - py * cs, px * cs + py * sn, ...rgb]);
        }
        for (const n of read(name + '_MeshIndexData', 2, 3)) {
            if (n >= pos.length / 3) throw new Error('Index ' + name);
            tris.push(base + n);
        }
    }
    for (const part of parts) mesh(...part);
    const low = (k) => Math.min(...verts.map((v) => v[k]));
    const high = (k) => Math.max(...verts.map((v) => v[k]));
    const x0 = low(0), y0 = low(1), span = high(0) - x0;
    const ratio = (high(1) - y0) / span;
    const W = Math.min(80, Math.floor(240 / ratio)), H = Math.ceil(W * ratio);
    const SS = 5, w = W * SS, h = H * SS;
    const depth = new Float32Array(w * h).fill(-Infinity);
    const rgb = new Uint8ClampedArray(w * h * 3);
    for (const v of verts) {
        v[0] = (v[0] - x0) * w / span;
        v[1] = (v[1] - y0) * w / span;
    }
    // Orthographic rear view. Depth-test all faces, including mirrored
    // truck components. Bake once at 5x supersampling.
    for (let i = 0; i < tris.length; i += 3) {
        const a = verts[tris[i]], b = verts[tris[i + 1]], c = verts[tris[i + 2]];
        const bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1];
        const area = bx * cy - cx * by;
        if (Math.abs(area) < 1e-7) continue;
        const x1 = Math.min(w, Math.ceil(Math.max(a[0], b[0], c[0])));
        const y1 = Math.min(h, Math.ceil(Math.max(a[1], b[1], c[1])));
        const xStart = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
        for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y < y1; y++) {
            for (let x = xStart; x < x1; x++) {
                const rx = x + .5 - a[0], ry = y + .5 - a[1];
                const j = (rx * cy - ry * cx) / area, k = (bx * ry - by * rx) / area, q = 1 - j - k;
                if (q < 0 || j < 0 || k < 0) continue;
                const z = a[2] * q + b[2] * j + c[2] * k, p = y * w + x;
                if (z <= depth[p]) continue;
                depth[p] = z;
                for (let n = 0; n < 3; ++n) rgb[p * 3 + n] = q * a[n + 3] + j * b[n + 3] + k * c[n + 3];
            }
        }
    }
    const out = Buffer.alloc(2 + W * H * 4);
    out[0] = W; out[1] = H;
    for (let i = 0; i < W * H; ++i) {
        const start = (Math.floor(i / W) * w + i % W) * SS;
        let r = 0, g = 0, b = 0, count = 0;
        for (let j = 0; j < SS; ++j) for (let k = 0; k < SS; ++k) {
            const p = start + j * w + k;
            if (depth[p] === -Infinity) continue;
            r += rgb[p * 3]; g += rgb[p * 3 + 1]; b += rgb[p * 3 + 2]; count++;
        }
        if (!count) continue;
        const p = 2 + i * 4;
        out[p] = Math.round(r / count); out[p + 1] = Math.round(g / count);
        out[p + 2] = Math.round(b / count); out[p + 3] = Math.round(count * 255 / SS / SS);
    }
    return out;
}
const tires = (r, x, z) => [-1, 1].map((sign) => ['Tire', sign, r / .37, x, r, z]);
const output = Buffer.concat([Buffer.from('SHUDCAR1'),
    bake([['Sedan'], ...tires(.34, 1.48, .64)], .12),
    bake([['Van'], ...tires(.37, 1.54, .71)], .09),
    bake([['Truck_rear_L'], ['Truck_rear_M'], ['Truck_rear_L', -1], ...tires(.48, .33, .61)], .075),
    bake([['Bus'], ...tires(.45, 3.65, .76)], .055),
    bake([['Motorbike']], .1), bake([['Biker']], .1), bake([['Trailer']], .1)]);
fs.writeFileSync(process.argv[3] || path.join(__dirname, '../package/javascript/hud/vehicles.bin'), output);
