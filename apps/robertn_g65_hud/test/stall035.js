// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app's log leaves the main thread; a stall of it is recorded.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stalls, BEAT_MS, TICK, NATIVE, SCENE } = require('../package/javascript/stall030');
const { FileLog, LIMIT, QUEUE, STUCK_MS, TRIES } = require('../package/javascript/kit/file_log');
const { decodeGeo } = require('../package/javascript/roadrecord030');

let now = 0, cpu = 0, sys = [100, 50, 7];
const s = new Stalls(() => now, { cpuUsage: () => ({ user: cpu * 1000, system: 0 }), kernel: () => sys });
s.run(TICK, () => { now += 5000; });
s.beat();
let seen = 0;
const take = () => { const n = s.after(seen); if (n) seen = n.no; return n && n.row; };
assert.strictEqual(take(), null, 'nothing is timed without the recording');
s.on = true;
for (let i = 0; i < 20; i++) { now += BEAT_MS; s.beat(); }
now += 900 + BEAT_MS;
s.beat();
assert.strictEqual(take(), null, 'on time, or under a second late');
s.run(NATIVE, () => { now += 1; });
s.run(NATIVE, () => { now += 5500; cpu += 20; sys = [118.4, 5050, 319]; });
s.beat();
const row = take(), d = decodeGeo([9].concat(row).join(','));
assert.deepStrictEqual(d, { type: 9, name: 'stall', values: { source: 10, ms: 5251, where: 2, longest: 5500, cpu: 20, call: 2, age: 17, steps: 2, total: 5501, ran: 18, waited: 5000, faults: 312 } });
assert.strictEqual(decodeGeo([9].concat(row.slice(0, -3)).join(',')).values.waited, -1, 'a record of version 11');
now += 4000 + BEAT_MS;
s.beat();
assert.deepStrictEqual(take().slice(0, 4), [10, 4000, 0, 0], 'in no step timed');
s.run(TICK, () => { now += 3; s.run(SCENE, () => { now += 3000; }); });
s.beat();
{
    const inner = take();
    assert.strictEqual(inner[2], SCENE, 'the inner step is named');
    assert.deepStrictEqual(inner.slice(7), [1, 3003, 0, 0, 0], 'and counted with the one it is in');
    sys = null;
}
for (let i = 0; i < 100; i++) s.run(TICK, () => { now += 20; });
s.beat();
{
    const many = take();
    assert.deepStrictEqual([many[2], many[7], many[8]], [0, 100, 2000], 'many short steps');
    assert.deepStrictEqual(many.slice(9), [-1, -1, -1], 'a kernel that does not say');
}
assert.throws(() => s.run(TICK, () => { throw new Error('x'); }), /x/);
assert.strictEqual(s.run(TICK, () => 7), 7);
for (let i = 0; i < 9; i++) { now += 5000; s.beat(); }
assert.strictEqual(s.rows.length, 4);
assert.strictEqual(s.after(0).no, s.no - 3, 'a new recorder says the kept ones again');
s.enable(false);
s.enable(true);
assert.strictEqual(s.after(0), null, 'nothing of the recording before');
s.enable(false);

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
    // Flash that does not answer: the queue is bounded in bytes, and the end
    // is written whatever the queue holds, in a file its readers still take.
    const full = path.join(dir, 'b.log'), stat = fs.stat;
    fs.stat = () => {};
    sync.call(fs, full, 'x'.repeat(LIMIT - 1) + '\n');
    const stuck = new FileLog(full);
    stuck.write('first\n');
    for (let i = 0; i < 400; i++) stuck.write('\u044f'.repeat(512) + '\n');
    assert(Buffer.byteLength(stuck.unwritten()) <= QUEUE && stuck.lost > 0);
    fs.appendFileSync = sync;
    stuck.finish();
    stuck.write('app.stop\n');
    fs.stat = stat;
    const end = fs.readFileSync(full, 'utf8');
    assert(end.startsWith('first\n') && /WARN \d+ log lines lost\napp\.stop\n$/.test(end), 'said what is lost, and the end');
    assert(fs.statSync(full).size <= LIMIT && fs.statSync(full + '.1').size === LIMIT);
    // A write that fails: its lines are counted, and said with the next.
    const bad = new FileLog(path.join(dir, 'd.log'));
    fs.appendFile = (f, t, done) => setImmediate(() => done(new Error('EIO')));
    bad.write('one\n');
    bad.write('two\n');
    bad.write('three\n');
    await until(() => !bad.writing);
    assert.strictEqual(bad.lost, 3);
    fs.appendFile = append;
    bad.write('four\n');
    await until(() => !bad.writing);
    assert(/^four\n\S+ WARN 3 log lines lost\n$/.test(fs.readFileSync(path.join(dir, 'd.log'), 'utf8')));
    assert.strictEqual(bad.lost, 0);
    // Writes that never end: after half a minute the lines go again, twice at
    // most, and an end that comes after all does not count.
    let at = 0;
    const late = [], hung = new FileLog(path.join(dir, 'e.log'), () => at);
    fs.appendFile = (f, t, done) => { late.push([t, done]); };
    hung.write('one\n');
    await until(() => late.length === 1);
    at = 4000; hung.write('two\n');
    assert.deepStrictEqual([late.length, hung.trouble()], [1, null], 'only slow');
    at = STUCK_MS - 1; hung.write('three\n');
    await new Promise((ok) => setTimeout(ok, 20));
    assert.deepStrictEqual([late.length, hung.trouble()], [1, [29, 0, 0]]);
    at = STUCK_MS; hung.write('four\n');
    await until(() => late.length === 2);
    assert.strictEqual(late[1][0], 'one\ntwo\nthree\n');
    assert.deepStrictEqual(hung.trouble(), [30, 1, 0]);
    late[0][1](new Error('EIO'));
    assert(hung.writing && !hung.lost, 'an old end does not count');
    at = 3 * STUCK_MS; hung.write('five\n');
    await until(() => late.length === 3);
    at = 9 * STUCK_MS; hung.write('six\n');
    await new Promise((ok) => setTimeout(ok, 20));
    assert.deepStrictEqual([late.length, hung.trouble()], [3, [270, TRIES, 0]], 'no more threads than that');
    fs.appendFile = append;
    late[2][1](null);
    await until(() => !hung.writing);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'e.log'), 'utf8'), 'five\nsix\n');
    assert.deepStrictEqual([hung.trouble(), hung.bytes, hung.busy], [[0, 2, 0], 0, 0]);
    // A full queue does not keep a hung write from going again.
    at = 0;
    const stats = [], asked = fs.stat;
    fs.stat = (f, done) => { stats.push(done); };
    const filled = new FileLog(path.join(dir, 'f.log'), () => at);
    for (let i = 0; i < 300; i++) filled.write('z'.repeat(1023) + '\n');
    assert(filled.lost > 0 && stats.length === 1);
    at = 40000; filled.write('late\n');
    assert.deepStrictEqual([stats.length, filled.again], [2, 1]);
    fs.stat = asked;
    // A step that ends after its write was given up, or after the end, starts nothing.
    const renames = [], move = fs.rename, sent = [];
    fs.rename = (a, b, done) => { renames.push(done); };
    fs.appendFile = (f, t, done) => { sent.push(t); append.call(fs, f, t, done); };
    const slow = path.join(dir, 'g.log');
    fs.writeFileSync(slow, 'x'.repeat(LIMIT));
    at = 0;
    const turned = new FileLog(slow, () => at);
    turned.write('old\n');
    await until(() => renames.length === 1);
    at = STUCK_MS; turned.write('new\n');
    await until(() => renames.length === 2);
    renames[0](null);
    assert.strictEqual(sent.length, 0, 'the first is not sent any more');
    turned.finish();
    renames[1](null);
    assert.strictEqual(sent.length, 0, 'nor the second after the end');
    fs.rename = move;
    fs.appendFile = append;
    assert.strictEqual(fs.readFileSync(slow, 'utf8'), 'old\nnew\n');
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
