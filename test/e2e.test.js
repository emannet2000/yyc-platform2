// End to end: starts the unified app on a throwaway database and runs one delivery from request to
// delivered, through the store, broker and driver logins. Also checks the receipt and statement PDFs,
// receiver messages, money records, and that each app only accepts its own users.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import zlib from 'node:zlib';

const ROOT=path.resolve(import.meta.dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-e2e-'));
const ENV={...process.env,NODE_ENV:'test',YYC_SKIP_DOTENV:'1',YYC_SIMULATOR:'0',LOG_LEVEL:'warn',DB_PATH:path.join(tmp,'yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),
  BACKUP_DIR:path.join(tmp,'backups'),GEO_OFFLINE:'1',HTTPS_KEY:'',HTTPS_CERT:'',TRUST_PROXY:'0',
  // Empty values win over .env, so a test run never sends real email, texts or off-site backups.
  SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',BACKUP_S3_BUCKET:'',
  STORE_JWT_SECRET:'e2e-store-secret-0123456789abcdef0123',DRIVER_JWT_SECRET:'e2e-driver-secret-0123456789abcdef012',
  BROKER_JWT_SECRET:'e2e-broker-secret-0123456789abcdef012',TIMEZONE:'America/Edmonton'};
const base={};
let origin,server;

const freePort=()=>new Promise(r=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});
async function waitUp(url,ms=20000){
  const end=Date.now()+ms;
  while(Date.now()<end){try{if((await fetch(url)).ok)return}catch{}await new Promise(r=>setTimeout(r,150))}
  throw new Error('App did not start: '+url);
}
/** Call an app's API. Returns {status, body} (body is JSON, or a Buffer for PDFs). */
async function call(app,method,p,{token,body}={}){
  const res=await fetch(base[app]+'/api'+p,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined});
  const type=res.headers.get('content-type')||'';
  return {status:res.status,type,body:type.includes('json')?await res.json():Buffer.from(await res.arrayBuffer())};
}
async function ok(app,method,p,opts){
  const r=await call(app,method,p,opts);
  assert.ok(r.status<300,`${method} ${app}${p} → ${r.status} ${JSON.stringify(r.body?.error??'')}`);
  return r.body;
}
/** A real (tiny) PNG, so the receipt PDF can embed it. */
function png(w=8,h=6,rgb=[30,90,160]){
  const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type),data]);
    const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(td)>>>0);return Buffer.concat([len,td,crc])};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  const row=Buffer.concat([Buffer.from([0]),Buffer.from(Array(w).fill(rgb).flat())]);
  const file=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.concat(Array(h).fill(row)))),chunk('IEND',Buffer.alloc(0))]);
  return 'data:image/png;base64,'+file.toString('base64');
}
/** Next Monday–Friday after today (drivers work weekdays by default). */
function nextWeekday(){
  for(let i=1;;i++){const d=new Date(Date.now()+i*864e5);const day=d.toLocaleDateString('en-CA',{timeZone:ENV.TIMEZONE});
    const dow=new Date(day+'T12:00:00Z').getUTCDay();if(dow>=1&&dow<=5)return day}
}

before(async()=>{
  const port=await freePort();
  origin=`http://127.0.0.1:${port}`;
  for(const role of ['store','driver','broker'])base[role]=`${origin}/${role}`;
  server=spawn(process.execPath,['scripts/start-all.js'],{cwd:ROOT,
    env:{...ENV,HOST:'127.0.0.1',PORT:String(port),APP_PUBLIC_URL:origin,BACKUP_HOURS:'0'},stdio:['ignore','ignore','pipe']});
  let err='';
  server.stderr.on('data',d=>err+=d);
  server.on('exit',code=>{if(code)console.error(`YYC exited ${code}\n${err}`)});
  await waitUp(origin+'/healthz');
});
after(()=>{server?.kill();fs.rmSync(tmp,{recursive:true,force:true})});

