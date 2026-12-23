// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const Projection = require('../package/javascript/projection');
const { decodeEvent, roadPanel } = require('../package/javascript/nav');
const { camera, reply } = require('./events030');
const { layout, context } = require('../package/javascript/context030');
const { Art030 } = require('../package/javascript/art030');
const { valid } = require('../package/javascript/hud_log');
const motion = require('../package/javascript/motion030');
const art = new Art030();
const panel = (...events) => roadPanel(reply(...events)).panel;
const turn = { kind:'turn', dir:'LEFT', dist:'140', unit:'m', uid:2, road:'Via' };
const hud = {setting:k=>k!=='street',client:{ready:true,g65:true},sources:{block:()=>null,traffic:{view:()=>null}},
    directions:{routing:()=>true,camera:()=>null,view:()=>({show:turn})}};
const images = new Set();
for (const kind of ['border','tunnel','tollgate']) {
    const event = camera(kind,'80',4);
    const p = panel(event);
    assert.strictEqual(p.kind,kind);
    assert(valid('panel.'+kind));
    assert(!decodeEvent(event));
    assert(!panel(camera(kind,'80',4,{unreliable:true})));
    assert(!panel(camera(kind,'501',4)));
    assert(!panel(camera(kind,'0',4)));
    hud.directions.passive=()=>p;
    assert.strictEqual(Projection.decision(hud).panel,p);
    turn.projected=true;
    assert(!Projection.decision(hud).panel);
    turn.projected=false;
    hud.directions.camera=()=>({kind:'inside'});
    assert.strictEqual(Projection.decision(hud).panel.kind,'inside');
    hud.directions.camera=()=>null;
    images.add(context(art,layout(null,p,true)).toString('base64'));
}
assert.strictEqual(images.size,3);
assert(!panel(camera('tunnel','20',4,{isInsideEvent:true})));
assert(!panel(camera('border','80',4),camera('tollgate','80',4)));
assert.strictEqual(panel(camera('tunnel','40',4),camera('dangerousCurve','90',4,{dangerousCurveDirection:0})).kind,'curve');
assert(!decodeEvent(camera('vehicleTransportation','100',4,{type:99})));
assert.strictEqual(decodeEvent(camera('vehicleTransportation','100',4,{type:0})).dir,'FERRY');
const approach=layout(null,{kind:'section',dist:'180',unit:'m'},true);
assert(!context(art,approach).equals(context(art,Object.assign({entry:0},approach))));
const a=art.turn(Object.assign({},turn,{dir:'RIGHT',road:'Old',dist:'0'}),true), b=art.turn(turn,true);
const frames = new Set();
for (let t=0;t<=500;t+=50) {
    const f=motion.handoff(a,b,t);
    frames.add(f.toString('base64'));
    for(let i=0;i<96;i++)
        assert(f.slice((320*i+82)*4,(320*i+320)*4).equals(t<motion.EXIT ? Buffer.alloc(238*4) : b.slice((320*i+82)*4,(320*i+320)*4)));
}
assert.strictEqual(frames.size,11);
assert(motion.handoff(a,b,500).equals(b));
const alphas = a=>Buffer.from(a.reduce((all,v)=>all.concat([255,255,255,v]),[]));
assert.deepStrictEqual(motion.revise(alphas([0,200,200]),alphas([200,200,0]),0,true),alphas([160,200,0]));
const h=Object.create(Projection.prototype);
let active=true, image;
Object.assign(h,{art,pictures:new Map(),setting:k=>k!=='motion'||active,
    client:{image:()=>1,pixels:(ref,p)=>{image=p;return true;},stopAnimations(){},animate(){},opacity(){}}});
h._turn(Object.assign({},turn,{dir:'RIGHT',uid:1}),0,false);
const pic=h.pictures.get('turn');
pic.shown=true;
h._motion(pic,0);
h._motion(pic,600);
h._turn(turn,700,true);
assert(h.exit && !image.equals(b));
h._turn(turn,950,false);
assert(h.exit && !image.equals(b));
active=false;
h._turn(turn,960,false);
assert(!h.exit && image.equals(require('../package/javascript/halo030').halo(b,320,96,80)));
active=true;
h._turn(Object.assign({},turn,{uid:3,dist:'50'}),1000,true);
assert(!h.exit && image.equals(pic.still));
console.log('PASS successor, interruption, urgent turns, lane changes, camera animation and landmarks');
const blank = Buffer.alloc(a.length);
for (let t=0;t<500;t+=50) {
    const absent = t<150 ? motion.handoff(blank,b,t) : motion.handoff(a,blank,t);
    for(let i=0;i<96;i++)
        assert(absent.slice(i*1280,i*1280+328).equals(Buffer.alloc(328)));
}
const row={rec:0,lanes:[{hi:true,others:[],follow:'LEFT',info:'NONE'}]};
h.client.image=opts=>opts.w===require('../package/javascript/context030').ROW.w?2:1;
const rendered={};
h.client.pixels=(ref,p)=>{rendered[ref]=p;return true;};
h.client.drop=()=>{};
h._turn({...turn,lanes:row},1600,false);
const strip=h.pictures.get('row');
strip.shown=true;
h._motion(strip,1600);
h._motion(strip,2700);
h._motion(pic,2700);
const follow={...turn,uid:4,dir:'RIGHT',lanes:{rec:0,lanes:[{...row.lanes[0],follow:'RIGHT'}]}};
h._turn(follow,2800,true);
assert(h.exit && !rendered[2].some(Boolean));
h._turn(follow,2950,false);
assert(rendered[2].some(Boolean));
h._turn(follow,3300,false);
assert(!h.exit && rendered[1].equals(require('../package/javascript/halo030').halo(art.turn(follow,true),320,96,80)));

// A refused blank must not advance the cached row to the blank state.
strip.shown = pic.shown = true;
const previous = strip.key;
h.client.pixels = ref => ref !== strip.ref;
assert.throws(() => h._turn({...turn,uid:5,lanes:row},4000,true), /Rejected HUD image row/);
assert.strictEqual(strip.key,previous);
assert(!strip.blank);

// Layer notifications arrive outside the tick's exception handler.
for (const name of ['row','turn']) {
    const ctx = require('./fixture').context();
    try {
        const hud = new Projection(ctx);
        const layer = {name,ref:1,key:'animation',shown:true,stillKey:'still',still:b};
        hud.pictures.set(name,layer);
        hud.row = rendered[2];
        hud.laneKey = 'lane';
        hud.revision = hud.exit = {};
        hud.client.pixels = () => false;
        hud.client.emit('layer',1,'suspended');
        assert.strictEqual(hud.failed,'Rejected HUD image '+name);
        assert.strictEqual(layer.key,'animation');
    } finally { ctx.cleanup(); }
}
