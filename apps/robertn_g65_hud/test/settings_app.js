// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The drawn settings page in the running app: the tile opens it while
// mgu-render offers it, a change made there goes through the app's own
// Settings (saved, and the HUD and the classic list follow), and when the
// renderer goes the app opens the classic list and the tile opens it
// again. Test doubles for the SDK expose only the components of the real
// ID7 resources.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const EventEmitter = require('events');
const { FakeRender } = require('./settings_fake');
const { until, wait } = require('./settings_harness');

async function run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-settings-app-'));
    const cwd = process.cwd();
    process.chdir(dir);
    const server = new FakeRender();
    await server.listen();
    process.env.MGU_RENDER_SOCKET = server.path;
    process.env.HUD_CLUSTER_SOCKET = path.join(dir, 'offline.sock');
    process.env.SCREEN_DIR = process.env.MGU_HUD_CLAIMS = dir;
    const pkg = path.resolve(__dirname, '../package');
    const desc = require(path.join(pkg, 'rhmiData/uiDescriptions/ID7/uiDescription.json'));
    const descApp = require(path.join(pkg, 'rhmiData/application.json'));
    const controls = {}, rhmi = new EventEmitter(), opened = [], maps = [], errors = [];
    const component = (name) => {
        const c = controls[name] = new EventEmitter();
        c.name = name;
        c.setValue = (...args) => { c.last = args; return Promise.resolve(); };
        c.updateResources = c.setProperty = c.setRowCount = () => Promise.resolve();
    };
    for (const id of Object.keys(desc.containers)) {
        const s = desc.containers[id];
        component(s.name);
        for (const k of Object.keys(s.components)) component(s.components[k].name);
    }
    rhmi.getByName = (name) => controls[name];
    rhmi.flush = () => Promise.resolve();
    rhmi.openState = (name) => { assert(controls[name]); opened.push(name); return Promise.resolve(); };
    rhmi.mapEntryState = (uuid, state) => { maps.push(state.name); return Promise.resolve(); };
    rhmi.openEntryState = () => { opened.push('entry:' + maps[maps.length - 1]); return Promise.resolve(); };
    rhmi.getResourceBundle = () => ({ createResourceHandles: () => Promise.resolve(), destroyResourceHandles: () => Promise.resolve() });
    const entry = descApp.application.entryPoints[0];
    class App extends EventEmitter {
        constructor() { super(); this.rhmiApplication = rhmi; this.appDescription = descApp; }
        getEntryPoints() { return [{ getDescription: () => entry, async init() {}, async setAvailability() {} }]; }
        start() { return Promise.resolve(); }
        registerActive() { return Promise.resolve(); }
        registerHmiVisible() { return Promise.resolve(); }
        unregisterHmiVisible() { return Promise.resolve(); }
        initialized() { return Promise.resolve(); }
    }
    const quiet = () => {};
    const sdkLog = { debug: quiet, info: quiet, warn: quiet, error: (...a) => errors.push(a.join(' ')) };
    const main = require(path.join(pkg, 'javascript/main'));
    let app;
    const ctx = await main({ OnlineApp: class extends App { constructor() { super(); app = this; } }, logging: { getSDKLogger: () => sdkLog } });
    try {
        const page = ctx.settingsPage;
        assert(page, 'the page is installed');
        await until(() => ctx.entryState() === 'SETTINGS', 'offered');
        // A tile tap opens the drawn page.
        app.emit('entryPointExecute', entry.uuid, 'ENTRY_POINT', entry.name);
        await until(() => opened.includes('entry:SETTINGS'), 'the tile opens SETTINGS');
        assert.deepStrictEqual(maps, ['MAIN', 'SETTINGS']);
        controls.SETTINGS.emit('visible', { visible: true });
        const c = server.client;
        await until(() => c.shown && c.frames > 0, 'drawn');
        server.state(c, { front: 1 });
        await until(() => page.front, 'in front');
        page.clock = () => Date.now() + 10000;     // every animation done
        page.anim.clock = page.clock;
        page._invalidate();
        if (page.inflight) server.tick(c);
        await until(() => !page.dirty && page.hits, 'hits');
        // Tap Show G65 HUD: saved, the HUD switches off, its status comes to the page.
        const row = page.hits.find((h) => h.kind === 'row' && h.row === 0);
        server.touch(1, row.x + 100, row.y + 50); server.touch(3, row.x + 100, row.y + 50);
        await until(() => ctx.settings.get('projection') === false, 'the setting changed');
        const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
        assert.strictEqual(saved.projection, false, 'persisted');
        await until(() => page.statusText === 'Off', 'the HUD follows (status Off)');
        // The renderer goes: the list opens, and shows the new value.
        server.drop(c);
        await until(() => opened.includes('MAIN'), 'fallback opens the list');
        controls.SETTINGS.emit('visible', { visible: false });
        controls.MAIN.emit('visible', { visible: true });
        await until(() => controls.SET_PROJECTION.last && controls.SET_PROJECTION.last[2] === false, 'the list shows Off');
        assert.strictEqual(ctx.entryState(), null);
        // The next tap opens the list until the page is offered again.
        app.emit('entryPointExecute', entry.uuid, 'ENTRY_POINT', entry.name);
        await until(() => opened[opened.length - 1] === 'entry:MAIN', 'the tile opens MAIN');
        assert.deepStrictEqual(maps, ['MAIN', 'SETTINGS', 'MAIN']);
        await wait(20);
        assert.deepStrictEqual(errors, []);
        console.log('PASS settings page in the app: the tile opens it, a change is saved and followed by the HUD and the list, a lost renderer brings the list back');
    } finally {
        if (ctx.settingsPage) ctx.settingsPage.stop();
        if (ctx.background) ctx.background.stop();
        await server.close();
        process.chdir(cwd);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
