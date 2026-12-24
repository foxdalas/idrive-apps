// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Inputs of the scene's colour mixers and the nested mixes (Part B §B.2).
// Where a mixer input is fed from Interface_ColorTokens (the package's
// link list says which) the theme token is used, else the script's own
// default.
const tokens = require('./tokens');

const lerp = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
// Value of `script:path` as the scene would see it with no app writes
// other than the colour tokens.
function input(pack, script, path) {
    const d = pack.data(), target = script + ':' + path;
    const link = d.links.find((l) => l[1] === target);
    if (link && link[0].indexOf('sHUD_Driving.Interface_ColorTokens:') === 0)
        return tokens.token(pack, link[0].slice('sHUD_Driving.Interface_ColorTokens:'.length));
    let o = d.scripts[script];
    for (const k of path.split('.')) o = o && o[k];
    if (o === undefined || o === null) throw new Error('no input ' + target);
    return o;
}
// Road colours for ColorizeState1..3: BasicPlus → Static → Dynamic →
// LaneLayer.
function road(pack, cs) {
    const out = {};
    for (const name of ['LaneMarking', 'LaneMarkingTwo', 'RoadSurface']) {
        const v = (state) => input(pack, 'sHUD_Driving.ColorMixer', 'SceneStateColorization.' + state + '.' + name);
        out[name] = lerp(lerp(lerp(v('BasicPlus'), v('Static'), cs[0]), v('Dynamic'), cs[1]), v('LaneLayer'), cs[2]);
    }
    return out;
}
module.exports = { input, road, lerp };
