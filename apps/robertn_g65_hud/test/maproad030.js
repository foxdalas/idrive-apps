// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road recording's source 11 (maproad030.js): what the map and the camera
// say of the road and its lanes, with a route and without. From synthetic 030
// values; none of these sources was seen on a car.
const assert = require('assert');
const M = require('../package/javascript/maproad030');
const R = require('../package/javascript/roadrecord030');
const { Geometry } = require('../package/javascript/geometry030');
const { Sources030 } = require('../package/javascript/sources030');
const { Tracker } = require('../package/javascript/nav');
const { geoSummary } = require('../tools/replay-road');

const FORM = /^[1-9](,(0|-?[1-9]\d{0,5})){1,23}$/;
const formed = (s) => { assert.ok(FORM.test(s) && s.length <= R.GEO_BYTES && s.split(',').length <= R.GEO_FIELDS, s); return s; };
const read = (s) => R.decodeGeo(formed(s));
const settle = () => new Promise((resolve) => setImmediate(resolve));
// Three points of a road: 100 m north, then 100 m east. The place is made up.
const LAT = 100 / 111320, LON = 100 / (111320 * Math.cos((10 + LAT) * Math.PI / 180));
const CORNER = [[20, 10], [20, 10 + LAT], [20 + LON, 10 + LAT]].map(([longitude, latitude]) => ({ coordinatesValid: true, heightValid: false, longitude, latitude, height: 0 }));
const link = (id) => ({ tileDescriptor: { productId: 7, tileId: 543210987, updateRegionId: 3 }, linkId: id });
const path = (id, n) => ({ mainPathLinks: Array.from({ length: n }, (_, i) => ({ linkDescriptor: link(id + i), nextLinks: [{}, {}], isPositiveDirection: i === 0, length: 120 })), sidePathLinks: [{}] });
const reply = (map, id) => ({ LinkRequestError: 'NO_ERROR', linksAttributes: [{ linkDescriptor: link(id), attributeMap: map }] });
const shape = [{ scope: 'LINK_SCOPE', value: { coordinateListValue: CORNER } }];

function world() {
    const w = { now: 1000, route: 0, subs: [], calls: [], answer: (asked) => Promise.resolve(reply({ 7: shape }, asked[0].linkDescriptor.linkId)) };
    w.offers = {};
    for (const k of ['link', 'path', 'position', 'ccp', 'lanes', 'sides']) w.offers[k] = new R.Offer();
    w.map = new M.MapRoad({ now: () => w.now, speed: () => 13.9, subs: () => w.subs, route: () => w.route,
        call: (...a) => { w.calls.push(a); return w.answer(a[2].linkFilter); } }, w.offers, R.subscription);
    w.up = (k) => { w.offers[k].up(); w.subs.push({ iface: M.IFACE[k], failed: [], error: null, got: {} }); };
    // Everything due within `ms`, decoded, as [name, values].
    w.run = (ms) => { const out = []; for (const end = w.now + ms; w.now < end; w.now += 50) { const r = w.map.next(w.now); if (r) { const d = read(r); out.push([d.name, d.values]); } } return out; };
    w.of = (ms, name) => w.run(ms).filter((x) => x[0] === name).map((x) => x[1]);
    return w;
}

