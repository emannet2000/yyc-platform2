// Run the real role workspaces with disposable demo data and no production configuration.
import {spawn, execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.argv[2] ?? 3100);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('Choose a simulator port from 1024 to 65535.');
  process.exit(1);
}
const dir = mkdtempSync(path.join(tmpdir(), 'yyc-simulator-'));
const origin = `http://127.0.0.1:${port}`;
const secret = () => randomBytes(32).toString('hex');
const env = {
  NODE_ENV: 'development',
  YYC_SKIP_DOTENV: '1',
  YYC_SIMULATOR: '1',
  HOST: '127.0.0.1',
  PORT: String(port),
  APP_PUBLIC_URL: origin,
  DB_PATH: path.join(dir, 'yyc.db'),
  UPLOAD_DIR: path.join(dir, 'uploads'),
  BACKUP_DIR: path.join(dir, 'backups'),
  BACKUP_HOURS: '0',
  GEO_OFFLINE: '1',
  STORE_JWT_SECRET: secret(),
  DRIVER_JWT_SECRET: secret(),
  BROKER_JWT_SECRET: secret(),
};

try {
  execFileSync(process.execPath, ['shared/scripts/seed.js'], {cwd: root, env, stdio: 'inherit'});
  const server = spawn(process.execPath, ['scripts/start-all.js'], {cwd: root, env, stdio: 'inherit'});
  const stop = () => server.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`Full-platform simulator: ${origin}/simulator/coverage.html`);
  const [code] = await once(server, 'exit');
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  process.exitCode = code ?? 0;
} finally {
  rmSync(dir, {recursive: true, force: true});
}
