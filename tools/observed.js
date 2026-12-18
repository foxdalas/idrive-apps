'use strict';

// Offline cross-check. All observations, including optical visibility, must
// have been supplied separately. This module cannot establish vehicle rights.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const provider = require('../apps/foxdalas_dashboard/src/provider');

const {recordedClear}=require('./sim/layouts');
const {Projection} = require('../apps/foxdalas_dashboard/src/projection');

function slotLine(e) {
  const id=e && e.scene;
  // JSON numbers cannot preserve the entire unsigned 64-bit scene range.
  const valid=typeof id==='string' ? /^[1-9][0-9]{0,19}$/.test(id) &&
    BigInt(id)<=0xffffffffffffffffn : Number.isSafeInteger(id) && id>0;
  if (!valid || !Number.isInteger(e.tag) || e.tag<0 || e.tag>0xffffffff ||
      typeof e.slots!=='string' || e.slots.length>65544 || !/^[0-9a-f]+$/i.test(e.slots))
    return '0 0 -';
  return e.scene+' '+e.tag+' '+e.slots.toLowerCase();
}

function review(records) {
  // A trace that models stream geometry must keep supplying it, including
  // on the first frame after a reconnect or a resize.
  const content=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'clusterContent'));
  const geometry=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'streamConfig'));
  const middle=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'middle'));
  const assistance=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'assistance'));
  const clusterSA=records.some(row=>row.evidence?.assistance &&
    Object.hasOwn(row.evidence.assistance,'clusterSA'));
  const sourceGeometry=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'sourceCrop'));
  const projection=records.some(row=>Object.hasOwn(row,'projectionEvents')) ? new Projection() : null;
  let epoch=1, start=0, changing=false, previous=0, latest=-1;
  const rows = execFileSync(path.join(__dirname,'../build/slots'),['--details'],{
    input:records.map(row=>slotLine(row.evidence)).join('\n')+'\n', encoding:'utf8',
    maxBuffer:Math.max(1024,records.length*80)
  }).trim().split('\n');
  if (rows.length!==records.length) throw Error('Slot report mismatch');
  return records.map(({at,state,event,evidence:e},i)=>{
    if (!Number.isSafeInteger(at) || at<=previous) throw Error('Unordered timeline');
    previous=at;
    if (event==='resize' || event==='reconnect') {
      epoch++;
      start=at;
      changing=event==='resize';
    } else if (event==='confirmed') {
      if (!changing) throw Error('Unexpected confirmation');
      start=at;
      changing=false;
    } else if (event!==undefined) throw Error('Unknown event');
    if (e && Object.hasOwn(e,'projection')) throw Error('Use projectionEvents for projection observations');
    if (projection) {
      if (event==='reconnect') projection.reset('View changed');
      const events=records[i].projectionEvents;
      if (events!==undefined && !Array.isArray(events)) throw Error('Invalid projection events');
      for (const observation of events || []) {
        // Generation is assigned by the recording adapter on the same
        // boundaries as the display epoch. Ignore retired observations.
        if (observation && Number.isSafeInteger(observation.generation) &&
            observation.generation>0 && observation.generation<epoch) continue;
        if (!observation || observation.generation!==epoch) throw Error('Unexpected projection generation');
        projection.observe(observation);
      }
    }
    const [slots,map,assistMask,matches,mapCheck,panel,media]=rows[i].split(' ');
    const planes=['none','foreground','background','both'];
    const mapping=slots==='invalid' ? null : {map:planes[map],assistance:planes[assistMask],
      panel:planes[panel],media:planes[media],mapCheck,occupiedMatches:Number(matches)};
    const reject=reason=>{
      latest=at;
      return {at,event,captured:latest,state:null,reason,slots,mapping};
    };
    if (changing) return reject('resize');
    if (!e || e.epoch!==epoch || !Number.isSafeInteger(e.observed) ||
        e.observed<=latest || e.observed<start || e.observed>at || at-e.observed>=200) return reject('stale');
    if (content && !Object.hasOwn(e,'clusterContent')) return reject('cluster-content');
    if (middle && !Object.hasOwn(e,'middle')) return reject('middle-unknown');
    if (assistance && !Object.hasOwn(e,'assistance')) return reject('assistance-scene');
    if (clusterSA && (!e.assistance || !Object.hasOwn(e.assistance,'clusterSA')))
      return reject('assistance-scene');
    if (e.track!=='carplay-cluster') return reject('track');
    if (projection && projection.generation!==epoch) return reject('projection');
    const session=projection ? {...e,projection:projection.snapshot()} : e;
    const decision=provider.assess(session);
    if (!['ready','map'].includes(decision)) return reject(decision);
    if (!['mapped','cue-busy'].includes(slots)) return reject(slots);
    const link=geometry && !Object.hasOwn(e,'streamConfig') ? {...session,streamConfig:null} : session;
    const input=state && sourceGeometry && !recordedClear(e) ? {...state,bandClear:false} : state;
    const snapshot=provider.projected(link,input,start,at);
    if (!snapshot) return reject('state');
    latest=e.observed;
    // A positive conflict overrides a negative flag. Silence never grants clearance.
    if (slots==='cue-busy') return {at,event,captured:latest,state:{...snapshot,stockCue:true},reason:slots,slots,mapping};
    const reason=snapshot.bandClear!==true ? 'clearance' : snapshot.guidanceData ? 'ready' : 'map';
    return {at,event,captured:latest,state:snapshot,reason,slots,mapping};
  });
}

async function verify(trace,file) {
  if (!trace || trace.schema!==1 || !Array.isArray(trace.frames) || !trace.frames.length ||
      trace.frames.some(row=>!row || typeof row!=='object' || Array.isArray(row)))
    throw Error('Expected observation trace v1');
  const hash=crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (trace.sha256!==hash.digest('hex')) throw Error('Clip digest mismatch');
  return review(trace.frames);
}
module.exports={review,verify};
