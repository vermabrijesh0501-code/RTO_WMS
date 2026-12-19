export const remarks=['Good','Damage','Open Box','Wrong Product','Short Qty','Others'];
export const normalizeAWB = v=>String(v).trim().toUpperCase();
export const istDate = (date=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
export const formatBatch = b=>`RTO-${String(b.batch_no).padStart(6,'0')}`;
export const statusLabel = s=>({open:'Open',awaiting_pod:'POD pending',closed:'Closed'}[s]||s);
export const esc = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const csvCell=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
export function summarize(batches){return batches.reduce((a,b)=>{a.received+=b.received;a.expected+=b.expected;if(b.status==='open')a.open++;else if(b.status==='awaiting_pod')a.pending++;else if(b.status==='closed')a.closed++;return a},{received:0,expected:0,open:0,pending:0,closed:0});}
export function dayEmail(date,client,batches){const rows=batches.filter(b=>b.client_name===client&&b.receipt_date===date);const grouped=new Map();for(const b of rows) grouped.set(b.courier_name,(grouped.get(b.courier_name)||0)+b.received);const s=summarize(rows);return {subject:`SDH RTO Receipt Report | ${client} | ${date}`,body:`Dear Team,\n\nPlease find below the RTO received at Saidhara Warehouse on ${date}.\n\n${[...grouped].map(([k,v])=>`${k}: ${v} shipments`).join('\n')}\n\nTotal received: ${s.received} shipments\nSigned POD batches: ${s.closed}\nPOD pending / open batches: ${s.pending+s.open}\n\nPlease find the available signed PODs attached.\n\nRegards,\nSaidhara Warehouse Team`};}
