// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SichtAbsicht 030.016.002. This is a lane-relative schematic, not an AR
// projection. No guessed adjoining lanes, road curvature, radar alerts or
// tracks that persist after a detection is gone. Motion beyond the newest
// sample is bounded to DRY_MS and fades from its first millisecond.
const { states, assist, longitudinal, relativeSpeed } = require('./assistance030');
const { Takeover } = require('./takeover030');
const FRESH_MS = 300;
// SichtAbsicht sends the lanes from left to right, and a lane's place in
// that list is all there is of its place on the road: centerY is 0 for each
// one, on every drive, and the stock HMI does not read it either (nor
// guesses from the IDs). positionY, the car's and an object's, is a share of
// the lane's width from the middle of its own lane: over the drives of 23 to
// 25 Dec 2026 (55908 samples) it never left -0.5..0.5, and in a lane change it
// runs to one end and goes on from the other in the next lane. More than
// EDGE is no place in the lane.
const EDGE = .55;
// In a lane change the road goes on, seen from the next lane, if the car is
// where it was within this share of the way between the two lanes. The car
// sets its place back to the middle of the new lane at the change (26 Dec
// 2026: 0.33 to 0.00, two thirds of the way); one that did not move while
// its lane took another number is the whole way off.
const STEP = .75;
// positionY grows to the left: 1 as the road
// frame of the scene has it. On the drive of 25 Dec 2026 the ego lane's
// offset had the sign of the camera's (LaneBoundariesLegacy: the middle
// between the left and the right line, left positive) in each of its five
// stretches, both ways, a lane change among them.
const LEFT = 1;
// Below this ego speed (m/s) the car stands.
const STAND_MS = .3;
// sHUD Driving's damping window and default UiConfig entrance durations.
// Never fade a withdrawn detection out on the glass.
const DELAY = 100, ROAD_IN = 1000, VEHICLE_IN = 500;
// Playout buffer. The picture shows the road as it was PLAYOUT ms behind
// the best observed transport delay, always between two real samples.
// The head unit's JS and 030 delivery stall for 300-500 ms several times a
// minute; chosen by replaying two drives (see test/playout030.js).
const PLAYOUT = 400;
// When the buffer runs dry, lanes and vehicles continue along their last
// observed velocity for at most DRY_MS while the vehicles fade out. Then
// only the last lane geometry stays, fading, for up to LANE_HOLD_MS.
const DRY_MS = 200, LANE_HOLD_MS = 1000, OUTAGE_MS = DRY_MS + LANE_HOLD_MS;
// After a dry spell vehicles and lanes return over RETURN_MS, not at once.
const RETURN_MS = 200;
// The two monotonic clocks drift (270-550 ppm in real drives). The best
// offset may rise by at most RISE ms per ms of arrival time, so a slow
// drift never leaves the road hidden, while a sudden +250 ms latency step
// still counts as late for about 250 s.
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
const highlighted = (o) => !!o && (o.highlighting === 2 || o.highlighting === 'WARNING');
function assistanceWarning(ego) {
    // Do not paint ordinary lane edges during a departure or handover.
    const lsa = ego.lsaState, acc = ego.accState;
    const warns = (v) => v === 3 || v === 4 || v === 'VISIBLE_WARNING_LANE_CHANGE' ||
        v === 'VISIBLE_WARNING_LANE_DEPARTURE';
    return (lsa && (warns(lsa.laneMarkingDisplayLeft) || warns(lsa.laneMarkingDisplayRight))) ||
        (acc && (acc.accState === 3 || acc.accState === 'TAKE_OVER_REQUEST' ||
            acc.followingState === 4 || acc.followingState === 'TAKE_OVER_REQUEST'));
}
// Whether the car asks the driver to take over, in either field and whatever
// the frame is for: true, false, or null when it does not say.
function takeoverOf(s) {
    const ego = s && s.egoVehicle;
    if (!ego || typeof ego !== 'object') return null;
    const { acc, follow } = states(ego);
    return acc === 3 || follow === 4 ? true : acc < 0 || follow < 0 ? null : false;
}
// why, for the road recording: what made it invalid (1 no scene, 2 its state,
// time or lists, 3 the own lane's or the cruise control's state, 4 an
// object's marking), or 5: valid, with an object left out.
function sceneFrame(s) {
    if (!s || typeof s !== 'object') return { status: 'invalid', why: 1 };
    if (s.displayState === 'DO_NOT_DISPLAY' || s.displayState === 0) return { status: 'hidden' };
    const ego = s.egoVehicle, lanes = s.lanes, objects = s.detectedObjects, t = s.sourceTimeStamp;
    // A warning counts in a reduced view too: the generic road, which may
    // stand in for that view, gives way to it as this one does.
    if (s.displayState === 'DISPLAY_REDUCED' || s.displayState === 2)
        return { status: ego && assistanceWarning(ego) || Array.isArray(objects) && objects.some(highlighted) ? 'warning' : 'reduced' };
    if (!(s.displayState === 'DISPLAY' || s.displayState === 1) || !t || !id(t.seconds) ||
        !id(t.nanoSeconds) || t.nanoSeconds >= 1e9 || !ego || !id(ego.laneId) ||
        !Array.isArray(lanes) || lanes.length > 32 || !Array.isArray(objects) || objects.length > 256)
        return { status: 'invalid', why: 2 };
    if (assistanceWarning(ego) || objects.some(highlighted))
        return { status: 'warning' };
    const matches = lanes.filter((l) => l && l.laneId === ego.laneId);
    const lane = matches[0];
    // No lane of the car's own to draw; why goes into the recording.
    const none = matches.length !== 1 ? 6 : lane.available !== true ? 7 : !range(lane.width, 2, 6) ? 8 : !range(ego.positionY, -EDGE, EDGE) ? 9 : 0;
    if (none) return { status: 'geometry', why: none };
    const state = states(ego);
    if ((ego.lsaState && (state.left < 0 || state.right < 0 || state.change < 0)) ||
        (ego.accState && (state.acc < 0 || state.follow < 0))) return { status: 'invalid', why: 3 };
    // The lane before the car's own in the list is the left one, the lane
    // after it the right one. center: metres from the middle of the own lane.
    const own = lanes.indexOf(lane), sides = [];
    for (const left of [1, -1]) {
        const l = lanes[own - left];
        if (l && l.available === true && id(l.laneId) && range(l.width, 2, 6) &&
            lanes.filter((o) => o && o.laneId === l.laneId).length === 1)
            sides.push({ id:l.laneId, center:left*(l.width+lane.width)/2, width:l.width });
    }
    const offset = -ego.positionY*lane.width;
    const cars = [], neighbors = [], known = new Map();
    for (const o of objects) if (o) known.set(o.objectId, (known.get(o.objectId) || 0) + 1);
    let why = 0;
    for (const o of objects) {
        // A marking we do not know, or cannot read, may be a warning: no road then.
        if (!o || [0, 1, 'NONE', 'FOLLOWING'].indexOf(o.highlighting) < 0) return { status: 'invalid', why: 4 };
        // An object without a place, or two under one ID, is left out alone:
        // the G65 leaves its slot empty and keeps the road.
        if (!id(o.objectId) || known.get(o.objectId) > 1 || !id(o.laneId) ||
            !Number.isFinite(o.positionX) || !Number.isFinite(o.positionY)) { why = 5; continue; }
        const kind = typeOf(o.classification);
        const small = kind === 'cycle' || kind === 'motorbike';
        const side = sides.find((l) => l.id === o.laneId);
        if (!kind || (!side && o.laneId !== lane.laneId) || o.positionX <= 0 || o.positionX > 160 ||
            Math.abs(o.positionY) > EDGE ||
            !range(o.width, small ? .2 : 1, small ? 1.4 : 3.5) || !range(o.length, small ? .7 : 2, small ? 3.3 : 30) ||
            !range(o.height, .8, 5)) continue;
        (side ? neighbors : cars).push({ id:o.objectId, kind, lane:o.laneId, x:o.positionX,
            lateral:offset+(side ? side.center : 0)+o.positionY*(side || lane).width, v:relativeSpeed(o, ego), width:o.width,
            following:o.highlighting === 1 || o.highlighting === 'FOLLOWING' });
    }
    neighbors.sort((a,b) => a.x-b.x || a.id-b.id);
    if (cars.concat(neighbors).filter((o)=>o.following).length>1) {
        cars.length=0;
        neighbors.length=0;
    }
    cars.sort((a, b) => Number(b.following) - Number(a.following) || a.x - b.x || a.id - b.id);
    return { why, stamp: t.seconds * 1000 + t.nanoSeconds / 1e6,
        status: cars.length ? 'vehicles' : objects.length ? 'objects' : 'lanes',
        road: { lane: lane.laneId, width: lane.width, cars: cars.slice(0, 2), sides, neighbors,
                offset, state } };
}
// The car went over to a lane beside its own: how far to the left that lane
// lies, in metres, or null when the samples do not say so.
function across(before, road) {
    const to = before.sides.find((l) => l.id === road.lane), from = road.sides.find((l) => l.id === before.lane);
    const step = to ? to.center : from ? -from.center : null;
    return step !== null && before.road && Math.abs(road.offset - step - before.offset) < STEP * Math.abs(step) ? step : null;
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
// The ACC cues both a and b allow: the same mode, the smaller gap level.
function cues(a, b) {
    const acc = !!(a.acc && b.acc), mode = a.assist && a.assist === b.assist ? a.assist : null;
    return { acc, gap: acc ? Math.min(a.gap, b.gap) : 0, assist: mode,
        assistGap: mode ? Math.min(a.assistGap, b.assistGap) : 0, go: !!(a.go && b.go) };
}


// A frame's source time in ms, or null.
function stampOf(s) {
    const t = s && s.sourceTimeStamp;
    return t && id(t.seconds) && id(t.nanoSeconds) && t.nanoSeconds < 1e9 ? t.seconds * 1000 + t.nanoSeconds / 1e6 : null;
}
// BMW says every 80 ms or so that it withholds the road; a second without
// a word is no word.
const WITHHELD_MS = 1000;
// Once the source's clock started again, a frame this much further on than
// arrival time allows is one of the clock before. The run that proves a new
// clock has no larger steps than STEP_MS, and all in all goes on as time
// does, but for PACE_MS (the head unit stalls for up to 500 ms).
const STRAY_MS = 150, STEP_MS = 1000, PACE_MS = 500;
class Traffic030 {
    constructor(clock, options) {
        this.now = clock;
        this.playout = options && Number.isFinite(options.playout) ? options.playout : PLAYOUT;
        this.active = false;
        this.counts = { gaps: 0, jumps: 0, late: 0, switches: 0, losses: 0,
            withdrawals: 0, cautions: 0, rejected: 0, holds: 0 };
        // The newest source time of any frame; when BMW last said, in a
        // newer frame than any before, that it withholds the road.
        this.mark = null;
        this.withheldAt = null;
        this.unstamped = false;
        // After a restart of the source's clock: arrival minus source time
        // of the quickest frame that proved it, which follows the drift of
        // the two clocks and nothing faster. And the source time of a
        // stray frame, while it is looked at.
        this.offset = this.stray = null;
        this.offsetAt = 0;
        // What stands until the source takes it back: any warning, and by
        // itself the request to take over. And, with neither of them, the
        // clock: frames that never catch up with it are of a new one.
        const rules = { later: (a, b) => a > b && a !== this.stray, next: (a, b) => a > b && a - b < STEP_MS,
            paced: (r, now) => Math.abs((r.last - r.first) - (now - r.from)) <= PACE_MS };
        this.warned = new Takeover(rules);
        this.asked = new Takeover(rules);
        this.epoch = new Takeover(rules);
        // What the warning came from: a frame without it says nothing of it.
        this.warnedBy = { ego: false, objects: false };
        // For the speed-cover test: a sample said the car moves (kept until
        // unlatch(), whatever clears the picture meanwhile), and when one
        // last said anything but a standstill.
        this.moved = false;
        this.unrestAt = -Infinity;
        this.clear('off');
    }
    clear(status) {
        if (this.trace && status === 'down') this.trace.add({status},this.now());
        // Only a real outage (or an expired renderer layer) re-arms the
        // continuity check; a dry spell inside the buffer never clears.
        if (status === 'off' || status === 'down') this.recovering = false;
        else if (status === 'stale' || status === 'timing') this.recovering = true;
        if (status === 'off' || status === 'down') {
            for (const k of [this.warned, this.asked, this.epoch]) k.clear();
            this.offset = this.stray = null;
        }
        this.status = this.warned.on ? 'warning' : status;
        this.ego = null;
        this.samples = [];
        this.road = this.arrived = this.since = null;
        this.vis = this.laneVis = 0;
        this.visAt = null;
        this.dry = false;
        // A timeout or withdrawal invalidates the picture, not the clock.
        // Otherwise the first queued sample after a stall would make all
        // following samples look fresh by redefining the clock offset.
        if (status === 'off' || status === 'down') this.stamp = this.mark = null;
        this.withheldAt = null;
    }
    /** The car asks the driver to take over. */
    takeover() { return this.active && this.asked.on; }
    /** BMW withholds the road (reduced, or no lane it is sure of), and
     *  says so now: not a warning, an old frame or a feed that stopped. */
    withholds() {
        const age = this.withheldAt === null ? -1 : this.now() - this.withheldAt;
        return age >= 0 && age < WITHHELD_MS;
    }
    enable(value) {
        if (value === this.active) return;
        this.active = value;
        this.clear(value ? 'wait' : 'off');
    }
    /** Render point on the source clock. */
    point(now) {
        return now - this.origin - this.playout;
    }
    // The source's clock started again, and this frame is of the new one.
    // A warning still standing goes by it too: the next newer valid frame
    // without one ends it, as ever. The road finds its own way (a jump).
    _restarted(run, now) {
        const said = this.mark = run.last;
        this.offset = run.least;
        this.offsetAt = now;
        this.stray = null;
        this.epoch.clear();
        if (this.warned.on) {
            this.warned.mark = said;
            this.warned.unsure = false;
        }
    }
    push(v) {
        if (!this.active) return;
        const now = this.now();
        const scene = v && v.scene !== undefined ? v.scene : v;
        const frame = sceneFrame(scene);
        this.why = frame.why || 0;
        if (this.trace) this.trace.add(frame, now);
        // Never lowered by one frame: only a provider that went (down), or
        // a long run of frames, starts its clock again. After such a run a
        // frame of the clock before is far ahead: it can warn, no more.
        const said = stampOf(scene), stray = said !== null && this.offset !== null && now - said < this.offset - STRAY_MS;
        const newer = said !== null && !stray && (this.mark === null || said > this.mark);
        this.stray = stray ? said : null;
        if (newer) {
            this.mark = said;
            if (this.offset !== null) {
                const room = RISE * Math.max(0, now - this.offsetAt);
                this.offset += Math.max(-room, Math.min(room, now - said - this.offset));
                this.offsetAt = now;
            }
        }
        // A takeover request, before anything decides whether there is a
        // road to draw: a hidden or reduced frame asks as well.
        const request = takeoverOf(scene);
        if (request === true) {
            this.asked.ask(this.mark, now);
            if (stray) this.asked.paused();     // of when, nobody knows
        } else if (request === null || said === null || frame.status === 'invalid') this.asked.broken();
        else {
            const run = this.asked.release(said, now);
            if (run) this._restarted(run, now);
        }
        // Noted before any freshness rule, and whether or not the frame has
        // a road to draw: motion counts however it came. It only ever
        // speaks against a standstill; one is granted elsewhere.
        const v0 = scene && scene.egoVehicle ? scene.egoVehicle.absoluteVelocityX : NaN;
        if (Number.isFinite(v0) && Math.abs(v0) <= 100 && !(v0 >= 0 && v0 < STAND_MS)) {
            this.unrestAt = now;
            if (Math.abs(v0) >= STAND_MS) this.moved = true;
        }
        // Only a valid frame newer than the warning ends it: a late or
        // repeated one says nothing about now, a hidden one, or one without
        // what the warning came from, nothing about warnings.
        const ego = scene && scene.egoVehicle, objects = scene && scene.detectedObjects;
        if (frame.status === 'warning') {
            const lane = !!ego && !!assistanceWarning(ego), before = this.warned.on ? this.warnedBy : { ego: false, objects: false };
            this.warnedBy = { ego: before.ego || lane, objects: before.objects || !lane || (Array.isArray(objects) && objects.some(highlighted)) };
            this.warned.ask(this.mark, now);
            if (stray) this.warned.paused();
        }
        else if (this.warned.on) {
            const speaks = frame.status !== 'invalid' && frame.status !== 'hidden' && said !== null &&
                (!this.warnedBy.ego || !!ego) && (!this.warnedBy.objects || Array.isArray(objects));
            if (speaks && newer && !this.warned.unsure && (this.warned.mark === null || said > this.warned.mark)) this.warned.clear();
            // Or a long run of a new clock; a request has its own.
            else if (!speaks || frame.status === 'reduced' || this.asked.on) this.warned.broken();
            else {
                const run = this.warned.release(said, now);
                if (run) this._restarted(run, now);
            }
            if (this.warned.on) return;
        } else if (newer || this.asked.on) this.epoch.clear();
        else if (said !== null) {
            if (!this.epoch.on) this.epoch.ask(this.mark, now);
            const run = this.epoch.release(said, now);
            if (run) this._restarted(run, now);
        }
        if (!frame.road) {
            if (frame.status !== this.status) {
                if (frame.status === 'warning') this.counts.cautions++;
                else if (frame.status === 'hidden' || frame.status === 'reduced') this.counts.withdrawals++;
                else this.counts.rejected++;
            }
            this.clear(frame.status);
            if (frame.status === 'reduced' || frame.status === 'geometry') {
                if (newer) this.withheldAt = now;
                else if (said === null) this.unstamped = true;
            }
            return;
        }
        const stamp = frame.stamp;
        if (this.stray !== null) return;    // no road of a clock before
        if (stamp === this.stamp) return;   // never renew a duplicate

        // Two independent monotonic clocks. Measure accumulated delay
        // against the best observed offset, never against the last frame.
        const offset = now - stamp;
        if (this.stamp !== null) {
            if ((this.arrived !== null && now < this.arrived) || stamp < this.stamp || offset < this.origin - FRESH_MS) {
                this.counts.jumps++;
                this.clear('timing');
                this.stamp = null;
            } else if (offset > this.origin + DELAY) this.counts.late++;
        }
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
        // Its lease ends FRESH_MS after the render point passes its stamp.
        // A sample that arrives later than that is never drawn.
        if (this.point(now) >= stamp + FRESH_MS) return;

        let previous = this.samples[this.samples.length - 1];
        const lane = frame.road.lane;
        // step: the new lane beside the last one, from which the same road
        // goes on. A gap longer than the outage, or a new lane that is not
        // known to be beside it, starts a new history.
        const step = !previous || previous.lane === lane ? 0 : stamp - previous.stamp < FRESH_MS ? across(previous, frame.road) : null;
        if (previous && (step === null || stamp - previous.stamp > OUTAGE_MS)) {
            if (previous.lane !== lane) this.samples.length = 0;
            else this.clear('timing');
            previous = undefined;
        }
        // The ego speed (m/s, unverified), for the bend profile only: from
        // an accepted, fresh, new sample alone. Every clear drops it.
        // An invalid velocity in an accepted sample drops the last one.
        this.ego = Number.isFinite(ego.absoluteVelocityX) && Math.abs(ego.absoluteVelocityX) <= 100 ?
            { v: ego.absoluteVelocityX, at: now, stamp } : null;
        const continuous = !!previous;
        // Vehicles and lane edges continue only across contiguous samples.
        const near = continuous && stamp - previous.stamp < FRESH_MS ? previous : null;
        const car = target(frame, near && near.car);
        // Every car the last sample had, by its lane.
        const had = near ? [near.car].concat(near.adjacent).filter(Boolean) : [];
        const was = step ? had.find((o) => same(o, car) && o.lane === car.lane) : near && near.car;
        const tracked = !!near && same(was, car);
        if (near && near.car && !tracked) {
            if (car) this.counts.switches++;
            else this.counts.losses++;
        }
        if (!continuous) {
            this.samples.length = 0;
            this.since = stamp;
            this.firstArrival = now;
            this.vis = this.laneVis = 1;
            this.dry = false;
            this.visAt = null;
            if (this.status !== 'timing') this.status = 'wait';
        }
        const r = frame.road, state = r.state;
        if (car) car.since = tracked ? was.since : stamp;
        const adjacent = [];
        for (const l of r.sides) {
            const candidate = r.neighbors.find((o) => o.lane === l.id && !o.following);
            if (!candidate) continue;
            const old = had.find((o) => same(candidate,o) && l.id === o.lane);
            candidate.since = old ? old.since : stamp;
            adjacent.push(candidate);
        }
        const sample = { stamp, arrived: now, lane, width:r.width, car, adjacent, state, offset:r.offset, step:step || 0, sides:r.sides };
        sample.changeSince = near && near.state.change === state.change ? near.changeSince : stamp;
        this.samples.push(sample);
        // Keep what the render point still needs: one sample before it for
        // damping and velocity, and every later sample.
        const at = this.point(now);
        while (this.samples.length > 64 || (this.samples.length > 3 && this.samples[2].stamp <= at))
            this.samples.shift();
        if (!continuous) {
            this.road = null;
            return;
        }
        this.status = tracked ? 'vehicles' : frame.status === 'vehicles' ? 'objects' : frame.status;
        // A vehicle is drawn once a second contiguous sample confirms it.
        const cars = tracked ? [car] : [];
        const sides = near ? sample.sides.filter((l) => near.sides.concat({ id:near.lane, center:0 }).some((a) =>
            a.id === l.id && Math.abs(l.center-a.center+sample.step) < .5)) : [];
        for (const o of adjacent) {
            if (o.since !== stamp && sides.some((l) => l.id === o.lane)) cars.push(o);
        }
        const acc = !!(tracked && car.following && was.following && state.acc === 1 &&
            state.follow === 1 && near.state.acc === 1 && near.state.follow === 1);
        const gap = acc && state.gap > 0 ? state.gap : 0;
        const before = near && near.road;
        sample.gapSince = before && tracked && before.gap === gap ? near.gapSince : stamp;
        const mode = near ? assist(state, near.state) : null;
        // The car asks the driver to drive off (the G65's GO_REQUEST):
        // ACTIVE with REQUEST_START_DRIVING, in two frames running.
        const asks = (s) => s.acc === 1 && s.follow === 2;
        const go = !!(near && asks(state) && asks(near.state));
        const latest = this.road;
        sample.road = this.road = { lane, width:sample.width, cars, sign:LEFT, sides, offset:LEFT*r.offset,
            left:state.left, right:state.right, acc, gap, assist:mode, go,
            assistGap:mode && near.state.gap === state.gap && state.gap > 0 ? state.gap : 0,
            change:state.change > 0 && near && near.state.change === state.change ? state.change : 0,
            phase:1 };
        // A withdrawn ACC cue invalidates every queued copy of it: the
        // playout delay must never replay a cue the car has already ended.
        const fresh = this.road;
        if (latest && ((latest.assist && latest.assist !== fresh.assist) || (latest.acc && !fresh.acc) ||
            (latest.go && !fresh.go) ||
            latest.assistGap > fresh.assistGap || latest.gap > fresh.gap)) {
            for (const old of this.samples) if (old !== sample && old.road)
                old.road = Object.assign({}, old.road, cues(old.road, fresh));
        }
    }
    /** Whether any sample of a road is held, drawable yet or not. */
    holds() { return this.samples.length > 0; }
    /** The latest ego speed in m/s within the last second, or null. */
    speed() {
        const now = this.now(), e = this.ego;
        return e && now >= e.at && now - e.at < 1000 ? e.v : null;
    }
    /** Positive evidence that the car stands: the latest accepted sample
     *  is fresh twice over, independent of the playout buffer: it arrived
     *  within FRESH_MS AND its source time is within FRESH_MS of now on the
     *  best observed clock offset (a sample delivered 550 ms late is old,
     *  however recently it came). Its velocity valid, not negative and
     *  below 0.3 m/s. Unknown, invalid, stale, late or negative: false. */
    standing() {
        const now = this.now(), e = this.ego;
        if (!e || !(now >= e.at && now - e.at < FRESH_MS) || this.stamp === null || !Number.isFinite(this.origin))
            return false;
        const age = now - this.origin - e.stamp;
        return age >= 0 && age < FRESH_MS && e.v >= 0 && e.v < STAND_MS;
    }
    /** The renderer removed the road layer after a stall. True if the
     *  buffer still holds a picture to resume with. */
    expired() {
        if (this.samples.length && this.view(false, false)) return true;
        this.clear('stale');
        return false;
    }
    view(animate, forDisplay) {
        const now = this.now();
        if (this.arrived !== null && now < this.arrived) {
            this.counts.gaps++;
            this.clear('stale');
        }
        const samples = this.samples;
        if (!samples.length || this.origin == null) return null;
        const r = this.point(now);
        // a: the newest sample at or before r, b: the next one. A history's
        // first sample is not drawable alone; its successor supplies the
        // road while r is still between them.
        let i = -1;
        while (i + 1 < samples.length && samples[i + 1].stamp <= r) ++i;
        // Before a history's first sample: hold at it, the fade-in (on the
        // render clock) has not begun.
        const early = i < 0;
        if (early) i = 0;
        const a = samples[i], b = early ? null : samples[i + 1];
        const live = !!b && b.stamp - a.stamp < FRESH_MS;
        const ref = a.road || (live && b.road) || (early && samples[1] && samples[1].road) || null;
        if (!ref) {
            if (r - samples[samples.length - 1].stamp > OUTAGE_MS) this.clear('stale');
            return null;
        }
        const dryMs = live || early ? 0 : r - a.stamp;
        if (dryMs > OUTAGE_MS) {
            this.counts.gaps++;
            if (b) {
                // The source itself paused. Restart the history at b.
                samples.splice(0, i + 1);
                this.recovering = true;
                this.since = b.stamp;
                this.firstArrival = b.arrived;
                this.status = 'timing';
                b.road = null;
                this.vis = this.laneVis = 0;
                return null;
            }
            this.clear('stale');
            return null;
        }
        // Visibility ramps on the render clock: down from the first dry
        // millisecond, back up over RETURN_MS.
        const dt = this.visAt === null ? 0 : Math.max(0, Math.min(100, r - this.visAt));
        this.visAt = r;
        if (dryMs > 0) {
            if (!this.dry) {
                this.dry = true;
                this.counts.gaps++;
            }
            this.vis = Math.min(this.vis, Math.max(0, 1 - dryMs / DRY_MS));
            if (dryMs > DRY_MS) {
                if (this.status !== 'stale') this.counts.holds++;
                this.status = 'stale';
            }
            this.laneVis = Math.min(this.laneVis, Math.max(0, 1 - Math.max(0, dryMs - DRY_MS) / LANE_HOLD_MS));
        } else {
            this.dry = false;
            this.vis = Math.min(1, this.vis + dt / RETURN_MS);
            this.laneVis = Math.min(1, this.laneVis + dt / RETURN_MS);
        }
        // After an outage, require continuity on both clocks before the
        // road returns, and a live buffer: a burst already exhausted on the
        // render clock never reopens it. Never after a dry spell inside it.
        if (forDisplay && this.recovering) {
            const newest = samples[samples.length - 1];
            if (dryMs > 0 || now - this.firstArrival < 500 || newest.stamp - this.since < 500) return null;
            this.recovering = false;
            this.vis = this.laneVis = 1;
        }
        // Hard limits from the samples alone; no ramp or recovery state can
        // raise visibility above them. Vehicles and their cues live only
        // while r < a.stamp + FRESH_MS and at most DRY_MS past the newest.
        const vis = Math.min(this.vis, dryMs > 0 ? Math.max(0, 1 - dryMs / DRY_MS) : 1);
        const laneVis = Math.min(this.laneVis, Math.max(0, 1 - Math.max(0, dryMs - DRY_MS) / LANE_HOLD_MS));
        const show = vis > 0 && r - a.stamp < FRESH_MS;
        // Once the vehicles are gone, so is every cue tied to them.
        const quiet = show ? null : { cars: [], acc: false, gap: 0, change: 0, assist: null, assistGap: 0, go: false };
        // The next received sample decides identity, even across a gap too
        // long to interpolate: a vehicle it no longer has is never drawn.
        const kept = (car) => !b || same(b.car, car) || b.adjacent.some((o) => same(o, car));
        // ACC cues need both the delayed sample and the newest confirmed
        // state: a cue the car has ended never plays out from the buffer.
        const gate = cues(ref, this.road || ref);
        if (!animate) {
            // Without motion: the newest drawable sample, under the same
            // leases and dry fades; no entrance fades, no interpolation.
            const latest = this.road || ref;
            return Object.assign({}, latest, gate, quiet, show ? { cars: latest.cars.filter(kept).map((car) =>
                Object.assign({}, car, { alpha: vis })) } : null, { alpha: laneVis });
        }
        const span = live ? b.stamp - a.stamp : 0;
        const t = live ? Math.max(0, Math.min(1, (r - a.stamp) / span)) : 0;
        const ahead = Math.min(dryMs, DRY_MS) / 1000;
        // Velocity for a dry spell: only from the contiguous sample before a.
        const p = i > 0 && a.stamp - samples[i - 1].stamp < FRESH_MS ? samples[i - 1] : null;
        const rate = (f) => p ? (f(a) - f(p)) * 1000 / (a.stamp - p.stamp) : 0;
        const ra = filtered(samples, i, identity, roadLimits);
        const rb = live ? filtered(samples, i + 1, identity, roadLimits) : null;
        // Seen from a's lane until b's time comes, whatever lane b is in.
        const width = live ? b.step ? ra.width : mix(ra.width, rb.width, t) : ra.width + (a.step ? 0 : rate((s) => s.width) * ahead);
        const offset = live ? mix(ra.offset, rb.offset - b.step, t) :
            ra.offset + rate((s) => s === p ? s.offset + a.step : s.offset) * ahead;
        const cars = [];
        if (show) for (const car of ref.cars.filter(kept)) {
            const select = (s) => {
                const o = [s.car].concat(s.adjacent).find((c) => same(c, car) && c.lane === car.lane);
                return o && s.stamp >= car.since ? o : null;
            };
            const x = filtered(samples, i, select, bodyLimits);
            if (!x) continue;
            const y = live ? filtered(samples, i + 1, select, bodyLimits) : null;
            let pose, alpha = fade(r - car.since, VEHICLE_IN) * vis;
            if (y) pose = { x: longitudinal(x, y, t, span), lateral: mix(x.lateral, y.lateral, t),
                width: mix(x.width, y.width, t) };
            else if (live) continue;   // gone by the next sample: never drawn past it
            else {
                const q = p && select(p);
                const vx = Number.isFinite(x.v) ? x.v : q ? (x.x - q.x) * 1000 / (a.stamp - p.stamp) : 0;
                const vy = q ? (x.lateral - q.lateral) * 1000 / (a.stamp - p.stamp) : 0;
                pose = { x: x.x + vx * ahead, lateral: x.lateral + vy * ahead, width: x.width };
            }
            cars.push(Object.assign({}, car, pose, { alpha }));
        }
        const sides = ref.sides.map((side) => {
            const match = (l) => l.id === side.id && Math.abs(l.center-side.center) < .5;
            const select = (s) => s.sides.find(match);
            const x = filtered(samples, i, select, edgeLimits), y = live && filtered(samples, i + 1, select, edgeLimits);
            if (!x || !y) return side;
            return { id:side.id, center:mix(x.center,y.center,t), width:mix(x.width,y.width,t) };
        });
        return Object.assign({}, ref, gate, quiet, { width, cars, sides, offset:ref.sign*offset,
            gapPhase:fade(r-[a, b, samples[1]].map((s) => s && s.gapSince).concat(this.since).find((v) => v != null),250),
            phase:fade(r-a.changeSince, 500),
            alpha:fade(r-this.since, ROAD_IN) * laneVis });
    }
}
module.exports = { Traffic030, sceneFrame, FRESH_MS, PLAYOUT, DRY_MS, LANE_HOLD_MS };
