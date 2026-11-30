// Restore a backup:  npm run restore -- data/backups/yyc-2026-11-27-09-00.db --yes
// Stop the apps first. The current database is kept as data/yyc.db.before-restore.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../backend/config.js';
const [file,yes]=process.argv.slice(2);
const target=path.resolve(process.env.DB_PATH||path.join(ROOT,'data/yyc.db'));
if(!file||!fs.existsSync(file)){console.log('Usage: npm run restore -- <backup .db file> --yes   (stop the apps first)');process.exit(1)}
if(yes!=='--yes'){console.log(`This replaces ${target} with ${file}. Stop the apps, then add --yes to confirm.`);process.exit(1)}
fs.mkdirSync(path.dirname(target),{recursive:true});
if(fs.existsSync(target))fs.copyFileSync(target,target+'.before-restore');
for(const ext of ['-wal','-shm'])fs.rmSync(target+ext,{force:true});
fs.copyFileSync(file,target);
const uploads=path.join(path.dirname(path.resolve(file)),'uploads');
if(fs.existsSync(uploads))fs.cpSync(uploads,path.resolve(process.env.UPLOAD_DIR||path.join(path.dirname(target),'uploads')),{recursive:true,force:false});
console.log(`Restored ${file} → ${target}. Previous database saved as ${target}.before-restore`);
