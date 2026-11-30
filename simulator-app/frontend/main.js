import {startApp} from '/shared/js/app.js';
startApp({
  role:'broker',
  label:'YYC Simulator',
  tagline:'Drive deliveries along their routes — no phone required.',
  allowRegister:false,
  home:'simulator',
  nav:[
    {page:'simulator',icon:'truck',label:'Simulator'},
  ],
  loadView:page=>import(`./views/${page}.js`)
});
