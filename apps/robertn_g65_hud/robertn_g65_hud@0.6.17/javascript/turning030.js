// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The car's yaw rate and steering angle for the G65 icon's tilt
// (scene3d/icon.js), in the G65's units: degrees a second and degrees,
// left positive.
//
// 030 names neither the unit, the offset nor the sign of what it sends:
// SpeedAcceleration.YawSpeedVehicle is a raw UInt16, YawRateProvision and
// SteeringAngleProvision are Floats. So nothing of them is used until this
// drive has proven it against what is trusted already:
//
//  - the yaw rate is a straight line of the raw value. The line is fitted
//    to the ego speed times the curvature of the lane the car drives in
//    (geometry030.js), and, by itself, to the change of the GNSS heading.
//    A fit holds with enough samples of left and of right turns, little
//    scatter, and a zero where the raw value stands while the car does.
//    Either is enough; where both hold they must agree;
//  - the steering angle is proportional to the curvature driven. How many
//    of its units a 1/m takes is the steering ratio times the wheelbase,
//    which for any car is some tens of radians or some thousands of
//    degrees: the gain tells the unit and the sign, and one in neither
//    band is refused.
//
// Until then, and again when later samples no longer fit, there is no
// value and the icon stays level. Each subscription only keeps its newest
// message; the HUD tick samples it.
const { sequence, COUNTER_MOD } = require('./drivingview030');
const { Alive } = require('./alive030');
const RAD = Math.PI / 180;
const IFACE = { speed: 'de.bmw.chassis.SpeedAcceleration', yaw: 'de.bmw.chassis.YawRateProvision',
    steer: 'de.bmw.chassis.SteeringAngleProvision' };
const EVENT = { speed: 'YawSpeedVehicle', yaw: 'yawRate', steer: 'steeringAngleDriver' };
// Valid and secured, or valid (the three qualifiers share the codes).
const GOOD = { SIGNALWERT_IST_GUELTIG_UND_ABGESICHERT_UND_PLAUSIBILISIERT: 1, SIGNALWERT_IST_GUELTIG: 2, SIGNALWERT_PLAUSIBEL: 1,
    SIGNALWERT_GUELTIG: 2, GESICHERT: 1, GUELTIG: 2 };
const DATA = { EVENT_DATA_AVAILABLE: 0, EVENT_DATA_AVAILABLE_REDUCED: 1 };
const FRESH_MS = 300;
// The G65 filters the yaw rate with a PT1 of 180 ms (OdometryUseCases).
const TAU_MS = 180;
// Samples: one every SAMPLE_MS; a turn from TURN deg/s (or 1/m) on.
const SAMPLE_MS = 500, TURN = 1, TURN_K = 0.001, MIN_SPEED = 4, STEER_SPEED = 25;
const NEED = 15, NEED_ALL = 60, HOLD = 200;
const R2 = 0.85, R2_LOST = 0.6, AGREE = 0.3, ZERO = 1, STILL = 10;
const HEADING_MS = 900, HEADING_MAX_MS = 2500;
// 1/m to steering angle: radians, and the same in degrees.
const GAIN = [20, 200], STEER_ZERO = 10;
// No valid yaw rate for so long while driving: the other source.
const SWITCH_MS = 10000;
// Faster than this on average, a source is dropped for the run.
const MIN_INTERVAL_MS = 8, INTERVALS = 100;

const code = (v, names) => (typeof v === 'string' ? (Object.prototype.hasOwnProperty.call(names, v) ? names[v] : -1) : Number.isInteger(v) ? v : -1);

// A line y = slope · (x − zero) through samples kept in three groups, left
// turns, straight and right turns, each halved at HOLD: an hour of straight
// motorway does not wash out the turns.
class Fit {
    constructor(turn) { this.turn = turn; this.clear(); }
    clear() { this.bins = [0, 1, 2].map(() => ({ n: 0, w: 0, x: 0, y: 0, xx: 0, xy: 0, yy: 0 })); this.x0 = null; }
    add(x, y) {
        if (this.x0 === null) this.x0 = x;   // near the values: no loss of digits
        const b = this.bins[y >= this.turn ? 0 : y <= -this.turn ? 2 : 1], d = x - this.x0;
        if (b.w >= HOLD) for (const k of ['w', 'x', 'y', 'xx', 'xy', 'yy']) b[k] /= 2;
        b.n++; b.w++; b.x += d; b.y += y; b.xx += d * d; b.xy += d * y; b.yy += y * y;
    }
    get n() { return this.bins.map((b) => b.n); }
    // { slope, zero, r2 } or null: too few samples of one kind.
    line() {
        const [l, s, r] = this.n;
        if (l < NEED || r < NEED || l + s + r < NEED_ALL) return null;
        const t = { w: 0, x: 0, y: 0, xx: 0, xy: 0, yy: 0 };
        for (const b of this.bins) for (const k of Object.keys(t)) t[k] += b[k];
        const xx = t.xx - t.x * t.x / t.w, yy = t.yy - t.y * t.y / t.w, xy = t.xy - t.x * t.y / t.w;
        if (!(xx > 0) || !(yy > 0) || xy === 0) return null;
        const slope = xy / xx;
        return { slope, zero: this.x0 + t.x / t.w - t.y / t.w / slope, r2: xy * xy / (xx * yy) };
    }
}

