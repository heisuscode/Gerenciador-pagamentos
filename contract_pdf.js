// PDF do contrato. O texto vem pronto do banco (também pode ter sido escrito à mão): aqui só se decide a aparência.
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {signature} from './reminder_email.js';

const A4=[595.28,841.89],X=56,W=A4[0]-X*2,BOTTOM=76;
const night=rgb(0.02,0.024,0.06),text=rgb(0.17,0.2,0.27),muted=rgb(0.42,0.45,0.53),indigo=rgb(0.24,0.28,0.77),sky=rgb(0.706,0.827,0.957),tint=rgb(0.953,0.97,0.995),line=rgb(0.87,0.89,0.93);

export async function contractPdf(body,{company='',meta=[]}){
 const doc=await PDFDocument.create(),regular=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const [title,...rest]=String(body).split(/\r?\n/),lines=rest.map(l=>l.trim()).filter(Boolean);
 doc.setTitle(title);doc.setAuthor(signature(company));
 const safe=(value,font=regular)=>[...String(value).replace(/\t/g,' ')].map(c=>{try{font.encodeText(c);return c;}catch{return '?';}}).join('');
 const wrap=(value,font,size,width)=>{const out=[];let current='';for(let word of safe(value,font).split(/\s+/)){while(font.widthOfTextAtSize(word,size)>width){let i=1;while(i<word.length&&font.widthOfTextAtSize(word.slice(0,i+1),size)<=width)i++;if(current){out.push(current);current='';}out.push(word.slice(0,i));word=word.slice(i);}const next=current?current+' '+word:word;if(current&&font.widthOfTextAtSize(next,size)>width){out.push(current);current=word;}else current=next;}if(current)out.push(current);return out;};

 let page,y;
 const draw=(value,x,yy,{font=regular,size=10,color=text}={})=>page.drawText(safe(value,font),{x,y:yy,size,font,color});
 const addPage=()=>{page=doc.addPage(A4);y=A4[1]-64;};
 const room=height=>{if(y-height<BOTTOM)addPage();};
 const paragraph=(value,{x=X,width=W,size=10,leading=15,font=regular,color=text,after=7}={})=>{for(const l of wrap(value,font,size,width)){room(leading);draw(l,x,y-size,{font,size,color});y-=leading;}y-=after;};

 addPage();
 // Cabeçalho: a logo da empresa e a identificação do documento.
 const top=A4[1]-62;
 page.drawRectangle({x:X,y:top-7,width:60,height:23,color:sky});
 draw('HEISUS',X+7,top,{font:bold,size:11.5,color:night});draw('CODE',X+66,top,{font:bold,size:11.5,color:night});
 meta.forEach((m,i)=>draw(m,X+W-regular.widthOfTextAtSize(m,9),top+7-i*13,{size:9,color:muted}));
 page.drawRectangle({x:X,y:top-24,width:W,height:2,color:night});
 y=top-50;
 paragraph(title,{size:18,leading:23,font:bold,color:night,after:16});

 const signatures=[];let inClause=false;
 for(let i=0;i<lines.length;i++){
  const l=lines[i],party=l.match(/^(CONTRATANTE|CONTRATADA):\s*(.+)$/),clause=l.match(/^CLÁUSULA\s+(\d+)\s*[-–]\s*(.+)$/);
  if(/^_{10}/.test(l)){signatures.push(lines[++i]??'');continue;}
  if(party){
   const wrapped=wrap(party[2],regular,10,W-30),height=wrapped.length*14+32;
   room(height);
   page.drawRectangle({x:X,y:y-height,width:W,height,color:tint});page.drawRectangle({x:X,y:y-height,width:3,height,color:indigo});
   draw(party[1]==='CONTRATANTE'?'Contratante':'Contratada',X+16,y-17,{font:bold,size:10.5,color:night});
   wrapped.forEach((w,n)=>draw(w,X+16,y-33-n*14));
   y-=height+8;
  }else if(clause){
   inClause=true;
   room(62);y-=9; // título nunca fica sozinho no pé da página
   draw(clause[1],X,y-11,{font:bold,size:11.5,color:indigo});
   paragraph(clause[2],{x:X+22,width:W-22,size:11.5,leading:16,font:bold,color:night,after:5});
  }else if(l.startsWith('- ')){
   room(15);page.drawCircle({x:X+27,y:y-7,size:1.7,color:indigo});
   paragraph(l.slice(2),{x:X+36,width:W-36,after:2});
  }else{
   // Só recua o texto que está dentro de uma cláusula (o recibo não tem nenhuma).
   const indent=inClause&&!/, \d{2}\/\d{2}\/\d{4}\.$/.test(l)?22:0;paragraph(l,{x:X+indent,width:W-indent});
  }
 }
 if(signatures.length){
  const width=(W-28)/2,rows=Math.ceil(signatures.length/2);
  room(rows*104);
  signatures.forEach((label,n)=>{
   const x=X+(n%2)*(width+28),base=y-72-Math.floor(n/2)*104,[role,...name]=label.split(':');
   page.drawLine({start:{x,y:base},end:{x:x+width,y:base},thickness:0.8,color:night});
   draw(name.join(':').trim()||role,x,base-14,{font:bold,size:9.5,color:night});
   if(name.length)draw(role.trim()==='CONTRATANTE'?'Contratante':'Contratada',x,base-27,{size:9,color:muted});
  });
 }
 const pages=doc.getPages();
 pages.forEach((p,i)=>{
  p.drawLine({start:{x:X,y:52},end:{x:X+W,y:52},thickness:0.7,color:line});
  p.drawText(safe(signature(company)),{x:X,y:38,size:8.5,font:regular,color:muted});
  const n=`Página ${i+1} de ${pages.length}`;p.drawText(n,{x:X+W-regular.widthOfTextAtSize(n,8.5),y:38,size:8.5,font:regular,color:muted});
 });
 return Buffer.from(await doc.save());
}
