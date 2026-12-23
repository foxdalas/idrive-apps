// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's legibility halo: soft black behind our context panels
// (80 px) and the chevrons (52 px), baked into the pictures once. The G65
// manoeuvre panels carry their own background instead.
const assert = require('assert');
const { halo, PANEL, CHEVRONS } = require('../package/javascript/halo030');
const { Art030 } = require('../package/javascript/art030');
const { context, layout, SOLO } = require('../package/javascript/context030');
const { harness } = require('./harness');

assert.deepStrictEqual([PANEL, CHEVRONS], [80, 52]);
const box = (d, w, h, min) => {
    let l = w, t = h, r = 0, b = 0;
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) if (d[(y * w + x) * 4 + 3] > (min || 0)) {
        l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
    }
    return [l, t, r, b];
};
const art = new Art030();
const { Canvas } = require('../package/javascript/kit/canvas');
const text = new Canvas(320, 96);
art.line(text, '300 m', 82, 42, 221);
art.line(text, 'First Street', 82, 70, 221);
const raw = Buffer.from(text.d.buffer, text.d.byteOffset, text.d.byteLength);
const lit = halo(raw, 320, 96, PANEL);
assert.deepStrictEqual(box(lit, 320, 96), box(raw, 320, 96), 'the extent is unchanged');
let added = 0, kept = true;
for (let i = 3; i < raw.length; i += 4) {
    if (lit[i] > raw[i]) { added++; assert(lit[i - 1] <= raw[i - 1] && lit[i - 3] <= raw[i - 3], 'the halo is dark'); }
    if (raw[i] === 255 && !raw.slice(i - 3, i + 1).equals(lit.slice(i - 3, i + 1))) kept = false;
}
assert(added > 5000, 'a halo behind the panel: ' + added);
assert(kept, 'opaque content is untouched');
assert(halo(Buffer.alloc(16), 2, 2, 80).equals(Buffer.alloc(16)), 'nothing, no halo');
// A smaller size reaches less far.
const reach = (size) => { const d = halo(raw, 320, 96, size); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > raw[i] + 8) n++; return n; };
assert(reach(CHEVRONS) < reach(PANEL));
// The chevrons and the camera panel carry it; a fading bend fades it.
const bend = { kind: 'curve', side: 'left', range: 120, dist: '120', unit: 'm' };
const dark = (px) => { let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 20 && px[i] + px[i + 1] + px[i + 2] < 60) n++; return n; };
const plain = context(art, layout(null, bend, true));
assert(dark(plain) > 1500, 'halo behind the chevrons');
const half = context(art, Object.assign(layout(null, bend, true), { bendAlpha: .5 }));
assert(dark(half) < dark(plain));
assert(dark(context(art, layout(null, { kind: 'single', dist: '300', unit: 'm' }, true))) > 1000, 'behind a camera panel');
assert.deepStrictEqual(box(plain, SOLO.w, SOLO.h).map((v) => v >= 1), [true, true, true, true]);

// On the HUD: the turn layer gets the G65 panels (no halo), drawn once per still.
{
    const h = harness({ roadView: false, motion: false });
    h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'First Street', routeEpoch: 1, src: 'events', uid: 2 };
    h.tick();
    assert(h.last('turn').equals(art.turn(h.hud.programme.turn, true)));
    const writes = h.ops.filter((o) => o[0] === 'pixels').length;
    for (let i = 0; i < 5; ++i) h.tick();
    assert.strictEqual(h.ops.filter((o) => o[0] === 'pixels').length, writes, 'no per-frame cost');
    h.ctx.cleanup();
}
console.log('PASS legibility halo: 80 px behind context panels, 52 px behind chevrons, inside the extent, baked once; none on the G65 panels');
