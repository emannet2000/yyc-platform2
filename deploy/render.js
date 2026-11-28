import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname } from 'node:path';
import { jwtSecret } from '../shared/backend/config.js';

const env = { ...process.env, HOST: '127.0.0.1' };
const publicPort = Number(env.PORT || 10000);
delete env.PORT;

const ports = { store: 3001, driver: 3002, broker: 3003 };
env.STORE_PUBLIC_URL ||= env.RENDER_EXTERNAL_URL || 'http://store.localhost:' + publicPort;
env.DRIVER_PUBLIC_URL ||= 'http://driver.localhost:' + publicPort;
env.BROKER_PUBLIC_URL ||= 'http://broker.localhost:' + publicPort;

const routes = new Map();
for (const [role, port] of Object.entries(ports)) {
  jwtSecret(role);
  const name = `${role.toUpperCase()}_PUBLIC_URL`;
  const url = new URL(env[name]);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || routes.has(url.hostname)) {
    throw new Error(`${name} must be an HTTP(S) origin with a distinct hostname`);
  }
  routes.set(url.hostname, port);
}
if (env.RENDER_EXTERNAL_URL && (!process.env.DRIVER_PUBLIC_URL || !process.env.BROKER_PUBLIC_URL)) {
  throw new Error('Set DRIVER_PUBLIC_URL and BROKER_PUBLIC_URL to the HTTPS custom domains on Render');
}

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
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: routes.get(hostname) ?? ports.store,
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
