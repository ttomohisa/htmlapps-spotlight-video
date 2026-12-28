// Controller. Every async consumer verifies the source generation. Each
// substantial operation also has a short-lived abort signal and task id.
const state = {
  generation:0, job:null, phase:'empty', media:null, project:null, demo:false,
  t:0, camera:null, picture:null, tab:'subjects', view:'source', aim:null, drag:null,
  reviews:[], playing:false, playSerial:0, seekSerial:0, seeking:false, pendingSeek:null,
  dirty:false, localFix:false, warning:'', results:[], supported:null, probe:0, batch:false,
  renamed:null, activeSlider:null, drafts:0, thumbs:new Map(), outputType:'exportDone',failures:[],expected:0
};
const mobile = matchMedia('(max-width:820px)');
const changes = historyStack();
const paintResult = renderer();
const active = () => currentSubject(state.project);
const all = selector => Array.from(document.querySelectorAll(selector));
const tr = (key,params={}) => translate(key).replace(/\{(\w+)\}/g,(_,k)=>String(params[k]??''));
const nameOf = sub => sub.name.trim() || tr('subject',{n:sub.id});
const isReady = () => !!state.media && !state.job;
const setText = (id,value) => { const el=$(id); if (el.textContent!==String(value)) el.textContent=value; };
function setLabel(el,key) { el.title=tr(key);el.setAttribute('aria-label',el.title); }
function setIcon(el,name) { el.querySelector('use').setAttribute('href','#i-'+name); }
const pad = n => String(n).padStart(2,'0');
function clock(seconds,precise=false) {
  const units=Math.floor(Math.max(0,seconds)*100+.0001), s=Math.floor(units/100);
  const left=s>=3600 ? Math.floor(s/3600)+':'+pad(Math.floor(s/60)%60) : pad(Math.floor(s/60));
  return left+':'+pad(s%60)+(precise ? '.'+pad(units%100) : '');
}
const intervalLabel = (a,b) => clock(a,true)+' – '+clock(b,true);
function approximateSize(bytes) {
  // Avoid initializing locale formatting on the first frame of a short clip.
  const mb=Math.round(bytes/100000)/10;
  return mb<1000 ? String(mb) : mb.toLocaleString(language);
}
function element(tag,css,text) {
  const el=document.createElement(tag);
  if (css) el.className=css;
  if (text!==undefined) el.textContent=text;
  return el;
}
function icon(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-'+name);
  svg.append(use);
  return svg;
}
function tool(label,symbol,action,visible=false) {
  const el=element('button','tool');
  el.title=label;el.setAttribute('aria-label',label);
  if (symbol) el.append(icon(symbol));
  if (visible) el.append(element('span','',label));
  el.addEventListener('click',action);
  return el;
}
function setPhase(phase) {
  state.phase=phase;
  document.body.dataset.phase=phase;
}
function warn(key) {
  state.warning=key;
  $('#warning').hidden=!key;
  setText('#warningText',key ? tr(key) : '');
  if (key) {
    setPhase('error');
    if ($('#warning').getBoundingClientRect().bottom<70) $('#warning').scrollIntoView({block:'center'});
  } else if (state.phase==='error') setPhase(state.media ? 'ready' : 'empty');
}
function friendly(error,fallback) {
  return Object.hasOwn(translations.en,error?.message) ? error.message : fallback;
}
$('#clearWarning').onclick=()=>warn('');
function editToast() {
  showToast(tr('edited'),{actionLabel:tr('undo'),onAction:()=>moveHistory(false)});
}
function discardResults() {
  if ($('#resultDialog').open) $('#resultDialog').close();
  const player=$('#finishedVideo');
  if (player.hasAttribute('src')) { player.pause();player.removeAttribute('src');player.load(); }
  $('#downloadResult').removeAttribute('href');
  for (const result of state.results) URL.revokeObjectURL(result.url);
  state.results=[];state.failures=[];state.expected=0;
  $('#resultList').replaceChildren();$('#results').hidden=true;
}
function saveDraft() {
  clearTimeout(state.drafts);
  if (!state.project) return;
  try { sessionStorage.setItem(draftKey,saveText(state.project,state.t)); }
  catch { try { sessionStorage.removeItem(draftKey); } catch { /* storage disabled */ } }
}
function rememberChanges() {
  clearTimeout(state.drafts);
  state.drafts=setTimeout(saveDraft,350);
}
function rebuild() {
  const p=state.project;
  state.camera=buildCamera(p,active());
  state.reviews=reviewRanges(active(),p.start,p.end);
}
function applyEdit(p,{record=true,fix=false,saveSettings=false,light=false}={}) {
  if (p===state.project) return;
  AppToast.dismiss();
  if (record) changes.record(state.project);
  if (state.expected) discardResults();
  state.project=p;state.dirty=true;state.localFix=fix;
  if (saveSettings) writeStorage(preferenceKey,JSON.stringify(p.settings));
  warn('');
  if (!state.job) setPhase('ready');
  rememberChanges();
  rebuild();
  if (light) {
    syncControls();updateFrame();
    $('#undo').disabled=!changes.canUndo;$('#redo').disabled=!changes.canRedo;
  } else refresh();
  // A fresh video cannot be exported before the first position is set.
  // Probing even an unused encoder can stall first paint on a slow phone.
  if (active().anchors.length && !state.media.encoderChecked) probeQuality(state.media);
}
function moveHistory(redo) {
  if (!isReady() || (redo ? !changes.canRedo : !changes.canUndo)) return;
  pausePlayback();finishName();
  const {settings,filename}=state.project;
  const restored=redo ? changes.redo(state.project) : changes.undo(state.project);
  // The filename has its own text-input history and is independent of
  // camera edits. Undoing a zoom should never erase the chosen filename.
  applyEdit({...restored,filename},{record:false,saveSettings:true});
  if (state.project.settings!==settings) probeQuality(state.media);
}
function confirmation(action) {
  return AppConfirm.ask({title:tr(action),message:tr(action+'Body'),confirmLabel:tr(action),cancelLabel:tr('cancel'),tone:'danger'});
}
const releaseWake = async job => {
  const lock=job?.lock;
  if (lock) { job.lock=null;try { await lock.release(); } catch { /* already released */ } }
};
async function keepAwake(job) {
  if (!navigator.wakeLock || document.hidden || job.lock) return;
  try {
    const lock=await navigator.wakeLock.request('screen');
    if (state.job!==job || job.signal.aborted) await lock.release();
    else {
      job.lock=lock;
      lock.addEventListener('release',()=>{if(job.lock===lock) job.lock=null;});
    }
  } catch { /* screen wake locks are best effort */ }
}
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) { pausePlayback();if (state.dirty) saveDraft(); }
  else if (state.job) keepAwake(state.job);
});
function setMeter(ratio) {
  if (ratio==null) {
    $('#progress').removeAttribute('value');
    setText('#percent','');
  } else {
    $('#progress').value=clamp(ratio);
    setText('#percent',Math.floor(clamp(ratio)*100)+'%');
  }
}
function showProgress(job,ratio,text,canvas,point) {
  if (job!==state.job || job.signal.aborted) return;
  const now=performance.now();
  if (ratio>0 && ratio<1 && now-job.lastPaint<65) return;
  job.lastPaint=now;
  // Waiting for an encoder or a worker has no measurable percentage.
  setMeter(ratio || null);
  if (ratio && !job.firstFrame) job.firstFrame=now;
  if (ratio>.025 && ratio<1 && now-job.firstFrame>1200) {
    const remain=Math.ceil((now-job.started)*(1-ratio)/(ratio*1000));
    const eta=remain>=90 ? tr('minutes',{n:Math.ceil(remain/60)}) : tr('seconds',{n:Math.max(1,remain)});
    setText('#progressText',tr('etaLeft',{text,eta}));
  } else setText('#progressText',text);
  if (canvas) {
    const dest=$('#progressCanvas');
    dest.hidden=false;
    const [w,h]=[canvas.width,canvas.height];
    const size=fitDimensions(w,h,560);
    canvasSize(dest,size.w,size.h);
    const g=dest.getContext('2d');
    g.drawImage(canvas,0,0,size.w,size.h);
    if (point) drawTarget(g,point,point.c<REVIEW_CONFIDENCE ? '#ffc65b' : '#65ffce');
  }
}
async function waitForData(name,title,note,alternative=false) {
  if (delivery.has(name)) return true;
  const job=state.job;
  const proceed=await delivery.waitFor(name,job.signal,(ratio,slow)=>{
    job.showRecovery=slow;
    setText('#progressTitle',tr(slow?'startupSlow':title));
    setText('#progressText',tr(slow?'waitSlow':note));
    setMeter(ratio || null);
  },alternative ? $('#quickTrack') : null);
  abortIf(job.signal);
  job.showRecovery=false;
  job.started=performance.now();
  setText('#progressTitle',tr(job.key));
  setMeter(null);
  if (document.activeElement!==$('#stop')) $('#stop').focus({preventScroll:true});
  return proceed;
}
async function runJob(key,fallback,execute) {
  if (state.job) return false;
  pausePlayback();
  warn('');AppToast.dismiss();
  const control=new AbortController();
  const job={key,control,signal:control.signal,generation:state.generation,started:performance.now(),lastPaint:0};
  state.job=job;
  setPhase(key==='loading' ? 'loading' : 'processing');
  setText('#progressTitle',tr(key));
  $('#progressCanvas').hidden=true;
  $('#stop').disabled=false;setText('#stop',tr('cancel'));
  $('#busy').showModal();
  const progress=(ratio,text,canvas,point)=>showProgress(job,ratio,text,canvas,point);
  progress(0,tr(key==='loading' ? 'checkingVideo' : 'preparing'));
  keepAwake(job);
  const valid=()=>{abortIf(job.signal);if (state.job!==job || job.generation!==state.generation) throw new DOMException('Stale','AbortError');};
  try {
    await giveTime();valid();
    await execute(job.signal,progress,valid);
    valid();
    return true;
  } catch (error) {
    if (state.job===job && state.generation===job.generation) {
      if (job.signal.aborted || error?.name==='AbortError') showToast(tr('stopped'));
      else if (error?.message==='startupFailed') {
        // The transfer panel has file/connection-specific recovery instructions.
        job.showRecovery=true;
      } else {
        const message=friendly(error,fallback);
        if (message===fallback) console.warn('Spotlight Video',fallback,error?.name);
        warn(message);
      }
    }
    return false;
  } finally {
    releaseWake(job);
    if (state.job===job) {
      state.job=null;
      $('#busy').close();
      if (job.showRecovery) delivery.showRecovery();
      canvasSize($('#progressCanvas'),1,1);
      if (!state.warning) setPhase(state.results.length ? 'result' : state.media ? 'ready' : 'empty');
      if (state.media) refresh();
    }
  }
}
function cancelJob() {
  if (!state.job) return;
  $('#stop').disabled=true;setText('#stop',tr('stopping'));
  state.job.control.abort();
}
$('#stop').onclick=cancelJob;
$('#busy').addEventListener('cancel',e=>{e.preventDefault();cancelJob();});