// The line's length, turn and sharpest bend. -------------------------------
{
    const [n, metres, turn, sharpest] = M.measure(CORNER);
    assert.deepStrictEqual([n, metres, turn], [3, 200, 900], 'a right turn is positive');
    assert.ok(Math.abs(sharpest - 1571) <= 2, String(sharpest));
    assert.deepStrictEqual(M.measure(CORNER.slice().reverse()).slice(0, 3), [3, 200, -900]);
    assert.deepStrictEqual(M.measure([]), [0, 0, 0, 0]);
    assert.deepStrictEqual(M.measure([null, { longitude: NaN, latitude: 1 }, { coordinatesValid: false, longitude: 1, latitude: 1 }, { longitude: 999, latitude: 1 }]), [0, 0, 0, 0]);
    // Whatever way the binding hands a map over.
    for (const map of [{ 7: shape }, new Map([[7, shape]]), [[7, shape]], [{ key: 7, value: shape }]]) assert.strictEqual(M.attribute(map, 7), shape);
    for (const none of [null, undefined, {}, [], new Map(), 5, { 8: shape }]) assert.deepStrictEqual(M.attribute(none, 7), []);
}
// Why points were not used. In every answer of the drives of 26 Dec 2026 one
// was; what the others were like is not known, so here is each way.
{
    const F = M.WHICH[8].fields.slice(2), why = (points) => { const v = M.refusals(points), o = {}; assert.strictEqual(v.length, F.length); F.forEach((n, i) => { o[n] = v[i]; }); return o; };
    const clean = { missing: 0, odd: 0, oddType: -1, refused: 0, unsaid: 0, range: 0, digits: -1, zero: 0, same: 0, first: 0, unflagged: 200, steps: 0, scaled: 0 };
    const but = (points, x) => assert.deepStrictEqual(Object.assign(why(points), x.steps === undefined ? { steps: 0 } : {}), Object.assign({}, clean, x));
    const each = (f) => CORNER.map((p, i) => Object.assign({}, p, f(p, i)));
    but(CORNER, {});
    but(each((p, i) => ({ coordinatesValid: i === 0 })), { refused: 2 });
    but(each(() => ({ coordinatesValid: undefined })), { unsaid: 3 });
    // The first in degrees, each after it a step from the one before.
    const step = (p, i) => (i ? { longitude: p.longitude - CORNER[i - 1].longitude, latitude: p.latitude - CORNER[i - 1].latitude } : {});
    assert.strictEqual(why(each(step)).steps, 200);
    // Whole numbers, 2^32 a turn: out of range, but one that is 0.
    const whole = each((p) => ({ longitude: Math.round(p.longitude * Math.pow(2, 32) / 360), latitude: Math.round(p.latitude * Math.pow(2, 32) / 360) }));
    but(whole, { range: 3, digits: 9, first: -1, unflagged: 0, scaled: 200 });
    but([{ coordinatesValid: true, longitude: 1000, latitude: 5 }], { range: 1, digits: 4, first: -1, unflagged: 0 });
    but([CORNER[0], CORNER[0]], { same: 1, unflagged: 0 });
    but([CORNER[0], null, {}, { coordinatesValid: true, longitude: 1 }], { missing: 3, unsaid: 2, unflagged: 0 });
    but(each((p, i) => (i ? { latitude: String(p.latitude) } : {})), { odd: 2, oddType: 1, unflagged: 0 });
    but(each((p, i) => (i ? { longitude: NaN } : {})), { odd: 2, oddType: 3, unflagged: 0 });
    but([{ coordinatesValid: true, longitude: 0, latitude: 0 }], { zero: 1, unflagged: 0 });
    but([], { first: -1, unflagged: 0 });
}
// Nothing heard and nothing subscribed: no record. Offered: at once, and a
// getter that failed is told from one that answered with nothing yet. -------
{
    const w = world();
    assert.deepStrictEqual(w.run(40000), []);
    w.up('link');
    let d = w.of(1000, 'current link');
    assert.deepStrictEqual([d.length, d[0].offer, d[0].got, d[0].valid, d[0].match], [1, 11, 0, -1, -1]);
    w.subs[0].got.currentLinkInfo = 2;
    d = w.of(1500, 'current link');
    assert.deepStrictEqual([d.length, d[0].got], [1, 2]);
    assert.strictEqual(w.of(25000, 'current link').length, 0, 'the same again only every 30 s');
    w.offers.link.down();
    assert.strictEqual(w.of(1000, 'current link')[0].offer, 21);
}
// The current road, by number and by name; links are counted, not named. ----
{
    const w = world();
    w.up('link');
    w.map.match({ status: 'ON_ROAD', heading: 12.5, position: { latitude: 10, longitude: 20 } });
    w.map.currentLink({ valid: true, link: link(1), functionalRoadClass: 'SECOND_CLASS_ROAD', adasStreetType: 6 });
    let d = w.of(1000, 'current link')[0];
    assert.deepStrictEqual(d, { source: 11, which: 0, offer: 11, got: 0, arrivals: 1, route: 0, match: 1, speed: 1390, valid: 1, roadClass: 3, streetType: 6, changes: 0, links: 0 });
    w.map.currentLink({ valid: true, link: link(2), functionalRoadClass: 3, adasStreetType: 6 });
    w.map.currentLink({ valid: true, link: link(3), functionalRoadClass: 1, adasStreetType: 'MOTORWAY' });
    d = w.of(1500, 'current link')[0];
    assert.deepStrictEqual([d.arrivals, d.roadClass, d.streetType, d.changes, d.links], [2, 1, 18, 1, 2]);
    w.map.currentLink({ valid: false }); w.map.currentLink(null);
    d = w.of(1500, 'current link')[0];
    assert.deepStrictEqual([d.valid, d.roadClass, d.streetType], [0, -1, -1]);
    w.map.currentLink({ valid: true, adasStreetType: 'NEW_ONE' });
    assert.strictEqual(w.of(1500, 'current link')[0].streetType, 254, 'a name the catalogue does not have');
}
// A route that begins: what came before is recorded as without one. ---------
{
    const w = world();
    w.up('lanes');
    const five = { eventDataQualifier: 0, extendedQualifier: 0 };
    ['laneLeftNext', 'laneLeft', 'laneEgo', 'laneRight', 'laneRightNext'].forEach((n, i) => {
        five[n] = { invalid_flags: 240, lane_existence_probability: i / 4, laneType: i === 0 ? 'KLANETYPEHARDSHOULDER' : 4, lane_type_existence_probability: 0.5 }; });
    w.map.lanes(five);
    let d = w.of(1000, 'lanes seen')[0];
    assert.deepStrictEqual([d.leftNext, d.leftNextOdds, d.left, d.leftOdds, d.ego, d.egoOdds, d.rightNextOdds], [240001, 0, 240004, 250, 240004, 500, 1000]);
    for (let n = 0; n < 20; n++) w.map.lanes(five);
    w.route = 1;
    d = w.of(3000, 'lanes seen');
    assert.deepStrictEqual(d.map((x) => [x.route, x.arrivals]), [[0, 20], [1, 0]]);
    w.map.lanes(five);
    assert.deepStrictEqual(w.of(1500, 'lanes seen').map((x) => [x.route, x.arrivals, x.egoOdds]), [[1, 1, 500]]);
    // A probability that moves is no news; one that crosses a half is.
    five.laneLeft.lane_existence_probability = 0.3; w.map.lanes(five);
    assert.strictEqual(w.of(2000, 'lanes seen').length, 0);
    five.laneLeft.lane_existence_probability = 0.9; w.map.lanes(five);
    assert.strictEqual(w.of(2000, 'lanes seen')[0].leftOdds, 900);
    // Faster than 30 a second for ten seconds: dropped, and it says so.
    let dropped = 0;
    w.map.parts[7].drop = () => { dropped++; };
    for (let n = 0; n < M.RATE + 5; n++) w.map.lanes(five);
    assert.strictEqual(dropped, 1);
    assert.strictEqual(w.of(2000, 'lanes seen')[0].offer, 16);
}
// Each message counts under the route it arrived with, whenever it is
// recorded; none is repeated under another route. ---------------------------
for (const r of [0, 1]) {
    const w = world(), road = (t) => w.map.currentLink({ valid: true, adasStreetType: t, functionalRoadClass: 2, link: link(t) });
    const rows = (ms) => w.of(ms, 'current link').map((x) => [x.route, x.arrivals, x.streetType]);
    w.route = r; w.up('link'); w.map.match({ status: 1 });
    assert.deepStrictEqual(rows(2000), [[r, 0, -1]]);
    w.route = 1 - r; road(6);
    assert.deepStrictEqual(rows(9000), [[1 - r, 1, 6]], 'the first after the change');
    // Both sides of a change between two records; the matching as it was.
    road(7); w.route = r; w.map.match({ status: 2 }); road(8); road(8);
    const two = w.of(3000, 'current link');
    assert.deepStrictEqual(two.map((x) => [x.route, x.arrivals, x.streetType, x.match]), [[1 - r, 1, 7, 1], [r, 2, 8, 2]]);
    // A route that comes and goes unrecorded, and then silence.
    w.route = 3; road(9); w.route = r; road(10); w.route = 1 - r;
    assert.deepStrictEqual(rows(3000), [[3, 1, 9], [r, 1, 10], [1 - r, 0, -1]], 'the last value is not the new route\'s');
}
// LaneInformation, LanePosition and its lines, CCP. -------------------------
{
    const w = world();
    w.up('sides'); w.up('position'); w.up('ccp');
    const type = (t, p) => ({ type: t, typeExistenceProbability: p });
    w.map.sides({ eventDataQualifier: 0, extendedQualifier: 'NORMAL_OPERATION_MODE', leftLaneLaneTypeInfo: type(3, 80), egoLaneLaneTypeInfo: type(4, 90), rightLaneLaneTypeInfo: type(1, 70),
        leftLaneLaneTypeInfoForesight: type(255, 0) });
    const lane = (t, a) => ({ type: t, curbSideTraversability: 'CLOSED', middleSideTraversability: 'OPEN', boundariesCurbSideStartIndex: a, boundariesCurbSideEndIndex: a, boundariesMiddleSideStartIndex: a + 1, boundariesMiddleSideEndIndex: a + 1 });
    w.map.position({ eventDataQualifier: 'EVENT_DATA_AVAILABLE_REDUCED', extendedQualifier: 'NORMAL_OPERATION', position: { longitude: 238609294, latitude: 119304647 }, heading: 1,
        lanesData: { isRightHandTraffic: true, lanes: [lane('EXIT_LANE', 0), lane(0, 1)], laneBoundaries: ['CURB', 'LONG_DASHED_LINE', 'UNKNOWN'] }, egoLaneData: { egoLaneId: 2, egoLaneConfidence: 90 } });
    w.map.place(0, { value: 3 }); w.map.place(1, { functional: 2, administrative: 5 }); w.map.place(4, { isRamp: true });
    let out = w.run(1000);
    const one = (name) => out.filter((x) => x[0] === name)[0][1];
    const s = one('lane types');
    assert.deepStrictEqual([s.extended, s.leftType, s.leftOdds, s.egoType, s.rightType, s.leftAheadType, s.egoAheadType], [0, 3, 80, 4, 1, 255, -1]);
    const p = one('lane position');
    assert.deepStrictEqual([p.event, p.extended, p.rightHand, p.lanes, p.lines, p.ego, p.sure, p.no, p.type, p.curb, p.middle, p.curbFrom, p.middleTo], [1, 0, 1, 2, 3, 2, 90, 0, 2, 1, 0, 0, 1]);
    assert.deepStrictEqual([one('lane lines').lines, one('lane lines').line0, one('lane lines').line1, one('lane lines').line2, one('lane lines').line3], [3, 11, 1, 255, -1]);
    const c = one('place on the map');
    assert.deepStrictEqual([c.arrivals, c.laneN, c.lane, c.functional, c.administrative, c.urbanN, c.urban, c.rampN, c.ramp], [3, 1, 3, 2, 5, 0, -1, 1, 1]);
    // The lanes come in turn; "no map here" is a message with no lane.
    w.map.position({ eventDataQualifier: 1, extendedQualifier: 0, lanesData: { isRightHandTraffic: true, lanes: [lane(2, 0), lane(1, 1)], laneBoundaries: [] }, egoLaneData: {} });
    assert.strictEqual(w.of(1500, 'lane position')[0].no, 1);
    w.map.position({ eventDataQualifier: 2, extendedQualifier: 'NOT_AVAILABLE_NO_MAPDATA' });
    out = w.run(1500);
    assert.deepStrictEqual([one('lane position').extended, one('lane position').lanes, one('lane position').no], [100, 0, -1]);
    assert.ok(!out.some((x) => x[0] === 'lane lines'));
    // Another route, or the provider gone: nothing said before is repeated,
    // not even beside a new value of another event.
    w.route = 1;
    w.map.place(2, { isUrban: true });
    const row = (x) => [x.route, x.arrivals, x.laneN, x.lane, x.functional, x.urbanN, x.urban, x.ramp];
    assert.deepStrictEqual(w.of(1500, 'place on the map').map(row), [[1, 1, 0, -1, -1, 1, 1, -1]]);
    w.map.place(0, { value: 2 }); w.route = 0; w.map.place(4, { isRamp: false });
    assert.deepStrictEqual(w.of(3000, 'place on the map').map(row), [[1, 1, 1, 2, -1, 1, 1, -1], [0, 1, 0, -1, -1, 0, -1, 0]]);
    w.map.lost('ccp'); w.offers.ccp.down();
    assert.strictEqual(w.of(1500, 'place on the map')[0].ramp, -1);
    w.offers.ccp.up(); w.map.place(2, { isUrban: false });
    assert.deepStrictEqual(w.of(1500, 'place on the map').map(row), [[0, 1, 0, -1, -1, 1, 0, -1]]);
    // Rubbish throws nothing and gives records of the right form.
    for (const v of [{}, { lanesData: 5, egoLaneData: null }, { lanesData: { lanes: [null, 7], laneBoundaries: [{}, null, 1e9] } }, 3, 'x', []]) {
        w.map.position(v); w.map.sides(v); w.map.lanes(v); w.map.mpp(v); w.map.currentLink(v); w.map.match(v); for (let i = 0; i < 5; i++) w.map.place(i, v); w.run(1200);
    }
    w.map.mpp({ mainPathLinks: [null, { length: 1e12 }], sidePathLinks: 4 }); w.run(3000);
}

