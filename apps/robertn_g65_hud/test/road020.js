// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const { camera } = require('../package/javascript/motion030');
const { context, layout, laneStrip } = require('../package/javascript/context030');
const { navKey } = require('../package/javascript/hud_nav');
const { Art030 } = require('../package/javascript/art030');
const { valid } = require('../package/javascript/hud_log');
const { decodeEvent, roadPanel } = require('../package/javascript/nav');
const { decision } = require('../package/javascript/projection');
const { camera:event, reply } = require('./events030');

const art = new Art030();
const cue = { uid:1, kind:'turn', dir:'RIGHT', dist:'250', unit:'m', road:'Exit' };
let pose = camera(null,cue,false,600,0);
assert.strictEqual(pose.mode,'highway');
pose = camera(pose,cue,false,200,100);
assert.strictEqual(pose.mode,'maneuver');
assert.strictEqual(pose.zoom,0);
for (let t=150; t<=650; t+=50) pose = camera(pose,cue,false,60,t);
assert.strictEqual(pose.zoom,1);
const next = Object.assign({},cue,{uid:2});
assert.strictEqual(camera(pose,next,true,80,700).mode,'maneuver');
assert.strictEqual(camera(pose,next,false,100,700).mode,'maneuver');
assert.strictEqual(camera(pose,next,true,201,700).mode,'highway');
const preview = camera(pose,next,true,150,700);
assert.strictEqual(preview.mode,'preview');
assert.strictEqual(camera(preview,next,false,70,3699).mode,'preview');
assert.strictEqual(camera(preview,next,false,69,800).mode,'maneuver');
assert.strictEqual(camera(preview,next,false,150,3700).mode,'maneuver');
assert.strictEqual(camera(preview,next,false,null,710),null);
assert.strictEqual(camera(preview,null,false,80,710),null);
const road = { width:3.6,left:1,right:1,alpha:1,cars:[{kind:'car',x:32,width:1.9,alpha:1}] };
const fixed = layout(road,null,true), close = layout(road,null,true,1);
assert.deepStrictEqual(fixed,layout(road,null,true,0));
assert.strictEqual(fixed.road.cx,close.road.cx);
assert.strictEqual(fixed.road.bottom,close.road.bottom);
assert(close.road.halfFar > fixed.road.halfFar);
assert(close.road.cars[0].y > fixed.road.cars[0].y);
assert(!context(art,fixed).equals(context(art,close)));
assert(!layout(null,null,true,1).road);
const junction = extra => event('passiveManeuver','120',4,Object.assign({
    passiveManeuverType:0,description:{elements:[{text:'Diagonal'}]}},extra));
const passive = roadPanel(reply(junction())).panel;
assert.strictEqual(passive.type,'JUNCTION');
for (const bad of [{passiveManeuverType:4},{unreliable:true},{description:null},{isInsideEvent:true}])
    assert(!roadPanel(reply(junction(bad))).panel);
assert(!decodeEvent(junction()));
assert.strictEqual(roadPanel(reply(junction(),event('dangerousCurve','150',4,{dangerousCurveDirection:0}))).panel.kind,'curve');
const hud = {setting:()=>true,client:{ready:true,g65:true},sources:{block:()=>null,traffic:{view:()=>null}},
    directions:{routing:()=>true,camera:()=>null,passive:()=>passive,view:()=>({show:cue})}};
assert.strictEqual(decision(hud).panel,passive);
cue.projected = true;
assert(!decision(hud).panel);
cue.projected = false;
cue.dist = '100';
assert(!decision(hud).panel);
const icons = [{icon:{text:'AP-7'}},{spacer:'SLASH'},{icon:{text:'E-15'}},{text:'Girona'}];
const turn = decodeEvent({intersection:{direction:'RIGHT',description:{elements:icons},guidingStep:3,
    combinedManeuverType:2,maneuverRestriction:1}});
assert.deepStrictEqual([turn.guidingStep,turn.combinedManeuverType,turn.maneuverRestriction],['GS31','MIDDLE','PEDESTRIAN_ZONE']);
assert.strictEqual(turn.secondShield,'E-15');
const single = Object.assign({},turn,{secondShield:null});
assert.notStrictEqual(navKey(turn),navKey(single));
assert(art.turn(turn).equals(art.turn(single)), 'the G65 panel draws the street as text, no shields');
icons[2] = {text:'E-15'};
assert(!decodeEvent({intersection:{description:{elements:icons}}}).secondShield);
for (const event of ['guide.gs31','guide.last','view.preview','junction.shown']) assert(valid(event));
assert(!valid('guide.gs33'));
const lanes = [{hi:true, follow:'LEFT', others:[]},{hi:false,follow:'STRAIGHT_ON',others:[]}];
const plain = laneStrip(art,{lanes});
assert(laneStrip(art,{lanes,markers:['SOLID']}).equals(plain));
const variants = new Set();
for (const info of ['NONE','BLOCKED','HOV','BUS','TOLL_CASH','TOLL_ETC','TOLL_ETC_CASH']) {
    const row = {lanes:[lanes[0],Object.assign({},lanes[1],{info})],markers:['SOLID','DASHED','SOLID']};
    const image = laneStrip(art,row);
    // The G65 row draws no lane markings: only the class changes it.
    assert(info === 'NONE' ? image.equals(plain) : !image.equals(plain));
    variants.add(image.toString('base64'));
    row.markers[1] = 'SOLID';
    assert(image.equals(laneStrip(art,row)), 'no lane dividers in the G65 row');
}
assert.strictEqual(variants.size,7);
console.log('PASS camera modes, verified previews, secondary junctions, shields, lane classes, no dividers');
