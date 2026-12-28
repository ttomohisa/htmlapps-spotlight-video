// Browsers can still suspend a hidden tab or terminate its workers. This
// keeps rendering independent of animation frames and window timer throttling.
function exportThread(core,m) {
  const {encodeSubject,supportsMP4,fitDimensions}=core();
  let input;
  self.postMessage({ready:true});
  self.onmessage=async ({data})=>{
    let started=false;
    try {
      if (!self.VideoEncoder || !self.VideoDecoder || !self.OffscreenCanvas) {
        self.postMessage({fallback:true});
        return;
      }
      const {source,project,subject,trial}=data;
      input=new m.Input({formats:[m.MP4,m.QTFF,m.WEBM],source:new m.BlobSource(source.file,{maxCacheSize:16*1024*1024})});
      const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
      const media={...source,m,video,audio};
      if (!await video.canDecode() || !await supportsMP4(media,project.settings)) {
        self.postMessage({fallback:true});
        return;
      }
      let previous=-Infinity,thumb;
      function progress(ratio,canvas) {
        const now=performance.now();
        if (now-previous<160) return;
        previous=now;
        if (!thumb) {
          const size=fitDimensions(canvas.width,canvas.height,380);
          thumb=new OffscreenCanvas(size.w,size.h);
        }
        if (typeof thumb.transferToImageBitmap==='function') {
          thumb.getContext('2d').drawImage(canvas,0,0,thumb.width,thumb.height);
          const frame=thumb.transferToImageBitmap();
          self.postMessage({ratio,frame},[frame]);
        } else self.postMessage({ratio});
      }
      started=true;
      const output=await encodeSubject(media,project,subject,trial,new AbortController().signal,progress);
      self.postMessage({output});
    } catch (error) {
      self.postMessage(started ? {error:error?.message || 'encodeFailed'} : {fallback:true});
    } finally { input?.dispose(); }
  };
}
async function renderFile(media,project,subject,trial,signal,progress) {
  // WebKit's file: origin cannot reliably read a File cloned to a worker.
  // Keep the original File in the window on that platform.
  const localWebKit=location.protocol==='file:' && navigator.vendor==='Apple Computer, Inc.';
  if (!media.reader && !localWebKit && typeof Worker==='function' && typeof OffscreenCanvas==='function'
      && await supportsMP4(media,project.settings)==='webcodecs') {
    const library=await StandaloneAssets.bytesAsync('media','main');
    abortIf(signal);
    const url=URL.createObjectURL(new Blob([library,'\n;(',exportThread.toString(),')(',sharedEngine.toString(),',Mediabunny);'],{type:'text/javascript'}));
    let worker,stop,startup;
    try {
      const result=await new Promise((resolve,reject)=>{
        worker=new Worker(url);
        startup=setTimeout(()=>resolve(null),10000);
        stop=()=>reject(new DOMException('Cancelled','AbortError'));
        signal.addEventListener('abort',stop,{once:true});
        worker.onerror=e=>{e.preventDefault();resolve(null);};
        worker.onmessageerror=()=>resolve(null);
        worker.onmessage=({data})=>{
          if (data.ready) clearTimeout(startup);
          else if (data.fallback) resolve(null);
          else if (data.error) reject(Error(data.error));
          else if (data.output) resolve(data.output);
          else {
            try { progress(data.ratio,data.frame); }
            finally { data.frame?.close(); }
          }
        };
        const {file,w,h,fps,origin,duration,plan,frames}=media;
        worker.postMessage({source:{file,w,h,fps,origin,duration,plan,frames},project,subject,trial});
      });
      abortIf(signal);
      if (result) return result;
    } catch (error) {
      abortIf(signal);
      // Platform-specific OffscreenCanvas or structured cloning failures
      // can still succeed with a normal canvas in the window.
      if (['noEncoder','audioFailed','allCut'].includes(error.message)) throw error;
    } finally {
      clearTimeout(startup);
      if (stop) signal.removeEventListener('abort',stop);
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  }
  abortIf(signal);
  return encodeSubject(media,project,subject,trial,signal,progress);
}