// Video source lifecycle
function resetSource() {
  pausePlayback();state.generation++;state.probe++;state.seekSerial++;state.pendingSeek=null;
  state.job?.control.abort();
  state.media?.dispose();
  clearTimeout(state.drafts);changes.clear();AppToast.dismiss();
  state.thumbs.clear();
  delete $('#strip').dataset.ready;
  discardResults();
  if (state.picture) canvasSize(state.picture,1,1);
  Object.assign(state,{media:null,project:null,picture:null,camera:null,dirty:false,localFix:false,
    t:0,aim:null,drag:null,renamed:null,activeSlider:null,batch:false,supported:null,demo:false,reviews:[]});
  for (const id of ['#sourceCanvas','#resultCanvas','#strip','#marks']) {
    const canvas=$(id);canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
  }
  for (const id of ['#subjectList','#reviewList','#editList','#batch']) $(id).replaceChildren();
  for (const id of ['#fileName','#fileInfo','#tapHint','#exportSummary','#rangeLabel']) setText(id,'');
  $('#outputFilename').value='';$('#subjectName').value='';$('#nameRow').hidden=true;
  $('#editor').classList.remove('vertical','expanded');
  for (const d of all('#editor details')) d.open=false;
  document.body.classList.remove('editing');
  $('#editor').hidden=true;$('#landing').hidden=false;$('#openHint').hidden=false;
  delivery.position();
  $('#rate').value='1';$('#fileName').removeAttribute('title');
  warn('');setPhase('empty');
}
async function chooseMedia(file,demo=false) {
  if ((!file && !demo) || state.job) return;
  if (state.media && (state.dirty || state.results.length) && !await confirmation('discard')) return;
  resetSource();
  const ok=await runJob('loading','badFile',async(signal,progress,valid)=>{
    await waitForData(demo?'spotlight/demo':'avc/simd',demo?'startupDemo':'startupVideo','waitVideo');
    valid();
    progress(0,tr('checkingVideo'));
    // Open the dialog before decoding the sample. Only this button can
    // opt into the built-in decoder, never a file name or project setting.
    const demoBytes=demo ? StandaloneAssets.bytes('spotlight','demo') : null;
    if (demo) file=new File([demoBytes],'Stage Dance.mp4',{type:'video/mp4'});
    const media=await openMedia(file,signal,k=>progress(k,tr('checkingVideo')),demoBytes);
    try { valid(); } catch (error) { media.dispose();throw error; }
    state.media=media;state.project=makeProject(media);state.demo=!!demoBytes;
    state.t=media.frames[0];
    state.picture=newCanvas(media.initial.width,media.initial.height);
    capture(media.initial);
    media.player.playbackRate=1;
    $('#seek').max=media.frames.length-1;
    $('#landing').hidden=true;$('#openHint').hidden=true;
    $('#editor').hidden=false;
    $('#editor').classList.toggle('vertical',media.h>media.w);
    document.body.classList.add('editing');
    delivery.position();
    selectTab('subjects',false);
    setText('#fileName',file.name);$('#fileName').title=file.name;
    setText('#fileInfo',media.w+' × '+media.h+' · '+clock(media.duration)+' · '+(+media.fps.toFixed(2))+' fps');
    rebuild();
  });
  if (!ok) return;
  const token=state.generation;
  const media=state.media;
  // Paint the first frame before reading the timeline thumbnails.
  requestAnimationFrame(()=>setTimeout(()=>{
    if (state.generation!==token || state.media!==media) return;
    clearTimeout(stripTimer);
    void filmstrip(media,token);
  },0));
  window.scrollTo({top:0,behavior:'instant'});
  let existing;
  try { existing=readProject(sessionStorage.getItem(draftKey)||'',media); } catch { /* no matching draft */ }
  if (existing && token===state.generation) {
    const use=await AppConfirm.ask({title:tr('restore'),message:tr('restoreBody'),confirmLabel:tr('restore'),cancelLabel:tr('startOver')});
    if (token!==state.generation) return;
    if (use) { installProject(existing,true);return; }
    try { sessionStorage.removeItem(draftKey); } catch { /* denied */ }
  }
}
function inputFile(input,callback) {
  input.addEventListener('change',()=>{
    const file=input.files?.[0];
    input.value='';
    if (file) callback(file);
  });
}
inputFile($('#videoInput'),chooseMedia);
inputFile($('#filesInput'),chooseMedia);
$('#chooseVideo').onclick=()=>$('#videoInput').click();
$('#chooseFiles').onclick=()=>$('#filesInput').click();
$('#demoButton').onclick=()=>chooseMedia(null,true);
$('#closeVideo').onclick=async()=>{
  if (!isReady()) return;
  pausePlayback();finishName();
  if ((state.dirty || state.results.length) && !await confirmation('discard')) return;
  try { sessionStorage.removeItem(draftKey); } catch { /* optional */ }
  resetSource();
  $('#chooseVideo').focus();
};
for (const event of ['dragover','drop']) window.addEventListener(event,e=>{
  if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
});
const dropzone=$('#dropzone');
dropzone.ondragover=e=>{ e.preventDefault();dropzone.classList.add('over'); };
dropzone.ondragleave=e=>{ if (!dropzone.contains(e.relatedTarget)) dropzone.classList.remove('over'); };
dropzone.ondrop=e=>{
  e.preventDefault();dropzone.classList.remove('over');
  if (e.dataTransfer?.files?.length===1) chooseMedia(e.dataTransfer.files[0]);
  else warn('badFile');
};
const poster=$('#poster');
poster.onload=()=>{
  const p={source:{w:poster.naturalWidth,h:poster.naturalHeight},settings:{...defaultSettings,zoom:1.28},motion:[],faces:[]};
  const sub=addAnchor(makeSubject(1),{t:0,x:.545,y:.50});
  const c=newCanvas(p.source.w,p.source.h);
  c.getContext('2d').drawImage(poster,0,0);
  const {crop}=paintResult($('#demoOutput'),c,buildCamera(p,sub),0);
  Object.assign($('.poster-focus').style,{
    left:crop.x*100+'%',top:crop.y*100+'%',width:crop.w*100+'%',height:crop.h*100+'%'
  });
};
poster.src=StandaloneAssets.blobUrl('spotlight','poster');

