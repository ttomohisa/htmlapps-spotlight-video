'use strict';
// A route.fulfill mock delivers the entire document in one go. Use a real
// loopback response to exercise the parser with the connection still open.
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs/promises');
const file=name=>path.resolve(__dirname,'../dist',name);
const phone={viewport:{width:414,height:786},hasTouch:true,locale:'ja-JP',reducedMotion:'reduce'};
const engine=process.env.BK_BROWSER||'chromium';

async function withTransfer(browser,html,run,{english=false}={}) {
  const requests=[],errors=[];
  let response,offset=0;
  const server=http.createServer((req,res)=>{
    if (req.url!=='/' || response) { res.writeHead(404).end();return; }
    response=res;
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':html.length,'Cache-Control':'no-store'});
    res.flushHeaders();
  });
  const send=end=>{
    assert.ok(end>offset && end<=html.length);
    const piece=html.subarray(offset,end);
    offset=end;
    if (end===html.length) response.end(piece);
    else response.write(piece);
  };
  const context=await browser.newContext(phone);
  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/';
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('request',r=>{if (/^https?:/.test(r.url())) requests.push(r.url());});
    page.on('pageerror',e=>errors.push(e.message.slice(0,200)));
    page.on('console',e=>{if (e.type()==='error') errors.push(e.text().slice(0,200));});
    // Advance only the wall clock used by the stalled-transfer warning.
    await page.addInitScript(en=>{
      if (en) localStorage.setItem('spotlight-video:language','en');
      const now=Date.now;
      Date.now=()=>now()+(window.stall||0);
    },english);
    const navigation=page.goto(url,{waitUntil:'commit'});
    await new Promise(resolve=>server.once('request',resolve));
    send(Math.min(html.length,70000));
    await navigation;
    try {
      await run(page,send);
    } catch (e) {
      console.error(engine,'at byte',offset,'of',html.length,errors,
        await page.evaluate(()=>document.body?.innerText.slice(0,500)).catch(()=>null));
      throw e;
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[url]);
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
}

