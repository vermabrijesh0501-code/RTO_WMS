import {formatBatch,istDate} from './core.js';

const declaration='This is to confirm that this Proof of Delivery (POD) should be treated as the final handover form for the shipments listed above. Both the courier representative and the receiving warehouse acknowledge the recorded count and physical condition at the time of handover. Any subsequent discrepancy, damage, or claim regarding items not documented on this form shall not be entertained after sign-off.';
export async function createPOD(batch,rows){
 const {jsPDF}=await import('jspdf');
 const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true});
 const m=14,w=182,bottom=283,navy='#1e3a5f',blue='#3b82f6',border='#cbd5e1',dark='#172b40',gray='#f8fafc';
 const date=(batch.frozen_at?istDate(new Date(batch.frozen_at)):batch.receipt_date||istDate()).split('-').reverse().join('-');
 const facility=batch.facility||'Saidhara Warehouse', rep=batch.representative||'';
 let y=m;
 const font=(size=9,style='normal',color=dark,family='helvetica')=>{pdf.setFont(family,style);pdf.setFontSize(size);pdf.setTextColor(color);};
 const box=(x,t,width,height,fill='#ffffff',stroke=border)=>{pdf.setFillColor(fill);pdf.setDrawColor(stroke);pdf.setLineWidth(.25);pdf.rect(x,t,width,height,'FD');};
 const lines=(value,width)=>pdf.splitTextToSize(String(value??''),width);
 const title=label=>{font(11,'bold',navy);pdf.text(label,m,y+4);y+=6;};
 function banner(){
  font(12,'bold','#ffffff');
  const ts=lines(batch.client_name+' – '+batch.courier_name+' – RTO & Return Report',w-65);
  const height=Math.max(18,ts.length*4.5+7);
  pdf.setFillColor(navy);pdf.rect(m,y,w,height,'F');
  pdf.text(ts,m+4,y+5.5,{lineHeightFactor:1.1});font(9,'bold','#ffffff');pdf.text('Emiza Supply Chain',m+w-4,y+6,{align:'right'});font(8.5,'normal','#ffffff');pdf.text('Date: '+date,m+w-4,y+11,{align:'right'});y+=height+3;
 }
 function tableHeader(){
  const widths=[16,85,39,42];
  pdf.setFillColor(navy);pdf.rect(m,y,w,6,'F');font(8.5,'bold','#ffffff');
  pdf.text('Sr.',m+widths[0]/2,y+4.2,{align:'center'});pdf.text('AWB Number',m+widths[0]+3,y+4.2);pdf.text('Courier',m+widths[0]+widths[1]+widths[2]/2,y+4.2,{align:'center'});pdf.text('Status',m+w-widths[3]/2,y+4.2,{align:'center'});y+=6;
 }
 function newPage(){pdf.addPage();y=m;}
 banner();
 const counts=[rows.length,rows.filter(r=>r.remark==='Damage').length,rows.filter(r=>r.remark==='Open Box').length,rows.filter(r=>r.remark==='Other Brand').length];
 const labels=['Physically Received','Damage Count','Open Box','Other Brand'],gap=2,cw=(w-3*gap)/4;
 labels.forEach((label,i)=>{const x=m+i*(cw+gap),warn=i===1;box(x,y,cw,14,warn?'#fffbeb':gray,warn?'#b45309':border);font(8,'bold',warn?'#b45309':navy);pdf.text(label,x+cw/2,y+4.5,{align:'center'});font(13,'bold',warn?'#b45309':navy);pdf.text(String(counts[i]),x+cw/2,y+10.8,{align:'center'});});y+=17;
 title('1. Shipment & Handover Details');
 const detailRows=[['Document Ref',formatBatch(batch),'Handover Date',date,'Facility',facility+(batch.dock_no?'\nDock No.: '+batch.dock_no:'')],['Client Name',batch.client_name,'Courier Partner',batch.courier_name,'Courier Rep.',rep]];
 const widths=[29,32,30,29,23,39];
 detailRows.forEach(row=>{const cells=row.map((v,i)=>{font(8,i%2?'normal':'bold');return lines(v,widths[i]-5);});const h=Math.max(8,Math.max(...cells.map(c=>c.length))*3.5+3);let x=m;cells.forEach((c,i)=>{box(x,y,widths[i],h,i%2?'#ffffff':gray);font(8,i%2?'normal':'bold',i%2?dark:navy);pdf.text(c,x+2.5,y+4.3);x+=widths[i];});y+=h;});y+=3;
 title('2. Received AWB List');tableHeader();
 rows.forEach((row,i)=>{
  const [a,b,c,d]=[16,85,39,42];
  font(8.2,'bold',dark,'courier');const awb=lines(row.awb,b-5);
  font(8);const courier=lines(row.courier_name||batch.courier_name,c-4);
  const good=row.remark==='Good',damage=row.remark==='Damage',label=row.remark||'—';
  font(8,'bold');const status=lines(label,d-9);
  const h=Math.max(5.8,Math.max(awb.length,courier.length,status.length)*3.4+2);
  if(y+h>bottom){newPage();title('2. Received AWB List (continued)');tableHeader();}
  box(m,y,w,h,i%2?gray:'#ffffff');font(8);pdf.text(String(i+1),m+a/2,y+h/2+1,{align:'center'});
  font(8.2,'bold',dark,'courier');pdf.text(awb,m+a+2.5,y+3.8);
  font(8);pdf.text(courier,m+a+b+c/2,y+3.8,{align:'center'});
  font(8,'bold',good?'#065f46':damage?'#b45309':navy);
  const pill=Math.min(d-4,Math.max(...status.map(v=>pdf.getTextWidth(v)))+7),ph=Math.max(4.5,status.length*3.4+1);
  pdf.setFillColor(good?'#ecfdf5':damage?'#fffbeb':'#e2e8f0');pdf.roundedRect(m+a+b+c+(d-pill)/2,y+(h-ph)/2,pill,ph,2,2,'F');pdf.text(status,m+w-d/2,y+(h-ph)/2+3.2,{align:'center'});y+=h;
 });
 font(8.6);const decl=lines(declaration,w-10),dh=decl.length*3.6+9;
 const signWidth=(w-4)/2;
 font(8,'bold',navy);const headings=['HANDED OVER BY (COURIER REPRESENTATIVE)','RECEIVED / VERIFIED BY (WAREHOUSE)'].map(v=>lines(v,signWidth-8));
 font(8);const leftInfo=lines('Name: '+rep+' | Courier: '+batch.courier_name,signWidth-8),rightInfo=lines('Facility: '+facility+' | Date: _______________',signWidth-8);
 const headHeight=Math.max(...headings.map(v=>v.length))*3.5+4,signHeight=headHeight+15+Math.max(leftInfo.length,rightInfo.length)*3.6+9;
 if(y+3+dh+3+6+signHeight>bottom)newPage();else y+=3;
 box(m,y,w,dh,'#f5f9ff',border);pdf.setFillColor(blue);pdf.rect(m,y,1.2,dh,'F');font(9,'bold',navy);pdf.text('DECLARATION NOTE',m+5,y+5);font(8.6);pdf.text(decl,m+5,y+8,{lineHeightFactor:1.15});y+=dh+3;
 title('3. Sign-Off & Verification');
 for(let i=0;i<2;i++){const x=m+i*(signWidth+4);box(x,y,signWidth,signHeight);font(8,'bold',navy);pdf.text(headings[i],x+4,y+4.5);const sy=y+headHeight;
  pdf.setDrawColor(border);pdf.line(x+4,sy+13,x+signWidth-4,sy+13);
  font(8);const iy=sy+17;if(i===0){pdf.text(leftInfo,x+4,iy);pdf.text('Date: '+date,x+4,iy+leftInfo.length*3.6+1);}else{pdf.text('Name: ______________________________',x+4,iy);pdf.text(rightInfo,x+4,iy+4);}
 }
 return pdf.output('blob');
}
