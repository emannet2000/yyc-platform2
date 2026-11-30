import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculatePrice,RATE_CARD} from '../shared/backend/modules/pricing/policy.js';
import {calculateAgreementPrice} from '../shared/backend/modules/agreements/policy.js';
import {normalizeObservedTime,checkinDurations} from '../shared/backend/modules/checkins/policy.js';
import {ms,localToMs,localDate,windowStart,windowEnd,onTime} from '../shared/domain/time.js';
import {optimistic} from '../shared/frontend/js/offline-policy.js';
import {visibleNav,landingPage} from '../shared/frontend/js/navigation.js';
import {E,badge,money,cents} from '../shared/frontend/js/ui/badge.js';
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value)}return value};
const shipment=freeze({id:'S',type:'Box truck',pallets:2,kg:1000});
const now=Date.parse('2026-11-30T12:00:00Z');
const tz='America/Edmonton';

test('calculatePrice: exact card components, optional equipment and stops',()=>{
 const result=calculatePrice(shipment,{km:100,stopCount:2});
 assert.equal(result.price,465);assert.equal(result.rate,350);assert.equal(result.margin,25);
 assert.equal(result.basis,'rate card');assert.equal(result.breakdown.length,5);
 assert.equal(calculatePrice({...shipment,unloading:'Liftgate'},{km:100,stopCount:2}).price,505);
 assert.equal(calculatePrice({...shipment,type:'unknown'},{km:100,stopCount:2}).price,465);
 assert.equal(calculatePrice({...shipment,type:'Cube van',kg:0,pallets:0},{km:0}).price,120);
 assert.ok(Object.isFrozen(RATE_CARD.base));assert.ok(Object.isFrozen(RATE_CARD.perKm));
});

test('calculatePrice: history threshold, median, capped weight and margin bounds',()=>{
 const row={price_cents:100000,rate_cents:50000,route_distance_m:100000};
 assert.equal(calculatePrice(shipment,{km:100,history:[row,row]}).basis,'rate card');
 const learned=calculatePrice(shipment,{km:100,history:freeze(Array.from({length:20},()=>({...row})))});
 assert.equal(learned.price,760);assert.equal(learned.margin,40);
 assert.equal(calculatePrice(shipment,{km:100,history:Array(3).fill({...row,rate_cents:99000})}).margin,15);
 assert.equal(calculatePrice(shipment,{km:100,history:Array(3).fill({...row,rate_cents:null})}).margin,25);
});

test('calculatePrice property: deterministic nonmutating calculations and monotonic card distance',()=>{
 let seed=12345;const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
 for(let i=0;i<200;i++){
  const s=freeze({...shipment,kg:Math.floor(random()*10000),pallets:Math.floor(random()*20)});
  const options=freeze({km:random()*1000,stopCount:Math.floor(random()*5)});
  const a=calculatePrice(s,options);assert.deepEqual(a,calculatePrice(s,options));
  assert.ok(Number.isFinite(a.price)&&a.price>=120);assert.ok(a.rate<=a.price);
  assert.equal(a.price%5,0);assert.equal(a.rate%5,0);
  assert.ok(calculatePrice(s,{...options,km:options.km+10}).price>=a.price);
 }
});

const card=freeze({id:'A',name:'Local',zone:'Calgary',base_cents:10000,per_km_cents:200,per_pallet_cents:1000,per_stop_cents:500,minimum_cents:12000,margin_pct:25});
test('calculateAgreementPrice: zone matching, specificity order and missing distance',()=>{
 const s=freeze({...shipment,destination:'North CALGARY'});
 assert.equal(calculateAgreementPrice({...s,destination:'Edmonton'},10,0,[card]),null);
 assert.equal(calculateAgreementPrice(s,null,0,[card]),null);
 const fixed=freeze({...card,per_km_cents:0});
 const result=calculateAgreementPrice(s,null,0,[fixed,card]);assert.equal(result.agreement_id,'A');assert.equal(result.price,120);assert.equal(result.km,null);
 const distance=calculateAgreementPrice(s,10,2,[card]);assert.equal(distance.price,150);assert.equal(distance.rate,112.5);
 assert.deepEqual(distance,calculateAgreementPrice(s,10,2,[card]));
 assert.equal(calculateAgreementPrice(s,1,0,[]),null);
});

