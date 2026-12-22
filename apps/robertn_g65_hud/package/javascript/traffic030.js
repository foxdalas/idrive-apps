// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SichtAbsicht 030.016.002. This is a lane-relative schematic, not an AR
// projection. No guessed adjoining lanes, road curvature, radar alerts,
// velocity extrapolation or tracks that persist after a detection is gone.
const FRESH_MS = 300;
// sHUD Driving's nominal interpolation window and default UiConfig
// entrance durations. Never fade a withdrawn detection out on the glass.
const DELAY = 100, ROAD_IN = 1000, VEHICLE_IN = 500;
const id = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const range = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vehicle = ['MOTORBIKE', 'MOPED', 'CYCLIST', 'CAR_WITHOUT_TRAILER', 'CAR_WITH_TRAILER', 'VAN',
    'TRUCK', 'TRUCK_WITH_TRAILER', 'BUS'];
function typeOf(v) {
    const n = typeof v === 'string' ? vehicle.indexOf(v) : v;
    if (!Number.isInteger(n) || n < 3 || n > 8) return null;
    return n === 8 ? 'bus' : n >= 6 ? 'large' : n === 5 ? 'van' : 'car';
}
function assistanceWarning(ego) {
    // Do not paint ordinary lane edges during a departure or handover.
    const lsa = ego.lsaState, acc = ego.accState;
    const warns = (v) => v === 3 || v === 4 || v === 'VISIBLE_WARNING_LANE_CHANGE' ||
        v === 'VISIBLE_WARNING_LANE_DEPARTURE';
    return (lsa && (warns(lsa.laneMarkingDisplayLeft) || warns(lsa.laneMarkingDisplayRight))) ||
        (acc && (acc.accState === 3 || acc.accState === 'TAKE_OVER_REQUEST' ||
            acc.followingState === 4 || acc.followingState === 'TAKE_OVER_REQUEST'));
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
    if (assistanceWarning(ego) || objects.some((o) => o && (o.highlighting === 2 || o.highlighting === 'WARNING')))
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
        cars.push({ id: o.objectId, kind, x: o.positionX, width: o.width,
            following: o.highlighting === 1 || o.highlighting === 'FOLLOWING' });
    }
    cars.sort((a, b) => Number(b.following) - Number(a.following) || a.x - b.x || a.id - b.id);
    return { stamp: t.seconds * 1000 + t.nanoSeconds / 1e6,
        status: cars.length ? 'vehicles' : objects.length ? 'objects' : 'lanes',
        road: { lane: lane.laneId, width: lane.width, cars: cars.slice(0, 2) } };
}

function same(a, b) {
    return a && b && a.id === b.id && a.kind === b.kind;
}
function target(frame, previous) {
    const cars = frame.road.cars;
    const first = cars[0];
    // This small field represents one in-lane vehicle. Prefer the
    // vehicle explicitly marked FOLLOWING. For a near tie, keep the
    // previous ID within half a vehicle width instead of swapping on
    // every sort. Never carry an ID missing from the current frame.
    if (cars.length === 2) {
        const second = cars[1];
        if (first.following && second.following) return null;
        if (same(previous, second) && !first.following && second.x - first.x <= second.width / 2)
            return second;
    }
    return first || null;
}
const mix = (a, b, t) => a + (b - a) * t;
const fade = (age, duration) => Math.min(1, Math.max(0, age / duration));

