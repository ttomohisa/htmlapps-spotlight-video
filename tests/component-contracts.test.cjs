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
test('Spotlight Video translates static controls, help and dynamic messages in Japanese and English',()=>{
  const c=vm.createContext({});
  vm.runInContext(read('src/translations.js')+';globalThis.words=translations;',c);
  const dict=c.words;
  assert.deepEqual(Object.keys(dict).sort(),['en','ja']);
  assert.doesNotMatch(read('src/index.template.html'),/[\uac00-\ud7a3]|data-bk-ko|id="languages"/);
  for (const language of ['ja','en']) {
    assert.deepEqual(Object.keys(dict[language]).sort(),Object.keys(dict.en).sort());
    for (const [key,text] of Object.entries(dict[language])) {
      assert.ok(text.trim(),language+' '+key);
      const names=s=>Array.from(s.matchAll(/\{\w+\}/g),m=>m[0]).sort();
      assert.deepEqual(names(text),names(dict.en[key]),language+' '+key);
    }
  }
  for (const m of read('src/index.template.html').matchAll(/data-i18n(?:-title|-aria-label)?="([^"]+)"/g))
    assert.ok(Object.hasOwn(dict.ja,m[1]),m[1]);
  for(const file of ['app','delivery','media','compatibility','project','tracker']) {
    for (const m of read('src/'+file+'.js').matchAll(/\b(?:tr|warn|Error)\('([a-zA-Z]+)'/g))
      if (m[1]) assert.ok(Object.hasOwn(dict.en,m[1]),file+' '+m[1]);
  }
});

test('the app icon uses the Browser Kitty green and white with a full-size rounded background',()=>{
  const svg=read('assets/favicon.svg');
  assert.match(svg,/viewBox="0 0 64 64"/);
  assert.match(svg,/<rect width="64" height="64" rx="16" fill="#16624f"/i);
  const palette=new Set(Array.from(svg.matchAll(/(?:fill|stroke)="(#[0-9a-f]+)"/gi),m=>m[1].toLowerCase()));
  assert.deepEqual(palette,new Set(['#16624f','#fff']));
});

// Keep these app checks in both existing CI test entry points.
require('./spotlight.test.cjs');
