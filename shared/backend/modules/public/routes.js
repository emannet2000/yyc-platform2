import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {publicTracking} from './service.js';
import {send,fail} from '../http.js';

const PAGE=path.join(path.dirname(fileURLToPath(import.meta.url)),'../../../frontend/track.html');
// Simple limit so the public endpoint can't be hammered: 60 requests a minute per address.
const hits=new Map();
setInterval(()=>hits.clear(),60e3).unref();
const limited=ip=>{const n=(hits.get(ip)||0)+1;hits.set(ip,n);return n>60};

/** Public (no login): /t/<token> page and its data. Served outside the role workspaces. */
export default async function publicRoutes(app){
  app.get('/public/track/:token',(req,reply)=>send(reply,()=>{
    if(limited(req.ip))throw fail(429,'Too many requests, slow down');
    reply.header('Cache-Control','no-store');
    return publicTracking(req.params.token);
  }));
}
/** The page itself lives outside /api, so it is registered separately by createApp. */
export function publicPage(app){
  app.get('/t/:token',(req,reply)=>reply.type('text/html').header('Cache-Control','no-cache').send(fs.readFileSync(PAGE)));
}
