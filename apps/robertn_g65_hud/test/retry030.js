// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const Nav = require('../package/javascript/nav');

async function run() {
    const curves = new Nav.Cameras030(() => true, () => 1, Nav.roadPanel);
    curves.permission(true);
    let time = 0, ask, result, types, polls = 0;
    const ok = { GuidanceEventListError:0, viewContent:[{eventsInView:[]}] };
    const signals = {
        watch: async () => ({shutdown(){}}),
        proxy: async () => ({}),
        async call(p, method, query, ms) {
            if (ms === 900) { polls++; return ok; }
            types = query.viewConfigs[0].viewport.includedTypes.slice();
            if (result instanceof Error) throw result;
            if (typeof result === 'function') return result();
            return result;
        }
    };
    const timer = global.setInterval, clock = process.hrtime;
    let probe;
    try {
        global.setInterval = fn => { ask = fn; return {}; };
        probe = Nav.probe({signals}, () => {}, () => {}, {routing:()=>true, curves});
        global.setInterval = timer;
        process.hrtime = () => [Math.floor(time/1000), (time%1000)*1e6];
        async function poll(ms, response, count) {
            time = ms;
            result = response;
            types = [];
            const before = polls;
            ask();
            await new Promise(resolve => setImmediate(resolve));
            assert.strictEqual(polls, before+1);
            assert.strictEqual(types.length, count, 'supplemental types at '+ms);
        }
        await poll(0, null, 6);
        await poll(4999, ok, 0);
        await poll(5000, new Error('timeout'), 6);
        await poll(10000, {GuidanceEventListError:0}, 6);
        await poll(15000, {}, 6);
        await poll(20000, () => { curves.reset(); return {GuidanceEventListError:2}; }, 6);
        await poll(21000, {GuidanceEventListError:'INVALID_VIEW_PARAMS'}, 6);
        await poll(26000, null, 3);
        await poll(31000, {GuidanceEventListError:1}, 3);
        await poll(36000, ok, 1);
        await poll(90999, ok, 1);
        await poll(91000, ok, 6);
    } finally {
        process.hrtime = clock;
        global.setInterval = timer;
        if (probe) probe.stop();
    }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
