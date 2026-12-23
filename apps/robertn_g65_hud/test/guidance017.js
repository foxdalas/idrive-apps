// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const Nav = require('../package/javascript/nav');
const { navKey } = require('../package/javascript/hud_nav');
const { Art030 } = require('../package/javascript/art030');
const { decision } = require('../package/javascript/projection');
const { reply, camera } = require('./events030');
const art = new Art030();
const panel = (dir, extra) => camera('dangerousCurve', '80', 4, Object.assign({ dangerousCurveDirection:dir }, extra));
const left = Nav.curvePanel(reply(panel(0))).panel;
assert.strictEqual(left.side,'left');
assert.strictEqual(Nav.curvePanel(reply(panel('RIGHT'))).panel.side,'right');
for (const b of [panel(255),panel('SHARP'),panel(0,{unreliable:true}),panel(0,{isInsideEvent:undefined})])
    assert(!Nav.curvePanel(reply(b)).panel);
assert(!Nav.curvePanel(reply(panel(0),panel(1))).panel);
// S-bends: one combined event, or two opposite bends at most 150 m apart.
const bend = (...events) => Nav.curvePanel(reply(...events)).panel;
assert.deepStrictEqual([bend(panel(2)).side, bend(panel(2)).then], ['left', 'right']);
assert.deepStrictEqual([bend(panel('RIGHT_LEFT')).side, bend(panel(3)).then], ['right', 'left']);
const at = (dir, dist) => camera('dangerousCurve', dist, 4, { dangerousCurveDirection: dir });
assert.strictEqual(bend(at(0, '80'), at(1, '200')).then, 'right');
assert.strictEqual(bend(at(1, '200'), at(0, '80')).then, 'right', 'order in the reply does not matter');
assert.strictEqual(bend(at(0, '80'), at(1, '260')).then, undefined, 'too far apart');
assert.strictEqual(bend(at(0, '80'), at(0, '150')).then, undefined, 'same side is not an S-bend');
assert.strictEqual(bend(at(0, '600')), undefined, 'beyond 500 m');
// Inside a bend: kept, with no distance, ahead of any later bend.
const inside = bend(panel(1, { isInsideEvent: true, formattedDistance: undefined }), at(0, '90'));
assert.deepStrictEqual([inside.side, inside.inside, inside.range, inside.dist, inside.then], ['right', true, 0, null, 'left']);
assert(!bend(panel(1, { isInsideEvent: true, unreliable: true })));
{
    const { layout, context } = require('../package/javascript/context030');
    const draw = (p) => context(art, layout(null, p, false));
    const single = draw(left), s = draw(bend(panel(2))), within = draw(Object.assign({}, left, { inside: true, dist: null, unit: null }));
    assert(!single.equals(s) && !single.equals(within) && !s.equals(within));
    assert(draw(bend(panel(2))).equals(s), 'the same plan draws the same pixels');
}
let epoch = 1;
const feed = new Nav.Cameras030(()=>true,()=>epoch,Nav.curvePanel);
feed.permission(true);
feed.accept(feed.request(0),reply(panel(0)),20);
assert(feed.view(1749));
assert(!feed.view(1750));
const old = feed.request(2000);
epoch++;
feed.accept(old,reply(panel(0)),2010);
assert(!feed.view(2020));
const turn = {kind:'turn',dir:'RIGHT', dist:'100', unit:'m'};
const hud = {setting:()=>true,client:{ready:true,g65:true},sources:{block:()=>null,traffic:{view:()=>null}},
    directions:{routing:()=>true,camera:()=>null,curve:()=>left,view:()=>({show:turn})}};
assert.strictEqual(decision(hud).panel,left);
turn.dist = '70';
assert(!decision(hud).panel);
turn.dist = '100';
turn.projected = true;
assert(!decision(hud).panel);
turn.projected = false;
hud.directions.camera = ()=>({kind:'single'});
assert.strictEqual(decision(hud).panel.kind,'single');
const desc = icon => Nav.decodeEvent({intersection:{direction:'LEFT',description:{elements:[{icon},{spacer:'SLASH'},{text:'Tarragona'}]}}});
assert.strictEqual(desc({text:'AP-7'}).shield,'AP-7');
for (const icon of [{iconHandle:123},{text:'Airport'},{text:'AP-7 / A-2'}, {text:'A\n1'}]) assert(!desc(icon).shield);
const one = Object.assign({},turn,{then:{kind:'turn', dir:'LEFT',gap:80}});
const two = Object.assign({},turn,{then:{kind:'turn', dir:'LEFT',gap:60}});
assert.notStrictEqual(navKey(one),navKey(two));
assert(!art.turn(one).equals(art.turn(two)));
assert.strictEqual(Nav.thenOf({dtd:1600.5},{dtd:1500.2,kind:'turn'}).gap.toFixed(1),'100.3');
assert.strictEqual(Nav.decodeEvent({roundabout:{exitAngle:90,exitNumber:3}}).exitAngle,null);
assert.strictEqual(Nav.decodeEvent({roundabout:{exitAngle:null,exitNumber:3}}).exitAngle,null);
assert.strictEqual(Nav.decodeEvent({roundabout:{exitAngle:65535,exitNumber:255}}).exit,null);
const lanes = [{hi:true, follow:'LEFT'}, {hi:true,follow:'LEFT'}, {hi:false,follow:'RIGHT'}];
assert(art.lanes({lanes,rec:2}).equals(art.lanes({lanes})));
assert(!art.lanes({lanes,rec:0}).equals(art.lanes({lanes,rec:1})));
console.log('PASS route shields, measured gaps, explicit lane preferences, bend validation and expiry');
