import {calculateAgreementPrice} from './policy.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {brokerOnly} from '../operations/service.js';
import {notify} from '../notifications/service.js';
export function agreements(actor){brokerOnly(actor);return {items:db.prepare('SELECT r.*,u.name AS store_name FROM rate_agreements r JOIN users u ON u.id=r.store_id ORDER BY u.name,r.name').all(),stores:db.prepare('SELECT s.id,u.name FROM stores s JOIN users u ON u.id=s.id WHERE u.disabled=0').all()}}
export function saveAgreement(actor,b={}){
 brokerOnly(actor);if(!db.prepare('SELECT 1 FROM stores WHERE id=?').get(b.store_id))throw fail(400,'Choose a store');
 if(!String(b.name||'').trim()||!String(b.truck_type||'').trim())throw fail(400,'Name and truck type are required');
 const extra=['fuel_pct','waiting_free_minutes','waiting_per_min_cents','liftgate_cents','redelivery_cents','return_cents'];b={fuel_pct:0,waiting_free_minutes:30,waiting_per_min_cents:0,liftgate_cents:0,redelivery_cents:0,return_cents:0,...b};if(!Number.isFinite(Number(b.fuel_pct))||Number(b.fuel_pct)<0||Number(b.fuel_pct)>100)throw fail(400,'Fuel percentage must be 0 to 100');const fields=['base_cents','per_km_cents','per_pallet_cents','per_stop_cents','minimum_cents',...extra.filter(k=>k!=='fuel_pct')];
 for(const k of fields)if(!Number.isSafeInteger(Number(b[k]))||Number(b[k])<0)throw fail(400,'Rate amounts must be nonnegative whole cents');
 const margin=Number(b.margin_pct);if(!Number.isFinite(margin)||margin<0||margin>90)throw fail(400,'Margin must be between 0 and 90 percent');
 const id=b.id||nanoid();if(b.id&&!db.prepare('SELECT 1 FROM rate_agreements WHERE id=?').get(id))throw fail(404,'Agreement not found');
 db.prepare(`INSERT INTO rate_agreements(id,store_id,name,truck_type,zone,${fields.join(',')},fuel_pct,margin_pct,active,updated_by) VALUES(${Array(fields.length+9).fill('?').join(',')}) ON CONFLICT(id) DO UPDATE SET store_id=excluded.store_id,name=excluded.name,truck_type=excluded.truck_type,zone=excluded.zone,${fields.map(k=>k+'=excluded.'+k).join(',')},fuel_pct=excluded.fuel_pct,margin_pct=excluded.margin_pct,active=excluded.active,updated_by=excluded.updated_by`).run(id,b.store_id,String(b.name).slice(0,100),b.truck_type,String(b.zone||'').trim(),...fields.map(k=>Number(b[k])),Number(b.fuel_pct),margin,b.active===false||b.active==='0'?0:1,actor.id);
 setImmediate(()=>notify([b.store_id],{kind:'pricing',title:'Your delivery pricing was updated',body:`Your ${b.truck_type} rate agreement "${String(b.name).slice(0,80)}" was updated by YYC.`}));
 return {id};
}
export function agreementPrice(s,km,stops){
 const cards=db.prepare('SELECT * FROM rate_agreements WHERE store_id=? AND truck_type=? AND active=1 ORDER BY length(zone) DESC,rowid DESC').all(s.store_id,s.type);
 return calculateAgreementPrice(s,km,stops,cards);
}
