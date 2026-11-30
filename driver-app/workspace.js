export default {
  frontendDir:new URL('./frontend/',import.meta.url),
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
};
