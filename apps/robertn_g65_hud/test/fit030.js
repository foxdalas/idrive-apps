// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// High3 desktop measurements in 800 x 480 overlay coordinates. These
// limits describe the normal display. They do not measure windshield
// visibility. The optional JSON is a local set of [left,top,right,bottom]
// bounds, one per node from the High3 viewer, without the sport layouts.
const assert = require('assert');
const fs = require('fs');
const { TURN, ROW, SOLO, COMPANION, laneStrip, layout, context } = require('../package/javascript/context030');
const { pose } = require('../package/javascript/motion030');
const { Art030 } = require('../package/javascript/art030');
const { context: fixture } = require('./fixture');
const Projection = require('../package/javascript/projection');

const stock = process.argv[2] ? Object.values(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) : [
    [120, 183, 458, 380], [458, 205, 680, 380]
];
const art = new Art030();
let minimum = Infinity, samples = 0;
function check(name, box, image) {
    const { x, y, w, h, px = 0, py = 0 } = box;
    assert(image && image.length === 4 * w * h);
    let left = w, right = 0, top = h, bottom = 0;
    for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) {
        if (!image[4 * (j * w + i) + 3]) continue;
        left = Math.min(i, left); right = Math.max(i + 1, right);
        top = Math.min(j, top); bottom = Math.max(j + 1, bottom);
    }
    assert(right > left && bottom > top, name + ' is blank');
    if (box === TURN) {
        const p = pose(0);
        // Translation and scaling may start one tick apart. Bound their
        // independent extremes, including the first partially lit frame.
        left = Math.floor(px + Math.min(left - px, (left - px) * p.scale) + p.x);
        top = Math.floor(py + Math.min(top - py, (top - py) * p.scale) + p.y);
    }
    left += x - 1; top += y - 1; right += x + 1; bottom += y + 1;
    assert(left >= 120 && top >= 100 && right <= 680 && bottom <= 380, name + ' outside grid');
    if (box === ROW) assert(left >= 464 && bottom <= 199);
    else assert(bottom <= 178);
    for (const [l, t, r, b] of stock) {
        const gap = Math.max(left - r, l - right, top - b, t - bottom);
        assert(gap > 0, name + ' overlaps a High3 node');
        minimum = Math.min(minimum, gap);
    }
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
    check('turn', TURN, art.turn(turn, true));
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
check('position', { x: 0, y: 104, w: 800, h: 72 }, art.marker('personal01'));
console.log('PASS ' + samples + ' pictures, ' + stock.length + ' bounds, minimum gap ' + minimum + ' px');

const ctx = fixture();
try {
    const h = new Projection(ctx);
    const shifts = (key) => ctx.settings.item(key).steps;
    let count = 0;
    for (const scale of shifts('hudScale')) {
        ctx.settings.set('hudScale', scale);
        for (const name of Projection.PROFILES) {
            const box = h.positionOf(name).box;
            for (const x of shifts('hudX')) {
                ctx.settings.set('hudX', x);
                for (const y of shifts('hudY')) {
                    ctx.settings.set('hudY', y);
                    const a = h._placement(box);
                    const left = box.x + a.x + box.w * (1 - a.scale) / 2;
                    const top = box.y + a.y + box.h * (1 - a.scale) / 2;
                    assert(left >= 121 && left + box.w * a.scale <= 679, name + ' across');
                    assert(top >= 101 && top + box.h * a.scale <= 179, name + ' down');
                    count++;
                }
            }
        }
    }
    console.log('PASS ' + count + ' instrument scales and offsets');
} finally { ctx.cleanup(); }
