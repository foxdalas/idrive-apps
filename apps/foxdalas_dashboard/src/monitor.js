'use strict';

const profile = require('./navigation_profile.js');
const stream = require('./stream.js');

function create(render, open = profile.open, clock = {setTimeout, clearTimeout, now:() => new Date()},
                listen = stream.listen) {
  let session, count = 0, last, previous, command, size;
  const time = () => clock.now().toTimeString().slice(0,8);

  function stop() {
    const s = session;
    if (!s) return;
    session = null;
    clock.clearTimeout(s.next);
    clock.clearTimeout(s.retry);
    if (s.reader) s.reader.close();
    if (s.stream) s.stream.close();
  }

  function connect(s) {
    if (session !== s) return;
    s.stream = listen(text => {
      if (session !== s) return;
      if (text.startsWith('Video ')) s.video = text.slice(6);
      else if (text === 'Listening' || text === 'Subscription failed') s.subscription = text;
      else if (text === 'Service unavailable') {
        s.video = '?';
        s.subscription = 'Unavailable';
        s.retry = clock.setTimeout(()=>connect(s),10000);
      } else {
        command = time() + '  ' + text.split(' ')[0];
        if (/^(Request|Resize) /.test(text)) size = time() + '  ' + text.slice(text.indexOf(' ')+1);
      }
      render();
    });
  }

  async function read(s) {
    let report;
    try {
      if (!s.reader) s.reader = open();
      report = await s.reader.sample();
    } catch (_) {}
    if (session !== s) return;
    const rows = profile.rows(report || {});
    s.source = rows.sourceStatus ? rows.sourceStatus.replace(/^Snapshot  \/  /,'') : 'Unavailable';
    s.flags = rows.result.replace(/^Phone /,'Projected ');
    s.stamp = time() + '  /  #' + (++count);
    const g = report && report.Guidance, c = report && report.CarPlayManager;
    if (g && c && [g.guidingProvider,g.guidanceState,g.visualizationInKombiNonNaviEnabled,
      c.projectedGuidanceActive,c.projectedGuidanceMetadataAvailable].every(x=>x && x.status==='ok')) {
      const state = s.source + '  P' + Number(c.projectedGuidanceActive.value) +
        ' M' + Number(c.projectedGuidanceMetadataAvailable.value) +
        ' N' + Number(g.visualizationInKombiNonNaviEnabled.value);
      if (last && last.state !== state) previous = last;
      last = {state, at:time()};
    }
    s.next = clock.setTimeout(()=>read(s),2000);
    render();
  }

  function start() {
    if (session) return;
    const s = session = {subscription:'Connecting'};
    connect(s);
    read(s);
    render();
  }

  function rows() {
    const s = session || {};
    return {
      sourceStatus:'Navigation  /  ' + (s.source || 'Waiting'),
      flags:s.flags || 'Projected  -  /  Metadata  -  /  Non-navi  -',
      video:'Video  /  ' + (s.video || '-') + '  /  ' + (s.subscription || 'Waiting'),
      command:'Last command  /  ' + (command || '-'),
      size:'Last requested size  /  ' + (size || '-'),
      previous:'Previous  /  ' + (previous ? previous.at + '  ' + previous.state : '-'),
      updated:'Last read  /  ' + (s.stamp || '-')
    };
  }
  return {start, stop, rows};
}
module.exports = {create};
