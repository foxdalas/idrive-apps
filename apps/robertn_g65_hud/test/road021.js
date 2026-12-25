// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const { decodeEvent, roadPanel } = require('../package/javascript/nav');
const { camera, reply } = require('./events030');
const { layout, context } = require('../package/javascript/context030');
const { Art030 } = require('../package/javascript/art030');
const { valid } = require('../package/javascript/hud_log');
const art = new Art030();
const panel = (...events) => roadPanel(reply(...events)).panel;
const turn = { kind:'turn', dir:'LEFT', dist:'140', unit:'m', uid:2, road:'Via' };
const hud = {setting:k=>k!=='street',client:{ready:true,g65:true},sources:{block:()=>null,traffic:{view:()=>null}},
    directions:{routing:()=>true,camera:()=>null,view:()=>({show:turn})}};
const images = new Set();
for (const kind of ['border','tunnel','tollgate']) {
    const event = camera(kind,'80',4);
    const p = panel(event);
    assert.strictEqual(p.kind,kind);
    assert(valid('panel.'+kind));
    assert(!decodeEvent(event));
    assert(!panel(camera(kind,'80',4,{unreliable:true})));
    assert(!panel(camera(kind,'501',4)));
    assert(!panel(camera(kind,'0',4)));
    hud.directions.passive=()=>p;
    assert.strictEqual(Projection.decision(hud).panel,p);
    turn.projected=true;
    assert(!Projection.decision(hud).panel);
    turn.projected=false;
    hud.directions.camera=()=>({kind:'inside'});
    assert.strictEqual(Projection.decision(hud).panel.kind,'inside');
    hud.directions.camera=()=>null;
    images.add(context(art,layout(null,p,true)).toString('base64'));
}
assert.strictEqual(images.size,3);
assert(!panel(camera('tunnel','20',4,{isInsideEvent:true})));
assert(!panel(camera('border','80',4),camera('tollgate','80',4)));
assert.strictEqual(panel(camera('tunnel','40',4),camera('dangerousCurve','90',4,{dangerousCurveDirection:0})).kind,'curve');
assert(!decodeEvent(camera('vehicleTransportation','100',4,{type:99})));
assert.strictEqual(decodeEvent(camera('vehicleTransportation','100',4,{type:0})).dir,'FERRY');
const approach=layout(null,{kind:'section',dist:'180',unit:'m'},true);
assert(!context(art,approach).equals(context(art,Object.assign({entry:0},approach))));
console.log('PASS camera panels and landmarks');
