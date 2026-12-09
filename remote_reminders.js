// Lembretes de mensalidade (lidos pelo script em docs/lembretes.gs) e nota fiscal anexada à cobrança.
import {reminderHtml,signature} from './reminder_email.js';
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
const money=n=>'R$ '+(n/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});

// Pix "copia e cola" (BR Code do Banco Central): campos ID+tamanho+valor, fechados por CRC16-CCITT.
const field=(id,value)=>id+String(value.length).padStart(2,'0')+value;
const plain=(text,max)=>String(text).normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9 ]/g,'').trim().slice(0,max);
export function crc16(text){let crc=0xFFFF;for(const byte of Buffer.from(text)){crc^=byte<<8;for(let i=0;i<8;i++)crc=(crc&0x8000?(crc<<1)^0x1021:crc<<1)&0xFFFF;}return crc.toString(16).toUpperCase().padStart(4,'0');}
export function pixCode({key,name,city,cents,txid}){
 const body=field('00','01')+field('26',field('00','br.gov.bcb.pix')+field('01',key))+field('52','0000')+field('53','986')+field('54',(cents/100).toFixed(2))+field('58','BR')+field('59',plain(name,25)||'RECEBEDOR')+field('60',plain(String(city).split(/[\/,-]/)[0],15)||'BRASIL')+field('62',field('05',txid))+'6304';
 return body+crc16(body);
}

export async function listReminders(db,today,days=5){
 const limit=new Date(today+'T00:00:00Z');limit.setUTCDate(limit.getUTCDate()+days);
 const company=(await db.execute('SELECT * FROM company_settings WHERE id=1')).rows[0];
 const found=await db.execute({sql:`SELECT c.id,c.due,c.amount_cents-coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) balance,p.name project,k.name client,k.email
  FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients k ON k.id=p.client_id
  WHERE c.kind='mensalidade' AND c.cancelled=0 AND c.due BETWEEN ? AND ? AND coalesce(k.email,'')<>'' AND NOT EXISTS(SELECT 1 FROM charge_reminders r WHERE r.charge_id=c.id)
  ORDER BY c.due,c.id`,args:[today,limit.toISOString().slice(0,10)]});
 const sender=company.name||'Heisus Code';
 return found.rows.filter(r=>r.balance>0).map(r=>{
  const due=r.due.split('-').reverse().join('/');
  const pix=company.pix_key?pixCode({key:company.pix_key.trim(),name:sender,city:company.city_forum,cents:r.balance,txid:'COB'+r.id}):'';
  const texto=[`Olá, ${r.client}!`,'',`Passando para lembrar que a mensalidade de ${r.project}, no valor de ${money(r.balance)}, vence em ${due}.`,
   ...(pix?['','Para pagar por Pix, copie o código abaixo e cole no app do seu banco (Pix copia e cola):','',pix]:[]),
   ...(company.payment_instructions?['',company.payment_instructions]:[]),
   '','Se já pagou, pode desconsiderar este e-mail.','',signature(company.name)].join('\n');
  return {charge_id:r.id,email:r.email,assunto:`Lembrete: mensalidade vence em ${due}`,texto,pix,html:reminderHtml({client:r.client,project:r.project,amount:money(r.balance),due,pix,instructions:company.payment_instructions,company:company.name})};
 });
}
export async function markReminderSent(db,id){
 if(!(await db.execute({sql:'SELECT 1 FROM charges WHERE id=?',args:[id]})).rows.length)fail('Não encontrado',404);
 await db.execute({sql:'INSERT OR IGNORE INTO charge_reminders(charge_id) VALUES (?)',args:[id]});
}
export async function saveInvoice(db,id,file,storageAllowed){
 if(!file||file.mimetype!=='application/pdf'||!file.buffer.subarray(0,5).equals(Buffer.from('%PDF-')))fail('Envie a nota fiscal em PDF');
 if(!storageAllowed)fail('Configure o banco em armazenamento privado',503);
 if(!(await db.execute({sql:'SELECT 1 FROM charges WHERE id=?',args:[id]})).rows.length)fail('Não encontrado',404);
 await db.execute({sql:'INSERT INTO charge_invoices(charge_id,data) VALUES (?,?) ON CONFLICT(charge_id) DO UPDATE SET data=excluded.data,uploaded_at=CURRENT_TIMESTAMP',args:[id,file.buffer]});
 await db.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['nota fiscal anexada',String(id)]});
}
export async function readInvoice(db,id){
 const row=(await db.execute({sql:'SELECT data FROM charge_invoices WHERE charge_id=?',args:[id]})).rows[0];
 if(!row)fail('Não encontrado',404);
 return Buffer.from(row.data);
}
