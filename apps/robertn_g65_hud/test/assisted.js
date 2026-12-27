// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const {scene} = require('./events030');
const {Traffic030} = require('../package/javascript/traffic030');
const {Art030} = require('../package/javascript/art030');
const {layout,context} = require('../package/javascript/context030');
const {Trace} = require('../package/javascript/trace030');
const {measure} = require('../package/javascript/geometry030');
const {longitudinal} = require('../package/javascript/assistance030');
const {replay,decode} = require('../tools/replay-road');
function sample(ms,lane,change,kind=3) {
    const s=scene(ms), car=s.detectedObjects[0];
    // As the car sends them: from left to right, every middle 0.
    const makeLane=i=>({laneId:i,available:true,width:3.6,centerY:0});
    s.lanes=[lane-1,lane,lane+1].map(makeLane);
    Object.assign(s.egoVehicle,{laneId:lane,positionY:0,absoluteVelocityX:15,
        lsaState:{lsaManeuver:change,laneMarkingDisplayLeft:1,laneMarkingDisplayRight:2},
        accState:{accState:'ACTIVE',followingState:'FOLLOWING',desiredDistanceSteps:'THREE_STEPS'}});
    s.detectedObjects=[lane,lane-1,lane+1].map((n,i)=>Object.assign({},car,{laneId:n,objectId:78912345+i,
        classification:i?3:kind,absoluteVelocityX:14,positionX:[18,13,30][i],positionY:0,
        highlighting:i?0:1,width:!i&&kind<3?.8:1.9,length:!i&&kind<3?2:4.5}));
    return s;
}
function test(){
    const Projection = require('../package/javascript/projection');
    const trace = new Trace(), batches = [];
    const pulse = { programme:{state:'context'}, sources:{traffic:{trace,active:true,counts:{}}},
        drive3d:{state:'none'},overlay:{able:true},directions:{laneStatus:()=>({}),cameraStatus:()=>'off'},client:{g65:true,
            heartbeat:(q,s,m,t,c,f)=>batches.push(f.road16)} };
    for (const ms of [0,50,100,150]) {
        trace.lines.push(String(ms));
        if (ms===50) pulse.programme.road={};
        Projection.prototype._heartbeat.call(pulse,ms);
    }
    assert.deepStrictEqual(batches,['0',undefined,'50;100;150']);
    const art = new Art030();
    // Lane 6 is left of lane 7, 8 right of it, by their places in the list.
    {
        let now=0;
        const t=new Traffic030(()=>now, { playout: 0 }), log=[], photos=[];
        t.enable(true);t.trace=new Trace();
        function send(lane,change,kind=3) {
            now+=50;
            t.push(sample(now,lane,change,kind));
            log.push('G65 road16 '+t.trace.take());
            const road=t.view(true);
            photos.push(road && context(art,layout(road,null,true)));
            return road;
        }
        assert(!send(7,3));
        const first=send(7,3);
        assert.strictEqual(first.change,3); assert(first.acc && first.gap===3);
        // The neighbouring lanes show from the second frame, no lane change needed.
        assert.strictEqual(first.sign,1);
        assert.strictEqual(first.cars.length,3);
        assert.deepStrictEqual(first.sides.map(l=>[l.id,Math.sign(l.center)]),[[6,1],[8,-1]]);
        send(7,1);send(7,1);send(6,0);send(6,0);
        send(6,2);send(6,2);send(7,0);
        const multi=send(7,0);
        assert.strictEqual(multi.cars.length,3);
        const plan=layout(multi,null,true);
        assert.strictEqual(plan.road.cars.length,3);
        assert(plan.road.cars[1].x<0 && plan.road.cars[2].x>0);
        for(let i=0;i<24;i++) send(7,0);
        for(const [kind,name] of [[0,'motorbike'],[2,'cycle'],[4,'trailer'],[5,'van'],[6,'large'],[8,'bus']]){
            send(7,0,kind);
            const view=send(7,0,kind);
            assert.strictEqual(view.cars[0].kind,name);
            assert(layout(view,null,true).road.cars.some(c=>c.kind===name));
        }
        const text=log.join('\n');
        assert(!text.includes('78912345'));
        const stats=replay(text,(info,view)=>{
            const actual=view && context(art,layout(view,null,true));
            assert.deepStrictEqual(actual,photos[info.frame]);
        },{playout:0});
        assert.strictEqual(stats.packets,photos.length);
        assert.strictEqual(stats.gaps+stats.malformed,0);
        assert(!decode('1,2,0,0'));
        assert.strictEqual(replay(log.slice(0,4).concat(log.slice(5)).join('\n'),()=>{}).gaps,1);
        now+=50;
        const warn=sample(now,7,0);
        warn.egoVehicle.accState.accState='TAKE_OVER_REQUEST';
        t.push(warn);assert(t.view(true));assert.strictEqual(t.road.assist,'takeover');
        send(7,0);send(7,0);send(7,0);assert.strictEqual(send(7,0).cars.length,3);
        now+=300;{const held=t.view(true);assert(held && !held.cars.length && !held.acc && !held.change);}
        const bad=sample(now+=50,7,0);
        bad.egoVehicle.lsaState.laneMarkingDisplayRight=255;
        t.push(bad);assert(!t.view(true));
    }
    for (let i=0;i<=100;i++) {
        const d=longitudinal({x:10,v:-4},{x:9,v:-16},i/100,100);
        assert(d>=9 && d<=10);
    }
    const base={eventDataQualifier:0,extendedQualifier:0,roadExtendedQualifier:0};
    assert.strictEqual(measure(0,Object.assign({data:{egoVehicleLaneSegmentIndex:0,
        laneSegments:[{centerline:[{curvature:{mean:.002}}]}]}},base)),100200);
    assert.strictEqual(measure(1,Object.assign({egoLane:{invalidFlags:0,centerLine:{numSegments:1,
        segments:[{invalid_flags:0,valid_length:20,curvature:-.004}]}}},base)),99600);
    assert.strictEqual(measure(2,Object.assign({laneBoundaryFront:[{laneBoundaryInvalidFlags:0,
        parametersSegment1:{validLength:10},baseSegment1:{commonClothoidBaseInvalidFlags:0,curvature:0}}]},base)),100000);
    for(let i=0;i<3;i++){assert.strictEqual(measure(i,base),-2);assert.strictEqual(measure(i,{eventDataQualifier:1}),-3);}
    console.log('PASS lanes by their order, identity, LSA, ACC, seven models, pixel replay, clock gaps, warnings and 3 geometry sources');
}
if(require.main===module) test();
module.exports={sample};
