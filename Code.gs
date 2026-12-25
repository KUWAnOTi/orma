function doGet(e) {
  member_();
  return HtmlService.createHtmlOutputFromFile('index').setTitle('Orma')
    .setFaviconUrl(e?.parameter?.home==='1'
      ? 'https://raw.githubusercontent.com/KUWAnOTi/orma/orma-icons/orma-home-512.png'
      : 'https://raw.githubusercontent.com/KUWAnOTi/orma/orma-icons/orma-pin-icon.png')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}

function member_() {
  const email = Session.getActiveUser().getEmail().trim().toLowerCase();
  if (!email) throw Error('Googleアカウントを確認できません。組織のアカウントでログインしてください。');
  const settings = PropertiesService.getScriptProperties();
  const allowed = key => (settings.getProperty(key) || '').split(',').map(value => value.trim().toLowerCase());
  const domain = email.split('@')[1];
  if (allowed('MEMBERS').includes(email) || (domain && allowed('ALLOWED_DOMAINS').includes(domain))) return email;
  const fileId = (settings.getProperty('MEMBERS_FILE_ID') || '').trim();
  if (fileId) {
    const file = Drive.Files.get(fileId,{supportsAllDrives:true,fields:'trashed,mimeType'});
    if (!file.trashed && file.mimeType === 'text/plain') {
      const listed = driveText_(fileId).split(/\r?\n/).some(line => line.trim().toLowerCase() === email);
      if (listed) return email;
    }
  }
  throw Error('このGoogleアカウントにはOrmaの利用権限がありません。');
}

// Count attempts before sending them, including failures. All users share this budget.
function placesBudget_(reserve,user) {
  const lock=reserve ? LockService.getScriptLock() : null;
  if(lock && !lock.tryLock(5000))throw Error('処理が混み合っています。少し待ってから再試行してください。');
  try {
    const props=PropertiesService.getScriptProperties();
    const day=Utilities.formatDate(new Date(),'America/Los_Angeles','yyyy-MM-dd');
    const month=day.slice(0,7);
    const saved=JSON.parse(props.getProperty('ORMA_PLACES_USAGE') || '{}');
    const monthly=saved.month===month ? saved.monthly : 0;
    const daily=saved.day===day ? saved.daily : 0;
    if (![daily,monthly].every(n=>Number.isSafeInteger(n) && n>=0)) throw Error('検索回数を確認できません。');
    const people=saved.day===day ? saved.people || {} : {};
    const uid='u'+Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,user)).slice(0,16);
    const [count,last]=people[uid] || [0,0];
    const now=Date.now();
    const reason=monthly>=4750?'今月':daily>=150?'本日':count>=20?'あなたの本日':'';
    if (reserve && !reason && now-last<3000) return {retry:true};
    if (reserve && !reason) {
      people[uid]=[count+1,now];
      props.setProperty('ORMA_PLACES_USAGE',JSON.stringify({month,day,monthly:monthly+1,daily:daily+1,people}));
    }
    return {monthly,reason};
  } finally { if(lock)lock.releaseLock(); }
}

function placesStatus() {
  const user=member_();
  const props=PropertiesService.getScriptProperties();
  if (!(props.getProperty('PLACES_API_KEY') || '').trim()) return {enabled:false};
  const {monthly,reason}=placesBudget_(false,user);
  const admin=(props.getProperty('PLACES_ADMIN') || '').trim().toLowerCase();
  return {enabled:true,reason,warning:user===admin && monthly>=4000 ? monthly : 0};
}

function nearbyShops(point) {
  const user=member_();
  if (!point_(point)) throw Error('記録地点を確認してください。');
  const key=(PropertiesService.getScriptProperties().getProperty('PLACES_API_KEY') || '').trim();
  if (!key) return {disabled:true};
  let budget;
  try { budget=placesBudget_(true,user); } catch (_) {return {busy:true};}
  const {reason,retry}=budget;
  if (retry) return {retry:true};
  if (reason) return {reason};
  try {
    const response=UrlFetchApp.fetch('https://places.googleapis.com/v1/places:searchNearby',{
      method:'post',contentType:'application/json',muteHttpExceptions:true,followRedirects:false,
      headers:{'X-Goog-Api-Key':key,'X-Goog-FieldMask':'places.id,places.displayName,places.attributions'},
      payload:JSON.stringify({languageCode:'ja',rankPreference:'DISTANCE',maxResultCount:10,
        includedTypes:['restaurant','cafe','bakery','bar','meal_takeaway','coffee_shop'],
        locationRestriction:{circle:{center:{latitude:point.lat,longitude:point.lng},radius:100}}})
    });
    if (response.getResponseCode()!==200) throw Error();
    const places=JSON.parse(response.getContentText()).places || [];
    return {shops:places.filter(p=>/^[a-zA-Z0-9_-]{1,250}$/.test(p.id) && p.displayName?.text)
      .map(p=>({id:p.id,name:p.displayName.text,credits:p.attributions || []}))};
  } catch (_) { throw Error('お店を検索できませんでした。手入力で記録できます。'); }
}

