#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Build package/javascript/hud/palette.json from the G65 SHUD colour
// tokens (ThemesBmw, one <theme>.json per theme, argb as #AARRGGBB):
//
//   node tools/tokens.js <tokens/colors dir> package/javascript/hud/palette.json
//
// Only the tokens the app draws with are kept. A colour with an alpha
// modifier (cma) is resolved; a gradient keeps its stops; a reference to
// another token's index cannot be resolved here and is left out. Tokens
// that are the same in every theme go to "base", the rest to each theme.
const fs = require('fs');
const path = require('path');

const KEEP = [
    'textcolors_content', 'textcolors_secondary', 'textcolors_unit',
    'contentcolors_navigation_guiding_maneuverpanelbackground', 'contentcolors_navigation_guiding_maneuverpaneloutline',
    'contentcolors_navigation_laneguiding_recommended', 'contentcolors_navigation_laneguiding_notrecommended',
    'contentcolors_navigation_laneguiding_bargraphfirstrowactive', 'contentcolors_navigation_laneguiding_bargraphfirstrowinactive',
    'contentcolors_navigation_laneguiding_ccpfill', 'contentcolors_navigation_laneguiding_ccpoutline',
    'contentcolors_navigation_laneguiding_notrecommendedmiddle', 'surface_navigation_laneguiding_backplategradient',
    'contentcolors_navigation_roadbook_chevronactivefill', 'contentcolors_navigation_roadbook_warningyellow',
    'contentcolors_navigation_roadbook_warningred', 'contentcolors_navigation_route_primary',
    'surface_dock_defaultone', 'global_fn_black', 'global_fn_white', 'global_fn_green', 'global_fn_yellow',
    'global_fn_orange', 'global_fn_red', 'global_sli_grey',
    'surface_scene_gorequest',
    'surface_scene_road_lanemarking', 'surface_scene_road_lanemarkingdark', 'surface_scene_road_tarmacbright',
    'surface_scene_road_tarmacdark', 'surface_scene_road_lanemarkingdynamic', 'surface_scene_road_lanemarkingdarkdynamic',
    'surface_scene_road_tarmacbrightdynamic', 'surface_scene_road_tarmacdarkdynamic',
    'surface_scene_guiding_edge', 'surface_scene_guiding_edgeglow', 'surface_scene_guiding_edgesecondary',
    'surface_scene_guiding_runninglight', 'surface_scene_guiding_main_primary', 'surface_scene_guiding_main_secondary',
    'surface_scene_guiding_main_glow', 'surface_scene_guiding_maneuverpoint_upcoming',
    'surface_scene_guiding_maneuverpoint_nextcoming',
    'surface_scene_adas_main', 'surface_scene_adas_edge', 'surface_scene_adas_surface',
    'surface_scene_adasinactive_main', 'surface_scene_adasinactive_edge', 'surface_scene_adasinactive_surface',
    'surface_scene_adaswarning_main', 'surface_scene_adaswarning_edge', 'surface_scene_adaswarning_surface',
    'surface_scene_adaswarningacute_main', 'surface_scene_adaswarningacute_edge', 'surface_scene_adaswarningacute_surface',
    'surface_scene_adasrga_edge', 'surface_scene_adasrga_surface',
    'surface_scene_lcw_innercolor', 'surface_scene_lcw_outercolor',
    'surface_scene_lcw_rga_innercolor', 'surface_scene_lcw_rga_outercolor',
    'surface_scene_rabbit_base', 'surface_scene_rabbit_speclow', 'surface_scene_rabbit_highlight',
    'surface_scene_rabbit_basewarning', 'surface_scene_rabbit_speclowwarning',
    'surface_scene_rabbit_spechighwarning', 'surface_scene_rabbit_highlightwarning',
    'surface_scene_rabbit_basewarningacute', 'surface_scene_rabbit_speclowwarningacute',
    'surface_scene_rabbit_spechighwarningacute', 'surface_scene_rabbit_highlightwarningacute'
];

// #AARRGGBB (and an optional alpha modifier) as #RRGGBBAA.
function colour(t) {
    if (!t || typeof t.argb !== 'string' || !/^#[0-9A-Fa-f]{8}$/.test(t.argb)) return null;
    let a = parseInt(t.argb.slice(1, 3), 16);
    for (const m of t.modifiers || []) {
        if (typeof m.cma === 'number') a = Math.round(a * m.cma);
        else return null;
    }
    return '#' + t.argb.slice(3).toLowerCase() + ('0' + a.toString(16)).slice(-2);
}
function value(t) {
    if (t && Array.isArray(t.stops)) {
        const stops = t.stops.map((s) => [s.at, colour(s.color)]).sort((a, b) => a[0] - b[0]);
        return stops.every((s) => s[1]) ? { angle: t.angle, stops } : null;
    }
    return colour(t);
}

function build(dir) {
    const themes = {};
    for (const file of fs.readdirSync(dir).filter((f) => /^ag_\w+\.json$/.test(f)).sort()) {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')), out = {};
        for (const k of KEEP) { const v = value(raw[k]); if (v) out[k] = v; }
        themes[file.slice(3, -5)] = out;
    }
    const names = Object.keys(themes), base = {};
    for (const k of KEEP) {
        const all = names.map((n) => JSON.stringify(themes[n][k]));
        if (all[0] !== undefined && all.every((v) => v === all[0])) {
            base[k] = themes[names[0]][k];
            for (const n of names) delete themes[n][k];
        }
    }
    return { source: 'G65 SHUD colour tokens, ThemesBmw (AG, dark)', default: 'efficient', base, themes };
}

if (require.main === module) {
    if (process.argv.length !== 4) {
        console.error('usage: node tools/tokens.js <tokens/colors dir> <palette.json>');
        process.exit(2);
    }
    fs.writeFileSync(process.argv[3], JSON.stringify(build(process.argv[2]), null, 1) + '\n');
}
module.exports = { build, colour, value, KEEP };