// Both views always use the same decoded frame. CSS size and canvas backing
// size may differ, including on a high-DPI phone.
function capture(frame) {
  const c=state.picture;
  c.getContext('2d',{alpha:false}).drawImage(frame,0,0,c.width,c.height);
}
function drawTarget(ctx,p,colour) {
  const {width:w,height:h}=ctx.canvas;
  const x=p.x*w,y=p.y*h;
  const scale=clamp(Math.min(w,h)/270,.57,3.6);
  const a=clamp(p.w*w*.42,15*scale,28*scale), b=clamp(p.h*h*.36,15*scale,33*scale);
  ctx.save();
  ctx.lineWidth=2.35*scale;ctx.strokeStyle=colour;ctx.fillStyle=colour;ctx.lineCap='round';
  ctx.shadowColor='#07120d88';ctx.shadowBlur=2*scale;
  for (const dx of [-1,1]) for (const dy of [-1,1]) {
    ctx.beginPath();ctx.moveTo(x+dx*(a-7*scale),y+dy*b);
    ctx.lineTo(x+dx*a,y+dy*b);ctx.lineTo(x+dx*a,y+dy*(b-7*scale));ctx.stroke();
  }
  ctx.beginPath();ctx.arc(x,y,2.2*scale,0,2*Math.PI);ctx.fill();
  ctx.restore();
}
function drawSource() {
  if (!state.picture || !state.camera) return;
  const picture=state.picture;
  const canvas=canvasSize($('#sourceCanvas'),picture.width,picture.height);
  const g=canvas.getContext('2d',{alpha:false});
  const w=canvas.width,h=canvas.height;
  g.drawImage(picture,0,0);
  const subject=active();
  if (!subject.anchors.length && !state.aim) return;
  const {point,crop,gap}=state.camera.pose(state.t);
  const focus=state.aim ? {...point,...state.aim} : point;
  if (gap && !state.aim) return;
  const x=state.aim ? clamp(focus.x-crop.w/2,0,1-crop.w)*w : crop.x*w;
  const y=state.aim ? clamp(focus.y-crop.h/2,0,1-crop.h)*h : crop.y*h;
  g.save();
  g.fillStyle='rgba(10,19,24,.24)';
  g.beginPath();g.rect(0,0,w,h);g.rect(x,y,crop.w*w,crop.h*h);g.fill('evenodd');
  const colour=(!state.aim && point.c<REVIEW_CONFIDENCE) ? '#ffca64' : '#84f6cd';
  g.strokeStyle=colour;
  g.lineWidth=clamp(Math.min(w,h)/300,1.2,5);
  g.strokeRect(x,y,crop.w*w,crop.h*h);g.restore();
  drawTarget(g,focus,colour);
}
// Only the visible overview is interactive. The crop, the separator and the
// letterbox bars retain ordinary touch scrolling on a phone.
const overview=$('#pickOverview');
let positionedLayout=null;
function positionOverview() {
  if (!state.camera || overview.hidden || (mobile.matches && state.view==='source')) return;
  const canvas=$('#resultCanvas');
  const image=canvas.getBoundingClientRect();
  // A hidden mobile view has no CSS box. Its zero size must not replace
  // the last usable hit target before the next ResizeObserver delivery.
  if (!image.width || !image.height) return;
  const screen=$('#resultScreen').getBoundingClientRect();
  const r=overviewRect(state.camera,canvas.width,canvas.height);
  Object.assign(overview.style,{
    left:image.left-screen.left+image.width*r.x/canvas.width+'px',
    top:image.top-screen.top+image.height*r.y/canvas.height+'px',
    width:image.width*r.w/canvas.width+'px',
    height:image.height*r.h/canvas.height+'px'
  });
}
const overviewObserver=new ResizeObserver(positionOverview);
overviewObserver.observe($('#resultCanvas'));
overviewObserver.observe($('#resultScreen'));
function updateFrame() {
  const {media,project,camera,t,picture}=state;
  if (!media || !camera || !picture) return;
  const sub=active();
  const [w,h]=outputSize(project.settings);
  const size=fitDimensions(w,h,1040);
  const result=canvasSize($('#resultCanvas'),size.w,size.h);
  let show=camera;
  if (state.aim) {
    // Live drag preview without compiling the entire track for every pixel.
    show={...camera,pose:time=>{
      const now=camera.pose(time);
      now.point={...now.point,...state.aim,c:1};now.gap=null;
      now.crop.x=clamp(now.point.x-now.crop.w/2,0,1-now.crop.w);
      now.crop.y=clamp(now.point.y-now.crop.h/2,0,1-now.crop.h);
      return now;
    }};
  }
  // Only one view is visible on a phone. Avoid scaling the other view
  // during playback. Switching views, pausing or seeking repaints it.
  const single=state.playing && mobile.matches;
  const pose=single && state.view==='source' ? show.pose(t) : paintResult(result,picture,show,t);
  const visible=!!camera.layout.full && !['wide','cut'].includes(pose.gap?.mode);
  if (positionedLayout!==camera.layout || visible===overview.hidden) {
    positionedLayout=camera.layout;overview.hidden=!visible;positionOverview();
  }
  if (!single || state.view==='source') drawSource();
  const frame=frameIndex(media,t);
  setText('#atTime',clock(t,true));setText('#totalTime',clock(media.duration));
  $('#seek').value=frame;
  $('#seek').setAttribute('aria-valuetext',clock(t,true));
  $('#cursor').style.left=clamp(t/media.duration)*100+'%';
  const g=gapAt(sub.gaps,t);
  const hasAnchor=Math.abs((nearest(sub.anchors,t)?.t??Infinity)-t)<EPS;
  const jump=Math.abs((nearest(sub.cuts,t,asIs)??Infinity)-t)<EPS;
  $('#keyframe').setAttribute('aria-pressed',hasAnchor);
  setText('#keyframe span',tr(hasAnchor ? 'removeAnchor' : 'anchor'));
  $('#jump').setAttribute('aria-pressed',jump);
  $('#missing').setAttribute('aria-pressed',!!g);
  setText('#missing span',tr(g && t>g.a+EPS ? 'back' :'missing'));
  $('#missingOptions').hidden=!g;
  if (g) {
    $('#absence').value=g.mode;
    setText('#absentHint',tr('absentHint',{a:clock(g.a,true),b:clock(g.b,true)}));
  }
  for (const row of $('#reviewList').children) row.classList.toggle('active',t>=+row.dataset.a && t<=+row.dataset.b);
  const cw=Math.round(pose.crop.w*media.w),ch=Math.round(pose.crop.h*media.h);
  setText('#cropSize',tr('cropSize',{w:cw,h:ch}));
  $('#upscale').hidden=cw>=w*camera.layout.detail.w-1 && ch>=h*camera.layout.detail.h-1;
  setText('#upscale',tr('upscale'));
}
let stripSerial=0,stripTimer;
const stripResize=new ResizeObserver(()=>{
  clearTimeout(stripTimer);
  const canvas=$('#strip');
  if (!state.media || !canvas.clientWidth) return;
  // A rotation or a desktop-to-phone resize changes the strip aspect.
  // Avoid a full set of seeks for each intermediate width during resize.
  if (Math.abs(canvas.width/(canvas.clientWidth*2)-1)<.08 && canvas.height===canvas.clientHeight*2) return;
  stripTimer=setTimeout(()=>{
    if (state.media && canvas.clientWidth) void filmstrip(state.media,state.generation);
  },180);
});
stripResize.observe($('#rail'));
async function filmstrip(media,generation) {
  const serial=++stripSerial;
  const canvas=$('#strip'),ctx=canvas.getContext('2d');
  const count=clamp(Math.round(canvas.clientWidth/65),5,20);
  delete canvas.dataset.ready;
  const screenWidth=canvas.clientWidth||810,screenHeight=canvas.clientHeight||58;
  canvasSize(canvas,Math.round(screenWidth*2),Math.round(screenHeight*2));
  const w=canvas.width/count,h=canvas.height;
  const s=fitDimensions(media.w,media.h,212);
  const sink=frameSink(media,s);
  const times=filmstripTimes(media,count);
  let i=0;
  try {
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (generation!==state.generation || serial!==stripSerial) return;
      if (frame) {
        const crop=cropFor({x:.5,y:.5},w/h,s.w/s.h,1);
        ctx.drawImage(frame.canvas,crop.x*s.w,crop.y*s.h,crop.w*s.w,crop.h*s.h,i*w,0,w+1,h);
      }
      i++;
      if (media.reader?.software) await giveTime();
    }
    if (serial===stripSerial && generation===state.generation) canvas.dataset.ready=String(count);
  } catch { /* timeline controls work without thumbnails */ }
}
function drawTimeline() {
  const {project:p,media,reviews}=state;
  const c=$('#marks'),g=c.getContext('2d'),h=c.height,w=c.width;
  const at=t=>w*clamp(t/media.duration);
  const sub=active();
  g.clearRect(0,0,w,h);
  g.fillStyle='#1c2129a8';
  g.fillRect(0,0,at(p.start),h);g.fillRect(at(p.end),0,w-at(p.end),h);
  for (const range of reviews) {
    g.fillStyle='#ffc65566';g.fillRect(at(range.a),0,Math.max(5,at(range.b)-at(range.a)),h);
    g.fillStyle='#ffbe43';g.fillRect(at(range.a),h-12,Math.max(5,at(range.b)-at(range.a)),12);
  }
  for (const gap of sub.gaps) {
    g.fillStyle=gap.mode==='cut' ? '#1a1c2ccb' : '#4a74aba8';
    g.fillRect(at(gap.a),0,at(gap.b)-at(gap.a),h);
  }
  g.fillStyle='#d7e7ff';
  for (const t of sub.cuts) g.fillRect(at(t)-3,0,6,h);
  for (const anchor of sub.anchors) {
    g.save();g.translate(clamp(at(anchor.t),9,w-9),15);g.rotate(Math.PI/4);
    g.fillStyle='#71ffce';g.strokeStyle='#133b32';g.lineWidth=2.5;
    g.fillRect(-8,-8,16,16);g.strokeRect(-8,-8,16,16);g.restore();
  }
  setText('#rangeLabel',intervalLabel(p.start,p.end));
  setText('#trimInfo',clock(spanDuration(keptSpans(sub,p.start,p.end)),true));
  const next=$('#reviewLegend');
  next.hidden=!reviews.length;
  if (reviews.length) {
    setText('#reviewLegend span',tr('reviewTotal',{n:reviews.length}));
    next.title=tr('nextReview');
    next.setAttribute('aria-label',next.textContent.trim()+' · '+next.title);
  }
  $('#demoCue').hidden=!!sub.anchors.length || !!reviews.length;
  setText('#demoCue',tr(state.demo && p.subjects.length===1?'demoCue':'pickCue'));
}
function pausePlayback() {
  const wasPlaying=state.playing;
  state.playing=false;state.playSerial++;
  if (state.media) state.media.player.pause();
  if (wasPlaying) updateFrame();
  setLabel($('#play'),'play');setIcon($('#play'),'play');
}
function seekBusy(busy) {
  state.seeking=busy;
  $('#viewer').setAttribute('aria-busy',String(busy));
  for (const id of ['#keyframe','#jump','#missing','#trimStart','#trimEnd']) $(id).disabled=busy;
  if (state.project) $('#track').disabled=$('#trackAll').disabled=busy || !active().anchors.length;
}
async function pumpSeeks() {
  if (state.seeking) return;
  seekBusy(true);
  try {
    while (state.pendingSeek) {
      const {media,t,serial,generation}=state.pendingSeek;
      state.pendingSeek=null;
      try {
        const frame=await readStill(media.preview,media.origin+t);
        if (generation!==state.generation || serial!==state.seekSerial || state.playing) continue;
        if (!frame) throw Error('decodeFailed');
        capture(frame.canvas);
        state.t=t;
        updateFrame();
      } catch (error) {
        if (generation===state.generation && serial===state.seekSerial) warn('decodeFailed');
      }
    }
  } finally { seekBusy(false); }
}
function seek(t) {
  if (!state.media) return;
  pausePlayback();state.aim=null;
  const media=state.media;
  const stamp=media.frames[frameIndex(media,t)];
  state.pendingSeek={media,t:stamp,serial:++state.seekSerial,generation:state.generation};
  // Keep the slider responsive while coalescing rapid drag events.
  $('#cursor').style.left=100*stamp/media.duration+'%';
  $('#seek').value=frameIndex(media,stamp);
  setText('#atTime',clock(stamp,true));
  pumpSeeks();
}
function step(n) {
  if (!isReady()) return;
  const media=state.media;
  seek(media.frames[clamp(+$('#seek').value+n,0,media.frames.length-1)]);
}
function nextPlayable(t) {
  const gaps=active().gaps;
  for (let i=0;i<=gaps.length;i++) {
    const gap=gapAt(gaps,t);
    if (gap?.mode!=='cut') return t;
    t=gap.b;
  }
  return t;
}
async function startPlayback() {
  if (!isReady()) return;
  if (state.playing) { pausePlayback();return; }
  const media=state.media, player=media.player;
  state.aim=null;state.seekSerial++;state.pendingSeek=null;
  const serial=++state.playSerial;
  const live=()=>state.media===media && serial===state.playSerial;
  const requested=state.seeking ? media.frames[+$('#seek').value] : state.t;
  const start=nextPlayable(requested<state.project.start || frameAfter(media,requested)>=state.project.end-EPS
    ? state.project.start : requested);
  if (start>=state.project.end-EPS) {warn('allCut');return;}
  state.playing=true;
  setLabel($('#play'),'pause');setIcon($('#play'),'pause');
  const show=(source,t)=>{
    if (!live()) return;
    const stamp=media.frames[frameIndex(media,t)];
    state.t=stamp;capture(source);updateFrame();
  };
  const done=()=>{ if (live()) {pausePlayback();seek(Math.max(start,state.project.end-2*EPS));} };
  async function playFrames() {
    // Reuse decoded pictures for the silent demo and for browsers without
    // native playback. Keep the preview clock independent of decoder speed.
    if (media.audio) showToast(tr('noPlayback'));
    try {
      const spans=keptSpans(active(),start,state.project.end);
      if (media.reader?.software) {
        // On a busy phone, request only the frame due on this paint. Frame
        // stepping, tracking and export still use the exact source index.
        let then=performance.now(),elapsed=0,previous=-1;
        for (const {a,b,offset} of spans) {
          while (elapsed<offset+b-a-EPS) {
            if (!live()) return;
            const index=frameIndex(media,a+elapsed-offset);
            if (index!==previous) {
              const t=media.frames[index];
              const item=await media.preview.getCanvas(media.origin+t);
              show(item.canvas,t);
              previous=index;
            }
            await new Promise(requestAnimationFrame);
            const now=performance.now();
            elapsed+=(now-then)*player.playbackRate/1000;
            then=now;
          }
        }
        done();
        return;
      }
      let due=performance.now();
      for (const span of spans) {
        if (!live()) return;
        for await (const item of media.preview.canvases(media.origin+span.a-EPS,media.origin+span.b)) {
          if (!live()) return;
          const wait=due-performance.now();
          if (wait>0) await new Promise(ok=>setTimeout(ok,wait));
          else if (wait< -90) { await giveTime();due=performance.now(); }
          if (!live()) return;
          const t=item.timestamp-media.origin;
          show(item.canvas,t);
          due+=(Math.min(frameAfter(media,t),span.b)-t)*1000/+$('#rate').value;
        }
      }
      done();
    } catch { if (live()) {pausePlayback();warn('decodeFailed');} }
  }
  if (media.reader?.software) return playFrames();
  try {
    player.currentTime=Math.max(0,start+media.origin);
    await player.play();
    if (!live()) return;
    const request=()=>player.requestVideoFrameCallback ? player.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    function tick(_,info) {
      if (!live()) return;
      const t=Math.max(0,(info?.mediaTime??player.currentTime)-media.origin);
      const next=nextPlayable(t);
      if (player.ended || next>=state.project.end-EPS) { done();return; }
      if (next>t+EPS) player.currentTime=media.origin+next;
      else if (player.readyState>=2 && !player.seeking) show(player,t);
      request();
    }
    player.onended=done;
    player.onerror=()=>{if (live()) {pausePlayback();warn('decodeFailed');}};
    request();
  } catch { if (live()) return playFrames(); }
}
$('#play').onclick=startPlayback;
$('#previous').onclick=()=>step(-1);
$('#next').onclick=()=>step(1);
const seekControl=$('#seek');
const rail=$('#rail');
// Some touch-enabled Firefox environments deliver real mouse input as
// MouseEvents only. Native pointerdown handlers cancel compatible mouse
// events. For a mouse-only drag, capture through the window until release.
function allowMouseOnlyDrag(el) {
  el.addEventListener('mousedown',start=>{
    if (start.button!==0 || start.defaultPrevented || state.drag!==null || scrubPointer!==null) return;
    const mouse=e=>({pointerId:'mouse',isPrimary:true,button:e.button,currentTarget:el,
      clientX:e.clientX,clientY:e.clientY,preventDefault:()=>e.preventDefault()});
    el.onpointerdown(mouse(start));
    if (!start.defaultPrevented) return;
    const control=new AbortController(), options={signal:control.signal};
    window.addEventListener('mousemove',e=>el.onpointermove(mouse(e)),options);
    window.addEventListener('mouseup',e=>{control.abort();el.onpointerup(mouse(e));},options);
    window.addEventListener('blur',e=>{control.abort();el.onpointercancel(mouse(e));},options);
  });
}
seekControl.oninput=e=>{if(isReady()) seek(state.media.frames[+e.target.value]);};
// Pointer coordinates belong to the time axis of the filmstrip. Frame
// numbers on the range retain native arrow, Home and End key behavior.
// On variable-rate footage half the frames need not be half the duration.
let scrubPointer=null;
function scrub(e) {
  if (!isReady() || e.pointerId!==scrubPointer) return;
  const r=rail.getBoundingClientRect();
  const t=state.media.duration*clamp((e.clientX-r.left)/r.width);
  seek(t);
}
rail.onpointerdown=e=>{
  if (!isReady() || e.button!==0 || !e.isPrimary) return;
  e.preventDefault();
  scrubPointer=e.pointerId;
  if (e.pointerId!=='mouse') rail.setPointerCapture(e.pointerId);
  seekControl.focus({preventScroll:true});
  scrub(e);
};
rail.onpointermove=scrub;
rail.onpointerup=rail.onpointercancel=rail.onlostpointercapture=e=>{
  if (e.pointerId===scrubPointer) scrubPointer=null;
};
allowMouseOnlyDrag(rail);
$('#rate').onchange=e=>{if(isReady()) state.media.player.playbackRate=+e.target.value;};
$('#mute').onclick=()=>{
  if (!isReady()) return;
  state.media.player.muted=!state.media.player.muted;
  syncTransport();
};
function syncTransport() {
  setLabel($('#play'),state.playing?'pause':'play');setIcon($('#play'),state.playing?'pause':'play');
  const muted=state.media.player.muted;
  setLabel($('#mute'),!state.media.audio?'silent':muted?'unmute':'mute');setIcon($('#mute'),muted?'muted':'volume');
  $('#mute').disabled=!state.media.audio;
  setLabel($('#largeView'),$('#editor').classList.contains('expanded')?'shrink':'expand');
}
function showView(value) {
  state.view=value;
  $('#editor').dataset.view=value;
  // Switching tabs can reveal a canvas with the same camera layout.
  // Compute the hit target during the switch, before the first tap.
  positionedLayout=null;
  for (const el of all('.view-switch button')) el.setAttribute('aria-pressed',el.dataset.view===value);
  if (state.camera) updateFrame();
}
for (const el of all('.view-switch button')) el.onclick=()=>showView(el.dataset.view);
function bringToTop(target,lastControl=null) {
  const header=$('.app-header');
  const inset=getComputedStyle(header).position==='sticky' ? header.offsetHeight : 0;
  let delta=target.getBoundingClientRect().top-inset-4;
  // On a short phone keep the next action above the fixed workflow bar.
  if (lastControl) delta=Math.max(delta,lastControl.getBoundingClientRect().bottom-$('#tabs').getBoundingClientRect().top+10);
  window.scrollTo({top:Math.max(0,window.scrollY+delta),behavior:'instant'});
}
function selectTab(key,scroll=true) {
  state.activeSlider=null;
  state.tab=key;
  $('#editor').dataset.tab=key;
  for (const el of all('[data-mobile-page-target]')) el.setAttribute('aria-pressed',el.dataset.mobilePageTarget===key);
  for (const panel of all('[data-mobile-page]')) panel.hidden=panel.dataset.mobilePage!==key;
  showView(key==='subjects' ? 'source' : 'result');
  if (!scroll || !state.media) return;
  // Check the encoder on the first position, settings changes and export.
  // Avoid flashing "checking" over a known result on every tab switch.
  if (key==='exporting') {
    if (state.supported===false) probeQuality(state.media);
    else renderAvailability(); // A touch on the tab can interrupt a slider before its change event.
  }
  if (mobile.matches) {
    AppToast.dismiss();
    if (key==='exporting') bringToTop($('#exporting'),$('#resolveIssue').hidden?$('#export'):$('#resolveIssue'));
    else bringToTop($('#viewer'));
  }
}
for (const tab of all('#tabs button')) tab.onclick=()=>{finishName();selectTab(tab.dataset.mobilePageTarget);};
function expandView(expand) {
  $('#editor').classList.toggle('expanded',expand);
  positionOverview();
  $('.app-header').inert=expand;
  $('.filebar').inert=expand;
  $('.inspector').inert=expand;
  syncTransport();
  if (!expand) $('#largeView').focus({preventScroll:true});
}
$('#largeView').onclick=()=>expandView(!$('#editor').classList.contains('expanded'));

