// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const {scene}=require('./events030');
const {Traffic030}=require('../package/javascript/traffic030');
const {Art030}=require('../package/javascript/art030');
const Projection=require('../package/javascript/projection');
const motion=require('../package/javascript/motion030');
const stats=require('../tools/hud-stats');
const art=new Art030();
assert.strictEqual(art.fitStreet('Carrer Major',221),'Carrer Major');
assert.strictEqual(art.fitStreet('Independence Boulevard',221),'Independence Blvd.');
assert.strictEqual(art.fitStreet('Avenida de la Constitución',221),'Av. de la Constitución');
assert(art.fitStreet('Carretera de Sant Feliu de Guíxols C-65',160).endsWith('… C-65'));
assert(art.fitStreet('улица Академика Королёва',221).startsWith('ул.'));
// One 500 ms panel animation at every distance, as in SlopeHud.
for (const [near,urgent,ms] of [[true,true,500],[true,false,500],[false,false,500]]) {
    for (const track of motion.tracks(true,motion.duration(true,near,urgent)))
        assert.strictEqual(track.keys[track.keys.length-1][0],ms);
}
let now=0;
const t=new Traffic030(()=>now, { playout: 100 });
t.enable(true);
function push(ms,delta,id=25) {
    now=ms;
    const s=scene(ms), car=s.detectedObjects[0];
    car.objectId=id;
    car.positionX+=delta;
    car.width+=delta;
    car.positionY+=delta;
    s.lanes[0].width+=delta;
    t.push(s);
}
push(0,0);push(50,.1);push(100,0);
now=150;
const filtered=t.view(true);
assert(Math.abs(filtered.cars[0].x-24.04)<1e-6);
assert(Math.abs(filtered.cars[0].width-1.84)<1e-6);
assert(Math.abs(filtered.width-3.64)<1e-6);
assert.strictEqual(t.view(false).cars[0].x,24);
push(150,1);
push(200,0);
now=250;
assert.strictEqual(t.view(true).cars[0].x,25);
push(250,0,14);
// A new ID reaches the picture with its sample, one playout later.
now=350;
assert.strictEqual(t.view(true).cars.length,0);
now=1600;
assert.strictEqual(t.view(true),null, 'past the lane hold the road clears');
const line=(time,event)=>'2026-12-22T18:32:'+time+'Z HUD 0.2.2 '+event;
const r=stats([line('01.002','slot.shown'),line('01.007','slot.shown'),line('01.090','wait.popup'),
    line('01.180','slot.idle'),line('01.200','slot.shown'),line('01.230','app.start'),
    line('01.240','wait.private'),line('01.250','context.stalled')].join('\n'));
assert.strictEqual(r.intervals['slot.shown'].totalMs,88);
assert.strictEqual(r.intervals['wait.popup'].totalMs,90);
assert.strictEqual(r.briefGrants,1);
assert.strictEqual(r.interrupted['wait.popup'],1);
assert.strictEqual(r.incomplete,1);
assert.strictEqual(r.stalls,1);
assert(!JSON.stringify(r).includes('private'));
const hud=Object.create(Projection.prototype);
let count=0;
hud.started=true;
hud._tick=()=>count++;
for (let i=0;i<20;i++) hud._queueNav();
setImmediate(()=>{
    assert.strictEqual(count,1);
    hud.started=false;
    hud._queueNav();
    assert.strictEqual(hud.navTick,null);
    console.log('PASS navigation burst, adaptive timing, street fit, track filtering and HUD intervals');
});
