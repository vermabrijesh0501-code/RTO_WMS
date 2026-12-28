import {zipSync,strToU8} from 'fflate';
import {formatBatch,statusLabel,esc} from './core.js';
import {emailAddresses} from './gmail.js';
export const XLSX_TYPE='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const scanDateFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFmt=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'short',timeStyle:'medium'});
const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const col=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mainNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
function sheet(rows,widths){
 return declaration+'<worksheet xmlns="'+mainNS+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>typeof v==='number'&&Number.isFinite(v)?'<c r="'+col(c)+(r+1)+'"'+(r===0?' s="1"':'')+'><v>'+v+'</v></c>':'<c r="'+col(c)+(r+1)+'" t="inlineStr"'+(r===0?' s="1"':'')+'><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData><autoFilter ref="A1:'+col(widths.length-1)+Math.max(1,rows.length)+'"/></worksheet>';
}
export function reportRows(date,rows){
 const groups=new Map(),dated=rows.map(r=>({row:r,scanDate:r.scan_date||scanDateFmt.format(new Date(r.scanned_at))}));
 for(const {row:r,scanDate} of dated){const key=JSON.stringify([scanDate,r.client_id,r.courier_name]);const g=groups.get(key)||{date:scanDate,client:r.client_name,courier:r.courier_name,count:0};g.count++;groups.set(key,g);}
 const summary=[['Scan date (IST)','Client','Courier','Received'],...[...groups.values()].map(g=>[g.date,g.client,g.courier,g.count]),[date,'TOTAL','',rows.length]];
 const detail=[['Scan date (IST)','Client','Courier','Dock No.','Batch','AWB','Condition','Operator','Scan time (IST)','Batch status','Batch receipt date'],...dated.map(({row:r,scanDate})=>[scanDate,r.client_name,r.courier_name,r.dock_no||'',formatBatch(r),String(r.awb),r.remark,r.operator_name,timeFmt.format(new Date(r.scanned_at)),statusLabel(r.status),r.receipt_date])];
 return {summary,detail,groups:[...groups.values()]};
}
export function reportWorkbook(date,rows){
 const {summary,detail}=reportRows(date,rows);
 const files={
 '[Content_Types].xml':declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 '_rels/.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml':declaration+'<workbook xmlns="'+mainNS+'" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="AWB Detail" sheetId="2" r:id="rId2"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
 'xl/styles.xml':declaration+'<styleSheet xmlns="'+mainNS+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
 'xl/worksheets/sheet1.xml':sheet(summary,[19,32,27,15]),
 'xl/worksheets/sheet2.xml':sheet(detail,[19,32,24,14,19,30,20,23,25,20,20])
 };
 return new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,strToU8(v)])),{level:6})],{type:XLSX_TYPE});
}

// Fetch only known daily authorized reports; preserve each AWB's actual IST date.
// Three requests at a time avoids flooding Supabase for a multi-day email.
export async function collectMailRows(range,fetchDay,clientId=null,onProgress=()=>{}){
 const start=Date.parse(range.start+'T00:00:00Z'),end=Date.parse(range.end+'T00:00:00Z');
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||(end-start)/86400000>89)throw Error('Choose a valid mail date range of up to 90 days.');
 const days=Array.from({length:(end-start)/86400000+1},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
 const rows=[];let completed=0;
 for(let i=0;i<days.length;i+=3){
  const results=await Promise.all(days.slice(i,i+3).map(async d=>{const data=await fetchDay(d);if(!Array.isArray(data))throw Error('Scan report access denied for '+d);return data.filter(r=>!clientId||r.client_id===clientId).map(r=>({...r,scan_date:d}));}));
  for(const result of results)rows.push(...result);
  completed+=results.length;onProgress(completed,days.length);
 }
 return rows;
}

