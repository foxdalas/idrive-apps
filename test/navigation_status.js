'use strict';
const assert = require('node:assert/strict');
const {readNavigationStatus, fields} = require('../apps/foxdalas_dashboard/src/navigation_status');
const attr = value => ({getValue: () => Promise.resolve(value)});

async function test() {
  let late, calls = 0;
  const proxies = {
    Guidance: {
      guidanceState: {getValue(ms) { calls++; assert.equal(ms, 100); return 0; }},
      guidingProvider: attr(1),
      guidanceStateWithReason: attr({guidanceState: 0, caller: 3, reason: 7, extra: 'private'}),
      visualizationInKombiNonNaviEnabled: attr(false),
      junction3dViewInKombiEnabled: attr(1),
      guidingPopupsEnabled: {getValue: () => new Promise(resolve => { late = resolve; })},
      get currentRoute() { throw Error('private'); }
    },
    CarPlayManager: {projectedGuidanceActive: {getValue() { throw Error('private'); }},
      projectedGuidanceMetadataAvailable: {getValue: () => Promise.reject(Error('private'))}},
    ProjectedModeGuiding: {videoStatus: attr({streamStatusState: 2, videoAttributes: 'private'})},
    SichtAbsicht: {assistViewStatus: attr({assistViewVisible: true, assistViewSize: 1,
      assistViewContent: 'PDC', focusedParkingSlotID: 'private'})}
  };
  await assert.rejects(readNavigationStatus(proxies, 0), RangeError);
  const r = await readNavigationStatus(proxies, 100);
  assert.equal(calls, 1);
  assert.equal(r.Guidance.guidanceState.value, 'INACTIVE');
  assert.equal(r.Guidance.guidingProvider.value, 'CAR_PLAY');
  assert.deepEqual(r.Guidance.guidanceStateWithReason.value,
    {guidanceState:'INACTIVE', caller:'PROJECTED_MODE', reason:'DESTINATION_REACHED'});
  assert.equal(r.Guidance.visualizationInKombiNonNaviEnabled.value, false);
  assert.equal(r.Guidance.junction3dViewInKombiEnabled.status, 'unknown');
  assert.equal(r.Guidance.guidingPopupsEnabled.status, 'timeout');
  assert.equal(r.CarPlayManager.projectedGuidanceActive.status, 'error');
  assert.equal(r.CarPlayManager.projectedGuidanceMetadataAvailable.status, 'error');
  assert.equal(r.ProjectedModeGuiding.videoStatus.value.streamStatusState, 'VALID');
  assert.equal(r.SichtAbsicht.assistViewStatus.value.assistViewSize, 'SPLITSCREEN');
  const saved = JSON.stringify(r);
  assert(!saved.includes('private'));
  late(true);
  const partial = await readNavigationStatus({Guidance: {guidingProvider: attr(99)}}, 100);
  assert.equal(partial.Guidance.guidingProvider.status, 'unknown');
  assert.equal(partial.Guidance.guidanceStateWithReason.status, 'missing');
  assert.equal(JSON.stringify(r), saved);
  assert.throws(() => { fields.Guidance.currentRoute = 'Bool'; }, TypeError);
  console.log('Navigation read-only status, redaction, optional fields and timeouts passed');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
