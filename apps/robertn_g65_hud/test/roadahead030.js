// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road ahead from the car's map (roadahead030.js) on a synthetic map:
// links joined the right way round, the car put on the line and moved on by
// its speed, its corners rounded, the road just driven kept behind, and every
// case in which the map is not sure to be the road: then no profile.
const assert = require('assert');
const { RoadAhead030, Line, join, rounded } = require('../package/javascript/roadahead030');
const { OnRoute } = require('../package/javascript/scene3d/onroute');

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
// How far the drawn line turns from s to s + d, degrees left.
const turned = (l, s, d) => { const t = l.heading(s) - l.heading(s + d); return (t - 2 * Math.PI * Math.round(t / (2 * Math.PI))) / RAD; };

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
    // Drawn: corners rounded, straights and ends as they are, the whole turn kept.
    const drawn = new Line(rounded(whole.points));
    near(turned(drawn, 60, 150), 90, 1, 'the whole turn, left');
    near(turned(drawn, 20, 30), 0, 1e-6, 'straight before it');
    near(turned(drawn, 125, 10), 10 / R / RAD, 2, 'in the bend');
    near(turned(new Line(rounded(whole.points.map((p) => [-p[0], p[1]]))), 60, 150), -90, 1, 'the other way');
    const corner = new Line(rounded([[0, 0], [0, 100], [100, 100]]));
    assert.deepStrictEqual([corner.points[0], corner.points[corner.points.length - 1].map(Math.round)], [[0, 0], [100, 100]]);
    let most = 0;
    for (let s = 60; s < 140; s++) most = Math.max(most, Math.abs(turned(corner, s, 1)));
    assert.ok(most * RAD < 1 / 5.5 && most * RAD > 1 / 12, 'a corner is a bend of ' + (1 / (most * RAD)).toFixed(1) + ' m');
    // However long the straight before it, the road does not swing out first.
    for (const long of [20, 31, 100, 600]) {
        const l = new Line(rounded([[0, -long], [0, 0], [long, 0]]));
        assert.ok(l.points.every((p) => p[0] > -1e-9 && p[1] < 1e-9), 'swings out on ' + long + ' m');
    }
    // s means a place: from any base, found again, straight on past the ends.
    const moved = new Line(corner.points, 500), f0 = moved.find([1, 40], 0);
    near(f0.s, 540, 0.01); near(f0.off, 1, 0.01);
    assert.deepStrictEqual(moved.point(490).map((v) => Math.round(v) + 0), [0, -10]);
    assert.strictEqual(moved.find([1, 40], 180 * RAD), null, 'the other way');
    assert.ok(moved.find([1, 40]), 'no heading asked for');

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
        near(turned(p.line, p.s, 120), 90, 3);
        // Moved on by its speed between two positions.
        const before = p.s;
        r.now += 1000;
        p = r.road.profile();
        near(p.s, before + 10, 1e-6);
        // A position within a few metres pulls it over, no jump.
        const s = r.road.car.s;
        r.at([0, 74], 0);
        assert.ok(r.road.car.s > s && r.road.car.s < 74, 'pulled ' + s + ' ' + r.road.car.s);
        r.at([0, 98], 0);
        near(r.road.car.s, 98, 0.1, 'far off: there at once');
        // The path moved on: the road behind stays, the car keeps its place,
        // and s goes on meaning the same place.
        const was = r.road.line;
        r.path([2, 3]);
        r.path([3]);
        assert.ok(r.road.line !== was);
        p = r.road.profile();
        assert.ok(p, 'the path moved on');
        near(p.s, 98, 0.1);
        for (const s of [60, 98, 130, 200]) near(Math.hypot(...p.line.point(s).map((v, i) => v - was.point(s)[i])), 0, 0.8, 'the same place at ' + s);
        r.path([2, 3]);
        assert.strictEqual(r.asks.length, 1, 'nothing asked twice');
        // Old, off the road, beside it, against it: no profile.
        r.now += 3500;
        assert.strictEqual(r.road.profile(), null, 'too old');
        r.at([0, 98], 0);
        assert.ok(r.road.profile());
        for (const bad of [[[0, 98], 0, 2], [[30, 90], 0], [[0, 90], 180], [[0, 90], NaN]]) {
            r.at([0, 98], 0);
            assert.ok(r.road.profile());
            // Beside the line once is no other road yet; for BESIDE_MS it is.
            r.at(bad[0], bad[1], bad[2]);
            r.now += 1300;
            r.at(bad[0], bad[1], bad[2]);
            assert.strictEqual(r.road.profile(), null, 'refused ' + bad);
        }
        // Followed to the end of what is known, but not begun near it.
        for (const x of [-120, -160, -190, -205, -225]) {
            r.at([x, 140], 270);
            assert.ok(r.road.profile(), 'held at ' + x);
        }
        r.now += 3500;
        assert.strictEqual(r.road.profile(), null, 'lost');
        r.at([-200, 140], 270);
        assert.strictEqual(r.road.profile(), null, 'the end is near');
        assert.ok(!/8\.5|47\.4|8\.4|47\.3/.test(r.logs.join('\n')), 'no place in the log');
        r.resets.MapData();
        assert.strictEqual(r.road.profile(), null);
        r.road.close();
        assert.strictEqual(r.closed, 3);
    }
    // The kind of road the car is on, by name or number, as drivingview030.js
    // counts them; not said, not valid or gone: not known.
    {
        const k = rig(), is = (v) => { k.handlers.currentLinkInfo(v); const s = k.road.street(); return s && s.current; };
        assert.strictEqual(k.road.street(), null);
        assert.deepStrictEqual(['MOTORWAY', 18, 'CITY_MOTORWAY', 'MOTORWAY_ENTRY', 'MOTORWAY_EXIT'].map((t) => is({ valid: true, adasStreetType: t })), [17, 17, 8, 18, 19]);
        for (const v of [null, {}, { valid: false, adasStreetType: 18 }, { valid: true, adasStreetType: 'UNKNOWN' }, { valid: true, adasStreetType: 'NEW_KIND' }]) {
            is({ valid: true, adasStreetType: 18 });
            assert.strictEqual(is(v), null, JSON.stringify(v));
        }
        is({ valid: true, adasStreetType: 18 });
        k.resets.CurrentLinkInfo();
        assert.strictEqual(k.road.street(), null, 'gone');
    }
    // A path seen to miss the route stays so when the map says it again from
    // another link on, after an empty one, or before all its points are there;
    // where it then goes another way, it does not.
    for (const [ids, on] of [[[1, 2, 3], false], [[2, 3], false], [[31, 32], true]]) for (const empty of [false, true]) for (const slow of [false, true]) {
        LINKS.push([31, cut(0, 5)], [32, [[0, 100], [80, 100], [300, 100]]]);
        const k = rig({ speed: 0 }), q = new OnRoute(), t = (dir) => ({ kind: 'turn', dir, projected: true, routeEpoch: 1 });
        const run = async (dir, metres, n) => { for (let i = 0; i < n; i++) { k.now += 50; k.at([0, 85], 0); q.update(k.road.profile(), t(dir), metres, k.now); await k.settle(); } return q.on; };
        k.path([1, 2, 3]);
        assert.strictEqual(await run('RIGHT', 20, 20), false);
        assert.strictEqual(await run('LEFT', 400, 3), false);
        if (empty) { k.path([]); assert.strictEqual(await run('LEFT', 400, 1), false); }
        if (slow) k.road.shapes.delete([...k.road.shapes.keys()].pop());
        k.path(ids);
        assert.strictEqual(await run('LEFT', 400, 60), on, ids + (empty ? ', after none' : '') + (slow ? ', in parts' : ''));
        LINKS.splice(-2);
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
        assert.ok(k.road.shapes.size === 4 && k.road.links.length === 3 && !k.road.links.some((l) => l.key === JSON.stringify(desc(SIDE))), 'known, but not part of the path');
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
    assert.deepStrictEqual([src.ahead, shutdowns], [null, 3]);
    assert.strictEqual(src.streetType(), null);
    src.mapRoad(true);
    assert.strictEqual(src.ahead, null, 'stopped');

    // The path names the link the car is on the other way round: no U-turn is
    // made of the two, and nothing drawn until the car goes that way.
    for (const x of [-60, -100, -150, -170, -190, -210]) {
        const r = rig({ speed: 0 }), way = (ids, positive) => r.handlers.mpp({ mainPathLinks: ids.map((id) => ({ linkDescriptor: desc(id), length: long(LINKS.find((l) => l[0] === id)[1]) * 100, isPositiveDirection: positive })) });
        const east = road[road.length - 1][1], p = [x, east];
        way([1, 2, 3], true);
        r.road.profile();
        await r.settle();
        r.at(p, 270);
        assert.strictEqual(!!r.road.profile(), x > -190, 'going west at ' + x);
        for (const back of [[3], [3, 2, 1]]) {
            way(back, false);
            r.at(p, 270);
            assert.strictEqual(r.road.profile(), null, 'still going west at ' + x);
            r.now += 1300;
            r.at(p, 270);
            assert.strictEqual(r.road.profile(), null, 'and later');
        }
        r.at(p, 90);
        const q = r.road.profile();
        if (q) near(turned(q.line, q.s, x < -90 ? 30 : 5), 0, 1, 'straight back east from ' + x);
        else assert.ok(x > -100, 'turned round at ' + x + ': ' + r.logs);
    }
    // A link of 20 km: only the road round the car is made, wherever it is, and
    // s goes on meaning the same place along it.
    {
        const far = [];
        for (let i = 0; i <= 200; i++) far.push([60 * Math.sin(i / 3), i * 100]);
        LINKS.push([90, far], [91, [[0, 0], [0, 100], [0, 9000], [0, 200]]], [92, [[0, 0], [700, 100], [0, 200]]]);
        const r = rig({ speed: 30 }), all = new Line(far), h = (s) => all.heading(s) / RAD;
        r.path([90]);
        r.road.profile();
        await r.settle();
        assert.strictEqual(r.road.line, null, 'no position: not known which part');
        let was = null, lines = 0;
        for (let s = 9000; s < 11000; s += 30) {
            r.now += 1000;
            r.at(all.point(s), h(s));
            const p = r.road.profile();
            assert.ok(p, 'followed at ' + s + ': ' + r.logs);
            assert.ok(p.line.points.length <= 351, p.line.points.length + ' points');
            assert.ok(p.line.end - p.s > 250 && p.s - p.line.start > 90);
            if (was && was.line !== p.line) {
                lines++;
                for (const d of [-40, 0, 100, 200]) near(Math.hypot(...p.line.point(p.s + d).map((v, i) => v - was.line.point(p.s + d)[i])), 0, 1, 'the same place');
            }
            was = p;
        }
        assert.ok(lines >= 5 && lines <= 9, lines + ' lines in 2 km');
        // Found again elsewhere on it, after a while without a position.
        r.at([0, 0], 0, 2);
        r.now += 60000;
        r.at(all.point(15000), h(15000));
        assert.ok(r.road.profile(), 'elsewhere on the link');
        // Points no road has, or far more road than the path says: not taken.
        for (const [id, metres] of [[91, 200], [92, 200]]) {
            const b = rig();
            b.handlers.mpp({ mainPathLinks: [1, id].map((n) => ({ linkDescriptor: desc(n), length: (n === 1 ? 60 : metres) * 100, isPositiveDirection: true })) });
            b.road.profile();
            await b.settle();
            assert.deepStrictEqual(b.road.shapes.size, 1, 'link ' + id);
        }
    }
    console.log('roadahead030 ok');
})().catch((e) => { console.error(e); process.exit(1); });
