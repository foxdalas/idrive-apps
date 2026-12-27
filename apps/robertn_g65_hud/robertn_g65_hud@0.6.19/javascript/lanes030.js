// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Each projected route can publish through two different BMW services.
// The projected source owns withdrawals too. A delayed mirror must never
// replace a phone recommendation or revive it after an explicit clear.
function opposite(m, row) {
    if (!row || (m.kind !== 'turn' && m.kind !== 'branch')) return false;
    const match = /(?:^|_)(LEFT|RIGHT)$/.exec(m.dir);
    if (!match) return false;
    const other = match[1] === 'LEFT' ? 'RIGHT' : 'LEFT';
    return row.lanes.some((l) => l.hi && l.follows.length && l.follows.every((dir) => dir.endsWith(other)));
}

// The countdown bar lives as long as BMW keeps moving it. A bar that has
// not changed for BAR_MS (a stop, a frozen provider) is withdrawn.
const BAR_MS = 3000;
// Two same-direction changes establish a trend before anything is drawn.
const BAR_MOVES = 2;
const CCP_UNKNOWN = 255;
// The lane index is shown while BMW keeps confirming it. A silence this
// long withdraws the marker and starts its learning over.
const CCP_MS = 3000;
// The next junction's row lasts this long after the packet that carried
// it, even while the current row is kept for its step.
const NEXT_MS = 10000;
// Monotonic freshness: 'at' is a past mono time and less than ms ago.
// A timestamp from the future, or none, is never fresh.
function fresh(at, now, ms) {
    return typeof now === 'number' && typeof at === 'number' && Number.isFinite(at) && now >= at && now - at < ms;
}

