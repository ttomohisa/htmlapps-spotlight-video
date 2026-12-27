function abortIf(signal) {
  if (signal.aborted) throw new DOMException('Cancelled','AbortError');
}
let mediaLibrary;
function library() {
  // Wrap the classic build as an ES module to keep its name private.
  return mediaLibrary ||= (async()=>{
    const source=await StandaloneAssets.bytesAsync('media','main');
    const url=URL.createObjectURL(new Blob([source,'\nexport default Mediabunny;'],{type:'text/javascript'}));
    try { return (await import(url)).default; }
    finally { URL.revokeObjectURL(url); }
  })();
}
function fitDimensions(w, h, limit) {
  const scale = Math.min(1, limit / Math.max(w,h));
  return { w: Math.max(1,Math.round(w*scale)), h: Math.max(1,Math.round(h*scale)) };
}
function filmstripTimes({duration,origin,reader},count) {
  // The sample already has an index of independently decodable pictures.
  // Pick one within each thumbnail's time span to avoid decoding dozens
  // of unseen frames on a phone. Seeking still uses exact timestamps.
  const span=duration/count;
  return Array.from({length:count},(_,i)=>{
    const target=(i+.45)*span;
    const key=reader?.keyframes && nearest(reader.keyframes,target,asIs);
    return origin+(key>=i*span && key<(i+1)*span ? key : target);
  });
}
const giveTime = () => new Promise(resolve => setTimeout(resolve,0));
async function sourceTag(file) {
  // Detect the wrong original without reading a multi-GB file into memory.
  // This is a convenience fingerprint, not a full-file integrity guarantee.
  const part = Math.min(file.size,65536);
  const pieces = [0,.25,.5,.75,1].map(k => {
    const a = Math.floor(k*(file.size-part));
    return file.slice(a,a+part);
  });
  const bytes = await new Blob(pieces).arrayBuffer();
  try {
    if (globalThis.crypto?.subtle) {
      const hash = await crypto.subtle.digest('SHA-256',bytes);
      return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
    }
  } catch { /* The API can exist but reject calls from a file viewer. */ }
  // Some local document viewers withhold Web Crypto. Keep project identity
  // byte-for-byte portable to secure contexts and avoid new window globals.
  const script=await StandaloneAssets.bytesAsync('fingerprint','main');
  const url=URL.createObjectURL(new Blob([
    'const globalThis={},module={exports:{}},exports=module.exports;\n',
    script,'\nexport default module.exports;'
  ],{type:'text/javascript'}));
  try { return (await import(url)).default(bytes); }
  finally { URL.revokeObjectURL(url); }
}
async function audioPlan(m,audio) {
  if (!audio) return 'silent';
  try {
    const codec = await audio.getCodec();
    if (codec === 'aac' && await audio.getDecoderConfig()) return 'copy';
    if (await audio.canDecode() && await m.canEncodeAudio('aac',{
      sampleRate:await audio.getSampleRate(), numberOfChannels:await audio.getNumberOfChannels(),bitrate:192000
    })) return 'encode';
  } catch { /* The user decides whether a silent export is acceptable. */ }
  return 'unsupported';
}
async function readStill(sink,stamp) {
  const frame=await sink.getCanvas(stamp+1e-7);
  if (frame) return frame;
  // Some WebKit H.264 decoders need more input at a GOP boundary before
  // yielding the first sample. Sequential decode supplies the lookahead.
  for await (const first of sink.canvases(stamp-EPS)) return first;
  return null;
}
// A single failed module load or first picture must not send the sample
// straight back to a device decoder that may supply black frames. Retry
// once on the next task, releasing the partial reader before trying again.
async function openDemoPreview(media,size,signal) {
  for (let attempt=0;attempt<2;attempt++) {
    abortIf(signal);
    let reader;
    try {
      reader=await demoReader(media,signal);
      const preview=frameSink({...media,reader},size,signal);
      const initial=await readStill(preview,media.origin+media.frames[0]);
      abortIf(signal);
      if (initial) return {reader,preview,initial};
    } catch (error) {
      if (attempt && !signal.aborted) console.warn('Spotlight Video sample decoder unavailable',
        reader ? 'first frame' : 'setup',error?.name,error?.message);
    }
    reader?.dispose();
    abortIf(signal);
    if (!attempt) await giveTime();
  }
  return null;
}
async function openMedia(file, signal, progress, demoBytes=null) {
  if (!file || file.size < 12) throw Error('badFile');
  const m = await library();
  // The packaged clip is already in memory. Avoid re-reading a synthetic
  // File through the browser's blob store, especially after self-extraction.
  const source=demoBytes ? new m.BufferSource(demoBytes) : new m.BlobSource(file,{maxCacheSize:16*1024*1024});
  const input = new m.Input({ formats:[m.MP4,m.QTFF,m.WEBM], source });
  let url, player, reader;
  const dispose = () => {
    reader?.dispose();
    if (player) { player.pause();player.removeAttribute('src');player.load(); }
    if (url) URL.revokeObjectURL(url);
    input.dispose();
  };
  try {
    const video = await input.getPrimaryVideoTrack();
    abortIf(signal);
    if (!video) throw Error('badFile');
    const [w,h,origin,finish,audio,tag,rotation] = await Promise.all([
      video.getDisplayWidth(),video.getDisplayHeight(),video.getFirstTimestamp(),
      video.computeDuration(),input.getPrimaryAudioTrack(),sourceTag(file),video.getRotation()
    ]);
    const duration = finish-origin;
    if (!(w>=2 && h>=2 && w*h <= 87040000 && duration>0 && Number.isFinite(duration))) throw Error('badFile');
    const packets = new m.EncodedPacketSink(video);
    const stamps = [];
    for await (const packet of packets.packets(undefined,undefined,{metadataOnly:true})) {
      abortIf(signal);
      if (Number.isFinite(packet.timestamp) && packet.timestamp >= origin-EPS && packet.timestamp < finish)
        stamps.push(Math.max(0,packet.timestamp-origin));
      if (stamps.length % 4096 === 0) {
        progress(clamp((packet.timestamp-origin)/duration)*.85);
        await giveTime();
      }
    }
    // Presentation timestamps, including B-frames. Frame buttons must never
    // infer timestamps from an average frame rate.
    const frames = Array.from(new Set(stamps)).sort((a,b)=>a-b);
    if (!frames.length) throw Error('badFile');
    const small = fitDimensions(w,h,1600);
    const fps=frames.length/duration;
    const identity = { w,h,size:file.size,tag,frames:frames.length };
    const media={ m,input,video,audio,origin,duration,file,w,h,identity,rotation,fps,frames,dispose };
    let preview,initial;
    if (demoBytes && typeof WebAssembly==='object') {
      const demo=await openDemoPreview(media,small,signal);
      if (demo) {
        reader=media.reader=demo.reader;
        preview=demo.preview;
        initial=demo.initial;
      }
    }
    if (!initial && typeof VideoDecoder==='function' && typeof VideoFrame==='function') {
      try {
        const config=await video.getDecoderConfig();
        if (config && (await VideoDecoder.isConfigSupported(config)).supported) {
          preview=frameSink(media,small);
          initial=await readStill(preview,origin+frames[0]);
        }
      } catch { /* Native playback may support more codecs than WebCodecs. */ }
    }
    abortIf(signal);
    if (!reader?.software) url=URL.createObjectURL(file);
    if (!initial) {
      reader=media.reader=nativeReader(url);
      preview=frameSink(media,small,signal);
      initial=await readStill(preview,origin+frames[0]);
    }
    if (!initial) throw Error('decodeFailed');
    const plan = await audioPlan(m,audio);
    abortIf(signal);
    player = document.createElement('video');
    player.preload=reader?'metadata':'auto';player.playsInline=true;player.muted=true;
    if (url) player.src=url;
    return {...media,plan,player,preview,initial:initial.canvas};
  } catch (error) {
    dispose();throw error;
  }
}
function frameIndex(media,t) {
  return clamp(lowerBound(media.frames,t+EPS,asIs)-1,0,media.frames.length-1);
}
function frameAfter(media,t) {
  return media.frames[frameIndex(media,t)+1] ?? media.duration;
}
function spanFrames(media,span) {
  const start=frameIndex(media,span.a);
  return Math.max(0,lowerBound(media.frames,span.b-EPS,asIs)-start);
}
function videoConfig(media,s) {
  const [width,height]=outputSize(s);
  const rate = clamp(media.fps/30,.8,2);
  const base = {720:5,1080:10,1440:17,2160:34}[s.quality];
  const bitrate = Math.round(base*(s.bitrate === 'high' ? 1.85 : 1)*rate*1000000);
  // Quality mode must not drop frames to stay real-time when saving a file.
  return {width,height,bitrate,latencyMode:'quality',frameRate:clamp(media.fps,1,240)};
}
async function supportsMP4(media,s) {
  const config=videoConfig(media,s);
  if (typeof VideoEncoder==='function' && typeof VideoFrame==='function' &&
      !media.unavailableEncoders?.has(JSON.stringify(config))) {
    // Some WebKit builds stall subsequent local playback if the first
    // codec query is for an encoder. Match the order used for picked files.
    // The embedded sample does not depend on the result of this query.
    if (media.reader?.software && typeof VideoDecoder==='function') {
      media.decoderProbe ??= media.video.getDecoderConfig()
        .then(c=>c && VideoDecoder.isConfigSupported(c)).catch(()=>{});
      await media.decoderProbe;
    }
    try { if (await media.m.canEncodeVideo('avc',config)) return 'webcodecs'; }
    catch { /* Probe the local encoder next. */ }
  }
  if (typeof document!=='undefined' && typeof WebAssembly==='object' && await localEncoderModule()) return 'software';
  return false;
}
const spanDuration = spans => spans.reduce((d,s)=>d+s.b-s.a,0);
// Store completed chunks as Blobs. Ordinary MP4 writers seek to patch
// headers, so honour byte offsets even when a chunk arrives out of order.
function blobTarget(m) {
  const unit = 2*1024*1024;
  const chunks = [];
  let size=0;
  const stream = new WritableStream({
    write({position,data}) {
      size=Math.max(size,position+data.length);
      let offset=0;
      while (offset<data.length) {
        const at=position+offset;
        const idx=Math.floor(at/unit), inner=at%unit;
        const count=Math.min(unit-inner,data.length-offset);
        const old=chunks[idx] || new Blob();
        chunks[idx]=new Blob([old.slice(0,inner),new Uint8Array(Math.max(0,inner-old.size)),
          data.subarray(offset,offset+count),old.slice(inner+count)]);
        offset+=count;
      }
    }
  });
  return {
    target:new m.StreamTarget(stream,{chunked:true,chunkSize:unit}),
    result() {
      for (let i=0;i<Math.ceil(size/unit);i++) {
        if (!chunks[i] || chunks[i].size !== Math.min(unit,size-i*unit)) throw Error('encodeFailed');
      }
      return new Blob(chunks,{type:'video/mp4'});
    }
  };
}
async function writeAudio(media, spans, out, signal) {
  const {m,audio,origin,plan}=media;
  let count=0;
  if (plan === 'copy') {
    // Keep AAC lossless. Choose packets by centre to keep each boundary
    // within half an AAC packet, always rebase from the original time.
    const sink=new m.EncodedPacketSink(audio);
    const decoderConfig=await audio.getDecoderConfig();
    let last=-1;
    for (const s of spans) {
      const start=await sink.getPacket(origin+s.a) || await sink.getFirstPacket();
      if (!start) continue;
      for await (const pkt of sink.packets(start)) {
        abortIf(signal);
        const rel=pkt.timestamp-origin, centre=rel+pkt.duration/2;
        if (centre>=s.b-EPS) break;
        if (centre<s.a-EPS) continue;
        const time=Math.max(0,rel-s.a+s.offset);
        if (time <= last+EPS) continue;
        await out.add(pkt.clone({timestamp:time}),{decoderConfig});
        last=time;count++;
      }
    }
  } else {
    const sink=new m.AudioSampleSink(audio);
    for (const s of spans) {
      const start=origin+s.a, end=origin+s.b;
      for await (const sample of sink.samples(start-.12,end)) {
        let trimmed;
        try {
          abortIf(signal);
          const a=Math.max(0,Math.round((start-sample.timestamp)*sample.sampleRate));
          const b=Math.min(sample.numberOfFrames,Math.round((end-sample.timestamp)*sample.sampleRate));
          if (b<=a) continue;
          trimmed=sample.trim(a,b);
          trimmed.setTimestamp(Math.max(0,sample.timestamp+a/sample.sampleRate-start+s.offset));
          await out.add(trimmed);
          count++;
        } finally { trimmed?.close(); sample.close(); }
      }
    }
  }
  if (!count) throw Error('audioFailed');
  out.close();
}
async function checkMP4(m,blob,config,expected,count,hasSound) {
  const checkInput=new m.Input({formats:[m.MP4],source:new m.BlobSource(blob)});
  try {
    const track=await checkInput.getPrimaryVideoTrack();
    if (!track || await track.getDisplayWidth() !== config.width || await track.getDisplayHeight() !== config.height ||
      Math.abs((await track.computeDuration())-expected) > Math.max(.08,1.1/config.frameRate)) throw Error('encodeFailed');
    if (hasSound && !await checkInput.getPrimaryAudioTrack()) throw Error('audioFailed');
    if ((await track.computePacketStats()).packetCount !== count) throw Error('encodeFailed');
  } finally { checkInput.dispose(); }
}
async function encodeSubject(media,project,subject,trial,signal,progress) {
  const s=project.settings, config=videoConfig(media,s);
  const spans=keptSpans(subject,project.start,project.end,trial ? 3 : Infinity);
  const duration=spanDuration(spans);
  if (!spans.length) throw Error('allCut');
  const {m,origin}=media;
  const encoder=await supportsMP4(media,s);
  if (!encoder) throw Error('noEncoder');
  const withAudio=s.audio && !!media.audio;
  if (withAudio && media.plan==='unsupported') throw Error('audioFailed');
  abortIf(signal);
  const buffer=blobTarget(m);
  const output=new m.Output({target:buffer.target,format:new m.Mp4OutputFormat({fastStart:false})});
  const canvas=newCanvas(config.width,config.height), paint=renderer();
  const camera=buildCamera(project,subject);
  const sink=frameSink(media,media,signal);
  const software=encoder==='software' ? await softwareVideo(m,canvas,config) : null;
  let emitted=false,startupFailed=false;
  const source=software?.source ?? new m.CanvasSource(canvas,{
    codec:'avc',bitrate:config.bitrate,latencyMode:config.latencyMode,keyFrameInterval:1,
    onEncodedPacket:()=>{ emitted=true; }
  });
  // Some phones advertise an encoder but reject its actual configuration.
  // Limit the retry to video startup, before any compressed frame was emitted.
  function videoError(error) {
    startupFailed=!software && !emitted;
    throw error;
  }
  output.addVideoTrack(source);
  let sound;
  if (withAudio) {
    sound=media.plan==='copy' ? new m.EncodedAudioPacketSource('aac') :
      new m.AudioSampleSource({codec:'aac',bitrate:192000});
    output.addAudioTrack(sound);
  }
  let count=0;
  const writeFrames = async () => {
    for (const span of spans) {
      const to=origin+span.b;
      const first=media.frames[frameIndex(media,span.a)];
      let previous=-Infinity;
      for await (const frame of sink.canvases(origin+first-EPS,to)) {
        abortIf(signal);
        const t=frame.timestamp-origin;
        if (t < first-EPS || t+EPS>=span.b || t<=previous+EPS) continue;
        const stamp=Math.max(t,span.a), next=Math.min(span.b,frameAfter(media,t));
        if (next<=stamp+EPS) continue;
        paint(canvas,frame.canvas,camera,stamp);
        try { await (software || source).add(span.offset+stamp-span.a,next-stamp); }
        catch (error) { videoError(error); }
        previous=t;
        count++;
        progress(clamp((span.offset+next-span.a)/duration)*.97,canvas);
        if (typeof document!=='undefined' && count%(software?2:12)===0) await giveTime();
      }
    }
    source.close();
    const expected=spans.reduce((n,span)=>n+spanFrames(media,span),0);
    if (!count || count!==expected) throw Error('encodeFailed');
  };
  let cancelling;
  function cancel() {
    if (output.state==='started' && !cancelling) cancelling=output.cancel().catch(()=>{});
  }
  signal.addEventListener('abort',cancel,{once:true});
  try {
    await output.start();
    abortIf(signal);
    await Promise.all([writeFrames(),sound ? writeAudio(media,spans,sound,signal) : null]);
    abortIf(signal);
    try { await output.finalize(); }
    catch (error) { videoError(error); }
    const blob=buffer.result();
    await checkMP4(m,blob,config,duration,count,withAudio);
    abortIf(signal);
    return {blob,count,duration,width:config.width,height:config.height,withAudio};
  } catch (error) {
    cancel();
    await cancelling;
    if (startupFailed && typeof document!=='undefined') {
      abortIf(signal);
      (media.unavailableEncoders ??= new Set()).add(JSON.stringify(config));
      return encodeSubject(media,project,subject,trial,signal,progress);
    }
    throw error;
  } finally {
    signal.removeEventListener('abort',cancel);
    software?.dispose();
    canvasSize(canvas,1,1);
  }
}
