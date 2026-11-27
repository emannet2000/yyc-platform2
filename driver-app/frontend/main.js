import {startApp} from '/shared/js/app.js';
startApp({
  role:'driver',
  label:'Driver',
  tagline:'Pick up delivery jobs that fit your truck, and get paid for every run.',
  allowRegister:true,
  home:'ontrip',
  nav:[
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
  }catch{}};
  setTimeout(check,1500);setInterval(check,120000);
});
