'use strict';
// The active tick timer keeps a 50 ms beat from the start of each tick:
// the tick's own work must not stretch the period, and a tick that
// overruns skips the missed beats instead of firing a burst. A tick after
// the app stood still reads what came in meanwhile first.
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
    // The app stood still for 400 ms while something came in: that is read
    // before the tick decides on it, and there is one tick for it, not two.
    const net = require('net');
    await new Promise((resolve, reject) => {
        const got = [], server = net.createServer((sock) => {
            sock.on('data', () => got.push('data'));
            const o = Object.create(Projection.prototype);
            o.sources = { traffic: { active: true } };
            o.started = true;
            const late = [];
            o.load = { late: (ms) => late.push(ms) };
            o._tick = () => {
                got.push('tick');
                if (got.length < 3) return;
                o.started = false;
                client.destroy();
                server.close();
                try {
                    assert.deepStrictEqual(got, ['data', 'tick', 'tick'], 'read first: ' + got);
                    assert(late.length === 2 && late[0] > 300 && late[1] < 100, 'its lateness is counted once: ' + late);
                    resolve();
                } catch (e) { reject(e); }
            };
            o._arm(50);
            setImmediate(() => {
                client.write('x');
                const t = now();
                while (now() - t < 400) { /* the head unit is busy */ }
            });
        });
        server.listen(0, '127.0.0.1');
        const client = new net.Socket();
        server.on('listening', () => client.connect(server.address().port, '127.0.0.1'));
    });
    console.log('tickbeat ok');
})().catch((e) => { console.error(e); process.exit(1); });
