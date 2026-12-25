// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A recording of the 2D overlays' motion as the app sends it: a drive past
// two turns through the real projection and overlay030.js, drawn by the
// tests' stand-in for the renderer (test/overlay_glass.js) and put together
// with ImageMagick. The 3D road is not in it (tools/preview3d.js).
//
//     node tools/overlay-film.js [out.gif]   (default docs/media/hud/overlay.gif)
//
// Developer tool, not in the unit package. Needs `magick` on the host.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { Canvas } = require('../package/javascript/kit/canvas');
const { harness } = require('../test/harness');
const { Glass } = require('../test/overlay_glass');

const STEP = 40, TOP = 46, HEIGHT = 240;
const lane = (dir, on) => ({ follow: on ? dir : 'NONE', others: on ? [] : [dir], hi: !!on });
const turn = (uid, dir, dist, road, more) => Object.assign({ kind: 'turn', dir, dist, unit: 'm', road, routeEpoch: 1, src: 'events', uid }, more);
const row = (ccp, bar) => ({ lanes: [lane('LEFT'), lane('STRAIGHT_ON'), lane('RIGHT'), lane('RIGHT', true)], rec: 3, ccp, bar });
const bend = (range) => ({ kind: 'curve', side: 'left', range, dist: String(range), unit: 'm' });
// [ms, the turn, the bend]: held until the next line.
function drive() {
    const next = (dist) => turn(6, 'LEFT', dist, 'Harbour Road');
    const first = (dist, lanes) => turn(5, 'RIGHT', dist, 'First Street', { then: next('450'), lanes });
    return [
        [0, null, null],
        [400, turn(5, 'RIGHT', '900', 'First Street'), null],                    // comes in
        [1800, turn(5, 'RIGHT', '800', 'First Street'), bend(120)],              // a bend first
        [3400, turn(5, 'RIGHT', '700', 'First Street'), null],
        [4300, first('300', row(1, 1)), null],                                   // the lanes and the turn after it
        [7300, first('200', row(2, .7)), null],                                  // the car changes lane
        [10300, first('100', row(3, .3)), null],                                 // and is where it should be
        [13300, next('450'), null],                                              // past it: the next one takes over
        [15000, null, null],
        [16000, null, null]
    ];
}
function film(out) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-overlay-'));
    const h = harness({ roadView: false, motion: true });
    const glass = new Glass(h.client, () => h.clock.now);
    const steps = drive(), start = h.clock.now;
    let n = 0, at = -1;
    try {
        for (let t = 0; t < steps[steps.length - 1][0]; t += STEP) {
            while (at + 1 < steps.length && steps[at + 1][0] <= t) {
                [, h.nav.show, h.nav.curve] = steps[++at];
            }
            h.clock.now = start + t;
            h.tick(0);
            glass.answer();
            const slot = new Canvas(800, 480), frame = new Canvas(800, HEIGHT + 16);
            slot.fillRect(0, 0, 800, 480, [18, 24, 32, 255]);
            glass.draw(slot, h.clock.now);
            frame.blit(slot, 0, -TOP);
            fs.writeFileSync(path.join(dir, String(n++).padStart(4, '0') + '.png'), frame.png(1));
        }
        cp.execFileSync('magick', ['-delay', String(STEP / 10), '-loop', '0', path.join(dir, '*.png'), '-layers', 'Optimize', out]);
    } finally {
        h.ctx.cleanup();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    return n;
}
module.exports = { film };
if (require.main === module) {
    const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'media', 'hud', 'overlay.gif'));
    console.log(out, film(out) + ' frames');
}
