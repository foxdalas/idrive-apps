// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D scene's assistance state from 030 (drivingview030.js): each
// mapping, the leases (source time, arrival, E2E counter) and that every
// value fails closed; the bounded raw log; the subscriptions' lifecycle.
const assert = require('assert');
const DV = require('../package/javascript/drivingview030');
const { Sources030 } = require('../package/javascript/sources030');
const { context } = require('./fixture');

// Mappings (data-map §4.2).
assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(DV.algState),
    ['OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'UPCOMING_LEFT', 'UPCOMING_RIGHT', 'UPCOMING_LEFT', 'UPCOMING_RIGHT',
        'SELECTED_LEFT', 'SELECTED_RIGHT', 'SELECTED_LEFT', 'SELECTED_RIGHT', 'SELECTED_LEFT', 'SELECTED_RIGHT']);
assert.strictEqual(DV.algState(-1), null);
assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map(DV.laneChange),
    ['OFF', 'SEARCH_LEFT', 'SEARCH_RIGHT', 'ACTIVE_LEFT', 'ACTIVE_RIGHT', 'BLOCKED_LEFT', 'BLOCKED_RIGHT', 'OFF', 'OFF']);
assert.strictEqual(DV.laneChange(-1), null);
assert.deepStrictEqual([22, 21, 13, 255, -1].map(DV.emergency), ['LEFT', 'RIGHT', 'NONE', 'NONE', null]);
// LCW: acute only, one side, only while the function is active.
assert.strictEqual(DV.lcwSide(9, 2, 0), 'LEFT');
assert.strictEqual(DV.lcwSide(11, 0, 3), 'RIGHT');
assert.strictEqual(DV.lcwSide(9, 1, 0), 'NONE', 'non-acute: no band');
assert.strictEqual(DV.lcwSide(9, 2, 2), 'NONE', 'both sides: no G65 counterpart');
assert.strictEqual(DV.lcwSide(1, 2, 0), 'NONE', 'available, not active');
assert.strictEqual(DV.lcwSide(-1, 2, 0), 'NONE');
assert.deepStrictEqual([0, 1, 2, 3, -1].map(DV.hooStyle), ['NORMAL', 'HOO_AVAILABLE', 'NORMAL', 'HOO', null]);
assert.deepStrictEqual([[0, 2], [1, 0], [1, 1], [1, 2], [1, -1], [-1, 0]].map((p) => DV.keepLane(p[0], p[1])),
    ['INACTIVE', 'ACTIVE', 'STANDBY', 'WARNING', null, null]);
assert.deepStrictEqual(DV.arrowDisplay({ left: 1, right: 0, colorLeft: 0, characterLeft: 1 }),
    { visible: true, dir: 1, colour: 'GREEN', size: 'BIG' });
assert.deepStrictEqual(DV.arrowDisplay({ left: 0, right: 1, colorRight: 1, characterRight: 0 }),
    { visible: true, dir: -1, colour: 'GREY', size: 'SMALL' });
assert.deepStrictEqual(DV.arrowDisplay({ left: 1, right: 1 }), { visible: false, both: true });
assert.deepStrictEqual(DV.arrowDisplay({ left: 0, right: 0 }), { visible: false });
// Names and numbers both decode; anything else is unknown.
const lsa = DV.decoder({ A: 0, B: 21 });
assert.deepStrictEqual(['A', 'B', 21, 0, 5, 'C', null, 1.5].map(lsa), [0, 21, 21, 0, -1, -1, -1, -1]);
assert.deepStrictEqual([0, 1, 0xffffffff, -1, 2.5, 'x'].map(DV.objectId), [null, 1, null, null, null, null]);
assert.strictEqual(DV.stampOf({ seconds: 2, nanoseconds: 5e8, sync_state: 0 }), 2500);
assert.strictEqual(DV.stampOf({ seconds: 2, nanoseconds: 0, sync_state: 'KSTDTIMESTAMPSYNCSTATE_NOTINSYNC' }), 2000);
for (const t of [{ seconds: 2, nanoseconds: 0, sync_state: 255 }, { seconds: 2, nanoseconds: 1e9, sync_state: 0 },
    { seconds: 0, nanoseconds: 0, sync_state: 0 }, { seconds: -1, nanoseconds: 0, sync_state: 0 }, null])
    assert.strictEqual(DV.stampOf(t), null, JSON.stringify(t));