async function completed(page) {
  await page.waitForSelector('body[data-assets=ready]');
  assert.ok(await page.locator('#startup').isHidden());
  assert.equal(await page.locator('#assetStream,#embeddedAssets,#self-extract-payload').count(),0);
  assert.equal(await page.locator('#brandName').innerText(),'Spotlight Video');
  assert.ok(await page.locator('.notice-list details').count()>0);
}
async function interactive(page) {
  await page.waitForSelector('body[data-assets=loading]');
  assert.equal(await page.evaluate(()=>document.readyState),'loading');
  assert.equal(await page.locator('#brandName').innerText(),'Spotlight Video');
  assert.equal((await page.locator('#chooseVideo').innerText()).trim(),'動画を選択');
  assert.ok(await page.locator('#startup').isVisible());
  await page.waitForFunction(()=>document.querySelector('#poster').naturalWidth===960);
}
async function stalled(page) {
  await page.evaluate(()=>{window.stall=(window.stall||0)+13000;});
  await page.locator('#startupReload').waitFor();
  assert.ok(await page.locator('#startupReload').isEnabled());
}
async function openEditor(page) {
  await page.waitForSelector('body[data-phase=ready]',{timeout:60000});
  assert.ok(await page.locator('#busy').isHidden());
  assert.ok(await page.locator('#warning').isHidden());
  assert.equal(await page.locator('#seek').getAttribute('max'),'239');
}
async function checkStartup(browser) {
  const html=await fs.readFile(file('index.html'));
  const packed=await fs.readFile(file('index.self-extract.html'));
  const percent=n=>Math.floor(html.length*n/100);
  await withTransfer(browser,html,async(page,send)=>{
    await page.locator('#startupMessage').waitFor();
    assert.equal(await page.locator('#brandName').innerText(),'Spotlight Video');
    assert.ok(await page.locator('#languageButton').isHidden());
    assert.ok(await page.locator('#landing').isHidden());
    await stalled(page);
    send(percent(2));
    await interactive(page);
    await page.setViewportSize({width:320,height:540});
    assert.ok(await page.locator('#startupProgress').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
    await page.setViewportSize(phone.viewport);
    await page.locator('#languageButton').tap();
    assert.match(await page.locator('#startupMessage').innerText(),/video editor/);
    await page.locator('#helpButton').tap();
    assert.ok(await page.locator('#helpDialog [data-i18n=helpStartup]').isVisible());
    await page.locator('#closeHelpButton').tap();
    await page.locator('#languageButton').tap();
    await page.locator('#demoButton').tap();
    await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('サンプル'));
    await page.locator('#stop').tap();
    await page.waitForSelector('body[data-phase=empty]');
    if (engine==='chromium') {
      await page.locator('#videoInput').setInputFiles(path.resolve(__dirname,'../assets/stage-dance.mp4'));
      await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('動画編集'));
    }
    send(percent(8));
    await page.waitForFunction(()=>window.StandaloneAssets.has('avc','simd'));
    assert.ok(!await page.evaluate(()=>StandaloneAssets.has('spotlight','demo')));
    if (engine==='chromium') {
      await openEditor(page);
      assert.equal(await page.locator('#fileName').innerText(),'stage-dance.mp4');
      assert.match(await page.locator('#demoCue').innerText(),/主役/);
      await page.locator('#closeVideo').tap();
    }
    send(percent(26));
    await page.waitForFunction(()=>window.StandaloneAssets.has('spotlight','demo'));
    assert.equal(await page.locator('body').getAttribute('data-phase'),'empty','a cancelled open must stay cancelled');
    await page.locator('#demoButton').tap();
    await openEditor(page);
    assert.equal(await page.evaluate(()=>document.readyState),'loading');
    // A face mask must never silently switch to a method without faces.
    await page.locator('[data-mobile-page-target=framing]').tap();
    await page.locator('#mask').tap();
    await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('準備中'));
    assert.ok(await page.locator('#quickTrack').isHidden());
    await page.evaluate(()=>{window.stall+=13000;});
    await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('時間'));
    await page.locator('#stop').tap();
    await openEditor(page);
    assert.ok(!await page.locator('#mask').isChecked());
    assert.ok(await page.locator('#startupReload').evaluate(el=>el===document.activeElement));
    await page.locator('[data-mobile-page-target=subjects]').tap();
    const canvas=page.locator('#sourceCanvas');
    const r=await canvas.boundingBox();
    await canvas.tap({position:{x:r.width*.50,y:r.height*.48}});
    await page.locator('#quickTrack').waitFor();
    send(percent(80));
    await page.waitForFunction(()=>document.querySelector('#progress').value>.75);
    const received=await page.locator('#startupProgress').evaluate(e=>e.value);
    assert.ok(received>.76 && received<.81,'progress is tied to actual payload bytes');
    await page.locator('#quickTrack').tap();
    await openEditor(page);
    assert.equal(await page.locator('#tracking').inputValue(),'auto');
    assert.ok(await page.locator('#saveProject').isEnabled());
    assert.ok(await page.locator('#appToastAction').isVisible());
    await page.locator('#appToastAction').tap();
    assert.ok(await page.locator('#resultCanvas').isVisible());
    await stalled(page);
    await page.locator('#startupReload').tap();
    await page.locator('#appConfirmCancel').tap();
    assert.ok(await page.locator('#saveProject').isEnabled());
    send(html.length);
    await completed(page);
    assert.ok(await page.locator('#saveProject').isEnabled());
  });
  console.log(engine+' verified streamed startup, early editing, cancellation and stalled transfer recovery');
  // A queued sample must open by itself. Interrupt the transfer later,
  // during a requested mask, and verify that neither the clip nor the
  // recovery action is lost in the hidden Subject tab.
  const interrupted=html.subarray(0,percent(33));
  await withTransfer(browser,interrupted,async(page,send)=>{
    send(percent(10));
    await interactive(page);
    await page.locator('#demoButton').tap();
    await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('サンプル'));
    send(percent(27));
    await openEditor(page);
    assert.equal(await page.evaluate(()=>document.readyState),'loading');
    await page.locator('[data-mobile-page-target=framing]').tap();
    await page.locator('#mask').tap();
    await page.waitForFunction(()=>document.querySelector('#progressTitle').textContent.includes('顔の検出'));
    assert.ok(await page.locator('#quickTrack').isHidden());
    send(interrupted.length);
    await page.locator('#startup.failed #startupReload').waitFor();
    await openEditor(page);
    assert.ok(!await page.locator('#mask').isChecked());
    assert.ok(await page.locator('#startupReload').evaluate(el=>el===document.activeElement));
    assert.ok(await page.locator('#resultCanvas').isVisible());
  });
  console.log(engine+' verified queued sample and an interrupted face mask request');
  await withTransfer(browser,packed,async(page,send)=>{
    send(Math.floor(packed.length*.6));
    await page.waitForFunction(()=>document.querySelector('#startupProgress')?.value>.55);
    assert.match(await page.locator('#startupMessage').innerText(),/Loading/);
    await stalled(page);
    send(packed.length);
    await completed(page);
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
  },{english:true});
  for (const cut of [html.subarray(0,120000),html.subarray(0,percent(12)),packed.subarray(0,240000)]) {
    await withTransfer(browser,cut,async(page,send)=>{
      send(cut.length);
      await page.locator('#startup.failed #startupReload').waitFor();
      assert.match(await page.locator('#startupMessage').innerText(),/読み込めません/);
      if (await page.locator('#landing').isVisible()) {
        assert.ok(await page.locator('#demoButton').isDisabled());
        assert.ok(await page.locator('#chooseVideo').isEnabled());
      }
    });
  }
  console.log(engine+' verified packed progress and recovery for three truncated documents');
}
module.exports=checkStartup;
if (require.main===module) (async()=>{
  const browser=await require('playwright')[engine].launch();
  try { await checkStartup(browser); } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
