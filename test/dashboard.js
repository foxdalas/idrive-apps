'use strict';

const assert = require('assert');
const fs = require('fs');
const EventEmitter = require('events');
const vm = require('vm');
const {execFileSync} = require('child_process');
const root = '../apps/foxdalas_dashboard/';
const {Dashboard, examples} = require(root + 'src/controller');
const map = require(root + 'src/map');
const state = require('./fixtures/exit.json');
const png = fs.readFileSync('build/map.png');
const normal = Object.assign({png}, state);
const model = new Dashboard();
const render = fields => model.compose(Object.assign({}, normal, fields));
const frame = render({});
assert(frame.guidance && frame.svg.includes('Exit 12 · C-31'));
assert(frame.svg.includes('translate(544 106)'));
for (const key of ['fresh', 'mapLive', 'slotLocked', 'bmwGuiding', 'assistView']) {
  for (const value of [undefined, null, !normal[key], 1]) assert.strictEqual(render({[key]:value}), null);
}
for (const key of ['turnFresh', 'phoneGuiding', 'stockCue', 'sourceCue', 'bandClear']) {
  for (const value of [undefined, null, !normal[key]]) assert.strictEqual(render({[key]:value}).guidance, false);
}
// Exercise the real native selector against the SVG renderer at every clearance edge.
function geometryParity() {
  const {cx, cy, halfWidth, halfHeight, gap} = map.band;
  const x = cx - halfWidth, y = cy - halfHeight;
  const w = 2 * halfWidth, h = 2 * halfHeight;
  const input = [], expected = [];
  function probe(area, width, height, visible) {
    input.push([area.x, area.y, area.width, area.height, width, height].join(' '));
    expected.push(visible ? `1 2 ${x} ${y}` : '1 0 0 0');
  }
  const offsets = [-1, 0, 1];
  for (const l of offsets) for (const t of offsets)
    for (const r of offsets) for (const b of offsets) {
      const safeArea = {x:x-gap+l, y:y-gap+t, width:w+2*gap+r-l, height:h+2*gap+b-t};
      const view = render({safeArea});
      assert.strictEqual(view.guidance, l <= 0 && t <= 0 && r >= 0 && b >= 0);
      if (view.guidance) assert(view.svg.includes(`id="guidance" transform="translate(${cx} ${cy})"`));
      probe(safeArea, w, h, view.guidance);
    }
  for (const dw of offsets) for (const dh of offsets)
    probe({x:0, y:0, width:map.width, height:map.height}, w+dw, h+dh, !dw && !dh);
  const actual = execFileSync('build/layers', ['--geometry'], {input:input.join('\n')+'\n', encoding:'utf8'});
  assert.deepStrictEqual(actual.trim().split('\n'), expected);
  console.log(input.length + ' native and JS cue geometry checks passed');
}
geometryParity();

// Simulator guard ends at cluster y=160, or map y=40. Require 16 px of clearance.
const minimum = {x:298, y:42, width:492, height:128};
assert(render({safeArea:minimum}).guidance);
for (const safeArea of [null, undefined, {}, {x:0,y:0,width:1920,height:720},
  {x:0,y:43,width:1088,height:437}, {x:0,y:0,width:1088,height:169},
  {x:299,y:0,width:789,height:480}, {x:0,y:0,width:789,height:480},
  {x:0,y:-1,width:1088,height:480}, {x:0,y:0,width:1088.5,height:480}]) {
  const view = render({safeArea});
  assert(view && !view.guidance && !view.svg.includes('id="guidance"'));
}
for (const turn of examples) assert(render({turn}).guidance);
model.action('layout');
for (const turn of examples) {
  const view=render({turn});
  assert(view.guidance && view.svg.includes('data-layout="compact"'));
  assert(!view.svg.includes(turn.road) && !view.svg.includes('lane-arrows'));
}
assert(!render({stockCue:true}).guidance);
assert(!render({bandClear:false}).guidance);
assert.strictEqual(render({assistView:true}),null);
model.action('layout');
assert.strictEqual(render({}).svg,frame.svg);
for (const meters of [-1, 0.1, NaN, Infinity, '150', 1000000]) {
  assert(!render({turn: {kind:'left', meters}}).guidance);
}
assert(!render({turn:{kind:'constructor', meters:1}}).guidance);
const leftLane = {direction:'left',recommended:true};
const nextLane = {direction:'straight',recommended:false};
const panel = lanes => map.cue({kind:'left',meters:170,lanes},true);
for(const lanes of [[],[nextLane],[leftLane,null],[leftLane,{}],Array(4).fill(leftLane),
    [{direction:'constructor',recommended:true}],[{direction:'right',recommended:1}]]) {
  assert(!panel(lanes).includes('lane-arrows'));
}
for(const lanes of [[leftLane],[leftLane,nextLane],[leftLane,leftLane,nextLane]]) {
  const svg=panel(lanes);
  assert(svg.includes('lane-arrows'));
  assert.strictEqual(svg.split('#79dcff').length-1,lanes.filter(l=>l.recommended).length);
}
const escaped = map.cue({kind:'exit', road:'<a>&', meters:1000}, true);
assert(escaped.includes('&lt;a&gt;&amp;') && escaped.includes('1 km'));
assert(map.cue({kind:'exit',road:'W'.repeat(80), meters:1},true).includes('…'));
const bad = Buffer.from(png);
bad.writeUInt32BE(1920,16);
for (const input of [null, bad, png.slice(0,40), Buffer.alloc(22)]) assert.strictEqual(render({png:input}),null);
let output = '';
for(let i=0;i<128;i++) {
  const view = render({fresh:!!(i&32),bandClear:!!(i&64),mapLive:!!(i&1),phoneGuiding:!!(i&2),bmwGuiding:!!(i&4),
    assistView:!!(i&8),slotLocked:!!(i&16)});
  output += !view ? '-' : view.guidance ? 'T' : 'M';
}
assert.strictEqual(output.repeat(3), execFileSync('build/policy',{encoding:'utf8'}));
model.action('guidance');
assert(!render({}).guidance);
model.action('palette');
assert(render({}).svg.includes('opacity="1"'));

