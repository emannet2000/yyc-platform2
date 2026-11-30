import {req,reqBlob} from './client.js';
const qs=o=>{const p=new URLSearchParams(Object.entries(o||{}).filter(([,v])=>v));return p.toString()?'?'+p:''};
export const money={
  methods:()=>req('/money/methods'),
  statement:(week)=>req('/money/statement'+qs({week})),
  invoices:(f)=>req('/invoices'+qs(f)),
  invoice:(id)=>req('/invoices/'+id),
  payInvoice:(id,p)=>req(`/invoices/${id}/pay`,{method:'POST',body:p}),
  voidInvoice:(id,p)=>req(`/invoices/${id}/void`,{method:'POST',body:p}),
  payouts:(f)=>req('/payouts'+qs(f)),
  payPayouts:(p)=>req('/payouts/pay',{method:'POST',body:p}),
  csv:(kind,f)=>reqBlob(`/${kind}.csv`+qs(f))
};
export const alerts={list:()=>req('/alerts'),check:()=>req('/alerts/check',{method:'POST'})};
