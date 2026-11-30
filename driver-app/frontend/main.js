import {startApp} from '/shared/js/app.js';
startApp({
  role:'driver',
  label:'Driver',
  tagline:'Pick up delivery jobs that fit your truck, and get paid for every run.',
  allowRegister:true,
  home:'ontrip',
  nav:[
    {page:'fleet',icon:'truck',label:'Fleet readiness'},

    {page:'sync',icon:'clock',label:'Pending uploads'},
    {page:'trips',icon:'route',label:'Trip plan'},
    {page:'ontrip',icon:'truck',label:'On the road'},
    {page:'offers',icon:'box',label:'Job offers'},
    {page:'jobs',icon:'route',label:'My jobs'},
    {page:'pay',icon:'money',label:'My pay'},
    {page:'availability',icon:'calendar',label:'My schedule'},
    {page:'profile',icon:'user',label:'My truck'}
  ],
  loadView:page=>import(`./views/${page}.js`)
});

// Share location whenever the driver has a job in progress, whichever screen is open.
import('/shared/js/api.js').then(async({api})=>{
  const gps=await import('/shared/js/gps.js');
  const check=async()=>{try{
    const r=await api.shipments.search({status:'open',limit:20});
    if(r.items.some(s=>['Assigned','In transit'].includes(s.status)))gps.start();
    else gps.stop?.();
  }catch{}};
  setTimeout(check,1500);setInterval(check,120000);
  // Also react immediately to live shipment-status pushes (e.g. simulator auto-run)
  import('/shared/js/live.js').then(({on})=>{
    on('shipment',()=>check());
  }).catch(()=>{});
});

import('/shared/js/api/client.js').then(({req})=>{
 const prepare=async()=>{try{const jobs=await req('/shipments');await req('/issues/reasons');await req('/delivery-views');for(const s of jobs.filter(s=>!['Delivered','Cancelled','Returned'].includes(s.status)))await Promise.all([req('/shipments/'+s.id),req('/shipments/'+s.id+'/quotes'),req('/shipments/'+s.id+'/issues'),req('/shipments/'+s.id+'/photos'),req('/shipments/'+s.id+'/messages'),req('/shipments/'+s.id+'/advanced')])}catch{}};
 setTimeout(prepare,2000);setInterval(prepare,120000);
});
