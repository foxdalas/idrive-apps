// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const { RoadProbe } = require('./roadprobe030');
// Read-only observations. Only a wholly valid clothoid (inspect below)
// reaches the 3D road (scene3d/bend.js); nothing else is drawn from here.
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
// A sample is taken only from a wholly valid message: the event qualifier
// EVENT_DATA_AVAILABLE (0), the extended one NORMAL_OPERATION_MODE (0), and
// every invalid-flags mask on the way to the curvature zero. The 030
// catalogue types those masks as plain UInt8 and defines no bit of them,
// and no drive has logged a raw mask yet, so no nonzero mask is accepted.
// EVENT_DATA_AVAILABLE_REDUCED (1) is rejected too: the provider itself
// calls the data degraded, and nothing says which member is. A rejection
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
    const p = point && point.commonPoint2DInvalidFlags === 0 ? point : null;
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
        if (v.egoLane.invalidFlags !== 0) return reject(8, v.egoLane.invalidFlags);
        const line = v.egoLane.centerLine;
        if (!line) return reject(9);
        if (!Number.isInteger(line.numSegments) || line.numSegments<1 || line.numSegments>5) return reject(10, line.numSegments);
        const seg = Array.isArray(line.segments) && line.segments[0];
        if (!seg) return reject(11);
        if (seg.invalid_flags !== 0) return reject(12, seg.invalid_flags);
        if (!Number.isFinite(seg.valid_length) || seg.valid_length<=0) return reject(13);
        const result = sample(seg.curvature);
        if (!result.code) result.shape = shapeOf(seg.curvature, seg.curvature_change, seg.angle, seg.valid_length, line.startPoint);
        return result;
    }
    if (!Array.isArray(v.laneBoundaryFront)) return reject(14);
    // Inspect each of the four 030 entries. An invalid first base must
    // not mask a later usable boundary. Report the furthest valid step.
    let code = 15, value, first = null;
    const shapes = [];
    const worse = (c, x) => { if (c > code) { code = c; value = x; } };
    for (const edge of v.laneBoundaryFront.slice(0,4)) {
        const params = edge && edge.parametersSegment1, base = edge && edge.baseSegment1;
        if (!edge || edge.laneBoundaryInvalidFlags !== 0) worse(16, edge ? edge.laneBoundaryInvalidFlags : undefined);
        else if (!params) worse(17);
        else if (params.commonClothoidParametersInvalidFlags != null &&
                 params.commonClothoidParametersInvalidFlags !== 0) worse(18, params.commonClothoidParametersInvalidFlags);
        else if (!Number.isFinite(params.validLength) || params.validLength<=0) worse(19);
        else if (!base) worse(20);
        else if (base.commonClothoidBaseInvalidFlags !== 0) worse(21, base.commonClothoidBaseInvalidFlags);
        else {
            const result = sample(base.curvature);
            if (result.code) { worse(result.code); continue; }
            if (!first) first = result;
            // The shape only from a boundary whose own model qualifier and
            // parameter mask say available outright.
            const s = MODEL_OK.includes(edge.modelQualifier) && params.commonClothoidParametersInvalidFlags === 0 ?
                shapeOf(base.curvature, params.curvatureChange, base.angle, params.validLength, null) : null;
            if (s) shapes.push(s);
        }
    }
    if (!first) return reject(code, value);
    // Every valid boundary runs along the same road: their mean, and the
    // shortest valid length.
    if (shapes.length) {
        const mean = (f) => shapes.reduce((n, s) => n + f(s), 0) / shapes.length;
        const heads = shapes.filter((s) => s.heading !== null);
        first.shape = { k: mean((s) => s.k), c: mean((s) => s.c),
            heading: heads.length ? heads.reduce((n, s) => n + s.heading, 0) / heads.length : null,
            length: Math.min.apply(null, shapes.map((s) => s.length)), offset: null };
    }
    return first;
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
            ' startPoint=' + raw(line.startPoint && line.startPoint.commonPoint2DInvalidFlags);
    }
    if (index === 2) {
        const list = Array.isArray(v.laneBoundaryFront) ? v.laneBoundaryFront.slice(0, 4) : [];
        const each = (f) => list.length ? list.map((e) => raw(f(e || {}))).join('/') : '-';
        return head + ' laneBoundaryInvalidFlags=' + each((e) => e.laneBoundaryInvalidFlags) +
            ' modelQualifier=' + each((e) => e.modelQualifier) +
            ' base=' + each((e) => (e.baseSegment1 || {}).commonClothoidBaseInvalidFlags) +
            ' parameters=' + each((e) => (e.parametersSegment1 || {}).commonClothoidParametersInvalidFlags) +
            ' recognition=' + raw((v.laneRecognitionFront || {}).laneRecognitionInvalidFlags);
    }
    return head;
}
// Which field stopped a message and what it and its neighbours held, in
// the app log, so a drive shows what the car really sends:
//   road geometry RoadModel rejected at egoLane.invalidFlags=4: event=0 …
//   road geometry RoadModel accepted: event=0 …
// A line when a source's picture changes, at most one per source in
// LOG_MS, an unchanged one again after LOG_REPEAT_MS, LOG_LINES a run.
const LOG_MS = 10000, LOG_REPEAT_MS = 300000, LOG_LINES = 60;
class RejectLog {
    constructor(now, log) {
        this.now = now;
        this.log = log || null;
        this.last = [];
        this.lines = 0;
    }
    note(index, v, result) {
        if (!this.log || this.lines >= LOG_LINES) return;
        const now = this.now(), last = this.last[index];
        if (last && now - last.at < LOG_MS) return;
        // Cheap first: the same verdict at the same field with the same
        // value is the same picture until the repeat is due.
        const verdict = result.code ? result.code + ':' + raw(result.value) : result.shape ? 'shape' : result.k === -4 ? 'none' : 'sample';
        if (last && last.verdict === verdict && now - last.at < LOG_REPEAT_MS) return;
        const text = describe(index, v);
        if (last && last.verdict === verdict && last.text === text && now - last.at < LOG_REPEAT_MS) return;
        this.last[index] = { at: now, verdict, text };
        this.lines++;
        const name = feeds[index][1];
        const what = result.code ? 'rejected at ' + reasons[result.code] + (result.value === undefined ? '' : '=' + raw(result.value)) :
            result.shape ? 'accepted' : result.k === -4 ? 'unreadable' : 'accepted for recording only (no drawable shape)';
        this.log.info('road geometry ' + name + ' ' + what + ': ' + text + (this.lines === LOG_LINES ? ' (last line this run)' : ''));
    }
}
// The freshest drawable shape of the two clothoid sources: RoadModel's
// ego centre line first, a LaneBoundaries mean while that gives none.
const SHAPE_FRESH_MS = 400;
class Shapes {
    constructor(now, log) {
        this.now = now;
        this.rejects = new RejectLog(now, log);
        this.held = [];
    }
    take(index, v, result) {
        this.rejects.note(index, v, result);
        if (index === 0) return;
        const at = this.now();
        if (result.shape) { this.held[index] = Object.assign({ at, source: index }, result.shape); }
        else this.held[index] = null;
    }
    lost(index) { this.held[index] = null; }
    // { k, c, heading, length, offset, at, source } or null.
    shape() {
        const now = this.now();
        for (const i of [1, 2]) {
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
        const observe = [(v)=>probe.roadSegment(v),(v)=>probe.roadModel(v),(v)=>probe.laneBoundaries(v)];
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
            if (i === 0) hooks.egoVehiclePositionUpdate = () => probe.position();
            return owner.watch(name,'1',hooks,(why)=>{ this.values[i]={at:this.now(),k:-4}; this.shapes.lost(i); down(why); },true,up);
        }).concat(legacy.map(([i,name,field,n]) => {
            const [down,up] = state(i);
            return owner.watch(name,'1',{[field]:(v)=>probe.legacy(n,v)},down,true,up);
        }));
    }
    // Subscribe calls that threw (kit/signals.js res.failed), per interface.
    _failures() {
        const subs = Array.isArray(this.owner.subs) ? this.owner.subs : [];
        feeds.map(([name])=>name).concat(legacy.map(([,name])=>name)).forEach((name,i) => {
            if (subs.some((s)=>s && s.iface===name && Array.isArray(s.failed) && s.failed.length))
                this.probe.subscribeFailed(i);
        });
    }
    // The drawable road shape for the 3D scene (Shapes.shape).
    shape() { return this.shapes.shape(); }
    // SichtAbsicht scene, passed in by the Road view subscription.
    scene(v) { this.probe.scene(v); }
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
// The road shape alone, for the 3D scene while nothing records: RoadModel,
// and LaneBoundaries only while RoadModel has given no shape for
// FALLBACK_MS (dropped again once it has for as long), so one large
// cyclic event is decoded, not two. No probe, no legacy feeds.
const FALLBACK_MS = 3000;
class RoadShape {
    constructor(owner) {
        this.owner = owner;
        this.now = owner.now;
        this.shapes = new Shapes(this.now, owner.log);
        this.stops = [];
        this.since = this.now();
        this.goodSince = null;
        this._watch(1);
    }
    _watch(i) {
        const [name, field] = feeds[i];
        this.stops[i] = this.owner.watch(name, '1', { [field]: (v) => this._take(i, v) },
            () => this.shapes.lost(i), true);
    }
    _take(i, v) {
        const result = inspect(i, v);
        this.shapes.take(i, v, result);
        if (i !== 1) return;
        const now = this.now();
        if (result.shape) { this.lastGood = now; if (this.goodSince === null) this.goodSince = now; }
        else this.goodSince = null;
    }
    shape() {
        const now = this.now(), last = this.lastGood === undefined ? this.since : this.lastGood;
        if (!this.stops[2] && now - last >= FALLBACK_MS) this._watch(2);
        else if (this.stops[2] && this.goodSince !== null && now - this.goodSince >= FALLBACK_MS && now - this.lastGood < SHAPE_FRESH_MS) {
            this.stops[2]();
            this.stops[2] = null;
            this.shapes.lost(2);
        }
        return this.shapes.shape();
    }
    close() { this.stops.forEach((f) => f && f()); this.stops = []; }
}
module.exports = { Geometry, RoadShape, Shapes, RejectLog, measure, inspect, describe, feeds, reasons, SHAPE_FRESH_MS, FALLBACK_MS, LOG_MS, LOG_REPEAT_MS, LOG_LINES };
