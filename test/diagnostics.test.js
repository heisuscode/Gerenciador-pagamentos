import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../database.js';
import {createDiagnostic, editDiagnostic, listDiagnostics} from '../diagnostics.js';
test('diagnósticos validam cliente, datas, filtros e registram histórico',()=>{
 const db=openDatabase(':memory:');
 try {
  db.prepare('INSERT INTO clients(name) VALUES (?)').run('Cliente');
  assert.throws(()=>createDiagnostic(db,{client_id:'1',requested:'2025-02-02',completed:'2025-02-01'},1));
  const id=createDiagnostic(db,{client_id:'1',status:'pendente',responsible:'Pessoa',requested:'2025-01-01'},1);
  assert.equal(listDiagnostics(db,{q:'Pessoa',status:'pendente'})[0].id,id);
  assert.throws(()=>editDiagnostic(db,id,{status:'concluído',reason:'',realized:'sim'},1));
  editDiagnostic(db,id,{status:'concluído',reason:'Correção',realized:'sim',completed:'2025-02-01'},1);
  const change=JSON.parse(db.prepare("SELECT details FROM audit WHERE event='diagnóstico corrigido'").get().details);
  assert.equal(change.anterior.status,'pendente'); assert.equal(change.novo.status,'concluído');
  db.prepare('UPDATE clients SET active=0').run();
  assert.throws(()=>createDiagnostic(db,{client_id:'1'},1),/arquivado/);
 } finally {db.close();}
});
