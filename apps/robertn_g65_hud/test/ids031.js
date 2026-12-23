// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A car keeps the RHMI description of the installed version. Every
// component that 0.2.6 shipped keeps its id, type and page; every new
// one takes an id that 0.2.6 never used. ids026.json was generated once
// from the 0.2.6 release (e22ac78); no git at test time.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const released = require('./ids026.json');
const here = path.resolve(__dirname, '../package/rhmiData/uiDescriptions/ID7');
const desc = JSON.parse(fs.readFileSync(path.join(here, 'uiDescription.json'), 'utf8'));
const xml = fs.readFileSync(path.join(here, 'application.xml'), 'utf8');

const now = {};
for (const [cid, c] of Object.entries(desc.containers))
    for (const [id, v] of Object.entries(c.components || {})) {
        assert(!now[v.name], 'one component per name: ' + v.name);
        now[v.name] = { id: +id, type: v.type, page: +cid };
    }
const nowXml = {};
for (const m of xml.matchAll(/<(container|layoutGroup|component) id="(\d+)"(?: type="(\w+)")?/g)) {
    assert(!(m[2] in nowXml), 'XML id ' + m[2] + ' used once');
    nowXml[m[2]] = m[3] ? m[1] + ':' + m[3] : m[1];
}

let kept = 0;
for (const [name, o] of Object.entries(released.components)) {
    assert.deepStrictEqual(now[name], o, name + ' keeps its 0.2.6 id, type and page');
    ++kept;
}
for (const [id, kind] of Object.entries(released.xml)) assert.strictEqual(nowXml[id], kind, 'XML element ' + id + ' keeps its 0.2.6 kind');
const fresh = Object.entries(now).filter(([name]) => !released.components[name]);
for (const [name, c] of fresh) {
    assert(!(c.id in released.xml), name + ' takes an id 0.2.6 never used: ' + c.id);
    assert.strictEqual(nowXml[c.id], 'component:' + c.type, name + ' matches its XML element');
}
assert(kept >= 24 && fresh.some(([n]) => n === 'SET_OVERSTOCK'));
console.log('PASS ' + kept + ' components keep their 0.2.6 RHMI ids, types and pages; ' + fresh.length + ' new ones take unused ids');
