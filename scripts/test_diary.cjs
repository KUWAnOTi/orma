// Run with playwright-core and Chrome. All requests are intercepted.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
   const p=await browser.newPage({viewport:{width:375,height:800},permissions:['geolocation'],geolocation:{latitude:38,longitude:140}});
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());p.setDefaultTimeout(4000);
   await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:fs.readFileSync('index.html')}):r.abort());
   await p.addInitScript(()=>{
     const row={title:'Original',category:'food',id:'local',time:12345,rating:2,note:'old',photo:'',version:0,groupId:'g',point:{lat:38,lng:140}};
     if(!localStorage.seeded){localStorage.setItem('yorimichi.diary.v1',JSON.stringify([row]));localStorage.seeded='yes';}
     window.remote={...row,id:'server',title:'Remote',radius:1000};
     window.attempts=0;window.published=0;
     window.google={script:{run:{withSuccessHandler:ok=>({withFailureHandler:fail=>({
       placesStatus:()=>ok({enabled:false}),
       placeIndex:(point,radius,kind,mine)=>ok(mine?(remote?[remote]:[]):[
        {...row,title:'New',time:4},{...row,title:'Gone',time:3},{...row,title:'Old',placeName:'Cafe',time:1}]),
       sharedEntries:()=>ok({rows:[{...row,title:'New'},null,{...row,title:'Old'}]}),
       sharedEntry:()=>ok(remote),
       changeShared:()=>{if(!attempts++)fail(Error('network'));else{window.remote=null;ok();}},
       publishDiary:()=>{if(!published++)fail(Error('network'));else ok();},
       postShared:()=>{window.finishSave=ok;}
     })})}}};
   });
   const tab=name=>p.click('[data-page='+name+']');
   const ready=()=>p.waitForFunction(()=>draftReady);
   await p.goto('https://orma.test');await ready();
   assert.deepEqual(await p.locator('nav button').allTextContents(),['書き残す','地図','自分の日記','だれかの足跡']);
   assert.equal(await p.innerText('[data-kind=food]'),'ごはん');
   assert.equal(await p.innerText('[data-kind=place]'),'おでかけ');
   assert.equal(await p.innerText('label[for=memory]'),'誰かへのひとこと・思い出（任意）');
   assert.equal(await p.innerText('label[for=note]'),'どんな味だった？（任意）');
   assert.equal(await p.innerText('#formHeading'),'新しいあしあと');
   assert.equal(await p.innerText('#locate'),'現在地を残す');
   assert.equal(await p.innerText('#scopeText'),'だれかと共有しない');
   assert(await p.evaluate(()=>['hint','memoryHint'].every(id=>getComputedStyle(el(id)).fontFamily.includes('Noto Sans JP'))));
   assert.equal(await p.evaluate(()=>localStorage.getItem(key)),null);
   assert.equal(await p.evaluate(async()=>(await diary()).length),1);
   await p.fill('#title','Draft');await p.fill('#note','New note');await p.click('#clearDate');
   await p.setInputFiles('#photo',{name:'test.png',mimeType:'image/png',buffer:fs.readFileSync('orma-pin-icon.png')});
   await p.evaluate(()=>draftWrites);await p.reload();await ready();
   assert.equal(await p.innerText('#draftStatus'),'書きかけの日記がありました。');
   assert.equal(await p.inputValue('#title'),'Draft');assert.equal(await p.inputValue('#postedAt'),'');
   assert.equal(await p.evaluate(()=>el('photo').files.length),1);
   await tab('near');await p.click('.thread summary');await p.waitForSelector('article h3');
   assert.equal(await p.locator('article h3').count(),2);
   assert.match(await p.innerText('.thread summary'),/Cafe/);
   await p.click('[data-kind=place]');await tab('write');
   assert.equal(await p.evaluate(()=>category),'food');
   await tab('mine');
   const thread=name=>p.locator('.thread').filter({hasText:name}).first();
   await thread('Original').locator('summary').click();
   await thread('Original').getByText('編集',{exact:true}).click();await p.fill('#note','edited');await p.click('#save');
   await tab('write');assert.equal(await p.inputValue('#note'),'New note');
   await tab('mine');await thread('Remote').locator('summary').click();
   await thread('Remote').getByText('共有をオフにする').click();
   await p.waitForFunction(()=>el('message').textContent.includes('network'));
   await thread('Remote').locator('summary').click();
   await thread('Remote').getByText('共有の変更を再試行').click();
   await p.waitForFunction(()=>el('message').textContent.includes('オフにし'));
   assert.equal(await p.evaluate(async()=>(await diary()).filter(r=>r.title==='Remote'&&!r.pending).length),1);
   await thread('Remote').locator('summary').click();await thread('Remote').getByText('共有をオンにする').click();
   await p.waitForFunction(()=>el('message').textContent.includes('network'));
   await thread('Remote').locator('summary').click();await thread('Remote').getByText('共有の変更を再試行').click();
   await p.waitForFunction(()=>el('message').textContent.includes('オンにし'));
   assert.equal(await p.evaluate(async()=>(await diary()).length),1);
   await tab('write');await p.click('#scope');await p.selectOption('#radius','all');await p.click('#save');
   await p.waitForFunction(()=>!!window.finishSave);assert(await p.evaluate(()=>document.querySelector('main').inert));
   await p.evaluate(()=>finishSave());await p.waitForFunction(()=>!saving);
   assert.equal(await p.evaluate(()=>stored('draft','new')),undefined);
   assert.equal(await p.innerText('#message'),'いつか、だれかに届きますように。');
   await tab('write');await p.click('[data-kind=place]');
   assert.equal(await p.innerText('label[for=note]'),'どんなおでかけだった？（任意）');
   await p.evaluate(()=>{window.google.script.run.withSuccessHandler=ok=>({withFailureHandler:()=>({placeIndex:()=>ok([])})});});
   assert.deepEqual(await p.evaluate(async()=>{
     viewerFix=null;
     window.fixes=0;
     navigator.geolocation.getCurrentPosition=(ok,fail,options)=>{
       if(options.maximumAge!==0 || !options.enableHighAccuracy)throw Error('stale GPS settings');
       ok({coords:{latitude:38+(++fixes)/10000,longitude:140,accuracy:5}});
     };
     await Promise.all([browseGps(),browseGps()]);await browseGps();
     const count=fixes;
     await browseGps(true);
     return [count,fixes];
   }),[1,2]);
   await p.click('#locate');await p.waitForSelector('#firstStep');
   assert.equal(await p.innerText('#firstStep'),'最初のあしあとを残してみませんか？');
   await p.setInputFiles('#photo',{name:'test.png',mimeType:'image/png',buffer:fs.readFileSync('orma-pin-icon.png')});
   assert.deepEqual(await p.evaluate(async()=>{
     await draftWrites;
     const put=IDBObjectStore.prototype.put,keys=[];
     IDBObjectStore.prototype.put=function(...args){
       if(this.name==='draft')keys.push(args[1]);
       return put.apply(this,args);
     };
     try{
       for(let i=0;i<100;i++){
         el('note').value='walk'+i;
         el('note').dispatchEvent(new Event('input',{bubbles:true}));
       }
       flushDraft();await draftWrites;
       return keys;
     }finally{IDBObjectStore.prototype.put=put;}
   }),['new']);
   await p.fill('#title','walk');await p.click('#save');await p.waitForFunction(()=>!saving);
   assert.equal(await p.innerText('#message'),'今日のあしあとを残しました。');
   await tab('near');await p.waitForSelector('#empty');
   assert.equal(await p.innerText('#empty'),'このあたりには、まだあしあとがないみたい。');
   assert.deepEqual(await p.evaluate(async()=>{
     const summary=(await diary()).find(r=>r.title==='walk');
     const entry=await stored('entries',summary.id);
     return [summary.point.lat,fixes,'photo' in summary,'note' in summary,
       entry.photo instanceof Blob,(await photoData(entry.photo)).startsWith('data:image/jpeg;base64,'),
       (await stored('draft','photo'))===undefined];
   }),[38.0004,4,false,false,true,true,true]);
   await tab('write');
   await p.evaluate(()=>{
     navigator.geolocation.getCurrentPosition=ok=>ok({coords:{latitude:38,longitude:140,accuracy:180}});
   });
   await p.click('#locate');await p.fill('#title','poor fix');await p.click('#save');
   await p.waitForFunction(()=>!saving);
   assert.match(await p.innerText('#message'),/180 m/);
   assert.equal(await p.evaluate(async()=>(await diary()).some(r=>r.title==='poor fix')),false);
   await p.evaluate(()=>{livePoint=false;point={lat:37,lng:139};});
   await p.click('#save');await p.waitForFunction(()=>!saving);
   assert.equal(await p.evaluate(async()=>(await diary()).find(r=>r.title==='poor fix').point.lat),37);
   assert.deepEqual(await p.evaluate(()=>{
     showRows(Array.from({length:100},(_,i)=>({id:String(i),title:'Test',category:'food',time:i,source:'private'})));
     const before=el('cards').querySelectorAll('.thread').length;
     el('cards').lastElementChild.click();
     return [before,el('cards').querySelectorAll('.thread').length];
   }),[24,48]);
   // Upgrade a separate existing IndexedDB without changing the original entry or draft.
   const old=await browser.newPage();
   await old.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({
     contentType:'text/html',body:r.request().url().endsWith('/seed')?'<!doctype html>':fs.readFileSync('index.html')
   }):r.abort());
   await old.goto('https://upgrade.test/seed');
   await old.evaluate(()=>new Promise((resolve,reject)=>{
     const db=indexedDB.open('orma-diary',1);
     db.onupgradeneeded=()=>{
       db.result.createObjectStore('entries').put({id:'old',title:'Before',time:1,photo:'legacy',memory:'secret'},'old');
       db.result.createObjectStore('draft').put({category:'food',fields:{title:'Before draft'}},'new');
     };
     db.onsuccess=()=>{db.result.close();resolve();};
     db.onerror=()=>reject(db.error);
   }));
   await old.goto('https://upgrade.test/');
   await old.waitForFunction(()=>draftReady);
   assert.deepEqual(await old.evaluate(async()=>{
     const [summary]=await diary();
     return [summary.title,summary.hasMemory,'photo' in summary,(await stored('entries','old')).photo,el('title').value];
   }),['Before',true,false,'legacy','Before draft']);
   await old.close();
   assert.deepEqual(errors,[]);console.log('Import, draft/photo, categories, history, edit, sharing retries, save lock, GPS freshness, Blob storage and pagination passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
