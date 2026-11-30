// Apply migrations before starting the unified app and schedule periodic backups.
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {PORT} from '../shared/backend/config.js';

if(process.env.DB_PATH)mkdirSync(dirname(process.env.DB_PATH),{recursive:true});
execFileSync(process.execPath,['shared/scripts/migrate.js'],{stdio:'inherit'});
const {createApp}=await import('../shared/backend/createApp.js');
const app=await createApp();
await app.listen({port:PORT,host:process.env.HOST||'0.0.0.0'});

const hours=Number(process.env.BACKUP_HOURS||24);
if(hours>0){
  const backup=()=>spawn(process.execPath,['shared/scripts/backup.js'],{stdio:'inherit'});
  setTimeout(backup,60e3).unref();
  setInterval(backup,hours*3600e3).unref();
}

for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>process.exit(0));
