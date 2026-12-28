'use strict';
// Inspect the saved non-fragmented MP4 without loading the app's muxer or
// depending on the host OS having a native H.264 player. Test files only.
const assert=require('node:assert/strict');
function boxes(bytes) {
  const list=[];
  for(let p=0;p<bytes.length;) {
    const type=bytes.toString('ascii',p+4,p+8);
    const length=bytes.readUInt32BE(p);
    const size=length===1 ? Number(bytes.readBigUInt64BE(p+8)) : length||bytes.length-p;
    const header=length===1 ? 16 : 8;
    assert.ok(size>=header && p+size<=bytes.length,'invalid '+type+' box');
    list.push({type,bytes:bytes.subarray(p+header,p+size)});
    p+=size;
  }
  return list;
}
function child(bytes,key) {
  const it=boxes(bytes).find(b=>b.type===key);
  assert.ok(it,'missing '+key);
  return it.bytes;
}
module.exports=function inspect(bytes) {
  const moov=child(bytes,'moov');
  assert.ok(child(bytes,'mdat').length>0);
  const tracks=boxes(moov).filter(box=>box.type==='trak').map(box=>box.bytes);
  const kind=t=>child(child(t,'mdia'),'hdlr').toString('ascii',8,12);
  const track=tracks.find(t=>kind(t)==='vide');
  assert.ok(track);
  const tkhd=child(track,'tkhd');
  const mdia=child(track,'mdia'),mdhd=child(mdia,'mdhd');
  const timeScale=mdhd.readUInt32BE(mdhd[0]===1 ? 20 : 12);
  const duration=(mdhd[0]===1 ? Number(mdhd.readBigUInt64BE(24)) : mdhd.readUInt32BE(16))/timeScale;
  const table=child(child(mdia,'minf'),'stbl');
  return {
    width:tkhd.readUInt32BE(tkhd.length-8)/65536,height:tkhd.readUInt32BE(tkhd.length-4)/65536,
    codec:child(table,'stsd').toString('ascii',12,16),duration,
    frames:child(table,'stsz').readUInt32BE(8),audio:tracks.some(t=>kind(t)==='soun')
  };
};
