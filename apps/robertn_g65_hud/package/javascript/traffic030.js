// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SichtAbsicht 030.016.002. This is a lane-relative schematic, not an AR
// projection. No guessed adjoining lanes, road curvature, radar alerts,
// velocity extrapolation or tracks that persist after a detection is gone.
const { states, assist, longitudinal, relativeSpeed, Axis } = require('./assistance030');
const FRESH_MS = 300;
// sHUD Driving's nominal interpolation window and default UiConfig
// entrance durations. Never fade a withdrawn detection out on the glass.
const DELAY = 100, ROAD_IN = 1000, VEHICLE_IN = 500;
// One late frame (a JS stall or a delayed burst) must not erase the road.
// Vehicles retire at their lease. Only the lane picture, frozen at the
// last real sample, survives for HOLD_MS. A fresh frame whose stamp
// continues within HOLD_MS resumes the road without a new fade-in; its
// vehicles start their own history.
const HOLD_MS = 1000;
// The two monotonic clocks drift (about 270 ppm in a real drive). The
// best offset may rise by at most RISE ms per ms of arrival time, so a
// slow drift never leaves the road hidden, while a sudden +250 ms
// latency step still counts as late for about 250 s.
const RISE = 0.001;
const id = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const range = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vehicle = ['MOTORBIKE', 'MOPED', 'CYCLIST', 'CAR_WITHOUT_TRAILER', 'CAR_WITH_TRAILER', 'VAN',
    'TRUCK', 'TRUCK_WITH_TRAILER', 'BUS'];
function typeOf(v) {
    const n = typeof v === 'string' ? vehicle.indexOf(v) : v;
    if (!Number.isInteger(n) || n < 0 || n > 8) return null;
    if (n < 3) return n === 2 ? 'cycle' : 'motorbike';
    if (n === 4 || n === 7) return 'trailer';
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
    const state = states(ego);
    if ((ego.lsaState && (state.left < 0 || state.right < 0 || state.change < 0)) ||
        (ego.accState && (state.acc < 0 || state.follow < 0))) return {status:'invalid'};
    const sides = lanes.filter((l) => l && l.available === true && id(l.laneId) && l.laneId !== lane.laneId &&
        range(l.width, 2, 6) && range(l.centerY, -50, 50) &&
        Math.abs(Math.abs(l.centerY-lane.centerY) - (l.width+lane.width)/2) < .45)
        .map((l) => ({ id:l.laneId, center:l.centerY-lane.centerY, width:l.width }));
    if (sides.some((a) => lanes.filter((b) => b && b.laneId === a.id).length !== 1 ||
        sides.some((b) => b !== a && a.center*b.center > 0))) sides.length = 0;
    const cars = [], neighbors = [], known = new Set();
    for (const o of objects) {
        if (!o || !id(o.objectId) || known.has(o.objectId) || !id(o.laneId) ||
            !Number.isFinite(o.positionX) || !Number.isFinite(o.positionY) ||
            [0, 1, 'NONE', 'FOLLOWING'].indexOf(o.highlighting) < 0) return { status: 'invalid' };
        known.add(o.objectId);
        const kind = typeOf(o.classification);
        const small = kind === 'cycle' || kind === 'motorbike';
        const side = sides.find((l) => l.id === o.laneId);
        if (!kind || (!side && o.laneId !== lane.laneId) || o.positionX <= 0 || o.positionX > 160 ||
            Math.abs(o.positionY-lane.centerY-(side ? side.center : 0)) > (side || lane).width/2 ||
            !range(o.width, small ? .2 : 1, small ? 1.4 : 3.5) || !range(o.length, small ? .7 : 2, small ? 3.3 : 30) ||
            !range(o.height, .8, 5)) continue;
        (side ? neighbors : cars).push({ id:o.objectId, kind, lane:o.laneId, x:o.positionX,
            lateral:o.positionY-ego.positionY, v:relativeSpeed(o, ego), width:o.width,
            following:o.highlighting === 1 || o.highlighting === 'FOLLOWING' });
    }
    neighbors.sort((a,b) => a.x-b.x || a.id-b.id);
    if (cars.concat(neighbors).filter((o)=>o.following).length>1) {
        cars.length=0;
        neighbors.length=0;
    }
    cars.sort((a, b) => Number(b.following) - Number(a.following) || a.x - b.x || a.id - b.id);
    return { stamp: t.seconds * 1000 + t.nanoSeconds / 1e6,
        status: cars.length ? 'vehicles' : objects.length ? 'objects' : 'lanes',
        road: { lane: lane.laneId, width: lane.width, cars: cars.slice(0, 2), sides, neighbors,
                offset: lane.centerY-ego.positionY, state } };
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
        if (same(previous, second) && !first.following && second.x - first.x <= second.width / 2)
            return second;
    }
    return first || null;
}
const mix = (a, b, t) => a + (b - a) * t;
const fade = (age, duration) => Math.min(1, Math.max(0, age / duration));

