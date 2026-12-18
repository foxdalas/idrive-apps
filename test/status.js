'use strict';
const assert = require('assert');
const reader = require('../apps/foxdalas_dashboard/src/navigation_profile');
async function test() {
  let released = 0, finish;
  const done = async () => {};
  const provider = reader.create(async () => ({
    init:done, waitUntilAvailable:done, shutdown:async()=>{released++;},
    guidanceState:{getValue:async()=>2},
    guidingProvider:{getValue:async()=>1},
    visualizationInKombiNonNaviEnabled:{getValue:()=>new Promise(resolve=>{finish=resolve;})},
    projectedGuidanceActive:{getValue:async()=>false},
    projectedGuidanceMetadataAvailable:{getValue:async()=>{throw Error('private');}}
  }), 25);
  const pending = provider.sample();
  assert.strictEqual(provider.sample(),pending);
  const result = await pending;
  const rows = reader.rows(result);
  assert.strictEqual(rows.sourceStatus,'Snapshot  /  CAR PLAY  /  ACTIVE');
  assert.strictEqual(rows.result,'Phone Off  /  Metadata Error  /  Non-navi Late');
  assert.strictEqual(released,2);
  assert(!JSON.stringify(result).includes('private'));
  finish(true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepStrictEqual(reader.rows(result),rows);
  provider.close();
  console.log('Partial response preserved after one failed and one stalled read');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
