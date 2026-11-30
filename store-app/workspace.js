export default {
  frontendDir:new URL('./frontend/',import.meta.url),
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
};
