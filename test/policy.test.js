// Tests for the shipment rules: who may see a delivery, who may move it to the next status, and what they must send.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TRANSITIONS,ACTIONS,canView,canFit,canAttempt,payloadError} from '../shared/backend/modules/shipments/policy.js';

const store={id:'st1',role:'store'},otherStore={id:'st2',role:'store'};
const driver={id:'dr1',role:'driver'},otherDriver={id:'dr2',role:'driver'};
const broker={id:'br1',role:'broker'};
const truck={approved:1,type:'Box truck',kg:5000,pallets:10,liftgate:0};
const ship=(over={})=>({id:'YYC-1001',store_id:'st1',driver_id:null,offered_to:null,status:'Awaiting quote',
  type:'Box truck',kg:1000,pallets:2,unloading:null,...over});

test('every transition target is a known status or a final one', ()=>{
  const known=new Set([...Object.keys(TRANSITIONS),'Delivered','Cancelled']);
  for(const [from,moves] of Object.entries(TRANSITIONS))
    for(const [action,to] of Object.entries(moves)){
      assert.ok(ACTIONS.includes(action),`${from}: unknown action ${action}`);
      assert.ok(known.has(to),`${from} --${action}--> unknown status ${to}`);
    }
});

test('finished deliveries cannot change', ()=>{
  for(const status of ['Delivered','Cancelled'])
    for(const action of ACTIONS)
      for(const actor of [store,driver,broker])
        assert.equal(canAttempt(actor,ship({status,driver_id:'dr1'}),action,truck),false,`${actor.role} ${action} on ${status}`);
});

test('canView: brokers see all, stores their own, drivers assigned or offered', ()=>{
  assert.ok(canView(broker,ship()));
  assert.ok(canView(store,ship()));
  assert.ok(!canView(otherStore,ship()));
  assert.ok(!canView(driver,ship()));
  assert.ok(canView(driver,ship({driver_id:'dr1',status:'Assigned'})));
  assert.ok(canView(driver,ship({status:'Offered',offered_to:'dr1'})));
  assert.ok(!canView(otherDriver,ship({status:'Offered',offered_to:'dr1'})));
  // An offer the driver declined or that moved on is no longer visible.
  assert.ok(!canView(driver,ship({status:'Ready to assign',offered_to:'dr1'})));
  assert.ok(!canView({id:'x',role:'admin'},ship()));
});

test('canFit: approval, truck type, weight, pallets, liftgate', ()=>{
  assert.ok(canFit(ship(),truck));
  assert.ok(!canFit(ship(),null));
  assert.ok(!canFit(ship(),{...truck,approved:0}));
  assert.ok(!canFit(ship({type:'Flatbed'}),truck));
  assert.ok(!canFit(ship({kg:6000}),truck));
  assert.ok(!canFit(ship({pallets:11}),truck));
  assert.ok(canFit(ship({kg:5000,pallets:10}),truck),'exact capacity fits');
  assert.ok(!canFit(ship({unloading:'Liftgate required'}),truck));
  assert.ok(canFit(ship({unloading:'Liftgate required'}),{...truck,liftgate:1}));
});

test('only brokers quote, requote and offer', ()=>{
  for(const actor of [store,driver]){
    assert.ok(!canAttempt(actor,ship(),'quote',truck));
    assert.ok(!canAttempt(actor,ship({status:'Quote ready'}),'requote',truck));
    assert.ok(!canAttempt(actor,ship({status:'Ready to assign'}),'offer',truck));
  }
  assert.ok(canAttempt(broker,ship(),'quote'));
  assert.ok(canAttempt(broker,ship({status:'Quote ready'}),'requote'));
  assert.ok(canAttempt(broker,ship({status:'Ready to assign'}),'offer'));
  assert.ok(!canAttempt(broker,ship({status:'Quote ready'}),'quote'),'quote only from Awaiting quote');
});

test('only the owning store accepts or cancels', ()=>{
  const q=ship({status:'Quote ready'});
  assert.ok(canAttempt(store,q,'accept'));
  assert.ok(canAttempt(store,q,'cancel'));
  assert.ok(!canAttempt(otherStore,q,'accept'));
  assert.ok(!canAttempt(otherStore,q,'cancel'));
  assert.ok(!canAttempt(broker,q,'accept'));
  assert.ok(!canAttempt(store,ship(),'accept'),'nothing to accept before a quote');
  assert.ok(!canAttempt(store,ship({status:'Assigned',driver_id:'dr1'}),'cancel'),'no cancel once a driver has the job');
});

test('only the offered driver, with a fitting truck, accepts or declines', ()=>{
  const offered=ship({status:'Offered',offered_to:'dr1'});
  assert.ok(canAttempt(driver,offered,'accept-job',truck));
  assert.ok(canAttempt(driver,offered,'decline',truck));
  assert.ok(!canAttempt(otherDriver,offered,'accept-job',truck));
  assert.ok(!canAttempt(otherDriver,offered,'decline',truck));
  assert.ok(!canAttempt(driver,offered,'accept-job',{...truck,kg:10}),'truck too small');
  assert.ok(!canAttempt(driver,offered,'accept-job',{...truck,approved:0}),'not approved');
  assert.ok(canAttempt(driver,offered,'decline',{...truck,approved:0}),'can still decline');
});

