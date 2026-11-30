import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

async function listen(server,t){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return server.address().port;
}

test('geocoding and road routing use provider results, cache them and fall back on errors',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-provider-test-'));
  const requests=[];
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://fixture.invalid');
    requests.push(url);
    if(url.pathname==='/search'){
      res.writeHead(200,{'content-type':'application/json'});
      return res.end(JSON.stringify([{lat:'51.04',lon:'-114.04',display_name:'Demo receiving dock'}]));
    }
    if(url.pathname.includes('51.22'))return res.writeHead(503).end();
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({routes:[{distance:25000,duration:1400,geometry:{coordinates:[[-114.04,51.04],[-114.01,51.19]]}}]}));
  });
  const port=await listen(server,t);
  Object.assign(process.env,{YYC_SKIP_DOTENV:'1',DB_PATH:path.join(dir,'yyc.db'),GEO_OFFLINE:'0',
    GEOCODER_URL:`http://127.0.0.1:${port}/search`,ROUTER_URL:`http://127.0.0.1:${port}/route/v1/driving`});
  execFileSync(process.execPath,['shared/scripts/migrate.js'],{env:process.env,stdio:'pipe'});
  const {db}=await import('../shared/backend/db/index.js');
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true})});
  const {geocode,route}=await import('../shared/backend/modules/geo/service.js');
  const from=await geocode('Fictional dock');
  assert.deepEqual(from,{lat:51.04,lng:-114.04,label:'Demo receiving dock'});
  assert.deepEqual(await geocode('Fictional dock'),from);
  assert.equal(requests.filter(url=>url.pathname==='/search').length,1);
  assert.equal(requests[0].searchParams.get('q'),'Fictional dock');

  const destination={lat:51.19,lng:-114.01};
  const mapped=await route(from,destination);
  assert.equal(mapped.method,'road');
  assert.deepEqual(mapped.geometry,[[51.04,-114.04],[51.19,-114.01]]);
  assert.deepEqual(await route(from,destination),mapped);
  assert.equal(requests.length,2);
  const estimate=await route(from,{lat:51.22,lng:-114.01});
  assert.equal(estimate.method,'straight-line');
  assert.ok(estimate.duration_s>0);
});

test('delivery notifications serialize email and SMS without contacting production vendors',async t=>{
  const messages=[];
  const smtp=net.createServer(socket=>{
    socket.setEncoding('utf8');
    socket.write('220 fixture.invalid ESMTP\r\n');
    let buffer='',dataMode=false,contents=[];
    socket.on('data',chunk=>{
      buffer+=chunk;
      let end;
      while((end=buffer.indexOf('\r\n'))>=0){
        const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
        if(dataMode){
          if(line==='.') { messages.push(contents.join('\n')); contents=[]; dataMode=false; socket.write('250 Accepted\r\n') }
          else contents.push(line);
        }else if(line.startsWith('EHLO')){
          socket.write('250 fixture.invalid\r\n');
        }else if(line==='DATA'){
          dataMode=true;socket.write('354 End data with a dot\r\n');
        }else if(line==='QUIT'){
          socket.end('221 Bye\r\n');
        }else{
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  const port=await listen(smtp,t);
  Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(port),SMTP_USER:'',SMTP_PASS:'',
    MAIL_FROM:'test@example.invalid',TWILIO_ACCOUNT_SID:'AC_TEST',TWILIO_AUTH_TOKEN:'fictional-token',TWILIO_FROM:'+14035550101'});
  const {sendEmail,sendSms}=await import('../shared/backend/modules/notifications/channels.js');
  assert.equal(await sendEmail('receiver@example.invalid','Demo pickup','Sample receiver update'),'sent');
  assert.match(messages[0],/Subject: Demo pickup/);
  assert.match(messages[0],/Sample receiver update/);
  const request=t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:201}));
  assert.equal(await sendSms('403-555-0102','Sample pickup'),'sent');
  const [url,options]=request.mock.calls[0].arguments;
  assert.match(url,/\/Accounts\/AC_TEST\/Messages\.json$/);
  assert.equal(options.body.get('To'),'+14035550102');
  assert.equal(options.body.get('Body'),'Sample pickup');
  assert.equal(await sendSms('not a number','ignored'),'no valid mobile number');
  assert.equal(request.mock.callCount(),1);
});