test('normalizeObservedTime: explicit clock, inclusive limits and invalid device timestamps',()=>{
 assert.equal(normalizeObservedTime(undefined,now),'2026-11-30T12:00:00.000Z');
 for(const delta of [-7*864e5,0,5*60e3])assert.equal(normalizeObservedTime(new Date(now+delta).toISOString(),now),new Date(now+delta).toISOString());
 for(const value of [null,123,'invalid','2026-11-30 12:00:00',new Date(now-7*864e5-1).toISOString(),new Date(now+5*60e3+1).toISOString()])assert.throws(()=>normalizeObservedTime(value,now),e=>e.status===400);
});

test('checkinDurations: open, completed and negative duration records without mutation',()=>{
 const rows=freeze([{arrived_at:'2026-11-30 11:00:00',departed_at:null},{arrived_at:'2026-11-30 10:00:00',departed_at:'2026-11-30 10:10:30'},{arrived_at:'2026-11-30 13:00:00'}]);
 assert.deepEqual(checkinDurations(rows,now).map(x=>x.minutes),[60,11,0]);
 assert.deepEqual(checkinDurations([],now),[]);assert.equal(rows[0].minutes,undefined);
});

test('ms: SQLite, ISO, explicit offsets, missing and invalid timestamps',()=>{
 for(const value of ['2026-11-30 12:00:00','2026-11-30T12:00:00Z','2026-11-30T14:00:00+02:00'])assert.equal(ms(value),now);
 for(const value of [null,undefined,'','invalid'])assert.ok(Number.isNaN(ms(value)));
});
test('localToMs and localDate: winter, summer, midnight and explicit zones',()=>{
 assert.equal(localToMs('2026-11-30','09:00',tz),Date.parse('2026-11-30T16:00:00Z'));
 assert.equal(localToMs('2026-07-01','09:00',tz),Date.parse('2026-07-01T15:00:00Z'));
 assert.equal(localToMs('2026-11-30','00:00','UTC'),Date.parse('2026-11-30T00:00:00Z'));
 assert.equal(localDate(Date.parse('2026-11-30T01:00:00Z'),tz),'2026-11-29');
 assert.equal(localDate(now,'UTC'),'2026-11-30');
});
test('windowStart, windowEnd and onTime: flexible dates, absent dates and boundary arrivals',()=>{
 for(const f of [windowStart,windowEnd,onTime])assert.equal(f({},tz),null);
 const s=freeze({requested_date:'2026-11-30',window:'09:00 – 12:00'});
 assert.equal(windowStart(s,tz),localToMs(s.requested_date,'09:00',tz));assert.equal(windowEnd(s,tz),localToMs(s.requested_date,'12:00',tz));
 assert.equal(windowStart({...s,window:'Flexible'},tz),localToMs(s.requested_date,'00:00',tz));
 assert.equal(windowEnd({...s,window:'Flexible'},tz),localToMs(s.requested_date,'23:59',tz));
 assert.equal(onTime(s,tz),null);
 assert.equal(onTime({...s,arrived_at:'2026-11-30T19:00:00Z'},tz),true);
 assert.equal(onTime({...s,arrived_at:'2026-11-30T19:00:00.001Z'},tz),false);
});

