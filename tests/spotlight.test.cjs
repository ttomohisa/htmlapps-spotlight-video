'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.resolve(__dirname,'../src',name+'.js'),'utf8');
const core=read('engine').replace('/* SPOTLIGHT CORE */',['geometry','compatibility','media'].map(read).join('\n'));
const context=vm.createContext({APP_CONFIG:{slug:'spotlight-video'},readStorage:()=>null});
const expression=(code)=>vm.runInContext(code,context);
expression(core+'\n'+read('project')+'\n'+read('tracker')+'\n'+read('export-worker'));
function evaluate(code) {return JSON.parse(JSON.stringify(expression('(()=>{'+code+'})()')));}
test('sample startup releases failed readers, retries once and honours cancellation',async()=>{
  const media={origin:0,frames:[0]},size={w:4,h:4};
  for (const failure of ['first','both','cancel']) {
    const control=new AbortController(),disposed=[];
    let starts=0;
    const open=vm.runInNewContext(read('media')+'\nopenDemoPreview',{
      DOMException,setTimeout,console:{warn(){}},
      demoReader:async()=>{
        const attempt=++starts;
        return {attempt,dispose:()=>disposed.push(attempt)};
      },
      frameSink:({reader})=>({getCanvas:async()=>{
        if(failure==='cancel') control.abort();
        if(reader.attempt===1 || failure==='both') throw new Error('decodeFailed');
        return {canvas:'valid'};
      }})
    });
    const result=open(media,size,control.signal);
    if(failure==='cancel') {
      await assert.rejects(result,{name:'AbortError'});
      assert.equal(starts,1);
    } else {
      const opened=await result;
      if(failure==='both') assert.equal(opened,null);
      else assert.equal(opened.initial.canvas,'valid');
      assert.equal(starts,2);
    }
    assert.deepEqual(disposed,failure==='both'?[1,2]:[1]);
  }
});
test('sample decoder prepares AVC configuration for independent keyframe reads',()=>{
  const convert=vm.runInNewContext(read('compatibility')+'\ndemoParameterSets');
  const config=Uint8Array.from([1,66,192,31,255,225,0,3,103,66,192,1,0,2,104,6]);
  assert.deepEqual([...convert(config)],[0,0,0,1,103,66,192,0,0,0,1,104,6]);
  for (const end of [0,5,7,10,11,14,15]) {
    assert.throws(()=>convert(config.slice(0,end)),/decodeFailed/);
  }
});
test('sample thumbnails prefer keyframes inside each cell without changing normal file times',()=>{
  const select=(keys,count)=>evaluate(`return filmstripTimes({duration:8,origin:2,reader:${keys ? JSON.stringify({keyframes:keys}) : 'null'}},${count});`);
  assert.deepEqual(select(null,4),[2.9,4.9,6.9,8.9]);
  assert.deepEqual(select([0,1,4,7],4),[3,4.9,6,9]);
  const keys=Array.from({length:16},(_,i)=>i*.5);
  for (let count=5;count<=20;count++) {
    const stamps=select(keys,count);
    for (const [i,stamp] of stamps.entries()) {
      assert.ok(stamp>=2+8*i/count && stamp<2+8*(i+1)/count);
      if (count<=7) assert.ok(keys.includes(stamp-2));
    }
  }
});
test('sample decoder reads BT.709 planes at their coded stride and discards padding',()=>{
  const paint=vm.runInNewContext(read('compatibility')+'\ndemoPixels');
  const image={width:4,height:2,data:new Uint8ClampedArray(32)};
  const base=4,stride=6,rows=4;
  const buf=new Uint8Array(base+stride*rows*1.5);
  // First pair is black and white. The next two pixels are red. Leave
  // two unused Y columns and two unused rows in the coded picture.
  for (const y of [0,1]) buf.set([16,235,63,63],base+y*stride);
  buf.set([128,102],base+stride*rows);
  buf.set([128,240],base+stride*rows*1.25);
  paint(image,buf,base,stride,rows);
  const line=[0,0,0,255,255,255,255,255,255,1,0,255,255,1,0,255];
  assert.deepEqual([...image.data],[...line,...line]);
  assert.throws(()=>paint(image,buf.subarray(0,-1),base,stride,rows),/decodeFailed/);
  assert.throws(()=>paint(image,buf,0,stride,rows),/decodeFailed/);
});
test('pattern tracking follows a distinct colour through light changes and keeps neutral textures',async()=>{
  const worker=expression('visionWorker(true)');
  await worker.init({options:{auto:false}});
  const w=240,h=136;
  for (const neutral of [false,true]) {
    for (let i=0;i<10;i++) {
      const data=new Uint8ClampedArray(w*h*4);
      const cx=48+i*10,cy=64;
      const bg=neutral ? [80,80,80] : (i%2 ? [223,143,54] : [67,17,80]);
      for (let k=0;k<data.length;k+=4) data.set(bg,k);
      // The second, differently coloured object crosses behind the target.
      for (const x of [180-i*11,cx]) {
        for(let v=-13;v<=13;v++) for(let u=-9;u<=9;u++) {
          const shade=((u+v)&4)*15+125;
          const colour=neutral ? [shade,shade,shade] : [28,135+i*3,102+i*3];
          data.set(x===cx ? colour : [170,50,66],4*((cy+v)*w+x+u));
        }
      }
      const {point}=await worker.step({w,h,data,reset:i===0,t:i/10,
        anchor:i===0?{t:0,x:cx/w,y:cy/h}:null});
      assert.ok(Math.abs(point.x*w-cx)<4 && Math.abs(point.y*h-cy)<4,
        'unexpected track position at '+i+' '+JSON.stringify(point));
    }
  }
});
const fixture=[
  'const media={file:{name:"A.mp4"},identity:{w:1920,h:1080,size:91,tag:"test",frames:7},duration:3,frames:[0,.01,.09,.2,.4,1.1,2]};',
  'const p=makeProject(media), s=p.subjects[0];',
  's.anchors=[{t:.2,x:.2,y:.6},{t:1.1,x:.5,y:.4},{t:2,x:.9,y:.6}];'
].join('\n');
test('all supported ratios, resolutions and layouts keep the camera inside the displayed image',()=>{
  const values=evaluate(fixture+
    "const cases=[]; for(const w of [1080,1920,432])for(const h of [1080,1920,432])"+
    "for(const ratio of ['9:16','16:9','1:1'])for(const quality of [720,1080,1440,2160])"+
    "for(const layout of ['duo','solo'])for(const zoom of [1,5]){"+
    "p.source={w,h};p.settings={...p.settings,ratio,layout,quality,zoom};"+
    "const [W,H]=outputSize(p.settings);const cam=buildCamera(p,s),r=cam.pose(2).crop;"+
    "cases.push({W,H,r,w,h,d:cam.layout.detail,ratio,quality,layout});} return cases;");
  assert.equal(values.length,432);
  for(const {W,H,r,w,h,d,ratio,quality,layout} of values) {
    const [a,b]=ratio.split(':').map(Number);
    assert.equal(W*b,H*a);
    assert.equal(Math.min(W,H),quality);
    assert.ok(r.x>=0 && r.y>=0 && r.x+r.w<=1.000001 && r.y+r.h<=1.000001);
    assert.ok(Math.abs((w*r.w)/(h*r.h)-(W*d.w)/(H*d.h))<1e-6);
    assert.equal(d.w*d.h===1,layout==='solo');
  }
});
test('bridge occlusion without smoothing jumps, and flag interpolated positions',()=>{
  const actual=evaluate(fixture+
    's.path=[{t:0,x:0,y:.1,c:1},{t:.4,x:0,y:0,c:.2},{t:.8,x:1,y:.5,c:1}];'+
    'const before=sharedEngine().bridge(s.path.map(v=>({...v})),[]);'+
    'const after=sharedEngine().bridge(s.path.map(v=>({...v})),[.3]);'+
    'return [before[1],after[1],reviewRanges(s,0,3),sharedEngine().sample(s.anchors,.9,[1.1]).x];');
  assert.equal(actual[0].x,.5);assert.ok(actual[0].bridged);
  assert.equal(actual[1].x,0);assert.equal(actual[2].length,1);assert.equal(actual[3],.2);
});
test('a brief sequence of ambiguous person matches cannot pull the camera to another performer',()=>{
  const result=evaluate(fixture+`
    s.anchors=[];
    s.path=[{t:0,x:.25,y:.5,c:.8},{t:.1,x:.65,y:.5,c:.52},
      {t:.2,x:.64,y:.5,c:.4},{t:.3,x:.62,y:.5,c:.53},{t:.4,x:.35,y:.5,c:.8}];
    const camera=buildCamera(p,s);
    const sample=camera.pose(.2);
    const reviews=reviewRanges(s,0,1);
    const cut=buildCamera(p,{...s,cuts:[.15]}).pose(.2).point;
    const long=buildCamera(p,{...s,path:s.path.map(v=>({...v,t:v.t*5}))}).pose(1).point;
    return {sample,reviews,cut,long,original:s.path[2]};
  `);
  assert.ok(Math.abs(result.sample.point.x-.3)<1e-6);
  assert.ok(Math.abs(result.sample.crop.x+result.sample.crop.w/2-.3)<.03);
  assert.equal(result.sample.point.c,.4);
  assert.equal(result.reviews.length,1);
  assert.equal(result.original.x,.64);
  assert.equal(result.cut.x,.64);
  assert.equal(result.long.x,.64);
});
test('trimmed, overlapping and cut intervals produce a continuous output timeline',()=>{
  const actual=evaluate(fixture+
    "s.gaps=addInterval([{a:0,b:3,mode:'hold'}],{a:.4,b:1.1,mode:'cut'});"+
    "return [s.gaps,keptSpans(s,.2,2),keptSpans(s,.2,2,.5),frameIndex(media,.088),frameAfter(media,.2)];");
  assert.equal(actual[0].length,3);assert.equal(actual[0][2].mode,'hold');
  assert.deepEqual(actual[1],[{a:.2,b:.4,offset:0},{a:1.1,b:2,offset:.2}]);
  assert.ok(Math.abs(actual[2][1].b-1.4)<1e-6);
  assert.equal(actual[3],1);assert.equal(actual[4],.4);
});
test('source-bound project round-trip discards unknown properties and rejects broken coordinates',()=>{
  const value=evaluate(fixture+
    'const raw=JSON.parse(saveText(p,1.1));raw.vector=[1,2];raw.subjects[0].anchors[0].embedding=[2,3];'+
    'const restored=readProject(JSON.stringify(raw),media);return restored;');
  assert.equal(value.t,1.1);
  assert.ok(!('vector' in value.project));
  assert.deepEqual(value.project.subjects[0].anchors[0],{t:.2,x:.2,y:.6});
  for(const change of ['p.source={...p.source,tag:"wrong"}','p.version=5','p.settings.speed=8',
    's.anchors[1].x=4','s.cuts=[2,1]','s.gaps=[{a:0,b:.3,mode:"unknown"}]',
    's.anchors[0].t=2','p.end=999','p.faces=[{t:1,boxes:[{w:0}]}]']) {
    assert.throws(()=>evaluate(fixture+change+';return readProject(saveText(p,1),media);'),/wrongVideo|invalidProject/);
  }
});
test('history is reversible, redo is cleared by the next edit, and retrack stays between neighbours',()=>{
  const value=evaluate(fixture+
    "const stack=historyStack();stack.record(p);const q=withSubject(p,addAnchor(s,{t:.4,x:.1,y:.1}));"+
    "const backup=stack.undo(q);const r=trackingRange(q,currentSubject(q),.4,true);"+
    "const undo=stack.canRedo;stack.record(backup);return [backup.subjects[0].anchors.length,r.a,r.b,undo,stack.canRedo];");
  assert.deepEqual(value,[3,.2,1.1,true,false]);
});
test('face blur keeps the tracked face only on confident visible frames',()=>{
  const value=evaluate(fixture+
    "p.faces=[{t:.2,boxes:[{x:.2,y:.56,w:.06,h:.1},{x:.7,y:.45,w:.07,h:.13}]}];"+
    "const cam=buildCamera(p,s),pose=cam.pose(.2),f=sharedEngine().bystanders;"+
    "return [f(cam,pose,.2).map(b=>b.x),f(cam,{...pose,gap:{mode:'wide'}},.2).length];");
  assert.deepEqual(value,[[.7],2]);
});
test('filenames handle paths, extensions and reserved names',()=>{
  assert.deepEqual(evaluate("return ['CON','...','a/b:c.MP4','A\\u0000B',''].map(s=>safeStem(s));"),
    ['Spotlight','Spotlight','a_b_c','A_B','Spotlight']);
});
test('overview brackets account for stabilization, source edges and letterboxing',()=>{
  const box=evaluate("const {guideRect,fitRect}=sharedEngine();"+
    "const view=fitRect({x:20,y:0,w:300,h:300},2);"+
    "return guideRect({x:.1,y:.1,w:.8,h:.8},{x:0,y:.5,w:.5,h:.5},view);");
  assert.deepEqual(box,{x:20,y:150,w:150,h:75});
});
test('the user can turn off the overview marks and preserve the choice in an edit',()=>{
  assert.deepEqual(evaluate(fixture+"const on=p.settings.guide;p.settings.guide=false;"+
    "return [on,readProject(saveText(p,0),media).project.settings.guide];"),[true,false]);
  assert.throws(()=>evaluate(fixture+"p.settings.guide='yes';return readProject(saveText(p,0),media)"),/invalidProject/);
});
test('variable-rate intervals count each source frame that reaches the output',()=>{
  const frames=evaluate(fixture+
    "return [[0,3],[.01,.4],[.012,.055],[.05,.09],[1.1,2],[2,3]].map(([a,b])=>sharedEngine().spanFrames(media,{a,b}));");
  assert.deepEqual(frames,[7,3,1,1,1,1]);
});
