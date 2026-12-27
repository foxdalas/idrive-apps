// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road ahead from the car's map (roadahead030.js) on a synthetic map:
// links joined the right way round, the car put on the line and moved on by
// its speed, the bends' sections with their sign and their whole turn, and
// every case in which the map is not sure to be the road: then no profile.
const assert = require('assert');
const { RoadAhead030, Line, join, sections } = require('../package/javascript/roadahead030');
const { EDGES, toTurn } = require('../package/javascript/scene3d/bend');

const LON = 8.5, LAT = 47.4, M = 111320, RAD = Math.PI / 180;
const geo = (p) => ({ longitude: LON + p[0] / (M * Math.cos(LAT * RAD)), latitude: LAT + p[1] / M, coordinatesValid: true });
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) < e, (what || '') + ' ' + a + ' vs ' + b);
// North for 100 m, left (west) round a quarter circle of 40 m, then west.
const R = 40, road = [];
for (let y = 0; y <= 100; y += 20) road.push([0, y]);
for (let a = 10; a <= 90; a += 10) road.push([-R + R * Math.cos(a * RAD), 100 + R * Math.sin(a * RAD)]);
for (let x = 20; x <= 200; x += 20) road.push([-R - x, 140]);
const cut = (a, b) => road.slice(a, b + 1);
const LINKS = [[1, cut(0, 3)], [2, cut(3, 10)], [3, cut(10, road.length - 1)]];
const long = (p) => p.reduce((n, q, i) => (i ? n + Math.sqrt(Math.pow(q[0] - p[i - 1][0], 2) + Math.pow(q[1] - p[i - 1][1], 2)) : 0), 0);
const desc = (id) => ({ tileDescriptor: { productId: 1, updateRegionId: 2, tileId: 3 }, linkId: id });

function rig(o) {
    o = Object.assign({ reversed: [], speed: 10 }, o);
    const r = { now: 1000, asks: [], logs: [], handlers: {}, resets: {}, closed: 0 };
    r.road = new RoadAhead030({ now: () => r.now, log: { info: (m) => r.logs.push(m) }, speed: () => o.speed,
        watch: (name, inst, handlers, reset) => {
            assert.strictEqual(inst, 'Main_Instance');
            Object.assign(r.handlers, handlers);
            r.resets[name.split('.').pop()] = reset;
            return () => { r.closed++; };
        },
        call: (iface, method, params) => {
            r.asks.push(params);
            assert.strictEqual(method, 'getDataAttributesForLinks');
            if (o.fail) return Promise.reject(new Error('no'));
            return Promise.resolve({ LinkRequestError: 'NO_ERROR', linksAttributes: params.linkFilter.map((f) => {
                const p = LINKS.find((l) => l[0] === f.linkDescriptor.linkId)[1].slice();
                if (o.reversed.includes(f.linkDescriptor.linkId)) p.reverse();
                return { linkDescriptor: f.linkDescriptor, attributeMap: [{ key: 7, value: p.map((q) => ({ value: { coordinateListValue: [geo(q)] } })) }] };
            }) });
        } });
    r.path = (ids) => r.handlers.mpp({ mainPathLinks: ids.map((id) => ({ linkDescriptor: desc(id), length: long(LINKS.find((l) => l[0] === id)[1]) * 100,
        isPositiveDirection: !o.reversed.includes(id) })) });
    r.at = (p, heading, status) => r.handlers.currentLocation(Object.assign(geo(p), { heading, status: status === undefined ? 1 : status }));
    r.settle = () => new Promise((f) => setImmediate(f));
    return r;
}
const turned = (ks) => ks.reduce((n, k, i) => n + k * (EDGES[i + 1] - EDGES[i]), 0) / RAD;

