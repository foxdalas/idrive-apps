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

// Independently vary scene request, view status and cluster observations.
let cases=0;
for (const display of ['DISPLAY','DISPLAY_REDUCED','DO_NOT_DISPLAY'])
  for (const view of [false,true])
    for (const size of ['FULLSCREEN','SPLITSCREEN'])
      for (const visible of [false,true,null])
        for (const latency of ['Okay','Exceeded',null])
          for (const emergency of [true,false]) {
            const link=sample(emergency?{accState:'TAKE_OVER_REQUEST'}:{},
              {assistViewVisible:view,assistViewSize:size},display);
            link.assistance.clusterSA={...stamp,visible,latency};
            const allowed=!emergency && !view && display==='DO_NOT_DISPLAY' &&
              visible===false && latency==='Okay';
            assert.equal(assess(link),allowed?'ready':'assistance-scene');
            if (emergency) assert.equal(inspect(link).reason,'takeover');
            cases++;
          }
const clear={...stamp,visible:false,latency:'Okay'};
for (const clusterSA of [null,{}, {...clear,observed:19},{...clear,observed:21},{...clear,epoch:2}])
  assert.equal(assess({...base,assistance:{...active,clusterSA}}),'assistance-scene');
function tracked(at,change) {
  return record(at,{assistance:{...active,observed:at,clusterSA:{...clear,observed:at,...change}}});
}
assert.deepEqual(review([tracked(20,{}),tracked(30,{latency:'Exceeded'}),
  record(40,{assistance:{...active,observed:40}}),tracked(50,{visible:true}),tracked(60,{})])
  .map(row=>row.reason),['ready','assistance-scene','assistance-scene','assistance-scene','ready']);
console.log(cases+' assistance combinations, cluster timing and recovery passed');

const middle={...stamp,owner:'Navi',sa:'Hidden',latency:'SceneNormal',errorImage:false,
  junctionVisible:false,timeline:'Hidden',lanes:'Hidden'};
let count=0;
for (const timelineMode of ['NormalView','ReducedView',undefined])
  for (const timeline of ['Hidden','Shown',undefined])
    for (const lanes of ['Hidden','Shown',undefined])
      for (const owner of ['Navi','SA_Popup','DCSM_SA_Proxy',undefined])
        for (const latency of ['SceneNormal','SceneDegraded','SlotLockedPermanent',undefined]) {
          const link={...base,middle:{...middle,owner,latency,timelineMode,timeline,lanes}};
          const expected=owner!=='Navi' || latency!=='SceneNormal' ? 'middle-busy' :
            timeline==='Hidden' && lanes==='Hidden' ? 'ready' : 'map';
          assert.equal(assess(link),expected);
          count++;
        }
for (const bad of [null,{}, {...middle,observed:19},{...middle,observed:21},{...middle,epoch:2}])
  assert.equal(assess({...base,middle:bad}),'middle-unknown');
for (const bad of [{errorImage:true},{junctionVisible:true},{sa:'Shown'},{sa:null},{errorImage:0}])
  assert.equal(assess({...base,middle:{...middle,...bad}}),'middle-busy');
assert.equal(assess({...base,middle,granted:false}),'grant');
assert.equal(assess({...base,middle,assistance:takeover}),'assistance-scene');
const center=(at,changes)=>record(at,{middle:{...middle,observed:at,...changes}});
assert.deepEqual(review([center(20,{}),center(30,{timeline:'Shown'}),record(40,{}),
  center(50,{errorImage:true}),center(60,{})]).map(row=>row.reason),
  ['ready','map','middle-unknown','middle-busy','ready']);
console.log(count+' middle display combinations and missing observations passed');
