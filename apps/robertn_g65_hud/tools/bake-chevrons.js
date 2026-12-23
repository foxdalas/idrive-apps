#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Build the chevron pack from a local copy of SlopeHud's eight
// chevron PNGs (chevron_<left|right>_<default|min|medium|maximum>.png,
// 85 x 35, 8-bit RGBA, not interlaced):
//
//   node tools/bake-chevrons.js <png-dir> <output-file>
//
// The app ships the result as package/javascript/hud/chevrons030.bin;
// update DIGEST in chevrons030.js when it is rebuilt.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Chevrons = require('../package/javascript/chevrons030');

// A minimal decoder for 8-bit RGBA, non-interlaced PNGs.
function decodePng(buf) {
    if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
    let pos = 8, w = 0, h = 0;
    const idat = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8);
        const data = buf.slice(pos + 8, pos + 8 + len);
        if (type === 'IHDR') {
            w = data.readUInt32BE(0); h = data.readUInt32BE(4);
            if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error('need 8-bit RGBA, not interlaced');
        } else if (type === 'IDAT') idat.push(data);
        else if (type === 'IEND') break;
        pos += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * 4, out = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; ++y) {
        const f = raw[y * (stride + 1)], line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; ++x) {
            const a = x >= 4 ? out[y * stride + x - 4] : 0, b = y ? out[(y - 1) * stride + x] : 0,
                c = x >= 4 && y ? out[(y - 1) * stride + x - 4] : 0;
            let v = line[x];
            if (f === 1) v += a;
            else if (f === 2) v += b;
            else if (f === 3) v += (a + b) >> 1;
            else if (f === 4) {
                const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
                v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            } else if (f !== 0) throw new Error('bad filter ' + f);
            out[y * stride + x] = v & 255;
        }
    }
    return { w, h, d: out };
}

function bake(dir) {
    const rasters = {};
    for (const side of Chevrons.SIDES) {
        rasters[side] = {};
        for (const name of Chevrons.NAMES) {
            const img = decodePng(fs.readFileSync(path.join(dir, 'chevron_' + side + '_' + name + '.png')));
            if (img.w !== Chevrons.W || img.h !== Chevrons.H) throw new Error(side + ' ' + name + ': ' + img.w + 'x' + img.h);
            rasters[side][name === 'maximum' ? 'max' : name] = img.d;
        }
    }
    const pack = Chevrons.build(rasters);
    if (!Chevrons.parse(pack)) throw new Error('an empty chevron raster');
    return pack;
}

if (require.main === module) {
    if (process.argv.length !== 4) {
        console.error('usage: node tools/bake-chevrons.js <png-dir> <output-file>');
        process.exit(2);
    }
    fs.writeFileSync(process.argv[3], bake(process.argv[2]));
    console.log('wrote ' + process.argv[3] + ' (' + Chevrons.SIZE + ' bytes)');
}
module.exports = { decodePng, bake };
