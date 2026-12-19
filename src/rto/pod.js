import {formatBatch} from './core.js';
export async function createPOD(batch,rows,signature){
 const {jsPDF}=await import('jspdf'); const pdf=new jsPDF(); let y=0;
 const header=()=>{pdf.setFontSize(18);pdf.setFont('helvetica','bold');pdf.text('EMIZA | RTO DELIVERY POD',15,19);pdf.setFont('helvetica','normal');pdf.setFontSize(10);pdf.text(`Saidhara Warehouse | ${formatBatch(batch)} | ${batch.receipt_date}`,15,27);pdf.setDrawColor(180);pdf.line(15,31,195,31);y=38;};
 const line=(label,value)=>{const texts=pdf.splitTextToSize(`${label}: ${value??''}`,180);pdf.text(texts,15,y);y+=texts.length*5+2;};
 const page=()=>{pdf.addPage();header();};
 header();line('Client',batch.client_name);line('Courier',batch.courier_name);line('Vehicle',batch.vehicle||'Not recorded');line('Courier manifest / expected',batch.expected);line('Unique shipments received',rows.length);line('Short / excess',batch.expected-rows.length>0?`${batch.expected-rows.length} short`:rows.length-batch.expected>0?`${rows.length-batch.expected} excess`:'Matched');if(batch.mismatch_note)line('Reconciliation note',batch.mismatch_note);line('Courier representative',batch.representative);
 pdf.setFont('helvetica','bold');line('AWB manifest',`${rows.length} shipments`);pdf.setFont('helvetica','normal');
 const headings=()=>{pdf.setFillColor(235,241,246);pdf.rect(15,y-4,180,7,'F');pdf.setFont('helvetica','bold');pdf.text('No.',16,y);pdf.text('AWB',30,y);pdf.text('Condition',141,y);pdf.setFont('helvetica','normal');y+=8;};headings();
 rows.forEach((row,i)=>{const parts=pdf.splitTextToSize(row.awb,107);const height=Math.max(7,parts.length*5+2);if(y+height>274){page();headings();}pdf.text(String(i+1),16,y);pdf.text(parts,30,y);pdf.text(row.remark,141,y);y+=height;});
 if(y>225)page();y+=8;pdf.setFontSize(10);pdf.text('Acknowledgement: Above shipments were handed over to Saidhara Warehouse.',15,y);y+=8;
 if(signature){pdf.addImage(signature,'PNG',15,y,80,28);y+=30;}else{y+=25;pdf.line(15,y,100,y);y+=4;}
 pdf.text('Courier representative signature',15,y+4);pdf.text(`Name: ${batch.representative}`,15,y+10); if(!signature)pdf.text('Unsigned copy - sign and upload the signed PDF.',15,y+17);
 const n=pdf.getNumberOfPages();for(let i=1;i<=n;i++){pdf.setPage(i);pdf.setFontSize(8);pdf.text(`${formatBatch(batch)}  |  Page ${i} of ${n}`,195,290,{align:'right'});}return pdf.output('blob');
}
