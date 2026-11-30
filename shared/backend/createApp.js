import Fastify from 'fastify';
import crypto from 'node:crypto';
import jwt from '@fastify/jwt';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {registerModules} from './modules/index.js';
import {serveFrontend} from './static.js';
import {jwtSecret,httpsOptions,TOKEN_TTL,PRODUCTION} from './config.js';
import {loadActor} from './modules/auth/service.js';
import {storeAccess} from './modules/accounts/permissions.js';
import {db} from './db/index.js';
import {publicPage} from './modules/public/routes.js';
import {trackServerError} from './modules/errors/service.js';

const SHARED_FRONTEND=path.join(path.dirname(fileURLToPath(import.meta.url)),'../frontend');

/**
 * Start one role's app: its API under /api plus its frontend, in its own process and port.
 * All apps share the same database, which is how a shipment moves from store to broker to driver.
 *
 * @param {object} cfg
 * @param {'store'|'driver'|'broker'} cfg.role  only users with this role can log in or call the API
 * @param {number} cfg.port
 * @param {string} cfg.frontendDir              this app's own index.html, main.js and views
 * @param {object} cfg.modules                  {moduleName: options} to expose, see shared/backend/modules
 */
export async function createApp({role,port,frontendDir,modules}){
  const https=httpsOptions();
  const app=Fastify({bodyLimit:12*1024*1024,logger:{level:process.env.LOG_LEVEL||'info'},
    https,trustProxy:process.env.TRUST_PROXY==='1'});   // TRUST_PROXY=1 when behind Caddy/nginx, so req.ip is the real client

  // Each app signs its own tokens, so a token from one app is useless in another. Tokens expire (TOKEN_TTL).
  await app.register(jwt,{secret:jwtSecret(role),sign:{expiresIn:TOKEN_TTL}});
  const account=db.prepare('SELECT disabled,password_changed_at,auth_version,email_verified_at FROM users WHERE id=?');
  app.decorate('auth',async(req,reply)=>{
    try{await req.jwtVerify()}catch{return reply.code(401).send({error:'Please log in again'})}
    if(req.user.role!==role)return reply.code(403).send({error:`This is the ${role} app`});
    // A disabled account, or a token issued before the last password change, no longer works.
    const u=account.get(req.user.sub);
    const changed=u?.password_changed_at?Date.parse(u.password_changed_at.replace(' ','T')+'Z')/1000:0;
    if(!u||u.disabled||(req.user.ver??0)!==u.auth_version||req.user.iat<Math.floor(changed))return reply.code(401).send({error:'Please log in again'});
    const actor=loadActor(req.user.sub);
    if(!actor)return reply.code(401).send({error:'Account access was removed'});
    const path=req.url.split('?')[0];
    if(!storeAccess(actor,req.method,path))return reply.code(403).send({error:'Your store permission does not allow this action'});
    if(process.env.REQUIRE_VERIFIED_EMAIL==='1'&&!u.email_verified_at&&!['GET','HEAD'].includes(req.method)&&!/^\/api\/(auth|me)/.test(path))return reply.code(403).send({error:'Verify your email before continuing'});
  });

  app.addHook('onSend',async(req,reply)=>{
    reply.header('X-Content-Type-Options','nosniff');
    reply.header('X-Frame-Options','DENY');
    // Cross-origin requests (map tiles) must carry our origin as the referer: OpenStreetMap's
    // tile policy blocks apps that send none. "same-origin" strips it and gets tiles blocked.
    reply.header('Referrer-Policy','strict-origin-when-cross-origin');
    reply.header('Permissions-Policy',role==='driver'?'geolocation=(self), camera=(self)':'geolocation=(), camera=(self)');
    if(https||PRODUCTION)reply.header('Strict-Transport-Security','max-age=31536000');
    // CSP: allow same-origin scripts + inline (existing onclick handlers), block external scripts.
    // 'unsafe-inline' is needed until ~65 inline handlers are moved to event listeners.
    // This still blocks the most dangerous attack vector: externally-hosted script injection.
    if(!reply.hasHeader('Content-Security-Policy')&&reply.getHeader('Content-Type')?.includes('text/html')){
      const tileHost=process.env.TILE_URL?new URL(process.env.TILE_URL).origin:'https://tile.openstreetmap.org';
      const stripeHosts=process.env.STRIPE_SECRET_KEY?'https://js.stripe.com https://checkout.stripe.com':'';
      reply.header('Content-Security-Policy',
        `default-src 'self'; script-src 'self' 'unsafe-inline' ${stripeHosts}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${tileHost} blob:; connect-src 'self' ${tileHost}; frame-src ${process.env.STRIPE_SECRET_KEY?'https://checkout.stripe.com':''};`);
    }
    // Track 500 errors so brokers can be notified when things start breaking.
    if(reply.statusCode>=500&&req.url.startsWith('/api/')){
      setImmediate(()=>trackServerError(req.routeOptions?.url||req.url.split('?')[0],reply.statusCode,role));
    }
  });

  await registerModules(app,{role,modules,prefix:'/api'});
  const assets=(dir,prefix)=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?assets(path.join(dir,entry.name),prefix+entry.name+'/'):/\.(js|mjs|css|html|png|jpg|svg|woff2)$/.test(entry.name)?[prefix+entry.name]:[]);
  const offlineAssets=['/','/manifest.webmanifest',...assets(frontendDir,'/'),...assets(SHARED_FRONTEND,'/shared/')];
  const release=crypto.createHash('sha256');
  for(const url of offlineAssets.filter(url=>url!=='/'&&url!=='/manifest.webmanifest').sort())release.update(url).update(fs.readFileSync(url.startsWith('/shared/')?path.join(SHARED_FRONTEND,url.slice(8)):path.join(frontendDir,url.slice(1))));
  const appVersion=release.digest('hex').slice(0,16);
  app.get('/offline-assets.json',()=>offlineAssets);
  app.get('/api/health',()=>{db.prepare('SELECT 1').get();return {ok:true,app:role}});
  // Map tiles: OpenStreetMap by default, but set TILE_URL in .env for a paid or self-hosted
  // provider (OSM's volunteer tile servers are only meant for light, referer-identified web use).
  app.get('/api/map-config',()=>({
    tiles:process.env.TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:process.env.TILE_ATTRIBUTION||'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom:Number(process.env.TILE_MAX_ZOOM)||19
  }));
  // Installable app: manifest + service worker at the site root (a worker only controls pages under its own path).
  const NAMES={store:'YYC Store',driver:'YYC Driver',broker:'YYC Broker'};
  app.get('/manifest.webmanifest',(req,reply)=>reply.type('application/manifest+json').send({
    id:'/',name:`${NAMES[role]} · YYC Brokers`,short_name:NAMES[role],description:'Bookings, dispatch and delivery evidence for YYC Brokers.',lang:'en-CA',start_url:'/',scope:'/',display:'standalone',display_override:['standalone','minimal-ui'],categories:['business','productivity'],
    background_color:'#0c203c',theme_color:'#1d3f68',orientation:role==='driver'?'portrait':'any',
    icons:[192,512].flatMap(n=>['any','maskable'].map(purpose=>({src:`/shared/assets/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose})))}));
  app.get('/sw.js',(req,reply)=>reply.type('text/javascript').header('Cache-Control','no-cache')
    .send(fs.readFileSync(path.join(SHARED_FRONTEND,'sw.js'),'utf8').replaceAll('__APP_VERSION__',appVersion)));
  if(modules.public)publicPage(app);          // /t/<token> tracking page for recipients (no login)
  serveFrontend(app,{appDir:frontendDir,sharedDir:SHARED_FRONTEND});

  const listenPort=Number(process.env.PORT||port);
  await app.listen({port:listenPort,host:process.env.HOST||'0.0.0.0'});
  app.log.info(`${role} app on ${https?'https':'http'}://localhost:${listenPort}`);
  return app;
}
