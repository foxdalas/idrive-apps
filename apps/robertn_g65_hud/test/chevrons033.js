// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's own chevron rasters for the four tightness levels, shipped
// in hud/chevrons030.bin. The packaged file, then synthetic 85 x 35
// fixtures for the selection and the fallback to our own art.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Chevrons = require('../package/javascript/chevrons030');
const { Art030 } = require('../package/javascript/art030');
const { bendRaster, smallBend, context, layout, SOLO } = require('../package/javascript/context030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { bake, decodePng } = require('../tools/bake-chevrons');

// The packaged artwork: pinned, eight distinct rasters, opaque area
// [9,76) x [5,31) as in the G65.
{
    const art = new Art030();
    assert(art.chevrons, 'the packaged chevrons load: ' + art.chevronSource);
    assert.strictEqual(require('crypto').createHash('sha256').update(fs.readFileSync(Chevrons.FILE)).digest('hex'), Chevrons.DIGEST);
    const seen = new Set();
    for (const side of Chevrons.SIDES) for (const t of ['default', 'min', 'medium', 'max']) {
        const d = bendRaster(art, side, t);
        assert.strictEqual(d, art.chevrons[side][t], side + ' ' + t + ': the packaged raster');
        let x0 = 85, x1 = 0, y0 = 35, y1 = 0;
        for (let y = 0; y < 35; ++y) for (let x = 0; x < 85; ++x) if (d[(y * 85 + x) * 4 + 3]) {
            x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
        }
        assert.deepStrictEqual([x0, x1, y0, y1], [9, 76, 5, 31], side + ' ' + t);
        seen.add(d.toString('base64'));
    }
    assert.strictEqual(seen.size, 8, 'eight different rasters');
    // A changed byte fails the digest: our own art.
    const copy = path.join(os.tmpdir(), 'chev-pinned-' + process.pid + '.bin');
    const bytes = fs.readFileSync(Chevrons.FILE);
    bytes[100] ^= 1;
    fs.writeFileSync(copy, bytes);
    assert(Chevrons.parse(bytes), 'still a well-formed pack');
    assert.strictEqual(Chevrons.load([copy], Chevrons.DIGEST).pack, null, 'a changed byte fails the digest');
    assert(Chevrons.load([Chevrons.FILE], Chevrons.DIGEST).pack);
    fs.unlinkSync(copy);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chev-'));
// Each fixture: a filled block whose width and colour code side and name.
const colour = { left: [255, 0, 0], right: [0, 0, 255] };
const names = ['default', 'min', 'medium', 'maximum'];
const fixture = (side, name) => {
    const cv = new Canvas(85, 35), k = names.indexOf(name);
    cv.fillRect(9, 5, 20 + 10 * k, 26, colour[side].concat(255));
    return cv;
};
for (const side of Chevrons.SIDES) for (const name of names)
    fs.writeFileSync(path.join(dir, 'chevron_' + side + '_' + name + '.png'), fixture(side, name).png());
const decoded = decodePng(fs.readFileSync(path.join(dir, 'chevron_left_min.png')));
assert(decoded.w === 85 && decoded.h === 35 && decoded.d.equals(Buffer.from(fixture('left', 'min').d)), 'PNG decoded');
const file = path.join(dir, 'chevrons030.bin');
fs.writeFileSync(file, bake(dir));
assert.strictEqual(fs.statSync(file).size, Chevrons.SIZE);

const width = (d, w) => { let n = 0; for (let x = 0; x < w; ++x) if (d[(15 * w + x) * 4 + 3]) n++; return n; };
const art = new Art030(null, null, [file]);
assert(art.chevrons, 'pack loaded');
const tightness = { default: 'default', min: 'min', medium: 'medium', max: 'maximum' };
for (const side of Chevrons.SIDES) for (const t of Object.keys(tightness)) {
    const d = bendRaster(art, side, t);
    assert.strictEqual(width(d, 85), 20 + 10 * names.indexOf(tightness[t]), side + ' ' + t + ': its own raster');
    assert.deepStrictEqual(Array.from(d.slice((15 * 85 + 10) * 4, (15 * 85 + 10) * 4 + 3)), colour[side], side + ' ' + t + ': its side');
    // The S-bend's 3/5 version is filtered from the same raster.
    const s = smallBend(art, side, t);
    assert(Math.abs(width(s, 51) - (20 + 10 * names.indexOf(tightness[t])) * .6) <= 1.5, side + ' ' + t + ' small');
}
assert.strictEqual(bendRaster(art, 'left', 'unknown'), art.chevrons.left.default, 'an unknown tightness: default');
// On the HUD picture: a tighter bend shows the pack's wider fixture.
const pic = (a, t) => context(a, layout(null, { kind: 'curve', side: 'right', range: 120, dist: '120', unit: 'm', tightness: t }, true));
const blue = (px) => { let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200 && px[i + 2] > 200 && px[i] < 60) n++; return n; };
assert(blue(pic(art, 'max')) > blue(pic(art, 'min')), 'context picture uses the raster for the tightness');

// Fallback: no pack, or an invalid one, keeps our own squeezed art.
const own = new Art030(null, null, [path.join(dir, 'missing.bin')]);
assert.strictEqual(own.chevrons, null);
assert.strictEqual(own.chevronSource, 'absent');
assert(width(bendRaster(own, 'left', 'max'), 85) < width(bendRaster(own, 'left', 'default'), 85), 'own art squeezed');
assert(bendRaster(own, 'left', 'default').equals(bendRaster(null, 'left', 'default')));
const bad = path.join(dir, 'bad.bin');
fs.writeFileSync(bad, Buffer.alloc(Chevrons.SIZE));
const invalid = new Art030(null, null, [bad, file]);
assert(invalid.chevrons === null && invalid.chevronSource === 'invalid ' + bad, 'an invalid pack is not skipped for another');
const empty = Buffer.from(fs.readFileSync(file));
empty.fill(0, 8, 8 + 85 * 35 * 4);
assert.strictEqual(Chevrons.parse(empty), null, 'an empty raster rejects the pack');
assert.notStrictEqual(blue(pic(own, 'max')), blue(pic(art, 'max')));
assert.strictEqual(SOLO.h, 80);
fs.rmSync(dir, { recursive: true, force: true });
console.log('PASS chevron pack: the exact raster per tightness and side, filtered small versions, own art without a pack');
