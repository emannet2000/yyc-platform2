import {db} from '../backend/db/index.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),'../backend/migrations');
db.exec('CREATE TABLE IF NOT EXISTS _migrations(name TEXT PRIMARY KEY, applied_at TEXT DEFAULT (datetime(\'now\')))');
for(const f of fs.readdirSync(dir).filter(x=>x.endsWith('.sql')).sort()){
  const done=db.prepare('SELECT 1 FROM _migrations WHERE name=?').get(f);
  if(done){console.log('skip',f);continue}
  db.transaction(()=>{
    if(db.prepare('SELECT 1 FROM _migrations WHERE name=?').get(f))return;
    db.exec(fs.readFileSync(path.join(dir,f),'utf8'));
    db.prepare('INSERT INTO _migrations(name) VALUES(?)').run(f);
  }).immediate();
  console.log('applied',f);
}
