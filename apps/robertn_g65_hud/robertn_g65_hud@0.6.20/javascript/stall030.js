// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// When the app's one thread stood still, for the road recording (recordRoad
// only, geo16 type 9 source 10, roadrecord030.js). On 25 Dec 2026 it did so
// three times for 4 to 6 s, the renderer dropped the HUD each time, and no
// log said on what: the head unit itself went on.
const STALL_MS = 1000, BEAT_MS = 250, KEPT = 4;
// The steps timed. 0: none of them (a native callback, the garbage
// collector, or the process did not get to run).
const TICK = 1, NATIVE = 2, SCENE = 3, SIGNAL = 4, PAGE = 5;
// The main thread's ms on a processor and ms ready to run without one (the
// process's schedstat is its first thread's), and the process's major page
// faults (read from swap or a file, its code too): what a stop in no timed step was spent on.
const fs = require('fs');
function kernel() {
    try {
        const run = fs.readFileSync('/proc/self/schedstat', 'latin1').split(' '), stat = fs.readFileSync('/proc/self/stat', 'latin1');
        const row = [run[0] / 1e6, run[1] / 1e6, +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[9]];
        return row.every((n) => n >= 0) ? row : null;
    } catch (e) { return null; }
}
const ms = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
class Stalls {
    constructor(now, host) {
        this.now = now || ms;
        this.host = host || process;
        this.kernel = this.host.kernel || kernel;
        this.on = false;
        this.start = this.now();
        this.rows = [];
        this.no = 0;                    // of the newest row
        this.calls = 0;
        this._clear();
    }
    _clear() {
        this.at = this.cpu = this.sys = null;
        this.longest = this.where = this.call = this.steps = this.total = this.depth = 0;
    }
    enable(on) {
        if (on === this.on) return;
        this.on = on;
        this.rows = [];
        this._clear();
        clearInterval(this.timer);
        this.timer = null;
        if (!on) return;
        // A timer of its own: the HUD tick's is set anew by what arrives.
        this.beat();
        this.timer = setInterval(() => this.beat(), BEAT_MS);
        if (this.timer.unref) this.timer.unref();
    }
    // Runs fn, one of the steps above; a step within a step counts as both,
    // the inner one named where it took most of the time.
    run(where, fn) {
        if (where === NATIVE) this.calls++;
        if (!this.on) return fn();
        const call = this.calls, from = this.now();
        this.depth++;
        try { return fn(); } finally {
            const took = this.now() - from;
            // Off and on again within the step: it counts as none.
            if (this.depth && !--this.depth) { this.steps++; this.total += took; }
            if (took > this.longest * 1.1) { this.longest = took; this.where = where; this.call = call; }
        }
    }
    beat() {
        const now = this.now(), cpu = this.host.cpuUsage(), sys = this.kernel(), late = this.at === null ? 0 : now - this.at - BEAT_MS;
        if (late >= STALL_MS) {
            const known = this.longest >= late / 2, used = cpu.user + cpu.system - this.cpu;
            this.no++;
            this.rows.push([10, Math.min(999999, Math.round(late)), known ? this.where : 0, Math.min(999999, Math.round(this.longest)),
                Math.min(999999, Math.round(used / 1000)), known && this.where === NATIVE ? Math.min(9999, this.call) : -1,
                Math.min(999999, Math.round((now - this.start) / 1000)), Math.min(99999, this.steps), Math.min(999999, Math.round(this.total))]
                .concat([0, 1, 2].map((i) => (sys && this.sys ? Math.max(0, Math.min(999999, Math.round(sys[i] - this.sys[i]))) : -1))));
            if (this.rows.length > KEPT) this.rows.shift();
        }
        this.at = now;
        this.cpu = cpu.user + cpu.system;
        this.sys = sys;
        this.longest = this.where = this.call = this.steps = this.total = 0;
    }
    // The oldest kept stall after number `no`: { no, row }, or null. It stays:
    // the renderer has dropped the app over it, and what goes out before the
    // app sees that is lost; the next connection's recorder says it again.
    after(no) {
        const first = this.no - this.rows.length + 1, next = Math.max(first, no + 1);
        return next > this.no ? null : { no: next, row: this.rows[next - first] };
    }
}
module.exports = { Stalls, stalls: new Stalls(), STALL_MS, BEAT_MS, TICK, NATIVE, SCENE, SIGNAL, PAGE };
