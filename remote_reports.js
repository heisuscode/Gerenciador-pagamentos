async function queryRows(db,sql,args=[]){return (await db.execute({sql,args})).rows.map(row=>({...row}));}
﻿import {dateValue} from './diagnostics.js';import {costsBetween} from './finance.js';
const methods=['Pix','dinheiro','transferência','cartão de crédito','cartão de débito','boleto','outra'];
const allowed={model:['aluguel','venda'],charge_status:['pendente','parcialmente paga','paga','atrasada','cancelada'],client_status:['ativo','inativo'],diagnostic_status:['não solicitado','pendente','em análise','concluído','enviado'],stage_status:['não iniciada','em andamento','aguardando aprovação','concluída']};
function bad(message='Filtro inválido'){const e=new Error(message);e.status=400;throw e;}
export function reportFilters(args){const f={};for(const k of ['start','end']){const v=String(args[k] ?? '').trim();f[k]=v?dateValue(v):'';}if(f.start && f.end && f.start>f.end)bad('Período inválido');for(const k of ['client_id','project_id','plan_id']){const v=String(args[k] ?? '').trim();if(v && (!/^\d{1,18}$/.test(v)||BigInt(v)<1n))bad();f[k]=v;}f.method=String(args.method ?? '').trim();if(f.method && !methods.includes(f.method))bad('Forma de pagamento inválida');for(const [k,options] of Object.entries(allowed)){const v=String(args[k] ?? '').trim();if(v && !options.includes(v))bad();f[k]=v;}f.project_status=String(args.project_status ?? '').trim();if(Array.from(f.project_status).length>100)bad();return f;}
const status="CASE WHEN c.cancelled=1 THEN 'cancelada' WHEN coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)>=c.amount_cents THEN 'paga' WHEN c.due<date('now','localtime') THEN 'atrasada' WHEN coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)>0 THEN 'parcialmente paga' ELSE 'pendente' END";
function projectConditions(f){const w=[],p=[];for(const [k,c] of [['project_id','p.id'],['plan_id','p.plan_id'],['model','p.model'],['project_status','p.status']])if(f[k]){w.push(c+'=?');p.push(f[k]);}return [w,p];}
export async function remoteFinancialReport(db,f,today){
 if(['client_status','diagnostic_status','stage_status'].some(k=>f[k]))bad('Filtro operacional não se aplica ao relatório financeiro');
 const [w,p]=projectConditions(f);if(f.client_id){w.push('cl.id=?');p.push(f.client_id);}if(f.charge_status){w.push('('+status+')=?');p.push(f.charge_status);}const base=w.join(' AND ')||'1=1';let charges=[];
 if(!f.method){const cw=[base],cp=[...p];if(f.charge_status!=='cancelada')cw.push('c.cancelled=0');for(const [key,op] of [['start','>='],['end','<=']])if(f[key]){cw.push('c.due'+op+'?');cp.push(f[key]);}
 charges=(await queryRows(db,`SELECT c.id,c.kind,c.due,c.amount_cents,c.cancelled,${status} charge_status,cl.name client,p.name project,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE ${cw.join(' AND ')} ORDER BY c.due,c.id`,cp));}
 const pw=[base],pp=[...p];for(const [key,op] of [['start','>='],['end','<=']])if(f[key]){pw.push('pay.paid_on'+op+'?');pp.push(f[key]);}if(f.method){pw.push('pay.method=?');pp.push(f.method);}
 const payments=(await queryRows(db,`SELECT pay.paid_on,pay.method,pay.principal_cents,pay.interest_cents,cl.name client,p.name project,c.kind FROM active_payments pay JOIN charges c ON c.id=pay.charge_id JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE ${pw.join(' AND ')} ORDER BY pay.paid_on,pay.id`,pp));
 const [costWhere,costArgs]=projectConditions(f);if(f.client_id){costWhere.push('p.client_id=?');costArgs.push(f.client_id);}
 const rows=(await queryRows(db,`SELECT pc.*,p.name project,cl.name client FROM project_costs pc JOIN projects p ON p.id=pc.project_id JOIN clients cl ON cl.id=p.client_id WHERE pc.deleted=0 AND ${costWhere.join(' AND ')||'1=1'} ORDER BY cl.name,p.name,pc.start_on`,costArgs));
 const first=f.start || [today,...rows.map(c=>c.start_on)].sort()[0],last=f.end || today,groups=new Map();
 for(const c of rows){if(!groups.has(c.project_id))groups.set(c.project_id,{client:c.client,project:c.project,creation:0,maintenance:0});groups.get(c.project_id)[c.kind==='criação'?'creation':'maintenance']+=costsBetween([c],first,last);}
 const costs=[...groups.values()],costs_total=costs.reduce((a,c)=>a+c.creation+c.maintenance,0),received=payments.reduce((a,p)=>a+p.principal_cents+p.interest_cents,0);
 return {charges,payments,costs,costs_total,cost_period:[first,last],profit:!f.method&&!f.charge_status?received-costs_total:null,forecast:!f.method?charges.filter(c=>!c.cancelled).reduce((a,c)=>a+c.amount_cents,0):null,pending:!f.method?charges.filter(c=>!c.cancelled).reduce((a,c)=>a+Math.max(0,c.amount_cents-c.paid),0):null,received};
}
export async function remoteReportOptions(db){return {clients:(await queryRows(db,'SELECT id,name FROM clients ORDER BY name')),projects:(await queryRows(db,'SELECT id,name FROM projects ORDER BY name')),plans:(await queryRows(db,'SELECT id,name,deleted FROM plans ORDER BY name')),project_statuses:(await queryRows(db,'SELECT DISTINCT status FROM projects ORDER BY status')).map(x=>x.status),methods};}
export async function remoteOperationalReport(db,f){
 if(f.method || f.charge_status)bad('Filtro financeiro não se aplica ao relatório operacional');
 const [projectWhere,projectArgs]=projectConditions(f),cw=[],ca=[];
 if(f.client_id){cw.push('cl.id=?');ca.push(f.client_id);}
 if(projectWhere.length){cw.push('EXISTS (SELECT 1 FROM projects p WHERE p.client_id=cl.id AND '+projectWhere.join(' AND ')+')');ca.push(...projectArgs);}
 if(f.client_status){cw.push('cl.active=?');ca.push(Number(f.client_status==='ativo'));}
 function period(w,a,col){for(const [key,op] of [['start','>='],['end','<=']])if(f[key]){w.push(col+op+'?');a.push(f[key]);}}
 const clientWhere=[...cw],clientArgs=[...ca];period(clientWhere,clientArgs,'substr(cl.created_at,1,10)');
 const clients=(await queryRows(db,`SELECT cl.id,cl.name,cl.company,cl.active,cl.created_at FROM clients cl WHERE ${clientWhere.join(' AND ')||'1=1'} ORDER BY cl.name,cl.id`,clientArgs));
 const dw=[...cw],da=[...ca];if(f.diagnostic_status){dw.push('d.status=?');da.push(f.diagnostic_status);}period(dw,da,'d.requested');
 const diagnostics=(await queryRows(db,`SELECT d.id,d.status,d.realized,d.requested,d.completed,d.sent,cl.name client FROM diagnostics d JOIN clients cl ON cl.id=d.client_id WHERE ${dw.join(' AND ')||'1=1'} ORDER BY d.id`,da));
 const sw=[...cw],sa=[...ca];if(projectWhere.length){sw.push(...projectWhere);sa.push(...projectArgs);}if(f.stage_status){sw.push('s.status=?');sa.push(f.stage_status);}period(sw,sa,'s.started');
 const stages=(await queryRows(db,`SELECT p.id project_id,p.name project,p.model,p.status project_status,cl.name client,s.name stage,s.status stage_status,s.started,s.completed FROM stages s JOIN projects p ON p.id=s.project_id JOIN clients cl ON cl.id=p.client_id WHERE ${sw.join(' AND ')||'1=1'} ORDER BY p.id,s.id`,sa));
 const groups=new Map();for(const s of stages){const key=JSON.stringify([s.stage,s.stage_status]);if(!groups.has(key))groups.set(key,new Set());groups.get(key).add(s.project_id);}
 const stage_counts=[...groups].map(([k,v])=>[...JSON.parse(k),v.size]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:0);
 return {clients,diagnostics,stages,stage_counts,active:clients.filter(c=>c.active===1).length,inactive:clients.filter(c=>c.active===0).length,realized:diagnostics.filter(d=>d.realized===1).length,pending_diagnostics:diagnostics.filter(d=>['pendente','em análise'].includes(d.status)).length};
}

export async function remoteChargesCsvRows(db){const charges=await queryRows(db,'SELECT cl.name client,p.name project,c.kind,c.due,c.amount_cents,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid,c.cancelled FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id');return [['cliente','projeto','tipo','vencimento','valor_centavos','pago_centavos','cancelada','saldo_centavos'],...charges.map(c=>[c.client,c.project,c.kind,c.due,c.amount_cents,c.paid,c.cancelled?'sim':'não',c.cancelled?0:Math.max(0,c.amount_cents-c.paid)])];}
