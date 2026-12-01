import test from 'node:test';import assert from 'node:assert/strict';
import {openDatabase} from '../database.js';import {createProject} from '../projects.js';import {deliverProject,updateStage,addCost,editCost,deleteCost} from '../project_actions.js';
test('entrega, etapas e custos preservam validações e histórico',()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const id=createProject(db,{client_id:1,name:'Site',model:'aluguel',total:'200',monthly:'50',entry_due:'2024-01-01'});
 assert.throws(()=>updateStage(db,1,{status:'concluída',approval_state:'pendente',reason:'x'},1,'2024-03-01'));
 updateStage(db,1,{status:'concluída',approval_state:'não aplicável',started:'2024-01-01',completed:'2024-01-02',reason:'registro'},1,'2024-03-01');
 assert.equal(db.prepare('SELECT status FROM stages WHERE id=1').get().status,'concluída');
 deliverProject(db,id,{delivered:'2024-01-31'});assert.equal(db.prepare("SELECT count(*) n FROM charges WHERE kind='mensalidade'").get().n,12);
 assert.deepEqual(db.prepare("SELECT due FROM charges WHERE kind='mensalidade' ORDER BY due LIMIT 3").all().map(x=>x.due),['2024-02-29','2024-03-31','2024-04-30']);
 assert.throws(()=>deliverProject(db,id,{delivered:'2024-01-31'}));
 const cost=addCost(db,id,{kind:'criação',description:'Tema',amount:'100',start_on:'2024-01-01',reason:'Registro'},1);
 editCost(db,cost,{kind:'criação',description:'Tema novo',amount:'150',start_on:'2024-01-01',reason:'Correção'},1);
 assert.throws(()=>deleteCost(db,cost,{reason:'erro'},1));deleteCost(db,cost,{reason:'erro',confirm:'sim'},1);
 assert.equal(db.prepare('SELECT deleted FROM project_costs WHERE id=?').get(cost).deleted,1);
 assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE event='custo do projeto'").get().n,3);
 }finally{db.close();}});