test('optimistic: explicit clock and immutable check-in and delivery projections',()=>{
 const data=freeze({id:'S',status:'Assigned',checkins:[]});
 const work=freeze([{id:'1',path:'/shipments/S/check-in',body:{place:'pickup',observed_at:'2026-11-30T11:00:00Z'},created:now-3600000},{id:'2',path:'/shipments/S/pickup',body:{},created:now}]);
 const result=optimistic(data,work,now);assert.equal(result.status,'In transit');assert.equal(result.checkins[0].minutes,60);assert.ok(result.checkins[0].departed_at);assert.equal(data.checkins.length,0);
 assert.deepEqual(result,optimistic(data,work,now));assert.deepEqual(optimistic(null,[],now),null);
 const deliver=freeze([{id:'3',path:'/shipments/S/deliver',body:{},created:now}]);assert.equal(optimistic([data],deliver,now)[0].status,'Delivered');
 assert.equal(optimistic({items:[data]},[{path:'/shipments/S/fail-delivery',body:{},created:now}],now).items[0].status,'Delivery failed');
 assert.equal(optimistic(data,[{path:'/shipments/S/confirm-return',body:{},created:now}],now).status,'Returned');
 assert.equal(optimistic(data,[{path:'/shipments/OTHER/pickup',body:{},created:now}],now).status,'Assigned');
});
test('optimistic: manifest custody and intermediate stop completion',()=>{
 const data=freeze({id:'S',units:[{code:'C',shipment_id:'S'}],stops:[{id:'STOP'}]});
 for(const [kind,state] of [['pickup','loaded'],['return','returned'],['delivery','delivered']]){
  const work=freeze([{path:'/shipments/S/custody',body:{code:'C',kind},created:now}]);
  assert.equal(optimistic(data,work,now).units[0].state,state);
  assert.equal(optimistic({manifest:data},work,now).manifest.units[0].state,state);
 }
 const result=optimistic(data,[{path:'/shipments/S/stops/STOP/complete',body:{recipient:'Sam'},created:now}],now);
 assert.equal(result.stops[0].recipient,'Sam');assert.equal(result.stops[0].completed_at,new Date(now).toISOString());
});

