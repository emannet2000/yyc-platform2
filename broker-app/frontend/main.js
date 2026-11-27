import {startApp} from '/shared/js/app.js';
startApp({
  role:'broker',
  label:'YYC broker',
  tagline:'Quote requests, dispatch drivers, and keep every delivery on track.',
  allowRegister:false,
  home:'dispatch',
  nav:[
    {page:'dispatch',icon:'route',label:'Live dispatch'},
    {page:'deliveries',icon:'box',label:'Deliveries'},
    {page:'schedule',icon:'clock',label:'Schedule'},
    {page:'alerts',icon:'bell',label:'Alerts'},
    {page:'issues',icon:'alert',label:'Issues'},
    {page:'money',icon:'money',label:'Money'},
    {page:'reports',icon:'chart',label:'Reports'},
    {page:'approvals',icon:'user',label:'Approvals'},
    {page:'team',icon:'store',label:'Team'}
  ],
  loadView:page=>import(`./views/${page}.js`)
});
