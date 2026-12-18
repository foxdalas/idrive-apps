'use strict';

// All input coordinates must already be confirmed map-local pixels.
// A configuration can veto a cue, never establish visibility or permission.
const map = require('./map.js');
const band = map.band;
const left = band.cx - band.halfWidth - band.gap;
const right = band.cx + band.halfWidth + band.gap;
const top = band.cy - band.halfHeight - band.gap;
const bottom = band.cy + band.halfHeight + band.gap;
const corners = [[left,top],[right,top],[right,bottom],[left,bottom]];
const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);

function covers(rect) {
  return rect && [rect.left,rect.top,rect.width,rect.height].every(Number.isInteger) &&
    rect.left >= 0 && rect.top >= 0 && rect.left <= left && rect.top <= top &&
    rect.left+rect.width >= right && rect.left+rect.width <= map.width &&
    rect.top+rect.height >= bottom && rect.top+rect.height <= map.height;
}

function intersects(a,b,c,d) {
  for (let k=0;k<2;k++) {
    if (Math.max(a[k],b[k]) < Math.min(c[k],d[k]) ||
        Math.max(c[k],d[k]) < Math.min(a[k],b[k])) return false;
  }
  return cross(a,b,c)*cross(a,b,d) <= 0 && cross(c,d,a)*cross(c,d,b) <= 0;
}

// A simple polygon contains the padded band if the center is inside and
// no boundary edge enters its open interior. A narrow notch can miss all
// four corners. Use separating axes for the segment and the rectangle.
function polygon(points) {
  if (!Array.isArray(points) || points.length < 3 || points.length > 128) return false;
  const p = [];
  for (const point of points) {
    if (!point || !Number.isInteger(point.posX) || !Number.isInteger(point.posY) ||
        point.posX < 0 || point.posX > map.width || point.posY < 0 || point.posY > map.height)
      return false;
    p.push([point.posX,point.posY]);
  }
  const n = p.length;
  let inside = false;
  for (let i=0;i<n;i++) {
    const a=p[i], b=p[(i+1)%n], c=p[(i+2)%n];
    if (a[0]===b[0] && a[1]===b[1]) return false;
    if (cross(a,b,c)===0 && (b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])<0)
      return false;
    for (let j=i+2;j<n;j++) {
      if (i===0 && j===n-1) continue;
      if (intersects(a,b,p[j],p[(j+1)%n])) return false;
    }
    if (Math.max(a[0],b[0])>left && Math.min(a[0],b[0])<right &&
        Math.max(a[1],b[1])>top && Math.min(a[1],b[1])<bottom &&
        corners.some(q=>cross(a,b,q)>0) && corners.some(q=>cross(a,b,q)<0)) return false;
    if ((a[1]>band.cy)!==(b[1]>band.cy) &&
        (cross(a,b,[band.cx,band.cy])>0)===(b[1]>a[1])) inside=!inside;
  }
  return inside;
}

function fits(config) {
  if (!config || !config.renderSize || !config.safeArea ||
      config.renderSize.horizontalSize !== map.width ||
      config.renderSize.verticalSize !== map.height || !covers(config.categoryRect)) return false;
  const area=config.safeArea;
  if (Object.keys(area).length!==1) return false;
  if (Object.prototype.hasOwnProperty.call(area,'rect')) return !!covers(area.rect);
  return !!(area.polygon && polygon(area.polygon.pointList));
}

module.exports={fits};
