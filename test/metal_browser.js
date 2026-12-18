'use strict';

const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function run() {
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1250,height:940}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(5000);
    await page.goto('http://127.0.0.1:'+Number(process.env.PORT || 8077)+'/#gpu');
    await page.waitForSelector('#gpuControls');
    const count=n=>page.waitForFunction(value=>document.querySelector('#gpuCount').textContent===value,n+' / 21');
    await count(1);
    assert(await page.isDisabled('#gpuPrev'));
    await page.locator('#gpu').screenshot({path:'build/metal-dashboard.png'});
    for (let i=1;i<=21;i++) {
      if (i!==1) await page.click('#gpuNext');
      await count(i);
      const cleared=[5,6,7,9,11,12,15,18].includes(i);
      assert.equal(await page.isVisible('#gpuEmpty'),cleared);
      const alpha=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');
        const ctx=canvas.getContext('2d');
        ctx.drawImage(document.querySelector('#gpuImage'),0,0);
        return ctx.getImageData(1,1,1,1).data[3];
      });
      assert.equal(alpha,cleared?0:255);
      if (i===6) {
        await page.selectOption('#gpuSource','source');
        await page.waitForFunction(()=>document.querySelector('#gpuLayer').textContent==='Decoded input');
        assert(!(await page.isVisible('#gpuEmpty')));
        await page.selectOption('#gpuSource','output');
        await page.waitForSelector('#gpuEmpty');
      }
    }
    assert(await page.isDisabled('#gpuNext'));
    await page.setViewportSize({width:390,height:844});
    await page.click('#gpuPrev');
    await count(20);
    await page.locator('#gpu').screenshot({path:'build/metal-mobile.png'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.focus('#gpuIndex');
    await page.keyboard.press('ArrowLeft');
    await count(19);
    await page.route('**/metal-review.json',route=>route.fulfill({json:[]}));
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#gpuMessage').textContent.includes('No recording'));
    assert.deepEqual(errors,[]);
    console.log('21 GPU frames, comparison, transparency, mobile, keyboard and empty state passed');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
