// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const fs=require('fs');
const vm=require('vm');
const html=fs.readFileSync(require.resolve('../tools/check-recording.html'),'utf8');
const sandbox={document:{getElementById:()=>({addEventListener(){}})}};
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],sandbox);
const batch='G65 road16 ';
const frame='1,0,0,0,1,360,10,-1,-1,-1,-1,-1,-1,0,0,0,0,0,0,1,2,1,2,2400,10,180,-10001,0';
const result=sandbox.analyze(new Map([
    [0,batch+'2,50,0,1;4,100,0,2\nG65 curve16 100000,100001,99999\nG65 curve16 -1,-4,-5'],
    [1,batch+frame]
]));
assert.strictEqual(result.frames,3);
assert.strictEqual(result.cars,1);
assert.strictEqual(result.live,1);
assert.strictEqual(result.gaps,1);
assert.strictEqual(result.snapshots,2);
assert.strictEqual(result.feeds[0].zero,1);
assert.strictEqual(result.feeds[1].pos,1);
assert.strictEqual(result.feeds[2].neg,1);
assert.strictEqual(result.feeds[2].errors[5],1);
const bad=sandbox.analyze(new Map([[0,'G65 curve16 -6,0,1\nG65 road16 1,0,0,0']]));
assert.strictEqual(bad.bad,2);
assert.strictEqual(bad.frames+bad.snapshots,0);
console.log('PASS recording diagnostics, rotated logs, gaps and signed geometry samples');

const {Geometry,measure,reasons} = require('../package/javascript/geometry030');
const {replay}=require('../tools/replay-road');
assert.strictEqual(measure(0,{eventDataQualifier:0,roadExtendedQualifier:0,
    data:{egoVehicleLaneSegmentIndex:0,laneSegments:[{centerline:[{curvature:0}]}]}}),-2);
const hooks=[];
let now=0;
const probe=new Geometry({now:()=>now,watch:(name,inst,fields)=>{
    hooks.push(Object.values(fields)[0]);
    return ()=>{};
}});
assert.strictEqual(probe.snapshot(),'-5,-5,-5');
const valid={eventDataQualifier:0,extendedQualifier:0};
hooks[1]({...valid,egoLane:{invalidFlags:1}});
hooks[2]({...valid,laneBoundaryFront:[{laneBoundaryInvalidFlags:0}]});
// Polls without a sample may carry a road probe record (test/roadprobe030.js).
const probeRecord=/^200000,([1-9]|[12]\d|30),\d+$/;
const plain=()=>{ let s; do s=probe.snapshot(); while (probeRecord.test(s)); return s; };
for(let i=0;i<4;i++){ const s=probe.snapshot(); assert.ok(s==='-5,-2,-2' || probeRecord.test(s),s); }
const diagnostic='G65 curve16 '+probe.snapshot();
const details=sandbox.analyze(new Map([[0,diagnostic]]));
assert.strictEqual(details.snapshots,0);
assert.strictEqual(details.feeds[1].details['egoLane.invalidFlags'],1);
assert.strictEqual(details.feeds[2].details.parametersSegment1,1);
assert.strictEqual(replay(diagnostic,()=>{}).curve[2].parametersSegment1,1);
assert.deepStrictEqual(Array.from(vm.runInNewContext('detailFields',sandbox)),reasons);
now=300;
assert.strictEqual(plain(),'-5,-1,-1');
const edge={laneBoundaryInvalidFlags:0,parametersSegment1:{validLength:10,commonClothoidParametersInvalidFlags:0},
    baseSegment1:{commonClothoidBaseInvalidFlags:0,curvature:.001}};
hooks[2]({...valid,laneBoundaryFront:[{...edge,baseSegment1:null},edge]});
assert.strictEqual(probe.snapshot(),'-5,-1,100100');
assert.strictEqual(measure(2,{...valid,laneBoundaryFront:[{...edge,parametersSegment1:{validLength:10,commonClothoidParametersInvalidFlags:1}}]}),-2);
probe.close();
const windows=new Map([[0,[
    '2026-12-23 14:44:45.784 I dcsm: content 0x1000600 map status 0 -> 1',
    '2026-12-23 14:44:45.827 I dcsm: content 0x1000400 map status 1 -> 0',
    '2026-12-23 14:45:11.220 I dcsm: content 0x1000600 map status 1 -> 0'
].join('\n')]]);
windows.incidents='2026-12-23T14:45:13.355147Z cluster-render.service cluster-render[1]: I cluster-render: dcsm: content 0x1000400 map status 0 -> 1';
const [w]=sandbox.analyze(windows).windows;
assert.strictEqual(w.back-w.end,2135);
assert.strictEqual(w.drop-w.start,43);
windows.set(0,windows.get(0).replace('45.827','49.827'));
assert.strictEqual(sandbox.analyze(windows).windows.length,0);