// Subject selection, correction and low-confidence review
function goToPosition(t) {
  if (!isReady()) return;
  pausePlayback();
  selectTab('subjects',false);
  if (t!=null) seek(t);
  $('#sourceCanvas').focus({preventScroll:true});
  if (!$('#editor').classList.contains('expanded')) bringToTop($('#viewer'));
}
$('#reviewLegend').onclick=()=>{
  if (!isReady() || !state.reviews.length) return;
  // Use displayed frames, not floating-point timestamps. A weak sample
  // between two frames must not trap the shortcut on the same frame.
  const next=state.reviews.find(r=>frameIndex(state.media,r.worst)>+$('#seek').value);
  goToPosition((next || state.reviews[0]).worst);
};
function drawAvatar(dest,source,point) {
  const {width:w,height:h}=source;
  const rect=cropFor(point,1,w/h,2.7);
  dest.getContext('2d').drawImage(source,rect.x*w,rect.y*h,rect.w*w,rect.h*h,0,0,dest.width,dest.height);
}
function subjectThumb(subject) {
  const anchor=subject.anchors[0];
  if (!anchor) {
    const empty=element('div','subject-icon');
    empty.append(icon('focus'));return empty;
  }
  const key=[subject.id,anchor.t,anchor.x,anchor.y].join('-');
  if (state.thumbs.has(key)) return state.thumbs.get(key);
  const thumb=newCanvas(90,90);
  const media=state.media,generation=state.generation;
  if (state.thumbs.size>80) state.thumbs.clear();
  state.thumbs.set(key,thumb);
  drawAvatar(thumb,state.picture,anchor);
  if (Math.abs(anchor.t-state.t)>EPS) {
    const s=fitDimensions(media.w,media.h,440);
    const sink=frameSink(media,s,undefined,1);
    readStill(sink,media.origin+anchor.t).then(frame=>{
      if (generation===state.generation && frame) drawAvatar(thumb,frame.canvas,anchor);
    }).catch(()=>{});
  }
  return thumb;
}
function selectSubject(id) {
  if (!isReady()) return;
  pausePlayback();finishName();state.aim=null;
  state.project={...state.project,selected:id};
  state.localFix=false;
  rebuild();refresh();showView('source');
  if (state.dirty) rememberChanges();
}
function renameSubject(id) {
  selectSubject(id);
  state.renamed=id;$('#nameRow').hidden=false;
  $('#subjectName').value=active().name;
  $('#subjectName').placeholder=nameOf(active());
  $('#subjectName').focus();
}
function finishName(cancel=false) {
  const id=state.renamed;
  if (id===null || !state.project) return;
  state.renamed=null;$('#nameRow').hidden=true;
  const subject=state.project.subjects.find(s=>s.id===id);
  const name=$('#subjectName').value.trim();
  if (!cancel && subject && subject.name!==name) applyEdit(withSubject(state.project,{...subject,name}));
}
$('#doneRename').onclick=()=>finishName();
$('#subjectName').onkeydown=e=>{
  if (e.isComposing) return;
  if (e.key==='Enter' || e.key==='Escape') {e.preventDefault();finishName(e.key==='Escape');}
};
function removeSubject(id) {
  if (!isReady()) return;
  pausePlayback();finishName();
  const p=state.project;
  const subjects=p.subjects.filter(s=>s.id!==id);
  if (!subjects.length) subjects.push(makeSubject(1));
  const selected=id===p.selected ? subjects[0].id : p.selected;
  applyEdit({...p,subjects,selected});
  editToast();
}
$('#addSubject').onclick=()=>{
  if (!isReady()) return;
  pausePlayback();finishName();
  const p=state.project;
  if (p.subjects.length>=64) {showToast(tr('maxSubjects'));return;}
  const id=Math.max(...p.subjects.map(s=>s.id))+1;
  state.aim=null;
  applyEdit({...p,subjects:p.subjects.concat(makeSubject(id)),selected:id});
  showView('source');
  $('#sourceCanvas').focus({preventScroll:true});
  if (mobile.matches) $('#viewer').scrollIntoView({block:'center'});
};
function displaySubjects() {
  const list=$('#subjectList'),sub=active();
  list.replaceChildren();
  for (const s of state.project.subjects) {
    const current=s===sub;
    const row=element('div','subject'+(current?' active':''));
    const btn=element('button','subject-select');
    btn.setAttribute('aria-pressed',current);
    const caption=element('div','subject-text');
    caption.append(element('strong','',nameOf(s)),element('small','',
      tr(s.path.length?'tracked':s.anchors.length?'manual':'unselected',{n:s.anchors.length})));
    btn.append(subjectThumb(s),caption);
    btn.onclick=()=>selectSubject(s.id);
    row.append(btn,tool(tr('rename')+' · '+nameOf(s),'pen',()=>renameSubject(s.id)));
    if (s.anchors.length || state.project.subjects.length>1)
      row.append(tool(tr('remove')+' · '+nameOf(s),'remove',()=>removeSubject(s.id)));
    list.append(row);
  }
  $('#track').disabled=state.seeking || !sub.anchors.length;
  $('#trackAll').disabled=state.seeking || !sub.anchors.length;
  $('#track').hidden=!sub.anchors.length || (sub.path.length>0 && !state.localFix);
  setText('#track span',tr(sub.path.length?'retrack':'track'));
  setText('#tapHint',tr(!sub.anchors.length ? (state.demo && state.project.subjects.length===1 ? 'demoHint':'newHint') :
    state.localFix && sub.path.length ? 'fixLocalHint' : state.reviews.length ? 'reviewHint':'fixHint'));
  setText('#subjectLabel',sub.anchors.length ? nameOf(sub) : '');
  const reviews=$('#reviewList');
  $('#review').hidden=!state.reviews.length;
  setText('#reviewCount',state.reviews.length);
  reviews.replaceChildren();
  for (const range of state.reviews) {
    const row=element('div','event alert');
    row.dataset.a=range.a;row.dataset.b=range.b;
    const go=tool(intervalLabel(range.a,range.b),null,()=>goToPosition(range.worst),true);
    const mark=tool(tr('reviewed')+' · '+clock(range.worst,true),'check',()=>{
      const checked=addInterval(sub.checked,{a:range.a,b:range.b});
      applyEdit(withSubject(state.project,{...sub,checked}));
      editToast();
    });
    row.append(go,mark);
    reviews.append(row);
  }
  const edits=$('#editList');
  edits.replaceChildren();
  const events=[
    ...sub.anchors.map(anchor=>({t:anchor.t,type:'anchor',remove:()=>removePosition(anchor)})),
    ...sub.cuts.map(t=>({t,type:'jump',remove:()=>toggleJump(t)})),
    ...sub.gaps.map(g=>({t:g.a,type:'missing',remove:()=>deleteGap(g)}))
  ].sort(byTime);
  for (const event of events) {
    const item=element('div','event');
    const name=tr(event.type)+' · '+clock(event.t,true);
    item.append(tool(name,null,()=>goToPosition(event.t),true),tool(tr('remove')+' · '+name,'remove',event.remove));
    edits.append(item);
  }
  if (!events.length) edits.append(element('p','small',tr('noAdjustments')));
}
function coordinates(e) {
  const box=e.currentTarget.getBoundingClientRect();
  const x=clamp((e.clientX-box.left)/box.width), y=clamp((e.clientY-box.top)/box.height);
  if (e.currentTarget!==overview) return {x,y};
  const r=state.camera.pose(state.t).full;
  return {x:r.x+x*r.w,y:r.y+y*r.h};
}
async function place(point,auto=true) {
  if (!isReady() || state.seeking || state.pendingSeek) return;
  pausePlayback();finishName();
  const sub=active(),first=!sub.anchors.length;
  state.aim=null;
  const anchor={x:clamp(point.x),y:clamp(point.y),t:state.t};
  const updated=addAnchor(sub,anchor);
  applyEdit(withSubject(state.project,updated),{fix:!first});
  if (first && auto) await runAnalysis('track',false);
}
for (const sourceCanvas of [$('#sourceCanvas'),overview]) {
  sourceCanvas.onpointerdown=e=>{
    if (!isReady() || e.button!==0 || !e.isPrimary || state.seeking || state.pendingSeek) return;
    pausePlayback();
    e.preventDefault();
    if (e.pointerId!=='mouse') sourceCanvas.setPointerCapture(e.pointerId);
    sourceCanvas.classList.add('dragging');
    state.drag=e.pointerId;state.aim=coordinates(e);updateFrame();
  };
  sourceCanvas.onpointermove=e=>{
    if (e.pointerId!==state.drag) return;
    state.aim=coordinates(e);updateFrame();
  };
  sourceCanvas.onpointerup=e=>{
    if (e.pointerId!==state.drag) return;
    state.drag=null;sourceCanvas.classList.remove('dragging');
    place(coordinates(e));
  };
  sourceCanvas.onlostpointercapture=sourceCanvas.onpointercancel=e=>{
    if (state.drag!==e.pointerId) return;
    state.drag=null;state.aim=null;sourceCanvas.classList.remove('dragging');updateFrame();
  };
  sourceCanvas.onkeydown=e=>{
    if (!isReady()) return;
    if (e.key==='Enter' || e.key===' ') {
      e.preventDefault();e.stopPropagation();place(state.aim||state.camera.pose(state.t).point);return;
    }
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();e.stopPropagation();pausePlayback();
    const aim=state.aim || state.camera.pose(state.t).point;
    const delta=e.shiftKey ? .04 : .0075;
    state.aim={x:clamp(aim.x+delta*((e.key==='ArrowRight')-(e.key==='ArrowLeft'))),
      y:clamp(aim.y+delta*((e.key==='ArrowDown')-(e.key==='ArrowUp')))};
    updateFrame();
  };
  sourceCanvas.onblur=()=>{if (state.aim && state.drag===null) {state.aim=null;updateFrame();}};
  allowMouseOnlyDrag(sourceCanvas);
}
function removePosition(anchor) {
  const sub=active();
  const anchors=sub.anchors.filter(a=>a!==anchor);
  const next=anchors.length ? {...sub,anchors} : {...sub,anchors,path:[],checked:[]};
  applyEdit(withSubject(state.project,next));
  editToast();
}
$('#keyframe').onclick=()=>{
  if (!isReady()) return;
  pausePlayback();
  const anchor=nearest(active().anchors,state.t);
  if (anchor && Math.abs(anchor.t-state.t)<EPS) removePosition(anchor);
  else place(state.camera.pose(state.t).point,false);
};
function toggleJump(t) {
  if (!isReady()) return;
  pausePlayback();
  const sub=active();
  const rest=sub.cuts.filter(time=>Math.abs(time-t)>EPS);
  const cuts=rest.length===sub.cuts.length ? [...rest,t].sort((a,b)=>a-b) : rest;
  applyEdit(withSubject(state.project,{...sub,cuts}));
  editToast();
}
$('#jump').onclick=()=>toggleJump(state.t);
function deleteGap(g) {
  if (!g || !isReady()) return;
  const sub=active();
  applyEdit(withSubject(state.project,{...sub,gaps:sub.gaps.filter(a=>a!==g)}));
  editToast();
}
$('#missing').onclick=()=>{
  if (!isReady()) return;
  pausePlayback();
  const p=state.project,sub=active(),t=state.t;
  const current=gapAt(sub.gaps,t);
  if (current) {
    if (t>current.a+EPS) place(state.camera.pose(t).point,false);
    else deleteGap(current);
    return;
  }
  const stop=sub.gaps.find(g=>g.a>t)?.a ?? state.media.duration;
  const gap={a:t,b:stop,mode:p.settings.absence};
  const gaps=addInterval(sub.gaps,gap);
  applyEdit(withSubject(p,{...sub,gaps}));
  selectTab('subjects',false);
  if (mobile.matches) $('#missingOptions').scrollIntoView({block:'center'});
};
$('#removeGap').onclick=()=>deleteGap(gapAt(active().gaps,state.t));
$('#findAgain').onclick=async()=>{
  if (!isReady()) return;
  const gap=gapAt(active().gaps,state.t);
  if (!gap || !active().anchors.length) {showToast(tr('noSubject'));return;}
  if (!active().path.length && !await runAnalysis('track',false)) return;
  const from=Math.max(state.t,gap.a)+.16;
  const path=active().path;
  let seenLow=false,first;
  for (let i=lowerBound(path,from);i<path.length-1 && path[i].t<gap.b;i++) {
    if (path[i].c<.5) { seenLow=true;continue; }
    if (path[i].c>=.61 && path[i+1].c>=.57) {
      first ||= path[i];
      if (seenLow) {first=path[i];break;}
    }
  }
  if (first) {seek(first.t);showView('source');}
  showToast(tr(first?'foundReturn':'noReturn'),{duration:5200});
};
function trim(start,end) {
  if (!isReady()) return;
  pausePlayback();
  if (start>=end-EPS) {showToast(tr('invalidTrim'));return;}
  applyEdit({...state.project,start,end});
  editToast();
}
$('#trimStart').onclick=()=>trim(state.t,state.project.end);
$('#trimEnd').onclick=()=>trim(state.project.start,frameAfter(state.media,state.t));
$('#trimReset').onclick=()=>trim(0,state.media.duration);
$('#undo').onclick=()=>moveHistory(false);
$('#redo').onclick=()=>moveHistory(true);
async function runAnalysis(mode,local) {
  if (!isReady()) return false;
  const media=state.media,p=state.project,sub=active();
  if (mode==='track' && !sub.anchors.length) return false;
  const range=mode==='track' ? trackingRange(p,sub,state.t,local) : {a:0,b:media.duration,anchor:null};
  const jobName=mode==='track' ? 'analysing' : mode==='mask' ? 'analysingFaces' : 'analysingMotion';
  let report,usedPattern=false,quick=false;
  const ok=await runJob(jobName,'trackingFailed',async(signal,progress,valid)=>{
    const run=edit=>analyse(media,edit,sub,range,mode,signal,(k,t,point,frame)=>{
      progress(k,clock(t,true)+' / '+clock(media.duration),frame,point);
    });
    let edit=p;
    try {
      const auto=mode==='track' && p.settings.tracking==='auto';
      const scan=mode==='mask' || (mode==='track' && p.settings.mask);
      if ((auto || scan) && typeof Worker==='function' && typeof WebAssembly==='object') {
        const target=auto ? (p.settings.matchFaces?'spotlight/sface':'spotlight/nanodet') : 'spotlight/yunet';
        quick=!await waitForData(target,auto?'startupTracking':'startupFaces','waitAnalysis',auto && !scan);
        valid();
        if (quick) {
          edit={...p,settings:{...p.settings,tracking:'patch'}};
          setText('#progressTitle',tr('patternAnalysis'));
        }
        progress(0,tr(quick?'preparing':auto?'preparingTracker':'preparingFaces'));
      }
      report=await run(edit);
    }
    catch (error) {
      valid();
      // Never remove a requested privacy mask to make analysis succeed.
      if (!['aiFailed','startupFailed'].includes(error.message) || mode!=='track' || p.settings.tracking!=='auto' || p.settings.mask) throw error;
      edit={...p,settings:{...p.settings,tracking:'patch'}};
      usedPattern=true;
      // A broken transfer is temporary. Preserve the choice for a reload.
      if (error.message==='startupFailed') quick=true;
      setText('#progressTitle',tr('patternAnalysis'));
      report=await run(edit);
    }
    valid();
    // Choosing the faster path once must not change the preferred tracker.
    let next=commitAnalysis(quick?p:edit,sub,report,range);
    if (mode==='mask') next={...next,settings:{...next.settings,mask:true}};
    applyEdit(next);
  });
  if (!ok) return false;
  const n=state.reviews.length;
  const message=mode==='track' ? tr(n?'checkTracking':'finishedTracking',{n}) : mode==='mask'
    ? tr('faceCount',{n:report.faces.filter(item=>item.boxes.length).length,total:report.faces.length}) : tr('motionDone');
  const preview=mobile.matches && mode==='track' && state.view==='source' ? {
    actionLabel:tr('preview'),onAction:()=>{
      if (!isReady()) return;
      showView('result');
      $('.view-switch [data-view=result]').focus({preventScroll:true});
      if (!$('#editor').classList.contains('expanded')) bringToTop($('#viewer'));
    }
  } : {};
  if (usedPattern) showToast(tr('patternFallback'),{duration:6000,...preview});
  else if (quick) showToast(tr('quickDone'),{duration:5000,...preview});
  else showToast(message,{tone:'success',...preview});
  return true;
}
$('#track').onclick=()=>runAnalysis('track',!!active().path.length);
$('#trackAll').onclick=()=>runAnalysis('track',false);
$('#scanMotion').onclick=()=>runAnalysis('motion',false);
$('#scanFaces').onclick=()=>runAnalysis('mask',false);

