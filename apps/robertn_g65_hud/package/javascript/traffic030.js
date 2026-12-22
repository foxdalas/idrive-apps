// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SichtAbsicht 030.016.002. This is a lane-relative schematic, not an AR
// projection. No guessed adjoining lanes, road curvature, radar alerts,
// velocity extrapolation or tracks that persist after a detection is gone.
const FRESH_MS = 300;
const id = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const range = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vehicle = ['MOTORBIKE', 'MOPED', 'CYCLIST', 'CAR_WITHOUT_TRAILER', 'CAR_WITH_TRAILER', 'VAN',
    'TRUCK', 'TRUCK_WITH_TRAILER', 'BUS'];
function typeOf(v) {
    const n = typeof v === 'string' ? vehicle.indexOf(v) : v;
    if (!Number.isInteger(n) || n < 3 || n > 8) return null;
    return n >= 6 ? 'large' : n === 5 ? 'van' : 'car';
}
function sceneFrame(s) {
    if (!s || typeof s !== 'object') return { status: 'invalid' };
    if (s.displayState === 'DO_NOT_DISPLAY' || s.displayState === 0) return { status: 'hidden' };
    if (s.displayState === 'DISPLAY_REDUCED' || s.displayState === 2) return { status: 'reduced' };
    const ego = s.egoVehicle, lanes = s.lanes, objects = s.detectedObjects, t = s.sourceTimeStamp;
    if (!(s.displayState === 'DISPLAY' || s.displayState === 1) || !t || !id(t.seconds) ||
        !id(t.nanoSeconds) || t.nanoSeconds >= 1e9 || !ego || !id(ego.laneId) ||
        !Array.isArray(lanes) || lanes.length > 32 || !Array.isArray(objects) || objects.length > 256)
        return { status: 'invalid' };
    if (objects.some((o) => o && (o.highlighting === 2 || o.highlighting === 'WARNING')))
        return { status: 'warning' };
    const matches = lanes.filter((l) => l && l.laneId === ego.laneId);
    const lane = matches[0];
    if (matches.length !== 1 || lane.available !== true || !range(lane.width, 2, 6) ||
        !range(lane.centerY, -50, 50) || !Number.isFinite(ego.positionY) ||
        Math.abs(ego.positionY - lane.centerY) > lane.width / 2) return { status: 'geometry' };
    const cars = [], known = new Set();
    for (const o of objects) {
        if (!o || !id(o.objectId) || known.has(o.objectId) || !id(o.laneId) ||
            !Number.isFinite(o.positionX) || !Number.isFinite(o.positionY) ||
            [0, 1, 'NONE', 'FOLLOWING'].indexOf(o.highlighting) < 0) return { status: 'invalid' };
        known.add(o.objectId);
        const kind = typeOf(o.classification);
        // Keep only vehicles in the confirmed ego lane. The lateral sign is
        // not calibrated on this unit, so never guess whether a lane is left
        // or right. Use the longitudinal coordinate solely for perspective.
        if (!kind || o.laneId !== lane.laneId || o.positionX <= 0 || o.positionX > 160 ||
            Math.abs(o.positionY - lane.centerY) > lane.width / 2 ||
            !range(o.width, 1, 3.5) || !range(o.length, 2, 30) || !range(o.height, 0.8, 5)) continue;
        cars.push({ kind, x: o.positionX, width: o.width });
    }
    cars.sort((a, b) => a.x - b.x);
    return { stamp: t.seconds * 1000 + t.nanoSeconds / 1e6,
        status: cars.length ? 'vehicles' : objects.length ? 'objects' : 'lanes',
        road: { width: lane.width, cars: cars.slice(0, 2) } };
}

class Traffic030 {
    constructor(clock) {
        this.now = clock;
        this.active = false;
        this.clear('off');
    }
    clear(status) {
        this.status = status;
        this.road = this.stamp = this.arrived = null;
    }
    enable(value) {
        if (value === this.active) return;
        this.active = value;
        this.clear(value ? 'wait' : 'off');
    }
    push(v) {
        if (!this.active) return;
        const frame = sceneFrame(v && v.scene !== undefined ? v.scene : v);
        if (!frame.road) return this.clear(frame.status);
        const now = this.now();
        // Source clock and process.hrtime() need not have the same epoch.
        // Require two recent, progressing updates. A duplicate cannot
        // extend the lifetime and a restart must warm up again.
        if (this.stamp !== null && frame.stamp === this.stamp) return;
        const gap = now - this.arrived, elapsed = frame.stamp - this.stamp;
        if (this.stamp === null || gap < 0 || gap >= FRESH_MS || elapsed <= 0 ||
            elapsed >= FRESH_MS || Math.abs(elapsed - gap) > 150) {
            this.clear(this.stamp === null ? 'wait' : 'timing');
            this.origin = now - frame.stamp;
        } else if (Math.abs(now - frame.stamp - this.origin) > 200) {
            this.clear('timing');
            this.origin = now - frame.stamp;
        } else {
            this.status = frame.status;
            this.road = frame.road;
        }
        this.arrived = now;
        this.stamp = frame.stamp;
    }
    view() {
        const age = this.now() - this.arrived;
        if (this.arrived !== null && (age < 0 || age >= FRESH_MS)) this.clear('stale');
        return this.road;
    }
}
module.exports = { Traffic030, sceneFrame, FRESH_MS };
