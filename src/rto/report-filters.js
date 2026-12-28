import {remarks} from './core.js';
export function reportSelection(mode,start,end,dates,client='',courier='',status=''){
 const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
 const chosen=mode==='multiple'?[...new Set(dates)].sort():null;
 if(chosen&&(!chosen.length||chosen.length>31||!chosen.every(valid)))throw Error('Choose 1–31 individual dates.');
 if(chosen){start=chosen[0];end=chosen.at(-1);}else if(mode==='single')end=start;
 if(!valid(start)||!valid(end)||start>end)throw Error('Choose a valid date range.');
 if((Date.parse(end)-Date.parse(start))/86400000>89)throw Error('Choose dates within a 90-day period.');
 return {start,end,dates:chosen,client,courier,status};
}
export function reportGroups(rows,qc){
 const blank=()=>({received:0,batches:0,open:0,pending:0,closed:0,conditions:Object.fromEntries(remarks.map(r=>[r,0]))});
 const total=blank(),maps={date:new Map(),account:new Map(),courier:new Map(),accountDate:new Map(),courierDate:new Map()};
 const add=(g,b)=>{g.received+=Number(b.received)||0;g.batches++;if(b.status==='open')g.open++;if(b.status==='awaiting_pod')g.pending++;if(b.status==='closed')g.closed++;for(const [r,n] of Object.entries(qc[b.id]||{}))g.conditions[remarks.includes(r)?r:'Others']+=Number(n)||0;};
 for(const b of rows){add(total,b);for(const [key,id,label] of [['date',b.receipt_date,b.receipt_date],['account',b.client_id,b.client_name],['courier',b.courier_id,b.courier_name],['accountDate',b.receipt_date+'|'+b.client_id,b.receipt_date+' · '+b.client_name],['courierDate',b.receipt_date+'|'+b.courier_id,b.receipt_date+' · '+b.courier_name]]){let g=maps[key].get(id);if(!g){g={label,...blank()};maps[key].set(id,g);}add(g,b);}}
 return {total,...Object.fromEntries(Object.entries(maps).map(([key,map])=>[key,[...map.values()].sort((a,b)=>key.toLowerCase().includes('date')?a.label.localeCompare(b.label):b.received-a.received||a.label.localeCompare(b.label))]))};
}
