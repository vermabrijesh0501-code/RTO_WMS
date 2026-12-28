import {istDate} from './core.js';
import {dateRange} from './dashboard.js';
const labels={today:'Today',yesterday:'Yesterday',last7:'Last 7 Days',thismonth:'This Month',lastmonth:'Last Month',custom:'Custom'};
const dObj=d=>new Date(d+'T00:00:00Z');
const iso=d=>d.toISOString().slice(0,10);
const fmt=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const monthFmt=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
export function validRange(from,to,today,maxDays=90){
 if(!from||!to||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||from>to||to>today)return false;
 return (Date.parse(to)-Date.parse(from))/86400000<maxDays;
}
export function mountRangePicker(host,onChange,{mode='today',start=istDate(),end=istDate(),maxDays=90}={}){
 let selectedMode=labels[mode]?mode:'today',selectedStart=start,selectedEnd=end,calendarMonth='',anchor=null;
 function getRange(){return dateRange(selectedMode,istDate(),selectedStart,selectedEnd);}
 host.classList.add('range-picker');host.innerHTML='<button type="button" class="range-trigger" aria-haspopup="dialog"><span class="range-caption"></span><span aria-hidden="true"> ▾</span></button><dialog class="range-dialog"><div class="range-head"><strong>Select date range</strong><button type="button" class="range-close" aria-label="Close calendar">×</button></div><div class="range-presets"></div><div class="range-fields"><label>From<input type="date" class="range-from"></label><label>To<input type="date" class="range-to"></label></div><div class="range-calendar-head"><button type="button" class="range-prev" aria-label="Previous month">‹</button><strong class="range-month"></strong><button type="button" class="range-next" aria-label="Next month">›</button></div><div class="range-calendar"></div><p class="range-error" aria-live="polite"></p><div class="range-footer"><button type="button" class="primary range-apply">Apply</button></div></dialog>';
 const el=s=>host.querySelector(s),dlg=el('dialog'),from=el('.range-from'),to=el('.range-to');
 function caption(){const r=getRange();el('.range-caption').textContent='▣ '+labels[selectedMode]+' · '+(r.start===r.end?fmt.format(dObj(r.start)):fmt.format(dObj(r.start))+' – '+fmt.format(dObj(r.end)));}
 function calendar(){
  const month=calendarMonth,[y,m]=month.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1)),last=new Date(Date.UTC(y,m,0)).getUTCDate(),today=istDate();
  el('.range-month').textContent=monthFmt.format(first);el('.range-next').disabled=month>=today.slice(0,7);
  el('.range-calendar').innerHTML=['Su','Mo','Tu','We','Th','Fr','Sa'].map(w=>'<span class="range-weekday">'+w+'</span>').join('')+Array(first.getUTCDay()).fill('<span></span>').join('')+Array.from({length:last},(_,i)=>{const d=month+'-'+String(i+1).padStart(2,'0');return '<button type="button" data-day="'+d+'" aria-label="'+fmt.format(dObj(d))+'" class="'+(d>=from.value&&d<=to.value?'range-in':'')+(d===from.value||d===to.value?' range-edge':'')+'" '+(d>today?'disabled':'')+'>'+(i+1)+'</button>';}).join('');
  el('.range-calendar').querySelectorAll('button').forEach(b=>b.onclick=()=>{const d=b.dataset.day;if(anchor===null){anchor=d;from.value=to.value=d;}else{from.value=d<anchor?d:anchor;to.value=d<anchor?anchor:d;anchor=null;}el('.range-error').textContent='';calendar();});
 }
 function apply(m,a,b){if(!validRange(a,b,istDate(),maxDays)){el('.range-error').textContent='Choose a valid range of up to '+maxDays+' days.';return;}selectedMode=m;selectedStart=a;selectedEnd=b;caption();dlg.close();onChange(getRange(),{mode:m,start:a,end:b});}
 function open(){const r=getRange();from.value=r.start;to.value=r.end;from.max=to.max=istDate();calendarMonth=r.end.slice(0,7);anchor=null;el('.range-error').textContent='';calendar();dlg.showModal();}
 el('.range-presets').innerHTML=Object.entries(labels).map(([k,v])=>'<button type="button" data-preset="'+k+'">'+v+'</button>').join('');
 el('.range-presets').querySelectorAll('button').forEach(b=>b.onclick=()=>{const m=b.dataset.preset;if(m==='custom'){from.focus();return;}const r=dateRange(m,istDate());apply(m,r.start,r.end);});
 el('.range-prev').onclick=()=>{const d=dObj(calendarMonth+'-01');d.setUTCMonth(d.getUTCMonth()-1);calendarMonth=iso(d).slice(0,7);calendar();};
 el('.range-next').onclick=()=>{const d=dObj(calendarMonth+'-01');d.setUTCMonth(d.getUTCMonth()+1);calendarMonth=iso(d).slice(0,7);calendar();};
 from.onchange=()=>{anchor=null;if(from.value){if(!to.value||from.value>to.value)to.value=from.value;calendarMonth=from.value.slice(0,7);calendar();}};
 to.onchange=()=>{anchor=null;if(to.value){if(!from.value||to.value<from.value)from.value=to.value;calendarMonth=to.value.slice(0,7);calendar();}};
 el('.range-apply').onclick=()=>apply('custom',from.value,to.value);
 el('.range-trigger').onclick=open;el('.range-close').onclick=()=>dlg.close();
 caption();return {getRange,updateCaption:caption};
}
