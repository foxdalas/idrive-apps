// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road recording's geo16 records (roadrecord030.js): each type from
// synthetic 030 values, its form as the renderer checks it, its rate,
// and the subscriptions it rides on. Nothing here was seen on a car.
const assert = require('assert');
const R = require('../package/javascript/roadrecord030');
const { Geometry } = require('../package/javascript/geometry030');
const { Sources030 } = require('../package/javascript/sources030');
const { replay } = require('../tools/replay-road');

// The renderer's own check (server.cpp geo_record), restated.
const FORM = /^[1-9](,(0|-?[1-9]\d{0,5})){1,23}$/;
const formed = (s) => { assert.ok(FORM.test(s) && s.length <= R.GEO_BYTES && s.split(',').length <= R.GEO_FIELDS, s); return s; };
const left = (o) => Object.assign({ cRCLaneMarkingEGOLeftHandGeometry: 200, aliveLaneMarkingEGOLeftHandGeometry: 7,
    cHLLaneMarkingEGOLeftHandGeometry: 3, positionYLaneMarkingEGOLeftHand: 540, lengthLaneMarkingEGOLeftHand: 40,
    angleLaneMarkingEGOLeftHand: 511, curvatureLaneMarkingEGOLeftHand: 480, curvaturechangeLaneMarkingEGOLeftHand: 2047 }, o);
const right = (o) => Object.assign({ cRCLaneMarkingEGORightHandGeometry: 17, aliveLaneMarkingEGORightHandGeometry: 7,
    cHLLaneMarkingEGORightHandGeometry: 3, positionYLaneMarkingEGORightHand: 470, lengthLaneMarkingEGORightHand: 38,
    angleLaneMarkingEGORightHand: 512, curvatureLaneMarkingEGORightHand: 478, curvaturechangeLaneMarkingEGORightHand: 2050 }, o);

// 1. Legacy pairs: one cycle's left and right, raw, with the turning. ----
{
    let now = 1000, speed = 27.8;
    const t = new R.Turning(() => now, () => speed);
    const p = new R.LegacyPairs(() => now, () => t.fields());
    assert.strictEqual(p.next(now), null);
    p.take(0, left());
    assert.strictEqual(p.next(now), null, 'a side alone is no pair yet');
    now += 4;
    p.take(1, right());
    const row = formed(p.next(now));
    assert.strictEqual(row, '1,1,7,3,540,40,511,480,2047,4,7,3,470,38,512,478,2050,0,99999,0,2780');
    const d = R.decodeGeo(row);
    assert.deepStrictEqual([d.type, d.name, d.values.seq, d.values['left.curvature'], d.values['right.curvature'], d.values['left.age'],
        d.values['right.positionY'], d.values.yaw, d.values.speed], [1, 'LaneBoundariesLegacy ego pair', 1, 480, 478, 4, 470, 99999, 2780]);
    assert.strictEqual(p.next(now), null, 'once');
    // The source's 17 Hz gives a recorded pair every third cycle.
    let rows = 0;
    for (let n = 0; n < 170; n++) {
        now += 59;
        p.take(0, left({ aliveLaneMarkingEGOLeftHandGeometry: n % 15 }));
        now += 1;
        p.take(1, right({ aliveLaneMarkingEGORightHandGeometry: n % 15 }));
        const r = p.next(now);
        if (!r) continue;
        rows++;
        const v = R.decodeGeo(formed(r)).values;
        assert.deepStrictEqual([v['left.alive'], v['left.age'], v['right.age']], [v['right.alive'], 1, 0], 'the two of one cycle');
    }
    assert.ok(rows >= 50 && rows <= 60, 'every third cycle, 5 to 6 a second: ' + rows);
    // A right sample too late for the left one is no pair; alone it is
    // recorded after a second, the missing side as -1.
    now += 5000;
    p.take(0, left());
    now += 45;
    p.take(1, right());
    assert.strictEqual(p.pending, null, '45 ms apart');
    let lone = R.decodeGeo(formed(p.next(now))).values;
    assert.deepStrictEqual([lone['left.age'], lone['right.age'], lone['left.curvature']], [45, 0, 480]);
    assert.strictEqual(p.next(now), null);
    now += 1200;
    p.take(1, right());
    assert.strictEqual(p.next(now), null, 'its partner may still come');
    now += 40;
    lone = R.decodeGeo(formed(p.next(now))).values;
    assert.deepStrictEqual([lone['left.alive'], lone['left.curvature'], lone['left.age'], lone['right.curvature'], lone['right.age']], [-1, -1, -1, 478, 40]);
    // Schema defaults and anything out of the field's bits: as sent, or -1.
    now += 1200;
    p.take(0, left({ positionYLaneMarkingEGOLeftHand: 1023, curvatureLaneMarkingEGOLeftHand: 1024, lengthLaneMarkingEGOLeftHand: 'x',
        curvaturechangeLaneMarkingEGOLeftHand: 4095, cHLLaneMarkingEGOLeftHandGeometry: 15, angleLaneMarkingEGOLeftHand: 1.5 }));
    p.take(1, right());
    const odd = R.decodeGeo(formed(p.next(now))).values;
    assert.deepStrictEqual([odd['left.positionY'], odd['left.curvature'], odd['left.length'], odd['left.curvaturechange'], odd['left.cHL'],
        odd['left.angle']], [1023, -1, -1, 4095, 15, -1]);
    p.take(0, null);
    p.take(1, 'x');
    // The turning: the heading's change per second times 1000, never the heading.
    t.heading(90);
    assert.deepStrictEqual(t.fields(), [99999, 1, 2780]);
    now += 100; t.heading(91);
    assert.strictEqual(t.fields()[0], 99999, 'too short a base');
    now += 900; t.heading(87);
    assert.deepStrictEqual(t.fields(), [-3000, 1, 2780], '3 degrees in a second, to the smaller heading');
    now += 1000; t.heading(359.5); now += 1000; t.heading(1.5);
    assert.strictEqual(t.fields()[0], 2000, 'through north the short way');
    now += 3000;
    assert.strictEqual(t.fields()[0], 99999, 'stale');
    t.heading(NaN); t.heading('1');
    t.heading(10); now += 500; t.heading(700);
    assert.strictEqual(t.fields()[0], -60000, 'wrapped, and within the field');
    t.lost();
    assert.strictEqual(t.fields()[0], 99999);
    speed = null;
    assert.strictEqual(t.fields()[2], -1);
    // Radians (never above 2 pi): the plain difference, unit 0.
    const rad = new R.Turning(() => now, null);
    rad.heading(1); now += 1000; rad.heading(1.05);
    assert.deepStrictEqual(rad.fields(), [50, 0, -1]);
}

