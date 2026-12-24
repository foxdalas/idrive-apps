// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The settings page's picture of the head-up display: the G65 frame
// (800 x 240 of the 800 x 480 HUD slot) drawn with the HUD's own artwork
// and layout code (art030, g65030, context030, dock030), with the
// driver's settings applied. While the HUD shows guidance, it is the
// live turn, lanes and panel; otherwise a representative example.
const { Canvas } = require('../kit/canvas');
const { decodeLanes } = require('../nav');
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip, laneView } = require('../context030');
const { G65_FRAME } = require('../frame030');
const Dock = require('../dock030');
const { token } = require('../tokens030');

// The part of the slot the G65 frame's content uses: from x 100 (the
// call card's left edge is 124) and the frame's top to the lane row's
// bottom (slot row 306).
const X0 = 100, W = G65_FRAME.w - X0, H = 260;
const EXAMPLE_TURN = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'Seestrasse' };
const EXAMPLE_LANES = { rows: [{ recommendedCarPositionLaneIndex: 2, lanes: [
    { otherDirections: ['STRAIGHT_ON'] }, { isHighlighted: true, directionsToFollow: ['RIGHT'], otherDirections: ['STRAIGHT_ON'] },
    { isHighlighted: true, directionsToFollow: ['RIGHT'] }
] }, { lanes: [{ otherDirections: ['STRAIGHT_ON'] }, { isHighlighted: true, directionsToFollow: ['SLIGHT_RIGHT'] }] }] };
const EXAMPLE_CALL = { kind: 'call', state: 'incoming', label: 'Anna Berger' };

let exampleLanes = null;
function example() {
    if (!exampleLanes) {
        exampleLanes = decodeLanes(EXAMPLE_LANES);
        if (exampleLanes && exampleLanes.bar == null) exampleLanes.bar = 0.62;
    }
    return Object.assign({}, EXAMPLE_TURN, { lanes: exampleLanes });
}
function exampleRoad(acc) {
    return { width: 3.5, left: 1, right: 1, cars: [{ kind: 'car', x: 24, width: 1.9, following: acc }],
        acc, gap: acc ? 3 : 0, gapPhase: 1, assist: acc ? 'active' : null, assistGap: acc ? 3 : 0 };
}

// What the preview shows: { off } or { live, turn, road, panel }.
// get(key): a setting; hud: the running Projection or null.
function model(get, hud, demoCall) {
    if (!get('projection')) return { off: true };
    const p = hud && hud.programme;
    const live = !!(p && p.state === 'turn' && p.turn);
    let call = null;
    if (get('calls')) {
        const real = hud && hud.calls && hud.calls.card && hud.calls.card();
        call = real || (demoCall ? EXAMPLE_CALL : null);
    }
    const guide = get('navDirections') !== 'off';
    const turn = live ? p.turn : guide ? example() : null;
    const road = get('roadView') ? (live && p.road) || exampleRoad(!!get('accStatus')) : null;
    let panel = call;
    if (!panel && live && p.panel && (p.panel.kind !== 'single' && p.panel.kind !== 'section' || get('bmwCameras'))) panel = p.panel;
    if (!panel && !live && get('bmwCameras') && !road && turn) panel = { kind: 'single', dist: '250', unit: 'm' };
    return { live, turn, road, panel, street: get('street') !== false,
        lanes: turn && turn.lanes && get('lanes') ? laneView(turn.lanes, { bar: get('laneBargraph'), next: get('laneSecondRow'), ccp: get('laneCcp') }) : null };
}
function key(m) {
    return JSON.stringify(m, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
}

// The frame in premultiplied RGBA (W x H), for an X_PIXMAP.
function render(art, m) {
    const slot = new Canvas(800, 480);
    const copy = (r, pixels) => slot.blit({ w: r.w, h: r.h, d: pixels }, r.x, r.y);
    if (!m.off) {
        if (m.turn) {
            const D = Dock.DOCK;
            slot.blit({ w: D.w, h: D.h, d: Dock.band(token('surface_dock_defaultone').slice(0, 3)) }, D.x, D.y);
            copy(TURN, art.turn(m.turn, m.street));
        }
        if (m.road || m.panel) copy(m.turn ? COMPANION : SOLO, context(art, layout(m.road ? Object.assign({}, m.road) : null, m.panel, !!m.road)));
        if (m.lanes) copy(ROW, laneStrip(art, m.lanes));
    }
    const out = new Uint8Array(W * H * 4), d = slot.d;
    for (let y = 0; y < H; ++y) {
        let i = ((y + G65_FRAME.y) * 800 + X0) * 4, j = y * W * 4;
        for (let x = 0; x < W; ++x, i += 4, j += 4) {
            const a = d[i + 3];
            if (!a) continue;
            out[j] = (d[i] * a + 127) / 255; out[j + 1] = (d[i + 1] * a + 127) / 255; out[j + 2] = (d[i + 2] * a + 127) / 255;
            out[j + 3] = a;
        }
    }
    return out;
}

module.exports = { model, key, render, W, H, EXAMPLE_CALL };
