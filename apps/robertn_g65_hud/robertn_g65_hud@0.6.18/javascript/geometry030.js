// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const { RoadProbe } = require('./roadprobe030');
const { RoadRecord, IFACE: REC, EVENT: REC_EVENT } = require('./roadrecord030');
const { IFACE: MAP, EVENT: MAP_EVENT } = require('./maproad030');
const { flags, linesOf, beside, absent, RAD, REACH } = require('./lines030');
// Read-only observations. Only a wholly valid clothoid (inspect below)
// bends the 3D road (scene3d/bend.js), and only a line the camera sees
// is painted on it (lines030.js); nothing else is drawn from here.
const feeds = [
    ['de.bmw.dass.pad.communication.RoadOutputAssistedDrivingView','roadSegmentUpdate'],
    ['de.bmw.environmentalmodel.DAADataServer','RoadModel'],
    ['de.bmw.environmentalmodel.LaneBoundaries','LaneBoundaries']
];
// Fixed field codes only. No raw bus payload, object IDs or coordinates.
const reasons = ['ok','eventDataQualifier','extendedQualifier','data','egoVehicleLaneSegmentIndex',
    'laneSegments','centerline','egoLane','egoLane.invalidFlags','centerLine','numSegments',
    'segments','invalid_flags','valid_length','laneBoundaryFront','front.empty','laneBoundaryInvalidFlags',
    'parametersSegment1','commonClothoidParametersInvalidFlags','validLength','baseSegment1',
    'commonClothoidBaseInvalidFlags','curvature.missing','curvature.type','curvature.range'];