async function lifecycle() {
  const desc = require(root+'package/rhmiData/application.json').application;
  const {containers} = require(root+'package/rhmiData/uiDescriptions/ID7/uiDescription.json');
  const homeId = Number(Object.keys(containers).find(key => containers[key].name === 'DashboardHome'));
  assert(Number.isInteger(homeId));
  const ui = containers[homeId];
  const entry = desc.entryPoints[0].uuid;
  const components = {};
  Object.values(ui.components).forEach(def => {
    const component = new EventEmitter();
    component.setValue = async (row, key, text, type) => {
      assert.deepStrictEqual([row,key,type],[0,'Text','Text']);
      component.text = text;
    };
    components[def.name] = component;
  });
  components[ui.name] = {getId: () => homeId};
  // Both argument forms are supported by the 24.10.2 bundle documented in BENCH.md.
  function mapEntryState(id, state) {
    const resolved = typeof state === 'number' ? state : state.getId();
    assert.deepStrictEqual([id, resolved], [entry, homeId]);
  }
  mapEntryState(entry, components[ui.name]);
  mapEntryState(entry, homeId);
  assert.throws(() => mapEntryState(entry, ui.name), TypeError);
  assert.throws(() => mapEntryState(entry, homeId + 1), assert.AssertionError);
  let app, initialized=false, opened=0, released=0, active=0;
  class OnlineApp extends EventEmitter {
    constructor() {
      super(); app=this;
      this.rhmiApplication = {
        getByName: name => components[name],
        mapEntryState: async (id, component) => {
          assert.strictEqual(component, components[ui.name]);
          mapEntryState(id, component);
        },
        openEntryState: async id => { assert(initialized); assert.strictEqual(id,entry); opened++; }
      };
    }
    async start() {
      this.emit('appStatusProxyReady');
      this.emit('entryPointExecute',entry);
    }
    async registerActive() { active++; }
    async destroyBundles() { released++; }
    async initialized() { initialized=true; }
  }
  const modules = require(root+'mgu-app.json');
  const source = fs.readFileSync('apps/foxdalas_dashboard/'+modules.modules[0], 'utf8');
  const entryModule = {};
  let statusLoads = 0;
  vm.runInNewContext(source,{module:entryModule,require:name => {
    if(name==='./navigation_profile.js') return require(root+'src/navigation_profile');
    if(name==='./navigation_status.js') {
      statusLoads++;
      return require(root+'src/navigation_status');
    }
    if(name==='./display.js') return require(root+'src/display');
    if(name===modules.sdk[0]) return OnlineApp;
    assert.strictEqual(name,'./controller.js');
    return require(root+'src/controller');
  },console});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  await tick();
  assert.strictEqual(opened,1);
  assert.strictEqual(active,1);
  assert.strictEqual(statusLoads,0);
  const read = entryModule.exports.readNavigationStatus;
  const snapshot = await read({},100);
  assert.strictEqual(snapshot.Guidance.guidingProvider.status,'missing');
  assert.strictEqual(statusLoads,1);
  let visible, now=5;
  const provider = entryModule.exports.attach(frame=>{visible=frame;},
    {now:()=>now,schedule:()=>1,cancel:()=>{}},200);
  const sourceToken=provider.connect();
  provider.frame(sourceToken,now,normal);
  assert(visible.guidance);
  assert(components.layout.text.includes('Detailed'));
  components.layout.emit('action');
  await tick();
  provider.frame(sourceToken,++now,normal);
  assert(components.layout.text.includes('Compact') && visible.svg.includes('data-layout="compact"'));
  ['palette','guidance','sample','check'].forEach(name=>components[name].emit('action'));
  await tick();
  assert(components.result.text.includes('passed'));
  assert(components.guidance.text.includes('Off'));
  assert(components.palette.text.includes('Day'));
  assert(components.sample.text.includes('left'));
  assert.strictEqual(entryModule.exports.currentSample().kind,'left');
  assert.strictEqual(entryModule.exports.previewSettings().guidance,false);
  provider.frame(sourceToken,++now,normal);
  assert(visible && !visible.guidance && visible.svg.includes('opacity="1"'));
  const pendingRead = read({},100);
  app.emit('shutdown');
  app.emit('shutdown');
  await assert.rejects(pendingRead,/shut down/);
  await assert.rejects(read({},100),/shut down/);
  await tick();
  assert.strictEqual(released,1);
  assert.strictEqual(visible,null);
  assert.strictEqual(provider.connect(),null);
  assert.throws(()=>entryModule.exports.attach(),/shut down/);
  components.palette.emit('action');
  await tick();
  assert(components.palette.text.includes('Day'));
}
lifecycle().then(()=>console.log('Dashboard renderer, native policy parity and mock RHMI passed'))
  .catch(error=>{console.error(error);process.exitCode=1;});