test('one origin serves the workspace chooser, role screens and shared assets', async()=>{
  const landing=await (await fetch(origin)).text();
  for(const role of ['store','driver','broker']){
    assert.ok(landing.includes(`href="/${role}/"`));
    const screen=await fetch(base[role]);
    assert.equal(screen.url,base[role]+'/');
    assert.equal(screen.status,200);
    assert.match(await screen.text(),/src="main.js"/);
    assert.equal((await fetch(base[role]+'/main.js')).status,200);
    assert.equal(screen.headers.get('permissions-policy')?.split(',')[0],
      role==='driver'?'geolocation=(self)':'geolocation=()');
  }
  assert.equal((await fetch(origin+'/shared/js/app.js')).status,200);
  const manifest=await fetch(origin+'/manifest.webmanifest').then(r=>r.json());
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.id,'/');
  assert.equal(manifest.display,'standalone');
  const offline=await fetch(origin+'/offline.html');
  assert.equal(offline.status,200);
  assert.match(await offline.text(),/You’re offline/);
  assert.equal((await fetch(origin+'/t/example')).status,200);
});

test('the simulator serves an isolated demo without signing in', async()=>{
  const demo=await fetch(origin+'/simulator');
  assert.equal(demo.url,origin+'/simulator/');
  assert.equal(demo.status,200);
  assert.match(await demo.text(),/Delivery simulator/);
  assert.match(demo.headers.get('content-security-policy'),/connect-src 'none'/);
  assert.equal((await fetch(origin+'/simulator/simulator.js')).status,200);
  const dispatch=await fetch(origin+'/simulator/dispatch.html');
  assert.equal(dispatch.status,200);
  assert.match(dispatch.headers.get('content-security-policy'),/connect-src 'none'/);
  const lab=await dispatch.text();
  assert.match(lab,/Shift handoff/);
  assert.match(lab,/Exercise debrief and event timeline/);
  assert.equal((await fetch(origin+'/simulator/dispatch-model.js')).status,200);
  const practice=await fetch(origin+'/simulator/practice.html');
  assert.equal(practice.status,200);
  assert.match(practice.headers.get('content-security-policy'),/connect-src 'none'/);
  const practicePage=await practice.text();
  assert.match(practicePage,/Sample delivery receipt/);
  assert.match(practicePage,/Guided exercise/);
  assert.match(practicePage,/Download report/);
  assert.match(practicePage,/Saved practice runs/);
  assert.match(practicePage,/Customize scenario setup/);
  const tracking=await fetch(origin+'/simulator/tracking.html');
  assert.equal(tracking.status,200);
  assert.match(await tracking.text(),/Last location update/);
  assert.match(tracking.headers.get('content-security-policy'),/connect-src 'none'/);
  assert.equal((await fetch(origin+'/simulator/practice.js')).status,200);
  assert.equal((await fetch(origin+'/simulator/practice-session.js')).status,200);
  const photo=await fetch(origin+'/simulator/sample-dropoff.png');
  assert.equal(photo.status,200);
  assert.equal(photo.headers.get('content-type'),'image/png');
  await photo.body.cancel();
});

