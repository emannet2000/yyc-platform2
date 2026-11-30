import {test} from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={isSecureContext:true};
globalThis.document=new EventTarget();document.visibilityState='visible';
globalThis.sessionStorage={getItem:()=>null,setItem(){},removeItem(){}};
let position,wakeResolve,wakeRequests=0,releases=0,cleared=[];
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false,geolocation:{watchPosition(fn){position=fn;return 42},clearWatch(id){cleared.push(id)},getCurrentPosition(){}},wakeLock:{request(){wakeRequests++;return new Promise(resolve=>{wakeResolve=resolve})}}}});
const lock=()=>({release:async()=>{releases++},addEventListener(){}});
const {api}=await import('../shared/frontend/js/api.js');
const gps=await import('../shared/frontend/js/gps.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('GPS start requests a wake lock and a late lock is released after tracking stops',async()=>{
 try{
  gps.start();assert.equal(wakeRequests,1);
  gps.stop();wakeResolve(lock());await tick();
  assert.equal(releases,1);assert.equal(gps.keepAwake.on,false);assert.deepEqual(cleared,[42]);
 }finally{gps.stop()}
});
test('stopped tracking ignores late positions and upload responses and clears location evidence',async()=>{
 let finish,calls=0;api.tracking.report=()=>{calls++;return new Promise(resolve=>{finish=resolve})};
 try{
  gps.start();wakeResolve(lock());await tick();
  const oldPosition=position;oldPosition({coords:{latitude:51,longitude:-114,accuracy:10}});
  assert.equal(calls,1);assert.equal(gps.lastFix().lat,51);
  gps.stop();finish({});await tick();
  assert.equal(gps.status().state,'off');assert.equal(gps.status().lastSent,null);assert.deepEqual(gps.lastFix(),{});
  oldPosition({coords:{latitude:52,longitude:-115,accuracy:10}});assert.equal(calls,1);assert.deepEqual(gps.lastFix(),{});
 }finally{gps.stop()}
});
test('native GPS cannot create duplicate watchers or retain a watcher that resolves after stop',async()=>{
 let resolveWatcher,callback,adds=0;const removed=[];
 globalThis.Capacitor={isNativePlatform:()=>true,isPluginAvailable:()=>true,registerPlugin:()=>({addWatcher(options,fn){adds++;callback=fn;return new Promise(resolve=>{resolveWatcher=resolve})},removeWatcher:async({id})=>{removed.push(id)}})};
 const native=await import('../shared/frontend/js/gps.js?native-lifecycle-test');
 try{
  native.start();native.start();assert.equal(adds,1);
  native.stop();resolveWatcher('late-watch');await tick();assert.deepEqual(removed,['late-watch']);
  callback({latitude:51,longitude:-114,accuracy:10});assert.deepEqual(native.lastFix(),{});assert.equal(native.status().state,'off');
 }finally{native.stop();delete globalThis.Capacitor}
});

test('a stopped upload does not block reporting in a new tracking session',async()=>{
 const resolve=[];api.tracking.report=()=>new Promise(done=>{resolve.push(done)});
 try{
  gps.start();wakeResolve(lock());await tick();position({coords:{latitude:51,longitude:-114,accuracy:10}});
  gps.stop();gps.start();wakeResolve(lock());await tick();position({coords:{latitude:52,longitude:-115,accuracy:10}});
  assert.equal(resolve.length,2);
  resolve[0]({});await tick();assert.equal(gps.status().lastSent,null);
  resolve[1]({});await tick();assert.equal(gps.status().lastSent.lat,52);
 }finally{for(const done of resolve)done({});gps.stop()}
});
