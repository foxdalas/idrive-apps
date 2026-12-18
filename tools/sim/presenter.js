'use strict';

const {spawn} = require('node:child_process');
const {join} = require('node:path');
const {createInterface} = require('node:readline');

// Atomically commit a matched frame or withdraw it. The model uses logical
// surface IDs only. This is independent of the JS card's SVG implementation.
function presenter(publish, band) {
  const selector = spawn(join(__dirname,'../../build/sim-layers'),[],{stdio:['pipe','pipe','inherit']});
  let serial=0, pending, failed=false, closed=false;
  function clear(frame, reason) {
    publish({...frame,svg:null,status:'Hidden',native:reason});
  }
  function stop() {
    failed=true;
    if (pending && !closed) clear(pending.frame,'Unavailable');
    pending=null;
  }
  selector.on('error',stop);
  selector.on('exit',stop);
  selector.stdin.on('error',stop);
  createInterface({input:selector.stdout}).on('line',line=>{
    const [id,map,cue,x,y,expiry] = line.split(' ').map(Number);
    if (closed || !pending || id!==serial) return;
    const {frame,start} = pending;
    pending=null;
    const status = !map ? 'Hidden' : cue ? 'Guidance' : 'Map';
    if (frame.status!==status || (cue && (x!==band.cx-band.halfWidth || y!==band.cy-band.halfHeight)))
      return clear(frame,'Mismatch');
    if (map && !(performance.now()<expiry)) return clear(frame,'Expired');
    publish({...frame,native:'Matched',latency:(performance.now()-start).toFixed(2)});
  });
  return {
    present(frame,snapshot,stamp,epoch) {
      serial++;
      pending=null;
      if (failed) return clear(frame,'Unavailable');
      if (!snapshot) return clear(frame,'Withdrawn');
      const s=snapshot, a=s.safeArea;
      const fields=[serial,stamp,epoch,s.confirmed===true,s.fresh,s.slotLocked,s.bmwGuiding,s.mapLive,
        s.assistView,s.phoneGuiding,s.turnFresh && s.enabled,s.bandClear,s.sourceCue===false,s.stockCue===false,
        a.x,a.y,a.width,a.height];
      pending={frame,start:performance.now()};
      selector.stdin.write(fields.map(Number).join(' ')+'\n');
    },
    close() { closed=true; pending=null; selector.stdin.end(); }
  };
}
module.exports={presenter};