(async () => {
    // The line: whichever way round its links run.
    const pts = LINKS.map((l) => ({ points: l[1], positive: true }));
    const whole = new Line(join(pts));
    near(whole.length, long(road), 1, 'joined');
    for (const flip of [[0], [1], [2], [0, 1, 2]]) {
        const l = new Line(join(pts.map((x, i) => (flip.includes(i) ? { points: x.points.slice().reverse(), positive: false } : x))));
        near(l.length, whole.length, 0.01, 'turned round ' + flip);
        assert.deepStrictEqual(l.points[0], [0, 0]);
    }
    assert.strictEqual(new Line(join([pts[0], pts[2]])).length, 60, 'two links that do not meet: the first alone');
    // The bend: left is positive, the whole turn kept, straight before it.
    let ks = sections(whole, 60);
    assert.ok(ks[0] === 0 || Math.abs(ks[0]) < 1e-9, 'straight at the car');
    assert.ok(ks[2] > 0.01 && ks[3] > 0.01, 'left ahead ' + ks);
    near(turned(ks), 90, 4, 'the whole turn');
    ks = sections(whole, 115);
    near(ks[0], 1 / R, 0.004, 'in the bend');
    ks = sections(new Line(road.map((p) => [-p[0], p[1]])), 60);
    near(turned(ks), -90, 4, 'the other way');
    assert.strictEqual(sections(new Line([[0, 0], [0, 40]]), 0)[3], 0, 'nothing where the map is not known');

    for (const reversed of [[], [1], [2, 3]]) {
        const r = rig({ reversed });
        r.path([1, 2, 3]);
        assert.strictEqual(r.road.profile(), null);
        await r.settle();
        assert.strictEqual(r.asks.length, 1);
        assert.strictEqual(r.asks[0].linkFilter.length, 3);
        assert.deepStrictEqual(r.asks[0].attributeFilter, [{ attributeId: 7, liveLayerProductIds: [] }]);
        assert.strictEqual(r.road.profile(), null, 'no place yet');
        r.at([2, 60], 1);
        let p = r.road.profile();
        assert.ok(p && p.at === r.now, 'followed: ' + r.logs);
        near(turned(p.ks), 90, 5);
        // Moved on by its speed between two positions: the bend comes nearer.
        const before = p.ks[1];
        r.now += 1000;
        p = r.road.profile();
        assert.ok(p.ks[1] > before, 'nearer');
        // A position within a few metres pulls it over, no jump.
        const s = r.road.car.s;
        r.at([0, 74], 0);
        assert.ok(r.road.car.s > s && r.road.car.s < 74, 'pulled ' + s + ' ' + r.road.car.s);
        r.at([0, 98], 0);
        near(r.road.car.s, 98, 0.1, 'far off: there at once');
        // The path moved on: the link just left stays, the car keeps its place.
        r.path([2, 3]);
        assert.ok(r.road.profile(), 'the path moved on');
        near(r.road.car.s, 98, 0.1);
        assert.strictEqual(r.asks.length, 1, 'nothing asked twice');
        // Old, off the road, beside it, against it: no profile.
        r.now += 3500;
        assert.strictEqual(r.road.profile(), null, 'too old');
        r.at([0, 98], 0);
        assert.ok(r.road.profile());
        for (const bad of [[[0, 98], 0, 2], [[30, 60], 0], [[0, 60], 180], [[0, 60], NaN]]) {
            r.at(bad[0], bad[1], bad[2]);
            assert.strictEqual(r.road.profile(), null, 'refused ' + bad);
        }
        // Near the end of what is known.
        r.at([-200, 140], 270);
        assert.strictEqual(r.road.profile(), null, 'the end is near');
        assert.ok(!/8\.5|47\.4|8\.4|47\.3/.test(r.logs.join('\n')), 'no place in the log');
        r.resets.MapData();
        assert.strictEqual(r.road.profile(), null);
        r.road.close();
        assert.strictEqual(r.closed, 2);
    }
    // A provider that fails is asked seldom.
    const f = rig({ fail: true });
    f.path([1, 2, 3]);
    for (let i = 0; i < 100; i++) { f.road.profile(); await f.settle(); f.now += 100; }
    assert.ok(f.asks.length <= 2, 'asked ' + f.asks.length + ' times in 10 s');
    // A position before the shape is there is used once it comes.
    const g = rig();
    g.path([1, 2, 3]);
    g.at([0, 60], 0);
    g.road.profile();
    await g.settle();
    assert.ok(g.road.profile(), 'the place waits for the line');

    // It is as old as the position: 900 ms on the way to the line count.
    const late = rig();
    late.path([1, 2, 3]);
    late.at([0, 60], 0);
    late.road.profile();
    late.now += 900;
    await late.settle();
    late.road.profile();
    near(late.road.car.s, 69, 0.1, 'moved on since');
    late.now += 2200;
    assert.strictEqual(late.road.profile(), null, 'too old, counted from the position');
    // Positioning gone while the points are on their way: no place.
    const gone = rig();
    gone.path([1, 2, 3]);
    gone.at([0, 5], 0);
    gone.road.profile();
    gone.resets.Positioning();
    await gone.settle();
    assert.strictEqual(gone.road.profile(), null, 'no position any more');
    // Closed before the query went out: it does not.
    const shut = rig();
    shut.path([1, 2, 3]);
    shut.road.profile();
    shut.road.close();
    await shut.settle();
    assert.strictEqual(shut.asks.length, 0, 'nothing asked once closed');
    // Turned round on the same link: the line turns too.
    const flip = rig(), link = (positive) => flip.handlers.mpp({ mainPathLinks: [{ linkDescriptor: desc(3), length: 25000, isPositiveDirection: positive }] });
    link(true);
    flip.at([-60, 140], 270);
    flip.road.profile();
    await flip.settle();
    assert.ok(flip.road.profile(), 'west');
    link(false);
    assert.strictEqual(flip.road.profile(), null, 'west is not this way any more');
    flip.at([-200, 140], 90);
    assert.ok(flip.road.profile(), 'east');
    // A side road where the path turns left: asked for once all of the path is
    // there, while road data is recorded, once; only the log hears of it.
    const SIDE = 9, straight = cut(3, 5).slice(-1).concat([[0, 130], [1, 160]]);
    LINKS.push([SIDE, straight]);
    for (const recorded of [true, false]) {
        const k = rig({ reversed: [SIDE] });
        k.road.o.forks = () => recorded;
        const main = [[1, cut(0, 5)], [2, cut(5, 14)], [3, cut(14, road.length - 1)]].map((l) => { LINKS.push([l[0] + 20, l[1]]); return l[0] + 20; });
        const next = [[main[1], SIDE], [main[2]], []];
        k.handlers.mpp({ mainPathLinks: main.map((id, i) => ({ linkDescriptor: desc(id), length: long(LINKS.find((l) => l[0] === id)[1]) * 100, isPositiveDirection: true,
            nextLinks: next[i].map((n) => ({ linkDescriptor: desc(n), isPositiveDirection: true, drivingRanking: 1 })) })) });
        k.at([0, 20], 0);
        for (let i = 0; i < 40; i++) { k.road.profile(); await k.settle(); k.now += 100; k.at([0, 20], 0); }
        const said = k.logs.filter((x) => /side road/.test(x));
        if (!recorded) { assert.deepStrictEqual([k.asks.length, said.length], [1, 0]); continue; }
        assert.deepStrictEqual(k.asks.map((x) => x.linkFilter.map((f) => f.linkDescriptor.linkId)), [main, [SIDE]], 'the path first, the side road once');
        assert.strictEqual(said.length, 1);
        const m = /2 ways on, 3 points, (\S+) m off the fork, turns (-?\d+) deg where the path turns (-?\d+), (\d+) m long/.exec(said[0]);
        assert.ok(m, said[0]);
        assert.ok(+m[1] < 0.5 && Math.abs(m[2]) <= 1 && +m[3] > 5 && +m[3] < 40 && Math.abs(m[4] - 60) <= 1, said[0]);
        assert.ok(!k.road.shapes.has(JSON.stringify(desc(SIDE))) && k.road.shapes.size === 3, 'not part of the path');
    }
    // The ways on that come later, on the same path, count; those gone do
    // not; the path's own next link must be there the same way round; and
    // nothing is asked or said for a recording that is over.
    {
        const k = rig(), main = [21, 22, 23], said = () => k.logs.filter((x) => /side road/.test(x)).length;
        let rec = {};
        k.road.o.forks = () => rec;
        const send = (next) => k.handlers.mpp({ mainPathLinks: main.map((id, i) => ({ linkDescriptor: desc(id), isPositiveDirection: true, length: long(LINKS.find((l) => l[0] === id)[1]) * 100,
            nextLinks: i ? [] : next.map((n) => ({ linkDescriptor: desc(n[0]), isPositiveDirection: n[1] })) })) });
        const run = async (n) => { for (let i = 0; i < n; i++) { k.road.profile(); await k.settle(); k.now += 800; } };
        send([]);
        await run(4);
        const line = k.road.line;
        send([[22, true], [SIDE, true]]);
        send([[22, true]]);
        await run(3);
        assert.deepStrictEqual([k.asks.length, said()], [1, 0], 'gone again');
        send([[22, false], [SIDE, true]]);
        await run(3);
        assert.strictEqual(k.asks.length, 1, 'not the way the path goes on');
        send([[22, true], [SIDE, true]]);
        k.road.profile();
        rec = null;
        await k.settle();
        await run(3);
        assert.deepStrictEqual([k.asks.length, said(), k.road.asking], [1, 0, false], 'the recording is over');
        rec = {};
        k.road.sides.clear();
        await run(3);
        assert.deepStrictEqual([k.asks.length, said()], [2, 1]);
        assert.strictEqual(k.road.line, line, 'the line is not made again for it');
    }
    // The sources drop it as they stop, and make no other after that.
    const Sources = require('../package/javascript/sources030'), src = Object.create((Sources.Sources030 || Sources).prototype), nothing = { enable() {}, stop() {} };
    let shutdowns = 0;
    Object.assign(src, { now: () => 0, ctx: { log: null }, subs: [], turning: nothing, vehicle: nothing, view030: nothing, dock: nothing, recordGeometry() {},
        watch: () => () => { shutdowns++; } });
    src.mapRoad(true);
    assert.ok(src.ahead);
    src.stop();
    assert.deepStrictEqual([src.ahead, shutdowns], [null, 2]);
    src.mapRoad(true);
    assert.strictEqual(src.ahead, null, 'stopped');

    // A phone's manoeuvre on a road the map takes straight on.
    const left = { ks: [0, 0, 0, 0.02, 0.01], at: 0 }, turn = (dir, kind) => ({ dir, kind, projected: true });
    assert.strictEqual(toTurn(left, turn('LEFT'), 60), left, 'the map turns the same way');
    assert.deepStrictEqual(toTurn(left, turn('RIGHT'), 60).ks.map((k) => +k.toFixed(4)), [0, 0, 0, 0, 0], 'the other way: straight on from there');
    assert.strictEqual(toTurn(left, Object.assign(turn('RIGHT'), { projected: false }), 60), left, 'BMW\'s own route is the map\'s');
    assert.strictEqual(toTurn(left, null, null), left);
    assert.strictEqual(toTurn(null, turn('LEFT'), 60), null);
    console.log('roadahead030 ok');
})().catch((e) => { console.error(e); process.exit(1); });
