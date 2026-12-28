export const remarks=['Good','Damage','Open Box','Damage Box','Wrong Product','Other Brand','Short Qty','Others'];
export const normalizeAWB = v=>String(v).trim().toUpperCase();
export const istDate = (date=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
export const formatBatch = b=>`RTO-${String(b.batch_no).padStart(6,'0')}`;
export const statusLabel = s=>({open:'Open',awaiting_pod:'Ready to close',closed:'Closed'}[s]||s);
export const esc = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const csvCell=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
export function summarize(batches){return batches.reduce((a,b)=>{a.received+=b.received;if(b.status==='open')a.open++;else if(b.status==='awaiting_pod')a.pending++;else if(b.status==='closed')a.closed++;return a},{received:0,open:0,pending:0,closed:0});}
export function dayEmail(date,client,batches){const rows=batches.filter(b=>b.client_name===client&&b.receipt_date===date);const grouped=new Map();for(const b of rows) grouped.set(b.courier_name,(grouped.get(b.courier_name)||0)+b.received);const s=summarize(rows);return {subject:`SDH RTO Receipt Report | ${client} | ${date}`,body:`Dear Team,\n\nPlease find below the RTO received at Saidhara Warehouse on ${date}.\n\n${[...grouped].map(([k,v])=>`${k}: ${v} shipments`).join('\n')}\n\nTotal received: ${s.received} shipments\nClosed batches: ${s.closed}\nOpen / ready to close batches: ${s.pending+s.open}\n\nPlease find the available POD reports attached.\n\nRegards,\nSaidhara Warehouse Team`};}

export const dockNumbers=['4','5','7','8','9','10'];
export const normalizeVehicle=v=>String(v??'').trim().toUpperCase().replace(/[\s-]/g,'');
export function validVehicle(v){
 const raw=String(v??'').trim();
 return raw===''||(/^[A-Za-z0-9\s-]+$/.test(raw)&&/^[A-Z]{2}[0-9]{2}[A-Z]{1,2}[0-9]{4}$/.test(normalizeVehicle(raw)));
}

export function latestCourierVehicle(batches,courierId,date){
 let latest=null;
 for(const b of batches){
  if(b.courier_id!==courierId||b.receipt_date!==date||b.status==='deleted'||!b.vehicle||!validVehicle(b.vehicle)||!normalizeVehicle(b.vehicle))continue;
  if(!latest||Number(b.batch_no)>Number(latest.batch_no))latest=b;
 }
 return latest?normalizeVehicle(latest.vehicle):'';
}

// Only active client master records are eligible for operational selection.
export const activeClients=masters=>masters.filter(m=>m.kind==='client'&&m.active===true);
