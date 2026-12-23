// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Independent numeric expectations from sHUD 4.62.12. This checks our
// translation of the layout, not registration on a physical windshield.
const assert = require('assert');
const { TURN, ROW, laneStrip } = require('../package/javascript/context030');
const { ENTER, LANES_IN, pose, step, tracks, opacity } = require('../package/javascript/motion030');
const { Tracker } = require('../package/javascript/nav');
const { Art030 } = require('../package/javascript/art030');
const { reply } = require('./events030');

function geometry() {
    // The G65 frame unscaled at (0,46): the primary panel at (487,161)
    // (G65 (487,115)), the pivot of its entrance; the lane row from (513,244).
    assert.deepStrictEqual([TURN.x + TURN.px, TURN.y + TURN.py], [487, 161]);
    assert.deepStrictEqual([ROW.x, ROW.y, ROW.w, ROW.h], [512, 243, 288, 58]);
    assert.deepStrictEqual([ENTER, LANES_IN], [500, 1000]);
    assert.deepStrictEqual(pose(0), { x: -21, y: -43, scale: .75, alpha: 0 });
    assert.deepStrictEqual(pose(250), { x: -10.5, y: -21.5, scale: .875, alpha: .5 });
    assert.deepStrictEqual(pose(500), { x: 0, y: 0, scale: 1, alpha: 1 });
    assert.deepStrictEqual(pose(501), pose(500));
    assert.deepStrictEqual(tracks().map((t) => t.keys), [
        [[0, -21, -43, 0], [500, 0, 0, 0]], [[0, .75, .75, 1], [500, 1, 1, 1]]
    ]);
    for (let t = 0; t <= 1200; t += 50) {
        for (const ms of [ENTER, LANES_IN]) {
            assert(Math.abs(opacity(t, ms) - Math.min(1, t / ms)) < 1 / 255);
        }
    }
    const art = new Art030();
    assert.strictEqual(laneStrip(art, null), null);
    const strip = laneStrip(art, { lanes: Array.from({ length: 7 }, () => ({ hi: true, follow: 'LEFT' })) });
    assert.strictEqual(strip.length, ROW.w * ROW.h * 4);
    assert(strip.some(Boolean));
    // White ink's extent, in slot coordinates.
    const ink = (px, r, x0, x1) => {
        let l = 1e9, t = 1e9, rr = -1, b = -1;
        for (let y = 0; y < r.h; ++y) for (let x = x0 || 0; x < (x1 || r.w); ++x) {
            const i = (y * r.w + x) * 4;
            if (px[i + 3] > 128 && px[i] > 200 && px[i + 1] > 200 && px[i + 2] > 200) {
                l = Math.min(l, x); rr = Math.max(rr, x); t = Math.min(t, y); b = Math.max(b, y);
            }
        }
        return [l + r.x, t + r.y, rr + r.x, b + r.y];
    };
    const turn = art.turn({ kind: 'turn', dir: 'RIGHT', road: 'Park', dist: '175', unit: 'm' }, true);
    const arrow = ink(turn, TURN, 0, 487 + 65 - TURN.x), text = ink(turn, TURN, 487 + 65 - TURN.x);
    assert(arrow[0] >= 494 && arrow[1] >= 168 && arrow[2] < 546 && arrow[3] < 220, 'the arrow in its 52 px box at (494,168): ' + arrow);
    assert(text[0] >= 552 && text[0] <= 555 && text[2] < 487 + 286, 'text from x=552: ' + text);
    assert(text[1] >= 161 && text[3] <= 161 + 65, 'text inside the panel: ' + text);
    for (const [n, firstX] of [[2, 567], [3, 567], [4, 567], [5, 549], [6, 528]]) {
        const row = laneStrip(art, { lanes: Array.from({ length: n }, (_, i) => ({ follow: 'STRAIGHT_ON', hi: i === 0 })) });
        const first = ink(row, ROW, 0, firstX - ROW.x + 33);
        assert(Math.abs((first[0] + first[2]) / 2 - (firstX + 16)) <= 1, n + ' lanes: first icon at ' + firstX + ': ' + first);
    }
}

function labels(provider) {
    const t = Tracker();
    t.field(provider, 'projectedGuidanceActive', true, 10);
    t.field('phone', 'currentRoad', { elements: [{ icon: { text: 'B-10' } }, { spacer: 'SLASH' },
        { text: 'Ronda\u00a0Litoral' }, { icon: { iconHandle: 42 } }] }, 15);
    let at = 30;
    function ask(distance, unit, desc, uid, direction) {
        const a = { intersection: { uid, formattedDistance: { distance, unit }, direction: direction || 'RIGHT',
            description: { elements: desc ? [{ text: desc }] : [] }, distanceToDestination: 7100 } };
        const b = { intersection: { uid: uid + 1, direction: 'LEFT', distanceToDestination: 7020 } };
        at += 100;
        t.events(reply(a, b), at, at - 5);
        return t.view('route', at).show;
    }
    const far = ask('3,1', 'KM', 'Via Júlia', 1);
    assert(far.projected);
    assert.strictEqual(far.road, 'B-10 / Ronda Litoral');
    assert.strictEqual(ask('3001', 'METER', 'Via Júlia', 1).road, far.road);
    const near = ask('3', 'KM', 'Via Júlia', 1);
    assert.strictEqual(near.road, 'Via Júlia');
    assert.strictEqual(step(far), step(near));
    assert.strictEqual(ask('2', 'MILE_US', 'Via Júlia', 1).road, far.road);
    assert.strictEqual(ask('1.8', 'MILE_UK', 'Via Júlia', 1).road, near.road);
    assert.strictEqual(ask('100', 'METER', null, 2).road, far.road);
    const next = ask('80', 'METER', 'Park Avenue', 2);
    assert.strictEqual(far.shield, 'B-10');
    // SlopeHud's second panel: the next step at any distance.
    assert.strictEqual(near.then.gap, 80);
    assert.strictEqual(next.then.gap, 80);
    assert.strictEqual(next.then.dir, 'LEFT');
    assert.strictEqual(step(next), step(near));
    assert.notStrictEqual(step(ask('65', 'METER', 'Park Avenue', 3, 'LEFT')), step(next));
    t.field('phone', 'available', false, at);
    assert.strictEqual(ask('3.1', 'KM', 'Park Avenue', 3).road, '');
    t.field('phone', 'currentRoad', { elements: [{ text: 'Old' }] }, ++at);
    t.field(provider, 'projectedGuidanceActive', false, ++at);
    t.field(provider, 'projectedGuidanceActive', true, ++at);
    assert.strictEqual(ask('200', 'METER', null, 4).road, '');
}
geometry();
labels('carplay');
labels('androidauto');
console.log('PASS sHUD geometry, timed poses, lane offsets, 3 km road labels, projected step changes and resets');
