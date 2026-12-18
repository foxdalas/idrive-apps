'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {EventEmitter} = require('node:events');
const vm = require('node:vm');
const root = process.argv[2];
const original = require('../apps/foxdalas_dashboard/package/manifest.json');
const staged = require(root + '/package/manifest.json');
const config = require(root + '/mgu-app.json');
const profile = require(root + '/src/navigation_profile');
const tick = () => new Promise(resolve => setImmediate(resolve));
const expected = {
  'de.bmw.infotainment.navigation.guiding.Guidance': {
    instances:['Main_Instance'], methods:[], attributes:{
      guidanceState:'r', guidingProvider:'r', visualizationInKombiNonNaviEnabled:'r'}},
  'de.bmw.infotainment.a4a.carplay.CarPlayManager': {
    instances:['CarPlayManagerInst1'], methods:[], attributes:{
      projectedGuidanceActive:'r', projectedGuidanceMetadataAvailable:'r'}}
};
assert.deepEqual(staged, {...original, proxies:{...original.proxies, ...expected}});
assert.deepEqual(require(root + '/package/permissions.json'),
  require('../apps/foxdalas_dashboard/package/permissions.json'));

async function run() {
  const events = [], rows = {};
  const values = {guidanceState:0, guidingProvider:1, visualizationInKombiNonNaviEnabled:false,
    projectedGuidanceActive:true, projectedGuidanceMetadataAvailable:false};
  let app, blocked = false;
  function build(name, instance) {
    events.push('build');
    assert.equal(instance, expected[name].instances[0]);
    const proxy = {
      async init() { events.push('init'); },
      async waitUntilAvailable(ms) {
        assert(ms > 0);
        if (blocked) return new Promise(() => {});
      },
      async shutdown() { events.push('shutdown'); }
    };
    for (const key of Object.keys(expected[name].attributes))
      proxy[key] = {getValue: async () => { events.push(key); return values[key]; }};
    return Promise.resolve(proxy);
  }
  class App extends EventEmitter {
    constructor() {
      super();
      app = this;
      this.rhmiApplication = {getByName(name) {
        if (!rows[name]) {
          const row = rows[name] = new EventEmitter();
          row.setValue = async (index, key, value) => { row.text = value; };
        }
        return rows[name];
      }, mapEntryState:async () => {}};
      this.rhmiApplication.getByName('DashboardHome').getId = () => 1;
    }
    async start() {}
    async initialized() {}
    async destroyBundles() { events.push('destroy'); }
  }
  function load(name) {
    if (name === config.sdk[0]) return App;
    if (name === 'oap-sdk/src/someip/someipBuilders' && config.sdk.includes(name))
      return {buildTypedProxy:build};
    const file = name.replace(/^\.\//,'src/');
    assert(config.modules.includes(file));
    if (file !== 'src/navigation_profile.js') return require(root + '/' + file);
    const mod = {};
    vm.runInNewContext(fs.readFileSync(root+'/'+file,'utf8'),
      {module:mod,require:load,setTimeout,clearTimeout});
    return mod.exports;
  }
  vm.runInNewContext(fs.readFileSync(root+'/src/dashboard.js','utf8'),
    {module:{},require:load,console});
  await tick();
  assert.equal(rows.check.text, 'Read navigation status');
  assert.deepEqual(events, []);
  rows.check.emit('action');
  rows.check.emit('action');
  await tick();
  assert.equal(rows.sourceStatus.text,'Snapshot  /  CAR PLAY  /  INACTIVE');
  assert.equal(rows.result.text,'Phone On  /  Metadata Off  /  Non-navi Off');
  assert.deepEqual(events.sort(), ['build','build','init','init','shutdown','shutdown',
    ...Object.keys(values)].sort());
  blocked = true;
  rows.check.emit('action');
  await tick();
  app.emit('shutdown');
  await tick();
  assert.equal(events.filter(x => x==='shutdown').length,4);
  assert.equal(events.filter(x => x==='destroy').length,1);
  assert.equal(rows.result.text,'Reading...');

  blocked = false;
  const partial = profile.create((name,instance) => {
    if (instance === 'Main_Instance') throw Error('private');
    return build(name,instance);
  });
  const result = await partial.sample();
  assert.equal(result.Guidance,null);
  assert.equal(result.CarPlayManager.projectedGuidanceActive.value,true);
  assert(!JSON.stringify(result).includes('private'));
  partial.close();
  await assert.rejects(partial.sample(),/Closed/);
  assert.equal(profile.rows({Guidance:null, CarPlayManager:null}).result,
    'Navigation services unavailable');
  const late = [];
  let releases = 0;
  const stalled = profile.create(() => new Promise(resolve => late.push(resolve)), 15);
  assert.deepEqual(await stalled.sample(),{Guidance:null, CarPlayManager:null});
  for (const resolve of late) resolve({shutdown() { releases++; }});
  await tick();
  assert.equal(releases,2);
  console.log('Staged Dashboard read-only manifest, RHMI action, denial, timeout and shutdown passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