// A sample is taken only from a valid message: the event qualifier
// EVENT_DATA_AVAILABLE (0), the extended one NORMAL_OPERATION_MODE (0), and
// in every invalid-flags mask on the way to the curvature the bits of the
// members read (lines030.js: one bit a Float member, those beyond set).
// EVENT_DATA_AVAILABLE_REDUCED (1) is rejected: the provider itself calls
// the data degraded, and nothing says which member is. A rejection
// carries the field's code and the raw value found there (`value`), for
// the log (RejectLog below).
const AVAILABLE = [0, 'EVENT_DATA_AVAILABLE'], NORMAL = [0, 'NORMAL_OPERATION_MODE'];
const MODEL_OK = [0, 'LANE_BOUNDARY_MODEL_AVAILABLE'];
// Bounds of a drawable clothoid: curvature 1/m, its change 1/m², heading
// rad, length m. Beyond them a member is left out (change, heading) or
// the sample gives no shape (length).
const SHAPE = { change: 0.01, heading: 0.35, minLength: 1, maxLength: 1000 };
const fin = (x, most) => Number.isFinite(x) && Math.abs(x) <= most ? x : null;
// The clothoid the 3D road bends by: { k, c, heading, length, offset },
// members the message does not carry validly null (c: 0).
function shapeOf(k, change, heading, length, point) {
    if (!Number.isFinite(k) || Math.abs(k) > 1) return null;
    if (!Number.isFinite(length) || length < SHAPE.minLength || length > SHAPE.maxLength) return null;
    const p = point && flags.pair(point.commonPoint2DInvalidFlags) ? point : null;
    return { k, c: fin(change, SHAPE.change) || 0, heading: fin(heading, SHAPE.heading), length,
        offset: p ? fin(p.y, 20) : null };
}
function inspect(index, v) {
    const reject = (code, value) => ({k:code<=2 ? -3 : -2, code, value});
    if (!v || typeof v !== 'object') return {k:-4};
    const q = index === 0 ? v.roadExtendedQualifier : v.extendedQualifier;
    if (!AVAILABLE.includes(v.eventDataQualifier)) return reject(1, v.eventDataQualifier);
    if (!NORMAL.includes(q)) return reject(2, q);
    function sample(k) {
        if (k == null) return reject(22);
        if (!Number.isFinite(k)) return reject(23);
        if (Math.abs(k)>1) return reject(24);
        return {k:100000+Math.round(100000*k)};
    }
    if (index === 0) {
        const d = v.data;
        if (!d) return reject(3);
        if (!Number.isInteger(d.egoVehicleLaneSegmentIndex)) return reject(4);
        const lane = Array.isArray(d.laneSegments) && d.laneSegments[d.egoVehicleLaneSegmentIndex];
        if (!lane) return reject(5);
        const point = Array.isArray(lane.centerline) && lane.centerline[0];
        if (!point) return reject(6);
        if (!point.curvature || typeof point.curvature !== 'object') return reject(22);
        return sample(point.curvature.mean);
    }
    if (index === 1) {
        if (!v.egoLane) return reject(7);
        if (!flags.pair(v.egoLane.invalidFlags)) return reject(8, v.egoLane.invalidFlags);
        const line = v.egoLane.centerLine;
        if (!line) return reject(9);
        if (!Number.isInteger(line.numSegments) || line.numSegments<1 || line.numSegments>5) return reject(10, line.numSegments);
        const seg = Array.isArray(line.segments) && line.segments[0];
        if (!seg) return reject(11);
        if (!flags.segment(seg.invalid_flags)) return reject(12, seg.invalid_flags);
        if (!Number.isFinite(seg.valid_length) || seg.valid_length<=0) return reject(13);
        const result = sample(seg.curvature);
        if (!result.code) result.shape = shapeOf(seg.curvature, seg.curvature_change, seg.angle, seg.valid_length, line.startPoint);
        return result;
    }
    if (!Array.isArray(v.laneBoundaryFront)) return reject(14);
    // Inspect each of the four 030 entries. An invalid first base must
    // not mask a later usable boundary. Report the furthest valid step.
    let code = 15, value, first = null;
    const edges = [], seen = [];
    const worse = (c, x) => { if (c > code) { code = c; value = x; } };
    v.laneBoundaryFront.slice(0,4).forEach((edge, i) => {
        const params = edge && edge.parametersSegment1, base = edge && edge.baseSegment1;
        if (!edge || !flags.line(edge.laneBoundaryInvalidFlags)) worse(16, edge ? edge.laneBoundaryInvalidFlags : undefined);
        else if (absent(edge.laneBoundaryInvalidFlags, edge.existenceProbability)) worse(23, 0);
        else if (!params) worse(17);
        else if (params.commonClothoidParametersInvalidFlags != null &&
                 !flags.pair(params.commonClothoidParametersInvalidFlags)) worse(18, params.commonClothoidParametersInvalidFlags);
        else if (!Number.isFinite(params.validLength) || params.validLength<=0 || params.validLength>SHAPE.maxLength) worse(19);
        else if (!base) worse(20);
        else if (!flags.pair(base.commonClothoidBaseInvalidFlags)) worse(21, base.commonClothoidBaseInvalidFlags);
        else {
            const result = sample(base.curvature);
            if (result.code) return worse(result.code);
            if (!first) first = result;
            // A line only from a boundary whose own model qualifier and
            // parameter mask say available outright, and whose start point
            // (valid, near the ego) says where it runs.
            const pt = edge.pointSegment1, x = pt && flags.pair(pt.commonPoint2DInvalidFlags) ? fin(pt.x, REACH) : null;
            const y = x === null ? null : fin(pt.y, REACH);
            if (y === null || !MODEL_OK.includes(edge.modelQualifier) || !flags.pair(params.commonClothoidParametersInvalidFlags)) return;
            // Its angle is in degrees; without one it starts beside the ego or is no line.
            const angle = Number.isFinite(base.angle) ? fin(base.angle * RAD, SHAPE.heading) : null;
            if (angle === null && x !== 0) return;
            const at = beside(x, y, angle || 0, base.curvature);
            if (!at.y) return;
            seen.push({ i, y: at.y, length: params.validLength });
            const s = shapeOf(base.curvature, params.curvatureChange, angle === null ? null : at.heading, params.validLength, null);
            if (s) edges.push({ y: at.y, s });
        }
    });
    if (!first) return reject(code, value);
    first.lines = linesOf(v, seen);
    const pair = egoPair(edges);
    if (pair.shape) first.shape = pair.shape;
    else first.why = pair.why;
    return first;
}
// The ego lane's shape from LaneBoundaries: its two boundaries only, and
// only while they agree. The entries carry no lane assignment, only where
// each starts beside the ego (pointSegment1.y): the nearest one on each
// side is the ego lane's, if the two are a lane apart. A boundary of
// another lane, a lone one, or two that bend differently (a split, an
// exit, a misdetection) give no shape: their mean would be a road that is
// not there, and two opposite curves would cancel to a straight one: so
// besides the tolerance, the two may not bend opposite ways once either
// is above the noise floor (0.0003 1/m, a radius under 3.3 km; below it
// both are straight within what a camera resolves and the sign is noise).
// Each must carry a valid heading as well: a boundary without one cannot
// be checked against the other.
const PAIR = { minWidth: 2, maxWidth: 6, curvature: 0.0015, noise: 0.0003, heading: 0.035 };
function egoPair(edges) {
    const side = (sign) => edges.filter((e) => e.y * sign > 0).sort((a, b) => Math.abs(a.y) - Math.abs(b.y))[0];
    const a = side(1), b = side(-1);
    if (!a || !b) return { why: 'no boundary on both sides of the ego' };
    const width = a.y - b.y;
    if (width < PAIR.minWidth || width > PAIR.maxWidth) return { why: 'the nearest boundaries are no lane apart' };
    if (Math.abs(a.s.k - b.s.k) > PAIR.curvature) return { why: 'the ego boundaries disagree in curvature' };
    if (a.s.k * b.s.k < 0 && Math.max(Math.abs(a.s.k), Math.abs(b.s.k)) > PAIR.noise) return { why: 'the ego boundaries bend opposite ways' };
    if (a.s.heading === null || b.s.heading === null) return { why: 'an ego boundary has no valid heading' };
    if (Math.abs(a.s.heading - b.s.heading) > PAIR.heading) return { why: 'the ego boundaries disagree in heading' };
    return { shape: { k: (a.s.k + b.s.k) / 2, c: (a.s.c + b.s.c) / 2, heading: (a.s.heading + b.s.heading) / 2,
        length: Math.min(a.s.length, b.s.length), offset: (a.y + b.y) / 2 } };
}
// A source's own progression, so that only a new measurement renews a
// shape: RoadModel's StdTimestamp (seconds, nanoseconds; not with
// sync_state INVALID), LaneBoundaries' E2E counter (UInt16, wraps) with
// its UInt32 timestamp. Events are unreliable (UDP), and a provider or
// the binding may deliver cached messages again, singly or in a loop.
//
// Within an epoch a message is new only when it is a step ahead of the
// highest stamp taken (a timestamp by up to STAMP_STEP_MS; a counter by 1
// to COUNTER_STEP with its timestamp ahead too): never anything at or
// below that mark. The same stamp again renews nothing, however often it
// arrives; an older one is ignored. Every stamp seen is remembered (the
// last HISTORY of them, across epochs and outages): one that comes again
// is a replay, never a step of anything, and it ends a run of candidates.
//
// A new epoch needs evidence of a restart and a run of forward steps of
// unseen stamps with nothing else between them:
//  - after an outage (the provider gone, SEQ_GAP_MS without a message, or
//    the very first message): two messages when the stream goes on ahead
//    of the old mark, RELEARN when it starts below it;
//  - without an outage, on a jump well beyond reordering (a timestamp
//    more than BACK_MS back, a counter more than BACK_COUNT back with its
//    timestamp back, any stamp ahead by more than a step) or a changed
//    sync_state: RELEARN messages;
//  - a little below the mark with no such evidence is reordering or a
//    replay, never a restart: nothing takes over, and the road stays
//    straight until the stream passes the mark or one of the above shows.
// A replay of a cache older than both BACK_MS and the history can still
// pass as a restart, once per message; nothing in the data tells the two
// apart. The mark and the history live apart from the shape, so they
// outlast its expiry.
const STAMP_STEP_MS = 2000, COUNTER_MOD = 65536, COUNTER_STEP = 256, STAMP_MOD = 4294967296, SEQ_GAP_MS = 1000, RELEARN = 3;
const BACK_MS = 10000, BACK_COUNT = 1024, HISTORY = 1024;
const SYNC_INVALID = [255, 'KSTDTIMESTAMPSYNCSTATE_INVALID'];
const whole = (x, most) => Number.isInteger(x) && x >= 0 && x <= most;
function stampOf(index, v) {
    if (!v || typeof v !== 'object') return null;
    if (index === 1) {
        const t = v.timestamp;
        if (!t || typeof t !== 'object' || !whole(t.seconds, STAMP_MOD - 1) || !whole(t.nanoseconds, 999999999) ||
            SYNC_INVALID.includes(t.sync_state)) return null;
        return { t: t.seconds * 1000 + t.nanoseconds / 1000000, s: t.sync_state };
    }
    if (index === 2) return whole(v.counter, COUNTER_MOD - 1) && whole(v.timestamp, STAMP_MOD - 1) ? { c: v.counter, t: v.timestamp } : null;
    return null;
}
// Strictly later by the stamp's own order.
function newer(a, base) {
    if (a.c === undefined) return a.t > base.t;
    const dt = (a.t - base.t + STAMP_MOD) % STAMP_MOD;
    return dt >= 1 && dt < STAMP_MOD / 2;
}
// One step of a running stream after `base`.
function ahead(a, base) {
    if (!newer(a, base)) return false;
    if (a.c === undefined) return a.t - base.t <= STAMP_STEP_MS;
    const dc = (a.c - base.c + COUNTER_MOD) % COUNTER_MOD;
    return dc >= 1 && dc <= COUNTER_STEP;
}
const same = (a, b) => a.c === b.c && a.t === b.t;
// Not a step, and not reordering either: restart evidence without an outage.
function jumped(a, hi) {
    if (newer(a, hi)) return true;
    if (a.c === undefined) return a.s !== hi.s || hi.t - a.t > BACK_MS;
    // How far the counter went back, modulo its wrap: past half the range
    // it went forward (101 after 100 is 65535 "back"), which is no jump.
    const back = (hi.c - a.c + COUNTER_MOD) % COUNTER_MOD;
    return a.t !== hi.t && back > BACK_COUNT && back < COUNTER_MOD / 2;
}
// The history remembers measurements by their timestamp alone: a message
// re-sent under a newer counter (after a gap too) is the same measurement
// and stays a replay. The counter still decides steps and repeats. A real
// restart that reuses a remembered timestamp waits for a fresh one.
const idOf = (k) => String(k.t);
class Progress {
    constructor() {
        this.hi = null;          // the highest stamp taken in this epoch
        this.open = true;        // an outage: no epoch is trusted yet
        this.seen = null;
        this.cand = null;        // { key, n, need }: a run towards a new epoch
        this.ids = new Set();
        this.order = [];
    }
    // The provider went away: an outage, whenever the next message comes.
    gap() { this.open = true; this.cand = null; this.seen = null; }
    _remember(id) {
        this.ids.add(id);
        this.order.push(id);
        if (this.order.length > HISTORY) this.ids.delete(this.order.shift());
    }
    // 'new', 'dup', 'old', 'learn' (no trusted epoch yet) or 'none' (no stamp).
    step(key, now) {
        if (!key) return 'none';
        if (this.seen !== null && (now < this.seen || now - this.seen >= SEQ_GAP_MS)) { this.open = true; this.cand = null; }
        this.seen = now;
        const hi = this.hi, id = idOf(key), wait = this.open ? 'learn' : 'old';
        // Seen before: a repeat or a replay. It is no step of anything,
        // and unless it only repeats the last message it ends a run.
        if (this.ids.has(id)) {
            if (this.cand && same(key, this.cand.key)) return 'dup';
            this.cand = null;
            return hi && same(key, hi) ? 'dup' : wait;
        }
        this._remember(id);
        if (!this.open && ahead(key, hi)) {
            this.hi = key;
            this.cand = null;
            return 'new';
        }
        const c = this.cand;
        if (c && ahead(key, c.key)) { c.n++; c.key = key; }
        else if (this.open) this.cand = { key, n: 1, need: !hi || newer(key, hi) ? 2 : RELEARN };
        else if (jumped(key, hi)) this.cand = { key, n: 1, need: RELEARN };
        else { this.cand = null; return 'old'; }
        if (this.cand.n < this.cand.need) return wait;
        this.hi = key;
        this.open = false;
        this.cand = null;
        return 'new';
    }
}
// What a message carried where the check looks, for the log: qualifiers
// and masks only, each a small integer, an enum name or '?'. No
// coordinates, IDs or payloads.
function raw(x) {
    if (x === undefined || x === null) return '-';
    if (Number.isInteger(x) && x >= 0 && x <= 65535) return String(x);
    return typeof x === 'string' && /^[A-Z0-9_]{1,48}$/.test(x) ? x : '?';
}
function describe(index, v) {
    if (!v || typeof v !== 'object') return 'no object';
    const head = 'event=' + raw(v.eventDataQualifier) + ' extended=' + raw(index === 0 ? v.roadExtendedQualifier : v.extendedQualifier);
    if (index === 1) {
        const lane = (l) => raw(l && l.invalidFlags), ego = v.egoLane || {}, line = ego.centerLine || {};
        const segs = Array.isArray(line.segments) ? line.segments.slice(0, 5).map((s) => raw(s && s.invalid_flags)).join('/') : '-';
        return head + ' egoLane.invalidFlags=' + lane(v.egoLane) + ' left=' + lane(v.leftLane) + ' right=' + lane(v.rightLane) +
            ' numSegments=' + raw(line.numSegments) + ' segments.invalid_flags=' + segs +
            ' startPoint=' + raw(line.startPoint && line.startPoint.commonPoint2DInvalidFlags) +
            ' sync_state=' + raw(v.timestamp && v.timestamp.sync_state);
    }
    if (index === 2) {
        const list = Array.isArray(v.laneBoundaryFront) ? v.laneBoundaryFront.slice(0, 4) : [];
        const each = (f) => list.length ? list.map((e) => raw(f(e || {}))).join('/') : '-';
        return head + ' laneBoundaryInvalidFlags=' + each((e) => e.laneBoundaryInvalidFlags) +
            ' modelQualifier=' + each((e) => e.modelQualifier) +
            ' base=' + each((e) => (e.baseSegment1 || {}).commonClothoidBaseInvalidFlags) +
            ' parameters=' + each((e) => (e.parametersSegment1 || {}).commonClothoidParametersInvalidFlags) +
            ' point=' + each((e) => (e.pointSegment1 || {}).commonPoint2DInvalidFlags) +
            ' recognition=' + raw((v.laneRecognitionFront || {}).laneRecognitionInvalidFlags);
    }
    return head;
}
// Which field stopped a message and what it and its neighbours held, in
// the app log, so a drive shows what the car really sends:
//   road geometry RoadModel rejected at egoLane.invalidFlags=4: event=0 …
//   road geometry RoadModel accepted: event=0 …
//   road geometry RoadModel valid but not taken (the same timestamp again): event=0 …
// A line when a source's picture changes, at most one per source in
// LOG_MS, an unchanged one again after LOG_REPEAT_MS, LOG_LINES a run.
const LOG_MS = 10000, LOG_REPEAT_MS = 300000, LOG_LINES = 60;
const STALE = { dup: 'the same timestamp again', old: 'out of order, or the sequence went back', none: 'no usable timestamp' };
class RejectLog {
    constructor(now, log) {
        this.now = now;
        this.log = log || null;
        this.last = [];
        this.lines = 0;
    }
    // seq: the source's progression for this message (Progress.step).
    note(index, v, result, seq) {
        // A sequence being learnt is over in a message or two: not a picture.
        if (!this.log || this.lines >= LOG_LINES || (result.shape && seq === 'learn')) return;
        const now = this.now(), last = this.last[index];
        if (last && now - last.at < LOG_MS) return;
        // Cheap first: the same verdict at the same field with the same
        // value is the same picture until the repeat is due.
        const verdict = result.code ? result.code + ':' + raw(result.value) : result.shape ? 'shape:' + seq :
            result.k === -4 ? 'none' : 'sample:' + (result.why || '');
        if (last && last.verdict === verdict && now - last.at < LOG_REPEAT_MS) return;
        const text = describe(index, v);
        if (last && last.verdict === verdict && last.text === text && now - last.at < LOG_REPEAT_MS) return;
        this.last[index] = { at: now, verdict, text };
        this.lines++;
        const name = feeds[index][1];
        const what = result.code ? 'rejected at ' + reasons[result.code] + (result.value === undefined ? '' : '=' + raw(result.value)) :
            result.shape ? (seq === 'new' ? 'accepted' : 'valid but not taken (' + STALE[seq] + ')') :
            result.k === -4 ? 'unreadable' : 'no drawable shape (' + (result.why || 'its clothoid is out of bounds') + ')';
        this.log.info('road geometry ' + name + ' ' + what + ': ' + text + (this.lines === LOG_LINES ? ' (last line this run)' : ''));
    }
}
// The freshest drawable shape of the two clothoid sources: the mean of
// the ego lane's lines from LaneBoundaries first, whose lines the scene
// paints, RoadModel's ego centre line while that gives none; and the lines
// of the newest message.
const SHAPE_FRESH_MS = 400;
class Shapes {
    constructor(now, log) {
        this.now = now;
        this.rejects = new RejectLog(now, log);
        this.held = [];
        this.seen = null;
        this.progress = [null, new Progress(), new Progress()];
    }
    // One message of source `index` with its verdict. Returns whether it
    // renewed the shape: only a valid message that is new by the source's
    // own timestamp does, stamped with its arrival. A valid one that is
    // not new (repeated, older, unstamped, still being learnt) changes
    // nothing: what is held runs out by its own age. An invalid message
    // withdraws the shape unless it is itself a repeat or an old one.
    take(index, v, result) {
        if (index === 0) { this.rejects.note(index, v, result, 'new'); return false; }
        const now = this.now(), seq = this.progress[index].step(stampOf(index, v), now);
        // A repeat or a late message beside a live stream is no news for the log.
        const held = this.held[index], live = !!(held && now >= held.at && now - held.at < SHAPE_FRESH_MS);
        if (!(result.shape && seq !== 'new' && live)) this.rejects.note(index, v, result, seq);
        if (index === 2 && seq === 'new' && result.lines) this.seen = Object.assign({ at: now }, result.lines);
        if (result.shape) {
            if (seq !== 'new') return false;
            this.held[index] = Object.assign({ at: this.now(), source: index }, result.shape);
            return true;
        }
        if (seq !== 'dup' && seq !== 'old') this.held[index] = null;
        return false;
    }
    // The provider went away: nothing held, its sequence learnt again.
    lost(index) {
        this.held[index] = null;
        if (index === 2) this.seen = null;
        if (this.progress[index]) this.progress[index].gap();
    }
    // The lines of the newest message that had any, with its arrival:
    // { at, left, right, nextLeft, nextRight } (lines030.js), or null.
    lines() { return this.seen; }
    // { k, c, heading, length, offset, at, source } or null.
    shape() {
        const now = this.now();
        for (const i of [2, 1]) {
            const s = this.held[i];
            if (s && now >= s.at && now - s.at < SHAPE_FRESH_MS) return s;
        }
        return null;
    }
}
function measure(index,v) { return inspect(index,v).k; }
// Extra probe feeds (roadprobe030.js): availability index, interface,
// event and probe handler. They never feed the measurement.
const legacy = [
    [3,'de.bmw.environmentalmodel.LaneBoundariesLegacy','LaneMarkingEGOLeftHandGeometry',0],
    [4,'de.bmw.environmentalmodel.LaneBoundariesLegacy2','laneMarkingEgoLeftHandGeometry',1]
];
class Geometry {
    constructor(owner) {
        this.owner = owner;
        this.now = owner.now;
        this.values = [];
        this.samples = 0;
        this.shapes = new Shapes(this.now, owner.log);
        const probe = this.probe = new RoadProbe(this.now);
        // The second part of the recording (roadrecord030.js, geo16).
        const record = this.record = new RoadRecord({now:this.now,speed:owner.speed,subs:()=>owner.subs,turning:owner.turning,shown:owner.shown,load:owner.load,route:owner.route,call:owner.call,log:owner.logTrouble});
        const map = record.map, mapOffers = record.mapOffers;
        const observe = [(v)=>{ probe.roadSegment(v); record.road.arrive(0); },
            (v)=>{ probe.roadModel(v); record.roadModel(v); },
            (v)=>{ probe.laneBoundaries(v); record.laneBoundaries(v); }];
        // reset('error') is a failed subscription, any other reset the
        // provider going away.
        const state = (i) => [(why)=>probe.state(i,why==='error' ? 3 : 2),()=>probe.state(i,1)];
        this.stop = feeds.map(([name,field],i) => {
            const [down,up] = state(i);
            const hooks = {[field]:(v) => {
                const result = inspect(i,v);
                this.values[i] = {at:this.now(),k:result.k,code:result.code};
                this.shapes.take(i,v,result);
                observe[i](v);
            }};
            // Same eventgroup as roadSegmentUpdate: does the producer send anything?
            if (i === 0) hooks.egoVehiclePositionUpdate = () => { probe.position(); record.road.arrive(1); };
            // On RoadModel's connection: what kind of lanes the car sees beside it.
            if (i === 1) hooks[MAP_EVENT.sides] = (v) => map.sides(v);
            return owner.watch(name,'1',hooks,(why)=>{ this.values[i]={at:this.now(),k:-4}; this.shapes.lost(i); down(why);
                if (i === 1) map.lost('sides');
                if (i < 2 && why !== 'error') (i ? mapOffers.sides : record.road.offer).down(); },true,
            () => { up(); if (i < 2) (i ? mapOffers.sides : record.road.offer).up(); });
        }).concat(legacy.map(([i,name,field,n]) => {
            const [down,up] = state(i);
            const hooks = {[field]:(v)=>{ probe.legacy(n,v); if (!n) record.pairs.take(0,v); }};
            // Legacy's right boundary, on the same subscription as its left.
            // And the type of both lines, to compare LaneBoundaries' with.
            if (!n) {
                hooks[REC_EVENT.legacy[1]] = (v) => record.pairs.take(1,v);
                REC_EVENT.property.forEach((event, side) => { hooks[event] = (v) => record.clothoids.property(side,v); });
            }
            return owner.watch(name,'1',hooks,down,true,up);
        }),REC.maps.map((name,n) => {
            // The map's link frames: watched until the recorder drops them.
            const m = record.maps[n];
            const stop = owner.watch(name,'1',{[REC_EVENT.map]:(v)=>m.frame(v)},(why)=>{ if (why !== 'error') m.offer.down(); },true,()=>m.offer.up());
            m.drop = stop;
            return stop;
        }),[owner.watch(REC.sign,'1',{[REC_EVENT.sign]:(v)=>record.sign.feed(v)},
            (why)=>{ record.sign.lost(); if (why !== 'error') record.sign.offer.down(); },true,()=>record.sign.offer.up()),
        owner.watch(REC.front,'1',REC_EVENT.front.reduce((h,event,i)=>Object.assign(h,{[event]:(v)=>record.front.take(i,v)}),{}),
            (why)=>{ record.front.lost(); if (why !== 'error') record.front.offer.down(); },true,()=>record.front.offer.up()),
        ...[['objects',record.objects],['lights',record.lights]].map(([what,part]) => {
            const stop = owner.watch(REC[what],'1',{[REC_EVENT[what]]:(v)=>part.take(v)},
                (why)=>{ part.lost(); if (why !== 'error') part.offer.down(); },true,()=>part.offer.up());
            // The object list drops itself when it comes too fast.
            part.drop = stop;
            return stop;
        }),
        // The map's and the camera's other sources (maproad030.js).
        ...[['link','Main_Instance',[(v)=>map.currentLink(v)],[0]],['path','Main_Instance',[(v)=>map.mpp(v)],[1]],
            ['position','1',[(v)=>map.position(v)],[4]],['ccp','1',MAP_EVENT.ccp.map((_,i)=>(v)=>map.place(i,v)),[6]],
            ['lanes','1',[(v)=>map.lanes(v)],[7]]].map(([what,instance,take,parts]) => {
            const stop = owner.watch(MAP[what],instance,[].concat(MAP_EVENT[what]).reduce((h,event,i)=>Object.assign(h,{[event]:take[i]}),{}),
                (why)=>{ map.lost(what); if (why !== 'error') mapOffers[what].down(); },true,()=>mapOffers[what].up());
            parts.forEach((n)=>{ map.parts[n].drop = stop; });
            return stop;
        }),
        owner.watch(MAP.match,'Main_Instance',{[MAP_EVENT.match]:(v)=>map.match(v)},()=>{ map.matched = -1; },true,()=>{}),
        ()=>map.close()]);
    }
    // Subscribe calls that threw (kit/signals.js res.failed), per interface.
    _failures() {
        const subs = Array.isArray(this.owner.subs) ? this.owner.subs : [];
        feeds.map(([name])=>name).concat(legacy.map(([,name])=>name)).forEach((name,i) => {
            if (subs.some((s)=>s && s.iface===name && Array.isArray(s.failed) && s.failed.some((f)=>f !== MAP_EVENT.sides)))
                this.probe.subscribeFailed(i);
        });
    }
    // The drawable road shape for the 3D scene (Shapes.shape).
    shape() { return this.shapes.shape(); }
    lines() { return this.shapes.lines(); }
    // SichtAbsicht scene, passed in by the Road view subscription.
    scene(v, why) { this.probe.scene(v); this.record.clothoids.lanes(v); this.record.front.scene(v); this.record.objects.scene(v); this.record.rest.scene(v, why); }
    // The GNSS heading the app watches anyway, for the turning beside a
    // Legacy pair; null when the fix went.
    heading(h) { if (h === null) this.record.turning.lost(); else this.record.turning.heading(h); }
    // One geo16 record for this heartbeat, or null.
    geo() { return this.record.next(); }
    snapshot() {
        const now = this.now();
        const readings = feeds.map((_,i) => {
            const v = this.values[i];
            if (!v) return -5;
            return now >= v.at && now-v.at < 300 ? v.k : -1;
        });
        // Reserve one tagged diagnostic record every five failed polls.
        // Never displace a numeric measurement or repeat a stale reason.
        if (readings.every(k=>k<0) && readings.some(k=>k===-2 || k===-3)) {
            if (++this.samples % 5 === 0) {
                const bits = readings.reduce((n,k,i) =>
                    n | ((k===-2 || k===-3 ? this.values[i].code : 0) << (5*i)),0);
                return '200000,0,'+(160000+bits);
            }
        }
        // Other polls without a numeric sample carry one due probe record,
        // once any source has answered: a primary feed, a probe-only feed
        // (egoVehiclePositionUpdate, legacy, scene extensions) or a state.
        this._failures();
        if (readings.every(k=>k<0) && (readings.some(k=>k!==-5) || this.probe.evidence())) {
            const record = this.probe.next();
            if (record) return record;
        }
        return readings.join(',');
    }
    close() { this.stop.forEach((f)=>f()); }
}
// The road shape and its lines alone, for the 3D scene while nothing
// records: LaneBoundaries, which has both, and RoadModel only while
// LaneBoundaries has given no shape for FALLBACK_MS (dropped again once it
// has for as long), so one large cyclic event is decoded, not two. No
// probe, no legacy feeds.
const FALLBACK_MS = 3000;
class RoadShape {
    constructor(owner) {
        this.owner = owner;
        this.now = owner.now;
        this.shapes = new Shapes(this.now, owner.log);
        this.stops = [];
        this.since = this.now();
        this.goodSince = null;
        this._watch(2);
    }
    _watch(i) {
        const [name, field] = feeds[i];
        this.stops[i] = this.owner.watch(name, '1', { [field]: (v) => this._take(i, v) },
            () => this.shapes.lost(i), true);
    }
    _take(i, v) {
        const result = inspect(i, v), renewed = this.shapes.take(i, v, result);
        if (i !== 2) return;
        const now = this.now();
        if (renewed) { this.lastGood = now; if (this.goodSince === null) this.goodSince = now; }
        // A repeat of a valid message neither renews nor breaks the run;
        // one that runs out without a new message does (shape()).
        else if (!result.shape) this.goodSince = null;
    }
    shape() {
        const now = this.now(), last = this.lastGood === undefined ? this.since : this.lastGood;
        if (this.goodSince !== null && now - this.lastGood >= SHAPE_FRESH_MS) this.goodSince = null;
        if (!this.stops[1] && now - last >= FALLBACK_MS) this._watch(1);
        else if (this.stops[1] && this.goodSince !== null && now - this.goodSince >= FALLBACK_MS && now - this.lastGood < SHAPE_FRESH_MS) {
            this.stops[1]();
            this.stops[1] = null;
            this.shapes.lost(1);
        }
        return this.shapes.shape();
    }
    lines() { return this.shapes.lines(); }
    close() { this.stops.forEach((f) => f && f()); this.stops = []; }
}
module.exports = { Geometry, RoadShape, Shapes, RejectLog, Progress, stampOf, egoPair, PAIR, STAMP_STEP_MS, SEQ_GAP_MS, RELEARN, HISTORY, BACK_MS, BACK_COUNT, measure, inspect, describe, feeds, reasons, SHAPE_FRESH_MS, FALLBACK_MS, LOG_MS, LOG_REPEAT_MS, LOG_LINES };
