// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// High3 desktop measurements in 800 x 480 overlay coordinates. These
// limits describe the normal display. They do not measure windshield
// visibility. The G65 panels and lane row are in the G65 frame, unscaled
// at (0,46): nothing of ours reaches y 286 over KOMBI's own speed and
// limit sign (x 157-397), nor do the layers the renderer moves, at any time.
// The optional JSON is a local set of [left,top,right,bottom] bounds of
// stock nodes to stay clear of.
const assert = require('assert');
const fs = require('fs');
const { TURN, ROW, SOLO, COMPANION, laneStrip, layout, context } = require('../package/javascript/context030');
const Overlay = require('../package/javascript/overlay030');
const { Art030 } = require('../package/javascript/art030');

const stock = process.argv[2] ? Object.values(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) : [
    [157, 286, 397, 377]
];
const art = new Art030();
let minimum = Infinity, samples = 0;
function check(name, box, image) {
    const { x, y, w, h } = box;
    assert(image && image.length === 4 * w * h);
    let left = w, right = 0, top = h, bottom = 0;
    for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) {
        if (!image[4 * (j * w + i) + 3]) continue;
        left = Math.min(i, left); right = Math.max(i + 1, right);
        top = Math.min(j, top); bottom = Math.max(j + 1, bottom);
    }
    assert(right > left && bottom > top, name + ' is blank');
    left += x - 1; top += y - 1; right += x + 1; bottom += y + 1;
    assert(left >= 0 && top >= 0 && right <= 800 && bottom <= 480, name + ' outside the slot ' + [left,top,right,bottom]);
    assert(bottom <= 286 || left > 397, name + ' reaches the KOMBI rows ' + [left,top,right,bottom]);
    // The G65 frame at y 46: the panels end above the lane row (244), the
    // row with the own-lane arrow right of KOMBI's area; contexts as before.
    if (box === ROW) assert(left >= 512 && top >= 243 && bottom <= 302, name + ' ' + [left, top, right, bottom]);
    else if (box === TURN) assert(bottom <= 228, name + ' ' + [left, top, right, bottom]);
    else assert(left >= 120 && top >= 100 && right <= 680 && bottom <= 178, name + ' outside grid ' + [left,top,right,bottom]);
    for (const [l, t, r, b] of stock) {
        const gap = Math.max(left - r, l - right, top - b, t - bottom);
        assert(gap > 0, name + ' overlaps a High3 node');
        minimum = Math.min(minimum, gap);
    }
    samples++;
}
// The moving layers, at both ends of what moves them (they go straight).
for (const [name, r, ends] of [['first', Overlay.FIRST, [[-21, -43, .75], [0, 0, 1]]], ['second', Overlay.SECOND, [[-21 * .75, -43 * .75, .75], [0, 0, 1], [21, 42.75, 4 / 3]]],
    ['left', Overlay.LEFT, [[0, 0, 1]]], ['right', Overlay.RIGHT, [[0, 0, 1]]], ['distance', Overlay.DIST, [[0, 0, 1]]]])
    for (const [dx, dy, k] of ends) {
        const l = r.x + (r.px || 0) * (1 - k) + dx, t = r.y + (r.py || 0) * (1 - k) + dy;
        assert(l >= 0 && t >= 0 && l + r.w * k <= 800 && t + r.h * k <= 286, name + ' ' + [l, t, l + r.w * k, t + r.h * k]);
        samples++;
    }
const turns = [{ kind: 'destination', flag: true }];
for (const dir of ['LEFT', 'STRAIGHT_ON', 'SLIGHT_RIGHT', 'SLIGHT_LEFT', 'RIGHT', 'UTURN_LEFT', 'UTURN_RIGHT',
    'HARD_LEFT', 'HARD_RIGHT', 'NONE']) turns.push({ kind: 'turn', dir });
for (const dir of ['LEFT', 'RIGHT']) {
    for (const kind of ['keep', 'lanechange', 'branch']) turns.push({ kind, dir });
    turns.push({ kind: 'branch', dir: 'HIGHWAY_OUT_' + dir });
}
for (const side of ['left', 'right']) for (let exitAngle = 0; exitAngle < 360; exitAngle += 15)
    for (const exit of [0, 2, 11]) turns.push({ kind: 'roundabout', exit, exitAngle, side });
for (const t of turns) for (const [unit, dist, road] of [
    ['m', '1.0', 'Ég Úmģ'], ['km', '123', 'Невский проспект'], ['yd', '450', 'First Street'],
    ['ft', '70', ''], ['mi', '0,5', 'A very long road in the city centre named after somebody']
]) {
    const turn = Object.assign({ road, unit, dist }, t);
    if (!road) turn.then = { kind: 'turn', dir: 'LEFT' };
    for (const phase of ['PREANNOUNCEMENT','ANNOUNCEMENT','HIGH_GUIDING','HIGH_GUIDING_DETAIL'])
        check('turn ' + phase, TURN, art.turn(Object.assign({phase}, turn), true));
}
for (let n = 1; n <= 13; ++n) for (const rec of [0, Math.floor(n / 2), n - 1])
    for (const dir of ['LEFT', 'STRAIGHT_ON', 'SLIGHT_LEFT', 'RIGHT', 'UTURN_LEFT']) {
        const lanes = Array.from({ length: n }, (_, i) =>
            ({ follow: i === rec ? dir : 'NONE', others: ['STRAIGHT_ON'], hi: i === rec }));
        check('row', ROW, laneStrip(art, { lanes, rec }));
    }
for (const rect of [COMPANION, SOLO]) for (const kind of ['single', 'section', 'inside', null])
    for (const x of [0, 2, 30, 60, 120, 160]) {
        const panel = kind ? { kind, dist: '1 000', unit: 'm' } : null;
        const road = x ? { width: 3.6, cars: [{ kind: 'large', x, width: 2.1 }] } : null;
        if (panel || road) check('context', rect, context(art, layout(road, panel)));
    }
for (const zoom of [-.35, 0, .5, 1]) for (const x of [3, 32, 90, 160]) {
    const road = { width:3.6, left:1, right:1, alpha:1, cars:[{ kind:'car', x, width:1.9, alpha:1 }] };
    const plan = layout(road, {kind:'passive',name:'Avinguda Diagonal',dist:'120',unit:'m'}, true, zoom);
    assert.strictEqual(plan.road.cars.length, 1);
    check('junction and road', COMPANION, context(art, plan));
}
for (const side of ['left', 'right']) for (const [dist, unit] of [['1600','ft'], ['0.3','mi'], ['500','m']])
    check('bend', COMPANION, context(art, layout(null, {kind:'curve', side, dist, unit}, true)));
for (const gap of [1, 150, 900, 2500, 12345]) for (const unit of ['m','mi','km','yd','ft']) for (const exitAngle of [null, 90, 274]) {
    const turn = {kind:'roundabout', side:'right', exit:12, exitAngle, unit, dist:'100', road:'AP-7 / Tarragona',
        shield:'AP-7', then:{kind:'turn', dir:'RIGHT', gap}};
    check('pair', TURN, art.turn(turn, true));
}
console.log('PASS ' + samples + ' pictures, ' + stock.length + ' bounds, minimum gap ' + minimum + ' px');
