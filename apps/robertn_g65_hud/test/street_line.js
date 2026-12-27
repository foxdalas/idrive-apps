// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The turn's street line in the exported log: how many words and whether they
// fit the G65 panel, said once a text, never the words.
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const G65 = require('../package/javascript/g65030');
const { valid } = require('../package/javascript/hud_log');

const said = [], p = Object.create(Projection.prototype);
p._event = (e) => { assert(valid(e), e); said.push(e.slice(7)); };
const say = (turn) => { said.length = 0; p._streetLog(turn); return said.join(); };
assert.strictEqual(say(null), '');
assert.strictEqual(say({ kind: 'turn', road: 'Bernstrasse' }), 'words-1,fits');
assert.strictEqual(say({ kind: 'turn', road: 'Bernstrasse' }), '', 'once');
assert.strictEqual(say(null), '');
assert.strictEqual(say({ kind: 'turn', road: 'Bernstrasse / Seestrasse' }), 'words-2,cut');
assert.strictEqual(say({ kind: 'turn', road: 'Take the second exit onto Bernstrasse' }), 'words-more,cut');
assert.strictEqual(say({ kind: 'turn', road: '' }), 'none');
assert.strictEqual(say({ kind: 'calculating' }), '');
// It fits up to where the panel begins to fade.
const g = G65.get(), room = G65.TEXT.fade[0] - G65.TEXT.x;
let t = 'i';
while (G65.streetFits(g, t)) t += 'i';
assert(g.faces.medium.measure(t) > room && g.faces.medium.measure(t.slice(1)) <= room);
console.log('street_line ok');
