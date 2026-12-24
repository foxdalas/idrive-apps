// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Visual parity of our 3D scene with reference captures of the G65 scene
// (tools/parity3d.js). With a headless Chromium it renders our scene from
// each reference state's inputs (test/parity3d/<n>.json) and checks it
// against numbers taken from the reference pictures (targets.json: the lit
// box, a 40 px mean-colour fingerprint, and how many pixels each control
// changes). With G65_PARITY_DIR naming the reference pictures it also
// compares every pixel.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const preview = require('../tools/preview3d');
const P = require('../tools/parity3d');

const DIR = path.join(__dirname, 'parity3d');
const T = JSON.parse(fs.readFileSync(path.join(DIR, 'targets.json'), 'utf8'));
// Tolerances: lit box edges in pixels, fingerprint per channel (0-255),
// control pixel counts as a fraction, and with the pictures the mean
// absolute error and the share of pixels off by more than P.OVER.
const BOX = 2, TILES = 8, CONTROL = 0.05;
const MAE = { 1: 1.5, 2: 1.0, 3: 1.25, 4: 3.0, 5: 1.25 }, OVER = { 1: 0.03, 2: 0.02, 3: 0.025, 4: 0.06, 5: 0.025 };

// The inputs map onto our scene without a renderer.
const ops = P.scene(JSON.parse(fs.readFileSync(path.join(DIR, '5.json'), 'utf8')));
assert.ok(ops.length > 0, 'state 5 sends a scene');
assert.deepStrictEqual(Object.keys(T.states), P.STATES);

if (preview.chrome()) {
    const ours = {};
    for (const n of P.STATES) {
        ours[n] = P.run(DIR, n);
        const m = P.metrics(ours[n], ours[n]), want = T.states[n].bbox;
        m.ours.forEach((v, k) => assert.ok(Math.abs(v - want[k]) <= BOX, 'state ' + n + ' lit box ' + m.ours + ' vs ' + want));
        const d = P.tileDiff(P.tiles(ours[n]), T.states[n].tiles);
        assert.ok(d <= TILES, 'state ' + n + ' fingerprint off by ' + d);
    }
    const controls = {};
    for (const c of Object.keys(P.CONTROLS)) {
        controls[c] = P.run(DIR, '2', P.CONTROLS[c]);
        const n = P.changed(ours['2'], controls[c]), want = T.controls[c].changed;
        assert.ok(Math.abs(n - want) <= want * CONTROL, c + ' changes ' + n + ' pixels, the reference ' + want);
    }
    const ref = process.env.G65_PARITY_DIR;
    if (ref) {
        for (const n of P.STATES) {
            const m = P.metrics(ours[n], P.readPng(path.join(ref, n + '.png')));
            assert.ok(m.mae <= MAE[n] && m.over <= OVER[n], 'state ' + n + ': MAE ' + m.mae.toFixed(2) + ', over ' + (m.over * 100).toFixed(1) + '%');
        }
        for (const c of Object.keys(P.CONTROLS)) {
            const m = P.metrics(controls[c], P.readPng(path.join(ref, 'controls', c + '.png')));
            assert.ok(m.mae <= MAE[2] && m.over <= OVER[2], c + ': MAE ' + m.mae.toFixed(2));
        }
    } else console.log('scene3d_parity: G65_PARITY_DIR not set, pixel comparison skipped');
} else console.log('scene3d_parity: no headless Chromium, renders skipped');
console.log('done');
