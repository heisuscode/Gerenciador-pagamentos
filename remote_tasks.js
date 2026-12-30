// O que o script do Google busca no site (docs/lembretes.gs): e-mails a enviar, aviso do dia e cópia de segurança.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {listReminders,pixCode} from './remote_reminders.js';
import {reminderHtml,signature} from './reminder_email.js';
import {receiptPdf} from './receipt.js';
import {with9} from './clients.js';
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
const money=n=>'R$ '+(n/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const br=date=>date.split('-').reverse().join('/');
const addDays=(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const company=async db=>(await db.execute('SELECT * FROM company_settings WHERE id=1')).rows[0];
const open=`SELECT c.id,c.kind,c.due,c.amount_cents-coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) balance,p.name project,k.name client,k.email
 FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients k ON k.id=p.client_id WHERE c.cancelled=0`;

// Um aviso por cobrança, de 3 a 30 dias depois do vencimento. Juros não entram no Pix.
export async function overdueReminders(db,today){
 const settings=await company(db),sender=settings.name||'Heisus Code';
 const found=await db.execute({sql:open+` AND c.due BETWEEN ? AND ? AND coalesce(k.email,'')<>'' AND NOT EXISTS(SELECT 1 FROM charge_overdue_reminders r WHERE r.charge_id=c.id) ORDER BY c.due,c.id`,args:[addDays(today,-30),addDays(today,-3)]});
 return found.rows.filter(r=>r.balance>0).map(r=>{
  const due=br(r.due),pix=settings.pix_key?pixCode({key:settings.pix_key.trim(),name:sender,city:settings.city_forum,cents:r.balance,txid:'COB'+r.id}):'';
  const texto=[`Olá, ${r.client}!`,'',`Não identificamos o pagamento de ${money(r.balance)} do projeto ${r.project}, que venceu em ${due}.`,
   ...(pix?['','Para pagar por Pix, copie o código abaixo e cole no app do seu banco:','',pix]:[]),
   '','Se já pagou, é só responder este e-mail com o comprovante.','',signature(settings.name)].join('\n');
  return {email:r.email,assunto:`Pagamento em aberto: vencimento ${due}`,texto,html:reminderHtml({client:r.client,project:r.project,amount:money(r.balance),due,pix,instructions:settings.payment_instructions,company:settings.name,overdue:true}),confirmar:`/api/tarefas/atraso/${r.id}`};
 });
}

export async function queueReceipt(db,paymentId){
 const row=(await db.execute({sql:`SELECT c.id charge_id,k.email,(SELECT 1 FROM payment_voids v WHERE v.payment_id=p.id) voided FROM payments p JOIN charges c ON c.id=p.charge_id JOIN projects j ON j.id=c.project_id JOIN clients k ON k.id=j.client_id WHERE p.id=?`,args:[paymentId]})).rows[0];
 if(!row)fail('Não encontrado',404);
 if(row.voided)fail('Pagamento estornado não gera recibo',409);
 if(!row.email)fail('Cadastre o e-mail do cliente');
 await db.execute({sql:'INSERT INTO receipt_emails(payment_id) VALUES (?) ON CONFLICT(payment_id) DO UPDATE SET queued_at=CURRENT_TIMESTAMP,sent_at=NULL',args:[paymentId]});
 return row.charge_id;
}
export async function receiptEmails(db){
 const settings=await company(db),found=await db.execute(`SELECT p.id,p.principal_cents+p.interest_cents total,j.name project,k.name client,k.email FROM receipt_emails q JOIN payments p ON p.id=q.payment_id JOIN charges c ON c.id=p.charge_id JOIN projects j ON j.id=c.project_id JOIN clients k ON k.id=j.client_id
  WHERE q.sent_at IS NULL AND coalesce(k.email,'')<>'' AND NOT EXISTS(SELECT 1 FROM payment_voids v WHERE v.payment_id=p.id) ORDER BY p.id LIMIT 20`);
 const list=[];
 for(const r of found.rows)list.push({email:r.email,assunto:`Recibo do pagamento de ${money(r.total)}`,texto:[`Olá, ${r.client}!`,'',`Recebemos o pagamento de ${money(r.total)} do projeto ${r.project}. O recibo está em anexo.`,'','Obrigado!','',signature(settings.name)].join('\n'),anexo:{nome:`recibo-${r.id}.pdf`,base64:(await receiptPdf(db,r.id)).toString('base64')},confirmar:`/api/tarefas/recibo/${r.id}`});
 return list;
}

// Resumo para o dono. O texto do WhatsApp passa por um serviço de terceiros: só quantidades e valores, sem dados de cliente.
export async function dailyDigest(db,today){
 const rows=(await db.execute({sql:open+' AND c.due<=? ORDER BY c.due,c.id',args:[today]})).rows.filter(r=>r.balance>0);
 if(!rows.length)return null;
 const due=rows.filter(r=>r.due===today),late=rows.filter(r=>r.due<today),sum=list=>money(list.reduce((a,r)=>a+r.balance,0));
 const resumo=[due.length&&`${due.length} vence(m) hoje (${sum(due)})`,late.length&&`${late.length} atrasada(s) (${sum(late)})`].filter(Boolean).join(' e ');
 const lines=rows.map(r=>`- ${r.client} · ${r.project}: ${money(r.balance)}, ${r.due===today?'vence hoje':'venceu em '+br(r.due)}`);
 return {assunto:`Cobranças de hoje: ${resumo}`,texto:[`Resumo: ${resumo}.`,'',...lines].join('\n'),whatsapp:`Heisus Code: ${resumo}. Abra o sistema para ver.`};
}

export async function pendingTasks(db,today,onlyReceipts){
 const recibos=await receiptEmails(db);
 if(onlyReceipts)return {emails:recibos,aviso:null};
 const antes=(await listReminders(db,today)).map(r=>({email:r.email,assunto:r.assunto,texto:r.texto,html:r.html,confirmar:`/api/lembretes/${r.charge_id}/enviado`}));
 return {emails:[...antes,...await overdueReminders(db,today),...recibos],aviso:await dailyDigest(db,today)};
}
export async function confirmTask(db,type,id){
 if(type==='recibo')return db.execute({sql:'UPDATE receipt_emails SET sent_at=CURRENT_TIMESTAMP WHERE payment_id=?',args:[id]});
 if(type!=='atraso'||!(await db.execute({sql:'SELECT 1 FROM charges WHERE id=?',args:[id]})).rows.length)fail('Não encontrado',404);
 return db.execute({sql:'INSERT OR IGNORE INTO charge_overdue_reminders(charge_id) VALUES (?)',args:[id]});
}

// Link do recibo para mandar no WhatsApp: assinado e válido por 30 dias, sem exigir login de quem recebe.
const mac=(secret,id,expires)=>createHmac('sha256',secret).update(`recibo:${id}:${expires}`).digest('base64url');
export const receiptPath=(secret,id,now=Date.now())=>{const expires=Math.floor(now/1000)+30*86400;return `/r/${id}/${expires}/${mac(secret,id,expires)}`;};
export function checkReceiptPath(secret,{id,expires,sig},now=Date.now()){
 const a=Buffer.from(String(sig)),b=Buffer.from(mac(secret,id,expires));
 if(a.length!==b.length||!timingSafeEqual(a,b)||!(Number(expires)*1000>now))fail('Link inválido ou vencido',404);
 return Number(id);
}
export function whatsappUrl(client,text){
 let digits=String(client.whatsapp||client.phone||'').replace(/[^0-9]/g,'');if(digits.length===10||digits.length===11)digits='55'+digits;
 return `https://wa.me/${with9(digits)}?text=`+encodeURIComponent(text);
}
export async function receiptWhatsapp(db,paymentId,link){
 const row=(await db.execute({sql:'SELECT k.name client,k.whatsapp,k.phone,p.principal_cents+p.interest_cents total FROM payments p JOIN charges c ON c.id=p.charge_id JOIN projects j ON j.id=c.project_id JOIN clients k ON k.id=j.client_id WHERE p.id=?',args:[paymentId]})).rows[0];
 if(!row)fail('Não encontrado',404);
 return whatsappUrl(row,`Olá, ${row.client}! Recebemos o seu pagamento de ${money(row.total)}. Aqui está o recibo (link válido por 30 dias):\n${link}`);
}

// Cópia de segurança: todas as tabelas menos usuários e tentativas de login; os arquivos vão um a um.
export async function backupData(db){
 const names=(await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('users','login_limits')")).rows.map(r=>r.name);
 const dados={};
 for(const name of names)dados[name]=(await db.execute(`SELECT * FROM "${name}"`)).rows.map(row=>Object.fromEntries(Object.entries({...row}).filter(([,v])=>!(v instanceof ArrayBuffer||ArrayBuffer.isView(v)))));
 const stamp=v=>String(v||'').replace(/[^0-9]/g,'');
 const arquivos=[
  ...(await db.execute('SELECT id,name FROM attachments')).rows.map(r=>({caminho:`anexo/${r.id}`,nome:`anexo-${r.id}-${r.name}`})),
  ...(await db.execute('SELECT charge_id,uploaded_at FROM charge_invoices')).rows.map(r=>({caminho:`nota/${r.charge_id}`,nome:`nota-cobranca-${r.charge_id}-${stamp(r.uploaded_at)}.pdf`})),
  ...(await db.execute('SELECT id,version FROM contracts WHERE signed_pdf IS NOT NULL')).rows.map(r=>({caminho:`contrato/${r.id}`,nome:`contrato-assinado-${r.id}-v${r.version}.pdf`})),
 ];
 return {dados,arquivos};
}
const files={anexo:'SELECT data FROM attachments WHERE id=?',nota:'SELECT data FROM charge_invoices WHERE charge_id=?',contrato:'SELECT signed_pdf data FROM contracts WHERE id=?'};
export async function backupFile(db,type,id){
 const row=Object.hasOwn(files,type)&&(await db.execute({sql:files[type],args:[id]})).rows[0];
 if(!row||!row.data)fail('Não encontrado',404);
 return Buffer.from(row.data);
}
