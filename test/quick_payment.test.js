import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../database.js';
import {createProject,changeProjectPlan} from '../projects.js';
import {deliverProject} from '../project_actions.js';
import {getCharge,recordPayment} from '../charges.js';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
import {openRemoteDatabase,initializeRemoteDatabase} from '../remote_database.js';
import {createRemoteProject} from '../remote_projects.js';import {recordRemotePayment,getRemoteCharge} from '../remote_charges.js';
import {deliverRemoteProject} from '../remote_project_actions.js';import {remoteDashboardData} from '../remote_dashboard.js';

test('marcar pago quita apenas o saldo e não permite registrar novamente',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare("INSERT INTO clients(name) VALUES ('Cliente')").run();
  createProject(db,{client_id:'1',name:'Projeto',model:'venda',total:'200',entry_due:'2025-01-01'});
  assert.throws(()=>recordPayment(db,1,{quitar:'sim',paid_on:'2025-01-03',method:'Pix'},'2025-01-02'));
  recordPayment(db,1,{principal:'30',paid_on:'2025-01-01',method:'Pix'},'2025-01-02');
  recordPayment(db,1,{quitar:'sim',paid_on:'2025-01-02',method:'Pix'},'2025-01-02');
  assert.equal(getCharge(db,1,'2025-01-02').balance,0);assert.equal(db.prepare('SELECT sum(principal_cents) n FROM payments').get().n,10000);
  assert.throws(()=>recordPayment(db,1,{quitar:'sim',paid_on:'2025-01-02',method:'Pix'},'2025-01-02'));
 }finally{db.close();}
});

test('altera valores das duas parcelas ainda não pagas e não duplica na entrega',()=>{
 const db=openDatabase(':memory:');try{
  db.prepare("INSERT INTO clients(name) VALUES ('Cliente')").run();
  const id=createProject(db,{client_id:'1',name:'Projeto',model:'venda',total:'200',entry_due:'2025-01-01',rest_due:'2025-02-01'});
  changeProjectPlan(db,id,{action:'valores',total:'300',entry:'120',monthly:'0',reason:'Ajuste'},1);
  assert.deepEqual(db.prepare('SELECT amount_cents FROM charges ORDER BY id').all().map(c=>c.amount_cents),[12000,18000]);
  deliverProject(db,id,{delivered:'2025-02-01'});assert.equal(db.prepare('SELECT count(*) n FROM charges').get().n,2);
 }finally{db.close();}
});

test('parcelas pendentes e recebidas alimentam o painel sem duplicar na entrega',()=>{
 const dir=mkdtempSync(join(tmpdir(),'heisus-pay-'));
 try{
  const root=fileURLToPath(new URL('..',import.meta.url)),url=pathToFileURL(join(dir,'test.sqlite')).href;
  const source=`import assert from 'node:assert/strict';import {openRemoteDatabase,initializeRemoteDatabase} from './remote_database.js';import {createRemoteProject} from './remote_projects.js';import {recordRemotePayment,getRemoteCharge} from './remote_charges.js';import {deliverRemoteProject} from './remote_project_actions.js';import {remoteDashboardData} from './remote_dashboard.js';const db=openRemoteDatabase({url:process.argv[1]});try{await initializeRemoteDatabase(db);await db.execute("INSERT INTO clients(name) VALUES ('Cliente')");const id=await createRemoteProject(db,{client_id:'1',name:'Projeto',model:'venda',total:'100.01',entry_due:'2025-01-01',rest_due:'2025-02-01',entry_paid:'sim',entry_paid_on:'2025-02-01',entry_method:'Pix'});const charges=(await db.execute('SELECT * FROM charges ORDER BY id')).rows;assert.equal(charges.length,2);assert.equal(charges[0].amount_cents,5001);assert.equal(charges[1].amount_cents,5000);let data=await remoteDashboardData(db,'2025-02-01');assert.equal(data.received,5001);await recordRemotePayment(db,Number(charges[1].id),{quitar:'sim',paid_on:'2025-02-01',method:'Pix'},'2025-02-01');assert.equal((await getRemoteCharge(db,Number(charges[1].id),'2025-02-01')).balance,0);await assert.rejects(()=>recordRemotePayment(db,Number(charges[1].id),{quitar:'sim',paid_on:'2025-02-01',method:'Pix'},'2025-02-01'));await deliverRemoteProject(db,id,{delivered:'2025-02-01'});assert.equal((await db.execute('SELECT count(*) n FROM charges')).rows[0].n,2);data=await remoteDashboardData(db,'2025-02-01');assert.equal(data.received,10001);}finally{db.close();}`;
  const r=spawnSync(process.execPath,['--input-type=module','-e',source,url],{cwd:root,encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