function folder_() {
  const settings = PropertiesService.getScriptProperties();
  const id = settings.getProperty('FOLDER_ID');
  const folder = Drive.Files.get(id, {supportsAllDrives:true, fields:'id,driveId,mimeType,inheritedPermissionsDisabled'});
  if (folder.mimeType !== 'application/vnd.google-apps.folder' || folder.id === folder.driveId) {
    throw Error('FOLDER_ID に投稿専用のフォルダーを指定してください。');
  }
  if (folder.driveId && !folder.inheritedPermissionsDisabled &&
      settings.getProperty('SHARED_DRIVE_ACCESS') !== 'inherit') {
    throw Error('保存先のアクセス制限を有効にするか、共有ドライブの権限を使う場合は SHARED_DRIVE_ACCESS に inherit を設定してください。');
  }
  return folder;
}

function point_(p) {
  return p && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 &&
    Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
}

function distance_(a,b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*rad/2)**2 +
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1,h)));
}

function record_(p, owner) {
  const radius = p && p.radius === undefined ? 1000 : p?.radius;
  if (!p || ![100,500,1000,5000,'all'].includes(radius) ||
      ((radius !== 'all' || p.point != null) && !point_(p.point)) ||
      (p.postedAt != null && (!Number.isSafeInteger(p.postedAt) || !Number.isFinite(new Date(p.postedAt).getTime()))) || typeof p.title !== 'string' || !p.title.trim() ||
      p.title.length > 80 || typeof p.note !== 'string' || p.note.length > 2000 ||
      !Number.isInteger(p.rating) || p.rating < 0 || p.rating > 5 ||
      typeof p.photo !== 'string' || p.photo.length > 650000 ||
      (p.photo && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p.photo))) throw Error('投稿内容を確認してください。');
  const memory = p.memory === undefined ? '' : p.memory;
  if (typeof memory !== 'string' || memory.length > 2000) throw Error('ひとことは2000文字以内で入力してください。');
  if (memory.trim() && !point_(p.point)) throw Error('ひとことを共有するには「現在地を残す」を押してください。');
  const category = p.category ?? 'food';
  const groupId = p.groupId ?? Utilities.getUuid();
  if (!['food','place'].includes(category) || typeof groupId !== 'string' ||
      !(/^[a-zA-Z0-9_-]{1,100}$/.test(groupId) || /^gm_[a-zA-Z0-9_-]{1,250}$/.test(groupId))) {
    throw Error('追加先を確認してください。');
  }
  const placeName=typeof p.placeName==='string' ? p.placeName.trim().slice(0,80) : '';
  return {category,groupId,placeName,title:p.title.trim(),note:p.note,memory:memory.trim(),photo:p.photo,rating:p.rating,
    point:p.point ? {lat:p.point.lat,lng:p.point.lng} : null, radius,
    postedAt:p.postedAt ?? null, owner,time:Date.now()};
}

function indexDescription_(row) {
  const {title,placeName,groupId,category,time,point,radius,owner}=row;
  return JSON.stringify({ormaIndex:1,localRef:row.localRef,hasMemory:Boolean(row.memory),title,placeName,groupId,category,time,point,radius,owner});
}

function indexedPost_(file) {
  if (file.description) {
    try {
      const summary=JSON.parse(file.description);
      if (summary.ormaIndex===1) return {...summary,id:file.id};
    } catch (_) { /* Older files can have a free-form Drive description. */ }
  }
  // Old files have no index. Avoid rewriting historic posts or caching their photos.
  if(!file.modifiedTime)return readPost_(file);
  const key='legacy:'+file.id+':'+file.modifiedTime;
  const cache=CacheService.getScriptCache();
  try{
    const summary=cache.get(key);
    if(summary)return {...JSON.parse(summary),id:file.id};
  }catch(_){}
  const row=readPost_(file);
  try{cache.put(key,indexDescription_(row),21600);}catch(_){}
  return row;
}

