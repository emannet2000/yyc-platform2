// Settings for all three apps. Values come from the environment, or from a .env file in the project folder
// (create one with `npm run setup`). Imported first by the database module, so it runs before anything else.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const envFile=path.join(ROOT,'.env');
if(process.env.YYC_SKIP_DOTENV!=='1' && fs.existsSync(envFile))process.loadEnvFile(envFile);   // real environment variables win over .env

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
export const PORT=Number(process.env.PORT||3000);
export const APP_PUBLIC_URL=(process.env.APP_PUBLIC_URL||process.env.RENDER_EXTERNAL_URL||
  `${process.env.HTTPS_KEY&&process.env.HTTPS_CERT?'https':'http'}://localhost:${PORT}`).replace(/\/+$/,'');
export const PUBLIC_URL=Object.fromEntries(['store','driver','broker'].map(role=>[role,`${APP_PUBLIC_URL}/${role}/`]));

/** HTTPS: set HTTPS_KEY and HTTPS_CERT to PEM files (npm run cert makes a self-signed pair for testing). */
export function httpsOptions(){
  const {HTTPS_KEY,HTTPS_CERT}=process.env;
  if(!HTTPS_KEY||!HTTPS_CERT)return null;
  return {key:fs.readFileSync(path.resolve(ROOT,HTTPS_KEY)),cert:fs.readFileSync(path.resolve(ROOT,HTTPS_CERT))};
}
