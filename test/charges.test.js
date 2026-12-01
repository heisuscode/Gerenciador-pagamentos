import test from 'node:test';import assert from 'node:assert/strict';import {openDatabase} from '../database.js';import {createProject} from '../projects.js';import {deliverProject} from '../project_actions.js';import {getCharge,recordPayment,voidPayment,cancelCharge} from '../charges.js';
test('recebimentos e estornos preservam saldo e juros por data',()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('a@example.test','hash');db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
 const id=createProject(db,{client_id:'1',name:'Site',model:'aluguel',total:'200',monthly:'150',entry_due:'2025-01-01'});deliverProject(db,id,{delivered:'2025-01-31',first_due:'2025-02-01'});
 assert.equal(getCharge(db,3,'2025-02-04').suggested_cents,2250);
 assert.throws(()=>recordPayment(db,3,{paid_on:'2025-02-04',principal:'151',method:'Pix'},'2025-02-04'));
 recordPayment(db,3,{paid_on:'2025-02-04',principal:'50',interest:'22.50',charge_interest:'on',interest_rate_pct:'5',method:'Pix'},'2025-02-04');
 assert.equal(getCharge(db,3,'2025-02-04').balance,10000);assert.equal(getCharge(db,3,'2025-02-04').suggested_cents,0);
 assert.throws(()=>voidPayment(db,1,{reason:'erro'},1,0));voidPayment(db,1,{reason:'erro',confirm:'sim'},1,0);
 assert.equal(getCharge(db,3,'2025-02-04').balance,15000);assert.throws(()=>voidPayment(db,1,{reason:'erro',confirm:'sim'},1,0));
 assert.throws(()=>cancelCharge(db,3,{reason:'erro',confirm:'sim'},1,0));
 }finally{db.close();}});
