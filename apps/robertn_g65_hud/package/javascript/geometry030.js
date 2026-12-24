// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const { RoadProbe } = require('./roadprobe030');
// Read-only observations. Never feed uncalibrated geometry into the HUD.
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
function inspect(index, v) {
    const reject = code => ({k:code<=2 ? -3 : -2, code});
    if (!v || typeof v !== 'object') return {k:-4};
    const q = index === 0 ? v.roadExtendedQualifier : v.extendedQualifier;
    if (![0,'EVENT_DATA_AVAILABLE'].includes(v.eventDataQualifier)) return reject(1);
    if (![0,'NORMAL_OPERATION_MODE'].includes(q)) return reject(2);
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
        if (v.egoLane.invalidFlags !== 0) return reject(8);
        const line = v.egoLane.centerLine;
        if (!line) return reject(9);
        if (!Number.isInteger(line.numSegments) || line.numSegments<1 || line.numSegments>5) return reject(10);
        const seg = Array.isArray(line.segments) && line.segments[0];
        if (!seg) return reject(11);
        if (seg.invalid_flags !== 0) return reject(12);
        if (!Number.isFinite(seg.valid_length) || seg.valid_length<=0) return reject(13);
        return sample(seg.curvature);
    }
    if (!Array.isArray(v.laneBoundaryFront)) return reject(14);
    // Inspect each of the four 030 entries. An invalid first base must
    // not mask a later usable boundary. Report the furthest valid step.
    let code = 15;
    for (const edge of v.laneBoundaryFront.slice(0,4)) {
        const params = edge && edge.parametersSegment1, base = edge && edge.baseSegment1;
        if (!edge || edge.laneBoundaryInvalidFlags !== 0) code = Math.max(code,16);
        else if (!params) code = Math.max(code,17);
        else if (params.commonClothoidParametersInvalidFlags != null &&
                 params.commonClothoidParametersInvalidFlags !== 0) code = Math.max(code,18);
        else if (!Number.isFinite(params.validLength) || params.validLength<=0) code = Math.max(code,19);
        else if (!base) code = Math.max(code,20);
        else if (base.commonClothoidBaseInvalidFlags !== 0) code = Math.max(code,21);
        else {
            const result = sample(base.curvature);
            if (!result.code) return result;
            code = Math.max(code,result.code);
        }
    }
    return reject(code);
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
        const probe = this.probe = new RoadProbe(this.now);
        const observe = [(v)=>probe.roadSegment(v),(v)=>probe.roadModel(v),(v)=>probe.laneBoundaries(v)];
        // reset('error') is a failed subscription, any other reset the
        // provider going away.
        const state = (i) => [(why)=>probe.state(i,why==='error' ? 3 : 2),()=>probe.state(i,1)];
        this.stop = feeds.map(([name,field],i) => {
            const [down,up] = state(i);
            const hooks = {[field]:(v) => {
                this.values[i] = Object.assign({at:this.now()},inspect(i,v));
                observe[i](v);
            }};
            // Same eventgroup as roadSegmentUpdate: does the producer send anything?
            if (i === 0) hooks.egoVehiclePositionUpdate = () => probe.position();
            return owner.watch(name,'1',hooks,(why)=>{ this.values[i]={at:this.now(),k:-4}; down(why); },true,up);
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
module.exports = { Geometry, measure, feeds, reasons };
