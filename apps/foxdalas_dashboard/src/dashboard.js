'use strict';

const sdk = require('oap-sdk/src/core/OnlineApp.js');
const OnlineApp = sdk.OnlineApp || sdk.default || sdk;
const Dashboard = require('./controller.js').Dashboard;
const entry = '9dd69532-24c1-43cc-a2c7-bc5f8eeafdea';
const app = new OnlineApp();
const model = new Dashboard();
let closed = false;
let pending = false;
let mapped = false;
let updates = Promise.resolve();

function report(error) {
  console.error('Dashboard', error && error.message || 'Operation failed');
}

function open() {
  if (!closed && mapped) return app.rhmiApplication.openEntryState(entry);
  pending = true;
}

function refresh() {
  updates = updates.then(async () => {
    if (closed) return;
    const rows = model.rows();
    for (const key of Object.keys(rows)) {
      if (closed) return;
      await app.rhmiApplication.getByName(key).setValue(0, 'Text', rows[key], 'Text');
    }
  }).catch(report);
  return updates;
}

async function start() {
  app.on('entryPointExecute', id => {
    if (id === entry) Promise.resolve().then(open).catch(report);
  });
  app.on('appStatusProxyReady', () => Promise.resolve().then(() => app.registerActive()).catch(report));
  app.on('shutdown', () => { closed = true; });
  await app.start();
  if (closed) return;
  const ui = app.rhmiApplication;
  if (!ui) throw new Error('ID7 RHMI unavailable');
  for (const name of ['guidance', 'palette', 'sample', 'check']) {
    ui.getByName(name).on('action', () => {
      if (closed) return;
      model.action(name);
      refresh();
    });
  }
  await ui.mapEntryState(entry, 'DashboardHome');
  await refresh();
  if (closed) return;
  mapped = true;
  await app.initialized();
  if (pending || ['ENTRY_POINT', 'BOOKMARK', 'LUM'].includes(app.startReason)) await open();
}

start().catch(report);
