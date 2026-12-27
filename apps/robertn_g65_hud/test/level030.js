// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The HUD asks for the services' processor share while it is in BMW's group
// for Store apps, again when it is moved back, and seldom once refused.
const assert = require('assert');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Level030, SOCKET, CHECK_MS, REFUSED_MS } = require('../package/javascript/level030');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'level-')), sock = path.join(dir, 's');
const r = { now: 0, at: '/oap.slice/oap-background.slice', logs: [], asked: 0, answer: 'ok /standard.slice/robertn_g65_hud from /oap.slice nice -5\n' };
const read = (f) => { if (f === '/proc/self/cgroup') return '4:cpu,cpuacct:' + r.at + '\n'; if (/cpu\.shares$/.test(f)) return '1024\n'; throw new Error(f); };
const make = (file) => new Level030(() => r.now, { info: (m) => r.logs.push(m) }, read, (p) => { assert.strictEqual(p, SOCKET); r.asked++; return net.connect(file); });
const idle = async (l) => { for (let i = 0; i < 400 && l.sock; i++) await new Promise((f) => setTimeout(f, 5)); assert.strictEqual(l.sock, null); };
const server = net.createServer((c) => {
    c.on('error', () => {});
    if (/^ok/.test(r.answer)) r.at = '/standard.slice/robertn_g65_hud';
    c.end(r.answer);
});
server.listen(sock, async () => {
    try {
        const l = make(sock);
        l.tick();
        l.tick();
        assert.strictEqual(r.asked, 1, 'one at a time');
        await idle(l);
        assert.ok(/oap-background\.slice, cpu\.shares 1024; asked .*: ok \/standard\.slice/.test(r.logs[0]), r.logs[0]);
        r.now += CHECK_MS - 1;
        l.tick();
        assert.strictEqual(r.logs.length, 1, 'not looked at yet');
        for (let i = 0; i < 50; i++) { r.now += CHECK_MS; l.tick(); }
        assert.strictEqual(r.asked, 1, 'there: nothing to ask');
        assert.deepStrictEqual(r.logs.slice(1), ['processor group: /standard.slice/robertn_g65_hud, cpu.shares 1024']);
        // BMW's app manager moves it back.
        r.at = '/oap.slice/oap-foreground.slice';
        r.now += CHECK_MS;
        l.tick();
        await idle(l);
        assert.deepStrictEqual([r.asked, r.at], [2, '/standard.slice/robertn_g65_hud']);
        // Refused: seldom.
        r.at = '/oap.slice/oap-normal.slice';
        r.answer = 'no not the G65 HUD app\n';
        r.now += CHECK_MS;
        l.tick();
        await idle(l);
        for (let t = 0; t < REFUSED_MS - CHECK_MS; t += CHECK_MS) { r.now += CHECK_MS; l.tick(); }
        assert.strictEqual(r.asked, 3, 'refused, not asked again at once');
        r.now += CHECK_MS;
        l.tick();
        assert.strictEqual(r.asked, 4);
        await idle(l);
        // Moved, and back each time: seldom too.
        r.answer = 'ok moved\n';
        const often = make(sock), before = r.asked;
        for (let i = 0; i < 30; i++) {
            r.now += CHECK_MS;
            r.at = '/oap.slice/oap-normal.slice';
            often.tick();
            await idle(often);
        }
        assert.ok(r.asked - before <= 5, 'asked ' + (r.asked - before) + ' times in 5 min');
        // Another group of that slice is not its own.
        r.at = '/standard.slice/other';
        const alien = make(sock);
        alien.tick();
        assert.strictEqual(alien.sock, null);
        assert.ok(/left there/.test(r.logs[r.logs.length - 1]));
        // Anywhere else (another head unit): left alone.
        r.at = '/interaction.slice/x';
        r.now += REFUSED_MS;
        const asked = r.asked;
        l.tick();
        assert.strictEqual(r.asked, asked);
        // No helper, and closed while asking.
        r.at = '/oap.slice';
        const none = make(path.join(dir, 'none'));
        none.tick();
        await idle(none);
        assert.ok(/no helper/.test(r.logs[r.logs.length - 1]));
        const shut = make(sock), n = r.logs.length;
        shut.tick();
        shut.close();
        shut.close();
        await new Promise((f) => setTimeout(f, 50));
        assert.deepStrictEqual([shut.sock, r.logs.length], [null, n]);
        console.log('level030 ok');
    } catch (e) { console.error(e); process.exitCode = 1; }
    server.close();
    fs.readdirSync(dir).forEach((f) => fs.unlinkSync(path.join(dir, f)));
    fs.rmdirSync(dir);
});
