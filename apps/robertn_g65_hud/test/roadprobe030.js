// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road probe: raw invalid masks, nested clothoid flags, the curvature
// the strict check discards, availability and timing, each as one
// "200000,K,P" curve16 record on a poll without a numeric sample.
const assert = require('assert');
const { Geometry } = require('../package/javascript/geometry030');
const { Sources030 } = require('../package/javascript/sources030');
const { decodeProbe, KINDS } = require('../package/javascript/roadprobe030');
const { replay } = require('../tools/replay-road');

let now = 0;
const watches = [];
const probe = new Geometry({ now: () => now, watch: (name, inst, fields, reset, periodic, up) => {
    watches.push({ name, inst, fields, reset, up });
    return () => {};
} });
assert.deepStrictEqual(watches.map((w) => w.name.split('.').pop()), ['RoadOutputAssistedDrivingView', 'DAADataServer',
    'LaneBoundaries', 'LaneBoundariesLegacy', 'LaneBoundariesLegacy2',
    // the recording's second part (test/roadrecord030.js)
    'MapApiLinksSD', 'MapApiLinksSDLow', 'TrafficSignDisplayControl', 'GapVehicleAhead', 'ObjectListSuAAR',
    'TrafficLightRecognitionFrontCameraLegacy', 'CurrentLinkInfo', 'MapData', 'LanePosition', 'CCP', 'Lanes', 'Positioning']);
assert.ok(watches.every((w) => w.inst === (/CurrentLinkInfo|MapData|Positioning$/.test(w.name) ? 'Main_Instance' : '1') && typeof w.up === 'function'));
assert.deepStrictEqual(Object.keys(watches[0].fields), ['roadSegmentUpdate', 'egoVehiclePositionUpdate']);

// Drain all due records; the strict measurement keeps rejecting (-2).
function drain() {
    const out = {};
    for (let n = 0; n < 60; n++) {
        const s = probe.snapshot().split(',').map(Number);
        if (s[0] !== 200000 || s[1] === 0) continue;
        const d = decodeProbe(s[0], s[1], s[2]);
        assert.ok(d, 'decodable ' + s);
        out[d.kind] = d.value;
    }
    return out;
}
// Nothing answered: the plain reading, as before.
assert.strictEqual(probe.snapshot(), '-5,-5,-5');

watches[0].up();
watches[1].up();
watches[2].up();
watches[3].reset('error');
watches[4].reset('down');
const q = { eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 0 };
const seg = { invalid_flags: 0, valid_length: 40, curvature: 0.002 };
// A lane-level mask with one bit set: strict check rejects (code 8),
// the probe still reports the mask and the curvature beneath it.
watches[1].fields.RoadModel({ ...q, egoLane: { invalidFlags: 4, centerLine: { numSegments: 1, segments: [seg] } },
    leftLane: { invalidFlags: 255 }, rightLane: { invalidFlags: 'x' } });
watches[1].fields.RoadModel({ ...q, egoLane: { invalidFlags: 6, centerLine: { numSegments: 1, segments: [seg] } },
    leftLane: { invalidFlags: 255 }, rightLane: { invalidFlags: 'x' } });
const edge = (flags, k) => ({ laneBoundaryInvalidFlags: flags, modelQualifier: 'LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED',
    parametersSegment1: { commonClothoidParametersInvalidFlags: 0, validLength: 30 },
    baseSegment1: { commonClothoidBaseInvalidFlags: 0, curvature: k } });
watches[2].fields.LaneBoundaries({ ...q, laneRecognitionFront: { laneRecognitionInvalidFlags: 0 },
    laneBoundaryFront: [edge(8, -0.001), edge(8, 0.5), edge(1, 0), null] });
