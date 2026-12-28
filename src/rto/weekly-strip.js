import {istDate} from './core.js';
const fmt=new Intl.NumberFormat('en-IN');
const dateFmt=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const weekday=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'});
const dateObj=d=>new Date(d+'T00:00:00Z');
const iso=d=>d.toISOString().slice(0,10);
export function weekRanges(month){
 const [y,m]=month.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate();
 return Array.from({length:Math.ceil(last/7)},(_,i)=>{
  const start=i*7+1,end=Math.min(start+6,last);
  const dates=Array.from({length:end-start+1},(_,j)=>month+'-'+String(start+j).padStart(2,'0'));
  return {number:i+1,start:dates[0],end:dates.at(-1),dates};
 });
}
export function stripStats(dates,counts,selected){
 const days=dates.map(date=>({date,count:Math.max(0,Number(counts[date])||0),selected:selected.has(date)}));
 const peak=days.reduce((best,d,i)=>d.count>(days[best]?.count||0)?i:best,-1);
 const prev=peak>0?days[peak-1].count:0;
 return {days,total:days.reduce((n,d)=>n+(d.selected?d.count:0),0),peak,peakPct:prev>0?Math.round((days[peak].count-prev)/prev*100):null};
}
function niceMax(n){const base=10**Math.floor(Math.log10(Math.max(n,4)/4));return Math.max(4,Math.ceil(n/(4*base))*4*base);}
export function mountWeeklyStrip(host,fetchCounts,today=istDate()){
 const months=Array.from({length:13},(_,i)=>iso(new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-1-i,1))).slice(0,7));
 const ranges=months.flatMap(weekRanges),current=ranges.find(r=>r.start<=today&&r.end>=today);
 let range=current,selected=new Set(current.dates.filter(d=>d<=today)),counts=null,lastFetch=0,request=0,busy=false;
 host.innerHTML='<h2 class="weekly-title"></h2><div class="weekly-controls"><label class="weekly-week"><span>Week Selection:</span><select aria-label="Week selection"></select></label><details class="weekly-date"><summary></summary><div class="weekly-options"><div class="weekly-option-actions"><button type="button" data-all>Select all</button><button type="button" data-clear>Clear</button></div><div class="weekly-checks"></div></div></details><span class="weekly-total" aria-live="polite"></span></div><div class="weekly-chart" aria-live="polite"></div><div class="weekly-legend"><span><i></i> Regular Days</span><span><i></i> Selected Days</span></div>';
 const el=s=>host.querySelector(s),select=el('select'),chart=el('.weekly-chart');
 for(const month of months){const group=document.createElement('optgroup');group.label=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(dateObj(month+'-01'));for(const r of ranges.filter(x=>x.start.startsWith(month))){const opt=document.createElement('option');opt.value=r.start;opt.textContent='Week '+r.number+' ('+Number(r.start.slice(8))+'–'+dateFmt.format(dateObj(r.end))+' '+r.start.slice(0,4)+')';group.append(opt);}select.append(group);}
 select.value=current.start;
 function drawControls(){
  el('.weekly-title').textContent='Day-wise Return Scan Strip (Week '+range.number+')';
  const chosen=range.dates.filter(d=>selected.has(d));
  el('summary').textContent='Selected Dates: '+(chosen.length?chosen.map(d=>Number(d.slice(8))).join(', ')+' '+dateFmt.format(dateObj(range.start)).split(' ').at(-1)+' ('+chosen.length+' selected)':'None');
  el('.weekly-checks').innerHTML=range.dates.map(d=>'<label><input type="checkbox" value="'+d+'" '+(selected.has(d)?'checked':'')+'> '+dateFmt.format(dateObj(d))+' ('+weekday.format(dateObj(d))+')</label>').join('');
  el('.weekly-checks').onchange=e=>{if(e.target.matches('input')){const d=e.target.value;e.target.checked?selected.add(d):selected.delete(d);draw();el('.weekly-checks').querySelector('[value="'+d+'"]')?.focus();}};
 }
 function draw(){
  drawControls();
  if(!counts){el('.weekly-total').textContent='Selected Days Total: —';chart.innerHTML='<div class="weekly-message">Loading daily scan counts…</div>';return;}
  const {days,total,peak,peakPct}=stripStats(range.dates,counts,selected),max=niceMax(Math.max(...days.map(d=>d.count)));
  el('.weekly-total').textContent='Selected Days Total: '+fmt.format(total)+' units';
  chart.innerHTML='<div class="weekly-plot"><div class="weekly-axis">'+[4,3,2,1,0].map(n=>'<span>'+fmt.format(Math.round(max*n/4))+'</span>').join('')+'</div><div class="weekly-bars" style="--day-count:'+days.length+'"><div class="weekly-grid">'+Array(5).fill('<i></i>').join('')+'</div>'+days.map((d,i)=>'<button class="weekly-day '+(d.selected?'highlight':'')+'" type="button" data-date="'+d.date+'" aria-pressed="'+d.selected+'" aria-label="'+dateFmt.format(dateObj(d.date))+': '+fmt.format(d.count)+' scans" title="'+dateFmt.format(dateObj(d.date))+': '+fmt.format(d.count)+' scans"><div class="weekly-bar-slot"><div class="weekly-bar" style="--bar-height:'+d.count/max*100+'%"><div class="weekly-value">'+(i===peak&&peakPct>0?'<span class="weekly-peak" title="Increase compared with previous day">+'+peakPct+'% Peak</span>':'')+fmt.format(d.count)+'</div></div></div><span class="weekly-day-label">'+dateFmt.format(dateObj(d.date))+' ('+weekday.format(dateObj(d.date))+')</span></button>').join('')+'</div></div>';
  chart.querySelectorAll('button').forEach(b=>b.onclick=()=>{const d=b.dataset.date;selected.has(d)?selected.delete(d):selected.add(d);draw();chart.querySelector('[data-date="'+d+'"]')?.focus();});
 }
 async function refresh(force=false){
  if(!host.isConnected||(!force&&(busy||Date.now()-lastFetch<30000)))return;
  const ticket=++request;busy=true;
  try{const rows=await fetchCounts(range.start,range.end);if(ticket!==request||!host.isConnected)return;if(!Array.isArray(rows))throw Error('Scan counts unavailable');counts=Object.fromEntries(rows.map(r=>[r.scan_date,Number(r.scan_count)]));draw();lastFetch=Date.now();}
  catch{if(ticket!==request||!host.isConnected)return;el('.weekly-total').textContent=counts?'Selected Days Total: last synced':'Selected Days Total: —';if(!counts)chart.innerHTML='<div class="weekly-message">Daily scan counts unavailable. Use Refresh to retry.</div>';lastFetch=Date.now();}
  finally{if(ticket===request)busy=false;}
 }
 select.onchange=()=>{range=ranges.find(r=>r.start===select.value);selected=new Set(range.dates.filter(d=>d<=istDate()));counts=null;draw();refresh(true);};
 el('[data-all]').onclick=()=>{selected=new Set(range.dates);draw();};
 el('[data-clear]').onclick=()=>{selected.clear();draw();};
 el('details').onkeydown=e=>{if(e.key==='Escape'){el('details').open=false;el('summary').focus();}};
 draw();refresh(true);return {refresh};
}
