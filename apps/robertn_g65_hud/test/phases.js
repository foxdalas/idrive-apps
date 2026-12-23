// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const { phase } = require('../package/javascript/motion030');
const { Art030 } = require('../package/javascript/art030');
const { navKey } = require('../package/javascript/hud_nav');
const { valid } = require('../package/javascript/hud_log');
const { metres, Tracker } = require('../package/javascript/nav');
const { turn } = require('./fixture');
const art = new Art030();
const cue = { kind:'turn', dir:'RIGHT', road:'A-2', uid:7, routeEpoch:0, src:'events', projected:true, dist:'75', unit:'m' };
const far = 'PREANNOUNCEMENT', normal = 'ANNOUNCEMENT', high = 'HIGH_GUIDING', detail = 'HIGH_GUIDING_DETAIL';
let last;
for (const [d, expected] of [[3500,far],[3000,normal],[3150,normal],[3201,far],[500,normal],[300,high],
    [350,high],[351,normal],[80,detail],[100,detail],[101,high],[0,detail],[null,'NONE'],[90,high]]) {
    const state = phase(last, cue, d);
    assert.deepStrictEqual(state, {name:expected,passed:false});
    last = Object.assign({}, cue, {phase:state.name});
}
const old = Object.assign({}, cue, {phase:detail, successor:{uid:8,kind:'turn',dir:'LEFT'}});
const next = Object.assign({}, cue, {uid:8,dir:'LEFT'});
assert.deepStrictEqual(phase(old,next,90),{name:high,passed:true});
for (const patch of [{uid:9},{routeEpoch:1},{dir:'RIGHT'},{projected:false},{unreliable:true},{src:'dart'}])
    assert(!phase(old,Object.assign({},next,patch),90).passed);
assert.strictEqual(phase(old,null,null).name,'NONE');
assert.strictEqual(phase(old,Object.assign({},cue,{routeEpoch:1}),90).name,high);
assert.strictEqual(phase(null,cue,metres({dist:'250',unit:'ft'})).name,detail);
assert.strictEqual(phase(null,cue,metres({dist:'0,2',unit:'mi'})).name,normal);
const variants = [far,normal,high,detail].map(phase => Object.assign({},cue,{phase}));
assert.strictEqual(new Set(variants.map(navKey)).size,4);
// The G65 panel has one geometry: only the preannouncement's arrow is dimmed.
assert.strictEqual(new Set(variants.map(m=>art.turn(m).toString('base64'))).size,2);
for (const key of ['none','preannouncement','announcement','high-guiding','high-guiding-detail','passed'])
    assert(valid('phase.'+key));
assert(!valid('phase.street'));
const t = Tracker();
t.field('carplay','projectedGuidanceActive',true,1);
function send(ids,now) {
    const events = ids.map(uid => {
        const maneuver = turn(uid===7?'RIGHT':'LEFT',uid===7?'50':'800');
        maneuver.intersection.uid = uid;
        return {maneuver};
    });
    t.events({viewContent:[{eventsInView:events}]},now,now-1);
    return t.view('route',now).show;
}
const a = send([7,8],10), b = send([8],20);
// The second manoeuvre shows however far apart (SlopeHud's second panel).
assert(a && a.then && a.then.dir === 'LEFT' && phase(a,b,800).passed);
assert(!t.view('route',4000).show);
console.log('PASS 030 phases, retreat margins, units, promotion, stale steps and log allowlist');
