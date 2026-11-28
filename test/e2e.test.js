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
import zlib from 'node:zlib';

const ROOT=path.resolve(import.meta.dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-e2e-'));
const ENV={...process.env,NODE_ENV:'test',LOG_LEVEL:'warn',DB_PATH:path.join(tmp,'yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),
  BACKUP_DIR:path.join(tmp,'backups'),GEO_OFFLINE:'1',HTTPS_KEY:'',HTTPS_CERT:'',TRUST_PROXY:'0',
  // Empty values win over .env, so a test run never sends real email, texts or off-site backups.
  SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',BACKUP_S3_BUCKET:'',
  STORE_JWT_SECRET:'e2e-store-secret-0123456789abcdef0123',DRIVER_JWT_SECRET:'e2e-driver-secret-0123456789abcdef012',
  BROKER_JWT_SECRET:'e2e-broker-secret-0123456789abcdef012',TIMEZONE:'America/Edmonton'};
const apps={},base={},kids=[];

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
after(()=>{kids.forEach(k=>k.kill());fs.rmSync(tmp,{recursive:true,force:true})});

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

  // Each app only accepts its own users.
  assert.equal((await call('broker','GET','/shipments',{token:store.token})).status,401);
  assert.equal((await call('store','POST','/auth/login',{body:{email:'driver@e2e.test',password:'driverpass1'}})).status,401);

  await ok('broker','POST',`/drivers/${driver.actor.id}/approve`,{token:broker});

  // Store books, with a receiver to tell.
  const booking={pickup:'Warehouse, 50 Ave SE, Calgary',destination:'Airdrie Store, Airdrie',goods:'Shelving',pallets:2,kg:800,
    type:'Box truck',requested_date:nextWeekday(),window:'13:00–16:00',pickup_lat:50.99,pickup_lng:-114.03,dest_lat:51.29,dest_lng:-114.01,
    receiver_name:'Jordan',receiver_phone:'403-555-0101',receiver_email:'Jordan@Receiving.test'};
  assert.equal((await call('store','POST','/shipments',{token:store.token,body:{...booking,receiver_phone:'12'}})).status,400,'bad receiver phone refused');
  let s=await ok('store','POST','/shipments',{token:store.token,body:booking});
  const id=s.id;
  assert.equal(s.status,'Awaiting quote');
  assert.equal(s.receiver_email,'jordan@receiving.test');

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

  s=await ok('driver','GET',`/shipments/${id}`,{token:driver.token});
  assert.equal(s.price,null,'drivers never see the customer price');assert.equal(s.rate,350);
  assert.deepEqual(s.allowedActions.sort(),['accept-job','decline']);
  s=await ok('driver','POST',`/shipments/${id}/accept-job`,{token:driver.token});
  assert.equal(s.status,'Assigned');

  assert.equal((await call('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,body:{}})).status,400,'pickup needs a photo');
  s=await ok('driver','POST',`/shipments/${id}/pickup`,{token:driver.token,body:{photo:{dataUrl:png(),lat:50.99,lng:-114.03}}});
  assert.equal(s.status,'In transit');

  s=await ok('driver','POST',`/shipments/${id}/deliver`,{token:driver.token,body:{pod:'Left at receiving dock',recipient:'Jordan',
    photo:{dataUrl:png(10,8,[200,120,40]),lat:51.29,lng:-114.01},signature:{dataUrl:png(20,8,[0,0,0])}}});
  assert.equal(s.status,'Delivered');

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
