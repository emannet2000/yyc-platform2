import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
function worker(){
 const handlers={},removed=[],items=new Map();let skipped=0,claimed=0,network=0;
 const cache={match:async key=>items.get(typeof key==='string'?key:new URL(key.url).pathname),addAll:async assets=>{for(const url of assets)items.set(url,new Response('cached '+url))}};
 const context={URL,Response,location:{origin:'https://driver.test'},self:{addEventListener:(name,fn)=>{handlers[name]=fn},skipWaiting:()=>{skipped++},clients:{claim:async()=>{claimed++}}},caches:{open:async()=>cache,keys:async()=>['yyc-old','unrelated-cache','yyc-release'],delete:async key=>{removed.push(key)}},fetch:async request=>{network++;if(request==='/offline-assets.json')return new Response(JSON.stringify(['/','/main.js']));throw new Error('Offline')}};
 vm.runInNewContext(fs.readFileSync('shared/frontend/sw.js','utf8').replaceAll('__APP_VERSION__','release'),context);
 return {handlers,items,removed,get skipped(){return skipped},get claimed(){return claimed},get network(){return network}};
}
test('PWA installation caches the shell without forcing an update or removing unrelated caches',async()=>{
 const sw=worker();let work;
 sw.handlers.install({waitUntil:p=>{work=p}});await work;assert.equal(sw.skipped,0);assert.ok(sw.items.has('/main.js'));
 sw.handlers.activate({waitUntil:p=>{work=p}});await work;assert.deepEqual(sw.removed,['yyc-old']);assert.equal(sw.claimed,1);
 sw.handlers.message({data:{type:'SKIP_WAITING'}});assert.equal(sw.skipped,1);
});
test('PWA fetch never intercepts authenticated API requests, public tracking or other origins',()=>{
 const sw=worker();
 for(const [url,method] of [['https://driver.test/api/me','GET'],['https://driver.test/api','GET'],['https://driver.test/t/private-token','GET'],['https://tiles.test/tile.png','GET'],['https://driver.test/api/deliver','POST']]){
  let intercepted=false;sw.handlers.fetch({request:{url,method},respondWith(){intercepted=true}});assert.equal(intercepted,false,url);
 }
});
test('PWA offline navigation uses its release shell and static files remain available',async()=>{
 const sw=worker();let work;sw.handlers.install({waitUntil:p=>{work=p}});await work;
 for(const [pathname,mode] of [['/main.js','cors'],['/unknown-page','navigate']]){
  let response;sw.handlers.fetch({request:{url:'https://driver.test'+pathname,method:'GET',mode},respondWith:p=>{response=p}});
  assert.equal(await (await response).text(),pathname==='/main.js'?'cached /main.js':'cached /');
 }
});
