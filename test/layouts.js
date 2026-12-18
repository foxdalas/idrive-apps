'use strict';
const assert=require('node:assert/strict');
const {layouts,compare,candidate}=require('../tools/sim/layouts');
const expected={
  AZV_HIGH:[216,336,150,420,false],AZV_MID:[410,422,111,240,true],
  ROAD_WITHOUT_CCM:[496,616,150,312,true],ROAD_WITH_CCM:[496,616,294,312,false]
};
assert.equal(Object.keys(layouts).length,6);
for (const [name,layout] of Object.entries(layouts)) {
  const result=compare(layout);
  if (!expected[name]) {
    assert(name.startsWith('SPORT_'));
    assert.equal(result.range,null);
    assert.equal(result.center,null);
    assert.equal(result.nearest,null);
    continue;
  }
  const [left,right,top,bottom,clear]=expected[name];
  assert.deepEqual(result.range,{left,right,top,bottom});
  assert.equal(result.center.clear,clear);
  assert(result.nearest.clear);
  for (const x of [left-1,left,right,right+1]) for (const y of [top-1,top,bottom,bottom+1]) {
    const checked=candidate(layout,x,y);
    assert.equal(!!checked?.clear,x>=left && x<=right && y>=top && y<=bottom);
  }
}
assert.deepEqual(compare(layouts.AZV_HIGH).nearest.crop,[336,210,1088,480]);
assert.deepEqual(compare(layouts.ROAD_WITH_CCM).nearest.crop,[556,294,1088,480]);
console.log('Six 036 profiles, crop bounds and 64 independent guard edge checks passed');
const {recordedClear}=require('../tools/sim/layouts');
const box={epoch:1,observed:20,confirmed:true,scale:1,x:336,y:210,width:1088,height:480,
  frameWidth:1920,frameHeight:900,profile:'AZV_HIGH'};
const check=changes=>recordedClear({epoch:1,observed:20,sourceCrop:{...box,...changes}});
assert(check({}));
for (const bad of [{x:337},{x:336.2},{x:'336'},{epoch:2},{observed:0},{confirmed:false},{scale:2},
  {profile:'SPORT_WITHOUT_CCM'},{profile:'constructor'},{width:1087},{frameHeight:720}])
  assert(!check(bad));

const {stacked}=require('../tools/sim/layouts');
for (const layout of Object.values(layouts)) {
  const {crop,guard,scale,cueOrigin}=stacked(layout);
  for (const [x,y,w,h] of [crop,guard]) {
    for (const [a,b,c,d] of [layout.safe,layout.view])
      assert(x>=a && y>=b && x+w<=a+c+1e-8 && y+h<=b+d+1e-8);
  }
  assert.deepEqual(guard,[cueOrigin[0]+298,cueOrigin[1]+42,492,128]);
  assert(guard[1]+guard[3]<=crop[1] && scale>0 && scale<=1);
  assert.equal(crop[2],1088*scale);
  assert.equal(crop[3],480*scale);
}
for (const safe of [[0,0,491,480],[0,0,492,128],[1100,0,500,480]])
  assert.equal(stacked({view:[0,0,1088,480],safe}),null);
console.log('All six stacked views preserve the full map and a disjoint unscaled turn');
