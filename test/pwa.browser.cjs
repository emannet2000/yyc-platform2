// Mobile PWA acceptance in a real Chromium browser.
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const net=require('node:net');const zlib=require('node:zlib');const {spawn,execFileSync}=require('node:child_process');
const chrome=process.env.CHROME_BIN||'/usr/bin/chromium';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function port(){return new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
async function until(fn,description,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){try{const result=await fn();if(result)return result}catch{}await pause(100)}throw Error('Timed out: '+description)}
function png(){const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type),data]),crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(td));return Buffer.concat([len,td,crc])};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(8,0);ihdr.writeUInt32BE(8,4);ihdr[8]=8;ihdr[9]=2;const row=Buffer.from([0,...Array(8).fill([30,90,160]).flat()]);return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.concat(Array(8).fill(row)))),chunk('IEND',Buffer.alloc(0))])}
async function cdp(url){const ws=new WebSocket(url),pending=new Map();let seq=0;const errors=[];await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)};ws.onclose=()=>{for(const p of pending.values())p.reject(Error('Chromium debugging connection closed'));pending.clear()};const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},20000);pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}});ws.send(JSON.stringify({id,method,params}))});const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};return {call,evaluate,errors,close:()=>ws.close()}}

test('all role apps install as PWAs and open their shell offline on a mobile viewport',{skip:!fs.existsSync(chrome),timeout:300000},async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-pwa-')),children=[];let browser,client;
 const env={...process.env,NODE_ENV:'test',DB_PATH:path.join(tmp,'data','yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),GEO_OFFLINE:'1',LOG_LEVEL:'error',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',BACKUP_S3_BUCKET:'',STRIPE_SECRET_KEY:'',ANTHROPIC_API_KEY:'',HTTPS_KEY:'',HTTPS_CERT:'',STORE_JWT_SECRET:'pwa-store-0123456789abcdef0123456789',DRIVER_JWT_SECRET:'pwa-driver-0123456789abcdef0123456789',BROKER_JWT_SECRET:'pwa-broker-0123456789abcdef0123456789'};
 try{
  execFileSync(process.execPath,['shared/scripts/migrate.js'],{env,stdio:'pipe'});
  const bases={};
  for(const role of ['store','driver','broker']){const p=await port();bases[role]='http://127.0.0.1:'+p;const child=spawn(process.execPath,[role+'-app/server.js'],{env:{...env,PORT:String(p)},stdio:'ignore'});children.push(child);await until(async()=>{if(child.exitCode!=null)throw Error(role+' exited');return (await fetch(bases[role]+'/api/health')).ok},role+' startup',90000)}
  browser=spawn(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--user-data-dir='+path.join(tmp,'chrome'),'about:blank'],{stdio:'ignore'});
  const active=path.join(tmp,'chrome','DevToolsActivePort');await until(()=>fs.existsSync(active),'Chromium startup',90000);
  const debug=fs.readFileSync(active,'utf8').split('\n')[0],targets=await fetch('http://127.0.0.1:'+debug+'/json/list').then(r=>r.json());
  client=await cdp(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await client.call('Runtime.enable');await client.call('Page.enable');await client.call('Network.enable');
  await client.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:3,mobile:true});
  for(const role of ['store','driver','broker']){
   await client.call('Page.navigate',{url:bases[role]});await until(()=>client.evaluate('!!document.querySelector("#pwa-bar [data-install]")'),'install control '+role,60000);
   await until(()=>client.evaluate('navigator.serviceWorker.ready.then(r=>!!r.active)'),'active worker '+role,60000);
   await client.call('Page.reload');await until(()=>client.evaluate('!!navigator.serviceWorker.controller && !!document.querySelector("#pwa-bar")'),'controlled shell '+role);
   const manifest=await client.evaluate('fetch("/manifest.webmanifest").then(r=>r.json())');assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'/');assert.ok(manifest.icons.some(i=>i.sizes==='512x512'&&i.purpose==='maskable'));
   const install=await client.call('Page.getInstallabilityErrors');assert.deepEqual(install.installabilityErrors,[],role+' installability');
   const dimensions=await client.evaluate('({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})');assert.ok(dimensions.scroll<=dimensions.width+1,role+' mobile overflow');
   await client.evaluate('document.querySelector("[data-install]").click()');
   // Installation can be browser-provided or the explicit browser-menu instructions.
   await client.evaluate('document.querySelector("[data-close]")?.click()');
   await client.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
   await client.call('Page.reload');await until(()=>client.evaluate('!!document.querySelector("#pwa-bar") && document.body.textContent.includes("Offline")'),'offline shell '+role,60000);
   assert.equal(await client.evaluate('!!document.querySelector("form")'),true,role+' offline login form');
   await client.call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:0,uploadThroughput:0});
  }
  assert.deepEqual(client.errors,[]);
 }finally{client?.close();if(browser)browser.kill();await Promise.all(children.map(child=>new Promise(resolve=>{if(child.exitCode!=null)return resolve();child.once('exit',resolve);child.kill()})));fs.rmSync(tmp,{recursive:true,force:true})}
});
