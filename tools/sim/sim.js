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
const controls = ['guidance','palette','layout','sample','check'];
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
  if (e.target.closest('#gpu') || /INPUT|SELECT/.test(e.target.tagName)||e.metaKey||e.altKey||e.ctrlKey) return;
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

const reasons = {
  ready:'Test video and a linked maneuver are available. Display rules still apply.',
  phoneNone:'No cluster image. Maneuver data alone cannot create a map.',
  phoneCard:'The phone supplies only an instruction card. Dashboard withdraws its map.',
  phoneMap:'A map is available. The added turn still requires independent confirmation of a clear band.',
  phoneNavigation:'The phone may include its own turn. The fixture shows only the map layer and suppresses the Dashboard card.',
  decay:'One frame per cycle. Lanes expire at 200 ms, the turn at 430 ms and the map at 650 ms.',
  edge:'The simulated sensor ends 16 px above the cue. The full clearance fits.',
  sensor:'Only 15 px remain above the cue. The map stays visible without an extra arrow.',
  following:'Synthetic following state. The assistance view is hidden.',
  split:'Split view reported. The scene requests no display. The target screen is unknown.',
  reduced:'Reduced scene requested while the assistance view is hidden.',
  combined:'Split view and reduced scene reported together. Cluster bounds remain unknown.',
  cluster:'Cluster assistance is visible despite a hidden view and no scene request.',
  latency:'Cluster latency exceeded. A hidden view cannot confirm the area is free.',
  takeover:'The following state requests takeover. Dashboard clears even with the assistance view hidden.',
  compact:'ReducedView is visible. Dashboard keeps the map and omits its own turn.',
  compactHidden:'ReducedView is selected but hidden. The extra turn still requires a clear area.',
  lanes:'BMW lane guidance occupies the cue area. Only the map remains.',
  junction:'The simulated junction view occupies the center. Dashboard clears.',
  saPopup:'An assistance popup takes the center even with the assistance scene hidden.',
  degraded:'The cluster reports a degraded scene. Dashboard clears.',
  permanent:'The cluster reports a permanent slot lock. Dashboard clears.',
  errorImage:'A latency warning occupies the center. Dashboard clears.',
  metadata:'The phone reports active guidance without usable maneuver metadata.',
  stock:'BMW owns the map. Dashboard leaves the surface alone.',
  video:'A route exists, but the phone has not supplied a cluster video.',
  grant:'Video is available. The display has not granted Dashboard a surface.',
  visibility:'The slot reports a mapping, but the map area is not visible.',
  map:'Road and lane metadata alone cannot identify a turn or its distance.'
};
el('profile').onchange=()=>input('profile',el('profile').value);
// Local preferences only. The three views are independent of the drive theme.
const hiddenWidgets=new Set();
const preferenceKey=()=>el('clusterView').value+'/'+el('widget').value;
el('widgetPrefs').hidden=!window.cluster;
el('widgetEnabled').onchange=()=>{
  if (el('widgetEnabled').checked) hiddenWidgets.delete(preferenceKey());
  else hiddenWidgets.add(preferenceKey());
  if (last) draw(last);
};
el('clusterView').onchange=el('widgetSize').onchange=el('panel').onchange=()=>last && draw(last);
let replayIndex=0;
function projectionStep(index) {
  pause();
  replayIndex=index;
  input('projection',index);
}
el('stepReplay').onclick=()=>{
  const phase=last && last.projection;
  projectionStep(phase && phase.index<phase.total ? phase.index+1 : 1);
};
el('leaveReplay').onclick=()=>projectionStep(0);
el('resetScene').onclick=()=>{
  projectionStep(0);
  el('profile').value='ready';
  el('panel').value='0';
  el('widgetSize').value='auto';
  el('clusterView').value='ROAD';
  hiddenWidgets.clear();
  input('profile','ready');
  select(1);
};
function frameUrl(data) {
  return '/frames/'+data.codec+'/'+(data.scene==='free'?'free':data.index);
}
function draw(data) {
  const box=el('cluster');
  const [,title,i]=events[current];
  const theme=el('theme').selectedIndex, selection=el('widget').selectedIndex, gap=Number(el('gap').value);
  const hidden=selection>0 && hiddenWidgets.has(preferenceKey());
  const widget=hidden ? 0 : selection;
  const viewName=el('clusterView').selectedOptions[0].text;
  el('widgetEnabled').disabled=!selection;
  el('widgetEnabled').checked=!!selection && !hidden;
  el('widgetLabel').textContent=selection?'Show '+el('widget').value+' in '+viewName:'No widget selected';
  const panelChoice=Number(el('panel').value);
  const forced=i===21 || i===23 || i===22 || i===17;
  const fixedPanel=forced || i===0 || i===20;
  const panel=fixedPanel ? 0 : panelChoice;
  el('panel').disabled=fixedPanel || !window.cluster;
  const size=el('widgetSize').value;
  el('widgetSize').disabled=!window.cluster;
  // Only the local comparison shell can resize a widget. Keep the preference
  // separate from interruptions and never replace a call, list or warning.
  const slim=!!(window.cluster && widget && !forced && (panel===0 || panel===5) &&
    data.svg && (size==='compact' || (size==='auto' && data.status==='Guidance')));
  const phase=data.projection;
  el('leaveReplay').hidden=!phase;
  el('stepReplay').textContent=!phase?'Start replay':phase.index===phase.total?'Replay again':'Next step';
  el('phase').textContent=phase ? phase.index+' / '+phase.total+' · '+phase.title : 'Projection replay';
  el('phaseDetail').textContent=phase ?
    ['View '+phase.generation,phase.status,phase.channel,phase.label].filter(Boolean).join(' · ') :
    'Step through a simulated request, resize, channel failure and recovery.';
  const acc=data.assistanceInfo;
  el('reason').textContent=reasons[data.profile]+(acc ?
    ' Test values (raw) · Desired '+acc.desiredRaw+' · Actual '+acc.actualRaw+' · Step '+acc.gapStep : '');
  el('summary').textContent=el('profile').selectedOptions[0].text+' · '+data.status;
  el('layerState').textContent=data.status;
  el('assistState').textContent=acc ? ({takeover:'Takeover',SPLITSCREEN:'Split view',
    'pending-view':'Pending','cluster-visible':'Cluster','cluster-latency':'Delayed','inactive-view':'Following'}[acc.reason] || 'Unknown') : [14,15,16].includes(i)?'Full view':i===17?'Warning':i===23?'Unknown':[0,20].includes(i)?'Off':'Compact';
  el('panelState').textContent=!window.cluster?'No shell':i===21?'Call':i===23?'Unknown':i===22&&widget===1?'Empty':
    ['','Station list','Locked','Message','Waiting',''][panel] || (hidden?'Hidden in '+viewName:el('widget').value);
  el('occupant').textContent=!window.cluster?'Requires the local G4.1 model.':forced?'This event controls the right panel.':
    hidden?'This view hides the selected widget. Calls and messages still take priority.':
    panel>0 && panel<5?'The selected widget returns when the panel is free.':
    slim?'Compact preview. The selected widget stays on the right.':
    'Only the simulator changes widget size.';
  const stock = data.profile==='stock' && !['stale','down','resize','offline','freeze'].includes(data.scene);
  const key=[current,theme,widget,gap,panel,stock,slim,!!data.svg].join('/');
  if (key!==shellKey) {
    shellKey=key;
    if (window.cluster) {
      // Only the shell is simulated. The application owns the complete inner map surface.
      const content=data.svg ? '<g id="surface"></g>' : stock || (i>=14 && i<=20) || i===22 || i===23 ? null : '';
      box.innerHTML=window.cluster.render(i,stock?3:slim?1:5,gap,theme,false,widget,false,slim?2:0,panel,content,false,true);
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
      picture.setAttributeNS('http://www.w3.org/1999/xlink','href',frameUrl(data));
    else {
      layer.innerHTML=data.svg || '';
      layer.template=template;
    }
  }
  el('status').textContent=({Guidance:'Map + guidance',Map:'Map only',Hidden:'Layer cleared'})[data.status];
}
let preview=()=>{};
// Only remove expired artwork. A late server response cannot restore it.
function retire(data) {
  const now=Date.now();
  if (!data.svg || data.expiresAt>now) return data;
  const empty={...data,status:'Hidden',svg:null,native:'Expired'};
  if (!(data.mapUntil>now) || data.status!=='Guidance') return empty;
  const holder=document.createElement('template');
  holder.innerHTML=data.svg;
  const keepTurn=data.cueUntil>now;
  const expired=holder.content.querySelector(keepTurn?'#lane-arrows':'#guidance');
  if (!expired) return empty;
  expired.remove();
  return {...data,svg:holder.innerHTML,status:keepTurn?'Guidance':'Map',native:'Expired',
    expiresAt:keepTurn?data.cueUntil:data.mapUntil};
}
function accept(data) {
  if (data.scene!==events[current][0]) {
    if (data===last) clear();
    return;
  }
  data=retire(data);
  last=data;
  preview(data);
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
  watchdog=setTimeout(()=>{
    if (last!==data) return;
    if (data.svg) accept(data);
    else clear();
  },data.svg ? Math.max(0,data.expiresAt-Date.now()) : 1000);
}
function clear() {
  clearTimeout(watchdog);
  last=null;
  preview(null);
  shellKey='';
  el('cluster').replaceChildren();
  el('status').textContent='Waiting for signal';
}
stream.addEventListener('ready',e=>{
  session=e.data;
  shellKey='';
  el('link').textContent='Simulator online';
  el('link').className='live';
  if(replayIndex) input('projection',replayIndex);
  if(el('profile').value!=='ready') input('profile',el('profile').value);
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

// Source geometry is a separate diagram. It cannot change the active view.
fetch('/layouts.json').then(response=>response.json()).then(layouts=>{
  const profile=el('layout'), placement=el('placement');
  function box(id,rect) {
    const node=el(id);
    node.style.display=rect?'':'none';
    if (rect) ['x','y','width','height'].forEach((key,i)=>node.setAttribute(key,rect[i]));
  }
  // Mirror the accepted surface without changing the app or inventing a grant.
  const mirror=el('cropPreview'), turn=el('turnPreview'), stack=el('stack');
  const source=el('mapSource');
  let candidate, fixture;
  // This is a separate, authored route fixture. No text is extracted from video.
  function renderStudy(scale,free) {
    const map=fixture.cloneNode(true);
    map.id='studyMap';
    const labels=map.querySelector('#streetLabels');
    // Re-anchor labels in the authored fixture for the narrowest view.
    const roads=labels.querySelectorAll('text');
    roads[1].setAttribute('transform','translate(627 185) rotate(-11)');
    roads[2].setAttribute('text-anchor','middle');
    roads[2].setAttribute('transform','translate(610 355) rotate(65)');
    labels.setAttribute('font-size',18/scale);
    labels.setAttribute('font-family','Liberation Sans, sans-serif');
    labels.setAttribute('letter-spacing',0.6/scale);
    labels.setAttribute('stroke','#0a1a2c');
    labels.setAttribute('stroke-width',3/scale);
    labels.setAttribute('paint-order','stroke');
    const marker=map.querySelector('#vehicleMarker');
    marker.setAttribute('transform','translate(450 384) scale('+(54/(94*scale))+') translate(-450 -384)');
    if (free) {
      marker.remove();
      map.querySelector('#routeLine').remove();
      const dot=map.querySelector('#positionDot');
      dot.removeAttribute('display');
      dot.setAttribute('transform','translate(450 384) scale('+(0.75/scale)+') translate(-450 -384)');
      return map;
    }
    const pulse=document.createElementNS(map.namespaceURI,'path');
    pulse.id='studyRoute';
    pulse.setAttribute('d','M450 337Q450 278 504 266L845 198');
    pulse.setAttribute('stroke','#adf1ff');
    pulse.setAttribute('stroke-width',8);
    pulse.setAttribute('stroke-dasharray','30 70');
    pulse.setAttribute('fill','none');
    labels.before(pulse);
    return map;
  }
  preview=data=>{
    const visible=candidate && data?.svg;
    const cue=visible && candidate.clear && data.status==='Guidance';
    el('cropStatus').textContent=!candidate?'No full-size crop':!visible?'Layer cleared':
      cue?'Map + guidance':data.status==='Guidance'?'Map only · turn outside safe area':'Map only';
    if (!visible) {
      mirror.replaceChildren();
      turn.replaceChildren();
      mirror.template=null;
      return;
    }
    const study=fixture && stack.checked && source.value==='vector';
    const template=(study?candidate.scale:'video')+data.svg.replace(/\/frames\/\w+\/\d+/, '@frame');
    if (mirror.template!==template) {
      mirror.innerHTML=data.svg.replaceAll('id="','id="plot-').replaceAll('url(#','url(#plot-');
      turn.replaceChildren();
      const art=mirror.querySelector('#plot-guidance');
      if (art) turn.append(art);
      if (study) mirror.replaceChildren(renderStudy(candidate.scale,data.scene==='free'));
      mirror.template=template;
    }
    if (study) mirror.querySelector('#studyRoute')?.setAttribute('stroke-dashoffset',-5*(data.index-1));
    else mirror.querySelector('image').setAttributeNS('http://www.w3.org/1999/xlink','href',frameUrl(data));
    turn.style.display=cue?'':'none';
  };
  function update() {
    const layout=layouts[profile.value];
    el('cropOptions').hidden=stack.checked;
    el('renderOptions').hidden=!stack.checked;
    placement.disabled=stack.checked || !layout.nearest;
    candidate=stack.checked?layout.stack:layout[placement.value];
    if (candidate) {
      const xy=candidate.crop.slice(0,2);
      mirror.setAttribute('transform','translate('+xy.join(' ')+') scale('+(candidate.scale || 1)+')');
      turn.setAttribute('transform','translate('+(candidate.cueOrigin || xy).join(' ')+')');
    }
    preview(last);
    const zoom=el('zoomSafe').getAttribute('aria-pressed')==='true';
    const [a,b,w,h]=layout.safe;
    el('plot').classList.toggle('focused',zoom);
    el('plot').setAttribute('viewBox',zoom?[a-12,b-12,w+24,h+24].join(' '):'0 0 '+layout.frame.join(' '));
    box('viewport',layout.view);
    box('safeRect',layout.safe);
    box('cropRect',candidate?.crop);
    box('guardRect',candidate?.guard);
    el('frameSize').textContent=layout.frame.join(' × ');
    el('safeSize').textContent=layout.safe.slice(2).join(' × ')+' at '+layout.safe.slice(0,2).join(', ');
    el('origin').textContent=candidate?candidate.crop.slice(0,2).map(n=>Number(n.toFixed(1))).join(', '):'Unavailable';
    const result=el('fitResult');
    result.dataset.fit=candidate?.clear?'yes':'no';
    if (!candidate) result.textContent='The '+layout.view[2]+' px view is too narrow for the full map at this scale.';
    else if (stack.checked && source.value==='vector') result.textContent=
      'Synthetic route · 18 px labels and a 54 px marker. Scaled video labels would be '+
      (16*candidate.scale).toFixed(1)+' px.';
    else if (stack.checked) result.textContent='Full map at '+(candidate.scale*100).toFixed(1)+
      '% scale. The turn keeps its original size. Check map label readability.';
    else if (candidate.clear) result.textContent='The cue fits with 16 px of clearance on every side.';
    else {
      const [x,y,w,h]=candidate.guard, [a,b,c,d]=layout.safe;
      const miss=[a-x,b-y,x+w-a-c,y+h-b-d];
      result.textContent='The protected cue extends '+miss.map((n,i)=>n>0?n+' px past the '+
        ['left','top','right','bottom'][i]+' edge':'').filter(Boolean).join(' and ')+'.';
    }
  }
  el('zoomSafe').onclick=()=>{
    const button=el('zoomSafe');
    const zoom=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(zoom));
    button.textContent=zoom?'Show full frame':'Inspect safe area';
    update();
  };
  profile.disabled=false;
  source.onchange=stack.onchange=profile.onchange=placement.onchange=update;
  function openStudy() {
    const [name,mode]=location.hash.slice(1).split('/');
    if (mode==='vector' && !fixture) return;
    if (!Object.hasOwn(layouts,name)) return;
    source.value=mode==='vector'?'vector':'video';
    profile.value=name;
    stack.checked=true;
    el('geometry').open=true;
    el('zoomSafe').setAttribute('aria-pressed','true');
    el('zoomSafe').textContent='Show full frame';
    update();
    el('geometry').scrollIntoView({block:'center'});
  }
  update();
  fetch('/fixture.svg').then(response=>{
    if (!response.ok) throw Error('Fixture unavailable');
    return response.text();
  }).then(svg=>{
    const model=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
    if (!model.querySelector('#streetLabels') || !model.querySelector('#vehicleMarker'))
      throw Error('Missing fixture layers');
    fixture=document.importNode(model,true);
    source.querySelector('[value=vector]').disabled=false;
    if (location.hash.endsWith('/vector')) openStudy();
  }).catch(()=>{source.querySelector('[value=vector]').textContent='Vector study unavailable';});
  window.addEventListener('hashchange',openStudy);
  openStudy();
}).catch(()=>{el('fitResult').textContent='Source geometry unavailable.';});

// A read-only view of the last successful macOS test, independent of drive inputs.
{
  const panel=el('gpu'), range=el('gpuIndex'), choice=el('gpuSource');
  let frames, loading=false, revision=0;
  async function renderGpu() {
    const current=++revision, i=Number(range.value)-1, frame=frames[i];
    const image=new Image();
    image.src='/metal-frames/'+frame[choice.value]+'.png';
    try { await image.decode(); }
    catch {
      if (current===revision) {
        el('gpuControls').hidden=true;
        el('gpuMessage').hidden=false;
        el('gpuMessage').textContent='Frame unavailable. Rebuild with make metal-test and reload.';
      }
      return;
    }
    if (current!==revision) return;
    image.id='gpuImage';
    image.alt=frame.reason+' · '+choice.selectedOptions[0].text;
    el('gpuImage').replaceWith(image);
    el('gpuPrev').disabled=i===0;
    el('gpuNext').disabled=i===frames.length-1;
    el('gpuEvent').textContent=frame.reason;
    el('gpuLayer').textContent=choice.value==='output'?frame.layer:'Decoded input';
    el('gpuEmpty').hidden=choice.value!=='output' || frame.layer!=='Cleared';
    el('gpuCount').textContent=(i+1)+' / '+frames.length;
    el('gpuMessage').hidden=true;
    el('gpuControls').hidden=false;
  }
  range.oninput=choice.onchange=renderGpu;
  el('gpuPrev').onclick=()=>{range.stepDown();renderGpu();};
  el('gpuNext').onclick=()=>{range.stepUp();renderGpu();};
  panel.ontoggle=async()=>{
    if (!panel.open || frames || loading) return;
    loading=true;
    try {
      const data=await (await fetch('/metal-review.json')).json();
      if (!Array.isArray(data) || !data.length || !data.every(row=>
        row && ['source','output'].every(key=>/^[0-9a-f]{64}$/.test(row[key])))) throw Error();
      frames=data;
      range.max=frames.length;
      await renderGpu();
    } catch {el('gpuMessage').textContent='No recording available. Run make metal-test on a Mac with Metal.';}
    finally {loading=false;}
  };
  function openGpu() {
    if (location.hash!=='#gpu') return;
    panel.open=true;
    panel.scrollIntoView({block:'start'});
  }
  window.addEventListener('hashchange',openGpu);
  openGpu();
}
