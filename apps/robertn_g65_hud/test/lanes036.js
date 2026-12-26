// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The lanes beside the car's own, from messages formed as the car's own of
// 25 Dec 2026, 18:50:54 to 18:51:12: every lane's centerY 0, the lanes from
// left to right, positionY a share of the lane. And a lane change through
// them: the picture goes on without a break.
const assert = require('assert');
const { Traffic030, sceneFrame } = require('../package/javascript/traffic030');
const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
const { decode } = require('../tools/replay-road');
const { Trace } = require('../package/javascript/trace030');

const W = 3, lane = (laneId, width) => ({ laneId, available: true, centerY: 0, width: width === undefined ? W : width });
const car = (objectId, laneId, positionX, more) => Object.assign({ objectId, classification: 'CAR_WITHOUT_TRAILER', laneId,
    positionX, positionY: 0, absoluteVelocityX: 16, length: 4.5, width: 1.85, height: 1.5, highlighting: 'NONE' }, more);
const scene = (ms, own, y, lanes, cars) => ({ sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 },
    displayState: 'DISPLAY', egoVehicle: { laneId: own, positionY: y, absoluteVelocityX: 16 }, lanes, detectedObjects: cars || [] });
const near = (a, b, why) => assert(Math.abs(a - b) < 1e-6, (why || '') + ' ' + a + ' for ' + b);

