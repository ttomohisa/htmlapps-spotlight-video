'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const inspect=require('./mp4-inspect.cjs');
const engine=process.env.BK_BROWSER||'chromium';
const local=name=>pathToFileURL(path.resolve(__dirname,'../dist/'+name)).href;
const fixture=path.resolve(__dirname,'../assets/stage-dance.mp4');
const tab=key=>'[data-mobile-page-target='+key+']';
const option=(key,val)=>'[data-segments='+key+'] [data-value="'+val+'"]';
async function settled(page) {
  await page.waitForFunction(()=>['error','ready','result','empty'].includes(document.body.dataset.phase)
    && !document.querySelector('#busy').open,null,{timeout:140000});
}
async function healthy(page) {
  await settled(page);
  assert.equal(await page.locator('#warning').isVisible(),false,await page.locator('#warningText').textContent());
}
async function put(page,sel,value) {
  await page.locator(sel).evaluate((el,v)=>{
    el.value=String(v);
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  },value);
}
async function seek(page,frame){
  await put(page,'#seek',frame);
  await page.waitForFunction(n=>document.querySelector('#seek').value===String(n) &&
    document.querySelector('#viewer').getAttribute('aria-busy')!=='true' &&
    document.querySelector('#seek').getAttribute('aria-valuetext')===document.querySelector('#atTime').textContent,frame);
}
async function subject(page,x,y) {
  const canvas=page.locator('#sourceCanvas');
  await canvas.scrollIntoViewIfNeeded();
  const r=await canvas.boundingBox();
  await page.mouse.click(r.x+r.width*x,r.y+r.height*y);
}
async function download(page,loc) {
  const [file]=await Promise.all([page.waitForEvent('download',{timeout:40000}),loc.click()]);
  assert.equal(await file.failure(),null);
  return {name:file.suggestedFilename(),data:await fs.readFile(await file.path())};
}
async function getProject(page) {
  const file=await download(page,page.locator('#saveProject'));
  const object=JSON.parse(file.data.toString());
  assert.equal(object.kind,'SpotlightVideo');
  return {file,object};
}
async function openDemo(page) {
  await page.locator('#demoButton').click();
  await healthy(page);
  assert.equal(await page.locator('#seek').getAttribute('max'),'239');
  assert.ok(await page.locator('#saveProject').isDisabled());
  await page.waitForFunction(()=>Number(document.querySelector('#strip').dataset.ready)>0);
  await checkPictures(page);
}
// The bundled clip must work even on systems without H.264. User-chosen
// videos still use the system decoder, including files with the same name.
async function openFixture(page) {
  await page.locator('#videoInput').setInputFiles(fixture);
  await settled(page);
  if(await page.locator('#warning').isVisible()) {
    assert.notEqual(engine,'chromium','Chromium must also read the file through the system decoder');
    assert.match(await page.locator('#warningText').innerText(),/形式|ブラウザ|codec|unavailable/);
    const playable=await page.evaluate(async()=>{
      const video=document.createElement('video');
      video.muted=true;video.playsInline=true;
      video.src=StandaloneAssets.blobUrl('spotlight','demo');
      try { await video.play();return true; } catch {return false;} finally {video.pause();}
    });
    assert.equal(playable,false,'a playable user file must open');
    await page.locator('#clearWarning').click();
    console.log(engine+' verified guidance for unsupported H.264 uploads');
    return false;
  }
  assert.equal(await page.locator('#fileName').textContent(),path.basename(fixture));
  return true;
}
async function checkPictures(page) {
  // Read a small grid in each picture, including each filmstrip cell.
  // A nonempty canvas or a moving timestamp alone can hide black frames.
  const stats=await page.evaluate(()=>{
    const sample=(id,part=0,count=1)=>{
      const canvas=document.getElementById(id);
      const small=document.createElement('canvas');
      small.width=32;small.height=18;
      const ctx=small.getContext('2d');
      const width=canvas.width/count;
      ctx.drawImage(canvas,part*width,0,width,canvas.height,0,0,32,18);
      const data=ctx.getImageData(0,0,32,18).data;
      let lit=0,colour=0;
      for(let i=0;i<data.length;i+=4){
        if(data[i]+data[i+1]+data[i+2]>120) lit++;
        if(Math.abs(data[i]-data[i+2])>35) colour++;
      }
      return [lit,colour];
    };
    const n=Number(document.getElementById('strip').dataset.ready);
    return [sample('sourceCanvas'),sample('resultCanvas'),...Array.from({length:n},(_,i)=>sample('strip',i,n))];
  });
  assert.ok(stats.length>=7 && stats.every(([lit,colour])=>lit>90 && colour>25),
    'expected visible stage, close-up and filmstrip pictures '+JSON.stringify(stats));
}
function checkDance(path) {
  // Measured torso positions of the dancer in turquoise, in frame order.
  // Both leftward crossings, the turn and the return must be present.
  assert.ok(path.length>=75);
  for (const [frame,x] of [[33,.23],[69,.52],[126,.54],[195,.28],[239,.58]]) {
    const point=path.find(p=>Math.abs(p.t-frame/30)<.04);
    assert.ok(point && Math.abs(point.x-x)<.075 && Math.abs(point.y-.48)<.13,
      'lost the selected dancer at frame '+frame+' '+JSON.stringify(point));
  }
}
async function checkFile(page) {
  await page.goto(local('index.html'),{timeout:60000});
  await page.locator('#chooseVideo').waitFor();
  assert.ok((await page.evaluate(()=>StandaloneAssets.list())).includes('spotlight/nanodet'));
  await page.locator('#filesInput').setInputFiles({name:'empty.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(0)});
  await page.locator('#warning').waitFor();assert.ok(await page.locator('#editor').isHidden());
  await page.locator('#videoInput').setInputFiles({name:'wrong.mov',mimeType:'video/quicktime',buffer:Buffer.from('not a valid media sample')});
  await page.locator('#warning').waitFor();
  assert.equal(await page.locator('#videoInput').inputValue(),'');
  await openDemo(page);
  if(engine!=='webkit') await page.context().setOffline(true);
  console.log(engine+' opened an 8-second MP4 directly from the readable file');
  await page.locator('#next').click();
  await page.waitForFunction(()=>document.querySelector('#seek').getAttribute('aria-valuetext')==='00:00.03');
  await page.locator('#previous').click();
  await page.waitForFunction(()=>document.querySelector('#seek').getAttribute('aria-valuetext')==='00:00.00');
  await page.locator('#play').click();
  await page.waitForFunction(()=>+document.querySelector('#seek').value>=2);
  await page.locator('#play').click();
  await seek(page,0);
  await page.locator('#trackSettings summary').click();
  // All engines exercise pattern tracking. Chromium also loads the actual
  // local ONNX models, in a worker with the network disabled.
  if(engine!=='chromium') await page.locator('#tracking').selectOption('patch');
  await page.locator('#trackSettings summary').click();
  await subject(page,.50,.48);
  await healthy(page);
  const baseline=await getProject(page);
  const sub=baseline.object.subjects[0];
  assert.equal(sub.anchors.length,1);
  checkDance(sub.path);
  assert.doesNotMatch(baseline.file.data.toString(),/embedding|landmarks|data:video|signature|base64/);
  const reviews=page.locator('#reviewList .event');
  // A successful track can have no uncertain intervals. In this case
  // import two weak points so the shortcut can advance and wrap around.
  if (!await reviews.count()) {
    assert.ok(await page.locator('#review').isHidden());
    assert.ok(await page.locator('#reviewLegend').isHidden());
    sub.path.find(p=>Math.abs(p.t-2)<.04).c=.2;
    sub.path.find(p=>Math.abs(p.t-4)<.04).c=.2;
    await page.locator('#projectInput').setInputFiles({name:'review.spotlight.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(baseline.object))});
    await page.locator('#appConfirmOk').click();
    await reviews.first().waitFor();
  }
  const n=await reviews.count();
  const start=Number(await reviews.first().getAttribute('data-a'));
  const shortcut=page.locator('#reviewLegend');
  assert.ok(await shortcut.isVisible());
  assert.ok((await shortcut.innerText()).includes(String(n)));
  await seek(page,0);
  for (let i=0;i<=Math.min(n,2);i++) {
    const row=reviews.nth(i%n);
    await shortcut.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#viewer').getAttribute('aria-busy')!=='true');
    assert.ok(await row.evaluate(el=>el.classList.contains('active')),'review shortcut should advance to the next weak interval');
    assert.ok(await page.locator('#sourceCanvas').evaluate(el=>el===document.activeElement));
  }
  await reviews.first().locator('.tool').first().click();
  await page.waitForFunction(a=>+document.querySelector('#seek').value>=a*30 &&
    document.querySelector('#viewer').getAttribute('aria-busy')!=='true',start);
  await reviews.first().locator('.tool').last().click();
  assert.equal(await reviews.count(),n-1);
  assert.equal(await shortcut.isHidden(),n===1);
  await page.locator('#undo').click();
  assert.equal(await reviews.count(),n);
  assert.ok(await page.locator('#redo').isEnabled());
  await page.locator('#redo').click();
  assert.equal(await reviews.count(),n-1);
  await seek(page,90);
  await subject(page,.51,.46);
  assert.ok(await page.locator('#track').isVisible());
  await page.locator('#track').click();
  await page.locator('#stop').click();
  await healthy(page);
  const stopped=(await getProject(page)).object;
  assert.deepEqual(stopped.subjects[0].path,sub.path,'cancelled tracking must not commit partial data');
  assert.equal(stopped.subjects[0].anchors.length,2);
  await page.locator('#jump').click();
  assert.equal(await page.locator('#jump').getAttribute('aria-pressed'),'true');
  await page.locator('#missing').click();
  await page.locator('#absence').selectOption('cut');
  await seek(page,105);
  await page.locator('#missing').click();
  const edited=(await getProject(page)).object;
  assert.deepEqual(edited.subjects[0].gaps,[{a:3,b:3.5,mode:'cut'}]);
  assert.deepEqual(edited.subjects[0].cuts,[3]);
  await page.locator(tab('framing')).click();
  assert.ok(await page.locator('#guide').isChecked());
  const image=async()=>page.locator('#resultCanvas').evaluate(c=>c.toDataURL('image/png'));
  const withGuide=await image();
  await page.locator('#guide').uncheck();
  assert.ok(withGuide!==await image(),'switching off overview guides must change the preview');
  await page.locator(option('layout','solo')).click();
  assert.ok(await page.locator('#guideField').isHidden());
  await page.locator(option('ratio','1:1')).click();
  await page.locator(option('follow','lock')).click();
  await put(page,'#zoom',1.75);await put(page,'#speed',5);await put(page,'#stabilize',37);
  await page.locator('#languageButton').click();
  assert.equal(await page.locator('#zoom').inputValue(),'1.75');
  assert.equal(await page.locator('#stabilizeValue').textContent(),'37%');
  assert.equal(await page.locator(option('ratio','1:1')).getAttribute('aria-pressed'),'true');
  await page.locator(tab('subjects')).click();
  await page.locator('#addSubject').click();
  await page.locator('#keyframe').click();
  assert.equal(await page.locator('#subjectList .subject').count(),2);
  await page.locator('#subjectList .subject-select').first().click();
  await page.locator(tab('exporting')).click();
  await page.locator('#outputFilename').fill('My:clip.mp4');
  await page.locator('#quality').selectOption('720');
  await page.locator('#languageButton').click();
  assert.equal(await page.locator('#outputFilename').inputValue(),'My:clip.mp4');
  const saved=await getProject(page);
  assert.equal(saved.file.name,'My_clip.spotlight.json');
  assert.equal(saved.object.settings.zoom,1.75);
  assert.equal(saved.object.subjects.length,2);
  assert.equal(saved.object.settings.follow,'lock');
  await page.locator('#undo').click();
  assert.equal(await page.locator('#outputFilename').inputValue(),'My:clip.mp4');
  await page.locator('#redo').click();
  assert.equal(await page.locator('#quality').inputValue(),'720');
  await page.waitForFunction(()=>!document.querySelector('#trial').disabled || !document.querySelector('#exportIssue').textContent.includes('確認中'));
  if(await page.locator('#trial').isEnabled()){
    await page.locator('#trial').click();await healthy(page);
    await page.locator('#downloadResult').waitFor();
    const file=await download(page,page.locator('#downloadResult'));
    assert.equal(file.name,'My_clip-test.mp4');
    assert.equal(file.data.subarray(4,8).toString(),'ftyp');
    assert.ok(file.data.length>2000);
    const track=inspect(file.data);
    assert.deepEqual([track.width,track.height,track.codec,track.frames,track.audio],[720,720,'avc1',90,false]);
    assert.ok(Math.abs(track.duration-3)<.001);
    // The encoder validates sample count and size from the completed MP4.
    // Independently check the native player whenever supported by the host.
    const parsed=await page.evaluate(async()=>{
      const el=document.getElementById('finishedVideo');
      if(!el.readyState && !el.error)await new Promise(resolve=>{
        el.addEventListener('loadedmetadata',resolve,{once:true});el.addEventListener('error',resolve,{once:true});
        setTimeout(resolve,4000);
      });
      return [el.videoWidth,el.videoHeight,el.duration,el.src===document.getElementById('downloadResult').href];
    });
    assert.equal(parsed[3],true);
    if(parsed[0]) {assert.deepEqual(parsed.slice(0,2),[720,720]);assert.ok(Math.abs(parsed[2]-3)<.08);}
    await page.locator('#closeResult').click();
    console.log(engine+' exported and downloaded '+file.name+' ('+file.data.length+' bytes)');
    await page.locator('#batch').selectOption('all');
    await page.locator('.trim-details summary').click();
    await seek(page,12);await page.locator('#trimEnd').click();
    assert.ok(await page.locator('#results').isHidden(),'an edit invalidates previous output');
    await page.locator('#export').click();await healthy(page);
    assert.equal(await page.locator('#resultList a[download]').count(),2);
    const batchNames=await page.locator('#resultList a').evaluateAll(els=>els.map(e=>e.download));
    assert.notEqual(batchNames[0],batchNames[1]);
    for (const [i,name] of batchNames.entries()) {
      const part=await download(page,page.locator('#resultList a').nth(i));
      assert.equal(part.name,name);
      assert.equal(inspect(part.data).frames,13);
    }
  }else{
    assert.match(await page.locator('#exportIssue').textContent(),/H.264/);
    console.log(engine+' lacks an H.264 encoder. Verified the disabled control and message.');
  }
  const wrong={...saved.object,source:{...saved.object.source,tag:'different'}};
  await page.locator('#projectInput').setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(wrong))});
  await page.locator('#warning').waitFor();
  assert.match(await page.locator('#warningText').textContent(),/一致しません/);
  await page.locator('#clearWarning').click();
  await page.locator('#closeVideo').click();await page.locator('#appConfirmCancel').click();
  assert.ok(await page.locator('#editor').isVisible());
  await page.locator('#closeVideo').click();await page.locator('#appConfirmOk').click();
  assert.ok(await page.locator('#editor').isHidden());
  if(!await openFixture(page)) await openDemo(page);
  assert.equal(await page.locator('#subjectList .subject').count(),1);
  assert.ok(await page.locator('#results').isHidden());
  await page.locator('#projectInput').setInputFiles({name:saved.file.name,mimeType:'application/json',buffer:saved.file.data});
  await page.waitForFunction(()=>document.querySelectorAll('#subjectList .subject').length===2);
  assert.equal(await page.locator('#outputFilename').inputValue(),'My:clip.mp4');
  assert.equal(await page.locator('#stabilize').inputValue(),'37');
  await page.locator('#saveProject').click();
  await page.context().setOffline(false);
  await page.reload({timeout:60000});
  await page.locator('#demoButton').click();
  if(await page.evaluate(()=>{try{return !!sessionStorage.getItem('spotlight-video:session');}catch{return false;}})){
    await page.locator('#appConfirmOk').click();
    assert.equal(await page.locator('#subjectList .subject').count(),2);
  }
  console.log(engine+' verified corrections, cancellation, history, batch, source change and project import');
}
// Recreate a mobile decoder that supplies black pixels without throwing.
// The playhead can still advance and the video can report a valid size.
async function checkBlackVideo(browser) {
  if (engine!=='chromium') return;
  const url='https://spotlight.example.test/';
  const context=await browser.newContext({...require('playwright').devices['Pixel 7'],
    viewport:{width:414,height:786},deviceScaleFactor:2.2,locale:'ja-JP',acceptDownloads:true});
  try {
    const page=await context.newPage();
    const errors=[],calls=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,200));});
    await context.route(/^https?:/,route=>{
      calls.push(route.request().url());
      return calls.length===1 && calls[0]===url ?
        route.fulfill({path:path.join(__dirname,'../dist/index.html'),contentType:'text/html; charset=utf-8'}) : route.abort();
    });
    await page.addInitScript(require('./black-video.cjs'));
    await page.addInitScript(()=>{
      const probe=window.sampleProbe={hold:true,lost:false,replies:0,stops:0,waiting:false,encoders:0};
      if (globalThis.VideoEncoder) {
        const query=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        VideoEncoder.isConfigSupported=config=>{probe.encoders++;return query(config);};
      }
      const WorkerBase=Worker;
      window.Worker=class extends WorkerBase {
        constructor(url,options) {
          super(url,options);
          this.sample=options?.name==='spotlight-sample';
          if (this.sample) this.addEventListener('message',()=>probe.replies++);
        }
        postMessage(message,transfer) {
          if (this.sample && probe.hold) {probe.waiting=true;return;}
          if (this.sample && probe.lost) {
            // Lose a reply after the page has handed its pixels to a worker.
            structuredClone(message,{transfer});
            queueMicrotask(()=>this.dispatchEvent(new MessageEvent('messageerror')));
            return;
          }
          super.postMessage(message,transfer);
        }
        terminate() { if (this.sample) probe.stops++;super.terminate(); }
      };
    });
    await page.goto(url,{timeout:60000});
    await context.setOffline(true);
    // Cancel during the first picture, then reopen without a stale reply.
    await page.locator('#demoButton').tap();
    await page.waitForFunction(()=>window.sampleProbe.waiting);
    await page.locator('#stop').tap();
    await page.waitForSelector('body[data-phase=empty]');
    assert.equal(await page.evaluate(()=>window.sampleProbe.stops),1);
    await page.evaluate(()=>{window.sampleProbe.hold=false;});
    await openDemo(page);
    assert.ok(await page.evaluate(()=>window.sampleProbe.replies>0));
    assert.equal(await page.evaluate(()=>window.sampleProbe.encoders),0,'first paint must not probe an encoder');
    const picture=id=>page.locator(id).evaluate(c=>c.toDataURL('image/jpeg',.35).slice(-5000));
    const source=()=>picture('#sourceCanvas');
    const initial=await source();
    const playLabel=await page.locator('#play').getAttribute('aria-label');
    await page.locator('#play').tap();
    await page.waitForFunction(()=>Number(document.querySelector('#seek').value)>=7);
    await checkPictures(page);
    // Mobile playback can skip painting the hidden view. Switch while
    // playing and check that both views update to the exact paused frame.
    await page.locator('button[data-view=result]').tap();
    const flipped=Number(await page.locator('#seek').inputValue());
    await page.waitForFunction(n=>+document.querySelector('#seek').value>=Math.min(239,n+2),flipped);
    const paused=await page.evaluate(label=>{
      const play=document.querySelector('#play');
      if(play.getAttribute('aria-label')!==label) play.click();
      return Number(document.querySelector('#seek').value);
    },playLabel);
    await healthy(page);
    const views=()=>Promise.all([source(),picture('#resultCanvas')]);
    const atPause=await views();
    await seek(page,0);
    await seek(page,paused);
    assert.deepEqual(await views(),atPause,'both views must match a fresh seek to the paused frame');
    await page.locator('button[data-view=source]').tap();
    await seek(page,68);
    assert.equal(await page.locator('#atTime').textContent(),'00:02.26');
    await checkPictures(page);
    const stopped=await source();
    assert.notEqual(stopped,initial,'seek must paint a different frame');
    await seek(page,144);
    await seek(page,68);
    assert.equal(await source(),stopped,'reverse seek must recover the same frame');
    await page.locator('button[data-view=result]').tap();
    assert.ok(await page.locator('#resultCanvas').isVisible());
    await checkPictures(page);
    // In the second crossing the dancer in rose passes behind turquoise.
    // A similarly lit dancer stays on the other side of the stage.
    await page.locator('button[data-view=source]').tap();
    await seek(page,0);
    const canvas=page.locator('#sourceCanvas');
    const box=await canvas.boundingBox();
    await canvas.tap({position:{x:box.width*.215,y:box.height*.48}});
    await healthy(page);
    const {object}=await getProject(page);
    const crossing=object.subjects[0].path.filter(p=>p.t>=6.1 && p.t<=6.5);
    assert.ok(crossing.length>=4 && crossing.every(p=>p.x>.18 && p.x<.50),
      'tracker switched to a distant dancer during the overlap');
    await seek(page,186);
    await checkPictures(page);
    // A face tap on the third dancer should follow the turn even when
    // the face itself is hidden. Keep the vertical offset from the outfit.
    await page.locator('#addSubject').tap();
    await seek(page,0);
    await canvas.tap({position:{x:box.width*.766,y:box.height*.339}});
    await healthy(page);
    const amber=(await getProject(page)).object.subjects[1];
    for (const [frame,x] of [[33,.59],[126,.81],[156,.81],[195,.61],[239,.85]]) {
      const point=amber.path.find(p=>Math.abs(p.t-frame/30)<.04);
      assert.ok(point && Math.abs(point.x-x)<.09 && point.y<.47,
        'face selection lost the third dancer at frame '+frame);
    }
    assert.ok(await page.evaluate(()=>!globalThis.VideoEncoder || window.sampleProbe.encoders>0));
    await seek(page,68);
    const beforeLoss=await views();
    await page.evaluate(()=>{window.sampleProbe.lost=true;});
    await seek(page,139);
    assert.equal(await page.evaluate(()=>window.sampleProbe.stops),2);
    await checkPictures(page);
    await seek(page,68);
    assert.deepEqual(await views(),beforeLoss,'in-page decoder must paint the same picture after worker loss');
    assert.equal(await page.evaluate(()=>window.badDraws),0,'sample must not depend on device video surfaces');
    assert.deepEqual(errors,[]);
    assert.deepEqual(calls,[url]);
    console.log('Android Chrome emulation verified sample pictures and strip at 00:02.26 with black device video surfaces');
    console.log('Verified sample worker cancellation, recovery after transfer and deferred encoder checks');
  } finally {await context.close();}
}
async function checkHosted(browser) {
  // Simulate an HTTPS subdirectory without deploying anywhere. There is
  // exactly one permitted response, no server for scripts, models or WASM.
  const url='https://pages.example.test/htmlapps-spotlight-video/';
  const context=await browser.newContext({viewport:{width:390,height:844}});
  try {
    const calls=[],errors=[];
    await context.route(/^https?:/,route=>{
      calls.push(route.request().url());
      return calls.length===1 && calls[0]===url ?
        route.fulfill({path:path.join(__dirname,'../dist/index.html'),contentType:'text/html; charset=utf-8'}) : route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,240));});
    await page.goto(url,{timeout:60000});
    await page.locator('#chooseVideo').waitFor();
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),/connect-src 'none'/);
    if(engine!=='webkit') await context.setOffline(true);
    // A real File on the drop target exercises the same validation and
    // media path as the picker, including long Unicode names.
    await page.setViewportSize({width:1360,height:900});
    await page.evaluate(()=>{
      const dt=new DataTransfer();
      dt.items.add(new File([StandaloneAssets.bytes('spotlight','demo')],'発表会'.repeat(26)+'.mp4',{type:'video/mp4'}));
      document.querySelector('#dropzone').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
    });
    await settled(page);
    if(await page.locator('#editor').isVisible()){
      await page.setViewportSize({width:320,height:640});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('#trackSettings summary').press('Enter');
      await page.locator('#tracking').selectOption('patch');
      await page.locator('#sourceCanvas').focus();
      await page.keyboard.press('Shift+ArrowDown');
      await page.keyboard.press('Enter');
      await healthy(page);
      assert.ok(await page.locator('#saveProject').isEnabled());
      await page.locator(tab('framing')).press('Enter');
      await page.locator(option('ratio','16:9')).press('Space');
      assert.equal(await page.locator(option('ratio','16:9')).getAttribute('aria-pressed'),'true');
    }else{
      assert.match(await page.locator('#warningText').innerText(),/形式|ブラウザ/);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(calls,[url]);
    console.log(engine+' verified keyboard control, drop, long name and a single HTTPS request');
  }finally{await context.close();}
}
async function checkCompressed(browser){
  const context=await browser.newContext({viewport:{width:390,height:775},hasTouch:true});
  try{
    const page=await context.newPage();
    const external=[],errors=[];
    page.on('console',m=>{
      if (m.text().startsWith('Spotlight Video sample')) console.log(engine,m.text().slice(0,220));
    });
    page.on('request',r=>{if(/^https?:/.test(r.url())) external.push(r.url());});
    page.on('pageerror',e=>errors.push(e.message));
    await context.route(/^https?:/,route=>route.abort());
    await page.addInitScript(()=>{
      for(const name of ['sessionStorage','localStorage']) Object.defineProperty(window,name,{configurable:true,get(){throw new DOMException('Unavailable','SecurityError');}});
    });
    await page.goto(local('index.self-extract.html'),{timeout:60000});
    await page.locator('#demoButton').waitFor({timeout:40000});
    const binary=await page.evaluate(()=>{
      const bytes=StandaloneAssets.bytes('demodecoder','main');
      return {length:bytes.length,valid:typeof WebAssembly==='object' && WebAssembly.validate(bytes)};
    });
    assert.deepEqual(binary,{length:124198,valid:true},engine+' embedded sample decoder');
    await openDemo(page);
    // A normal first open and a second one with a transient decoder
    // failure must both work. Falling back to a device video can report
    // success with a black frame, or a format error on WebKit for Windows.
    await page.locator('#closeVideo').tap();
    await page.evaluate(require('./black-video.cjs'));
    await page.evaluate(()=>{
      const assets=window.StandaloneAssets;
      window.decoderStarts=0;
      window.StandaloneAssets=Object.freeze({...assets,bytes(id,key) {
        if(id==='demodecoder' && ++window.decoderStarts===1)
          throw new DOMException('Transient decoder startup failure','NotSupportedError');
        return assets.bytes(id,key);
      }});
    });
    await openDemo(page);
    assert.deepEqual(await page.evaluate(()=>[window.decoderStarts,window.badDraws]),[2,0]);
    await seek(page,68);
    assert.equal(await page.locator('#atTime').textContent(),'00:02.26');
    await checkPictures(page);
    assert.equal(await page.evaluate(()=>window.badDraws),0);
    console.log(engine+' recovered on a second sample open after a decoder startup failure');
    const rail=page.locator('#rail');
    await rail.scrollIntoViewIfNeeded();
    const r=await rail.boundingBox();
    await page.touchscreen.tap(r.x+r.width*.51,r.y+r.height/2);
    await page.waitForFunction(()=>Math.abs(+document.querySelector('#seek').value-122)<3);
    await page.mouse.click(r.x+r.width*.26,r.y+r.height/2);
    await page.waitForFunction(()=>Math.abs(+document.querySelector('#seek').value-62)<3);
    await seek(page,0);
    await page.locator(tab('exporting')).tap();
    const resolve=page.locator('#resolveIssue');
    assert.equal(await resolve.getAttribute('data-issue'),'noSubject');
    assert.ok(await page.locator('#export').isDisabled());
    await resolve.tap();
    assert.ok(await page.locator('#sourceCanvas').isVisible());
    assert.ok(await page.locator('#sourceCanvas').evaluate(e=>e===document.activeElement &&
      e.getBoundingClientRect().bottom<document.querySelector('#tabs').getBoundingClientRect().top));
    await page.locator('#sourceCanvas').focus();
    await page.keyboard.press('ArrowLeft');
    await page.locator('#keyframe').tap();
    assert.ok(await page.locator('#saveProject').isEnabled(),'manual position after a rapid scrub');
    assert.ok(await page.locator('#demoCue').isHidden());
    await page.locator(tab('framing')).tap();
    // A gesture can switch tabs before the final change event on a slider.
    await page.locator('#stabilize').evaluate(el=>{
      el.value='33';
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.locator(tab('exporting')).tap();
    assert.equal(await resolve.getAttribute('data-issue'),'noMotion');
    await resolve.tap();
    assert.ok(await page.locator('#scanMotion').evaluate(e=>e===document.activeElement));
    assert.ok(await page.locator('#busy').isHidden(),'the shortcut must not start processing');
    await put(page,'#stabilize',0);
    await page.locator(tab('subjects')).tap();
    await page.locator('#missing').tap();
    await page.locator('#absence').selectOption('cut');
    await page.locator(tab('exporting')).tap();
    assert.equal(await resolve.getAttribute('data-issue'),'allCut');
    await resolve.tap();
    assert.ok(await page.locator('#trimReset').isVisible());
    await page.locator('#removeGap').tap();
    await page.locator(tab('exporting')).tap();
    assert.ok(await resolve.isHidden());
    await page.locator(tab('framing')).tap();
    console.log(engine+' verified direct links from export issues without changing editing choices');
    const overview=page.locator('#pickOverview');
    for (const [ratio,x,y] of [['9:16',.72,.59],['16:9',.24,.61]]) {
      await page.locator(option('ratio',ratio)).tap();
      assert.ok(await page.locator('#resultCanvas').isVisible());
      const [w,h]=await page.locator('#resultCanvas').evaluate(c=>[c.width,c.height]);
      const [a,b]=ratio.split(':').map(Number);
      assert.ok(Math.abs(w/h-a/b)<.02);
      await overview.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
      const r=await overview.boundingBox();
      assert.ok(Math.abs(r.width/r.height-16/9)<.04,'letterbox must not accept subject taps');
      await overview.tap({position:{x:r.width*x,y:r.height*y}});
      const corrected=(await getProject(page)).object.subjects[0].anchors[0];
      assert.ok(Math.abs(corrected.x-x)<.03 && Math.abs(corrected.y-y)<.03,
        'mobile overview to original coordinates '+ratio+' '+JSON.stringify(corrected));
    }
    await page.locator('#languageButton').tap();
    assert.ok(await page.locator('#saveProject').isEnabled());
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    console.log(engine+' verified the self-extractor with touch and denied storage');
  } finally {await context.close();}
}
async function checkCompatibility(browser) {
  // A mobile browser can provide native playback while withholding WebCodecs,
  // gzip streams and Web Crypto from a locally opened document.
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,acceptDownloads:true,locale:'ja-JP'});
  try {
    const page=await context.newPage();
    const external=[],errors=[];
    page.on('request',r=>{if(/^https?:/i.test(r.url())) external.push(r.url());});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,220));});
    await context.route(/^https?:/,route=>route.abort());
    await page.addInitScript(()=>{
      for (const api of ['VideoDecoder','VideoFrame','VideoEncoder','DecompressionStream','Worker'])
        Object.defineProperty(window,api,{configurable:true,value:undefined});
      Object.defineProperty(crypto,'subtle',{configurable:true,value:undefined});
      try { localStorage.setItem('spotlight-video:language','ko'); } catch {}
    });
    await page.goto(local('index.html'),{timeout:60000});
    await page.locator('#demoButton').waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'ja');
    assert.equal(await page.locator('body').getAttribute('data-phase'),'empty');
    assert.ok(await page.locator('#warning').isHidden());
    await openDemo(page);
    const img=()=>page.locator('#sourceCanvas').evaluate(c=>c.toDataURL('image/jpeg',.2).slice(-4096));
    const first=await img();
    await seek(page,132);
    assert.notEqual(await img(),first);
    await seek(page,0);
    assert.equal(await page.locator('#tracking').inputValue(),'auto');
    const canvas=page.locator('#sourceCanvas');
    await canvas.scrollIntoViewIfNeeded();
    const r=await canvas.boundingBox();
    await canvas.tap({position:{x:r.width*.5,y:r.height*.48}});
    await healthy(page);
    const saved=await getProject(page);
    assert.equal(saved.object.settings.tracking,'patch','fall back when the AI worker cannot start');
    const data=await fs.readFile(fixture);
    const hash=require('node:crypto').createHash('sha256');
    const length=Math.min(data.length,65536);
    for(const ratio of [0,.25,.5,.75,1]) {
      const at=Math.floor((data.length-length)*ratio);
      hash.update(data.subarray(at,at+length));
    }
    assert.equal(saved.object.source.tag,hash.digest('hex'));
    checkDance(saved.object.subjects[0].path);
    await page.locator(tab('exporting')).tap();
    await page.locator('#quality').selectOption('720');
    await page.locator('#compatNote').waitFor();
    await page.locator('#trial').tap();
    await healthy(page);
    const file=await download(page,page.locator('#downloadResult'));
    const track=inspect(file.data);
    assert.deepEqual([track.codec,track.width,track.height,track.frames,track.audio],['avc1',720,1280,90,false]);
    assert.ok(Math.abs(track.duration-3)<.001);
    await page.locator('#closeResult').tap();
    await page.locator(tab('framing')).tap();
    await page.locator('#mask').tap();
    await page.locator('#warning').waitFor();
    assert.match(await page.locator('#warningText').textContent(),/ぼかし/);
    assert.ok(!await page.locator('#mask').isChecked(),'do not claim a mask has been applied');
    console.log(engine+' verified sample tracking and software MP4 export without WebCodecs');
    await page.locator('#closeVideo').tap();
    await page.locator('#appConfirmOk').tap();
    if(await openFixture(page)){
      const original=await img();
      await seek(page,68);
      assert.notEqual(await img(),original,'native reader must seek a user video without WebCodecs');
    }
    await page.goto(local('index.self-extract.html'),{timeout:60000});
    await page.locator('#demoButton').waitFor({timeout:40000});
    assert.ok(await page.locator('#warning').isHidden());
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}
// Some mobile viewers expose the APIs but reject them only when used.
async function checkRestrictedViewer(browser) {
  if (engine!=='chromium') return;
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,acceptDownloads:true,locale:'ja-JP'});
  try {
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160));});
    await context.route(/^https?:/,route=>{errors.push(route.request().url());return route.abort();});
    await page.addInitScript(()=>{
      const denied=()=>{ throw new DOMException('Unavailable here','NotSupportedError'); };
      window.Worker=undefined;
      window.DecompressionStream=class { constructor(){denied();} };
      crypto.subtle.digest=async()=>denied();
      VideoDecoder.isConfigSupported=async()=>denied();
      VideoEncoder.isConfigSupported=async config=>({config,supported:true});
      window.encodeAttempts=0;
      VideoEncoder.prototype.configure=()=>{window.encodeAttempts++;denied();};
    });
    await page.goto(local('index.self-extract.html'),{timeout:60000});
    await page.locator('#demoButton').waitFor({timeout:40000});
    await openDemo(page);
    await page.locator('#keyframe').tap();
    await page.locator('.trim-details summary').tap();
    await seek(page,2);await page.locator('#trimEnd').tap();
    await page.locator(tab('exporting')).tap();
    // The second encode should remember the failure. A different output
    // resolution deserves its own chance to use the hardware codec.
    for (const [quality,attempts] of [[720,1],[720,1],[1080,2]]) {
      await page.locator('#quality').selectOption(String(quality));
      await page.locator('#export').tap();await healthy(page);
      const file=await download(page,page.locator('#downloadResult'));
      const track=inspect(file.data);
      assert.deepEqual([track.codec,track.width,track.frames],['avc1',quality,3]);
      await page.locator('#closeResult').tap();
      assert.equal(await page.evaluate(()=>window.encodeAttempts),attempts);
      assert.ok(await page.locator('#compatNote').isVisible());
    }
    assert.deepEqual(errors,[]);
    console.log(engine+' recovered after gzip, digest, decoder checks and encoder setup rejected');
  } finally { await context.close(); }
}
(async()=>{
  const browser=await require('playwright')[engine].launch();
  try{
    await require('./startup.browser.cjs')(browser);
    const context=await browser.newContext({viewport:{width:1360,height:900},acceptDownloads:true});
    try {
      const page=await context.newPage();
      const errors=[],requests=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,220));});
      page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
      await context.route(/^https?:/,route=>route.abort());
      await checkFile(page);
      assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    }finally{await context.close();}
    await checkBlackVideo(browser);
    await checkCompressed(browser);
    await checkHosted(browser);
    await checkCompatibility(browser);
    await checkRestrictedViewer(browser);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
