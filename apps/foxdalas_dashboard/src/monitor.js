'use strict';

const profile = require('./navigation_profile.js');
const delay = 2000;
const duration = 300000;
const capacity = 20;

function stamp(date) {
  return date.toTimeString().slice(0, 8);
}

function summary(report) {
  const g = report.Guidance || {};
  const c = report.CarPlayManager || {};
  const fields = [g.guidingProvider, g.guidanceState, c.projectedGuidanceActive,
    c.projectedGuidanceMetadataAvailable, g.visualizationInKombiNonNaviEnabled];
  if (!fields.every(field => field && field.status === 'ok')) return 'Incomplete read';
  const flags = fields.slice(2).map((field,i) => 'PMN'[i] + (field.value ? '1' : '0'));
  return fields.slice(0,2).map(field => field.value.replace(/_/g,' ')).concat(flags).join(' ');
}

// Keep only displayed status values in memory. An explicit read is a checkpoint
// even when all five fields match the previous observation.
function create(render, open = profile.open, clock = {setTimeout, clearTimeout, now:() => new Date()},
                listen = require('./stream.js').listen) {
  let auto = false, busy = false, checkpoint = false, reader, next, limit;
  let latest, previous, count = 0, page = 0;
  const history = [];
  let stream, channel, lastCommand;

  function record(line) {
    history.unshift(line);
    if (history.length > capacity) history.pop();
    page = 0;
  }

  function observe(text) {
    if (!auto) return;
    if (text.startsWith('Video ')) channel = text;
    else if (text !== 'Listening' || !lastCommand) lastCommand = text;
    record(stamp(clock.now()) + '  ' + text);
    render();
  }

  function stop() {
    auto = busy = checkpoint = false;
    clock.clearTimeout(next);
    clock.clearTimeout(limit);
    if (stream) stream.close();
    stream = channel = lastCommand = null;
    if (reader) reader.close();
    reader = null;
    previous = null;
  }

  async function read(manual) {
    if (manual) checkpoint = true;
    if (busy) return;
    clock.clearTimeout(next);
    busy = true;
    let active, result;
    try {
      if (!reader) reader = open();
      active = reader;
      result = await active.sample();
    } catch (_) {
      result = null;
    }
    if (reader !== active) return;
    busy = false;
    const time = stamp(clock.now());
    const report = result || {};
    const state = summary(report);
    const rows = profile.rows(report);
    count++;
    latest = {
      sourceStatus: '#' + count + '  ' + time + '  ' +
        (rows.sourceStatus ? rows.sourceStatus.replace(/^Snapshot  \/  /,'') : 'Unavailable'),
      result: rows.result.replace(/^Phone /, 'Projected ')
    };
    if (checkpoint || state !== previous) {
      record('#' + count + ' ' + time + (checkpoint ? ' * ' : '  ') + state);
    }
    checkpoint = false;
    previous = state;
    if (auto) next = clock.setTimeout(() => read(false), delay);
    render();
  }

  function toggle() {
    if (auto) {
      stop();
    } else {
      auto = true;
      previous = null;
      limit = clock.setTimeout(() => { stop(); render(); }, duration);
      stream = listen(observe);
      read(false);
    }
    render();
  }

  function pages() { return Math.max(1, Math.ceil(history.length / 2)); }
  function browse() {
    page = (page + 1) % pages();
    render();
  }
  function rows() {
    return Object.assign({
      sourceStatus: 'Navigation status  /  Read only',
      result: 'No snapshot',
      check: 'Read navigation status',
      monitor: auto ? 'Stop monitoring  /  Auto on' : 'Start monitoring  /  5 min',
      history: 'History  ' + (page + 1) + '/' + pages() + '  /  ' +
        (pages() > 1 ? 'Next page' : 'Newest first'),
      recent: history[page * 2] || 'No readings yet',
      older: history[page * 2 + 1] || 'P Projected  /  M Metadata  /  N Non-navi'
    }, latest, auto ? {
      check: (lastCommand || 'Connecting') + '  /  ' + (channel || 'Video ?') + '  /  Mark'
    } : {}, busy && !auto ? {check:'Reading...'} : {});
  }
  return {rows, stop, toggle, browse, sample:() => { const task = read(true); render(); return task; }};
}
module.exports = {create};
