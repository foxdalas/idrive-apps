'use strict';

const {replay} = require('./projection');
const {presenter} = require('./presenter');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const app = join(__dirname, '../../apps/foxdalas_dashboard');
const read = file => fs.readFileSync(join(app, file), 'utf8');
const json = file => JSON.parse(read(file));
const rhmi=require('../rhmi_properties.json');
function validateScreen(screen,sdk) {
  if (sdk!==rhmi.sdk) throw Error('Unsupported RHMI property profile for '+sdk);
  for (const container of Object.values(screen.containers)) {
    for (const node of [container,...Object.values(container.components)]) {
      for (const name of Object.keys(node.properties || {})) {
        if (!Object.hasOwn(rhmi.componentProperties,name))
          throw Error('Unknown RHMI property '+name+' on '+node.name);
      }
    }
  }
}
const actions = ['guidance','palette','layout','sample','check'];
const situations = {
  route: {}, free: {phoneGuiding:false}, car: {}, gap: {},
  assist: {assistView:true}, change: {assistView:true}, stop: {assistView:true},
  warning: {slotLocked:true}, native: {bmwGuiding:true}, call: {},
  stock: {stockCue:true}, reroute: {turnFresh:false}, stale: {fresh:false},
  offline: {}, freeze: {}, resize: {}, down: {}
};

function aperture(depth) {
  const pointList=[[0,0],[404,0],[420,depth],[668,depth],[684,0],[1088,0],[1088,480],[0,480]]
    .map(([posX,posY])=>({posX,posY}));
  return {mapLocalPixels:true,streamConfig:{
    renderSize:{horizontalSize:1088,verticalSize:480},
    categoryRect:{left:0,top:0,width:1088,height:480},safeArea:{polygon:{pointList}}
  }};
}

function guidanceData(turn, epoch, observed) {
  const common={epoch,observed,expires:observed+650,source:'carplay',revision:1};
  const rows=turn.lanes==='right' ? [
    {direction:'straight',recommended:false},{direction:'straight',recommended:false},
    {direction:'right',recommended:true}] : turn.lanes;
  return {
    route:{...common,active:true,supported:true,next:1,showLanes:true,currentLaneIndex:0},
    maneuver:{...common,index:1,kind:turn.kind,remaining:turn.meters,unit:'m',afterRoad:turn.road,laneIndex:0},
    lanes:{...common,index:0,forTurn:1,rows}
  };
}

const assistanceProfiles = ['split','reduced','combined','cluster','latency','following','takeover'];
function assistance(profile,epoch,observed) {
  const split=profile==='split' || profile==='combined';
  const reduced=profile==='reduced' || profile==='combined';
  return {epoch,observed,assistViewStatus:{assistViewVisible:split,
    assistViewSize:split?'SPLITSCREEN':'FULLSCREEN',assistViewContent:'AssistView'},
    clusterSA:{epoch,observed,visible:profile==='cluster',latency:profile==='latency'?'Exceeded':'Okay'},
    scene:{displayState:reduced?'DISPLAY_REDUCED':'DO_NOT_DISPLAY',egoVehicle:{accState:{
      accState:'ACTIVE',followingState:profile==='takeover'?'TAKE_OVER_REQUEST':'FOLLOWING',
      desiredDistanceSteps:'THREE_STEPS',desiredDistance:32,actualDistance:28}}}};
}

const middleProfiles = {
  compact:{timeline:'Shown'}, compactHidden:{}, lanes:{lanes:'Shown'},
  junction:{junctionVisible:true}, saPopup:{owner:'SA_Popup'},
  degraded:{latency:'SceneDegraded'}, permanent:{latency:'SlotLockedPermanent'},
  errorImage:{errorImage:true}
};
const contentProfiles = {
  phoneNone:'none', phoneCard:'instruction', phoneMap:'map', phoneNavigation:'navigation'
};
const profiles = {
  ...Object.fromEntries(Object.keys(contentProfiles).map(name=>[name,{}])),
  ...Object.fromEntries(Object.keys(middleProfiles).map(name=>[name,{}])),
  ...Object.fromEntries(assistanceProfiles.map(name=>[name,{}])),
  ready:{}, decay:{}, edge:aperture(42), sensor:aperture(43), metadata:{metadataAvailable:false},
  stock:{stockMap:true}, video:{video:false}, grant:{granted:false},
  visibility:{visible:false}, map:{maneuver:false}
};

