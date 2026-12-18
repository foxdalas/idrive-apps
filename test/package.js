'use strict';
// Run with node test/package.js [path-to-linked.tgz].
const assert = require('assert');
const {execFileSync} = require('child_process');
const app = '../apps/foxdalas_dashboard/';
const spec = require(app + 'mgu-app.json');
const meta = require(app + 'package/package.json');
const ui = require(app + 'package/rhmiData/application.json').application;
const lock = require(app + 'package/npm-shrinkwrap.json');
assert.strictEqual(spec.version, meta.version);
assert.strictEqual(ui.version, meta.version);
assert.strictEqual(spec.id, meta.name);
assert(meta.files.includes('npm-shrinkwrap.json'));
assert.deepStrictEqual(lock, {name:meta.name, version:meta.version,
  lockfileVersion:1, requires:true, dependencies:{}});
if (process.argv[2]) {
  const file = process.argv[2];
  const list = execFileSync('tar', ['-tzf',file], {encoding:'utf8'}).trim().split('\n');
  for (const name of ['package.json','npm-shrinkwrap.json','manifest.json','permissions.json',
    meta.main,'javascript/runnerConfig.json','javascript/app.js','rhmiData/application.json'])
    assert.strictEqual(list.filter(f=>f===name).length, 1, name);
  const read = name => JSON.parse(execFileSync('tar',['-xOzf',file,name], {encoding:'utf8'}));
  assert.deepStrictEqual(read('npm-shrinkwrap.json'),lock);
  assert.strictEqual(read('package.json').version,lock.version);
  assert.strictEqual(read('package.json').name,lock.name);
}
console.log('Dashboard ' + spec.version + ' dependency metadata OK');

const base = __dirname + '/' + app + 'package/rhmiData/uiDescriptions/ID7/';
const screen = require(base+'uiDescription.json');
const xml = require('fs').readFileSync(base+'application.xml','utf8');
const nodes = screen.containers['1'].components;
assert.deepStrictEqual(Object.keys(screen.containers),['1']);
assert.strictEqual(Object.keys(nodes).length,8);
assert.strictEqual(nodes[10].type,'title');
assert(!xml.includes('type="button"'));
assert.strictEqual((xml.match(/<component /g)||[]).length,8);
for (let id=11;id<=17;id++) {
  assert.strictEqual(nodes[id].type,'label');
  assert.strictEqual(nodes[id].properties.Focusable.value,0);
  assert(xml.includes('<component id="'+id+'" type="label" widget="LT_Label_1Row">'));
}
console.log('One state, seven read-only rows and no buttons');