// 2 to 4. Exact zero counts per sample. --------------------------------
{
    let now = 0;
    const m = new R.MaskCounts(() => now), out = [];
    const model = (flags, n, seg) => ({ egoLane: { invalidFlags: flags, centerLine: { numSegments: n,
        segments: seg === undefined ? [] : [{ invalid_flags: seg }] } } });
    // The drive's picture: AND 252, OR 255, and never a 0.
    for (let i = 0; i < 100; i++) m.roadModel(model(i % 2 ? 252 : 255, 1, 255));
    // And what an AND of 0 could not tell apart: 3 samples of exactly 0.
    m.roadModel(model(0, 2, 0)); m.roadModel(model(0, 5, 4)); m.roadModel(model(0, 9)); m.roadModel(model(1, undefined, 0));
    m.roadModel(null);
    const edge = (flags, q, base, params) => ({ laneBoundaryInvalidFlags: flags, modelQualifier: q,
        baseSegment1: { commonClothoidBaseInvalidFlags: base === undefined ? 0 : base },
        parametersSegment1: { commonClothoidParametersInvalidFlags: params === undefined ? 0 : params } });
    for (let i = 0; i < 50; i++) m.laneBoundaries({ laneBoundaryFront: [edge(254, 0), edge(254, 1), edge(254, 'SIGNAL_UNFILLED'), edge(255, 7)] });
    m.laneBoundaries({ laneBoundaryFront: [edge(0, 0), edge(0, 'LANE_BOUNDARY_MODEL_AVAILABLE')] });
    m.laneBoundaries({ laneBoundaryFront: [edge(0, 0, 1), edge(0, 2), null] });
    m.laneBoundaries({ laneBoundaryFront: [edge(0, 0), edge(0, 0, 0, 8), edge(1, 0), edge(0, 1), edge(0, 0)] });
    m.laneBoundaries({});
    m.due(now + R.MASK_MS - 1, out);
    assert.deepStrictEqual(out, [], 'not before the interval');
    now += R.MASK_MS;
    m.due(now, out);
    out.forEach(formed);
    assert.deepStrictEqual(out, [
        '2,10,104,3,2,1,0,100,1,0,0,1,2',
        '3,0,10,54,53,3,53,0,0,0,0,2',
        '3,1,10,54,53,3,2,50,1,0,0,1',
        '3,2,10,54,51,0,1,0,0,50,0,0',
        '3,3,10,54,51,1,0,1,0,0,50,0',
        '4,10,54,0,5,2,1']);
    assert.deepStrictEqual(R.decodeGeo(out[0]).values, { seconds: 10, seen: 104, egoZero: 3, segmentZero: 2, bothZero: 1, numSegments0: 0,
        numSegments1: 100, numSegments2: 1, numSegments3: 0, numSegments4: 0, numSegments5: 1, numSegmentsOther: 2 });
    assert.deepStrictEqual(R.decodeGeo(out[2]).values, { entry: 1, seconds: 10, seen: 54, present: 53, zero: 3, model0: 2, model1: 50,
        model2: 1, model255: 0, modelOther: 0, clean: 1 });
    assert.deepStrictEqual(R.decodeGeo(out[5]).values, { seconds: 10, seen: 54, entriesMin: 0, entriesMax: 5, anyClean: 2, twoClean: 1 });
    // The next interval starts from nothing; one without a sample is no record.
    out.length = 0;
    now += R.MASK_MS;
    m.due(now, out);
    assert.deepStrictEqual(out, []);
}

// 5. RoadOutputAssistedDrivingView: offered, subscribed, arrivals. ------
{
    let now = 0, subs = [];
    const r = new R.RoadOutput(() => now, () => subs), out = [];
    const due = () => { out.length = 0; r.due(now, out); return out.map(formed); };
    assert.deepStrictEqual(due(), ['5,0,0,0,0,0,0,0'], 'nothing heard, no subscription yet');
    assert.deepStrictEqual(due(), [], 'unchanged: once an interval');
    subs = [{ iface: R.IFACE.road, failed: [], error: null }];
    r.offer.down();
    now += 500;
    assert.deepStrictEqual(due(), ['5,1,2,0,1,1,0,0'], 'not offered, the subscribe calls went through: at once');
    now += R.OFFER_MS;
    assert.deepStrictEqual(due(), ['5,30,2,0,0,1,0,0']);
    r.offer.up(); r.offer.down(); r.offer.up(); r.offer.up();
    for (let i = 0; i < 7; i++) r.arrive(0);
    r.arrive(1);
    now += 2000;
    const rec = due();
    assert.deepStrictEqual(rec, ['5,2,1,2,1,1,7,1']);
    assert.deepStrictEqual(R.decodeGeo(rec[0]).values, { seconds: 2, available: 1, ups: 2, downs: 1, subscription: 1,
        roadSegmentUpdate: 7, egoVehiclePositionUpdate: 1 });
    // What the binding can say of a subscription.
    const sub = (s) => R.subscription(s === undefined ? [] : [{ iface: R.IFACE.road, failed: s.failed || [], error: s.error }], R.IFACE.road, R.EVENT.road);
    assert.deepStrictEqual([sub(), sub({}), sub({ failed: ['roadSegmentUpdate'] }), sub({ failed: ['egoVehiclePositionUpdate'] }),
        sub({ failed: R.EVENT.road }), sub({ error: 'no SOME/IP config' })], [0, 1, 2, 3, 4, 5]);
    assert.strictEqual(R.subscription([{ iface: 'other', failed: [] }], R.IFACE.road, R.EVENT.road), 0);
    assert.strictEqual(R.subscription(null, R.IFACE.road, R.EVENT.road), 0);
}

// 6. Map curvature: counts by size and sign, nothing of where. -----------
{
    let now = 0, subs = [], dropped = 0;
    const m = new R.MapCurvature(() => now, () => subs, 1), out = [];
    m.drop = () => { dropped++; };
    now += R.MAP_MS;
    m.due(now, out);
    assert.deepStrictEqual(out, [], 'never heard of: no record');
    subs = [{ iface: R.IFACE.maps[1], failed: [] }];
    m.offer.up();
    const pool = [0, 0.00005, -0.00005, 0.0002, -0.0009, 0.002, -0.004, 0.02, -0.5, NaN, 'x', null].map((k, i) => (k === null ? null :
        { curvaturePerMeter: k, offset: 1000 + i }));
    m.frame({ eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION', projectionId: 77,
        links: [{ id: 123456789 }], linkAttributes: { curvatureOnLinkPool: pool, curvatureOnLinkRefs: [{ first: 0, last: 3 }, { first: 4, last: 8 }] },
        projection_origin: { latitude: 48.1, longitude: 11.5 } });
    m.frame({ eventDataQualifier: 2, extendedQualifier: 101 });
    m.frame(null);
    now += R.MAP_MS;
    m.due(now, out);
    assert.deepStrictEqual(out.map(formed), ['6,1,60,1,1,3,2,101,12,2,9,4,1,4,2,1,1,1,1,2,3,-99999,20000']);
    assert.deepStrictEqual(R.decodeGeo(out[0]).values, { source: 1, seconds: 60, available: 1, subscription: 1, frames: 3,
        eventDataQualifier: 2, extendedQualifier: 101, poolMax: 12, refsMax: 2, values: 9, negative: 4, zero: 1, positive: 4,
        'below1e-4': 2, 'below3e-4': 1, 'below1e-3': 1, 'below3e-3': 1, 'below1e-2': 1, 'from1e-2': 2, bad: 3, min: -99999, max: 20000 });
    // Nothing that could say where: no ID, offset or coordinate reaches a record.
    assert.ok(!/123456789|77|1000|481|115/.test(out[0].replace(/^6,1,60,/, '')), out[0]);
    // A frame of 10000 values: only the first 2000 are looked at.
    out.length = 0;
    m.frame({ linkAttributes: { curvatureOnLinkPool: Array.from({ length: 10000 }, () => ({ curvaturePerMeter: 0.001 })) } });
    now += R.MAP_MS;
    m.due(now, out);
    const big = R.decodeGeo(formed(out[0])).values;
    assert.deepStrictEqual([big.poolMax, big.values, big['below3e-3'], big.min, big.max, big.eventDataQualifier], [10000, R.MAP_VALUES, R.MAP_VALUES, 1000, 1000, -1]);
    // A feed faster than 40 frames a minute is dropped for good.
    out.length = 0;
    for (let i = 0; i < R.MAP_RATE + 5; i++) m.frame({ linkAttributes: { curvatureOnLinkPool: [] } });
    assert.strictEqual(dropped, 1);
    now += R.MAP_MS;
    m.due(now, out);
    assert.strictEqual(R.decodeGeo(formed(out[0])).values.subscription, 6);
    m.frame({ linkAttributes: { curvatureOnLinkPool: [{ curvaturePerMeter: 1 }] } });
    assert.strictEqual(m.frames, 0, 'nothing more is read');
}

