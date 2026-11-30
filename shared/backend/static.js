import fs from 'node:fs/promises';
import path from 'node:path';

const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml',
  '.ico':'image/x-icon','.woff2':'font/woff2'};

/** Resolve a URL path inside root, refusing anything that escapes it (e.g. "../"). */
function inside(root,urlPath){
  const file=path.resolve(root,'.'+path.posix.normalize('/'+decodeURIComponent(urlPath)));
  return file===root||file.startsWith(root+path.sep)?file:null;
}

async function sendFile(reply,file){
  try{
    const stat=await fs.stat(file);
    if(stat.isDirectory())return sendFile(reply,path.join(file,'index.html'));
    const body=await fs.readFile(file);
    reply.type(TYPES[path.extname(file)]||'application/octet-stream').header('Cache-Control','no-cache').send(body);
    return true; // don't return `reply` itself: it is thenable, and awaiting it yields undefined
  }catch{return false}
}

/** Serve frontend files from a directory at a wildcard route. */
export function serveFrontend(app,{root,route}){
  root=path.resolve(root);
  app.get(route,async(req,reply)=>{
    const file=inside(root,req.params['*']);
    if(!(file&&await sendFile(reply,file)))reply.code(404).send({error:'Not found'});
    return reply;
  });
}
