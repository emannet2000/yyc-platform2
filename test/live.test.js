import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEvents} from '../shared/frontend/js/live-policy.js';
globalThis.sessionStorage={setItem(){},getItem:()=>null,removeItem(){}};
const {session}=await import('../shared/frontend/js/session.js');
const live=await import('../shared/frontend/js/live.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const set=id=>session.set({id,role:'driver'},'token-'+id);
const stream=()=>{let controller;return {body:new ReadableStream({start(c){controller=c}}),push:value=>controller.enqueue(new TextEncoder().encode(value))}};

test('SSE parsing preserves LF, CRLF, multiline JSON and every network chunk boundary',()=>{
 for(const newline of ['\n','\r\n']){
  const text=[': heartbeat','','event: shipment','data: {','data: "id":"S"','data: }','','event: position','data: {"lat":51}','',''].join(newline);
  for(let i=0;i<=text.length;i++){
   const first=parseEvents(text.slice(0,i)),second=parseEvents(first.buffer+text.slice(i));
   assert.deepEqual([...first.events,...second.events],[{type:'shipment',data:{id:'S'}},{type:'position',data:{lat:51}}]);assert.equal(second.buffer,'');
  }
 }
 assert.deepEqual(parseEvents('data: bad\n\ndata: {"ok":true}\n\nunfinished'),{events:[{type:'message',data:{ok:true}}],buffer:'unfinished'});
});
test('a late unauthorized response from an old stream cannot stop the new connection',async()=>{
 let oldResponse;const next=stream();set('old');
 globalThis.fetch=()=>new Promise(resolve=>{oldResponse=resolve});live.start();
 live.stop();set('new');globalThis.fetch=async()=>new Response(next.body);live.start();await tick();assert.equal(live.isConnected(),true);
 oldResponse(new Response('{}',{status:401}));await tick();assert.equal(live.isConnected(),true);live.stop();session.clear();
});
test('switching directly between accounts replaces the old stream and ignores its late success',async()=>{
 let oldResponse;const old=stream(),next=stream();const seen=[];const off=live.on('shipment',event=>seen.push(event.id));
 try{
  set('first');globalThis.fetch=()=>new Promise(resolve=>{oldResponse=resolve});live.start();
  set('second');globalThis.fetch=async()=>new Response(next.body);live.start();await tick();
  oldResponse(new Response(old.body));await tick();
  next.push('event: shipment\r\ndata: {"id":"NEW"}\r\n\r\n');await tick();await tick();
  assert.deepEqual(seen,['NEW']);assert.equal(live.isConnected(),true);
 }finally{off();live.stop();session.clear()}
});
test('stopping from a live event listener prevents remaining buffered events from being delivered',async()=>{
 const current=stream(),seen=[];const off=live.on('shipment',event=>{seen.push(event.id);live.stop()});
 try{
  set('buffered');globalThis.fetch=async()=>new Response(current.body);live.start();await tick();
  current.push('event: shipment\ndata: {"id":"FIRST"}\n\nevent: shipment\ndata: {"id":"SECOND"}\n\n');await tick();await tick();
  assert.deepEqual(seen,['FIRST']);assert.equal(live.isConnected(),false);
 }finally{off();live.stop();session.clear()}
});
