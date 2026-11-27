// Start all three apps as separate processes, with each line of output labelled by app.
import {spawn} from 'node:child_process';
const apps=['store','driver','broker'];
const kids=apps.map(name=>{
  const p=spawn(process.execPath,[`${name}-app/server.js`],{stdio:['ignore','pipe','pipe'],env:{...process.env,LOG_LEVEL:process.env.LOG_LEVEL||'warn'}});
  const tag=s=>s.toString().split('\n').filter(Boolean).forEach(l=>console.log(`[${name}] ${l}`));
  p.stdout.on('data',tag);p.stderr.on('data',tag);
  p.on('exit',code=>{console.log(`[${name}] exited (${code})`);});
  return p;
});
console.log('Store  app → http://localhost:3001\nDriver app → http://localhost:3002\nBroker app → http://localhost:3003');
const stop=()=>{kids.forEach(k=>k.kill());process.exit(0)};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