test('the full-platform simulator seeds real workspaces and ignores inherited live settings', async()=>{
  const port=await freePort();
  const sandbox=`http://127.0.0.1:${port}`;
  const untouched=path.join(tmp,'inherited-live.db');
  const child=spawn(process.execPath,['scripts/start-simulator.js',String(port)],{
    cwd:ROOT,env:{...process.env,DB_PATH:untouched,UPLOAD_DIR:path.join(tmp,'inherited-uploads'),
      SMTP_HOST:'unreachable.invalid',GEO_OFFLINE:'0',HOST:'0.0.0.0'},stdio:['ignore','pipe','pipe']});
  const stopped=once(child,'exit');
  child.stdout.resume();
  let errors='';
  child.stderr.on('data',chunk=>errors+=chunk);
  try{
    await waitUp(sandbox+'/healthz');
    assert.deepEqual(await fetch(sandbox+'/healthz').then(r=>r.json()),{ok:true,simulator:true});
    const coverage=await fetch(sandbox+'/simulator/coverage.html').then(r=>r.text());
    assert.match(coverage,/href="\/store\/"/);
    for(const role of ['store','driver','broker']){
      assert.match(await fetch(`${sandbox}/${role}/`).then(r=>r.text()),/Simulation workspace/);
      const login=await fetch(`${sandbox}/${role}/api/auth/login`,{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({email:`${role}@example.com`,password:'demopassword'})});
      assert.equal(login.status,200);
      const {token}=await login.json();
      const inbox=await fetch(`${sandbox}/${role}/api/notifications`,{headers:{Authorization:'Bearer '+token}});
      assert.deepEqual((await inbox.json()).channels,{email:false,sms:false});
    }
    const config=await fetch(sandbox+'/api/map-config').then(r=>r.json());
    assert.equal(config.tiles,'/simulator-tile/{z}/{x}/{y}.png');
    assert.equal((await fetch(sandbox+'/simulator-tile/12/120/140.png')).headers.get('content-type'),'image/png');
    assert.equal(fs.existsSync(untouched),false);
    assert.equal(fs.existsSync(path.join(tmp,'inherited-uploads')),false);
  }catch(error){
    if(errors)console.error(errors);
    throw error;
  }finally{
    child.kill();
    await stopped;
  }
});

