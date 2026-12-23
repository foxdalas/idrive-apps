// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const { Canvas } = require('../package/javascript/kit/canvas');
const { Art030, bytes } = require('../package/javascript/art030');
const { layout, context, SOLO } = require('../package/javascript/context030');
const art = new Art030();
// Isolate the reference caches without exporting test hooks to the app.
const file = require.resolve('../package/javascript/context030');
const reference = new Function('require','module',require('fs').readFileSync(file,'utf8') +
    '\nreturn {panelImage,drawRoad,reset(){roadBase=panelCache=undefined;}};'
)(require('module').createRequire(file), {});
function plain(plan) {
    reference.reset();
    const cv = new Canvas(SOLO.w, SOLO.h);
    if (plan.panel) cv.blit(reference.panelImage(art,plan),plan.cameraX,0);
    if (plan.road) {
        const field = new Canvas(SOLO.w-plan.inset,SOLO.h);
        reference.drawRoad(field,art,plan.road,0);
        cv.blit(field,plan.inset,0);
    }
    return bytes(cv);
}
const road = {width:3.6,left:1,right:1,alpha:1,cars:[{kind:'car',x:32,width:1.9,alpha:.65}]};
const retained = [];
function check(plan) {
    const expected = plain(plan);
    for (let i=0;i<2;i++) {
        const image = context(art,plan);
        assert(image.equals(expected), JSON.stringify(plan));
        retained.push([image,expected]);
    }
}
for (const kind of ['curve','passive','single','section','inside','border','tunnel','tollgate']) {
    const panel = {kind,dist:'120',unit:'m',name:'Exit 4',side:'left'};
    for (const phase of [0,.45,1]) {
        check({...layout(road,panel,true),entry:phase,bendAlpha:phase});
    }
    check(layout(null,panel,false));
    check(layout(null,panel,true));
    check(layout(road,{...panel,side:'right',dist:'80'},true));
}
const base = layout(road,null,true);
for (const change of [{},{left:0},{right:0},{alpha:.42},{shift:4},{sides:[-2,2]},{cars:[]}]) {
    check(base);
    check({...base,road:{...base.road,...change}});
}
for (const [image,expected] of retained) assert(image.equals(expected));
