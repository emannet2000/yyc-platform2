// Reports for YYC: deliveries, revenue, driver cost, margin, on-time rate and rating, grouped by month, store or driver.
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {onTime,localToMs,localDate} from '../../time.js';
import {toCsv} from '../money/service.js';

export function report({from,to,group='month'}={}){
  const today=localDate();
  from=from||today.slice(0,8)+'01';to=to||today;
  if(![from,to].every(d=>/^\d{4}-\d\d-\d\d$/.test(d)))throw fail(400,'Dates must look like 2026-11-01');
  if(!['month','store','driver','week'].includes(group))throw fail(400,'Group by month, week, store or driver');
  const start=new Date(localToMs(from)).toISOString(),end=new Date(localToMs(to)+864e5).toISOString();
  const rows=db.prepare(`SELECT s.*,su.name AS store_name,du.name AS driver_name,r.stars FROM shipments s
      JOIN users su ON su.id=s.store_id LEFT JOIN users du ON du.id=s.driver_id LEFT JOIN ratings r ON r.shipment_id=s.id
    WHERE s.status='Delivered' AND s.arrived_at>=? AND s.arrived_at<?`).all(start,end);
  const key=s=>{
    if(group==='store')return s.store_name;
    if(group==='driver')return s.driver_name||'—';
    const d=localDate(Date.parse(s.arrived_at));
    if(group==='month')return d.slice(0,7);
    const x=new Date(d+'T12:00:00Z');return new Date(x-((x.getUTCDay()+6)%7)*864e5).toISOString().slice(0,10);  // week starting Monday
  };
  const groups={};
  for(const s of rows){
    const g=groups[key(s)]??={key:key(s),deliveries:0,revenue:0,cost:0,onTime:0,late:0,stars:0,rated:0};
    g.deliveries++;g.revenue+=(s.price_cents||0)/100;g.cost+=(s.rate_cents||0)/100;
    const ot=onTime(s);if(ot===true)g.onTime++;else if(ot===false)g.late++;
    if(s.stars){g.stars+=s.stars;g.rated++}
  }
  const out=Object.values(groups).map(g=>({key:g.key,deliveries:g.deliveries,revenue:+g.revenue.toFixed(2),cost:+g.cost.toFixed(2),
    margin:+(g.revenue-g.cost).toFixed(2),marginPct:g.revenue?Math.round((g.revenue-g.cost)/g.revenue*100):null,
    onTimePct:g.onTime+g.late?Math.round(g.onTime/(g.onTime+g.late)*100):null,late:g.late,
    rating:g.rated?+(g.stars/g.rated).toFixed(1):null})).sort((a,b)=>group==='month'||group==='week'?a.key.localeCompare(b.key):b.revenue-a.revenue);
  const sum=k=>+out.reduce((n,r)=>n+r[k],0).toFixed(2);
  const t={revenue:sum('revenue'),cost:sum('cost'),margin:sum('margin'),deliveries:sum('deliveries')};
  const ot=Object.values(groups).reduce((a,g)=>[a[0]+g.onTime,a[1]+g.onTime+g.late],[0,0]);
  t.marginPct=t.revenue?Math.round(t.margin/t.revenue*100):null;t.onTimePct=ot[1]?Math.round(ot[0]/ot[1]*100):null;
  return {from,to,group,rows:out,totals:t};
}
export const reportCsv=r=>toCsv(r.rows,[[r.group[0].toUpperCase()+r.group.slice(1),'key'],['Deliveries','deliveries'],['Revenue','revenue'],
  ['Driver cost','cost'],['Margin','margin'],['Margin %','marginPct'],['On time %','onTimePct'],['Late','late'],['Avg rating','rating']]);
