import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';

/** Save the shipment's current quote before it is replaced or voided. */
export function archiveQuote(s,reason){
  if(s.price_cents==null)return;
  db.prepare(`INSERT INTO quote_archive(id,shipment_id,version,price_cents,rate_cents,destination,kg,pallets,status,reason)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(nanoid(),s.id,s.quote_version,s.price_cents,s.rate_cents,s.destination,s.kg,s.pallets,s.status,reason);
}

const cents=c=>c==null?null:c/100;

/** Current quote plus older versions, with money hidden from roles that should not see it:
 *  stores see the customer price, drivers see their rate, brokers see both. */
export function quoteHistory(s,actor){
  const show=q=>({
    version:q.version,
    price:actor.role==='driver'||actor.store_permission==='tracking'?undefined:cents(q.price_cents),
    rate:actor.role==='store'?undefined:cents(q.rate_cents),
    status:q.status,reason:q.reason,archived_at:q.archived_at
  });
  const history=db.prepare('SELECT * FROM quote_archive WHERE shipment_id=? ORDER BY version DESC,archived_at DESC').all(s.id).map(show);
  const current=s.price_cents==null?null:show({...s,version:s.quote_version,reason:null,archived_at:null});
  return {current,history};
}
