'use strict';

const sdk = require('oap-sdk/src/core/OnlineApp.js');
const OnlineApp = sdk.OnlineApp || sdk.default || sdk;
const Dashboard = require('./controller.js').Dashboard;
const entry = '9dd69532-24c1-43cc-a2c7-bc5f8eeafdea';
const app = new OnlineApp();
const model = new Dashboard();
const profile = require('./navigation_profile.js');
let reader, snapshot, reading = false;
let display = null;

// Bound explicitly by the host. A missing provider keeps the page offline.
function attach(sink, clock, lifetime) {
  if (closed) throw new Error('Dashboard has shut down');
  if (display) display.close();
  const Display = require('./display.js').Display;
  let status;
  display = new Display(model, frame => {
    sink(frame);
    if (mapped && !closed && display.last !== status) {
      status = display.last;
      refresh();
    }
  }, clock, lifetime);
  return display;
}
// The preview provider reads the sample selected on the RHMI page.
function currentSample() {
  return require('./controller.js').examples[model.index];
}
function previewSettings() {
  return Object.assign({}, model.settings);
}
async function readNavigationStatus(proxies, timeoutMs) {
  if (closed) throw new Error('Dashboard has shut down');
  const result = await require('./navigation_status.js').readNavigationStatus(proxies, timeoutMs);
  if (closed) throw new Error('Dashboard has shut down');
  return result;
}
module.exports = {attach, currentSample, previewSettings, readNavigationStatus};
let closed = false;
let pending = false;
let mapped = false;
let updates = Promise.resolve();

function report(error) {
  console.error('Dashboard', error && error.message || 'Operation failed');
}

let home, opening;
function open() {
  if (closed) return;
  if (!mapped) { pending = true; return; }
  if (opening) return opening;
  opening = Promise.resolve().then(async () => {
    if (closed) return;
    try {
      await app.rhmiApplication.openEntryState(entry);
    } catch (error) {
      if (closed || !/INVALID_UUID/.test(String(error && error.message || error))) throw error;
      await app.rhmiApplication.openState(home);
    }
    if (!closed && app.registerHmiVisible) await app.registerHmiVisible();
  }).catch(report).then(() => { opening = null; });
  return opening;
}

async function sampleNavigation() {
  if (reading || closed) return;
  reading = true;
  snapshot = null;
  refresh();
  try {
    if (!reader) reader = profile.open();
    const result = await reader.sample();
    if (!closed && result) snapshot = profile.rows(result);
  } catch (_) {
    snapshot = {result: 'Navigation reader unavailable'};
  } finally {
    reading = false;
    if (!closed) refresh();
  }
}

function refresh() {
  updates = updates.then(async () => {
    if (closed) return;
    const rows = Object.assign({heading: 'Dashboard'}, model.rows());
    if (profile) {
      rows.sourceStatus = 'Navigation snapshot  /  Read only';
      rows.check = 'Read navigation status';
      rows.result = reading ? 'Reading...' : 'No snapshot';
      if (snapshot) Object.assign(rows, snapshot);
    }
    if (display) rows.sourceStatus = 'Display provider  /  ' + (display.last || 'Waiting');
    await Promise.all(Object.keys(rows).map(async key => {
      if (closed) return;
      try {
        await app.rhmiApplication.getByName(key).setValue(0, 'Text', rows[key], 'Text');
      } catch (error) {
        report(error);
      }
    }));
    if (!closed && app.rhmiApplication.flush) await app.rhmiApplication.flush();
  }).catch(report);
  return updates;
}

async function start() {
  app.on('entryPointExecute', id => {
    if (id === entry) Promise.resolve().then(open).catch(report);
  });
  app.on('changeVisibility', data => {
    if (closed || !data) return;
    if (data.visible === false && app.unregisterHmiVisible)
      Promise.resolve().then(() => !closed && app.unregisterHmiVisible()).catch(report);
    if (data.visible === true && data.sourceUuid === entry) open();
  });
  app.on('error', report);
  app.on('shutdown', () => {
    if (closed) return;
    closed = true;
    if (reader) reader.close();
    try {
      if (display) display.close();
    } catch (error) {
      report(error);
    }
    // A shutdown listener takes over bundle cleanup in OnlineApp 24.10.2.
    updates.then(() => app.destroyBundles()).catch(report);
  });
  await app.start();
  if (closed) return;
  const ui = app.rhmiApplication;
  if (!ui) return app.initialized();
  const visibility = app.getVisibilityData && app.getVisibilityData();
  const reason = (visibility && visibility.reason) || app.startReason;
  const foreground = ['ENTRY_POINT', 'BOOKMARK', 'LUM', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'].includes(reason);
  const tile = app.getEntryPoints().find(item => item.getDescription().uuid === entry);
  if (!tile) throw new Error('Dashboard entry point was not supplied');
  await tile.init();
  if (closed) return;
  for (const name of ['guidance', 'palette', 'layout', 'sample', 'check']) {
    ui.getByName(name).on('action', () => {
      if (closed) return;
      if (profile && name === 'check') return sampleNavigation();
      model.action(name);
      refresh();
    });
  }
  home = ui.getByName('DashboardHome');
  if (!home || !Number.isInteger(home.getId())) throw new Error('Missing DashboardHome state');
  await ui.mapEntryState(entry, home);
  if (closed) return;
  await tile.setAvailability('ENABLED');
  if (closed) return;
  if (pending || foreground) await app.registerActive();
  if (closed) return;
  await app.initialized();
  if (closed) return;
  // Initialize the widget models before opening, even on a cold tile launch.
  try {
    await home.updateResources();
  } catch (error) {
    report(error);
  }
  if (closed) return;
  await refresh();
  if (closed) return;
  mapped = true;
  if (pending || foreground) await open();
}

start().catch(report);