// Street type along the MPP and the G65 lane-layer rule.
const seg = (roadType, length, next, mpp) => ({ roadType, segmentLength: length, successorLaneSegmentIndices: next || [],
    isPartOfMpp: mpp !== false });
assert.deepStrictEqual(DV.street({ egoVehicleLaneSegmentIndex: 0, laneSegments: [seg('MOTORWAY_ENTRANCE', 80, [1]),
    seg(18, 40, [2, 3]), seg('MOTORWAY', 500, [], true), seg('RURAL_ROAD', 500, [], false)] }),
{ current: 18, next: 17, distance: 120 });
assert.deepStrictEqual(DV.street({ egoVehicleLaneSegmentIndex: 0, laneSegments: [seg(17, 50, [0])] }),
    { current: 17, next: null, distance: null }, 'a loop ends the walk');
assert.deepStrictEqual(DV.street({ egoVehicleLaneSegmentIndex: 0, laneSegments: [seg(19, 50, [1, 2]),
    seg(10, 50, [], false), seg(5, 50, [], false)] }), { current: 19, next: null, distance: null }, 'no MPP successor: unknown');
assert.strictEqual(DV.street({ egoVehicleLaneSegmentIndex: 3, laneSegments: [seg(17, 50)] }), null);
assert.strictEqual(DV.street({ egoVehicleLaneSegmentIndex: 0, laneSegments: [seg(99, 50)] }), null);
const LL = DV.laneLayerVisible;
assert.strictEqual(LL(false, { current: 17, next: null, distance: null }, true), true, 'motorway');
assert.strictEqual(LL(false, { current: 8, next: 10, distance: 50 }, true), true, 'city motorway');
assert.strictEqual(LL(true, { current: 10, next: 17, distance: 50 }, true), false, 'not an entry or exit');
assert.strictEqual(LL(false, { current: 18, next: 17, distance: 90 }, true), true, 'entry within 100 m');
assert.strictEqual(LL(false, { current: 18, next: 17, distance: 250 }, true), false, '250 m: only without the dynamic scene');
assert.strictEqual(LL(false, { current: 18, next: 17, distance: 250 }, false), true);
assert.strictEqual(LL(true, { current: 19, next: 10, distance: 140 }, true), false, 'exit within 150 m');
assert.strictEqual(LL(true, { current: 19, next: 10, distance: 400 }, true), true, 'otherwise kept');
assert.strictEqual(LL(false, { current: 19, next: 10, distance: 400 }, true), false);
assert.strictEqual(LL(true, null, true), false, 'unknown: hidden');

// The leases.
let now = 1000;
const notes = [];
const log = { info: (m) => notes.push(m), warn: (m) => notes.push(m) };
const v = new DV.DrivingView030(() => now, log);
assert.strictEqual(v.view(), null, 'off: nothing');
v.enable(true);
let h = v.handlers();
const ts = (ms, sync) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6, sync_state: sync === undefined ? 0 : sync });
const lateral = (ms, o) => Object.assign({ stdTimestamp: ts(ms), lsaFunctionStates: { lsaState: 'RGA_LANEBOUNDARY_LEFT' },
    swaFunctionStates: { swaState: 'FUNKTION_BEREIT', swaPhase: 0 }, algFunctionStates: { algState: 'ALG_GAPSYNC_REQUEST_RIGHT', algObjectIDAhead1: 41,
        algObjectIDBehind1: 0 } }, o);
