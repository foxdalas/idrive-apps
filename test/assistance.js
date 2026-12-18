'use strict';

const assert=require('node:assert/strict');
const {inspect}=require('../apps/foxdalas_dashboard/src/assistance');
const {assess}=require('../apps/foxdalas_dashboard/src/provider');
const {review}=require('../tools/observed');
const stamp={observed:20,epoch:1};
const base={...stamp,stockMap:false,video:true,visible:true,granted:true,maneuver:true};
function sample(acc={},view={},displayState='DO_NOT_DISPLAY') {
  return {...base,assistance:{...stamp,assistViewStatus:{assistViewVisible:false,...view},
    scene:{displayState,egoVehicle:{accState:{accState:'ACTIVE',followingState:'FOLLOWING',
      desiredDistance:32,actualDistance:28,...acc}}}}};
}
for (const [i,step] of ['ONE_STEP','TWO_STEPS','THREE_STEPS','FOUR_STEPS','INVALID'].entries()) {
  const link=sample({desiredDistanceSteps:step});
  const result=inspect(link);
  assert.equal(result.gapStep,i===4?null:i+1);
  assert.equal(result.actualRaw,28);
  assert.equal(result.desiredRaw,32);
  assert.equal(assess(link),'ready');
  assert.equal(assess({...link,granted:false}),'grant');
}
assert.equal(inspect(sample({actualDistance:'28'})).actualRaw,null);
for (const key of ['accState','followingState'])
  assert.equal(inspect(sample({[key]:'TAKE_OVER_REQUEST'})).reason,'takeover');
for (const state of ['DISPLAY','DISPLAY_REDUCED','DO_NOT_DISPLAY']) {
  for (const size of ['FULLSCREEN','SPLITSCREEN']) {
    const link=sample({}, {assistViewVisible:true,assistViewSize:size},state);
    assert.equal(assess(link),'assistance-scene');
  }
  assert.equal(inspect(sample({},{},state)).withdraw,state!=='DO_NOT_DISPLAY');
}
for (const bad of [{epoch:2},{observed:21},{assistance:null},{assistance:{}},
  {assistance:sample({accState:'UNKNOWN'}).assistance}])
  assert.equal(assess({...sample(),...bad}),'assistance-scene');
const initial=JSON.parse(require('node:child_process').execFileSync(process.execPath,['test/observed.js','--fixture']))[0];
function record(at,extras) {
  return {...initial,at,evidence:{...initial.evidence,observed:at,...extras}};
}
const active=sample().assistance;
const takeover=sample({followingState:'TAKE_OVER_REQUEST'}).assistance;
assert.deepEqual(review([record(20,{assistance:active}),record(30,{}),
  record(40,{assistance:{...takeover,observed:40}}),record(50,{assistance:{...active,observed:50}})])
  .map(row=>row.reason),['ready','assistance-scene','assistance-scene','ready']);
console.log('Assistance states, distance steps, missing observations and takeover vetoes passed');
