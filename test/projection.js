'use strict';
const assert=require('node:assert/strict');
const {Projection}=require('../apps/foxdalas_dashboard/src/projection');
const {assess}=require('../apps/foxdalas_dashboard/src/provider');
const {replay,steps}=require('../tools/sim/projection');
const link={stockMap:false,video:true,visible:true,granted:true,maneuver:true};
for (let n=1;n<=steps.length;n++) {
  const projection=replay(Projection,n);
  assert.equal(assess({...link,projection}),[5,10,16].includes(n)?'ready':'projection');
  for (const key of ['video','visible','granted']) assert.notEqual(assess({...link,projection,[key]:false}),'ready');
}
const model=new Projection();
const event=(kind,value,generation=1)=>model.observe({generation,kind,value});
const valid=()=>model.snapshot().eligible;
for (const [kind,value] of [
  ['projection','ERROR'],['projection','UNAVAILABLE'],['channel','HALTED'],['channel','INVALID'],
  ['channel','VIDEO_RESOLUTION_CHANGED'],['channel','INVALID_COMMAND'],['channel','CHANNEL_ERROR'],
  ['channel','STREAMING'],['projection','VALID'],['channel','READY'],['projection','AVAILABLE'],
  ['crop',false],['stopStream'],['unknown'],['channel',2]
]) {
  const id=model.generation+1;
  event('requestStream',null,id);
  event('crop',true,id);
  event('channel','VALID',id);
  assert(!valid());
  event('projection','STREAMING',id);
  assert(valid());
  event(kind,value,id);
  assert(!valid());
  event('channel','VALID',id);
  event('projection','STREAMING',id);
  event('crop',true,id);
  assert(!valid());
}
event('resizeStream',null,model.generation+1);
assert(!model.active);
event('requestStream',null,model.generation+1);
event('crop',true,model.generation+1);
assert(!model.active);
console.log('Projection generations, separate channel status and independent grant checks passed');