function postShared(p) {
  const record = record_(p, member_());
  const folder = folder_();
  const name = 'post-'+Utilities.getUuid()+'.json';
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {createPostFile_(record,folder,name);} finally {lock.releaseLock();}
}

function createPostFile_(record,folder,name) {
  const file=Drive.Files.create({name,parents:[folder.id],description:indexDescription_(record)},Utilities.newBlob(JSON.stringify(record),'application/json',name),
    {supportsAllDrives:true,fields:'id'});
  invalidateIndex_(folder,file.id,record);
  return file;
}

function publishDiary(p) {
  const owner=member_();
  const record=record_(p,owner);
  if (typeof p.id!=='string' || !p.id || p.id.length>200 || !Number.isSafeInteger(p.time))
    throw Error('日記を開き直してください。');
  record.time=p.time;
  record.localRef=p.id+'@'+(p.version || 0);
  const digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify([owner,p.id,p.version || 0]));
  const name='post-'+digest.map(byte=>(byte & 255).toString(16).padStart(2,'0')).join('')+'.json';
  const folder=folder_();
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const query={q:"'"+folder.id+"' in parents and name = '"+name+"' and trashed = false",
      supportsAllDrives:true,includeItemsFromAllDrives:true,fields:'files(id)'};
    if(folder.driveId)Object.assign(query,{corpora:'drive',driveId:folder.driveId});
    if(!(Drive.Files.list(query).files || []).length)createPostFile_(record,folder,name);
  } finally {lock.releaseLock();}
}

function driveText_(id) {
  const url = 'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media&supportsAllDrives=true';
  const response = UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}});
  return response.getContentText('UTF-8');
}

function readPost_(file) {
  return parsePost_(file,driveText_(file.id));
}

function parsePost_(file,text) {
  const row=JSON.parse(text);
  return {...row,id:file.id,category:row.category || 'food',groupId:row.groupId || file.name.slice(5,-5),
    radius:row.radius ?? 1000,version:row.version || 0};
}

function isPostFile_(file,folder){
  return file && !file.trashed && file.parents?.includes(folder.id) && /^post-[a-f0-9-]+\.json$/i.test(file.name);
}

function getPost_(id,folder=folder_()) {
  const file = Drive.Files.get(id,{supportsAllDrives:true,fields:'id,name,parents,trashed'});
  if (!isPostFile_(file,folder))
    throw Error('投稿が見つかりません。');
  return readPost_(file);
}

function search_(point,radius) {
  if (![100,500,1000,5000,'all'].includes(radius) ||
      ((point != null || radius !== 'all') && !point_(point))) throw Error('位置情報と検索半径を確認してください。');
}

function visibility_(row,point,radius) {
  const meters = point && point_(row.point) ? distance_(point,row.point) : null;
  const within = limit => limit === 'all' || (meters !== null && meters <= limit);
  return {visible:within(row.radius) && within(radius),meters};
}

// Return lightweight summaries. The body and photograph are read only into the response for an opened record.
function indexKey_(folder,version){
  return 'idx3:'+folder.id+':'+(version || '0');
}

// Writers hold the script lock. Reuse immutable chunks and carry only recent changes
// into a new generation, never extending the original expiry.
function invalidateIndex_(folder,id,record) {
  const props=PropertiesService.getScriptProperties();
  const previous=props.getProperty('ORMA_INDEX_VERSION');
  const version=Utilities.getUuid();
  props.setProperty('ORMA_INDEX_VERSION',version);
  if(!folder || !id)return;
  try{
    const cache=CacheService.getScriptCache();
    const head=JSON.parse(cache.get(indexKey_(folder,previous)));
    if(!head || head.changes.length>=32)return;
    const ttl=Math.floor((head.expires-Date.now())/1000);
    if(ttl<1)return;
    head.changes.push([id,record?{...JSON.parse(indexDescription_(record)),id}:null]);
    cache.put(indexKey_(folder,version),JSON.stringify(head),ttl);
  }catch(_){ /* Missing or oversized header: rebuild from Drive on the next read. */ }
}

