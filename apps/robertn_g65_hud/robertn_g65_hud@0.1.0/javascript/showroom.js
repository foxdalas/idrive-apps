// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// Centre display only. One cached image at a time. No connection to the
// projection client and no sample inputs in the car signal pipeline.
const rec = require('./kit/record');
const { Canvas } = require('./kit/canvas');
const { decodeLanes } = require('./nav');
const glass = require('./glass');
const IMAGE = 0x47363501;
const SCENES = ['Guidance', 'Speed', 'Cruise', 'Coach', 'Emergency'];
const lanes = decodeLanes({ rows: [{ recommendedCarPositionLaneIndex: 2, lanes: [
    { otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] },
    { isHighlighted: true, directionsToFollow: ['RIGHT'] }
] }] });
function draw(art, scene, get) {
    const miles = get('units') === 'us';
    const model = { verified: true, fresh: true, marker: get('positionMarker'), showSpeed: true,
        indicated: miles ? 29 : 48, miles, sign: 'PrimaryECE', signValue: miles ? 30 : 50, accent: get('accent') };
    switch (scene) {
        case 'Guidance': {
            const m = { kind: 'turn', dir: 'RIGHT', road: 'First Street', dist: miles ? '500' : '150', unit: miles ? 'ft' : 'm' };
            const row = get('lanes') && art.lanes(lanes);
            model.maneuver = Buffer.concat([art.turn(m, get('street')), row || Buffer.alloc(320 * 44 * 4)]);
            break;
        }
        case 'Cruise':
            model.sign = 'SecondaryECE';
            model.target = model.signValue;
            model.assist = 'CruiseSpeed';
            break;
        case 'Coach': model.coach = 'Active'; break;
        case 'Emergency': model.severity = 'PreWarning2'; break;
        case 'Speed': break;
        default: throw new Error('Invalid preview');
    }
    return glass.viewport(model);
}

let last;
function image(art, scene, get) {
    const key = [scene, get('accent'), get('units'), get('positionMarker'), get('lanes'), get('street')].join('|');
    if (key !== last) {
        const pixels = draw(art, scene, get);
        if (!pixels) throw new Error('Invalid preview inputs');
        // IMAGE expects opaque pixels. Blend before upload so the horizon
        // and glyph coverage survive both native and JS playback.
        const panel = new Canvas(800, 240);
        panel.gradientRect(0, 0, 800, 240, [[0, '#14243a'], [0.5, '#0b1524'], [1, '#04080f']]);
        panel.blit({ w: 800, h: 240, d: pixels }, 0, 0);
        rec.setImage(IMAGE, 800, 240, Buffer.from(panel.d));
        last = key;
    }
    return IMAGE;
}
module.exports = { SCENES, image, draw };
