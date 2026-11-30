// YYC simulator app: drive deliveries along their routes without a real phone.
// Runs on port 3004. Only accessible with the shared broker JWT secret (role='broker').
import {createApp} from '../shared/backend/createApp.js';

process.on('unhandledRejection',(reason,promise)=>{
  console.error('[simulator] Unhandled rejection at',promise,'reason:',reason);
  process.exit(1);
});
process.on('uncaughtException',err=>{
  console.error('[simulator] Uncaught exception:',err);
  process.exit(1);
});

await createApp({
  role:'broker',
  port:3004,
  frontendDir:new URL('./frontend',import.meta.url).pathname,
  modules:{
    auth:{},
    shipments:{actions:[]},
    drivers:{},
    tracking:{allowFleet:true,allowDemo:true},
    geo:{},
    simulator:{},
  }
});