function postIndex_(folder) {
  const cache=CacheService.getScriptCache();
  const key=indexKey_(folder,PropertiesService.getScriptProperties().getProperty('ORMA_INDEX_VERSION'));
  try {
    const header=cache.get(key);
    if (header) {
      const {keys,changes}=JSON.parse(header);
      const rows=[];
      for(let i=0;i<keys.length;i+=80){
        const group=keys.slice(i,i+80),parts=cache.getAll(group);
        for(const k of group){
          if(!parts[k])throw Error('Expired index');
          rows.push(...JSON.parse(parts[k]));
        }
      }
      if(!changes.length)return rows;
      const latest=new Map(changes);
      return rows.filter(row=>!latest.has(row.id)).concat([...latest.values()].filter(Boolean));
    }
  } catch (_) { /* Eviction or cache outage: read Drive. */ }
  const query={q:"'"+folder.id+"' in parents and trashed = false and name contains 'post-'",
    supportsAllDrives:true,includeItemsFromAllDrives:true,fields:'nextPageToken,files(id,name,description,modifiedTime)',pageSize:1000};
  if (folder.driveId) Object.assign(query,{corpora:'drive',driveId:folder.driveId});
  const rows=[];
  do {
    const batch=Drive.Files.list(query);
    for (const file of batch.files || []) {
      if (!/^post-[a-f0-9-]+\.json$/i.test(file.name)) continue;
      const indexedPost=indexedPost_(file);
      const {id,title,placeName,category,groupId,time,point,radius,owner}=indexedPost;

      rows.push({id,title,placeName,category,groupId,time,point,radius,owner,localRef:indexedPost.localRef,
        hasMemory:indexedPost.hasMemory ?? (indexedPost.ormaIndex===1 || Boolean(indexedPost.memory))});
    }
    query.pageToken=batch.nextPageToken;
  } while(query.pageToken);
  try {
    const prefix=Utilities.getUuid(), keys=[];
    let parts={};
    for(let i=0;i<rows.length;i+=50){
      const part=prefix+':'+i;
      parts[part]=JSON.stringify(rows.slice(i,i+50));
      if(Object.keys(parts).length===10){cache.putAll(parts,210);parts={};}
      keys.push(part);
    }
    if(Object.keys(parts).length)cache.putAll(parts,210);
    if(keys.length<=800)cache.put(key,JSON.stringify({keys,changes:[],expires:Date.now()+180000}),180);
  } catch (_) { /* Caching is optional. */ }
  return rows;
}

function placeIndex(point,radius,category,mine=false,manual=false) {
  const owner=member_();
  search_(point,radius);
  const rows=[];
  for(const row of postIndex_(folder_())){
    if(category!=='all' && row.category!==category)continue;
    // A manually chosen destination is not proof of the viewer's location.
    if(manual && row.owner!==owner && row.radius!=='all')continue;
    if(mine ? row.owner!==owner : !visibility_(row,point,radius).visible)continue;
    const summary={id:row.id,title:row.title,placeName:row.placeName || '',category:row.category,groupId:row.groupId,time:row.time};
    if(mine && row.localRef)summary.localRef=row.localRef;
    if(!manual && point_(row.point))summary.mapPoint=mine?row.point:approximatePoint_(row.point,row.hasMemory);
    rows.push(summary);
  }
  return rows.sort((a,b)=>b.time-a.time);
}

function approximatePoint_(point,hidden=true) {
  if(!hidden)return {lat:Number(point.lat.toFixed(3)),lng:Number(point.lng.toFixed(3))};
  // A displayed pin must never itself qualify for a 100 m unlock.
  const pin={lat:Math.round(point.lat*250)/250,lng:Math.round(point.lng*250)/250};
  if(distance_(point,pin)<125){
    const north=(pin.lat>point.lat && pin.lat<90) || pin.lat===-90;
    pin.lat+=north ? .002 : -.002;
  }
  return {lat:Number(pin.lat.toFixed(4)),lng:pin.lng};
}

function placeAddresses(points) {
  member_();
  if (!Array.isArray(points) || points.length>5 || !points.every(point_)) throw Error('地点を確認してください。');
  const cache=CacheService.getScriptCache();
  const geocoder=Maps.newGeocoder().setLanguage('ja');
  return points.map(point=>{
    const {lat,lng}=approximatePoint_(point,false);
    const key='area:ja:'+lat+','+lng;
    const cached=cache.get(key);
    if (cached!==null)return cached;
    try {
      const response=geocoder.reverseGeocode(lat,lng);
      for (const result of response.results || []) {
        const parts=result.address_components || [];
        const types=['administrative_area_level_1','administrative_area_level_2','locality','sublocality_level_1','sublocality_level_2'];
        const names=types.map(type=>parts.find(part=>part.types.includes(type))?.long_name).filter(Boolean);
        if (!names.length)continue;
        const address=[...new Set(names)].join(parts.some(p=>p.short_name==='JP')?'':' ');
        cache.put(key,address,21600);
        return address;
      }
    } catch (_) { /* A lookup failure should not prevent reading the post. */ }
    return '';
  });
}

