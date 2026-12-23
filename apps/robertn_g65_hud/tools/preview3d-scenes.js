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
const SCENES = [
    { name: 'static-road', setup: staticRoad }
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
module.exports = { list, run, SCENES };
