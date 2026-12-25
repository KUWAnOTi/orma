// Exercise server behavior without touching the real Drive.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const props={}, cache=new Map();
let calls=0,version=0;
const center={lat:38.263,lng:140.87};
const row={id:'a',owner:'owner',title:'Test',placeName:'Cafe',groupId:'g',category:'food',radius:1000,
  point:center,note:'A',memory:'secret',time:1,rating:4,photo:''};
const ctx=vm.createContext({
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v})},
  CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),
    putAll:items=>Object.entries(items).forEach(([k,v])=>cache.set(k,v)),
    getAll:keys=>Object.fromEntries(keys.map(k=>[k,cache.get(k)]))})},
  Utilities:{getUuid:()=>String(++version)},
  Drive:{Files:{list:()=>{calls++;return {files:[{id:'a',name:'post-a.json',description:ctx.indexDescription_(row)}]};}}}
});
vm.runInContext(fs.readFileSync('Code.gs','utf8'),ctx);
ctx.member_=()=> 'viewer';ctx.folder_=()=>({id:'test'});
ctx.getPost_=id=>{if(id==='gone')throw Error();return {...row,id};};
ctx.HtmlService={createHtmlOutputFromFile:()=>({
  setTitle(){return this;},setFaviconUrl(url){this.url=url;return this;},addMetaTag(){return this;}
})};
assert.match(ctx.doGet().url,/orma-pin-icon[.]png$/);
assert.match(ctx.doGet({parameter:{home:'1'}}).url,/orma-home-512[.]png$/);
const pin=ctx.placeIndex(center,1000,'food')[0].mapPoint;
assert.equal(ctx.placeIndex(null,'all','food').length,0);
assert.equal(ctx.placeIndex(center,1000,'food',true).length,0);
assert.equal(ctx.placeIndex(center,100,'all',false,true).length,0);
ctx.member_=()=>row.owner;
assert.equal(ctx.placeIndex(center,100,'all',false,true).length,1);
assert.deepEqual({...ctx.placeIndex(null,'all','all',true)[0].mapPoint},center);
ctx.member_=()=> 'viewer';
assert.equal(calls,1);
assert.equal(ctx.openMemory('a',center,100),'secret');
assert.throws(()=>ctx.openMemory('a',pin,'all'));
assert.throws(()=>ctx.openMemory('a',null,'all'));
assert.throws(()=>ctx.openMemory('a',{...center,lat:38.265},1000));
const waves=[];
ctx.ScriptApp={getOAuthToken:()=> 'test'};
ctx.UrlFetchApp={fetchAll:requests=>{
  const ids=Array.from(requests,r=>new URL(r.url).pathname.split('/').pop());
  waves.push(ids);
  return requests.map(({url},i)=>{
    const id=ids[i];
    const value=url.includes('alt=media')?{...row,id}:
      {id,name:'post-a.json',parents:[id==='outside'?'elsewhere':'test'],trashed:id==='gone'};
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(value)};
  });
}};
const batch=ctx.sharedEntries(['a','gone','b','outside','a'],center,1000);
assert.deepEqual(waves,[['a','gone','b','outside'],['a','b']]);
assert.equal(batch.rows[3],null);assert.equal(batch.rows[4].id,'a');
assert.equal(batch.rows[1],null);assert.equal(batch.rows[2].id,'b');
assert(!('memory' in batch.rows[0]));assert(!('owner' in batch.rows[0]));
ctx.invalidateIndex_({id:'test'},'b',{...row,title:'B'});
assert.equal(ctx.placeIndex(center,1000,'food').length,2);
ctx.invalidateIndex_({id:'test'},'b',{...row,title:'Updated'});
assert.equal(ctx.placeIndex(center,1000,'food').find(item=>item.id==='b').title,'Updated');
ctx.invalidateIndex_({id:'test'},'b',{...row,radius:'all'});
const manual=ctx.placeIndex(center,100,'all',false,true);
assert.equal(manual.length,1);assert.equal(manual[0].id,'b');assert(!('mapPoint' in manual[0]));
assert.equal(ctx.placeIndex({...center,lat:38.265},100,'all',false,true).length,0);
ctx.invalidateIndex_({id:'test'},'b',null);
assert.equal(ctx.placeIndex(center,1000,'food').length,1);
assert.equal(calls,1);
ctx.invalidateIndex_();ctx.placeIndex(center,1000,'food');assert.equal(calls,2);
assert.throws(()=>ctx.record_({...row,point:null},'viewer'));
assert.equal(ctx.record_(row,'viewer').placeName,'Cafe');
for(let i=-8999;i<=8999;i+=7){
  const p={lat:i/100,lng:179.999};
  const q=ctx.approximatePoint_(p);
  assert(ctx.point_(q) && ctx.distance_(p,q)>100);
}
console.log('Visibility, memory, grouping, cache and history checks passed');

// A lost response after publishing must not produce a second Drive file.
let creates=0,updates=0;
ctx.LockService={getScriptLock:()=>({waitLock(){},releaseLock(){}})};
Object.assign(ctx.Utilities,{DigestAlgorithm:{SHA_256:1},computeDigest:()=>[1,2,3],newBlob:value=>value});
ctx.Drive.Files.list=()=>({files:creates?[{id:'saved'}]:[]});
ctx.Drive.Files.create=()=>{creates++;return {id:'saved'};};
ctx.Drive.Files.update=()=>{updates++;};
ctx.Drive.Files.get=()=>({trashed:false});
ctx.publishDiary(row);ctx.publishDiary(row);assert.equal(creates,1);
ctx.getPost_=()=>({...row,version:1});
assert.throws(()=>ctx.changeShared('a',1,null));
ctx.member_=()=>row.owner;
assert.throws(()=>ctx.changeShared('a',0,row));
assert.equal(updates,0);
ctx.changeShared('a',1,row);assert.equal(updates,1);
ctx.Drive.Files.get=()=>({trashed:true});
ctx.changeShared('a',1,null);assert.equal(updates,1);
console.log('Duplicate publish, ownership, version checks and withdrawal retry passed');
