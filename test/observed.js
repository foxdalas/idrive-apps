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
  return {at,state,event,evidence:{observed:at,epoch:1,track:'carplay-cluster',
    video:true,stockMap:false,granted:true,visible:true,maneuver:true,
    scene:77,tag:9,slots:list(row()),...overrides}};
}
const cases=[
  [{},'ready'], [{track:'primary'},'track'], [{track:'junction'},'track'],
  [{visible:undefined},'visibility'], [{granted:false},'grant'], [{stockMap:true},'stock'],
  [{video:false},'video'], [{maneuver:undefined},'map'], [{observed:0},'stale'],
  [{observed:201},'stale'], [{observed:1},'ready'], [{epoch:0},'stale'],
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
const rows=[
  sample(1), sample(20,{track:'primary'}), sample(40,{visible:false}),
  sample(60,{slots:list(row(),row(259))}), sample(80,{slots:list(row(),row(273))}),
  sample(100,{},'reconnect'), sample(120,{epoch:2,observed:99}), sample(140,{epoch:2})
];
assert.deepEqual(review(rows).map(r=>r.reason),
  ['ready','track','visibility','cue-busy','assistance','stale','stale','ready']);
assert.deepEqual(review([sample(1,{},'resize'),sample(20,{epoch:2,observed:19},'confirmed'),
  sample(40,{epoch:2})]).map(r=>r.reason),['resize','stale','ready']);
assert.throws(()=>review([sample(10),sample(10)]));
assert.throws(()=>review([sample(1,{},'confirmed')]));
assert.deepEqual(review([sample(10),sample(20,{observed:10}),sample(30,{observed:15}),
  sample(40,{observed:31})]).map(r=>[r.reason,r.captured]),
  [['ready',10],['stale',20],['stale',30],['ready',31]]);
if (process.argv.includes('--fixture')) process.stdout.write(JSON.stringify(rows));
else console.log('Slot observations, independent visibility, track identity and epoch checks passed');
