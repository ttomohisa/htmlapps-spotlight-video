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
