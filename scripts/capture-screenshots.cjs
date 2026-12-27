'use strict';
// Capture the shipped UI and original example, with no DOM or CSS overrides.
// Run the standalone build before this script.
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.join(__dirname,'..');
const out=process.env.BK_SCREENSHOTS||path.join(root,'assets');
(async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1360,height:944},locale:'ja-JP',reducedMotion:'reduce'});
    page.setDefaultTimeout(90000);
    await page.goto(pathToFileURL(path.join(root,'dist','index.html')).href);
    await page.context().setOffline(true);
    await page.locator('#demoButton').click();
    await page.waitForFunction(()=>document.body.dataset.phase==='ready');
    const r=await page.locator('#sourceCanvas').boundingBox();
    await page.mouse.click(r.x+r.width*.5,r.y+r.height*.48);
    await page.waitForFunction(()=>document.body.dataset.phase==='ready' &&
      !document.querySelector('#saveProject').disabled && !document.querySelector('#busy').open);
    const tab=which=>page.locator('[data-mobile-page-target='+which+']').click();
    const capture=async name=>{
      await page.mouse.move(1,1);
      await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      await page.locator('#appToast.show').waitFor({state:'detached'});
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    };
    const seek=async frame=>{
      await page.locator('#seek').evaluate((el,n)=>{
        el.value=String(n);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      },frame);
      await page.waitForFunction(n=>+document.querySelector('#seek').value===n &&
        document.querySelector('#viewer').getAttribute('aria-busy')!=='true',frame);
    };
    await seek(34);
    await tab('framing');
    await capture('screenshot');
    await page.locator('#languageButton').click();
    await capture('screenshot-en');
    await page.locator('#languageButton').click();
    await page.setViewportSize({width:390,height:844});
    await tab('subjects');
    await seek(126);
    await page.waitForFunction(()=>+document.querySelector('#strip').dataset.ready<=6);
    await capture('screenshot-mobile');
    console.log('Captured Spotlight Video from the offline build.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
