'use strict';
// Optional end-to-end fixture check. Requires ffmpeg with libx264, ffprobe,
// Playwright Chromium and the built app. Never reads a user's own files.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const inspect=require('./mp4-inspect.cjs');
const root=path.join(__dirname,'..');
const run=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',...args],{stdio:'inherit'});
const info=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file])).streams;
async function wait(page) {
  await page.waitForFunction(()=>!document.querySelector('#busy').open &&
    document.querySelector('#viewer').getAttribute('aria-busy')!=='true',null,{timeout:120000});
  assert.ok(await page.locator('#warning').isHidden(),await page.locator('#warningText').textContent());
}
async function setFrame(page,index) {
  await page.locator('#seek').evaluate((e,n)=>{
    e.value=String(n);e.dispatchEvent(new Event('input'));
  },index);
  await wait(page);
  assert.equal(await page.locator('#seek').inputValue(),String(index));
}
async function exercise(page,video,rotated,out,compatibility) {
  const external=[],errors=[];
  page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160));});
  const loc=s=>page.locator(s),click=s=>loc(s).click();
  if (compatibility) await page.addInitScript(()=>{
    for (const key of ['VideoEncoder','VideoDecoder','VideoFrame','AudioEncoder','AudioDecoder','AudioData'])
      Object.defineProperty(window,key,{value:undefined,configurable:true});
  });
  await page.goto(pathToFileURL(path.join(root,'dist','index.html')).href);
  await page.context().setOffline(true);
  await loc('#videoInput').setInputFiles(video);
  await wait(page);
  assert.equal(await loc('#seek').getAttribute('max'),'199');
  const ratio=await loc('#sourceCanvas').evaluate(e=>e.width/e.height);
  assert.ok(Math.abs(ratio-(rotated ? 9/16 : 16/9))<.01);
  const r=await loc('#rail').boundingBox();
  for(const method of ['mouse','touch']) {
    const x=r.x+r.width*.502,y=r.y+r.height*.5;
    if(method==='mouse') await page.mouse.click(x,y);
    else await page.touchscreen.tap(x,y);
    await wait(page);
    // First two seconds are 10 Hz. Halfway through the eight seconds
    // is frame 80, despite there being 200 total frames.
    assert.ok(Math.abs(+await loc('#seek').inputValue()-80)<=1);
    await setFrame(page,0);
  }
  await click('#keyframe');
  if (rotated) {
    await setFrame(page,30);await click('#missing');
    await loc('#absence').selectOption('cut');
    await setFrame(page,42);await click('#missing');
    await click('.trim-details summary');
    await setFrame(page,99);await click('#trimEnd');
  } else {
    await click('#addSubject');await click('#keyframe');
  }
  await click('[data-mobile-page-target=exporting]');
  await loc('#quality').selectOption('720');
  assert.ok(await loc('#audio').isChecked());
  if (compatibility) await loc('#compatNote').waitFor();
  if (!rotated) await loc('#batch').selectOption('all');
  await click('#export');
  if (!rotated) {
    // A cancel in a later batch member must keep the first verified file.
    await page.waitForFunction(()=>document.querySelector('#busy').textContent.includes('2 / 2')
      || !document.querySelector('#busy').open,null,{timeout:90000});
    await click('#stop');
  }
  await wait(page);
  assert.equal(await loc('#resultList a').count(),1);
  const [file]=await Promise.all([page.waitForEvent('download'),click(rotated?'#downloadResult':'#resultList a')]);
  await file.saveAs(out);
  const parsed=inspect(fs.readFileSync(out));
  assert.deepEqual([parsed.width,parsed.height,parsed.frames,parsed.audio],[720,1280,rotated ? 88 : 200,true]);
  const tracks=info(out),v=tracks.find(t=>t.codec_type==='video'),a=tracks.find(t=>t.codec_type==='audio');
  assert.equal(a.codec_name,'aac');assert.equal(v.codec_name,'h264');
  assert.ok(Math.abs(+v.duration-(rotated?128/30:8))<.001);
  assert.ok(Math.abs(+v.duration-+a.duration)<.025);
  run('-xerror','-i',out,'-f','null','-');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log(compatibility?'Compatibility':'Default',rotated?'Portrait MOV, trim and cut':'Variable frame rate, second output cancelled',
    parsed.frames,'frames. Video',v.duration,'s. Audio',a.duration,'s.');
}
(async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'spotlight-media-'));
  let browser;
  try {
    const sample=path.join(tmp,'sample.mp4'),portrait=path.join(tmp,'portrait.mov');
    // A generated test tone makes the audio boundaries independently testable.
    run('-i',path.join(root,'assets','kitty-live.mp4'),'-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=8',
      '-vf',"select='if(lt(t,2),not(mod(n,3)),1)'",'-fps_mode','vfr','-c:v','libx264','-preset','veryfast',
      '-pix_fmt','yuv420p','-c:a','aac',sample);
    run('-display_rotation:v:0','-90','-i',sample,'-c','copy',portrait);
    assert.equal(Math.abs(info(portrait)[0].side_data_list.find(item=>item.rotation).rotation),90);
    browser=await chromium.launch();
    for (const compatibility of [false,true]) for (const rotated of [false,true]) {
      const viewport=compatibility?{width:390,height:844}:{width:1360,height:900};
      const page=await browser.newPage({viewport,hasTouch:true,acceptDownloads:true});
      try{await exercise(page,rotated?portrait:sample,rotated,path.join(tmp,'output-'+rotated+'.mp4'),compatibility);}
      finally{await page.close();}
    }
  } finally {
    await browser?.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
