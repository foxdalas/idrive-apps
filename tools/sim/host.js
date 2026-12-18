'use strict';

const {presenter} = require('./presenter');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const app = join(__dirname, '../../apps/foxdalas_dashboard');
const read = file => fs.readFileSync(join(app, file), 'utf8');
const json = file => JSON.parse(read(file));
const actions = ['guidance','palette','sample','check'];
const situations = {
  route: {}, free: {phoneGuiding:false}, car: {}, gap: {},
  assist: {assistView:true}, change: {assistView:true}, stop: {assistView:true},
  warning: {slotLocked:true}, native: {bmwGuiding:true}, call: {},
  stock: {stockCue:true}, reroute: {turnFresh:false}, stale: {fresh:false},
  offline: {}, freeze: {}, resize: {}, down: {}
};

const profiles = {
  ready:{}, stock:{stockMap:true}, video:{video:false}, grant:{granted:false},
  visibility:{visible:false}, map:{maneuver:false}
};

// One isolated instance of the source modules and RHMI components per browser tab.
function createHost(publish, streams) {
  const descriptor = json('package/rhmiData/application.json').application;
  const entry = descriptor.entryPoints[0].uuid;
  const screen = json('package/rhmiData/' + descriptor.uiDescriptions[0].uiDescriptionFilePath);
  const rows = {}, components = {}, modules = {};
  let sdk, opened = false, image = 0, scene = 'route', codec = 'h264';
  let paused = false, inset = 40, rootProfile = false, display, token, last = -1, closed = false;
  let profile = 'ready';
  let pending = 0;
  let received = 0, sent = 0, elapsed = 0, since = performance.now(), fps = 0;
  const now = () => Math.floor(performance.now());
  const clock = {now, schedule:(fn, delay) => setTimeout(fn, delay), cancel:clearTimeout};
  for (const [id, container] of Object.entries(screen.containers)) {
    components[container.name] = {getId:() => Number(id)};
    for (const {name} of Object.values(container.components)) {
      components[name] = Object.assign(new EventEmitter(), {
        setValue:async (row, field, value) => { if (!row && field === 'Text') rows[name] = value; }
      });
    }
  }
  class OnlineApp extends EventEmitter {
    constructor() {
      super();
      sdk = this;
      this.rhmiApplication = {
        getByName:key => components[key],
        mapEntryState:(uuid, home) => {
          if (uuid !== entry || home !== components.DashboardHome) throw Error('Invalid entry');
        },
        openEntryState:uuid => { opened = uuid === entry; }
      };
    }
    start() { this.emit('appStatusProxyReady'); this.emit('entryPointExecute',entry); }
    initialized() {}
    registerActive() {}
    destroyBundles() {}
  }
  const manifest = json('mgu-app.json');
  function load(name) {
    if (name === manifest.sdk[0]) return OnlineApp;
    const file = 'src/' + name.replace(/^\.\//,'');
    if (!manifest.modules.includes(file)) throw Error('Unknown module '+name);
    if (!modules[file]) {
      const mod = modules[file] = {exports:{}};
      vm.runInThisContext('(function(module,require){' + read(file) + '\n})',{filename:file})(mod,load);
    }
    return modules[file].exports;
  }
  const main = load('./dashboard.js');
  const provider = load('./provider.js');
  const output = presenter(publish,load('./map.js').band);
  let sample=null, epoch=1;

  const fixture = require('../../test/fixtures/exit.json');
  function send(frame) {
    const revision = ++pending;
    const snapshot = sample;
    const status = frame ? frame.guidance ? 'Guidance' : 'Map' : 'Hidden';
    // Flush asynchronous RHMI text updates before reporting the transaction.
    setImmediate(() => {
      if (closed || pending !== revision) return;
      const time = performance.now();
      if (time-since >= 1000) {
        fps = Math.round(sent*1000/(time-since));
        sent = 0;
        since = time;
      }
      if (frame) ++sent;
      output.present({scene,codec,profile,paused,inset,opened,rows,status,svg:frame && frame.svg,
        index:image+1,total:streams[codec].length,fps,received,ms:elapsed.toFixed(2)},snapshot,last,epoch);
    });
  }
  display = main.attach(send,clock,650);
  token = display.connect();
  function tick(advance) {
    if (closed || !opened) return;
    if (['offline','down','resize'].includes(scene)) return send(null);
    if (scene === 'freeze') {
      if (display.last === 'Hidden') send(null);
      return;
    }
    const stamp = now();
    if (stamp <= last) return;
    last = stamp;
    const frames = streams[codec];
    if (advance && !paused) image = (image+1)%frames.length;
    const input = {...fixture,...situations[scene],turn:main.currentSample(),png:frames[image],
      safeArea:{x:0,y:inset,width:1088,height:480-inset}};
    if (rootProfile) delete input.sourceCue;
    received++;
    const start = performance.now();
    const link = {stockMap:false,video:true,granted:true,visible:true,maneuver:true,...profiles[profile]};
    const prepared = provider.prepare(link,input);
    sample = {...input,enabled:main.previewSettings().guidance,
      confirmed:link.granted && link.visible && !link.stockMap,
      mapLive:link.video && input.mapLive,turnFresh:link.maneuver && input.turnFresh};
    display.frame(token,stamp,prepared);
    sample = null;
    elapsed = performance.now()-start;
  }
  function command(key, value) {
    if (key === 'scene' && Object.hasOwn(situations,value)) {
      if (scene!==value) ++epoch;
      if (scene === 'resize') display.confirm(token);
      if (scene === 'offline' || scene === 'down') token = display.connect();
      scene = value;
      if (scene === 'offline' || scene === 'down') display.disconnect(token);
      if (scene === 'resize') token = display.changing(token);
    } else if (key === 'profile' && Object.hasOwn(profiles,value)) {
      ++epoch;
      profile = value;
      // Changing adapters invalidates a frozen image as well as an active one.
      if (scene === 'freeze') token = display.connect();
    } else if (key === 'action' && actions.includes(value)) {
      components[value].emit('action');
    } else if (key === 'codec' && Object.hasOwn(streams,value)) {
      ++epoch;
      codec = value;
      image = 0;
    } else if (key === 'inset' && [40,64,'root'].includes(value)) {
      ++epoch;
      rootProfile = value === 'root';
      inset = rootProfile ? 40 : value;
    }
    else if (key === 'pause') paused = !paused;
    else if (key === 'step') { paused = true; image = (image+1)%streams[codec].length; }
    else return false;
    tick(false);
    return true;
  }
  const timer = setInterval(() => tick(true),200);
  setImmediate(() => tick(false));
  return {command, close() { closed = true; output.close(); clearInterval(timer); sdk.emit('shutdown'); }};
}

module.exports = {createHost};
