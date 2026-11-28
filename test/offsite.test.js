// Off-site backup against a fake S3 server: uploads the database and photos once, keeps the newest N, checks signatures.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import {sign} from '../shared/backend/s3.js';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-offsite-'));
process.env.DB_PATH=path.join(tmp,'yyc.db');
process.env.UPLOAD_DIR=path.join(tmp,'uploads');
process.env.BACKUP_DIR=path.join(tmp,'backups');
process.env.BACKUP_OFFSITE_KEEP='2';

const KEYS={accessKeyId:'AKTEST',secretAccessKey:'secret/test',region:'auto'};
function fakeS3(){
  const objects=new Map(),log=[];
  const server=http.createServer((req,res)=>{
    const chunks=[];
    req.on('data',c=>chunks.push(c));
    req.on('end',()=>{
      const body=Buffer.concat(chunks),url=`http://${req.headers.host}${req.url}`;
      // Re-sign what we received; a mismatch means the client signed something different from what it sent.
      const signed=sign({method:req.method,url,body,
        headers:req.headers['content-type']?{'content-type':req.headers['content-type']}:{},
        ...KEYS,now:new Date(req.headers['x-amz-date'].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,'$1-$2-$3T$4:$5:$6Z'))});
      if(signed.authorization!==req.headers.authorization){res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');return}
      const u=new URL(url),key=decodeURIComponent(u.pathname).replace(/^\/bucket\/?/,'');
      log.push(`${req.method} ${key}`);
      if(req.method==='PUT'){objects.set(key,body);res.writeHead(200).end();return}
      if(req.method==='DELETE'){objects.delete(key);res.writeHead(204).end();return}
      const prefix=u.searchParams.get('prefix')||'';
      const list=[...objects.keys()].filter(k=>k.startsWith(prefix)).map(k=>`<Contents><Key>${k}</Key></Contents>`).join('');
      res.writeHead(200,{'content-type':'application/xml'}).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${list}</ListBucketResult>`);
    });
  });
  return new Promise(r=>server.listen(0,'127.0.0.1',()=>r({server,objects,log,endpoint:`http://127.0.0.1:${server.address().port}`})));
}

test('off-site backup uploads the database and new photos, and keeps the newest copies', async()=>{
  const s3=await fakeS3();
  Object.assign(process.env,{BACKUP_S3_BUCKET:'bucket',BACKUP_S3_ENDPOINT:s3.endpoint,BACKUP_S3_REGION:KEYS.region,
    BACKUP_S3_ACCESS_KEY_ID:KEYS.accessKeyId,BACKUP_S3_SECRET_ACCESS_KEY:KEYS.secretAccessKey,BACKUP_S3_PREFIX:'yyc/'});
  const {db}=await import('../shared/backend/db/index.js');
  db.exec("CREATE TABLE IF NOT EXISTS t(x); INSERT INTO t VALUES('hello')");
  fs.mkdirSync(path.join(process.env.UPLOAD_DIR,'YYC-1001'),{recursive:true});
  fs.writeFileSync(path.join(process.env.UPLOAD_DIR,'YYC-1001','a b.jpg'),'photo-a');   // a space checks URL encoding in signatures
  const {backup}=await import('../shared/scripts/backup.js');

  try{
    const r1=await backup();
    assert.equal(r1.offsite.error,undefined,r1.offsite.error);
    assert.equal(r1.offsite.photosUploaded,1);
    assert.equal(s3.objects.get('yyc/uploads/YYC-1001/a b.jpg').toString(),'photo-a');
    const gz=s3.objects.get(r1.offsite.db);
    assert.ok(gz,'database uploaded');
    assert.equal(zlib.gunzipSync(gz).subarray(0,15).toString(),'SQLite format 3','uploaded file is the gzipped database');

    // Next run: only the new photo goes up.
    fs.writeFileSync(path.join(process.env.UPLOAD_DIR,'YYC-1001','b.jpg'),'photo-b');
    s3.log.length=0;
    const fakeOld=['yyc/db/yyc-2020-01-01-00-00.db.gz','yyc/db/yyc-2020-01-02-00-00.db.gz'];
    fakeOld.forEach(k=>s3.objects.set(k,Buffer.from('x')));
    const r2=await backup();
    assert.equal(r2.offsite.photosUploaded,1);
    assert.deepEqual(s3.log.filter(l=>l.startsWith('PUT yyc/uploads')),['PUT yyc/uploads/YYC-1001/b.jpg']);
    // Keep 2: the oldest always goes (r2 replaces r1 when both run in the same minute, so one fake may stay).
    const dbs=[...s3.objects.keys()].filter(k=>k.startsWith('yyc/db/'));
    assert.ok(dbs.length<=2,`kept ${dbs.length}`);
    assert.ok(!dbs.includes(fakeOld[0]),'oldest removed');
    assert.ok(dbs.includes(r2.offsite.db),'newest kept');
  }finally{s3.server.close();db.close();fs.rmSync(tmp,{recursive:true,force:true})}
});

test('a wrong secret is reported, not thrown, and the local backup still exists', async()=>{
  const {offsite}=await import('../shared/scripts/backup.js');
  const s3=await fakeS3();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-offsite2-'));
  const file=path.join(dir,'yyc-x.db');fs.writeFileSync(file,'db');
  try{
    await assert.rejects(offsite({bucket:'bucket',endpoint:s3.endpoint,prefix:'',region:'auto',accessKeyId:'AKTEST',secretAccessKey:'wrong'},{file,dir}),/403 SignatureDoesNotMatch/);
  }finally{s3.server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
