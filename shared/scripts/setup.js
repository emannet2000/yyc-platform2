// Creates .env with strong random secrets (run once per server). Never overwrites an existing .env.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const file=path.join(root,'.env');
if(fs.existsSync(file)){console.log('.env already exists; not changed.');process.exit(0)}
const secret=()=>crypto.randomBytes(48).toString('base64url');
fs.writeFileSync(file,fs.readFileSync(path.join(root,'.env.example'),'utf8')
  .replace(/^(STORE|DRIVER|BROKER)_JWT_SECRET=.*$/gm,(_,r)=>`${r}_JWT_SECRET=${secret()}`),{mode:0o600});
console.log('Created .env with new secrets. Edit it to add email/SMS settings and your public addresses.');
