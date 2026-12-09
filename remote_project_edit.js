import {withTransaction} from './remote_database.js';import {checkedDomain} from './projects.js';import {checkedUrl} from './clients.js';import {dateValue} from './diagnostics.js';import {cents} from './plans.js';
function bad(message='Dados inválidos',status=400){const e=new Error(message);e.status=status;throw e;}
async function query(db,sql,args=[]){return (await db.execute({sql,args})).rows.map(r=>({...r}));}
async function item(db,id){const p=(await query(db,'SELECT * FROM projects WHERE id=?',[id]))[0];if(!p)bad('Não encontrado',404);return p;}
async function history(db,id,event){const result=[];for(const r of await query(db,'SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC',[event])){try{const d=JSON.parse(r.details);if(d&&d.id===id)result.push({created_at:r.created_at,...d});}catch{}}return result;}
async function record(tx,id,userId,reason,old,changes,event){const keys=Object.keys(changes);await tx.execute({sql:`UPDATE projects SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`,args:[...keys.map(k=>changes[k]),id]});await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:[event,JSON.stringify({id,usuario_id:userId,motivo:reason,anterior:Object.fromEntries(keys.map(k=>[k,old[k]])),novo:changes})]});}
export async function remoteProjectEdit(db,id){return {item:await item(db,id),history:await history(db,id,'projeto corrigido')};}
export async function editRemoteProject(db,id,form,userId){return withTransaction(db,async tx=>{const old=await item(tx,id),name=String(form.name??'').trim(),reason=String(form.reason??'').trim();if(!name||!reason)bad('Nome e motivo são obrigatórios');const status=String(form.status??old.status);if(!['aguardando entrada','em negociação','em desenvolvimento','pausado','entregue','cancelado'].includes(status))bad('Situação inválida');const changes={name,expected:dateValue(String(form.expected??'').trim()),status};for(const k of ['description','kind','notes'])changes[k]=String(form[k]??'').trim();for(const k of ['site','repo'])changes[k]=checkedUrl(String(form[k]??''));const domain=checkedDomain(form.domain_name??old.domain_name??''),provider=String(form.hosting_provider??old.hosting_provider??'').trim();if(Array.from(provider).length>200)bad('Nome de hospedagem muito longo');changes.domain_name=domain||null;changes.hosting_provider=provider||null;for(const k of ['domain_renewal','hosting_renewal'])changes[k]=dateValue(String(form[k]??old[k]??'').trim());if(changes.domain_renewal&&!domain)bad('Informe o domínio');if(changes.hosting_renewal&&!provider)bad('Informe a hospedagem');await record(tx,id,userId,reason,old,changes,'projeto corrigido');});}
export async function remoteProjectPlan(db,id){return {item:await item(db,id),plans:await query(db,'SELECT * FROM plans WHERE active=1 AND deleted=0 ORDER BY name'),history:await history(db,id,'plano do projeto alterado')};}
export async function changeRemoteProjectPlan(db,id,form,userId){const reason=String(form.reason??'').trim(),action=String(form.action??'');if(!reason||!['vincular','servicos','valores'].includes(action))bad('Ação e motivo obrigatórios');return withTransaction(db,async tx=>{const old=await item(tx,id);let changes;
 if(action==='vincular'){const plan=(await query(tx,'SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0',[String(form.plan_id??'')]))[0];if(!plan)bad('Plano indisponível');changes={plan_id:plan.id,plan_name:plan.name,plan_initial_cents:plan.initial_cents,plan_monthly_cents:plan.monthly_cents,plan_deadline:plan.deadline,contracted_services:plan.services};}
 else if(action==='servicos'){if(old.plan_id===null)bad('Vincule um plano antes de editar serviços');changes={contracted_services:String(form.contracted_services??'').trim()};}
 else{const total=cents(form.total),entry=cents(form.entry),monthly=cents(form.monthly);if(entry>total)bad('Entrada superior ao investimento');const paid=await query(tx,'SELECT 1 FROM payments p JOIN charges c ON c.id=p.charge_id WHERE c.project_id=? LIMIT 1',[id]),charge=await query(tx,"SELECT id FROM charges WHERE project_id=? AND kind='entrada' AND cancelled=0",[id]);if(old.delivered||old.status==='cancelado'||paid.length||charge.length!==1)bad('Valores só podem ser alterados antes de pagamentos, entrega ou cancelamento',409);changes={total_cents:total,entry_cents:entry,monthly_cents:monthly};await tx.execute({sql:'UPDATE charges SET amount_cents=? WHERE id=?',args:[entry,charge[0].id]});const rest=await query(tx,"SELECT id FROM charges WHERE project_id=? AND kind='restante' AND cancelled=0",[id]);if(rest.length>1)bad('Revise as cobranças restantes antes de alterar valores',409);if(rest.length)await tx.execute({sql:'UPDATE charges SET amount_cents=? WHERE id=?',args:[total-entry,rest[0].id]});}
 await record(tx,id,userId,reason,old,changes,'plano do projeto alterado');});}

// Muda a mensalidade a qualquer momento. Só mexe no que ainda vai vencer e não tem pagamento;
// atrasadas e já pagas ficam como estavam.
export async function changeRemoteMonthly(db,id,form,userId,today){
 const amount=cents(form.monthly),reason=String(form.reason??'').trim()||'Valor da mensalidade alterado';
 if(!(amount>0))bad('Informe um valor maior que zero');
 return withTransaction(db,async tx=>{
  const p=await item(tx,id);
  if(p.model!=='aluguel'||p.status==='cancelado')bad('Projeto sem mensalidade ativa',409);
  const open=`project_id=? AND kind='mensalidade' AND cancelled=0 AND due>=? AND NOT EXISTS(SELECT 1 FROM payments pay WHERE pay.charge_id=charges.id)`;
  const targets=await query(tx,`SELECT id,due,amount_cents FROM charges WHERE ${open} ORDER BY due,id`,[id,today]);
  // Lembrete já enviado com o valor antigo volta para a fila.
  await tx.execute({sql:`DELETE FROM charge_reminders WHERE charge_id IN (SELECT id FROM charges WHERE ${open} AND amount_cents<>?)`,args:[id,today,amount]});
  await tx.execute({sql:`UPDATE charges SET amount_cents=? WHERE ${open}`,args:[amount,id,today]});
  if(p.delivered){
   // Depois da entrega o histórico importa para os relatórios: registra a nova condição de hoje em diante.
   const later=await query(tx,'SELECT DISTINCT effective_on FROM rental_term_changes WHERE project_id=? AND effective_on>?',[id,today]);
   const first=targets[0]?.due??today;
   for(const effective of [today,...later.map(r=>r.effective_on)])await tx.execute({sql:'INSERT INTO rental_term_changes(project_id,effective_on,first_due,anchor_day,monthly_cents,reason,user_id) VALUES (?,?,?,?,?,?,?)',args:[id,effective,first,Number(first.slice(8)),amount,reason,userId]});
  }else await tx.execute({sql:'UPDATE projects SET monthly_cents=? WHERE id=?',args:[amount,id]});
  await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['mensalidade alterada',JSON.stringify({id,usuario_id:userId,motivo:reason,novo:{monthly_cents:amount},cobrancas:targets})]});
  return targets.length;
 });
}
