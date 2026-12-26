// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Road scene type and its transitions (scene-spec Part C §6.1, §6.2,
// §5.1, Part F §7.5). Inputs are what the 030 feed tells us; outputs
// are what the scene shows: scene type, colour state, road brightness
// and its duration, static road length, road mask and vignette MaskAll.
const TRANSIENT_MS = 700, BASIC_MS = 200, DEFAULT_MS = 1000;
const LENGTH = { EMPTY: 0, BASIC: 20, STATIC: 150, DYNAMIC: 150, TRANSIENT: 150 };

function sceneType(i) {
    if (!i.roadVisible) return 'EMPTY';
    if (i.living) return 'STATIC';
    if (i.dynamicActive) return 'DYNAMIC';
    if (i.adas && i.laneLayer) return 'DYNAMIC';
    if (i.adas) return 'STATIC';
    // No road geometry on a route: the donor's DEGRADED_GEOMETRY.
    if (i.generic) return 'STATIC';
    if (i.lateralWarning) return 'BASIC';
    return 'EMPTY';
}
function duration(from, to, i) {
    if (i.guidance && from === 'EMPTY' && !i.mppOnRoute) return 0;
    if (i.leavingLiving) return 0;
    if (from === 'BASIC' || (from === 'EMPTY' && to === 'BASIC')) return BASIC_MS;
    if ((from === 'TRANSIENT' && (to === 'STATIC' || to === 'DYNAMIC')) ||
        (to === 'TRANSIENT' && (from === 'STATIC' || from === 'DYNAMIC'))) return TRANSIENT_MS;
    return DEFAULT_MS;
}
function colorize(type, laneLayer) {
    if (type === 'STATIC') return [1, 0, 0];
    if (type === 'DYNAMIC') return laneLayer ? [0, 0, 1] : [0, 1, 0];
    return [0, 0, 0];
}
function maskType(i, type) {
    if (i.laneLayer && i.adas && type !== 'DYNAMIC') return 'REDUCED_MASK';
    if (i.laneLayer && type === 'DYNAMIC') return 'COMBINED_MASK';
    return 'NO_MASK';
}
// What the scene shows for a type entered over ms.
function show(type, laneLayer, ms, i) {
    return { type, laneLayer: !!laneLayer, ms, colorize: colorize(type, laneLayer),
        brightness: type === 'STATIC' || type === 'DYNAMIC' || type === 'BASIC' ? 1 : 0,
        length: LENGTH[type], mask: maskType(i, type), maskAll: type === 'TRANSIENT' ? 1 : 0 };
}

class SceneTypes {
    constructor() {
        this.cur = { type: 'EMPTY', laneLayer: false };
        this.pending = null;
        this.prevMask = 'NO_MASK';
    }
    // New inputs; returns what to show now (or null: nothing changes).
    update(i, now) {
        const want = sceneType(i), lane = want === 'DYNAMIC' && !!i.laneLayer;
        const target = this.pending ? this.pending.state : this.cur;
        if (want === target.type && lane === target.laneLayer) return this.tick(now);
        const from = this.cur.type;
        let out;
        if (from === 'EMPTY' || from === 'TRANSIENT' && !this.pending) {
            out = show(want, lane, duration(from, want, i), i);
            this.pending = null;
        } else if (want === 'EMPTY') {
            out = show('EMPTY', false, duration(from, 'TRANSIENT', i), i);
            // During the fade the previous mask stays.
            out.mask = this.prevMask;
            this.pending = null;
        } else if ((from === 'STATIC' || from === 'DYNAMIC') && (want === 'STATIC' || want === 'DYNAMIC')) {
            out = show('TRANSIENT', false, TRANSIENT_MS, i);
            out.mask = this.prevMask;
            this.pending = { at: now + TRANSIENT_MS, state: { type: want, laneLayer: lane }, inputs: i };
        } else {
            out = show(want, lane, duration(from, want, i), i);
            this.pending = null;
        }
        this.cur = { type: out.type, laneLayer: out.laneLayer };
        this.prevMask = out.mask;
        return out;
    }
    tick(now) {
        const p = this.pending;
        if (!p || now < p.at) return null;
        this.pending = null;
        const out = show(p.state.type, p.state.laneLayer, duration('TRANSIENT', p.state.type, p.inputs), p.inputs);
        this.cur = p.state;
        this.prevMask = out.mask;
        return out;
    }
}
module.exports = { SceneTypes, sceneType, duration, colorize, maskType, LENGTH };
