// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app's log leaves the main thread; a stall of it is recorded.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stalls, BEAT_MS, TICK, NATIVE, SCENE } = require('../package/javascript/stall030');
const { FileLog } = require('../package/javascript/kit/file_log');
const { decodeGeo } = require('../package/javascript/roadrecord030');

let now = 0, cpu = 0;
const s = new Stalls(() => now, { cpuUsage: () => ({ user: cpu * 1000, system: 0 }) });
s.run(TICK, () => { now += 5000; });
s.beat();
assert.strictEqual(s.take(), null, 'nothing is timed without the recording');
s.on = true;
for (let i = 0; i < 20; i++) { now += BEAT_MS; s.beat(); }
now += 900 + BEAT_MS;
s.beat();
assert.strictEqual(s.take(), null, 'on time, or under a second late');
s.run(NATIVE, () => { now += 1; });
s.run(NATIVE, () => { now += 5500; cpu += 20; });
s.beat();
const row = s.take(), d = decodeGeo([9].concat(row).join(','));
assert.deepStrictEqual(d, { type: 9, name: 'stall', values: { source: 10, ms: 5251, where: 2, longest: 5500, cpu: 20, call: 2, age: 17 } });
now += 4000 + BEAT_MS;
s.beat();
assert.deepStrictEqual(s.take().slice(0, 4), [10, 4000, 0, 0], 'in no step timed');
s.run(TICK, () => { now += 3; s.run(SCENE, () => { now += 3000; }); });
s.beat();
assert.strictEqual(s.take()[2], SCENE, 'the inner step is named');
assert.throws(() => s.run(TICK, () => { throw new Error('x'); }), /x/);
assert.strictEqual(s.run(TICK, () => 7), 7);
for (let i = 0; i < 9; i++) { now += 5000; s.beat(); }
assert.strictEqual(s.rows.length, 4);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-log-')), file = path.join(dir, 'a.log');
const sync = fs.appendFileSync, append = fs.appendFile;
const until = (f) => new Promise((ok) => { const go = () => (f() ? ok() : setTimeout(go, 5)); go(); });
(async () => {
    fs.appendFileSync = () => { throw new Error('on the main thread'); };
    const log = new FileLog(file);
    for (let i = 0; i < 50; i++) log.write(i + '\n');
    await until(() => !log.writing);
    const want = Array.from({ length: 50 }, (_, i) => i + '\n').join('');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), want, 'in order');
    fs.writeFileSync(file, 'x'.repeat(256 * 1024 + 1));
    log.write('next\n');
    await until(() => !log.writing);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'next\n');
    assert.strictEqual(fs.statSync(file + '.1').size, 256 * 1024 + 1);
    // Flash that does not answer: the queue is bounded, the end is written.
    fs.appendFile = () => {};
    const stuck = new FileLog(path.join(dir, 'b.log'));
    stuck.write('first\n');
    await until(() => stuck.writing);
    for (let i = 0; i < 400; i++) stuck.write('y'.repeat(1023) + '\n');
    assert(stuck.queue.length <= 256 * 1024 && stuck.lost > 0);
    fs.appendFileSync = sync;
    stuck.finish();
    assert(fs.readFileSync(path.join(dir, 'b.log'), 'utf8').startsWith('first\ny'));
    // No folder to write in: nothing thrown.
    fs.appendFile = append;
    const none = new FileLog(path.join(dir, 'no', 'c.log'));
    none.write('z\n');
    await until(() => !none.writing);
    none.finish();
    console.log('PASS stalls named and bounded, the log written in order off the main thread');
})().catch((e) => { console.error(e); process.exitCode = 1; }).then(() => {
    fs.appendFile = append;
    fs.appendFileSync = sync;
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    fs.rmdirSync(dir);
});