// The newest message of one source. Only one whose own counter goes on is
// news, not a few old ones in turn (alive030.js, drivingview030.js); a value counts with a good qualifier and for FRESH_MS.
class Signal {
    constructor(name, read) { this.name = name; this.read = read; this.clear(); this.since = null; this.gaps = 0; this.first = null; this.off = false; }
    clear() { this.alive = new Alive(); this.counters = {}; this.v = null; this.at = -Infinity; this.q = -1; }
    take(raw, now) {
        if (this.first === null) this.first = now;
        this.gaps++;
        const m = this.read(raw);
        const news = m.round ? this.alive.take(m.count, now) && this.alive.running :
            m.count !== null && sequence(this.counters, 'n', m.count, now, true) === 'new';
        this.q = m.q;
        if (!m.ok) this.v = null;
        else if (news) { this.v = m.v; this.at = now; }
        return news && m.ok;
    }
    // Mean interval so far, ms, once INTERVALS have come.
    interval(now) { return this.gaps < INTERVALS ? null : (now - this.first) / (this.gaps - 1); }
    value(now) { return this.v !== null && now >= this.at && now - this.at < FRESH_MS ? this.v : null; }
}
function readSpeed(m) {
    m = m || {};
    const v = m.yawVelocityVehicle, q = code(m.qualifierYawVelocityVehicle, GOOD), a = m.aliveYawVelocityVehicle;
    return { v, q, round: true, count: a,
        ok: (q === 1 || q === 2) && Number.isInteger(v) && v >= 0 && v < 65535 };
}
const readFloat = (name, qualifier, available) => (m) => {
    m = m || {};
    const s = m[name] || {}, v = s[name], q = code(m[qualifier], GOOD), a = code(m[available], DATA);
    return { v, q, count: Number.isInteger(m.counter) && m.counter >= 0 && m.counter < COUNTER_MOD ? m.counter : null,
        ok: (q === 1 || q === 2) && (a === 0 || a === 1) && s.invalidFlag === false && Number.isFinite(v) && Math.abs(v) < 2000 };
};
const SOURCES = {
    speed: () => new Signal('YawSpeedVehicle', readSpeed),
    yaw: () => new Signal('YawRateProvision', readFloat('yawRate', 'qualifierYawRate', 'eventDataQualifier')),
    steer: () => new Signal('SteeringAngleProvision', readFloat('steeringAngleDriver', 'qualifierSteeringAngleDriver', 'evenDataQualifier'))
};
const holds = (l, r2) => !!l && l.r2 >= r2;
const alike = (a, b) => Math.sign(a.slope) === Math.sign(b.slope) && Math.abs(a.slope - b.slope) <= AGREE * Math.max(Math.abs(a.slope), Math.abs(b.slope));

