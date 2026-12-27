// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Roundabouts as the car's map has them while a phone guides (all 13 of the
// drives of 27 Dec 2026): the path goes round the ring until it is back where it
// came in, and names the road out only once the car has taken it. The road drawn
// has to leave by the phone's exit all the same, or not be the map's at all:
// never the way round and back. And standing or crawling, where BMW withholds
// its road, the map's stays.
const assert = require('assert');
const { RoadAhead030, Line, rounded, join, ringOf } = require('../package/javascript/roadahead030');
const { OnRoute } = require('../package/javascript/scene3d/onroute');
const { MapLine } = require('../package/javascript/scene3d/mapline');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const preview = require('../tools/preview3d');

const LON = 8.5, LAT = 47.4, M = 111320, RAD = Math.PI / 180;
const geo = (p) => ({ longitude: LON + p[0] / (M * Math.cos(LAT * RAD)), latitude: LAT + p[1] / M, coordinatesValid: true });
const desc = (id) => ({ tileDescriptor: { productId: 1, updateRegionId: 2, tileId: 3 }, linkId: id });
const long = (p) => p.reduce((n, q, i) => (i ? n + apart(q, p[i - 1]) : 0), 0);
const apart = (a, b) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
const fixed = (x) => Math.round(x * 10) / 10;