function sharedEntry(id,point,radius,mine=false) {
  const owner=member_();
  search_(point,radius);
  return visibleEntry_(getPost_(id),owner,point,radius,mine);
}

function sharedEntries(ids,point,radius,mine=false) {
  const owner=member_();
  search_(point,radius);
  if (!Array.isArray(ids) || !ids.length || ids.length>5 || ids.some(id=>typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(id)))
    throw Error('読み込む投稿を確認してください。');
  const folder=folder_();
  const unique=[...new Set(ids)];
  const posts=new Map();
  if(unique.length===1){
    try { posts.set(unique[0],getPost_(unique[0],folder)); } catch (_) { /* Removed or unavailable. */ }
  }else{
    // Check containment first. Never request the contents of a file outside the post folder.
    const headers={Authorization:'Bearer '+ScriptApp.getOAuthToken()};
    function batch(keys,query){
      const requests=keys.map(id=>({
        url:'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?supportsAllDrives=true&'+query,
        headers,muteHttpExceptions:true
      }));
      return UrlFetchApp.fetchAll(requests).map(response=>
        response.getResponseCode()===200 ? response.getContentText('UTF-8') : null);
    }
    const meta=batch(unique,'fields=id,name,parents,trashed');
    const files=[];
    meta.forEach((text,i)=>{
      try{
        const file=JSON.parse(text);
        if(file?.id===unique[i] && isPostFile_(file,folder))files.push(file);
      }catch (_) { /* Ignore only the malformed item. */ }
    });
    if(files.length){
      batch(files.map(file=>file.id),'alt=media').forEach((text,i)=>{
        if(!text)return;
        try {posts.set(files[i].id,parsePost_(files[i],text));}catch (_) { /* Invalid JSON. */ }
      });
    }
  }
  return {rows:ids.map(id=>{
    const row=posts.get(id);
    if(!row)return null;
    try{return visibleEntry_({...row},owner,point,radius,mine);}catch (_){return null;}
  })};
}

function visibleEntry_(row,owner,point,radius,mine) {
  if (mine && row.owner===owner) {
    delete row.owner;
    return row;
  }
  const access=visibility_(row,point,radius);
  if (mine || !access.visible) throw Error('現在の条件では閲覧できません。');
  const result={id:row.id,title:row.title,note:row.note,rating:row.rating,photo:row.photo,radius:row.radius,time:row.time,
    placeName:row.placeName || '',groupId:row.groupId,hasMemory:Boolean(row.memory)};
  if (row.postedAt!==undefined) result.postedAt=row.postedAt;
  if (point_(row.point)) {
    result.mapPoint=approximatePoint_(row.point,Boolean(row.memory));
  }
  if (access.meters!==null) {
    result.distance=Math.ceil(access.meters/100)*100;

  }
  return result;
}

// Opening a message always rechecks current position and the latest version on Drive.
function openMemory(id,point,radius) {
  member_();
  search_(point,radius);
  if (!point_(point)) throw Error('現在地が必要です。');
  const row=getPost_(id);
  const access=visibility_(row,point,radius);
  if (!access.visible || access.meters===null || access.meters>100 || !row.memory)
    throw Error('記録地点の100 m以内で開けます。');
  return row.memory;
}

function changeShared(id,version,changes) {
  const owner=member_();
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if(changes===null){
      const file=Drive.Files.get(id,{supportsAllDrives:true,fields:'trashed'});
      if(file.trashed)return;
    }
    const folder=folder_();
    const row=getPost_(id,folder);
    let updated=null;
    if (row.owner!==owner) throw Error('自分の日記だけ変更できます。');
    if (row.version!==version) throw Error('投稿が更新されています。一覧から開き直してください。');
    if (changes===null) {
      Drive.Files.update({trashed:true},id,null,{supportsAllDrives:true,fields:'id'});
    } else {
      updated=record_({...changes,category:row.category,groupId:row.groupId},owner);
      updated.time=row.time;
      if(row.localRef)updated.localRef=row.localRef;
      updated.version=version+1;
      const blob=Utilities.newBlob(JSON.stringify(updated),'application/json');
      Drive.Files.update({description:indexDescription_(updated)},id,blob,{supportsAllDrives:true,fields:'id'});
    }
    invalidateIndex_(folder,id,updated);
  } finally {lock.releaseLock();}
}
