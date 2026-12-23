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
const IFACE = 'de.bmw.infotainment.navigation.ADAS', INSTANCE = '1';
const POLL_MS = 1000, TTL_MS = 2500, TIMEOUT_MS = 800, PROXY_RETRY_MS = 30000;
const RADIUS_STEP = 10, LOG_LIMIT = 24;
const CURVE = 'curveProfileNavGraph2';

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
const code = (v) => Number.isInteger(v) && v > 0 && v < 255 ? v : null;
const length = (v) => Number.isInteger(v) && v > 0 && v < 65535 ? v : null;

// The three segments as [{ radius (m), from, to }] along the route, or
// null when none is usable. A segment without a length covers only the
// start of the profile (radius1) and ends the list.
function profile(v) {
    if (!v || typeof v !== 'object') return null;
    const out = [];
    let at = 0;
    for (const i of [1, 2, 3]) {
        const r = code(v['radius' + i + 'NavGraph2']), l = length(v['radius' + i + 'LengthNavGraph2']);
        if (r !== null) out.push({ radius: r * RADIUS_STEP, from: at, to: l === null ? Infinity : at + l });
        if (l === null) break;
        at += l;
    }
    return out.length ? out : null;
}
// The tightest radius of a segment that overlaps [range, range + 100 m].
function radiusAt(segments, range) {
    const from = Math.max(0, range || 0), to = from + 100;
    let best = Infinity;
    for (const s of segments) if (s.from <= to && s.to >= from) best = Math.min(best, s.radius);
    return Number.isFinite(best) ? best : null;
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
        this.fields = [CURVE];
    }
    _note(line) {
        if (this.lines >= LOG_LIMIT) return;
        this.lines++;
        try { this.ctx.log.info('adas: ' + line); } catch (e) { /* no log */ }
    }
    // Ask the getters when wanted, at most every POLL_MS.
    poll(wanted, now) {
        if (!wanted || this.asking || now < this.next) return false;
        const signals = this.ctx.signals;
        if (!signals || !signals.proxy) return false;
        if (!this.proxy && now - this.proxyFailedAt < PROXY_RETRY_MS) return false;
        this.next = now + POLL_MS;
        this.asking = true;
        Promise.resolve().then(() => this.proxy || signals.proxy(IFACE, INSTANCE).then((p) => (this.proxy = p), (e) => {
            this.proxyFailedAt = this.now();
            throw e;
        })).then((p) => Promise.all(this.fields.map((f) => {
            if (!p || typeof p.getValue !== 'function') return this._receive(f, null);
            return Promise.resolve().then(() => p.getValue(f, TIMEOUT_MS)).then((v) => this._receive(f, v), () => this._receive(f, null));
        }))).catch((e) => {
            if (!this.noted.proxy) { this.noted.proxy = true; this._note('unavailable: ' + String(e && e.message || e).slice(0, 120)); }
        }).then(() => { this.asking = false; });
        return true;
    }
    _receive(field, v) {
        const now = this.now();
        const raw = v && typeof v === 'object' ? JSON.stringify(v) : null;
        const old = this.values[field];
        // An unchanged reply renews the lease and costs no decoding.
        if (old && raw !== null && old.raw === raw) { old.at = now; return; }
        const decoded = raw === null ? null : field === CURVE ? profile(v) : this.decode(field, v);
        if (!decoded) {
            this.values[field] = null;
            if (!this.noted[field]) { this.noted[field] = true; this._note(field + ': no data, default chevrons'); }
            return;
        }
        this.values[field] = { raw, at: now, value: decoded };
        this._note(field + ' ' + raw.slice(0, 200));
    }
    decode() { return null; }
    _fresh(field, now) {
        const v = this.values[field];
        return v && now >= v.at && now - v.at < TTL_MS ? v.value : null;
    }
    // The bend's severity, or null without fresh data.
    severity(range, now) {
        const segments = this._fresh(CURVE, now);
        return segments ? severityOf(radiusAt(segments, range)) : null;
    }
    stop() {
        const p = this.proxy;
        this.proxy = null;
        if (p && p.shutdown) Promise.resolve().then(() => p.shutdown()).catch(() => {});
    }
}
module.exports = { Adas030, profile, radiusAt, severityOf, tightness, POLL_MS, TTL_MS, RADIUS_STEP, IFACE };