class Lanes030 {
    constructor() { this.reset(); }
    reset() {
        this.projected = false;
        // carPositionLaneIndex convention, learned per route: values seen
        // in range since the last gap, and whether any value contradicted
        // a 0-based index.
        this.ccpSeen = new Set();
        this.ccpBad = false;
        this.ccpAt = null;
        this.clear();
    }
    // Rows received at or before 'at' belong to an earlier junction.
    // A row that contradicted the old junction was the next one's, unless
    // keepAhead is false (the step lapsed too long ago to vouch for it).
    clearBefore(at, keepAhead) {
        const ahead = keepAhead === false ? null : this.ahead;
        this.ahead = null;
        const keep = (src) => !!this[src] && (this.at[src] > at || this[src] === ahead);
        if (!keep('phone') && !keep('guidance')) return this.clear();
        for (const src of ['phone', 'guidance']) if (!keep(src)) this[src] = null;
        const own = this.projected ? 'phone' : 'guidance';
        if (!this[own]) this.source = this.projected ? 'withdrawn' : 'none';
    }
    clear() {
        this.at = { phone: -Infinity, guidance: -Infinity };
        this.ahead = null;
        this.phone = this.guidance = null;
        this.source = this.projected ? 'withdrawn' : 'none';
        this.stats = null;
        this.last = null;
        this.mirrored = false;
        this.bar = null;
        this.ccp = null;
    }
    update(src, v, row, phoneRoute, now) {
        if (src === 'phone') {
            if (!phoneRoute) return;
            if (!this.projected) this.clear();
            this.projected = true;
        } else if (src !== 'guidance') return;
        this[src] = row;
        this.at[src] = typeof now === 'number' ? now : Infinity;
        if (src === 'guidance' && this.projected) {
            if (JSON.stringify(this.phone) !== JSON.stringify(row)) this.mirrored = true;
            return;
        }
        this.source = row ? src : 'withdrawn';
        if (!row) {
            this.stats = null;
            this.last = null;
            this.bar = this.ccp = null;
            return;
        }
        // Only BMW's own route can carry a usable lane position or
        // countdown. A phone route's mirror (before or without a phone
        // lane packet) still shows its row, but never teaches either.
        if (src === 'guidance' && !phoneRoute) this._track(v, row, now);
        else this.bar = this.ccp = null;
        // Diagnostics of the two uncalibrated UInt8 fields.
        const n = row.lanes.length, i = v.carPositionLaneIndex;
        const pos = i == null ? 'missing' : !Number.isInteger(i) || i < 0 || i > n ? 'outside'
            : i === 0 ? 'zero' : i === n ? 'edge' : 'within';
        const s = this.stats || { bar_min: -1, bar_max: -1, trend: 'missing' };
        const value = v.rows[0].bargraphProgress;
        if (Number.isInteger(value) && value >= 0 && value <= 255) {
            s.bar_min = s.bar_min < 0 ? value : Math.min(s.bar_min, value);
            s.bar_max = Math.max(s.bar_max, value);
            if (this.last === null) s.trend = 'flat';
            else if (this.last !== value) {
                const direction = value > this.last ? 'up' : 'down';
                s.trend = s.trend === 'flat' || s.trend === direction ? direction : 'mixed';
            }
            this.last = value;
        }
        s.lane_pos = pos;
        s.lane_rows = Math.min(v.rows.length, 2);
        // The raw index and the lane count, for the convention on a car.
        s.lane_idx = Number.isInteger(i) && i >= 0 && i <= 255 ? i : -1;
        s.lane_n = n;
        this.stats = s;
    }
    _track(v, row, now) {
        const at = typeof now === 'number' ? now : Infinity;
        const sig = JSON.stringify(row.lanes);
        // A new lane layout is a new junction: its countdown starts over.
        let b = this.bar && this.bar.sig === sig ? this.bar : { sig, last: null, trend: 'flat', moves: 0, shown: 1, at };
        const value = v.rows[0].bargraphProgress;
        if (!Number.isInteger(value) || value < 0 || value > 255) b = null;
        else if (b.last === null) { b.last = value; b.at = at; }
        else if (value !== b.last && b.trend !== 'mixed') {
            const dir = value > b.last ? 'up' : 'down';
            if (b.trend === 'flat' || b.trend === dir) { b.trend = dir; b.moves++; }
            else b.trend = 'mixed';
            b.last = value;
            b.at = at;
            // Remaining share of the approach. Monotone: never refills.
            const left = dir === 'down' ? value / 255 : 1 - value / 255;
            if (b.trend !== 'mixed') b.shown = Math.min(b.shown, left);
        }
        this.bar = b;
        const n = row.lanes.length, i = v.carPositionLaneIndex;
        // A gap of CCP_MS without a valid in-range index (silence, 255,
        // other values, or a clock step back) breaks the marker's
        // stability and its learning: both start over.
        let ccp = null;
        if (Number.isInteger(i) && i !== CCP_UNKNOWN && Number.isFinite(at)) {
            if (i < 0 || i >= n) this.ccpBad = true;
            else {
                const continuous = fresh(this.ccpAt, at, CCP_MS);
                if (!continuous) this.ccpSeen = new Set();
                const prior = continuous ? this.ccp : null;
                this.ccpAt = at;
                this.ccpSeen.add(i);
                ccp = { index: i, stable: !!(prior && prior.index === i && prior.sig === sig), sig, at };
            }
        }
        this.ccp = ccp;
    }
    // Remaining approach in 0..1, quantised so a creeping value does not
    // redraw the strip on every notification. null: nothing to draw.
    bargraph(now) {
        const b = this.bar;
        if (!b || this.projected || this.source !== 'guidance' || b.trend === 'mixed' || b.trend === 'flat' ||
            b.moves < BAR_MOVES || !fresh(b.at, now, BAR_MS)) return null;
        return Math.round(b.shown * 16) / 16;
    }
    // The car's own lane, only once the field has shown itself live and
    // zero-based since the last gap: an observed 0 and another in-range
    // value, never an out-of-range one on this route. Two in-range values
    // alone could be a one-based count. Confirmed within CCP_MS.
    position(now) {
        const c = this.ccp;
        if (!c || !c.stable || this.projected || this.source !== 'guidance' || this.ccpBad ||
            !this.ccpSeen.has(0) || this.ccpSeen.size < 2 || !fresh(c.at, now, CCP_MS)) return null;
        return c.index;
    }
    // native: the route belongs to BMW's own navigation right now (the
    // caller's route owner), whatever source the row came from.
    select(m, now, native) {
        const row = this.projected ? this.phone : this.guidance;
        if (opposite(m, row)) {
            this.source = 'conflict';
            this.ahead = row;
            return null;
        }
        if (!row) return row;
        const bar = native === true ? this.bargraph(now) : null, ccp = native === true ? this.position(now) : null;
        // The first row keeps its step's semantics; its next-junction row
        // has its own lease from the packet that carried it.
        const next = row.next && fresh(this.at[this.projected ? 'phone' : 'guidance'], now, NEXT_MS);
        if (bar === null && ccp === null && (next || !row.next)) return row;
        const out = Object.assign({}, row);
        if (!next) delete out.next;
        if (bar !== null) out.bar = bar;
        if (ccp !== null && row.lanes[ccp] && !['BLOCKED', 'ELLIPSIS'].includes(row.lanes[ccp].info)) out.ccp = ccp;
        return out;
    }
    report() {
        return Object.assign({ lane_src: this.source, mirror_diff: this.mirrored ? 1 : 0 }, this.stats);
    }
}
module.exports = Lanes030;
module.exports.BAR_MS = BAR_MS;
module.exports.CCP_MS = CCP_MS;
module.exports.NEXT_MS = NEXT_MS;
