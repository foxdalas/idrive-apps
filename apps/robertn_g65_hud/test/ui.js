// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Verify the shipped RHMI menu and its read-only log page.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const app = path.resolve(__dirname, '../package');
const spec = require('../package/javascript/kit/app-spec.json');
const desc = require('../package/rhmiData/uiDescriptions/ID7/uiDescription.json');
const manifest = require('../package/manifest.json');
const xml = fs.readFileSync(path.join(app, 'rhmiData/uiDescriptions/ID7/application.xml'), 'utf8');
const ids = Object.keys(desc.containers);
assert.deepStrictEqual(ids, [String(spec.stateIds.MAIN), String(spec.stateIds.HUD_LOG), String(spec.stateIds.SETTINGS)]);
// The drawn settings page: a state naming the wide embed layout's
// template (mgu-render PROTOCOL.md, "Embed layouts") with the title alone;
// the app draws everything below the title bar.
{
    const { WIDGET, LAYOUT } = require('../package/javascript/settings/protocol');
    const page = desc.containers[String(spec.stateIds.SETTINGS)];
    assert.strictEqual(page.type, 'state');
    assert.strictEqual(page.name, 'SETTINGS');
    assert.deepStrictEqual(Object.values(page.components).map((c) => [c.type, c.name]), [['title', 'SETTINGS_TITLE']]);
    const block = xml.split('<container id="').find((c) => c.startsWith(spec.stateIds.SETTINGS + '"'));
    assert(block.startsWith(spec.stateIds.SETTINGS + '" type="state" widget="' + WIDGET[LAYOUT.WIDE] + '"'), block);
    assert.deepStrictEqual([...block.matchAll(/<component id="(\d+)" type="(\w+)"/g)].map((m) => [m[1], m[2]]),
        Object.keys(page.components).map((k) => [k, page.components[k].type]));
    assert.strictEqual(spec.screens.find((s) => s.name === 'SETTINGS').widget, WIDGET[LAYOUT.WIDE]);
    assert.strictEqual(spec.screens[0].name, 'MAIN', 'the list stays the first screen');
    // Every component id is unique across the states.
    const all = [];
    for (const c of Object.values(desc.containers)) all.push(...Object.keys(c.components));
    assert.strictEqual(new Set(all.concat(ids)).size, all.length + ids.length);
}
const detail = desc.containers[ids[1]];
assert.strictEqual(detail.properties.ParentState.value, spec.stateIds.MAIN);
assert.strictEqual(detail.components[detail.properties.Preview.value].name, 'LOG_PREVIEW');
assert.strictEqual(Object.values(detail.components).filter((c) => c.type === 'label').length, 8);
assert(xml.includes('LT_PreviewTable_1Graphic_1TextBottom'));
// application.xml orders the rows; uiDescription holds them by id.
const byId = desc.containers[ids[0]].components;
const rows = [...xml.split('<container id="').find((c) => c.startsWith(ids[0] + '"'))
    .matchAll(/<component id="(\d+)" type="(\w+)"/g)];
for (const [, id, type] of rows) assert.strictEqual(byId[id].type, type, 'component ' + id);
assert.deepStrictEqual(rows.map((r) => r[1]).sort(), Object.keys(byId).sort());
const components = rows.map((r) => byId[r[1]]);
const names = components.map((c) => c.name);
assert.deepStrictEqual(spec.settings.map((s) => s.key), ['projection', 'navDirections', 'street', 'lanes',
    'laneBargraph', 'laneSecondRow', 'laneCcp', 'bmwCameras', 'calls', 'hideSpeedTest', 'lightDrawing', 'dockRow', 'overStock', 'roadView', 'accStatus', 'roadBend', 'positionMarker',
    'motion', 'theme', 'themeColour', 'autoStart', 'recordRoad']);
assert.deepStrictEqual(names, ['STATUS'].concat(spec.settings.map((s) => 'SET_' + s.key.toUpperCase()), ['OPEN_LOG', 'MAIN_TITLE']));
assert.strictEqual(components[0].type, 'label');
const texts = path.join(app, 'rhmiData/variantGroups/Common/texts');
const locales = fs.readdirSync(texts).filter((f) => f.endsWith('.json')).map((f) => require(path.join(texts, f)));
const titleText = desc.containers[String(spec.stateIds.SETTINGS)].components['88'].rows[0].Text.value;
for (const locale of locales) assert(locale[titleText], 'title string ' + titleText);
for (const s of spec.settings) {
    const control = components.find((c) => c.name === 'SET_' + s.key.toUpperCase());
    if (s.type === 'choice') {
        assert.strictEqual(control.type, 'dropDownMenu');
        assert.strictEqual(control.cells.HeaderText.value, s.label);
        assert.deepStrictEqual(control.rows.map((r) => r.ItemText.value), s.options.map((o) => o[1]));
        assert.strictEqual(s.options[control.cells.SelectedItem.value][0], s.default);
    } else {
        assert.strictEqual(control.type, 'checkBox');
        for (const locale of locales) assert.strictEqual(locale[control.rows[0].Text.value], s.label);
    }
}
assert(!/LT_Label_1Graphic|BarButton|Layout|SettingsState/.test(xml));
assert(!/InternalTasu|DataPowerTrain|TPMS|statusCarSpeed|statusEngine|statusTyre|statusRangeTank|playerMetadata/.test(JSON.stringify(manifest)));
for (const f of ['hud.js', 'glass.js', 'showroom.js', 'sensors.js', 'layouts.js', 'hud/glass.json',
    'kit/readonly-diag.js', 'kit/renderd.js', 'kit/display.js', 'shaders.js', 'kit/car.js'])
    assert(!fs.existsSync(path.join(app, 'javascript', f)), f);
console.log('PASS one native settings page, the drawn page\'s wide state and an offline log, twenty-one settings, ' + locales.length + ' bundles, no instrument modules');