export function senderAddress(value){const from=emailAddresses(value,true);if(from.includes(','))throw Error('Exactly one From address is required.');return from.toLowerCase();}
export function mailPlan(date,rows,masters,selected=null){
 const byClient=new Map();for(const r of rows){if(!byClient.has(r.client_id))byClient.set(r.client_id,[]);byClient.get(r.client_id).push(r);}
 return [...byClient.entries()].filter(([id])=>!selected||selected.includes(id)).map(([id,clientRows])=>{
  const m=masters.find(m=>m.id===id&&m.kind==='client');const name=m?.name||clientRows[0].client_name;
  const plan={id,name,date,rows:clientRows,subject:`SDH RTO ${date.includes(' to ')?'Period':'Daily'} Report | ${name} | ${date} | ${clientRows.length} AWBs`,intro:'Dear Team,\n\nPlease find below the RTO shipment receipt summary for Saidhara Warehouse.',closing:'Please find the complete AWB details attached in Excel.\n\nRegards,\nSaidhara Warehouse Team',to:m?.email||'',cc:m?.cc||''};
  try{plan.from=senderAddress(m?.from_email);}catch(e){plan.error='Set a valid From Gmail in Notification Master.';}
  try{plan.to=emailAddresses(plan.to,true);plan.cc=emailAddresses(plan.cc);}catch(e){plan.error=plan.error||'Check To/CC email addresses.';}
  Object.assign(plan,clientMailContent(plan));
  return plan;
 });
}

// This structured summary is derived from the same AWBs as the attachment and cannot be edited.
export function clientMailContent(p){
 const count=p.rows.length,damage=p.rows.filter(r=>String(r.remark??'').trim().toLowerCase()==='damage').length,open=p.rows.filter(r=>String(r.remark??'').trim().toLowerCase()==='open box').length,damageBox=p.rows.filter(r=>String(r.remark??'').trim().toLowerCase()==='damage box').length;
 const labels=['Sr No','Account Name','Total Count','Damage Count','Open Box Count','Damage Box Count'],values=[1,p.name,count,damage,open,damageBox];
 const heading='RTO & Return Report';
 const verification='The product condition recorded above is subject to verification. The actual product condition will be shared once the RTO is marked closed in the system.';
 const tableBorder='border:1px solid #94a3b8;padding:8px;vertical-align:middle;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;';
 const rows=[values,['','Grand Total',count,damage,open,damageBox]];
 const table='<table cellpadding="0" cellspacing="0" border="1" style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;font-size:13px;"><thead><tr>'+labels.map((label,i)=>'<th scope="col" bgcolor="#1e3a5f" style="'+tableBorder+'background-color:#1e3a5f;color:#ffffff;text-align:'+(i===1?'left':'center')+';">'+esc(label)+'</th>').join('')+'</tr></thead><tbody>'+rows.map((row,j)=>'<tr>'+row.map((val,i)=>'<td bgcolor="'+(j?'#dbeafe':'#ffffff')+'" style="'+tableBorder+'background-color:'+(j?'#dbeafe':'#ffffff')+';color:#172033;text-align:'+(i===1?'left':'center')+';'+(j?'font-weight:bold;':'')+'">'+esc(val)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
 const multiline=s=>esc(s).replace(/\r?\n/g,'<br>');
 const body=[p.intro,'',heading+' | '+p.date,labels.join(' | '),values.join(' | '),rows[1].join(' | '),'','Subject to Verification: '+verification,'',p.closing].join('\n');
 const html='<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#172033;background:#ffffff;padding:12px;max-width:700px;"><p>'+multiline(p.intro)+'</p><div style="background:#1e3a5f;color:#ffffff;padding:12px 14px;"><h2 style="font-size:18px;margin:0 0 4px;color:#ffffff;">'+heading+'</h2><strong>'+ (p.date.includes(' to ')?'Period:':'Date:')+'</strong> '+esc(p.date)+' &nbsp;|&nbsp; <strong>Warehouse:</strong> Saidhara</div>'+table+'<p style="font-size:12px;color:#475569;"><strong>Subject to Verification:</strong> '+esc(verification)+'</p><p>'+multiline(p.closing)+'</p></div>';
 return {body,html,count,damage,open,damageBox};
}
export function validateClientMail(p){
 const to=emailAddresses(p.to,true),cc=emailAddresses(p.cc),from=senderAddress(p.from);
 const subject=String(p.subject||'').trim();
 if(!subject||subject.length>300||/[\r\n]/.test(subject))throw Error('Enter a subject of 1–300 characters without line breaks.');
 return {from,to,cc,subject};
}