(async () => {
    // The path ahead, and the shape of its links: one query at a time, for a
    // new first link, one link first and then up to four.
    {
        const w = world();
        w.up('path');
        w.subs[0].got.mpp = 1;
        w.map.mpp({ mainPathLinks: [], sidePathLinks: [] });
        assert.deepStrictEqual([w.of(1500, 'map path')[0].main, w.calls.length], [0, 0], 'an empty path asks nothing');
        w.map.mpp(path(100, 6));
        const p = w.of(50, 'map path')[0];
        assert.deepStrictEqual([p.got, p.main, p.side, p.first, p.total, p.next, p.links], [1, 6, 1, 120, 720, 2, 0]);
        await settle();
        assert.strictEqual(w.calls.length, 1);
        assert.deepStrictEqual(w.calls[0], [M.IFACE.path, 'getDataAttributesForLinks', { linkFilter: [{ linkDescriptor: link(100), hasRange: false, range: { start: 0, end: 0 }, isPositiveDirection: true }],
            attributeFilter: [{ attributeId: 7, liveLayerProductIds: [] }] }, M.CALL_MS]);
        const all = w.run(500), s = all.filter((x) => x[0] === 'map shape')[0][1];
        assert.deepStrictEqual([s.error, s.asked, s.links, s.values, s.kind, s.points, s.usable, s.metres, s.turn, s.forward], [0, 1, 1, 1, 9, 3, 3, 200, 900, 1]);
        // The same first link asks no more; a new one does, with four, 5 s on.
        w.map.mpp(path(100, 6)); w.run(8000); await settle();
        assert.strictEqual(w.calls.length, 1);
        w.map.mpp(path(101, 6)); w.run(50); await settle();
        assert.deepStrictEqual([w.calls.length, w.calls[1][2].linkFilter.length], [2, 4]);
        w.map.mpp(path(102, 6)); w.run(3000); await settle();
        assert.strictEqual(w.calls.length, 2, 'not within 5 s');
        // The links are told by their descriptor: an answer without the first,
        // or in another order, measures the first and never its neighbour.
        const many = (...a) => { const m = world(); m.map._shape({ LinkRequestError: 0, linksAttributes: a.map(([id, map]) => ({ linkDescriptor: link(id), attributeMap: map })) },
            [{ linkDescriptor: link(1), isPositiveDirection: false }, { linkDescriptor: link(2), isPositiveDirection: true }], 7, 0, 1);
            const x = m.of(200, 'map shape')[0]; return [x.links, x.points, x.usable, x.turn, x.forward]; };
        const back = [{ value: { coordinateListValue: CORNER.slice().reverse() } }];
        assert.deepStrictEqual(many([1, {}], [2, { 7: shape }]), [2, 3, 0, 0, 0]);
        assert.deepStrictEqual(many([2, { 7: shape }], [1, { 7: back }]), [2, 6, 3, -900, 0]);
        // As the car sends it: a value for each point, the line all of them.
        assert.deepStrictEqual(many([1, { 7: CORNER.map((p) => ({ value: { coordinateListValue: [p] } })) }], [2, { 7: shape }]), [2, 6, 3, 900, 0]);
        // No more of them than are looked at, whether in one value or in many.
        for (const size of [1, 7, 900]) {
            const long = Array.from({ length: 900 }, (_, i) => Object.assign({}, CORNER[0], { latitude: CORNER[0].latitude + i * 1e-5 })), parts = [];
            for (let i = 0; i < 900; i += size) parts.push({ value: { coordinateListValue: long.slice(i, i + size) } });
            assert.deepStrictEqual(many([1, { 7: parts }]).slice(0, 3), [1, 900, 500], 'by ' + size);
        }
        assert.deepStrictEqual(many([1, { 7: [{ value: {} }, { value: { coordinateListValue: null } }].concat(shape) }]), [1, 3, 3, 900, 0]);
        // Points not used: a record of its own says why, with the link's
        // length beside it, in the right form at its longest; none otherwise.
        {
            const m = world(); m.up('path'); m.map.mpp(path(1, 1)); m.run(100); await settle();
            assert.deepStrictEqual(m.run(9000).filter((r) => r[0] === 'map points'), []);
            const n = world(); n.up('path'); n.route = 2;
            n.answer = (f) => Promise.resolve(reply({ 7: [{ value: { coordinateListValue: CORNER.map((p, i) => Object.assign({}, p, { coordinatesValid: i === 0 })) } }] }, f[0].linkDescriptor.linkId));
            n.map.mpp(path(1, 1)); n.run(50); await settle();
            const x = n.run(9000).filter((r) => /map (points|shape)/.test(r[0])).map((r) => r[1]);
            assert.deepStrictEqual(x.map((r) => [r.which, r.route, r.arrivals, r.points]), [[2, 2, 1, 3], [8, 2, 1, 3]]);
            assert.deepStrictEqual([x[0].usable, x[1].length, x[1].refused, x[1].first, x[1].unflagged], [1, 120, 2, 0, 200]);
            const far = Array.from({ length: 900 }, (_, i) => ({ longitude: (i % 2 ? -1 : 1) * 1e300, latitude: 1e300 }));
            n.map._shape({ LinkRequestError: 0, linksAttributes: [{ linkDescriptor: link(1), attributeMap: { 7: [{ value: { coordinateListValue: far } }] } }] },
                [{ linkDescriptor: link(1), length: 1e12 }], 7, 0, 1);
            const y = n.of(3000, 'map points')[0];
            assert.deepStrictEqual([y.points, y.length, y.unsaid, y.range, y.digits, y.first], [500, 999999, 500, 500, 99, -1]);
            for (let i = 0; i < 9; i++) n.map._shape({ LinkRequestError: 0, linksAttributes: [{ linkDescriptor: link(1), attributeMap: { 7: [{ value: { coordinateListValue: far } }] } }] }, [{ linkDescriptor: link(1) }], 7, 0, 1);
            assert.strictEqual(n.map.points.length, 4, 'as many wait as shapes do');
        }
        // The route the shape was asked under is the record's, however late it
        // goes out; one that changed before the answer makes it unknown.
        for (const [asked, answered, said] of [[1, 1, 1], [0, 0, 0], [1, 0, -1], [0, 1, -1]]) {
            const m = world(); let give;
            m.answer = (f) => new Promise((resolve) => { give = () => resolve(reply({ 7: shape }, f[0].linkDescriptor.linkId)); });
            m.route = asked; m.map.mpp(path(1, 1)); m.run(50); await settle();
            m.route = answered; give(); await settle(); m.route = 1 - asked;
            const x = m.run(3000).filter((r) => r[0] === 'map shape')[0][1];
            assert.deepStrictEqual([x.route, x.arrivals, x.usable], [said, 1, 3]);
        }
        // A path from before the change asks nothing under the new route.
        {
            const m = world(); m.up('path'); m.route = 1; m.map.mpp(path(1, 1)); m.route = 0; m.run(9000); await settle();
            assert.strictEqual(m.calls.length, 0);
            m.map.mpp(path(1, 1)); m.run(100); await settle();
            assert.strictEqual(m.calls.length, 1);
        }
        // The source gone, or the recording over: a query not sent yet is not
        // sent, a late answer is no record; the path is asked for anew.
        for (const end of [(m) => m.map.lost('path'), (m) => m.map.close()]) {
            const m = world(); m.map.mpp(path(1, 1)); m.run(50); end(m); await settle();
            assert.strictEqual(m.calls.length, 0, 'ended in the same turn');
            const n = world(); let give;
            n.answer = () => new Promise((resolve) => { give = () => resolve(reply({ 7: shape }, 1)); });
            n.map.mpp(path(1, 1)); n.run(50); await settle(); end(n); give(); await settle();
            assert.deepStrictEqual([n.calls.length, n.run(3000).filter((x) => x[0] === 'map shape').length], [1, 0]);
            n.map.mpp(path(1, 1)); n.run(6000); await settle();
            assert.strictEqual(n.calls.length, n.map.closed ? 1 : 2);
        }
        // An answer without a shape, or a slow one: one link still, or the
        // same number, and not again for 30 s.
        for (const [slow, answer, links] of [[0, () => Promise.resolve(reply({}, 1)), 1], [200, () => Promise.resolve(reply({ 7: shape }, 1)), 4]]) {
            const m = world(); let give;
            m.answer = () => new Promise((resolve) => { give = () => resolve(answer()); });
            m.map.mpp(path(1, 6)); m.run(50); await settle(); m.now += slow; give(); await settle();
            m.map.mpp(path(2, 6)); m.run(28000); await settle();
            assert.strictEqual(m.calls.length, 1);
            m.run(3000); await settle();
            assert.deepStrictEqual([m.calls.length, m.calls[1][2].linkFilter.length], [2, links]);
        }
        // No answer, a refusal, an answer of another kind.
        let answer; w.answer = () => new Promise((resolve) => { answer = resolve; });
        w.run(3000); await settle();
        w.map.mpp(path(103, 6)); w.run(20000); await settle();
        assert.strictEqual(w.calls.length, 3, 'one at a time');
        answer({ LinkRequestError: 0, linksAttributes: [{ attributeMap: { 7: [{ value: { intValue: 4 } }] } }] }); await settle();
        assert.deepStrictEqual(w.of(200, 'map shape').map((x) => [x.error, x.values, x.kind, x.points]), [[0, 1, 0, 0]]);
        const bad = [() => Promise.reject(new Error('timeout')), () => Promise.resolve({ LinkRequestError: 'LINK_ID_INVALID', linksAttributes: [] }), () => { throw new Error('gone'); }];
        const errors = [];
        const note = (ms) => w.run(ms).filter((x) => x[0] === 'map shape').forEach((x) => errors.push(x[1].error * 10 + x[1].arrivals));
        for (let i = 0; i < 6; i++) {
            w.answer = bad[i % 3];
            // Asked once the last answer's 30 s are over.
            w.map.mpp(path(200 + i, 2)); note(31000); await settle(); note(100);
        }
        assert.deepStrictEqual(errors, [10000, 21, 10000], 'three failures in a row end it; only an answer counts as an arrival');
        assert.strictEqual(w.calls.length, 3 + 3);
        // Closed: a late answer is dropped, nothing is asked.
        w.map.close(); w.map.mpp(path(300, 2)); w.run(40000); await settle();
        assert.strictEqual(w.calls.length, 6);
        // Nothing of a link's ID, tile or coordinate is in any record.
        const again = world(); again.up('path'); again.up('link'); again.map.mpp(path(654321, 3)); again.map.currentLink({ valid: true, link: link(654321) });
        const text = JSON.stringify(again.run(3000)) + (await settle(), JSON.stringify(again.run(1000)));
        assert.ok(!/654321|54321\d|111320|\b20\.|\b10\.0/.test(text), text);
    }
    // The route as the navigation says it: unknown is not "none".
    {
        const t = Tracker();
        assert.strictEqual(t.route(), -1);
        t.field('guidance', 'guidanceState', 'INACTIVE', 1);
        assert.strictEqual(t.route(), 0);
        t.field('guidance', 'guidanceState', 1, 2);
        assert.strictEqual(t.route(), 3);
        t.field('guidance', 'guidanceState', 'ACTIVE', 3);
        assert.strictEqual(t.route(), 1);
        t.field('guidance', 'guidanceState', 'INACTIVE', 4);
        t.field('carplay', 'projectedGuidanceActive', true, 5);
        assert.strictEqual(t.route(), 2);
    }
    // Through Geometry: LaneInformation rides on RoadModel's connection, and
    // its failure is not RoadModel's.
    {
        let now = 0;
        const watches = [], subs = [];
        const g = new Geometry({ now: () => now, subs, speed: () => 13.9, route: () => 0, watch: (name, inst, fields, reset, periodic, up) => {
            const w = { name, fields, reset, up, stopped: false };
            watches.push(w); subs.push({ iface: name, failed: [], error: null, got: {} });
            return () => { w.stopped = true; };
        } });
        const by = (s) => watches.filter((w) => w.name.endsWith(s))[0];
        assert.strictEqual(watches.filter((w) => w.name.endsWith('DAADataServer')).length, 1);
        assert.deepStrictEqual(Object.keys(by('DAADataServer').fields), ['RoadModel', 'LaneInformation']);
        subs.filter((s) => s.iface.endsWith('DAADataServer'))[0].failed.push('LaneInformation');
        let blamed = 0; g.probe.subscribeFailed = () => { blamed++; };
        g._failures();
        assert.strictEqual(blamed, 0);
        by('DAADataServer').up(); by('CurrentLinkInfo').up(); by('.Lanes').up();
        by('Positioning').fields.currentLocation({ status: 2 });
        by('CurrentLinkInfo').fields.currentLinkInfo({ valid: true, functionalRoadClass: 1, adasStreetType: 18 });
        by('.CCP').fields.rampFlag({ isRamp: false });
        const rows = [];
        for (let n = 0; n < 200; n++) { now += 50; const r = g.geo(); if (r) rows.push(r); }
        const d = rows.map(read).filter((x) => x.values.source === 11);
        assert.deepStrictEqual(d.filter((x) => x.name === 'current link').map((x) => [x.values.streetType, x.values.match, x.values.route])[0], [18, 2, 0]);
        assert.strictEqual(d.filter((x) => x.name === 'lane types')[0].values.offer, 12, 'offered, its subscription failed');
        assert.strictEqual(d.filter((x) => x.name === 'place on the map')[0].values.ramp, 0);
        for (let i = 0; i < M.RATE + 1; i++) by('.Lanes').fields.LanesDetection({});
        assert.strictEqual(by('.Lanes').stopped, true);
        const sum = geoSummary(rows);
        assert.strictEqual(sum.malformed, 0);
        assert.deepStrictEqual([sum.mapRoad[0].without, sum.mapRoad[0].routed, sum.mapRoad[0].last.without.slice(0, 3)], [1, 0, [1, 1, 18]]);
        assert.deepStrictEqual([sum.mapRoad[0].filled, sum.mapRoad[6].filled.without], [{ without: 1, routed: 0, unknown: 0 }, 1]);
        // A shape found under a route is none found without one.
        const pt = geoSummary(['9,11,8,11,1,1,0,1,1390,3,120,0,0,-1,2,0,0,-1,0,0,0,200,0,0']);
        assert.deepStrictEqual([pt.malformed, pt.mapRoad[8].filled.without, pt.mapRoad[8].last.without[5]], [0, 1, 2]);
        const s = geoSummary(['9,11,2,11,1,1,1,1,1390,0,20,1,1,1,9,3,3,200,900,1571,1', '9,11,2,11,1,0,0,1,1390,1000,350,1,0,0,-1,0,0,0,0,0,1', '9,11,1,11,1,2,0,1,1390,0,0,-1,0,-1,0']).mapRoad;
        assert.deepStrictEqual([s[2].filled, s[2].without, s[2].routed, s[1].filled.without, s[1].without], [{ without: 0, routed: 1, unknown: 0 }, 0, 1, 0, 2]);
        g.close();
        assert.ok(watches.every((w) => w.stopped) && g.record.map.closed);
    }
    // The getter's fate is the present provider's (kit/signals.js).
    {
        const Module = require('module'), load = Module._load;
        const px = { asks: [], init: () => Promise.resolve(), subscribe: () => {}, isAvailable: () => false, shutdown() {},
            subscribeToAvailability(f) { px.tell = f; }, getValue: () => new Promise((ok, no) => px.asks.push({ ok, no })) };
        Module._load = function (name) { return name === 'someip' ? { buildProxy: () => Promise.resolve(px) } : load.apply(this, arguments); };
        const file = require.resolve('../package/javascript/kit/signals'), fs = require('fs'), whole = fs.readFileSync;
        delete require.cache[file];
        let signals;
        try { signals = require(file); } finally { Module._load = load; }
        fs.readFileSync = function (f) { return /someipInterfaces|someipdefs/.test(String(f)) ? '{"fields":{"mpp":{"getter":{"id":1}}}}' : whole.apply(this, arguments); };
        let sub;
        try { sub = await signals.watch('x', '1', { mpp() {} }, null); } finally { fs.readFileSync = whole; delete require.cache[file]; }
        const turn = async () => { for (let i = 0; i < 4; i++) await settle(); };
        px.tell(true); await turn();
        px.asks[0].no(new Error('refused')); await turn();
        assert.deepStrictEqual(sub.got, { mpp: 2 });
        px.tell(false);
        assert.deepStrictEqual(sub.got, {}, 'gone with its provider');
        px.tell(true); await turn(); px.tell(false); px.tell(true); await turn();
        px.asks[1].no(new Error('late')); await turn();
        assert.deepStrictEqual(sub.got, {}, 'a late one is not the new provider\'s');
        px.asks[2].ok({}); await turn();
        assert.deepStrictEqual(sub.got, { mpp: 1 });
    }
    // The whole way from the binding: the query goes over the connection the
    // recorder has, and only while recording.
    {
        let now = 5000;
        const names = [], calls = [], handlers = {};
        const ctx = { log: { info() {}, warn() {} }, signals: {
            watch: (name, inst, hooks) => { names.push(name); handlers[name] = hooks; return Promise.resolve({ iface: name, failed: [], got: {}, error: null, proxy: { name }, shutdown() {} }); },
            call: (p, method) => { calls.push([p.name, method]); return Promise.resolve(reply({ 7: shape }, 5)); } } };
        const s = new Sources030(ctx, () => {}, () => now);
        s.route = () => 0;
        s.start();
        await settle();
        assert.ok(!names.includes(M.IFACE.path), 'nothing of it without the recording');
        s.recordGeometry(true);
        await settle();
        handlers[M.IFACE.path].mpp(path(5, 2));
        const rows = [];
        const go = (n) => { for (; n > 0; n--) { now += 50; const r = s.geometry.geo(); if (r) rows.push(read(r)); } };
        go(20); await settle(); go(60);
        assert.deepStrictEqual(calls, [[M.IFACE.path, 'getDataAttributesForLinks']]);
        assert.deepStrictEqual(rows.filter((x) => x.name === 'map shape').map((x) => [x.values.route, x.values.metres, x.values.turn]), [[0, 200, 900]]);
        s.recordGeometry(false);
        s.stop();
    }
    console.log('PASS road recording source 11: current road, path and shape, lanes, route and place, no IDs, bounded queries');
})().catch((e) => { console.error(e); process.exit(1); });
