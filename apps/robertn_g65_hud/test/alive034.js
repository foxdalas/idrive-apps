// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// hud_alive carries only what the service reads: the fields it reads as
// their defaults when absent are left out. The real host service logs
// and keeps the same for the short message as for the long one.
const assert = require('assert');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { context, host, until, wait } = require('./fixture');

if (!process.env.HUD_TEST_SERVICE) {
    const dir = require('path').resolve(__dirname, '../../../native/cluster-render');
    require('child_process').execFileSync('make', ['-C', dir, 'build/host/host_service'], { stdio: 'inherit' });
}

// The diagnostics as the app gathers them: lane stats at their defaults
// but one, counters at 0 but one, and the app-only holds.
const LANES = [
    { lane_src: 'none', mirror_diff: 0 },
    { lane_src: 'guidance', mirror_diff: 0, bar_min: -1, bar_max: -1, trend: 'missing', lane_pos: 'missing',
        lane_rows: 0, lane_idx: -1, lane_n: 3 },
    { lane_src: 'phone', mirror_diff: 1, bar_min: 4, bar_max: 9, trend: 'up', lane_pos: 'within', lane_rows: 2,
        lane_idx: 2, lane_n: 4 }
];
const COUNTS = [
    { gaps: 0, jumps: 0, late: 0, switches: 0, losses: 0, withdrawals: 0, cautions: 0, rejected: 0, holds: 0 },
    { gaps: 3, jumps: 0, late: 2, switches: 0, losses: 1, withdrawals: 0, cautions: 0, rejected: 7, holds: 5 }
];
const ROADS = ['vehicles', 'off'];

// The message as it was: every field, flags as 0 or 1.
function long(c, quiet, state, traffic, road, camera, fields) {
    c._send(Object.assign({ op: 'hud_alive', quiet: quiet ? 1 : 0, state, traffic: traffic ? 1 : 0, road, camera },
        c._over(), fields));
}

{
    // What is left out, on a socket that keeps what is written.
    const c = new ClusterRender('robertn_g65_hud', '/nonexistent');
    const out = [];
    c.g65 = true;
    c.sock = { destroyed: false, writableLength: 0, write(b) { out.push(JSON.parse(b.toString('utf8', 5))); return true; } };
    c.heartbeat(false, 'context', false, 'lanes', 'empty', Object.assign({}, LANES[1], COUNTS[0]));
    assert.deepStrictEqual(out.pop(), { op: 'hud_alive', state: 'context', road: 'lanes', camera: 'empty',
        lane_src: 'guidance', lane_idx: -1, lane_n: 3, gaps: 0 });
    c.overStock = true;
    c.hudTest = true;
    c.heartbeat(true, 'turn', true, 'vehicles', 'wait', Object.assign({}, LANES[2], COUNTS[1]));
    assert.deepStrictEqual(out.pop(), { op: 'hud_alive', quiet: 1, state: 'turn', traffic: 1, road: 'vehicles', camera: 'wait',
        over_stock: 1, hud_test: 1, lane_src: 'phone', mirror_diff: 1, bar_min: 4, bar_max: 9, trend: 'up', lane_pos: 'within',
        lane_rows: 2, lane_idx: 2, lane_n: 4, gaps: 3, late: 2, losses: 1, rejected: 7 });
    c.sock = null;
}

// One session on the host service: every combination, each held past
// the service's 1 s log interval; the G65 HUD lines it logs.
async function session(send) {
    const ctx = context(), service = await host(ctx, true);
    const c = new ClusterRender('robertn_g65_hud', service.socket);
    try {
        c.connect();
        await until(() => c.ready && c.g65, 'g65 hello');
        for (const road of ROADS) {
            for (const lanes of LANES) {
                for (const counts of COUNTS) {
                    const fields = Object.assign({}, lanes, counts);
                    const end = Date.now() + 1100;
                    while (Date.now() < end) {
                        send(c, true, 'turn-context', road !== 'off', road, 'wait', fields);
                        await wait(100);
                    }
                }
            }
        }
        return service.log().split('\n').filter((l) => /G65 HUD: /.test(l))
            .map((l) => l.replace(/^.*?G65 HUD: /, '').replace(/ \(client \d+\)/, ''));
    } finally {
        c.close();
        await service.close();
        ctx.cleanup();
    }
}

(async () => {
    // Two services side by side: the long message on one, the short on the other.
    const [before, after] = await Promise.all([session(long), session((c, ...a) => c.heartbeat(...a))]);
    assert(before.filter((l) => /road=/.test(l)).length >= ROADS.length * LANES.length, before.join('\n'));
    assert(before.some((l) => / gaps=3 jumps=0 late=2 switches=0 losses=1 withdrawals=0 cautions=0 rejected=7/.test(l)), before.join('\n'));
    assert(before.some((l) => / index=-1\/3/.test(l)), before.join('\n'));
    assert.deepStrictEqual(after, before, 'the service logs the same for the short message');
    console.log('PASS hud_alive carries only what the service reads; the service logs the same');
})().catch((e) => { console.error(e); process.exit(1); });
