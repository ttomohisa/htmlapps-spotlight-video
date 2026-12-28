'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const config=require('../app.config.json');
const fs=require('node:fs');
const license=fs.readFileSync(path.resolve(__dirname,'../LICENSE'),'utf8').trim();
const repositoryUrl='https://github.com/'+config.repository.owner+'/'+config.repository.name;

async function checkShell(page){
  assert.equal(await page.locator('meta[name=theme-color]').getAttribute('content'),'#f5f5f2');
  assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).getPropertyValue('--accent').trim().toLowerCase()),'#16624f');
  assert.equal(await page.locator('header #versionBadge, header .version-badge, #guaranteesTitle').count(),0);
  assert.equal(await page.locator('footer #footerVersion').textContent(),'v'+config.version);
  assert.match(await page.locator('footer').textContent(),/MIT License/);
  assert.equal(await page.locator('footer #footerRepo').getAttribute('href'),repositoryUrl);
  assert.equal(await page.locator('footer #footerRepo').getAttribute('rel'),'noopener noreferrer');
}

async function checkHelp(page,language){
  const help=page.locator('#helpDialog'),openButton=page.locator('#helpButton');
  await openButton.focus();
  await page.keyboard.press('Enter');
  await help.waitFor({state:'visible',timeout:5000});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');
  assert.equal(await help.locator('select, [data-bk-action=language]').count(),0);
  assert.equal(await help.locator('.dialog-body > :first-child').getAttribute('data-i18n'),'helpBasicsTitle');
  assert.match(await help.locator('[data-i18n=helpPurpose]').innerText(),language==='ja'?/全景と主役のアップ/:/full scene alongside a close-up/);
  assert.ok(await help.locator('[data-i18n="helpPrivacyBody"]').isVisible());
  assert.equal(await page.locator('main [data-i18n="buildInfo"]').count(),0);
  const about=help.locator('.dialog-body > details.help-build-info:last-child');
  const summary=about.locator(':scope > summary');
  assert.equal(await summary.locator('[data-i18n="buildInfo"]').textContent(),language==='ja'?'アプリ情報':'About this app');
  assert.equal(await summary.locator('svg.about-icon').count(),1);
  assert.ok(!(await about.locator('#buildVersion').isVisible()));
  await summary.press('Enter');
  assert.ok(await help.isVisible(),'keyboard activation inside Help must not dismiss it');
  assert.equal(await about.locator('#buildVersion').textContent(),config.version);
  assert.ok(await about.locator('#buildVersion').isVisible());
  assert.equal(await about.locator('#appLicense').textContent(),'MIT License');
  const built=await page.evaluate(()=>window.StandaloneAssets.manifest.generatedAtUtc);
  assert.equal(await about.locator('#builtAt').textContent(),built.slice(0,16).replace('T',' ')+' UTC');
  assert.equal(await about.locator('#thirdParty').isVisible(),await page.evaluate(()=>window.StandaloneAssets.manifest.dependencies.length>0));
  const disclosure=about.locator('.license-details > summary').first();
  await disclosure.press('Space');
  const licenseText=about.locator('#appLicenseText');
  assert.ok(await licenseText.isVisible());
  assert.equal((await licenseText.textContent()).trim(),license);
  const body=help.locator('.dialog-body');
  // WebKit can restore the focused summary's scroll position on the first
  // paint after Space. Scroll the expanded content, then check the next paint.
  await body.evaluate(async e=>{
    const painted=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    await painted();
    e.scrollTo({top:e.scrollHeight,behavior:'instant'});
    await painted();
  });
  assert.ok(await body.evaluate(e=>e.scrollWidth<=e.clientWidth));
  assert.ok(await body.evaluate(e=>/^(auto|scroll)$/.test(getComputedStyle(e).overflowY)
    && Math.abs(e.scrollHeight-e.clientHeight-e.scrollTop)<=1),'Help must scroll to the bottom');
  await licenseText.evaluate(e=>e.scrollIntoView({block:"end",behavior:"instant"}));
  assert.ok(await licenseText.evaluate(e=>{
    const box=e.closest('.dialog-body').getBoundingClientRect();
    const bottom=e.getBoundingClientRect().bottom;
    return bottom>Math.max(0,box.top) && bottom<=Math.min(innerHeight,box.bottom)+1;
  }),'Last line of the license must be visible in Help');
  assert.ok(await page.locator('#closeHelpButton').evaluate(e=>e.getBoundingClientRect().top>=0));
  await page.keyboard.press('Escape');
  await help.waitFor({state:'hidden',timeout:5000});
  assert.ok(await openButton.evaluate(e=>document.activeElement===e));
  assert.notEqual(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');
  await openButton.click();
  assert.ok(!(await about.locator('#buildVersion').isVisible()));
  await page.locator('#closeHelpButton').click();
  await help.waitFor({state:'hidden',timeout:5000});
  await openButton.click();
  await page.mouse.click(2,2);
  await help.waitFor({state:'hidden',timeout:5000});
}


async function inBounds(page,selectors){
  const issues=await page.evaluate(selector=>{
    const issues=[];
    for(const el of document.querySelectorAll(selector)){
      if(!el.getClientRects().length) continue;
      const r=el.getBoundingClientRect();
      if(r.left< -1 || r.right>innerWidth+1 || !r.width || !r.height)
        issues.push([el.id||el.className,r.left,r.right]);
    }
    if(document.documentElement.scrollWidth>innerWidth+1) issues.push(['overflow',innerWidth,document.documentElement.scrollWidth]);
    return issues;
  },selectors);
  assert.deepEqual(issues,[]);
}
// Check the rendered shell, including app overrides loaded after the
// Browser Kitty template. Checking custom properties alone misses a white
// background or a second font rule applied directly to the header.
async function checkHeader(page) {
  const header=await page.evaluate(()=>{
    const style=sel=>getComputedStyle(document.querySelector(sel));
    const box=sel=>document.querySelector(sel).getBoundingClientRect();
    const swatch=document.createElement('span');
    swatch.style.backgroundColor='color-mix(in srgb, #f5f5f2 92%, transparent)';
    document.body.append(swatch);
    const expected=getComputedStyle(swatch).backgroundColor;
    swatch.remove();
    const brand=style('.brand-name'),icon=style('.brand-mark');
    return {
      small:matchMedia('(max-width:520px)').matches,
      compact:matchMedia('(max-width:680px), (pointer:coarse)').matches,
      available:document.documentElement.clientWidth,
      inner:box('.header-inner').width,
      palette:[style('body').backgroundColor,brand.color,style('header').backgroundColor],
      expected,
      title:[brand.fontSize,brand.fontWeight],
      mark:[icon.width,icon.height,icon.borderRadius],
      gap:style('[data-bk-actions]').columnGap,
      controls:[...document.querySelectorAll('header [data-bk-action]')].map(el=>{
        const {width,height}=el.getBoundingClientRect();
        return [el.dataset.bkAction,width,height];
      })
    };
  });
  assert.deepEqual(header.palette,['rgb(245, 245, 242)','rgb(32, 33, 31)',header.expected]);
  assert.equal(header.inner,Math.min(1180,header.available));
  assert.deepEqual(header.title,[header.small?'15px':'17px','700']);
  assert.deepEqual(header.mark,header.small?['34px','34px','10px']:['38px','38px','11px']);
  assert.equal(header.gap,header.compact?'8px':'16px');
  assert.deepEqual(header.controls,[['language',44,44],['help',44,44]]);
}
async function checkWidth(page,width,height){
  await page.setViewportSize({width,height});
  const phone=width<=820;
  for(let i=0;i<2;i++){
    const language=await page.locator('html').getAttribute('lang');
    assert.equal(await page.locator('#languageButton').textContent(),language==='ja'?'EN':'JA');
    assert.equal(await page.locator('#brandName').textContent(),'Spotlight Video');
    await checkHeader(page);
    assert.equal(await page.locator('.local-badge').isVisible(),!phone);
    assert.equal(await page.locator('body > footer').isVisible(),!phone);
    assert.equal(await page.locator('#chooseFiles').isVisible(),phone);
    assert.equal(await page.locator('[data-i18n=drop]').isVisible(),!phone);
    const art=await page.evaluate(async()=>{
      const poster=document.querySelector('#poster');
      await poster.decode();
      const whole=poster.getBoundingClientRect();
      const edit=document.querySelector('#demoOutput').getBoundingClientRect();
      const crop=document.querySelector('.poster-focus').getBoundingClientRect();
      return whole.width>0 && whole.right<edit.left && Math.abs(whole.height-edit.height)<1 &&
        crop.left>whole.left && crop.right<whole.right && crop.width>whole.width*.2;
    });
    assert.ok(art,'sample edit must leave the whole original visible');
    await inBounds(page,'.brand,header button,#demoButton,#landing button');
    await checkHelp(page,language);
    await page.locator('#languageButton').click();
  }
}
async function checkClipboard(page){
  // Exercise the privacy boundary with both allowed and denied writes.
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      async writeText(value) {
        if(window.lastCopy) throw new DOMException('Denied','NotAllowedError');
        window.lastCopy=value;
      }
    }});
  });
  await page.locator('#helpButton').click();
  await page.locator('[data-bk-about] > summary').click();
  const copy=page.locator('[data-bk-copy]'),manual=page.locator('[data-bk-select]');
  await copy.click();
  const copied=await page.evaluate(()=>window.lastCopy);
  assert.ok(copied.startsWith('Spotlight Video / v'+config.version+' / '));
  assert.doesNotMatch(copied,/\.mp4|Stage Dance|userAgent|file:\/\//i);
  assert.ok(await manual.isHidden());
  await copy.click();
  await manual.waitFor();
  assert.equal(await manual.inputValue(),copied);
  assert.ok(await manual.evaluate(t=>t.selectionStart===0&&t.selectionEnd===t.value.length));
  await page.keyboard.press('Escape');
  await page.locator('#helpDialog').waitFor({state:'hidden'});
}
async function checkOverviewSwitch(page){
  // Give ResizeObserver time to see the hidden panel, then measure in the
  // very same task as the switch back. A second resize must not be needed.
  await page.locator('[data-mobile-page-target=framing]').click();
  await page.locator('.view-switch button[data-view=source]').click();
  const geometry=await page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const select=value=>document.querySelector('.view-switch button[data-view='+value+']').click();
    const measure=()=>{
      select('result');
      const image=document.querySelector('#resultCanvas').getBoundingClientRect();
      const pick=document.querySelector('#pickOverview').getBoundingClientRect();
      return {width:pick.width,height:pick.height,x:pick.left-image.left,y:pick.top-image.top,
        imageWidth:image.width,imageHeight:image.height};
    };
    const portrait=measure();
    select('source');
    document.querySelector('[data-segments=ratio] [data-value="16:9"]').click();
    return [portrait,measure()];
  });
  for (const rect of geometry) {
    assert.ok(rect.width>0 && rect.height>0,'the overview must be tappable immediately after switching views');
    assert.ok(Math.abs(rect.width/rect.height-16/9)<.025);
    assert.ok(Math.abs(rect.x)<1 && rect.y>=-1 && rect.y+rect.height<=rect.imageHeight+1);
  }
  const [portrait,landscape]=geometry;
  assert.ok(Math.abs(portrait.width-portrait.imageWidth)<1 && Math.abs(portrait.y)<1);
  assert.ok(Math.abs(landscape.width-.63*landscape.imageWidth)<1);
  assert.ok(Math.abs(2*landscape.y+landscape.height-landscape.imageHeight)<1);
}
async function table(page){
  await page.locator('#demoButton').click();
  await page.waitForFunction(()=>['ready','error'].includes(document.body.dataset.phase));
  assert.ok(await page.locator('#warning').isHidden(),await page.locator('#warningText').textContent());
  const name=await page.locator('#fileName').textContent();
  for(const [width,height] of [[1360,900],[821,710],[820,740],[740,360],[414,786],[390,844],[320,540]]){
    await page.setViewportSize({width,height});
    await checkHeader(page);
    for(let i=0;i<2;i++){
      for(const tab of ['subjects','framing','exporting']){
        await page.locator('[data-mobile-page-target='+tab+']').click();
        assert.ok(await page.locator('#'+tab).isVisible());
        assert.equal(await page.locator('[data-mobile-page]:visible').count(),1);
        await inBounds(page,'.filebar button,.monitor button,#tabs button,.panel button,.panel input,.panel select,.viewer canvas');
        const phone=width<=820;
        assert.equal(await page.locator('#demoCue').isVisible(),phone && tab==='subjects');
        assert.equal(await page.locator('#sourceCanvas').isVisible(),!phone||tab==='subjects');
        assert.equal(await page.locator('#resultCanvas').isVisible(),!phone||tab!=='subjects');
        const a=await page.locator('#viewer').boundingBox(),b=await page.locator('.transport').boundingBox();
        assert.ok(Math.abs(a.y+a.height-b.y)<2);
        if(phone){
          const c=await page.locator(tab==='subjects'?'#sourceCanvas':'#resultCanvas').boundingBox();
          assert.ok(Math.abs(c.x+c.width/2-width/2)<2,'preview centred at '+width);
          const nav=await page.locator('#tabs').boundingBox();
          assert.ok(Math.abs(nav.y+nav.height-height)<=1);
          if (tab==='exporting') {
            const action=await page.locator('#resolveIssue').boundingBox();
            const header=await page.locator('header').boundingBox();
            assert.ok(action && action.height>=44 && action.y>=header.y+header.height-1 &&
              action.y+action.height<=nav.y+1,'the next export action must fit between header and navigation at '+width);
          }
        }
      }
      await page.locator('#outputFilename').fill('');
      await page.locator('#languageButton').click();
      assert.equal(await page.locator('#outputFilename').inputValue(),'');
      assert.equal(await page.locator('#fileName').textContent(),name);
    }
  }
  await checkOverviewSwitch(page);
}
(async()=>{
  const engine=process.env.BK_BROWSER||'chromium';
  const browser=await require('playwright')[engine].launch();
  try {
    const context=await browser.newContext({viewport:{width:1360,height:900},locale:'ja-JP'});
    const page=await context.newPage();
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,260));});
    page.on('request',r=>{if(/^https?:/i.test(r.url()))requests.push(r.url());});
    await context.route(/^https?:/,route=>route.abort());
    page.setDefaultTimeout(20000);
    for(const [variant,sizes] of [
      ['index.html',[[320,540],[390,844],[414,786],[520,740],[521,740],[740,360],[820,760],[821,710],[1360,900]]],
      ['index.self-extract.html',[[390,640],[1360,900]]]
    ]){
      await page.goto(pathToFileURL(path.resolve(__dirname,'../dist',variant)).href,{timeout:60000});
      await page.locator('#chooseVideo').waitFor({timeout:40000});
      await checkShell(page);
      assert.equal(await page.locator('#appBrandIcon').getAttribute('src'),await page.locator('link[rel=icon]').getAttribute('href'));
      const canonical=fs.readFileSync(path.resolve(__dirname,'../assets/favicon.svg')).toString('base64');
      assert.equal(await page.locator('#appBrandIcon').getAttribute('src'),'data:image/svg+xml;base64,'+canonical);
      for(const [width,height] of sizes) await checkWidth(page,width,height);
      if(variant==='index.html') {
        await checkClipboard(page);
        await table(page);
      }
      console.log('Verified Spotlight Video layout and Help in '+engine+' / '+variant);
    }
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    await context.close();
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
