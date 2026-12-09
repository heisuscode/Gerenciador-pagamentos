import {createHash,timingSafeEqual} from 'node:crypto';
import {applyContractData} from './contracts.js';
import {PDFDocument} from 'pdf-lib';
import {contractPdf} from './contract_pdf.js';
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
 const c=await get(db,'SELECT id,body,version FROM contracts WHERE id=?',id),company=(await rows(db,'SELECT name FROM company_settings WHERE id=1'))[0];
 return contractPdf(c.body,{company:company.name,meta:[`Contrato nº ${c.id}`,`Versão ${c.version}`]});
}

export async function registerRemoteSignedPdf(db,id,form,file,userId,today,storageAllowed=false){
 if(form.confirm!=='sim')fail('Confirme a assinatura informada');const signed=dateValue(String(form.signed_on ?? ''));if(!signed || signed>today)fail('Data futura inválida');
 if(!file || !String(file.originalname || '').toLowerCase().endsWith('.pdf') || file.mimetype!=='application/pdf' || !Buffer.isBuffer(file.buffer))fail('Informe um PDF');
 const data=file.buffer;if(data.length>4*1048576)fail('Arquivo muito grande',413);if(!data.subarray(0,5).equals(Buffer.from('%PDF-')) || !data.subarray(-1024).includes(Buffer.from('%%EOF')))fail('PDF inválido');
 try{const doc=await PDFDocument.load(data,{throwOnInvalidObject:true});if(doc.isEncrypted || doc.getPageCount()<1 || doc.getPageCount()>200)fail('PDF inválido ou protegido');}catch{fail('PDF inválido ou protegido');}
 if(!storageAllowed)fail('Configure o banco em armazenamento privado',503);
 const digest=createHash('sha256').update(data).digest('hex');
 return withTransaction(db,async tx=>{const c=await get(tx,'SELECT * FROM contracts WHERE id=?',id);if(c.signed_on || c.status==='cancelado')fail('Versão indisponível para assinatura',409);await tx.execute({sql:"UPDATE contracts SET status='assinado pelas partes',signed_on=?,signed_pdf=?,signed_sha256=? WHERE id=?",args:[signed,data,digest,id]});await audit(tx,'contrato assinado informado',{contrato_id:id,usuario_id:userId,data:signed,sha256:digest});});
}
export async function readRemoteSignedPdf(db,id){const c=await get(db,'SELECT signed_pdf,signed_sha256 FROM contracts WHERE id=?',id);if(!c.signed_pdf)fail('Não encontrado',404);const data=Buffer.from(c.signed_pdf),computed=createHash('sha256').update(data).digest(),saved=Buffer.from(c.signed_sha256 || '','hex');if(saved.length!==computed.length || !timingSafeEqual(saved,computed))fail('Integridade do arquivo não confere',409);return data;}

