// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Run the installed app's main entry in an isolated unit-like directory.
// The test doubles expose only components declared in our real ID7 resources.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const cp = require('child_process');
const EventEmitter = require('events');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, what) {
    for (let i = 0; i < 100; ++i) {
        if (predicate()) return;
        await wait(35);
    }
    throw new Error('Did not observe ' + what);
}

async function run(root) {
    const data = path.join(root, 'data'), pkg = path.join(root, 'app');
    process.chdir(data);
    process.env.HUD_CLUSTER_SOCKET = path.join(data, 'offline.sock');
    process.env.SCREEN_DIR = process.env.MGU_HUD_CLAIMS = data;
    const desc = require(path.join(pkg, 'rhmiData/uiDescriptions/ID7/uiDescription.json'));
    const controls = {}, rhmi = new EventEmitter(), states = [], errors = [];
    let initialized = false, mapped = null, pictures = 0, latest;
    function component(name) {
        const c = controls[name] = new EventEmitter();
        c.name = name;
        c.setValue = (...args) => { c.last = args; return Promise.resolve(); };
        c.updateResources = c.setProperty = c.setRowCount = () => Promise.resolve();
        c.getStringBundle = () => ({ setStrings: () => Promise.resolve() });
    }
    Object.keys(desc.containers).forEach((id) => {
        const s = desc.containers[id];
        component(s.name);
        Object.keys(s.components).forEach((k) => component(s.components[k].name));
    });
    rhmi.getByName = (name) => controls[name];
    rhmi.openState = (name) => { assert(controls[name]); states.push(name); return Promise.resolve(); };
    rhmi.closeState = (name) => { assert.strictEqual(states.pop(), name); return Promise.resolve(); };
    rhmi.mapEntryState = (uuid, state) => { mapped = state.name; return Promise.resolve(); };
    rhmi.getResourceBundle = () => ({
        createResourceHandles(files) {
            latest = fs.readFileSync(files[0]);
            assert.strictEqual(latest.toString('hex', 0, 8), '89504e470d0a1a0a');
            pictures++;
            return Promise.resolve();
        },
        getResourceHandle() { return pictures; },
        destroyResourceHandles() { return Promise.resolve(); }
    });
    let ready = false, enabled = false;
    const descApp = require(path.join(pkg, 'rhmiData/application.json'));
    const ep = {
        getDescription: () => descApp.application.entryPoints[0],
        async init() { ready = true; },
        async setAvailability(v) { assert(ready && mapped === 'MAIN'); enabled = v === 'ENABLED'; }
    };
    class App extends EventEmitter {
        constructor() {
            super(); this.rhmiApplication = rhmi;
            if (!process.env.HUD_PACKAGE_ENTRY) this.appDescription = descApp;
        }
        getEntryPoints() { return [ep]; }
        start() { return Promise.resolve(); }
        registerActive() { return Promise.resolve(); }
        initialized() { initialized = true; return Promise.resolve(); }
    }
    const sdkLog = { debug() {}, info() {}, warn(...args) {
        const msg = args.join(' ');
        if (/no RHMI component|no rhmiData|image MAIN_GFX|no answer from HMI|not a function/.test(msg)) errors.push(msg);
    }, error(...args) { errors.push(args.join(' ')); } };
    const main = require(path.join(pkg, 'javascript/main'));
    const ctx = await main({ OnlineApp: App, logging: { getSDKLogger: () => sdkLog } });
    assert(initialized && ctx.background);
    assert.strictEqual(mapped, 'MAIN');
    assert(enabled);
    assert.strictEqual(ctx.settings.get('hudLayout'), 'g65');
    assert(!ctx.background.client.ready);
    controls.MAIN.emit('visible', { visible: true });
    await until(() => pictures, 'native PNG');
    const before = latest;
    controls.BTN_SCENE.emit('action', {});
    await until(() => !before.equals(latest), 'second preview');
    controls.BTN_LAYOUT.emit('action', {});
    await until(() => states[0] === 'PROFILES', 'layout list');
    controls.PROFILE_DAILY.emit('action', {});
    await until(() => ctx.settings.get('hudLayout') === 'daily' && !states.length, 'layout selection');
    controls.BTN_SETTINGS.emit('action', {});
    await until(() => states[0] === 'SETTINGS', 'native settings');
    controls.SET_PROJECTION.emit('action', {});
    await until(() => ctx.settings.get('projection') === false, 'native checkbox');
    controls.SET_HUDLAYOUT.emit('action', { row: 1 });
    await until(() => ctx.settings.get('hudLayout') === 'g65', 'native choice');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).projection, false);
    controls.MAIN.emit('visible', { visible: false });
    ctx.background.stop();
    assert.deepStrictEqual(errors, []);
    console.log('PASS ' + process.version + ' · boot, entry point, PNG frames, native controls, saved settings and shutdown');
}

if (process.argv[2]) {
    run(process.argv[2]).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
} else {
    const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'g65-boot-'));
    try {
        fs.mkdirSync(path.join(root, 'data'));
        fs.mkdirSync(path.join(root, 'rhmiData/resources'), { recursive: true });
        fs.cpSync(path.resolve(__dirname, '../package'), path.join(root, 'app'), { recursive: true });
        cp.execFileSync(process.execPath, [__filename, root], { stdio: 'inherit', timeout: 20000 });
    } finally { fs.rmSync(root, { force: true, recursive: true }); }
}
