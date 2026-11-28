// Store owner app: request deliveries, accept quotes, track, report problems.  http://localhost:3001
import {createApp} from '../shared/backend/createApp.js';

await createApp({
  role:'store',
  port:3001,
  frontendDir:new URL('./frontend',import.meta.url).pathname,
  modules:{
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