// 7. The displayed speed limit: recorded, modelled, drawn nowhere. -------
{
    let now = 0, subs = [];
    const s = new R.SpeedLimit030(() => now, () => subs), out = [];
    const due = () => { out.length = 0; s.due(now, out); return out.map(formed); };
    assert.deepStrictEqual(due(), [], 'nothing heard');
    assert.strictEqual(s.current(), null);
    subs = [{ iface: R.IFACE.sign, failed: [] }];
    s.offer.up();
    assert.deepStrictEqual(due(), ['7,0,1,1,0,0,-1,-1,-1']);
    s.feed({ invalidFlag: 0, displaySpeedLimit: 50, displaySpeedLimitUnit: 'KM_H', displaySymbolStyle: 'ECE' });
    assert.deepStrictEqual(s.current(), { value: 50, unit: 'km/h' });
    now += 500;
    assert.deepStrictEqual(due(), [], 'a change waits 2 s after the last record');
    now += R.SIGN_CHANGE_MS;
    const rec = due();
    assert.deepStrictEqual(rec, ['7,3,1,1,1,1,50,0,0']);
    assert.deepStrictEqual(R.decodeGeo(rec[0]).values, { seconds: 3, available: 1, subscription: 1, arrivals: 1, changes: 1,
        displaySpeedLimit: 50, unit: 0, invalidFlag: 0 });
    for (let i = 0; i < 9; i++) s.feed({ invalidFlag: 0, displaySpeedLimit: 50, displaySpeedLimitUnit: 0 });
    now += R.SIGN_MS - 1;
    assert.deepStrictEqual(due(), [], 'unchanged: once a minute');
    now += 1;
    assert.deepStrictEqual(due(), ['7,60,1,1,9,0,50,0,0']);
    s.feed({ invalidFlag: 0, displaySpeedLimit: 30, displaySpeedLimitUnit: 1 });
    assert.deepStrictEqual(s.current(), { value: 30, unit: 'mph' });
    // What is no limit: flagged invalid, no unit, 0, 255, malformed, the provider gone.
    for (const v of [{ invalidFlag: 1, displaySpeedLimit: 50, displaySpeedLimitUnit: 0 }, { invalidFlag: 0, displaySpeedLimit: 50, displaySpeedLimitUnit: 2 },
        { invalidFlag: 0, displaySpeedLimit: 0, displaySpeedLimitUnit: 0 }, { invalidFlag: 0, displaySpeedLimit: 255, displaySpeedLimitUnit: 0 },
        { displaySpeedLimit: 50, displaySpeedLimitUnit: 0 }, { invalidFlag: 0, displaySpeedLimit: '50', displaySpeedLimitUnit: 0 }, null]) {
        s.feed(v);
        assert.strictEqual(s.current(), null, JSON.stringify(v));
    }
    s.feed({ invalidFlag: 0, displaySpeedLimit: 120, displaySpeedLimitUnit: 0 });
    s.offer.down();
    assert.strictEqual(s.current(), null);
    s.offer.up(); s.lost();
    assert.strictEqual(s.current(), null);
    now += R.SIGN_CHANGE_MS;
    assert.deepStrictEqual(due(), ['7,2,1,1,9,9,-1,-1,-1']);
}

// The app's log file in trouble: said once a minute, nothing while it is well.
{
    let now = 0, log = null;
    const rec = new R.RoadRecord({ now: () => now, speed: () => 20, subs: () => [], log: () => log }), said = [];
    const run = (ms) => { for (const end = now + ms; now < end;) { now += R.GEO_MS; const r = rec.next(); if (r && /^9,12,/.test(r)) said.push([now, formed(r)]); } };
    run(5000);
    assert.strictEqual(said.length, 0);
    log = [31, 1, 7];
    run(130000);
    assert.strictEqual(said.length, 3);
    assert(said[1][0] - said[0][0] >= 59000);
    assert.deepStrictEqual(R.decodeGeo(said[0][1]), { type: 9, name: 'log file', values: { source: 12, writing: 31, given: 1, lost: 7 } });
}

// The recorder as a whole: one record per 150 ms, counts and pairs in turn.
{
    let now = 0;
    const rec = new R.RoadRecord({ now: () => now, speed: () => 20, subs: () => [] });
    assert.strictEqual(rec.next(), '8,' + R.VERSION);
    assert.strictEqual(R.VERSION, 16);
    assert.strictEqual(rec.next(), null, 'not twice within 150 ms');
    now += R.GEO_MS;
    assert.strictEqual(rec.next(), '5,0,0,0,0,0,0,0');
    const sent = [];
    for (let step = 0; step < 6000; step++) {
        now += 10;
        if (step % 6 === 0) { rec.pairs.take(0, left()); rec.pairs.take(1, right()); rec.masks.roadModel({ egoLane: { invalidFlags: 252 } }); }
        if (step % 10 === 0) { const r = rec.next(); if (r) sent.push([now, formed(r)]); }
    }
    for (let i = 1; i < sent.length; i++) assert.ok(sent[i][0] - sent[i - 1][0] >= R.GEO_MS, 'spacing');
    const types = sent.map(([, r]) => +r[0]);
    const pairs = types.filter((t) => t === 1).length;
    assert.ok(pairs >= 280 && pairs <= 300, 'about 5 pairs a second for a minute: ' + pairs);
    assert.ok(types.filter((t) => t === 2).length >= 5 && types.includes(5), 'the counts get through beside them');
    assert.ok(sent.every(([, r]) => R.decodeGeo(r)), 'every record decodes');
    // The volume: a minute of it as log lines ("YYYY-MM-DD HH:MM:SS.mmm I G65 geo16 ...").
    const bytes = sent.reduce((n, [, r]) => n + 26 + 'G65 geo16 '.length + r.length + 1, 0);
    assert.ok(bytes < 40000, 'under 40 KB a minute: ' + bytes);
    console.log('geo16 volume in this run: ' + sent.length + ' lines, ' + bytes + ' bytes a minute');
    // Nothing decodes that the renderer would not take, and the other way round.
    for (const bad of ['', '1', '0,1', '8,2,3', '9,1', '1,2', '8,02', '8,-0', '8,2.0', '8, 2', '8,1234567', 'G65 geo16 8,2', null, 7])
        assert.strictEqual(R.decodeGeo(bad), null, String(bad));
    assert.deepStrictEqual(R.decodeGeo('8,2'), { type: 8, name: 'recorder version', values: { version: 2 } });
    for (const t of Object.keys(R.TYPES)) assert.ok(R.TYPES[t].fields.length + 1 <= R.GEO_FIELDS, 'type ' + t);
}

