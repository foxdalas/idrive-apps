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
// ACC following a car 30 m ahead in the ego lane, LSA on both sides.
function acc(sc) {
    dynamicRoad(sc);
    const lateral = { left: 'ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    sc.carpet.update({ keepDistance: 'ACTIVE', lateral, scene: 'DYNAMIC', mask: 'COMBINED_MASK',
        target: { x: 30, egoLane: true }, stopLine: null }, 0);
    sc.icon.update({ keepDistance: 'ACTIVE', lateral, accActive: true, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
}
// Standing behind a car 12 m ahead, ACC asks the driver to drive off.
function goRequest(sc) {
    dynamicRoad(sc);
    const lateral = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    sc.carpet.update({ keepDistance: 'GO_REQUEST', lateral, scene: 'DYNAMIC', mask: 'NO_MASK',
        target: { x: 12, egoLane: true }, stopLine: null }, 0);
    sc.icon.update({ keepDistance: 'GO_REQUEST', lateral, accActive: true, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
}
// The road with two G65 rabbits: the ACC main target (a car, 30 m ahead
// in the ego lane) and a lane-change-warning truck 18 m ahead on the left.
function twoCars(sc) {
    acc(sc);
    sc.rabbits.update([{ x: 30, y: 0, lane: 'EGO', classification: 'CAR_WITHOUT_TRAILER', state: 'ACTIVE' }, null, null,
        { x: 18, y: 3.5, lane: 'LEFT', classification: 'TRUCK', state: 'ACTIVE', secondaryShadow: true }], 'DYNAMIC', 0);
}
// Route guidance: the ribbon along the ego lane to the destination 80 m
// ahead, with its manoeuvre point, the icon above.
function ribbon(sc) {
    dynamicRoad(sc);
    sc.icon.update({ keepDistance: 'OFF', lateral: null, accActive: false, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
    sc.ribbon.update({ visible: true, path: [[0, 0], [150, 0]], route: { short: false, final: 80, secondaryStart: null },
        laneChange: false, points: [80], ms: 0 }, 0);
}
// Lane keeping: the left line active (green), the right one warning
// (yellow), an automatic lane change to the left under way.
function lsa(sc) {
    dynamicRoad(sc);
    const lateral = { left: 'ACTIVE', right: 'WARNING', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    sc.icon.update({ keepDistance: 'OFF', lateral, accActive: false, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
    sc.lateral.update({ lateral, style: 'NORMAL', lcw: 'NONE', emergency: 'NONE', laneChange: 'ACTIVE_LEFT', alg: 'OFF',
        scene: 'DYNAMIC', mask: 'COMBINED_MASK', path: null }, 0);
}
// A lane change warning on the right and an emergency corridor on the
// left, both lines active with the hands-off walls.
function lcwRga(sc) {
    dynamicRoad(sc);
    const lateral = { left: 'ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
    sc.icon.update({ keepDistance: 'OFF', lateral, accActive: false, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
    sc.lateral.update({ lateral, style: 'HOO', lcw: 'RIGHT', emergency: 'LEFT', laneChange: 'OFF', alg: 'OFF',
        scene: 'DYNAMIC', mask: 'COMBINED_MASK', path: null }, 0);
}
// The car with no route and no road: the G65's EMPTY scene, the ego icon
// alone.
function parked(sc) {
    sc.icon.update({ keepDistance: 'OFF', lateral: null, accActive: false, yawRate: 0, steering: 0, warningLevel: 0 }, 0);
}
// A left bend at 12 degrees a second: the icon banks into it.
function turning(sc) {
    sc.icon.update({ keepDistance: 'OFF', lateral: null, accActive: false, yawRate: 12, steering: 20, warningLevel: 0 }, 0);
}
const SCENES = [
    { name: 'parked', setup: parked },
    { name: 'turning-left', setup: turning },
    { name: 'static-road', setup: staticRoad },
    { name: 'dynamic-road', setup: dynamicRoad },
    { name: 'acc', setup: acc },
    { name: 'go-request', setup: goRequest, at: 2300 },
    { name: 'dynamic-road-2-cars', setup: twoCars },
    { name: 'ribbon', setup: ribbon },
    { name: 'lsa-alc', setup: lsa },
    { name: 'lcw-rga', setup: lcwRga }
];
function list() { return SCENES; }
function run(s) {
    let now = 0;
    const c = recorder(() => now);
    const sc = new Scene3D(c, { info() {}, warn() {} });
    sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
    sc.build();
    s.setup(sc, (ms) => { now += ms; });
    now += s.at || 2000;
    return render(c.ops, now);
}
module.exports = { list, run, SCENES, VIEW };
