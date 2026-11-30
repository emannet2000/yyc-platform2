import {startApp} from '/shared/js/app.js';
startApp({
  role:'broker',
  label:'YYC broker',
  tagline:'Quote requests, dispatch drivers, and keep every delivery on track.',
  allowRegister:false,
  home:'dispatch',
  nav:[
    {page:'copilot',icon:'bell',label:'AI Copilot'},
    {page:'planning',icon:'chart',label:'Dispatch scenarios'},
    {page:'risk',icon:'chart',label:'Exception watch'},
    {page:'fleet',icon:'truck',label:'Fleet readiness'},
    {page:'claims',icon:'chart',label:'Claims'},
    {page:'accounting',icon:'chart',label:'Accounting sync'},
    {page:'integrations',icon:'chart',label:'Integrations'},

    {page:'followups',icon:'clock',label:'Follow-ups'},
    {page:'attention',icon:'bell',label:'Attention queue'},
    {page:'rates',icon:'money',label:'Customer rates'},
    {page:'trips',icon:'route',label:'Daily trips'},
    {page:'accounts',icon:'user',label:'Account assistance'},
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
