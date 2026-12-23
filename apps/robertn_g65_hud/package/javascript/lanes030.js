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

class Lanes030 {
    constructor() { this.reset(); }
    reset() {
        this.projected = false;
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
            return;
        }
        // Observe the two uncalibrated UInt8 fields only. Neither selects a
        // lane, sets the distance or controls any pixel on the windscreen.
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
        this.stats = s;
    }
    select(m) {
        const row = this.projected ? this.phone : this.guidance;
        if (opposite(m, row)) {
            this.source = 'conflict';
            this.ahead = row;
            return null;
        }
        return row;
    }
    report() {
        return Object.assign({ lane_src: this.source, mirror_diff: this.mirrored ? 1 : 0 }, this.stats);
    }
}
module.exports = Lanes030;
