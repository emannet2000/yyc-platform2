import {db} from '../../db/index.js';
import {localDate} from '../../time.js';

/**
 * Build a minimal text context block for the copilot based on what the question seems to be about.
 * We read multiple data sets and assemble a plain-text summary the AI can reason over.
 * Max ~1500 tokens of context — enough to answer common broker questions without blowing cost.
 */
export function buildCopilotContext(question){
  const q=question.toLowerCase();
  const sections=[];

  // Always include today's snapshot
  const today=localDate();
  sections.push(`Today: ${today}`);

  // Drivers / availability
  if(/driver|fleet|available|free|schedule|capacity|truck|van|flatbed|refriger/.test(q)){
    const drivers=db.prepare(`
      SELECT u.name,d.type,d.kg,d.pallets,d.liftgate,d.approved,d.area,
        (SELECT s.status FROM shipments s WHERE (s.driver_id=d.id OR s.offered_to=d.id)
         AND s.status IN ('Offered','Assigned','In transit','Returning','Delivery failed')
         ORDER BY s.rowid DESC LIMIT 1) AS current_status,
        (SELECT requested_date FROM shipments s WHERE (s.driver_id=d.id OR s.offered_to=d.id)
         AND s.status IN ('Offered','Assigned','In transit','Returning','Delivery failed')
         ORDER BY s.rowid DESC LIMIT 1) AS current_job_date
      FROM drivers d JOIN users u ON u.id=d.id WHERE u.disabled=0 ORDER BY u.name`).all();
    const lines=drivers.map(d=>`${d.name}: ${d.approved?'approved':'pending'}, ${d.type||'?'}, ${d.kg}kg ${d.pallets}pal${d.liftgate?' liftgate':''}${d.area?' area:'+d.area:''}${d.current_status?' → '+d.current_status+' on '+d.current_job_date:' → free'}`);
    sections.push('DRIVERS:\n'+lines.join('\n'));
  }

  // Shipments / jobs
  if(/shipment|job|delivery|deliveries|quote|assign|dispatch|pickup|status|today|tomorrow|overdue|late|moving|transit|pending/.test(q)){
    const statuses=['Awaiting quote','Ready to assign','Offered','Assigned','In transit','Delivery failed','Returning'];
    const rows=db.prepare(`SELECT id,status,requested_date,pickup,destination,type,kg,pallets,customer,store_id FROM shipments WHERE status IN (${statuses.map(()=>'?').join(',')}) ORDER BY requested_date,rowid LIMIT 60`).all(...statuses);
    const lines=rows.map(r=>`${r.id} [${r.status}] ${r.requested_date} ${r.pickup} → ${r.destination} (${r.type},${r.kg}kg)`);
    sections.push('ACTIVE SHIPMENTS:\n'+lines.join('\n'));
  }

  // Invoices / money
  if(/invoice|payment|overdue|balance|owe|money|outstanding|unpaid|billing|revenue/.test(q)){
    const invoices=db.prepare(`SELECT i.number,i.status,i.balance_cents,i.due_date,u.name AS store,i.shipment_id FROM invoices i LEFT JOIN users u ON u.id=i.store_id WHERE i.status IN ('unpaid','partial') ORDER BY i.due_date LIMIT 40`).all();
    const lines=invoices.map(i=>`${i.number} [${i.status}] $${(i.balance_cents/100).toFixed(2)} due ${i.due_date} — ${i.store}`);
    sections.push('UNPAID INVOICES:\n'+lines.join('\n'));
  }

  // Issues
  if(/issue|problem|damage|damaged|complaint/.test(q)){
    const issues=db.prepare(`SELECT i.id,i.reason,i.note,i.resolved,s.id AS shipment_id,s.destination FROM shipment_issues i JOIN shipments s ON s.id=i.shipment_id WHERE i.resolved=0 ORDER BY i.rowid DESC LIMIT 20`).all();
    const lines=issues.map(i=>`${i.shipment_id} [${i.reason}] ${i.note?.slice(0,80)} → ${i.destination}`);
    sections.push('OPEN ISSUES:\n'+(lines.join('\n')||'None'));
  }

  // Claims
  if(/claim|compensat|credit|settle/.test(q)){
    const cl=db.prepare(`SELECT c.id,c.title,c.status,c.claimed_cents,c.approved_cents,u.name AS store FROM shipment_claims c JOIN shipments s ON s.id=c.shipment_id LEFT JOIN users u ON u.id=s.store_id WHERE c.status NOT IN ('settled') ORDER BY c.rowid DESC LIMIT 20`).all();
    const lines=cl.map(c=>`${c.id} [${c.status}] $${(c.claimed_cents/100).toFixed(0)} — ${c.store}: ${c.title}`);
    sections.push('OPEN CLAIMS:\n'+(lines.join('\n')||'None'));
  }

  // Documents expiring
  if(/document|expir|licen|insurance|certif/.test(q)){
    const docs=db.prepare(`SELECT u.name,d.kind,d.expires_on FROM driver_documents d JOIN users u ON u.id=d.driver_id WHERE d.verified=1 AND d.expires_on IS NOT NULL AND d.expires_on<=date('now','+60 days') ORDER BY d.expires_on LIMIT 20`).all();
    const lines=docs.map(d=>`${d.name}: ${d.kind} expires ${d.expires_on}`);
    sections.push('EXPIRING DOCUMENTS (next 60 days):\n'+(lines.join('\n')||'None'));
  }

  // Fallback: give a broad snapshot if the question didn't match anything specific
  if(sections.length<=1){
    const snap=db.prepare(`SELECT status,COUNT(*) n FROM shipments WHERE status NOT IN ('Delivered','Returned','Cancelled') GROUP BY status`).all();
    sections.push('SHIPMENT COUNTS:\n'+snap.map(r=>`${r.status}: ${r.n}`).join(', '));
    const dcount=db.prepare("SELECT COUNT(*) n FROM drivers d JOIN users u ON u.id=d.id WHERE d.approved=1 AND u.disabled=0").get();
    sections.push(`Approved drivers: ${dcount.n}`);
    const inv=db.prepare("SELECT COUNT(*) n, SUM(balance_cents) total FROM invoices WHERE status IN ('unpaid','partial')").get();
    sections.push(`Unpaid invoices: ${inv.n} totalling $${((inv.total||0)/100).toFixed(0)}`);
  }

  return sections.join('\n\n');
}
