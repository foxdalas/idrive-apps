// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// Centre display only. One cached image at a time. No connection to the
// projection client and no sample inputs in the car signal pipeline.
const rec = require('./kit/record');
const { Canvas } = require('./kit/canvas');
const { decodeLanes } = require('./nav');
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip } = require('./context030');
const IMAGE = 0x47363501;
const SCENES = ['Turn', 'Roundabout', 'Road', 'Camera', 'Section'];
const lanes = decodeLanes({ rows: [{ recommendedCarPositionLaneIndex: 2, lanes: [
    { otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] },
    { isHighlighted: true, directionsToFollow: ['RIGHT'] }
] }] });
function example(scene, miles) {
    const turn = { kind: 'turn', dir: 'RIGHT', road: 'First Street', dist: miles ? '500' : '150', unit: miles ? 'ft' : 'm' };
    const road = { width: 3.5, cars: [{ kind: 'car', x: 23, width: 1.9 }] };
    switch (scene) {
        case 'Turn': return { turn, lanes };
        case 'Roundabout': return { turn: Object.assign(turn, { kind: 'roundabout', exit: 2, exitAngle: 125,
            side: 'right', road: 'Via Júlia' }) };
        case 'Road': return { road, turn: Object.assign(turn, { dir: 'STRAIGHT_ON', dist: '1.0', unit: miles ? 'mi' : 'km' }) };
        case 'Camera': return { turn, panel: { kind: 'single', dist: miles ? '800' : '250', unit: miles ? 'ft' : 'm' } };
        case 'Section': return { panel: { kind: 'section', dist: miles ? '900' : '300', unit: miles ? 'ft' : 'm' } };
        default: throw new Error('Invalid preview');
    }
}

function compose(art, model, get) {
    const { turn, road, panel } = model;
    const cv = new Canvas(800, 240);
    const copy = (r, pixels) => cv.blit({ w: r.w, h: r.h, d: pixels }, r.x, r.y - 42);
    const row = turn && get('lanes') && laneStrip(art, model.lanes);
    if (turn) copy(TURN, art.turn(turn, get('street')));
    if (road || panel) copy(turn ? COMPANION : SOLO, context(art, layout(road, panel)));
    if (row) copy(ROW, row);
    return Buffer.from(cv.d);
}

function draw(art, scene, get) {
    return compose(art, example(scene, get('units') === 'us'), get);
}

let last;
function image(art, scene, get) {
    const key = [scene, get('units'), get('lanes'), get('street')].join('|');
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
module.exports = { SCENES, image, draw, example, compose };
