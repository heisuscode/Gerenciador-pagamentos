import {createHash,timingSafeEqual} from 'node:crypto';
import {applyContractData} from './contracts.js';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {withTransaction} from './remote_database.js';import {companyFields} from './settings.js';import {dateValue} from './diagnostics.js';
function fail(message='Invalid data',status=400){const e=new Error(message);e.status=status;throw e;}
async function rows(db,sql,args=[]){return (await db.execute({sql,args})).rows.map(r=>({...r}));}
async function get(db,sql,...args){const value=(await rows(db,sql,args))[0];if(!value)fail('Not found',404);return value;}
async function audit(db,event,details){await db.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:[event,typeof details==='string'?details:JSON.stringify(details)]});}
const money=n=>'R$ '+(Number(n || 0)/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
export async function remoteContractDraft(db,id,today,copyId=null,form=null){
 const p=applyContractData(await get(db,'SELECT p.*,c.name client,c.company,c.document,c.address client_address,c.email client_email,c.phone client_phone,c.whatsapp client_whatsapp,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?',today,id),form);
 const company=await get(db,'SELECT * FROM company_settings WHERE id=?',1),missing=Object.entries(companyFields).filter(([k])=>!company[k]).map(([,v])=>'Empresa: '+v);
 const labels={client:'nome',company:'empresa',document:'CPF/CNPJ',client_address:'endereço',client_email:'e-mail',client_phone:'telefone',client_whatsapp:'WhatsApp'};missing.push(...Object.entries(labels).filter(([k])=>!p[k]).map(([,v])=>'Cliente: '+v));
 const v=x=>x?String(x):'[preencher]',ref=x=>x===null?'[preencher]':money(x),rate=(await rows(db,'SELECT daily_rate_pct FROM finance_settings WHERE id=1'))[0].daily_rate_pct;
 let body=`MINUTA OPERACIONAL — REVISÃO JURÍDICA NECESSÁRIA

CONTRATANTE: ${v(p.client)}; empresa: ${v(p.company)}; CPF/CNPJ: ${v(p.document)}; endereço: ${v(p.client_address)}; e-mail: ${v(p.client_email)}; telefone: ${v(p.client_phone)}; WhatsApp: ${v(p.client_whatsapp)}.
CONTRATADA: ${v(company.name)}; CPF/CNPJ: ${v(company.document)}; responsável: ${v(company.responsible)}; endereço: ${v(company.address)}; cidade/foro: ${v(company.city_forum)}; e-mail: ${v(company.email)}; telefone/WhatsApp: ${v(company.phone)}; site: ${v(company.website)}.

OBJETO: ${p.name} — ${v(p.description)}. Tipo: ${v(p.kind)}. Modelo: ${p.model}. Previsão de entrega: ${v(p.expected)}; entrega registrada: ${v(p.delivered)}; primeiro vencimento: ${v(p.first_due)}.
Plano contratado: ${v(p.plan_name)}; prazo de referência: ${v(p.plan_deadline)}; serviços contratados: ${v(p.contracted_services)}; valor inicial de referência: ${ref(p.plan_initial_cents)}; mensalidade de referência: ${ref(p.plan_monthly_cents)}.
Investimento: ${money(p.total_cents)}; entrada: ${money(p.entry_cents)}; restante: ${money(p.total_cents-p.entry_cents)}; mensalidade acordada atual: ${money(p.effective_monthly)}. Taxa de juros configurada: ${rate}% ao dia, sujeita a revisão jurídica e confirmação das condições contratuais.
Instruções de pagamento informativas: ${v(company.payment_instructions)}.

[Revisar prazo, serviços, vencimentos, responsabilidades, domínio, hospedagem, suporte, direitos, cancelamento e condições acordadas.]
[Local, data e assinaturas]`;
 if(copyId)body=(await get(db,'SELECT body FROM contracts WHERE id=? AND project_id=?',copyId,id)).body;
 return {p,body,missing,copying:Boolean(copyId),prepared:Boolean(form)};
}
export async function createRemoteContract(db,projectId,body){body=String(body??'').trim();if(!body)fail();return withTransaction(db,async tx=>{await get(tx,'SELECT id FROM projects WHERE id=?',projectId);const version=(await rows(tx,'SELECT coalesce(max(version),0)+1 version FROM contracts WHERE project_id=?',[projectId]))[0].version,r=await tx.execute({sql:'INSERT INTO contracts(project_id,version,body) VALUES (?,?,?)',args:[projectId,version,body]});await audit(tx,'contrato criado',String(projectId));return Number(r.lastInsertRowid);});}
export async function remoteContractInfo(db,id,today){const c=await get(db,'SELECT c.id,c.project_id,c.version,c.status,c.created_at,c.generated_on,c.sent_on,c.signed_on,c.signed_sha256,p.name project FROM contracts c JOIN projects p ON p.id=c.project_id WHERE c.id=?',id),validations=await rows(db,'SELECT * FROM contract_validations WHERE contract_id=? ORDER BY id DESC',[id]),history=[];for(const r of await rows(db,'SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC',['contrato alterado'])){try{const d=JSON.parse(r.details);if(d&&d.id===id)history.push({created_at:r.created_at,...d});}catch{}}return {c,validations,history,today};}
export async function updateRemoteContractStatus(db,id,form,userId,today){const status=String(form.status ?? ''),reason=String(form.reason ?? '').trim(),event=dateValue(String(form.event_date ?? ''));if(!['rascunho','gerado','enviado','aguardando assinatura','cancelado'].includes(status)||!reason||!event||event>today)fail('Situação, data ou motivo inválido');return withTransaction(db,async tx=>{const c=await get(tx,'SELECT * FROM contracts WHERE id=?',id);if(c.signed_on)fail('Versão assinada é imutável',409);const changes={status};if(status==='gerado')changes.generated_on=event;if(status==='enviado')changes.sent_on=event;await tx.execute({sql:'UPDATE contracts SET status=?,generated_on=?,sent_on=? WHERE id=?',args:[status,changes.generated_on ?? c.generated_on,changes.sent_on ?? c.sent_on,id]});await audit(tx,'contrato alterado',{id,usuario_id:userId,motivo:reason,data_evento:event,anterior:Object.fromEntries(Object.keys(changes).map(k=>[k,c[k]])),novo:changes});});}
export async function validateRemoteContract(db,id,form,userId,today){const checked=dateValue(String(form.checked_on ?? '')),result=String(form.result ?? '');if(form.confirm!=='sim'||!['válido','inválido','inconclusivo'].includes(result)||!checked||checked>today)fail('Conferência inválida');return withTransaction(db,async tx=>{const c=await get(tx,'SELECT signed_on FROM contracts WHERE id=?',id);if(!c.signed_on||checked<c.signed_on)fail('Conferência anterior à assinatura');await tx.execute({sql:'INSERT INTO contract_validations(contract_id,checked_on,result,note,user_id) VALUES (?,?,?,?,?)',args:[id,checked,result,String(form.note ?? '').trim(),userId]});await audit(tx,'conferência de contrato informada',{contrato_id:id,usuario_id:userId,data:checked,resultado:result});});}

export async function generateRemoteContractPdf(db,id){
 const c=await get(db,'SELECT body FROM contracts WHERE id=?',id),pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);pdf.setTitle('Minuta HeisusCode');let page=pdf.addPage([595.2756,841.8898]),y=791.8898;
 for(const paragraph of c.body.split(/\r?\n/)){
  const words=paragraph.split(/\s+/),lines=[];let line='';
  for(const word of words){const chunks=word.match(/.{1,95}/gu) || [''];for(const chunk of chunks){const proposed=line ? line+' '+chunk : chunk;if(Array.from(proposed).length>95){if(line)lines.push(line);line=chunk;}else line=proposed;}}
  lines.push(line);
  for(const original of lines){if(y<50){page=pdf.addPage([595.2756,841.8898]);y=791.8898;}let safe='';for(const ch of original){try{font.encodeText(ch);safe+=ch;}catch{safe+='?';}}page.drawText(safe,{x:45,y,size:12,font});y-=15;}
 }
 return Buffer.from(await pdf.save());
}

