// Store owner app: request deliveries, accept quotes, track, report problems.  http://localhost:3001
import {createApp} from '../shared/backend/createApp.js';

process.on('unhandledRejection',(reason,promise)=>{
  console.error('[store] Unhandled rejection at',promise,'reason:',reason);
  process.exit(1);
});
process.on('uncaughtException',err=>{
  console.error('[store] Uncaught exception:',err);
  process.exit(1);
});

await createApp({
  role:'store',
  port:3001,
  frontendDir:new URL('./frontend',import.meta.url).pathname,
  modules:{
    platform:{},advanced:{},
    auth:{allowRegister:true},
    shipments:{allowCreate:true,actions:['accept','cancel']},
    events:{},
    quotes:{},
    issues:{},
    tracking:{},
    photos:{},
    geo:{},
    live:{},
    notifications:{},
    money:{},
    public:{},
    templates:{},
    ratings:{allowRate:true},
    stops:{},
    receipts:{}
  }
});