test('visibleNav and landingPage: every store permission, missing actor and empty navigation',()=>{
 const nav=freeze(['home','booking','invoices','claims','profile'].map(page=>({page})));
 for(const actor of [null,{role:'broker'},{role:'driver'},{role:'store'},{role:'store',store_permission:'admin'}])assert.deepEqual(visibleNav(actor,nav),nav);
 assert.deepEqual(visibleNav({role:'store',store_permission:'billing'},nav).map(n=>n.page),['invoices','claims','profile']);
 assert.deepEqual(visibleNav({role:'store',store_permission:'tracking'},nav).map(n=>n.page),['home','profile']);
 assert.deepEqual(visibleNav({role:'store',store_permission:'booking'},nav).map(n=>n.page),['home','booking','profile']);
 assert.equal(landingPage({role:'store',store_permission:'billing'},nav,'home'),'invoices');
 assert.equal(landingPage(null,nav,'home'),'home');assert.equal(landingPage(null,nav,'missing'),'home');assert.equal(landingPage(null,[],'home'),'home');
});
test('E, badge, money and cents: escaping, every status category and absent amounts',()=>{
 assert.equal(E('&<>"\''),'&amp;&lt;&gt;&quot;&#39;');assert.equal(E(null),'');
 for(const status of ['Awaiting quote','Quote ready','Ready to assign','Offered','Delivery failed'])assert.match(badge(status),/tag amber/);
 for(const status of ['In transit','Returning'])assert.match(badge(status),/tag blue/);
 for(const status of ['Cancelled','Returned'])assert.match(badge(status),/tag gray/);
 assert.match(badge('Delivered'),/tag "/);assert.ok(badge('<script>').includes('&lt;script&gt;'));
 assert.equal(money(null),'Pending quote');assert.equal(money(12.5),'$13');assert.equal(cents(null),'—');assert.equal(cents(12.5),'$12.50');
});

test('optimistic repeated arrival overlays preserve a single pending check-in',()=>{
 const data=freeze({id:'S',checkins:[{id:'pending:arrival',place_key:'pickup',arrived_at:'2026-11-30T11:00:00Z',departed_at:null}]});
 const work=freeze([{id:'arrival',path:'/shipments/S/check-in',body:{place:'pickup',observed_at:'2026-11-30T11:00:00Z'},created:now}]);
 const once=optimistic(data,work,now);assert.equal(once.checkins.length,1);
 assert.deepEqual(optimistic(once,work,now),once);assert.equal(data.pending_sync,undefined);
});

test('optimistic completion displays observed device time and closes waiting duration at departure',()=>{
 const arrived='2026-11-30T10:00:00Z',observed='2026-11-30T10:30:00Z';
 const data=freeze({id:'S',stops:[{id:'STOP'}],checkins:[{place_key:'stop:STOP',arrived_at:arrived,departed_at:null,minutes:120}]});
 const work=freeze([{path:'/shipments/S/stops/STOP/complete',body:{observed_at:observed,recipient:'Sam'},created:now}]);
 const result=optimistic(data,work,now);
 assert.equal(result.stops[0].completed_at,observed);
 assert.equal(result.checkins[0].departed_at,'2026-11-30T10:30:00.000Z');assert.equal(result.checkins[0].minutes,30);
 assert.equal(data.checkins[0].minutes,120);
});

test('optimistic departure never precedes arrival even with an earlier device timestamp',()=>{
 for(let minutes=0;minutes<120;minutes++){
  const arrived=new Date(now-minutes*60000).toISOString();
  const data=freeze({id:'S',checkins:[{place_key:'pickup',arrived_at:arrived,departed_at:null}]});
  const work=freeze([{path:'/shipments/S/pickup',body:{observed_at:new Date(now-121*60000).toISOString()},created:now}]);
  const result=optimistic(data,work,now);
  assert.equal(result.checkins[0].departed_at,arrived);assert.equal(result.checkins[0].minutes,0);
 }
});

test('optimistic SQLite arrival timestamps stay UTC on devices in other timezones',()=>{
 const previous=process.env.TZ;
 try{
  for(const zone of ['America/Edmonton','Asia/Manila','UTC']){
   process.env.TZ=zone;
   const data=freeze({id:'S',checkins:[{place_key:'pickup',arrived_at:'2026-11-30 10:00:00',departed_at:null}]});
   const work=freeze([{path:'/shipments/S/pickup',body:{observed_at:'2026-11-30T10:30:00Z'},created:now}]);
   const result=optimistic(data,work,now);
   assert.equal(result.checkins[0].departed_at,'2026-11-30T10:30:00.000Z',zone);
   assert.equal(result.checkins[0].minutes,30,zone);
  }
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous}
});

test('acknowledged projections update shipment resources without changing unrelated payloads',async()=>{
 const {acknowledged}=await import('../shared/frontend/js/offline-policy.js');
 const data=freeze({id:'S',status:'Assigned'}),row=freeze({path:'/shipments/S/pickup'}),result=freeze({id:'S',status:'In transit'});
 assert.equal(acknowledged('/shipments/S',data,row,result).status,'In transit');
 assert.equal(acknowledged('/shipments',[data,{id:'OTHER'}],row,result)[0].status,'In transit');
 assert.equal(acknowledged('/shipments/search?q=S',{items:[data],total:1},row,result).total,1);
 assert.equal(acknowledged('/shipments/S/photos',data,row,result),data);
 assert.equal(acknowledged('/shipments/S',data,row,{}),data);
 assert.equal(acknowledged('/shipments/S',data,{path:'/shipments/S/check-in'},[]).checkins.length,0);
 assert.equal(acknowledged('/shipments/S',data,{path:'/shipments/S/stops/A/complete'},[]).stops.length,0);
 const custody={path:'/shipments/S/custody'},manifest=freeze({units:[]});
 assert.equal(acknowledged('/shipments/S/manifest',data,custody,manifest),manifest);
 assert.deepEqual(acknowledged('/shipments/S/advanced',{charges:[]},custody,manifest),{charges:[],manifest});
 assert.equal(acknowledged('/shipments',data,custody,manifest),data);
 assert.equal(data.status,'Assigned');
});

test('isPoint rejects absent or coercible fake coordinates while preserving real zero coordinates',async()=>{
 const {isPoint}=await import('../shared/domain/geo.js');
 for(const value of [null,undefined,'',' ',false,true,[],[0],{},NaN,Infinity,{valueOf:null,toString:null}]){
  assert.equal(isPoint({lat:value,lng:0}),false);assert.equal(isPoint({lat:0,lng:value}),false);
 }
 for(const lat of [-90,0,90,'0','51.04'])for(const lng of [-180,0,180,'-114.07'])assert.equal(isPoint(Object.freeze({lat,lng})),true);
 assert.equal(isPoint({lat:90.001,lng:0}),false);assert.equal(isPoint({lat:0,lng:180.001}),false);assert.equal(isPoint(null),false);
});

test('normalizeStops handles text and structured stops without mutation and validates the entire list',async()=>{
 const {normalizeStops,MAX_STOPS}=await import('../shared/backend/modules/stops/policy.js');
 assert.deepEqual(normalizeStops(),[]);
 assert.deepEqual(normalizeStops('  A \n\nB\n'),[{address:'A',lat:null,lng:null},{address:'B',lat:null,lng:null}]);
 const input=freeze([{address:' Depot ',lat:0,lng:'0'},{address:' Destination ',lat:null,lng:null}]);
 assert.deepEqual(normalizeStops(input),[{address:'Depot',lat:0,lng:0},{address:'Destination',lat:null,lng:null}]);
 for(const value of [null,1,true,{}])assert.throws(()=>normalizeStops(value),e=>e.status===400);
 for(const value of [null,1,true,{},[],{address:1}])assert.throws(()=>normalizeStops(['Valid',value]),e=>e.status===400);
 for(let count=0;count<20;count++){
  const rows=freeze(Array.from({length:count},(_,i)=>'Stop '+i));
  if(count<=MAX_STOPS)assert.equal(normalizeStops(rows).length,count);else assert.throws(()=>normalizeStops(rows),e=>e.status===400);
 }
});

test('bookingError rejects malformed fields, nonfinite loads and impossible service dates',async()=>{
 const {bookingError,loadQuantity,serviceDate}=await import('../shared/domain/booking.js');
 const valid=freeze({pickup:'A',destination:'B',goods:'Goods',kg:'10.5',pallets:1});
 assert.equal(bookingError(valid),null);assert.equal(loadQuantity('0.5'),0.5);
 for(const value of [null,undefined,true,[],{},0,-1,Infinity,NaN,'Infinity',Number.MAX_SAFE_INTEGER+1,{valueOf:null,toString:null}]){
  assert.equal(loadQuantity(value),null);assert.ok(bookingError({...valid,kg:value}));assert.ok(bookingError({...valid,pallets:value}));
 }
 for(const body of [null,[],true,'body'])assert.ok(bookingError(body));
 for(const key of ['pickup','destination','goods'])for(const value of [null,1,{},[],true,'  '])assert.ok(bookingError({...valid,[key]:value}));
 for(const key of ['type','window','unloading','notes'])assert.ok(bookingError({...valid,[key]:{}}));
 for(const date of ['2026-02-30','2026-13-01','2026-01-01T00:00:00Z',true,{},'not a date']){assert.equal(serviceDate(date),false);assert.ok(bookingError({...valid,requested_date:date}))}
 for(const date of ['2028-02-29','2026-12-31']){assert.equal(serviceDate(date),true);assert.equal(bookingError({...valid,requested_date:date}),null)}
});

test('loadQuantity property: positive fractional loads retain their value without coercing containers',async()=>{
 const {loadQuantity}=await import('../shared/domain/booking.js');
 for(let i=1;i<=250;i++){const n=i/4;assert.equal(loadQuantity(n),n);assert.equal(loadQuantity(String(n)),n);assert.equal(loadQuantity([n]),null)}
});

test('saved booking policy validates load fields, names and integer weekday schedules',async()=>{
 const {templateFields,templateName,repeatDays}=await import('../shared/backend/modules/templates/policy.js');
 const fields=freeze({pickup:'A',destination:'B',goods:'Goods',kg:100,pallets:1,ignored:'secret'});
 assert.equal(templateFields(fields).ignored,undefined);assert.equal(templateFields(fields).kg,100);
 assert.equal(templateFields({...fields,stops:'A\nB'}).stops,'A\nB');assert.throws(()=>templateFields({...fields,stops:[null]}),e=>e.status===400);
 for(const value of [null,[],true,{}, {...fields,kg:Infinity}])assert.throws(()=>templateFields(value),e=>e.status===400);
 assert.equal(templateName(' Test '),'Test');assert.equal(templateName('x'.repeat(100)).length,80);
 for(const value of [null,' ',{},1])assert.throws(()=>templateName(value),e=>e.status===400);
 assert.equal(repeatDays([7,1,1,'3']),'1,3,7');assert.equal(repeatDays(' 7, 2,,1 '),'1,2,7');
 for(const value of [null,undefined,'',[]])assert.equal(repeatDays(value),'');
 for(const value of [true,{},1,[true],[{}],[1.5],['1.5'],[0],[8],['abc']])assert.throws(()=>repeatDays(value),e=>e.status===400);
 for(let mask=0;mask<128;mask++){
  const days=Array.from({length:7},(_,i)=>i+1).filter(day=>mask&(1<<(day-1)));
  assert.equal(repeatDays([...days,...days].reverse()),days.join(','));
 }
});

test('issue validation rejects malformed bodies, descriptions and silently missing attachments',async()=>{
 const {issueReport,issueResolution}=await import('../shared/backend/modules/issues/policy.js');
 for(const body of [null,[],true]){assert.throws(()=>issueReport(body),e=>e.status===400);assert.throws(()=>issueResolution(body),e=>e.status===400)}
 for(const note of [undefined,null,' ',1,true,[],{}, {trim:null}])assert.throws(()=>issueReport({reason:'Delay',note}),e=>e.status===400);
 for(const photo of [true,1,'image',[],{}, {dataUrl:1},{dataUrl:' '}])assert.throws(()=>issueReport({reason:'Delay',note:'Waiting',photo}),e=>e.status===400);
 assert.throws(()=>issueReport({reason:'Unknown',note:'Waiting'}),e=>e.status===400);
 for(const resolution of [null,' ',1,{},[]])assert.throws(()=>issueResolution({resolution}),e=>e.status===400);
 assert.deepEqual(issueReport(freeze({reason:'Delay',note:' Waiting ',photo:null})),{reason:'Delay',note:'Waiting',photo:null});
 assert.equal(issueResolution(freeze({resolution:' Rebooked '})),'Rebooked');
});
test('ratingInput rejects coerced stars and malformed comments without altering valid ratings',async()=>{
 const {ratingInput}=await import('../shared/backend/modules/ratings/policy.js');
 for(const body of [null,[],true])assert.throws(()=>ratingInput(body),e=>e.status===400);
 for(const stars of [null,undefined,true,false,[1],{},0,6,1.5,Infinity,'Infinity',{valueOf:null,toString:null}])assert.throws(()=>ratingInput({stars}),e=>e.status===400);
 for(const comment of [true,1,{},[]])assert.throws(()=>ratingInput({stars:5,comment}),e=>e.status===400);
 for(let stars=1;stars<=5;stars++)assert.deepEqual(ratingInput(freeze({stars:String(stars),comment:' Good '})),{stars,comment:'Good'});
 assert.equal(ratingInput({stars:5}).comment,null);assert.equal(ratingInput({stars:5,comment:'x'.repeat(600)}).comment.length,500);
});
