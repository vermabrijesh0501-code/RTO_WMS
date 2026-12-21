import {formatBatch,istDate} from './core.js';

const declaration='This is to confirm that this Proof of Delivery (POD) should be treated as the final handover form for the shipments listed above. Both the courier representative and the receiving warehouse acknowledge the recorded count and physical condition at the time of handover. Any subsequent discrepancy, damage, or claim regarding items not documented on this form shall not be entertained after sign-off.';
export async function createPOD(batch,rows,signature){
 const {jsPDF}=await import('jspdf');
 const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true});
 const m=14,w=182,bottom=283,navy='#1e3a5f',blue='#3b82f6',border='#cbd5e1',dark='#172b40',gray='#f8fafc';
 const date=(batch.frozen_at?istDate(new Date(batch.frozen_at)):batch.receipt_date||istDate()).split('-').reverse().join('-');
 const facility=batch.facility||'Saidhara Warehouse', rep=batch.representative||'';
 let y=m;
 const font=(size=9,style='normal',color=dark,family='helvetica')=>{pdf.setFont(family,style);pdf.setFontSize(size);pdf.setTextColor(color);};
 const box=(x,t,width,height,fill='#ffffff',stroke=border)=>{pdf.setFillColor(fill);pdf.setDrawColor(stroke);pdf.setLineWidth(.25);pdf.rect(x,t,width,height,'FD');};
 const lines=(value,width)=>pdf.splitTextToSize(String(value??''),width);
 const title=label=>{font(11,'bold',navy);pdf.text(label,m,y+4);y+=8;};
 function banner(){
  font(14,'bold','#ffffff');
  const ts=lines(batch.client_name+' – '+batch.courier_name+' – RTO & Return Report',w-10);
  const height=ts.length*5.5+11;
  pdf.setFillColor(navy);pdf.rect(m,y,w,height,'F');
  pdf.text(ts,m+5,y+6,{lineHeightFactor:1.1});font(9,'normal','#ffffff');pdf.text('Date: '+date,m+5,y+height-3.5);y+=height+5;
 }
 function tableHeader(){
  const widths=[w*.12,w*.58,w*.30];
  pdf.setFillColor(navy);pdf.rect(m,y,w,8,'F');font(8.5,'bold','#ffffff');
  pdf.text('Sr.',m+widths[0]/2,y+5.2,{align:'center'});pdf.text('AWB Number',m+widths[0]+3,y+5.2);pdf.text('Status',m+widths[0]+widths[1]+widths[2]/2,y+5.2,{align:'center'});y+=8;
 }
 function newPage(){pdf.addPage();y=m;}
 banner();
 const counts=[rows.length,rows.filter(r=>r.remark==='Damage').length,rows.filter(r=>r.remark==='Open Box').length,rows.filter(r=>r.remark==='Other Brand').length];
 const labels=['Physically Received','Damage Count','Open Box','Other Brand'],gap=2,cw=(w-3*gap)/4;
 labels.forEach((label,i)=>{const x=m+i*(cw+gap),warn=i===1;box(x,y,cw,18,warn?'#fffbeb':gray,warn?'#b45309':border);font(8,'bold',warn?'#b45309':navy);pdf.text(label,x+cw/2,y+5,{align:'center'});font(15,'bold',warn?'#b45309':navy);pdf.text(String(counts[i]),x+cw/2,y+13.5,{align:'center'});});y+=23;
 title('1. Shipment & Handover Details');
 const detailRows=[['Document Ref',formatBatch(batch),'Handover Date',date,'Facility',facility],['Client Name',batch.client_name,'Courier Partner',batch.courier_name,'Courier Rep.',rep+(signature?' (Signed)':'')]];
 const widths=[29,32,30,29,23,39];
 detailRows.forEach(row=>{const cells=row.map((v,i)=>{font(8,i%2?'normal':'bold');return lines(v,widths[i]-5);});const h=Math.max(10,Math.max(...cells.map(c=>c.length))*3.7+5);let x=m;cells.forEach((c,i)=>{box(x,y,widths[i],h,i%2?'#ffffff':gray);font(8,i%2?'normal':'bold',i%2?dark:navy);pdf.text(c,x+2.5,y+4.3);x+=widths[i];});y+=h;});y+=5;
 title('2. Received AWB List');tableHeader();
 rows.forEach((row,i)=>{
  const a=w*.12,b=w*.58,c=w*.30; font(9,'bold',dark,'courier');const awb=lines(row.awb,b-6);const h=Math.max(7.3,awb.length*4+3);
  if(y+h>bottom){newPage();title('2. Received AWB List (continued)');tableHeader();}
  box(m,y,w,h,i%2?gray:'#ffffff');font(8.5);pdf.text(String(i+1),m+a/2,y+h/2+1.2,{align:'center'});
  font(9,'bold',dark,'courier');pdf.text(awb,m+a+3,y+4.6);
  const good=row.remark==='Good',damage=row.remark==='Damage',label=row.remark||'—';font(8,'bold',good?'#065f46':damage?'#b45309':navy);
  const pill=Math.min(c-5,pdf.getTextWidth(label)+9);pdf.setFillColor(good?'#ecfdf5':damage?'#fffbeb':'#e2e8f0');pdf.roundedRect(m+a+b+(c-pill)/2,y+(h-5)/2,pill,5,2.5,2.5,'F');pdf.text(label,m+a+b+c/2,y+h/2+1,{align:'center'});y+=h;
 });
 font(8.6);const decl=lines(declaration,w-10),dh=decl.length*3.8+11;
 const signWidth=(w-4)/2;
 font(8,'bold',navy);const headings=['HANDED OVER BY (COURIER REPRESENTATIVE)','RECEIVED / VERIFIED BY (WAREHOUSE)'].map(v=>lines(v,signWidth-8));
 font(8);const leftInfo=lines('Name: '+rep+' | Courier: '+batch.courier_name,signWidth-8),rightInfo=lines('Facility: '+facility+' | Date: _______________',signWidth-8);
 const headHeight=Math.max(...headings.map(v=>v.length))*3.5+4,signHeight=headHeight+24+Math.max(leftInfo.length,rightInfo.length)*3.6+10;
 if(y+5+dh+5+8+signHeight>bottom)newPage();else y+=5;
 box(m,y,w,dh,'#f5f9ff',border);pdf.setFillColor(blue);pdf.rect(m,y,1.2,dh,'F');font(9,'bold',navy);pdf.text('DECLARATION NOTE',m+5,y+5);font(8.6);pdf.text(decl,m+5,y+10,{lineHeightFactor:1.2});y+=dh+5;
 title('3. Sign-Off & Verification');
 for(let i=0;i<2;i++){const x=m+i*(signWidth+4);box(x,y,signWidth,signHeight);font(8,'bold',navy);pdf.text(headings[i],x+4,y+4.5);const sy=y+headHeight;
  if(i===0&&signature){pdf.addImage(signature,'PNG',x+4,sy+1,Math.min(72,signWidth-8),20);}
  else{pdf.setDrawColor(border);pdf.line(x+4,sy+21,x+signWidth-4,sy+21);}
  font(8);const iy=sy+26;if(i===0){pdf.text(leftInfo,x+4,iy);pdf.text('Date: '+date,x+4,iy+leftInfo.length*3.6+1);}else{pdf.text('Name: ______________________________',x+4,iy);pdf.text(rightInfo,x+4,iy+4);}
 }
 return pdf.output('blob');
}
