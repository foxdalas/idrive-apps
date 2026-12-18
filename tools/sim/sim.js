'use strict';

const el = id => document.getElementById(id);
const events = [
  ['free','Free drive',0], ['route','Route',5], ['car','Lead vehicle',12],
  ['gap','Adjust gap',13], ['assist','Assisted driving',14], ['change','Lane change',15],
  ['stop','Stop & go',16], ['warning','Take over',17], ['native','BMW route',20],
  ['call','Incoming call',21], ['stock','Stock cue',5], ['reroute','Rerouting',5],
  ['resize','Resize',5], ['stale','Stale data',23], ['freeze','Freeze input',5],
  ['offline','Phone lost',22], ['down','Service down',5], ['route','Restored',24]
];
const rowButton = key => el('row-'+key);
const controls = ['guidance','palette','sample','check'];
let session, current=1, selected=0, timer, last, shellKey='', watchdog;
const stream = new EventSource('/events');
let queue = Promise.resolve();
function input(key,value) {
  if (!session) return;
  const id = session;
  queue = queue.then(async () => {
    if (session !== id) return;
    const r = await fetch('/input',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,key,value})});
    if (!r.ok) throw Error('Input rejected');
  }).catch(()=>{el('status').textContent='Input unavailable';});
}
function pause() {
  clearInterval(timer);
  timer=null;
  el('play').textContent='Play drive';
}
function select(index,manual=true) {
  if (manual) pause();
  current=(index+events.length)%events.length;
  input('scene',events[current][0]);
}
function button(parent,title,index) {
  const b=document.createElement('button');
  b.title=title;
  b.setAttribute('aria-label',title);
  b.onclick=()=>select(index);
  el(parent).append(b);
  return b;
}
events.forEach(([,title],i)=>{
  button('progress',title,i);
  button('events',title,i).textContent=title;
});
el('play').onclick=()=>{
  if (timer) return pause();
  select(0);
  el('play').textContent='Pause drive';
  timer=setInterval(()=>{
    if (current===events.length-1) return pause();
    select(current+1,false);
  },2600);
};
el('prev').onclick=()=>select(current-1);
el('next').onclick=()=>select(current+1);
el('full').onclick=()=>document.fullscreenElement ? document.exitFullscreen() : el('screen').requestFullscreen();
el('pause').onclick=()=>input('pause');
el('step').onclick=()=>input('step');
function profile() {
  const value=el('inset').value;
  input('inset',value==='root' ? value : Number(value));
}
el('inset').onchange=profile;
el('codec').onchange=e=>input('codec',e.target.value);

function focusRow(index) {
  selected=(index+controls.length)%controls.length;
  controls.forEach((key,i)=>rowButton(key).classList.toggle('selected',selected===i));
}
controls.forEach((key,i)=>rowButton(key).onclick=()=>{focusRow(i);input('action',key);});
focusRow(0);
document.addEventListener('keydown',e=>{
  if (/INPUT|SELECT/.test(e.target.tagName)||e.metaKey||e.altKey||e.ctrlKey) return;
  if (['ArrowDown','ArrowUp'].includes(e.key)) {
    e.preventDefault();
    focusRow(selected+(e.key==='ArrowDown'?1:-1));
    rowButton(controls[selected]).focus({preventScroll:true});
  } else if (e.key==='Enter' && e.target.tagName!=='BUTTON') rowButton(controls[selected]).click();
  else if (e.key==='ArrowLeft') select(current-1);
  else if (e.key==='ArrowRight') select(current+1);
});
let wheel=0;
el('rhmi').addEventListener('wheel',e=>{
  e.preventDefault();
  wheel+=e.deltaY;
  if (Math.abs(wheel)>=35) {focusRow(selected+Math.sign(wheel));wheel=0;rowButton(controls[selected]).focus({preventScroll:true});}
},{passive:false});