// One isolated instance of the source modules and RHMI components per browser tab.
function createHost(publish, streams, freeFrames={}) {
  const descriptor = json('package/rhmiData/application.json').application;
  const entry = descriptor.entryPoints[0].uuid;
  const screen = json('package/rhmiData/' + descriptor.uiDescriptions[0].uiDescriptionFilePath);
  validateScreen(screen,json('package/package.json').dependencies['oap-sdk']);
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
  const inspect=load('./assistance.js').inspect;
  const {Projection} = load('./projection.js');
  let projection = null;
  const output = presenter(publish,load('./map.js').band);
  let sample=null, retained=null, epoch=1;

  const fixture = require('../../test/fixtures/exit.json');
  function send(frame) {
    const revision = ++pending;
    // Timed replacements belong to the original capture, even between ticks.
    const snapshot = sample || (frame && retained?.epoch===epoch ? retained.sample : null);
    const assistanceInfo = sample && sample.assistanceInfo;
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
      output.present({scene,codec,profile,projection,assistanceInfo,paused,inset,opened,rows,status,svg:frame && frame.svg,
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
    if (profile==='decay' && advance && retained?.epoch===epoch && stamp-last<1500) return;
    if (stamp <= last) return;
    last = stamp;
    const frames = streams[codec];
    if (advance && !paused) image = (image+1)%frames.length;
    const input = {...fixture,...situations[scene],turn:main.currentSample(),png:scene==='free'?freeFrames[codec]:frames[image],
      safeArea:{x:0,y:inset,width:1088,height:480-inset}};
    if (rootProfile) delete input.sourceCue;
    received++;
    const start = performance.now();
    const link = {stockMap:false,video:true,granted:true,visible:true,maneuver:input.turnFresh,
      observed:stamp,epoch,guidanceActive:input.phoneGuiding,metadataAvailable:true,...profiles[profile]};
    const kind=contentProfiles[profile];
    if (kind) link.clusterContent={kind,epoch,observed:stamp,confirmed:true};
    if (projection) link.projection=projection;
    if (Object.hasOwn(middleProfiles,profile)) link.middle={
      epoch,observed:stamp,owner:'Navi',timeline:'Hidden',timelineMode:'ReducedView',
      lanes:'Hidden',junctionVisible:false,sa:'Hidden',latency:'SceneNormal',errorImage:false,
      ...middleProfiles[profile]};
    if (assistanceProfiles.includes(profile)) link.assistance=assistance(profile,epoch,stamp);
    const assistanceInfo=link.assistance ? inspect(link) : null;
    input.guidanceData = guidanceData(input.turn,epoch,stamp);
    if (scene==='free') {
      input.guidanceData.route.active=false;
      link.maneuver=false;
      link.metadataAvailable=false;
    }
    if (profile==='decay') {
      input.guidanceData.lanes.expires=stamp+200;
      input.guidanceData.maneuver.expires=stamp+430;
    }
    const prepared = provider.projected(link,input,0,stamp);
    sample = {...input,assistanceInfo,
      sourceCue:kind==='navigation' ? true : input.sourceCue,
      laneLife:input.guidanceData.lanes.expires-stamp,
      cueLife:input.guidanceData.maneuver.expires-stamp,assistView:input.assistView || !!(assistanceInfo && assistanceInfo.withdraw),
      enabled:main.previewSettings().guidance,
      stockCue:input.stockCue || !!(link.middle &&
        (link.middle.timeline !== 'Hidden' || link.middle.lanes !== 'Hidden')),
      confirmed:(!link.middle || (link.middle.owner==='Navi' && link.middle.sa==='Hidden' &&
        link.middle.latency==='SceneNormal' && !link.middle.errorImage && !link.middle.junctionVisible)) &&
        link.granted && link.visible && !link.stockMap && (!projection || projection.eligible),
      bandClear:prepared ? prepared.bandClear : false,
      mapLive:link.video && input.mapLive && kind!=='none' && kind!=='instruction',
      turnFresh:!!(prepared && prepared.guidanceData)};
    retained={epoch,sample};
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
    } else if (key === 'projection') {
      const next = replay(Projection,value);
      if (value !== 0 && !next) return false;
      projection = next;
      ++epoch;
      token = display.connect();
      if (scene === 'resize') token = display.changing(token);
      if (scene === 'offline' || scene === 'down') display.disconnect(token);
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

module.exports = {createHost,validateScreen};