h.lateral(lateral(500));
assert.deepStrictEqual(v.view(), { emergency: 'LEFT', laneChange: 'OFF', alg: { state: 'UPCOMING_RIGHT', ahead: 41, behind: null } });
// Hard cutoff on arrival: TIMED_MS after the newest sample, gone.
now += DV.TIMED_MS - 1;
assert(v.view().emergency);
now += 1;
assert.deepStrictEqual(v.view(), {}, 'stale: unknown');
// A duplicate source time renews nothing.
h.lateral(lateral(1200));
now += 300;
h.lateral(lateral(1200));
now += 300;
assert.deepStrictEqual(v.view(), {}, 'a duplicate never renews');
// A source time that goes back: dropped, and the clock starts again.
h.lateral(lateral(2000));
assert(v.view().emergency);
h.lateral(lateral(1900));
assert.deepStrictEqual(v.view(), {}, 'backwards: dropped');
h.lateral(lateral(1950));
assert(v.view().emergency, 'a new history from the next sample');
// A sample later than LATE_MS behind the best delay is dropped with what
// came before it.
now += 50;
h.lateral(lateral(2000));
assert(v.view().emergency);
now += DV.LATE_MS + 100;
h.lateral(lateral(2050));
assert.deepStrictEqual(v.view(), {}, 'late: dropped');
// An invalid timestamp, unknown enums.
now += 100;
h.lateral(lateral(9000, { stdTimestamp: ts(9000, 255) }));
assert.deepStrictEqual(v.view(), {});
h.lateral(lateral(9100, { lsaFunctionStates: { lsaState: 99 }, swaFunctionStates: { swaState: 146, swaPhase: 'SWA_LANECHANGE_LEFT' },
    algFunctionStates: { algState: 'NOPE' } }));
assert.deepStrictEqual(v.view(), { laneChange: 'ACTIVE_LEFT' }, 'only what decodes');
// The provider goes away: unknown at once.
v.clear('lateral');
assert.deepStrictEqual(v.view(), {});

// The SWA phase counts only with a qualifier that confirms it (review
// 1abdcaa: an error state with LANECHANGE_LEFT gave LANE_CHANGE_ACTIVE).
assert.strictEqual(DV.swaChange(146, 3), 'ACTIVE_LEFT');
assert.strictEqual(DV.swaChange(145, 1), 'SEARCH_LEFT');
assert.strictEqual(DV.swaChange(148, 6), 'BLOCKED_RIGHT');
assert.strictEqual(DV.swaChange(16, 0), 'OFF');
for (const [state, phase] of [[96, 3], [224, 3], [255, 3], [-1, 3], [16, 3], [147, 4], [146, 1], [148, 3]])
    assert.strictEqual(DV.swaChange(state, phase), null, state + '/' + phase);
{
    const drive = require('../package/javascript/scene3d/drive');
    for (const swaState of [96, 'FUNKTION_NICHT_VERFUEGBAR', 'SIGNAL_UNBEFUELLT', 77, undefined]) {
        now += 100;
        h.lateral(lateral(Math.round(now) * 10, { swaFunctionStates: { swaState, swaPhase: 3 } }));
        assert.strictEqual(v.view().laneChange, undefined, 'swaState ' + swaState);
        assert.strictEqual(drive.lateralOf({ change: 0 }, v.view()).left, 'INACTIVE', 'no LANE_CHANGE_ACTIVE: ' + swaState);
    }
    v.clear('lateral');
}

// LCA.
const lca = (ms, left, right, o) => Object.assign({ stdTimestamp: ts(ms), statusLaneChangeWarning: {
    qualifierLaneChangeWarning: 'FUNCTION_ACTIVE', statusLaneChangeWarningLeft: left, statusLaneChangeWarningRight: right,
    objectId1LaneChangeWarningLeft: 7, objectId2LaneChangeWarningLeft: 0, objectId3LaneChangeWarningLeft: 8,
    objectId1LaneChangeWarningRight: 9 } }, o);
now += 100;
h.lca(lca(20000, 'ACUTE_WARNING_LEFT', 0));
assert.deepStrictEqual(v.view().lcw, { side: 'LEFT', ids: [7, 8], nonAcute: false });
now += 50;
h.lca(lca(20050, 0, 'WARNING_RIGHT'));
assert.deepStrictEqual(v.view().lcw, { side: 'NONE', ids: [], nonAcute: true });
now += 50;
h.lca(lca(20100, 'ACUTE_WARNING_LEFT', 0, { statusLaneChangeWarning: { qualifierLaneChangeWarning: 'FUNCTION_AVAILABLE',
    statusLaneChangeWarningLeft: 2, statusLaneChangeWarningRight: 0 } }));
