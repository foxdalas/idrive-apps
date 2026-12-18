'use strict';

// Optional end-to-end check with a running local simulator, Chrome and playwright-core.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');

async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1360,height:960}});
    const errors = [];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{ if (msg.type()==='error') errors.push(msg.text()); });
    page.setDefaultTimeout(5000);
    await page.goto('http://127.0.0.1:'+Number(process.env.PORT || 8077)+'/');
    const status = text=>page.waitForFunction(t=>document.getElementById('status').textContent===t,text);
    const cue = text=>page.waitForFunction(t=>document.querySelector('#cluster #guidance')?.textContent.includes(t),text);
    await cue('850 m');
    await page.click('#geometry summary');
    await page.waitForSelector('#layout:enabled');
    for (const [name,text,origin] of [
      ['AZV_HIGH','80 px','336, 210'],['AZV_MID','cue fits','416, 120'],
      ['ROAD_WITHOUT_CCM','cue fits','556, 230'],['ROAD_WITH_CCM','64 px','556, 294'],
      ['SPORT_WITHOUT_CCM','too narrow',null],['SPORT_WITH_CCM','too narrow',null]
    ]) {
      await page.selectOption('#layout',name);
      assert((await page.innerText('#fitResult')).includes(text));
      assert.equal(await page.isDisabled('#placement'),!origin);
      assert.equal(await page.isVisible('#cropRect'),!!origin);
      if (origin) {
        await page.selectOption('#placement','nearest');
        assert.equal(await page.innerText('#origin'),origin);
        assert.equal(await page.getAttribute('#fitResult','data-fit'),'yes');
        await page.selectOption('#placement','center');
      }
      await cue('850 m');
      assert.equal(await page.isVisible('#plot-guidance'),text==='cue fits');
      assert.equal(await page.isVisible('#cropPreview image'),!!origin);
      await page.check('#stack');
      await page.click('#zoomSafe');
      const map=await page.locator('#cropPreview image').boundingBox();
      const card=await page.locator('#plot-guidance').boundingBox();
      const area=await page.locator('#safeRect').boundingBox();
      assert(map && card && area && card.y+card.height<=map.y);
      for (const rect of [map,card]) {
        assert(rect.x>=area.x-0.1 && rect.y>=area.y-0.1);
        assert(rect.x+rect.width<=area.x+area.width+0.1);
        assert(rect.y+rect.height<=area.y+area.height+0.1);
      }
      await page.waitForSelector('#mapSource option[value=vector]:enabled',{state:'attached'});
      await page.selectOption('#mapSource','vector');
      const metrics=await page.evaluate(()=>{
        const plot=document.querySelector('#plot').getScreenCTM().a;
        const labels=document.querySelector('#streetLabels');
        const marker=document.querySelector('#vehicleMarker');
        const region=document.querySelector('#studyMap').getBoundingClientRect();
        const nodes=[...labels.querySelectorAll('text'),marker];
        const rects=nodes.map(n=>n.getBoundingClientRect());
        const inside=rects.every(r=>r.left>=region.left+4*plot && r.top>=region.top+4*plot &&
          r.right<=region.right-4*plot && r.bottom<=region.bottom-4*plot);
        const distinct=rects.every((r,i)=>rects.slice(i+1).every(b=>
          r.bottom<=b.top || b.bottom<=r.top || r.right<=b.left || b.right<=r.left));
        return {size:parseFloat(getComputedStyle(labels).fontSize)*labels.getScreenCTM().a/plot,
          height:marker.getBoundingClientRect().height/plot,count:nodes.length,inside,distinct};
      });
      assert(metrics.inside && metrics.distinct && metrics.count===4, name+' '+JSON.stringify(metrics));
      assert(Math.abs(metrics.size-18)<0.01 && Math.abs(metrics.height-54)<0.1);
      await page.selectOption('#mapSource','video');
      assert(await page.isVisible('#cropPreview image'));
      await page.click('#zoomSafe');
      await page.uncheck('#stack');
    }

    await page.check('#stack');
    await page.selectOption('#mapSource','vector');
    for (const codec of ['hevc','h264']) {
      await page.selectOption('#codec',codec);
      await page.locator('#events button').nth(0).click();
      await status('Map only');
      await page.waitForFunction(c=>document.querySelector('#surface image')?.href.baseVal==='/frames/'+c+'/free',codec);
      assert(await page.isVisible('#positionDot'));
      assert.equal(await page.locator('#studyRoute,#routeLine,#vehicleMarker,#plot-guidance').count(),0);
      const pixels=await page.evaluate(async()=>{
        const img=new Image();
        img.src=document.querySelector('#surface image').href.baseVal;
        await img.decode();
        const canvas=document.createElement('canvas');
        canvas.width=1088;canvas.height=480;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(img,0,0);
        const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
        return [pixel(450,384),pixel(450,315)];
      });
      assert(pixels[0][2]>180 && pixels[0][0]<90 && pixels[1][2]<180,JSON.stringify(pixels));
      await page.locator('#events button').nth(1).click();
      await cue('850 m');
      await page.waitForSelector('#studyRoute');
      assert(await page.isVisible('#vehicleMarker'));
    }
    await page.selectOption('#mapSource','video');
    await page.uncheck('#stack');
    await page.click('#geometry summary');
    const shell = await page.locator('#compare').isVisible();
    await page.click('#inspector summary');
    for (const profile of ['phoneNone','phoneCard','phoneNavigation','phoneMap','video','grant','visibility','stock','split','reduced','combined','cluster','latency','saPopup','junction','degraded','permanent','errorImage','takeover','following','compact','compactHidden','lanes','map','metadata','edge','sensor','ready']) {
      await page.selectOption('#profile',profile);
      await page.waitForFunction(value=>last.profile===value,profile);
      const card=['phoneMap','following','compactHidden','edge','ready'].includes(profile);
      await status(['phoneNavigation','map','sensor','metadata','compact','lanes'].includes(profile)?'Map only':card?'Map + guidance':'Layer cleared');
      assert.equal(await page.locator('#surface #guidance').count(),card?1:0);
      if (profile==='following') assert((await page.innerText('#reason')).includes('Actual 28'));
      const expected={split:'Split view',reduced:'Pending',combined:'Split view',
        cluster:'Cluster',latency:'Delayed',takeover:'Takeover',following:'Following'};
      if (expected[profile]) assert.equal(await page.innerText('#assistState'),expected[profile]);
      if (shell && profile==='stock') assert.equal(await page.locator('#map-content').count(),1);
    }
    for (let n=1;n<=18;n++) {
      await page.click('#stepReplay');
      await page.waitForFunction(value=>last.projection?.index===value,n);
      const visible=[5,10,16].includes(n);
      await status(visible?'Map + guidance':'Layer cleared');
      assert.equal(await page.locator('#surface #guidance').count(),visible?1:0);
      if (n===5) {
        await page.selectOption('#profile','grant');
        await status('Layer cleared');
        await page.selectOption('#profile','ready');
        await cue('850 m');
      }
    }
    await page.click('#leaveReplay');
    await cue('850 m');
    if (shell) {
      const slim=page.locator('#right-widget[data-size="slim"]');
      await slim.waitFor();
      for (const view of ['SPORT','TRACK','ROAD']) {
        await page.selectOption('#clusterView',view);
        assert(await page.isChecked('#widgetEnabled'));
        await page.uncheck('#widgetEnabled');
        assert.equal(await page.locator('#right-widget').count(),0);
        await cue('850 m');
        await page.selectOption('#widget','Efficiency');
        assert(await page.isChecked('#widgetEnabled'));
        await slim.waitFor();
        await page.selectOption('#widget','Media');
        assert(!await page.isChecked('#widgetEnabled'));
      }
      await page.selectOption('#panel','3');
      assert.equal(await page.locator('#panelState').innerText(),'Message');
      assert.equal(await page.locator('#right-widget').count(),1);
      await page.selectOption('#panel','5');
      assert.equal(await page.locator('#right-widget').count(),0);
      await page.check('#widgetEnabled');
      await page.selectOption('#clusterView','SPORT');
      assert(!await page.isChecked('#widgetEnabled'));
      await page.click('#resetScene');
      await slim.waitFor();
      assert.equal(await page.inputValue('#clusterView'),'ROAD');
      await page.selectOption('#clusterView','TRACK');
      assert(await page.isChecked('#widgetEnabled'));
      await page.selectOption('#clusterView','ROAD');
      await page.selectOption('#widgetSize','full');
      assert.equal(await slim.count(),0);
      assert.equal(await page.locator('#right-widget').count(),1);
      await page.selectOption('#profile','map');
      await status('Map only');
      await page.selectOption('#widgetSize','compact');
      await slim.waitFor();
      await page.selectOption('#widgetSize','auto');
      assert.equal(await slim.count(),0);
      await page.selectOption('#profile','ready');
      await cue('850 m');
      // Exercise the existing shell with the actual Dashboard surface, including
      // its sensor clearance, without injecting any new widget graphics.
      const checks=await page.evaluate(()=>{
        let count=0;
        const choose=(id,index)=>{
          const field=document.getElementById(id);
          field.selectedIndex=index;
          field.dispatchEvent(new Event('change'));
        };
        for (let t=0;t<document.querySelector('#theme').options.length;t++) {
          choose('theme',t);
          for (let w=1;w<document.querySelector('#widget').options.length;w++) {
            choose('widget',w);
            const panel=document.querySelector('#right-widget[data-size="slim"]').getBoundingClientRect();
            const card=document.querySelector('#surface #guidance').getBoundingClientRect();
            const box=document.querySelector('#cluster').getBoundingClientRect();
            if (panel.width<=0 || panel.left<=card.right || panel.right>box.right ||
                panel.top<box.top || panel.bottom>box.bottom) throw Error('Widget bounds '+t+'/'+w);
            count++;
          }
        }
        choose('theme',3);
        choose('widget',1);
        return count;
      });
      assert.equal(checks,65);
      for (let phase=1;phase<=5;phase++) {
        await page.selectOption('#panel',String(phase));
        if (phase===2) await page.selectOption('#widget','Efficiency');
        assert.equal(await slim.count(),phase===5?1:0);
        assert.equal(await page.locator('#right-widget').count(),[2,4].includes(phase)?0:1);
        await cue('850 m');
      }
      assert.equal(await page.locator('#panelState').innerText(),'Efficiency');
      await page.selectOption('#widget','Media');
      await page.selectOption('#widgetSize','compact');
      await page.locator('#events button').nth(0).click();
      await status('Map only');
      await slim.waitFor();
      await page.locator('#events button').nth(9).click();
      await page.waitForFunction(()=>document.querySelector('#panelState').innerText==='Call');
      assert.equal(await slim.count(),0);
      await page.selectOption('#widget','Journey data');
      await page.locator('#events button').nth(1).click();
      await slim.waitFor();
      assert.equal(await page.locator('#panelState').innerText(),'Journey data');
      assert.equal(await page.locator('#widgetSize').inputValue(),'compact');
      await page.selectOption('#widget','Media');
      console.log('65 widget and theme combinations, lock, free drive, call and restoration passed');
    }
    await page.click('#resetScene');
    await page.click('#inspector summary');
    for (let i=0; i<18; i++) {
      await page.locator('#events button').nth(i).click();
      await page.waitForFunction(n=>document.querySelectorAll('#events button')[n].getAttribute('aria-pressed')==='true',i);
      const visible = [1,2,3,9,17].includes(i);
      const map = [0,10,11].includes(i);
      await status(visible?'Map + guidance':map?'Map only':'Layer cleared');
      assert.equal(await page.locator('#cluster #guidance path').count()>0,visible);
      if (shell) assert.equal(await page.locator('#right-widget[data-size="slim"]').count(),
        [1,2,3,17].includes(i)?1:0);
      if (shell && [4,5,6].includes(i)) assert.equal(await page.locator('#assistance').count(),1);
    }
    await page.selectOption('#codec','hevc');
    await page.waitForFunction(()=>document.querySelector('#surface image')?.href.baseVal.includes('hevc'));
    for (const profile of ['64','root']) {
      await page.selectOption('#inset',profile);
      await status('Map only');
      await page.selectOption('#inset','40');
      await cue('850 m');
    }
    await page.click('#row-layout');
    await page.waitForSelector('#surface #guidance[data-layout="compact"]');
    assert.equal(await page.locator('#surface #guidance text').count(),1);
    await page.click('#row-guidance');
    await status('Map only');
    await page.keyboard.press('Enter');
    await cue('850 m');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#row-palette').innerText.includes('Day'));
    await page.click('#row-sample');
    await cue('140 m');
    assert.equal(await page.locator('#surface #guidance').getAttribute('data-layout'),'compact');
    await page.click('#row-layout');
    await cue('Carrer de Pau');
    await page.click('#row-check');
    await page.waitForFunction(()=>document.querySelector('#result').textContent.includes('passed'));
    await page.click('#pause');
    await page.waitForFunction(()=>document.querySelector('#pause').innerText.includes('Resume'));
    const frame = await page.locator('#frame').innerText();
    await page.waitForTimeout(350);
    assert.equal(frame,await page.locator('#frame').innerText());
    await page.click('#step');
    await page.waitForFunction(old=>document.querySelector('#frame').innerText!==old,frame);
    await page.setViewportSize({width:390,height:844});
    await page.click('#geometry summary');
    await page.selectOption('#layout','AZV_HIGH');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.click('#geometry summary');
    await page.click('#inspector summary');
    await page.click('#stepReplay');
    await status('Layer cleared');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.click('#leaveReplay');
    await page.click('#inspector summary');
    await page.click('#play');
    await page.waitForFunction(()=>document.querySelector('#context').textContent.includes('Route'));
    await page.click('#play');
    // Silently halt updates after one frame, without firing EventSource.onerror.
    await page.reload();
    await cue('850 m');
    await page.click('#geometry summary');
    await page.check('#stack');
    await page.selectOption('#mapSource','vector');
    await page.click('#inspector summary');
    await page.evaluate(()=>{
      stream.addEventListener('message',e=>{
        if (JSON.parse(e.data).profile==='decay') stream.close();
      });
    });
    await page.selectOption('#profile','decay');
    await page.waitForFunction(()=>last?.profile==='decay' && last.svg && document.querySelector('#cluster #lane-arrows'));
    await page.waitForFunction(()=>last?.profile==='decay' && last.status==='Guidance' &&
      !document.querySelector('#cluster #lane-arrows') && document.querySelector('#plot-guidance'));
    await status('Map only');
    assert(await page.isVisible('#studyMap'));
    assert.equal(await page.locator('#plot-guidance').count(),0);
    await status('Layer cleared');
    assert.equal(await page.locator('#studyMap,#cropPreview image,#cluster #guidance').count(),0);
    // An explicit disconnect is immediate and cancels all remaining stages.
    await page.reload();
    await cue('850 m');
    await page.click('#inspector summary');
    await page.selectOption('#profile','decay');
    await page.waitForFunction(()=>last?.profile==='decay' && last.svg && document.querySelector('#cluster #lane-arrows'));
    await page.evaluate(()=>{
      stream.close();
      stream.onerror();
      window.restored=false;
      new MutationObserver(()=>{if (last || document.querySelector('#cropPreview image')) window.restored=true;})
        .observe(document.querySelector('#cluster'),{childList:true,subtree:true});
    });
    await page.waitForTimeout(740);
    assert(await page.evaluate(()=>!window.restored && !last));
    await page.goto(page.url().split('#')[0]+'#SPORT_WITH_CCM');
    await page.waitForSelector('#plot.focused');
    assert(await page.isChecked('#stack'));
    assert.equal(await page.inputValue('#layout'),'SPORT_WITH_CCM');
    assert((await page.innerText('#fitResult')).includes('55.4%'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('Six source layouts, 18 projection steps, 18 events, profiles, codec, RHMI, playback and mobile layout passed');
  } finally { await browser.close(); }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
