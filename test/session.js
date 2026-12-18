'use strict';

const assert = require('assert');
const {Dashboard} = require('../apps/foxdalas_dashboard/src/controller');
const {DisplaySession} = require('../apps/foxdalas_dashboard/src/session');
const state = Object.assign({png:require('fs').readFileSync('build/map.png')}, require('./fixtures/exit.json'));
let now = 100, current, timer;
const clock = {
  now: () => now,
  schedule: (fire, delay) => (timer = {fire, delay}),
  cancel: handle => { assert.strictEqual(timer, handle); timer = null; }
};
const session = new DisplaySession(new Dashboard(), frame => { current = frame; }, clock, 200);
const first = session.connect();
session.update(first, 50, state);
assert(current.guidance && timer.delay === 150);
const old = timer;
session.update(first, 90, Object.assign({}, state, {sourceCue:true}));
old.fire();
assert(current && !current.guidance && timer.delay === 190);
timer.fire();
assert.strictEqual(current, null);
now = 300;
session.update(first, 100, state);
assert.strictEqual(current, null);
session.update(first, 299, state);
assert(current.guidance);
session.update(first, 300, Object.assign({}, state, {assistView:true}));
session.update(first, 299, state);
session.update(first, 300, state);
assert(current === null && timer === null);
const second = session.connect();
session.update(first, 300, state);
assert.strictEqual(current, null);
session.update(second, 300, state);
session.disconnect(first);
assert(current.guidance);
session.disconnect(second);
assert(current === null && timer === null);
const third = session.connect();
session.update(third, 301, state);
session.update(third, 300, state);
assert.strictEqual(current, null);
console.log('Frame expiry, assistance takeover and connection isolation passed');

const initial = session.connect();
session.update(initial, now, state);
const previousTimer = timer;
const narrow = session.changeView(initial);
assert(current === null && timer === null);
const wide = session.changeView(narrow);
session.confirmView(narrow);
session.update(wide, now, state);
assert.strictEqual(current, null);
now += 10;
session.confirmView(wide);
session.update(wide, now - 1, state);
assert.strictEqual(current, null);
session.update(wide, now, state);
previousTimer.fire();
session.update(initial, now, Object.assign({}, state, {assistView:true}));
assert(current.guidance);
assert.strictEqual(session.changeView(initial), null);
const cropped = session.changeView(wide);
session.confirmView(cropped);
session.update(cropped, now, Object.assign({}, state, {
  safeArea:{x:330, y:40, width:428, height:440}
}));
assert(current && !current.guidance);
session.disconnect(cropped);
assert.strictEqual(current, null);
console.log('Rapid layout changes, delayed confirmation, old frames and clipped cues passed');

const routeToken = session.connect();
const common = {source:'test',revision:4,observed:now,expires:now+150};
const route = Object.assign({},common,{active:true,supported:true,next:2,showLanes:true,currentLaneIndex:8});
const maneuver = Object.assign({},common,{index:2,kind:'left',remaining:90,unit:'m',afterRoad:'Gran Via',laneIndex:8});
const lanes = Object.assign({},common,{expires:now+60,forTurn:2,index:8,rows:[{direction:'left',recommended:true}]});
function snapshot(overrides) {
  const guidanceData = Object.assign({route,maneuver,lanes},overrides);
  session.update(routeToken,++now,Object.assign({},state,{guidanceData}));
}
snapshot({});
assert(current.guidance && current.svg.includes('Gran Via') && current.svg.includes('lane-arrows'));
assert.strictEqual(timer.delay,59);
for (const mismatch of [{source:'other'},{revision:3},{index:9},{forTurn:1},{expires:now}]) {
  snapshot({lanes:Object.assign({},lanes,mismatch)});
  assert(current.guidance && !current.svg.includes('lane-arrows'));
}
for (const bad of [{remaining:undefined},{unit:'ft'},{index:1},{revision:3},{observed:now+100}]) {
  snapshot({maneuver:Object.assign({},maneuver,bad)});
  assert(!current.guidance && !current.svg.includes('Exit 12'));
}
for (const bad of [{active:false},{supported:false},{source:''},{expires:now}]) {
  snapshot({route:Object.assign({},route,bad)});
  assert(!current.guidance);
}
snapshot({});
now = lanes.expires;
timer.fire();
assert(current.guidance && current.svg.includes('Gran Via') && !current.svg.includes('lane-arrows'));
assert.strictEqual(timer.delay, maneuver.expires-now);
const previous = timer;
now = maneuver.expires;
timer.fire();
assert(current && !current.guidance && !current.svg.includes('Gran Via'));
assert(timer.delay > 0 && timer.delay < 200);
const staleMapTimer = timer;
previous.fire();
assert.strictEqual(timer,staleMapTimer);
now++;
session.update(routeToken,now,state);
staleMapTimer.fire();
assert(current.guidance);
session.disconnect(routeToken);
console.log('Route revisions, maneuver units, independent lane freshness and expiry passed');

const lane = {directionToFollow:'RIGHT',directionsToFollow:['RIGHT'],otherDirections:[],
  isHighlighted:true,additionalLaneInfo:'NONE'};
const raw = {orderConfirmed:true,highlightsConfirmed:true,currentLaneGuiding:{rows:[{lanes:[lane]}]}};
const {guidance} = require('../apps/foxdalas_dashboard/src/guidance');
const linked = changes=>guidance({route,maneuver,lanes:{...lanes,...raw,...changes}},common.observed);
assert.deepStrictEqual(linked({}).turn.lanes,[{direction:'right',recommended:true}]);
for (const changes of [{orderConfirmed:false},{highlightsConfirmed:null},{currentLaneGuiding:null},
  {currentLaneGuiding:{rows:[{lanes:[lane]},{lanes:[lane]}]}}]) assert(!linked(changes).turn.lanes);
for (const change of [{additionalLaneInfo:'BLOCKED'},{additionalLaneInfo:'BUS'},{otherDirections:['LEFT']},
  {directionsToFollow:['LEFT']},{directionsToFollow:['RIGHT','LEFT']},{isHighlighted:false},
  {directionToFollow:'SLIGHT_RIGHT',directionsToFollow:['SLIGHT_RIGHT']}]) {
  const info=linked({currentLaneGuiding:{rows:[{lanes:[{...lane,...change}]}]}});
  assert(!info.turn.lanes && info.turn.meters===90);
}
const late=session.connect();
function submit() {
  const fresh=item=>({...item,observed:now,expires:now+100});
  session.update(late,now,{...state,guidanceData:{route:fresh(route),maneuver:fresh(maneuver),
    lanes:{...fresh(lanes),...raw,expires:now+30}}});
}
submit();
assert(current.svg.includes('lane-arrows'));
now+=127;
timer.fire();
assert(current && !current.guidance && timer.delay===73);
now+=73;
timer.fire();
assert.strictEqual(current,null);
submit();
now+=201;
timer.fire();
assert.strictEqual(current,null);
session.disconnect(late);
console.log('Single-row projection, ambiguous lanes and skipped deadlines passed');
