// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// No picture may be clipped: the outermost pixel of every turn, lane
// strip and context picture stays empty. The lane marker never touches
// an arrow.
const assert = require('assert');
const { Art030 } = require('../package/javascript/art030');
const { laneStrip, layout, context, TURN, ROW, SOLO } = require('../package/javascript/context030');
const { decodeLanes } = require('../package/javascript/nav');

const art = new Art030();
let checked = 0;
function clear(px, w, h, name) {
    assert.strictEqual(px.length, w * h * 4, name);
    for (let x = 0; x < w; ++x) assert(!px[x * 4 + 3] && !px[((h - 1) * w + x) * 4 + 3], name + ' touches the top or bottom at x=' + x);
    for (let y = 0; y < h; ++y) assert(!px[y * w * 4 + 3] && !px[(y * w + w - 1) * 4 + 3], name + ' touches a side at y=' + y);
    ++checked;
}

// Lane strips: every direction pair, class labels, separators, windows.
const dirs = ['STRAIGHT_ON', 'LEFT', 'RIGHT', 'SLIGHT_LEFT', 'SLIGHT_RIGHT', 'HARD_LEFT', 'HARD_RIGHT', 'UTURN_LEFT', 'UTURN_RIGHT'];
const infos = ['NONE', 'BUS', 'HOV', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH', 'BLOCKED', 'ELLIPSIS'];
const NEXT = decodeLanes({ rows: [{ lanes: [{ isHighlighted: true, directionsToFollow: ['LEFT'] }, { otherDirections: ['STRAIGHT_ON'] }] }] });
for (const a of dirs) for (const b of dirs) for (const n of [2, 3, 7, 10]) for (const info of infos) {
    const lanes = Array.from({ length: n }, (_, i) => i === n - 1 ?
        { isHighlighted: true, directionsToFollow: [a], otherDirections: a === b ? [] : [b] } :
        { otherDirections: [b], additionalLaneInfo: i === 0 ? info : 'NONE' });
    const row = decodeLanes({ rows: [{ lanes, laneMarkers: Array(n + 1).fill(n % 2 ? 'DASHED' : 'SOLID') }] });
    if (!row) continue;
    const name = [a, b, n, info].join('/');
    clear(laneStrip(art, row), ROW.w, ROW.h, name);
    const extra = laneStrip(art, Object.assign({}, row, { bar: .4, ccp: n - 1, next: NEXT }));
    clear(extra, ROW.w, ROW.h, name + '+extras');
    // The marker: blue only in rows 21-22, with a clear row 20 above it.
    const columns = new Set();
    for (let y = 0; y < ROW.h; ++y) for (let x = 0; x < ROW.w; ++x) {
        const i = (y * ROW.w + x) * 4;
        if (extra[i + 3] && extra[i + 2] > 200 && extra[i] < 120) {
            assert(y === 21 || y === 22, name + ' marker row ' + y);
            columns.add(x);
        }
    }
    if (n <= 7) {
        assert(columns.size > 0, name + ' marker drawn');
        // Above the marker (and one pixel to each side) row 20 is clear.
        for (const x of columns) for (const dx of [-1, 0, 1])
            assert(!extra[(20 * ROW.w + x + dx) * 4 + 3], name + ' marker touches an arrow at x=' + (x + dx));
    }
}

// Turn pictures, including the recalculation state and long labels.
const turns = [{ kind: 'recalc' }, { kind: 'destination', flag: true }, { kind: 'transport', dir: 'FERRY' }];
for (const dir of dirs.concat(['NONE'])) turns.push({ kind: 'turn', dir });
for (const dir of ['LEFT', 'RIGHT']) for (const kind of ['keep', 'lanechange', 'branch']) turns.push({ kind, dir });
for (let exitAngle = 0; exitAngle < 360; exitAngle += 45) turns.push({ kind: 'roundabout', exit: 3, exitAngle, side: 'right' });
for (const t of turns) for (const phase of ['PREANNOUNCEMENT', 'ANNOUNCEMENT', 'HIGH_GUIDING', 'HIGH_GUIDING_DETAIL'])
    for (const [dist, unit, road] of [['300', 'm', 'A very long road in the city centre named after somebody'], ['1,2', 'km', 'Невский проспект'], [null, null, '']]) {
        const m = Object.assign({ dist, unit, road, phase }, t);
        clear(art.turn(m, true), TURN.w, TURN.h, JSON.stringify(m));
        clear(art.turn(Object.assign({}, m, { then: { kind: 'turn', dir: 'LEFT', gap: 80 } }), true), TURN.w, TURN.h, 'then ' + JSON.stringify(m));
    }

// Context pictures: bends, cameras and landmarks, with and without the
// road, in both the standalone and the companion arrangement.
const panels = [null,
    { kind: 'curve', side: 'left', range: 200, dist: '200', unit: 'm' },
    { kind: 'curve', side: 'right', then: 'left', range: 90, dist: '90', unit: 'm' },
    { kind: 'curve', side: 'left', inside: true, range: 0, dist: null, unit: null },
    { kind: 'single', dist: '250', unit: 'm' }, { kind: 'section', dist: '1,5', unit: 'km' }, { kind: 'inside' },
    { kind: 'tunnel', dist: '400', unit: 'm' }, { kind: 'border', dist: '300', unit: 'm' }, { kind: 'tollgate', dist: '120', unit: 'm' },
    { kind: 'passive', name: 'Carrer de Balmes', dist: '300', unit: 'm' }];
const roads = [null].concat(['active', 'standby', 'override', 'go', null].map((assist) => ({ width: 3.5, left: 1, right: 2, sides: [],
    cars: [{ kind: 'car', x: 23, width: 1.9, following: true }], acc: assist === 'active', gap: 2, assist, assistGap: 4 })));
for (const panel of panels) for (const road of roads) for (const enabled of [false, true]) {
    if (!panel && !road) continue;
    const plan = layout(road, panel, enabled);
    plan.bendAlpha = 1;
    clear(context(art, plan), SOLO.w, SOLO.h, JSON.stringify([panel, road && road.assist, enabled]));
}
console.log('PASS ' + checked + ' pictures keep their outermost pixel clear; the lane marker never touches an arrow');
