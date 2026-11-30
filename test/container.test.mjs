// Explicit release-image gate: no customer data, host mounts only under a new temp directory.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import {execFileSync,spawnSync} from 'node:child_process';
const image=process.env.RELEASE_IMAGE||'yyc-platform:release-check';
const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const request=(url,options={})=>new Promise((resolve,reject)=>{const req=http.request(url,options,res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));res.on('error',reject)});req.on('error',reject);req.end(options.body)});
test('release image starts in production and preserves its database and evidence across container replacement',{timeout:180000},async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-container-'));
 let name='yyc-release-'+crypto.randomBytes(5).toString('hex');
 const settings={NODE_ENV:'production',RENDER_EXTERNAL_URL:'https://store.release.test',DRIVER_PUBLIC_URL:'https://driver.release.test',BROKER_PUBLIC_URL:'https://broker.release.test',STORE_JWT_SECRET:crypto.randomBytes(24).toString('hex'),DRIVER_JWT_SECRET:crypto.randomBytes(24).toString('hex'),BROKER_JWT_SECRET:crypto.randomBytes(24).toString('hex'),GEO_OFFLINE:'1',BACKUP_HOURS:'0',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',BACKUP_S3_BUCKET:'',STRIPE_SECRET_KEY:'',WEBHOOK_DELIVERY_ENABLED:'0',QBO_SYNC_ENABLED:'0'};
 const env=path.join(tmp,'environment');fs.writeFileSync(env,Object.entries(settings).map(([k,v])=>k+'='+v).join('\n'),{mode:0o600});
 const data=path.join(tmp,'data');fs.mkdirSync(data);
 const launch=()=>{name='yyc-release-'+crypto.randomBytes(5).toString('hex');docker(['run','-d','--rm','--name',name,'--env-file',env,'-p','127.0.0.1::10000','-v',data+':/var/data',image]);return 'http://'+docker(['port',name,'10000/tcp']).split('\n')[0]};
 async function ready(base){for(let i=0;i<360;i++){try{if((await fetch(base+'/healthz',{signal:AbortSignal.timeout(2000)})).ok)return}catch{}await pause(250)}throw Error('Container did not become healthy: '+docker(['logs',name]))}
 try{
  let base=launch();await ready(base);
  docker(['exec',name,'node','-e',"const fs=require('fs');for(const directory of ['.aws','.codex','.agents','.claude'])if(fs.existsSync('/app/'+directory))throw Error('Local configuration included in image: '+directory)"]);
  for(const role of ['store','driver','broker']){
   const res=await request(base+'/api/health',{headers:{Host:role+'.release.test'}});assert.equal(res.status,200);assert.equal((await res.json()).app,role);
   const page=await request(base+'/',{headers:{Host:role+'.release.test'}});assert.equal(page.status,200);assert.match(page.headers.get('strict-transport-security'),/max-age=/);
  }
  assert.equal((await request(base+'/',{headers:{Host:'unexpected.test'}})).status,421);
  const body={email:'release@example.test',password:'temporary-password-123',name:'Release Store'};
  const registered=await request(base+'/api/auth/register',{method:'POST',headers:{Host:'store.release.test','Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(registered.status,200);
  const token=(await registered.json()).token;assert.ok(token);
  // Use a private sentinel alongside real uploads to prove the mounted directory survives replacement.
  fs.mkdirSync(path.join(data,'uploads'),{recursive:true});fs.writeFileSync(path.join(data,'uploads','release-sentinel'),'persistent evidence');
  docker(['stop','--time','15',name]);base=launch();await ready(base);
  const me=await request(base+'/api/me',{headers:{Host:'store.release.test',Authorization:'Bearer '+token}});assert.equal(me.status,200);assert.equal((await me.json()).email,body.email);
  assert.equal(fs.readFileSync(path.join(data,'uploads','release-sentinel'),'utf8'),'persistent evidence');
 }finally{spawnSync('docker',['stop','--time','15',name],{stdio:'ignore',timeout:25000});fs.rmSync(tmp,{recursive:true,force:true})}
});
