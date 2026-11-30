import crypto from 'node:crypto';
import {db} from './db/index.js';
import {fail} from './modules/http.js';
export function once(actor,key,operation,body,fn){
 if(!key)return fn();
 if(!/^[\w-]{16,120}$/.test(key))throw fail(400,'Invalid request identifier');
 const user=actor.user_id||actor.id,fingerprint=crypto.createHash('sha256').update(JSON.stringify([operation,body])).digest('hex');
 // Atomically check+insert the receipt and run fn() to prevent concurrent duplicate execution.
 return db.transaction(()=>{
  const old=db.prepare('SELECT * FROM action_receipts WHERE user_id=? AND request_key=?').get(user,key);
  if(old){if(old.fingerprint!==fingerprint)throw fail(409,'Request identifier was used with different data');return JSON.parse(old.response)}
  const response=fn();
  db.prepare('INSERT INTO action_receipts(user_id,request_key,fingerprint,response) VALUES(?,?,?,?)').run(user,key,fingerprint,JSON.stringify(response));
  return response;
 }).immediate();
}
