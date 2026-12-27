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
async function checkStage(page) {
  const input=path.join(root,'assets','stage-dance.mp4');
  const [video,extra]=info(input);
  assert.ok(!extra && video.codec_name==='h264' && video.profile.includes('Baseline'));
  assert.deepEqual([video.pix_fmt,video.color_space,video.has_b_frames,Number(video.nb_frames)],
    ['yuv420p','bt709',0,240]);
  await page.addInitScript(require('./black-video.cjs'));
  await page.goto(pathToFileURL(path.join(root,'dist','index.html')).href);
  await page.context().setOffline(true);
  await page.locator('#demoButton').click();
  await wait(page);
  // Compare source pictures with an independent decoder, including
  // backwards IDR seeks and the time in the Android black-screen report.
  const cols=64,rows=36;
  const readRGB=(file,filter)=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',file,
    '-vf',filter+',scale=64:36:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'],{maxBuffer:4*1024*1024});
  const rgb=readRGB(input,'null');
  assert.equal(rgb.length,240*cols*rows*3);
  let worst=0;
  for (const index of [0,1,68,239,67,125,126,12,68,9,201,0]) {
    await setFrame(page,index);
    const actual=await page.locator('#sourceCanvas').evaluate((canvas,{cols,rows})=>{
      const image=document.createElement('canvas');
      image.width=cols;image.height=rows;
      const ctx=image.getContext('2d');
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(canvas,0,0,cols,rows);
      return [...ctx.getImageData(0,0,cols,rows).data].filter((_,i)=>i%4!==3);
    },{cols,rows});
    const error=actual.reduce((sum,value,i)=>sum+Math.abs(value-rgb[index*actual.length+i]),0)/actual.length;
    worst=Math.max(worst,error);
    assert.ok(error<8,'sample RGB differs from FFmpeg at frame '+index+' by '+error);
  }
  console.log('Stage MP4 vs FFmpeg after forward and backward seeks, max mean RGB error',worst.toFixed(2));
  // Independently decode the saved file too. The top 405 rows of a
  // portrait 720p duo are the full stage, with small crop guide marks.
  await setFrame(page,68);
  await page.locator('#keyframe').tap();
  await page.locator('[data-mobile-page-target=exporting]').tap();
  await page.locator('#quality').selectOption('720');
  await page.locator('#trial').tap();
  await wait(page);
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#downloadResult').tap()]);
  const out=await file.path();
  const track=inspect(fs.readFileSync(out));
  assert.deepEqual([track.width,track.height,track.frames,track.audio],[720,1280,90,false]);
  const overview=readRGB(out,'crop=720:404:0:0');
  const detail=readRGB(out,'crop=720:872:0:408');
  const stride=cols*rows*3;
  assert.equal(overview.length,90*stride);
  assert.equal(detail.length,90*stride);
  let worstExport=0;
  for(let i=0;i<90;i++) {
    const error=overview.subarray(i*stride,(i+1)*stride)
      .reduce((sum,v,j)=>sum+Math.abs(v-rgb[i*stride+j]),0)/stride;
    assert.ok(error<12,'saved overview differs from input at frame '+i+' by '+error);
    worstExport=Math.max(error,worstExport);
    const values=detail.subarray(i*stride,(i+1)*stride);
    assert.ok(values.some(v=>v>160) && values.some(v=>v<90),'missing detail at frame '+i);
  }
  assert.equal(await page.evaluate(()=>window.badDraws),0);
  console.log('90 trial frames with black video surfaces, max mean overview error',worstExport.toFixed(2));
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
      || !document.querySelector('#busy').open,null,{timeout:compatibility ? 240000 : 90000});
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
    run('-i',path.join(root,'assets','stage-dance.mp4'),'-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=8',
      '-vf',"select='if(lt(t,2),not(mod(n,3)),1)'",'-fps_mode','vfr','-c:v','libx264','-preset','veryfast',
      '-pix_fmt','yuv420p','-c:a','aac',sample);
    run('-display_rotation:v:0','-90','-i',sample,'-c','copy',portrait);
    assert.equal(Math.abs(info(portrait)[0].side_data_list.find(item=>item.rotation).rotation),90);
    browser=await chromium.launch();
    const stage=await browser.newPage({viewport:{width:414,height:786},hasTouch:true});
    try {await checkStage(stage);} finally {await stage.close();}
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
