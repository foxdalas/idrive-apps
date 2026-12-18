'use strict';

const assert=require('node:assert/strict');
const {review}=require('../tools/observed');
const state=require('./fixtures/exit.json');

// Fabricated scene, tag and slot rows. None was obtained from a vehicle.
function row(slot=256,scene=77,tag=9,status=2,mapping=1) {
  const b=Buffer.alloc(32);
  b.writeBigUInt64BE(BigInt(slot));
  b.writeUInt32BE(status,8);
  b.writeBigUInt64BE(BigInt(scene),12);
  b.writeUInt32BE(tag,20);
  b.writeUInt32BE(mapping,28);
  return b;
}
function list(...rows) {
  const length=Buffer.alloc(4);
  length.writeUInt32BE(rows.length*32);
  return Buffer.concat([length,...rows]).toString('hex');
}
function sample(at,overrides={},event) {
  const common={source:'carplay',epoch:1,revision:7,observed:at,expires:at+150};
  const lane=(direction,isHighlighted)=>({directionToFollow:direction,directionsToFollow:[direction],
    isHighlighted,otherDirections:[],additionalLaneInfo:'NONE'});
  const guidanceData={
    route:{...common,active:true,supported:true,next:2,showLanes:true,currentLaneIndex:8},
    maneuver:{...common,index:2,kind:'exit',remaining:850,unit:'m',afterRoad:'Exit 12 · C-31',laneIndex:8},
    lanes:{...common,index:8,forTurn:2,orderConfirmed:true,highlightsConfirmed:true,
      currentLaneGuiding:{rows:[{lanes:[lane('STRAIGHT_ON',false),lane('STRAIGHT_ON',false),lane('RIGHT',true)]}]}}
  };
  return {at,state:{...state,guidanceData},event,evidence:{observed:at,epoch:1,track:'carplay-cluster',
    streamConfig:{renderSize:{horizontalSize:1088,verticalSize:480},
      categoryRect:{left:0,top:0,width:1088,height:480},
      safeArea:{rect:{left:0,top:40,width:1088,height:440}}},
    mapLocalPixels:true,guidanceActive:true,metadataAvailable:true,video:true,stockMap:false,granted:true,visible:true,maneuver:true,
    scene:77,tag:9,slots:list(row()),...overrides}};
}
const cases=[
  [{guidanceActive:false},'map'], [{metadataAvailable:undefined},'map'],
  [{video:undefined,isVideoStreaming:true},'video'],
  [{},'ready'], [{track:'primary'},'track'], [{track:'junction'},'track'],
  [{visible:undefined},'visibility'], [{granted:false},'grant'], [{stockMap:true},'stock'],
  [{video:false},'video'], [{maneuver:undefined},'map'], [{observed:0},'stale'],
  [{observed:201},'stale'], [{observed:1},'map'], [{epoch:0},'stale'],
  [{slots:'00'},'invalid'], [{slots:'bad input'},'invalid'], [{slots:list()},'unconfirmed'],
  [{slots:list(row(256,77,9,0))},'blocked'], [{slots:list(row(256,77,9,1,2))},'blocked'],
  [{slots:list(row(256,77,9,2,3))},'unconfirmed'], [{slots:list(row(),row())},'conflict'],
  [{slots:list(row(),row(256,78))},'conflict'], [{tag:10},'conflict'],
  [{slots:list(row(),row(256,78,1,2,0))},'ready'],
  [{slots:list(row(),row(273,123,1,1,2))},'assistance'],
  [{slots:list(row(),row(273,0,1,1,2))},'ready'],
  [{slots:list(row(),row(259))},'cue-busy'], [{slots:list(row(),row(261))},'cue-busy']
];
for (const [change,reason] of cases) {
  const [out]=review([sample(200,change)]);
  assert.equal(out.reason,reason);
  if (reason==='cue-busy') assert.equal(out.state.stockCue,true);
  else if (reason==='map') assert.equal(out.state.turnFresh,false);
  else if (reason!=='ready') assert.equal(out.state,null);
}
for (const change of [{source:'android-auto'},{epoch:0},{revision:5},{observed:201},
                      {expires:200},{unit:'ft'},{index:3}]) {
  const row=sample(200);
  Object.assign(row.state.guidanceData.maneuver,change);
  const [out]=review([row]);
  assert.equal(out.reason,'map');
  assert.equal(out.state.turn,null);
  assert(!out.state.guidanceData);
}
const delayed=sample(200,{observed:150});
for (const item of Object.values(delayed.state.guidanceData)) item.observed=145;
assert.equal(review([delayed])[0].reason,'ready');
const missing=sample(40);
delete missing.evidence.streamConfig;
assert.deepEqual(review([sample(20),missing,sample(60,{mapLocalPixels:false}),sample(80)])
  .map(row=>row.reason),['ready','clearance','clearance','ready']);
const bare=sample(200);
bare.state=state;
assert.equal(review([bare])[0].reason,'map');
const after=sample(210,{epoch:2},'reconnect');
assert.equal(review([after])[0].reason,'map');
for (const item of Object.values(after.state.guidanceData)) item.epoch=2;
after.state.guidanceData.route.observed=209;
assert.equal(review([after])[0].reason,'map');
after.state.guidanceData.route.observed=210;
after.state.guidanceData.lanes.epoch=1;
const [clean]=review([after]);
assert.equal(clean.reason,'ready');
assert.equal(clean.state.guidanceData.lanes,null);
// The assistance veto must not erase a conflicting or absent map assignment.
const checks=[];
for (const state of [0,1,2]) for (const plane of [0,1,2,3])
  for (const assist of [0,1,2,3]) for (const reverse of [false,true]) {
    const pair=[row(256,77,9,state,plane),row(273,123,1,2,assist)];
    const name=['none','foreground','background','none'];
    const map=state===0?'none':name[plane];
    const mapCheck=state!==2?'blocked':map==='none'?'unconfirmed':'mapped';
    checks.push({record:sample(1+checks.length,{slots:list(...(reverse?pair.reverse():pair))}),
      expected:{map,panel:'none',media:'none',assistance:name[assist],mapCheck,occupiedMatches:Number(mapCheck==='mapped')}});
  }
