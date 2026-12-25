// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Writes hud/g65scene-used.json: what the scene reads of the data in
// hud/g65scene.bin (scene3d/pack.js used()), so that the app does not parse
// all 4.7 MB of it on the head unit. Run it again when the package or what
// the scene takes from it changes; test/scene3d_pack.js compares the two.
//
//   node tools/slim-g65-scene.js
const fs = require('fs');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const { MODELS } = require('../package/javascript/scene3d/rabbits');
const packs = require('../package/javascript/scene3d/pack');
const { recorder } = require('./preview3d');

function slim() {
    const scene = new Scene3D(recorder(() => 0), { info() {}, warn(m) { throw new Error(m); } });
    const pack = scene.pack, d = pack.data();
    pack._used = d;
    // The elements a build asks for by name (its preflight makes one of
    // each road part), and those the car models are baked from.
    scene.build();
    const keep = new Set(pack.found.values());
    const models = Object.keys(MODELS).map((id) => 'Rabbits/Rabbit_1/Pivot/Scale/' + MODELS[id] + '/');
    const nodes = {};
    for (const e of d.elements) {
        if (!e.mesh || !models.some((p) => e.path.indexOf(p) >= 0)) continue;
        keep.add(e);
        for (let n = e.node; n !== null && n !== undefined && n >= 0 && d.nodes[n]; n = d.nodes[n].parent) nodes[n] = d.nodes[n];
    }
    // mix.js takes the first link to an input, if a colour token feeds it.
    const seen = new Set(), links = d.links.filter((l) => {
        if (seen.has(l[1])) return false;
        seen.add(l[1]);
        return l[0].indexOf('sHUD_Driving.Interface_ColorTokens:') === 0;
    });
    return { data: pack.manifest.data.sha256, elements: d.elements.filter((e) => keep.has(e)), nodes, links,
        scripts: d.scripts, interfaces: d.interfaces };
}
module.exports = { slim };
if (require.main === module) {
    const text = JSON.stringify(slim()) + '\n';
    fs.writeFileSync(packs.USED, text);
    console.log(packs.USED + ': ' + text.length + ' bytes');
}
