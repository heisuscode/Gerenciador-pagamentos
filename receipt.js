// Recibo de um pagamento registrado: faixa escura com o valor, dados em linhas e assinatura abaixo do picote.
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {signature} from './reminder_email.js';
function fail(message,status){const e=new Error(message);e.status=status;throw e;}
const money=n=>'R$ '+(n/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const br=date=>date.split('-').reverse().join('/');

const night=rgb(0.02,0.024,0.06),text=rgb(0.17,0.2,0.27),muted=rgb(0.365,0.396,0.475),soft=rgb(0.667,0.706,0.8),sky=rgb(0.706,0.827,0.957),line=rgb(0.87,0.89,0.933),white=rgb(1,1,1),green=rgb(0.494,0.878,0.69),amber=rgb(0.98,0.8,0.45);
const W=595.28,H=841.89,X=48,R=W-48;

export async function receiptPdf(db,paymentId){
 const r=(await db.execute({sql:`SELECT p.id,p.principal_cents,p.interest_cents,p.paid_on,p.method,c.kind,c.due,c.amount_cents,j.name project,k.name client,k.document,
   (SELECT 1 FROM payment_voids v WHERE v.payment_id=p.id) voided,
   (SELECT coalesce(sum(a.principal_cents),0) FROM active_payments a WHERE a.charge_id=c.id) paid
  FROM payments p JOIN charges c ON c.id=p.charge_id JOIN projects j ON j.id=c.project_id JOIN clients k ON k.id=j.client_id WHERE p.id=?`,args:[paymentId]})).rows[0];
 if(!r)fail('Não encontrado',404);
 if(r.voided)fail('Pagamento estornado não gera recibo',409);
 const company=(await db.execute('SELECT name,document,city_forum FROM company_settings WHERE id=1')).rows[0];
 const name=company.name||'Heisus Code',total=r.principal_cents+r.interest_cents,partial=r.principal_cents<r.amount_cents;

 const doc=await PDFDocument.create(),regular=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold),page=doc.addPage([W,H]);
 doc.setTitle(`Recibo ${r.id}`);doc.setAuthor(signature(company.name));
 const safe=(value,font)=>[...String(value).replace(/\s+/g,' ')].map(c=>{try{font.encodeText(c);return c;}catch{return '?';}}).join('');
 const draw=(value,x,y,{font=regular,size=10,color=text}={})=>page.drawText(safe(value,font),{x,y,size,font,color});
 const right=(value,y,{font=regular,size=10,color=text}={})=>draw(value,R-font.widthOfTextAtSize(safe(value,font),size),y,{font,size,color});
 const wrap=(value,font,size,width)=>{const out=[];let current='';for(const word of safe(value,font).split(' ')){const next=current?current+' '+word:word;if(current&&font.widthOfTextAtSize(next,size)>width){out.push(current);current=word;}else current=next;}out.push(current);return out;};

 page.drawRectangle({x:0,y:H-200,width:W,height:200,color:night});
 page.drawRectangle({x:X,y:H-62,width:62,height:24,color:sky});
 draw('HEISUS',X+7,H-54,{font:bold,size:12,color:night});draw('CODE',X+70,H-54,{font:bold,size:12,color:white});
 right(`Recibo nº ${r.id}`,H-46,{size:9.5,color:soft});right(br(r.paid_on),H-60,{size:9.5,color:soft});
 draw('Recibo de pagamento',X,H-118,{size:13,color:soft});
 draw(money(total),X,H-166,{font:bold,size:42,color:white});
 // O selo diz a situação da cobrança hoje, não só deste pagamento.
 const settled=r.paid>=r.amount_cents,stamp=settled?'Quitado':'Pagamento parcial',color=settled?green:amber,width=bold.widthOfTextAtSize(stamp,12)+28;
 page.drawRectangle({x:R-width,y:H-166,width,height:30,borderColor:color,borderWidth:1.5});
 draw(stamp,R-width+14,H-155,{font:bold,size:12,color});

 let y=H-236;
 for(const l of wrap(`Recebi de ${r.client}${r.document?`, CPF/CNPJ ${r.document},`:''} a quantia de ${money(total)}.`,regular,12.5,R-X)){draw(l,X,y,{size:12.5});y-=19;}
 y-=14;
 const rows=[['Referente a',`${r.kind[0].toUpperCase()+r.kind.slice(1)} do projeto ${r.project}`],['Vencimento',br(r.due)],['Data do pagamento',br(r.paid_on)],['Forma de pagamento',r.method],
  ...(partial?[['Valor da cobrança',money(r.amount_cents)]]:[]),...(r.interest_cents?[['Principal e juros',`${money(r.principal_cents)} + ${money(r.interest_cents)}`]]:[])];
 const rule=()=>page.drawLine({start:{x:X,y},end:{x:R,y},thickness:0.7,color:line});
 for(const [label,value] of rows){
  rule();
  const lines=wrap(value,bold,11,300);
  draw(label,X,y-21,{size:11,color:muted});
  lines.forEach((l,i)=>right(l,y-21-i*15,{font:bold,size:11,color:night}));
  y-=33+(lines.length-1)*15;
 }
 rule();

 page.drawLine({start:{x:X,y:230},end:{x:R,y:230},thickness:1.4,color:sky,dashArray:[6,4]});
 draw(`${company.city_forum?company.city_forum+', ':''}${br(r.paid_on)}.`,X,200,{size:10.5,color:muted});
 page.drawLine({start:{x:X,y:132},end:{x:X+250,y:132},thickness:0.8,color:night});
 draw(name,X,116,{font:bold,size:11,color:night});
 if(company.document)draw(`CPF/CNPJ ${company.document}`,X,101,{size:9.5,color:muted});
 page.drawLine({start:{x:X,y:52},end:{x:R,y:52},thickness:0.7,color:line});
 draw(signature(company.name),X,37,{size:8.5,color:muted});
 right('Este recibo não substitui a nota fiscal.',37,{size:8.5,color:muted});
 return Buffer.from(await doc.save());
}
