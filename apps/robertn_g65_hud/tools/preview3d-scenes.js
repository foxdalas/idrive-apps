// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The scenes tools/preview3d.js draws (APPROXIMATE previews).
const { Scene3D } = require('../package/javascript/scene3d/scene');
const road = require('../package/javascript/scene3d/road');
const anim = require('../package/javascript/scene3d/anim');
const camera = require('../package/javascript/scene3d/camera');
const { recorder, render } = require('./preview3d');

function staticRoad(sc) {
    sc.colorize([1, 0, 0]);
    sc.road(road.staticModel(150));
    sc.brightness(1, 0, 0);
}
// Two lanes, the neighbour on the left, the ego 0.3 m right of centre.
const VIEW = { width: 3.5, sign: 1, offset: 0.3, sides: [{ id: 2, center: 3.5, width: 3.5 }], cars: [] };
function dynamicRoad(sc) {
    const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
    const { Gaps } = require('../package/javascript/scene3d/gaps');
    sc.colorize([0, 1, 0]);
    sc.dynamic(new DynamicRoad(new Gaps(null)).update(VIEW));
    sc.brightness(1, 0, 0);
}
// ACC following a car 35 m ahead in the ego lane, LSA on both sides.
function acc(sc) {
    dynamicRoad(sc);
    const lateral = { left: 'ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    sc.carpet.update({ keepDistance: 'ACTIVE', lateral, scene: 'DYNAMIC', mask: 'COMBINED_MASK',
        target: { x: 35, egoLane: true }, stopLine: null }, 0);
    sc.icon.update({ keepDistance: 'ACTIVE', lateral, accActive: true, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
}
const SCENES = [
    { name: 'static-road', setup: staticRoad },
    { name: 'dynamic-road', setup: dynamicRoad },
    { name: 'acc', setup: acc }
];
function list() { return SCENES; }
function run(s) {
    let now = 0;
    const c = recorder(() => now);
    const sc = new Scene3D(c, { info() {}, warn() {} });
    sc.camera([[0].concat(camera.STATES.DEFAULT)]);
    sc.build();
    s.setup(sc, (ms) => { now += ms; });
    now += s.at || 2000;
    return render(c.ops, now);
}
module.exports = { list, run, SCENES, VIEW };
