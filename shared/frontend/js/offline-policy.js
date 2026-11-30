// Pure projections: no session, storage, network, or clock access.
const timestamp=value=>Date.parse(String(value).replace(' ','T')+(/Z|[+-]\d\d:?\d\d$/.test(value)?'':'Z'));
export function optimistic(data,work,now){
 const copy=structuredClone(data);
 const cargo=copy?.manifest||(!Array.isArray(copy)&&copy?.units?copy:null);if(cargo)for(const w of work.filter(w=>w.path.endsWith('/custody'))){const u=cargo.units.find(u=>u.code===w.body.code&&u.shipment_id===w.path.split('/')[2]);if(u){u.state=w.body.kind==='pickup'?'loaded':w.body.kind==='return'?'returned':'delivered';u.pending_sync=true}}
 const apply=s=>{if(!s?.id)return s;for(const w of work){if(w.path.split('/')[2]!==s.id)continue;
  const at=w.body.observed_at||new Date(w.created).toISOString();
  const close=place=>(s.checkins||[]).forEach(c=>{if(!c.departed_at&&(!place||c.place_key===place)){c.departed_at=new Date(Math.max(timestamp(at),timestamp(c.arrived_at))).toISOString();c.minutes=Math.max(0,Math.round((timestamp(c.departed_at)-timestamp(c.arrived_at))/60000))}});
  if(w.path.endsWith('/check-in')){s.checkins||=[];if(!s.checkins.some(c=>c.id==='pending:'+w.id))s.checkins.push({id:'pending:'+w.id,place_key:w.body.place,arrived_at:at,departed_at:null,driver_name:'Saved on this device',minutes:Math.max(0,Math.round((now-timestamp(at))/60000))})}
  if(w.path.endsWith('/pickup'))close('pickup');
  if(w.path.endsWith('/deliver'))close('destination');
  if(w.path.endsWith('/fail-delivery')||w.path.endsWith('/confirm-return'))close();
  if(w.path.includes('/stops/'))close('stop:'+w.path.split('/')[4]);
  if(w.path.endsWith('/pickup')){s.status='In transit';s.allowedActions=['deliver','fail-delivery']}
  if(/\/stops\/[^/]+\/complete$/.test(w.path)){const stop=s.stops?.find(x=>x.id===w.path.split('/')[4]);if(stop){stop.completed_at=at;stop.recipient=w.body.recipient}}
  if(w.path.endsWith('/deliver')){s.status='Delivered';s.allowedActions=[]}
  if(w.path.endsWith('/fail-delivery')){s.status='Delivery failed';s.allowedActions=[]}
  if(w.path.endsWith('/confirm-return')){s.status='Returned';s.allowedActions=[]}
  s.pending_sync=true;
 }return s};
 if(Array.isArray(copy))return copy.map(apply);if(copy?.items)copy.items=copy.items.map(apply);else apply(copy);return copy;
}

/** Project an acknowledged submission into the cache resources it actually updates. */
export function acknowledged(path,data,row,result){
 const shipment=row.path.split('/')[2],base='/shipments/'+shipment;
 if(row.path.endsWith('/custody')){
  if(path===base+'/manifest')return result;
  if(path===base+'/advanced')return {...data,manifest:result};
  return data;
 }
 const collection=Array.isArray(result)&&(row.path.includes('/stops/')||row.path.endsWith('/check-in'));
 if(result?.id!==shipment&&!collection)return data;
 if(path!==base&&path!=='/shipments'&&!/^\/shipments\/search(?:\?|$)/.test(path))return data;
 const merge=x=>x?.id===shipment?collection?{...x,[row.path.endsWith('/check-in')?'checkins':'stops']:result}:{...x,...result}:x;
 if(Array.isArray(data))return data.map(merge);
 if(data?.items)return {...data,items:data.items.map(merge)};
 return merge(data);
}
