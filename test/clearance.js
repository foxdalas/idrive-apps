'use strict';
const assert = require('node:assert/strict');
const {fits} = require('../apps/foxdalas_dashboard/src/clearance');
const {prepare} = require('../apps/foxdalas_dashboard/src/provider');
const state = require('./fixtures/exit.json');
const categoryRect = {left:0,top:0,width:1088,height:480};
const renderSize = {horizontalSize:1088,verticalSize:480};
const config = safeArea => ({renderSize,categoryRect,safeArea});
const poly = pts => config({polygon:{pointList:pts.map(([posX,posY])=>({posX,posY}))}});
const notch = (x,y) => [[0,0],[x,0],[x,y],[x+1,y],[x+1,0],[1088,0],[1088,480],[0,480]];
for (const x of [297,298,299,409,543,789,790]) {
  for (const y of [41,42,43,169,170,171]) {
    const expected = x<298 || x>=790 || y<=42;
    const points=notch(x,y);
    assert.equal(fits(poly(points)),expected);
    assert.equal(fits(poly(points.reverse())),expected);
  }
}
assert(fits(poly([[298,42],[790,42],[790,170],[298,170]])));
assert(fits(poly([[0,0],[256,0],[340,42],[800,42],[855,0],[1088,0],[1088,480],[0,480]])));
for (const bad of [[],[[0,0],[3,4]],[[0,0],[1088,480],[0,480],[1088,0]],
  [[0,0],[0,400],[100,400],[100,0]],[[0,0],[0,480],[1088,480],[1088,0],[0,0]],
  [[0,0],[0,480],[1088,480],[1088,0],[800,0],[900,0]],
  [[0,0],[0,480],[1088,480],[1088,0],[700,0],[600,60],[500,0]],
  [[0,0],[0,480],[1088,480],[1088,0.5]],Array(129).fill([0,0])]) assert(!fits(poly(bad)));
const valid=config({rect:categoryRect});
assert(fits(valid));
for (const bad of [null,{},config({rect:categoryRect,polygon:null}),
  {...valid,categoryRect:{...categoryRect,left:-1}}, {...valid,renderSize:{...renderSize,verticalSize:481}},
  config({rect:{...categoryRect,top:43,height:437}})]) assert(!fits(bad));
const link={stockMap:false,granted:true,visible:true,video:true,maneuver:true,streamConfig:valid};
assert(!prepare(link,state).bandClear);
assert(prepare({...link,mapLocalPixels:true},state).bandClear);
assert(!prepare({...link,mapLocalPixels:true},{...state,bandClear:false}).bandClear);
assert.equal(prepare({...link,mapLocalPixels:true,visible:false},state),null);
console.log('Rectangles, polygon winding, sensor notches, malformed profiles and independent clearance passed');
