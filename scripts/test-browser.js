// Headless Chromium smoke test against a disposable full-platform simulator.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import {homedir, tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

function chromiumBinary(){
  const cache=path.join(homedir(),'.cache','ms-playwright');
  const cached=fs.existsSync(cache)?fs.readdirSync(cache).filter(name=>name.startsWith('chromium_headless_shell-'))
    .sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})).map(name=>
      path.join(cache,name,'chrome-headless-shell-linux64','chrome-headless-shell')):[];
  const pathEntries=(process.env.PATH||'').split(path.delimiter);
  const system=pathEntries.flatMap(dir=>['chromium','chromium-browser','google-chrome'].map(name=>path.join(dir,name)));
  const binary=[process.env.YYC_CHROMIUM,...system,...cached].find(file=>file&&fs.existsSync(file));
  if(!binary)throw new Error('Install Chromium or set YYC_CHROMIUM to its executable before running the browser test.');
  return binary;
}

async function waitFor(check,label,timeout=18000){
  const end=Date.now()+timeout;
  let last;
  while(Date.now()<end){
    try{const value=await check();if(value)return value}catch(error){last=error}
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}${last?' · '+last.message:''}`);
}

async function freePort(){
  const server=net.createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {port}=server.address();
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}

const bin=chromiumBinary();
const port=await freePort();
let networkAvailable=true;
const gateway=http.createServer((request,response)=>{
  if(!networkAvailable){response.destroy();return}
  const upstream=http.request({host:'127.0.0.1',port,path:request.url,method:request.method,headers:request.headers},result=>{
    response.writeHead(result.statusCode,result.headers);
    result.pipe(response);
  });
  upstream.on('error',()=>response.destroy());
  response.on('close',()=>upstream.destroy());
  request.pipe(upstream);
});
gateway.listen(0,'127.0.0.1');
await once(gateway,'listening');
const origin=`http://127.0.0.1:${gateway.address().port}`;
const profile=fs.mkdtempSync(path.join(tmpdir(),'yyc-browser-'));
const lab=spawn(process.execPath,['scripts/start-simulator.js',String(port)],{stdio:['ignore','pipe','pipe']});
const labExit=once(lab,'exit');
let labOutput='';
for(const stream of [lab.stdout,lab.stderr])stream.on('data',chunk=>labOutput+=chunk);
let browser,browserExit,socket;
let browserErrors='';

try{
  await waitFor(async()=> (await fetch(origin+'/healthz')).ok,'simulator health');
  browser=spawn(bin,['--headless','--no-sandbox','--disable-gpu','--disable-background-networking',
    '--no-first-run','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],
    {stdio:['ignore','ignore','pipe']});
  browserExit=once(browser,'exit');
  browser.stderr.on('data',chunk=>browserErrors+=chunk);
  const [debugPort]=await waitFor(()=>{
    const devtools=path.join(profile,'DevToolsActivePort');
    return fs.existsSync(devtools)&&fs.readFileSync(devtools,'utf8').split('\n');
  },'Chromium debugging port');
  const page=await waitFor(async()=>{
    const tabs=await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r=>r.json());
    return tabs.find(tab=>tab.type==='page');
  },'browser tab');
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
    socket.addEventListener('open',resolve,{once:true});
    socket.addEventListener('error',reject,{once:true});
  });

  let nextId=0;
  const pending=new Map();
  socket.addEventListener('message',event=>{
    const data=JSON.parse(event.data);
    const call=pending.get(data.id);
    if(!call)return;
    clearTimeout(call.timer);
    pending.delete(data.id);
    if(data.error)call.reject(new Error(data.error.message));
    else call.resolve(data.result);
  });
  function command(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++nextId;
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`No response to ${method}`))},5000);
      pending.set(id,{resolve,reject,timer});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(expression){
    const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  }
  const open=route=>command('Page.navigate',{url:origin+route});
  const query=selector=>`document.querySelector(${JSON.stringify(selector)})`;
  const present=selector=>waitFor(()=>evaluate(`Boolean(${query(selector)})`),selector);
  const content=(selector,pattern)=>waitFor(async()=>{
    const value=await evaluate(`${query(selector)}?.textContent`);
    return value&&pattern.test(value);
  },String(pattern));
  const click=selector=>evaluate(`${query(selector)}.click()`);
  const login=async role=>{
    await present('form input[name=email]');
    await evaluate(`document.querySelector('[name=email]').value='${role}@example.com';
      document.querySelector('[name=password]').value='demopassword';
      document.querySelector('form').requestSubmit();`);
  };
  const assertLoaded=async()=>{
    const main=await evaluate(`${query('#root .main')}?.textContent`);
    assert.doesNotMatch(main,/Could not load/);
  };

  await command('Emulation.setDeviceMetricsOverride',{width:1100,height:800,deviceScaleFactor:1,mobile:false});
  await open('/');
  await present('link[rel=manifest]');
  const manifest=await evaluate("fetch('/manifest.webmanifest').then(response=>response.json())");
  assert.equal(manifest.id,'/');
  assert.equal(manifest.display,'standalone');
  assert.ok(manifest.icons.some(icon=>icon.sizes==='192x192'));

  const screens={
    store:['shipments','tracking','booking','invoices','profile'],
    broker:['deliveries','schedule','alerts','issues','money','reports','approvals','team'],
    driver:['offers','jobs','pay','availability','profile'],
  };
  let publicLink;
  for(const [role,views] of Object.entries(screens)){
    await open(`/${role}/`);
    await present('form input[name=email]');
    assert.match(await evaluate("document.querySelector('.simulator-banner').textContent"),/Fictional data/);
    await login(role);
    await present('#root .main h1');
    await assertLoaded();
    if(role==='store'){
      const shipment=await evaluate("import('/shared/js/api.js').then(({api})=>api.shipments.get('YYC-1041'))");
      publicLink=new URL(shipment.track_url).pathname;
    }
    for(const view of views){
      const button=`nav[aria-label="Primary"] button[onclick="window.__nav('${view}')"]`;
      await present(button);
      await click(button);
      await present(button+'.active');
      await assertLoaded();
    }
    console.log(`Browser verified ${role} sign-in and ${views.length+1} workspaces screens.`);
  }

  await command('Emulation.setDeviceMetricsOverride',{width:320,height:720,deviceScaleFactor:2,mobile:true});
  await open('/broker/');
  await present('#mobile-nav-toggle');
  await waitFor(()=>evaluate("navigator.serviceWorker.controller !== null"),'installed service worker');
  await click('#mobile-nav-toggle');
  assert.equal(await evaluate("document.querySelector('#mobile-nav-toggle').getAttribute('aria-expanded')"),'true');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#workspace-nav')).display"),'block');
  assert.ok(await evaluate("document.querySelector('.mobile-signout').getBoundingClientRect().height>=44"));
  await click(`nav[aria-label="Primary"] button[onclick="window.__nav('team')"]`);
  await content('#root h1',/YYC team/);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#workspace-nav')).display"),'none');
  assert.equal(await evaluate("document.documentElement.scrollWidth"),320);

  async function setOffline(offline){
    networkAvailable=!offline;
    await command('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await waitFor(()=>evaluate(`navigator.onLine===${!offline}`),offline?'offline mode':'network recovery');
  }
  await setOffline(true);
  await present('#connection-banner:not([hidden])');
  await click('#mobile-nav-toggle');
  await click(`nav[aria-label="Primary"] button[onclick="window.__nav('money')"]`);
  await content('.connection-error h2',/temporarily unavailable/);
  assert.ok(await evaluate("sessionStorage.getItem('yyc.session.broker')"));
  await setOffline(false);
  await content('#root h1',/Money/);
  await setOffline(true);
  await command('Page.reload');
  await content('h1',/offline/i);
  await setOffline(false);
  await click('#retry');
  await content('#root h1',/Money/);
  await click('#mobile-nav-toggle');
  await click('.mobile-signout');
  await present('form input[name=email]');
  assert.equal(await evaluate("sessionStorage.getItem('yyc.session.broker')"),null);
  await open('/broker/#open=YYC-1042');
  await waitFor(()=>evaluate("location.hash==='#open=YYC-1042'"),'direct delivery link');
  await login('broker');
  await content('#overlay .drawer',/YYC-1042/);
  console.log('Browser verified the narrow-screen menu, sign-out, delivery links, and PWA outage and reload recovery.');
  await command('Emulation.clearDeviceMetricsOverride');

  await open(publicLink);
  await content('#head',/On the way|Arriving/);
  await present('#map img.leaflet-tile-loaded');
  assert.equal(await evaluate("document.querySelector('#map img.leaflet-tile-loaded').naturalWidth"),1);

  await open('/simulator/practice.html');
  await content('#practice-status',/Draft/);
  await present('#practice-action:not([hidden]):not(:disabled)');
  await click('#practice-action');
  await content('#practice-status',/Awaiting quote/);
  await click('#practice-handoff');
  await click('#practice-action');
  await content('#practice-status',/Quote ready/);
  await open('/simulator/practice.html');
  await content('#practice-status',/Quote ready/);
  await content('#save-status',/restored/i);

  await open('/simulator/dispatch.html');
  await content('#clock',/9:00 AM/);
  await click('#offer');
  await content('#shipment-guidance',/Accept before/);
  await click('#accept');
  await click('#next-arrival');
  await click('#complete-stop');
  await content('#dispatch-rows',/Delivered on time/);
  console.log('Browser verified public tracking, practice save/resume, and dispatch lab controls.');
}catch(error){
  console.error(labOutput.slice(-2500));
  if(browserErrors)console.error(browserErrors.slice(-1500));
  throw error;
}finally{
  socket?.close();
  if(browser){browser.kill();await browserExit}
  lab.kill();
  await labExit;
  gateway.close();
  gateway.closeAllConnections();
  fs.rmSync(profile,{recursive:true,force:true});
}
