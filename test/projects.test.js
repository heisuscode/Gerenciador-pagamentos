import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../database.js';
import {createProject,listProjects,projectDetails,editProject,changeProjectPlan} from '../projects.js';
test('criação gera etapas e entrada, registra plano e rejeita dados inconsistentes',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO clients(name) VALUES (?)').run('Cliente');
  const form={client_id:'1',name:'Site',model:'aluguel',total:'199.99',monthly:'50',entry_due:'2025-01-31',plan_id:'1'};
  const id=createProject(db,form);
  const project=listProjects(db).find(x=>x.id===id);
  assert.equal(project.entry_cents,10000);assert.equal(project.total_cents,19999);assert.ok(project.plan_name);
  assert.deepEqual(db.prepare('SELECT name FROM stages WHERE project_id=? ORDER BY id').all(id).map(x=>x.name),['Briefing','Design','Desenvolvimento','Testes','Entrega']);
  assert.equal(db.prepare('SELECT amount_cents FROM charges WHERE project_id=?').get(id).amount_cents,10000);
  assert.throws(()=>createProject(db,{...form,model:'venda'}));
  assert.throws(()=>createProject(db,{...form,plan_id:'999'}));
  assert.equal(listProjects(db).length,1);
 }finally{db.close();}
});

test('detalhes reúnem saldos, etapas e resumo de custos',()=>{
 const db=openDatabase(':memory:');try{db.prepare('INSERT INTO clients(name) VALUES (?)').run('Cliente');
 const id=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 const d=projectDetails(db,id,'2025-03-01');assert.equal(d.p.client,'Cliente');assert.equal(d.overdue,1);assert.equal(d.stages.length,5);assert.equal(d.summary.forecast_revenue,10000);assert.equal(d.summary.profit,0);
 }finally{db.close();}
});

test('resumo destaca mensalidade aberta e ignora cobranças canceladas e quitadas',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO clients(name) VALUES (?)').run('Cliente');
  const id=createProject(db,{client_id:'1',name:'Site',model:'aluguel',total:'200',monthly:'50',entry_due:'2025-01-01'});
  const insert=db.prepare('INSERT INTO charges(project_id,kind,amount_cents,due,cancelled) VALUES (?,?,?,?,?)');
  insert.run(id,'mensalidade',5000,'2025-02-01',1);
  insert.run(id,'mensalidade',5000,'2025-03-01',0);
  insert.run(id,'mensalidade',5000,'2025-04-01',0);
  db.prepare("INSERT INTO payments(charge_id,principal_cents,paid_on,method) VALUES (3,5000,'2025-03-01','Pix')").run();
  const d=projectDetails(db,id,'2025-03-15');
  assert.equal(d.nextMonthly.due,'2025-04-01');assert.equal(d.openBalance,15000);
  assert.equal(d.summary.received,5000);
 }finally{db.close();}
});

test('lista mostra valor da mensalidade vigente sem antecipar mudança futura',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare("INSERT INTO users(email,password_hash) VALUES ('admin@example.test','x')").run();
  db.prepare("INSERT INTO clients(name) VALUES ('Cliente')").run();
  const id=createProject(db,{client_id:'1',name:'Site',model:'aluguel',total:'200',monthly:'50',entry_due:'2025-01-01'});
  db.prepare("INSERT INTO rental_term_changes(project_id,effective_on,first_due,anchor_day,monthly_cents,reason,user_id) VALUES (?,'2025-06-01','2025-06-10',10,7000,'Ajuste',1)").run(id);
  assert.equal(listProjects(db,'2025-05-01')[0].effective_monthly,5000);
  assert.equal(listProjects(db,'2025-06-01')[0].effective_monthly,7000);
 }finally{db.close();}
});


test('edição de projeto registra histórico e valida domínio e hospedagem',()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const id=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 assert.throws(()=>editProject(db,id,{name:'Novo',reason:'',domain_name:'example.com'},1));assert.throws(()=>editProject(db,id,{name:'Novo',reason:'Correção',domain_renewal:'2025-01-01'},1));
 editProject(db,id,{name:'Novo',reason:'Correção',domain_name:'EXAMPLE.COM.',domain_renewal:'2025-01-01'},1);
 const item=db.prepare('SELECT * FROM projects WHERE id=?').get(id);assert.equal(item.name,'Novo');assert.equal(item.domain_name,'example.com');assert.equal(item.total_cents,20000);
 const change=JSON.parse(db.prepare("SELECT details FROM audit WHERE event='projeto corrigido'").get().details);assert.equal(change.anterior.name,'Site');assert.equal(change.novo.name,'Novo');
 }finally{db.close();}});


test('plano do projeto preserva captura e impede alterações financeiras após pagamento',()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const id=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 changeProjectPlan(db,id,{action:'vincular',plan_id:'1',reason:'Plano'},1);let p=db.prepare('SELECT * FROM projects WHERE id=?').get(id);assert.ok(p.plan_name);
 changeProjectPlan(db,id,{action:'valores',total:'300',entry:'120',monthly:'0',reason:'Ajuste'},1);assert.equal(db.prepare("SELECT amount_cents FROM charges WHERE kind='entrada'").get().amount_cents,12000);
 db.prepare("INSERT INTO payments(charge_id,principal_cents,paid_on,method) VALUES (1,100,'2025-01-01','Pix')").run();assert.throws(()=>changeProjectPlan(db,id,{action:'valores',total:'400',entry:'100',monthly:'0',reason:'x'},1));
 assert.equal(db.prepare('SELECT total_cents FROM projects WHERE id=?').get(id).total_cents,30000);
 }finally{db.close();}});

