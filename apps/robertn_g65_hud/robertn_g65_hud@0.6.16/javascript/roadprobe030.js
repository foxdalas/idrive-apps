// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Road-geometry probe for the opt-in road recording (recordRoad only).
//
// Why: the drives on 0.2.3-0.2.6 logged RoadModel rejected at
// egoLane.invalidFlags (code 8), LaneBoundaries at laneBoundaryInvalidFlags
// (code 16) on all four front entries, and roadSegmentUpdate never
// delivered. Those codes say only "non-zero". In the 030 catalogue an
// invalidFlags UInt8 is a per-member bit mask (see TrajectoryInvalidFlags:
// 0 valid, one bit per member, 255 unfilled), so a set bit may belong to
// a member the curvature does not need. This probe records the raw masks,
// the nested clothoid flags, the curvature the strict check discards,
// qualifiers, availability and arrival timing of every road source.
//
// Output: one tagged curve16 record "200000,K,P" in place of a poll that
// has no numeric sample. The renderer accepts at most one curve16 line
// per 900 ms, so the probe adds no log lines. Fixed codes only: no
// coordinates, IDs or payloads. P is below 200000. Pairs are a + 257 * b,
// where 256 in a byte means "seen, but not an integer 0..255".
// 2: with the geo16 records of roadrecord030.js beside these.
const VERSION = 2;
// Sources, in this order, in the availability (K 17) and timing (K 18..23)
// records.
const SOURCES = ['roadSegmentUpdate', 'RoadModel', 'LaneBoundaries', 'egoVehiclePositionUpdate',
    'LaneBoundariesLegacy', 'LaneBoundariesLegacy2'];
// Interfaces in the availability record, two bits each: 0 nothing yet,
// 1 available, 2 unavailable, 3 subscription error.
const IFACES = ['RoadOutputAssistedDrivingView', 'DAADataServer', 'LaneBoundaries',
    'LaneBoundariesLegacy', 'LaneBoundariesLegacy2'];
// Enum names from the 030 catalogue, for bindings that deliver names.
const ENUMS = {
    EVENT_DATA_AVAILABLE: 0, EVENT_DATA_AVAILABLE_REDUCED: 1, EVENT_DATA_NOT_AVAILABLE: 2,
    EVENT_DATA_INVALID_OR_TIMEOUT: 255, NORMAL_OPERATION_MODE: 0, POWER_UP_OR_DOWN: 1,
    SENSOR_NOT_CALIBRATED: 2, SENSOR_BLOCKED: 3, SENSOR_MISALIGNED: 4, BAD_SENSOR_ENVIRONMENTAL_CONDITION: 5,
    REDUCED_FIELD_OF_VIEW: 6, INPUT_NOT_AVAILABLE: 7, INTERNAL_REASON: 8, EXTERNAL_DESTORTION: 9,
    BEGINNING_BLOCKAGE: 10, SELFTEST: 11, STANDBY: 12, EXTERNAL_FAILURE: 13,
    LANE_BOUNDARY_MODEL_AVAILABLE: 0, LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED: 1,
    LANE_BOUNDARY_MODEL_NOT_AVAILABLE: 2, SIGNAL_UNFILLED: 255
};
// Record kinds (K). Kind 0 stays the older field-code summary.
const KINDS = {
    1: 'RoadModel.egoLane.invalidFlags', 2: 'RoadModel.egoLane.segments[0].invalid_flags',
    3: 'RoadModel.leftLane.invalidFlags', 4: 'RoadModel.rightLane.invalidFlags',
    5: 'LaneBoundaries.front[0].laneBoundaryInvalidFlags', 6: 'LaneBoundaries.front[1].laneBoundaryInvalidFlags',
    7: 'LaneBoundaries.front[2].laneBoundaryInvalidFlags', 8: 'LaneBoundaries.front[3].laneBoundaryInvalidFlags',
    9: 'LaneBoundaries.front OR baseSegment1 flags + 257 * OR parametersSegment1 flags',
    10: 'LaneBoundaries.laneRecognitionFront.laneRecognitionInvalidFlags',
    11: 'RoadModel ego curvature, lane-level flags ignored (100000 + 1e5 k)',
    12: 'LaneBoundaries first usable front curvature, boundary-level flags ignored (100000 + 1e5 k)',
    13: 'LaneBoundaries.front[0..3].modelQualifier, 2 bits each (3 = other)',
    14: 'RoadModel eventDataQualifier + 257 * extendedQualifier',
    15: 'LaneBoundaries eventDataQualifier + 257 * extendedQualifier',
    16: 'roadSegmentUpdate eventDataQualifier + 257 * roadExtendedQualifier',
    17: 'availability, 2 bits per interface',
    18: 'timing roadSegmentUpdate', 19: 'timing RoadModel', 20: 'timing LaneBoundaries',
    21: 'timing egoVehiclePositionUpdate', 22: 'timing LaneBoundariesLegacy', 23: 'timing LaneBoundariesLegacy2',
    24: 'LaneBoundariesLegacy ego left curvature, raw UInt16', 25: 'LaneBoundariesLegacy ego left cHL',
    26: 'LaneBoundariesLegacy2 ego left coefficient2, raw UInt16', 27: 'LaneBoundariesLegacy2 ego left cHL',
    28: 'SichtAbsicht scene extension key id (each distinct id once)',
    29: 'SichtAbsicht largest extension count',
    30: 'probe version'
};
// Flag masks: AND + 257 * OR over the interval, so always-set bits and
// sometimes-set bits are both visible.
const FLAG_KINDS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 25, 27];
const VALUE_KINDS = [9, 13, 14, 15, 16, 17];
const FRESH_KINDS = [11, 12, 24, 26];
const QUIET_MS = 120000, TIMING_MS = 60000, MAX_IDS = 16;

