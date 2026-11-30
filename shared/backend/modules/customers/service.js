import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {storeAdmin,userId} from '../accounts/permissions.js';
import {makeLink,limit} from '../accounts/service.js';
import {notify} from '../notifications/service.js';
export function team(actor){storeAdmin(actor);return {members:db.prepare('SELECT u.id,u.email,u.name,m.permission,m.active FROM store_members m JOIN users u ON u.id=m.user_id WHERE m.store_id=?').all(actor.id),invites:db.prepare("SELECT email,permission,expires_at FROM account_tokens WHERE store_id=? AND purpose='invite' AND used_at IS NULL AND expires_at>?").all(actor.id,new Date().toISOString())}}
export function invite(actor,{email,permission}={}){
 storeAdmin(actor);email=String(email||'').trim().toLowerCase();
 if(!/^\S+@\S+\.\S+$/.test(email)||!['admin','booking','tracking','billing'].includes(permission))throw fail(400,'Enter a valid email and permission');
 if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))throw fail(409,'That email already belongs to an account');
 limit('invite:'+actor.id,20,3600e3);
 db.prepare("UPDATE account_tokens SET used_at=datetime('now') WHERE email=? AND store_id=? AND purpose='invite'").run(email,actor.id);
 return makeLink({role:'store',email},'invite',{store_id:actor.id,permission});
}
export function memberAccess(actor,id,{permission,active}={}){
 storeAdmin(actor);if(id===userId(actor))throw fail(400,'Ask another administrator to change your access');
 if(permission!==undefined&&!['admin','booking','tracking','billing'].includes(permission))throw fail(400,'Invalid permission');
 const r=db.prepare('UPDATE store_members SET permission=COALESCE(?,permission),active=COALESCE(?,active) WHERE user_id=? AND store_id=?').run(permission||null,active===undefined?null:active?1:0,id,actor.id);
 if(!r.changes)throw fail(404,'Team member not found');db.prepare('UPDATE users SET auth_version=auth_version+1 WHERE id=?').run(id);
 if(active===false)setImmediate(()=>notify([id],{kind:'document',title:'Account access removed',body:'Your access to this store account has been removed by an administrator.'}));
 else if(permission)setImmediate(()=>notify([id],{kind:'document',title:'Account permission updated',body:`Your access level has been changed to: ${permission}.`}));
 return team(actor);
}
export function locations(actor){if(actor.role!=='store')throw fail(403,'Stores only');return db.prepare('SELECT * FROM store_locations WHERE store_id=? ORDER BY name').all(actor.id)}
export function saveLocation(actor,b={}){
 storeAdmin(actor);if(!String(b.name||'').trim()||!String(b.address||'').trim())throw fail(400,'Name and address are required');
 const id=b.id||nanoid();
 if(b.id&&!db.prepare('SELECT 1 FROM store_locations WHERE id=? AND store_id=?').get(id,actor.id))throw fail(404,'Location not found');
 db.prepare('INSERT INTO store_locations(id,store_id,name,address,contact,phone,notes) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,contact=excluded.contact,phone=excluded.phone,notes=excluded.notes').run(id,actor.id,String(b.name).slice(0,100),String(b.address).slice(0,300),b.contact||'',b.phone||'',b.notes||'');return locations(actor);
}
export function deleteLocation(actor,id){storeAdmin(actor);db.prepare('DELETE FROM store_locations WHERE id=? AND store_id=?').run(id,actor.id);return {ok:true}}
