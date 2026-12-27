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
// The recording's second part (geo16, roadrecord030.js): the page and
// replay-road.js sum it up with the same function, word for word.
{
    const tool=require('../tools/replay-road');
    const page=vm.runInNewContext('geoSummary',sandbox);
    assert.strictEqual(page.toString(),tool.geoSummary.toString());
    const lines=['8,2','1,1,7,3,540,40,511,480,2047,4,7,3,470,38,512,478,2050,0,-3000,1,2780',
        '1,2,8,3,541,40,511,455,2047,0,-1,-1,-1,-1,-1,-1,-1,-1,99999,0,-1','1,5,9,3,541,40,511,455,2047,0,9,3,470,38,512,470,2050,2,99999,0,-1',
        '2,10,170,3,2,1,0,169,1,0,0,0,0','2,10,170,0,0,0,0,170,0,0,0,0,0','3,0,10,54,53,3,53,0,0,0,0,2','3,1,10,54,53,3,2,50,1,0,0,1',
        '4,10,54,0,5,2,1','5,30,2,0,1,1,0,0','5,30,1,1,0,1,7,1','6,1,60,1,1,3,0,0,12,2,9,4,1,4,2,1,1,1,1,2,3,-99999,20000','6,0,60,2,1,0,-1,-1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
        '7,3,1,1,1,1,50,0,0','7,60,1,1,9,0,50,0,0','7,2,1,1,2,1,80,0,0',
        '9,1,0,1,252,240,-1,254,4000,0,0,800,0,20,3000,1,1500','9,1,0,1,252,240,-1,254,-2500,0,0,800,0,20,3000,1,1500',
        '9,1,0,1,252,255,-1,254,999999,999999,0,800,0,20,3000,1,1500','9,2,3,0,254,252,252,254,-100,0,0,800,0,180,99999,0,1500'];
    // The app's own records count too: none of them is malformed.
    const app=tool.geoSummary(['9,12,31,1,7','9,10,1200,1,900,300,4,60','9,10,1200,1,900,300,4,60,2,950,400,800,0',
        '9,13,60,8000,20,1000,1010,1000,0,0,0,0,0,0,0,0,60,0,0','9,13,60,4000,25,1000,0,0,0,0,0,0,0,0,0,0,60,0,0']);
    assert.deepStrictEqual([app.records,app.malformed,app.types['9 stall'],app.types['9 log file'],app.types['9 messages']],[5,0,2,1,2]);
    assert.deepStrictEqual([app.messages.minutes,app.messages.seconds,app.messages.all,app.messages.tickCpu,app.messages.feeds.slice(0,3)],[2,120,12000,25,[2000,1010,1000]]);
    const junk=['8,x','0,1','3,4,10,54,53,3,53,0,0,0,0,2','6,2,60,2,1,0,-1,-1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0','1,2,3','8,2,2','9,3,0,1,252,240,-1,254,4000,0,0,800,0,20,3000,1,1500'];
    const text=lines.concat(junk).map((l,i)=>'2026-12-24 19:17:'+String(10+i)+'.000 I G65 geo16 '+l).join('\n');
    const g=JSON.parse(JSON.stringify(sandbox.analyze(new Map([[0,text]])).geo));
    assert.deepStrictEqual(g,JSON.parse(JSON.stringify(tool.replay(text,()=>{}).geo)));
    assert.deepStrictEqual([g.records,g.malformed,g.version],[lines.length,junk.length,2]);
    assert.deepStrictEqual(g.legacy,{rows:3,matched:2,lost:1,turning:1,left:{min:455,max:480,distinct:2},right:{min:470,max:478,distinct:2},
        leftCHL:{3:3},rightCHL:{3:2}});
    assert.deepStrictEqual(g.roadModel,{seen:340,egoZero:3,segmentZero:2,bothZero:1,numSegments:[0,339,1,0,0,0,0]});
    assert.deepStrictEqual([g.front[0],g.front[1].model,g.front[2].present],[{present:53,zero:3,clean:2,model:[53,0,0,0,0]},[2,50,1,0,0],0]);
    assert.deepStrictEqual(g.frontSamples,{seen:54,anyClean:2,twoClean:1,entriesMin:0,entriesMax:5});
    assert.deepStrictEqual(g.roadOutput,{records:2,available:1,subscription:1,roadSegmentUpdate:7,egoVehiclePositionUpdate:1});
    assert.deepStrictEqual(g.maps,[{records:1,available:2,subscription:1,frames:0,values:0,negative:0,zero:0,positive:0,min:null,max:null},
        {records:1,available:1,subscription:1,frames:3,values:9,negative:4,zero:1,positive:4,min:-99999,max:20000}]);
    assert.deepStrictEqual(g.speedLimit,{records:3,available:1,subscription:1,arrivals:12,shown:{'50/0/0':2,'80/0/0':1}});
    assert.deepStrictEqual(g.clothoids,[{records:3,masks:{'252/240/-1':2,'252/255/-1':1},lineTypes:{},statuses:{},values:2,min:-2500,max:4000,sameSign:1,oppositeSign:1},
        {records:1,masks:{'254/252/252':1},lineTypes:{},statuses:{},values:1,min:-100,max:-100,sameSign:0,oppositeSign:0}]);
    assert.deepStrictEqual(g.turn,{raw:{min:null,max:null},qualifiers:{},steering:{min:null,max:null},tilt:null});
    // Version 5: the raw yaw rate and steering angle, and the tilt's state.
    const five=['8,5,1,1,32768,5000,32768,97,40,200,38,4900,32760,88,20,60,19,1,2600,95,30,80,33,20','8,5,1,0,999999,999999,999999,-1,0,0,0,999999,999999,-1,0,0,0,0,999999,-1,0,0,0,-1',
        '1,1,7,3,540,40,511,480,2047,4,7,3,470,38,512,478,2050,0,-3000,1,2780,32168,1,-1200'];
    const t5=tool.geoSummary(five).turn;
    assert.deepStrictEqual([t5.raw,t5.qualifiers,t5.steering,t5.tilt.proven],[{min:32168,max:32168},{1:1},{min:-1200,max:-1200},0]);
    assert.strictEqual(tool.geoSummary(five).malformed,0);
    // The page draws it without a browser's help beyond the DOM calls it makes.
    assert.strictEqual(sandbox.analyze(new Map([[0,'G65 road16 1,0,0,0']])).geo.records,0);
}
console.log('PASS recording diagnostics, rotated logs, gaps, signed geometry samples and the geo16 summary');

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
// The page's report with the geo16 group, drawn into a stand-in DOM.
{
    const texts=[];
    const el=()=>({append(...a){a.forEach((x)=>{ if(typeof x==='string')texts.push(x); });},replaceChildren(){},addEventListener(){},
        set textContent(t){texts.push(String(t));},set className(c){}});
    const box={document:{getElementById:el,createElement:el}};
    vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],box);
    const log=['G65 road16 1,0,0,0','G65 geo16 8,2','G65 geo16 1,1,7,3,540,40,511,480,2047,4,7,3,470,38,512,478,2050,0,-3000,1,2780',
        'G65 geo16 2,10,170,3,2,1,0,169,1,0,0,0,0','G65 geo16 5,30,2,0,1,1,0,0','G65 geo16 7,3,1,1,1,1,50,0,0',
        'G65 geo16 6,1,60,1,1,3,0,0,12,2,9,4,1,4,2,1,1,1,1,2,3,-99999,20000',
        'G65 geo16 9,11,0,11,1,4,0,1,1390,1,3,6,0,2','G65 geo16 9,11,7,11,0,40,1,1,1390,0,0,252004,900,252004,900,252004,1000,-1,-1,-1,-1',
        'G65 geo16 9,1,0,1,252,240,-1,254,4000,0,0,800,0,20,3000,1,1500'].join('\n');
    box.render(box.analyze(new Map([[0,log]])));
    const all=texts.join('\n');
    for(const want of ['geo16','480…480 (1 разных)','3 / 170','roadSegmentUpdate 0','50/0/0 × 1','от -0.099999 до 0.02 1/м','недоступен','252/240/-1 × 1 · кривизна от 0.004 до 0.004 1/м',
        'сообщений без маршрута 4 · с маршрутом 0','запрос значения: получен · без маршрута: 1 записей с данными (последняя 1/3/6/0/2)','сообщений без маршрута 0 · с маршрутом 40'])
        assert.ok(all.includes(want),want+'\n'+all);
}
