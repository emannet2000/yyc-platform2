import fs from 'node:fs/promises';
import path from 'node:path';

const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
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

/** Serve an app's own frontend at "/" and the shared frontend code at "/shared/". */
export function serveFrontend(app,{appDir,sharedDir}){
  appDir=path.resolve(appDir);sharedDir=path.resolve(sharedDir);
  const handler=root=>async(req,reply)=>{
    const file=inside(root,req.params['*']);
    if(!(file&&await sendFile(reply,file)))reply.code(404).send({error:'Not found'});
    return reply;
  };
  app.get('/shared/*',handler(sharedDir));
  app.get('/*',handler(appDir));
}
