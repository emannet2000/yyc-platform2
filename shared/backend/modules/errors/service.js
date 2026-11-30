import {ms} from '../../../domain/time.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {queueMail} from '../accounts/mail.js';
import {notifyBrokers} from '../notifications/service.js';

const ALERT_THRESHOLD=3;      // notify after this many occurrences within the window
const ALERT_WINDOW_MS=60*60e3; // 1 hour window
const COOLDOWN_MS=4*60*60e3;   // re-notify every 4 hours if still happening

/** Record a 500-class error hit; notify brokers when it exceeds threshold. */
export function trackServerError(route,status,app,now=Date.now()){
 try{
  const message=`HTTP ${status} on ${app}`,stamp=new Date(now).toISOString();
  db.transaction(()=>{
   const old=db.prepare('SELECT * FROM error_alerts WHERE route=? AND message=?').get(route,message);
   if(!old){db.prepare('INSERT INTO error_alerts(id,route,message,count,first_at,last_at) VALUES(?,?,?,1,?,?)').run(nanoid(),route,message,stamp,stamp)}
   else if(old.resolved||now-ms(old.first_at)>=ALERT_WINDOW_MS){
    db.prepare('UPDATE error_alerts SET count=1,first_at=?,last_at=?,resolved=0,notified_at=? WHERE id=?').run(stamp,stamp,old.resolved?null:old.notified_at,old.id);
   }else db.prepare('UPDATE error_alerts SET count=count+1,last_at=? WHERE id=?').run(stamp,old.id);
   const row=db.prepare('SELECT * FROM error_alerts WHERE route=? AND message=?').get(route,message);
   if(row.count<ALERT_THRESHOLD||row.notified_at&&now-ms(row.notified_at)<=COOLDOWN_MS)return;
   const subject=`YYC server error: ${route} (${row.count} times)`;
   const body=`The route ${route} has returned HTTP ${status} ${row.count} time(s) since ${row.first_at}.\n\nCheck the application logs for details. This alert was sent from the ${app} app.`;
   for(const broker of db.prepare("SELECT email FROM users WHERE role='broker' AND disabled=0").all())queueMail(broker.email,subject,body);
   db.prepare('UPDATE error_alerts SET notified_at=? WHERE id=?').run(stamp,row.id);
  }).immediate();
 }catch{
  // Monitoring must never replace the original response with another failure.
 }
}

export function listErrorAlerts() {
  return db.prepare('SELECT * FROM error_alerts WHERE resolved=0 ORDER BY last_at DESC LIMIT 100').all();
}

export function resolveErrorAlert(id) {
  const alert=db.prepare('SELECT route,message FROM error_alerts WHERE id=?').get(id);
  db.prepare("UPDATE error_alerts SET resolved=1 WHERE id=?").run(id);
  if(alert)setImmediate(()=>notifyBrokers({kind:'alert',title:'Server error resolved: '+alert.route,body:alert.message+' has been marked resolved.'}));
  return {ok:true};
}
