'use strict';

// Trusted recordings only. One independent display snapshot per decoded frame.
const fs = require('fs');
const path = require('path');
const {performance} = require('perf_hooks');
const {spawn} = require('child_process');
const root = path.resolve(__dirname, '../apps/foxdalas_dashboard/src');
const {Dashboard} = require(path.join(root, 'controller'));
const {Display} = require(path.join(root, 'display'));

async function* pictures(stream) {
  // Reuse storage between synchronous compositions, even across arbitrary pipe splits.
  const buffer = Buffer.allocUnsafe(4194304);
  let length = 0, offset = 8;
  for await (const chunk of stream) {
    let pos = 0;
    while (pos < chunk.length) {
      const target = offset + 12;
      if (target > buffer.length) throw Error('Oversized PNG');
      if (length < target) {
        const header = chunk.copy(buffer,length,pos,pos+target-length);
        length += header;
        pos += header;
      }
      if (length < target) continue;
      if (offset === 8 && buffer.toString('hex',0,8) !== '89504e470d0a1a0a')
        throw Error('Invalid PNG stream');
      const end = target + buffer.readUInt32BE(offset);
      if (end > buffer.length) throw Error('Oversized PNG');
      const copied = chunk.copy(buffer,length,pos,pos+end-length);
      pos += copied;
      length += copied;
      if (length < end) continue;
      const done = buffer.toString('ascii',offset+4,offset+8) === 'IEND';
      offset = end;
      if (done) {
        yield buffer.slice(0,end);
        offset = 8;
        length = 0;
      }
    }
  }
  if (length) throw Error('Truncated PNG');
}

async function run(...args) {
  const strict = args[0] === '--observed';
  if (strict) args.shift();
  const [codec, file, timeline, directory] = args;
  if (!['h264','hevc'].includes(codec) || !directory)
    throw Error('Usage: node tools/bench.js [--observed] h264|hevc clip timeline.json new-directory');
  const trace = JSON.parse(fs.readFileSync(timeline,'utf8'));
  const observed = !Array.isArray(trace);
  if (strict && !observed) throw Error('Expected observation trace v1');
  const records = observed ? await require('./observed').verify(trace,file) : trace;
  if (!Array.isArray(records) || !records.length) throw Error('Expected a nonempty timeline');
  fs.mkdirSync(directory);
  let frame = null, now = 0, alarm, count = 0, clears = 0;
  const clock = {
    now:()=>now,
    schedule:(fn,delay)=>(alarm={fn,deadline:now+delay}),
    cancel:()=>{ alarm=null; }
  };
  const display = new Display(new Dashboard(), next=>{
    if (frame && !next) clears++;
    frame = next;
  },clock,200);
  let token = display.connect();
  const cpu = process.cpuUsage(), start = performance.now(), samples = [], outputs = [];
  const child = spawn(process.env.FFMPEG || 'ffmpeg',
    ['-nostdin','-v','error','-xerror','-f',codec,'-i',path.resolve(file),'-vsync','0',
     '-threads','1','-c:v','png','-f','image2pipe','pipe:1'], {stdio:['ignore','pipe','inherit']});
  const exit = new Promise(resolve=>{
    child.once('error',resolve);
    child.once('close',code=>resolve(code === 0 ? null : Error('Decoder failed')));
  });
  try {
    for await (const png of pictures(child.stdout)) {
      const row = records[count];
      if (!row || !Number.isSafeInteger(row.at) || row.at <= now)
        throw Error('Missing or unordered snapshot at frame ' + count);
      now = row.at;
      if (alarm && alarm.deadline <= now) alarm.fn();
      if (row.event === 'resize') token = display.changing(token);
      else if (row.event === 'confirmed') display.confirm(token);
      else if (row.event === 'reconnect') token = display.connect();
      else if (row.event !== undefined) throw Error('Unknown event');
      const before = performance.now();
      display.frame(token,observed ? row.captured : now,Object.assign({},row.state,{png}));
      samples.push(performance.now()-before);
      outputs.push(display.last);
      if (frame) fs.writeFileSync(path.join(directory,count+'.svg'),frame.svg);
      count++;
    }
    const error = await exit;
    if (error) throw error;
    if (count !== records.length) throw Error('Timeline exceeds decoded frame count');
  } finally {
    display.close();
    if (child.exitCode === null) child.kill();
    await exit;
  }
  const elapsed = performance.now()-start, usage = process.cpuUsage(cpu);
  samples.sort((a,b)=>a-b);
  const report = {codec,frames:count,outputs,clears,closed:frame===null,
    wallMs:elapsed,nodeCpuMs:(usage.user+usage.system)/1000,
    composeP95Ms:samples[Math.ceil(count*.95)-1],nodePeakKiB:process.resourceUsage().maxRSS};
  if (observed) report.review = records.map(({at,reason,slots,mapping},i)=>({at,reason,slots,mapping,output:outputs[i]}));
  fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}

run(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
