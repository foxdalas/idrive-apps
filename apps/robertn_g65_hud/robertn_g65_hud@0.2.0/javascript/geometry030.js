// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Read-only observations. Never feed uncalibrated geometry into the HUD.
const feeds = [
    ['de.bmw.dass.pad.communication.RoadOutputAssistedDrivingView','roadSegmentUpdate'],
    ['de.bmw.environmentalmodel.DAADataServer','RoadModel'],
    ['de.bmw.environmentalmodel.LaneBoundaries','LaneBoundaries']
];
function measure(index, v) {
    if (!v || typeof v !== 'object') return -4;
    const q = index === 0 ? v.roadExtendedQualifier : v.extendedQualifier;
    if (![0,'EVENT_DATA_AVAILABLE'].includes(v.eventDataQualifier) ||
        ![0,'NORMAL_OPERATION_MODE'].includes(q)) return -3;
    let k;
    if (index === 0) {
        const d = v.data;
        const lane = d && Number.isInteger(d.egoVehicleLaneSegmentIndex) &&
            Array.isArray(d.laneSegments) && d.laneSegments[d.egoVehicleLaneSegmentIndex];
        const point = lane && Array.isArray(lane.centerline) && lane.centerline[0];
        if (point && point.curvature) k = point.curvature.mean;
    } else if (index === 1) {
        const line = v.egoLane && v.egoLane.invalidFlags === 0 && v.egoLane.centerLine;
        const seg = line && line.numSegments > 0 && Array.isArray(line.segments) && line.segments[0];
        if (seg && seg.invalid_flags === 0 && seg.valid_length > 0) k = seg.curvature;
    } else {
        const edge = Array.isArray(v.laneBoundaryFront) && v.laneBoundaryFront.find((e) =>
            e && e.laneBoundaryInvalidFlags === 0 && e.parametersSegment1 && e.parametersSegment1.validLength > 0);
        if (edge && edge.baseSegment1 && edge.baseSegment1.commonClothoidBaseInvalidFlags === 0)
            k = edge.baseSegment1.curvature;
    }
    // Positive codes include a zero bias. Units and sign unverified.
    return Number.isFinite(k) && Math.abs(k)<=1 ? 100000+Math.round(100000*k) : -2;
}
class Geometry {
    constructor(owner) {
        this.now = owner.now;
        this.values = [];
        this.stop = feeds.map(([name,field],i) => owner.watch(name,'1',{
            [field]:(v) => { this.values[i] = { at:this.now(), k:measure(i,v) }; }
        },()=>{ this.values[i]={at:this.now(),k:-4}; },true));
    }
    snapshot() {
        const now = this.now();
        return feeds.map((_,i) => {
            const v = this.values[i];
            if (!v) return -5;
            return now >= v.at && now-v.at < 300 ? v.k : -1;
        }).join(',');
    }
    close() { this.stop.forEach((f)=>f()); }
}
module.exports = { Geometry, measure, feeds };
