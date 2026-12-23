// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The real Cluster renderer service on the host (High3, guarded HUD) and
// the app's client: the speed-test cover lives only while its client says
// hud_test=1, at least every 500 ms, with its heartbeat holding. Its
// rectangle is reserved: nobody else, and nothing but that HUD instruction,
// may draw there.
const assert = require('assert');
const F = require('./fixture');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const Other = require('../../../native/cluster-render/js/cluster_render_client').ClusterRender;
const Cover = require('../package/javascript/cover030');
const { wait, until } = F;

if (!process.env.HUD_TEST_SERVICE) {
    const dir = require('path').resolve(__dirname, '../../../native/cluster-render');
    require('child_process').execFileSync('make', ['-C', dir, 'build/host/host_service'], { stdio: 'inherit' });
}

async function run() {
    const ctx = F.context(), host = await F.host(ctx, true);
    const clients = [];
    try {
        const connect = async (test) => {
            const c = new ClusterRender('robertn_g65_hud', host.socket);
            clients.push(c);
            c.hudTest = test;
            c.events = [];
            c.on('expired', (ref) => c.events.push(['expired', ref]));
            c.on('refused', (op, ref, reason) => c.events.push(['refused', ref, reason]));
            c.connect();
            await until(() => c.ready && c.g65, 'G65 client');
            assert.strictEqual(c.g65Frame, true, 'this renderer says g65_frame');
            return c;
        };
        const opts = Object.assign({ target: 'hud', klass: 'content', z: 0 }, Cover.COVER);
        const make = (c, o) => { const ref = c.image(Object.assign({}, opts, o)); c.pixels(ref, Cover.picture()); return ref; };
        const beat = (c) => c.heartbeat(true, 'turn', false, 'off', 'empty', {});
        const gone = (c, ref) => c.events.some((e) => e[0] === 'expired' && e[1] === ref);
        const refused = (c, ref) => c.events.some((e) => e[0] === 'refused' && e[1] === ref);

        // An ordinary client: denied at that rectangle, as an instruction or not.
        const other = new Other('maps', host.socket);
        clients.push(other);
        const otherRefused = [];
        other.on('refused', (op, ref, reason) => otherRefused.push([ref, reason]));
        other.connect();
        await until(() => other.ready, 'other client');
        const o1 = other.image(Object.assign({}, opts, { hud_instruction: 1 }));
        const o2 = other.image(Object.assign({}, opts, { hud_instruction: 0 }));
        await until(() => otherRefused.length >= 2, 'other client refused');
        assert(otherRefused.some((r) => r[0] === o1) && otherRefused.some((r) => r[0] === o2), JSON.stringify(otherRefused));

        // The G65 client without the flag: refused, as an instruction or plain.
        const plain = await connect(false);
        const p1 = make(plain), p2 = make(plain, { hud_instruction: 0 });
        await until(() => refused(plain, p1) && refused(plain, p2), 'G65 client without hud_test refused');

        // Flag loss: removed at once.
        const a = await connect(true);
        beat(a);
        const ra = make(a);
        await wait(150);
        beat(a);
        await wait(150);
        assert(!gone(a, ra) && !refused(a, ra), 'accepted and kept while flagged: ' + JSON.stringify(a.events));
        a.hudTest = false;
        beat(a);
        await until(() => gone(a, ra), 'removed when the flag drops', 300);

        // Lease: kept while refreshed for over a second, then a stall
        // (no hud_alive at all) removes it within ~500 ms, long before the
        // 2.5 s heartbeat deadline.
        const b = await connect(true);
        beat(b);
        const rb = make(b);
        for (let i = 0; i < 6; ++i) { await wait(200); beat(b); }
        assert(!gone(b, rb), 'refreshed: kept');
        const stalled = Date.now();
        await until(() => gone(b, rb), 'removed after the lease', 1500);
        const after = Date.now() - stalled;
        assert(after >= 400 && after < 1200, 'lease ~500 ms: ' + after);
        console.log('PASS renderer: the speed-test cover only while flagged and refreshed (flag loss at once, a stall in ~' +
            Math.round(after / 100) * 100 + ' ms), its rectangle refused to everyone else and to plain layers');
    } catch (e) {
        console.error(host.log().split('\n').slice(-20).join('\n'));
        throw e;
    } finally {
        clients.forEach((c) => c.close());
        await host.close();
        ctx.cleanup();
    }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
