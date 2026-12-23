// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// "Hide BMW speed (test)": off by default and never saved. While on, the
// car stands and our HUD is shown, an opaque black box covers KOMBI's speed
// and limit sign (x 157-397, y 286-377, 6 px margin) with a 2 px dim white
// outline and a TEST label outside it; the app flags the test to the
// renderer (hud_test). Moving switches it off at once. All of it is logged.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Cover = require('../package/javascript/cover030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { harness } = require('./harness');
const spec = require('../package/javascript/kit/app-spec.json');

const item = spec.settings.find((s) => s.key === 'hideSpeedTest');
assert.deepStrictEqual([item.type, item.default, item.transient], ['bool', false, true]);
const desc = require('../package/rhmiData/uiDescriptions/ID7/uiDescription.json');
assert.strictEqual(desc.containers['1'].components['40'].name, 'SET_HIDESPEEDTEST');

// Not saved, not loaded.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-test-'));
const cwd = process.cwd();
process.chdir(dir);
const quiet = () => {};
const sdk = { logging: { getSDKLogger: () => ({ info: quiet, warn: quiet, error: quiet }) }, OnlineApp: class {} };
const { Settings, SPEC } = require('../package/javascript/kit/mgu')(sdk);
process.removeAllListeners('uncaughtException');   // the app's FATAL handler hides assertions
fs.writeFileSync('settings.json', JSON.stringify({ hideSpeedTest: true }));
const s = new Settings(SPEC.settings);
assert.strictEqual(s.get('hideSpeedTest'), false, 'starts off whatever was saved');
s.set('hideSpeedTest', true);
assert.strictEqual(s.get('hideSpeedTest'), true);
assert(!('hideSpeedTest' in JSON.parse(fs.readFileSync('settings.json'))), 'never saved');
process.chdir(cwd);
fs.rmSync(dir, { force: true, recursive: true });

// The picture: the opaque box, its outline, the label outside it.
const px = Cover.picture(), W = Cover.COVER.w, H = Cover.COVER.h;
const at = (x, y) => { const i = ((y - Cover.COVER.y) * W + x - Cover.COVER.x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; };
for (const [x, y] of [[151, 280], [403, 383], [157, 286], [397, 377], [277, 331]])
    assert.deepStrictEqual(at(x, y), [0, 0, 0, 255], 'opaque black at ' + x + ',' + y);
for (const [x, y] of [[149, 300], [150, 300], [404, 300], [405, 300], [250, 278], [250, 279], [250, 384], [250, 385]]) {
    const p = at(x, y);
    assert(p[0] === 255 && p[3] > 60 && p[3] < 200, 'dim white outline at ' + x + ',' + y + ': ' + p);
}
for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    if (edge) assert.strictEqual(px[(y * W + x) * 4 + 3], 0, 'clear border');
}
let label = 0;
for (let y = 0; y < H; ++y) for (let x = 406 - Cover.COVER.x + 1; x < W; ++x) if (px[(y * W + x) * 4 + 3]) label++;
assert(label > 100, 'the TEST label right of the box: ' + label);
assert.strictEqual(Cover.picture(), px, 'drawn once');

// The client flags the test in its hello and heartbeats only while it runs.
const c = new ClusterRender('robertn_g65_hud', '/nonexistent');
assert.deepStrictEqual(c._over(), {});
c.hudTest = true; c.overStock = true;
assert.deepStrictEqual(c._over(), { over_stock: 1, hud_test: 1 });

// The gating.
const h = harness({ roadView: false, hideSpeedTest: true });
const lines = [];
h.hud.log = Object.assign(Object.create(h.hud.log), { info: (l) => lines.push(l) });
let speed = 0;
h.hud.sources.traffic.speed = () => speed;
h.tick();
assert(!h.hud.pictures.has('cover'), 'not while our HUD shows nothing');
assert(lines.includes('speed test: on') && lines.includes('speed test: cover hidden (HUD not shown)'), lines.join('|'));
assert.strictEqual(h.client.hudTest, true, 'flagged while on');
h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
h.tick(); h.tick();
const cover = h.hud.pictures.get('cover');
assert(cover, 'shown while standing with our HUD shown');
const opts = h.images.get(cover.ref);
assert.deepStrictEqual([opts.x, opts.y, opts.w, opts.h, opts.hud_instruction], [148, 277, 322, 110, 1]);
assert.strictEqual(opts.opacity, 1, 'opaque at once');
assert(h.last('cover').equals(px));
assert(lines.includes('speed test: cover shown'));
speed = null;
h.tick();
assert(!h.hud.pictures.has('cover') && lines.includes('speed test: cover hidden (speed unknown)'));
speed = 0;
h.tick();
assert(h.hud.pictures.has('cover'));
// Moving: off at once, logged, the setting cleared.
speed = 2;
h.tick();
assert(!h.hud.pictures.has('cover'), 'gone in the same tick');
assert.strictEqual(h.client.hudTest, false);
assert(lines.includes('speed test: the car moves (7 km/h), switched off'), lines.join('|'));
setImmediate(() => {
    assert.strictEqual(h.ctx.settings.get('hideSpeedTest'), false, 'the setting is off');
    speed = 0;
    h.tick();
    assert(!h.hud.pictures.has('cover'), 'stays off when the car stops again');
    // On and off by hand, both logged.
    lines.length = 0;
    h.ctx.settings.set('hideSpeedTest', true);
    h.tick();
    assert(h.hud.pictures.has('cover'));
    h.ctx.settings.set('hideSpeedTest', false);
    h.tick();
    assert(!h.hud.pictures.has('cover'));
    assert.deepStrictEqual(lines, ['speed test: on', 'speed test: cover shown', 'speed test: off', 'speed test: cover hidden (off)']);
    h.ctx.cleanup();
    console.log('PASS speed-cover test: off by default, not saved, opaque box with outline and label, gated by standing and our HUD, off on moving, logged');
});
