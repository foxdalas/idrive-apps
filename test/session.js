'use strict';
const assert = require('assert');
const {DisplaySession} = require('../apps/foxdalas_dashboard/src/session');
let now = 100, timer, calls = 0;
const clock = {
  now:()=>now, schedule:(fire,delay)=>{calls++;return timer={fire,delay};},
  cancel:()=>{timer=null;}
};
const shown = [];
const session = new DisplaySession({
  compose:s=>s && s.ok ? {svg:s.image, guidance:false} : null
}, f=>shown.push(f && f.svg), clock, 200);
const token = session.connect();
const input = {ok:true,image:'map'};
session.update(token,100,input);
now = 101;
session.update(token,100,Object.assign({},input));
assert.deepStrictEqual(shown,[null,'map']);
assert.strictEqual(calls,1);
now = 300;
timer.fire();
assert.strictEqual(shown.pop(),null);
session.update(token,100,input);
assert.strictEqual(timer,null);
for (const conflict of [{ok:false},{ok:true,image:'other'},null]) {
  const captured = ++now;
  session.update(token,captured,input);
  const old = timer;
  session.update(token,captured,conflict);
  assert.strictEqual(timer,null);
  session.update(token,captured,input);
  old.fire();
  assert.strictEqual(shown[shown.length-1],null);
}
console.log('Duplicate frame preserves deadline, conflicts withdraw without revival');
