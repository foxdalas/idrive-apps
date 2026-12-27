// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The bend of the 3D road from the car's lane clothoid, on synthetic 030
// samples: only a valid message gives a shape (a mask with a bit of a
// member read, a reduced qualifier: none), what a rejection logs and how often, the
// shape's own subscriptions, that only a new measurement by the source's
// own timestamp renews a shape (a repeated or replayed message never
// does), the ego pair of LaneBoundaries, the filter (smooth, clamped,
// held, eased back), the pose value's keys, and that without a shape, or
// with "Bend the road" off, the scene sends what it always did. Where a headless Chromium is present, the bent
// road is drawn (tools/preview3d.js; G65_SHOTS=<dir> keeps the pictures).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('../package/javascript/geometry030');
const B = require('../package/javascript/scene3d/bend');
const { DynamicRoad } = require('../package/javascript/scene3d/dynamic');
const { Gaps } = require('../package/javascript/scene3d/gaps');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const { Sources030 } = require('../package/javascript/sources030');
const glsl = require('../package/javascript/scene3d/glsl');
const preview = require('../tools/preview3d');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-9), a + ' vs ' + b);
const ok = { eventDataQualifier: 0, extendedQualifier: 0 };
// Each synthetic message is a new measurement, 50 ms after the last one
// by the source's own stamp, unless a test gives the stamp itself.
let tick = 100000;
const std = (n) => ({ seconds: Math.floor(n / 20), nanoseconds: n % 20 * 50000000, sync_state: 0 });
const seg = (o) => Object.assign({ invalid_flags: 0, angle: 0.01, curvature: 0.004, curvature_change: 0.00003, valid_length: 80 }, o);
const model = (lane, segment, top) => Object.assign({ timestamp: std(++tick) }, ok, top, { egoLane: Object.assign({ invalidFlags: 0,
    centerLine: { numSegments: 1, startPoint: { commonPoint2DInvalidFlags: 0, x: 0, y: 0.2 }, segments: [seg(segment)] } }, lane),
leftLane: { invalidFlags: 255 }, rightLane: { invalidFlags: 255 } });
// The angle of a line is in degrees: 0.02 rad here.
const DEG = 180 / Math.PI;
const edge = (o, base, params) => Object.assign({ laneBoundaryInvalidFlags: 0, modelQualifier: 0,
    pointSegment1: { commonPoint2DInvalidFlags: 0, x: 0, y: 1.8 },
    baseSegment1: Object.assign({ commonClothoidBaseInvalidFlags: 0, angle: 0.02 * DEG, curvature: 0.002 }, base),
    parametersSegment1: Object.assign({ commonClothoidParametersInvalidFlags: 0, curvatureChange: 0, validLength: 60 }, params) }, o);
const at = (y, flags) => ({ pointSegment1: { commonPoint2DInvalidFlags: flags || 0, x: 0, y } });
// The ego lane's two boundaries: 1.8 m to the left, 1.7 m to the right.
const pair = (l, r, lp, rp) => [edge(at(1.8), l, lp), edge(at(-1.7), r, rp)];
const bounds = (edges, top) => Object.assign({ counter: ++tick % 65536, timestamp: tick * 50 }, ok, top, { laneBoundaryFront: edges });

