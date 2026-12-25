// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 SHUD colour tokens (hud/palette.json, built by tools/tokens.js
// from ThemesBmw): the same names as in the G65, resolved to #RRGGBBAA.
// 030 tells us neither the driver's theme nor day or night, and the
// export holds the dark (AG) themes only, so the app draws with the
// default theme, personal01.
const P = require('./hud/palette.json');

const rgba = (hex) => [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2), 16));
const cache = Object.create(null);
// All tokens of a theme, colours as [r, g, b, a], gradients as { angle, stops: [[at, [r, g, b, a]]] }.
function tokens(theme) {
    const name = P.themes[theme] ? theme : P.default;
    if (cache[name]) return cache[name];
    const all = Object.assign({}, P.base, P.themes[name]), out = {};
    for (const k of Object.keys(all)) {
        const v = all[k];
        out[k] = typeof v === 'string' ? rgba(v) : { angle: v.angle, stops: v.stops.map((s) => [s[0], rgba(s[1])]) };
    }
    return (cache[name] = out);
}
// One token of the default theme, as [r, g, b, a].
const token = (name) => tokens()[name];
// The theme accents (each theme's dock colour) as #rrggbb, by theme name.
const accents = {};
for (const name of Object.keys(P.themes)) accents[name] = Object.assign({}, P.base, P.themes[name]).surface_dock_defaultone.slice(0, 7);
module.exports = { tokens, token, accents, rgba, THEMES: Object.keys(P.themes), DEFAULT: P.default };
