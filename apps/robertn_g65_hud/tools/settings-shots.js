// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Screenshots of the settings page: the real page module against the
// test's fake mgu-render, its frames drawn by the host rasteriser
// (test/settings_raster.js), under the HMI's title bar as on the car.
//
//     node tools/settings-shots.js [out dir]   (default docs/media/settings)
//
// Developer tool, not in the unit package.
const fs = require('fs');
const path = require('path');
const { Canvas } = require('../package/javascript/kit/canvas');
const Faces = require('../package/javascript/settings/faces');
const { Ops } = require('../package/javascript/settings/ops');
const { setup, toFront } = require('../test/settings_harness');
const { rasterise } = require('../test/settings_raster');

const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'media', 'settings'));
fs.mkdirSync(out, { recursive: true });

// The HMI's title bar (0..88) and its back arrow, as a stand-in for
// the stock HMI drawing around the page.
function chrome(page, res) {
    const { faces, atlas } = Faces.load();
    const ops = new Ops();
    ops.rect(0, 0, 1920, 88, '#000000');
    ops.rect(0, 87, 1920, 1, '#9db6d7', 0.12);
    Faces.text(ops, 1, faces.title, 'G65 HUD', 120, 58, '#ffffff');
    Faces.text(ops, 1, faces.label, '14:32', 1872, 56, '#c9d6e8', { align: 'right' });
    res.atlases.set(1, atlas);
    const bar = rasterise(ops.bytes(), 1920, 88, res);
    const cv = new Canvas(1920, 720);
    cv.copyRows(bar, 0, 0);
    cv.copyRows(page, 0, 88);
    // the HMI's back arrow over the page's left edge
    cv.line(52, 88 + 48, 40, 88 + 60, 3, [157, 182, 215, 255]).line(40, 88 + 60, 52, 88 + 72, 3, [157, 182, 215, 255]);
    return cv;
}

async function main() {
    // The running HUD as the page sees it: none first (the example),
    // then a live left turn with its lanes and a call.
    let hud = null;
    const h = await setup({ hud: () => hud });
    const { page, server } = h;
    page.visible(true);
    await h.until(() => server.client.frames > 0, 'first frame');
    await toFront(h);
    const save = async (name) => {
        const frame = await h.still();
        const cv = chrome(h.shot(frame), server.client.res);
        fs.writeFileSync(path.join(out, name + '.png'), cv.png(9));
        console.log(path.join(out, name + '.png'));
    };
    const groups = ['display', 'navigation', 'lanes', 'road', 'calls', 'look', 'about'];
    for (let g = 0; g < groups.length; ++g) {
        page._focus(g, 0);
        if (groups[g] === 'about') page.status('Ready, waiting for a turn');
        await save((g + 1) + '-' + groups[g]);
    }
    // The Personal theme and its colours: the light in the preview too.
    const tokens = require('../package/javascript/tokens030');
    tokens.use('personal06');
    h.settings.set('theme', 'personal');
    h.settings.set('themeColour', 'personal06');
    page._focus(5, 1);
    await save('14-colours-personal');
    tokens.use('efficient');
    h.settings.set('theme', 'efficient');
    // focus on a lower row, a switched-off master and a dimmed dependency
    page._focus(2, 2);
    h.settings.set('lanes', false);
    await save('15-lanes-off-focus-next-junction');
    h.settings.set('lanes', true);
    page._focus(1, 0);
    h.settings.set('navDirections', 'near');
    await save('8-navigation-near-turns');
    h.settings.set('navDirections', 'route');
    page._focus(3, 0);
    h.settings.set('roadView', true);
    await save('9-road-view-on');
    h.settings.set('roadView', false);
    page._focus(4, 1);
    page._activate();
    await save('10-calls-preview');
    page._activate();
    page._focus(0, 0);
    h.settings.set('projection', false);
    await save('11-hud-off');
    h.settings.set('projection', true);
    // live guidance
    const { decodeLanes } = require('../package/javascript/nav');
    hud = { programme: { state: 'turn', turn: { kind: 'turn', dir: 'LEFT', dist: '1.2', unit: 'km', road: 'Leopoldstrasse',
        lanes: decodeLanes({ rows: [{ recommendedCarPositionLaneIndex: 0, lanes: [{ isHighlighted: true, directionsToFollow: ['LEFT'] },
            { otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['RIGHT'] }] }] }) } },
        calls: { card: () => ({ kind: 'call', state: 'active', label: 'Anna Berger', seconds: 83 }) } };
    page._focus(4, 0);
    page.previewState.at = 0;
    page._updatePreview(true);
    await save('13-live-guidance-and-call');
    hud = null;
    page._updatePreview(true);
    // a toggle mid-way: the frame 90 ms into the switch's motion
    page._focus(0, 2);
    await h.still();
    h.settings.set('motion', false);
    h.clock.now += 90;
    page._invalidate();
    if (page.inflight) server.tick();
    const n = server.client.frames;
    await h.until(() => server.client.frames > n, 'motion frame');
    fs.writeFileSync(path.join(out, '12-toggle-in-motion.png'), chrome(h.shot(), server.client.res).png(9));
    console.log(path.join(out, '12-toggle-in-motion.png'));
    await h.close();
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
