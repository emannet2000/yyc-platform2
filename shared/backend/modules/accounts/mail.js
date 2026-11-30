import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {sendEmail} from '../notifications/channels.js';
export function queueMail(to,subject,body){const id=nanoid();db.prepare('INSERT INTO mail_jobs(id,recipient,subject,body) VALUES(?,?,?,?)').run(id,to,subject,body);return id}
export async function drainMail({send=sendEmail,now=Date.now()}={}){
 db.prepare('DELETE FROM request_limits WHERE reset_at<?').run(now);
 const stamp=new Date(now).toISOString();
 const jobs=db.prepare("SELECT * FROM mail_jobs WHERE attempts<8 AND ((status IN ('pending','retry') AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='sending' AND lease_until<=?)) LIMIT 30").all(stamp,stamp);
 for(const j of jobs){
  if(!db.prepare("UPDATE mail_jobs SET status='sending',attempts=attempts+1,lease_until=? WHERE id=? AND status=? AND (lease_until IS NULL OR lease_until<=?)").run(new Date(now+120e3).toISOString(),j.id,j.status,stamp).changes)continue;
  try{const result=await send(j.recipient,j.subject,j.body);db.prepare("UPDATE mail_jobs SET status=?,lease_until=NULL,body=CASE WHEN ?='sent' THEN NULL ELSE body END WHERE id=?").run(result,result,j.id)}
  catch(e){db.prepare('UPDATE mail_jobs SET status=?,next_attempt_at=?,lease_until=NULL WHERE id=?').run(j.attempts>=7?'failed':'retry',new Date(now+Math.min(3600e3,30000*2**j.attempts)).toISOString(),j.id)}
 }
}
