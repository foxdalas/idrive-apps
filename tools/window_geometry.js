'use strict';
// Offline comparison only. The screen scale is a hypothesis about the source
// transform. Matching dimensions do not establish display identity or access.
const layouts=require('./sim/layouts.json');
function rect(value) {
  return Array.isArray(value) && value.length===4 && value.every(Number.isFinite) &&
    value[2]>0 && value[3]>0;
}
function compareWindow(sample) {
  const unknown={status:'unknown',matches:[]};
  if (sample?.controller!==true || sample.window!==true || !rect(sample.windowPoints) ||
      !rect(sample.safeAreaPoints) || !Number.isFinite(sample.scale) || sample.scale<=0) return unknown;
  const [x,y,w,h]=sample.windowPoints;
  const [a,b,c,d]=sample.safeAreaPoints;
  if (a<x || b<y || a-x+c>w || b-y+d>h) return unknown;
  const pixels=[w,h,a-x,b-y,c,d].map(n=>n*sample.scale);
  if (!pixels.every(Number.isFinite)) return unknown;
  const matches=[];
  for (const [profile,{frame,view,safe}] of Object.entries(layouts)) {
    const [vx,vy,vw,vh]=view, [sx,sy,sw,sh]=safe;
    const cases={frame:[...frame,...safe]};
    if (vx || vy || vw!==frame[0] || vh!==frame[1])
      cases.view=[vw,vh,sx-vx,sy-vy,sw,sh];
    for (const [origin,expected] of Object.entries(cases)) {
      const error=Math.max(...pixels.map((n,i)=>Math.abs(n-expected[i])));
      if (error<=0.5) matches.push({profile,origin,error});
    }
  }
  return {status:matches.length?'compatible':'unmatched',pixels,matches};
}
module.exports={compareWindow};
if (require.main===module) {
  const data=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  console.log(JSON.stringify(compareWindow(data),null,2));
}
