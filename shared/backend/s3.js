// A small client for S3-compatible storage (Amazon S3, Cloudflare R2, Backblaze B2, MinIO…), used for off-site backups.
// Signs requests with AWS Signature Version 4 using Node's crypto, so no SDK is needed.
// Uses path-style URLs (<endpoint>/<bucket>/<key>), which all of the above accept.
import crypto from 'node:crypto';

const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
const hmac=(k,s)=>crypto.createHmac('sha256',k).update(s).digest();
// RFC 3986 encoding as S3 expects: everything but unreserved characters; "/" kept in paths.
const enc=(s,keepSlash=false)=>{
  const e=encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return keepSlash?e.replace(/%2F/g,'/'):e;
};

/**
 * Signs one request. Returns the headers to send (including Authorization).
 * Exported for tests: it reproduces AWS's published Signature V4 examples.
 */
export function sign({method,url,headers={},body='',accessKeyId,secretAccessKey,region,service='s3',now=new Date()}){
  const u=new URL(url);
  const amzDate=now.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),day=amzDate.slice(0,8);
  const payloadHash=headers['x-amz-content-sha256']||sha256(body);
  const all={...Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),String(v).trim()])),
    host:u.host,'x-amz-date':amzDate,'x-amz-content-sha256':payloadHash};
  const names=Object.keys(all).sort();
  const query=[...u.searchParams].map(([k,v])=>[enc(k),enc(v)]).sort(([a,x],[b,y])=>a<b?-1:a>b?1:x<y?-1:x>y?1:0)
    .map(([k,v])=>`${k}=${v}`).join('&');
  const path=u.pathname.split('/').map(p=>enc(decodeURIComponent(p))).join('/')||'/';
  const canonical=[method,path,query,names.map(n=>`${n}:${all[n]}\n`).join(''),names.join(';'),payloadHash].join('\n');
  const scope=`${day}/${region}/${service}/aws4_request`;
  const toSign=['AWS4-HMAC-SHA256',amzDate,scope,sha256(canonical)].join('\n');
  const key=hmac(hmac(hmac(hmac('AWS4'+secretAccessKey,day),region),service),'aws4_request');
  const signature=crypto.createHmac('sha256',key).update(toSign).digest('hex');
  return {...all,authorization:`AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`};
}

/** Settings from the environment, or null when off-site backup isn't configured. */
export function s3FromEnv(env=process.env){
  const {BACKUP_S3_BUCKET:bucket,BACKUP_S3_ACCESS_KEY_ID:accessKeyId,BACKUP_S3_SECRET_ACCESS_KEY:secretAccessKey}=env;
  if(!bucket||!accessKeyId||!secretAccessKey)return null;
  const region=env.BACKUP_S3_REGION||'us-east-1';
  const endpoint=(env.BACKUP_S3_ENDPOINT||`https://s3.${region}.amazonaws.com`).replace(/\/+$/,'');
  const prefix=(env.BACKUP_S3_PREFIX??'yyc/').replace(/^\/+/,'');
  return {bucket,accessKeyId,secretAccessKey,region,endpoint,prefix};
}

export function s3Client(cfg){
  const url=(key='',query='')=>`${cfg.endpoint}/${enc(cfg.bucket)}${key?'/'+enc(key,true):''}${query?'?'+query:''}`;
  async function call(method,key,{body,query,contentType}={}){
    const headers=contentType?{'content-type':contentType}:{};
    const signed=sign({method,url:url(key,query),headers,body:body??'',accessKeyId:cfg.accessKeyId,secretAccessKey:cfg.secretAccessKey,region:cfg.region});
    delete signed.host;   // fetch sets it
    const res=await fetch(url(key,query),{method,headers:signed,body,signal:AbortSignal.timeout(120e3)});
    const text=await res.text();
    if(!res.ok){
      const code=/<Code>([^<]+)<\/Code>/.exec(text)?.[1];
      throw new Error(`${method} ${key||cfg.bucket}: HTTP ${res.status}${code?' '+code:''}`);
    }
    return text;
  }
  return {
    put:(key,body,contentType='application/octet-stream')=>call('PUT',key,{body,contentType}),
    del:key=>call('DELETE',key),
    /** All keys under a prefix (follows continuation pages). */
    async list(prefix){
      const keys=[];let token=null;
      do{
        const q=new URLSearchParams({'list-type':'2',prefix,...(token?{'continuation-token':token}:{})});
        const xml=await call('GET','',{query:q.toString()});
        for(const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g))keys.push(unxml(m[1]));
        token=/<IsTruncated>true<\/IsTruncated>/.test(xml)?unxml(/<NextContinuationToken>([^<]+)</.exec(xml)?.[1]||''):null;
      }while(token);
      return keys;
    }
  };
}
const unxml=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
