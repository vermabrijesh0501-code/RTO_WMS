import {istDate,remarks} from './core.js';

export function dateRange(mode,today,start,end){
 const shift=n=>{const d=new Date(today+'T12:00:00+05:30');d.setUTCDate(d.getUTCDate()+n);return istDate(d);};
 if(mode==='all')return {start:null,end:null};
 if(mode==='yesterday')return {start:shift(-1),end:shift(-1)};
 if(mode==='thismonth')return {start:today.slice(0,7)+'-01',end:today};
 if(mode==='lastmonth'){const [y,m]=today.split('-').map(Number),iso=d=>d.toISOString().slice(0,10);return {start:iso(new Date(Date.UTC(y,m-2,1))),end:iso(new Date(Date.UTC(y,m-1,0)))};}

 if(mode==='specific')return {start:start||today,end:start||today};
 if(mode==='custom')return {start:start||today,end:end||today};
 const days={last7:7,last30:30,last60:60,last90:90}[mode]||1;
 return {start:shift(1-days),end:today};
}

export function dashboardStats(batches,scans,clients){
 const counts=Object.fromEntries(remarks.map(r=>[r,0]));
 const hours=Array(24).fill(0),accounts=new Map(clients.map(c=>[c.id,{id:c.id,name:c.name,received:0,batches:0}]));
 for(const b of batches){const a=accounts.get(b.client_id)||{id:b.client_id,name:b.client_name,received:0,batches:0};a.received+=b.received;a.batches++;accounts.set(b.client_id,a);}
 const hourFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'});
 for(const r of scans){counts[remarks.includes(r.remark)?r.remark:'Others']++;const h=Number(hourFormat.format(new Date(r.scanned_at)));hours[h]++;}
 const couriers=new Map();for(const b of batches){const id=b.courier_id||b.courier_name;const c=couriers.get(id)||{name:b.courier_name,received:0,batches:0};c.received+=b.received;c.batches++;couriers.set(id,c);}
 const received=batches.reduce((n,b)=>n+b.received,0);
 return {counts,hours,couriers:[...couriers.values()].sort((a,b)=>b.received-a.received||a.name.localeCompare(b.name)),accounts:[...accounts.values()].sort((a,b)=>b.received-a.received||a.name.localeCompare(b.name)),received,goodPct:scans.length?Math.round(counts.Good/scans.length*100):null};
}

// Translate compact grouped database results without downloading individual AWBs.
export function decodeDashboard(data){
 if(!data?.summary||!Array.isArray(data.qc_hours)||!Array.isArray(data.recent))throw Error('Dashboard data unavailable');
 const counts=Object.fromEntries(remarks.map(r=>[r,0])),hours=Array(24).fill(0);
 let total=0;
 for(const q of data.qc_hours){const n=Number(q.n)||0;counts[remarks.includes(q.remark)?q.remark:'Others']+=n;const hour=Number(q.hour);if(Number.isInteger(hour)&&hour>=0&&hour<24)hours[hour]+=n;total+=n;}
 const summary=data.summary;
 const stats={counts,hours,accounts:data.accounts||[],couriers:data.couriers||[],received:Number(summary.received)||0,goodPct:total?Math.round(counts.Good/total*100):null};
 return {summary,stats,batches:data.recent};
}