// A ring of radius R round 0, 0, driven anticlockwise; the car comes from the
// south. arms: the other roads, degrees clockwise from straight on as a phone
// says it. mini: a road in and its road out meet the ring at one point.
function world(R, arms, mini) {
    const links = {}, at = (deg, r) => [r * Math.sin(deg * RAD), r * Math.cos(deg * RAD)], w = mini ? 0 : 20;
    let id = 1;
    const add = (p) => { links[id] = p; return id++; };
    const order = arms.slice().sort((a, b) => (180 - a + 360) % 360 - (180 - b + 360) % 360), nodes = [180].concat(order.map((a) => a + w));
    const come = [];
    for (let r = 200; r > R; r -= 20) come.push(at(180, r));
    const approach = add(come.concat([at(180, R)]));
    const ring = nodes.map((a, i) => {
        const d = ((a - (i + 1 < nodes.length ? nodes[i + 1] : 180)) % 360 + 360) % 360 || 360, n = Math.max(1, Math.round(d / 30));
        return add(Array.from({ length: n + 1 }, (_, k) => at(a - d * k / n, R)));
    });
    const exits = order.map((a) => add([at(a + w, R), at(a + w * 0.4, R + 14), at(a, R + 35)]));
    const on = order.map((a) => add([at(a, R + 35), at(a, R + 120), at(a, R + 300)]));
    return { links, approach, ring, exits, on, order };
}
// The car goes in and out by exit; what is drawn meanwhile, from 90 m before the
// ring to 25 m past it. o: noise (m), dn (the phone's number is off by), number, short
// (links the path ends too soon), early (m: the phone goes on to the next turn),
// silent (it says nothing of the ring), shapes: false (no points of the roads
// out until the path takes them), next: false (the map does not name them).
async function run(o) {
    const w = world(o.R, o.arms, o.mini), k = w.order.indexOf(o.exit), h = {}, v = 8, states = [];
    const way = [w.approach].concat(w.ring.slice(0, k + 1), w.exits[k], w.on[k]);
    const truth = new Line(rounded(join(way.map((i) => ({ points: w.links[i], positive: true }))))), starts = [0];
    for (const i of way) starts.push(starts[starts.length - 1] + long(w.links[i]));
    let now = 1000, key = '', late = false, seed = 7, s = 20, wrong = 0, worst = 0, last = null, told = null;
    const noise = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * 2 * (o.noise || 0); };
    const road = new RoadAhead030({ now: () => now, log: null, speed: () => v, watch: (n, i, hs) => { Object.assign(h, hs); return () => {}; },
        call: (i, m, p) => Promise.resolve({ linksAttributes: p.linkFilter.map((f) => {
            const id = f.linkDescriptor.linkId, none = o.shapes === false && w.exits.includes(id) && !key.split(',').includes(String(id));
            return { linkDescriptor: f.linkDescriptor, attributeMap: [{ key: 7, value: (none ? [] : w.links[id]).map((q) => ({ value: { coordinateListValue: [geo(q)] } })) }] };
        }) }) });
    const link = (i) => {
        const r = w.ring.indexOf(i), next = r < 0 ? i === w.approach ? [w.ring[0]] : [] : [w.ring[(r + 1) % w.ring.length]].concat(r < w.exits.length ? w.exits[r] : []);
        return { linkDescriptor: desc(i), length: long(w.links[i]) * 100, isPositiveDirection: true, nextLinks: o.next === false || (o.late && late) ? [] : next.map((n) => ({ linkDescriptor: desc(n), isPositiveDirection: true })) };
    };
    const route = new OnRoute(), map = new MapLine(), ringAt = starts[1], out = starts[k + 2];
    const turn = { kind: 'roundabout', dir: 'NONE', exit: o.number === undefined ? k + 1 + (o.dn || 0) : o.number, exitAngle: (Math.round(o.exit / 45) * 45 + 360) % 360, side: 'right', projected: true };
    // o.feed: what the phone itself says (phoneroute030.js): its angles are off by up to o.jitter.
    if (o.feed) {
        const by = () => { seed = seed * 16807 % 2147483647; return Math.round((seed / 2147483647 - 0.5) * 2 * (o.jitter || 0)); }, all = (a) => ((a % 360) + 360) % 360;
        const arms = o.feed(o.arms.filter((a) => a !== o.exit).map((a) => all(a + by())));
        Object.assign(turn, { step: 1, exact: true, arms, angle: all(o.exit + by()), steps: 2, next: 150 });
        turn.exitAngle = turn.angle;
    }
    for (let i = 0; s < out + 25; i++, now += 50) {
        s += v * 0.05;
        let n = 0;
        while (n < way.length - 1 && s > starts[n + 1]) n++;
        let path = s > out + 5 ? way.slice(n) : (n ? [] : [w.approach]).concat(w.ring.slice(n ? w.ring.indexOf(way[Math.min(n, k + 1)]) : 0));
        if (o.short && s <= out + 5 && path.length > o.short) path = path.slice(0, -o.short);
        // o.late: the ways on at the links come after the path itself, with the same links.
        const was = late;
        late = s < o.late;
        if (path.join() !== key || late !== was) { key = path.join(); h.mpp({ mainPathLinks: path.map(link) }); }
        if (i % 4 === 0) {
            const q = truth.point(s);
            h.currentLocation(Object.assign(geo([q[0] + noise(), q[1] + noise()]), { heading: (truth.heading(s) / RAD + 360) % 360, status: 1 }));
        }
        // The phone counts to the ring's middle, in its steps.
        const left = ringAt + o.R - s, gone = o.silent || left < -2 + (o.early || 0);
        const t = gone ? { kind: 'turn', dir: 'RIGHT', projected: true } : turn, metres = gone ? 700 : left > 100 ? Math.round(left / 100) * 100 : Math.max(0, Math.floor(left / 10) * 10);
        const p = road.profile(t, metres);
        told = road.told() || told;
        await new Promise((f) => setImmediate(f));
        route.update(p, t, metres, now);
        map.update(p, v, now);
        if (s < ringAt - 90) continue;
        if (p && route.on) {
            let e = 0;
            for (let x = 0; x <= 60 && p.s + x <= p.line.end && s + x <= truth.end; x += 2) {
                const b = geo(truth.point(s + x)), g = p.line.origin;
                e = Math.max(e, apart(p.line.point(p.s + x), [(b.longitude - g[0]) * M * Math.cos(g[1] * RAD), (b.latitude - g[1]) * M]));
            }
            worst = Math.max(worst, e);
            if (e > 8) wrong++;
        }
        const is = !route.on ? 'plain' : p ? 'map' : 'camera';
        if (is !== last) states.push(is);
        last = is;
    }
    return { states: states.join(), wrong, worst: fixed(worst), told };
}

