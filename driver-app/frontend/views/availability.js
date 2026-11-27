import {api} from '/shared/js/api.js';
import {E} from '/shared/js/ui/badge.js';
const DAYS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export async function render(){
  const a=await api.availability.get();
  const pad=(a.days[0].weekday-1);   // line the first day up under its weekday
  return `<div class="heading"><div><h1>My schedule.</h1><p>YYC only offers you jobs on days you're working.</p></div></div>
  <form class="card" onsubmit="window.__setWorkDays(event)"><h2>Usual working days</h2>
    <div class="row wrap" style="gap:14px;margin:12px 0">${DAYS.map((d,i)=>`<label class="row" style="gap:6px;margin:0;font-weight:500">
      <input type="checkbox" name="work_days" value="${i+1}" ${a.work_days.includes(i+1)?'checked':''} style="width:auto">${d}</label>`).join('')}</div>
    <button class="btn small">Save usual days</button></form>
  <div class="card" style="margin-top:16px"><h2>Next 3 weeks</h2><p class="muted">Tap a day to switch it on or off. Gold outline = changed from your usual week.</p>
    <div class="daygrid" style="margin-top:12px">${DAYS.map(d=>`<small class="muted" style="text-align:center">${d}</small>`).join('')}
      ${'<div></div>'.repeat(pad)}
      ${a.days.map(d=>`<button class="day ${d.available?'on':'off'} ${d.override!==null?'custom':''}" title="${d.available?'Working':'Off'}"
        onclick="window.__toggleDay('${d.date}','${d.override!==null?'reset':d.available?'off':'on'}')">
        <b>${Number(d.date.slice(8))}</b>${d.available?'Working':'Off'}</button>`).join('')}</div>
    <p class="muted" style="font-size:11px;margin-top:10px">Tapping a changed day puts it back to your usual week.</p></div>`;
}