watches[3].fields.LaneMarkingEGOLeftHandGeometry({ curvatureLaneMarkingEGOLeftHand: 32800, cHLLaneMarkingEGOLeftHandGeometry: 3 });
probe.scene({ scene: { extensions: [{ key: { id: 7 } }, { key: { id: 7 } }, { key: { id: 12 } }] } });
now = 100;
// Once a source answered, the first record is the probe version.
assert.strictEqual(probe.snapshot(), '200000,30,2');
const got = drain();
assert.strictEqual(got[1], 4 + 257 * 6, 'ego mask: AND 4, OR 6');
assert.strictEqual(got[2], 0, 'segment flags clear');
assert.strictEqual(got[3], 255 + 257 * 255, 'left lane unfilled');
assert.strictEqual(got[4], 256 + 257 * 256, 'non-integer mask');
assert.strictEqual(got[5], 8 + 257 * 8);
assert.strictEqual(got[7], 1 + 257);
assert.strictEqual(got[8], 256 + 257 * 256, 'missing entry');
assert.strictEqual(got[9], 256 + 257 * 256, 'a missing entry marks the nested flags unreadable');
assert.strictEqual(got[10], 0);
assert.strictEqual(got[11], 100200, 'RoadModel curvature beneath the lane mask');
assert.strictEqual(got[12], 99900, 'first usable boundary curvature');
assert.strictEqual(got[13], 1 | 1 << 2 | 1 << 4 | 3 << 6);
assert.strictEqual(got[14], 0);
assert.strictEqual(got[17], 1 | 1 << 2 | 1 << 4 | 3 << 6 | 2 << 8);
assert.strictEqual(got[24], 32800);
assert.strictEqual(got[25], 3 + 257 * 3);
assert.strictEqual(got[29], 3);
assert.strictEqual(got[16], undefined, 'no roadSegmentUpdate, no qualifier record');
// Distinct extension ids, each once; unchanged masks wait two minutes.
const all = [];
for (let n = 0; n < 40; n++) all.push(probe.snapshot());
assert.ok(!all.some((s) => s.startsWith('200000,28,')), 'ids already sent');
assert.ok(!all.some((s) => /^200000,(1|5),/.test(s)), 'unchanged masks stay quiet');
// Timing after a minute: count and the longest gap in 100 ms.
now = 60100;
watches[0].fields.egoVehiclePositionUpdate({});
now = 60200;
const timing = drain();
assert.strictEqual(timing[18], 0 * 100 + 99, 'roadSegmentUpdate: none, gap capped');
assert.strictEqual(timing[19], 2 * 100 + 99);
assert.strictEqual(timing[21], 1 * 100 + 99);
assert.strictEqual(Object.keys(KINDS).length, 30);
// Offline readers keep probe records out of the samples.
const log = ['G65 curve16 200000,30,1', 'G65 curve16 200000,1,1546', 'G65 curve16 -5,-2,-2'].join('\n');
const r = replay(log, () => {});
assert.strictEqual(r.probes['1 ' + KINDS[1]][1546], 1);
assert.strictEqual(r.curve[1].sample, undefined);
assert.strictEqual(r.curve[1].shape, 1);
probe.close();
console.log('PASS road probe: raw masks, nested flags, hidden curvature, availability, timing and extension ids');

// Regression (review of 1abdcaa): providers up, only probe-only feeds
// arriving (egoVehiclePositionUpdate, legacy, scene extensions). The
// primary readings are all -5, yet the due records must still go out;
// a subscribe call that threw shows as state 3 although the provider is up.
{
    let t = 0;
    const w = [], subs = [];
    const g = new Geometry({ now: () => t, subs, watch: (name, inst, h, reset, periodic, up) => {
        w.push({ name, h, up });
        return () => {};
    } });
    assert.strictEqual(g.snapshot(), '-5,-5,-5', 'nothing answered yet');
    w.forEach((x) => x.up());
    w[0].h.egoVehiclePositionUpdate({});
    w[3].h.LaneMarkingEGOLeftHandGeometry({ curvatureLaneMarkingEGOLeftHand: 25 });
    g.scene({ scene: { extensions: [{ key: { id: 123 } }] } });
    subs.push({ iface: 'de.bmw.environmentalmodel.LaneBoundariesLegacy2', failed: ['laneMarkingEgoLeftHandGeometry'] });
    const out = Array.from({ length: 50 }, () => { t += 200; return g.snapshot(); });
    assert.strictEqual(out[0], '200000,30,2', 'version first on an empty poll');
    const rec = (k) => out.find((s) => s.startsWith('200000,' + k + ','));
    assert.ok(rec(24) && rec(24).endsWith(',25'), 'legacy curvature');
    assert.ok(rec(28) && rec(28).endsWith(',123'), 'extension id');
    const states = +rec(17).split(',')[2];
    assert.strictEqual(states & 3, 1, 'RoadOutput up');
    assert.strictEqual((states >> 8) & 3, 3, 'Legacy2 up but subscribe failed: 3');
    assert.ok(out.includes('-5,-5,-5'), 'plain reading once nothing is due');
    // Numeric samples still come first, also with timing records due.
    t += 60000;
    w[1].h.RoadModel({ eventDataQualifier: 0, extendedQualifier: 0, egoLane: { invalidFlags: 0,
        centerLine: { numSegments: 1, segments: [{ invalid_flags: 0, valid_length: 20, curvature: 0.001 }] } } });
    assert.strictEqual(g.snapshot(), '-5,100100,-5', 'sample before due probe records');
    g.close();
    console.log('PASS road probe on empty polls and failed subscribe calls');
}
// Review 6131bca: through the real Sources030 recorder, whose subs an
// unwatch replaces (a new array), a failed subscribe call still shows.
{
    let t = 0;
    const owner = { now: () => t, subs: [], view030: { shared() {}, unshared() {} },
        watch(name, inst, h, reset, periodic, up) {
            up();
            this.subs = this.subs.concat([{ iface: name,
                failed: name.endsWith('Legacy2') ? ['laneMarkingEgoLeftHandGeometry'] : [] }]);
            return () => {};
        } };
    const g = new Geometry(Sources030.prototype.recorder.call(owner));
    owner.subs = owner.subs.filter(() => true);
    const rec = Array.from({ length: 50 }, () => { t += 200; return g.snapshot(); }).find((r) => r.startsWith('200000,17,'));
    assert.ok(rec, 'availability record');
    assert.strictEqual((+rec.split(',')[2] >> 8) & 3, 3, 'Legacy2 up but subscribe failed: 3 (live subs)');
    g.close();
    console.log('PASS road probe failed-subscribe state through Sources030.recorder');
}
