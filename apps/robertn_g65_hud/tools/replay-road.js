// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Offline only. Usage: node tools/replay-road.js cluster-render.log [new-directory [reference-directory]]
// One PNG per retained observation. Use the arrival column in timeline.json
// for playback. A gap explicitly breaks the trajectory.
const fs = require('fs');
const path = require('path');
const { Traffic030 } = require('../package/javascript/traffic030');
const { Art030 } = require('../package/javascript/art030');
const { layout, context, SOLO } = require('../package/javascript/context030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { reasons } = require('../package/javascript/trace030');
const {reasons:fields}=require('../package/javascript/geometry030');
const {decodeProbe}=require('../package/javascript/roadprobe030');
function decode(line) {
    if (!/^-?\d{1,7}(,-?\d{1,7}){3,51}$/.test(line)) return null;
    const f=line.split(',').map(Number);
    const [seq,at,stamp,reason,laneId,width,offset,left,right,change,acc,follow,gap]=f;
    if (seq<0 || at<0 || !reasons[reason] || f.some(n=>Math.abs(n)>3600000)) return null;
    if (reason) return f.length===4 ? {seq,at,reason:reasons[reason]} : null;
    if (f.length!==20+8*f[19] || f[19]<0 || f[19]>4) return null;
    const lanes=[{laneId,available:true,width:width/100,centerY:offset/100}];
    for (const i of [13,16]) if (f[i]) lanes.push({laneId:f[i],available:true,
        width:f[i+2]/100,centerY:(offset+f[i+1])/100});
    const detectedObjects=[];
    for (let i=20;i<f.length;i+=8) {
        const [id,lane,kind,x,y,w,v,highlighting]=f.slice(i,i+8);
        if (kind<0 || kind>6) return null;
        // Height/length were checked on ingress. The renderer uses only width.
        detectedObjects.push({objectId:id,laneId:lane,classification:[0,2,3,4,5,6,8][kind],
            positionX:x/100,positionY:y/100,width:w/100,highlighting,
            absoluteVelocityX:v===-10001 ? undefined : v/100,height:1.5,length:kind<2 ? 2 : 4});
    }
    const s=stamp+4000000;
    return {seq,at,scene:{sourceTimeStamp:{seconds:Math.floor(s/1000),nanoSeconds:(s%1000)*1e6},displayState:1,
        egoVehicle:{laneId,positionY:0,absoluteVelocityX:0,
            lsaState:{laneMarkingDisplayLeft:left,laneMarkingDisplayRight:right,lsaManeuver:change},
            accState:{accState:acc,followingState:follow,desiredDistanceSteps:gap}},lanes,detectedObjects}};
}
function replay(text, paint, options) {
    let now=0, last=null, gaps=0, packets=0, malformed=0;
    const t=new Traffic030(()=>now, options), curve=[{}, {}, {}], probes={};
    t.enable(true);
    for (const line of text.split(/\r?\n/)) {
        const probe=/G65 curve16 (-?\d+),(-?\d+),(-?\d+)$/.exec(line);
        if (probe && probe[1]==='200000' && probe[2]==='0' && +probe[3]>160000 && +probe[3]<192768) {
            curve.forEach((v,i)=>{
                const code=((+probe[3]-160000)>>(5*i))&31;
                if (code && fields[code]) v[fields[code]]=(v[fields[code]]||0)+1;
            });
            continue;
        }
        // Road probe record (roadprobe030.js): name -> value -> count.
        const raw=probe && decodeProbe(+probe[1],+probe[2],+probe[3]);
        if (raw) {
            const p=probes[raw.kind+' '+raw.name]||(probes[raw.kind+' '+raw.name]={});
            p[raw.value]=(p[raw.value]||0)+1;
            continue;
        }
        if (probe) curve.forEach((v,i)=>{
            const k=Number(probe[i+1]), key=k>=0 ? 'sample' : ['','stale','shape','qualifier','down','missing'][-k];
            if (key) v[key]=(v[key]||0)+1;
        });
        const match=/G65 road16 ([0-9,;-]{1,850})$/.exec(line);
        if (!match) continue;
        for (const row of match[1].split(';')) {
            const item=decode(row);
            if (!item) { malformed++; t.clear('down'); last=null; continue; }
            const reset=last!==null && (item.seq!==(last+1)%1000000 || item.at<now);
            if (reset) { gaps++; t.clear('down'); }
            now=item.at; last=item.seq;
            if (item.scene) t.push(item.scene);
            else t.clear(item.reason);
            const road=t.view(true,true);
            paint({frame:packets++,arrival:now,reset,status:t.status,axis:t.axis.sign,
                vehicles:road ? road.cars.length : 0,change:road ? road.change : 0,acc:!!(road && road.acc)},road);
        }
    }
    return {packets,gaps,malformed,curve,probes};
}
if (require.main===module) {
    const [, ,file,dir,reference]=process.argv;
    if (!file || fs.statSync(file).size>32*1024*1024) throw Error('Expected a renderer log up to 32 MiB');
    const timeline=[], art=dir && new Art030();
    if (dir) fs.mkdirSync(dir);
    const stats=replay(fs.readFileSync(file,'utf8'),(info,road)=>{
        if (!dir) return;
        if (info.frame>=24000) throw Error('Split recording before rendering more than 24000 frames');
        const cv=new Canvas(SOLO.w,SOLO.h);
        if (road) cv.d.set(context(art,layout(road,null,true)));
        info.file=String(info.frame).padStart(6,'0')+'.png';
        fs.writeFileSync(path.join(dir,info.file),cv.png(8));
        timeline.push(info);
    });
    if (dir) fs.writeFileSync(path.join(dir,'timeline.json'),JSON.stringify({stats,timeline},null,2));
    if (dir) require('./replay-view')(dir,timeline,reference);
    console.log(JSON.stringify(stats));
    if (!stats.packets) process.exitCode=2;
}
module.exports={decode,replay};
