// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// navigation.ADAS on 030: the predictive route profile BMW navigation
// prepares for the driver assistance. Getters only (no notifier), so the
// HUD polls them, at most once a second and only while a bend is shown
// and the car moves. Read-only.
//
// SlopeHud receives a JoyRoadbook curveSeverity from navigation and maps
// it to its chevron tightness: 0 default, 1-2 min, 3-4 medium, 5 and more
// max. The 030 has no severity. It is derived here from the smallest
// curve radius of curveProfileNavGraph2 that covers the bend.
//
// Unverified: the radius code is an undocumented UInt8. It is read as
// metres / RADIUS_STEP, with 0 and 255 as no value, and every new raw
// profile is logged (up to LOG_LIMIT lines) so a drive can calibrate it.
//
// The bend speed warning compares estimatedSpeedProfileNavGraph2 with the
// car's speed (warningLevel below). Telemetry only: Projection logs the
// level and draws nothing until it is calibrated on a car.
// navGraphSpeedHazardEvent carries only hazard IDs and offsets, no
// speed, so it is not used.
const IFACE = 'de.bmw.infotainment.navigation.ADAS', INSTANCE = '1';
const POLL_MS = 1000, TTL_MS = 2500, TIMEOUT_MS = 800, PROXY_RETRY_MS = 30000;
const RADIUS_STEP = 10, LOG_LIMIT = 24;
const CURVE = 'curveProfileNavGraph2', ESTIMATE = 'estimatedSpeedProfileNavGraph2';

// Radius in metres to a SlopeHud-style severity. Local thresholds.
const SEVERITY = [[50, 6], [80, 5], [130, 4], [200, 3], [300, 2], [500, 1]];
function severityOf(radius) {
    if (!Number.isFinite(radius)) return null;
    for (const [limit, severity] of SEVERITY) if (radius < limit) return severity;
    return 0;
}
// ChevronTightness, from curveSeverity as SlopeHud maps it.
function tightness(severity) {
    if (!Number.isInteger(severity) || severity <= 0) return 'default';
    return severity <= 2 ? 'min' : severity <= 4 ? 'medium' : 'max';
}
const code = (v) => Number.isInteger(v) && v > 0 && v < 255 ? v * RADIUS_STEP : null;
const length = (v) => Number.isInteger(v) && v > 0 && v < 65535 ? v : null;
// EstimatedSpeedNavGraph2: 5 km/h bands, 0 is under 6 km/h, 1 is 6-10,
// 49 is 246-250. The upper edge of the band, so a rounding never warns.
// 50 (over 250), 62 (not available) and 63 (invalid): no value.
const SPEED = ['LESSTHAN_6_KM_S_H'];
for (let n = 1; n < 50; ++n) SPEED.push('_' + (5 * n + 1) + '_MINUS_' + (5 * n + 5) + '_KM_S_H');
function band(v) {
    const n = typeof v === 'string' ? SPEED.indexOf(v) : v;
    return Number.isInteger(n) && n >= 0 && n < 50 ? 5 * n + 5 : null;
}

// The three segments as [{ value, from, to }] along the route, or null
// when none is usable. Only confirmed coverage counts: a segment with a
// missing, 0 or 65535 length covers nothing and ends the list.
function segments(v, name, decode) {
    if (!v || typeof v !== 'object') return null;
    const out = [];
    let at = 0;
    for (const i of [1, 2, 3]) {
        const x = decode(v[name + i + 'NavGraph2']), l = length(v[name + i + 'LengthNavGraph2']);
        if (l === null) break;
        if (x !== null) out.push({ value: x, from: at, to: at + l });
        at += l;
    }
    return out.length ? out : null;
}
// Radii in metres.
const profile = (v) => segments(v, 'radius', code);
// Estimated speeds in km/h.
const speeds = (v) => segments(v, 'estimatedSpeed', band);
// The smallest value of a segment that overlaps [range, range + 100 m].
function radiusAt(list, range) {
    const from = Math.max(0, range || 0), to = from + 100;
    let best = Infinity;
    for (const s of list || []) if (s.from <= to && s.to >= from) best = Math.min(best, s.value);
    return Number.isFinite(best) ? best : null;
}
// JoyRoadbook warningLevel, our derivation: the share by which the car
// is faster than the estimated bend speed, doubled, 0-100, in steps of 5.
// 15 % too fast is 30 (yellow begins), 30 % is 60 (red begins), 50 % is
// 100. null without both speeds.
function warningLevel(speed, estimate) {
    if (!Number.isFinite(speed) || !Number.isFinite(estimate) || estimate <= 0) return null;
    const w = Math.max(0, Math.min(100, 200 * (speed - estimate) / estimate));
    return Math.floor(w / 5) * 5;
}

