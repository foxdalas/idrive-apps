'use strict';

const fs = require('fs');
const {Dashboard} = require('../apps/foxdalas_dashboard/src/controller.js');

function run(args) {
  const [image, stateFile] = args;
  if (!image || args.length > 2) throw new Error('Usage: node tools/render.js frame.png [state.json]');
  const state = stateFile ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
  if (fs.statSync(image).size > 4194304) throw new Error('PNG exceeds 4 MiB');
  state.png = fs.readFileSync(image);
  const model = new Dashboard();
  if (state.night === false) model.action('palette');
  if (state.guidance === false) model.action('guidance');
  const frame = model.compose(state);
  if (!frame) {
    console.error('Withdraw layer');
    process.exitCode = 2;
    return;
  }
  process.stdout.write(frame.svg);
}

if (require.main === module) {
  try { run(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
