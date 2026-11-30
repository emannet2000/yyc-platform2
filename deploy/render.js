import { spawn } from 'node:child_process';
import { mkdirSync,existsSync } from 'node:fs';
import http from 'node:http';
import { dirname } from 'node:path';
import {deploymentConfig} from './config.js';

const envFile=new URL('../.env',import.meta.url);
if(existsSync(envFile))process.loadEnvFile(envFile);
const {env,port:publicPort,ports,routes}=deploymentConfig(process.env);
Object.assign(process.env,env);
const {jwtSecret}=await import('../shared/backend/config.js');
for(const role of Object.keys(ports))jwtSecret(role);

if (env.DB_PATH) mkdirSync(dirname(env.DB_PATH), { recursive: true });
const apps = spawn(process.execPath, ['scripts/start-all.js'], { env, stdio: 'inherit' });

const gateway = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    const healthy = await Promise.all(Object.values(ports).map(async port => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
          signal: AbortSignal.timeout(2000),
        });
        return response.ok;
      } catch {
        return false;
      }
    }));
    const ready = healthy.every(Boolean);
    res.writeHead(ready ? 200 : 503).end(ready ? 'OK' : 'Starting');
    return;
  }

  const hostname = req.headers.host?.split(':')[0].toLowerCase();
  if(!routes.has(hostname)){res.writeHead(421).end('Unknown app hostname');return}
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: routes.get(hostname),
    path: req.url,
    method: req.method,
    headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end('YYC app unavailable');
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
});

gateway.on('error', error => {
  console.error(error);
  apps.kill();
});
apps.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => apps.kill(signal));
}
gateway.listen(publicPort, '0.0.0.0');