(async () => {
    const RINGS = [{ R: 9, mini: true }, { R: 12, mini: true }, { R: 12 }, { R: 20 }, { R: 38 }], ARMS = [[90, 0, -90], [90, -90], [60, 0, -45, -120], [0, -90]];
    const all = async (o, check) => {
        const each = [];
        for (const r of RINGS) for (const arms of ARMS) for (const exit of arms) each.push(Object.assign({ arms, exit }, r, o));
        for (const x of each) check(await run(x), JSON.stringify(x), x);
    };
    // Along the map all the way, by the exit the phone names: one road, no other in between.
    await all({}, (r, what, x) => {
        assert.deepStrictEqual([r.states, r.wrong], ['map', 0], what);
        assert.ok(r.worst < 2, what + ' off by ' + r.worst);
        // What is recorded of it: its links, all exits and all with points, the phone's angle, the exit chosen.
        const n = x.arms.length;
        assert.deepStrictEqual([r.told[4], r.told[5], r.told[6], r.told[9]], [n, n, x.arms.slice().sort((a, b) => (180 - a + 360) % 360 - (180 - b + 360) % 360).indexOf(x.exit) + 1, 1], what + r.told);
        assert.ok(r.told.length === 18 && r.told.every(Number.isInteger) && Math.abs(r.told[2]) > 200, what + r.told);
    });
    // Never a wrong road where the data is poor.
    for (const o of [{ noise: 3 }, { number: null }, { dn: 1 }, { short: 1 }, { early: 12 }, { early: 30 }, { shapes: false }, { next: false }, { late: 90 }])
        await all(o, (r, what) => assert.strictEqual(r.wrong, 0, what + ' ' + JSON.stringify(r)));
    // A ring the phone says nothing of: the way out is not known, so the plain lane.
    await all({ silent: true }, (r, what) => assert.ok(/^plain/.test(r.states) && r.wrong < 8, what + ' ' + JSON.stringify(r)));

    // With every road's angle from the phone: crowded rings, whatever the number says; a
    // road one can't take, or the one the car comes by, among them.
    const same = (a) => a, arms = (o) => Object.assign({ R: 20, jitter: 8 }, o);
    for (const list of [[100, 60, 20, -20, -60, -100], [45, 10, -30, -150], [30, -5, -40]]) for (const exit of list) for (const [dn, feed] of [[0, same], [1, same], [-1, same], [0, (a) => a.concat(135)], [0, (a) => a.concat(180)]]) {
        const r = await run(arms({ arms: list, exit, dn, feed })), what = JSON.stringify([list, exit, dn, r]);
        assert.ok(r.wrong === 0 && /^map/.test(r.states), what);
        assert.deepStrictEqual([r.told[12] >= list.length - 1, r.told[15], r.told[16], r.told[17]], [true, 1, 2, 150], what);
    }
    // Angles that mean something else name no exit: it is as without them.
    for (const feed of [(a) => a.map((x) => (x + 137) % 360), (a) => a.map(() => 0), () => []]) for (const exit of [90, 0, -90]) {
        const r = await run(arms({ arms: [90, 0, -90], exit, feed, jitter: 0 }));
        assert.deepStrictEqual([r.states, r.wrong, r.told[14]], ['map', 0, 1], JSON.stringify([exit, r]));
    }

    // A turn off the likely path: straight on by the map, right or left by the
    // phone. The streets: 1 to 200 m, 2 on from there, 3 right and 4 left at its end;
    // 5 right, 25 m further, between 2 and 6.
    const S = { 1: [[0, 0], [0, 100], [0, 200]], 2: [[0, 200], [0, 225]], 3: [[0, 200], [60, 200]], 4: [[0, 200], [-20, 205], [-60, 215]], 5: [[0, 225], [60, 225]], 6: [[0, 225], [0, 500]] };
    const NEXT = { 1: [2, 3, 4], 2: [6, 5], 3: [], 4: [], 5: [], 6: [] };
    const street = (speed) => {
        const h = {}, r = { now: 1000, h, road: null };
        r.road = new RoadAhead030({ now: () => r.now, log: null, speed: () => speed, watch: (n, i, hs) => { Object.assign(h, hs); return () => {}; },
            call: (i, m, p) => Promise.resolve({ linksAttributes: p.linkFilter.map((f) => ({ linkDescriptor: f.linkDescriptor, attributeMap: [{ key: 7, value: S[f.linkDescriptor.linkId].map((q) => ({ value: { coordinateListValue: [geo(q)] } })) }] })) }) });
        r.path = (ids) => h.mpp({ mainPathLinks: ids.map((id) => ({ linkDescriptor: desc(id), length: long(S[id]) * 100, isPositiveDirection: true, nextLinks: NEXT[id].map((n) => ({ linkDescriptor: desc(n), isPositiveDirection: true })) })) });
        // At p for ms: what profile() says at last.
        r.stay = async (p, heading, ms, turn, metres) => {
            let out = null;
            for (const to = r.now + ms; r.now < to; r.now += 50) {
                if (r.now % 200 === 0) h.currentLocation(Object.assign(geo(typeof p === 'function' ? p() : p), { heading, status: 1 }));
                out = r.road.profile(turn, metres);
                await new Promise((f) => setImmediate(f));
            }
            return out;
        };
        return r;
    };
    const off = (dir) => ({ kind: 'turn', dir, projected: true }), end = (p) => { const q = p.line.point(p.line.end), o = p.line.origin, b = geo([0, 0]); return [q[0] - (b.longitude - o[0]) * M * Math.cos(o[1] * RAD), q[1] - (b.latitude - o[1]) * M].map(Math.round); };
    for (const [dir, metres, to, led] of [['RIGHT', 60, [60, 200], true], ['LEFT', 60, [-60, 215], true], ['RIGHT', 80, [60, 225], true], ['STRAIGHT_ON', 60, [0, 500], false], ['HARD_LEFT', 60, [0, 500], false],
        // Rounded to 100 m, one of the two on the right is not to be told from the other; the one on the left is.
        ['RIGHT', 100, [0, 500], false], ['LEFT', 100, [-60, 215], true]]) {
        const r = street(0);
        r.path([1, 2, 6]);
        const p = await r.stay([0, metres === 100 ? 90 : 140], 0, 4000, off(dir), metres);
        assert.deepStrictEqual([end(p), p.exit], [to, led], dir + ' in ' + metres + ' m');
        const route = new OnRoute();
        route.update(p, Object.assign({ routeEpoch: 1 }, off(dir)), metres, r.now);
        assert.strictEqual(route.on, led || dir === 'STRAIGHT_ON', dir + ' in ' + metres + ' m: on the route');
    }
    {
        // Taken: the map has the car straight on at first, then in the street.
        const r = street(0), t = off('RIGHT');
        r.path([1, 2, 6]);
        await r.stay([0, 140], 0, 3000, t, 60);
        await r.stay([0, 190], 0, 1000, t, 10);
        r.path([2, 6]);
        let p = await r.stay([5, 199], 60, 500, off('LEFT'), 700);
        assert.deepStrictEqual([end(p), p.exit], [[60, 200], true], 'the phone at its next turn, the map a moment behind');
        const line = p.line;
        r.path([3]);
        p = await r.stay([20, 200], 90, 500, off('LEFT'), 700);
        assert.deepStrictEqual([end(p), p.exit, r.road.exit], [[60, 200], false, null], 'the path goes there itself');
        assert.ok(p.line.origin === line.origin && [150, 180, 195, 205, 230].every((s) => apart(p.line.point(s), line.point(s)) < 1), 'the same road, drawn on');
    }
    // 23 m before it, led right: what may change there, and what the road does.
    const step = (dir, epoch, more) => Object.assign(off(dir), { routeEpoch: epoch }, more), RIGHT = [60, 200], LEFT = [-60, 215], ON = [0, 500];
    for (const [what, turn, metres, ms, to] of [
        ['another route', step('LEFT', 2), 23, 200, LEFT], ['another route, straight on', step('STRAIGHT_ON', 2), 23, 200, ON],
        ['another route, its turn far away', step('LEFT', 2), 700, 200, ON], ["BMW's own route", step('LEFT', 1, { projected: false }), 23, 200, ON],
        ['the step corrected', step('LEFT', 1), 23, 200, LEFT], ['corrected, straight on', step('STRAIGHT_ON', 1), 23, 200, ON],
        ['the next step', step('LEFT', 1), 700, 5000, RIGHT], ['the next step is close', step('LEFT', 1), 60, 5000, RIGHT],
        ['the next step without a distance', step('LEFT', 1), null, 5000, RIGHT], ['the arrival', { kind: 'destination', projected: true, routeEpoch: 1 }, 90, 5000, RIGHT],
        ['no step for a while', null, null, 4000, RIGHT], ['no step any more', null, null, 6000, ON]]) {
        const r = street(0);
        r.path([1, 2, 6]);
        await r.stay([0, 140], 0, 3000, step('RIGHT', 1), 60);
        let p = await r.stay([0, 177], 0, 1000, step('RIGHT', 1), 23);
        assert.deepStrictEqual([end(p), p.exit], [RIGHT, true], 'before: ' + what);
        p = await r.stay([0, 177], 0, ms, turn, metres);
        assert.deepStrictEqual([end(p), p.exit], [to, to !== ON], what);
    }
    for (const [what, next, to] of // Then the next one on the right.
    [['named no more', [2, 4], [60, 225]], ['nothing named', [], RIGHT]]) {
        const r = street(0), had = NEXT[1];
        r.path([1, 2, 6]);
        await r.stay([0, 177], 0, 3000, step('RIGHT', 1), 23);
        NEXT[1] = next;
        r.path([1, 2, 6]);
        NEXT[1] = had;
        assert.deepStrictEqual(end(await r.stay([0, 177], 0, 1000, step('RIGHT', 1), 23)), to, 'the road is ' + what);
    }
    // Two roads to the right at one crossing, in either order: neither.
    S[7] = [[0, 200], [60, 240]];
    for (const next of [[2, 3, 7, 4], [2, 7, 3, 4]]) {
        const r = street(0), had = NEXT[1];
        NEXT[1] = next;
        r.path([1, 2, 6]);
        const ends = new Set();
        for (let i = 0; i < 60; i++) { const p = await r.stay([0, 140], 0, 50, step('RIGHT', 1), 60); if (p) ends.add(end(p).join()); }
        NEXT[1] = had;
        assert.deepStrictEqual([...ends], ['0,500'], 'two to the right: ' + next);
        assert.deepStrictEqual(end(await r.stay([0, 140], 0, 500, step('LEFT', 1), 60)), LEFT, 'one to the left');
    }
    // Unless the phone says how far it turns: 3 by 90 degrees, 7 by 56.
    for (const [angle, to] of [[85, RIGHT], [60, [60, 240]], [72, ON], [140, ON]]) {
        const r = street(0), had = NEXT[1];
        NEXT[1] = [2, 3, 7, 4];
        r.path([1, 2, 6]);
        const p = await r.stay([0, 140], 0, 3000, step('RIGHT', 1, { step: 1, angle, exact: true, arms: [] }), 60);
        NEXT[1] = had;
        assert.deepStrictEqual(end(p), to, 'to the right by ' + angle);
    }
    {
        // The phone corrects the angle, the step the same.
        const r = street(0), had = NEXT[1], to = (angle) => r.stay([0, 140], 0, 1500, step('RIGHT', 1, { step: 1, angle, exact: true, arms: [] }), 60).then(end);
        NEXT[1] = [2, 3, 7, 4];
        r.path([1, 2, 6]);
        assert.deepStrictEqual([await to(85), await to(60), await to(85)], [RIGHT, [60, 240], RIGHT], 'the angle corrected');
        NEXT[1] = had;
    }
    // An exit of a motorway and a fork: 8 leaves 1's end by some 6 degrees, 9 goes on.
    S[8] = [[0, 200], [3, 230], [10, 260], [40, 330], [90, 400]];
    S[9] = [[0, 200], [0, 300], [0, 600]];
    NEXT[8] = NEXT[9] = [];
    const OUT = [90, 400], MAIN = [0, 600], fork = (dir) => ({ kind: 'branch', dir, projected: true, routeEpoch: 1 });
    for (const [dir, path, next, to, on] of [['HIGHWAY_OUT_RIGHT', [1, 9], [9, 8], OUT, true], ['FORK_LEFT', [1, 8], [8, 9], MAIN, true], ['FORK_RIGHT', [1, 8], [9, 8], OUT, true], ['BRANCH_LEFT', [1, 9], [8, 9], MAIN, true],
        // One road on, or three with two the same way: not told.
        ['FORK_RIGHT', [1, 9], [9], MAIN, false], ['FORK_RIGHT', [1, 9], [9, 8, 10], MAIN, false]]) {
        S[10] = S[8].map((q) => [q[0] + (q[1] > 200 ? 0.4 : 0), q[1]]);
        NEXT[10] = [];
        const r = street(0), had = NEXT[1], route = new OnRoute(), what = [dir, path, next].join(' '), seen = async (p, ms, turn, metres) => {
            const x = await r.stay(p, 0, ms, turn, metres);
            for (let i = 0; i < 15; i++) route.update(x, turn, metres, r.now + i * 50);
            return x;
        };
        NEXT[1] = next;
        r.path(path);
        let p = await seen([0, 140], 3000, fork(dir), 60);
        assert.deepStrictEqual([end(p), route.on], [to, on], what);
        if (on) {
            // Past it, the path itself on that way: no plain lane before the phone's next step.
            r.path([to === OUT ? 8 : 9]);
            p = await seen(to === OUT ? [3, 230] : [0, 230], 1500, fork(dir), 0);
            assert.deepStrictEqual([end(p), route.on], [to, true], 'past it: ' + what);
            p = await seen(to === OUT ? [3, 230] : [0, 230], 1500, step('LEFT', 1), 900);
            assert.deepStrictEqual([end(p), route.on, r.road.fits], [to, true, null], 'the next step: ' + what);
        }
        NEXT[1] = had;
    }
    // The path goes the phone's way at the fork, and before it another: no longer on the route.
    for (const [what, turn, metres, named, to, on] of [['the road is named no more', fork('FORK_RIGHT'), 20, [9], MAIN, false], ['another route', Object.assign(fork('FORK_RIGHT'), { routeEpoch: 2 }), 20, [9], MAIN, false],
        ['it is still named', fork('FORK_RIGHT'), 20, [8, 9], OUT, true]]) {
        const r = street(0), had = NEXT[1];
        NEXT[1] = [8, 9];
        r.path([1, 8]);
        let p = await r.stay([0, 180], 0, 3000, fork('FORK_RIGHT'), 20);
        assert.deepStrictEqual([end(p), p.exit], [OUT, true], 'before: ' + what);
        NEXT[1] = named;
        r.path([1, 9]);
        NEXT[1] = had;
        p = await r.stay([0, 180], 0, 3000, turn, metres);
        assert.deepStrictEqual([end(p), p.exit], [to, on], what);
    }
    // The second one named once the first is chosen, 23 m before it.
    {
        const r = street(0), had = NEXT[1];
        r.path([1, 2, 6]);
        assert.deepStrictEqual(end(await r.stay([0, 177], 0, 3000, step('RIGHT', 1), 23)), RIGHT);
        NEXT[1] = [2, 3, 7, 4];
        r.path([1, 2, 6]);
        NEXT[1] = had;
        const p = await r.stay([0, 177], 0, 1500, step('RIGHT', 1), 23);
        assert.deepStrictEqual([end(p), p.exit], [ON, false], 'a second one named later');
    }
    {
        // Not taken: the path's own again, and not led off there once more.
        const r = street(0), t = off('RIGHT');
        r.path([1, 2, 6]);
        await r.stay([0, 170], 0, 3000, t, 30);
        r.path([6]);
        const p = await r.stay([0, 245], 0, 3000, t, 30);
        assert.deepStrictEqual([end(p), p.exit], [[0, 500], false], 'driven on');
    }
    {
        // Standing, the speed not known, its place wavering: it stays where it is.
        let seed = 5;
        const noise = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * 2.4; }, r = street(null);
        r.path([1, 2, 6]);
        const a = await r.stay(() => [noise(), 100 + noise()], 0, 5000, null, null), b = await r.stay(() => [noise(), 100 + noise()], 0, 40000, null, null);
        assert.ok(Math.abs(a.s - b.s) < 2, 'crept ' + (b.s - a.s).toFixed(1) + ' m');
    }

    // What is a ring: not a bend, a hairpin or a motorway's loop that goes on.
    const arc = (R, a, b) => Array.from({ length: 13 }, (_, i) => { const t = (a + (b - a) * i / 12) * RAD; return [R * Math.sin(t), R * Math.cos(t)]; });
    const on = (p, d) => { const a = p[p.length - 2], b = p[p.length - 1], n = apart(a, b); return [b, [b[0] + (b[0] - a[0]) * d / n, b[1] + (b[1] - a[1]) * d / n]]; };
    assert.deepStrictEqual([ringOf([arc(15, 180, 0), arc(15, 0, -180)], true)].map((r) => [r.from, r.to]), [[0, 1]]);
    assert.strictEqual(ringOf([arc(15, 180, 0)], true), null, 'a hairpin');
    assert.strictEqual(ringOf([arc(40, 180, -90), on(arc(40, 180, -90), 200)], true), null, 'a loop onto another road');
    assert.strictEqual(ringOf([arc(40, 180, -60)], false), null, 'no more of it known yet');

    // The car stops before a turn: BMW withholds its road, the map's stays and is
    // the same after it; without the map's, the plain lane as before.
    for (const mapped of [true, false]) {
        const line = new Line(rounded([[0, 0], [0, 200], [100, 200]]));
        line.origin = [LON, LAT];
        let at = 0, s = 120;
        const d = new Drive3D(preview.recorder(() => at), { info() {}, warn() {} }), types = new Set();
        d.ready();
        const base = { active: true, on: true, turn: { kind: 'turn', dir: 'RIGHT', projected: true, uid: 1 }, routing: true, projected: true, final: null, warning: null, bendRoad: true, lines: null, icon: true };
        const go = (ms, v, more) => { for (const to = at + ms; at < to;) { at += 50; s += v * 0.05; d.frame(Object.assign({}, base, { metres: 200 - s, speed: v, stamp: Math.floor(at / 100),
            road: { width: 3.5, offset: 0, sign: 1, sides: [], cars: [], lane: 1 }, ahead: mapped ? { line, s, off: 0, at, exit: false, loop: null, whole: true, pace: v } : null }, more), at); types.add(d.type); } };
        go(3000, 8);
        types.clear();
        go(20000, 0.2, { road: null, stamp: null, generic: true, speed: null });
        const place = d.map.s;
        go(3000, 5);
        assert.deepStrictEqual(Array.from(types), mapped ? ['DYNAMIC'] : ['TRANSIENT', 'STATIC', 'DYNAMIC'], 'the road while the car stands');
        if (mapped) assert.ok(Math.abs(place - 148) < 2 && Math.abs(d.map.s - s) < 2 && d.map.whole(at), 'it goes on along it: ' + place + ' ' + d.map.s + ' ' + s);
    }
    // The camera's last line runs out while BMW withholds its road: its paint goes, the road stays.
    {
        const line = new Line(rounded([[0, 0], [0, 200], [100, 200]]));
        line.origin = [LON, LAT];
        let at = 0, s = 120;
        const d = new Drive3D(preview.recorder(() => at), { info() {}, warn() {} });
        d.ready();
        const base = { active: true, on: true, turn: { kind: 'turn', dir: 'RIGHT', projected: true, uid: 1 }, routing: true, projected: true, final: null, warning: null, bendRoad: true, icon: true };
        const go = (ms, v, more) => { for (const to = at + ms; at < to;) { at += 50; s += v * 0.05; d.frame(Object.assign({}, base, { metres: 200 - s, speed: v, stamp: Math.floor(at / 100), lines: { at, left: { y: 1.75, type: 'SOLID', length: 10 } },
            road: { width: 3.5, offset: 0, sign: 1, sides: [], cars: [], lane: 1 }, ahead: { line, s, off: 0, at, exit: false, loop: null, whole: true, pace: v } }, more), at); } };
        go(3000, 5);
        assert.ok(/^SOLID/.test(d.roadLines), 'seen: ' + d.roadLines);
        go(20000, 1.5, { road: null, stamp: null, generic: true, speed: null, lines: null });
        assert.deepStrictEqual([d.type, d.roadLines.split(',')[0]], ['DYNAMIC', 'UNKNOWN'], 'old paint on a road BMW withholds');
    }
    // The camera goes in on a manoeuvre of the phone's where the phone says its metres
    // itself, evenly between two of its distances and never back; with BMW's rounded ones it stays.
    for (const exact of [true, false]) {
        const line = new Line(rounded([[0, 0], [0, 400], [100, 400]]));
        line.origin = [LON, LAT];
        let at = 0, s = 100;
        const d = new Drive3D(preview.recorder(() => at), { info() {}, warn() {} }), left = [], states = new Set();
        d.ready();
        while (s < 398) {
            at += 50; s += 0.5;
            // Told once a second, up to 6 m off; for a while the two do not agree.
            const n = Math.floor(at / 1000), told = Math.max(0, Math.round(400 - s + (at % 1000) / 100 + (n % 2 ? 6 : -6))), gone = exact && s > 300 && s < 320;
            d.frame({ active: true, on: true, turn: Object.assign({ kind: 'turn', dir: 'RIGHT', projected: true, uid: 1, routeEpoch: 1 }, exact ? { step: 3, arms: [], angle: 90, exact: !gone } : null), routing: true, projected: true, final: null, warning: null, bendRoad: true, icon: true,
                metres: gone ? 100 : told, speed: 10, stamp: Math.floor(at / 100), lines: null, road: { width: 3.5, offset: 0, sign: 1, sides: [], cars: [], lane: 1 }, ahead: { line, s, off: 0, at, exit: false, loop: null, whole: true, pace: 10 } }, at);
            if (d.type !== 'DYNAMIC') continue;
            states.add(d.scene.state.camState);
            if (d.last) left.push(d.last.remaining);
        }
        assert.ok(left.every((x, i) => !i || (x <= left[i - 1] && left[i - 1] - x <= 8)), 'steps: ' + left);
        assert.deepStrictEqual([states.has('MANEUVER'), left.length > 0], [exact, exact], [...states].join());
    }
    console.log('rings ok');
})().catch((e) => { console.error(e); process.exit(1); });