export async function registerRemoteSignedPdf(db,id,form,file,userId,today,storageAllowed=false){
 if(form.confirm!=='sim')fail('Confirme a assinatura informada');const signed=dateValue(String(form.signed_on ?? ''));if(!signed || signed>today)fail('Data futura inválida');
 if(!file || !String(file.originalname || '').toLowerCase().endsWith('.pdf') || file.mimetype!=='application/pdf' || !Buffer.isBuffer(file.buffer))fail('Informe um PDF');
 const data=file.buffer;if(data.length>1048576)fail('Arquivo muito grande',413);if(!data.subarray(0,5).equals(Buffer.from('%PDF-')) || !data.subarray(-1024).includes(Buffer.from('%%EOF')))fail('PDF inválido');
 try{const doc=await PDFDocument.load(data,{throwOnInvalidObject:true});if(doc.isEncrypted || doc.getPageCount()<1 || doc.getPageCount()>200)fail('PDF inválido ou protegido');}catch{fail('PDF inválido ou protegido');}
 if(!storageAllowed)fail('Configure o banco em armazenamento privado',503);
 const digest=createHash('sha256').update(data).digest('hex');
 return withTransaction(db,async tx=>{const c=await get(tx,'SELECT * FROM contracts WHERE id=?',id);if(c.signed_on || c.status==='cancelado')fail('Versão indisponível para assinatura',409);await tx.execute({sql:"UPDATE contracts SET status='assinado pelas partes',signed_on=?,signed_pdf=?,signed_sha256=? WHERE id=?",args:[signed,data,digest,id]});await audit(tx,'contrato assinado informado',{contrato_id:id,usuario_id:userId,data:signed,sha256:digest});});
}
export async function readRemoteSignedPdf(db,id){const c=await get(db,'SELECT signed_pdf,signed_sha256 FROM contracts WHERE id=?',id);if(!c.signed_pdf)fail('Não encontrado',404);const data=Buffer.from(c.signed_pdf),computed=createHash('sha256').update(data).digest(),saved=Buffer.from(c.signed_sha256 || '','hex');if(saved.length!==computed.length || !timingSafeEqual(saved,computed))fail('Integridade do arquivo não confere',409);return data;}
