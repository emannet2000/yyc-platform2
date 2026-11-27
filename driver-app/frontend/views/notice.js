import {E} from '/shared/js/ui/badge.js';
/** Banner for drivers who can't take jobs yet. */
export function approvalNotice(actor){
  if(actor.approved)return '';
  return `<div class="card" style="border-left:4px solid #c9a24a;margin-bottom:16px">
    <h3>Your account is waiting for approval</h3>
    <p class="muted">YYC reviews every driver and truck before sending jobs. You'll start getting offers once approved.
    Make sure your truck details are right: ${E(actor.truck||'truck')} · ${E(actor.type||'')} · ${actor.kg||0} kg · ${actor.pallets||0} pallets.</p></div>`;
}