const byte = (x) => Number.isInteger(x) && x >= 0 && x <= 255 ? x : 256;
const enumv = (x) => byte(typeof x === 'string' && Object.prototype.hasOwnProperty.call(ENUMS, x) ? ENUMS[x] : x);
const pair = (a, b) => a + 257 * b;
const curvature = (k) => Number.isFinite(k) && Math.abs(k) <= 1 ?
    Math.min(199999, Math.max(0, 100000 + Math.round(100000 * k))) : null;
const raw16 = (x) => Number.isInteger(x) && x >= 0 && x <= 65535 ? x : null;

class RoadProbe {
    constructor(now) {
        this.now = now;
        this.flags = {};
        this.values = {};
        this.fresh = {};
        this.sent = {};
        this.timing = SOURCES.map(() => ({ count: 0, last: null, gap: 0, since: now() }));
        this.states = IFACES.map(() => 0);
        this.ids = [];
        this.queue = [];
        this.extensions = null;
        this.order = [30].concat(VALUE_KINDS.filter((k) => k === 17), FLAG_KINDS, FRESH_KINDS,
            VALUE_KINDS.filter((k) => k !== 17), [18, 19, 20, 21, 22, 23, 28, 29]);
        this.cursor = 0;
        this.hello = true;
    }
    _flag(kind, x) {
        const f = this.flags[kind] || (this.flags[kind] = { and: 255, or: 0, valid: 0, bad: false });
        const b = byte(x);
        if (b === 256) f.bad = true;
        else { f.and &= b; f.or |= b; f.valid++; }
    }
    _arrive(i) {
        const t = this.timing[i], now = this.now();
        this.seen = true;
        if (t.last !== null) t.gap = Math.max(t.gap, now - t.last);
        else t.gap = Math.max(t.gap, now - t.since);
        t.last = now;
        t.count++;
    }
    // A failed subscribe call: availability alone does not mean subscribed.
    subscribeFailed(iface) {
        this.failed = this.failed || new Set();
        if (this.failed.has(iface)) return;
        this.failed.add(iface);
        this.state(iface, 3);
    }
    // Anything seen beyond the version: a state, an arrival or extensions.
    evidence() { return !!this.seen; }
    state(iface, code) {
        if (this.failed && this.failed.has(iface)) code = 3;
        this.states[iface] = code;
        if (code) this.seen = true;
        this.values[17] = this.states.reduce((n, s, i) => n | (s << (2 * i)), 0);
    }
    roadSegment(v) {
        this._arrive(0);
        if (v && typeof v === 'object') this.values[16] = pair(enumv(v.eventDataQualifier), enumv(v.roadExtendedQualifier));
    }
    position() { this._arrive(3); }
    roadModel(v) {
        this._arrive(1);
        if (!v || typeof v !== 'object') return;
        this.values[14] = pair(enumv(v.eventDataQualifier), enumv(v.extendedQualifier));
        const ego = v.egoLane || {};
        this._flag(1, ego.invalidFlags);
        this._flag(3, (v.leftLane || {}).invalidFlags);
        this._flag(4, (v.rightLane || {}).invalidFlags);
        const seg = ego.centerLine && Array.isArray(ego.centerLine.segments) && ego.centerLine.segments[0];
        if (!seg) return;
        this._flag(2, seg.invalid_flags);
        const k = seg.invalid_flags === 0 && seg.valid_length > 0 ? curvature(seg.curvature) : null;
        if (k !== null) this.fresh[11] = k;
    }
    laneBoundaries(v) {
        this._arrive(2);
        if (!v || typeof v !== 'object') return;
        this.values[15] = pair(enumv(v.eventDataQualifier), enumv(v.extendedQualifier));
        if (v.laneRecognitionFront) this._flag(10, v.laneRecognitionFront.laneRecognitionInvalidFlags);
        if (!Array.isArray(v.laneBoundaryFront)) return;
        let base = 0, params = 0, models = 0, k = null;
        v.laneBoundaryFront.slice(0, 4).forEach((edge, i) => {
            edge = edge || {};
            this._flag(5 + i, edge.laneBoundaryInvalidFlags);
            const p = edge.parametersSegment1 || {}, b = edge.baseSegment1 || {};
            base |= byte(b.commonClothoidBaseInvalidFlags);
            params |= byte(p.commonClothoidParametersInvalidFlags);
            const q = enumv(edge.modelQualifier);
            models |= (q <= 2 ? q : 3) << (2 * i);
            if (k === null && b.commonClothoidBaseInvalidFlags === 0 && p.validLength > 0 &&
                (p.commonClothoidParametersInvalidFlags == null || p.commonClothoidParametersInvalidFlags === 0))
                k = curvature(b.curvature);
        });
        // Accumulated until K 9 is sent: any bit seen on any entry.
        this.clothoid = this.clothoid || { base: 0, params: 0 };
        this.clothoid.base |= base;
        this.clothoid.params |= params;
        this.values[9] = pair(Math.min(this.clothoid.base, 256), Math.min(this.clothoid.params, 256));
        this.values[13] = models;
        if (k !== null) this.fresh[12] = k;
    }
    legacy(n, v) {
        this._arrive(4 + n);
        if (!v || typeof v !== 'object') return;
        const raw = n ? raw16(v.coefficient2LaneMarkingEgoLeftHand) : raw16(v.curvatureLaneMarkingEGOLeftHand);
        this._flag(n ? 27 : 25, n ? v.cHLLaneMarkingEgoLeftHandGometry : v.cHLLaneMarkingEGOLeftHandGeometry);
        if (raw !== null) this.fresh[n ? 26 : 24] = raw;
    }
    scene(v) {
        const s = v && v.scene !== undefined ? v.scene : v;
        const list = s && Array.isArray(s.extensions) ? s.extensions : null;
        if (!list) return;
        this.seen = true;
        this.extensions = Math.max(this.extensions || 0, Math.min(list.length, 199999));
        for (const e of list) {
            const id = e && e.key && e.key.id;
            if (this.ids.length >= MAX_IDS || !Number.isInteger(id) || this.ids.includes(id)) continue;
            this.ids.push(id);
            this.queue.push(Math.min(199999, Math.max(0, id)));
        }
    }
    // The payload of one kind if it is due, else null.
    _due(kind, now) {
        const sent = this.sent[kind];
        const quiet = (value) => !sent || sent.value !== value || now - sent.at >= QUIET_MS ? value : null;
        if (kind === 30) return this.hello ? VERSION : null;
        if (kind === 28) return this.queue.length ? this.queue[0] : null;
        if (kind === 29) return this.extensions === null ? null : quiet(this.extensions);
        if (kind >= 18 && kind <= 23) {
            const t = this.timing[kind - 18];
            if (now - t.since < TIMING_MS) return null;
            const gap = Math.max(t.gap, now - (t.last === null ? t.since : t.last));
            return Math.min(t.count, 1999) * 100 + Math.min(99, Math.round(gap / 100));
        }
        if (FRESH_KINDS.includes(kind)) return this.fresh[kind] === undefined ? null : this.fresh[kind];
        if (FLAG_KINDS.includes(kind)) {
            const f = this.flags[kind];
            if (!f || (!f.valid && !f.bad)) return null;
            return quiet(pair(f.valid ? f.and : 256, f.bad ? 256 : f.or));
        }
        return this.values[kind] === undefined ? null : quiet(this.values[kind]);
    }
    _sent(kind, value, now) {
        this.sent[kind] = { value, at: now };
        if (kind === 30) this.hello = false;
        else if (kind === 28) this.queue.shift();
        else if (kind === 29) this.extensions = null;
        else if (kind === 9) this.clothoid = null;
        else if (kind >= 18 && kind <= 23) this.timing[kind - 18] = { count: 0, last: this.timing[kind - 18].last, gap: 0, since: now };
        else if (FRESH_KINDS.includes(kind)) delete this.fresh[kind];
        else if (FLAG_KINDS.includes(kind)) delete this.flags[kind];
    }
    // The next due record, round robin, or null.
    next() {
        const now = this.now();
        for (let n = 0; n < this.order.length; n++) {
            const i = (this.cursor + n) % this.order.length, kind = this.order[i];
            const value = this._due(kind, now);
            if (value === null) continue;
            this.cursor = i + 1;
            this._sent(kind, value, now);
            return '200000,' + kind + ',' + value;
        }
        return null;
    }
}
// Offline: decode one "200000,K,P" record, or null.
function decodeProbe(a, k, p) {
    if (a !== 200000 || !KINDS[k] || !Number.isInteger(p) || p < 0 || p > 199999) return null;
    return { kind: k, name: KINDS[k], value: p };
}
module.exports = { RoadProbe, decodeProbe, KINDS, SOURCES, IFACES, VERSION };
