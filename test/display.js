'use strict';

const assert=require('node:assert/strict');
const {Display}=require('../apps/foxdalas_dashboard/src/display');
const {Dashboard}=require('../apps/foxdalas_dashboard/src/controller');
const state={...require('./fixtures/exit.json'),png:require('node:fs').readFileSync('build/map.png')};
let now=100, current, timer;
const clock={now:()=>now,schedule:(fire,delay)=>(timer={fire,delay}),cancel:()=>{timer=null;}};
const display=new Display(new Dashboard(),frame=>{current=frame;},clock,200);

function submit(token,epoch,overrides={},observed=now) {
  const common={epoch,observed,source:'carplay',revision:1,expires:observed+180};
  const link={epoch,observed,track:'carplay-cluster',stockMap:false,granted:true,visible:true,
    maneuver:true,guidanceActive:true,metadataAvailable:true,video:true,
    clusterContent:{epoch,observed,kind:'map',confirmed:true},...overrides};
  const guidanceData={
    route:{...common,active:true,supported:true,next:1},
    maneuver:{...common,index:1,kind:'exit',remaining:850,unit:'m'}
  };
  display.observe(token,observed,link,{...state,guidanceData});
}
const a=display.connectObserved(1);
assert(a);
submit(a,1,{},99);
assert.equal(current,null);
submit(a,1);
assert(current.guidance);
const expired=timer;
assert.equal(display.connect(),null);
for (const invalid of [{track:'main'},{epoch:2},{observed:0},{clusterContent:undefined},
  {clusterContent:{confirmed:true,kind:'map',observed:now,epoch:1}},{granted:false},{visible:false}]) {
  now++;
  submit(a,1,invalid);
  assert.equal(current,null);
  now++;
  submit(a,1);
  assert(current.guidance);
}
now++;
display.frame(a,now,state);
assert.equal(current,null);
now++;
submit(a,1);
assert(current.guidance);
display.changing(a);
assert.equal(current,null);
assert.equal(display.connectObserved(1),null);
now++;
const b=display.connectObserved(2);
submit(b,2);
assert(current.guidance);
expired.fire();
submit(a,1,{granted:false});
assert(current.guidance);
now++;
submit(b,2,{metadataAvailable:false});
assert(current && !current.guidance);
now+=200;
timer.fire();
assert.equal(current,null);
now=NaN;
assert.equal(display.connectObserved(3),null);
assert.equal(current,null);
display.close();
assert.equal(display.connectObserved(4),null);
console.log('Packaged display rejects stale, mismatched and unconfirmed inputs across reconnects');
