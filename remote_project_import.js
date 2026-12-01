import {cents} from './plans.js';
import {dateValue} from './diagnostics.js';
import {installmentDay} from './finance.js';
import {withTransaction} from './remote_database.js';

function fail(message='Dados inválidos',status=400){
  const e=new Error(message);
  e.status=status;
  throw e;
}

function reqDate(v){
  const d=dateValue(String(v??'').trim());
  if(!d)fail('Data inválida');
  return d;
}

async function rows(db,sql,args=[]){
  return (await db.execute({sql,args})).rows.map(x=>({...x}));
}

async function row(db,sql,id){
  const r=(await rows(db,sql,[id]))[0];
  if(!r)fail('Não encontrado',404);
  return r;
}

async function history(db,id,action,reason,userId,before,after){
  await db.execute({
    sql:'INSERT INTO project_financial_changes(project_id,action,reason,user_id,before_json,after_json) VALUES (?,?,?,?,?,?)',
    args:[id,action,reason,userId,JSON.stringify(before),JSON.stringify(after)]
  });
}

export async function importRemoteProject(db,f,userId,today){
  const reason=String(f.reason??'').trim();
  const name=String(f.name??'').trim();
  const model=String(f.model??'');
  const status=String(f.status??'');
  const token=String(f.import_key??'');
  if(!reason||!name||!['aluguel','venda'].includes(model)||!['em negociação','em desenvolvimento','pausado','entregue'].includes(status)||f.confirm!=='sim'||!/^[a-zA-Z0-9_-]{32,80}$/.test(token))fail();
  const client=Number(f.client_id),total=cents(f.total),entry=cents(f.entry),monthly=cents(f.monthly);
  if(entry>total||model==='venda'&&monthly!==0)fail('Valores inválidos');
  const delivered=dateValue(String(f.delivered??'').trim()),first=dateValue(String(f.first_due??'').trim());
  if(status==='entregue'&&!delivered||['em negociação','em desenvolvimento'].includes(status)&&delivered||delivered&&delivered>today||first&&(!delivered||model!=='aluguel'||first<delivered))fail('Datas incompatíveis');
  return withTransaction(db,async tx=>{
    await row(tx,'SELECT id FROM clients WHERE id=? AND active=1',client);
    if((await rows(tx,'SELECT 1 FROM projects WHERE import_key=?',[token])).length)fail('Este cadastro já foi recebido',409);
    const res=await tx.execute({
      sql:'INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,delivered,first_due,imported,import_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)',
      args:[client,name,String(f.description??'').trim(),String(f.kind??'').trim(),model,status,total,entry,monthly,delivered,first,token]
    });
    const id=Number(res.lastInsertRowid);
    for(const s of ['Briefing','Design','Desenvolvimento','Testes','Entrega']){
      await tx.execute({sql:'INSERT INTO stages(project_id,name) VALUES (?,?)',args:[id,s]});
    }
    await history(tx,id,'projeto existente cadastrado',reason,userId,{},{status,model,total_cents:total,entry_cents:entry,monthly_cents:monthly,delivered,first_due:first});
    return id;
  });
}

export async function remoteConditionsContext(db,id,today){
  return {
    p:await row(db,'SELECT * FROM projects WHERE id=?',id),
    history:await rows(db,'SELECT * FROM project_financial_changes WHERE project_id=? ORDER BY id DESC',[id]),
    terms:await rows(db,'SELECT * FROM rental_term_changes WHERE project_id=? ORDER BY effective_on DESC',[id]),
    charges:await rows(db,'SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? ORDER BY c.due,c.id',[id]),
    today
  };
}

