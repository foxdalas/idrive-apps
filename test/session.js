'use strict';
const assert = require('assert');
const {DisplaySession} = require('../apps/foxdalas_dashboard/src/session');
let now = 100, timer, calls = 0;
const clock = {
  now:()=>now, schedule:(fire,delay)=>{calls++;return timer={fire,delay};},
  cancel:()=>{timer=null;}
};
const shown = [];
const session = new DisplaySession({
  compose:s=>s && s.ok ? {svg:s.image, guidance:false} : null
}, f=>shown.push(f && f.svg), clock, 200);
const token = session.connect();
const input = {ok:true,image:'map'};
session.update(token,100,input);
now = 101;
session.update(token,100,Object.assign({},input));
assert.deepStrictEqual(shown,[null,'map']);
assert.strictEqual(calls,1);
now = 300;
timer.fire();
assert.strictEqual(shown.pop(),null);
session.update(token,100,input);
assert.strictEqual(timer,null);
for (const conflict of [{ok:false},{ok:true,image:'other'},null]) {
  const captured = ++now;
  session.update(token,captured,input);
  const old = timer;
  session.update(token,captured,conflict);
  assert.strictEqual(timer,null);
  session.update(token,captured,input);
  old.fire();
  assert.strictEqual(shown[shown.length-1],null);
}
console.log('Duplicate frame preserves deadline, conflicts withdraw without revival');

// A repeated map cannot keep its turn or lane hints past their own deadlines.
now = 500;
const stages = [];
const overlay = new DisplaySession({
  compose:s => ({svg:s.turnFresh ? (s.turn.lanes ? 'lanes' : 'turn') : 'map',
    guidance:s.turnFresh})
}, f=>stages.push(f && f.svg), clock, 200);
const connection = overlay.connect();
const common = {source:'carplay', revision:1, observed:500};
const packet = {guidanceData:{
  route:Object.assign({},common,{active:true,supported:true,next:1,expires:800,
    showLanes:true,currentLaneIndex:2}),
  maneuver:Object.assign({},common,{index:1,unit:'m',remaining:50,kind:'left',laneIndex:2,expires:600}),
  lanes:Object.assign({},common,{forTurn:1,index:2,rows:['left'],expires:550})
}};
overlay.update(connection,500,packet);
for (const deadline of [550,600,700]) {
  const prior = timer;
  now = deadline-1;
  overlay.update(connection,500,packet);
  assert.strictEqual(timer,prior);
  now = deadline;
  timer.fire();
}
assert.deepStrictEqual(stages,[null,'lanes','turn','map',null]);
now = 800;
packet.guidanceData.route.expires = 1000;
packet.guidanceData.maneuver.expires = 900;
overlay.update(connection,800,packet);
assert.strictEqual(stages[stages.length-1],'turn');
packet.guidanceData.maneuver.expires = 901;
overlay.update(connection,800,packet);
assert.strictEqual(timer,null);
assert.strictEqual(stages[stages.length-1],null);
console.log('Repeated captures preserve lane, cue and map deadlines. A changed deadline withdraws.');
