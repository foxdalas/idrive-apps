'use strict';
// Run only Dashboard modules with the dependency IDs assigned by the linker.
// No SDK, runner or other donor function is executed.
const fs = require('fs');
const assert = require('assert');
const EventEmitter = require('events');
const source = process.argv[2];
const bundle = fs.readFileSync(process.argv[3], 'utf8');
const meta = require(source + '/mgu-app.json');
const modules = {}, cache = {}, rows = {};
let app, reads = 0, closed = 0;
class OnlineApp extends EventEmitter {
  constructor() {
    super();
    app = this;
    this.rhmiApplication = {
      getByName(name) {
        if (!rows[name]) {
          const row = rows[name] = new EventEmitter();
          row.updateResources = async () => {};
          row.getId = () => 1;
          row.setValue = async (index, key, value) => { row.text = value; };
        }
        return rows[name];
      },
      openEntryState: async () => {},
      mapEntryState: async () => {}
    };
  }
  getEntryPoints() {
    return [{getDescription:()=>require(source+'/package/rhmiData/application.json').application.entryPoints[0],
      init:async()=>{}, setAvailability:async value=>assert.strictEqual(value,'ENABLED')}];
  }
  getVisibilityData() {return {reason:'ENTRY_POINT'};}
  async registerActive() {}
  async start() {}
  async initialized() {}
  async destroyBundles() { closed++; }
}
const sdk = {'oap-sdk/src/core/OnlineApp.js': OnlineApp,
  'oap-sdk/src/someip/someipBuilders': {buildTypedProxy: async () => {
    const proxy = {init:async()=>{}, waitUntilAvailable:async()=>{}, shutdown:async()=>{}};
    const values = {guidanceState:2, guidingProvider:1, visualizationInKombiNonNaviEnabled:false,
      projectedGuidanceActive:true, projectedGuidanceMetadataAvailable:true};
    for (const key of Object.keys(values))
      proxy[key] = {getValue:async () => { reads++; return values[key]; }};
    return proxy;
  }}};
meta.modules.forEach((file,i) => {
  const id = 10000+i;
  const body = fs.readFileSync(source+'/'+file,'utf8');
  const key = id+':[function(require,module,exports){\n'+body+'\n},';
  const start = bundle.indexOf(key);
  assert(start >= 0, file);
  const deps = JSON.parse(bundle.slice(start+key.length).split(']')[0]);
  modules[id] = {body,deps};
  for (const name of Object.keys(deps)) {
    if (meta.sdk.includes(name)) {
      assert(deps[name] < 10000 && bundle.includes(deps[name]+':[function'));
      cache[deps[name]] = sdk[name];
    }
  }
});
function load(id) {
  if (cache[id]) return cache[id];
  const m = modules[id];
  const mod = {exports:{}};
  new Function('require','module','exports',m.body)(name=>load(m.deps[name]),mod,mod.exports);
  cache[id] = mod.exports;
  return mod.exports;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function run() {
  assert(bundle.trim().endsWith('},{},[10000]);'));
  load(10000);
  await tick();
  assert.strictEqual(reads,5);
  assert(rows.sourceStatus.text.includes('CAR PLAY'));
  assert(rows.video.text.includes('Subscription failed'));
  assert.strictEqual(Object.keys(rows).length,9);
  app.emit('shutdown');
  await tick();
  assert.strictEqual(closed,1);
  console.log(process.version, rows.heading.text, 'automatic diagnostics passed');
}
run().catch(e=>{if (app) app.emit('shutdown');console.error(e);process.exitCode=1;});
