// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Scene colour tokens (Interface_ColorTokens). With the 'scene' profile
// (profile.js) the scene file's own values come first, as the reference
// captures of the G65 scene show them; with 'app', the app's G65 palette
// (tokens030.js) first. The table below (scene-spec Part E A.4, A.5)
// fills what neither has. Which theme the driver has picked is not on
// the 030 bus.
const tokens030 = require('../tokens030');
const profile = require('./profile');
const THEME = tokens030.DEFAULT;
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
    'Surface.Scene.Road.TarmacDark': 0xFF253445,
    // Rabbits (Part F §1.5, ag_pure; the same in the other themes).
    'Surface.Scene.Rabbit.Base': 0xFF333333, 'Surface.Scene.Rabbit.SpecLow': 0xFF474747,
    'Surface.Scene.Rabbit.SpecHigh': 0xFFFFFFFF, 'Surface.Scene.Rabbit.Highlight': 0xFFFFFFFF,
    'Surface.Scene.Rabbit.BaseWarning': 0xFF534500, 'Surface.Scene.Rabbit.SpecLowWarning': 0xFFFFBB00,
    'Surface.Scene.Rabbit.SpecHighWarning': 0xFFFFE700, 'Surface.Scene.Rabbit.HighlightWarning': 0xFFF6FFAF,
    'Surface.Scene.Rabbit.BaseWarningAcute': 0xFF320000, 'Surface.Scene.Rabbit.SpecLowWarningAcute': 0xFFFF0000,
    'Surface.Scene.Rabbit.SpecHighWarningAcute': 0xFFFF0032, 'Surface.Scene.Rabbit.HighlightWarningAcute': 0xFFFFADA7
};
// Iconic element colour sets, steps one to eight (Part E A.5, efficient
// theme): IconicElement, .ADAS, .Warning, .WarningAcute. Steps 1-2 feed
// Gradient_L, 3-4 Gradient_R, 5-6 Gradient_Edge, 7-8 Gradient_Back.
const ICON = {
    Blue: [0x6F9DE7, 0xF0F5FC, 0x6B98E0, 0x587DB8, 0xFAFCFE, 0xBFD3F4, 0x2C3E5C, 0x587DB8],
    Green: [0x81FF68, 0x81FF68, 0x37CA2B, 0x0AEF14, 0xA0EC9E, 0x8EE48C, 0x32AF29, 0x32AC29],
    Yellow: [0xFFFBB0, 0xFFFDDB, 0xEDE001, 0xFFD200, 0xFCEE30, 0xFCF12A, 0xD5CA0C, 0xD0C410],
    Red: [0xFE6666, 0xFC8383, 0xCF1515, 0xFF0004, 0xE97F7E, 0xDE5E5D, 0xD20808, 0xCE0808]
};
// The four sets as 32 RGB triples: set-major, then L, R, Edge, Back.
function iconSets() {
    const out = [];
    for (const set of ['Blue', 'Green', 'Yellow', 'Red']) for (const h of ICON[set]) out.push.apply(out, argb(0xFF000000 | h).slice(0, 3));
    return out;
}
// The token for a ColorTokens path, in the profile's order.
function token(pack, path) {
    let o = pack.data().interfaces['sHUD_Driving.Interface_ColorTokens'];
    for (const k of path.split('.')) o = o && o[k];
    const scene = Array.isArray(o) ? (o.length === 3 ? o.concat([1]) : o) : null;
    const a = tokens030.token(path.toLowerCase().replace(/\./g, '_'));
    const app = Array.isArray(a) ? a.map((v) => v / 255) : null;
    const v = profile.value('sceneTokensFirst') ? scene || app : app || scene;
    if (v) return v;
    if (SCENE[path] !== undefined) return argb(SCENE[path]);
    throw new Error('no colour token ' + path);
}
module.exports = { THEME, SCENE, ICON, iconSets, token, argb };
