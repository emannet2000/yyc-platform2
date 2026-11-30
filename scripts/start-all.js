// Start all three apps as separate processes, with each line of output labelled by app.
// Also: applies database migrations first, restarts an app that crashes, and makes a backup every BACKUP_HOURS.
import {spawn,execFileSync} from 'node:child_process';
import '../shared/backend/config.js';

execFileSync(process.execPath,['shared/scripts/migrate.js'],{stdio:'inherit'});

const apps=['store','driver','broker'];
if(process.env.NODE_ENV!=='production'||process.env.ENABLE_SIMULATOR==='1')apps.push('simulator');
let stopping=false;
const kids={};
function run(name){
  const p=spawn(process.execPath,[`${name}-app/server.js`],{stdio:['ignore','pipe','pipe'],env:{...process.env,...(process.env[name.toUpperCase()+'_PORT']?{PORT:process.env[name.toUpperCase()+'_PORT']}:{}),LOG_LEVEL:process.env.LOG_LEVEL||'warn'}});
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
console.log(`Store     app → ${scheme}://localhost:3001\nDriver    app → ${scheme}://localhost:3002\nBroker    app → ${scheme}://localhost:3003\nSimulator app → ${scheme}://localhost:3004`);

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

const stop=()=>{if(stopping)return;stopping=true;const processes=Object.values(kids).filter(k=>k.exitCode==null);if(!processes.length)process.exit(0);let left=processes.length;for(const child of processes){child.once('exit',()=>{if(--left===0)process.exit(0)});child.kill()}setTimeout(()=>{for(const child of processes)child.kill('SIGKILL');process.exit(1)},8000).unref()};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
