import crypto from 'node:crypto';
import https from 'node:https';
import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {storeAdmin} from '../accounts/permissions.js';
import {limit} from '../accounts/service.js';
import {notify} from '../notifications/service.js';
import {loadActor} from '../auth/service.js';
import {createShipment,findVisible,serialize,searchShipments} from '../shipments/service.js';
import {once} from '../../idempotency.js';
import {digest,webhookSecret} from './secrets.js';
export function integrationStore(a,id){if(a.role==='broker'){if(!db.prepare('SELECT 1 FROM stores WHERE id=?').get(id))throw fail(400,'Choose a store');return id}storeAdmin(a);return a.id}
export function integrations(a,storeId){const store=integrationStore(a,storeId);return {store_id:store,clients:db.prepare('SELECT id,name,scopes,active,expires_at,created_at FROM api_clients WHERE store_id=? ORDER BY created_at DESC').all(store).map(c=>({...c,scopes:JSON.parse(c.scopes)})),endpoints:db.prepare('SELECT id,url,active,secret_version FROM webhook_endpoints WHERE store_id=?').all(store),deliveries:db.prepare('SELECT d.id,d.event_id,d.status,d.attempts,d.last_error,d.created_at,d.endpoint_id FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id WHERE e.store_id=? ORDER BY d.rowid DESC LIMIT 100').all(store),stores:a.role==='broker'?db.prepare('SELECT s.id,u.name FROM stores s JOIN users u ON u.id=s.id').all():[]}}
export function createClient(a,b={}){
 const store=integrationStore(a,b.store_id),name=String(b.name||'').trim(),scopes=b.scopes;
 if(!name||name.length>100||!Array.isArray(scopes)||!scopes.length||scopes.some(s=>!['bookings:write','shipments:read'].includes(s)))throw fail(400,'Enter a name and valid API scopes');
 const days=Number(b.days||90);if(!Number.isInteger(days)||days<1||days>365)throw fail(400,'Key lifetime must be 1 to 365 days');
 const id=nanoid(),token='yyc_'+crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO api_clients(id,store_id,name,token_hash,scopes,expires_at,created_by) VALUES(?,?,?,?,?,?,?)').run(id,store,name,digest(token),JSON.stringify([...new Set(scopes)]),new Date(Date.now()+days*864e5).toISOString(),a.user_id||a.id);return {id,token,scopes};
}
export function revokeClient(a,id,storeId){const store=integrationStore(a,storeId);const client=db.prepare('SELECT name FROM api_clients WHERE id=? AND store_id=?').get(id,store);if(!client)throw fail(404,'API key not found');db.prepare('UPDATE api_clients SET active=0 WHERE id=? AND store_id=?').run(id,store);setImmediate(()=>notify([store],{kind:'document',title:'API key revoked',body:`Your API key "${client.name}" has been revoked and will no longer work.`}));return {ok:true}}
export function apiActor(authorization,scope){
 const raw=/^Bearer (yyc_[a-f0-9]{64})$/.exec(String(authorization||''))?.[1];if(!raw)throw fail(401,'Invalid API key');
 const c=db.prepare('SELECT * FROM api_clients WHERE token_hash=? AND active=1 AND expires_at>?').get(digest(raw),new Date().toISOString());if(!c)throw fail(401,'API key expired or revoked');
 if(!JSON.parse(c.scopes).includes(scope))throw fail(403,'API key scope does not allow this operation');
 const owner=db.prepare('SELECT disabled,email_verified_at FROM users WHERE id=?').get(c.store_id);if(!owner||owner.disabled)throw fail(403,'Store access is disabled');
 limit('client:'+c.id,scope==='bookings:write'?20:120,60000);
 if(process.env.REQUIRE_VERIFIED_EMAIL==='1'&&!owner.email_verified_at)throw fail(403,'Verify the store email before using this API key');
 const actor=loadActor(c.store_id);return {...actor,name:actor.name+' API ('+c.name+')',client_id:c.id};
}
export function apiBook(a,key,body){if(!/^[\w-]{16,80}$/.test(String(key||'')))throw fail(400,'Use an Idempotency-Key of 16 to 80 letters, digits, underscores or hyphens');return once(a,a.client_id+'_'+key,'customer-booking',body,()=>createShipment(a,body,{source:'customer-api:'+a.client_id}))}
export function apiShipments(a,q){return searchShipments(a,q)}
export function apiShipment(a,id){return serialize(findVisible(a,id),a)}
export function publicAddress(address){try{let p=ipaddr.parse(address);if(p.kind()==='ipv6'&&p.isIPv4MappedAddress())p=p.toIPv4Address();return p.range()==='unicast'}catch{return false}}
export function endpointUrl(raw){let url;try{url=new URL(raw)}catch{throw fail(400,'Enter a valid HTTPS webhook URL')}if(url.protocol!=='https:'||url.username||url.password||url.hash||(url.port&&url.port!=='443')||url.hostname==='localhost'||url.hostname.endsWith('.localhost'))throw fail(400,'Use a public HTTPS endpoint on port 443 without credentials or fragments');if(ipaddr.isValid(url.hostname.replace(/^\[|\]$/g,''))&&!publicAddress(url.hostname.replace(/^\[|\]$/g,'')))throw fail(400,'Private or reserved webhook addresses are not allowed');return url}
export function createEndpoint(a,b={}){const store=integrationStore(a,b.store_id),url=endpointUrl(b.url),id=nanoid(),secret=webhookSecret(id,1);db.prepare('INSERT INTO webhook_endpoints(id,store_id,url,created_by) VALUES(?,?,?,?)').run(id,store,url.href,a.user_id||a.id);return {id,secret,url:url.href}}
export function changeEndpoint(a,id,b={}){const store=integrationStore(a,b.store_id),e=db.prepare('SELECT * FROM webhook_endpoints WHERE id=? AND store_id=?').get(id,store);if(!e)throw fail(404,'Endpoint not found');
 if(b.rotate){const version=e.secret_version+1,secret=webhookSecret(id,version);db.prepare('UPDATE webhook_endpoints SET secret_version=? WHERE id=?').run(version,id);return {secret}}
 if(typeof b.active!=='boolean')throw fail(400,'Choose active or disabled');db.prepare('UPDATE webhook_endpoints SET active=? WHERE id=?').run(b.active?1:0,id);return {ok:true};}