// Framing controls, capability checks and export
function covered(samples,maxGap) {
  const p=state.project;
  if (!samples.length) return false;
  if (samples[0].t>p.start+maxGap || samples.at(-1).t<p.end-maxGap) return false;
  for (let i=1;i<samples.length;i++) {
    if (samples[i].t>p.start && samples[i-1].t<p.end && samples[i].t-samples[i-1].t>maxGap) return false;
  }
  return true;
}
function syncControls() {
  const p=state.project,s=p.settings;
  for (const group of all('[data-segments]')) {
    for (const btn of group.children) btn.setAttribute('aria-pressed',btn.dataset.value===s[group.dataset.segments]);
  }
  for (const el of all('[data-setting]')) {
    const value=s[el.dataset.setting];
    if (el.type==='checkbox') el.checked=value;
    else if (el.value!==String(value)) el.value=String(value);
  }
  $('#matchFaces').disabled=s.tracking==='patch';
  $('#guideField').hidden=s.layout!=='duo';
  $('#audio').disabled=!state.media.audio;
  if (!state.media.audio) $('#audio').checked=false;
  $('#scanFaces').hidden=!s.mask;
  $('#stabilizeHint').hidden=!s.stabilize;
  $('#scanMotion').hidden=!s.stabilize || covered(p.motion,.3);
  setText('#stabilizeHint',tr('motionNote'));
  setText('#zoomValue',s.zoom.toFixed(2)+'×');
  setText('#speedValue',s.speed+' / 5');
  setText('#stabilizeValue',s.stabilize+'%');
  setText('#ratioLabel',s.ratio);
  const [w,h]=outputSize(s);
  $('#sourceView').style.flexGrow=String(clamp(state.media.w/state.media.h,.58,2.2));
  $('#resultView').style.flexGrow=String(clamp(w/h,.56,1.4));
}
function changeSetting(key,value,slider=false) {
  if (!isReady()) return;
  const p=state.project;
  const settings={...p.settings,[key]:value};
  let next={...p,settings};
  if (key==='absence') {
    const sub=active(),g=gapAt(sub.gaps,state.t);
    if (g) next=withSubject(next,{...sub,gaps:sub.gaps.map(item=>item===g ? {...item,mode:value} : item)});
  }
  if (key==='mask' && value && !covered(p.faces,.31)) {
    $('#mask').checked=false;
    runAnalysis('mask',false);
    return;
  }
  if (value===p.settings[key] && key!=='absence') return;
  const first=!slider || state.activeSlider!==key;
  state.activeSlider=slider ? key : null;
  applyEdit(next,{record:first,fix:state.localFix,saveSettings:true,light:slider});
  if (['ratio','quality','bitrate'].includes(key)) probeQuality(state.media);
}
for (const el of all('[data-setting]')) {
  const isRange=el.type==='range';
  el.addEventListener(isRange?'input':'change',()=>{
    const value=el.type==='checkbox' ? el.checked : isRange || el.id==='quality' ? +el.value : el.value;
    changeSetting(el.dataset.setting,value,isRange);
  });
  if (isRange) el.addEventListener('change',()=>{
    state.activeSlider=null;
    if (state.project) refresh();
  });
}
for (const group of all('[data-segments]')) {
  for (const btn of group.children) btn.onclick=()=>changeSetting(group.dataset.segments,btn.dataset.value);
}
function subjectsToExport() {
  return state.batch ? state.project.subjects.filter(s=>s.anchors.length) : [active()];
}
function renderExportOptions() {
  const rows=$('#batch'),p=state.project;
  const ready=p.subjects.filter(s=>s.anchors.length);
  if (ready.length<2) state.batch=false;
  rows.replaceChildren(new Option(nameOf(active()),'one'));
  if (ready.length>=2) rows.add(new Option(tr('allSubjects',{n:ready.length}),'all'));
  rows.value=state.batch ? 'all':'one';
  rows.disabled=ready.length<2;
  if ($('#outputFilename').value!==p.filename) $('#outputFilename').value=p.filename;
  const plan=state.media.plan;
  setText('#audioNote',tr(plan==='silent' || p.settings.audio ? plan : 'soundOff'));
  renderAvailability();
}
function renderAvailability() {
  if (!state.media) return;
  const p=state.project,s=p.settings;
  const subjects=subjectsToExport();
  const clips=subjects.map(sub=>spanDuration(keptSpans(sub,p.start,p.end)));
  const total=clips.reduce((x,y)=>x+y,0);
  const config=videoConfig(state.media,s);
  setText('#exportSummary',config.width+' × '+config.height+' · '+clock(total,true)+' · MP4');
  const bytes=Math.round((config.bitrate+(s.audio && state.media.audio ? 192000 : 0))*total/8);
  setText('#estimate',tr('estimate',{rate:+(config.bitrate/1000000).toFixed(1),size:approximateSize(bytes)}));
  const issue=!subjects.length || subjects.some(sub=>!sub.anchors.length) ? 'noSubject' :
    clips.some(d=>d<EPS) ? 'allCut' :
    s.mask && !covered(p.faces,.31) ? 'noFaces' :
    s.stabilize>0 && !covered(p.motion,.3) ? 'noMotion' :
    s.audio && state.media.plan==='unsupported' ? 'unsupported' :
    state.supported===null ? 'checking' : !state.supported ? 'noEncoder' : '';
  $('#exportHelp').hidden=!issue;
  setText('#exportIssue',issue ? tr(issue) : '');
  const action={noSubject:'chooseSubject',allCut:'checkRange',noFaces:'openFraming',noMotion:'openFraming',
    unsupported:'checkAudio',noEncoder:s.quality>720?'checkQuality':''}[issue];
  $('#resolveIssue').hidden=!action;
  $('#resolveIssue').dataset.issue=issue;
  setText('#resolveIssue span',action?tr(action):'');
  const compatible=(!!state.media.reader && !state.media.reader.software) || state.supported==='software' ||
    state.media.unavailableEncoders?.has(JSON.stringify(config));
  $('#compatNote').hidden=!compatible;
  setText('#compatNote',compatible ? tr('compatMode') : '');
  $('#export').disabled=!!issue;
  $('#trial').disabled=!!issue;
  setText('#export span',state.batch ? tr('makeBatch',{n:subjects.length}) : tr('makeVideo'));
}
// Go to the relevant setting without changing the user's choices or
// starting an analysis. For batches, select the actual empty clip.
$('#resolveIssue').onclick=()=>{
  if (!isReady()) return;
  const issue=$('#resolveIssue').dataset.issue;
  if (issue==='noSubject') return goToPosition();
  let target;
  if (issue==='allCut') {
    const p=state.project;
    const empty=subjectsToExport().find(s=>spanDuration(keptSpans(s,p.start,p.end))<EPS);
    if (empty) selectSubject(empty.id);
    selectTab('subjects',false);
    $('.trim-details').open=true;
    target=$('.trim-details summary');
  } else if (issue==='noFaces' || issue==='noMotion') {
    selectTab('framing',false);
    target=$(issue==='noFaces'?'#scanFaces':'#scanMotion');
  } else if (issue==='unsupported' || issue==='noEncoder') {
    target=$(issue==='unsupported'?'#audio':'#quality');
  }
  if (target) {
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center',behavior:'instant'});
  }
};
async function probeQuality(media) {
  if (!media) return;
  media.encoderChecked=true;
  const token=++state.probe;
  state.supported=null;renderAvailability();
  const s=state.project.settings;
  const result=await supportsMP4(media,s);
  if (state.media!==media || token!==state.probe) return;
  state.supported=result;renderAvailability();
}
$('#batch').onchange=e=>{
  state.batch=e.target.value==='all';
  renderAvailability();
};
$('#outputFilename').oninput=e=>{
  if (!state.project) return;
  AppToast.dismiss();
  state.project={...state.project,filename:e.target.value};
  state.dirty=true;
  rememberChanges();
  // A filename change does not change the encoded media.
  if (state.results.length) renderResults();
};
function resultFilename(result) {
  const stem=safeStem(state.project.filename,'Spotlight',result.batch ? 140 : 220);
  const suffix=result.batch ? '-'+pad(result.index+1)+'-'+safeStem(nameOf(result.subject),'Subject',72) : '';
  return stem+suffix+(result.trial?'-test':'')+'.mp4';
}
const resultDetails = result => result.width+' × '+result.height+' · '+clock(result.duration,true)+' · '+
  approximateSize(result.blob.size)+' MB'+(result.withAudio ? ' · AAC' : '');