assert.strictEqual(v.view().lcw.side, 'NONE', 'not active: no warning');
now += DV.TIMED_MS;
assert.strictEqual(v.view().lcw, undefined, 'stale');

// The Coordinated fields: qualifier, E2E counter, cutoff.
const field = (counter, o) => Object.assign({ counter, eventDataQualifier: 'EVENT_DATA_AVAILABLE' }, o);
// A stream is trusted from its second forward sample.
h.hoo(field(0, { displayHooSymbolPar: 'ACTIVE' }));
assert.strictEqual(v.view().style, undefined, 'the first sample only learns the counter');
h.hoo(field(1, { displayHooSymbolPar: 'ACTIVE' }));
assert.strictEqual(v.view().style, 'HOO');
now += 600;
h.hoo(field(1, { displayHooSymbolPar: 'ACTIVE' }));
now += 500;
assert.strictEqual(v.view().style, undefined, 'the same counter renews nothing');
h.hoo(field(2, { displayHooSymbolPar: 1 }));
assert.strictEqual(v.view().style, 'HOO_AVAILABLE');
h.hoo(field(3, { displayHooSymbolPar: 1, eventDataQualifier: 'EVENT_DATA_INVALID_OR_TIMEOUT' }));
assert.strictEqual(v.view().style, undefined, 'an invalid qualifier: unknown');
h.hoo(field(4, { displayHooSymbolPar: 1, eventDataQualifier: 2 }));
assert.strictEqual(v.view().style, undefined, 'not available: unknown');
h.hoo({ displayHooSymbolPar: 1, eventDataQualifier: 0 });
assert.strictEqual(v.view().style, undefined, 'no counter: unknown');
const marks = { laneMarkingDisplayLeft: 0, laneMarkingColorLeft: 0, laneMarkingCharakterLeft: 0,
    laneMarkingDisplayRight: 0, laneMarkingColorRight: 0, laneMarkingCharakterRight: 0 };
h.markings(field(9, marks));
h.markings(field(10, { laneMarkingDisplayLeft: 'DISPLAY', laneMarkingColorLeft: 'REDUCED', laneMarkingCharakterLeft: 0,
    laneMarkingDisplayRight: 1, laneMarkingColorRight: 0, laneMarkingCharakterRight: 'TRAVERSABLE' }));
assert.deepStrictEqual(v.view().markings, { left: 'STANDBY', right: 'ACTIVE' });
now += DV.FIELD_MS;
assert.strictEqual(v.view().markings, undefined, 'hard cutoff');
const arrows = (counter, left, right) => field(counter, { arrowsDisplayLeft: left, arrowColorLeft: 'EMPHASIZED',
    arrowCharacterleft: 'EXPANDED', arrowAnimationLeft: 0, arrowsDisplayRight: right, arrowColorRight: 'REDUCED',
    arrowCharacterRight: 0, arrowAnimationRight: 0, preparationLaneChange: 'NO_DISPLAY' });
h.arrows(arrows(0, 0, 0));
h.arrows(arrows(1, 'DISPLAY', 'NO_DISPLAY'));
assert.deepStrictEqual(v.view().arrow, { visible: true, dir: 1, colour: 'GREEN', size: 'BIG' });
h.arrows(Object.assign(arrows(2, 1, 0), { arrowColorLeft: 9 }));
assert.strictEqual(v.view().arrow, undefined, 'an unknown colour: unknown');

// The warning gate: a takeover from the steering wheel or an emphasized
// marking withdraws the road, held WARN_HOLD_MS, ended by a fresh sample.
const wheel = (counter, color, warn) => field(counter, { displayLateralWarning: warn || 0, steeringWheelDisplay: 1,
    steeringWheelColor: color, steeringWheelAnimation: 0, handsOnSymbol: 'DISPLAY' });