// Left and right by the order alone, whatever the IDs.
{
    const at = (lanes, own) => sceneFrame(scene(0, own, 0, lanes)).road.sides.map((s) => [s.id, s.center]);
    assert.deepStrictEqual(at([lane(4), lane(1)], 1), [[4, 3]]);
    assert.deepStrictEqual(at([lane(1), lane(4)], 1), [[4, -3]]);
    assert.deepStrictEqual(at([lane(9), lane(4, 2.8), lane(1), lane(3, 3.2), lane(0)], 1), [[4, 2.9], [3, -3.1]]);
    assert.deepStrictEqual(at([lane(1)], 1), []);
    // One the car does not vouch for keeps its place and is not shown.
    for (const bad of [{ available: false }, { width: 0 }, { width: NaN }, { laneId: -1 }, { laneId: 3 }])
        assert.deepStrictEqual(at([Object.assign(lane(4), bad), lane(1), lane(3)], 1).filter((s) => s[1] > 0), [], JSON.stringify(bad));
    assert.deepStrictEqual(at([null, lane(1), lane(3)], 1), [[3, -3]]);
}
// Places in metres from shares of the lane.
{
    const r = sceneFrame(scene(0, 1, .25, [lane(4), lane(1)], [car(5, 4, 34), car(6, 1, 20, { positionY: .1 }), car(7, 4, 30, { positionY: .7 })])).road;
    near(r.offset, -.75);
    assert.deepStrictEqual(r.neighbors.map((o) => o.id), [5]);
    near(r.neighbors[0].lateral, 3 - .75);
    near(r.cars[0].lateral, .3 - .75);
}
// A change to the left lane at 80 ms a message, seen every 20 ms.
function drive(lists, animate) {
    let now = 0, y = 0, own = 1, moved = 0;
    const t = new Traffic030(() => now), road = new DynamicRoad({ hit() {} }), out = [];
    t.enable(true);
    let next = 0, y3 = 0;
    for (; now <= 6000; now += 20) {
        if (now >= next) {
            next += 80;
            if (now > 2000) y += .04;
            if (y > .5) { y -= 1; own = 4; moved = W; }
            if (own === 4 && y > 0) y = 0;
            // The width swings as the car's does.
            const swing = (l) => Object.assign({}, l, { width: l.width + (now / 80 % 5 - 2) * .04 });
            t.push(scene(now, own, y, lists(own).map(swing), [car(5, 4, 34, { highlighting: own === 4 ? 'FOLLOWING' : 'NONE' }), car(6, 1, 25, { highlighting: own === 1 ? 'FOLLOWING' : 'NONE' })]));
        }
        const r = t.view(animate), u = r && road.update(r);
        // The car's place on the road, from the middle of the first lane.
        if (u && u.pose) y3 = u.pose.pose[1];
        out.push({ now, r, u, at: r && (r.lane === 4 ? 3.5 : 0) - y3 });
    }
    assert.strictEqual(moved, W);
    return out;
}
{
    const seen = drive(() => [lane(4), lane(1)], true).filter((s) => s.now > 1600);
    assert(seen.every((s) => s.r && s.r.alpha === 1), 'the road never goes');
    assert.deepStrictEqual([seen[0].r.lane, seen[seen.length - 1].r.lane], [1, 4]);
    near(seen[seen.length - 1].at, 3.5);
    seen.forEach((s, i) => { if (i) assert(s.at >= seen[i - 1].at - .02 && s.at - seen[i - 1].at < .08, s.now + ': ' + seen[i - 1].at + ' to ' + s.at); });
    // The lane left stands beside at once, with no second look at it.
    for (const s of seen) assert.deepStrictEqual(s.r.sides.map((l) => [l.id, Math.sign(l.center)]), s.r.lane === 1 ? [[4, 1]] : [[1, -1]]);
    // The drawn road jumps to the new lane's frame, not led over to it.
    const turn = seen.find((s, i) => i && s.r.lane !== seen[i - 1].r.lane);
    const before = seen[seen.indexOf(turn) - 1].at, from = turn.u.pose.keys ? turn.u.pose.keys[0][2] : turn.u.pose.pose[1];
    assert(turn.u.model && turn.u.pose && Math.abs(3.5 - from - before) < .16, 'from ' + (3.5 - from) + ', it was at ' + before);
    assert.strictEqual(seen.filter((s) => s.u.model).length, 1, 'and is built anew only there');
    // Both cars were known: the one now ahead does not fade in anew.
    assert(turn.r.cars.some((c) => c.id === 5 && c.alpha === 1));
}
// The other lane listed only once the car is in it, and without motion.
assert(drive((own) => own === 1 ? [lane(1)] : [lane(4), lane(1)], true).filter((s) => s.now > 1600).every((s) => s.r && s.r.alpha === 1));
assert(drive(() => [lane(4), lane(1)], false).filter((s) => s.now > 1600).every((s) => s.r));
// Not known to be beside, or the car elsewhere in it: a new history.
{
    const cut = (s) => s.filter((x) => x.now > 1600).some((x) => !x.r || x.r.alpha < 1);
    assert(cut(drive((own) => [lane(own)], true)));
    let now = 0;
    const t = new Traffic030(() => now, { playout: 100 });
    t.enable(true);
    for (; now < 1500; now += 50) t.push(scene(now, 1, 0, [lane(4), lane(1)]));
    assert(t.view(true));
    t.push(scene(now, 4, 0, [lane(4), lane(1)]));
    assert.strictEqual(t.view(true), null, 'another number for the same lane');
}
// What the recording keeps of it plays back the same.
{
    const s = scene(80, 1, .25, [lane(4), lane(1, 3.2), lane(3)], [car(5, 4, 34), car(6, 1, 20)]), trace = new Trace();
    Object.assign(s.egoVehicle, { lsaState: { lsaManeuver: 0, laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 1 },
        accState: { accState: 'OFF', followingState: 'NOT_FOLLOWING', desiredDistanceSteps: 'TWO_STEPS' } });
    const f = sceneFrame(s);
    trace.add(f, 100);
    const back = sceneFrame(decode(trace.take()).scene).road;
    near(back.offset, f.road.offset);
    assert.deepStrictEqual(back.sides.map((l) => +l.center.toFixed(2)), f.road.sides.map((l) => +l.center.toFixed(2)));
    near(back.neighbors[0].lateral, f.road.neighbors[0].lateral);
}
console.log('PASS lanes by their order, places by the share of a lane, a lane change without a break, playback');
