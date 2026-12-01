import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../database.js';
import { createPlan, editPlan, deletePlan, listPlans } from '../plans.js';
test('planos preservam referência e histórico, com exclusão lógica',()=>{
 const db=openDatabase(':memory:');
 try {
  const id=createPlan(db,{name:'Novo',initial:'199,99',monthly:'50',deadline:'7 dias',services:'Site'},7);
  assert.equal(listPlans(db).find(p=>p.id===id).initial_cents,19999);
  assert.throws(()=>editPlan(db,id,{name:'X',initial:'10',monthly:'1',deadline:'3 dias',active:'1',reason:''},7));
  editPlan(db,id,{name:'Novo nome',initial:'200',monthly:'50',deadline:'7 dias',active:'0',reason:'Revisão'},7);
  const record=JSON.parse(db.prepare("SELECT details FROM audit WHERE event='plano alterado'").get().details);
  assert.equal(record.anterior.name,'Novo'); assert.equal(record.novo.name,'Novo nome');
  assert.throws(()=>deletePlan(db,id,{reason:'Retirado'},7));
  deletePlan(db,id,{reason:'Retirado',confirm:'sim'},7);
  assert.equal(listPlans(db).some(p=>p.id===id),false);
  assert.equal(db.prepare('SELECT deleted FROM plans WHERE id=?').get(id).deleted,1);
  assert.throws(()=>createPlan(db,{name:'X',initial:'-1',monthly:'0',deadline:'1'},7));
 } finally {db.close();}
});