// 9. The clothoids: raw masks and scaled numbers, whatever the masks say,
// but nothing while they are all ones. Then the whole recorder on a clock
// with fractions, as the car's is (Nav.mono): every record in form, pairs,
// clothoids and counts all through, and no gap in the pair numbers.
{
    let now = 1000.4567;
    const c = new R.Clothoids(() => now, () => [-3000, 1, 1390]);
    const model = (lane, seg, o) => ({ egoLane: { invalidFlags: lane, centerLine: { numSegments: 1, startPoint: { commonPoint2DInvalidFlags: 252, x: 1.25, y: -0.31 },
        segments: [Object.assign({ invalid_flags: seg, curvature: -0.0041239, curvature_change: 0.0000123, angle: 0.0123, valid_length: 80.24 }, o)] } } });
    c.roadModel(model(252, 240));
    const row = formed(c.next(now));
    assert.strictEqual(row, '9,1,0,1,252,240,-1,252,-4124,1230,123,802,125,-31,-3000,1,1390,-1,-1,-1,-1,-1,-1,-1');
    assert.strictEqual(R.decodeGeo(row).values.curvature, -4124);
    // A record of version 3 ended at the speed: read as before.
    assert.deepStrictEqual(R.decodeGeo('9,1,0,1,252,240,-1,252,-4124,1230,123,802,125,-31,-3000,1,1390'), R.decodeGeo(row));
    assert.strictEqual(c.next(now), null, 'each message once');
    c.roadModel(model(252, 240, { curvature: NaN, curvature_change: 5, angle: 'x', valid_length: undefined }));
    assert.deepStrictEqual(formed(c.next(now)).split(',').slice(8, 12), ['999999', '999998', '999999', '999999'], 'no number, and clamped');
    c.roadModel(model(255, 255));
    assert.strictEqual(c.next(now), null, 'no model');
    c.roadModel(model(252, 240)); c.roadModel(model(255, 255));
    assert.strictEqual(c.next(now), null, 'the model went before its turn');
    c.roadModel(model(252, 240)); now += R.CLOTHOID_FRESH_MS + 1;
    assert.strictEqual(c.next(now), null, 'too old');
    for (const v of [null, {}, { egoLane: {} }, { egoLane: { centerLine: { segments: [] } } }, 'x']) { c.roadModel(v); c.laneBoundaries(v); assert.strictEqual(c.next(now), null); }
    const edge = (flags, y, more) => ({ laneBoundaryInvalidFlags: flags, modelQualifier: 0, pointSegment1: { commonPoint2DInvalidFlags: 252, x: 0, y },
        baseSegment1: { commonClothoidBaseInvalidFlags: 252, angle: 0, curvature: 0.001 },
        parametersSegment1: { commonClothoidParametersInvalidFlags: 252, curvatureChange: 0, validLength: 60 }, ...more });
    const seen = [];
    for (let n = 0; n < 6; n++) {
        c.laneBoundaries({ laneBoundaryFront: [edge(255, 5), edge(254, 1.8), null, edge(254, -1.7)] });
        const v = R.decodeGeo(formed(c.next(now))).values;
        seen.push(v.entry + ':' + v.y);
    }
    assert.deepStrictEqual(seen, ['1:180', '3:-170', '1:180', '3:-170', '1:180', '3:-170'], 'the filled entries in turn');
    // The line's type (by number or name), Legacy's own of the ego's two
    // lines, the dashes' length and SichtAbsicht's lanes, each while fresh.
    const info = (type, o) => ({ typeInfo: Object.assign({ type, markingPattern: { markingPatternInvalidFlags: 252, lengthMarking: 3.04 } }, o) });
    const beside = (v) => { c.laneBoundaries(v); const d = R.decodeGeo(formed(c.next(now))).values; return [d.entry, d.lineType, d.legacyType, d.dash, d.lanes, d.available]; };
    c.property(1, { typeLaneMarkingEGORightHand: 2 });
    c.lanes({ scene: { lanes: [{ available: true }, { available: false }, null] } });
    const both = { laneBoundaryFront: [null, edge(254, -1.7), edge(254, 5)], laneBoundaryPropertiesFront: [null, info('DASHED'),
        info(255, { markingPattern: { markingPatternInvalidFlags: 255, lengthMarking: 9 } })] };
    // Whichever entry's turn it is first.
    assert.deepStrictEqual([beside(both), beside(both)].sort((a, b) => a[0] - b[0]), [[1, 1, 2, 30, 3, 1], [2, 255, -1, -1, 3, 1]]);
    // The measurement's status and the two probabilities, on either scale.
    const judged = (o, t, m) => { c.laneBoundaries({ laneBoundaryFront: [edge(m || 254, 1.7, o)], laneBoundaryPropertiesFront: [
        { typeInfo: Object.assign({ laneBoundaryTypeInfoInvalidFlags: 252, type: 2 }, t) }] }); const d = R.decodeGeo(formed(c.next(now))).values; return [d.status, d.odds]; };
    assert.deepStrictEqual(judged({ statusMeasurement: 4, existenceProbability: 0.87 }, { existenceProbability: 0 }), [4, 87000]);
    assert.deepStrictEqual(judged({ statusMeasurement: 'SIGNAL_UNFILLED', existenceProbability: 63 }, { existenceProbability: 1 }), [255, 163100]);
    assert.deepStrictEqual(judged({ statusMeasurement: 'ELEMENT_MEASURED' }, { laneBoundaryTypeInfoInvalidFlags: 255, existenceProbability: 1 }), [2, 999999]);
    now += 1001;
    assert.deepStrictEqual([beside(both), beside(both)].sort((a, b) => a[0] - b[0]), [[1, 1, -1, 30, -1, -1], [2, 255, -1, -1, -1, -1]]);

    const rec = new R.RoadRecord({ now: () => now, speed: () => 20.123, subs: () => [] });
    const sent = [];
    for (let step = 0; step < 6000; step++) {
        now += 10.0371;
        if (step % 6 === 0) { rec.pairs.take(0, left()); now += 0.613; rec.pairs.take(1, right()); }
        if (step % 8 === 0) rec.roadModel(model(252, 240));
        if (step % 6 === 3) rec.laneBoundaries({ laneBoundaryFront: [edge(254, 1.8), edge(254, -1.7)] });
        if (step % 100 === 0) rec.turning.heading(step / 100);
        if (step % 21 === 0) { const r = rec.next(); if (r) sent.push(R.decodeGeo(formed(r))); }
    }
    assert.ok(sent.every(Boolean), 'every record decodes');
    const n = (t, s) => sent.filter((d) => d.type === t && (!s || d.values.source === s)).length;
    assert.ok(n(1) > 110 && n(9, 1) > 50 && n(9, 2) > 50 && n(2) >= 5 && n(3) >= 20, JSON.stringify([n(1), n(9, 1), n(9, 2), n(2), n(3)]));
    const seqs = sent.filter((d) => d.type === 1).map((d) => d.values.seq);
    assert.ok(seqs.every((s, i) => !i || s === seqs[i - 1] + 1), 'no gap in the pair numbers');
}