class Traffic030 {
    constructor(clock) {
        this.now = clock;
        this.active = false;
        this.counts = { gaps: 0, jumps: 0, late: 0, switches: 0, losses: 0,
            withdrawals: 0, cautions: 0, rejected: 0 };
        this.clear('off');
    }
    clear(status) {
        this.status = status;
        this.samples = [];
        this.road = this.arrived = this.until = null;
        // A timeout or withdrawal invalidates the picture, not the clock.
        // Otherwise the first queued sample after a stall would make all
        // following samples look fresh by redefining the clock offset.
        if (status === 'off' || status === 'down') this.stamp = null;
    }
    enable(value) {
        if (value === this.active) return;
        this.active = value;
        this.clear(value ? 'wait' : 'off');
    }
    push(v) {
        if (!this.active) return;
        const frame = sceneFrame(v && v.scene !== undefined ? v.scene : v);
        if (!frame.road) {
            if (frame.status !== this.status) {
                if (frame.status === 'warning') this.counts.cautions++;
                else if (frame.status === 'hidden' || frame.status === 'reduced') this.counts.withdrawals++;
                else this.counts.rejected++;
            }
            return this.clear(frame.status);
        }
        const now = this.now(), stamp = frame.stamp;
        if (stamp === this.stamp) return;   // never renew a duplicate

        // Two independent monotonic clocks. A delayed packet followed by a
        // burst can have a large delta error in BOTH directions. Measure
        // accumulated delay against the best observed offset instead. A
        // late packet consumes its own lifetime, never a new 300 ms lease.
        const offset = now - stamp;
        if (this.stamp !== null) {
            if ((this.arrived !== null && now < this.arrived) || stamp < this.stamp || offset < this.origin - FRESH_MS) {
                this.counts.jumps++;
                this.clear('timing');
                this.stamp = null;
            } else if (this.arrived !== null && (now >= this.until || stamp - this.stamp >= FRESH_MS)) {
                this.counts.gaps++;
                this.clear('timing');
            } else if (offset > this.origin + DELAY) this.counts.late++;
        }
        this.origin = this.stamp === null ? offset : Math.min(this.origin, offset);
        this.stamp = stamp;
        this.arrived = now;
        this.until = this.origin + stamp + FRESH_MS;
        if (now >= this.until) return this.clear('stale');

        const previous = this.samples[this.samples.length - 1];
        const lane = frame.road.lane;
        const continuous = previous && previous.lane === lane;
        const car = target(frame, continuous && previous.car);
        const tracked = continuous && same(previous.car, car);
        if (previous && previous.car && !tracked) {
            if (car) this.counts.switches++;
            else this.counts.losses++;
        }
        if (!continuous) {
            this.samples.length = 0;
            this.road = null;
            this.since = stamp;
            if (this.status !== 'timing') this.status = 'wait';
        }
        if (!tracked) this.carSince = stamp;
        const sample = { stamp, lane, width: frame.road.width, car };
        this.samples.push(sample);
        while (this.samples.length > 12 ||
               (this.samples.length > 2 && this.samples[1].stamp < stamp - DELAY))
            this.samples.shift();
        if (!continuous) return;
        this.status = tracked ? 'vehicles' : frame.status === 'vehicles' ? 'objects' : frame.status;
        this.road = { width: sample.width, cars: tracked ? [car] : [] };
    }
    view(animate) {
        const now = this.now();
        if (this.arrived !== null && (now < this.arrived || now >= this.until)) {
            this.counts.gaps++;
            this.clear('stale');
        }
        if (!this.road || !animate) return this.road;
        const at = Math.min(this.stamp, now - this.origin - DELAY);
        // Interpolate bounded by real samples, even at a stop. A new lane
        // or a new ID starts its own history. No extrapolation or ghost.
        const samples = this.samples;
        let i = 0;
        while (i + 2 < samples.length && samples[i + 1].stamp <= at) ++i;
        const a = samples[i], b = samples[i + 1];
        const t = Math.max(0, Math.min(1, (at - a.stamp) / (b.stamp - a.stamp)));
        const cars = [], car = this.road.cars[0];
        if (car) {
            const blend = a.stamp >= this.carSince && same(a.car, car) && same(b.car, car);
            const start = blend ? null : samples.find((s) => s.stamp >= this.carSince && same(s.car, car)).car;
            cars.push({ kind: car.kind, x: blend ? mix(a.car.x, b.car.x, t) : start.x,
                width: blend ? mix(a.car.width, b.car.width, t) : start.width,
                alpha: fade(now - this.origin - this.carSince, VEHICLE_IN) });
        }
        return { width: mix(a.width, b.width, t), cars, alpha: fade(now - this.origin - this.since, ROAD_IN) };
    }
}
module.exports = { Traffic030, sceneFrame, FRESH_MS };
