'use strict';
const assert = require('assert');
const create = require('../apps/foxdalas_dashboard/src/monitor').create;
const tick = () => new Promise(resolve => setImmediate(resolve));
const ok = value => ({status:'ok',value});
function sample(active) {
  return {
    Guidance:{guidingProvider:ok(active ? 'CAR_PLAY' : 'NONE'),guidanceState:ok('INACTIVE'),
      visualizationInKombiNonNaviEnabled:ok(false)},
    CarPlayManager:{projectedGuidanceActive:ok(active),projectedGuidanceMetadataAvailable:ok(active)}
  };
}
async function test() {
  const timers = new Map();
  const clock = {
    now:()=>new Date(2026,1,1,12,30,4),
    setTimeout(fn,ms){assert(!timers.has(ms)); timers.set(ms,fn); return ms;},
    clearTimeout(ms){timers.delete(ms);}
  };
  async function fire(ms) {
    const fn = timers.get(ms);
    timers.delete(ms);
    fn();
    await tick();
  }
  let reads = 0, closed = 0, renders = 0, result = sample(false);
  const monitor = create(()=>renders++,()=>({
    sample:async()=>{reads++;return result;}, close(){closed++;}
  }),clock,()=>({close(){}}));
  assert.strictEqual(reads,0);
  monitor.toggle();
  await tick();
  assert(monitor.rows().recent.includes('#1 12:30:04  NONE INACTIVE P0 M0 N0'));
  await fire(2000);
  assert(monitor.rows().recent.startsWith('#1 '));
  assert(monitor.rows().sourceStatus.startsWith('#2 '));
  result = sample(true);
  await fire(2000);
  assert(monitor.rows().recent.includes('CAR PLAY INACTIVE P1 M1 N0'));
  await monitor.sample();
  assert(monitor.rows().recent.includes('#4 12:30:04 *'));
  assert(monitor.rows().older.startsWith('#3 '));
  monitor.browse();
  assert(monitor.rows().recent.startsWith('#1 '));
  result.Guidance.guidanceState = {status:'timeout'};
  await fire(2000);
  assert(monitor.rows().recent.includes('Incomplete read'));
  assert(monitor.rows().sourceStatus.includes('Late'));
  assert(monitor.rows().result.includes('Metadata On'));
  result = sample(true);
  await fire(2000);
  assert(monitor.rows().recent.startsWith('#6 '));
  await fire(300000);
  assert.strictEqual(timers.size,0);
  assert.strictEqual(closed,1);
  let finish;
  result = new Promise(resolve=>{finish=resolve;});
  monitor.toggle();
  await monitor.sample();
  assert.strictEqual(reads,7);
  monitor.stop();
  const before = renders;
  finish(sample(false));
  await tick();
  assert.strictEqual(renders,before);
  assert.strictEqual(timers.size,0);
  assert(monitor.rows().recent.startsWith('#6 '));
  result = new Promise(resolve=>{finish=resolve;});
  monitor.toggle();
  await monitor.sample();
  finish(sample(false));
  await tick();
  assert(monitor.rows().recent.includes(' * NONE'));
  assert.strictEqual(reads,8);
  monitor.stop();
  result = sample(false);
  for (let i=0;i<25;i++) await monitor.sample();
  assert(monitor.rows().history.includes('1/10'));
  monitor.stop();
  console.log('Polling, checkpoints, pagination, incomplete reads, expiry and cancellation passed');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
