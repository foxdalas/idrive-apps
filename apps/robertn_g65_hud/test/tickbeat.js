'use strict';
// The active tick timer keeps a 50 ms beat from the start of each tick:
// the tick's own work must not stretch the period, and a tick that
// overruns skips the missed beats instead of firing a burst.
const assert = require('assert');
const Projection = require('../package/javascript/projection');

function now() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

function run(work, ticks) {
    return new Promise((resolve) => {
        const o = Object.create(Projection.prototype), times = [];
        o.sources = { traffic: { active: true } };
        o.started = true;
        o._tick = () => {
            const t = now();
            times.push(t);
            while (now() - t < work) { /* simulated tick work */ }
            if (times.length === ticks) { o.started = false; resolve(times); }
        };
        o._arm(50);
    });
}

(async () => {
    for (const work of [0, 15, 30]) {
        const t = await run(work, 13);
        const period = (t[t.length - 1] - t[0]) / (t.length - 1);
        // The old end-to-start timer gives 50 + work (80 ms at 30 ms of work);
        // the margin leaves room for a loaded test host.
        assert(period < 50 + Math.max(10, work * 0.6), `work ${work} ms: period ${period.toFixed(1)} ms stretched`);
    }
    // 70 ms of work overruns one beat: the next tick waits for the
    // following beat (about 100 ms apart), never back to back.
    const t = await run(70, 5);
    for (let i = 1; i < t.length; i++) {
        const gap = t[i] - t[i - 1];
        assert(gap > 90, `overrun: ticks ${gap.toFixed(1)} ms apart (burst)`);
    }
    console.log('tickbeat ok');
})().catch((e) => { console.error(e); process.exit(1); });
