import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {registerModules} from './modules/index.js';
import {serveFrontend} from './static.js';
import {jwtSecret,httpsOptions,TOKEN_TTL,PRODUCTION} from './config.js';
import {db} from './db/index.js';
import publicRoutes,{publicPage} from './modules/public/routes.js';
import store from '../../store-app/workspace.js';
import driver from '../../driver-app/workspace.js';
import broker from '../../broker-app/workspace.js';

const SHARED_FRONTEND=path.join(path.dirname(fileURLToPath(import.meta.url)),'../frontend');

const workspaces={store,driver,broker};

const SIMULATOR=process.env.YYC_SIMULATOR==='1';
const EMPTY_TILE=Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=','base64');

function screen(file){
  const html=fs.readFileSync(file,'utf8');
  return SIMULATOR ? html.replace('<body>','<body><aside class="simulator-banner">Simulation workspace · Fictional data · <a href="/simulator/coverage.html">Training checklist</a></aside>') : html;
}

async function registerWorkspace(app,{role,frontendDir,modules}){
  // Each workspace signs its own tokens and only accepts its own role.
  await app.register(jwt,{secret:jwtSecret(role),sign:{expiresIn:TOKEN_TTL}});
  const account=db.prepare('SELECT disabled,password_changed_at FROM users WHERE id=?');
  app.decorate('auth',async(req,reply)=>{
    try{await req.jwtVerify()}catch{return reply.code(401).send({error:'Please log in again'})}
    if(req.user.role!==role)return reply.code(403).send({error:`This is the ${role} app`});
    // A disabled account, or a token issued before the last password change, no longer works.
    const u=account.get(req.user.sub);
    const changed=u?.password_changed_at?Date.parse(u.password_changed_at.replace(' ','T')+'Z')/1000:0;
    if(!u||u.disabled||req.user.iat<Math.floor(changed))return reply.code(401).send({error:'Please log in again'});
  });

  app.addHook('onSend',async(req,reply)=>{
    if(role==='driver')reply.header('Permissions-Policy','geolocation=(self), camera=(self)');
  });
  await registerModules(app,{role,modules,prefix:'/api'});
  app.get('/api/health',()=>({ok:true,app:role}));
  app.get('/',(req,reply)=>{
    const pathname=req.url.split('?')[0];
    if(!pathname.endsWith('/'))return reply.redirect('/'+role+'/'+req.url.slice(pathname.length));
    return reply.type('text/html').header('Cache-Control','no-cache')
      .send(screen(new URL('index.html',frontendDir)));
  });
  serveFrontend(app,{root:fileURLToPath(frontendDir),route:'/*'});
}

export async function createApp(){
  const https=httpsOptions();
  const app=Fastify({bodyLimit:12*1024*1024,logger:{level:process.env.LOG_LEVEL||'info'},
    https,trustProxy:process.env.TRUST_PROXY==='1'});

  app.addHook('onSend',async(req,reply)=>{
    reply.header('X-Content-Type-Options','nosniff');
    reply.header('X-Frame-Options','DENY');
    reply.header('Referrer-Policy','strict-origin-when-cross-origin');
    reply.header('Permissions-Policy','geolocation=(), camera=(self)');
    if(https||PRODUCTION)reply.header('Strict-Transport-Security','max-age=31536000');
  });
  for(const [role,workspace] of Object.entries(workspaces)){
    await app.register(registerWorkspace,{...workspace,role,prefix:'/'+role});
  }
  app.get('/healthz',()=>SIMULATOR?{ok:true,simulator:true}:{ok:true});
  app.get('/',(req,reply)=>reply.type('text/html').header('Cache-Control','no-cache')
    .send(screen(path.join(SHARED_FRONTEND,'index.html'))));
  app.get('/simulator',(req,reply)=>reply.redirect('/simulator/'));
  await app.register(async simulator=>{
    simulator.addHook('onSend',async(req,reply)=>{
      reply.header('Content-Security-Policy',"default-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'");
    });
    const root=path.join(SHARED_FRONTEND,'../simulator');
    if(SIMULATOR)simulator.get('/coverage.html',(req,reply)=>reply.type('text/html').header('Cache-Control','no-cache')
      .send(fs.readFileSync(path.join(root,'coverage.html'),'utf8').replaceAll('http://127.0.0.1:3100','')));
    serveFrontend(simulator,{root,route:'/*'});
  },{prefix:'/simulator'});
  await app.register(publicRoutes,{prefix:'/api'});
  publicPage(app);
  serveFrontend(app,{root:SHARED_FRONTEND,route:'/shared/*'});

  // Map tiles: OpenStreetMap by default, but set TILE_URL in .env for a paid or self-hosted
  // provider (OSM's volunteer tile servers are only meant for light, referer-identified web use).
  if(SIMULATOR)app.get('/simulator-tile/*',(req,reply)=>reply.type('image/png').send(EMPTY_TILE));
  app.get('/api/map-config',()=>({
    tiles:SIMULATOR?'/simulator-tile/{z}/{x}/{y}.png':process.env.TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:SIMULATOR?'Offline demonstration':process.env.TILE_ATTRIBUTION||'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom:Number(process.env.TILE_MAX_ZOOM)||19
  }));
  app.get('/offline.html',(req,reply)=>reply.type('text/html').header('Cache-Control','no-cache')
    .send(fs.readFileSync(path.join(SHARED_FRONTEND,'offline.html'))));
  app.get('/manifest.webmanifest',(req,reply)=>reply.type('application/manifest+json').send({
    id:'/',name:'YYC Brokers',short_name:'YYC Brokers',start_url:'/',scope:'/',display:'standalone',
    background_color:'#0c203c',theme_color:'#1d3f68',orientation:'any',
    icons:[192,512].map(n=>({src:`/shared/assets/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose:'any'}))}));
  app.get('/sw.js',(req,reply)=>reply.type('text/javascript').header('Cache-Control','no-cache')
    .send(fs.readFileSync(path.join(SHARED_FRONTEND,'sw.js'))));
  return app;
}