h.wheel(wheel(0, 'DISPLAY_ACTIVE_GUIDING'));
h.wheel(wheel(1, 'DISPLAY_ACTIVE_GUIDING'));
assert.strictEqual(v.warning(), false, 'the hands-on symbol alone is no takeover');
h.wheel(wheel(2, 'DISPLAY_WARNING'));
assert.strictEqual(v.warning(), true);
now += DV.WARN_HOLD_MS - 1;
assert.strictEqual(v.warning(), true, 'held');
now += 1;
assert.strictEqual(v.warning(), false, 'released after the hold');
h.wheel(wheel(3, 1, 'WARNING'));
assert.strictEqual(v.warning(), false, 'silent for a second: the stream is learnt again');
h.wheel(wheel(4, 1, 'WARNING'));
assert.strictEqual(v.warning(), true, 'a lateral warning');
h.wheel(wheel(5, 1));
assert.strictEqual(v.warning(), false, 'a fresh sample ends it');
h.markings(field(10, marks));
h.markings(field(11, { laneMarkingDisplayLeft: 1, laneMarkingColorLeft: 'EMPHASIZED', laneMarkingCharakterLeft: 0,
    laneMarkingDisplayRight: 0, laneMarkingColorRight: 0, laneMarkingCharakterRight: 0 }));
assert.strictEqual(v.warning(), true, 'an emphasized marking');
// An outage does not end a hold (review 1abdcaa): it runs out.
v.clear('markings');
assert.strictEqual(v.warning(), true, 'held through the outage');
now += DV.WARN_HOLD_MS;
assert.strictEqual(v.warning(), false, 'then expires');

// E2E counters (review 1abdcaa): UInt16, forward only, out-of-order
// notifications change nothing.
{
    let t = 0;
    const w = new DV.DrivingView030(() => t, null);
    w.enable(true);
    const hw = w.handlers();
    const wh = (counter, color) => hw.wheel(field(counter, { displayLateralWarning: 0, steeringWheelDisplay: 1,
        steeringWheelColor: color, steeringWheelAnimation: 0, handsOnSymbol: 0 }));
    wh(41, 1);
    t++; wh(42, 3);
    assert.strictEqual(w.warning(), true);
    t++; wh(41, 1);
    assert.strictEqual(w.warning(), true, 'an older clear does not end the gate');
    t++; wh(43, 1);
    assert.strictEqual(w.warning(), false, 'a newer clear does');
    t++; wh(42, 3);
    assert.strictEqual(w.warning(), false, 'an older warning does not reopen it');
    t++; wh(44, 1); wh(45, 3);
    w.clear('wheel');
    assert.strictEqual(w.warning(), true, 'provider gone: the hold stays');
    t++; wh(3, 1);
    assert.strictEqual(w.warning(), true, 'a relearnt counter behind the warning does not end it');
    t++; wh(46, 1);
    assert.strictEqual(w.warning(), false, 'a confirmed newer clear does');
    // Wrap-around, range, step bound.
    const hoo = (counter) => hw.hoo(field(counter, { displayHooSymbolPar: 'ACTIVE' }));
    t += 2000; hoo(65534); hoo(65535);
    assert.strictEqual(w.view(t).style, 'HOO');
    t += 600; hoo(0);
    t += 600;
    assert.strictEqual(w.view(t).style, 'HOO', '65535 → 0 is forward');
    t += 100; hoo(0 + DV.COUNTER_STEP + 1);
    t += 400;
    assert.strictEqual(w.view(t).style, undefined, 'a jump beyond the step renews nothing');
    for (const bad of [65536, -1, 1.5]) {
        t += 2000; hoo(bad); hoo(bad);
        assert.strictEqual(w.view(t).style, undefined, 'counter ' + bad);
    }
    t += 2000; hoo(500);
    assert.strictEqual(w.view(t).style, undefined, 'after a gap: learning');
    t += 100; hoo(501);
    assert.strictEqual(w.view(t).style, 'HOO', 'learnt again from the second forward sample');
}
// Review 6131bca: a frozen counter never renews, a late packet after a
// gap is no stream, a provider reset relearns.
{
    let t = 0;
    const w = new DV.DrivingView030(() => t, null);
    w.enable(true);
    const hw = w.handlers();
    const wh = (counter, color) => hw.wheel(field(counter, { displayLateralWarning: 0, steeringWheelDisplay: 1,
        steeringWheelColor: color, steeringWheelAnimation: 0, handsOnSymbol: 0 }));
    const hoo = (counter) => hw.hoo(field(counter, { displayHooSymbolPar: 'ACTIVE' }));
    // Frozen: the same counter every 100 ms over ten leases.
    for (t = 0; t <= 10000; t += 100) {
        wh(42, 3);
        hoo(42);
        assert(!w.warning() && w.view(t).style === undefined, 'frozen at ' + t);
    }
    assert.strictEqual(w.counts.accepted, 0);
    // Frozen after a trusted stream: the value expires and is never renewed.
    hoo(43);
    assert.strictEqual(w.view(t).style, 'HOO');
    for (let k = 0; k < 30; ++k) { t += 100; hoo(43); }
    assert.strictEqual(w.view(t).style, undefined, 'a frozen trusted counter expires');
    // Reordered after more than SEQ_GAP_MS: no hold from the late warning.
    t += 2000; wh(54, 1); wh(55, 3);
    assert.strictEqual(w.warning(), true);
    t += 1100; wh(54, 3);
    t += 901;
    assert.strictEqual(w.warning(), false, 'an old packet after a gap extends nothing');
    // A legitimate wrap.
    t += 50; wh(55, 1); wh(65535, 1);
    t += 2000; wh(65534, 1); t += 50; wh(65535, 3);
    assert.strictEqual(w.warning(), true);
    t += 50; wh(0, 1);
    assert.strictEqual(w.warning(), false, '65535 → 0 is forward');
    // A provider reset without an outage: the old watermark is 0, the
    // restarted provider counts 1000, 1001, ... (not ahead); taken over
    // after COUNTER_RELEARN forward samples, not before.
    const resets = [];
    for (let k = 0; k < DV.COUNTER_RELEARN; ++k) { t += 50; wh(1000 + k, 3); resets.push(w.warning()); }
    assert.deepStrictEqual(resets, [false, false, true], 'restarted provider taken over on its third sample');
    // Interleaved old-stream samples keep the new one from taking over.
    t += 50; wh(1003, 1);
    for (let k = 0; k < 6; ++k) { t += 50; if (k % 2) wh(1004 + k, 1); else wh(30000 + k, 3); }
    assert.strictEqual(w.warning(), false, 'two interleaved streams: the trusted one wins');
}

