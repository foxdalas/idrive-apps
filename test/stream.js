'use strict';
const assert = require('assert');
const {listen, command, service} = require('../apps/foxdalas_dashboard/src/stream');
const tick = () => new Promise(resolve=>setImmediate(resolve));
const entry = require('../apps/foxdalas_dashboard/package/manifest.json').proxies[service];
assert.deepStrictEqual(entry,{instances:['Main_Instance'],methods:[],attributes:{videoStatus:'r'},
  broadcasts:['streamCommandChanged']});
const config = {renderSize:{horizontalSize:800,verticalSize:480}};
assert.strictEqual(command({resizeStream:{config}}),'Resize 800x480');
assert.strictEqual(command({streamCommand:{stopStream:{dummy:false}}}),'Stop');
assert.strictEqual(command({requestStream:{},stopStream:{}}),'Unknown command');
config.renderSize.horizontalSize = -1;
assert.strictEqual(command({requestStream:{config}}),'Request size unknown');
async function run() {
  let closed = 0, unsubscribed, send, finish;
  const seen = [];
  const proxy = {init:async()=>{},waitUntilAvailable:async()=>{},
    shutdown:async()=>{closed++;},
    streamCommandChanged:{subscribe:async fn=>{send=fn;return 0;},unsubscribe:async id=>{unsubscribed=id;}},
    videoStatus:{getValue:()=>new Promise(resolve=>{finish=resolve;})}};
  const session = listen(v=>seen.push(v),async()=>proxy);
  await tick();
  send({stopStream:{}});
  session.close();
  session.close();
  send({resizeStream:{}});
  finish({streamStatusState:'VALID'});
  await tick();
  assert.deepStrictEqual(seen,['Listening','Stop']);
  assert.strictEqual(unsubscribed,0);
  assert.strictEqual(closed,1);
  const late = listen(v=>seen.push(v),()=>new Promise(resolve=>{finish=resolve;}));
  late.close();
  finish(proxy);
  await tick();
  assert.strictEqual(closed,2);
  listen(v=>seen.push(v),async()=>{throw Error('private');});
  await tick();
  assert.strictEqual(seen.pop(),'Service unavailable');
  console.log('Stream command parsing, cancellation, late proxy and unavailable service passed');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
