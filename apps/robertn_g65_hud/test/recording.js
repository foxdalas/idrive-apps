// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const fs=require('fs');
const vm=require('vm');
const html=fs.readFileSync(require.resolve('../tools/check-recording.html'),'utf8');
const sandbox={document:{getElementById:()=>({addEventListener(){}})}};
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],sandbox);
const batch='G65 road16 ';
const frame='1,0,0,0,1,360,10,-1,-1,-1,-1,-1,-1,0,0,0,0,0,0,1,2,1,2,2400,10,180,-10001,0';
const result=sandbox.analyze(new Map([
    [0,batch+'2,50,0,1;4,100,0,2\nG65 curve16 100000,100001,99999\nG65 curve16 -1,-4,-5'],
    [1,batch+frame]
]));
assert.strictEqual(result.frames,3);
assert.strictEqual(result.cars,1);
assert.strictEqual(result.live,1);
assert.strictEqual(result.gaps,1);
assert.strictEqual(result.snapshots,2);
assert.strictEqual(result.feeds[0].zero,1);
assert.strictEqual(result.feeds[1].pos,1);
assert.strictEqual(result.feeds[2].neg,1);
assert.strictEqual(result.feeds[2].errors[5],1);
const bad=sandbox.analyze(new Map([[0,'G65 curve16 -6,0,1\nG65 road16 1,0,0,0']]));
assert.strictEqual(bad.bad,2);
assert.strictEqual(bad.frames+bad.snapshots,0);
console.log('PASS recording diagnostics, rotated logs, gaps and signed geometry samples');