// A new generation ignores the old subscription's handlers.
const old = h;
v.enable(false);
assert.strictEqual(v.view(), null);
v.enable(true);
h = v.handlers();
old.hoo(field(50, { displayHooSymbolPar: 3 }));
assert.strictEqual(v.view().style, undefined, 'an old generation is ignored');
h.hoo(field(51, { displayHooSymbolPar: 3 }));
h.hoo(field(52, { displayHooSymbolPar: 3 }));
assert.strictEqual(v.view().style, 'HOO');

// Street: source-timed, STREET_MS cutoff.
const road = (ms, o) => Object.assign({ eventDataQualifier: 0, roadExtendedQualifier: 0, stdTimestamp: ts(ms),
    data: { egoVehicleLaneSegmentIndex: 0, laneSegments: [seg('MOTORWAY', 300)] } }, o);
h.street(road(50000));
assert.deepStrictEqual(v.view().street, { current: 17, next: null, distance: null });
h.street(road(50100, { eventDataQualifier: 'EVENT_DATA_NOT_AVAILABLE' }));
assert.strictEqual(v.view().street, undefined, 'not available: unknown');
// Only a confirmed normal road (review 1abdcaa: extended 255 with a
// motorway opened the lane layer).
for (const [i, o] of [{ roadExtendedQualifier: 255 }, { roadExtendedQualifier: 'SENSOR_BLOCKED' },
    { roadExtendedQualifier: undefined }, { eventDataQualifier: 1 }].entries()) {
    h.street(road(50110 + i, o));
    assert.strictEqual(v.view().street, undefined, JSON.stringify(o));
}
h.street(road(50150, { roadExtendedQualifier: 'NORMAL_OPERATION_MODE', eventDataQualifier: 'EVENT_DATA_AVAILABLE' }));
assert.strictEqual(v.view().street.current, 17);
h.street(road(50200));
now += DV.STREET_MS;
assert.strictEqual(v.view().street, undefined, 'hard cutoff');