test('only the assigned, approved driver picks up and delivers', ()=>{
  const assigned=ship({status:'Assigned',driver_id:'dr1'}),moving=ship({status:'In transit',driver_id:'dr1'});
  assert.ok(canAttempt(driver,assigned,'pickup',truck));
  assert.ok(canAttempt(driver,moving,'deliver',truck));
  assert.ok(!canAttempt(otherDriver,assigned,'pickup',truck));
  assert.ok(!canAttempt(otherDriver,moving,'deliver',truck));
  assert.ok(!canAttempt(driver,assigned,'pickup',{...truck,approved:0}));
  assert.ok(!canAttempt(driver,assigned,'pickup',null));
  assert.ok(!canAttempt(driver,assigned,'deliver',truck),'deliver needs pickup first');
  assert.ok(!canAttempt(broker,moving,'deliver'));
});

test('unknown actions are refused', ()=>{
  assert.ok(!canAttempt(broker,ship(),'delete'));
  assert.ok(!canAttempt(broker,ship(),'__proto__'));
});

test('payloadError: quotes need a price and a rate no higher than it', ()=>{
  const s=ship();
  assert.match(payloadError('quote',s,{}),/price/);
  assert.match(payloadError('quote',s,{priceCents:0,rateCents:0}),/price/);
  assert.match(payloadError('quote',s,{priceCents:-5,rateCents:1}),/price/);
  assert.match(payloadError('requote',s,{priceCents:'abc',rateCents:100}),/price/);
  assert.match(payloadError('quote',s,{priceCents:100,rateCents:101}),/higher/);
  assert.equal(payloadError('quote',s,{priceCents:100,rateCents:100}),null);
});

test('payloadError: offers need a fitting driver', ()=>{
  const s=ship({status:'Ready to assign'});
  assert.match(payloadError('offer',s,{},null),/Choose/);
  assert.match(payloadError('offer',s,{},{...truck,approved:0}),/not approved/);
  assert.equal(payloadError('offer',s,{},truck),null);
});

test('payloadError: pickup and delivery need their proof', ()=>{
  const photo={dataUrl:'data:image/jpeg;base64,AA=='},signature={dataUrl:'data:image/png;base64,AA=='};
  assert.match(payloadError('pickup',ship(),{}),/photo/);
  assert.equal(payloadError('pickup',ship(),{photo}),null);
  const full={pod:'Left at dock',recipient:'Sam',photo,signature};
  assert.equal(payloadError('deliver',ship(),full),null);
  assert.match(payloadError('deliver',ship(),{...full,pod:'  '}),/proof-of-delivery/);
  assert.match(payloadError('deliver',ship(),{...full,recipient:undefined}),/proof-of-delivery/);
  assert.match(payloadError('deliver',ship(),{...full,photo:undefined}),/photo/);
  assert.match(payloadError('deliver',ship(),{...full,signature:undefined}),/sign/);
});

test('quote amounts reject fractions, unsafe numbers, infinities and coercible non-money values',()=>{
 for(const action of ['quote','requote']){
  for(const amount of [0.1,1.5,Infinity,-Infinity,NaN,Number.MAX_SAFE_INTEGER+1,'Infinity','12.5',true,[100],{valueOf:()=>100},{valueOf:null,toString:null},null,undefined]){
   assert.ok(payloadError(action,ship(),{priceCents:amount,rateCents:1}),`${action} price ${typeof amount}`);
   assert.ok(payloadError(action,ship(),{priceCents:100,rateCents:amount}),`${action} rate ${typeof amount}`);
  }
  assert.equal(payloadError(action,ship(),{priceCents:'100',rateCents:'75'}),null);
 }
});
test('malformed bodies and proof fields return validation errors without throwing',()=>{
 for(const body of [null,[],1,'text',true])assert.ok(payloadError('quote',ship(),body));
 const proof={photo:{dataUrl:'image'},signature:{dataUrl:'image'},pod:'At dock',recipient:'Sam'};
 for(const field of ['pod','recipient'])for(const value of [1,true,[],{},null])assert.ok(payloadError('deliver',ship(),{...proof,[field]:value}));
 assert.ok(payloadError('requote',ship(),{priceCents:100,rateCents:75,reason:{}}));
});

test('property: all generated fractional quote cents are rejected',()=>{
 for(let i=1;i<=250;i++){
  const value=i+0.25;
  assert.ok(payloadError('quote',ship(),{priceCents:value,rateCents:1}));
  assert.ok(payloadError('quote',ship(),{priceCents:1000,rateCents:value}));
 }
});