review(checks.map(c=>c.record)).forEach((item,i)=>{
  assert.deepEqual(item.mapping,checks[i].expected);
  if (item.mapping.assistance!=='none') {
    assert.equal(item.reason,'assistance');
    assert.equal(item.state,null);
  }
});
const dual=review([sample(1,{slots:list(row(),row(256,78,9,2,2),row(273),row(273,123,1,2,2))})])[0];
assert.deepEqual(dual.mapping,{map:'both',panel:'none',media:'none',assistance:'both',mapCheck:'conflict',occupiedMatches:1});
assert.equal(dual.reason,'assistance');
// The presence of either candidate layer is diagnostic. It cannot grant a map.
const planeNames=['none','foreground','background','none'];
const pairs=[];
for (let panel=0;panel<4;panel++) for (let media=0;media<4;media++) {
  for (const grant of [false,true]) {
    const slots=list(row(),row(0x203,88,1,2,panel),row(0x200,89,1,2,media));
    pairs.push({record:sample(1+pairs.length,{slots,granted:grant}),panel,media,grant});
  }
}
review(pairs.map(p=>p.record)).forEach(({mapping,reason},i)=>{
  const {panel,media,grant}=pairs[i];
  assert.equal(mapping.panel,planeNames[panel]);
  assert.equal(mapping.media,planeNames[media]);
  assert.equal(reason,grant?'ready':'grant');
});
const contentSample=(at,kind,epoch=1)=>sample(at,{clusterContent:{kind,observed:at,epoch,confirmed:true}});
const interrupted=review([contentSample(1,'navigation'),sample(2),contentSample(3,'map'),
  sample(4,{epoch:2},'reconnect'),sample(5,{epoch:2,clusterContent:{kind:'map',observed:5,epoch:1,confirmed:true}})]);
assert.deepEqual(interrupted.map(r=>r.reason),['map','cluster-content','ready','cluster-content','cluster-content']);
assert(!interrupted[0].state.guidanceData);
assert(!interrupted[1].state);
const max='18446744073709551615';
const exact=scene=>sample(1,{scene,slots:list(row(256,max))});
assert.equal(review([exact(max)])[0].reason,'ready');
assert.equal(review([exact('18446744073709551614')])[0].reason,'conflict');
for (const invalid of ['18446744073709551616','00','-1','1e3','1 2',Number(max),null])
  assert.equal(review([exact(invalid)])[0].mapping,null);
const rows=[
  sample(1), sample(20,{track:'primary'}), sample(40,{visible:false}),
  sample(60,{slots:list(row(),row(259))}), sample(80,{slots:list(row(256,77,9,2,2),row(273,123))}),
  sample(100,{},'reconnect'), sample(120,{epoch:2,observed:99}), sample(140,{epoch:2})
];
for (const item of Object.values(rows[7].state.guidanceData)) item.epoch=2;
assert.deepEqual(review(rows).map(r=>r.reason),
  ['ready','track','visibility','cue-busy','assistance','stale','stale','ready']);
assert.deepEqual(review([sample(1,{},'resize'),sample(20,{epoch:2,observed:19},'confirmed'),
  sample(40,{epoch:2})]).map(r=>r.reason),['resize','stale','map']);
assert.throws(()=>review([sample(10),sample(10)]));
assert.throws(()=>review([sample(1,{},'confirmed')]));
assert.deepEqual(review([sample(10),sample(20,{observed:10}),sample(30,{observed:15}),
  sample(40,{observed:31})]).map(r=>[r.reason,r.captured]),
  [['ready',10],['stale',20],['stale',30],['map',31]]);
const signal=(kind,value,generation=1)=>({kind,value,generation});
const startEvents=[signal('requestStream'),signal('projection','STREAMING'),signal('channel','VALID')];
const crop=signal('crop',true);
const observed=(at,epoch,projectionEvents,event)=>({...sample(at,{epoch},event),projectionEvents});
const resizeTrace=[
  observed(1,1,startEvents), observed(10,1,[crop]),
  observed(20,2,[signal('resizeStream',null,2)],'resize'),
  observed(30,2,[signal('channel','VALID',2),signal('projection','STREAMING',2),crop],'confirmed'),
  observed(40,2,[signal('crop',true,2)]), observed(50,2,[signal('stopStream',null,2)]),
  observed(60,2,[signal('channel','VALID',2)]), observed(70,3,[crop],'reconnect')
];
assert.deepEqual(review(resizeTrace).map(row=>row.reason),
  ['projection','ready','resize','projection','map','projection','projection','projection']);
assert.throws(()=>review([sample(1,{projection:{eligible:true}})]),/projectionEvents/);
assert.throws(()=>review([observed(1,1,[signal('requestStream',null,2)])]),/generation/);

if (process.argv.includes('--fixture')) process.stdout.write(JSON.stringify(rows));
else if (process.argv.includes('--projection')) process.stdout.write(JSON.stringify(resizeTrace));
else console.log('Slot, visibility, track, projection and epoch checks passed');
