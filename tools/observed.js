'use strict';

// Offline cross-check. All observations, including optical visibility, must
// have been supplied separately. This module cannot establish vehicle rights.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const provider = require('../apps/foxdalas_dashboard/src/provider');

function slotLine(e) {
  if (!e || !Number.isSafeInteger(e.scene) || e.scene<=0 ||
      !Number.isInteger(e.tag) || e.tag<0 || e.tag>0xffffffff ||
      typeof e.slots!=='string' || e.slots.length>65544 || !/^[0-9a-f]+$/i.test(e.slots))
    return '0 0 -';
  return e.scene+' '+e.tag+' '+e.slots.toLowerCase();
}

function review(records) {
  // A trace that models stream geometry must keep supplying it, including
  // on the first frame after a reconnect or a resize.
  const geometry=records.some(row=>row.evidence && Object.hasOwn(row.evidence,'streamConfig'));
  let epoch=1, start=0, changing=false, previous=0, latest=-1;
  const rows = execFileSync(path.join(__dirname,'../build/slots'),{
    input:records.map(row=>slotLine(row.evidence)).join('\n')+'\n', encoding:'utf8',
    maxBuffer:Math.max(1024,records.length*32)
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
    const slots=rows[i];
    const reject=reason=>{
      latest=at;
      return {at,event,captured:latest,state:null,reason,slots};
    };
    if (changing) return reject('resize');
    if (!e || e.epoch!==epoch || !Number.isSafeInteger(e.observed) ||
        e.observed<=latest || e.observed<start || e.observed>at || at-e.observed>=200) return reject('stale');
    if (e.track!=='carplay-cluster') return reject('track');
    const decision=provider.assess(e);
    if (!['ready','map'].includes(decision)) return reject(decision);
    if (!['mapped','cue-busy'].includes(slots)) return reject(slots);
    const link=geometry && !Object.hasOwn(e,'streamConfig') ? {...e,streamConfig:null} : e;
    const snapshot=provider.projected(link,state,start,at);
    if (!snapshot) return reject('state');
    latest=e.observed;
    // A positive conflict overrides a negative flag. Silence never grants clearance.
    if (slots==='cue-busy') return {at,event,captured:latest,state:{...snapshot,stockCue:true},reason:slots,slots};
    const reason=snapshot.bandClear!==true ? 'clearance' : snapshot.guidanceData ? 'ready' : 'map';
    return {at,event,captured:latest,state:snapshot,reason,slots};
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
