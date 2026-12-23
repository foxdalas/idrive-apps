// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's dock band: the G65 mask in the theme's dock colour, inside
// our own region above KOMBI's speed and limit sign, pre-rendered once,
// following the turn layer.
const assert = require('assert');
const motion = require('../package/javascript/motion030');
const { DOCK, band, coverage } = require('../package/javascript/dock030');
const { palette } = require('../package/javascript/art030');
const { ROW } = require('../package/javascript/context030');
const { harness } = require('./harness');

assert.deepStrictEqual([DOCK.x, DOCK.y, DOCK.w, DOCK.h, DOCK.z, DOCK.hud_instruction], [0, 236, 800, 40, -1, 1]);
assert.strictEqual(DOCK.y, require('../package/javascript/frame030').G65_FRAME.y + 190, 'G65 y 190 in the frame at y 46');
assert(DOCK.y + DOCK.h <= 286, 'clear of the KOMBI speed area');
assert.strictEqual(ROW.y + 1 - DOCK.y, 8, 'its top 8 px above the lanes, as in the G65 (236 vs 244)');
const m = coverage();
let peak = 0, low = 0;
for (let y = 0; y < DOCK.h; ++y) for (let x = 0; x < DOCK.w; ++x) {
    const a = m[y * DOCK.w + x];
    if (y < 5) peak = Math.max(peak, a); else if (y > 30) low = Math.max(low, a);
}
assert(peak > 100 && low < 10, 'brightest at the top, fading down: ' + peak + '/' + low);
const px = band([109, 146, 255]);
assert.strictEqual(px.length, DOCK.w * DOCK.h * 4);
assert.strictEqual(band([109, 146, 255]), px, 'pre-rendered once per colour');
for (let i = 0; i < px.length; i += 4) if (px[i + 3]) { assert.deepStrictEqual([px[i], px[i + 1], px[i + 2]], [109, 146, 255]); break; }
assert.strictEqual(palette.personal01.toLowerCase(), '#6d92ff', 'the G65 dock colour of personal01');

const h = harness({ roadView: false, motion: true });
h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'First Street', routeEpoch: 1, src: 'events', uid: 2 };
h.tick();
const dock = h.hud.pictures.get('dock'), turn = h.hud.pictures.get('turn');
assert(dock && turn, 'a dock with the turn');
const opts = h.images.get(dock.ref);
assert.deepStrictEqual([opts.x, opts.y, opts.w, opts.h, opts.z, opts.hud_instruction], [0, 236, 800, 40, -1, 1]);
assert.strictEqual(DOCK.y, require('../package/javascript/frame030').G65_FRAME.y + 190, 'G65 y 190 in the frame at y 46');
const writes = () => h.ops.filter((o) => o[0] === 'pixels' && o[1] === dock.ref).length;
for (let i = 0; i < 20; ++i) h.tick();
assert.strictEqual(writes(), 1, 'drawn once');
// SHUD's setVisible jumps to its target: no fade, while the turn enters.
const fades = h.ops.filter((o) => o[0] === 'opacity' && o[1] === dock.ref).map((o) => o[2]);
assert(fades.every((v) => v === 1 || v === motion.MIN), 'no fade: ' + fades.join());
assert(h.ops.some((o) => o[0] === 'opacity' && o[1] === turn.ref && o[2] > 0 && o[2] < 1), 'the turn itself fades in');
assert.strictEqual(dock.alpha, 1);
h.nav.show = null;
for (let i = 0; i < 60; ++i) h.tick();
assert(!h.hud.pictures.has('dock'), 'goes with the turn');
assert(h.ops.some((o) => o[0] === 'drop' && o[1] === dock.ref));
h.ctx.cleanup();
console.log('PASS dock band: G65 mask in the dock colour at G65 y=190 (slot 236), clear of the KOMBI speed, drawn once, with the turn');
