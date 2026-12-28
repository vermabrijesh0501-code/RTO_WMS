import {istDate} from './core.js';
const fmt=new Intl.NumberFormat('en-IN');
const dateFmt=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const monthFmt=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
const weekday=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'});
const dateObj=d=>new Date(d+'T00:00:00Z');
const iso=d=>d.toISOString().slice(0,10);
const weekName=n=>'Week_'+String(n).padStart(2,'0');
export function weekRanges(month){
 const [y,m]=month.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate(),ranges=[];
 for(let start=1;start<=last;){
  const end=Math.min(last,start+6-new Date(Date.UTC(y,m-1,start)).getUTCDay());
  const dates=Array.from({length:end-start+1},(_,j)=>month+'-'+String(start+j).padStart(2,'0'));
  ranges.push({number:ranges.length+1,start:dates[0],end:dates.at(-1),dates});
  start=end+1;
 }
 return ranges;
}
// Future dates are visible, but not yet included in averages.
export function stripStats(ranges,counts,week,today){
 const dayCount=d=>Math.max(0,Number(counts[d])||0);
 const groups=week?ranges.find(r=>r.number===week).dates.map(d=>({label:dateFmt.format(dateObj(d))+' ('+weekday.format(dateObj(d))+')',dates:[d]})):ranges.map(r=>({label:weekName(r.number),subLabel:Number(r.start.slice(8))+'–'+Number(r.end.slice(8))+' '+dateFmt.format(dateObj(r.start)).split(' ').at(-1),dates:r.dates}));
 const bars=groups.map(g=>({...g,elapsed:g.dates.some(d=>d<=today),count:g.dates.filter(d=>d<=today).reduce((sum,d)=>sum+dayCount(d),0)}));
 const total=bars.reduce((sum,b)=>sum+b.count,0),elapsed=bars.filter(b=>b.elapsed).length;
 const peak=bars.reduce((best,b,i)=>b.count>(bars[best]?.count||0)?i:best,-1),prev=peak>0?bars[peak-1].count:0;
 return {bars,total,average:elapsed?total/elapsed:null,elapsed,peak,peakPct:prev>0?Math.round((bars[peak].count-prev)*100/prev):null};
}
function niceMax(n){const base=10**Math.floor(Math.log10(Math.max(n,4)/4));return Math.max(4,Math.ceil(n/(4*base))*4*base);}
export function mountWeeklyStrip(host,fetchCounts,today=istDate()){
 const months=Array.from({length:13},(_,i)=>iso(new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-1-i,1))).slice(0,7));
 let month=months[0],ranges=weekRanges(month),week=0,counts=null,lastFetch=0,request=0,busy=false;
 host.innerHTML='<h2 class="weekly-title"></h2><div class="weekly-controls"><label class="weekly-week"><span>Month Selection:</span><select class="weekly-month-select" aria-label="Month selection"></select></label><label class="weekly-week"><span>Week Selection:</span><select class="weekly-week-select" aria-label="Week selection"></select></label><span class="weekly-total" aria-live="polite"></span></div><div class="weekly-chart" aria-live="polite"></div><div class="weekly-legend weekly-average" aria-live="polite"></div>';
 const el=s=>host.querySelector(s),monthSelect=el('.weekly-month-select'),weekSelect=el('.weekly-week-select'),chart=el('.weekly-chart');
 for(const m of months){const opt=document.createElement('option');opt.value=m;opt.textContent=monthFmt.format(dateObj(m+'-01'));monthSelect.append(opt);}
 monthSelect.value=month;
 function fillWeeks(){weekSelect.innerHTML='<option value="0">All Weeks</option>';for(const r of ranges){const opt=document.createElement('option');opt.value=r.number;opt.textContent=weekName(r.number)+' ('+Number(r.start.slice(8))+'–'+Number(r.end.slice(8))+')';weekSelect.append(opt);}weekSelect.value=String(week);}
 function draw(){
  el('.weekly-title').textContent=week?'Day-wise Return Scan Strip ('+weekName(week)+')':'Week-wise Return Scan Strip ('+monthFmt.format(dateObj(month+'-01'))+')';
  const avgLabel=week?'Daily Average (This Week)':'Average Weekly Scan Count';
  if(!counts){el('.weekly-total').textContent='Total Scan: —';el('.weekly-average').textContent=avgLabel+': —';chart.innerHTML='<div class="weekly-message">Loading scan counts…</div>';return;}
  const displayToday=istDate(),{bars,total,average,elapsed,peak,peakPct}=stripStats(ranges,counts,week,displayToday),max=niceMax(Math.max(...bars.map(b=>b.count)));
  el('.weekly-total').textContent='Total Scan: '+fmt.format(total)+' units';
  el('.weekly-average').textContent=avgLabel+': '+(average===null?'—':fmt.format(Math.round(average))+' units')+' · '+elapsed+' '+(week?'days':'weeks')+' elapsed';
  chart.innerHTML='<div class="weekly-plot"><div class="weekly-axis">'+[4,3,2,1,0].map(n=>'<span>'+fmt.format(Math.round(max*n/4))+'</span>').join('')+'</div><div class="weekly-bars" style="--day-count:'+bars.length+'"><div class="weekly-grid">'+Array(5).fill('<i></i>').join('')+'</div>'+bars.map((b,i)=>'<div class="weekly-day '+(b.elapsed?'highlight':'future')+'" role="img" aria-label="'+b.label+': '+(b.elapsed?fmt.format(b.count)+' scans':'Upcoming')+'"><div class="weekly-bar-slot"><div class="weekly-bar" style="--bar-height:'+b.count/max*100+'%"><div class="weekly-value">'+(i===peak&&peakPct>0?'<span class="weekly-peak" title="Increase compared with previous '+(week?'day':'week')+'">+'+peakPct+'% Peak</span>':'')+(b.elapsed?fmt.format(b.count):'—')+'</div></div></div><span class="weekly-day-label">'+b.label+(b.subLabel?'<small>'+b.subLabel+'</small>':'')+'</span></div>').join('')+'</div></div>';
 }
 async function refresh(force=false){
  if(!host.isConnected||(!force&&(busy||Date.now()-lastFetch<60000)))return;
  const ticket=++request;busy=true;
  try{const rows=await fetchCounts(ranges[0].start,ranges.at(-1).end);if(ticket!==request||!host.isConnected)return;if(!Array.isArray(rows))throw Error('Scan counts unavailable');counts=Object.fromEntries(rows.map(r=>[r.scan_date,Number(r.scan_count)]));draw();lastFetch=Date.now();}
  catch{if(ticket!==request||!host.isConnected)return;el('.weekly-total').textContent=counts?'Showing last synced counts':'Total Scan: —';if(!counts)chart.innerHTML='<div class="weekly-message">Scan counts unavailable. Use Refresh to retry.</div>';lastFetch=Date.now();}
  finally{if(ticket===request)busy=false;}
 }
 monthSelect.onchange=()=>{month=monthSelect.value;ranges=weekRanges(month);week=0;counts=null;fillWeeks();draw();refresh(true);};
 weekSelect.onchange=()=>{week=Number(weekSelect.value);draw();};
 fillWeeks();draw();refresh(true);return {refresh};
}
