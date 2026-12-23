// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Scene colour tokens the G65 app patches into Interface_ColorTokens at
// run time, efficient theme (scene-spec Part E A.4, A.5; the BMW default
// mode). The scene file's own defaults are only its fallbacks. Which
// theme the driver has picked is not on the 030 bus: one constant.
const THEME = 'efficient';
const argb = (h) => [((h >>> 16) & 255) / 255, ((h >>> 8) & 255) / 255, (h & 255) / 255, ((h >>> 24) & 255) / 255];
// ColorTokens paths (as the scene names them) and their token values.
const SCENE = {
    'Surface.Scene.Road.LaneMarking': 0xFF8B98BF,
    'Surface.Scene.Road.laneMarkingDynamic': 0xFF8B98BF,
    'Surface.Scene.Road.LaneMarkingDark': 0xFF2D3E52,
    'Surface.Scene.Road.LaneMarkingTwo': 0xFF535B72,
    'Surface.Scene.Road.laneMarkingTwoDynamic': 0xFF535B72,
    'Surface.Scene.Road.TarmacBright': 0xFF4E5969,
    'Surface.Scene.Road.tarmacBrightDynamic': 0xFF424B59,
    'Surface.Scene.Road.TarmacDark': 0xFF253445
};
// The token for a ColorTokens path, else the scene file's default.
function token(pack, path) {
    if (SCENE[path] !== undefined) return argb(SCENE[path]);
    let o = pack.data().interfaces['sHUD_Driving.Interface_ColorTokens'];
    for (const k of path.split('.')) o = o && o[k];
    if (!Array.isArray(o)) throw new Error('no colour token ' + path);
    return o.length === 3 ? o.concat([1]) : o;
}
module.exports = { THEME, SCENE, token, argb };
