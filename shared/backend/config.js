// Settings for all three apps. Values come from the environment, or from a .env file in the project folder
// (create one with `npm run setup`). Imported first by the database module, so it runs before anything else.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const envFile=path.join(ROOT,'.env');
if(fs.existsSync(envFile))process.loadEnvFile(envFile);   // real environment variables win over .env

export const PRODUCTION=process.env.NODE_ENV==='production';
const DEV_SECRET=role=>`dev-only-${role}-secret-change-me`;

/** The token-signing secret for one app. In production a real secret is required. */
export function jwtSecret(role){
  const s=process.env[`${role.toUpperCase()}_JWT_SECRET`];
  if(s&&s.length>=32)return s;
  if(PRODUCTION)throw new Error(`${role.toUpperCase()}_JWT_SECRET must be set (32+ characters) in production. Run: npm run setup`);
  if(s)console.warn(`[${role}] ${role.toUpperCase()}_JWT_SECRET is shorter than 32 characters`);
  return s||DEV_SECRET(role);
}

export const TOKEN_TTL=process.env.TOKEN_TTL||'12h';          // how long a login lasts
export const GST_RATE=Number(process.env.GST_RATE??0.05);      // Alberta: 5% GST, no PST
export const TIMEZONE=process.env.TIMEZONE||'America/Edmonton';
export const PUBLIC_URL={                                       // used in emails/texts and tracking links
  store:process.env.STORE_PUBLIC_URL||'http://localhost:3001',
  driver:process.env.DRIVER_PUBLIC_URL||'http://localhost:3002',
  broker:process.env.BROKER_PUBLIC_URL||'http://localhost:3003'};
if(PRODUCTION&&(!process.env.STORE_PUBLIC_URL||!process.env.DRIVER_PUBLIC_URL||!process.env.BROKER_PUBLIC_URL))
  throw new Error('STORE_PUBLIC_URL, DRIVER_PUBLIC_URL, and BROKER_PUBLIC_URL must be set in production — email/SMS links will point to localhost otherwise');

/** HTTPS: set HTTPS_KEY and HTTPS_CERT to PEM files (npm run cert makes a self-signed pair for testing). */
export function httpsOptions(){
  const {HTTPS_KEY,HTTPS_CERT}=process.env;
  if(!HTTPS_KEY||!HTTPS_CERT)return null;
  return {key:fs.readFileSync(path.resolve(ROOT,HTTPS_KEY)),cert:fs.readFileSync(path.resolve(ROOT,HTTPS_CERT))};
}
