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
const { token, theme } = require('../tokens030');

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
        if (exampleLanes && exampleLanes.ccp == null) exampleLanes.ccp = 0;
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
    return { live, theme: theme(), turn, road, panel, street: get('street') !== false,
        lanes: turn && turn.lanes && get('lanes') ? laneView(turn.lanes, { bar: get('laneBargraph'), next: get('laneSecondRow'), ccp: get('laneCcp') }) : null };
}
function key(m) {
    return JSON.stringify(m, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
}

// The frame is four parts, each a rectangle of it with a key that names
// what it shows. A part is drawn when its key is new and kept (a few of
// each), so a change of one setting or of the live distance redraws and
// uploads that part alone, and a change back redraws nothing. Only the
// lane row overlaps another part, the dock band under it: it is drawn
// with the band's pixels behind and sent after it.
const SX = X0, SY = G65_FRAME.y;
const UNION = { x: COMPANION.x, y: SOLO.y, w: SOLO.x + SOLO.w - COMPANION.x, h: SOLO.h };
const local = (r) => ({ x: r.x - SX, y: r.y - SY, w: r.w, h: r.h });
const RECT = { dock: { x: 0, y: Dock.DOCK.y - SY, w: W, h: Dock.DOCK.h }, turn: local(TURN), context: local(UNION), row: local(ROW) };
const ORDER = ['dock', 'turn', 'context', 'row'];
const KEPT = 6;
const kept = { dock: new Map(), turn: new Map(), context: new Map(), row: new Map() };
const scratch = {};
let keptArt = null;

function dockBand() { return { w: Dock.DOCK.w, h: Dock.DOCK.h, d: Dock.band(token('surface_dock_defaultone').slice(0, 3)) }; }
const DRAW = {
    dock: (cv) => cv.blit(dockBand(), Dock.DOCK.x - SX, 0),
    turn: (cv, art, m) => cv.blit({ w: TURN.w, h: TURN.h, d: art.turn(m.turn, m.street) }, 0, 0),
    context: (cv, art, m) => cv.blit({ w: SOLO.w, h: SOLO.h, d: context(art, layout(m.road ? Object.assign({}, m.road) : null, m.panel, !!m.road)) },
        (m.turn ? COMPANION : SOLO).x - UNION.x, 0),
    row: (cv, art, m) => {
        cv.blit(dockBand(), Dock.DOCK.x - ROW.x, Dock.DOCK.y - ROW.y);
        if (m.lanes) cv.blit({ w: ROW.w, h: ROW.h, d: laneStrip(art, m.lanes) }, 0, 0);
    }
};
// What each part shows, '' for nothing.
function keys(m) {
    if (m.off) return { dock: '', turn: '', context: '', row: '' };
    const dock = m.turn ? token('surface_dock_defaultone').slice(0, 3).join(',') : '';
    return { dock,
        turn: m.turn ? key([m.turn, m.street]) : '',
        context: m.road || m.panel ? key([!!m.turn, m.road, m.panel]) : '',
        row: m.turn ? dock + key(m.lanes || null) : '' };
}
// A part's pixels, premultiplied RGBA; null when it shows nothing.
function pixels(name, k, art, m) {
    if (!k) return null;
    if (art !== keptArt) { for (const n of ORDER) kept[n].clear(); keptArt = art; }
    const have = kept[name];
    let out = have.get(k);
    if (out) { have.delete(k); have.set(k, out); return out; }
    const r = RECT[name], cv = scratch[name] || (scratch[name] = new Canvas(r.w, r.h));
    cv.d.fill(0);
    DRAW[name](cv, art, m);
    // The oldest part's buffer is drawn over: nothing else holds it (an
    // upload copies).
    if (have.size >= KEPT) { const old = have.keys().next().value; out = have.get(old); have.delete(old); out.fill(0); }
    else out = new Uint8Array(r.w * r.h * 4);
    const d = cv.d;
    for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        out[i] = (d[i] * a + 127) / 255; out[i + 1] = (d[i + 1] * a + 127) / 255; out[i + 2] = (d[i + 2] * a + 127) / 255;
        out[i + 3] = a;
    }
    have.set(k, out);
    return out;
}
// The parts of the frame for a model, in the order they are sent:
// [{ name, key, x, y, w, h, pixels() }].
function parts(art, m) {
    const ks = keys(m);
    return ORDER.map((name) => {
        const r = RECT[name];
        return { name, key: ks[name], x: r.x, y: r.y, w: r.w, h: r.h, pixels: () => pixels(name, ks[name], art, m) };
    });
}
// Rows of a part copied into a W-wide picture (a Buffer or Uint8Array) at
// byte offset `at`; a part that shows nothing clears its rectangle.
function place(out, at, part) {
    const px = part.pixels(), n = part.w * 4;
    for (let y = 0; y < part.h; ++y) {
        const o = at + ((part.y + y) * W + part.x) * 4;
        if (px) out.set(px.subarray(y * n, y * n + n), o);
        else out.fill(0, o, o + n);
    }
}
// The whole frame in premultiplied RGBA (W x H).
function render(art, m) {
    const out = new Uint8Array(W * H * 4);
    for (const part of parts(art, m)) if (part.key) place(out, 0, part);
    return out;
}

module.exports = { model, key, parts, place, render, W, H, RECT, EXAMPLE_CALL, PARTS: ORDER.length };
