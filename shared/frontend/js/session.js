const KEY=`yyc.session.${location.pathname.split('/')[1]}`;
let _state={actor:null,token:null};
const subs=new Set();
export const session={
  get state(){return _state},
  load(){const raw=sessionStorage.getItem(KEY);if(raw){try{_state=JSON.parse(raw)}catch{}}},
  set(actor,token){_state={actor,token};sessionStorage.setItem(KEY,JSON.stringify(_state));subs.forEach(f=>f(_state))},
  clear(){_state={actor:null,token:null};sessionStorage.removeItem(KEY);subs.forEach(f=>f(_state))},
  subscribe(f){subs.add(f);return()=>subs.delete(f)}
};
