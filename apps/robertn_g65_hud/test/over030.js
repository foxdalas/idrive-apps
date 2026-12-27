// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Show over BMW HUD content: the setting reaches the renderer in hello
// and every heartbeat, and the page reports what KOMBI decided.
const assert = require('assert');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const Projection = require('../package/javascript/projection');
const spec = require('../package/javascript/kit/app-spec.json');

const setting = spec.settings.find((s) => s.key === 'overStock');
assert(setting && setting.type === 'bool' && setting.default === true, 'on by default, a native checkbox');

const frames = (writes) => writes.map((m) => JSON.parse(m.toString('utf8', 5)));
{
    const c = new ClusterRender('/nonexistent');
    const writes = [];
    c.g65 = true;
    c.sock = { destroyed: false, writableLength: 0, write: (m) => { writes.push(m); return true; } };
    c.heartbeat(true, 'turn', false, 'down', 'empty', {});
    c.overStock = true;
    c.heartbeat(true, 'turn', false, 'down', 'empty', {});
    const sent = frames(writes);
    assert(!('over_stock' in sent[0]), 'switched off, the heartbeat is as before');
    assert.strictEqual(sent[1].over_stock, 1);
    let over = null;
    c.on('target', (name, state, wait, o) => { over = o; });
    c.ready = true;
    const event = (o) => {
        const b = Buffer.from(JSON.stringify(o));
        const m = Buffer.alloc(5 + b.length);
        m.writeUInt32LE(b.length + 1, 0);
        m[4] = 0x4a;
        b.copy(m, 5);
        c._data(m);
    };
    event({ ev: 'target', target: 'hud', state: 'shown', hud_wait: '', hud_over: 1 });
    assert.strictEqual(over, true);
    event({ ev: 'target', target: 'hud', state: 'shown', hud_wait: '' });
    assert.strictEqual(over, false, 'an older renderer never reports it');
}

// A changed setting renews the heartbeat at once.
{
    const sent = [];
    const pulse = { programme: { state: 'turn' }, drive3d: { wanted: false }, overlay: { rowOn: false }, pictures: new Map(), sources: { traffic: { counts: {} } },
        directions: { laneStatus: () => ({}), cameraStatus: () => 'off' },
        client: { g65: true, overStock: true, heartbeat: () => { sent.push(pulse.client.overStock); return true; } } };
    Projection.prototype._heartbeat.call(pulse, 0);
    Projection.prototype._heartbeat.call(pulse, 50);
    pulse.client.overStock = false;
    Projection.prototype._heartbeat.call(pulse, 60);
    assert.deepStrictEqual(sent, [true, false]);
}

// Status line: over BMW content while drawn, the refusal while waiting.
{
    const page = (lastTarget, over, shown) => Projection.prototype.statusText.call({
        lastTarget, over, overlay: { able: false, lanesShown: false }, programme: { state: 'turn' }, pictures: new Map([['turn', { shown }]]),
        client: { ready: true }, drawn: Projection.prototype.drawn });
    assert.strictEqual(page('wait.refused', false, false), 'BMW refused, asking again');
    assert.strictEqual(page('slot.shown', true, true), 'Over BMW content');
    assert.strictEqual(page('slot.shown', false, true), 'Turn guidance');
}
// The hello carries the setting before any layer.
{
    const net = require('net'), os = require('os'), path = require('path'), fs = require('fs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-over-'));
    const sock = path.join(dir, 'cr.sock');
    const server = net.createServer((s) => s.once('data', (d) => {
        const hello = JSON.parse(d.toString('utf8', 5, 4 + d.readUInt32LE(0)));
        assert.strictEqual(hello.op, 'hello');
        assert.strictEqual(hello.over_stock, 1);
        c.close();
        server.close(() => {
            fs.rmSync(dir, { recursive: true, force: true });
            console.log('PASS over BMW HUD content: default on, hello and heartbeat flag, refusal and over status');
        });
    }));
    const c = new ClusterRender('robertn_g65_hud', sock);
    c.overStock = true;
    server.listen(sock, () => c.connect());
}
