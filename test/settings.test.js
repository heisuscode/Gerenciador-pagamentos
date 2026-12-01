import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../database.js';
import {updateRate,updateAlerts,updateCompany} from '../settings.js';
test('taxa e alertas exigem valores válidos e motivo e registram auditoria',()=>{
 const db=openDatabase(':memory:');try{
  assert.throws(()=>updateRate(db,{daily_rate_pct:'5.00001',reason:'X'},1));
  assert.throws(()=>updateRate(db,{daily_rate_pct:'5',reason:''},1));
  updateRate(db,{daily_rate_pct:'2,5',reason:'Revisão'},1);
  assert.equal(db.prepare('SELECT daily_rate_pct FROM finance_settings').get().daily_rate_pct,'2.5');
  assert.throws(()=>updateAlerts(db,{advance_days:'91',reason:'X'},1));
  assert.throws(()=>updateAlerts(db,{advance_days:' 5',reason:'X'},1));
  updateAlerts(db,{advance_days:'30',reason:'Revisão'},1);
  assert.equal(db.prepare('SELECT advance_days FROM alert_settings').get().advance_days,30);
  const log=JSON.parse(db.prepare("SELECT details FROM audit WHERE event='antecedência de alertas alterada'").get().details);
  assert.equal(log.nova,30); assert.equal(log.usuario_id,1);
 }finally{db.close();}
});

test('empresa valida campos, revalida administrador e audita somente nomes alterados',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('admin@example.test','hash');
  assert.throws(()=>updateCompany(db,{email:'inválido'},1,0));
  assert.throws(()=>updateCompany(db,{website:'http://example.com'},1,0));
  updateCompany(db,{name:'Empresa',email:'e@example.com',website:'https://example.com'},1,0);
  const log=JSON.parse(db.prepare("SELECT details FROM audit WHERE event='configuração da empresa alterada'").get().details);
  assert.deepEqual(log.campos,['name','email','website']);assert.equal(JSON.stringify(log).includes('e@example.com'),false);
  assert.throws(()=>updateCompany(db,{name:'Outro'},1,9));
  assert.equal(db.prepare('SELECT name FROM company_settings').get().name,'Empresa');
 }finally{db.close();}
});

