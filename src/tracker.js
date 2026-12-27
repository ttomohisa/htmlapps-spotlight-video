// The worker owns all face features. Only the pattern/motion path can
// also run in the page on platforms that cannot create a worker.
function visionWorker(local) {
  'use strict';
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const mix = (a, b, u) => a + u * (b - a);
  const { abs, round, min, max, hypot, floor, sqrt } = Math;
  const sessions = {};
  let models, options, track, previous, lastPerson, lastFace;
  const features = new Map();
  async function init(msg) {
    options = msg.options;
    if (!msg.assets) return;
    const { wasm, ...rest } = msg.assets;
    models = rest;
    ort.env.logLevel = 'error';
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.wasmPaths = { mjs: self.location.href };
  }
  async function run(key, data, w, h) {
    if (!sessions[key]) {
      sessions[key] = await ort.InferenceSession.create(models[key], {
        executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3
      });
      delete models[key];
    }
    const session = sessions[key];
    const input = new ort.Tensor('float32', data, [1, 3, h, w]);
    return session.run({ [session.inputNames[0]]: input });
  }
  // Keep the image aspect and pad symmetrically to the detector's lattice.
  function detectorInput(f, person) {
    const scale = (person ? 416 : 512) / max(f.w, f.h);
    const dx = round(f.w * scale), dy = round(f.h * scale);
    const w = person ? 416 : Math.ceil(dx / 32) * 32;
    const h = person ? 416 : Math.ceil(dy / 32) * 32;
    const l = floor((w - dx) / 2), top = floor((h - dy) / 2);
    const n = w * h, data = new Float32Array(n * 3);
    for (let y = 0; y < dy; y++) {
      const start = min(f.h - 1, floor((y + .5) / scale)) * f.w;
      for (let x = 0; x < dx; x++) {
        const px = 4 * (start + min(f.w - 1, floor((x + .5) / scale)));
        const i = (y + top) * w + x + l;
        const b = f.data[px + 2], g = f.data[px + 1], r = f.data[px];
        data[i] = person ? (b - 103.53) / 57.375 : b;
        data[i + n] = person ? (g - 116.28) / 57.12 : g;
        data[i + 2*n] = person ? (r - 123.675) / 58.395 : r;
      }
    }
    function box(x, y, width, height, score) {
      const x0 = clamp((x - l) / dx), x1 = clamp((x + width - l) / dx);
      const y0 = clamp((y - top) / dy), y1 = clamp((y + height - top) / dy);
      return { x: (x0+x1)/2, y: (y0+y1)/2, w: x1-x0, h: y1-y0, score };
    }
    return { w, h, data, box, scale, l, top };
  }
  function overlap(a,b) {
    const x = max(0, min(a.w, b.w, (a.w+b.w)/2 - abs(a.x-b.x)));
    const y = max(0, min(a.h, b.h, (a.h+b.h)/2 - abs(a.y-b.y)));
    return x*y / (a.w*a.h + b.w*b.h - x*y + 1e-10);
  }
  function suppress(boxes, threshold) {
    const out = [];
    boxes.sort((a,b) => b.score - a.score);
    for (const b of boxes) {
      if (b.w > .004 && b.h > .004 && !out.some(q => overlap(b,q) > threshold)) out.push(b);
      if (out.length >= 100) break;
    }
    return out;
  }
  async function people(f) {
    const d = detectorInput(f, true);
    const tensors = Object.values(await run('nanodet', d.data, d.w, d.h));
    const boxes = [];
    for (const scores of tensors.filter(v => v.dims.at(-1) === 80)) {
      const count = scores.data.length / 80, side = round(sqrt(count));
      const stride = round(d.w / side);
      const reg = tensors.find(v => v.data.length === count * 32 && v.dims.at(-1) === 32).data;
      function distance(start) {
        let a = 0, b = 0;
        for (let j = 0; j < 8; j++) {
          const z = Math.exp(reg[start+j]); a += z*j; b += z;
        }
        return stride*a/b;
      }
      for (let i = 0; i < count; i++) {
        const score = scores.data[i*80]; // COCO class 0
        if (score < .29) continue;
        const left = distance(i*32), top = distance(i*32+8);
        const cx = (i%side)*stride + (stride-1)/2, cy = floor(i/side)*stride + (stride-1)/2;
        boxes.push(d.box(cx - left, cy - top, left + distance(i*32+16), top + distance(i*32+24), score));
      }
    }
    return suppress(boxes, .52);
  }
  async function detectFaces(f) {
    const d = detectorInput(f, false);
    const out = await run('yunet', d.data, d.w, d.h);
    const boxes = [];
    for (const stride of [8,16,32]) {
      const cls = out['cls_'+stride].data, obj = out['obj_'+stride].data;
      const reg = out['bbox_'+stride].data, kps = out['kps_'+stride].data;
      const cols = d.w/stride;
      for (let i = 0; i < cls.length; i++) {
        const score = sqrt(clamp(cls[i]) * clamp(obj[i]));
        if (score < .67) continue;
        const col = i % cols, row = floor(i / cols), j = 4*i;
        const w = Math.exp(reg[j+2])*stride, h = Math.exp(reg[j+3])*stride;
        const b = d.box((col+reg[j])*stride-w/2, (row+reg[j+1])*stride-h/2, w, h, score);
        b.landmarks = Array.from({length:5}, (_, k) => [
          ((col+kps[i*10+2*k])*stride-d.l) / d.scale,
          ((row+kps[i*10+2*k+1])*stride-d.top) / d.scale
        ]);
        boxes.push(b);
      }
    }
    return suppress(boxes, .32);
  }
  // Least-squares 2D similarity transform from the five canonical SFace
  // landmarks to the observed face. Resample raw RGB, channel-first.
  async function embedding(f, face) {
    if (!face || face.w*f.w < 23 || face.h*f.h < 23) return null;
    const ref = [[38.2946,51.6963],[73.5318,51.5014],[56.0252,71.7366],[41.5493,92.3655],[70.7299,92.2041]];
    const points = face.landmarks;
    const mean = arr => arr.reduce(([x,y],p) => [x+p[0]/5,y+p[1]/5],[0,0]);
    const [u,v] = mean(ref), [cx,cy] = mean(points);
    let a = 0,b = 0,n = 0;
    for (let i = 0; i < 5; i++) {
      const x = ref[i][0]-u, y = ref[i][1]-v, j = points[i][0]-cx, k = points[i][1]-cy;
      a += x*j+y*k; b += x*k-y*j; n += x*x+y*y;
    }
    a /= n; b /= n;
    const rgb = new Float32Array(3*112*112);
    for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
      const xx = clamp(cx + a*(x-u) - b*(y-v), 0, f.w - 1.001);
      const yy = clamp(cy + b*(x-u) + a*(y-v), 0, f.h - 1.001);
      const off = 4*(floor(yy)*f.w + floor(xx));
      for (let c = 0; c < 3; c++) {
        const i = off + c, j = i + f.w*4;
        rgb[c*112*112+y*112+x] = mix(mix(f.data[i],f.data[i+4],xx%1),mix(f.data[j],f.data[j+4],xx%1),yy%1);
      }
    }
    const vec = Object.values(await run('sface', rgb, 112, 112))[0].data;
    const norm = Math.hypot(...vec);
    return norm > 0 ? Float32Array.from(vec, x => x / norm) : null;
  }
  function linkedFace(person, faces) {
    let best, distance = 1.1;
    for (const f of faces) {
      const d = hypot((f.x - person.x) / (.62*person.w), (f.y - person.y + .31*person.h) / (.36*person.h));
      if (d < distance) { best = f; distance = d; }
    }
    return best;
  }
  function candidates(faces, people) {
    for (const p of people) p.face = linkedFace(p, faces);
    // Permit close-ups and clips where the body detector misses a performer.
    for (const face of faces) if (!people.some(p => p.face === face)) {
      people.push({ ...face, face, faceOnly: true });
    }
    return people;
  }
  function tapped(point, boxes) {
    let chosen, best = 2;
    for (const box of boxes) {
      const dx = abs(point.x-box.x)/box.w, dy = abs(point.y-box.y)/box.h;
      if (dx > .59 || dy > .57) continue;
      const d = hypot(dx,dy)*.65 + (1 - box.score)*.28 + box.w*box.h*.1;
      if (d < best) { best = d; chosen = box; }
    }
    return chosen;
  }
  // A spatial colour histogram plus small RGB texture grid separates
  // different outfits even when two people enter the same search window.
  function appearance(f, box) {
    const bins = new Float32Array(3*64), cells = new Float32Array(6*4*3);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) {
      const px = clamp(floor((box.x + ((x+.5)/16-.5)*box.w*.69)*f.w),0,f.w-1);
      const py = clamp(floor((box.y + ((y+.5)/24-.5)*box.h*.86)*f.h),0,f.h-1);
      const k = (py*f.w+px)*4;
      const idx = floor(y/8)*64 + (f.data[k]>>6)*16 + (f.data[k+1]>>6)*4 + (f.data[k+2]>>6);
      bins[idx] += 1/384;
      const cell = (floor(y/4)*4 + floor(x/4))*3;
      for (let c = 0; c < 3; c++) cells[cell+c] += f.data[k+c]/16;
    }
    return { bins, cells };
  }
  function compare(a,b) {
    let common = 0, texture = 0;
    for (let i = 0; i < a.bins.length; i++) common += sqrt(a.bins[i]*b.bins[i]);
    for (let i = 0; i < a.cells.length; i++) texture += min(120,abs(a.cells[i]-b.cells[i]));
    return .58*common + .42*clamp(1-texture/(a.cells.length*96));
  }
  function bitmapPatch(f, pos, size, context=false) {
    const patch = [];
    // Combine a fine central grid with a sparse, wider ring for objects
    // without a person box. The ring rejects similar-coloured backgrounds.
    const extent=context ? 10 : 6;
    for (let y = -extent; y <= extent; y++) for (let x = -extent; x <= extent; x++) {
      if (max(abs(x),abs(y))>6 && (x+y)%2) continue;
      const dx = round(x*size/12), dy = round(y*size/12);
      const u = round(pos.x*f.w) + dx, v = round(pos.y*f.h) + dy;
      if (u < 0 || u >= f.w || v < 0 || v >= f.h) continue;
      const i = 4*(v*f.w+u);
      patch.push(dx,dy,f.data[i],f.data[i+1],f.data[i+2]);
    }
    return patch;
  }
  // Quantize R-G and B-G. A change in illumination across all three
  // channels leaves these differences intact.
  function colourBin(data,i) {
    return ((data[i]-data[i+1]+256)>>5)+16*((data[i+2]-data[i+1]+256)>>5);
  }
  // Histogram backprojection. Only colours concentrated near the tap
  // and uncommon elsewhere help separate the subject from the stage.
  function subjectColours(f,pos,size) {
    const bins=new Float32Array(256), all=new Uint32Array(256);
    const r=round(size*.47),x0=round(pos.x*f.w),y0=round(pos.y*f.h);
    let area=0,total=0,mean=0,peak=0;
    for (let y=max(0,y0-r);y<min(f.h,y0+r);y++) for (let x=max(0,x0-r);x<min(f.w,x0+r);x++) {
      bins[colourBin(f.data,(y*f.w+x)*4)]++;
      area++;
    }
    for (let y=1;y<f.h;y+=3) for (let x=1;x<f.w;x+=3) {
      all[colourBin(f.data,(y*f.w+x)*4)]++;
      total++;
    }
    for (let i=0;i<bins.length;i++) {
      const p=bins[i]/area;
      bins[i]=p>.003 ? sqrt(p)*max(0,1-8*all[i]/(p*total)) : 0;
      peak=max(peak,bins[i]);
      mean+=p*bins[i];
    }
    if (!peak || mean<peak*.1) return null;
    // A small shift in the light can move a costume across a bin
    // boundary. Give neighbouring colours partial credit only if
    // they too are rare in the background.
    const values=bins.slice();
    for (let i=0;i<bins.length;i++) {
      if (all[i]>=total*.012) continue;
      const near=max(i%16 ? values[i-1] : 0,i%16<15 ? values[i+1] : 0,
        values[i-16] || 0,values[i+16] || 0);
      bins[i]=max(bins[i],near*.62);
    }
    return {bins,mean,step:max(1,round(r/4))};
  }
  function colourSupport(f,{bins,mean,step},x,y) {
    // Compare a 9 by 9 sample with the original density. This still
    // recognises a costume when a turn changes its texture or outline.
    let sum=0;
    for (let v=y-4*step;v<=y+4*step;v+=step) for (let u=x-4*step;u<=x+4*step;u+=step) {
      if (u>=0 && v>=0 && u<f.w && v<f.h) sum+=bins[colourBin(f.data,(v*f.w+u)*4)];
    }
    return sum/(81*mean);
  }
  function matchPatch(f, patch, pred, lost, colours) {
    const x0 = clamp(round(pred.x*f.w),0,f.w-1), y0 = clamp(round(pred.y*f.h),0,f.h-1);
    const unit = min(f.w,f.h), step = max(1,round(unit/96));
    const radius = round(unit * (lost ? .26 : colours ? .17 : .122));
    const motionCost = (lost ? 7 : colours ? 30 : 61)/unit;
    const scale = (colours ? .5 : 1)*5/patch.length;
    let best = Infinity, bx = x0, by = y0, loss = Infinity;
    function test(x,y) {
      const travel=min(14,hypot(x-x0,y-y0)*motionCost);
      const penalty=colours ? 44*max(0,1-colourSupport(f,colours,x,y)/.65) : 0;
      const limit=(best-penalty-travel)/scale;
      if (limit<=0) return;
      let d=0;
      for (let i = 0; i < patch.length; i += 5) {
        const u = x+patch[i], v = y+patch[i+1];
        if (u < 0 || u >= f.w || v < 0 || v >= f.h) d += 70;
        else {
          const k = (v*f.w+u)*4;
          const r=f.data[k]-patch[i+2], g=f.data[k+1]-patch[i+3], b=f.data[k+2]-patch[i+4];
          const light=colours ? (r+g+b)*.2 : 0;
          d += min(colours ? 80 : 112,(abs(r-light)+abs(g-light)+abs(b-light))/3);
        }
        if (d > limit) return;
      }
      const error = d*scale+penalty;
      const cost = error+travel;
      if (cost < best) { bx = x; by = y; best = cost; loss = error; }
    }
    const region = (x,y,r,s) => {
      for (let v = max(0,y-r); v <= min(f.h-1,y+r); v += s)
        for (let u = max(0,x-r); u <= min(f.w-1,x+r); u += s) test(u,v);
    };
    test(x0,y0);
    region(x0,y0,radius,step);
    if (lost || loss > (colours ? 34 : 29)) region(0,0,max(f.w,f.h),max(2,round(unit/55)));
    region(bx,by,step*2,1);
    const distance = hypot((bx-x0)/f.w,(by-y0)/f.h);
    return { x: bx/f.w, y: by/f.h, c: clamp(1-loss/(colours ? 80 : 64) - min(.25,distance*.68)), loss };
  }
  function tinyGray(f) {
    const s = min(1,176/max(f.w,f.h)), w = round(f.w*s), h = round(f.h*s);
    const data = new Uint8Array(w*h);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const i = (floor(y*f.h/h)*f.w+floor(x*f.w/w))*4;
      data[y*w+x] = (f.data[i]+2*f.data[i+1]+f.data[i+2])>>2;
    }
    return { w,h,data };
  }
  // Estimate global translation by robust consensus across textured blocks.
  // Do not let the subject itself dominate the camera-motion estimate.
  function cameraMotion(f) {
    const curr = tinyGray(f), prev = previous;
    previous = curr;
    if (!prev) return { x: 0,y: 0 };
    const { w,h } = curr, dxs=[], dys=[];
    for (let y=12;y<h-12;y+=max(12,floor(h/5))) for (let x=12;x<w-12;x+=max(12,floor(w/6))) {
      if (track && abs(x/w-track.x)<max(.105,track.w*.55) && abs(y/h-track.y)<max(.115,track.h*.55)) continue;
      let best=Infinity,bx=0,by=0,low=255,high=0;
      for (let j=-4;j<=4;j+=2) for(let i=-4;i<=4;i+=2) {
        const p=prev.data[(y+j)*w+x+i]; low=min(low,p); high=max(high,p);
      }
      if (high-low<16) continue;
      for (let v=-7;v<=7;v++) for(let u=-7;u<=7;u++) {
        let sad=(abs(u)+abs(v))*4;
        for (let j=-4;j<=4 && sad<best;j+=2) for(let i=-4;i<=4;i+=2) {
          const k=(y+j)*w+x+i;
          sad+=abs(prev.data[k]-curr.data[k+v*w+u]);
        }
        if(sad<best){ best=sad;bx=u;by=v; }
      }
      if(best<710){dxs.push(bx);dys.push(by);}
    }
    const median = arr => arr.length >= 3 ? arr.sort((x,y)=>x-y)[arr.length>>1] : 0;
    return { x:median(dxs)/w,y:median(dys)/h };
  }

  async function startTrack(f, anchor, boxes) {
    const b = tapped(anchor, boxes);
    const size = b ? clamp(round(min(b.w*f.w,b.h*f.h)*.68),14,min(f.w,f.h)*.18)
      : max(16,round(min(f.w,f.h)*.17));
    let signature = null;
    if (b && options.matchFaces && b.face) {
      if (!features.has(anchor.t)) features.set(anchor.t,await embedding(f,b.face));
      signature = features.get(anchor.t);
    }
    // A face tap should stay on the face even when a performer turns.
    // If there is a full person box and distinctive clothing below the
    // tap, match that patch and project its movement back to the tap.
    let patchPoint=anchor, patchOffset=0, colours=null;
    if (b && !b.faceOnly && b.h*f.h>size*1.5 &&
        anchor.y<b.y-.1*b.h && abs(anchor.x-b.x)<.4*b.w) {
      const torso={x:anchor.x,y:b.y};
      colours=subjectColours(f,torso,size);
      if (colours) {
        patchPoint=torso;
        patchOffset=(torso.y-anchor.y)/b.h;
      }
    }
    const patch = bitmapPatch(f,patchPoint,size,!b);
    track = { ...anchor, vx:0, vy:0, lost:0, patch, recent:patch, patchOffset,
      colours:colours || subjectColours(f,anchor,size), size,
      w:b?.w || size/f.w, h:b?.h || size/f.h,
      profile:b && appearance(f,b), signature, checkedAt:anchor.t,
      offsetX:b ? (anchor.x-b.x)/b.w : 0, offsetY:b ? (anchor.y-b.y)/b.h : 0,
      faceOnly:!!b?.faceOnly, lastGood:anchor.t };
    return { x:anchor.x,y:anchor.y,c:1,w:track.w,h:track.h,person:!!b,matched:!!signature };
  }
  async function follow(f, boxes, afterCut) {
    const tr = track, dt = min(.4,abs(f.t-tr.t));
    const pred = {x:clamp(tr.x+tr.vx*dt), y:clamp(tr.y+tr.vy*dt)};
    if (afterCut) tr.lost = 5;
    let detected=false;
    const shift=tr.patchOffset*tr.h;
    let found = matchPatch(f,tr.patch,{x:pred.x,y:pred.y+shift},tr.lost > 0,tr.colours);
    found.y=clamp(found.y-shift);
    if (!tr.colours && found.c < .75 && !tr.lost && tr.recent !== tr.patch) {
      const alt = matchPatch(f,tr.recent,pred,false);
      if (alt.c > found.c + .14 && found.c > .21) found = {...alt,c:alt.c-.1};
    }
    // A lit wall or fixture can resemble a dark subject when it vanishes.
    // Require a substantially better patch match for a discontinuous jump.
    // A confirmed person or face can still override this gate below.
    const travel=hypot(found.x-pred.x,found.y-pred.y);
    const plausible=clamp(.066 + .19*abs(f.t-tr.lastGood),.07,.30);
    if ((travel>plausible || (tr.lost && travel>.115)) && found.c<.67) {
      found.c=min(found.c,.4);
    }
    if (tr.profile && boxes.length) {
      const scored = [];
      for (const b of boxes) {
        const x = clamp(b.x+tr.offsetX*b.w), y = clamp(b.y+tr.offsetY*b.h);
        const dist = hypot((x-pred.x)/max(.085,tr.w),(y-pred.y)/max(.1,tr.h));
        const proximity = Math.exp(-dist*1.45);
        const likeness = compare(tr.profile, appearance(f,b));
        const scale = min(b.h,tr.h)/max(b.h,tr.h);
        const score = .53*likeness + .24*proximity + .1*scale + .13*b.score;
        scored.push({x,y,b,dist,likeness,score,identity:null});
      }
      scored.sort((a,b)=>b.score-a.score);
      // Only re-embed faces when identity is uncertain. Slow inference and
      // multiple nearby candidates otherwise swamp short mobile clips.
      const ambiguous = scored[1] && scored[0].score-scored[1].score < .15;
      const needsIdentity = tr.lost || ambiguous || afterCut || scored[0].likeness < .49;
      if (tr.signature && needsIdentity && (afterCut || abs(f.t-tr.checkedAt) >= .48)) {
        tr.checkedAt = f.t;
        for (const c of scored.filter(c=>c.b.face).slice(0,3)) {
          const vec = await embedding(f,c.b.face);
          if (!vec) continue;
          c.identity = vec.reduce((s,v,i)=>s+v*tr.signature[i],0);
          if (c.identity >= .38) c.score = max(c.score,.8) + .19*c.identity;
          else if (c.identity < .2) c.score -= .29;
        }
        scored.sort((a,b)=>b.score-a.score);
      }
      const hit = scored[0];
      const strongFace = hit.identity >= .38;
      if (strongFace || (hit.score > .48 && hit.likeness > .45 && (hit.dist < 1.05 || hit.likeness > .65))) {
        const agrees = hypot((found.x-hit.x)/tr.w,(found.y-hit.y)/tr.h) < .35;
        // When two detections are similarly plausible, a distant body
        // needs support from the patch or face. Avoid switching people
        // during a brief overlap. Allow reacquisition after a cut or loss.
        const uncertainJump = ambiguous && hit.dist > 1.1 && !afterCut && tr.lost < 2;
        if (agrees || strongFace || (!uncertainJump && (found.c < .62 || tr.lost || hit.score > .68))) {
          const r = agrees && found.c > .62 ? .53 : 1;
          let c = max(hit.score, agrees ? found.c : .0);
          if (!strongFace && (ambiguous || hit.dist > 1.1 || tr.lost > 1)) c = min(c,.53);
          detected=true;
          found = { x:mix(found.x,hit.x,r),y:mix(found.y,hit.y,r),c:clamp(c), matched:strongFace };
          tr.w = mix(tr.w,hit.b.w,.55); tr.h = mix(tr.h,hit.b.h,.55);
        }
      }
    }
    // Only a detection in this frame can support a weak patch match.
    const confident = found.c >= (detected ? .49 : tr.colours ? .60 : .58);
    if (!confident) found.c=min(found.c,.45);
    const x = confident ? found.x : tr.lost < 3 ? pred.x : tr.x;
    const y = confident ? found.y : tr.lost < 3 ? pred.y : tr.y;
    // A position correction after a crossing should not become the
    // predicted velocity for the next frame.
    if (afterCut || tr.lost > 1 || (confident && hypot(x-pred.x,y-pred.y)>.075)) {
      tr.vx=0; tr.vy=0;
      found.c = min(found.c, .52);
    } else if (dt > .0001) {
      tr.vx = clamp(mix(tr.vx,(x-tr.x)/dt,.62),-1.25,1.25);
      tr.vy = clamp(mix(tr.vy,(y-tr.y)/dt,.62),-1.25,1.25);
    }
    if (confident) {
      tr.lost=0;
      tr.lastGood=f.t;
      if (!tr.colours && found.c > .75) tr.recent = bitmapPatch(f,found,tr.size,!tr.profile);
    } else {
      tr.lost++;
      tr.vx*=.82;tr.vy*=.82;
    }
    tr.x=x;tr.y=y;tr.t=f.t;
    return {x,y,c:found.c,w:tr.w,h:tr.h,matched:!!found.matched};
  }
  async function step(f) {
    if (f.reset) { track=null;previous=null;lastPerson=lastFace=-Infinity; }
    const motion = cameraMotion(f);
    const detect = options.auto && (f.anchor || f.cut || abs(f.t-lastPerson) > (track?.lost ? .15 : .32));
    const scan = (options.scan || (detect && options.matchFaces)) &&
      (f.anchor || f.cut || detect || abs(f.t-lastFace) > .14);
    const faces = scan ? await detectFaces(f) : [];
    if (scan) lastFace = f.t;
    const persons = detect ? await people(f) : [];
    if (detect) lastPerson = f.t;
    const boxes = detect ? candidates(faces,persons) : [];
    let point = null;
    if (f.anchor) point = await startTrack(f,f.anchor,boxes);
    else if (track) point = await follow(f,boxes,f.cut);
    return {point,motion,boxes:scan ? faces.map(({x,y,w,h})=>({x,y,w,h})) : null};
  }
  if (local) return {init,step};
  self.onmessage = async event => {
    try {
      const msg = event.data;
      const value = msg.init ? await init(msg) : await step(msg);
      self.postMessage({value});
    } catch (error) { self.postMessage({error:String(error?.message || error).slice(0,320)}); }
  };
}

