import {cents} from './plans.js';
import {checkedUrl} from './clients.js';
import {dateValue} from './diagnostics.js';
function bad(message='Dados inválidos'){const e=new Error(message);e.status=400;throw e;}
export function chargeOverview(charges){
 const open=charges.filter(c=>!c.cancelled && c.amount_cents>c.paid);
 return {openBalance:open.reduce((sum,c)=>sum+c.amount_cents-c.paid,0),nextMonthly:open.find(c=>c.kind==='mensalidade') || null};
}
export const projectListSql=`SELECT p.*, c.name client, coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id ORDER BY p.id DESC`;
export function listProjects(db,today=new Date().toLocaleDateString('en-CA')){return db.prepare(projectListSql).all(today);}
export function createProject(db,form){
 const client=Number(form.client_id),name=String(form.name ?? '').trim(),model=String(form.model ?? '');
 if(!Number.isSafeInteger(client) || client<=0 || !db.prepare('SELECT 1 FROM clients WHERE id=? AND active=1').get(client))bad('Cliente ativo obrigatório');
 if(!name || !['aluguel','venda'].includes(model))bad();
 const total=cents(form.total),down=String(form.entry ?? '').trim()?cents(form.entry):Math.ceil(total/2);
 if(down>total)bad();
 const due=dateValue(String(form.entry_due ?? ''));if(!due)bad('Data inválida');
 const monthly=cents(form.monthly || '0');if(model==='venda' && monthly)bad('Venda não pode ter mensalidade');
 const expected=dateValue(String(form.expected ?? '').trim()),restDue=dateValue(String(form.rest_due ?? '').trim()),site=checkedUrl(String(form.site ?? '')),repo=checkedUrl(String(form.repo ?? ''));
 const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
 const entryPaid=form.entry_paid==='sim',restPaid=form.rest_paid==='sim',methods=['Pix','dinheiro','transferência','cartão de crédito','cartão de débito','boleto','outra'];
 const payInfo=(paid,rawDate,fallback,rawMethod)=>{if(!paid)return null;const date=dateValue(String(rawDate??'').trim())||fallback,method=String(rawMethod??'').trim();if(!date||date>today||!methods.includes(method))bad('Dados do recebimento inválidos');return {date,method};};
 const firstPay=payInfo(entryPaid,form.entry_paid_on,due,form.entry_method),secondPay=payInfo(restPaid,form.rest_paid_on,expected||due,form.rest_method);
 const planId=String(form.plan_id ?? '').trim();
 db.exec('BEGIN IMMEDIATE');
 try {
  const plan=planId?db.prepare('SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0').get(planId):null;
  if(planId && !plan)bad('Plano indisponível');
  const p=db.prepare('INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,expected,site,repo,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(client,name,String(form.description ?? ''),String(form.kind ?? ''),model,'aguardando entrada',total,down,monthly,expected,site,repo,String(form.notes ?? ''));
  const id=Number(p.lastInsertRowid);
  if(plan){const services=String(form.contracted_services ?? '').trim() || plan.services;db.prepare('UPDATE projects SET plan_id=?,plan_name=?,plan_initial_cents=?,plan_monthly_cents=?,plan_deadline=?,contracted_services=? WHERE id=?').run(plan.id,plan.name,plan.initial_cents,plan.monthly_cents,plan.deadline,services,id);}
  const stage=db.prepare('INSERT INTO stages(project_id,name) VALUES (?,?)');for(const name of ['Briefing','Design','Desenvolvimento','Testes','Entrega'])stage.run(id,name);
  const addCharge=db.prepare('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)');
  const addPayment=db.prepare("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method,note,interest_applied) VALUES (?,?,0,?,?,?,0)");
  const first=Number(addCharge.run(id,'entrada',down,due).lastInsertRowid);
  if(firstPay && down>0)addPayment.run(first,down,firstPay.date,firstPay.method,'Recebido no cadastro do projeto');
  const remaining=total-down;
  if((restDue||secondPay) && remaining>0){const second=Number(addCharge.run(id,'restante',remaining,restDue||secondPay.date).lastInsertRowid);if(secondPay)addPayment.run(second,remaining,secondPay.date,secondPay.method,'Recebido no cadastro do projeto');}
  db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('projeto criado',String(id));db.exec('COMMIT');return id;
 }catch(e){db.exec('ROLLBACK');throw e;}
}

import {projectSummary,costsBetween,monthlyCents} from './finance.js';
export const costCategories={'criação':['Template ou tema','Plugins e licenças','Freelancer','Banco de imagens','Horas terceirizadas','Outros'],'manutenção':['Hospedagem','Domínio','E-mail','APIs','Ferramentas SaaS','Suporte','Outros']};
export function projectDetails(db,id,today){
 const p=db.prepare(`SELECT p.*,c.name client,c.company,c.document,c.phone,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?`).get(today,id);
 if(!p){const e=new Error('Projeto não encontrado');e.status=404;throw e;}
 const safe_links={};for(const k of ['site','repo']){try{safe_links[k]=checkedUrl(p[k] || '');}catch{safe_links[k]='';}}
 const costs=db.prepare('SELECT * FROM project_costs WHERE project_id=? AND deleted=0 ORDER BY kind,start_on,id').all(id);
 const pays=db.prepare('SELECT pay.paid_on,pay.principal_cents+pay.interest_cents amount FROM active_payments pay JOIN charges c ON c.id=pay.charge_id WHERE c.project_id=?').all(id).map(r=>[r.paid_on,r.amount]);
 const monthly=p.model==='aluguel' && p.delivered && p.status!=='cancelado'?p.effective_monthly:0;
 const summary=projectSummary(costs,pays,monthly,today);
 const forecast=db.prepare('SELECT amount_cents,due FROM charges WHERE project_id=? AND cancelled=0').all(id);
 summary.forecast_revenue=forecast.reduce((sum,c)=>sum+c.amount_cents,0);
 summary.forecast_until=[today,...forecast.map(c=>c.due)].sort().at(-1);
 summary.forecast_costs=costsBetween(costs,[today,...costs.map(c=>c.start_on)].sort()[0],summary.forecast_until);
 summary.forecast_profit=summary.forecast_revenue-summary.forecast_costs;
 const stages=db.prepare('SELECT * FROM stages WHERE project_id=?').all(id),charges=db.prepare('SELECT c.*,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c WHERE project_id=? ORDER BY due').all(id);
 const cost_history=[];for(const r of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('custo do projeto')){try{const d=JSON.parse(r.details);if(d && d.id===id)cost_history.push({created_at:r.created_at,...d});}catch{}}
 return {p,safe_links,costs,summary,cost_history,cost_categories:costCategories,stages,charges,...chargeOverview(charges),contracts:db.prepare('SELECT * FROM contracts WHERE project_id=? ORDER BY version DESC').all(id),today,overdue:charges.filter(c=>!c.cancelled && c.due<today && c.amount_cents>c.paid).length,completedStages:stages.filter(s=>s.status==='concluída').length};
}

import {domainToASCII} from 'node:url';
function projectItem(db,id){const item=db.prepare('SELECT * FROM projects WHERE id=?').get(id);if(!item){const e=new Error('Não encontrado');e.status=404;throw e;}return item;}
export function getProjectEdit(db,id){const item=projectItem(db,id),history=[];for(const r of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('projeto corrigido')){try{const x=JSON.parse(r.details);if(x && x.id===id)history.push({created_at:r.created_at,...x});}catch{}}return {item,history};}
export function checkedDomain(value){const raw=String(value).trim().replace(/\.+$/,'');if(!raw)return '';const domain=domainToASCII(raw).toLowerCase(),labels=domain.split('.');if(!domain || domain.length>253 || labels.length<2 || labels.some(x=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)))bad('Informe apenas um domínio válido, sem protocolo ou caminho');return domain;}
export function editProject(db,id,form,userId){db.exec('BEGIN IMMEDIATE');try{
 const item=projectItem(db,id),name=String(form.name ?? '').trim(),reason=String(form.reason ?? '').trim();if(!name||!reason)bad('Nome e motivo são obrigatórios');const status=String(form.status ?? item.status);if(!['aguardando entrada','em negociação','em desenvolvimento','pausado','entregue','cancelado'].includes(status))bad('Situação inválida');
 const changes={name,expected:dateValue(String(form.expected ?? '').trim()),status};for(const k of ['description','kind','notes'])changes[k]=String(form[k] ?? '').trim();for(const k of ['site','repo'])changes[k]=checkedUrl(String(form[k] ?? ''));
 const domain=checkedDomain(form.domain_name ?? item.domain_name ?? ''),provider=String(form.hosting_provider ?? item.hosting_provider ?? '').trim();if(Array.from(provider).length>200)bad('Nome de hospedagem muito longo');changes.domain_name=domain||null;changes.hosting_provider=provider||null;
 for(const k of ['domain_renewal','hosting_renewal'])changes[k]=dateValue(String(form[k] ?? item[k] ?? '').trim());if(changes.domain_renewal && !domain)bad('Informe o domínio para registrar a renovação');if(changes.hosting_renewal && !provider)bad('Informe a hospedagem para registrar a renovação');
 const keys=Object.keys(changes);db.prepare(`UPDATE projects SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...keys.map(k=>changes[k]),id);db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('projeto corrigido',JSON.stringify({id,usuario_id:userId,motivo:reason,anterior:Object.fromEntries(keys.map(k=>[k,item[k]])),novo:changes}));db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}}
export function getProjectPlan(db,id){const item=projectItem(db,id),history=[];for(const r of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('plano do projeto alterado')){try{const d=JSON.parse(r.details);if(d && d.id===id)history.push({created_at:r.created_at,...d});}catch{}}return {item,plans:db.prepare('SELECT * FROM plans WHERE active=1 AND deleted=0 ORDER BY name').all(),history};}
export function changeProjectPlan(db,id,form,userId){const reason=String(form.reason ?? '').trim(),action=String(form.action ?? '');if(!reason||!['vincular','servicos','valores'].includes(action))bad('Ação e motivo obrigatórios');db.exec('BEGIN IMMEDIATE');try{const old=projectItem(db,id);let changes;
 if(action==='vincular'){const plan=db.prepare('SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0').get(String(form.plan_id ?? ''));if(!plan)bad('Plano indisponível');changes={plan_id:plan.id,plan_name:plan.name,plan_initial_cents:plan.initial_cents,plan_monthly_cents:plan.monthly_cents,plan_deadline:plan.deadline,contracted_services:plan.services};}
 else if(action==='servicos'){if(old.plan_id===null)bad('Vincule um plano antes de editar serviços');changes={contracted_services:String(form.contracted_services ?? '').trim()};}
 else {const total=cents(form.total),entry=cents(form.entry),monthly=cents(form.monthly);if(entry>total)bad('Entrada superior ao investimento');const paid=db.prepare('SELECT 1 FROM payments p JOIN charges c ON c.id=p.charge_id WHERE c.project_id=? LIMIT 1').get(id),charge=db.prepare("SELECT id FROM charges WHERE project_id=? AND kind='entrada' AND cancelled=0").all(id);if(old.delivered||old.status==='cancelado'||paid||charge.length!==1){const e=new Error('Valores só podem ser alterados antes de pagamentos, entrega ou cancelamento');e.status=409;throw e;}changes={total_cents:total,entry_cents:entry,monthly_cents:monthly};db.prepare('UPDATE charges SET amount_cents=? WHERE id=?').run(entry,charge[0].id);const rest=db.prepare("SELECT id FROM charges WHERE project_id=? AND kind='restante' AND cancelled=0").all(id);if(rest.length>1){const e=new Error('Revise as cobranças restantes antes de alterar valores');e.status=409;throw e;}if(rest.length)db.prepare('UPDATE charges SET amount_cents=? WHERE id=?').run(total-entry,rest[0].id);}
 const keys=Object.keys(changes);db.prepare(`UPDATE projects SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...keys.map(k=>changes[k]),id);db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('plano do projeto alterado',JSON.stringify({id,usuario_id:userId,motivo:reason,anterior:Object.fromEntries(keys.map(k=>[k,old[k]])),novo:changes}));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
