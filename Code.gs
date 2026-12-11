function doGet() {
  member_();
  return HtmlService.createHtmlOutputFromFile('index').setTitle('Orma')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}

function member_() {
  const email = Session.getActiveUser().getEmail().toLowerCase();
  const members = (PropertiesService.getScriptProperties().getProperty('MEMBERS') || '')
    .split(',').map(s => s.trim().toLowerCase());
  if (!email || !members.includes(email)) throw Error('研究室の登録アカウントでログインしてください。');
  return email;
}

function folder_() {
  const id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  const folder = Drive.Files.get(id, {supportsAllDrives:true, fields:'id,driveId,mimeType,inheritedPermissionsDisabled'});
  if (folder.mimeType !== 'application/vnd.google-apps.folder' ||
      (folder.driveId && !folder.inheritedPermissionsDisabled)) {
    throw Error('保存先にはアクセス制限付きの専用フォルダーを指定してください。');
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

function postShared(p) {
  const owner = member_();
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
  if (memory.trim() && !point_(p.point)) throw Error('ひとことを共有するには現在地を記録してください。');
  const category = p.category ?? 'food';
  const groupId = p.groupId ?? Utilities.getUuid();
  if (!['food','place'].includes(category) || typeof groupId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(groupId)) {
    throw Error('追加先を確認してください。');
  }
  const record = {category,groupId,title:p.title.trim(),note:p.note,memory:memory.trim(),photo:p.photo,rating:p.rating,
    point:p.point ? {lat:p.point.lat,lng:p.point.lng} : null, radius,
    postedAt:p.postedAt ?? null, owner,time:Date.now()};
  const folder = folder_();
  const name = 'post-'+Utilities.getUuid()+'.json';
  Drive.Files.create({name,parents:[folder.id]},Utilities.newBlob(JSON.stringify(record),'application/json',name),
    {supportsAllDrives:true,fields:'id'});
}

function nearby(p, searchRadius = 'all', category = null) {
  member_();
  if (![100,500,1000,5000,'all'].includes(searchRadius)) throw Error('検索半径を選択してください。');
  if ((p != null || searchRadius !== 'all') && !point_(p)) throw Error('現在地を確認してください。');
  const folder = folder_();
  const query = {q:"'"+folder.id+"' in parents and trashed = false", supportsAllDrives:true,
    includeItemsFromAllDrives:true, fields:'nextPageToken,files(id,name)',pageSize:100};
  if (folder.driveId) Object.assign(query,{corpora:'drive',driveId:folder.driveId});
  const rows = [];
  do {
    const batch = Drive.Files.list(query);
    for (const f of batch.files || []) {
      if (!/^post-[a-f0-9-]+\.json$/i.test(f.name)) continue;
      const url = 'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(f.id)+'?alt=media&supportsAllDrives=true';
      const response = UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}});
      const row = JSON.parse(response.getContentText());
      if (category && (row.category || 'food') !== category) continue;
      const radius = row.radius === undefined ? 1000 : row.radius;
      const meters = p && point_(row.point) ? distance_(p,row.point) : null;
      if (radius !== 'all' && (meters === null || ![100,500,1000,5000].includes(radius) || meters > radius)) continue;
      if (searchRadius !== 'all' && (meters === null || meters > searchRadius)) continue;
      const result = {category:row.category || 'food',groupId:row.groupId || f.name.slice(5,-5),title:row.title,note:row.note,rating:row.rating,photo:row.photo,time:row.time,radius};
      if (row.memory) {
        result.hasMemory = true;
        if (meters !== null && meters <= 100) result.memory = row.memory;
      }
      if (row.postedAt !== undefined) result.postedAt = row.postedAt;
      if (meters !== null) result.distance = Math.ceil(meters/100)*100;
      rows.push(result);
    }
    query.pageToken = batch.nextPageToken;
  } while (query.pageToken);
  return rows.sort((a,b)=>b.time-a.time).slice(0,30);
}