// A small reversal between two observations often moves the projected
// edge by a pixel. Only damp local extrema bracketed inside DELAY.
// Never extend the observation lifetime or smooth identity changes.
function damp(a,b,c,limit) {
    if ((b-a)*(b-c)<=0 || Math.max(Math.abs(a-b),Math.abs(c-b))>limit) return b;
    const closest = Math.abs(b-a)<Math.abs(b-c) ? a : c;
    return mix(b,closest,.6);
}
function filtered(samples, index, select, limits) {
    const mid = samples[index], value = select(mid);
    const prev = samples[index-1], next = samples[index+1];
    if (!value || !prev || !next || mid.stamp-prev.stamp>DELAY || next.stamp-mid.stamp>DELAY)
        return value;
    const a=select(prev), c=select(next);
    if (!a || !c) return value;
    const copy=Object.assign({},value);
    for (const k of Object.keys(limits)) copy[k]=damp(a[k],value[k],c[k],limits[k]);
    return copy;
}
const bodyLimits={x:.25,lateral:.12,width:.12}, roadLimits={offset:.10,width:.15};
const edgeLimits={center:.10,width:.15};
const identity = x => x;

class Traffic030 {
    constructor(clock) {
        this.now = clock;
        this.active = false;
        this.axis = new Axis();
        this.counts = { gaps: 0, jumps: 0, late: 0, switches: 0, losses: 0,
            withdrawals: 0, cautions: 0, rejected: 0, holds: 0 };
        this.clear('off');
    }
    clear(status) {
        if (this.trace && status === 'down') this.trace.add({status},this.now());
        if (status === 'off' || status === 'down') this.recovering = false;
        else if (status === 'stale' || status === 'timing') this.recovering = true;
        this.status = status;
        this.axis.reset();
        this.samples = [];
        this.road = this.arrived = this.until = this.heldUntil = null;
        this.held = false;
        // A timeout or withdrawal invalidates the picture, not the clock.
        // Otherwise the first queued sample after a stall would make all
        // following samples look fresh by redefining the clock offset.
        if (status === 'off' || status === 'down') this.stamp = null;
    }
    bridge(now, stamp) {
        // Whether a frame at this stamp may continue the current road.
        if (!this.road || !this.samples.length || this.until === null) return false;
        const end = this.held ? this.heldUntil : this.until + HOLD_MS;
        return now < end && (stamp === undefined || (stamp > this.stamp && stamp - this.stamp <= HOLD_MS));
    }
    hold(lease) {
        if (this.held) return;
        this.counts.holds++;
        this.held = true;
        this.heldUntil = lease + HOLD_MS;
        this.status = 'stale';
        this.road = Object.assign({}, this.road, { cars: [], acc: false, gap: 0, change: 0, assist: null, assistGap: 0 });
    }
    enable(value) {
        if (value === this.active) return;
        this.active = value;
        this.clear(value ? 'wait' : 'off');
    }
    push(v) {
        if (!this.active) return;
        const now = this.now();
        const frame = sceneFrame(v && v.scene !== undefined ? v.scene : v);
        if (this.trace) this.trace.add(frame, now);
        if (!frame.road) {
            if (frame.status !== this.status) {
                if (frame.status === 'warning') this.counts.cautions++;
                else if (frame.status === 'hidden' || frame.status === 'reduced') this.counts.withdrawals++;
                else this.counts.rejected++;
            }
            return this.clear(frame.status);
        }
        const stamp = frame.stamp;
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
                if (this.bridge(now, stamp)) this.hold(this.until);
                else this.clear('timing');
            } else if (offset > this.origin + DELAY) this.counts.late++;
        }
        const lease = this.until;
        if (this.stamp === null || this.originAt === undefined || now < this.originAt) {
            this.origin = offset;
            this.originAt = now;
        } else {
            // Whole milliseconds only: within a second the origin is
            // exactly the best offset observed.
            const rise = Math.floor(RISE * (now - this.originAt));
            if (rise > 0) {
                this.origin += rise;
                this.originAt += rise / RISE;
            }
            if (offset <= this.origin) {
                this.origin = offset;
                this.originAt = now;
            }
        }
        this.stamp = stamp;
        this.arrived = now;
        this.until = this.origin + stamp + FRESH_MS;
        if (now >= this.until) {
            // Late on arrival: never drawn, and it never extends the hold.
            if (!this.held && lease !== null && this.road && now < lease + HOLD_MS) this.hold(lease);
            if (!this.held) return this.clear('stale');
            return;
        }
        const resumed = this.held;
        if (resumed) this.held = false;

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
            this.firstArrival = now;
            if (this.status !== 'timing') this.status = 'wait';
        }
        if (!tracked || resumed) this.carSince = stamp;
        const r = frame.road, state = r.state;
        this.axis.observe(r);
        const adjacent = [];
        for (const l of r.sides) {
            const candidate = r.neighbors.find((o) => o.lane === l.id && !o.following);
            if (!candidate) continue;
            const old = continuous && !resumed && previous.adjacent.find((o) => same(candidate,o) && l.id === o.lane);
            candidate.since = old ? old.since : stamp;
            adjacent.push(candidate);
        }
        const sample = { stamp, lane, width:r.width, car, adjacent, state, offset:r.offset, sides:r.sides };
        sample.changeSince = continuous && previous.state.change === state.change ? previous.changeSince : stamp;
        this.samples.push(sample);
        while (this.samples.length > 12 ||
               (this.samples.length > 3 && this.samples[2].stamp < stamp - DELAY))
            this.samples.shift();
        if (!continuous) return;
        this.status = tracked ? 'vehicles' : frame.status === 'vehicles' ? 'objects' : frame.status;
        const sign = this.axis.sign;
        const cars = tracked ? [car] : [];
        const sides = sign ? sample.sides.filter((l) => previous.sides.some((a) =>
            a.id === l.id && Math.abs(l.center-a.center) < .5)) : [];
        if (sign) for (const o of adjacent) {
            if (o.since !== stamp && sides.some((l) => l.id === o.lane)) cars.push(o);
        }
        const acc = !!(tracked && car.following && previous.car.following && state.acc === 1 &&
            state.follow === 1 && previous.state.acc === 1 && previous.state.follow === 1);
        const gap=acc && state.gap > 0 ? state.gap : 0;
        if (!this.road || !tracked || this.road.gap !== gap) this.gapSince = stamp;
        const mode = assist(state, previous.state);
        this.road = { width:sample.width, cars, sign, sides, offset:sign*r.offset,
            left:state.left, right:state.right, acc, gap, assist:mode,
            assistGap:mode && mode !== 'go' && previous.state.gap === state.gap && state.gap > 0 ? state.gap : 0,
            change:state.change > 0 && previous.state.change === state.change ? state.change : 0,
            phase:1 };
    }
    view(animate, forDisplay) {
        const now = this.now();
        if (this.arrived !== null && now < this.arrived) {
            this.counts.gaps++;
            this.clear('stale');
        } else if (this.arrived !== null && now >= (this.held ? this.heldUntil : this.until)) {
            if (!this.held && this.bridge(now)) this.hold(this.until);
            else {
                this.counts.gaps++;
                this.clear('stale');
            }
        }
        // A delayed burst can contain several consecutive stamps in one
        // tick. Require continuity on both clocks before showing it again.
        // Never extend a lease, even for an already visible vehicle.
        // Held: nothing past its lease is drawn (SHOW_HELD draws the lane
        // picture alone, frozen at the last sample, never a vehicle).
        if (this.held && !Traffic030.SHOW_HELD) return null;
        if (forDisplay && this.road && this.recovering) {
            if (now-this.firstArrival < 500 || this.stamp-this.since < 500 ||
                this.until-now < DELAY) return null;
            this.recovering = false;
        }
        if (!this.road || !animate) return this.road;
        const at = Math.min(this.stamp, now - this.origin - DELAY);
        // Interpolate bounded by real samples, even at a stop. A new lane
        // or a new ID starts its own history. No extrapolation or ghost.
        const samples = this.samples;
        let i = 0;
        while (i + 2 < samples.length && samples[i + 1].stamp <= at) ++i;
        const a = filtered(samples,i,identity,roadLimits);
        const b = filtered(samples,i+1,identity,roadLimits);
        const t = Math.max(0, Math.min(1, (at - a.stamp) / (b.stamp - a.stamp)));
        const cars = this.road.cars.map((car) => {
            const since = car.since == null ? this.carSince : car.since;
            const get = (s) => car.since == null ? s.car : s.adjacent.find((o) => o.lane === car.lane && same(o,car));
            const select = s => {
                if (s.stamp < since) return null;
                const o=get(s);
                return same(o,car) && o.lane===car.lane ? o : null;
            };
            const x=filtered(samples,i,select,bodyLimits), y=filtered(samples,i+1,select,bodyLimits);
            const blend = a.stamp >= since && same(x, car) && same(y, car);
            const start = blend ? x : get(samples.find((s) => s.stamp >= since && same(get(s),car)));
            return Object.assign({}, car, {
                x: blend ? longitudinal(x,y,t,b.stamp-a.stamp) : start.x,
                lateral: blend ? mix(x.lateral,y.lateral,t) : start.lateral,
                width: blend ? mix(x.width,y.width,t) : start.width,
                alpha: fade(now-this.origin-since, VEHICLE_IN) });
        });
        // Put side boundaries on the same delayed clock as their cars.
        // Never reconstruct a lost lane or interpolate across a lane swap.
        const sides = this.road.sides.map((side) => {
            const match = (l) => l.id === side.id && Math.abs(l.center-side.center) < .5;
            const select=s => s.sides.find(match);
            const x=filtered(samples,i,select,edgeLimits), y=filtered(samples,i+1,select,edgeLimits);
            if (!x || !y || !samples.slice(i).every(s => s.sides.some(match))) return side;
            return { id:side.id, center:mix(x.center,y.center,t), width:mix(x.width,y.width,t) };
        });
        return Object.assign({}, this.road, { width:mix(a.width,b.width,t), cars, sides,
            offset:this.road.sign*mix(a.offset,b.offset,t),
            gapPhase:fade(now-this.origin-this.gapSince,250),
            phase:fade(now-this.origin-samples[samples.length-1].changeSince, 500),
            alpha:fade(now-this.origin-this.since, ROAD_IN) });
    }
}
Traffic030.SHOW_HELD = false;
module.exports = { Traffic030, sceneFrame, FRESH_MS, HOLD_MS };