export async function sendWebhook(url,payload,headers,{resolve=dns.lookup}={}){
 const u=endpointUrl(url),host=u.hostname.replace(/^\[|\]$/g,''),addresses=await resolve(host,{all:true,verbatim:true});if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new Error('Webhook DNS resolved to a private or reserved address');const pinned=addresses[0];
 return new Promise((resolve,reject)=>{const req=https.request(u,{method:'POST',headers:{...headers,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)},lookup:(hostname,options,callback)=>options?.all?callback(null,[pinned]):callback(null,pinned.address,pinned.family),timeout:8000},res=>{let bytes=0;res.on('data',c=>{bytes+=c.length;if(bytes>131072)req.destroy(new Error('Webhook response too large'))});res.on('end',()=>res.statusCode>=200&&res.statusCode<300?resolve(res.statusCode):reject(new Error('Webhook HTTP '+res.statusCode)))});req.on('timeout',()=>req.destroy(new Error('Webhook timeout')));req.on('error',reject);req.end(payload)});
}
export async function drainWebhooks({send=sendWebhook,now=Date.now(),enabled=process.env.WEBHOOK_DELIVERY_ENABLED==='1'}={}){
 if(!enabled)return {sent:0};db.prepare("UPDATE webhook_deliveries SET status='failed',lease_until=NULL,last_error='Final attempt interrupted; inspect and retry' WHERE status='sending' AND attempts>=8 AND lease_until<=?").run(new Date(now).toISOString());const stamp=new Date(now).toISOString();let sent=0;
 const rows=db.prepare("SELECT d.*,e.url,e.secret_version FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id WHERE e.active=1 AND d.attempts<8 AND ((d.status IN ('pending','retry') AND (d.next_at IS NULL OR d.next_at<=?)) OR (d.status='sending' AND d.lease_until<=?)) LIMIT 20").all(stamp,stamp);
 for(const r of rows){if(!db.prepare("UPDATE webhook_deliveries SET status='sending',attempts=attempts+1,lease_until=? WHERE id=? AND status=? AND (lease_until IS NULL OR lease_until<=?)").run(new Date(now+120e3).toISOString(),r.id,r.status,stamp).changes)continue;
  try{const timestamp=String(Math.floor(now/1000)),signature=crypto.createHmac('sha256',webhookSecret(r.endpoint_id,r.secret_version)).update(timestamp+'.'+r.payload).digest('hex');await send(r.url,r.payload,{'YYC-Event-Id':r.event_id,'YYC-Signature':'t='+timestamp+',v1='+signature});db.prepare("UPDATE webhook_deliveries SET status='sent',lease_until=NULL,last_error=NULL WHERE id=?").run(r.id);sent++}
  catch(e){db.prepare('UPDATE webhook_deliveries SET status=?,next_at=?,lease_until=NULL,last_error=? WHERE id=?').run(r.attempts>=7?'failed':'retry',new Date(now+Math.min(3600e3,30000*2**r.attempts)).toISOString(),String(e.message).slice(0,300),r.id)}
 }
 return {sent};
}
export function retryWebhook(a,id,storeId){const store=integrationStore(a,storeId),r=db.prepare('SELECT d.* FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id WHERE d.id=? AND e.store_id=?').get(id,store);if(!r)throw fail(404,'Delivery not found');if(r.status==='sent'||r.status==='sending')throw fail(409,'Delivery was already sent or is in progress');db.prepare("UPDATE webhook_deliveries SET status='pending',attempts=0,next_at=NULL,lease_until=NULL WHERE id=?").run(id);return {ok:true}}
