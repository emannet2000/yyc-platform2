// End to end: starts the three real apps on a throwaway database and runs one delivery from request to
// delivered, through the store, broker and driver logins. Also checks the receipt and statement PDFs,
// receiver messages, money records, and that each app only accepts its own users.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import http from 'node:http';
import https from 'node:https';
import Database from 'better-sqlite3';

const ROOT=path.resolve(import.meta.dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-e2e-'));
// Start with missing parent directories, as on a fresh checkout or a new DB_PATH.
const ENV={...process.env,NODE_ENV:'test',LOG_LEVEL:'warn',DB_PATH:path.join(tmp,'data','nested','yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),
  BACKUP_DIR:path.join(tmp,'backups'),GEO_OFFLINE:'1',HTTPS_KEY:'',HTTPS_CERT:'',TRUST_PROXY:'0',
  // Empty values win over .env, so a test run never sends real email, texts or off-site backups.
  SMTP_HOST:'',STRIPE_SECRET_KEY:'',STRIPE_WEBHOOK_SECRET:'whsec_e2e',STRIPE_ALLOW_LIVE:'0',REQUIRE_VERIFIED_EMAIL:'0',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',BACKUP_S3_BUCKET:'',
  STORE_JWT_SECRET:'e2e-store-secret-0123456789abcdef0123',DRIVER_JWT_SECRET:'e2e-driver-secret-0123456789abcdef012',
  BROKER_JWT_SECRET:'e2e-broker-secret-0123456789abcdef012',TIMEZONE:'America/Edmonton'};
const production=process.env.E2E_PRODUCTION_GATEWAY==='1';
const apps={},base={},kids=[];
let tlsServer,certificate,gatewayPort;
const releaseTokens={};
const hosts={store:'store.e2e.test',driver:'driver.e2e.test',broker:'broker.e2e.test'};

const freePort=()=>new Promise(r=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});
async function waitUp(url,ms=60000,child=null){
  const end=Date.now()+ms;
  while(Date.now()<end){if(child?.exitCode!=null)throw new Error('App exited before ready: '+url);try{if((await fetch(url)).ok)return}catch{}await new Promise(r=>setTimeout(r,150))}
  throw new Error('App did not start: '+url);
}
/** Call an app's API. Returns {status, body} (body is JSON, or a Buffer for PDFs). */
async function call(app,method,p,{token,body,key,headers:extraHeaders={}}={}){
  const options={method,headers:{...extraHeaders,...(key?{'Idempotency-Key':key}:{}),...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined};
  let res;
  if(production){
    res=await new Promise((resolve,reject)=>{const req=https.request(base[app]+'/api'+p,{method,ca:certificate,servername:hosts[app],headers:{...options.headers,Host:hosts[app]}},response=>{const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:response.statusCode,headers:response.headers})));response.on('error',reject)});req.on('error',reject);req.end(options.body)});
  }else res=await fetch(base[app]+'/api'+p,options);
  const type=res.headers.get('content-type')||'';
  return {status:res.status,type,headers:res.headers,body:type.includes('json')?await res.json():Buffer.from(await res.arrayBuffer())};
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
  if(production){
    const gateway=await freePort();gatewayPort=gateway;ENV.NODE_ENV='production';ENV.TRUST_PROXY='1';ENV.BACKUP_HOURS='0';
    ENV.RENDER_EXTERNAL_URL='https://'+hosts.store;ENV.STORE_PUBLIC_URL='';
    ENV.DRIVER_PUBLIC_URL='https://'+hosts.driver;ENV.BROKER_PUBLIC_URL='https://'+hosts.broker;
    for(const role of Object.keys(hosts))ENV[role.toUpperCase()+'_PORT']=String(await freePort());
    const server=spawn(process.execPath,['deploy/render.js'],{cwd:ROOT,env:{...ENV,PORT:String(gateway)},stdio:['ignore','pipe','pipe']});
    let logs='';server.stdout.on('data',c=>logs+=c);server.stderr.on('data',c=>logs+=c);kids.push(server);
    try{await waitUp('http://127.0.0.1:'+gateway+'/healthz',60000,server)}catch(e){const details=await Promise.all(Object.keys(hosts).map(async role=>{try{const r=await fetch('http://127.0.0.1:'+ENV[role.toUpperCase()+'_PORT']+'/api/health',{signal:AbortSignal.timeout(2000)});return role+': '+r.status+' '+await r.text()}catch(error){return role+': '+error.message}}));throw new Error(e.message+' '+details.join('; ')+' '+logs)}
    // Keep the CLI environment consistent after proving startup without STORE_PUBLIC_URL.
    ENV.STORE_PUBLIC_URL=ENV.RENDER_EXTERNAL_URL;Object.assign(process.env,ENV);
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tmp,'tls.key'),'-out',path.join(tmp,'tls.crt'),'-days','1','-subj','/CN=store.e2e.test','-addext','subjectAltName=DNS:store.e2e.test,DNS:driver.e2e.test,DNS:broker.e2e.test'],{stdio:'ignore'});
    certificate=fs.readFileSync(path.join(tmp,'tls.crt'));
    tlsServer=https.createServer({cert:certificate,key:fs.readFileSync(path.join(tmp,'tls.key'))},(req,res)=>{const upstream=http.request({host:'127.0.0.1',port:gateway,path:req.url,method:req.method,headers:{...req.headers,'x-forwarded-proto':'https'}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res)});upstream.on('error',()=>res.writeHead(502).end());req.pipe(upstream)});
    await new Promise(resolve=>tlsServer.listen(0,'127.0.0.1',resolve));
    for(const role of Object.keys(hosts))base[role]='https://127.0.0.1:'+tlsServer.address().port;
    return;
  }
  Object.assign(process.env,ENV);
  execFileSync(process.execPath,['shared/scripts/migrate.js'],{cwd:ROOT,env:ENV,stdio:'ignore'});
  for(const role of ['store','driver','broker']){
    const port=await freePort();
    base[role]=`http://127.0.0.1:${port}`;
    const p=spawn(process.execPath,[`${role}-app/server.js`],{cwd:ROOT,env:{...ENV,PORT:String(port),
      [`${role.toUpperCase()}_PUBLIC_URL`]:base[role]},stdio:['ignore','ignore','pipe']});
    let err='';p.stderr.on('data',d=>err+=d);
    p.on('exit',code=>{if(code)console.error(`[${role}] exited ${code}\n${err}`)});
    kids.push(p);apps[role]=p;
  }
  await Promise.all(Object.values(base).map(b=>waitUp(b+'/api/health')));
});
after(async()=>{tlsServer?.closeAllConnections();if(tlsServer)await new Promise(resolve=>tlsServer.close(resolve));await Promise.all(kids.map(k=>new Promise(resolve=>{if(k.exitCode!=null)return resolve();k.once('exit',resolve);k.kill()})));fs.rmSync(tmp,{recursive:true,force:true})});

