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
// Convert the bundled AVC configuration record's sequence and picture
// parameter sets to Annex B. Each keyframe must work after a random seek.
function demoParameterSets(description) {
  const bytes=new Uint8Array(description);
  if (bytes[0]!==1 || (bytes[4]&3)!==3) throw Error('decodeFailed');
  const prefix=[];
  let i=5;
  for (const mask of [31,255]) {
    const count=bytes[i++]&mask;
    if (!count) throw Error('decodeFailed');
    for (let j=0;j<count;j++) {
      const n=bytes[i]*256+bytes[i+1];
      i+=2;
      if (!n || i+n>bytes.length) throw Error('decodeFailed');
      prefix.push(0,0,0,1,...bytes.subarray(i,i+n));
      i+=n;
    }
  }
  return new Uint8Array(prefix);
}
// tinyh264 0.0.7 ships an Emscripten binary inside its JS loader. The
// build checks the binary digest before embedding it. The short symbols
// are that exact version's exports. It only needs heap growth and memcpy.
// Instantiate from bytes so no second JS module or blob URL is needed.
function createDemoDecoder(module) {
  const imports={a:{
    a(requested) {
      const size=requested>>>0;
      const pages=Math.ceil((size-memory.buffer.byteLength)/65536);
      try {
        if (pages>0) memory.grow(pages);
        return 1;
      } catch { return 0; }
    },
    b(dest,src,length) {
      new Uint8Array(memory.buffer).copyWithin(dest,src,src+length);
    }
  }};
  const {c:memory,d:initialize,e:init,f:malloc,g:free,h:decode,i:shutdown,j:allocate,k:release}=
    new WebAssembly.Instance(module,imports).exports;
  initialize();
  return {memory,init,malloc,free,decode,shutdown,allocate,release};
}
function demoFrames({module,units,w,h,capacity}) {
  const api=createDemoDecoder(module);
  const context=api.allocate(), input=api.malloc(capacity), result=api.malloc(12);
  if (!context || !input || !result || api.init(context,0)!==0) throw Error('decodeFailed');
  let current=-1;
  return {
    draw(index,data) {
      // Reuse reference pictures for consecutive frames. A random seek
      // starts at the previous IDR. Keep just one converted display frame.
      const start=units[index].key;
      if (current>=index || current<start) current=start-1;
      while (current<index) {
        const packet=units[current+1].data;
        new Uint8Array(api.memory.buffer,input,packet.length).set(packet);
        if (api.decode(context,input,packet.length,result,result+4,result+8)!==1)
          throw Error('decodeFailed');
        current++;
      }
      // Decoding may grow memory and invalidate earlier views.
      const buffer=api.memory.buffer;
      const [base,stride,rows]=new Uint32Array(buffer,result,3);
      demoPixels({width:w,height:h,data},new Uint8Array(buffer),base,stride,rows);
    },
    dispose() {
      api.shutdown(context);
      api.release(context);
      api.free(input);
      api.free(result);
    }
  };
}
function demoThread() {
  let decoder;
  self.onmessage=({data:{source,index,pixels}})=>{
    try {
      if (source) decoder=demoFrames(source);
      decoder.draw(index,pixels);
      self.postMessage(pixels,[pixels.buffer]);
    } catch { self.postMessage(null); }
  };
}
// Playback, seeks, thumbnails and export share one decoder. Pass the
// compiled module and the bundled packets only once. Transfer the same
// RGBA buffer in both directions and serialize access while it is detached.
function demoPictures(source,signal) {
  const {w,h}=source;
  let image=new ImageData(w,h),current=-1,closed=false;
  let worker,url,pending,local,started=false;
  function stopWorker() {
    worker?.terminate();
    worker=null;
    if (url) URL.revokeObjectURL(url);
    url=null;
    pending?.(null);
  }
  if (typeof Worker==='function') {
    try {
      const code=[createDemoDecoder,demoFrames,demoPixels].join('\n')+'\n('+demoThread.toString()+')();';
      url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      worker=new Worker(url,{name:'spotlight-sample'});
      worker.onmessage=({data})=>pending?.(data);
      worker.onerror=event=>{event.preventDefault();stopWorker();};
      worker.onmessageerror=stopWorker;
    } catch { stopWorker(); }
  }
  function request(index) {
    return new Promise(resolve=>{
      // Some file viewers allow worker construction but never deliver a
      // reply. Opening the sample must remain cancellable in this state.
      const timeout=setTimeout(stopWorker,4000);
      pending=frame=>{
        clearTimeout(timeout);
        signal.removeEventListener('abort',stopWorker);
        pending=null;
        resolve(frame);
      };
      signal.addEventListener('abort',stopWorker,{once:true});
      try {
        const pixels=image.data;
        worker.postMessage({source:started?null:source,index,pixels},[pixels.buffer]);
        started=true;
      } catch { stopWorker(); }
    });
  }
  return {
    async get(index) {
      if (closed || signal.aborted) throw new DOMException('Cancelled','AbortError');
      if (current===index) return image;
      if (worker) {
        const data=await request(index);
        if (closed || signal.aborted) throw new DOMException('Cancelled','AbortError');
        if (data instanceof Uint8ClampedArray && data.length===w*h*4) image=new ImageData(data,w,h);
        else {
          // Recover the requested frame locally even after a failed transfer.
          stopWorker();
          image=new ImageData(w,h);
        }
      }
      if (!worker) {
        local??=demoFrames(source);
        local.draw(index,image.data);
      }
      current=index;
      return image;
    },
    dispose() {
      if (closed) return;
      closed=true;
      stopWorker();
      local?.dispose();
      source.units.length=0;
    }
  };
}
// Some mobile video decoders report success but supply black pixels to
// drawImage(), including on seeks. The built-in, silent clip uses a single
// CPU path for playback, thumbnails, tracking and export. Only the sample
// button may select this reader. Never feed it a user file or project data.
async function demoReader(media,signal) {
  const {m,video,frames,w,h}=media;
  const config=await video.getDecoderConfig();
  const prefix=demoParameterSets(config?.description);
  const units=[],keyframes=[];
  let key=-1,capacity=0;
  for await (const packet of new m.EncodedPacketSink(video).packets()) {
    abortIf(signal);
    // The sample uses baseline AVC with no B-frames. Convert each MP4
    // length to a start code and prepend the parameters only at IDRs.
    const offset=packet.type==='key' ? prefix.length : 0;
    const data=new Uint8Array(offset+packet.data.length), view=new DataView(data.buffer);
    if (offset) data.set(prefix);
    data.set(packet.data,offset);
    for (let i=offset;i<data.length;) {
      if (i+4>=data.length) throw Error('decodeFailed');
      const length=view.getUint32(i);
      if (!length || i+4+length>data.length) throw Error('decodeFailed');
      view.setUint32(i,1);
      i+=4+length;
    }
    if (packet.type==='key') {
      key=units.length;
      keyframes.push(frames[key]);
    }
    if (key<0 || Math.abs(packet.timestamp-media.origin-frames[units.length])>EPS) throw Error('decodeFailed');
    units.push({key,data});
    capacity=Math.max(capacity,data.length);
  }
  if (units.length!==frames.length) throw Error('decodeFailed');

  const module=await WebAssembly.compile(StandaloneAssets.bytes('demodecoder','main'));
  abortIf(signal);
  const pictures=demoPictures({module,units,w,h,capacity},signal);
  const surface=newCanvas(w,h);
  const pixels=surface.getContext('2d',{alpha:false,willReadFrequently:true});
  let queue=Promise.resolve();
  return {
    software:true,keyframes,
    read(canvas,time,signal,index) {
      const task=queue.then(async()=>{
        if (signal) abortIf(signal);
        const image=await pictures.get(index);
        if (signal) abortIf(signal);
        const dest=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
        // Preview and export use the real dimensions. Only the timeline and
        // analysis canvases need an intermediate surface for scaling.
        if (canvas.width===w && canvas.height===h) dest.putImageData(image,0,0);
        else {
          pixels.putImageData(image,0,0);
          dest.drawImage(surface,0,0,canvas.width,canvas.height);
        }
      });
      queue=task.catch(()=>{});
      return task;
    },
    dispose() {
      pictures.dispose();
      canvasSize(surface,1,1);
    }
  };
}
function demoPixels({width,height,data},bytes,base,stride,rows) {
  // Limited-range BT.709 I420. The coded height can include bottom
  // padding to a macroblock boundary. Only paint the display rectangle.
  const u=base+stride*rows,v=u+stride*rows/4;
  if (!base || stride<width || rows<height || v+stride*rows/4>bytes.length) throw Error('decodeFailed');
  let dest=0;
  for (let y=0;y<height;y++) {
    const luma=base+y*stride, chroma=(y>>1)*(stride>>1);
    for (let x=0;x<width;x++) {
      const k=chroma+(x>>1),cb=bytes[u+k]-128,cr=bytes[v+k]-128;
      const light=298*(bytes[luma+x]-16)+128;
      data[dest++]=(light+459*cr)>>8;
      data[dest++]=(light-55*cb-136*cr)>>8;
      data[dest++]=(light+541*cb)>>8;
      data[dest++]=255;
    }
  }
}
function frameSink(media,size,signal,poolSize=2) {
  const {w,h}=size;
  if (!media.reader) return new media.m.CanvasSink(media.video,{width:w,height:h,fit:'fill',poolSize});
  const {frames,origin,reader}=media;
  const canvas=newCanvas(w,h);
  async function at(index) {
    const start=frames[index],end=frames[index+1] ?? media.duration;
    await reader.read(canvas,origin+start+(end-start)*.35,signal,index);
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
