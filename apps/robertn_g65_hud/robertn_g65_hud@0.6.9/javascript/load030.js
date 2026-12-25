// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the HUD costs the head unit, for the road recording (recordRoad
// only, geo16 type 9 source 5, roadrecord030.js): how long a tick takes and
// in which part, how late the timer fires, the process's CPU, its memory
// and what it writes to the renderer. One record a minute; without the
// recording nothing is measured.
const MINUTE_MS = 60000, LATE_MS = 25;
// A tick's parts: the sources and what to show; the turn and its lanes;
// the 3D scene; the rest.
const PARTS = 4;
const OVER = [5, 20, 50];
const most = (x, cap) => Math.max(0, Math.min(cap, Math.round(x)));

class Load030 {
    // now: ms with fractions. sent: bytes written to the renderer so far.
    constructor(now, sent, host) {
        this.now = now;
        this.sent = sent || (() => 0);
        this.host = host || process;
        this._reset(now());
    }
    _reset(at) {
        this.since = at;
        this.ticks = this.road = this.total = this.worst = this.lateWorst = this.lates = 0;
        this.over = OVER.map(() => 0);
        this.sums = new Array(PARTS).fill(0);
        this.peaks = new Array(PARTS).fill(0);
        this.cpu = this.host.cpuUsage();
        this.bytes = this.sent();
        this.at = null;
    }
    // ms after its time that the tick timer fired.
    late(ms) {
        if (ms > this.lateWorst) this.lateWorst = ms;
        if (ms >= LATE_MS) this.lates++;
    }
    begin() { this.at = this.from = this.now(); this.part = 0; }
    // The part running so far ends here.
    mark() {
        if (this.at === null) return;
        const at = this.now(), ms = at - this.at;
        this.sums[this.part] += ms;
        if (ms > this.peaks[this.part]) this.peaks[this.part] = ms;
        this.at = at;
        this.part++;
    }
    end(road) {
        if (this.at === null) return;
        this.mark();
        const ms = this.at - this.from;
        this.ticks++;
        if (road) this.road++;
        this.total += ms;
        if (ms > this.worst) this.worst = ms;
        OVER.forEach((limit, i) => { if (ms >= limit) this.over[i]++; });
        this.at = null;
    }
    // The record's fields after its source, or null before a minute is over.
    take(now) {
        const span = now - this.since;
        if (span >= 0 && span < MINUTE_MS) return null;
        if (!(span > 0) || !this.ticks) { this._reset(now); return null; }
        const cpu = this.host.cpuUsage(this.cpu), memory = this.host.memoryUsage(), n = this.ticks, mb = (b) => most(b / 1048576, 999);
        const row = [most(span / 1000, 999), most(n, 9999), most(this.road, 9999), most((cpu.user + cpu.system) / span, 999),
            most(this.total / n * 1000, 99999)].concat(this.over.map((x) => most(x, 9999)), most(this.worst * 10, 9999),
            this.sums.map((x) => most(x / n * 1000, 99999)), this.peaks.map((x) => most(x * 10, 9999)),
            most(this.lateWorst, 9999), most(this.lates, 9999), most((this.sent() - this.bytes) / span * 1000, 99999), mb(memory.rss), mb(memory.heapUsed));
        this._reset(now);
        return row;
    }
}
module.exports = { Load030, PARTS, MINUTE_MS, LATE_MS };
