// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A recording of the settings page's motion: the frames the page sends at
// 30 frames a second through a focus move, a switch, a group change and
// a choice, drawn by the host rasteriser (as tools/settings-shots.js) and
// put together with ImageMagick.
//
//     node tools/settings-motion.js [out.gif]   (default docs/media/settings/motion.gif)
//
// Developer tool, not in the unit package. Needs `magick` on the host.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { setup } = require('../test/settings_harness');

const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'media', 'settings', 'motion.gif'));
const STEP = 33;

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-motion-'));
    const h = await setup();
    const { page, server } = h;
    page.visible(true);
    server.state(null, { front: 1 });
    await h.until(() => server.client.frames > 0 && page.front, 'shown');
    let n = 0;
    const frame = async () => {
        page._invalidate();
        if (page.inflight) server.tick();
        const k = server.client.frames;
        await h.until(() => server.client.frames > k, 'frame');
        fs.writeFileSync(path.join(dir, String(n++).padStart(4, '0') + '.png'), h.shot().png(1));
    };
    const hold = async (ms) => { for (let t = 0; t < ms; t += STEP) { h.clock.now += STEP; await frame(); } };
    await h.still();
    await hold(400);
    page._move(1);                 // turn: the focus glides down
    await hold(500);
    page._activate();              // press: the switch slides off
    await hold(500);
    page._tilt(1);                 // tilt: the next group rises in
    await hold(600);
    page._activate();              // press on Turn guidance: the next option
    await hold(700);
    page._move(2);
    await hold(500);
    page._focus(0, 1);
    page._activate();              // back to Display, the switch on again
    await hold(700);
    await h.close();
    cp.execFileSync('magick', ['-delay', String(Math.round(STEP / 10)), '-loop', '0', path.join(dir, '*.png'),
        '-resize', '50%', '-layers', 'Optimize', out]);
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(out, n + ' frames');
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