// Geometry (the recorder): what it subscribes, and that each feed reaches
// its record. Then Sources030: the heading only while recording.
{
    let now = 0;
    const watches = [], subs = [];
    const g = new Geometry({ now: () => now, subs, speed: () => 13.9, watch: (name, inst, fields, reset, periodic, up) => {
        const w = { name, inst, fields, reset, up, periodic, stopped: false };
        watches.push(w);
        subs.push({ iface: name, failed: [], error: null });
        return () => { w.stopped = true; };
    } });
    const by = (suffix) => watches.filter((w) => w.name.endsWith(suffix))[0];
    assert.deepStrictEqual(watches.map((w) => w.name.split('.').pop()), ['RoadOutputAssistedDrivingView', 'DAADataServer', 'LaneBoundaries',
        'LaneBoundariesLegacy', 'LaneBoundariesLegacy2', 'MapApiLinksSD', 'MapApiLinksSDLow', 'TrafficSignDisplayControl', 'GapVehicleAhead', 'ObjectListSuAAR',
        'TrafficLightRecognitionFrontCameraLegacy', 'CurrentLinkInfo', 'MapData', 'LanePosition', 'CCP', 'Lanes', 'Positioning']);
    assert.deepStrictEqual([Object.keys(by('ObjectListSuAAR').fields), Object.keys(by('FrontCameraLegacy').fields)], [['suAARObjectList'], ['RecognitionTrafficLightCamera']]);
    assert.deepStrictEqual(Object.keys(by('GapVehicleAhead').fields), R.EVENT.front);
    assert.ok(watches.every((w) => w.inst === (/CurrentLinkInfo|MapData|Positioning$/.test(w.name) ? 'Main_Instance' : '1') && w.periodic === true &&
        typeof w.up === 'function'), 'cyclic: none of them ticks the HUD');
    assert.deepStrictEqual(Object.keys(by('LaneBoundariesLegacy').fields), R.EVENT.legacy.concat(R.EVENT.property));
    assert.deepStrictEqual(Object.keys(by('LaneBoundariesLegacy2').fields), ['laneMarkingEgoLeftHandGeometry'], 'Legacy2 as before: 0x8002 is its left geometry');
    assert.deepStrictEqual(Object.keys(by('MapApiLinksSD').fields), ['linksFrame']);
    assert.deepStrictEqual(Object.keys(by('TrafficSignDisplayControl').fields), ['displaySpeedLimitAndNoPassingRestriction']);
    const all = () => { const out = []; for (let n = 0; n < 4000; n++) { now += 50; const r = g.geo(); if (r) out.push(formed(r)); } return out; };
    by('RoadOutputAssistedDrivingView').reset('down');
    by('DAADataServer').up();
    by('MapApiLinksSDLow').up();
    by('MapApiLinksSD').reset('down');
    by('TrafficSignDisplayControl').up();
    by('DAADataServer').fields.RoadModel({ eventDataQualifier: 0, extendedQualifier: 0, egoLane: { invalidFlags: 0, centerLine: { numSegments: 1, segments: [{ invalid_flags: 0 }] } } });
    by('LaneBoundaries').fields.LaneBoundaries({ eventDataQualifier: 0, extendedQualifier: 0, laneBoundaryFront: [{ laneBoundaryInvalidFlags: 254, modelQualifier: 0 }] });
    g.heading(10); now += 1000; g.heading(12);
    by('LaneBoundariesLegacy').fields.LaneMarkingEGOLeftHandGeometry(left());
    by('LaneBoundariesLegacy').fields.LaneMarkingEGORightHandGeometry(right());
    by('MapApiLinksSDLow').fields.linksFrame({ eventDataQualifier: 0, extendedQualifier: 0, linkAttributes: { curvatureOnLinkPool: [{ curvaturePerMeter: -0.002, offset: 5 }] } });
    by('TrafficSignDisplayControl').fields.displaySpeedLimitAndNoPassingRestriction({ invalidFlag: 0, displaySpeedLimit: 80, displaySpeedLimitUnit: 0 });
    const out = all();
    const first = (t, pick) => out.map(R.decodeGeo).filter((d) => d.type === t && (!pick || pick(d.values)))[0].values;
    assert.strictEqual(out[0], '8,16');
    assert.deepStrictEqual([first(1)['left.curvature'], first(1)['right.curvature'], first(1).yaw, first(1).speed], [480, 478, 2000, 1390]);
    assert.deepStrictEqual([first(2).seen, first(2).egoZero, first(2).bothZero], [1, 1, 1]);
    assert.deepStrictEqual([first(3).entry, first(3).present, first(3).zero, first(3).model0, first(4).anyClean], [0, 1, 0, 1, 0]);
    assert.deepStrictEqual([first(5).available, first(5).subscription, first(5).downs], [2, 1, 1]);
    assert.deepStrictEqual([first(6, (v) => v.source === 1).available, first(6, (v) => v.source === 1).min, first(6, (v) => v.source === 0).available,
        first(6, (v) => v.source === 0).frames], [1, -2000, 2, 0]);
    assert.deepStrictEqual([first(7, (v) => v.displaySpeedLimit === 80).unit, g.record.sign.current().value], [0, 80]);
    // A failed subscription is told from a provider that is not there.
    subs.filter((s) => s.iface === R.IFACE.sign)[0].failed.push(R.EVENT.sign);
    by('TrafficSignDisplayControl').reset('error');
    assert.strictEqual(g.record.sign.offer.state, 1, 'an error is no availability change');
    assert.ok(all().some((r) => /^7,\d+,1,2,/.test(r)));
    // The recorder drops a map feed that floods it, through the watch it made.
    for (let i = 0; i < R.MAP_RATE + 1; i++) by('MapApiLinksSD').fields.linksFrame({});
    assert.strictEqual(by('MapApiLinksSD').stopped, true);
    assert.strictEqual(by('MapApiLinksSDLow').stopped, false);
    // The object list, faster than 30 a second for its ten seconds: the same.
    for (let i = 0; i < 300; i++) by('ObjectListSuAAR').fields.suAARObjectList({ objectList: [] });
    assert.strictEqual(by('ObjectListSuAAR').stopped, false);
    by('ObjectListSuAAR').fields.suAARObjectList({ objectList: [] });
    assert.strictEqual(by('ObjectListSuAAR').stopped, true);
    assert.ok(all().map(R.decodeGeo).some((d) => d.name === 'road user' && d.values.offer % 10 === 6), 'and it says so');
    // The offline tools read them.
    const stats = replay(out.map((r) => '2026-12-24 19:17:15.000 I G65 geo16 ' + r).join('\n') + '\nG65 geo16 8,x\nG65 geo16 0,1', () => {});
    assert.ok(stats.geo.records === out.length && stats.geo.malformed === 2 && stats.geo.types['1 LaneBoundariesLegacy ego pair'] >= 1, JSON.stringify(stats.geo));
    assert.strictEqual(stats.geo.version, 16);
    g.close();
    assert.ok(watches.every((w) => w.stopped), 'closing ends every subscription');
}
// 9, source 3. The car ahead: raw, once a second, beside SichtAbsicht's. --
{
    let now = 1000, speed = 25;
    const subs = [{ iface: R.IFACE.front, failed: [], error: null }];
    const f = new R.FrontVehicle(() => now, () => speed, () => subs);
    const read = () => { const r = f.next(now); return r && R.decodeGeo(formed(r)); };
    let d = read();
    assert.deepStrictEqual([d.type, d.name, d.values.offer, d.values.gapX, d.values.sceneX, d.values.age], [9, 'car ahead', 1, -1, -2, -1]);
    now += 5000;
    assert.strictEqual(read(), null, 'nothing heard: once per half minute');
    f.offer.up();
    assert.strictEqual(read().values.offer, 11, 'offered: at once');
    const gap = (o) => Object.assign({ qualifierFunctionVehicleDrivingAhead: 'FUNKTION_VERFUEGBAR', statusMeasurementVehicleDrivingAhead: 2,
        gapVehicleDrivingAhead: 30, vehicleTypeVehicleDrivingAhead: 'ZWEISPURIGES_FAHRZEUG' }, o);
    const data = (o) => Object.assign({ frontVehicleObjectID: 17, frontVehicleSpeedX: 2100, frontVehicleSpeedY: 2048, frontVehicleGapX: 480,
        frontVehicleGapY: 2050, qualifierEventDataFunctionFrontVehicle: 'EVENT_DATA_AVAILABLE', qualifierExtendedFunctionFrontVehicle: 0 }, o);
    const view = (o, more) => Object.assign({ displayState: 1, egoVehicle: { laneId: 2, positionY: .5 }, detectedObjects: o }, more);
    f.take(0, gap()); f.take(1, data()); f.take(1, data({ frontVehicleObjectID: 18 }));
    f.take(2, { frontVehicleExtendedObjectType: 'TRUCK_BUS_VAN', frontVehicleExtendedStatusMove: 5, frontVehicleExtendedWidth: 25 });
    f.scene(view([{ laneId: 3, positionX: 9, positionY: 4 }, { laneId: 2, positionX: 55, positionY: 0 }, { laneId: 2, positionX: 30.04, positionY: .75 }]));
    assert.strictEqual(read(), null, 'one a second');
    now += 990; f.take(1, data({ frontVehicleObjectID: 18 })); now += 10;
    d = read().values;
    assert.deepStrictEqual(Object.values(d), [3, 11, 1, 3, 1, 1, 2, 30, 2, 0, 0, 480, 2050, 2100, 2048, 1, 4, 5, 25, 10, -2, -2, 2500].map((x, i) =>
        (i >= 5 && i <= 8 || i >= 16 && i <= 18 ? -1 : x)), 'what is a second old is not there');
    // The object SichtAbsicht marks as followed goes first; what is none.
    const scene = (s) => { now += 1000; f.take(1, data()); f.scene(s); const v = read().values; return [v.sceneX, v.sceneY]; };
    assert.deepStrictEqual(scene(view([{ laneId: 2, positionX: 30.04, positionY: .75 }, { laneId: 2, positionX: 55, positionY: 0, highlighting: 'FOLLOWING' }])), [550, -50]);
    assert.deepStrictEqual(scene(view([{ laneId: 2, positionX: 55, positionY: 0 }, { laneId: 2, positionX: 30.04, positionY: .75 }])), [300, 25]);
    assert.deepStrictEqual(scene(view([])), [-1, -1]);
    assert.deepStrictEqual(scene({ displayState: 2 }), [-2, -2]);
    // Junk, the longest record, the provider gone, a failed subscription.
    f.take(1, null); f.take(0, 7);
    now += 1000;
    f.take(0, gap({ gapVehicleDrivingAhead: 'x', statusMeasurementVehicleDrivingAhead: 'new word' }));
    f.take(1, data({ frontVehicleGapX: -3, frontVehicleGapY: 65535, frontVehicleSpeedX: 65535, frontVehicleSpeedY: 65535 }));
    f.counts = [9e9, 9e9, 9e9]; f.changes = 9e9;
    f.scene(view([{ laneId: 2, positionX: 5000, positionY: -900 }]));
    d = read().values;
    assert.deepStrictEqual([d.gap, d.measured, d.gapX, d.gapY, d.gaps, d.changes], [-1, -1, -1, 65535, 99999, 99999]);
    f.lost(); f.offer.down(); subs[0].failed = ['DataFrontVehicle'];
    now += 1000;
    d = read().values;
    assert.deepStrictEqual([d.offer, d.gapX, d.age], [22, -1, -1]);
    // Offline: the scale, and the seconds BMW showed no road.
    const rows = [];
    for (let i = 0; i < 20; i++) rows.push('9,3,11,17,17,17,1,2,30,2,0,0,' + (400 + 10 * i) + ',2050,2100,2048,0,3,5,18,20,' + (250 + 6 * i) + ',0,2500');
    for (let i = 0; i < 5; i++) rows.push('9,3,11,17,17,17,1,2,30,2,0,0,480,2050,2100,2048,1,4,5,18,20,-2,-2,2500');
    rows.push('9,3,11,17,17,17,1,0,255,3,2,15,4095,4095,4095,4095,0,255,255,255,20,-1,-1,2500');
    const a = replay(rows.map((r) => '2026-12-25 10:00:00.000 I G65 geo16 ' + r).join('\n'), () => {}).geo;
    assert.deepStrictEqual([a.records, a.malformed, a.ahead.cars, a.ahead.alone, a.ahead.both], [26, 0, 25, 5, 20]);
    assert.deepStrictEqual([a.ahead.scale, a.ahead.zero, a.ahead.r2, a.ahead.changes, a.ahead.objects[4]], [.06, 1, 1, 5, 5]);
}
// 9, source 6. An object at a time: people first, scales, the ID proof. ----
{
    let now = 1000, speed = 10;
    const subs = [{ iface: R.IFACE.objects, failed: [], error: null }];
    const f = new R.RoadObjects(() => now, () => speed, () => subs);
    const read = () => { const r = f.next(now); return r && R.decodeGeo(formed(r)).values; };
    const NO = R.NO_VALUE, some = (n, c, x, lane, o) => Object.assign({ objectID: n, existenceProbability: 90,
        objectPosition: { x, y: -120, z: 0, heading: 314, referencePoint: 'KOBJECTREFERENCEPOINT_REARMIDDLE' },
        objectMovement: { vX: 500, vY: -20, movementStatus: 'MOVING', movementDirection: 'CROSSING' }, objectDimension: { length: 450, width: 180, height: 150 },
        objectProperties: { classification: Object.assign({ classCar: 0, classTruck: 0, classMotorcycle: 0, classOtherVehicle: 0, classBicycle: 0,
            classPedestrian: 0, classStationary: 0, classUnknown: 10 }, { [c]: 80 }) }, objectPrediction: { laneAssignment: lane } }, o);
    const list = (...objects) => ({ eventDataQualifier: 'EVENT_DATA_AVAILABLE_REDUCED', extendedQualifierObjectList: 3, detectionRange: 90, numberOfObjects: objects.length, objectList: objects });
    const view = (...o) => ({ displayState: 1, egoVehicle: { laneId: 2, positionY: .5 }, detectedObjects: o });
    let d = read();
    assert.deepStrictEqual([d.offer, d.quality, d.objects, d.kind, d.x, d.same], [1, -1, -1, -1, NO, -1]);
    now += 5000;
    assert.strictEqual(read(), null, 'nothing heard: once per half minute');
    f.offer.up();
    assert.strictEqual(read().offer, 11, 'offered: at once');
    // A car SichtAbsicht has too, a pedestrian it has not, a parked thing.
    const cars = list(some(7, 'classCar', 3000, 'EGO'), some(8, 'classPedestrian', 1200, 'RIGHT'), some(9, 'classStationary', 900, 0), some(10, 'classBicycle', 700, 4));
    const turns = (seen, n) => { const out = []; for (let i = 0; i < n; i++) { now += 500; f.take(cars); f.scene(seen); out.push(read()); } return out; };
    now += 500; f.turn = 0;
    let got = turns(view({ objectId: 7, laneId: 2, positionX: 30, positionY: .75 }), 9);
    assert.deepStrictEqual(got.map((v) => v.kind), [5, 0, 0, 4, 0, 5, 5, 0, 6], 'people and bicycles, those seen by both, all: in turn');
    d = got[1];
    assert.deepStrictEqual(d, { source: 6, offer: 11, quality: 1003, arrivals: 1, objects: 4, kind: 0, sure: 80, exists: 90, x: 3000, y: -120, heading: 314,
        reference: 5, speedX: 500, speedY: -20, length: 450, width: 180, height: 150, moves: 32, lane: 3, same: 1, sceneX: 300, sceneY: 25, speed: 1000 });
    assert.deepStrictEqual([got[0].same, got[0].sceneX, got[0].lane], [0, 0, 4]);
    // Another ID space: the nearest in the ego lane beside the car ahead.
    got = turns(view({ objectId: 99, laneId: 2, positionX: 31, positionY: .5 }, { objectId: 98, laneId: 3, positionX: 8, positionY: 4 }), 3);
    assert.ok(got.some((v) => v.same === 2 && v.sceneX === 310 && v.x === 3000));
    got = turns({ displayState: 2 }, 3);
    assert.ok(got.every((v) => v.same === -1 && v.sceneX === 0));
    // Rate, staleness, junk and the longest record.
    f.take(cars); now += 490;
    assert.strictEqual(read(), null, 'two a second');
    now += 2000;
    assert.strictEqual(read().objects, -1, 'a list a second old is not there');
    f.take(null); f.take(7); now += 500; f.take({}); d = read();
    assert.deepStrictEqual([d.arrivals, d.objects, d.kind], [1, -1, -1]);
    now += 500; f.take({ objectList: [null, 5, {}], numberOfObjects: 3 }); d = read();
    assert.deepStrictEqual([d.objects, d.kind, d.x, d.moves, d.lane, d.reference], [3, -1, NO, -1, -1, -1]);
    const worst = some(255, 'classUnknown', -32768, 255, { existenceProbability: 255, objectPosition: { x: -32768, y: -32768, heading: -32768, referencePoint: 255 },
        objectMovement: { vX: -32768, vY: -32768, movementStatus: 3, movementDirection: 3 }, objectDimension: { length: 65535, width: 65535, height: 65535 } });
    worst.objectProperties.classification.classUnknown = 255;
    speed = 1e6; f.arrivals = 9e9; now += 500;
    f.take(Object.assign(list(worst), { eventDataQualifier: 255, extendedQualifierObjectList: 255, numberOfObjects: 255 }));
    f.scene(view({ objectId: 255, laneId: 2, positionX: -5e5, positionY: -5e5 }));
    d = read();
    assert.deepStrictEqual([d.quality, d.arrivals, d.x, d.sceneX, d.sceneY, d.same, d.speed], [255255, 999, -32768, -9999, -9999, 1, 9999]);
    f.lost(); f.offer.down(); subs[0].failed = ['suAARObjectList']; now += 500;
    d = read();
    assert.deepStrictEqual([d.offer, d.objects], [22, -1]);
    // Offline: the scale of x, the classes, how they were matched.
    const rows = [];
    for (let i = 0; i < 20; i++) rows.push('9,6,11,3,8,4,0,80,90,' + (1000 + 100 * i) + ',-120,314,5,500,-20,450,180,150,33,3,' + (i % 2 + 1) + ',' + (105 + 10 * i) + ',25,1000');
    rows.push('9,6,11,3,8,12,5,70,90,400,-120,314,5,500,-20,50,60,170,32,4,0,0,0,1000');
    const u = replay(rows.map((r) => 'G65 geo16 ' + r).join('\n'), () => {}).geo;
    assert.deepStrictEqual([u.records, u.malformed, u.types['9 road user']], [21, 0, 21]);
    assert.deepStrictEqual(u.users, { records: 21, available: 1, subscription: 1, arrivals: 168, most: 12, kinds: { 0: 20, 5: 1 }, byId: 10, ahead: 10, apart: 1,
        both: 20, scale: .01, zero: .5, r2: 1 });
}
// 9, source 7. The traffic lights: each change, by light, beside the speed. -
{
    let now = 1000, speed = 0;
    const subs = [{ iface: R.IFACE.lights, failed: [], error: null }];
    const f = new R.TrafficLights(() => now, () => speed, () => subs);
    const read = () => { const r = f.next(now); return r && R.decodeGeo(formed(r)).values; };
    const light = (n, colour, o) => Object.assign({ trafficLightID: n, trafficLightPositionX: 40, trafficLightPositionY: 128, trafficLightPositionZ: 20,
        trafficLightStatus: 2, trafficLightArrow: 0, trafficLightIndicateDirection: 1, trafficLightColor: colour, qualityRecognitionTrafficLight: 9 }, o);
    assert.deepStrictEqual([read().offer, read()], [1, null]);
    f.offer.up(); now += 1000;
    assert.strictEqual(read().offer, 11);
    now += 1000; f.take(light(21, 1)); now += 100; f.take(light(5, 1));
    let d = read();
    assert.deepStrictEqual(d, { source: 7, offer: 11, arrivals: 2, changes: 0, light: 0, x: 40, y: 128, z: 20, status: 2, arrow: 0, direction: 1, colour: 1,
        quality: 9, held: 0, known: 2, speed: 0 });
    now += 100; assert.strictEqual(read(), null);
    now += 200; assert.strictEqual(read().light, 1, 'both, in their order');
    // The same state: once a second, with how long it has stood.
    for (let i = 0; i < 10; i++) { now += 100; f.take(light(21, 1)); }
    d = read();
    assert.deepStrictEqual([d.light, d.arrivals, d.held], [0, 10, 14]);
    // Red to green and back within a moment: both changes kept.
    speed = 3; now += 50; f.take(light(21, 3)); now += 50; f.take(light(21, 1)); now += 300;
    d = [read(), (now += 300, read())];
    assert.deepStrictEqual(d.map((v) => [v.light, v.colour, v.changes, v.speed]), [[0, 3, 2, 300], [0, 1, 0, 300]]);
    // None in view, junk, many at once, the provider gone.
    now += 1000; f.take(light(63, 15, { trafficLightStatus: 15 }));
    d = read();
    assert.deepStrictEqual([d.light, d.colour, d.known], [-1, 15, 2]);
    f.take(null); f.take('x');
    for (let i = 0; i < 20; i++) f.take(light(30 + i, 2));
    assert.strictEqual(f.waiting.length, 8);
    f.lost(); f.offer.down(); subs[0].failed = ['RecognitionTrafficLightCamera']; now += 1000;
    d = read();
    assert.deepStrictEqual([d.offer, d.light, d.known], [22, -1, 0]);
    now += 1000; f.arrivals = f.changes = 9e9; speed = 1e9;
    const top = {}; for (const k of Object.keys(light(1, 1))) top[k] = 255;
    f.take(top); assert.strictEqual(read().status, 255);
    const rows = ['9,7,11,20,1,0,40,128,20,2,0,1,1,9,30,2,0', '9,7,11,20,0,0,40,128,20,2,0,1,1,9,30,2,10', '9,7,11,20,1,0,40,128,20,2,0,1,3,9,30,2,600', '9,7,11,20,1,-1,255,255,255,15,15,15,15,15,30,2,600'];
    const l = replay(rows.map((r) => 'G65 geo16 ' + r).join('\n'), () => {}).geo;
    assert.deepStrictEqual([l.records, l.malformed], [4, 0]);
    assert.deepStrictEqual(l.lights, { records: 4, available: 1, subscription: 1, arrivals: 80, known: 2, states: { '2/0/1/1': { seen: 2, still: 2 }, '2/0/1/3': { seen: 1, still: 0 } } });
}
// The lanes and objects the road view leaves out, raw.
{
    let now = 1000;
    const rest = new R.SceneRest(() => now, () => 20), read = () => { const r = rest.next(now); return r && R.decodeGeo(formed(r)).values; };
    const ego = { laneId: 7, positionY: 0.5 }, own = { laneId: 7, available: true, centerY: 0.7, width: 3.4 };
    const scene = (lanes, detectedObjects, displayState) => rest.scene({ scene: { displayState: displayState === undefined ? 1 : displayState, egoVehicle: ego, lanes, detectedObjects } });
    scene([own], [{ laneId: 7, positionX: 20, positionY: 0 }]);
    assert.strictEqual(read(), null, 'the own lane and its cars are in road16');
    scene([own, { laneId: 2 ** 40, available: true, centerY: 4.2, width: 1.5 }], [{ laneId: 9, positionX: 31.5, positionY: -3, width: 1.8, classification: 3, highlighting: 0 }]);
    let v = read();
    assert.deepStrictEqual([v.what, v.all, v.idForm, v.available, v.centre, v.y, v.width, v.own, v.ownWidth, v.lanes, v.speed, v.place], [0, 1, 1, 1, 420, 370, 150, 20, 340, 2, 2000, 1]);
    now += 100;
    scene([own, { laneId: 8 }], []);
    assert.strictEqual(read(), null, 'twice a second');
    now += 400;
    scene([own], [{ laneId: 9, positionX: 31.5, positionY: -3, width: 1.8, classification: 3, highlighting: 0 }]);
    v = read();
    assert.deepStrictEqual([v.what, v.kind, v.idForm, v.centre, v.y, v.highlight, v.place], [1, 3, 0, 3150, -350, 0, 999999]);
    now += 500;
    scene([{ laneId: 9 }, { laneId: 8 }, own], [{ laneId: 9, positionX: 31.5 }]);
    assert.strictEqual(read().place, -1, 'the lane before the own one, on the left');
    now += 500;
    scene([own, { laneId: 8 }], [], 2);
    assert.strictEqual(read(), null, 'a view BMW withholds');
    now += 500;
    scene([own, { laneId: 'x', width: NaN }], []);
    v = read();
    assert.deepStrictEqual([v.idForm, v.available, v.centre, v.width], [2, 2, 999999, 999999]);
    now += 500;
    rest.scene(null, 1);
    rest.scene(null, 4);
    v = read();
    assert.deepStrictEqual([v.what, v.all, v.idForm, v.speed], [2, 2, 4, 2000], 'frames refused, and why');
    now += 500;
    assert.strictEqual(read(), null, 'said once');
    // No lane of the car's own to draw: which of its reasons, as the road
    // view gives it, and that lane as sent.
    const { sceneFrame } = require('../package/javascript/traffic030');
    const at = { seconds: 5, nanoSeconds: 0 }, good = { laneId: 7, available: true, width: 3.4 };
    for (const [why, lanes, y, shown] of [[6, [{ laneId: 8, available: true, width: 3 }], .1, [-1, 10, 999999, 1]], [6, [good, good], 0, [1, 0, 340, 2]],
        [7, [Object.assign({}, good, { available: false })], 0, [0, 0, 340, 1]], [7, [{ laneId: 7, width: 0 }], 0, [2, 0, 0, 1]],
        [8, [Object.assign({}, good, { width: 1.5 })], 0, [1, 0, 150, 1]], [9, [good], .8, [1, 80, 340, 1]], [9, [good], undefined, [1, 999999, 340, 1]]]) {
        const s = { displayState: 1, sourceTimeStamp: at, egoVehicle: { laneId: 7, positionY: y }, lanes, detectedObjects: [] }, f = sceneFrame(s);
        assert.deepStrictEqual([f.status, f.why], ['geometry', why]);
        now += 500;
        rest.scene(s, f.why);
        rest.scene({ displayState: 1, egoVehicle: { laneId: 7, positionY: .3 }, lanes: [good, { laneId: 9 }, { laneId: 8 }], detectedObjects: [] }, 0);   // a good one since
        v = read();
        assert.deepStrictEqual([v.what, v.all, v.idForm, v.available, v.egoY, v.ownWidth, v.lanes], [2, 1, why].concat(shown), 'why ' + why);
    }
    assert.strictEqual(sceneFrame({ displayState: 2, sourceTimeStamp: at, detectedObjects: [] }).why, undefined, 'BMW withholding it is no refusal of ours');
}
// The event list as a BMW pop-up came up.
{
    let now = 0;
    const rec = new R.RoadRecord({ now: () => now, speed: () => 20, subs: () => [] });
    rec.next();
    rec.popup(3, [0, 3, 1, 0, 1, 1, 1, 0, 400]);
    let d = null;
    for (let n = 0; n < 40 && !(d && d.name === 'BMW pop-up'); n++) {
        now += 150;
        const r = rec.next();
        d = r && R.decodeGeo(formed(r));
    }
    assert.deepStrictEqual([d && d.name, d.values.popup, d.values.cameras, d.values.unreliable, d.values.nearest], ['BMW pop-up', 3, 1, 1, 400]);
}
// With all of them due at once the lane pairs and clothoids still get their share.
{
    let now = 0;
    const rec = new R.RoadRecord({ now: () => now, speed: () => 20, subs: () => [] });
    const seen = {};
    for (let n = 0; n < 1200; n++) {
        now += 50;
        rec.pairs.take(0, left()); rec.pairs.take(1, right());
        rec.front.take(0, {}); rec.objects.take({ objectList: [] });
        rec.lights.take({ trafficLightID: 3, trafficLightColor: n >> 3 & 1 });
        const r = rec.next(), d = r && R.decodeGeo(formed(r));
        if (d) seen[d.name] = (seen[d.name] || 0) + 1;
    }
    assert.ok(seen['LaneBoundariesLegacy ego pair'] >= 110, JSON.stringify(seen));
    assert.ok(seen['road user'] >= 60 && seen['traffic light'] >= 60 && seen['car ahead'] >= 40, JSON.stringify(seen));
}
{
    const handlers = {};
    let now = 5000;
    const ctx = { log: { info() {}, warn() {} }, signals: { watch: (name, instance, hooks) => {
        handlers[name] = hooks;
        return Promise.resolve({ iface: name, failed: [], error: null, shutdown() {} });
    } } };
    const s = new Sources030(ctx, () => {}, () => now);
    s.start();
    const fix = (heading) => ({ fixType: 3, heading, position: { coordinatesValid: true, latitude: 1, longitude: 2 } });
    setImmediate(() => {
        const raw = handlers['de.bmw.infotainment.navigation.positioning.Positioning'].rawPositionData;
        raw(fix(100));
        assert.strictEqual(s.geometry, undefined, 'no recorder, nothing kept of the heading');
        assert.strictEqual(s.speedLimit(), null);
        s.recordGeometry(true);
        raw(fix(100)); now += 1000; raw(fix(103));
        assert.strictEqual(s.geometry.record.turning.fields()[0], 3000);
        raw({ fixType: 0, heading: 104 });
        assert.strictEqual(s.geometry.record.turning.fields()[0], 99999, 'a lost fix ends it');
        s.recordGeometry(false);
        assert.strictEqual(s.geometry, null);
        s.stop();
        console.log('PASS road recording v3: Legacy pairs, clothoids, exact mask counts, RoadOutput offer, map curvature, speed limit, form, rate and subscriptions');
    });
}
