// Some browsers can play a video but do not expose WebCodecs to the page.
// Share a paused native element for frame reads. It must never change the
// playback position of the user's preview or compete with another seek.
function nativeReader(url) {
  const video=document.createElement('video');
  video.muted=true;
  video.playsInline=true;
  video.preload='auto';
  const lifetime=new AbortController();
  let queue=Promise.resolve();
  video.src=url;
  function waitFor(ready,signal,action) {
    return new Promise((resolve,reject)=>{
      const events=['loadedmetadata','loadeddata','seeked','canplay','error'];
      const timer=setTimeout(()=>end(Error('decodeFailed')),15000);
      function end(error) {
        clearTimeout(timer);
        for (const name of events) video.removeEventListener(name,check);
        signal?.removeEventListener('abort',cancel);
        lifetime.signal.removeEventListener('abort',cancel);
        if (error) reject(error);
        else resolve();
      }
      function cancel() { end(new DOMException('Cancelled','AbortError')); }
      function check() {
        if (video.error) end(Error('noDecoder'));
        else if (ready()) end();
      }
      if (signal?.aborted || lifetime.signal.aborted) return cancel();
      for (const name of events) video.addEventListener(name,check);
      signal?.addEventListener('abort',cancel);
      lifetime.signal.addEventListener('abort',cancel);
      try { action?.();check(); } catch { end(Error('decodeFailed')); }
    });
  }
  return {
    read(canvas,time,signal) {
      const task=queue.then(async()=>{
        await waitFor(()=>video.readyState>=1,signal);
        // Seek inside the sample rather than on its timestamp. Some players
        // round down to their timescale and show the preceding picture.
        const target=clamp(time,0,Number.isFinite(video.duration) ? Math.max(0,video.duration-EPS) : time);
        await waitFor(()=>!video.seeking && video.readyState>=2,signal,()=>{
          if (video.readyState<2 || Math.abs(video.currentTime-target)>EPS) video.currentTime=target;
        });
        if (!video.videoWidth || !video.videoHeight) throw Error('noDecoder');
        // drawImage on a video applies the track's display rotation.
        canvas.getContext('2d',{alpha:false}).drawImage(video,0,0,canvas.width,canvas.height);
      });
      queue=task.catch(()=>{});
      return task;
    },
    dispose() {
      lifetime.abort();
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  };
}
function frameSink(media,size,signal,poolSize=2) {
  const {w,h}=size;
  if (!media.reader) return new media.m.CanvasSink(media.video,{width:w,height:h,fit:'fill',poolSize});
  const {frames,origin,reader}=media;
  const canvas=newCanvas(w,h);
  async function at(index) {
    const start=frames[index],end=frames[index+1] ?? media.duration;
    await reader.read(canvas,origin+start+(end-start)*.35,signal);
    return {canvas,timestamp:origin+start,duration:end-start};
  }
  return {
    getCanvas: stamp=>at(frameIndex(media,stamp-origin)),
    async *canvasesAtTimestamps(stamps) {
      for (const stamp of stamps) yield await at(frameIndex(media,stamp-origin));
    },
    async *canvases(start,end=Infinity) {
      for (let i=frameIndex(media,start-origin);i<frames.length && origin+frames[i]<end-EPS;i++)
        yield await at(i);
    }
  };
}

// The compatibility encoder emits one length-prefixed AVC access unit
// per input frame. Feed those packets through the same MP4 muxer and audio
// path as WebCodecs, so edits, variable timing and validation stay identical.
let avcModule;
async function localEncoderModule() {
  if (!avcModule) {
    avcModule=(async()=>{
      for (const key of ['simd','scalar']) {
        try {
          const bytes=await StandaloneAssets.bytesAsync('avc',key);
          return await WebAssembly.compile(bytes);
        } catch { /* The scalar build also runs without WASM SIMD. */ }
      }
      return null;
    })();
  }
  return avcModule;
}
function avcDescription(sps,pps) {
  // ISO/IEC 14496-15 AVCDecoderConfigurationRecord. The encoder emits
  // baseline profile SPS/PPS and four-byte big-endian NAL unit lengths.
  if (sps.length<4 || !pps.length || sps.length>65535 || pps.length>65535) throw Error('encodeFailed');
  return new Uint8Array([1,sps[1],sps[2],sps[3],255,225,
    sps.length>>8,sps.length&255,...sps,1,pps.length>>8,pps.length&255,...pps]);
}
async function softwareVideo(m,canvas,config) {
  const {width,height,bitrate,frameRate}=config;
  const {exports:api}=await WebAssembly.instantiate(await localEncoderModule());
  api._initialize();
  const kbps=Math.round(bitrate/1000);
  const source=new m.EncodedVideoPacketSource('avc');
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  // h264-mp4-encoder 2.0.0, RGBA input, BT.709, one-second keyframes.
  const encoder=api.hme_encoder_create(width,height,Math.round(frameRate),0,1,frameRate,kbps);
  if (!encoder) throw Error('encodeFailed');
  api.hme_encoder_rate(encoder,3,33,kbps,frameRate,0);
  const bytes=(pointer,size)=>new Uint8Array(api.memory.buffer,pointer>>>0,size);
  let first=true;
  return {
    source,
    async add(timestamp,duration) {
      const addr=api.hme_encoder_input(encoder,0);
      if (!addr) throw Error('encodeFailed');
      bytes(addr,width*height*4).set(ctx.getImageData(0,0,width,height).data);
      const length=api.hme_encoder_encode(encoder,0);
      if (length<=0) throw Error('encodeFailed');
      // The encoder reuses its memory on the next frame. The muxer may
      // retain packets while waiting for the corresponding audio.
      const data=bytes(api.hme_encoder_output(encoder),length).slice();
      const type=api.hme_encoder_is_key(encoder) ? 'key' : 'delta';
      let meta;
      if (first) {
        const sps=bytes(api.hme_encoder_sps(encoder),api.hme_encoder_sps_size(encoder));
        const pps=bytes(api.hme_encoder_pps(encoder),api.hme_encoder_pps_size(encoder));
        const description=avcDescription(sps,pps);
        const hex=Array.from(sps.subarray(1,4),v=>v.toString(16).padStart(2,'0')).join('');
        meta={decoderConfig:{codec:'avc1.'+hex,codedWidth:width,codedHeight:height,description}};
        first=false;
      }
      await source.add(new m.EncodedPacket(data,type,timestamp,duration),meta);
    },
    dispose:()=>api.hme_encoder_destroy(encoder)
  };
}
