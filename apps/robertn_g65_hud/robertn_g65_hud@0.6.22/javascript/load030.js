// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the HUD costs the head unit, for the exported log (geo16 type 9
// sources 5 and 13, roadrecord030.js), with the road recording or without: how long a tick takes and
// in which part, how late the timer fires, the process's CPU, its memory
// what it writes to the renderer, and how many
// messages of the car it is handed, by where they come from. Two records a minute.
const MINUTE_MS = 60000, LATE_MS = 25;
// A tick's parts: the sources and what to show; the turn and its lanes;
// the 3D scene; the rest.
const PARTS = 4;
const OVER = [5, 20, 50];
const NEXT_MS = 200;
// Where the car's messages come from, by the interface's last word: the
// rest is only in the sum.
const FEEDS = [['scene', 'SichtAbsicht'], ['lines', 'LaneBoundaries'], ['model', 'DAADataServer'], ['lights', 'TrafficLightRecognitionFrontCameraLegacy'],
    ['seen', 'Lanes'], ['lateral', 'AssistedDrivingViewLateralFunctionInput'], ['avoidance', 'AssistedDrivingViewLateralCollisionAvoidance'],
    ['coordinated', 'DisplayDriverAssistanceLateralCoordinated'], ['yaw', 'YawRateProvision'], ['steering', 'SteeringAngleProvision'],
    ['chassis', 'SpeedAcceleration'], ['place', 'Positioning'], ['kombi', 'KombiIF'], ['fasus', 'FASuS']];
const most = (x, cap) => Math.max(0, Math.min(cap, Math.round(x)));

// The processor group this process is in and its weight, for the log: on a
// busy head unit it decides how long the app waits for its turn.
function group(read) {
    try {
        const line = read('/proc/self/cgroup').split('\n').find((l) => /^\d+:[^:]*\bcpu\b/.test(l));
        const at = line.split(':').slice(2).join(':');
        let shares = '?';
        try { shares = read('/sys/fs/cgroup/cpu' + at + '/cpu.shares').trim(); } catch (e) { /* not readable */ }
        return at + ', cpu.shares ' + shares;
    } catch (e) { return 'not known'; }
}
class Load030 {
    // now: ms with fractions. sent: bytes written to the renderer so far.
    // tally: messages handed over so far, by interface (kit/signals.js).
    constructor(now, sent, host, tally) {
        this.now = now;
        this.sent = sent || (() => 0);
        this.host = host || process;
        this.tally = tally || (() => ({}));
        this.rows = [];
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
        this.seen = Object.assign({}, this.tally());
        this.inTicks = 0;
        this.at = null;
    }
    // ms after its time that the tick timer fired.
    late(ms) {
        if (ms > this.lateWorst) this.lateWorst = ms;
        if (ms >= LATE_MS) this.lates++;
    }
    begin() { this.at = this.from = this.now(); this.part = 0; this.used = this.host.cpuUsage(); }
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
        const ms = this.at - this.from, used = this.host.cpuUsage(this.used);
        this.inTicks += used.user + used.system;
        this.ticks++;
        if (road) this.road++;
        this.total += ms;
        if (ms > this.worst) this.worst = ms;
        OVER.forEach((limit, i) => { if (ms >= limit) this.over[i]++; });
        this.at = null;
    }
    // The next record due, whole, or null: two once a minute is over, the
    // second NEXT_MS after the first, as the renderer drops one that follows
    // within 140 ms.
    take(now) {
        if (this.rows.length) return now - this.since >= NEXT_MS || now < this.since ? this.rows.shift() : null;
        const span = now - this.since;
        if (span >= 0 && span < MINUTE_MS) return null;
        if (!(span > 0) || !this.ticks) { this._reset(now); return null; }
        const cpu = this.host.cpuUsage(this.cpu), memory = this.host.memoryUsage(), n = this.ticks, mb = (b) => most(b / 1048576, 999);
        const all = this.tally(), came = (k) => (all[k] || 0) - (this.seen[k] || 0), by = {};
        for (const k of Object.keys(all)) { const last = k.slice(k.lastIndexOf('.') + 1); by[last] = (by[last] || 0) + came(k); }
        this.rows.push([9, 13, most(span / 1000, 999), most(Object.keys(by).reduce((s, k) => s + by[k], 0), 99999), most(this.inTicks / span, 999)]
            .concat(FEEDS.map(([, k]) => most(by[k] || 0, 99999))).join(','));
        const row = [9, 5, most(span / 1000, 999), most(n, 9999), most(this.road, 9999), most((cpu.user + cpu.system) / span, 999),
            most(this.total / n * 1000, 99999)].concat(this.over.map((x) => most(x, 9999)), most(this.worst * 10, 9999),
            this.sums.map((x) => most(x / n * 1000, 99999)), this.peaks.map((x) => most(x * 10, 9999)),
            most(this.lateWorst, 9999), most(this.lates, 9999), most((this.sent() - this.bytes) / span * 1000, 99999), mb(memory.rss), mb(memory.heapUsed));
        this._reset(now);
        return row.join(',');
    }
}
module.exports = { Load030, group, FEEDS, PARTS, MINUTE_MS, LATE_MS };