class Adas030 {
    constructor(ctx, now) {
        this.ctx = ctx;
        this.now = now;
        this.next = 0;
        this.asking = false;
        this.proxy = null;
        this.proxyFailedAt = -Infinity;
        this.values = Object.create(null);
        this.noted = Object.create(null);
        this.lines = 0;
        this.fields = [CURVE, ESTIMATE];
        // Replies and proxies from an older generation are ignored.
        this.gen = 0;
        this.key = null;
        this.stopped = false;
    }
    // Drop the data known: a new route, a recalculation, no bend shown.
    // An outstanding reply is ignored. The transport is not reset: the
    // 1 Hz throttle, the single request in flight and the one proxy hold
    // across any number of resets.
    reset(key) {
        this.key = key === undefined ? null : key;
        this.gen++;
        this.values = Object.create(null);
    }
    // The cache belongs to one route (key): a new key resets it.
    bind(key) {
        if (key !== this.key) this.reset(key);
    }
    _note(line) {
        if (this.lines >= LOG_LIMIT) return;
        this.lines++;
        try { this.ctx.log.info('adas: ' + line); } catch (e) { /* no log */ }
    }
    // Ask the getters when wanted, at most every POLL_MS.
    poll(wanted, now) {
        if (this.stopped || !wanted || this.asking || now < this.next) return false;
        const signals = this.ctx.signals;
        if (!signals || !signals.proxy) return false;
        if (!this.proxy && now - this.proxyFailedAt < PROXY_RETRY_MS) return false;
        this.next = now + POLL_MS;
        this.asking = true;
        const gen = this.gen, live = () => !this.stopped && gen === this.gen;
        // One request in flight (asking), so one proxy is ever made.
        Promise.resolve().then(() => this.proxy || signals.proxy(IFACE, INSTANCE).then((p) => {
            // Stopped while it was being made, or one already there:
            // shut this one down, keep nothing of it.
            if (this.stopped || this.proxy) { shut(p); return this.stopped ? null : this.proxy; }
            return (this.proxy = p);
        }, (e) => {
            this.proxyFailedAt = this.now();
            throw e;
        })).then((p) => live() && p && Promise.all(this.fields.map((f) => {
            if (typeof p.getValue !== 'function') return this._receive(f, null, gen);
            return Promise.resolve().then(() => p.getValue(f, TIMEOUT_MS)).then((v) => this._receive(f, v, gen), () => this._receive(f, null, gen));
        }))).catch((e) => {
            if (!this.noted.proxy) { this.noted.proxy = true; this._note('unavailable: ' + String(e && e.message || e).slice(0, 120)); }
        }).then(() => { this.asking = false; });
        return true;
    }
    _receive(field, v, gen) {
        // A late reply: for an older route or after a stop.
        if (this.stopped || gen !== this.gen) return;
        const now = this.now();
        const raw = v && typeof v === 'object' ? JSON.stringify(v) : null;
        const old = this.values[field];
        // An unchanged reply renews the lease and costs no decoding.
        if (old && raw !== null && old.raw === raw) { old.at = now; return; }
        const decoded = raw === null ? null : field === CURVE ? profile(v) : speeds(v);
        if (!decoded) {
            this.values[field] = null;
            if (!this.noted[field]) { this.noted[field] = true; this._note(field + ': no data' + (field === CURVE ? ', default chevrons' : ', no bend speed warning')); }
            return;
        }
        this.values[field] = { raw, at: now, value: decoded };
        this._note(field + ' ' + raw.slice(0, 200));
    }
    _fresh(field, now) {
        const v = this.values[field];
        return v && now >= v.at && now - v.at < TTL_MS ? v.value : null;
    }
    // The bend's severity, or null without fresh data.
    severity(range, now) {
        const segments = this._fresh(CURVE, now);
        return segments ? severityOf(radiusAt(segments, range)) : null;
    }
    // The estimated speed (km/h) for the bend, or null without fresh data.
    estimate(range, now) {
        const list = this._fresh(ESTIMATE, now);
        return list ? radiusAt(list, range) : null;
    }
    stop() {
        this.stopped = true;
        this.reset();
        const p = this.proxy;
        this.proxy = null;
        shut(p);
    }
}
function shut(p) {
    if (p && p.shutdown) Promise.resolve().then(() => p.shutdown()).catch(() => {});
}
// False on 030: the fields are setter-only and cannot be read by an app.
Adas030.READABLE = false;
module.exports = { Adas030, profile, speeds, band, warningLevel, radiusAt, severityOf, tightness, POLL_MS, TTL_MS, RADIUS_STEP, IFACE };
