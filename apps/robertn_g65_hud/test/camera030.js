// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A camera panel must survive one timed-out or skipped camera poll. Losing
// it for a moment clears the HUD panel and replays its entrance.
const assert = require('assert');
const Nav = require('../package/javascript/nav');

const ok = { GuidanceEventListError: 0, viewContent: [{ eventsInView: [] }] };
const near = { GuidanceEventListError: 0, viewContent: [{ eventsInView: [{ speedCamera: { unreliable: false,
    isInsideEvent: false, formattedDistance: { distance: '400', unit: 4 } } }] }] };

async function hiddenMs(script) {
    const cameras = new Nav.Cameras030(() => true, () => 1);
    cameras.permission(true);
    let time = 0, ask, plan, hidden = 0;
    const signals = {
        watch: async () => ({ shutdown() {} }),
        proxy: async () => ({}),
        async call(p, method, query, ms) {
            if (ms === 900) { time += plan.primary; return ok; }
            if (plan.camera === 'timeout') { time += 350; throw new Error('timeout'); }
            time += 40;
            return plan.camera === 'gone' ? ok : near;
        },
    };
    const timer = global.setInterval, clock = process.hrtime;
    let probe;
    try {
        global.setInterval = (fn) => { ask = fn; return {}; };
        probe = Nav.probe({ signals }, () => {}, () => {}, { routing: () => true, cameras });
        global.setInterval = timer;
        process.hrtime = () => [Math.floor(time / 1000), (time % 1000) * 1e6];
        let next = 0, tick = 0;
        for (let t = 0; t <= 12000; t += 50) {
            if (t >= next) {
                time = t;
                plan = Object.assign({ primary: 120, camera: 'near' }, script(tick++));
                ask();
                for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
                next += plan.skip ? 2000 : 1000;
            }
            time = Math.max(time, t);
            if (t >= 1000 && !cameras.view(time)) hidden += 50;
        }
    } finally {
        process.hrtime = clock;
        global.setInterval = timer;
        if (probe) probe.stop();
    }
    return hidden;
}

async function run() {
    assert.strictEqual(await hiddenMs(() => ({})), 0);
    assert.strictEqual(await hiddenMs((i) => ({ camera: i === 3 ? 'timeout' : 'near' })), 0, 'one camera timeout');
    assert.strictEqual(await hiddenMs((i) => ({ primary: i === 4 ? 600 : 120 })), 0, 'camera poll skipped after a slow turn poll');
    assert.strictEqual(await hiddenMs((i) => ({ skip: i === 5 })), 0, 'one interval tick missed');
    // Two failures in a row outlast the TTL: the panel then goes.
    assert(await hiddenMs((i) => ({ camera: i === 3 || i === 4 ? 'timeout' : 'near' })) > 0, 'repeated timeouts expire');
    // An explicit empty reply still clears the panel at once.
    assert.strictEqual(await hiddenMs((i) => ({ camera: i >= 3 ? 'gone' : 'near' })), 9050, 'withdrawn camera');
    assert(Nav.CAMERA_TTL >= 2000 + 450, 'TTL covers one missed 1 Hz poll and call jitter');
    console.log('PASS camera panel: hold through one timeout, skipped poll or missed tick; withdrawal still immediate');
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
