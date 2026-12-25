// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const path = require('path');
const EventEmitter = require('events');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-settings-'));
const cwd = process.cwd();
const file = path.join(dir, 'settings.json');
process.chdir(dir);
process.env.MGU_HUD_CLAIMS = dir;
process.env.HUD_CLUSTER_SOCKET = path.join(dir, 'offline.sock');
const values = { hudLayout: 'off', projection: true, navDirections: 'near', positionMarker: true,
    bmwCameras: false, engineData: true, roadView: false, lanes: false, theme: 'dark', autoStart: false };
const quiet = () => {};
const sdk = { logging: { getSDKLogger: () => ({ info: quiet, warn: quiet, error: quiet }) } };
let initialized = 0;
sdk.OnlineApp = class extends EventEmitter {
    start() { return Promise.resolve(); }
    initialized() { initialized++; }
    registerActive() { return Promise.resolve(); }
};
const { Settings, SPEC } = require('../package/javascript/kit/mgu')(sdk);
const main = require('../package/javascript/main');
async function run() {
    fs.writeFileSync(file, JSON.stringify(values));
    const s = new Settings(SPEC.settings);
    assert(!s.get('projection'), 'preserve explicit off');
    assert(!s.get('lanes') && !s.get('bmwCameras') && s.get('positionMarker'));
    assert.strictEqual(s.get('navDirections'), 'near');
    assert.strictEqual(s.get('theme'), 'efficient', 'an old theme setting of another kind');
    assert.strictEqual(s.get('engineData'), undefined);
    s.set('projection', true);
    const saved = JSON.parse(fs.readFileSync(file));
    assert.strictEqual(Object.keys(saved).length, 19);
    assert.strictEqual(s.get('overStock'), true, 'stand over BMW HUD content by default');
    assert.strictEqual(s.get('calls'), true, 'calls on the HUD by default');
    // New lane and ACC elements start on; the uncalibrated lane marker starts off.
    assert.deepStrictEqual([saved.laneBargraph, saved.laneSecondRow, saved.accStatus, saved.laneCcp], [true, true, true, false]);
    assert(new Settings(SPEC.settings).get('projection'), 'driver can enable again');
    assert.strictEqual(await main(sdk), undefined);
    assert.strictEqual(initialized, 0);
    assert(!fs.existsSync(path.join(dir, SPEC.id + '.standing')), 'no autostart');
    fs.writeFileSync(file, JSON.stringify({ hudLayout: 'daily', roadView: 'yes', navDirections: 'bad',
        autoStart: false, projection: false }));
    const reset = new Settings(SPEC.settings);
    assert(!reset.get('projection') && !reset.get('roadView'));
    assert.strictEqual(reset.get('navDirections'), 'route');
    console.log('PASS 0.1.3 migration, retained opt-outs, invalid choices and disabled background start');
}
run().catch((e) => { console.error(e); process.exitCode = 1; }).then(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { force: true, recursive: true });
});
