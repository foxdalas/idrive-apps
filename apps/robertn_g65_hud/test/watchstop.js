// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A watch's stop is idempotent: called twice, or after Sources030.stop()
// has shut every subscription down, it shuts nothing down again (the road
// recording's map source stops itself on a flood, and closing the
// recording stops it again).
const assert = require('assert');
const { Sources030 } = require('../package/javascript/sources030');
const fixture = require('./fixture');

(async () => {
    const ctx = fixture.context();
    const shut = new Map();
    const watch = ctx.signals.watch.bind(ctx.signals);
    ctx.signals.watch = (...a) => Promise.resolve(watch(...a)).then((sub) => {
        const own = sub.shutdown.bind(sub);
        sub.shutdown = () => { shut.set(sub, (shut.get(sub) || 0) + 1); return own(); };
        return sub;
    });
    const src = new Sources030(ctx, () => {}, () => Date.now());
    const stopA = src.watch('navigation.positioning.Positioning', 'Main_Instance', { rawPositionData() {} }, () => {});
    const stopB = src.watch('fasus.FASuS', '1', { statusRequestEMS() {} }, () => {});
    await new Promise((r) => setTimeout(r, 20));
    stopA();
    stopA();
    assert.deepStrictEqual([...shut.values()], [1], 'stopped twice: shut down once');
    src.stop();
    stopB();
    assert.deepStrictEqual([...shut.values()], [1, 1], 'after stop(): not shut down again');
    ctx.cleanup && ctx.cleanup();
    console.log('watchstop ok');
})().catch((e) => { console.error(e); process.exit(1); });
