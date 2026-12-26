import {zipSync,strToU8} from 'fflate';
import {formatBatch,statusLabel} from './core.js';
import {emailAddresses} from './gmail.js';
export const XLSX_TYPE='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const timeFmt=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'short',timeStyle:'medium'});
const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const col=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mainNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
function sheet(rows,widths){
 return declaration+'<worksheet xmlns="'+mainNS+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>typeof v==='number'&&Number.isFinite(v)?'<c r="'+col(c)+(r+1)+'"'+(r===0?' s="1"':'')+'><v>'+v+'</v></c>':'<c r="'+col(c)+(r+1)+'" t="inlineStr"'+(r===0?' s="1"':'')+'><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData><autoFilter ref="A1:'+col(widths.length-1)+Math.max(1,rows.length)+'"/></worksheet>';
}
export function reportRows(date,rows){
 const groups=new Map();
 for(const r of rows){const key=JSON.stringify([r.client_id,r.courier_name]);const g=groups.get(key)||{client:r.client_name,courier:r.courier_name,count:0};g.count++;groups.set(key,g);}
 const summary=[['Scan date (IST)','Client','Courier','Received'],...[...groups.values()].map(g=>[date,g.client,g.courier,g.count]),[date,'TOTAL','',rows.length]];
 const detail=[['Scan date (IST)','Client','Courier','Dock No.','Batch','AWB','Condition','Operator','Scan time (IST)','Batch status','Batch receipt date'],...rows.map(r=>[date,r.client_name,r.courier_name,r.dock_no||'',formatBatch(r),String(r.awb),r.remark,r.operator_name,timeFmt.format(new Date(r.scanned_at)),statusLabel(r.status),r.receipt_date])];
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
export function senderAddress(value){const from=emailAddresses(value,true);if(from.includes(','))throw Error('Exactly one From address is required.');return from.toLowerCase();}
export function mailPlan(date,rows,masters,selected=null){
 const byClient=new Map();for(const r of rows){if(!byClient.has(r.client_id))byClient.set(r.client_id,[]);byClient.get(r.client_id).push(r);}
 return [...byClient.entries()].filter(([id])=>!selected||selected.includes(id)).map(([id,clientRows])=>{
  const m=masters.find(m=>m.id===id&&m.kind==='client');const name=m?.name||clientRows[0].client_name;
  const groups=reportRows(date,clientRows).groups;
  const plan={id,name,rows:clientRows,subject:`SDH RTO Daily Report | ${name} | ${date} | ${clientRows.length} AWBs`,body:`Dear Team,\n\nRTO shipments scanned at Saidhara Warehouse on ${date} (IST):\n\n${groups.map(g=>g.courier+': '+g.count+' shipments').join('\n')}\n\nTotal received: ${clientRows.length} shipments\n\nPlease find the Excel report with the complete AWB details attached.\n\nRegards,\nSaidhara Warehouse Team`};
  try{plan.from=senderAddress(m?.from_email);plan.to=emailAddresses(m?.email,true);plan.cc=emailAddresses(m?.cc);}catch(e){plan.error='Set valid From, To and CC in Notification Master.';}
  return plan;
 });
}