function openResult(result) {
  if (!state.results.includes(result) || !isReady()) return;
  pausePlayback();
  const name=resultFilename(result);
  const player=$('#finishedVideo');
  player.src=result.url;
  setText('#resultTitle',name);
  setText('#resultMeta',resultDetails(result));
  const link=$('#downloadResult');link.href=result.url;link.download=name;
  $('#resultDialog').showModal();
}
$('#closeResult').onclick=()=>$('#resultDialog').close();
$('#resultDialog').addEventListener('close',()=>$('#finishedVideo').pause());
$('#resultDialog').onclick=e=>{
  if (e.target!==$('#resultDialog')) return;
  const r=e.target.getBoundingClientRect();
  if (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) e.target.close();
};
function renderResults() {
  const box=$('#resultList');
  $('#results').hidden=!state.expected;
  setText('#resultsHeading',state.expected>state.results.length ?
    tr('partial',{total:state.expected,done:state.results.length}) : tr(state.outputType));
  box.replaceChildren();
  for (const result of state.results) {
    const row=element('div','download-row'),name=resultFilename(result);
    const preview=tool(tr('previewVideo')+' · '+name,null,()=>openResult(result));
    preview.append(element('strong','',name),element('small','',resultDetails(result)));
    const a=element('a','button secondary');
    a.title=tr('download');a.download=name;a.href=result.url;
    a.setAttribute('aria-label',tr('download')+' · '+name);
    a.append(icon('download'),element('span','',tr('download')));
    row.append(preview,a);box.append(row);
  }
  for (const {subject,reason} of state.failures) {
    box.append(element('p','export-failure',tr('failedOutput',{name:nameOf(subject),reason:tr(reason)})));
  }
}
async function exportVideo(trial) {
  if (!isReady() || $('#export').disabled) return;
  const media=state.media;
  const p=state.project;
  const subjects=subjectsToExport();
  const batch=subjects.length>1;
  const pending=[], failures=[];
  const ok=await runJob('rendering','encodeFailed',async(signal,progress,valid)=>{
    try {
      for (let i=0;i<subjects.length;i++) {
        valid();
        const subject=subjects[i];
        const label=(batch ? (i+1)+' / '+subjects.length+' · ' : '')+nameOf(subject);
        progress(i/subjects.length,label);
        try {
          const output=await renderFile(media,p,subject,trial,signal,(k,canvas)=>{
            progress((i+k)/subjects.length,label,canvas);
          });
          valid();
          pending.push({...output,trial,subject,index:i,batch});
        } catch (error) {
          valid();
          if (!batch) throw error;
          failures.push({subject,reason:friendly(error,'encodeFailed')});
        }
      }
    } finally {
      // Completed, independently verified MP4s remain usable if another
      // subject fails or the user cancels during a later encode.
      if (media===state.media && p===state.project && (pending.length || failures.length)) {
        discardResults();
        state.results=pending.map(item=>({...item,url:URL.createObjectURL(item.blob)}));
        state.expected=subjects.length;
        state.failures=failures;
        state.outputType=trial?'trialDone':'exportDone';
      }
    }
  });
  if (ok && !batch && state.results.length===1) openResult(state.results[0]);
  else if (media===state.media && state.expected && (pending.length || failures.length))
    $('#results').scrollIntoView({block:'center'});
}
$('#trial').onclick=()=>exportVideo(true);
$('#export').onclick=()=>exportVideo(false);