test('a delivery goes from request to delivered through all three apps', async()=>{
  // Accounts: brokers are created by script; stores and drivers sign up.
  const out=execFileSync(process.execPath,['shared/scripts/create-broker.js','broker@e2e.test','Bea Broker'],{cwd:ROOT,env:ENV}).toString();
  const brokerPass=/One-time password: (\S+)/.exec(out)[1];
  const broker=(await ok('broker','POST','/auth/login',{body:{email:'broker@e2e.test',password:brokerPass}})).token;
  const store=await ok('store','POST','/auth/register',{body:{email:'Store@E2E.test',password:'storepass1',name:'Corner Store',address:'100 Main St, Calgary'}});
  const other=await ok('store','POST','/auth/register',{body:{email:'other@e2e.test',password:'storepass1',name:'Other Store'}});
  const driver=await ok('driver','POST','/auth/register',{body:{email:'driver@e2e.test',password:'driverpass1',name:'Dee Driver',
    truck:'Isuzu NPR',plate:'ABC123',type:'Box truck',kg:5000,pallets:10}});
  assert.equal(store.actor.email,'store@e2e.test','email stored in lower case');
  Object.assign(releaseTokens,{store:store.token,broker,driver:driver.token});

  // Each app only accepts its own users.
  assert.equal((await call('broker','GET','/shipments',{token:store.token})).status,401);
  assert.equal((await call('store','POST','/auth/login',{body:{email:'driver@e2e.test',password:'driverpass1'}})).status,401);

  await ok('broker','POST',`/drivers/${driver.actor.id}/approve`,{token:broker});
  for(const kind of ['licence','insurance']){
    const docs=await ok('driver','POST','/documents',{token:driver.token,body:{kind,expires_on:'2099-12-31',file:{dataUrl:png()}}});
    const doc=docs.find(d=>d.kind===kind);
    await ok('broker','POST',`/documents/${doc.id}/verify`,{token:broker});
  }

  // Store books, with a receiver to tell.
  const booking={pickup:'Warehouse, 50 Ave SE, Calgary',destination:'Airdrie Store, Airdrie',goods:'Shelving',pallets:2,kg:800,
    type:'Box truck',requested_date:nextWeekday(),window:'13:00–16:00',pickup_lat:50.99,pickup_lng:-114.03,dest_lat:51.29,dest_lng:-114.01,
    receiver_name:'Jordan',receiver_phone:'403-555-0101',receiver_email:'Jordan@Receiving.test'};
  assert.equal((await call('store','POST','/shipments',{token:store.token,body:{...booking,receiver_phone:'12'}})).status,400,'bad receiver phone refused');
  let s=await ok('store','POST','/shipments',{token:store.token,body:booking});
  const id=s.id;
  if(production){const health=await call('driver','GET','/health');assert.match(health.headers.get('strict-transport-security'),/max-age=/);assert.equal(health.body.app,'driver')}
  assert.equal(s.status,'Awaiting quote');
  assert.equal(s.receiver_email,'jordan@receiving.test');
  const followup=await ok('broker','POST','/followups',{token:broker,body:{title:'Confirm receiving hours',shipment_id:id,due_at:new Date(Date.now()+3600e3).toISOString()}});
  assert.equal(followup.status,'open');
  assert.equal((await call('store','GET','/followups',{token:store.token})).status,404);
  await ok('broker','POST','/followups',{token:broker,body:{id:followup.id,version:followup.version,status:'done'}});

  s=await ok('broker','POST',`/shipments/${id}/quote`,{token:broker,body:{priceCents:50000,rateCents:35000}});
  assert.equal(s.status,'Quote ready');
  s=await ok('store','GET',`/shipments/${id}`,{token:store.token});
  assert.equal(s.price,500);assert.equal(s.rate,null,'stores never see the driver rate');
  assert.equal((await call('store','GET',`/shipments/${id}`,{token:other.token})).status,404,'other stores cannot see it');

  s=await ok('store','POST',`/shipments/${id}/accept`,{token:store.token});
  assert.equal(s.status,'Ready to assign');
  assert.equal((await call('store','GET',`/shipments/${id}/receipt.pdf`,{token:store.token})).status,409,'no receipt before delivery');
  s=await ok('broker','POST',`/shipments/${id}/offer`,{token:broker,body:{driverId:driver.actor.id}});
  assert.equal(s.status,'Offered');
  assert.equal((await call('store','POST',`/shipments/${id}/withdraw`,{token:store.token,body:{reason:'Unauthorized'}})).status,409);
  s=await ok('broker','POST',`/shipments/${id}/withdraw`,{token:broker,body:{reason:'Dispatch correction'}});
  assert.equal(s.status,'Ready to assign');
  s=await ok('broker','POST',`/shipments/${id}/offer`,{token:broker,body:{driverId:driver.actor.id}});

  s=await ok('driver','GET',`/shipments/${id}`,{token:driver.token});
  assert.equal(s.price,null,'drivers never see the customer price');assert.equal(s.rate,350);
  assert.deepEqual(s.allowedActions.sort(),['accept-job','decline']);
  s=await ok('driver','POST',`/shipments/${id}/accept-job`,{token:driver.token});
  assert.equal(s.status,'Assigned');

  assert.equal((await call('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,body:{}})).status,400,'pickup needs a photo');
  const pickupKey=crypto.randomUUID(),pickupBody={photo:{dataUrl:png(),lat:50.99,lng:-114.03}};
  s=await ok('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,key:pickupKey,body:pickupBody});
  const replay=await ok('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,key:pickupKey,body:pickupBody});
  assert.equal(replay.status,'In transit');
  assert.equal((await ok('driver','GET',`/shipments/${id}/photos`,{token:driver.token})).filter(p=>p.kind==='pickup').length,1);
  assert.equal(s.status,'In transit');

  s=await ok('driver','POST',`/shipments/${id}/deliver`,{token:driver.token,body:{pod:'Left at receiving dock',recipient:'Jordan',
    photo:{dataUrl:png(10,8,[200,120,40]),lat:51.29,lng:-114.01},signature:{dataUrl:png(20,8,[0,0,0])}}});
  assert.equal(s.status,'Delivered');

  // The receiver was told on departure and again on delivery (email + SMS each time).
  s=await ok('store','GET',`/shipments/${id}`,{token:store.token});
  assert.deepEqual(s.receiver_notices.map(n=>`${n.kind}/${n.channel}`).sort(),['delivered/email','delivered/sms','on-the-way/email','on-the-way/sms']);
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
  const invoiceId=inv[0].id;
  assert.equal((await call('store','POST',`/invoices/${invoiceId}/entries`,{token:store.token,body:{kind:'credit',amountCents:1000,reason:'Unauthorized'}})).status,404);
  let paidInvoice=await ok('broker','POST',`/invoices/${invoiceId}/pay`,{token:broker,body:{amountCents:10000,method:'Cash'}});
  assert.equal(paidInvoice.balance,425);assert.equal(paidInvoice.status,'unpaid');
  const payment=paidInvoice.ledger.find(e=>e.kind==='payment');
  paidInvoice=await ok('broker','POST',`/invoices/${invoiceId}/entries`,{token:broker,body:{kind:'reversal',entryId:payment.id,reason:'Wrong payment record'}});
  assert.equal(paidInvoice.balance,525);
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

  // Weekly email: next week, this week's statement goes to the driver once.
  process.env.DB_PATH=ENV.DB_PATH;process.env.TIMEZONE=ENV.TIMEZONE;process.env.SMTP_HOST='';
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
});


test('platform routes enforce staff permissions, revoke reset sessions and verify webhook bodies',async()=>{
 const owner=await ok('store','POST','/auth/register',{body:{email:'team-owner@e2e.test',password:'ownerpassword',name:'Team Store'}});
 await ok('store','POST','/customer-team/invite',{token:owner.token,body:{email:'tracking-staff@e2e.test',permission:'tracking'}});
 const {db}=await import('../shared/backend/db/index.js');
 const invitation=/token=([a-f0-9]+)/.exec(db.prepare('SELECT body FROM mail_jobs WHERE recipient=? ORDER BY rowid DESC LIMIT 1').get('tracking-staff@e2e.test').body)[1];
 await ok('store','POST','/auth/redeem',{body:{purpose:'invite',token:invitation,name:'Tracking Staff',password:'staffpassword'}});
 const staff=await ok('store','POST','/auth/login',{body:{email:'tracking-staff@e2e.test',password:'staffpassword'}});
 assert.equal(staff.actor.id,owner.actor.id);assert.notEqual(staff.actor.user_id,owner.actor.id);
 assert.equal((await call('store','POST','/shipments',{token:staff.token,body:{}})).status,403);
 assert.equal((await call('store','GET','/invoices',{token:staff.token})).status,403);
 assert.equal((await call('store','GET','/customer-team',{token:staff.token})).status,403);
 const saved=await ok('store','POST','/delivery-views',{token:staff.token,body:{name:'Tracking deliveries',filters:{status:'open'}}});assert.equal(saved.length,1);
 assert.equal((await ok('store','GET','/delivery-views',{token:owner.token})).length,0,'saved views belong to the staff member');
 assert.equal((await call('store','POST','/booking-import/preview',{token:staff.token,body:{csv:'invalid'}})).status,403);
 const csv='pickup,destination,goods,pallets,kg,type,customer_ref\nWarehouse,Branch,Goods,1,100,Box truck,HTTP-IMPORT';
 const preview=await ok('store','POST','/booking-import/preview',{token:owner.token,body:{csv}});assert.equal(preview.valid,true);
 const imported=await ok('store','POST','/booking-import/commit',{token:owner.token,body:{csv,preview_hash:preview.hash}});assert.equal(imported.shipment_ids.length,1);
 assert.equal((await ok('store','POST','/booking-import/commit',{token:owner.token,body:{csv,preview_hash:preview.hash}})).replayed,true);
 const locations=await ok('store','POST','/locations',{token:owner.token,body:{name:'North branch',address:'10 North Street'}});assert.equal(locations.length,1);
 const s=await ok('store','POST','/shipments',{token:owner.token,body:{pickup:'Warehouse',destination:'Branch',goods:'Shelves',kg:100,pallets:1,customer_ref:'ORDER-HTTP',po_number:'PO-HTTP'}});
 assert.equal((await ok('store','GET','/shipments/search?q=PO-HTTP',{token:staff.token})).items[0].id,s.id);
 await ok('store','POST',`/shipments/${s.id}/messages`,{token:staff.token,body:{body:'Tracking update from staff'}});
 assert.equal((await ok('store','GET',`/shipments/${s.id}/messages`,{token:owner.token})).unread,1);
 await ok('store','POST','/auth/request-link',{body:{purpose:'reset',email:'tracking-staff@e2e.test'}});
 const reset=/token=([a-f0-9]+)/.exec(db.prepare('SELECT body FROM mail_jobs WHERE recipient=? ORDER BY rowid DESC LIMIT 1').get('tracking-staff@e2e.test').body)[1];
 await ok('store','POST','/auth/redeem',{body:{purpose:'reset',token:reset,password:'newstaffpassword'}});
 assert.equal((await call('store','GET','/me',{token:staff.token})).status,401);
 assert.ok((await ok('store','POST','/auth/login',{body:{email:'tracking-staff@e2e.test',password:'newstaffpassword'}})).token);
 const event={id:'evt_webhook_http',type:'checkout.session.completed',data:{object:{id:'cs_unknown_http',payment_status:'paid',amount_total:100,currency:'cad'}}};
 const stamp=Math.floor(Date.now()/1000),signature=crypto.createHmac('sha256','whsec_e2e').update(stamp+'.'+JSON.stringify(event)).digest('hex');
 const response=await call('store','POST','/payments/webhook',{body:event,headers:{'stripe-signature':`t=${stamp},v1=${signature}`}});assert.equal(response.status,200);assert.equal(response.body.review,true);
 assert.equal((await call('store','POST','/payments/webhook',{body:event,headers:{'stripe-signature':'bad'}})).status,400);
 const assets=production?JSON.parse((await new Promise((resolve,reject)=>{https.get(base.driver+'/offline-assets.json',{ca:certificate,servername:hosts.driver,headers:{Host:hosts.driver}},r=>{let data='';r.on('data',c=>data+=c);r.on('end',()=>resolve(data))}).on('error',reject)}))):await fetch(base.driver+'/offline-assets.json').then(r=>r.json());assert.ok(assets.includes('/views/sync.js'));assert.ok(assets.includes('/shared/js/offline.js'));
});


test('production release verifies error alerts, restart persistence, and a database plus upload restore', {skip:!production},async()=>{
 const database=new Database(ENV.DB_PATH);database.pragma('busy_timeout=5000');
 let photoFiles,shipmentCount;
 try{
  database.exec("CREATE TRIGGER release_failure BEFORE INSERT ON shipments BEGIN SELECT RAISE(ABORT,'Release monitoring probe'); END");
  try{
   for(let i=0;i<3;i++)assert.equal((await call('store','POST','/shipments',{token:releaseTokens.store,body:{pickup:'Warehouse',destination:'Store',goods:'Probe',kg:100,pallets:1}})).status,500);
   let alerts=[];
   for(let i=0;i<30;i++){alerts=await ok('broker','GET','/error-alerts',{token:releaseTokens.broker});if(alerts.some(a=>a.route==='/api/shipments'&&a.notified_at))break;await new Promise(resolve=>setTimeout(resolve,100))}
   assert.ok(alerts.some(a=>a.route==='/api/shipments'&&a.count>=3&&a.notified_at));
   assert.equal((await call('store','GET','/error-alerts',{token:releaseTokens.store})).status,404);
   assert.ok(database.prepare("SELECT count(*) AS n FROM mail_jobs WHERE subject LIKE 'YYC server error:%'").get().n>=1);
  }finally{database.exec('DROP TRIGGER release_failure')}
  photoFiles=database.prepare('SELECT file FROM shipment_photos').all().map(p=>({file:p.file,hash:crypto.createHash('sha256').update(fs.readFileSync(path.join(ENV.UPLOAD_DIR,p.file))).digest('hex')}));
  assert.ok(photoFiles.length>=3);shipmentCount=database.prepare('SELECT count(*) AS n FROM shipments').get().n;
 }finally{database.close()}
 execFileSync(process.execPath,['shared/scripts/backup.js'],{cwd:ROOT,env:ENV,stdio:'pipe'});
 const backup=fs.readdirSync(ENV.BACKUP_DIR).find(name=>name.endsWith('.db'));assert.ok(backup);
 const current=kids.at(-1);await new Promise(resolve=>{current.once('exit',resolve);current.kill()});
 const restarted=spawn(process.execPath,['deploy/render.js'],{cwd:ROOT,env:{...ENV,PORT:String(gatewayPort)},stdio:'ignore'});kids.push(restarted);
 await waitUp('http://127.0.0.1:'+gatewayPort+'/healthz');
 const rows=await ok('store','GET','/shipments',{token:releaseTokens.store});assert.ok(rows.some(s=>s.status==='Delivered'));
 assert.ok((await ok('store','GET','/invoices',{token:releaseTokens.store})).length>=1);
 for(const p of photoFiles)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(ENV.UPLOAD_DIR,p.file))).digest('hex'),p.hash);
 const target=path.join(tmp,'restore','nested','yyc.db'),uploads=path.join(tmp,'restored-evidence');
 execFileSync(process.execPath,['shared/scripts/restore.js',path.join(ENV.BACKUP_DIR,backup),'--yes'],{cwd:ROOT,env:{...ENV,DB_PATH:target,UPLOAD_DIR:uploads},stdio:'pipe'});
 const restored=new Database(target,{readonly:true});
 try{assert.equal(restored.pragma('integrity_check',{simple:true}),'ok');assert.equal(restored.prepare('SELECT count(*) AS n FROM shipments').get().n,shipmentCount)}finally{restored.close()}
 for(const p of photoFiles)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(uploads,p.file))).digest('hex'),p.hash);
});
