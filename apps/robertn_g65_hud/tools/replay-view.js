// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Local playback. Only fixed-width PNG filenames and numeric telemetry
// from this run enter the HTML. Never embed raw log lines.
const fs = require('fs');
const path = require('path');
module.exports = function writePlayer(dir, timeline, reference) {
    if (!timeline.length) return;
    if (reference) {
        const old = JSON.parse(fs.readFileSync(path.join(reference,'timeline.json'),'utf8')).timeline;
        if (old.length!==timeline.length || old.some((r,i)=>r.arrival!==timeline[i].arrival ||
            r.reset!==timeline[i].reset || r.file!==timeline[i].file)) throw Error('Reference timeline does not match');
        const sub = path.join(dir,'reference');
        fs.mkdirSync(sub);
        for (const r of timeline) fs.copyFileSync(path.join(reference,r.file),path.join(sub,r.file));
    }
    const data = timeline.map(r=>[r.arrival,Number(r.reset),r.vehicles]);
    fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>G65 HUD · Road view</title>
<style>body{background:#090f18;color:#eef6ff;font:16px system-ui;margin:6vw auto;padding:0 4vw;max-width:1080px}
header{color:#8bd2ff;letter-spacing:3px}main{display:flex;gap:12px;flex-wrap:wrap;margin:32px 0}
figure{background:radial-gradient(#172942,#101924);border-radius:16px;margin:0;padding:20px;flex:1;min-width:220px}
img{display:block;width:100%;margin:16px auto}button,select{background:#1c3149;color:inherit;border:0;border-radius:10px;padding:12px 19px;font:inherit}
input{width:100%;accent-color:#80d2ff;margin:20px 0}output{display:block;font-variant-numeric:tabular-nums;margin:18px 0}p{color:#afc6db}</style>
<header>G65 HUD　/　030</header><h1>Road view</h1>
<p>Recorded observations only. Playback pauses at a gap. Times are relative to the recording session.</p>
<main>${reference?'<figure>Reference<img id="old" alt="Reference"></figure>':''}
<figure>Current<img id="image" alt="Current"></figure></main>
<output id="info"></output><input type="range" min="0" value="0" id="pos" aria-label="Frame">
<button id="back">−1</button> <button id="play">Play</button> <button id="next">+1</button>
<select id="speed" aria-label="Speed"><option value=".25">¼×</option><option value=".5">½×</option><option selected value="1">1×</option></select>
<script>
const data=${JSON.stringify(data)}, el=id=>document.getElementById(id);
let i=0, timer=null;
el('pos').max=data.length-1;
function stop(){clearTimeout(timer);timer=null;el('play').textContent='Play'}
function show(n){
 i=Math.min(data.length-1,Math.max(0,n));el('pos').value=i;
 const file=String(i).padStart(6,'0')+'.png';
 el('image').src=file;if(el('old'))el('old').src='reference/'+file;
 const [time,gap,cars]=data[i];
 el('info').textContent=(i+1)+' / '+data.length+'　·　'+(time/1000).toFixed(3)+' s　·　Vehicles '+cars+(gap?'　·　Recording gap':'');
}
function advance(){
 if(i===data.length-1)return stop();
 const dt=data[i+1][0]-data[i][0];
 if(data[i+1][1] || dt>=300 || dt<0){stop();el('info').textContent+='　·　Gap ahead. Step forward to continue.';return}
 timer=setTimeout(()=>{show(i+1);advance()},dt/Number(el('speed').value));
}
el('play').onclick=()=>{if(timer!==null)return stop();if(i===data.length-1)show(0);el('play').textContent='Pause';advance()};
el('pos').oninput=e=>{stop();show(Number(e.target.value))};
el('back').onclick=()=>{stop();show(i-1)};el('next').onclick=()=>{stop();show(i+1)};show(0);
</script>`);
};
