import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../database.js';
import { createClient, editClient, listClients } from '../clients.js';

test('cadastra, filtra e corrige cliente com histórico', () => {
 const db = openDatabase(':memory:');
 try {
  const id = createClient(db,{name:'  Pessoa  ',company:'Empresa',whatsapp:'+55 (11) 99999-9999'},1);
  assert.equal(listClients(db,{q:'Pess',status:'ativo'})[0].name,'Pessoa');
  assert.throws(() => editClient(db,id,{name:'Novo',reason:'',active:'0'},1), /motivo/i);
  editClient(db,id,{name:'Novo',reason:'Correção',active:'0'},1);
  assert.equal(listClients(db,{status:'ativo'}).length,0);
  assert.equal(listClients(db,{status:'inativo'})[0].name,'Novo');
  const change = JSON.parse(db.prepare("SELECT details FROM audit WHERE event='cliente corrigido'").get().details);
  assert.equal(change.anterior.name,'Pessoa'); assert.equal(change.novo.name,'Novo'); assert.equal(change.usuario_id,1);
  assert.throws(() => createClient(db,{name:'X',website:'javascript:alert(1)'},1), /Link inválido/);
  assert.throws(() => createClient(db,{name:'X',whatsapp:'123'},1), /WhatsApp inválido/);
  assert.throws(() => listClients(db,{q:'x'.repeat(201)}), /Busca muito longa/);
 } finally { db.close(); }
});
