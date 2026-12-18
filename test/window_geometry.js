'use strict';
const assert=require('node:assert/strict');
const {compareWindow}=require('../tools/window_geometry');
const layouts=require('../tools/sim/layouts.json');
let count=0;
for (const [profile,{frame,view,safe}] of Object.entries(layouts)) {
  const [x,y,w,h]=view, [a,b,c,d]=safe;
  for (const origin of (x || y ? ['frame','view']:['frame'])) {
    const local=origin==='view';
    for (const scale of [1,2,3]) {
      const input={controller:true,window:true,scale,
        windowPoints:[4,-1,(local?w:frame[0])/scale,(local?h:frame[1])/scale],
        safeAreaPoints:[4+(local?a-x:a)/scale,-1+(local?b-y:b)/scale,c/scale,d/scale]};
      const result=compareWindow(input);
      assert.equal(result.matches.length,1,profile+' '+origin+' '+scale);
      assert.equal(result.matches[0].profile,profile);
      assert.equal(result.matches[0].origin,origin);
      assert.equal(compareWindow({...input,scale:scale*0.9}).status,'unmatched');
      for (const bad of [{window:false},{controller:1},{scale:Infinity},{scale:0},
        {safeAreaPoints:[0,0,1,1]},{windowPoints:null},{safeAreaPoints:[1,2,NaN,4]}])
        assert.equal(compareWindow({...input,...bad}).status,'unknown');
      count++;
    }
  }
}
assert.equal(count,30);
console.log('Thirty synthetic cluster windows matched. Invalid and differently scaled inputs excluded.');
