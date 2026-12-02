import {withTransaction} from './remote_database.js';
import {cents} from './plans.js';
import {checkedUrl} from './clients.js';
import {dateValue} from './diagnostics.js';
import {projectSummary,costsBetween} from './finance.js';
import {costCategories,chargeOverview,projectListSql} from './projects.js';
const query=async(db,sql,args=[])=> (await db.execute({sql,args})).rows.map(row=>({...row}));
function bad(message='Dados inválidos',status=400){const e=new Error(message);e.status=status;throw e;}
function localTodayDate(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
async function recordReceipt(tx,chargeId,amount,paidOn,method){await tx.execute({sql:"INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method,note,interest_applied) VALUES (?,?,0,?,?,?,0)",args:[chargeId,amount,paidOn,method,'Recebido no cadastro do projeto']});}
export const listRemoteProjects=(db,today=localTodayDate())=>query(db,projectListSql,[today]);
export async function createRemoteProject(db,form){
 const client=Number(form.client_id),name=String(form.name??'').trim(),model=String(form.model??'');
 if(!Number.isSafeInteger(client)||client<=0||!name||!['aluguel','venda'].includes(model))bad();
 const total=cents(form.total),down=String(form.entry??'').trim()?cents(form.entry):Math.ceil(total/2),monthly=cents(form.monthly||'0');
 if(down>total||(model==='venda'&&monthly))bad();
 const due=dateValue(String(form.entry_due??''));if(!due)bad('Data inválida');
 const expected=dateValue(String(form.expected??'').trim()),restDue=dateValue(String(form.rest_due??'').trim()),site=checkedUrl(String(form.site??'')),repo=checkedUrl(String(form.repo??'')),planId=String(form.plan_id??'').trim();
  const entryPaid=String(form.entry_paid??'')==='sim',restPaid=String(form.rest_paid??'')==='sim',today=localTodayDate(),methods=['Pix','dinheiro','transferência','cartão de crédito','cartão de débito','boleto','outra'];
  const payDate=(raw,fallback)=>{const v=dateValue(String(raw??'').trim())||fallback;if(!v||v>today)bad('Data de pagamento inválida');return v;},payMethod=raw=>{const m=String(raw??'').trim();if(!methods.includes(m))bad('Forma de pagamento inválida');return m;};
  const entryWhen={date:entryPaid?payDate(form.entry_paid_on,due):null,method:entryPaid?payMethod(form.entry_method):null},restWhen={date:restPaid?payDate(form.rest_paid_on,expected||due):null,method:restPaid?payMethod(form.rest_method):null};
 return withTransaction(db,async tx=>{
  if(!(await query(tx,'SELECT 1 FROM clients WHERE id=? AND active=1',[client])).length)bad('Cliente ativo obrigatório');
  const plan=planId?(await query(tx,'SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0',[planId]))[0]:null;if(planId&&!plan)bad('Plano indisponível');
  const result=await tx.execute({sql:'INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,expected,site,repo,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',args:[client,name,String(form.description??''),String(form.kind??''),model,'aguardando entrada',total,down,monthly,expected,site,repo,String(form.notes??'')]});
  const id=Number(result.lastInsertRowid);
  if(plan)await tx.execute({sql:'UPDATE projects SET plan_id=?,plan_name=?,plan_initial_cents=?,plan_monthly_cents=?,plan_deadline=?,contracted_services=? WHERE id=?',args:[plan.id,plan.name,plan.initial_cents,plan.monthly_cents,plan.deadline,String(form.contracted_services??'').trim()||plan.services,id]});
  for(const stage of ['Briefing','Design','Desenvolvimento','Testes','Entrega'])await tx.execute({sql:'INSERT INTO stages(project_id,name) VALUES (?,?)',args:[id,stage]});
  const entryCharge=Number((await tx.execute({sql:'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)',args:[id,'entrada',down,due]})).lastInsertRowid);
  if(entryPaid&&down>0)await recordReceipt(tx,entryCharge,down,entryWhen.date,entryWhen.method);
  const restAmount=total-down;
  if((restDue||restPaid)&&restAmount>0){const restCharge=Number((await tx.execute({sql:'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)',args:[id,'restante',restAmount,restDue||restWhen.date]})).lastInsertRowid);if(restPaid)await recordReceipt(tx,restCharge,restAmount,restWhen.date,restWhen.method);}
  await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['projeto criado',String(id)]});return id;
 });
}
export async function remoteProjectDetails(db,id,today){
 const p=(await query(db,`SELECT p.*,c.name client,c.company,c.document,c.phone,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?`,[today,id]))[0];if(!p)bad('Projeto não encontrado',404);
 const safe_links={};for(const k of ['site','repo']){try{safe_links[k]=checkedUrl(p[k]||'');}catch{safe_links[k]='';}}
 const costs=await query(db,'SELECT * FROM project_costs WHERE project_id=? AND deleted=0 ORDER BY kind,start_on,id',[id]);
 const payments=await query(db,'SELECT pay.paid_on,pay.principal_cents+pay.interest_cents amount FROM active_payments pay JOIN charges c ON c.id=pay.charge_id WHERE c.project_id=?',[id]);
 const monthly=p.model==='aluguel'&&p.delivered&&p.status!=='cancelado'?p.effective_monthly:0,summary=projectSummary(costs,payments.map(r=>[r.paid_on,r.amount]),monthly,today);
 const forecast=await query(db,'SELECT amount_cents,due FROM charges WHERE project_id=? AND cancelled=0',[id]);summary.forecast_revenue=forecast.reduce((sum,c)=>sum+c.amount_cents,0);summary.forecast_until=[today,...forecast.map(c=>c.due)].sort().at(-1);summary.forecast_costs=costsBetween(costs,[today,...costs.map(c=>c.start_on)].sort()[0],summary.forecast_until);summary.forecast_profit=summary.forecast_revenue-summary.forecast_costs;
 const stages=await query(db,'SELECT * FROM stages WHERE project_id=?',[id]),charges=await query(db,'SELECT c.*,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c WHERE project_id=? ORDER BY due',[id]),cost_history=[];
 for(const row of await query(db,'SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC',['custo do projeto'])){try{const d=JSON.parse(row.details);if(d&&d.id===id)cost_history.push({created_at:row.created_at,...d});}catch{}}
 return {p,safe_links,costs,summary,cost_history,cost_categories:costCategories,stages,charges,...chargeOverview(charges),contracts:await query(db,'SELECT * FROM contracts WHERE project_id=? ORDER BY version DESC',[id]),today,overdue:charges.filter(c=>!c.cancelled&&c.due<today&&c.amount_cents>c.paid).length,completedStages:stages.filter(s=>s.status==='concluída').length};
}
