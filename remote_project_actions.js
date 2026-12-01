import {withTransaction} from './remote_database.js';
import {installmentDay} from './finance.js';
import {dateValue} from './diagnostics.js';
import {reason,costValues} from './project_actions.js';
const fields=['kind','description','category','amount_cents','period','start_on','end_on','notes'];
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
async function get(tx,sql,id){const r=await tx.execute({sql,args:[id]});if(!r.rows.length)fail('Não encontrado',404);return {...r.rows[0]};}
async function audit(tx,event,data){await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:[event,typeof data==='string'?data:JSON.stringify(data)]});}
function requiredDate(raw){const value=dateValue(String(raw??'').trim());if(!value)fail('Data inválida');return value;}
export async function deliverRemoteProject(db,id,form){
 return withTransaction(db,async tx=>{
  const p=await get(tx,'SELECT * FROM projects WHERE id=?',id);
  if(p.status==='cancelado')fail('Projeto cancelado.',409);
  if(p.delivered)fail('Entrega já registrada.',409);
  const existing=(await tx.execute({sql:"SELECT kind FROM charges WHERE project_id=? AND cancelled=0 AND kind IN ('restante','mensalidade')",args:[id]})).rows.map(r=>String(r.kind));
  if(existing.includes('mensalidade'))fail('Já existem cobranças; revisão manual necessária.',409);
  const delivery=requiredDate(form.delivered),firstRaw=String(form.first_due??''),first=p.model==='aluguel'?(firstRaw?requiredDate(firstRaw):installmentDay(delivery,1)):null;
  if(first&&first<delivery)fail('Vencimento anterior à entrega');
  await tx.execute({sql:'UPDATE projects SET delivered=?,first_due=?,status=? WHERE id=?',args:[delivery,first,'entregue',id]});
  if(!existing.includes('restante'))await tx.execute({sql:'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)',args:[id,'restante',p.total_cents-p.entry_cents,delivery]});
  if(first)for(let n=0;n<12;n++)await tx.execute({sql:'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)',args:[id,'mensalidade',p.monthly_cents,firstRaw?installmentDay(first,n):installmentDay(delivery,n+1)]});
  await audit(tx,'entrega registrada',String(id));
 });
}
async function costAudit(tx,projectId,why,before,after,userId){await audit(tx,'custo do projeto',{id:projectId,usuario_id:userId,motivo:why,anterior:before,novo:after});}
export async function addRemoteCost(db,projectId,form,userId){const v=costValues(form),why=reason(form);return withTransaction(db,async tx=>{await get(tx,'SELECT id FROM projects WHERE id=?',projectId);const r=await tx.execute({sql:`INSERT INTO project_costs(project_id,${fields.join(',')}) VALUES (?,${fields.map(()=>'?').join(',')})`,args:[projectId,...fields.map(k=>v[k])]});const id=Number(r.lastInsertRowid);await costAudit(tx,projectId,why,{}, {custo:id,...v},userId);return id;});}
export async function editRemoteCost(db,id,form,userId){const v=costValues(form),why=reason(form);return withTransaction(db,async tx=>{const old=await get(tx,'SELECT * FROM project_costs WHERE id=? AND deleted=0',id),changed=fields.filter(k=>old[k]!==v[k]);if(changed.length){await tx.execute({sql:`UPDATE project_costs SET ${changed.map(k=>`${k}=?`).join(',')} WHERE id=?`,args:[...changed.map(k=>v[k]),id]});await costAudit(tx,old.project_id,why,{custo:id,...Object.fromEntries(changed.map(k=>[k,old[k]]))},{custo:id,...Object.fromEntries(changed.map(k=>[k,v[k]]))},userId);}return {project_id:old.project_id,changed:changed.length>0};});}
export async function deleteRemoteCost(db,id,form,userId){const why=reason(form);if(form.confirm!=='sim')fail('Confirme a exclusão');return withTransaction(db,async tx=>{const old=await get(tx,'SELECT * FROM project_costs WHERE id=? AND deleted=0',id);await tx.execute({sql:'UPDATE project_costs SET deleted=1 WHERE id=?',args:[id]});await costAudit(tx,old.project_id,why,{custo:id,'situação':'ativo',...Object.fromEntries(fields.map(k=>[k,old[k]]))},{custo:id,'situação':'excluído'},userId);return old.project_id;});}

