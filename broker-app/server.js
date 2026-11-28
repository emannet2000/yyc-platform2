// YYC broker app: quote, dispatch to drivers, approve drivers, resolve issues.  http://localhost:3003
// Broker accounts are not self-service: there is no sign-up here.
import {createApp} from '../shared/backend/createApp.js';

await createApp({
  role:'broker',
  port:3003,
  frontendDir:new URL('./frontend',import.meta.url).pathname,
  modules:{
    auth:{allowTeam:true},
    shipments:{actions:['quote','requote','offer']},
    drivers:{},
    events:{},
    quotes:{},
    issues:{allowResolve:true},
    tracking:{allowFleet:true,allowDemo:true},
    photos:{},
    geo:{},
    live:{},
    notifications:{},
    money:{},
    alerts:{worker:true},
    ratings:{},
    reports:{},
    stops:{},
    pricing:{},
    documents:{allowVerify:true},  // the every-minute late/signal checks run here only
    receipts:{weeklyEmails:true}   // emails drivers their weekly pay statement (here only, so once)
  }
});
