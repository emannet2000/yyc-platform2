import {test} from 'node:test';
import assert from 'node:assert/strict';

// Rendering should work before maps or signature canvases are hydrated.
globalThis.window={};
globalThis.document={documentElement:{}};
globalThis.MutationObserver=class{observe(){}};
const {caseView,RECOVERY_LABELS}=await import('../shared/frontend/js/case.js');
const shipment={id:'YYC-1001',status:'Assigned',updated_at:'2026-11-29T00:00:00.000Z',store_id:'store',driver_id:'driver',pickup:'Warehouse',destination:'Shop',goods:'Goods',kg:100,pallets:1,type:'Box truck',stops:[],events:[]};

test('recovery forms render without shadowing the browser window or losing version guards',()=>{
 const html=caseView({...shipment,allowedActions:Object.keys(RECOVERY_LABELS)}, {id:'broker',role:'broker'}, {drivers:[{id:'other',name:'Other driver',fits:true}]});
 assert.doesNotMatch(html,/name="window"/,'a window form control breaks inline window.__act handlers');
 assert.match(html,/name="timeWindow"/);
 assert.match(html,/name="expectedUpdatedAt" value="2026-11-29T00:00:00.000Z"/);
 assert.match(html,/name="handover" required/);
 assert.match(html,/name="photo" type="file"[^>]*required/);
 assert.match(html,/name="reason"[^>]*required/);
});

test('alternative proof removes the signature pad only after approval and keeps photo evidence',()=>{
 const actor={id:'driver',role:'driver'};
 const normal=caseView({...shipment,status:'In transit',allowedActions:['deliver']},actor);
 assert.match(normal,/canvas[^>]*data-signature/);
 const approved=caseView({...shipment,status:'In transit',allowedActions:['deliver'],proof_approved_by:'broker',proof_mode:'unattended',proof_reason:'Customer authorized'},actor);
 assert.doesNotMatch(approved,/canvas[^>]*data-signature/);
 assert.match(approved,/Customer authorized/);
 assert.match(approved,/id="photo-deliver"[^>]*required/);
});

test('return receipt and receiver retry are exposed to the appropriate roles',()=>{
 const s={...shipment,status:'Returned',allowedActions:[],receiver_notices:[{id:'notice',kind:'late',channel:'email',sent_to:'receiver@test.test',status:'retry'}]};
 const broker=caseView(s,{id:'broker',role:'broker'});
 const store=caseView(s,{id:'store',role:'store'});
 assert.match(broker,/receipt\.pdf/);assert.match(broker,/__settleException/);assert.match(broker,/__retryNotice/);
 assert.doesNotMatch(store,/__settleException|__retryNotice/);
});


test('staff navigation lands billing users on invoices and keeps tracking users out of booking',async()=>{
 const {visibleNav,landingPage}=await import('../shared/frontend/js/navigation.js');
 const nav=['home','shipments','tracking','booking','invoices','customer-team','profile'].map(page=>({page}));
 const billing={role:'store',store_permission:'billing'};
 assert.equal(landingPage(billing,nav,'home'),'invoices');assert.deepEqual(visibleNav(billing,nav).map(n=>n.page),['invoices','profile']);
 assert.ok(!visibleNav({role:'store',store_permission:'tracking'},nav).some(n=>n.page==='booking'));
});
