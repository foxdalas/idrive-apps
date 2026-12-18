'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {setTimeout: delay} = require('node:timers/promises');
const {createHost,validateScreen} = require('../tools/sim/host');
const {presenter} = require('../tools/sim/presenter');
const {band} = require('../apps/foxdalas_dashboard/src/map');
const fixture = require('./fixtures/exit.json');
const png = fs.readFileSync('build/map.png');
const freeFrames={h264:png,hevc:png};
const streams = {h264:[png,png],hevc:[png,png]};

async function until(get, name) {
  const end=performance.now()+3000;
  while (!get()) {
    if (performance.now()>end) throw Error('Timed out waiting for '+name);
    await delay(10);
  }
}

async function run() {
  const component={name:'Preview',properties:{Visible:{value:1}}};
  const screen={containers:{1:{name:'Home',components:{2:component}}}};
  validateScreen(screen,'24.10.2');
  assert.throws(()=>validateScreen(screen,'50.23.1'),/Unsupported RHMI/);
  for (const name of ['PositionOffsetX','PositionOffsetY','Invalid','FullScreenMode','constructor']) {
    component.properties={[name]:{value:1}};
    assert.throws(()=>validateScreen(screen,'24.10.2'),/Unknown RHMI property/);
  }
  const {prepare} = require('../apps/foxdalas_dashboard/src/provider');
  const ready = {stockMap:false,granted:true,visible:true,video:true,maneuver:true};
  for (const key of ['stockMap','granted','visible','video']) {
    for (const unknown of [null,undefined,1,'true']) assert.equal(prepare({...ready,[key]:unknown},fixture),null);
  }
  const evidence={...ready,epoch:1,observed:12};
  const content={kind:'map',epoch:1,observed:12,confirmed:true};
  const apply=(patch,link={})=>prepare({...evidence,clusterContent:{...content,...patch},...link},fixture);
  assert.equal(apply({}),fixture);
  for (const kind of ['none','instruction','unexpected',undefined,null])
    assert.equal(apply({kind}),null);
  for (const bad of [{confirmed:1},{epoch:2},{observed:11}]) assert.equal(apply(bad),null);
  for (const kind of ['navigation','map']) {
    for (const key of ['video','visible','granted']) assert.equal(apply({kind},{[key]:false}),null);
  }
  assert.equal(apply({kind:'navigation'}).turnFresh,false);
  const limited=prepare({...ready,maneuver:undefined},{...fixture,guidanceData:{route:{}}});
  assert.equal(limited.turn,null);
  assert(!limited.turnFresh && !('guidanceData' in limited));
  assert(fixture.turn);
  let a, b;
  const first=createHost(frame=>{a=frame;},streams,freeFrames);
  const second=createHost(frame=>{b=frame;},streams);
  try {
    await until(()=>a?.status==='Guidance' && b?.status==='Guidance','two entries');
    assert(a.opened && b.opened && a.svg.includes('850 m'));
    async function command(key, value, status, native='Matched') {
      a=null;
      assert(first.command(key,value));
      await until(()=>a?.status===status && a.native===native && (!['scene','profile'].includes(key)||a[key]===value),key+' '+value);
      assert.equal(!!a.svg,status!=='Hidden');
      assert.equal(a.svg?.includes('id="guidance"')||false,status==='Guidance');
    }
    for (const profile of ['video','stock','grant','visibility','takeover','split','reduced','combined','cluster','latency','saPopup','junction','degraded','permanent','errorImage'])
      await command('profile',profile,'Hidden');
    for (const [mode,result] of [['phoneNone','Hidden'],['phoneCard','Hidden'],
        ['phoneNavigation','Map'],['phoneMap','Guidance']]) await command('profile',mode,result);
    await command('inset','root','Map');
    await command('inset',40,'Guidance');
    // One uninterrupted trip. A release must re-evaluate every other veto.
    for (const codec of ['hevc','h264']) {
      await command('codec',codec,'Guidance');
      await command('scene','free','Map');
      await command('profile','phoneNavigation','Map');
      await command('scene','route','Map');
      await command('scene','stock','Map');
      await command('profile','phoneMap','Map');
      await command('scene','route','Guidance');
      await command('profile','following','Guidance');
      await command('scene','assist','Hidden');
      await command('profile','phoneMap','Hidden');
      await command('scene','warning','Hidden');
      await command('profile','phoneNavigation','Hidden');
      await command('scene','route','Map');
      await command('profile','grant','Hidden');
      await command('scene','free','Hidden');
      await command('profile','phoneMap','Map');
      await command('scene','route','Guidance');
    }
    await command('profile','compactHidden','Guidance');
    for (const profile of ['map','metadata','sensor','compact','lanes']) await command('profile',profile,'Map');
    await command('profile','following','Guidance');
    assert.equal(a.assistanceInfo.gapStep,3);
    await command('profile','edge','Guidance');
    await command('profile','ready','Guidance');
    await command('action','guidance','Map');
    await delay(220);
    assert.equal(b.status,'Guidance');
    await command('action','guidance','Guidance');
    await command('action','sample','Guidance');
    assert(a.svg.includes('140 m'));
    await command('inset','root','Map');
    await command('inset',64,'Map');
    await command('inset',40,'Guidance');
    await command('codec','hevc','Guidance');
    for (const scene of ['assist','change','stop','warning','native','stale'])
      await command('scene',scene,'Hidden');
    for (const scene of ['stock','reroute','free']) await command('scene',scene,'Map');
    for (const scene of ['offline','resize','down','freeze']) {
      await command('scene','route','Guidance');
      await command('scene',scene,'Hidden','Withdrawn');
    }
    assert.equal(first.command('scene','invalid'),false);
    assert.equal(first.command('inset',-1),false);
  } finally {first.close(); second.close();}
  const sequence=[];
  let started=false;
  const isolated=createHost(frame=>{
    if (frame.profile==='ready' && frame.svg) started=true;
    if (frame.profile==='decay') sequence.push(frame);
  },streams);
  try {
    await until(()=>started,'initial video');
    isolated.command('profile','decay');
    await until(()=>sequence.length>=4,'staged signal loss');
    const [full,turn,map,none]=sequence;
    assert.deepEqual(sequence.slice(0,4).map(f=>f.status),['Guidance','Guidance','Map','Hidden']);
    assert(full.svg.includes('id="lane-arrows"') && !turn.svg.includes('id="lane-arrows"'));
    assert.equal(map.received,full.received);
    assert.equal(none.svg,null);
    assert.equal(full.cueUntil-full.expiresAt,230);
    assert.equal(full.mapUntil-full.expiresAt,450);
    assert(Math.abs(map.expiresAt-full.mapUntil)<10);
    assert(sequence.slice(0,3).every(f=>f.native==='Matched'));
    isolated.command('profile','ready');
    await delay(50);
    isolated.command('profile','decay');
    await until(()=>sequence.length>4,'second capture');
    isolated.command('scene','warning');
    await delay(740);
    assert(sequence.slice(5).length && sequence.slice(5).every(f=>!f.svg));
  } finally {isolated.close();}
  let answer;
  const gate=presenter(frame=>{answer=frame;},band);
  try {
    const frame={status:'Guidance',svg:'test'};
    const input={...fixture,enabled:true,confirmed:true};
    gate.present(frame,{...input,assistView:true},Math.floor(performance.now()),1);
    await until(()=>answer,'mismatched transaction');
    assert.equal(answer.native,'Mismatch');
    assert.equal(answer.svg,null);
    answer=null;
    gate.present(frame,input,0,1);
    await until(()=>answer,'late transaction');
    assert.equal(answer.native,'Expired');
    assert.equal(answer.svg,null);
  } finally {gate.close();}
  console.log('Simulator isolation, RHMI, takeover, expiry and native mismatch checks passed');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
