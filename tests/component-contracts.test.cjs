const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const names=['file-picker','file-export','progress-panel','action-toolbar','media-preview','range-slider','segmented-control','empty-state','fullscreen','before-after'];
for(const name of names)test(name+' snippet has valid scripts and no external runtime dependencies',()=>{
 const source=read('components/'+name+'.html');
 for(const m of source.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);
 assert.doesNotMatch(source,/<(?:script|link|iframe)[^>]+(?:src|href)=["']https?:/i);
});
test('file export normalization prevents unsafe names and duplicate suffix',()=>{
 const source=read('components/file-export.html'),ctx=vm.createContext({window:{},TextEncoder});
 vm.runInContext(source.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
 const normalize=ctx.window.AppFileExport.normalize;
 assert.equal(normalize('','txt','fallback'),'fallback.txt');
 assert.equal(normalize('CON.bad:report.txt'),'CON-file.bad-report.txt');
 assert.equal(normalize('test.TXT'),'test.txt');
 assert.equal(normalize(normalize('CON.bad:report.txt')),'CON-file.bad-report.txt');
 assert.equal(normalize('a/b\\c'),'a-b-c.txt');
 assert.equal(normalize('...'),'output.txt');
 assert.throws(()=>normalize('x','../bad'));
 assert.ok(new TextEncoder().encode(normalize('猫'.repeat(120))).length<=240);
});
test('Spotlight Video translates static controls, help and dynamic messages in all three languages',()=>{
  const c=vm.createContext({});
  vm.runInContext(read('src/translations.js')+';globalThis.words=translations;',c);
  const dict=c.words;
  for (const language of ['ja','en','ko']) {
    assert.deepEqual(Object.keys(dict[language]).sort(),Object.keys(dict.en).sort());
    for (const [key,text] of Object.entries(dict[language])) {
      assert.ok(text.trim(),language+' '+key);
      const names=s=>Array.from(s.matchAll(/\{\w+\}/g),m=>m[0]).sort();
      assert.deepEqual(names(text),names(dict.en[key]),language+' '+key);
    }
  }
  for (const m of read('src/index.template.html').matchAll(/data-i18n(?:-title|-aria-label)?="([^"]+)"/g))
    assert.ok(Object.hasOwn(dict.ja,m[1]),m[1]);
  for(const file of ['app','media','project','tracker']) {
    for (const m of read('src/'+file+'.js').matchAll(/\b(?:tr|warn|Error)\('([a-zA-Z]+)'/g))
      if (m[1]) assert.ok(Object.hasOwn(dict.en,m[1]),file+' '+m[1]);
  }
});

// Keep these app checks in both existing CI test entry points.
require('./spotlight.test.cjs');
