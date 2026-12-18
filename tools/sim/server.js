'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {layouts,compare} = require('./layouts');
const comparison = JSON.stringify(Object.fromEntries(Object.entries(layouts).map(([k,v])=>[k,compare(v)])));
const {createHost} = require('./host');
const root = path.resolve(__dirname,'../..');
const file = name => path.join(root,name);
const port = Number(process.env.PORT || 8077);
const address = '127.0.0.1:'+port;
const local = file('build/cluster.html');
const sessions = new Map();
const routes = {
  '/fixture.svg':['test/fixtures/map.svg','image/svg+xml'],
  '/':['tools/sim/index.html','text/html'], '/sim.js':['tools/sim/sim.js','text/javascript'],
  '/sim.css':['tools/sim/sim.css','text/css'], '/compare':['build/cluster.html','text/html']
};
for (const style of ['Regular','Bold'])
  routes['/'+style+'.ttf'] = ['apps/foxdalas_dashboard/package/fonts/LiberationSans-'+style+'.ttf','font/ttf'];

function decode(codec) {
  const bytes = execFileSync(process.env.FFMPEG || 'ffmpeg',
    ['-v','error','-xerror','-f',codec,'-i',file('build/drive.'+codec),
     '-frames:v','21','-threads','1','-f','image2pipe','-c:v','png','-'],
    {maxBuffer:32*1024*1024});
  const frames = [];
  for (let start=0; start<bytes.length;) {
    let pos = start+8;
    for (;;) {
      const end = pos+12+bytes.readUInt32BE(pos);
      if (end > bytes.length) throw Error('Incomplete PNG');
      const done = bytes.toString('ascii',pos+4,pos+8)==='IEND';
      pos = end;
      if (done) break;
    }
    frames.push(bytes.subarray(start,pos));
    start = pos;
  }
  if (frames.length !== 21) throw Error('Expected twenty guidance frames and a free-drive frame');
  return frames;
}
const streams = {h264:decode('h264'), hevc:decode('hevc')};
// The browser caches the decoded map independently of the changing cue.
const pngs = new Map();
const freeFrames={};
for (const [codec,frames] of Object.entries(streams)) {
  freeFrames[codec]=frames.pop();
  pngs.set('/frames/'+codec+'/free',freeFrames[codec]);
  frames.forEach((frame,i)=>pngs.set('/frames/'+codec+'/'+(i+1),frame));
}
const clients = new Set();
const server = http.createServer((req,res) => {
  const end = (code,body='') => { res.statusCode=code; res.end(body); };
  if (req.headers.host !== address || (req.headers.origin && req.headers.origin !== 'http://'+address))
    return end(403);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if (req.method === 'POST' && req.url === '/input') {
    if (req.headers['content-type'] !== 'application/json' || !(Number(req.headers['content-length'])<=512))
      return end(400);
    let data='';
    req.on('data', chunk => { data+=chunk; });
    req.on('end', () => {
      try {
        const {id,key,value}=JSON.parse(data);
        end(sessions.get(id)?.command(key,value) ? 204 : 400);
      } catch { end(400); }
    });
    return;
  }
  if (req.method !== 'GET') return end(405);
  if (pngs.has(req.url)) {
    res.setHeader('Cache-Control','private, max-age=60');
    res.setHeader('Content-Type','image/png');
    return end(200,pngs.get(req.url));
  }
  if (/^\/metal-frames\/[0-9a-f]{64}\.png$/.test(req.url)) {
    res.setHeader('Content-Type','image/png');
    res.setHeader('Cache-Control','private, max-age=3600, immutable');
    fs.readFile(file('build'+req.url),(error,bytes)=>error?end(404):end(200,bytes));
    return;
  }
  if (req.url === '/metal-review.json') {
    res.setHeader('Content-Type','application/json');
    fs.readFile(file('build/metal-review.json'),(error,bytes)=>end(200,error?'[]':bytes));
    return;
  }
  if (req.url === '/layouts.json') {
    res.setHeader('Content-Type','application/json');
    return end(200,comparison);
  }
  if (req.url === '/events') {
    if (sessions.size >= 8) return end(503);
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const id = randomUUID();
    res.write('event: ready\ndata: '+id+'\n\n');
    let host;
    clients.add(res);
    res.on('close',()=>{sessions.delete(id); clients.delete(res); host?.close();});
    try {
      host = createHost(frame => {
        if (res.writableNeedDrain) return;
        if (frame.svg) frame.svg = frame.svg.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/,
          '/frames/'+frame.codec+'/'+(frame.scene==='free'?'free':frame.index));
        res.write('data: '+JSON.stringify(frame)+'\n\n');
      },streams,freeFrames);
      sessions.set(id,host);
    } catch (error) {
      console.error(error);
      res.write('event: invalid\ndata: build failed\n\n');
    }
    return;
  }
  if (req.url === '/cluster.js') {
    res.setHeader('Content-Type','text/javascript');
    // Reuse the model from the local comparison page without its UI or archived demo.
    const html = fs.existsSync(local) ? fs.readFileSync(local,'utf8') : '';
    const begin = html.indexOf('const A='), endAt = html.indexOf('const demo=',begin);
    if (begin < 0 || endAt <= begin) return end(200,'window.cluster = null;');
    return end(200,'(()=>{'+html.slice(begin,endAt)+'\nwindow.cluster={render,cases};})();');
  }
  if (!Object.hasOwn(routes,req.url)) return end(404);
  const [name,mime] = routes[req.url];
  res.setHeader('Content-Type',mime);
  fs.readFile(file(name),(err,bytes)=>err ? end(404) : end(200,bytes));
});
let reload;
for (const dir of ['apps/foxdalas_dashboard/src','apps/foxdalas_dashboard/package/rhmiData','tools/sim','build']) {
  fs.watch(file(dir),{recursive:dir.endsWith('rhmiData')},(_,name)=>{
    if (dir==='build' && name!=='cluster.html') return;
    clearTimeout(reload);
    reload=setTimeout(()=>{ for (const client of clients) client.write('event: reload\ndata: reload\n\n'); },300);
  });
}
server.listen(port,'127.0.0.1',()=>console.log('Dashboard simulator http://'+address));