class Turning030 {
    // opts: now(), speed() (m/s or null), standing(), shape() (the newest
    // lane clothoid or null), watch(iface, handlers, reset) (returns its
    // stop), log.
    constructor(opts) {
        this.o = opts;
        this.log = opts.log;
        this.signals = { steer: SOURCES.steer() };
        this.stops = {};
        this.kind = 'speed';
        this._yawSource('speed');
        this.steerFit = new Fit(TURN_K);
        this.steer = null;
        this.sampledAt = this.steerAt = -Infinity;
        this.shapeAt = null;
        this.on = false;
        this.degrees = false;
        this.changed = 0;
        this._gone();
    }
    // A source of the yaw rate, with nothing known of it yet.
    _yawSource(kind) {
        this.kind = kind;
        this.signals.yaw = SOURCES[kind]();
        this.lane = new Fit(TURN);
        this.gnss = new Fit(TURN);
        this.still = { n: 0, sum: 0 };
        this.yaw = null;
        this.waitAt = null;
    }
    _gone() {
        this.mean = { n: 0, sum: 0 };
        this.base = null;
        this.out = null;
        this.outAt = null;
    }
    enable(on) {
        on = !!on;
        if (on === this.on) return;
        this.on = on;
        if (on) { this._watch('yaw'); this._watch('steer'); return; }
        for (const k of Object.keys(this.stops)) this._stop(k);
        this._gone();
    }
    _watch(slot) {
        const s = this.signals[slot], key = slot === 'steer' ? 'steer' : this.kind;
        s.clear(); s.gaps = 0; s.first = null;
        if (s.off) return;
        this.stops[slot] = this.o.watch(IFACE[key], { [EVENT[key]]: (v) => this._take(slot, s, v) }, (why) => {
            s.clear();
            if (slot === 'yaw') { this._gone(); if (why === 'error') this.failed = true; }
        });
    }
    _stop(slot) {
        const stop = this.stops[slot];
        delete this.stops[slot];
        if (stop) stop();
        this.signals[slot].clear();
    }
    _take(slot, s, v) {
        const now = this.o.now();
        if (s.take(v, now) && slot === 'yaw') { this.mean.n++; this.mean.sum += s.v; }
        if (s.gaps !== INTERVALS) return;
        const ms = s.interval(now);
        this._info(s.name + ' arrives every ' + Math.round(ms) + ' ms' + (ms < MIN_INTERVAL_MS ? ', too often: not read in this run' : ''));
        if (ms < MIN_INTERVAL_MS) { s.off = true; this._stop(slot); }
    }
    _info(text) { if (this.log) this.log.info('030 turning: ' + text); }
    _event(name) { if (this.log && this.log.event) this.log.event('tilt.' + name); }
    // The GNSS heading, a compass's (clockwise) on 030; null: no fix. Its
    // unit counts as degrees once a value says so.
    heading(h) {
        const now = this.o.now(), b = this.base;
        if (!this.on || typeof h !== 'number' || !Number.isFinite(h)) { this.base = null; return; }
        if (Math.abs(h) > 6.2832) this.degrees = true;
        if (b && now >= b.at && now - b.at < HEADING_MS) return;
        const m = this.mean, v = this.o.speed();
        this.base = { h, at: now };
        this.mean = { n: 0, sum: 0 };
        if (!b || now < b.at || now - b.at > HEADING_MAX_MS || !this.degrees || !m.n || !(v >= MIN_SPEED)) return;
        let d = h - b.h;
        d -= 360 * Math.round(d / 360);
        this.gnss.add(m.sum / m.n, -d * 1000 / (now - b.at));
        this._judge();
    }
    // Whether what was gathered makes the yaw rate a known line.
    _judge() {
        const was = this.yaw, need = was ? R2_LOST : R2, z = this.still.n >= STILL ? this.still.sum / this.still.n : null;
        const lane = this.lane.line(), gnss = this.gnss.line();
        const fit = (l) => holds(l, need) && (z === null || Math.abs(l.slope * (z - l.zero)) <= ZERO) ? l : null;
        const a = fit(lane), b = fit(gnss);
        const clash = !!(a && b && !alike(a, b));
        let yaw = clash ? null : a || b;
        if (yaw && was && !alike(was, yaw)) yaw = null;
        if (yaw) yaw = { slope: yaw.slope, zero: z === null ? yaw.zero : z, r2: yaw.r2, by: (a ? 1 : 0) + (b ? 2 : 0) };
        this.yaw = yaw;
        if (!!yaw === !!was) return;
        this.changed++;
        this._event(yaw ? 'yaw' : 'yaw-lost');
        if (yaw) this._info(this.signals.yaw.name + ' is ' + yaw.slope.toFixed(5) + ' deg/s a unit from ' + yaw.zero.toFixed(1) +
            ' (r2 ' + yaw.r2.toFixed(2) + ', by ' + ['', 'the lane', 'GNSS', 'the lane and GNSS'][yaw.by] + ')');
        else {
            this._info(this.signals.yaw.name + (clash ? ' fits the lane and GNSS differently' : ' no longer fits') + ': no tilt by it until it does');
            // Two fits that differ stay, and nothing counts while they do.
            if (clash) return;
            this.lane.clear(); this.gnss.clear();
            this.still = { n: 0, sum: 0 };
        }
    }
    _judgeSteer() {
        const l = this.steerFit.line(), was = this.steer;
        let s = null;
        if (holds(l, was ? R2_LOST : R2)) {
            const gain = Math.abs(1 / l.slope);
            const unit = gain >= GAIN[0] && gain <= GAIN[1] ? 1 / RAD : gain >= GAIN[0] / RAD && gain <= GAIN[1] / RAD ? 1 : 0;
            if (unit && Math.abs(l.zero * unit) <= STEER_ZERO) s = { scale: Math.sign(l.slope) * unit, gain, r2: l.r2 };
        }
        if (s && was && s.scale !== was.scale) s = null;
        this.steer = s;
        if (!!s === !!was) return;
        this.changed++;
        this._event(s ? 'steering' : 'steering-lost');
        if (s) this._info('SteeringAngleProvision is in ' + (Math.abs(s.scale) === 1 ? 'degrees' : 'radians') + ', ' +
            (s.scale > 0 ? 'left' : 'right') + ' positive (' + Math.round(s.gain) + ' for 1/m, r2 ' + s.r2.toFixed(2) + ')');
        else { this._info('SteeringAngleProvision no longer fits: no tilt by it until it does'); this.steerFit.clear(); }
    }
    // The yaw rate now, deg/s left positive, unfiltered, or null.
    _yawNow(now) {
        const v = this.signals.yaw.value(now);
        return this.yaw && v !== null ? this.yaw.slope * (v - this.yaw.zero) : null;
    }
    _gather(now) {
        const v = this.signals.yaw.value(now), w = this.signals.steer.value(now), speed = this.o.speed();
        // The other source, once this one gives nothing while driving.
        if (v !== null || !(speed >= MIN_SPEED)) this.waitAt = null;
        else if (this.waitAt === null) this.waitAt = now;
        if (this.kind === 'speed' && (this.failed || this.signals.yaw.off || (this.waitAt !== null && now - this.waitAt >= SWITCH_MS))) {
            this._info('YawSpeedVehicle gives nothing usable: YawRateProvision instead');
            this._stop('yaw');
            this._yawSource('yaw');
            this._gone();
            this._watch('yaw');
            return;
        }
        if (now - this.sampledAt < SAMPLE_MS) return;
        if (v !== null && this.o.standing()) {
            this.sampledAt = now;
            const s = this.still;
            if (s.n >= HOLD) { s.n /= 2; s.sum /= 2; }
            s.n++; s.sum += v;
            return;
        }
        if (!(speed >= MIN_SPEED)) return;
        const shape = this.o.shape(), lane = shape && shape.at !== this.shapeAt && now - shape.at < 150 ? shape : null;
        const yaw = this._yawNow(now);
        if (!lane && yaw === null) return;
        this.sampledAt = now;
        if (lane) this.shapeAt = lane.at;
        if (lane && v !== null) { this.lane.add(v, speed * lane.k / RAD); this._judge(); }
        // The curvature driven: the proven yaw rate's, else the lane's.
        const k = yaw !== null ? yaw * RAD / speed : lane ? lane.k : null;
        if (w !== null && k !== null && speed <= STEER_SPEED) { this.steerFit.add(w, k); this._judgeSteer(); }
    }
    // { yawRate, steering } for the tilt, each 0 while not proven or not
    // there, as the G65 takes a missing one.
    view(now) {
        if (!this.on) return null;
        this._gather(now);
        const u = this._yawNow(now), dt = this.outAt === null ? Infinity : Math.max(0, now - this.outAt);
        this.outAt = now;
        if (u === null) this.out = null;
        else this.out = this.out === null ? u : this.out + (u - this.out) * dt / (dt + TAU_MS);
        const w = this.signals.steer.value(now);
        return { yawRate: this.out || 0, steering: this.steer && w !== null ? w * this.steer.scale : 0 };
    }
    // For the road recording (roadrecord030.js): the raw values as they
    // are, and what is made of them.
    raw() {
        const now = this.o.now(), y = this.signals.yaw, s = this.signals.steer;
        return { yaw: y.value(now), qualifier: y.q < 0 || y.q > 15 ? -1 : y.q + (this.kind === 'yaw' ? 100 : 0),
            float: this.kind === 'yaw', steering: s.value(now) };
    }
    state() {
        const l = this.lane.line(), g = this.gnss.line(), s = this.steerFit.line(), now = this.o.now();
        return { source: this.kind === 'yaw' ? 2 : 1, proven: this.yaw ? this.yaw.by : 0, lane: l, laneN: this.lane.n, gnss: g, gnssN: this.gnss.n,
            still: this.still.n >= 1 ? this.still.sum / this.still.n : null, steering: this.steer ? this.steer.scale : 0, steer: s,
            steerN: this.steerFit.n, interval: this.signals.yaw.interval(now), changed: this.changed };
    }
}
module.exports = { Turning030, Fit, Signal, readSpeed, IFACE, EVENT, FRESH_MS, TAU_MS, SAMPLE_MS, NEED, NEED_ALL, INTERVALS, SWITCH_MS, GAIN, RAD };
