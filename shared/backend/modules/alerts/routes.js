import {drainWebhooks} from '../integrations/service.js';
import {syncAccounting} from '../accounting/service.js';
import {checkFollowups} from '../productivity/followups.js';
import {drainMail} from '../accounts/mail.js';
import {remindInvoices} from '../payments/service.js';
import {listAlerts,startAlertWorker,checkAll,extraChecks} from './service.js';
import {processReceiverNotices} from '../notifications/receiver.js';
import {createRepeatBookings} from '../templates/service.js';
import {send} from '../http.js';

/** opts.worker: run the every-minute checks in this app (only one app should). */
export default async function alertRoutes(app,{worker=false}){
  if(worker){
    extraChecks.push(()=>{createRepeatBookings()});
    extraChecks.push(()=>processReceiverNotices());
    extraChecks.push(()=>drainMail());
    extraChecks.push(()=>drainWebhooks());
    extraChecks.push(()=>syncAccounting());
    extraChecks.push(()=>checkFollowups());
    extraChecks.push(()=>remindInvoices({role:'broker'},{automatic:true}));   // repeat bookings are created by the same every-minute worker
    startAlertWorker(Number(process.env.ALERT_CHECK_MS||60e3));
  }
  app.get('/alerts',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>({open:listAlerts(),recent:listAlerts({open:false})})));
  app.post('/alerts/check',{preHandler:[app.auth]},(req,reply)=>send(reply,async()=>{await checkAll();return {open:listAlerts()}}));
}
