export default {
  frontendDir:new URL('./frontend/',import.meta.url),
  modules:{
    auth:{allowTeam:true},
    shipments:{actions:['quote','requote','offer']},
    drivers:{},
    events:{},
    quotes:{},
    issues:{allowResolve:true},
    tracking:{allowFleet:true},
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
};
