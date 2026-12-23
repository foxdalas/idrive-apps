// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A car keeps the RHMI description of the installed version. Every
// component that 0.2.6 shipped keeps its id and type; every new one takes
// an id that 0.2.6 never used, on any page.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ui = 'rhmiData/uiDescriptions/ID7/';
const here = path.resolve(__dirname, '../package', ui);
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname }).toString().trim();
const rel = path.relative(repo, here) + '/';
const released = (f) => {
    try { return execFileSync('git', ['show', 'e22ac78:' + rel + f], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); }
    catch (e) { return null; }
};
const oldDesc = released('uiDescription.json'), oldXml = released('application.xml');
if (!oldDesc || !oldXml) {
    console.log('SKIP 0.2.6 RHMI ids: release e22ac78 is not in this checkout');
    process.exit(0);
}
const xmlIds = (x) => {
    const out = {};
    for (const m of x.matchAll(/<(container|layoutGroup|component) id="(\d+)" type="(\w+)"|<(layoutGroup) id="(\d+)"/g))
        out[m[2] || m[5]] = m[3] || 'layoutGroup';
    return out;
};
const names = (d) => {
    const out = {};
    for (const [cid, c] of Object.entries(d.containers)) {
        out['container:' + c.name] = { id: cid, type: 'container' };
        for (const [id, v] of Object.entries(c.components || {})) out[v.name] = { id, type: v.type, cid };
    }
    return out;
};
const before = names(JSON.parse(oldDesc)), now = names(JSON.parse(fs.readFileSync(path.join(here, 'uiDescription.json'), 'utf8')));
const oldX = xmlIds(oldXml), nowX = xmlIds(fs.readFileSync(path.join(here, 'application.xml'), 'utf8'));
let kept = 0;
for (const [name, o] of Object.entries(before)) {
    assert(now[name], name + ' still exists');
    assert.deepStrictEqual(now[name], o, name + ' keeps its 0.2.6 id, type and page');
    ++kept;
}
for (const [id, type] of Object.entries(oldX)) assert.strictEqual(nowX[id], type, 'XML element ' + id + ' keeps its 0.2.6 type');
const fresh = Object.entries(now).filter(([name]) => !before[name]);
for (const [name, c] of fresh) {
    assert(!(c.id in oldX), name + ' takes an id 0.2.6 never used: ' + c.id);
    assert.strictEqual(nowX[c.id], c.type, name + ' matches its XML element');
}
assert(fresh.some(([n]) => n === 'SET_OVERSTOCK'));
console.log('PASS ' + kept + ' components keep their 0.2.6 RHMI ids and types; ' + fresh.length + ' new ones take unused ids');