// Explicit project exports and atomic, source-bound imports.
$('#saveProject').onclick=()=>{
  if (!isReady()) return;
  finishName();
  const json=saveText(state.project,state.t);
  const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
  const a=element('a');
  a.href=url;a.download=safeStem(state.project.filename)+'.spotlight.json';
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  saveDraft();showToast(tr('savedHint'));
};
$('#openProject').onclick=()=>{if(isReady()) { pausePlayback();$('#projectInput').click(); }};
function installProject(edit,restored=false) {
  pausePlayback();finishName(true);discardResults();changes.clear();AppToast.dismiss();warn('');
  state.aim=null;state.localFix=false;state.batch=false;
  state.project=edit.project;state.dirty=restored;state.supported=null;
  state.thumbs.clear();
  rebuild();refresh();selectTab('subjects',false);
  probeQuality(state.media);seek(edit.t);
  if (!restored) rememberChanges();
  showToast(tr('projectLoaded'),{tone:'success'});
}
inputFile($('#projectInput'),async file=>{
  if (!isReady()) return;
  const generation=state.generation,media=state.media;
  try {
    if (file.size>128*1024*1024) throw Error('invalidProject');
    const text=await file.text();
    if (generation!==state.generation || !isReady()) return;
    const edit=readProject(text,media);
    if ((state.dirty || state.results.length) && !await confirmation('replace')) return;
    if (generation!==state.generation || !isReady()) return;
    installProject(edit);
  } catch (e) { if (generation===state.generation) warn(friendly(e,'invalidProject')); }
});
function refresh() {
  if (!state.media || !state.project) return;
  $('#undo').disabled=!changes.canUndo;
  $('#redo').disabled=!changes.canRedo;
  $('#saveProject').disabled=!active().anchors.length && !state.dirty && !state.project.subjects.some(s=>s.anchors.length);
  syncTransport();syncControls();displaySubjects();drawTimeline();renderExportOptions();renderResults();updateFrame();
}
document.addEventListener('app:languagechange',()=>{
  if (state.warning) setText('#warningText',tr(state.warning));
  AppToast.dismiss();refresh();
});
$('#helpButton').addEventListener('click',pausePlayback);
document.addEventListener('keydown',e=>{
  if (!isReady() || $('dialog[open]') || e.isComposing || e.defaultPrevented) return;
  if (e.key==='Escape' && $('#editor').classList.contains('expanded')) { e.preventDefault();expandView(false);return; }
  if (e.target.closest('input,select,textarea,[contenteditable]')) return;
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z') {
    e.preventDefault();moveHistory(e.shiftKey);return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key==='ArrowRight' || e.key==='ArrowLeft') {
    e.preventDefault();step(e.key==='ArrowRight'?1:-1);
  } else if (e.key===' ' && !e.target.closest('button,a,summary')) {
    e.preventDefault();startPlayback();
  }
});
window.addEventListener('pagehide',event=>{
  if (state.dirty) saveDraft();
  if (!event.persisted) {
    state.job?.control.abort();
    releaseWake(state.job);
    state.media?.dispose();
    discardResults();
  }
});
if (!state.warning) setPhase('empty');
const delivery=startDelivery();
