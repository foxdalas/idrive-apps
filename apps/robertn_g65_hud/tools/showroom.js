// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Fixtures for the offline scene browser only.
const { Canvas } = require('../package/javascript/kit/canvas');
const { decodeLanes } = require('../package/javascript/nav');
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip } = require('../package/javascript/context030');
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
    // The whole 800 x 480 slot, in slot coordinates.
    const cv = new Canvas(800, 480);
    const copy = (r, pixels) => cv.blit({ w: r.w, h: r.h, d: pixels }, r.x, r.y);
    const row = turn && get('lanes') && laneStrip(art, model.lanes);
    if (turn) copy(TURN, art.turn(turn, get('street')));
    if (road || panel) copy(turn ? COMPANION : SOLO, context(art, layout(road, panel, get('roadView'))));
    if (row) copy(ROW, row);
    // The G65 dock band behind a turn, in the default theme's colour.
    if (turn) {
        const Dock = require('../package/javascript/dock030');
        const { token } = require('../package/javascript/tokens030');
        const band = Dock.band(token('surface_dock_defaultone').slice(0, 3)), D = Dock.DOCK;
        const under = new Canvas(800, 480);
        under.blit({ w: D.w, h: D.h, d: band }, D.x, D.y);
        under.blit({ w: 800, h: 480, d: cv.d }, 0, 0);
        return Buffer.from(under.d);
    }
    return Buffer.from(cv.d);
}

module.exports = { SCENES, example, compose };