export async function changeRemoteConditions(db,id,f,userId,today){
  const action=String(f.action??''),reason=String(f.reason??'').trim();
  if(!reason||Array.from(reason).length>2000||f.confirm!=='sim'||!['entrega','futuro','cobranca'].includes(action))fail('Ação, confirmação e motivo são obrigatórios');
  return withTransaction(db,async tx=>{
    const p=await row(tx,'SELECT * FROM projects WHERE id=?',id);
    if(p.status==='cancelado')fail('Projeto cancelado exige revisão manual',409);
    if(action==='entrega'){
      const delivered=reqDate(f.delivered);
      if(!p.delivered||delivered>today)fail('Data de entrega inválida');
      if(delivered===p.delivered)return 'same_delivery';
      if(p.first_due&&delivered>p.first_due)fail('A entrega não pode superar o primeiro vencimento registrado',409);
      const earliest=(await rows(tx,"SELECT min(due) due FROM charges WHERE project_id=? AND kind='mensalidade'",[id]))[0]?.due;
      if(earliest&&delivered>earliest)fail('A entrega não pode superar uma mensalidade registrada',409);
      const rem=await rows(tx,"SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? AND c.kind='restante'",[id]);
      if(rem.length>1||rem.some(c=>c.payment_count||c.cancelled))fail('Cobrança restante com histórico exige intervenção manual',409);
      if(rem.length)await tx.execute({sql:'UPDATE charges SET due=? WHERE id=?',args:[delivered,rem[0].id]});
      await tx.execute({sql:'UPDATE projects SET delivered=? WHERE id=?',args:[delivered,id]});
      await history(tx,id,'correção de entrega',reason,userId,{delivered:p.delivered,restante:rem},{delivered,restante_id:rem[0]?.id??null});
      return 'ok';
    }
    if(action==='cobranca'){
      if(!p.imported)fail('Disponível apenas para projetos existentes importados',409);
      const kind=String(f.kind??''),due=reqDate(f.due),amount=cents(f.amount);
      if(!['entrada','restante','mensalidade','parcela','outros'].includes(kind)||amount<=0||['restante','mensalidade'].includes(kind)&&(!p.delivered||due<p.delivered)||kind==='mensalidade'&&p.model!=='aluguel')fail('Cobrança inválida');
      if(['entrada','restante'].includes(kind)&&(await rows(tx,'SELECT 1 FROM charges WHERE project_id=? AND kind=?',[id,kind])).length)fail('Cobrança desse tipo já existe',409);
      if(kind==='mensalidade'&&(await rows(tx,"SELECT 1 FROM charges WHERE project_id=? AND kind='mensalidade' AND substr(due,1,7)=?",[id,due.slice(0,7)])).length)fail('Já existe mensalidade nesse mês',409);
      if((await rows(tx,'SELECT 1 FROM charges WHERE project_id=? AND kind=? AND due=?',[id,kind,due])).length)fail('Cobrança duplicada',409);
      const res=await tx.execute({sql:'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)',args:[id,kind,amount,due]});
      const charge=Number(res.lastInsertRowid);
      await history(tx,id,'cobrança importada',reason,userId,{},{charge_id:charge,kind,amount_cents:amount,due});
      return 'ok';
    }
    if(p.model!=='aluguel'||!p.delivered)fail('Aluguel deve estar entregue',409);
    const effective=reqDate(f.effective_on),first=reqDate(f.first_due),rawDay=String(f.anchor_day??'');
    if(!/^\d{1,2}$/.test(rawDay)||Number(rawDay)<1||Number(rawDay)>31)fail('Dia inválido');
    const day=Number(rawDay),amount=cents(f.monthly),monthStart=first.slice(0,7)+'-01',nextMonth=installmentDay(monthStart,1),last=new Date(Date.parse(nextMonth+'T00:00:00Z')-86400000).getUTCDate();
    if(effective<today||first<effective||first<p.delivered||Number(first.slice(8))!==Math.min(day,last))fail('Datas ou dia de vencimento inválidos');
    if((await rows(tx,'SELECT 1 FROM rental_term_changes WHERE project_id=? AND effective_on>=?',[id,effective])).length)fail('Já há condições na mesma data ou posteriores',409);
    const candidates=await rows(tx,"SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? AND c.kind='mensalidade' AND c.cancelled=0 AND c.due>=? ORDER BY c.due,c.id",[id,effective]);
    if(!candidates.length||candidates.some(c=>c.payment_count))fail('Sem mensalidades futuras ou alguma tem pagamentos',409);
    const targets=[];
    for(let n=0;n<candidates.length;n++){
      const c=candidates[n];
      const month=installmentDay(monthStart,n),next=installmentDay(month,1),end=new Date(Date.parse(next+'T00:00:00Z')-86400000).getUTCDate(),due=month.slice(0,8)+String(Math.min(day,end)).padStart(2,'0');
      if((await rows(tx,"SELECT id FROM charges WHERE project_id=? AND kind='mensalidade' AND substr(due,1,7)=? AND id!=?",[id,due.slice(0,7),c.id])).length)fail('Vencimento conflitante',409);
      targets.push({id:c.id,due,amount_cents:amount});
    }
    const prior=(await rows(tx,'SELECT monthly_cents FROM rental_term_changes WHERE project_id=? AND effective_on<? ORDER BY effective_on DESC,id DESC LIMIT 1',[id,effective]))[0];
    const prevailing=prior?.monthly_cents??p.monthly_cents;
    if(prevailing===amount&&candidates.every((c,i)=>c.due===targets[i].due&&c.amount_cents===amount))return 'same_terms';
    for(const t of targets)await tx.execute({sql:'UPDATE charges SET due=?,amount_cents=? WHERE id=?',args:[t.due,t.amount_cents,t.id]});
    await tx.execute({sql:'INSERT INTO rental_term_changes(project_id,effective_on,first_due,anchor_day,monthly_cents,reason,user_id) VALUES (?,?,?,?,?,?,?)',args:[id,effective,first,day,amount,reason,userId]});
    await history(tx,id,'condições futuras alteradas',reason,userId,{charges:candidates},{effective_on:effective,first_due:first,anchor_day:day,monthly_cents:amount,charges:targets});
    return 'ok';
  });
}
