import {zipSync,strToU8,unzipSync,strFromU8} from 'fflate';
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const col=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
const ist=v=>{if(!v)return '';const d=new Date(v);return Number.isFinite(+d)?new Date(+d+19800000).toISOString().replace('T',' ').slice(0,19):'';};
const batchNo=b=>'RTO-'+String(b.batch_no??'').padStart(6,'0');
function sheet(rows,widths){
 const header=rows[0].length;
 return declaration+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>typeof v==='number'&&Number.isFinite(v)?'<c r="'+col(c)+(r+1)+'"'+(r===0?' s="1"':'')+'><v>'+v+'</v></c>':'<c r="'+col(c)+(r+1)+'" t="inlineStr"'+(r===0?' s="1"':'')+'><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData><autoFilter ref="A1:'+col(header-1)+rows.length+'"/></worksheet>';
}
export function backupWorkbook(run,scans,batches,masters,volume,totalVolumes){
 const map=new Map(batches.map(b=>[b.id,b])),groups=new Map();let confirmed=0,voided=0,deleted=0;
 const detail=[['Scan Date IST','Scan Time IST','AWB Number','Batch No.','Account Name','Courier','Dock','Vehicle','Condition','Scan Validity','Batch Status','Operator','Receipt Date','Voided Time IST','Void Reason','Scan ID']];
 for(const s of scans){
  const b=map.get(s.batch_id);if(!b)throw Error('Snapshot has a scan without its batch');
  const ts=ist(s.scanned_at),valid=s.voided_at?'Voided':b.status==='deleted'?'Deleted batch':'Confirmed';
  if(valid==='Confirmed'){
   confirmed++;const key=JSON.stringify([ts.slice(0,10),b.client_id,b.courier_id]);let g=groups.get(key);if(!g){g=[ts.slice(0,10),b.client_name,b.courier_name,0,0,0,0,0,0];groups.set(key,g);}g[3]++;const r=String(s.remark||'').toLowerCase();if(r==='good')g[4]++;else if(r==='damage')g[5]++;else if(r==='open box')g[6]++;else if(r==='damage box')g[7]++;else g[8]++;
  }else if(valid==='Voided')voided++;else deleted++;
  detail.push([ts.slice(0,10),ts.slice(11),String(s.awb??''),batchNo(b),b.client_name,b.courier_name,b.dock_no||'',b.vehicle||'',s.remark,valid,b.status,s.operator_name,b.receipt_date,ist(s.voided_at),s.void_reason||'',s.id]);
 }
 const summary=[['Scan Date IST','Account Name','Courier','Confirmed','Good','Damage','Open Box','Damage Box','Other Conditions'],...[...groups.values()].sort((a,b)=>String(a[0]).localeCompare(String(b[0]))||String(a[1]).localeCompare(String(b[1]))||String(a[2]).localeCompare(String(b[2])))];
 summary.push(['TOTAL CONFIRMED','','',confirmed,...[4,5,6,7,8].map(i=>[...groups.values()].reduce((n,g)=>n+g[i],0))],['Snapshot IST',ist(run.snapshot_at),'Volume '+volume+' / '+totalVolumes],['All AWB rows in this volume','','',scans.length],['Voided scan rows','','',voided],['Remaining deleted-batch rows','','',deleted],['Full snapshot AWB rows','','',Number(run.counts['public.rto_lite_scans'])]);
 const batchRows=[['Batch No.','Receipt Date','Account Name','Courier','Dock','Vehicle','Received','Batch Status','Created IST','Closed IST','Batch ID'],...batches.map(b=>[batchNo(b),b.receipt_date,b.client_name,b.courier_name,b.dock_no||'',b.vehicle||'',Number(b.received||0),b.status,ist(b.created_at),ist(b.closed_at),b.id])];
 const masterRows=kind=>[['Code','Name','Category','Status','Email','Contact','CC','From Email','Master ID'],...masters.filter(m=>m.kind===kind).map(m=>[m.code,m.name,m.category,m.on_hold?'On Hold':m.active?'Active':'Inactive',m.email,m.contact,m.cc,m.from_email,m.id])];
 const tabs=[['Dashboard',summary,[24,36,24,16,14,14,14,16,20]],['AWB Master',detail,[19,18,32,18,36,23,10,18,20,20,18,24,19,24,36,38]],['Batch Master',batchRows,[18,19,36,23,10,18,14,18,24,24,38]],['Client Master',masterRows('client'),[18,36,30,16,36,24,36,36,38]],['Courier Master',masterRows('courier'),[18,36,30,16,36,24,36,36,38]],['Condition Master',masterRows('condition'),[18,36,30,16,36,24,36,36,38]],['Warehouse Master',masterRows('warehouse'),[18,36,30,16,36,24,36,36,38]]];
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
 const files={
 '[Content_Types].xml':declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+tabs.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
 '_rels/.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml':declaration+'<workbook xmlns="'+ns+'" xmlns:r="'+rel.slice(0,-1)+'"><sheets>'+tabs.map(([name],i)=>'<sheet name="'+xml(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>',
 'xl/_rels/workbook.xml.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+tabs.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId'+(tabs.length+1)+'" Type="'+rel+'styles" Target="styles.xml"/></Relationships>',
 'xl/styles.xml':declaration+'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'};
 tabs.forEach(([_,rows,widths],i)=>files['xl/worksheets/sheet'+(i+1)+'.xml']=sheet(rows,widths));
 return {bytes:zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,strToU8(v)])),{level:1}),expected:tabs.map(([name,rows])=>({name,rows:rows.length})),confirmed};
}
// Verify the native spreadsheet's Excel re-export has every expected tab and populated row.
export function verifyWorkbook(bytes,expected){
 const z=unzipSync(bytes),w=strFromU8(z['xl/workbook.xml']),rels=strFromU8(z['xl/_rels/workbook.xml.rels']);
 const attr=(tag,key)=>tag.match(new RegExp('(?:^|\\s)'+key+'="([^"]*)"'))?.[1];
 const sheets=[...w.matchAll(/<sheet\b[^>]*>/g)].map(x=>({name:attr(x[0],'name'),id:attr(x[0],'r:id')}));
 const targets=new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(x=>[attr(x[0],'Id'),attr(x[0],'Target')]));
 for(const e of expected){const s=sheets.find(x=>x.name===e.name),target=s&&targets.get(s.id);if(!target)throw Error('Missing Google Sheet tab: '+e.name);
  const path=target.startsWith('/')?target.slice(1):'xl/'+target,entry=z[path];if(!entry)throw Error('Missing spreadsheet data');const doc=strFromU8(entry);
  const rows=[...doc.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].filter(x=>/<(?:v|is)(?:\s|>)/.test(x[1])).length;
  if(rows!==e.rows)throw Error('Google Sheet row count mismatch: '+e.name);
 }
 return true;
}