async function tracker(options, signal) {
  const needsAI = options.auto || options.scan;
  async function inPage() {
    if (needsAI) throw Error('aiFailed');
    const processor=visionWorker(true);
    await processor.init({options});
    return {
      async step(frame) {
        await giveTime();
        abortIf(signal);
        return processor.step(frame);
      },
      close() {}
    };
  }
  if (typeof Worker!=='function' || (needsAI && typeof WebAssembly!=='object')) return inPage();
  const assets = needsAI ? {} : null;
  let loader = needsAI ? await StandaloneAssets.textAsync('ort','loader') : '';
  if (needsAI) {
    // File-origin WebKit rejects dynamic imports of a second blob: URL
    // inside a worker. Link the pinned single-threaded factory in the same
    // classic worker. Keep the library unmodified in the embedded archive.
    const glue = await StandaloneAssets.textAsync('ort','glue');
    const end = glue.indexOf('export default ortWasmThreaded;');
    const dynamic = '(await import(/*webpackIgnore:true*/e)).default';
    if (end < 0 || !glue.includes('Ha??=f.locateFile?') || !loader.includes(dynamic)) throw Error('aiFailed');
    const factory = glue.slice(0,end).replaceAll('import.meta.url','self.location.href')
      .replace('Ha??=f.locateFile?', 'Ha??=f.wasmBinary?"embedded.wasm":f.locateFile?');
    loader = factory + '\n' + loader.replace(dynamic,'ortWasmThreaded');
    assets.wasm = await StandaloneAssets.bytesAsync('ort','wasm');
    if (options.auto) assets.nanodet = await StandaloneAssets.bytesAsync('spotlight','nanodet');
    if (options.scan || options.matchFaces) assets.yunet = await StandaloneAssets.bytesAsync('spotlight','yunet');
    if (options.auto && options.matchFaces) assets.sface = await StandaloneAssets.bytesAsync('spotlight','sface');
  }
  abortIf(signal);
  const url = URL.createObjectURL(new Blob([loader,'\n(',visionWorker.toString(),')();'],{type:'text/javascript'}));
  let worker;
  try { worker = new Worker(url); } catch { URL.revokeObjectURL(url);return inPage(); }
  let rejectPending,closed=false;
  const close = () => {
    if (closed) return;
    closed=true;
    worker.terminate();
    URL.revokeObjectURL(url);
    signal.removeEventListener('abort',close);
    rejectPending?.(new DOMException('Cancelled','AbortError'));
    rejectPending = null;
  };
  signal.addEventListener('abort',close,{once:true});
  function request(data,transfer) {
    abortIf(signal);
    return new Promise((resolve,reject) => {
      rejectPending = reject;
      const fail = err => {
        rejectPending = null;
        console.warn('Vision worker',String(err).slice(0,350));
        reject(new Error(needsAI ? 'aiFailed' : 'trackingFailed'));
      };
      worker.onerror = event => { event.preventDefault();fail(event.message); };
      worker.onmessage = ({data}) => {
        rejectPending = null;
        if (data.error) fail(data.error);
        else resolve(data.value);
      };
      worker.postMessage(data,transfer);
    });
  }
  try {
    await request({init:true,options,assets},assets ? Object.values(assets).map(v=>v.buffer) : []);
    return { close, step:frame=>request(frame,[frame.data.buffer]) };
  } catch (error) {
    close();
    abortIf(signal);
    if (needsAI) throw error;
    return inPage();
  }
}
function motionResiduals(samples) {
  // Remove smooth pans. A jump is a new motion origin, never a shake.
  let x=0,y=0,left=0;
  const path=samples.map(p => {
    if (p.cut) { x=0;y=0; }
    x+=p.x; y+=p.y;
    return {t:p.t,x,y,cut:p.cut};
  });
  return path.map((p,i) => {
    if (p.cut) left=i;
    let sx=0,sy=0,weight=0;
    for (let j=Math.max(left,i-6);j<Math.min(path.length,i+7);j++) {
      if (j>i && path[j].cut) break;
      const k=Math.max(0,1-Math.abs(path[j].t-p.t)/.42);
      sx+=path[j].x*k;sy+=path[j].y*k;weight+=k;
    }
    return {t:p.t,x:clamp(p.x-sx/weight,-.2,.2),y:clamp(p.y-sy/weight,-.2,.2)};
  });
}
function sampleFrames(media, subject, range, tracking) {
  const {a,b,anchor} = range;
  const chosen = new Map();
  const add = (t, manual) => {
    const time = nearest(media.frames,t,asIs);
    if (time >= a-EPS && time <= b+EPS) {
      const old=chosen.get(time);
      chosen.set(time,{t:time,anchor:manual || old?.anchor || null});
    }
  };
  for (let i=0;i<=Math.ceil((b-a)*10);i++) add(Math.min(b,a+i/10));
  if (tracking) for (const m of subject.anchors) if (m.t>=a-EPS && m.t<=b+EPS) add(m.t,m);
  for (const t of subject.cuts) if (t>=a && t<=b) add(t);
  const ordered=Array.from(chosen.values()).sort(byTime);
  if (!tracking) return [ordered];
  const idx=ordered.findIndex(item=>item.anchor === anchor);
  if (idx<0) throw Error('trackingFailed');
  const passes=[ordered.slice(idx)];
  if (idx>0) passes.push(ordered.slice(0,idx+1).reverse());
  return passes;
}
async function analyse(media, project, subject, range, mode, signal, progress) {
  const tracking = mode === 'track';
  const auto = tracking && project.settings.tracking === 'auto';
  const scan = mode === 'mask' || (tracking && project.settings.mask);
  const matchFaces = auto && project.settings.matchFaces;
  const passes=sampleFrames(media,subject,range,tracking);
  const total=passes.reduce((sum,p)=>sum+p.length,0);
  const {w,h} = fitDimensions(media.w,media.h,(auto || scan) ? 576 : 352);
  const sink=frameSink(media,{w,h},signal);
  const c=newCanvas(w,h), ctx=c.getContext('2d',{alpha:false,willReadFrequently:true});
  const worker=await tracker({auto,scan,matchFaces},signal);
  const path=[],faces=[],motion=[];
  let done=0, persons=0,matches=0;
  try {
    // CanvasSink can decode forward sequentially. Reverse only small blocks
    // for the pre-anchor pass, bounding RAM independent of clip duration.
    for (const [passIndex,pass] of passes.entries()) {
      const reverse = passIndex===1;
      let last = null;
      const displacement=[];
      async function send(frame) {
        abortIf(signal);
        frame.reset = last===null;
        const at = last===null ? Infinity : subject.cuts[lowerBound(subject.cuts,Math.min(frame.t,last)+EPS,asIs)];
        frame.cut = at <= Math.max(frame.t,last??0)+EPS;
        const result=await worker.step(frame);
        abortIf(signal);
        const t=frame.t;
        if (!reverse || last!==null) {
          if (result.point) {
            const {x,y,w,h,c,person,matched} = result.point;
            if (![x,y,w,h,c].every(Number.isFinite)) throw Error('trackingFailed');
            path.push({t,x,y,w,h,c});
            if (person) persons++;
            if (matched) matches++;
          }
          if (result.boxes) faces.push({t,boxes:result.boxes});
        }
        displacement.push({t,...result.motion,cut:frame.cut});
        progress(++done/total,t,result.point,c);
        last=t;
      }
      const block = reverse ? 24 : pass.length;
      if (!block) continue;
      for (let start=0;start<pass.length;start+=block) {
        const list=pass.slice(start,start+block);
        if (reverse) list.reverse();
        const buffer=[];
        let i=0;
        for await (const frame of sink.canvasesAtTimestamps(list.map(item=>media.origin+item.t+1e-7))) {
          abortIf(signal);
          const sample=frame || await readStill(sink,media.origin+list[i].t);
          if (!sample) throw Error('decodeFailed');
          ctx.drawImage(sample.canvas,0,0,w,h);
          const item={ ...list[i++], data:ctx.getImageData(0,0,w,h).data,w,h };
          if (reverse) buffer.push(item);
          else await send(item);
        }
        while (buffer.length) {
          const item=buffer.pop();
          ctx.putImageData(new ImageData(item.data,w,h),0,0);
          await send(item);
        }
      }
      motion.push(...motionResiduals(displacement).slice(reverse ? 1 : 0));
    }
    abortIf(signal);
    return {path:path.sort(byTime),motion:motion.sort(byTime),faces:faces.sort(byTime),persons,matches};
  } finally { worker.close(); }
}
