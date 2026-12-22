// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { context } = require('./fixture');
const kit = require('../package/javascript/kit/record');
const { Canvas } = require('../package/javascript/kit/canvas');
const themes = require('../package/javascript/kit/themes');
const cfg = require('../package/javascript/page_config');
const Page = require('../package/javascript/page');
const Projection = require('../package/javascript/projection');
const { SCENES } = require('../package/javascript/showroom');
const desc = require('../package/rhmiData/uiDescriptions/ID7/uiDescription.json');

async function test(ctx, out) {
    const hud = new Projection(ctx), states = {}, buttons = {}, cells = {}, visible = {};
    let open = 'MAIN', image;
    for (const id of Object.keys(desc.containers)) {
        const c = desc.containers[id];
        states[c.name] = {};
        for (const key of Object.keys(c.components)) {
            const b = c.components[key];
            assert(!buttons[b.name], 'Duplicate RHMI id ' + b.name);
            buttons[b.name] = b;
            states[c.name][b.name] = b;
        }
    }
    const actions = {};
    ctx.ui = {
        image(name, cv) { assert.strictEqual(name, 'MAIN_GFX'); image = cv; return cv; },
        onClick(id, fn) { assert(buttons[id], 'No RHMI button ' + id); assert(!actions[id]); actions[id] = fn; },
        visible(id, v) { assert(buttons[id]); visible[id] = v; },
        cells(id, row, obj) {
            assert(buttons[id].rows[row].Text2ndCol);
            cells[id] = obj.Text2ndCol;
        },
        open(name) { assert(states[name]); open = name; },
        close(name) { assert.strictEqual(name, open); open = name === 'MEASURES' ? 'FIELDS' : 'MAIN'; }
    };
    ctx.theme = () => themes.theme('m_tricolour');
    ctx.canvas = (w, h) => Object.assign(new kit.Recorder(w, h), { own: false });
    ctx.loop = (name, fps, fn) => ({ kick() { fn(); } });
    ctx.onLayout = () => {};
    const page = new Page(ctx, hud, cfg);
    page.start();
    for (const state of ['PROFILES', 'FIELDS', 'MEASURES']) for (const key of Object.keys(states[state])) {
        if (buttons[key].type === 'button') assert(actions[key], 'Missing binding ' + key);
    }
    const capture = (name) => {
        assert.strictEqual(image.targets.length, 0);
        const cv = new Canvas(1600, 520);
        kit.play(image.words(), cv);
        if (out) {
            fs.mkdirSync(out, { recursive: true });
            fs.writeFileSync(path.join(out, name + '.png'), cv.png());
        }
    };
    capture('controller');
    for (let i = 1; i <= SCENES.length; ++i) {
        await actions.BTN_SCENE();
        assert.strictEqual(page.scene, SCENES[i % SCENES.length]);
        assert(!hud.client.ready && hud.pictures.size === 0);
    }
    assert.strictEqual(page.native.profiles.length, 16);
    for (const p of page.native.profiles) {
        await actions.BTN_LAYOUT();
        assert.strictEqual(open, 'PROFILES');
        assert(visible[p.key]);
        assert.strictEqual(Object.keys(cells).filter((k) => cells[k] === 'Selected').length, 1);
        await actions[p.key]();
        assert.strictEqual(hud._chosenName(), p.id);
        assert.strictEqual(open, 'MAIN');
        if (p.id === 'daily') capture('controller-daily');
    }
    hud.driveMode = 'comfort';
    page.set('byMode', true);
    await actions.BTN_LAYOUT();
    assert(!visible.PROFILE_WINCAL && !visible.PROFILE_GRID);
    await actions.PROFILE_G65();
    assert.strictEqual(hud.setting('inComfort'), 'g65');
    await actions.BTN_SLOTS();
    assert.strictEqual(page.native.fields.length, 9);
    for (const field of page.native.fields) {
        assert.strictEqual(open, 'FIELDS');
        assert(cells[field.key]);
        const before = cells[field.key];
        await actions[field.key]();
        assert.strictEqual(open, 'MEASURES');
        await actions.VALUE_RPM();
        assert.strictEqual(hud.slotPicks[field.layout][field.slot], 'rpm');
        assert.strictEqual(open, 'FIELDS');
        await actions[field.key]();
        await actions.VALUE_DEFAULT();
        assert.strictEqual(cells[field.key], before);
    }
    await actions.RESET_G();
    assert.deepStrictEqual(ctx.errors, []);
    console.log('ID7 RHMI · native profile, readout, reset, drive mode and 5 preview actions OK');
}

const ctx = context();
test(ctx, process.argv[2]).then(() => ctx.cleanup(), (err) => {
    ctx.cleanup();
    console.error(err);
    process.exitCode = 1;
});
