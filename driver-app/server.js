// Driver (trucker) app: take job offers, pick up, deliver, report problems.  http://localhost:3002
import {createApp} from '../shared/backend/createApp.js';

await createApp({
  role:'driver',
  port:3002,
  frontendDir:new URL('./frontend',import.meta.url).pathname,
  modules:{
    auth:{allowRegister:true},
    shipments:{actions:['accept-job','decline','pickup','deliver']},
    events:{},
    quotes:{},
    issues:{},
    tracking:{allowReport:true},
    photos:{},
    live:{},
    notifications:{},
    money:{},
    drivers:{self:true},
    ratings:{},
    stops:{allowComplete:true},
    documents:{allowUpload:true},
    receipts:{}
  }
});
