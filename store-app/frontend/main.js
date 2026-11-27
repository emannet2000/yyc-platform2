import {startApp} from '/shared/js/app.js';
startApp({
  role:'store',
  label:'Store owner',
  tagline:'Request deliveries from your warehouse to your stores, and follow them to the door.',
  allowRegister:true,
  home:'home',
  nav:[
    {page:'home',icon:'grid',label:'Overview'},
    {page:'shipments',icon:'box',label:'My deliveries'},
    {page:'tracking',icon:'route',label:'Track delivery'},
    {page:'booking',icon:'plus',label:'New delivery'},
    {page:'invoices',icon:'money',label:'Invoices'},
    {page:'profile',icon:'store',label:'My store'}
  ],
  loadView:page=>import(`./views/${page}.js`)
});