test('a delivery goes from request to delivered through all three workspaces', async()=>{
  // Accounts: brokers are created by script; stores and drivers sign up.
  const out=execFileSync(process.execPath,['shared/scripts/create-broker.js','broker@e2e.test','Bea Broker'],{cwd:ROOT,env:ENV}).toString();
  const brokerPass=/One-time password: (\S+)/.exec(out)[1];
  const broker=(await ok('broker','POST','/auth/login',{body:{email:'broker@e2e.test',password:brokerPass}})).token;
  const store=await ok('store','POST','/auth/register',{body:{email:'Store@E2E.test',password:'storepass1',name:'Corner Store',address:'100 Main St, Calgary'}});
  const other=await ok('store','POST','/auth/register',{body:{email:'other@e2e.test',password:'storepass1',name:'Other Store'}});
  const driver=await ok('driver','POST','/auth/register',{body:{email:'driver@e2e.test',password:'driverpass1',name:'Dee Driver',
    truck:'Isuzu NPR',plate:'ABC123',type:'Box truck',kg:5000,pallets:10}});
  assert.equal(store.actor.email,'store@e2e.test','email stored in lower case');

  assert.equal((await call('broker','POST','/demo/advance',{token:broker,body:{shipmentId:'any'}})).status,404);

  // Each app only accepts its own users.
  assert.equal((await call('broker','GET','/shipments',{token:store.token})).status,401);
  assert.equal((await call('store','POST','/auth/login',{body:{email:'driver@e2e.test',password:'driverpass1'}})).status,401);

  await ok('broker','POST',`/drivers/${driver.actor.id}/approve`,{token:broker});

  // Store books, with a receiver to tell.
  const booking={pickup:'Warehouse, 50 Ave SE, Calgary',destination:'Airdrie Store, Airdrie',goods:'Shelving',pallets:2,kg:800,
    type:'Box truck',requested_date:nextWeekday(),window:'13:00–16:00',pickup_lat:50.99,pickup_lng:-114.03,dest_lat:51.29,dest_lng:-114.01,
    stops:[{address:'Sample intermediate dock',lat:51.12,lng:-114.04}],
    receiver_name:'Jordan',receiver_phone:'403-555-0101',receiver_email:'Jordan@Receiving.test'};
  assert.equal((await call('store','POST','/shipments',{token:store.token,body:{...booking,receiver_phone:'12'}})).status,400,'bad receiver phone refused');
  let s=await ok('store','POST','/shipments',{token:store.token,body:booking});
  const id=s.id;
  assert.equal(s.status,'Awaiting quote');
  assert.equal(s.receiver_email,'jordan@receiving.test');
  assert.equal((await ok('store','GET','/shipments/search?limit=10',{token:store.token})).items[0].id,id);
  assert.equal((await call('store','GET','/geo/search?q=x',{token:store.token})).status,400);
  assert.equal((await call('store','GET','/geo/search?q=Unmapped+Demo+Place',{token:store.token})).status,404);
  const price=await ok('broker','GET',`/shipments/${id}/price-suggestion`,{token:broker});
  assert.ok(price.available && price.price>=price.rate && price.km>0);
  assert.equal((await call('store','GET',`/shipments/${id}/price-suggestion`,{token:store.token})).status,404);
  assert.equal((await ok('broker','GET',`/drivers?shipment=${id}`,{token:broker})).find(d=>d.id===driver.actor.id).fits,true);
  await ok('driver','PUT','/drivers/me/availability',{token:driver.token,body:{date:booking.requested_date,available:false}});
  assert.match((await ok('broker','GET',`/drivers?shipment=${id}`,{token:broker})).find(d=>d.id===driver.actor.id).fitProblem,/Not working/);
  await ok('driver','PUT','/drivers/me/availability',{token:driver.token,body:{date:booking.requested_date,available:true}});
  assert.equal((await call('driver','POST','/tracking/position',{token:driver.token,body:{lat:51,lng:-114}})).status,409);

  s=await ok('broker','POST',`/shipments/${id}/quote`,{token:broker,body:{priceCents:50000,rateCents:35000}});
  assert.equal(s.status,'Quote ready');
  await ok('broker','POST',`/shipments/${id}/requote`,{token:broker,body:{priceCents:50000,rateCents:35000}});
  const quotes=await ok('store','GET',`/shipments/${id}/quotes`,{token:store.token});
  assert.equal(quotes.history.length,1);
  assert.equal(quotes.current.price,500);
  assert.equal(quotes.current.rate,undefined);
  s=await ok('store','GET',`/shipments/${id}`,{token:store.token});
  assert.equal(s.price,500);assert.equal(s.rate,null,'stores never see the driver rate');
  assert.equal((await call('store','GET',`/shipments/${id}`,{token:other.token})).status,404,'other stores cannot see it');

  s=await ok('store','POST',`/shipments/${id}/accept`,{token:store.token});
  assert.equal(s.status,'Ready to assign');
  assert.equal((await call('store','GET',`/shipments/${id}/receipt.pdf`,{token:store.token})).status,409,'no receipt before delivery');
  s=await ok('broker','POST',`/shipments/${id}/offer`,{token:broker,body:{driverId:driver.actor.id}});
  assert.equal(s.status,'Offered');
  const declined=await ok('driver','POST',`/shipments/${id}/decline`,{token:driver.token});
  assert.equal(declined.status,'Ready to assign');
  await ok('broker','POST',`/shipments/${id}/offer`,{token:broker,body:{driverId:driver.actor.id}});

  s=await ok('driver','GET',`/shipments/${id}`,{token:driver.token});
  assert.equal(s.price,null,'drivers never see the customer price');assert.equal(s.rate,350);
  assert.deepEqual(s.allowedActions.sort(),['accept-job','decline']);
  s=await ok('driver','POST',`/shipments/${id}/accept-job`,{token:driver.token});
  assert.equal(s.status,'Assigned');

  assert.equal((await call('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,body:{}})).status,400,'pickup needs a photo');
  s=await ok('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,body:{photo:{dataUrl:png(),lat:50.99,lng:-114.03}}});
  assert.equal(s.status,'In transit');

  const streamAbort=new AbortController();
  const stream=await fetch(base.broker+'/api/live',{headers:{Authorization:'Bearer '+broker},
    signal:AbortSignal.any([streamAbort.signal,AbortSignal.timeout(10000)])});
  assert.match(stream.headers.get('content-type'),/text\/event-stream/);
  const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
  try{
    const first=await reader.read();
    assert.match(first.value,/event: hello/);
    assert.equal((await call('driver','POST','/tracking/position',{token:driver.token,body:{lat:195,lng:-114}})).status,400);
    await ok('driver','POST','/tracking/position',{token:driver.token,body:{lat:51.05,lng:-114.02,accuracy:12}});
    let packet='';
    while(!packet.includes('event: position')){
      const part=await reader.read();
      assert.ok(!part.done,'live stream closed before delivering a position');
      packet+=part.value;
    }
    assert.ok(packet.includes(driver.actor.id));
  }finally{streamAbort.abort();await reader.cancel().catch(()=>{})}
  const tracked=await ok('store','GET',`/tracking/${id}`,{token:store.token});
  assert.equal(tracked.position.lat,51.05);
  assert.equal(tracked.eta.method,'straight-line');
  assert.ok(tracked.eta.next);
  assert.ok((await ok('broker','GET','/tracking/fleet',{token:broker})).some(row=>row.job?.id===id));

  const issue=await ok('driver','POST',`/shipments/${id}/issues`,{token:driver.token,
    body:{reason:'Site access problem',note:'Demo gate was closed',photo:{dataUrl:png()}}});
  assert.ok((await ok('broker','GET','/issues?open=1',{token:broker})).some(row=>row.id===issue.id));
  assert.equal((await call('driver','POST',`/issues/${issue.id}/resolve`,{token:driver.token,body:{resolution:'Opened'}})).status,404);
  assert.equal((await ok('broker','POST',`/issues/${issue.id}/resolve`,{token:broker,body:{resolution:'Receiving opened the gate'}})).resolved,true);

  const proof={pod:'Left at receiving dock',recipient:'Jordan',photo:{dataUrl:png()},signature:{dataUrl:png()}};
  assert.equal((await call('driver','POST',`/shipments/${id}/deliver`,{token:driver.token,body:proof})).status,409);
  const [stop]=await ok('driver','GET',`/shipments/${id}/stops`,{token:driver.token});
  const stopRoute=`/shipments/${id}/stops/${stop.id}/complete`;
  const stopProof={recipient:'Sam',photo:{dataUrl:png()}};
  assert.ok((await ok('driver','POST',stopRoute,{token:driver.token,body:stopProof}))[0].completed_at);
  assert.equal((await call('driver','POST',stopRoute,{token:driver.token,body:stopProof})).status,409);

  s=await ok('driver','POST',`/shipments/${id}/deliver`,{token:driver.token,body:{pod:'Left at receiving dock',recipient:'Jordan',
    photo:{dataUrl:png(10,8,[200,120,40]),lat:51.29,lng:-114.01},signature:{dataUrl:png(20,8,[0,0,0])}}});
  assert.equal(s.status,'Delivered');
  const photos=await ok('store','GET',`/shipments/${id}/photos`,{token:store.token});
  assert.ok(photos.length>=4);
  assert.equal((await call('store','GET',`/photos/${photos[0].id}`,{token:store.token})).status,200);
  assert.equal((await call('store','GET',`/photos/${photos[0].id}`,{token:other.token})).status,404);
  assert.ok((await ok('store','GET',`/shipments/${id}/events`,{token:store.token})).length>=8);
  assert.equal((await ok('store','POST',`/shipments/${id}/rating`,{token:store.token,body:{stars:5,comment:'Fictional rating'}})).stars,5);
  assert.equal((await ok('driver','GET','/drivers/me/score',{token:driver.token})).avg,5);
  assert.equal((await call('store','POST',`/shipments/${id}/rating`,{token:store.token,body:{stars:3}})).status,409);

  const link=new URL((await ok('store','GET',`/shipments/${id}`,{token:store.token})).track_url);
  assert.equal(link.origin,origin);
  assert.match(link.pathname,/^\/t\/[a-f0-9]{24}$/);
  const tracking=await fetch(origin+'/api/public/track/'+link.pathname.split('/').at(-1));
  assert.equal(tracking.status,200);
  assert.equal((await tracking.json()).id,id);

  // The receiver was told once by text and once by email when the truck left.
  s=await ok('store','GET',`/shipments/${id}`,{token:store.token});
  assert.deepEqual(s.receiver_notices.map(n=>`${n.kind}/${n.channel}`).sort(),['on-the-way/email','on-the-way/sms']);
  assert.deepEqual((await ok('driver','GET',`/shipments/${id}`,{token:driver.token})).receiver_notices,[],'drivers do not see the message log');

  // Receipt PDF with the photos and signature embedded.
  const r=await call('store','GET',`/shipments/${id}/receipt.pdf`,{token:store.token});
  assert.equal(r.status,200);assert.match(r.type,/application\/pdf/);
  assert.equal(r.body.subarray(0,5).toString(),'%PDF-');
  assert.ok((r.body.toString('latin1').match(/\/Subtype \/Image/g)||[]).length>=3,'pickup, delivery and signature images embedded');
  assert.equal((await call('store','GET',`/shipments/${id}/receipt.pdf`,{token:other.token})).status,404,'other stores cannot get the receipt');
  const save=(name,buf)=>process.env.E2E_SAVE_PDFS&&fs.writeFileSync(path.join(process.env.E2E_SAVE_PDFS,name),buf);   // to look at the layout
  save('receipt.pdf',r.body);
  assert.equal((await call('broker','GET',`/shipments/${id}/receipt.pdf`,{token:broker})).status,200);

  // Money: an invoice for the store, a payout for the driver.
  const inv=await ok('store','GET','/invoices',{token:store.token});
  assert.equal(inv.length,1);assert.equal(inv[0].subtotal,500);assert.equal(inv[0].total,525);
  const pay=await ok('driver','GET','/payouts',{token:driver.token});
  assert.equal(pay.length,1);assert.equal(pay[0].amount,350);

  // Pay statement PDFs: drivers get their own; brokers choose a driver; stores have none.
  const st=await call('driver','GET','/money/statement.pdf',{token:driver.token});
  assert.equal(st.status,200);assert.equal(st.body.subarray(0,5).toString(),'%PDF-');
  save('statement.pdf',st.body);
  assert.equal((await call('broker','GET',`/money/statement.pdf?driver=${driver.actor.id}`,{token:broker})).status,200);
  assert.equal((await call('broker','GET','/money/statement.pdf',{token:broker})).status,400);
  assert.equal((await call('broker','GET','/money/statement.pdf?driver=nobody',{token:broker})).status,404);
  assert.equal((await call('store','GET','/money/statement.pdf',{token:store.token})).status,404);
  const week=(await ok('broker','GET','/money/statement',{token:broker}));
  assert.equal(week.byDriver[0].id,driver.actor.id);
  for(const [role,route,token] of [['store','/invoices.csv',store.token],['driver','/payouts.csv',driver.token],['broker','/reports.csv',broker]]){
    const csv=await call(role,'GET',route,{token});
    assert.equal(csv.status,200);assert.match(csv.type,/text\/csv/);
    assert.ok(csv.body.length>40);
  }
  const report=await ok('broker','GET','/reports?group=driver',{token:broker});
  assert.equal(report.totals.deliveries,1);
  assert.equal(report.totals.margin,150);
  assert.equal(report.rows[0].rating,5);
  assert.equal((await ok('broker','POST',`/invoices/${inv[0].id}/pay`,{token:broker,body:{method:'Cash',ref:'demo'}})).status,'paid');
  await ok('broker','POST','/payouts/pay',{token:broker,body:{ids:[pay[0].id],method:'Cheque',ref:'demo'}});
  assert.equal((await ok('driver','GET','/payouts',{token:driver.token}))[0].status,'paid');

  // Weekly email: next week, this week's statement goes to the driver once.
  Object.assign(process.env,{YYC_SKIP_DOTENV:'1',DB_PATH:ENV.DB_PATH,UPLOAD_DIR:ENV.UPLOAD_DIR,
    TIMEZONE:ENV.TIMEZONE,SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:''});
  const {sendWeeklyStatements,previousWeek}=await import('../shared/backend/modules/receipts/service.js');
  const {localToMs,localDate}=await import('../shared/backend/time.js');
  assert.equal(previousWeek('2026-11-25'),'2026-11-16');
  assert.equal(previousWeek('2026-11-23'),'2026-11-16','on a Monday it is the week that just ended');
  const nextWeek=localToMs(new Date(Date.parse(localDate()+'T12:00:00Z')+7*864e5).toISOString().slice(0,10),'10:00');
  assert.equal(await sendWeeklyStatements(localToMs(localDate(nextWeek),'06:30')),null,'not before 7am');
  const sent=await sendWeeklyStatements(nextWeek);
  assert.equal(sent.drivers,1);
  assert.equal(await sendWeeklyStatements(nextWeek),null,'only once per week');
  await new Promise(r=>setTimeout(r,300));
  const inbox=await ok('driver','GET','/notifications',{token:driver.token});
  assert.ok(inbox.items.some(n=>n.kind==='statement'),'driver has the statement notification');
  assert.equal((await ok('driver','POST','/notifications/read',{token:driver.token,body:{all:true}})).unread,0);
});

test('team access, profile changes and password changes use the correct role', async()=>{
  const broker=(await ok('broker','POST','/auth/login',{body:{
    email:'access@e2e.test',password:brokerPasswordFor('access@e2e.test'),
  }})).token;
  const store=await ok('store','POST','/auth/register',{body:{email:'team-scope@e2e.test',name:'Demo Store',password:'team-scope-pass'}});
  assert.equal((await call('broker','POST',`/team/${store.actor.id}/disable`,{token:broker})).status,404);
  assert.equal((await ok('store','GET','/me',{token:store.token})).id,store.actor.id);
  const candidate={email:'team@e2e.test',name:'Demo teammate',password:'team-pass-1'};
  const teammate=await ok('broker','POST','/team',{token:broker,body:candidate});
  let member=(await ok('broker','POST','/auth/login',{body:candidate})).token;
  assert.ok((await ok('broker','GET','/team',{token:broker})).some(item=>item.id===teammate.id));
  await ok('broker','POST',`/team/${teammate.id}/disable`,{token:broker});
  assert.equal((await call('broker','GET','/me',{token:member})).status,401);
  assert.equal((await call('broker','POST','/auth/login',{body:candidate})).status,403);
  await ok('broker','POST',`/team/${teammate.id}/enable`,{token:broker});
  member=(await ok('broker','POST','/auth/login',{body:candidate})).token;
  assert.equal((await ok('broker','PATCH','/me',{token:member,body:{name:'Demo teammate updated'}})).name,'Demo teammate updated');
  await ok('broker','PATCH','/me/notifications',{token:member,body:{notify_email:false,notify_sms:true}});
  const preferences=await ok('broker','GET','/me',{token:member});
  assert.equal(preferences.notify_email,0);
  assert.equal(preferences.notify_sms,1);
  assert.equal((await call('broker','POST','/me/password',{token:member,body:{current:'wrong',next:'new-password'}})).status,400);
  const changed=await ok('broker','POST','/me/password',{token:member,body:{current:candidate.password,next:'new-password'}});
  assert.equal((await ok('broker','GET','/me',{token:changed.token})).id,teammate.id);
  assert.equal((await call('broker','POST','/auth/login',{body:candidate})).status,401);
  assert.equal((await ok('broker','POST','/auth/login',{body:{...candidate,password:'new-password'}})).actor.id,teammate.id);
  assert.equal((await call('store','POST','/auth/login',{body:{...candidate,password:'new-password'}})).status,401);
});

function brokerPasswordFor(email){
  const output=execFileSync(process.execPath,['shared/scripts/create-broker.js',email,'Test broker'],{cwd:ROOT,env:ENV}).toString();
  return /One-time password: (\S+)/.exec(output)[1];
}

test('saved and recurring bookings, driver documents and alerts work across roles', async()=>{
  const broker=(await ok('broker','POST','/auth/login',{body:{
    email:'operations@e2e.test',password:brokerPasswordFor('operations@e2e.test'),
  }})).token;
  const store=await ok('store','POST','/auth/register',{body:{email:'templates@e2e.test',password:'templatepass',name:'Template Store'}});
  const driver=await ok('driver','POST','/auth/register',{body:{email:'docs@e2e.test',password:'documentspass',name:'Document Driver',
    truck:'Demo Box',plate:'DEMO-42',type:'Box truck',kg:5000,pallets:10}});
  await ok('broker','POST',`/drivers/${driver.actor.id}/approve`,{token:broker});
  const fields={pickup:'Demo pickup',destination:'Demo destination',goods:'Demo cartons',pallets:1,kg:200,type:'Box truck',
    pickup_lat:51.02,pickup_lng:-114.03,dest_lat:51.19,dest_lng:-114.01};
  const saved=await ok('store','POST','/templates',{token:store.token,body:{name:'Recurring demo',fields}});
  const savedRoute='/templates/'+saved.id;
  const updated=await ok('store','PATCH',savedRoute,{token:store.token,body:{name:'Weekly demo',repeat_days:[1,2,3,4,5,6,7]}});
  assert.equal(updated.name,'Weekly demo');
  assert.equal((await ok('store','GET','/templates',{token:store.token})).length,1);
  const booking=await ok('store','POST',savedRoute+'/book',{token:store.token,body:{requested_date:nextWeekday()}});
  assert.equal(booking.goods,'Demo cartons');
  const cancelled=await ok('store','POST',`/shipments/${booking.id}/cancel`,{token:store.token,body:{}});
  assert.equal(cancelled.status,'Cancelled');
  Object.assign(process.env,{YYC_SKIP_DOTENV:'1',DB_PATH:ENV.DB_PATH,UPLOAD_DIR:ENV.UPLOAD_DIR,
    GEO_OFFLINE:'1',TIMEZONE:ENV.TIMEZONE,SMTP_HOST:'',TWILIO_ACCOUNT_SID:''});
  const {createRepeatBookings}=await import('../shared/backend/modules/templates/service.js');
  const [repeated]=createRepeatBookings();
  assert.ok(repeated);
  assert.deepEqual(createRepeatBookings(),[]);
  assert.equal((await ok('store','GET',`/shipments/${repeated}`,{token:store.token})).goods,'Demo cartons');
  await ok('store','DELETE',savedRoute,{token:store.token});

  const [expired]=await ok('driver','POST','/documents',{token:driver.token,body:{
    kind:'licence',expires_on:'2020-01-01',file:{dataUrl:png()},
  }});
  const ownDocs=await ok('driver','GET','/documents',{token:driver.token});
  assert.equal(ownDocs.items.find(item=>item.id===expired.id)?.state,'expired');
  assert.equal((await call('broker','GET',`/documents/${expired.id}/file`,{token:broker})).status,200);
  assert.equal((await call('store','GET',`/documents/${expired.id}/file`,{token:store.token})).status,404);
  const checks=await ok('broker','POST','/alerts/check',{token:broker});
  assert.ok(checks.open.some(alert=>alert.kind==='doc-expired'&&alert.driver_id===driver.actor.id));
  const future=new Date(Date.now()+365*864e5).toISOString().slice(0,10);
  const [current]=await ok('driver','POST','/documents',{token:driver.token,body:{
    kind:'licence',expires_on:future,file:{dataUrl:png()},
  }});
  await ok('broker','POST',`/documents/${current.id}/verify`,{token:broker});
  const {items}=await ok('broker','GET',`/drivers/${driver.actor.id}/documents`,{token:broker});
  assert.ok(items.some(item=>item.id===current.id&&item.verified));
  await ok('broker','POST','/alerts/check',{token:broker});
  const alerts=await ok('broker','GET','/alerts',{token:broker});
  assert.equal(alerts.open.some(alert=>alert.kind==='doc-expired'&&alert.driver_id===driver.actor.id),false);
  assert.ok(alerts.recent.some(alert=>alert.kind==='doc-expired'&&alert.driver_id===driver.actor.id));
});