// The raw log: on change only, LOG_LIMIT lines a kind a run.
const rawLines = () => notes.filter((n) => /^drivingview hoo raw/.test(n)).length;
const before = rawLines();
h.hoo(field(60, { displayHooSymbolPar: 3 }));
h.hoo(field(61, { displayHooSymbolPar: 3 }));
assert.strictEqual(rawLines(), before, 'unchanged raw values: no line');
for (let k = 0; k < 40; ++k) h.hoo(field(100 + k, { displayHooSymbolPar: k % 4 }));
assert.strictEqual(rawLines(), DV.LOG_LIMIT, 'bounded');
// A source silent for SILENT_MS after subscribing: logged once.
now += DV.SILENT_MS;
v.view();
v.view();
assert.strictEqual(notes.filter((n) => /drivingview: lca: nothing received/.test(n)).length, 0, 'lca did send');
assert.strictEqual(notes.filter((n) => /drivingview: arrows: nothing received/.test(n)).length, 0);
const fresh = new DV.DrivingView030(() => now, log);
fresh.enable(true);
now += DV.SILENT_MS;
fresh.view();
fresh.view();
assert.strictEqual(notes.filter((n) => /drivingview: street: nothing received/.test(n)).length, 1, 'silence once');
// The spacing of notifications, logged once a field.
assert(notes.some((n) => /drivingview: hoo arrives every \d+ ms/.test(n)), 'notification spacing');
// A street source faster than STREET_MIN_MS gives up for the run.
{
    let t = 0;
    const s = new DV.DrivingView030(() => t, log);
    s.enable(true);
    const hs = s.handlers();
    for (let k = 0; k <= DV.RATE_SAMPLES; ++k) { t += 100; hs.street(road(60000 + t)); }
    assert(s.streetOff && s.view().street === undefined, 'too frequent: off');
    hs.street(road(70000));
    assert.strictEqual(s.view().street, undefined);
}
// A rolling window (review 1abdcaa: the guard stopped for good after its
// first RATE_SAMPLES intervals).
{
    let t = 0;
    const s = new DV.DrivingView030(() => t, log);
    s.enable(true);
    const hs = s.handlers();
    for (let k = 0; k <= DV.RATE_SAMPLES; ++k) { t += 300; hs.street(road(61000 + k)); }
    assert(!s.streetOff, 'slow enough');
    for (let k = 0; k < 500 && !s.streetOff; ++k) { t += 10; s.handlers().street(road(62000 + k)); }
    assert(s.streetOff, 'a faster rate later trips it');
    // Time unsubscribed is no interval.
    const u = new DV.DrivingView030(() => t, log);
    u.enable(true);
    for (let k = 0; k < 15; ++k) { t += 100; u.handlers().street(road(63000 + k)); }
    u.enable(false);
    t += 60000;
    u.enable(true);
    for (let k = 0; k < 10; ++k) { t += 100; u.handlers().street(road(64000 + k)); }
    assert(u.streetOff, 'the long gap off does not hide the rate');
}

