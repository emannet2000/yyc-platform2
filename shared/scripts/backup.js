// Backup: a consistent copy of the database (safe while the apps run) plus any new photos.
//   npm run backup                 one backup now
// The apps also run this every BACKUP_HOURS (see scripts/start-all.js).
// Put BACKUP_DIR on a different disk or a synced folder: a backup on the same disk won't survive that disk failing.
import fs from 'node:fs';
import path from 'node:path';
import {db,DATA_DIR} from '../backend/db/index.js';
import {ROOT} from '../backend/config.js';
import {UPLOAD_DIR} from '../backend/modules/photos/service.js';

export async function backup(){
  const dir=path.resolve(ROOT,process.env.BACKUP_DIR||path.join(DATA_DIR,'backups'));
  const keep=Number(process.env.BACKUP_KEEP||14);
  fs.mkdirSync(dir,{recursive:true});
  const stamp=new Date().toISOString().replace(/[:T]/g,'-').slice(0,16);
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
  return {file,photosCopied:copied,removed:old.length};
}

if(import.meta.url===`file://${process.argv[1]}`)
  backup().then(r=>{console.log(`Backup saved: ${r.file} (${r.photosCopied} new photos, ${r.removed} old backups removed)`)})
    .catch(e=>{console.error('Backup failed:',e.message);process.exit(1)});
