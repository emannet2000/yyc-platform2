// Backup: a consistent copy of the database (safe while the apps run) plus any new photos.
//   npm run backup                 one backup now
// The apps also run this every BACKUP_HOURS (see scripts/start-all.js).
// Put BACKUP_DIR on a different disk or a synced folder: a backup on the same disk won't survive that disk failing.
// Off-site: when BACKUP_S3_* is set, each backup is also uploaded to S3-compatible storage (S3, R2, Backblaze B2):
//   <prefix>db/yyc-<time>.db.gz   the database, gzipped (the newest BACKUP_OFFSITE_KEEP are kept)
//   <prefix>uploads/...           photos and driver documents, uploaded once each
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {db,DATA_DIR} from '../backend/db/index.js';
import {ROOT} from '../backend/config.js';
import {UPLOAD_DIR} from '../backend/modules/photos/service.js';
import {s3FromEnv,s3Client} from '../backend/s3.js';

export async function backup(){
  const dir=path.resolve(ROOT,process.env.BACKUP_DIR||path.join(DATA_DIR,'backups'));
  const keep=Number(process.env.BACKUP_KEEP||14);
  fs.mkdirSync(dir,{recursive:true});
  const stamp=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomBytes(4).toString('hex');
  const file=path.join(dir,`yyc-${stamp}.db`);
  await db.backup(file);
  // Photos never change once stored, so copying the new ones is enough.
  let copied=0;
  const walk=(from,to)=>{
    if(!fs.existsSync(from))return;
    for(const e of fs.readdirSync(from,{withFileTypes:true})){
      const a=path.join(from,e.name),b=path.join(to,e.name);
      if(e.isDirectory()){fs.mkdirSync(b,{recursive:true});walk(a,b)}
      else if(!fs.existsSync(b)){fs.copyFileSync(a,b);copied++}
    }
  };
  fs.mkdirSync(path.join(dir,'uploads'),{recursive:true});
  walk(UPLOAD_DIR,path.join(dir,'uploads'));
  const old=fs.readdirSync(dir).filter(f=>/^yyc-.*\.db$/.test(f)).sort().reverse().slice(keep);
  old.forEach(f=>fs.rmSync(path.join(dir,f)));
  const result={file,photosCopied:copied,removed:old.length,offsite:null};
  const cfg=s3FromEnv();
  if(cfg){
    try{result.offsite=await offsite(cfg,{file,dir})}
    catch(e){result.offsite={error:e.message};await reportFailure(e)}
  }
  return result;
}

/** Upload this backup off-site. Photos already sent are remembered in a small file next to the backups. */
export async function offsite(cfg,{file,dir},client=s3Client(cfg)){
  const dbKey=`${cfg.prefix}db/${path.basename(file)}.gz`;
  await client.put(dbKey,zlib.gzipSync(fs.readFileSync(file)),'application/gzip');

  // One "already uploaded" list per destination, so pointing at a new bucket uploads everything again.
  const marker=path.join(dir,`.offsite-${crypto.createHash('sha1').update(`${cfg.endpoint}|${cfg.bucket}|${cfg.prefix}`).digest('hex').slice(0,10)}`);
  const sent=new Set(fs.existsSync(marker)?fs.readFileSync(marker,'utf8').split('\n').filter(Boolean):[]);
  let uploaded=0;
  for(const rel of listFiles(UPLOAD_DIR)){
    if(sent.has(rel))continue;
    await client.put(`${cfg.prefix}uploads/${rel}`,fs.readFileSync(path.join(UPLOAD_DIR,rel)));
    fs.appendFileSync(marker,rel+'\n');   // written after each file, so an interrupted run resumes where it stopped
    uploaded++;
  }

  const keep=Number(process.env.BACKUP_OFFSITE_KEEP||30);
  const dbs=(await client.list(`${cfg.prefix}db/`)).filter(k=>/\/yyc-[^/]+\.db\.gz$/.test(k)).sort().reverse();
  for(const k of dbs.slice(keep))await client.del(k);
  return {db:dbKey,photosUploaded:uploaded,removed:Math.max(0,dbs.length-keep)};
}

/** Files under a folder, as paths relative to it with "/" separators. */
function listFiles(root,sub=''){
  const at=path.join(root,sub);
  if(!fs.existsSync(at))return [];
  return fs.readdirSync(at,{withFileTypes:true}).flatMap(e=>{
    const rel=sub?`${sub}/${e.name}`:e.name;
    return e.isDirectory()?listFiles(root,rel):e.isFile()?[rel]:[];
  });
}

/** A failed off-site backup must not go unnoticed: tell the YYC team in the app (and by email if set up). */
async function reportFailure(e){
  try{
    const {notifyBrokers}=await import('../backend/modules/notifications/service.js');
    notifyBrokers({kind:'alert',title:'Off-site backup failed',body:`The backup was saved on the server, but uploading it off-site failed: ${e.message}. Check the BACKUP_S3_* settings.`});
    await new Promise(r=>setTimeout(r,3000));   // let the email go out before this process exits
  }catch(err){console.error('Could not notify brokers:',err.message)}
}

if(import.meta.url===`file://${process.argv[1]}`)
  backup().then(r=>{
    console.log(`Backup saved: ${r.file} (${r.photosCopied} new photos, ${r.removed} old backups removed)`);
    if(r.offsite?.error){console.error('Off-site upload failed:',r.offsite.error);process.exit(1)}
    if(r.offsite)console.log(`Off-site: ${r.offsite.db} (${r.offsite.photosUploaded} new files, ${r.offsite.removed} old backups removed)`);
    else console.log('Off-site: not configured (set BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID, BACKUP_S3_SECRET_ACCESS_KEY)');
  }).catch(e=>{console.error('Backup failed:',e.message);process.exit(1)});
