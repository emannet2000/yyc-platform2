export const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function badge(s){
  const amber=['Awaiting quote','Quote ready','Ready to assign','Offered','Delivery failed'].includes(s);
  const cls=amber?'amber':['In transit','Returning'].includes(s)?'blue':['Cancelled','Returned'].includes(s)?'gray':'';
  return `<span class="tag ${cls}">${E(s)}</span>`;
}
export const money=n=>n==null?'Pending quote':new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD',maximumFractionDigits:0}).format(n);
/** Exact amount with cents, for invoices and payouts. */
export const cents=n=>n==null?'—':new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD'}).format(n);