// The subscriptions: made while wanted, closed when not, events and
// notifiers only.
(async () => {
    const ctx = context();
    let t = 0;
    const src = new Sources030(ctx, () => {}, () => t);
    src.drivingView(true);
    await new Promise((r) => setTimeout(r, 10));
    const subs = ctx.calls.slice();
    assert.deepStrictEqual(subs.map((s) => s.iface + ':' + s.instance + ':' + Object.keys(s.fields).join(',')).sort(), [
        DV.IFACE.lca + ':1:assistedDrivingViewLcaInput',
        DV.IFACE.coordinated + ':1:displayArrows,displayHooSymbol,displayLaneMarkings,displaySteeringWheel',
        DV.IFACE.lateral + ':1:lateralFunctionInputAssistedDrivingView',
        DV.IFACE.road + ':1:roadSegmentUpdate'].sort());
    const manifest = require('../package/manifest.json');
    for (const s of subs) for (const f of Object.keys(s.fields)) {
        const g = manifest.proxies[s.iface];
        assert(g.broadcasts && g.broadcasts.includes(f) || g.attributes && g.attributes[f] === 's', s.iface + '.' + f);
        assert(!(s.opts && s.opts.pollMs), 'no polling');
    }
    src.drivingView(true);
    assert.strictEqual(ctx.calls.length, 4, 'no second subscription');
    // The warning's first sample ticks the HUD at once; others do not.
    let ticks = 0;
    src.changed = () => { ticks++; };
    const wheelOf = (counter, color) => field(counter, { displayLateralWarning: 0, steeringWheelDisplay: 1,
        steeringWheelColor: color, steeringWheelAnimation: 0, handsOnSymbol: 0 });
    ctx.emit('displaySteeringWheel', wheelOf(1, 1));
    assert.strictEqual(ticks, 0);
    ctx.emit('displaySteeringWheel', wheelOf(2, 3));
    assert.strictEqual(ticks, 1, 'the warning edge ticks at once');
    ctx.emit('displaySteeringWheel', wheelOf(3, 3));
    assert.strictEqual(ticks, 1, 'not every warning sample');
    t += DV.WARN_HOLD_MS;
    ctx.emit('displayHooSymbol', field(0, { displayHooSymbolPar: 3 }));
    ctx.emit('displayHooSymbol', field(1, { displayHooSymbolPar: 3 }));
    assert.strictEqual(src.view030.view().style, 'HOO');
    // A provider that goes away: unknown.
    subs.find((s) => s.iface === DV.IFACE.coordinated).opts.availability(false);
    assert.strictEqual(src.view030.view().style, undefined);
    src.drivingView(false);
    assert(subs.every((s) => s.closed), 'all closed');
    assert.strictEqual(src.view030.view(), null);
    // Too frequent a street source: its subscription goes, the rest stay.
    src.drivingView(true);
    await new Promise((r) => setTimeout(r, 10));
    const second = ctx.calls.slice(4);
    for (let k = 0; k <= DV.RATE_SAMPLES; ++k) { t += 50; ctx.emit('roadSegmentUpdate', road(80000 + t)); }
    src.drivingView(true);
    assert(second.find((s) => s.iface === DV.IFACE.road).closed && second.filter((s) => !s.closed).length === 3);
    src.drivingView(false);
    src.drivingView(true);
    await new Promise((r) => setTimeout(r, 10));
    assert(!ctx.calls.slice(8).some((s) => s.iface === DV.IFACE.road), 'not again this run');
    src.stop();
    assert(ctx.calls.every((s) => s.closed));
    // Recording road geometry and Road view: one roadSegmentUpdate
    // subscription between them (review 1abdcaa: two, both decoding).
    {
        const c2 = context();
        const s2 = new Sources030(c2, () => {}, () => t);
        const roads = () => c2.calls.filter((s) => s.iface === DV.IFACE.road && !s.closed);
        s2.drivingView(true);
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(roads().length, 1);
        s2.recordGeometry(true);
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(roads().length, 1, 'shared while recording');
        t += 100;
        c2.emit('roadSegmentUpdate', road(90000));
        assert.strictEqual(s2.view030.view().street.current, 17, 'the recorder feeds the street type');
        for (let k = 0; k <= DV.RATE_SAMPLES; ++k) { t += 50; c2.emit('roadSegmentUpdate', road(90100 + k)); }
        assert(s2.view030.streetOff && s2.view030.view().street === undefined, 'guard trips on the shared feed');
        assert.strictEqual(roads().length, 1, 'the recorder keeps its subscription');
        s2.recordGeometry(false);
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(roads().length, 0, 'tripped: no own subscription again');
        s2.stop();
        c2.cleanup();
    }
    ctx.cleanup();
    console.log('drivingview030 ok');
})().catch((e) => { console.error(e); process.exit(1); });
