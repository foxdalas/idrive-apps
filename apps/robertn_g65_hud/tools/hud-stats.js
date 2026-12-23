// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Run separately on each snapshot. Overlapping exports are common.
// Measure event intervals only. Neither a grant nor a layer notification
// is an optical observation.
const fs = require('fs');
const { valid } = require('../package/javascript/hud_log');

function stats(text) {
    const report = { versions:[], events:0, incomplete:0, grants:0, briefGrants:0,
        interrupted:{}, intervals:{}, road:{}, stalls:0 };
    const open = new Map();
    const add = (group,key) => { group[key]=(group[key]||0)+1; };
    let last, version;
    const reset = () => { report.incomplete+=open.size; open.clear(); };
    for (const line of text.split(/\r?\n/)) {
        const match=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) HUD (\d{1,3}\.\d{1,3}\.\d{1,3}) ([a-z0-9.-]{3,30})$/.exec(line);
        if (!match || !valid(match[3])) continue;
        const now=Date.parse(match[1]), event=match[3];
        if (!Number.isFinite(now)) continue;
        if (now<last || version!==match[2] || event==='app.start') reset();
        last=now;
        version=match[2];
        if (!report.versions.includes(version)) report.versions.push(version);
        report.events++;
        const [type,state]=event.split('.');
        if (type==='road') add(report.road,state);
        if (event==='context.stalled') report.stalls++;
        const end=(key) => {
            const start=open.get(key);
            if (!start) return;
            open.delete(key);
            const ms=now-start.time;
            const r=report.intervals[start.name] || (report.intervals[start.name]={count:0,totalMs:0,maxMs:0});
            r.count++; r.totalMs+=ms; r.maxMs=Math.max(r.maxMs,ms);
            if (start.name==='slot.shown') {
                if (ms<250) report.briefGrants++;
                if (type==='wait') add(report.interrupted,event);
            }
        };
        if (['renderer.disconnected','app.stop','app.failed'].includes(event)) {
            for (const key of open.keys()) end(key);
            continue;
        }
        const target=type==='slot'||type==='wait';
        if (!target && !['turn','context','lanes','marker'].includes(type)) continue;
        const key=target?'slot':type;
        if (open.has(key) && open.get(key).name===event) continue;
        end(key);
        if (event==='slot.shown') report.grants++;
        if (type==='wait'||state==='shown') open.set(key,{time:now,name:event});
    }
    reset();
    return report;
}
if (require.main===module) {
    const file=process.argv[2];
    if (!file || fs.statSync(file).size>2*1024*1024) throw Error('Expected one HUD log up to 2 MiB');
    const report=stats(fs.readFileSync(file,'utf8'));
    console.log(JSON.stringify(report,null,2));
    if (!report.events) process.exitCode=2;
}
module.exports=stats;
