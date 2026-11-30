import crypto from 'node:crypto';
import argon2 from 'argon2';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {PUBLIC_URL} from '../../config.js';
import {auditLog} from '../audit/service.js';
import {fail} from '../http.js';
import {queueMail} from './mail.js';
import {notify} from '../notifications/service.js';
export const hashToken=t=>crypto.createHash('sha256').update(String(t)).digest('hex');
export function limit(bucket,max=5,windowMs=15*60e3){
 db.transaction(()=>{const now=Date.now(),old=db.prepare('SELECT * FROM request_limits WHERE bucket=?').get(bucket);
 if(old&&old.reset_at>now&&old.count>=max)throw fail(429,'Too many requests. Try again later');
 db.prepare('INSERT INTO request_limits(bucket,count,reset_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END').run(bucket,now+windowMs,now,now);
 }).immediate();
}
export function makeLink(user,purpose,{store_id=null,permission=null,email=user.email}={}){
 const token=crypto.randomBytes(32).toString('hex');
 db.prepare('INSERT INTO account_tokens(hash,user_id,purpose,role,email,store_id,permission,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(hashToken(token),user.id||null,purpose,user.role,email,store_id,permission,new Date(Date.now()+(purpose==='invite'?48:1)*3600e3).toISOString());
 const url=PUBLIC_URL[user.role]+'/#account='+purpose+'&token='+token;
 queueMail(email,purpose==='reset'?'Reset your YYC password':purpose==='verify'?'Verify your YYC email':'Join your YYC store team',`Open this single-use link: ${url}\n\nThis link expires ${purpose==='invite'?'in 48 hours':'in one hour'}. If you did not request it, ignore this email.`);
 return {ok:true};
}
export function requestLink(role,purpose,email,ip='unknown'){
 if(!['reset','verify'].includes(purpose))throw fail(400,'Choose reset or verify');
 email=String(email||'').trim().toLowerCase();limit(`account-ip:${ip}`,15);limit(`account:${purpose}:${email}`,3);
 const user=db.prepare('SELECT * FROM users WHERE email=? AND role=? AND disabled=0').get(email,role);
 if(user&&['reset','verify'].includes(purpose))makeLink(user,purpose);
 return {ok:true,message:'If the account is eligible, an email will be sent.'};
}
export function tokenRow(token,purpose){
 const row=db.prepare('SELECT * FROM account_tokens WHERE hash=? AND purpose=? AND used_at IS NULL AND expires_at>?').get(hashToken(token),purpose,new Date().toISOString());
 if(!row)throw fail(400,'This link is invalid, expired, or already used');return row;
}
export async function redeem(role,{token,purpose,password,name}={}){
 if(!['reset','verify','invite'].includes(purpose))throw fail(400,'Invalid link purpose');
 const row=tokenRow(token,purpose);if(row.role!==role)throw fail(400,'Open this link in the correct app');
 if(purpose!=='verify'&&(typeof password!=='string'||password.length<8||password.length>256))throw fail(400,'Use a password between 8 and 256 characters');
 const hash=purpose==='verify'?null:await argon2.hash(password);
 return db.transaction(()=>{
  const current=tokenRow(token,purpose);if(current.role!==role)throw fail(400,'Wrong app');
  let userId=current.user_id;
  if(purpose==='invite'){
   if(!String(name||'').trim())throw fail(400,'Enter your name');
   if(db.prepare('SELECT 1 FROM users WHERE email=?').get(current.email))throw fail(409,'This email already has an account');
   userId=nanoid();db.prepare("INSERT INTO users(id,role,email,name,password_hash,email_verified_at) VALUES(?,'store',?,?,?,datetime('now'))").run(userId,current.email,String(name).trim(),hash);
   db.prepare('INSERT INTO store_members(user_id,store_id,permission) VALUES(?,?,?)').run(userId,current.store_id,current.permission);
  }else{
   const user=db.prepare('SELECT * FROM users WHERE id=? AND disabled=0').get(userId);
   if(!user||user.email!==current.email)throw fail(400,'Account details changed. Request another link');
   if(purpose==='reset')db.prepare("UPDATE users SET password_hash=?,auth_version=auth_version+1,password_changed_at=datetime('now') WHERE id=?").run(hash,userId);
   else db.prepare("UPDATE users SET email_verified_at=datetime('now') WHERE id=?").run(userId);
  }
  db.prepare("UPDATE account_tokens SET used_at=datetime('now') WHERE hash=?").run(current.hash);
  if(purpose==='reset')db.prepare("UPDATE account_tokens SET used_at=datetime('now') WHERE user_id=? AND purpose='reset' AND used_at IS NULL").run(userId);
  return {ok:true};
 }).immediate();
}
export function assistedReset(actor,userId){
 if(actor.role!=='broker')throw fail(403,'Only brokers assist recovery');
 const user=db.prepare('SELECT * FROM users WHERE id=? AND disabled=0').get(userId);if(!user)throw fail(404,'User not found');
 limit('assisted-reset:'+userId,3);
 auditLog(actor,'broker-sent-password-reset',{targetId:userId,targetName:user.name??user.email,detail:`email=${user.email}`});
 setImmediate(()=>notify([userId],{kind:'account',title:'Password reset sent',body:`A broker sent you a password reset link to ${user.email}. If you did not request this, contact YYC immediately.`}));
 return makeLink(user,'reset');
}