export async function updateRemoteStage(db,id,form,userId,today){
 const status=String(form.status ?? ''),state=String(form.approval_state ?? ''),why=String(form.reason ?? '').trim();if(!['não iniciada','em andamento','aguardando aprovação','concluída'].includes(status)||!['não informado','não aplicável','pendente','aprovado','rejeitado'].includes(state)||!why)fail('Situação, aprovação e motivo são obrigatórios');
 const dates={};for(const k of ['started','completed','approval_date']){dates[k]=dateValue(String(form[k] ?? '').trim());if(dates[k] && dates[k]>today)fail('Datas futuras não são permitidas');}
 const {started,completed,approval_date:approved}=dates,approver=String(form.approval_by ?? '').trim();
 if(status==='não iniciada' && (started||completed||approved||['aprovado','rejeitado'].includes(state)))fail('Etapa não iniciada não pode ter datas ou decisão');
 if(status!=='não iniciada' && !started)fail('Informe o início da etapa');if(status==='concluída' && !completed)fail('Informe a conclusão da etapa');if(status!=='concluída' && completed)fail('Conclusão exige etapa concluída');if(started && completed && completed<started)fail('Conclusão anterior ao início');
 if(['aprovado','rejeitado'].includes(state)){if(!approved||!approver||(started && approved<started))fail('Informe responsável e data válida da decisão');}else if(approved||approver)fail('Data e responsável só se aplicam a aprovação ou rejeição');if(status==='aguardando aprovação' && state!=='pendente')fail('A aprovação deve estar pendente');
 const changes={status,notes:String(form.notes ?? '').trim(),started,completed,approval:String(form.approval ?? '').trim(),checklist:String(form.checklist ?? '').trim(),approval_state:state,approval_date:approved,approval_by:approver || null};
 return withTransaction(db,async tx=>{const old=await get(tx,'SELECT * FROM stages WHERE id=?',id),keys=Object.keys(changes);await tx.execute({sql:`UPDATE stages SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`,args:[...keys.map(k=>changes[k]),id]});await audit(tx,'etapa corrigida',{id,usuario_id:userId,motivo:why,anterior:Object.fromEntries(keys.map(k=>[k,old[k]])),novo:changes});return old.project_id;});
}
const STAGE_STATUS_BY_VALUE={pendente:'não iniciada',fazendo:'em andamento',feito:'concluída'};
async function syncProjectStatusFromStages(tx,projectId,userId){const rows=(await tx.execute({sql:'SELECT status FROM stages WHERE project_id=?',args:[projectId]})).rows,total=rows.length;if(!total)return;const done=rows.filter(r=>r.status==='concluída').length,doing=rows.filter(r=>r.status==='em andamento'||r.status==='aguardando aprovação').length,project=await get(tx,'SELECT status FROM projects WHERE id=?',projectId);if(project.status==='cancelado')return;const next=done===total?'entregue':(done>0||doing>0?'em desenvolvimento':'aguardando entrada');if(next!==project.status){await tx.execute({sql:'UPDATE projects SET status=? WHERE id=?',args:[next,projectId]});await audit(tx,'situação do projeto',{id:projectId,usuario_id:userId,motivo:'Atualização automática pelas etapas',anterior:{status:project.status},novo:{status:next}});}}
export async function setRemoteStageStatus(db,id,value,userId,today){const status=STAGE_STATUS_BY_VALUE[String(value??'')];if(!status)fail('Situação inválida');return withTransaction(db,async tx=>{const old=await get(tx,'SELECT * FROM stages WHERE id=?',id),started=status==='não iniciada'?null:(old.started||today),completed=status==='concluída'?(old.completed||today):null;if(old.status!==status||old.started!==started||old.completed!==completed){await tx.execute({sql:'UPDATE stages SET status=?,started=?,completed=? WHERE id=?',args:[status,started,completed,id]});await audit(tx,'etapa corrigida',{id,usuario_id:userId,motivo:'Atualização de situação',anterior:{status:old.status,started:old.started,completed:old.completed},novo:{status,started,completed}});}await syncProjectStatusFromStages(tx,old.project_id,userId);return old.project_id;});}
export async function remoteStageHistory(db,id){const item=await get(db,'SELECT s.*,p.name project FROM stages s JOIN projects p ON p.id=s.project_id WHERE s.id=?',id),history=[];const rows=(await db.execute({sql:'SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC',args:['etapa corrigida']})).rows;for(const r of rows){try{const d=JSON.parse(r.details);if(d&&d.id===id)history.push({created_at:r.created_at,...d});}catch{}}return {item,history};}
