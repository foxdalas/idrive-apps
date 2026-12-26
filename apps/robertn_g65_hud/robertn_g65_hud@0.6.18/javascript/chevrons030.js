// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's eight bend chevron rasters (left and right; default, min,
// medium and maximum tightness), 85 x 35 RGBA each, shipped in the app's
// artwork as hud/chevrons030.bin, like shud030.bin and vehicles.bin.
// tools/bake-chevrons.js builds it from the eight PNGs. The file is pinned
// by its digest; if it is missing or fails validation, the app draws its
// own chevrons (context030.js).
//
// Format: "CHEV030" 0x01, then the eight rasters, rows top-down, in the
// order of SIDES x NAMES.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('CHEV030\u0001', 'latin1');
const W = 85, H = 35, SIDES = ['left', 'right'], NAMES = ['default', 'min', 'medium', 'maximum'];
const SIZE = MAGIC.length + SIDES.length * NAMES.length * W * H * 4;
const FILE = path.join(__dirname, 'hud/chevrons030.bin');
const DIGEST = 'e1249d3af8b4028fdbbe24221429bd27956103c685c044a2bea2a711c5d2ee30';

// The pack's rasters as { left: { default, min, medium, max }, right },
// or null when the bytes are not a complete pack. Each raster must have
// some coverage: an empty one would draw nothing for a bend.
function parse(buf) {
    if (!Buffer.isBuffer(buf) || buf.length !== SIZE || !buf.slice(0, MAGIC.length).equals(MAGIC)) return null;
    const out = {};
    let pos = MAGIC.length;
    for (const side of SIDES) {
        out[side] = {};
        for (const name of NAMES) {
            const d = Buffer.from(buf.slice(pos, pos + W * H * 4));
            pos += W * H * 4;
            let any = false;
            for (let i = 3; i < d.length && !any; i += 4) any = d[i] > 0;
            if (!any) return null;
            out[side][name === 'maximum' ? 'max' : name] = d;
        }
    }
    return out;
}

function build(rasters) {
    const parts = [MAGIC];
    for (const side of SIDES) for (const name of NAMES) {
        const d = rasters[side][name === 'maximum' ? 'max' : name];
        if (!d || d.length !== W * H * 4) throw new Error('chevron ' + side + ' ' + name + ': need ' + W + 'x' + H + ' RGBA');
        parts.push(Buffer.from(d));
    }
    return Buffer.concat(parts);
}

// { pack, file } or { pack: null, status }: 'absent' when no file exists,
// 'invalid <file>' when one exists but is not a valid pack. The packaged
// file must match DIGEST; other files (tests) need only parse unless a
// digest is given.
function load(files, digest) {
    const list = files || [FILE];
    if (!files) digest = DIGEST;
    for (const file of list) {
        let buf;
        try { buf = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') continue; return { pack: null, status: 'invalid ' + file }; }
        const pinned = !!digest && crypto.createHash('sha256').update(buf).digest('hex') !== digest;
        const pack = !pinned && parse(buf);
        return pack ? { pack, file } : { pack: null, status: 'invalid ' + file };
    }
    return { pack: null, status: 'absent' };
}

module.exports = { parse, build, load, W, H, SIDES, NAMES, SIZE, FILE, DIGEST };
