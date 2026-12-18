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
  let reads = 0, closed = 0, renders = 0, result = sample(false), send, releases = 0;
  const monitor = create(()=>renders++,()=>({
    sample:async()=>{reads++;return result;}, close(){closed++;}
  }),clock,emit=>{send=emit;return {close(){releases++;}};});
  assert.strictEqual(reads,0);
  monitor.start();
  monitor.start();
  await tick();
  assert.strictEqual(reads,1);
  assert(monitor.rows().sourceStatus.includes('NONE'));
  assert(monitor.rows().updated.includes('12:30:04  /  #1'));
  send('Listening');
  send('Video VALID');
  send('Request 1088x480');
  send('Resize 800x480');
  send('Stop');
  assert(monitor.rows().command.endsWith('Stop'));
  assert(monitor.rows().size.endsWith('800x480'));
  result = sample(true);
  await fire(2000);
  assert(monitor.rows().sourceStatus.includes('CAR PLAY'));
  assert(monitor.rows().previous.includes('NONE  /  INACTIVE  P0 M0 N0'));
  result.Guidance.guidanceState = {status:'timeout'};
  await fire(2000);
  assert(monitor.rows().sourceStatus.includes('Late'));
  assert(monitor.rows().flags.includes('Metadata On'));
  result = sample(true);
  await fire(2000);
  assert(monitor.rows().previous.includes('NONE'));
  let finish;
  result = new Promise(resolve=>{finish=resolve;});
  await fire(2000);
  monitor.stop();
  assert.strictEqual(closed,1);
  assert.strictEqual(releases,1);
  const old = send;
  result = sample(false);
  monitor.start();
  await tick();
  const before = renders;
  finish(sample(true));
  old('Resize 1x1');
  await tick();
  assert.strictEqual(renders,before);
  assert(monitor.rows().size.endsWith('800x480'));
  assert(monitor.rows().previous.includes('CAR PLAY'));
  send('Service unavailable');
  await fire(10000);
  send('Listening');
  assert(monitor.rows().video.includes('Listening'));
  monitor.stop();
  assert.strictEqual(timers.size,0);
  console.log('Automatic reads, last size, partial data, retry, cancellation and resume passed');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
