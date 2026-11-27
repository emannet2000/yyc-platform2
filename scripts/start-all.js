// Start all three apps as separate processes, with each line of output labelled by app.
// Also: applies database migrations first, restarts an app that crashes, and makes a backup every BACKUP_HOURS.
import {spawn,execFileSync} from 'node:child_process';
import '../shared/backend/config.js';

execFileSync(process.execPath,['shared/scripts/migrate.js'],{stdio:'inherit'});

const apps=['store','driver','broker'];
let stopping=false;
const kids={};
function run(name){
  const p=spawn(process.execPath,[`${name}-app/server.js`],{stdio:['ignore','pipe','pipe'],env:{...process.env,LOG_LEVEL:process.env.LOG_LEVEL||'warn'}});
  const tag=s=>s.toString().split('\n').filter(Boolean).forEach(l=>console.log(`[${name}] ${l}`));
  p.stdout.on('data',tag);p.stderr.on('data',tag);
  p.on('exit',code=>{
    console.log(`[${name}] exited (${code})`);
    if(!stopping)setTimeout(()=>run(name),3000);   // crash: start it again
  });
  kids[name]=p;
}
apps.forEach(run);
const scheme=process.env.HTTPS_CERT?'https':'http';
console.log(`Store  app → ${scheme}://localhost:3001\nDriver app → ${scheme}://localhost:3002\nBroker app → ${scheme}://localhost:3003`);

const hours=Number(process.env.BACKUP_HOURS||24);
if(hours>0){
  const backupNow=()=>{
    const b=spawn(process.execPath,['shared/scripts/backup.js'],{stdio:['ignore','pipe','pipe']});
    b.stdout.on('data',d=>console.log('[backup] '+d.toString().trim()));
    b.stderr.on('data',d=>console.log('[backup] '+d.toString().trim()));
  };
  setTimeout(backupNow,60e3);                 // one shortly after start
  setInterval(backupNow,hours*3600e3);
}

const stop=()=>{stopping=true;Object.values(kids).forEach(k=>k.kill());process.exit(0)};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
