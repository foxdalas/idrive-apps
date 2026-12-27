// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 SHUD colour tokens (hud/palette.json, built by tools/tokens.js
// from ThemesBmw): the same names as in the G65, resolved to #RRGGBBAA.
// 030 tells us neither the driver's theme nor day or night, so the driver
// picks the theme in the settings ('theme', 'themeColour'); until then it
// is efficient, the G65's first. The export holds the dark (AG) themes
// only.
const P = require('./hud/palette.json');

const rgba = (hex) => [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2), 16));
const cache = Object.create(null);
let current = P.default;
// All tokens of a theme, colours as [r, g, b, a], gradients as { angle, stops: [[at, [r, g, b, a]]] }.
function tokens(theme) {
    const name = P.themes[theme] ? theme : theme === undefined ? current : P.default;
    if (cache[name]) return cache[name];
    const all = Object.assign({}, P.base, P.themes[name]), out = {};
    for (const k of Object.keys(all)) {
        const v = all[k];
        out[k] = typeof v === 'string' ? rgba(v) : { angle: v.angle, stops: v.stops.map((s) => [s[0], rgba(s[1])]) };
    }
    return (cache[name] = out);
}
// One token of the theme in use, as [r, g, b, a]. A caller that keeps it
// keeps that theme: only the dock and the scene's road differ by theme.
const token = (name) => tokens()[name];
// The theme in use, and another one taken (an unknown one: the default).
const theme = () => current;
function use(name) { current = P.themes[name] ? name : P.default; }
// The theme the settings name (get: a setting's value by key).
function chosen(get) {
    const t = get('theme');
    return t === 'personal' ? get('themeColour') : t;
}
// Follows the settings from now on. Before anything that draws listens to
// them, so that it finds the new theme.
function follow(settings) {
    const take = () => use(chosen((k) => settings.get(k)));
    take();
    settings.onChange((key) => { if (key === 'theme' || key === 'themeColour') take(); });
}
// The theme accents (each theme's dock colour) as #rrggbb, by theme name.
const accents = {};
for (const name of Object.keys(P.themes)) accents[name] = Object.assign({}, P.base, P.themes[name]).surface_dock_defaultone.slice(0, 7);
module.exports = { tokens, token, theme, use, chosen, follow, accents, rgba, THEMES: Object.keys(P.themes), DEFAULT: P.default };
