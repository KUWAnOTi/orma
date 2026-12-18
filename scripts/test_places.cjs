// Run from the project root with node scripts/test_places.cjs. No network calls.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
let day = '2026-01-01', calls = 0, locked = false;
const user = 'test@example.org';
const props = { MEMBERS: user, PLACES_ADMIN: user };
const context = vm.createContext({
  Session: {getActiveUser:()=>({getEmail:()=>user})},
  Utilities: {formatDate:()=>day},
  PropertiesService: {getScriptProperties:()=>({
    getProperty:key=>props[key],
    setProperty:(key,value)=>{assert(locked);props[key]=value;}
  })},
  LockService: {getScriptLock:()=>({
    waitLock:()=>{assert(!locked);locked=true;},
    releaseLock:()=>{locked=false;}
  })},
  UrlFetchApp: {fetch:(url,options)=>{
    calls++;
    assert(!locked);
    assert.equal(options.headers['X-Goog-FieldMask'],'places.id,places.displayName,places.attributions');
    assert.equal(JSON.parse(options.payload).locationRestriction.circle.radius,100);
    return {getResponseCode:()=>200,getContentText:()=>'{"places":[{"id":"ChIJ_example","displayName":{"text":"Cafe"}}]}'};
  }}
});
vm.runInContext(fs.readFileSync('Code.gs','utf8'),context);
const search = ()=>context.nearbyShops({lat:38,lng:140});
assert(search().disabled);
assert.equal(calls,0);
props.PLACES_API_KEY='mock';
assert.throws(()=>context.nearbyShops({lat:91,lng:0}));
for(let i=0;i<150;i++)assert.equal(search().shops[0].id,'ChIJ_example');
assert.equal(search().reason,'本日');
assert.equal(calls,150);
day='2026-01-02';
search();
assert.equal(JSON.parse(props.ORMA_PLACES_USAGE).monthly,151);
props.ORMA_PLACES_USAGE=JSON.stringify({day,month:'2026-01',monthly:4749,daily:0});
assert.equal(context.placesStatus().warning,4749);
search();
assert.equal(search().reason,'今月');
assert.equal(calls,152);
day='2026-02-01';
search();
assert.equal(JSON.parse(props.ORMA_PLACES_USAGE).monthly,1);
console.log('Places search and usage limits passed');
