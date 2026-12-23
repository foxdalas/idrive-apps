// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// With the installed Cluster renderer 0.11.8 (no g65_frame in its hello),
// the app still draws: the G65 layers go as plain layers (0.11.8 refuses
// their rectangles as HUD instructions), without the dock or the speed
// test. A refused rectangle never stops the HUD.
const assert = require('assert');
const net = require('net'), os = require('os'), path = require('path'), fs = require('fs');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { harness } = require('./harness');

const HELLO = { ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:800x480',
    guarded_hud: 2, g65_hud: 1, g65_context: 1, g65_split: 1 };
function handshake(extra) {
    return new Promise((done) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-compat-'));
        const sock = path.join(dir, 'cr.sock');
        const c = new ClusterRender('robertn_g65_hud', sock);
        const server = net.createServer((s) => s.once('data', () => {
            const b = Buffer.from(JSON.stringify(Object.assign({}, HELLO, extra)));
            const m = Buffer.alloc(5 + b.length);
            m.writeUInt32LE(b.length + 1, 0);
            m[4] = 0x4a;
            b.copy(m, 5);
            s.write(m);
        }));
        c.on('ready', () => {
            const r = { g65: c.g65, frame: c.g65Frame };
            c.close();
            server.close(() => { fs.rmSync(dir, { recursive: true, force: true }); done(r); });
        });
        server.listen(sock, () => c.connect());
    });
}

(async () => {
    assert.deepStrictEqual(await handshake({}), { g65: true, frame: false }, '0.11.8: a G65 renderer without the frame');
    assert.deepStrictEqual(await handshake({ g65_frame: 1 }), { g65: true, frame: true });

    const turn = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
    // Without the frame: plain layers, no dock, no speed test.
    {
        const h = harness({ roadView: false, hideSpeedTest: true });
        h.client.g65Frame = false;
        h.hud.sources.traffic.standing = () => true;
        h.hud.sources.traffic.speed = () => 0;
        h.hud.sources.direction = 'standing';
        h.hud.sources.standstill = () => {};
        h.nav.show = turn;
        for (let i = 0; i < 4; ++i) h.tick();
        const opts = h.images.get(h.hud.pictures.get('turn').ref);
        assert.deepStrictEqual([opts.x, opts.y, opts.hud_instruction], [465, 117, undefined], 'the turn, plain');
        assert(!h.hud.pictures.has('dock') && !h.hud.pictures.has('cover'), 'no dock, no cover');
        assert.strictEqual(h.client.hudTest, false);
        assert.strictEqual(h.hud.failed, undefined);
        h.ctx.cleanup();
    }
    // With it, a refusal anyway: drawn again plain, never stopped.
    {
        const h = harness({ roadView: false });
        h.nav.show = turn;
        h.tick(); h.tick();
        const first = h.hud.pictures.get('turn'), dock = h.hud.pictures.get('dock');
        assert.strictEqual(h.images.get(first.ref).hud_instruction, 1);
        h.client.emit('refused', 'layer', first.ref, 'invalid HUD instruction');
        h.client.emit('refused', 'layer', dock.ref, 'invalid HUD instruction');
        assert.strictEqual(h.hud.failed, undefined, 'not stopped');
        h.tick(); h.tick();
        const again = h.hud.pictures.get('turn');
        assert(again && again.ref !== first.ref && h.images.get(again.ref).hud_instruction === undefined, 'the turn again, plain');
        assert(h.ops.some((o) => o[0] === 'drop' && o[1] === first.ref));
        assert(!h.hud.pictures.has('dock'), 'the dock left out after its refusal');
        assert.strictEqual(h.hud.failed, undefined);
        h.ctx.cleanup();
    }
    console.log('PASS renderer 0.11.8: G65 layers plain without the frame capability, no dock or speed test, a refusal never stops the HUD');
})().catch((e) => { console.error(e); process.exitCode = 1; });
