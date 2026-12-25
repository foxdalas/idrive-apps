// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 SHUD colour tokens: 23 dark themes, the same token names, and
// the pictures drawn with them.
const assert = require('assert');
const P = require('../package/javascript/hud/palette.json');
const T = require('../package/javascript/tokens030');
const { STRENGTH } = require('../package/javascript/halo030');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, ROW, CCP_TOP } = require('../package/javascript/context030');
const nav = require('../package/javascript/nav');

assert.strictEqual(T.THEMES.length, 23);
assert.strictEqual(T.DEFAULT, 'efficient');
const t = T.tokens();
assert.deepStrictEqual(t.contentcolors_navigation_laneguiding_ccpfill, [0, 136, 255, 255]);
assert.deepStrictEqual(t.contentcolors_navigation_laneguiding_ccpoutline, [0, 0, 0, 255]);
assert.deepStrictEqual(t.contentcolors_navigation_laneguiding_notrecommended, [157, 182, 215, 140], '#9DB6D7 at cma 0.55');
assert.deepStrictEqual(t.surface_dock_defaultone, [10, 34, 247, 255]);
assert.deepStrictEqual(T.tokens('personal01').surface_dock_defaultone, [109, 146, 255, 255]);
assert.deepStrictEqual(T.tokens('sport').surface_dock_defaultone, [255, 45, 30, 255]);
assert.strictEqual(T.tokens('unknown'), t, 'an unknown theme: the default');
assert.strictEqual(T.accents.efficient, '#0a22f7');
for (const name of T.THEMES) assert.strictEqual(T.accents[name], '#' + T.tokens(name).surface_dock_defaultone.slice(0, 3).map((v) => ('0' + v.toString(16)).slice(-2)).join(''));
assert(Object.keys(P.base).length > 20 && !P.base.surface_dock_defaultone, 'theme tokens per theme, the rest shared');
assert.strictEqual(STRENGTH, 0xcc / 255, 'halo: maneuverPanelBackground alpha');

// The theme in use, as the settings pick it, before anything else hears.
{
    const values = { theme: 'efficient', themeColour: 'personal05' }, heard = [];
    const s = { get: (k) => values[k], onChange: (fn) => heard.push(fn) };
    const set = (k, v) => { values[k] = v; heard.forEach((fn) => fn(k)); };
    const dock = () => T.token('surface_dock_defaultone').slice(0, 3).join();
    T.follow(s);
    assert.strictEqual(T.theme(), 'efficient');
    set('themeColour', 'personal06');
    assert.strictEqual(T.theme(), 'efficient', 'a personal colour waits for the Personal theme');
    set('theme', 'personal');
    assert.deepStrictEqual([T.theme(), dock()], ['personal06', '217,63,166']);
    set('theme', 'sport');
    assert.deepStrictEqual([T.theme(), dock()], ['sport', '255,45,30']);
    assert.strictEqual(T.tokens(), T.tokens('sport'));
    T.use('nonsense');
    assert.strictEqual(T.theme(), T.DEFAULT);
    // Only these differ between the themes: a change of theme redraws the
    // dock and the road's colours, and leaves the rest as it is.
    const differ = new Set();
    for (const n of T.THEMES) for (const k of Object.keys(P.themes[n])) differ.add(k);
    assert.deepStrictEqual(Array.from(differ).filter((k) => k !== 'surface_dock_defaultone' && !/^surface_scene_road_/.test(k)), []);
}
// The scene's colours: the theme's, not the scene file's; all it asks for.
{
    const S = require('../package/javascript/scene3d/tokens'), pack = require('../package/javascript/scene3d/pack').open();
    const at = (p) => S.token(pack, p).slice(0, 3).map((v) => Math.round(v * 255));
    assert.deepStrictEqual(at('Surface.Scene.Road.TarmacBright'), [78, 89, 105]);
    T.use('sport');
    assert.deepStrictEqual(at('Surface.Scene.Road.tarmacBrightDynamic'), [70, 70, 84]);
    T.use('efficient');
    S.fromFile(true);
    assert.deepStrictEqual(at('Surface.Scene.Road.TarmacBright'), [23, 31, 50], 'the captures');
    S.fromFile(false);
}

// Pixels in the token colours.
const art = new Art030();
const row = nav.decodeLanes({ rows: [{ lanes: [{ isHighlighted: true, directionsToFollow: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] }] }] });
const strip = laneStrip(art, Object.assign({}, row, { ccp: 0, bar: .5 }));
const colours = new Set();
for (let i = 0; i < strip.length; i += 4) if (strip[i + 3] === 255) colours.add(strip.slice(i, i + 3).join());
assert(colours.has('0,136,255'), 'CCP fill and bar in 0088FF');
assert(colours.has('255,255,255'), 'recommended lane white');
// Not recommended: 9DB6D7 at 55 % over the backplate (black, 60-80 %).
let dim = 0;
for (let y = 1; y < CCP_TOP - 1; ++y) for (let x = 0; x < ROW.w; ++x) {
    const i = (y * ROW.w + x) * 4;
    if (strip[i + 3] > 220 && strip[i + 2] > strip[i] + 30 && strip[i + 1] > strip[i] && strip[i] > 60) dim++;
}
assert(dim > 40, 'not recommended lane in 9DB6D7 at 55 %: ' + dim);
// The panel and backplate tokens.
const G65 = require('../package/javascript/g65030');
assert.deepStrictEqual(G65.C.panel, { angle: 300, stops: [[0, [0, 0, 0, 204]], [1, [0, 0, 0, 204]]] });
assert.deepStrictEqual(G65.C.panelOutline.stops.map((s) => s[1][3]), [13, 38]);
assert.deepStrictEqual(G65.C.backplate.stops.map((s) => s[1][3]), [153, 204]);
assert.deepStrictEqual(Array.from(strip.slice(((10) * ROW.w + 40) * 4, ((10) * ROW.w + 40) * 4 + 4)), [0, 0, 0, 0], 'left of the backplate: clear');
console.log('PASS G65 colour tokens: 23 themes, overlay and scene tokens, lanes, backplate, panels, CCP, bar, dock and halo');
