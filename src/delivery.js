// The browser is still parsing the same HTML while the editor is running.
// Keep large payloads out of JS source. Count text node lengths while the
// parser is writing and read each completed part exactly once.
function startDelivery() {
  const panel=$('#startup'),reload=$('#startupReload'),meter=$('#startupProgress');
  const changed=new EventTarget();
  let total=0;
  const parts=assetBundle.order.map(name=>{
    const [id,key]=name.split('/');
    const asset=assetBundle.dependencies[id].assets[key];
    const length=4*Math.ceil(asset.storedBytes/3);
    total+=length;
    return {name,asset,length,end:total};
  });
  const targets=new Map(parts.map(part=>[part.name,part.end]));
  let index=0,committed=0,received=0,lastChange=Date.now(),timer,failed=false;
  const has=name=>committed>=targets.get(name);
  const slow=()=>Date.now()-lastChange>=12000;
  function render() {
    if (index===parts.length) return;
    const delayed=slow();
    const loadingSample=!state.media && !has('spotlight/demo');
    const stage=!has('avc/simd')?'startupVideo':loadingSample?'startupDemo':'startupTracking';
    const message=failed?'startupFailed':delayed?'startupSlow':stage;
    const detail=failed || delayed ? (location.protocol==='file:'?'startupFile':'startupRetryHint') :
      !has('avc/simd')?'startupChoose':loadingSample?'startupOpen':'startupEdit';
    panel.classList.toggle('failed',failed);
    panel.dataset.state=failed?'failed':delayed?'slow':'loading';
    setText('#startupMessage',tr(message));
    setText('#startupDetail',tr(detail));
    setText('#startupReload',tr('reload'));
    reload.hidden=!failed && !delayed;
    meter.hidden=failed;
    if (received) meter.value=received/total;
    else meter.removeAttribute('value');
    setText('#startupPercent',failed || !received?'':Math.min(99,Math.floor(100*received/total))+'%');
  }
  function update() {
    clearTimeout(timer);
    const stream=$('#assetStream');
    let partial=0;
    // Avoid cloning the growing text string while the parser is writing.
    const node=stream?.firstElementChild;
    for (let n=node?.firstChild;n;n=n.nextSibling) if (n.nodeType===3) partial+=n.length;
    if (committed+partial>received) lastChange=Date.now();
    received=committed+partial;
    if (index===parts.length) {
      panel.hidden=true;
      meter.value=1;
      setText('#startupPercent','100%');
      document.body.dataset.assets='ready';
      stream.remove();
    } else {
      if (failed) {
        document.body.dataset.assets='failed';
        $('#chooseVideo').disabled=$('#chooseFiles').disabled=!has('avc/simd');
        $('#demoButton').disabled=!has('spotlight/demo');
        position();
      } else timer=setTimeout(update,220);
      render();
    }
    changed.dispatchEvent(new Event('progress'));
  }
  // A tiny inline script immediately following each complete part sends
  // the event. Never let a partial decoder, clip or model reach its reader.
  function accept(event) {
    const marker=event.target;
    if (marker.parentElement?.id!=='assetStream' || failed) return;
    const part=parts[index],node=marker.previousElementSibling;
    const text=node?.textContent;
    if (!part || node?.dataset.part!==part.name || text.length!==part.length || /[^A-Za-z0-9+/=]/.test(text)) {
      failed=true;
    } else {
      part.asset.base64=text;
      node.remove();
      committed=part.end;
      index++;
    }
    marker.remove();
    update();
  }
  // Opening and analysis share the editor's cancel button. An early request
  // only waits for its own dependencies, and never restarts after cancellation.
  function waitFor(name,signal,notify,alternative) {
    abortIf(signal);
    if (has(name)) return Promise.resolve(true);
    return new Promise((resolve,reject)=>{
      function finish(value,error) {
        changed.removeEventListener('progress',check);
        signal.removeEventListener('abort',cancel);
        if (alternative) {
          alternative.hidden=true;
          alternative.removeEventListener('click',skip);
        }
        if (error) reject(error);else resolve(value);
      }
      function cancel() { finish(false,new DOMException('Cancelled','AbortError')); }
      function skip() { finish(false); }
      function check() {
        if (has(name)) finish(true);
        else if (failed || !targets.has(name)) finish(false,Error('startupFailed'));
        else notify(Math.min(.999,received/targets.get(name)),slow());
      }
      if (alternative) {
        alternative.hidden=false;
        alternative.addEventListener('click',skip);
      }
      changed.addEventListener('progress',check);
      signal.addEventListener('abort',cancel,{once:true});
      check();
    });
  }
  reload.onclick=async()=>{
    if (state.media && !await AppConfirm.ask({title:tr('reload'),message:tr('reloadConfirm'),
      confirmLabel:tr('reload'),cancelLabel:tr('cancel'),tone:'danger'})) return;
    if (!reload.hidden && !panel.hidden) location.reload();
  };
  document.addEventListener('app:languagechange',render);
  document.addEventListener('spotlight:part',accept);
  document.addEventListener('DOMContentLoaded',()=>{
    document.removeEventListener('spotlight:part',accept);
    if (index!==parts.length) {
      failed=true;
      update();
      $('#assetStream')?.remove();
    }
  },{once:true});
  // Keep the file and sample buttons at a fixed position as the status goes
  // away. In the editor the same panel sits under the subject instructions.
  function position() {
    if (failed && (state.media || !has('avc/simd'))) $('#warning').after(panel);
    else if (state.media) $('#tapHint').after(panel);
    else $('#openHint').before(panel);
    render();
  }
  function showRecovery() {
    if (panel.hidden || reload.hidden) return;
    // A stalled face scan can be cancelled on Framing while the normal
    // transfer panel is inside the hidden Subject tab.
    if (panel.closest('[hidden]')) $('#warning').after(panel);
    panel.scrollIntoView({block:'center',behavior:'instant'});
    reload.focus({preventScroll:true});
  }
  position();
  document.body.dataset.assets='loading';
  update();
  delete document.body.dataset.starting;
  return {has,waitFor,position,showRecovery};
}
