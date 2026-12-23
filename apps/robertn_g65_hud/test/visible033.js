// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SHUD's setVisible jumps straight to its target: bend chevrons appear at
// full strength at once, with motion on, and are not redrawn as a fade.
// Fades stay where the G65 has them (panel entrance and exit, lanes, CCP).
const assert = require('assert');
const { Art030 } = require('../package/javascript/art030');
const { context, layout } = require('../package/javascript/context030');
const { harness } = require('./harness');

const h = harness({ roadView: false, motion: true });
const bend = { kind: 'curve', side: 'right', range: 120, dist: '120', unit: 'm' };
h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 4 };
h.nav.curve = bend;
h.tick();
const pic = h.hud.pictures.get('context');
assert(pic, 'the chevrons are shown');
const writes = () => h.ops.filter((o) => o[0] === 'pixels' && o[1] === pic.ref);
for (let i = 0; i < 12; ++i) h.tick(50);
assert.strictEqual(writes().length, 1, 'drawn once, not faded in: ' + writes().length);
const full = context(new Art030(), layout(null, h.hud.programme.panel, false));
assert(writes()[0][2].equals(full), 'at full strength from the start');
h.ctx.cleanup();
console.log('PASS bend chevrons appear at once, as SHUD setVisible does');
