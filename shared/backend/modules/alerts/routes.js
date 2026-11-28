import {listAlerts,startAlertWorker,checkAll,extraChecks} from './service.js';
import {createRepeatBookings} from '../templates/service.js';
import {send} from '../http.js';

/** opts.worker: run the every-minute checks in this app (only one app should). */
export default async function alertRoutes(app,{worker=false}){
  if(worker){
    extraChecks.push(()=>{createRepeatBookings()});   // repeat bookings are created by the same every-minute worker
    startAlertWorker(Number(process.env.ALERT_CHECK_MS||60e3));
  }
  app.get('/alerts',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>({open:listAlerts(),recent:listAlerts({open:false})})));
  app.post('/alerts/check',{preHandler:[app.auth]},(req,reply)=>send(reply,async()=>{await checkAll();return {open:listAlerts()}}));
}
