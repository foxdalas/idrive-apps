'use strict';

// Compare source pixels at unit scale only. Never pass these hypothetical
// origins to DisplaySession. The head unit's actual transform is unknown.
const {width,height,band} = require('../../apps/foxdalas_dashboard/src/map');
const {fits} = require('../../apps/foxdalas_dashboard/src/clearance');
const layouts = require('./layouts.json');
const x0 = band.cx-band.halfWidth-band.gap, x1 = band.cx+band.halfWidth+band.gap;
const y0 = band.cy-band.halfHeight-band.gap, y1 = band.cy+band.halfHeight+band.gap;

function bounds({view:[x,y,w,h],safe:[a,b,c,d]}) {
  const left=Math.max(x,a-x0), right=Math.min(x+w-width,a+c-x1);
  const top=Math.max(y,b-y0), bottom=Math.min(y+h-height,b+d-y1);
  if (left>right || top>bottom) return null;
  return {left,right,top,bottom};
}

function candidate(layout,x,y) {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  const [vx,vy,vw,vh]=layout.view;
  const [a,b,c,d]=layout.safe;
  if (x<vx || y<vy || x+width>vx+vw || y+height>vy+vh) return null;
  const left=Math.max(a-x,0), top=Math.max(b-y,0);
  const rect={left,top,width:Math.min(width,a+c-x)-left,height:Math.min(height,b+d-y)-top};
  const clear=fits({renderSize:{horizontalSize:width,verticalSize:height},
    categoryRect:{left:0,top:0,width,height},safeArea:{rect}});
  return {crop:[x,y,width,height],guard:[x+x0,y+y0,x1-x0,y1-y0],clear};
}

// Source-space design study only. Reserve the entire protected band so
// expiring metadata never changes the map scale or moves the vehicle marker.
function stacked({view:[vx,vy,vw,vh],safe:[sx,sy,sw,sh]}) {
  const x=Math.max(vx,sx), y=Math.max(vy,sy);
  const w=Math.min(vx+vw,sx+sw)-x, h=Math.min(vy+vh,sy+sh)-y;
  const gw=x1-x0, gh=y1-y0;
  if (w<gw || h<=gh) return null;
  const scale=Math.min(1,w/width,(h-gh)/height);
  const left=x+(w-width*scale)/2, top=y+gh+(h-gh-height*scale)/2;
  return {scale,crop:[left,top,width*scale,height*scale],
    guard:[x+(w-gw)/2,y,gw,gh],cueOrigin:[x+(w-gw)/2-x0,y-y0],clear:true};
}

function compare(layout) {
  const [x,y,w,h]=layout.view;
  const cx=x+Math.floor((w-width)/2), cy=y+Math.floor((h-height)/2);
  const range=bounds(layout);
  const nearest=range && candidate(layout,Math.min(range.right,Math.max(cx,range.left)),
    Math.min(range.bottom,Math.max(cy,range.top)));
  return {...layout,range,stack:stacked(layout),center:candidate(layout,cx,cy),nearest};
}

// A recorded transform may only veto the extra card. Never select one of
// the hypothetical positions computed for the inspector automatically.
function recordedClear(evidence) {
  const box=evidence.sourceCrop;
  if (!box || box.confirmed!==true || box.epoch!==evidence.epoch ||
      box.observed!==evidence.observed || box.scale!==1 || box.width!==width ||
      box.height!==height || typeof box.profile!=='string' || !Object.hasOwn(layouts,box.profile))
    return false;
  const layout=layouts[box.profile];
  if (box.frameWidth!==layout.frame[0] || box.frameHeight!==layout.frame[1]) return false;
  return !!candidate(layout,box.x,box.y)?.clear;
}

module.exports={stacked,bounds,candidate,compare,layouts,recordedClear};
