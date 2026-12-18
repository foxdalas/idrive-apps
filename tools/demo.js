'use strict';

// Export the actual compositor output at each checkpoint for the local cluster model.
const fs = require('fs');
const assert = require('assert');
const {Dashboard} = require('../apps/foxdalas_dashboard/src/controller');
const {DisplaySession} = require('../apps/foxdalas_dashboard/src/session');
const state = require('../test/fixtures/exit.json');
const png = fs.readFileSync(process.argv[2] || 'build/map.png');
let time = 0, pending, visible;
const clock = {
  now: () => time,
  schedule: (callback, delay) => (pending = {callback, at:time + delay}),
  cancel: handle => { assert.strictEqual(handle, pending); pending = null; }
};
const session = new DisplaySession(new Dashboard(), frame => { visible = frame; }, clock, 200);
let token = session.connect();
const scenes = [];
const images = [];
const uri = 'data:image/png;base64,' + png.toString('base64');
function send(fields, source = token) {
  session.update(source, ++time, Object.assign({png}, state, fields));
}
function step(title, detail, expected, context) {
  const result = !visible ? 'withdraw' : visible.guidance ? 'cue' : 'map';
  assert.strictEqual(result, expected, title);
  const svg = visible ? visible.svg.replace(uri, '@FRAME@') : '';
  if (svg) assert(svg.includes('@FRAME@'));
  if (!images.includes(svg)) images.push(svg);
  scenes.push({title, detail, context, result, image:images.indexOf(svg)});
}

send({sourceCue:undefined});
step('Checking guidance', 'The map is fresh. Arrow ownership is still unknown.', 'map', 'media');
send({});
step('Motorway exit', 'One cue below the sensor. The full media widget stays in place.', 'cue', 'media');
send({});
step('Station list', 'The right panel changes without moving the maneuver.', 'cue', 'list');
send({assistView:true});
step('Assisted driving', 'Dashboard yields the center to the assistance view.', 'withdraw', 'assist');
const old = token;
token = session.changeView(token);
send({}, old);
step('View change', 'A delayed frame from the previous view is discarded.', 'withdraw', 'media');
session.confirmView(token);
send({safeArea:{x:330,y:40,width:428,height:440}});
step('Limited clearance', 'The available area cannot fit the cue with its margins.', 'map', 'media');
token = session.changeView(token);
session.confirmView(token);
send({});
step('Route restored', 'A fresh frame and confirmed clearance bring the cue back.', 'cue', 'media');
time = pending.at;
pending.callback();
step('Stream timeout', 'Both map and maneuver clear. The vehicle retains its own displays.', 'withdraw', 'media');
session.disconnect(token);
token = session.connect();
send({});
step('Reconnected', 'The new session supplies a complete snapshot.', 'cue', 'media');
fs.writeFileSync('build/demo.json', JSON.stringify({uri, images, scenes}));
console.log('Verified ' + scenes.length + ' Dashboard replay checkpoints');
