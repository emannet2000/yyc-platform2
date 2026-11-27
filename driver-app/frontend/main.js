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