function choices(id,items,index) {
  const select=el(id);
  items.forEach(text=>select.add(new Option(text)));
  select.selectedIndex=index;
  select.onchange=()=>last && draw(last);
}
choices('theme',['Comfort','Sport','Eco Pro','Electric Individual','Hybrid','Electric','Sport Individual','Hybrid Individual','Adaptive','Battery Control','Sport Plus','Hybrid Eco Pro','Hybrid Comfort'],3);
choices('widget',['Empty','Media','Torque and power','G meter','Journey data','Efficiency'],1);
el('gap').oninput=()=>{el('bars').value=el('gap').value;if(last) draw(last);};
if (!window.cluster) {
  el('cluster').classList.add('raw');
  document.querySelector('.controls').style.display='none';
} else el('compare').hidden=false;

function draw(data) {
  const box=el('cluster');
  const [,title,i]=events[current];
  const theme=el('theme').selectedIndex, widget=el('widget').selectedIndex, gap=Number(el('gap').value);
  const key=[current,theme,widget,gap,!!data.svg].join('/');
  if (key!==shellKey) {
    shellKey=key;
    if (window.cluster) {
      // Only the shell is simulated. The application owns the complete inner map surface.
      const content=data.svg ? '<g id="surface"></g>' : i>=14 && i<=23 ? null : '';
      box.innerHTML=window.cluster.render(i,5,gap,theme,false,widget,false,0,0,content,false,true);
    } else box.innerHTML='<div id="surface" style="display:contents"></div>';
    el('context').textContent=(window.cluster?'G4.1':'Map surface')+'   /   '+title;
    el('count').textContent=String(current+1).padStart(2,'0')+' / '+events.length;
    for(const id of ['events','progress']) Array.from(el(id).children).forEach((b,j)=>{
      b.setAttribute('aria-pressed',j===current);
      b.classList.toggle('past',j<current);
    });
  }
  const layer=el('surface');
  if (layer) {
    // Preserve the image element across frames to avoid blinking during PNG loads.
    const picture=layer.querySelector('image');
    const template=data.svg?.replace(/\/frames\/\w+\/\d+/, '@frame');
    if (picture && layer.template===template)
      picture.setAttributeNS('http://www.w3.org/1999/xlink','href','/frames/'+data.codec+'/'+data.index);
    else {
      layer.innerHTML=data.svg || '';
      layer.template=template;
    }
  }
  el('status').textContent=({Guidance:'Map + guidance',Map:'Map only',Hidden:'Layer cleared'})[data.status];
}
function accept(data) {
  if (data.scene!==events[current][0]) return;
  last=data;
  draw(data);
  el('entry').textContent=data.opened?'RHMI · active':'RHMI · starting';
  for (const key of controls) {
    const row=data.rows[key];
    if (!row || row===rowButton(key).dataset.row) continue;
    rowButton(key).dataset.row=row;
    const [label,...values]=row.split(/\s+\/\s+/);
    const value=document.createElement('span');
    value.textContent=values.join(' · ');
    rowButton(key).replaceChildren(label,value);
  }
  el('result').textContent=data.rows.result || '';
  el('pause').textContent=data.paused?'Resume video':'Pause video';
  el('frame').textContent=data.index+' / '+data.total;
  el('rate').textContent=data.fps+' fps';
  el('time').textContent=data.svg ? data.ms+' ms' : '—';
  el('received').textContent=data.received;
  el('native').textContent=data.native;
  el('latency').textContent=data.latency ? data.latency+' ms' : '—';
  clearTimeout(watchdog);
  watchdog=setTimeout(clear,1000);
}
function clear() {
  last=null;
  shellKey='';
  el('cluster').replaceChildren();
  el('status').textContent='Waiting for signal';
}
stream.addEventListener('ready',e=>{
  session=e.data;
  shellKey='';
  el('link').textContent='Simulator online';
  el('link').className='live';
  if(current!==1) input('scene',events[current][0]);
  if (el('codec').value!=='h264') input('codec',el('codec').value);
  if (el('inset').value!=='40') profile();
});
stream.onmessage=e=>accept(JSON.parse(e.data));
stream.addEventListener('invalid',()=>{
  clear();
  pause();
  session=null;
  el('link').className='';
  el('link').textContent='Source error · see terminal';
});
stream.addEventListener('reload',()=>location.reload());
stream.onerror=()=>{
  session=null;
  pause();
  clear();
  el('link').className='';
  el('link').textContent='Reconnecting';
};