// 1. Validation: a shape only from a wholly valid message. ----------------
let r = G.inspect(1, model());
assert.strictEqual(r.k, 100400);
assert.deepStrictEqual(r.shape, { k: 0.004, c: 0.00003, heading: 0.01, length: 80, offset: 0.2 });
// One bit a Float member, those beyond all set (lines030.js): what the
// drives of 24 and 25 Dec 2026 sent is valid.
r = G.inspect(1, model({ invalidFlags: 252 }, { invalid_flags: 240 }));
assert.strictEqual(r.shape.k, 0.004);
// A bit of a member read, or spare bits neither all set nor all clear,
// rejects the message with the field's code and the value found there.
for (const mask of [1, 4, 8, 16, 32, 64, 128, 253, 255, 3, 'x', null, undefined, 0.5]) {
    r = G.inspect(1, model({ invalidFlags: mask }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 8, mask, undefined], 'egoLane.invalidFlags ' + mask);
    r = G.inspect(1, model({}, { invalid_flags: mask }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 12, mask, undefined], 'invalid_flags ' + mask);
    // A line's bit 2 is its vertical curvature's, which nothing reads.
    const line = mask === 4 ? 1 : mask;
    r = G.inspect(2, bounds([edge({ laneBoundaryInvalidFlags: line })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 16, line, undefined], 'laneBoundaryInvalidFlags ' + line);
    r = G.inspect(2, bounds([edge({}, { commonClothoidBaseInvalidFlags: mask })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 21, mask, undefined], 'base flags ' + mask);
    // One of the ego pair flagged: the other alone is no shape.
    for (const bad of [{ laneBoundaryInvalidFlags: line }, null])
        assert.strictEqual(G.inspect(2, bounds([Object.assign(edge(at(1.8), bad ? {} : { commonClothoidBaseInvalidFlags: mask }), bad),
            edge(at(-1.7))])).shape, undefined, 'half a pair ' + mask);
}
for (const mask of [1, 2, 128, 253, 254, 255]) {
    r = G.inspect(2, bounds([edge({}, {}, { commonClothoidParametersInvalidFlags: mask })]));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-2, 18, mask, undefined], 'parameter flags ' + mask);
}
// The qualifiers are their own enums: reduced (1), unavailable (2) and
// invalid (255) reject the message, by number or by name.
for (const q of [1, 2, 255, 'EVENT_DATA_AVAILABLE_REDUCED', 'EVENT_DATA_NOT_AVAILABLE', undefined]) {
    r = G.inspect(1, model({}, {}, { eventDataQualifier: q }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-3, 1, q, undefined]);
    r = G.inspect(2, bounds(pair(), { eventDataQualifier: q }));
    assert.deepStrictEqual([r.k, r.code, r.value, r.shape], [-3, 1, q, undefined]);
}
r = G.inspect(1, model({}, {}, { extendedQualifier: 'SENSOR_BLOCKED' }));
assert.deepStrictEqual([r.code, r.value], [2, 'SENSOR_BLOCKED']);
assert.ok(G.inspect(1, model({}, {}, { eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE' })).shape);
// Members out of bounds: no change, no heading; an absurd length, no shape.
r = G.inspect(1, model({}, { curvature_change: 1, angle: 3 }));
assert.deepStrictEqual([r.shape.c, r.shape.heading], [0, null]);
assert.strictEqual(G.inspect(1, model({}, { valid_length: 1e6 })).shape, null);
assert.strictEqual(G.inspect(1, model({}, { curvature: NaN })).code, 23);

// LaneBoundaries: the ego lane's two boundaries only, and only in agreement.
r = G.inspect(2, bounds(pair({ curvature: 0.002 }, { curvature: 0.003 }, { validLength: 40 })));
assert.strictEqual(r.k, 100200);                        // the recording sample is the first valid entry, as ever
near(r.shape.k, 0.0025); near(r.shape.length, 40); near(r.shape.heading, 0.02); near(r.shape.offset, 0.05);
// Other lanes' boundaries beside them change nothing, whatever they hold
// and wherever in the list they are.
const far = [edge(at(5.4), { curvature: -0.05 }), edge(at(-5.2), { curvature: 0.09 })];
r = G.inspect(2, bounds([far[0]].concat(pair({ curvature: 0.002 }, { curvature: 0.003 }), [far[1]])));
near(r.shape.k, 0.0025);
// Opposite curves never cancel into a straight road: no shape.
r = G.inspect(2, bounds(pair({ curvature: 0.004 }, { curvature: -0.004 })));
assert.deepStrictEqual([r.shape, r.why], [undefined, 'the ego boundaries disagree in curvature']);
r = G.inspect(2, bounds(pair({ curvature: 0.004 }, { curvature: 0.0056 })));
assert.strictEqual(r.shape, undefined, 'beyond the tolerance');
assert.ok(G.inspect(2, bounds(pair({ curvature: 0.004 }, { curvature: 0.0054 }))).shape, 'within it');
// Opposite curves never average to a straight road: above the noise
// floor of 0.0003 1/m on either side they are no pair, however mild.
for (const k of [0.0004, 0.0007, 0.00075]) for (const sign of [1, -1]) {
    r = G.inspect(2, bounds(pair({ curvature: k * sign }, { curvature: -k * sign })));
    assert.deepStrictEqual([r.shape, r.why], [undefined, 'the ego boundaries bend opposite ways'], 'opposite ' + k);
}
assert.strictEqual(G.inspect(2, bounds(pair({ curvature: 0.0012 }, { curvature: -0.0001 }))).why, 'the ego boundaries bend opposite ways');
r = G.inspect(2, bounds(pair({ curvature: 0.0002 }, { curvature: -0.0002 })));
assert.strictEqual(r.shape.k, 0, 'both straight within the noise');
assert.ok(G.inspect(2, bounds(pair({ curvature: 0.0007 }, { curvature: 0 }))).shape, 'one straight, one mild');
// A boundary without a valid heading cannot be checked against the other.
for (const side of [0, 1]) for (const angle of [undefined, null, 'x', 25]) {
    const e = pair(side ? {} : { angle }, side ? { angle } : {});
    r = G.inspect(2, bounds(e));
    assert.deepStrictEqual([r.shape, r.why], [undefined, 'an ego boundary has no valid heading'], 'heading ' + angle);
}
r = G.inspect(2, bounds(pair({ angle: 0.05 * DEG }, { angle: -0.05 * DEG })));
assert.deepStrictEqual([r.shape, r.why], [undefined, 'the ego boundaries disagree in heading']);
// One boundary, both on one side, a far pair, or no valid start point:
// nothing says it is the ego lane.
for (const [edges, why] of [
    [[edge(at(1.8))], 'no boundary on both sides of the ego'],
    [[edge(at(1.8)), edge(at(5.3))], 'no boundary on both sides of the ego'],
    [[edge(at(1.8)), edge(at(-1.7, 1))], 'no boundary on both sides of the ego'],
    [[edge(at(1.8)), edge({ pointSegment1: undefined })], 'no boundary on both sides of the ego'],
    [[edge(at(1.8)), edge({ pointSegment1: { commonPoint2DInvalidFlags: 0, x: 80, y: -1.7 } })], 'no boundary on both sides of the ego'],
    [[edge(at(5.3)), edge(at(-5.3))], 'the nearest boundaries are no lane apart'],
    [[edge(at(0.4)), edge(at(-0.4))], 'the nearest boundaries are no lane apart']]) {
    r = G.inspect(2, bounds(edges));
    assert.deepStrictEqual([r.k, r.shape, r.why], [100200, undefined, why]);
}
// A boundary whose model qualifier is reduced, unfilled or missing gives
// a recording sample as before, but is no half of a pair.
for (const q of [1, 2, 255, 'LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED', undefined]) {
    r = G.inspect(2, bounds([edge(at(1.8)), Object.assign(edge(at(-1.7)), { modelQualifier: q })]));
    assert.deepStrictEqual([r.k, r.shape], [100200, undefined], 'modelQualifier ' + q);
}
assert.ok(G.inspect(2, bounds([edge(at(1.8)), Object.assign(edge(at(-1.7)), { modelQualifier: 'LANE_BOUNDARY_MODEL_AVAILABLE' })])).shape);

// 2. Only a new measurement renews a shape. --------------------------------
{
    // The sequence itself: learnt, then forward only.
    const p = new G.Progress();
    const T = (ms) => ({ t: ms }), run = (list, at, key) => list.map((ms, n) => p.step((key || T)(ms), at + n * 10));
    assert.deepStrictEqual([p.step(T(50000), 0), p.step(T(50000), 10), p.step(T(50040), 20), p.step(T(50040), 30), p.step(T(50000), 40),
        p.step(T(50080), 50), p.step(null, 60)], ['learn', 'dup', 'new', 'dup', 'old', 'new', 'none']);
    // A jump beyond 2 s ahead is no step of this sequence, and two of them
    // are no restart yet; the sequence itself goes on.
    assert.deepStrictEqual(run([54000, 54040, 50120, 54080], 70), ['old', 'old', 'new', 'old']);
    // A little below the mark is reordering or a replay, never a restart:
    // however many of them come, and in whatever order.
    assert.deepStrictEqual(run([49000, 49040, 49080, 49120, 49160, 49200], 110), ['old', 'old', 'old', 'old', 'old', 'old']);
    assert.ok(run(Array.from({ length: 200 }, (_, n) => 45000 + n * 20), 170).every((x) => x === 'old'), 'a long run below the mark');
    assert.strictEqual(p.step(T(50160), 2170), 'new');
    // A restart far back (more than 10 s): taken over at its third forward
    // message; a message seen before in between starts that over.
    assert.deepStrictEqual(run([20000, 20040, 50160, 20080, 20120, 20160, 20200], 2180), ['old', 'old', 'dup', 'old', 'old', 'new', 'new']);
    // The mark is the new epoch's: nothing at or below it, nor the old epoch again.
    assert.deepStrictEqual(run([20160, 20200, 20120, 50160, 50120], 2250), ['old', 'dup', 'old', 'old', 'old']);
    // A changed sync_state is a restart too, with the same three messages.
    assert.deepStrictEqual(run([19000, 19040, 19080], 2300, (ms) => ({ t: ms, s: 1 })), ['old', 'old', 'new']);
    // After 1 s of silence: two messages ahead of the mark, three below it.
    const S = (ms) => ({ t: ms, s: 1 });
    assert.deepStrictEqual(run([19120, 19160], 3400, S), ['learn', 'new']);
    assert.deepStrictEqual(run([18000, 18040, 18080, 18120], 4500, S), ['learn', 'learn', 'new', 'new']);
    // The provider gone: the same. What was seen before the outage is a
    // replay after it too, in a loop for as long as it likes.
    p.gap();
    for (let n = 0; n < 50; ++n) assert.deepStrictEqual(run([18040, 18080, 18120, 19160], 4600 + n * 40, S), ['learn', 'learn', 'dup', 'learn']);
    assert.deepStrictEqual(run([18160, 18200], 6600, S), ['learn', 'new']);
    // The review's two patterns on the sequence itself, for both kinds of
    // stamp: after 99 and 100 were taken, 97 to 100 again in a loop, and
    // older messages between repeats of the newest.
    for (const key of [(n) => ({ t: n * 50, s: 0 }), (n) => ({ c: n, t: n * 50 })]) {
        const w = new G.Progress();
        let now = 0;
        const step = (n) => w.step(key(n), now += 50);
        assert.deepStrictEqual([step(99), step(100)], ['learn', 'new']);
        assert.deepStrictEqual([97, 100, 98, 100, 99, 100].map(step), ['old', 'dup', 'old', 'dup', 'old', 'dup']);
        for (let n = 0; n < 100; ++n) assert.deepStrictEqual([97, 98, 99, 100].map(step), ['old', 'old', 'old', 'dup'], 'cycle ' + n);
        assert.deepStrictEqual([96, 95, 94, 93, 101].map(step), ['old', 'old', 'old', 'old', 'new']);
        // The same when the newest was never repeated, and when the loop
        // is all the source sends from its first message on.
        const v = new G.Progress();
        now = 0;
        const go = (n) => v.step(key(n), now += 50);
        for (let n = 0; n < 100; ++n) assert.deepStrictEqual([97, 98, 99, 100].map(go).filter((x) => x === 'new').length, n ? 0 : 3, 'loop ' + n);
    }
    // The counter with its timestamp: wraps; one without the other is no step.
    const q = new G.Progress(), C = (c, t) => ({ c, t });
    assert.deepStrictEqual([q.step(C(65534, 100), 0), q.step(C(65535, 150), 10), q.step(C(1, 250), 20), q.step(C(2, 250), 30),
        q.step(C(1, 300), 40), q.step(C(1, 250), 50), q.step(C(300, 400), 60), q.step(C(2, 4294967290), 70), q.step(C(3, 5), 80)],
    ['learn', 'new', 'new', 'old', 'old', 'dup', 'old', 'old', 'old']);
    // A counter that keeps going forward over older or repeated timestamps
    // is no restart (the counter wraps; 101 after 100 is not 65535 back):
    // the re-stamped messages are never new, however long it goes on.
    {
        const r = new G.Progress();
        let c = 1, now = 0;
        const got = [];
        for (const t of [4850, 4900, 4950, 5000]) got.push(r.step(C(c++, t), now += 50));
        for (let k = 0; k < 50; ++k) for (const t of [4850, 4900, 4950, 5000]) got.push(r.step(C(c++, t), now += 50));
        assert.deepStrictEqual(got.slice(4).filter((x) => x === 'new'), [], 'counter forward, timestamps cycling: never new');
        const w = new G.Progress();
        const seq = [[99, 4950], [100, 5000], [101, 4800], [102, 4850], [103, 4900]].map(([cc, tt], k) => w.step(C(cc, tt), k * 50));
        assert.notStrictEqual(seq[4], 'new', 'older timestamps under a forward counter end not new: ' + seq);
        assert.deepStrictEqual(seq.slice(2), ['old', 'old', 'old']);
        // The same across the counter's wrap.
        const x = new G.Progress();
        const wrap = [[65534, 4950], [65535, 5000], [0, 4800], [1, 4850], [2, 4900]].map(([cc, tt], k) => x.step(C(cc, tt), k * 50));
        assert.deepStrictEqual(wrap.slice(2), ['old', 'old', 'old'], 'across the wrap: ' + wrap);
        // Replay after a gap: the same timestamps again under newer counters,
        // each batch after a pause past the 1 s gap. Never new.
        {
            const g = new G.Progress();
            let cc = 97, tm = 0;
            const out = [];
            for (let b = 0; b < 6; ++b) {
                for (const ts of [4850, 4900, 4950, 5000]) { out.push(g.step(C(cc++, ts), tm)); tm += 50; }
                tm += 1100;
                if (b === 2) g.gap();
            }
            assert.deepStrictEqual(out.slice(4).filter((v) => v === 'new'), [], 'replayed batches after a gap: ' + out.slice(4));
            // A genuine restart that reuses one remembered timestamp is taken
            // once fresh timestamps follow.
            const fresh = [[200, 5000], [201, 9000], [202, 9050], [203, 9100]].map(([c2, t2], k) => g.step(C(c2, t2), tm + 2000 + k * 50));
            assert.ok(fresh.includes('new'), 'a restart with fresh timestamps is taken: ' + fresh);
        }
        // A real far restart (counter far back, new timestamps) is still taken.
        const y = new G.Progress();
        y.step(C(5000, 100000), 0); y.step(C(5001, 100050), 50);
        const re = [[10, 1000], [11, 1050], [12, 1100]].map(([cc, tt], k) => y.step(C(cc, tt), 100 + k * 50));
        assert.strictEqual(re[2], 'new', 'a far restart is taken at its third message: ' + re);
    }
    assert.deepStrictEqual(G.stampOf(1, { timestamp: { seconds: 7, nanoseconds: 250000000, sync_state: 1 } }), { t: 7250, s: 1 });
    for (const t of [undefined, {}, { seconds: 7 }, { seconds: -1, nanoseconds: 0 }, { seconds: 7, nanoseconds: 1e9 }, { seconds: 7.5, nanoseconds: 0 },
        { seconds: 7, nanoseconds: 0, sync_state: 255 }, { seconds: 7, nanoseconds: 0, sync_state: 'KSTDTIMESTAMPSYNCSTATE_INVALID' }])
        assert.strictEqual(G.stampOf(1, { timestamp: t }), null);
    assert.deepStrictEqual(G.stampOf(2, { counter: 9, timestamp: 77 }), { c: 9, t: 77 });
    for (const m of [{ counter: 9 }, { timestamp: 77 }, { counter: 65536, timestamp: 1 }, { counter: 1, timestamp: -1 }, { counter: '1', timestamp: 1 }])
        assert.strictEqual(G.stampOf(2, m), null);
}
// The review's case: the identical message delivered again every 100 ms
// for 10 s (a cache, a replay, a frozen provider). It never becomes a
// shape, and one that was a shape runs out after 400 ms and stays out.
for (const i of [1, 2]) {
    let now = 0;
    const lines = [];
    const shapes = new G.Shapes(() => now, { info: (m) => lines.push(m) }), b = new B.RoadBend();
    const make = () => (i === 1 ? model() : bounds(pair()));
    const frozen = make();
    for (; now <= 10000; now += 100) { assert.strictEqual(shapes.take(i, frozen, G.inspect(i, frozen)), false); b.update(shapes.shape(), now); }
    assert.deepStrictEqual([shapes.shape(), b.state, b.k, b.split], [null, 'straight', 0, false], 'a repeated first message');
    assert.ok(new RegExp('^road geometry ' + G.feeds[i][1] + ' valid but not taken \\(the same timestamp again\\): event=0 ').test(lines[0]), lines[0]);
    // A live stream, then the last message repeated for ever.
    let last;
    for (let n = 0; n < 20; ++n, now += 100) { last = make(); shapes.take(i, last, G.inspect(i, last)); b.update(shapes.shape(), now); }
    assert.ok(shapes.shape() && b.state === 'following' && b.k > 0, 'a live stream is followed');
    const stamped = shapes.shape().at;
    for (let n = 0; n < 100; ++n, now += 100) {
        assert.strictEqual(shapes.take(i, last, G.inspect(i, last)), false);
        b.update(shapes.shape(), now);
        const s = shapes.shape();
        assert.ok(!s || (s.at === stamped && now - stamped < G.SHAPE_FRESH_MS), 'a repeat never renews');
    }
    assert.deepStrictEqual([shapes.shape(), b.state, b.k], [null, 'straight', 0], 'source ' + i + ' after 10 s of repeats');
    // The watermark outlasts the shape: the old message again, and ones
    // older still, are nothing; the stream moving on is taken at once.
    const older = Object.assign({}, last, i === 1 ? { timestamp: std(5) } : { counter: (last.counter + 65000) % 65536, timestamp: last.timestamp - 500 });
    for (const m of [last, older, last]) { now += 100; assert.strictEqual(shapes.take(i, m, G.inspect(i, m)), false); assert.strictEqual(shapes.shape(), null); }
    now += 100;
    const next = make();
    assert.strictEqual(shapes.take(i, next, G.inspect(i, next)), true);
    assert.strictEqual(shapes.shape().at, now);
    // The review's patterns on the shape: older messages between repeats
    // of the newest, then the last four in a loop every 50 ms. None is a
    // shape again, the held one runs out, and the next real one is taken.
    const recent = [make(), make(), make(), make()];
    for (const m of recent) { now += 50; assert.strictEqual(shapes.take(i, m, G.inspect(i, m)), true); }
    for (const n of [0, 3, 1, 3, 2, 3]) { now += 50; assert.strictEqual(shapes.take(i, recent[n], G.inspect(i, recent[n])), false, 'interleaved ' + n); }
    for (let n = 0; n < 400; ++n) {
        now += 50;
        assert.strictEqual(shapes.take(i, recent[n % 4], G.inspect(i, recent[n % 4])), false, 'source ' + i + ' replay ' + n);
        b.update(shapes.shape(), now);
    }
    assert.deepStrictEqual([shapes.shape(), b.state, b.k], [null, 'straight', 0], 'source ' + i + ' after 20 s of replay');
    now += 50;
    const fresh = make();
    assert.strictEqual(shapes.take(i, fresh, G.inspect(i, fresh)), true);
    // A little back (5 s) without an outage is no restart: never taken.
    tick -= 100;
    for (let n = 0; n < 50; ++n) { now += 50; const m = make(); assert.strictEqual(shapes.take(i, m, G.inspect(i, m)), false, 'a small step back'); }
    tick += 60;
    // A restart (the stamps go far back): not trusted until it has moved
    // forward three times.
    tick -= 3000;
    const taken = [];
    for (let n = 0; n < 4; ++n) { now += 100; const m = make(); taken.push(shapes.take(i, m, G.inspect(i, m))); }
    assert.deepStrictEqual(taken, [false, false, true, true], 'restart of source ' + i);
    // A valid message without a usable stamp is no shape.
    now += 100;
    const bare = Object.assign(make(), i === 1 ? { timestamp: { seconds: 1, nanoseconds: 0, sync_state: 255 } } : { counter: undefined });
    assert.strictEqual(shapes.take(i, bare, G.inspect(i, bare)), false);
    // An invalid new message withdraws the shape; a repeated invalid one
    // (a replay) does not touch a newer valid one.
    now += 100;
    let m = make(); assert.ok(shapes.take(i, m, G.inspect(i, m)) && shapes.shape());
    const invalid = i === 1 ? model({ invalidFlags: 1 }) : bounds([edge({ laneBoundaryInvalidFlags: 1 })]);
    now += 100; shapes.take(i, invalid, G.inspect(i, invalid));
    assert.strictEqual(shapes.shape(), null);
    now += 100; m = make(); assert.ok(shapes.take(i, m, G.inspect(i, m)));
    now += 100; shapes.take(i, invalid, G.inspect(i, invalid));
    assert.ok(shapes.shape(), 'an old invalid message is ignored');
    // The provider gone and back: learnt again, the first message alone is not trusted.
    shapes.lost(i);
    assert.strictEqual(shapes.shape(), null);
    now += 100; m = make(); assert.strictEqual(shapes.take(i, m, G.inspect(i, m)), false);
    now += 100; m = make(); assert.strictEqual(shapes.take(i, m, G.inspect(i, m)), true);
}
// LaneBoundaries: the counter moving on over one unchanged timestamp is
// the same measurement sent again; with the timestamp it is new.
{
    let now = 0;
    const shapes = new G.Shapes(() => now);
    const send = (c, t) => { now += 100; const m = bounds(pair(), { counter: c, timestamp: t }); return shapes.take(2, m, G.inspect(2, m)); };
    assert.deepStrictEqual([send(10, 500), send(11, 550), send(12, 550), send(13, 550), send(14, 600)], [false, true, false, false, true]);
}

// 3. The rejection log: field, value, qualifiers and masks; rate-limited. --
{
    let now = 0;
    const lines = [];
    const shapes = new G.Shapes(() => now, { info: (m) => lines.push(m) });
    const feed = (i, v) => shapes.take(i, v, G.inspect(i, v));
    const bad = model({ invalidFlags: 4 });
    bad.leftLane = { invalidFlags: 0 };
    feed(1, bad);
    assert.deepStrictEqual(lines, ['road geometry RoadModel rejected at egoLane.invalidFlags=4: event=0 extended=0 ' +
        'egoLane.invalidFlags=4 left=0 right=255 numSegments=1 segments.invalid_flags=0 startPoint=0 sync_state=0']);
    assert.strictEqual(shapes.shape(), null);
    // The same picture, 1000 times in the next five minutes: no line.
    for (let i = 0; i < 1000; ++i) { now += 250; feed(1, model({ invalidFlags: 4 }, {}, { leftLane: { invalidFlags: 0 } })); }
    assert.strictEqual(lines.length, 1);
    // A different value within 10 s of a line waits; then it is logged.
    now = G.LOG_REPEAT_MS - 5000;
    feed(1, model({ invalidFlags: 6 }));
    assert.strictEqual(lines.length, 2);
    now += 1000;
    feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 2, 'one line a source in 10 s');
    now += G.LOG_MS;
    feed(1, model({ invalidFlags: 7 }));
    assert.ok(/rejected at egoLane.invalidFlags=7: /.test(lines[2]));
    // Unchanged: once more after five minutes.
    now += G.LOG_REPEAT_MS - 1; feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 3);
    now += 1; feed(1, model({ invalidFlags: 7 }));
    assert.strictEqual(lines.length, 4);
    // The other source has its own turn: every entry's mask and qualifier.
    feed(2, bounds([edge({ laneBoundaryInvalidFlags: 16, modelQualifier: 'LANE_BOUNDARY_MODEL_NOT_AVAILABLE' }),
        edge({ laneBoundaryInvalidFlags: 255, modelQualifier: 255, pointSegment1: { commonPoint2DInvalidFlags: 3 } },
            { commonClothoidBaseInvalidFlags: 3 }, { commonClothoidParametersInvalidFlags: 2 })],
    { extendedQualifier: 0, laneRecognitionFront: { laneRecognitionInvalidFlags: 1 } }));
    assert.strictEqual(lines[4], 'road geometry LaneBoundaries rejected at laneBoundaryInvalidFlags=16: event=0 extended=0 ' +
        'laneBoundaryInvalidFlags=16/255 modelQualifier=LANE_BOUNDARY_MODEL_NOT_AVAILABLE/255 base=0/3 parameters=0/2 point=0/3 recognition=1');
    // A rejected qualifier names its value.
    now += G.LOG_MS;
    feed(1, model({}, {}, { eventDataQualifier: 'EVENT_DATA_AVAILABLE_REDUCED' }));
    assert.ok(/RoadModel rejected at eventDataQualifier=EVENT_DATA_AVAILABLE_REDUCED: event=EVENT_DATA_AVAILABLE_REDUCED extended=0 /.test(lines[5]), lines[5]);
    // An acceptance is logged too, once the sequence is trusted (its first
    // message after the gap is learnt, without a line).
    now += G.LOG_MS;
    feed(1, model());
    assert.strictEqual(lines.length, 6);
    now += 50;
    feed(1, model());
    assert.ok(/^road geometry RoadModel accepted: event=0 extended=0 egoLane.invalidFlags=0 /.test(lines[6]), lines[6]);
    assert.strictEqual(shapes.shape().k, 0.004);
    // Each message delivered twice beside a live stream: no line for the repeats.
    for (let n = 0; n < 400; ++n) { now += 100; const m = model(); feed(1, m); feed(1, m); }
    assert.strictEqual(lines.length, 7);
    // Valid boundaries that are no ego pair: why there is no shape.
    now += G.LOG_MS;
    feed(2, bounds(pair({ curvature: 0.004 }, { curvature: -0.004 })));
    assert.ok(/^road geometry LaneBoundaries no drawable shape \(the ego boundaries disagree in curvature\): event=0 extended=0 laneBoundaryInvalidFlags=0\/0 /.test(lines[7]), lines[7]);
    // Nothing of the payload: no curvature, no coordinate, no odd string.
    feed(1, model({ invalidFlags: 'secret 48.1,11.5' }));
    assert.ok(/invalidFlags=\?: .* egoLane.invalidFlags=\? /.test(lines[8]) && !/secret|48\.1|0\.004|1\.8/.test(lines.join('\n')));
    // A run's cap.
    for (let i = 0; i < 200; ++i) { now += G.LOG_MS; feed(1, model({ invalidFlags: i % 250 + 1 })); }
    assert.strictEqual(lines.length, G.LOG_LINES);
    assert.ok(/\(last line this run\)$/.test(lines[lines.length - 1]));
    // No log given: nothing thrown.
    new G.Shapes(() => 0).take(1, bad, G.inspect(1, bad));
}

// The shape's freshness and its own subscriptions. --------------------------
{
    let now = 0;
    const subs = [];
    const owner = { now: () => now, watch: (name, inst, handlers, reset) => {
        const s = { name, handlers, reset, closed: false };
        subs.push(s);
        return () => { s.closed = true; };
    } };
    const open = () => subs.filter((s) => !s.closed).map((s) => s.name.split('.').pop());
    const w = new G.RoadShape(owner);
    const lines = (m) => subs[0].handlers.LaneBoundaries(m || bounds(pair()));
    assert.deepStrictEqual(open(), ['LaneBoundaries'], 'the lines alone at first');
    assert.deepStrictEqual([w.shape(), w.lines()], [null, null]);
    lines();
    assert.strictEqual(w.shape(), null, 'the first message of a sequence is not trusted');
    now = 50;
    lines();
    assert.deepStrictEqual([w.shape().k, w.shape().source, w.shape().at], [0.002, 2, 50]);
    assert.deepStrictEqual([w.lines().at, w.lines().left.y, w.lines().right.y, w.lines().nextLeft], [50, 1.8, -1.7, null]);
    now = 50 + G.SHAPE_FRESH_MS - 1; assert.ok(w.shape());
    now = 50 + G.SHAPE_FRESH_MS; assert.strictEqual(w.shape(), null, 'a stale shape is none');
    // An invalid message withdraws the shape at once.
    lines(); assert.ok(w.shape());
    now += 50;
    lines(bounds([edge({ laneBoundaryInvalidFlags: 255 })])); assert.strictEqual(w.shape(), null);
    // No shape from it for 3 s: RoadModel is watched as well.
    now += G.FALLBACK_MS; w.shape();
    assert.deepStrictEqual(open(), ['LaneBoundaries', 'DAADataServer']);
    subs[1].handlers.RoadModel(model());
    now += 50;
    subs[1].handlers.RoadModel(model());
    assert.deepStrictEqual([w.shape().k, w.shape().source], [0.004, 1]);
    // The lines valid and new for 3 s again: they lead, and RoadModel goes.
    lines();
    for (let t = 0; t <= G.FALLBACK_MS; t += 100) { now += 100; lines(); assert.strictEqual(w.shape().source, 2); }
    assert.deepStrictEqual(open(), ['LaneBoundaries']);
    // Frozen (the same message for ever): it counts as no shape, so
    // RoadModel comes back after 3 s.
    const frozen = bounds(pair());
    for (let t = 0; t < G.FALLBACK_MS + 500; t += 100) { now += 100; lines(frozen); w.shape(); }
    assert.strictEqual(w.shape(), null);
    assert.deepStrictEqual(open(), ['LaneBoundaries', 'DAADataServer']);
    // The provider gone: no shape.
    subs[0].reset('down');
    assert.deepStrictEqual([w.shape(), w.lines()], [null, null]);
    w.close();
    assert.deepStrictEqual(open(), []);
}
// Sources030: watched only while the scene wants it; the recorder's
// subscriptions serve it while recording (never two on one event).
{
    let t = 0;
    const calls = [];
    const ctx = { log: { info() {}, warn() {}, error() {} }, signals: { watch: (name, inst, hooks) => {
        const s = { name, hooks, closed: false, shutdown() { s.closed = true; } };
        calls.push(s);
        return s;
    } } };
    const src = new Sources030(ctx, () => {}, () => t);
    const open = (re) => calls.filter((s) => !s.closed && re.test(s.name)).length;
    const settle = () => new Promise((res) => setTimeout(res, 5));
    const twice = (hooks, o) => { hooks.LaneBoundaries(bounds(pair(o, o))); t += 50; hooks.LaneBoundaries(bounds(pair(o, o))); };
    (async () => {
        assert.strictEqual(src.shape(), null);
        await settle();
        assert.strictEqual(calls.length, 0, 'Road view off: nothing watched');
        src.roadShape(true);
        src.roadShape(true);
        await settle();
        assert.deepStrictEqual([open(/LaneBoundaries$/), open(/DAADataServer$/), calls.length], [1, 0, 1]);
        twice(calls[0].hooks);
        assert.strictEqual(src.shape().k, 0.002);
        src.recordGeometry(true);
        await settle();
        assert.strictEqual(open(/LaneBoundaries$/), 1, 'the recorder takes the subscription over');
        assert.ok(calls[0].closed && !src.shapeWatch && src.geometry);
        twice(calls.filter((s) => !s.closed && /LaneBoundaries$/.test(s.name))[0].hooks, { curvature: -0.003 });
        assert.strictEqual(src.shape().k, -0.003, 'the recorder feeds the shape');
        assert.strictEqual(src.lines().left.y, 1.8, 'and the lines');
        src.recordGeometry(false);
        await settle();
        assert.deepStrictEqual([open(/LaneBoundaries$/), !!src.shapeWatch], [1, true]);
        src.roadShape(false);
        await settle();
        assert.strictEqual(calls.filter((s) => !s.closed).length, 0);
        assert.strictEqual(src.shape(), null);
        src.stop();
    })().catch((e) => { console.error(e); process.exit(1); });
}

// 4. The filter. -----------------------------------------------------------
// The sections of a clothoid: its mean over each, straight past its valid
// length; weighed by that length; each clamped, and their whole turn.
const NONE = [0, 0, 0, 0, 0], same5 = (a, b) => a.forEach((x, i) => near(x, b[i], 1e-9));
same5(B.sectionsOf({ k: 0.004, c: 0, length: 200 }), [0.004, 0.004, 0.004, 0.004, 0.004]);
same5(B.sectionsOf({ k: 0.004, c: 0.00003, length: 200 }), [6, 20, 39, 67.5, 117.5].map((mid) => 0.004 + 0.00003 * mid));
same5(B.sectionsOf({ k: 0.004, c: 0, length: 39 }), [0.004, 0.004, 0.002, 0, 0]);
same5(B.sectionsOf({ k: 0.004, c: 0, length: (B.MIN_LENGTH + B.FULL_LENGTH) / 2 }), [0.002, 0.002 * (22.5 - 12) / 16, 0, 0, 0]);
same5(B.sectionsOf({ k: 0.004, c: 0, length: 14 }), NONE);
for (const s of [1, -1]) {
    same5(B.sectionsOf({ k: 0.5 * s, c: 0, length: 80 }).slice(0, 1), [B.K_MAX * s]);
    near(B.sectionsOf({ k: 0.5 * s, c: 0, length: 80 }).reduce((n, k, i) => n + k * (B.EDGES[i + 1] - B.EDGES[i]), 0), B.TURN_MAX * s);
}
// The map's as they are, within the same limits.
same5(B.sectionsOf({ ks: [0, 0.01, -0.02, 0, 0.001] }), [0, 0.01, -0.02, 0, 0.001]);
same5(B.sectionsOf({ ks: [0.05, 0.05, 0, -0.01, NaN] }), [0.05, 0.4 / 16, 0, -0.01, 0]);
same5(B.sectionsOf(null), NONE);
near(B.arc({ k: 0.004, c: 0.00003, length: 80 }), 0.004 + 0.00003 * 60 / 3);
assert.strictEqual(B.arc(null), 0);
near(B.headingOf({ heading: 0.05, length: 80 }), 0.05 * 180 / Math.PI);
assert.strictEqual(B.headingOf({ heading: 1, length: 80 }), B.HEADING_MAX);
assert.strictEqual(B.headingOf({ heading: null, length: 80 }), 0);
{
    const b = new B.RoadBend();
    let now = 1000, sends = [], prev = 0, worst = 0;
    const step = (shape) => {
        const m = b.update(shape, now);
        worst = Math.max(worst, Math.abs(b.k - prev));
        prev = b.k;
        if (m) sends.push([now, m.ks[0], m.ms]);
        now += 50;
    };
    const shape = (k, age) => ({ k, c: 0, heading: 0.02, length: 80, at: now - (age || 0) });
    // No shape: straight, nothing sent, the rows not split.
    for (let i = 0; i < 20; ++i) step(null);
    assert.deepStrictEqual([b.k, b.split, b.state, sends.length], [0, false, 'straight', 0]);
    // A step of the input to 0.006: the bend rises smoothly, never by more
    // than the slew limit a tick, to the target; a send at most every 200 ms.
    for (let i = 0; i < 60; ++i) step(shape(0.006));
    assert.ok(worst <= B.SLEW * 0.05 + 1e-12, 'slew ' + worst);
    near(b.k, 0.006, 1e-4);
    assert.ok(b.split && b.state === 'following');
    assert.ok(sends.length >= 5 && sends.length <= 16, sends.length + ' sends');
    for (let i = 1; i < sends.length; ++i) {
        assert.ok(sends[i][0] - sends[i - 1][0] >= B.SEND_MS);
        assert.ok(sends[i][1] > sends[i - 1][1], 'monotone');
    }
    near(b.heading, 1.1, 0.06);
    // Steady: nothing more is sent.
    let n = sends.length;
    for (let i = 0; i < 40; ++i) step(shape(0.006));
    assert.ok(sends.length - n <= 2, 'a steady bend is not re-sent');
    // Beyond the clamp: ±K_MAX at most.
    for (let i = 0; i < 100; ++i) step(shape(0.3));
    near(b.k, B.K_MAX, 1e-4);
    assert.ok(sends.every((s) => Math.abs(s[1]) <= B.K_MAX));
    for (let i = 0; i < 100; ++i) step(shape(0.006));
    // The shape goes (invalid): held for 1 s, then eased back to exactly 0.
    n = sends.length;
    const at = now;
    for (let i = 0; i < 19; ++i) step(null);
    assert.ok(b.state === 'holding' && Math.abs(b.k - 0.006) < 2e-4 && sends.length - n <= 1, 'held for ' + (now - at) + ' ms');
    worst = 0;
    for (let i = 0; i < 100; ++i) step(null);
    assert.deepStrictEqual([b.k, b.heading, b.state], [0, 0, 'straight']);
    assert.ok(worst <= B.SLEW * 0.05 + 1e-12, 'eased, not dropped');
    assert.strictEqual(sends[sends.length - 1][1], 0, 'the last send is straight');
    assert.ok(sends.length - n >= 4, 'eased over several sends');
    // A stale shape (its arrival older than 400 ms) is no shape.
    for (let i = 0; i < 40; ++i) step(shape(0.01, 500));
    assert.deepStrictEqual([b.k, b.state], [0, 'straight']);
    // Unfinite input: straight.
    for (let i = 0; i < 40; ++i) step({ k: NaN, c: 0, heading: 0, length: 80, at: now });
    assert.strictEqual(b.k, 0);
    // A long gap between ticks does not jump: dt is capped.
    b.update(shape(0.02), now); now += 60000; b.update(shape(0.02), now);
    assert.ok(Math.abs(b.k) <= B.SLEW * 0.3 + 1e-12);
    b.reset();
    assert.deepStrictEqual([b.k, b.split, b.sent], [0, false, NONE]);
    // The map's: quicker, for the car drives into its bends.
    const map = new B.RoadBend(), ks = [0.02, 0.03, 0, 0, 0];
    for (let i = 0; i <= 20; ++i) map.update({ ks, at: i * 50, heading: null, length: 0 }, i * 50);
    same5(map.ks.map((k) => Math.round(k * 500) / 500), ks);
}

// 5. The road rows and the pose. -------------------------------------------
{
    const view = { width: 3.5, sign: 1, offset: 0.2, sides: [{ id: 2, center: 3.5, width: 3.5 }], cars: [] };
    const d = new DynamicRoad(new Gaps(null));
    const plain = d.update(view);
    const same = new DynamicRoad(new Gaps(null)).update(view, { split: false, heading: 0 });
    assert.deepStrictEqual(same, plain, 'no bend: the rows and the pose as ever');
    assert.strictEqual(plain.model.lanes[0].left.length, 2);
    // Bent: 150 m ahead in 11 pieces, the pose turned by the heading.
    const u = d.update(view, { split: true, heading: 1.5 });
    assert.strictEqual(u.model.lanes[0].left.length, 12);
    near(u.model.lanes[0].left[1][3][0], 150 / 11); near(u.model.lanes[0].left[2][0][0], 150 / 11);
    assert.deepStrictEqual(u.model.lanes[0].left[11][3], [150, plain.model.lanes[0].left[1][3][1]]);
    near(u.pose.keys[u.pose.keys.length - 1][3], 1.5);   // scene θ = the lane's heading, left positive
    assert.deepStrictEqual(d.update(view, { split: true, heading: 1.5 }), {}, 'unchanged: nothing sent');
}
// The shader: the road frame bent along an arc (the GLSL's maths, in JS).
{
    // Read from the shader itself: its sections are bend.js's.
    assert.ok(/if \(d > 0\.0 && \(u_pose\.w != 0\.0 \|\| u_bend != vec4\(0\.0\)\)\)/.test(glsl.POSE), 'no bend: the old path');
    const arcs = [], each = /if \(d > ([\d.]+)\) g65Arc\(f, a, u_bend\.(\w), min\(d - \1, ([\d.]+)\)\)/g;
    for (let m = each.exec(glsl.POSE); m; m = each.exec(glsl.POSE)) arcs.push([+m[1], m[2], +m[3]]);
    assert.deepStrictEqual(arcs, [[12, 'x', 16], [28, 'y', 22], [50, 'z', 35], [85, 'w', 65]]);
    const bent = (d, n, k) => {
        const ks = B.limit([k, k, k, k, k]);
        let x = 0, y = 0, a = 0;
        const arc = (c, s) => { const t = c * s, m = a + t / 2, u = t * t / 24, l = s * (1 - u + 0.3 * u * u); x += l * Math.cos(m); y += l * Math.sin(m); a += t; };
        ks.forEach((c, i) => { if (d > B.EDGES[i]) arc(c, Math.min(d - B.EDGES[i], B.EDGES[i + 1] - B.EDGES[i])); });
        const on = Math.max(0, d - 150);
        return [x + on * Math.cos(a) - n * Math.sin(a), y + on * Math.sin(a) + n * Math.cos(a)];
    };
    // On a circle of radius 1/k about (0, 1/k), lanes keep their width.
    for (const [d, n] of [[10, 0], [50, 1.75], [84, -1.75]]) {
        const p = bent(d, n, 0.01);
        near(Math.hypot(p[0], p[1] - 100), 100 - n, 1e-3);
    }
    // Past one radian the road runs on straight: no curl.
    const a = bent(150, 0, 0.02), b2 = bent(200, 0, 0.02);
    near(Math.atan2(b2[1] - a[1], b2[0] - a[0]), 1, 1e-9);
    near(bent(20, 0, 1e-6)[1], 0.5e-6 * 400, 1e-9);
}

// 6. The scene: nothing new without a shape, pose keys with one. -----------
const road = { width: 3.6, offset: 0.1, sign: 1, sides: [{ id: 8, center: 3.6, width: 3.6 }, { id: 6, center: -3.6, width: 3.6 }], acc: true, gap: 2,
    assist: 'active', assistGap: 2, left: 1, right: 1, change: 0, phase: 1, alpha: 1,
    cars: [{ id: 3, kind: 'car', lane: 7, x: 40, lateral: 0, width: 2, following: true, alpha: 1 }] };
const base = { active: true, on: true, road, turn: null, metres: null, routing: false, projected: false, final: null, warning: null };
// A drive of `ms` with a shape per tick from `geometry(t)`
// and the map's bends from `ahead(t)`, "Bend the
// road" on unless `off`; the client's ops and the log.
function drive(ms, geometry, off, ahead) {
    let now = 0;
    const c = preview.recorder(() => now), notes = [];
    const d = new Drive3D(c, { info(m) { notes.push(m); }, warn(m) { throw new Error(m); } });
    d.ready();
    for (; now <= ms; now += 50) {
        const i = Object.assign({}, base, { stamp: Math.floor(now / 100), road: Object.assign({}, road, { offset: 0.1 + 0.3 * Math.sin(now / 900) }) });
        if (geometry) i.geometry = geometry(now);
        if (ahead) i.ahead = ahead(now);
        if (!off) i.bendRoad = true;
        d.frame(i, now);
        if (now === 0) c.emit('scene_layer', d.scene.driveLayer, 'shown', '');
    }
    return { c, d, end: now, notes };
}
const text = (c) => JSON.stringify(c.ops.map((e) => e.o || e.b));
// Geometry never there, null, or only ever invalid (so never a shape):
// byte for byte the same messages.
const none = drive(6000, null), nil = drive(6000, () => null), stale = drive(6000, (t) => ({ k: 0.01, c: 0, heading: 0.1, length: 80, at: t - 1000 }));
assert.strictEqual(text(nil.c), text(none.c));
assert.strictEqual(text(stale.c), text(none.c), 'a stale shape changes nothing');
assert.ok(!none.d.bend.split && none.d.scene.state.bend[0] === 0);
// "Bend the road" off (the default): a valid, fresh shape is worked out
// and logged, and nothing of it is drawn: the same messages again.
{
    const live = (t) => ({ k: 0.006, c: 0.00001, heading: 0.03, length: 90, at: t, source: 1 });
    const plain = drive(25000, null, true), off = drive(25000, live, true);
    assert.strictEqual(text(off.c), text(plain.c), 'off: byte for byte the straight road');
    assert.deepStrictEqual([off.d.scene.state.bend[0], off.d.road.split, off.d.bend.state], [0, false, 'following']);
    near(off.d.bend.k, 0.00606, 1e-4);
    const told = off.notes.filter((m) => /^3D scene bend /.test(m));
    assert.strictEqual(told.length, 3, 'a line every 10 s');
    assert.ok(/^3D scene bend not drawn \(Bend the road is off\): the camera's, by section 6\.1 6\.2 6\.4 6\.\d 0\.5 \/km, heading 1\.7 deg; RoadModel k 0\.00600 c 0\.0000100 valid 90 m$/.test(told[2]), told[2]);
    assert.strictEqual(plain.notes.filter((m) => /^3D scene bend /.test(m)).length, 0);
    assert.ok(/^3D scene bend drawn: /.test(drive(3000, live).notes.filter((m) => /^3D scene bend /.test(m))[0]));
}
// What moves or sets the pose; what only ends an animation where it ended is left out.
const posed = (c, d) => c.ops.filter((e, i) => e.o && e.o.ref === d.scene.poseVal.ref && !e.o.type && e.o.op !== 'stop' &&
    !(e.o.op === 'value' && c.ops[i + 1] && c.ops[i + 1].o && c.ops[i + 1].o.op === 'stop' && c.ops[i + 1].o.ref === e.o.ref));
const poseKeys = (run) => posed(run.c, run.d)
    .map((e) => ({ t: e.t, keys: preview.keysOf(e.o).split(' ').map((k) => { const [ms, v] = k.split(':'); return [+ms].concat(v.split(',').map(Number)); }) }));
assert.ok(poseKeys(none).every((a) => a.keys.every((k) => k[4] === 0)), 'straight: bend 0 in every key');
// A manoeuvre ahead: the camera's lane may follow the road the car leaves
// (the left turn of 25 Dec 2026, 17:11:09, on a road that bent right).
{
    const right = { k: -0.007, c: 0, heading: -0.03, length: 40, at: 0 }, to = (dir, kind) => ({ kind: kind || 'turn', dir });
    const left = Object.assign({}, right, { k: 0.007, heading: 0.03 });
    assert.strictEqual(B.beforeTurn(null, to('LEFT'), 20), null);
    for (const dir of ['LEFT', 'SLIGHT_LEFT', 'HARD_LEFT', 'UTURN_LEFT']) {
        const s = B.beforeTurn(right, to(dir), 70);
        assert.deepStrictEqual([B.arc(s) || 0, B.headingOf(s) || 0, s.at], [0, 0, 0], dir + ': not against the turn');
        assert.strictEqual(B.beforeTurn(left, to(dir), 70), left, dir + ': the way it goes');
    }
    assert.strictEqual(B.arc(B.beforeTurn(left, to('RIGHT'), 20)), 0);
    // A lane that only runs off against the turn, as when the car begins it.
    assert.strictEqual(B.headingOf(B.beforeTurn(Object.assign({}, left, { heading: -0.05 }), to('LEFT'), 20)), 0);
    assert.strictEqual(B.beforeTurn(right, to('LEFT'), B.TURN_NEAR + 1), right, 'further off the road is the route');
    assert.strictEqual(B.beforeTurn(right, to('STRAIGHT_ON'), 20), right);
    assert.strictEqual(B.beforeTurn(right, null, null), right, 'no route');
    assert.strictEqual(B.beforeTurn(right, to('LEFT'), NaN), right, 'no distance');
    const round = to('NONE', 'roundabout');
    assert.strictEqual(B.arc(B.beforeTurn(left, round, B.ROUND_NEAR)), 0);
    assert.strictEqual(B.beforeTurn(left, round, B.ROUND_NEAR + 1), left);
    // Drawn: the bend goes back to straight on the way to the turn.
    let now = 0;
    const d = new Drive3D(preview.recorder(() => now), { info() {}, warn(m) { throw new Error(m); } });
    d.ready();
    const go = (end, metres) => { for (; now <= end; now += 50) d.frame(Object.assign({}, base, { stamp: now, bendRoad: true, turn: to('LEFT'),
        metres, routing: true, geometry: { k: -0.007, c: 0, heading: 0, length: 60, at: now } }), now); };
    go(4000, 300);
    assert.ok(d.scene.state.bend[0] < -0.006, 'right, with the road');
    go(7000, 70);
    assert.deepStrictEqual(d.scene.state.bend.map((k) => k || 0), NONE, 'straight before the left turn');
}
// A left bend arriving at 2 s, gone (invalid) at 6 s.
const shapeAt = (t) => (t >= 2000 && t < 6000 ? { k: 0.006, c: 0, heading: 0.03, length: 90, at: t } : null);
const bentRun = drive(12000, shapeAt);
{
    const anims = poseKeys(bentRun), d = bentRun.d;
    // The rows are split before the first bend key.
    const ops = bentRun.c.ops;
    const firstBend = ops.findIndex((e) => e.o && e.o.op === 'animate' && e.o.ref === d.scene.poseVal.ref && / [^ ]*:[^ ]*,[^,0][^ ]*$|,(?!0( |$))[^, ]+( |$)/.test(e.o.keys) &&
        e.o.keys.split(' ').some((k) => +k.split(',')[3] !== 0));
    assert.ok(firstBend > 0);
    const lanes = d.scene.roadLayers.get('lanes');
    assert.ok(ops.slice(0, firstBend).some((e) => e.o && e.o.op === 'uniform' && e.o.ref === lanes.ref && e.o.name === 'u_i0' && e.t >= 2000),
        'rows split before the bend');
    // The bend the renderer plays: continuous from key to key and send to
    // send (each starts where the last one is at that moment), within the
    // clamp, reaching the arc, and back at exactly 0 at the end.
    const at = (a, t) => { const ks = a.keys, ms = t - a.t; let i = 1; while (i < ks.length - 1 && ks[i][0] < ms) ++i;
        if (ks.length === 1 || ms <= ks[0][0]) return ks[0][4];
        if (ms >= ks[ks.length - 1][0]) return ks[ks.length - 1][4];
        const p = ks[i - 1], q = ks[i]; return p[4] + (q[4] - p[4]) * (ms - p[0]) / (q[0] - p[0]); };
    let peak = 0;
    for (let i = 1; i < anims.length; ++i) {
        const was = at(anims[i - 1], anims[i].t), is = anims[i].keys[0][4];
        assert.ok(Math.abs(was - is) < 1e-6, 'no jump at ' + anims[i].t + ': ' + was + ' to ' + is);
        for (const k of anims[i].keys) { assert.ok(Math.abs(k[4]) <= B.K_MAX); peak = Math.max(peak, k[4]); }
    }
    near(peak, 0.006, 2e-4);
    const during = anims.filter((a) => a.t > 4500 && a.t < 6000);
    assert.ok(during.every((a) => Math.abs(a.keys[a.keys.length - 1][4] - 0.006) < 3e-4), 'steady in the bend');
    assert.ok(during.some((a) => Math.abs(a.keys[a.keys.length - 1][3] - 0.03 * 180 / Math.PI) < 0.11), 'turned by the heading');
    // Held to 7 s, then eased: still bent at 7.2 s, straight by 12 s.
    assert.ok(at(anims.filter((a) => a.t <= 7000).pop(), 7000) > 0.0055, 'held for a second');
    const last = anims[anims.length - 1];
    assert.deepStrictEqual([last.keys[last.keys.length - 1][4], last.keys[last.keys.length - 1][3]], [0, 0]);
    assert.ok(anims.filter((a) => a.t > 7000 && a.keys[0][4] > 0).length >= 4, 'eased back over several moves');
    assert.deepStrictEqual(d.scene.state.bend, NONE);
    // The offset still moves the road: x, z from SichtAbsicht in the same keys.
    assert.ok(anims.some((a) => a.t > 3000 && a.keys.length > 2 && a.keys[0][2] !== a.keys[a.keys.length - 1][2]));
    // Cheap: at most one pose animation a tick, no row upload after the split.
    assert.ok(anims.length <= 12000 / 50 + 1);
    const rows = ops.filter((e) => e.o && e.o.op === 'uniform' && e.o.ref === lanes.ref && e.o.name === 'u_i0');
    assert.strictEqual(rows.length, 2, 'rows sent twice: straight, then split');
    // Nothing else of the scene differs from the straight drive: the same
    // layers, parts, links and visibility (the bend moves vertices only;
    // the road's rows are more, in the same parts).
    const roads = new Set(Array.from(d.scene.roadLayers.values()).map((l) => l.ref));
    const kinds = (run) => run.c.ops.filter((e) => e.o && ['layer', 'part', 'canvas', 'value', 'link', 'bind', 'set', 'part_set', 'drop'].includes(e.o.op) && !(e.o.op === 'value' && !e.o.type) &&
        !(e.o.op === 'part_set' && roads.has(e.o.ref))).map((e) => JSON.stringify(e.o));
    assert.deepStrictEqual(kinds(bentRun), kinds(drive(12000, null)), 'same scene objects and visibility');
}
// The view withdrawn (a takeover: no road) and the generic road: straight
// at once, and the next dynamic road starts straight.
{
    let now = 0;
    const c = preview.recorder(() => now);
    const d = new Drive3D(c, { info() {}, warn(m) { throw new Error(m); } });
    d.ready();
    const g = () => ({ k: 0.01, c: 0, heading: 0, length: 90, at: now });
    for (; now <= 4000; now += 50) d.frame(Object.assign({}, base, { stamp: now, geometry: g(), bendRoad: true }), now);
    assert.ok(d.scene.state.bend[0] > 0.009);
    // The setting switched off while bent: straight at once; on again: it eases in from straight.
    const pk = () => preview.keysOf(c.ops.filter((e) => e.o && ['animate', 'value'].includes(e.o.op) && e.o.ref === d.scene.poseVal.ref).pop().o);
    d.frame(Object.assign({}, base, { stamp: now, geometry: g() }), now);
    assert.ok(d.scene.state.bend[0] === 0 && pk().split(' ').every((k) => +k.split(',')[3] === 0), 'off: straight');
    now += 50;
    d.frame(Object.assign({}, base, { stamp: now, geometry: g(), bendRoad: true }), now);
    assert.ok(d.scene.state.bend[0] < 0.002, 'on: from straight');
    for (const end = now + 4000; now <= end; now += 50) d.frame(Object.assign({}, base, { stamp: now, geometry: g(), bendRoad: true }), now);
    assert.ok(d.scene.state.bend[0] > 0.009);
    // The road withdrawn: it fades out as it was (no move during the fade).
    const poses = () => posed(c, d);
    let n = poses().length;
    for (const end = now + 3000; now <= end; now += 50) d.frame(Object.assign({}, base, { road: null, stamp: now, geometry: g(), bendRoad: true }), now);
    assert.deepStrictEqual([d.type, poses().length], ['EMPTY', n]);
    // Back, without a shape: it starts straight, at once.
    d.frame(Object.assign({}, base, { stamp: now, bendRoad: true }), now);
    assert.deepStrictEqual([d.type, d.scene.state.bend[0], d.bend.k, d.bend.split], ['DYNAMIC', 0, 0, false]);
    assert.ok(poses().length > n && poses().slice(n).every((e) => preview.keysOf(e.o).split(' ').every((k) => +k.split(',')[3] === 0)));
    // The generic road (scene.pose) is straight too.
    d.scene.bend([0.01, 0.01, 0, 0, 0], 0, now);
    d.scene.pose([0, 0, 0], 0);
    assert.deepStrictEqual(d.scene.state.bend, NONE);
    assert.strictEqual(preview.keysOf(c.ops.filter((e) => e.o && ['animate', 'value'].includes(e.o.op) && e.o.ref === d.scene.bendVal.ref).pop().o), '0:0,0,0,0');
    assert.strictEqual(preview.keysOf(poses().pop().o), '0:0,0,0,0');
    // Not drawing: all dropped; built again straight.
    now += 50;
    d.frame(Object.assign({}, base, { active: false }), now);
    assert.ok(!d.built);
    now += 50;
    d.frame(Object.assign({}, base, { stamp: now }), now);
    assert.ok(d.built);
    assert.strictEqual(c.ops.filter((e) => e.o && e.o.op === 'value' && e.o.ref === d.scene.poseVal.ref).pop().o.v.split(' ')[3], '0');
}

// 7. Pictures (approximate WebGL preview of the very messages). ------------
if (preview.chrome()) {
    const shots = process.env.G65_SHOTS;
    const shot = (name, k, heading, ks) => {
        const run = drive(5000, k === null ? null : (t) => ({ k, c: 0, heading: heading || 0, length: 120, at: t }), false, ks && ((t) => ({ ks, at: t })));
        const r = preview.render(run.c.ops, run.end + 500);
        assert.deepStrictEqual(r.errors, [], name);
        if (shots) fs.writeFileSync(path.join(shots, 'road-bend-' + name + '.png'), preview.png(800, 480, r.rgba));
        return r.rgba;
    };
    // The road's lit pixels' mean x in a row of the frame.
    const centre = (rgba, y) => {
        let sum = 0, n = 0;
        for (let x = 0; x < 800; ++x) { const o = (y * 800 + x) * 4; if (rgba[o] + rgba[o + 1] + rgba[o + 2] > 40) { sum += x; n++; } }
        return n ? sum / n : null;
    };
    const straight = shot('straight', null), left = shot('left', 0.006), right = shot('right', -0.006), tight = shot('left-clamped', 0.5);
    shot('left-heading', 0.004, 0.05);
    // The map's: straight for 28 m, then a town's bend to the left.
    const town = shot('town', null, 0, [0, 0, 0.03, 0.01, 0]);
    assert.ok(Math.abs(centre(town, 46 + 225) - centre(straight, 46 + 225)) < 3, 'straight at the car');
    assert.ok(centre(town, 46 + 70) < centre(straight, 46 + 70) - 15, 'left further on');
    shot('s-bend', null, 0, [0, 0.02, -0.03, 0.01, 0]);
    const far = 46 + 70, nearRow = 46 + 225;
    const s = centre(straight, far), l = centre(left, far), rr = centre(right, far);
    assert.ok(s !== null && l !== null && rr !== null, 'road at the far row');
    assert.ok(l < s - 15 && rr > s + 15, 'far: left ' + l + ' straight ' + s + ' right ' + rr);
    near(l + rr, 2 * s, 12);                                   // mirrored
    // The near field stays put: the ego's lane is where it was.
    assert.ok(Math.abs(centre(left, nearRow) - centre(straight, nearRow)) < 6, 'near field unmoved');
    assert.ok(centre(tight, nearRow) !== null, 'clamped: the road is still under the ego');
} else console.log('scene3d_bend: no headless Chromium, render check skipped');
console.log('scene3d_bend ok');