// ---- Formulário que gera o contrato completo ----
const dateBr=d=>d?String(d).slice(0,10).split('-').reverse().join('/'):'';
export async function remoteContractForm(db,id,today){
 const {p}=await remoteContractDraft(db,id,today),company=await get(db,'SELECT * FROM company_settings WHERE id=1'),charges=await rows(db,'SELECT kind,amount_cents,due FROM charges WHERE project_id=? AND cancelled=0 ORDER BY due,id',[id]);
 return {p,company,charges};
}
const required={client_name:'nome do contratante',client_document:'CPF/CNPJ do contratante',client_address:'endereço do contratante',company_name:'nome da contratada',company_document:'CPF/CNPJ da contratada',company_address:'endereço da contratada',city_forum:'cidade/foro',scope:'serviços incluídos',deadline_days:'prazo de entrega'};
const numbers=['deadline_days','revisions','support_days','late_fine','late_interest','cancel_fine','notice_days'];
export function buildContractBody(p,charges,form,today){
 const f={};
 for(const [key,value] of Object.entries(form)){f[key]=String(value??'').trim();if(f[key].length>4000)fail('Campo muito longo');}
 for(const [key,label] of Object.entries(required))if(!f[key])fail('Preencha: '+label);
 for(const key of numbers)if(f[key]){if(!/^\d{1,4}([.,]\d{1,2})?$/.test(f[key]))fail('Número inválido');f[key]=Number(f[key].replace(',','.')).toLocaleString('pt-BR',{useGrouping:false});}
 const opt=(label,value)=>value?`, ${label} ${value}`:'';
 const monthly=Number(p.effective_monthly||0),total=Number(p.total_cents||0);
 const price=[];
 if(total)price.push(`Pelo serviço, o CONTRATANTE pagará ${money(total)}${p.entry_cents?`, sendo ${money(p.entry_cents)} de entrada e ${money(total-p.entry_cents)} de restante`:''}.`);
 if(monthly)price.push(`Mensalidade de ${money(monthly)}.`);
 if(charges.length)price.push('Vencimentos:',...charges.slice(0,36).map(c=>`- ${dateBr(c.due)}: ${money(c.amount_cents)} (${c.kind})`));
 const unscheduled=total-charges.filter(c=>c.kind!=='mensalidade').reduce((sum,c)=>sum+c.amount_cents,0);
 if(total&&unscheduled>0)price.push(`Saldo de ${money(unscheduled)}: ${f.balance_terms||'a pagar na entrega do projeto'}.`);
 if(f.payment_instructions)price.push('Forma de pagamento: '+f.payment_instructions);
 price.push(`Em caso de atraso: multa de ${f.late_fine||'2'}% e juros de ${f.late_interest||'1'}% ao mês, proporcionais aos dias.`);
 const clauses=[
  ['OBJETO',[`Prestação dos seguintes serviços no projeto "${p.name}":`,f.scope,...(f.excluded?['Não estão incluídos: '+f.excluded]:[])]],
  ['PRAZO',[`A entrega será feita em até ${f.deadline_days} dias úteis, contados do pagamento da entrada (ou da assinatura, se não houver entrada) e do envio, pelo CONTRATANTE, dos textos, imagens e acessos necessários. Atrasos nesses envios prorrogam o prazo na mesma medida.`]],
  ['PREÇO E PAGAMENTO',price],
  ['REVISÕES, GARANTIA E SUPORTE',[`Estão incluídas ${f.revisions||'2'} rodadas de ajustes antes da entrega final. A CONTRATADA corrigirá sem custo falhas do que foi entregue, comunicadas em até ${f.support_days||'90'} dias após a entrega. Funções novas ou mudanças de escopo são orçadas à parte.`]],
  ['DOMÍNIO E HOSPEDAGEM',[f.hosting||'Os custos de domínio e hospedagem são de responsabilidade do CONTRATANTE.']],
  ['OBRIGAÇÕES',['A CONTRATADA executará os serviços com zelo técnico e manterá o CONTRATANTE informado do andamento. O CONTRATANTE fornecerá as informações e materiais, que declara ter direito de usar, responderá aos pedidos de aprovação e efetuará os pagamentos.']],
  ['DIREITOS DE USO',['Após o pagamento integral, o CONTRATANTE poderá usar livremente o que foi desenvolvido para o seu negócio. Bibliotecas e ferramentas de terceiros seguem as próprias licenças, e a CONTRATADA pode reaproveitar componentes genéricos. A CONTRATADA pode citar o trabalho em seu portfólio.']],
  ['PROTEÇÃO DE DADOS',['As partes manterão sigilo sobre informações confidenciais e tratarão dados pessoais conforme a Lei nº 13.709/2018 (LGPD), apenas para cumprir este contrato.']],
  ['RESCISÃO',[`Qualquer parte pode encerrar o contrato mediante aviso por escrito${monthly?` com ${f.notice_days||'30'} dias de antecedência`:''}. São devidos os serviços já executados. Em caso de desistência sem culpa da outra parte antes da entrega, a parte que desistir pagará multa de ${f.cancel_fine||'20'}% sobre o saldo não executado. Ficam preservados os direitos previstos no Código de Defesa do Consumidor, quando aplicável.`]],
  ...(f.extra?[['CONDIÇÕES ESPECIAIS',[f.extra]]]:[]),
  ['ASSINATURA ELETRÔNICA E FORO',[`As partes assinam este contrato eletronicamente, pelo GOV.BR ou outro meio que comprove autoria e integridade, e reconhecem essa forma como válida (MP nº 2.200-2/2001, art. 10, § 2º, e Lei nº 14.063/2020). Fica eleito o foro de ${f.city_forum}.`]]];
 return ['CONTRATO DE PRESTAÇÃO DE SERVIÇOS','',
  `CONTRATANTE: ${f.client_name}, CPF/CNPJ ${f.client_document}, endereço ${f.client_address}${opt('e-mail',f.client_email)}${opt('telefone',f.client_phone)}${opt('representado(a) por',f.client_signer)}.`,
  `CONTRATADA: ${f.company_name}, CPF/CNPJ ${f.company_document}, endereço ${f.company_address}${opt('e-mail',f.company_email)}${opt('telefone',f.company_phone)}${opt('representada por',f.responsible)}.`,
  'As partes acima ajustam o seguinte:',
  ...clauses.flatMap(([title,text],i)=>['',`CLÁUSULA ${i+1} - ${title}`,...text]),
  '',`${f.city_forum}, ${dateBr(today)}.`,
  '','______________________________________',`CONTRATANTE: ${f.client_signer||f.client_name}`,
  '','______________________________________',`CONTRATADA: ${f.responsible||f.company_name}`].join('\n');
}
export async function generateRemoteContract(db,projectId,form,today){
 const {p,charges}=await remoteContractForm(db,projectId,today),body=buildContractBody(p,charges,form,today),v=key=>String(form[key]??'').trim();
 const id=await createRemoteContract(db,projectId,body);
 // Guarda no cadastro para não digitar de novo. Na empresa só preenche o que estava vazio.
 await db.execute({sql:"UPDATE clients SET document=?,address=?,email=coalesce(nullif(?,''),email),phone=coalesce(nullif(?,''),phone) WHERE id=?",args:[v('client_document'),v('client_address'),v('client_email'),v('client_phone'),p.client_id]});
 const company={name:'company_name',document:'company_document',address:'company_address',email:'company_email',phone:'company_phone',responsible:'responsible',city_forum:'city_forum',payment_instructions:'payment_instructions'};
 await db.execute({sql:`UPDATE company_settings SET ${Object.keys(company).map(k=>`${k}=coalesce(nullif(${k},''),?)`).join(',')} WHERE id=1`,args:Object.values(company).map(v)});
 return id;
}
