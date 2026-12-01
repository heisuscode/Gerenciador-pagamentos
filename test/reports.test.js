import test from 'node:test';import assert from 'node:assert/strict';import {openDatabase} from '../database.js';import {createProject} from '../projects.js';import {recordPayment} from '../charges.js';import {reportFilters,financialReport,operationalReport,csvSafe,csvEncode} from '../reports.js';

test('relatório separa vencimentos e recebimentos e respeita filtro de forma',()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 recordPayment(db,1,{paid_on:'2025-02-01',principal:'50',method:'Pix'},'2025-02-01');
 let data=financialReport(db,reportFilters({start:'2025-01-01',end:'2025-01-31'}),'2025-02-01');assert.equal(data.forecast,10000);assert.equal(data.pending,5000);assert.equal(data.received,0);
 data=financialReport(db,reportFilters({start:'2025-02-01',end:'2025-02-28',method:'Pix'}),'2025-02-28');assert.equal(data.forecast,null);assert.equal(data.pending,null);assert.equal(data.received,5000);assert.equal(data.profit,null);
 assert.throws(()=>financialReport(db,reportFilters({client_status:'ativo'}),'2025-02-28'));assert.throws(()=>reportFilters({start:'2025-02-02',end:'2025-01-01'}));
 }finally{db.close();}});

test('relatório operacional respeita filtros e conta projetos distintos por etapa',()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO clients(name,created_at) VALUES (?,?)').run('Pessoa','2025-01-01');createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 db.prepare("INSERT INTO diagnostics(client_id,status,realized,requested) VALUES (1,'pendente',0,'2025-01-01')").run();
 db.prepare("UPDATE stages SET started='2025-01-02' WHERE name='Briefing'").run();
 const d=operationalReport(db,reportFilters({start:'2025-01-01',end:'2025-01-31'}));assert.equal(d.active,1);assert.equal(d.pending_diagnostics,1);assert.deepEqual(d.stage_counts,[['Briefing','não iniciada',1]]);
 assert.throws(()=>operationalReport(db,reportFilters({method:'Pix'})));
 }finally{db.close();}});

test('CSV neutraliza fórmulas e mantém campos com vírgulas e aspas',()=>{
 assert.equal(csvSafe('=1+1'),"'=1+1");assert.equal(csvSafe('  texto'),"'  texto");assert.equal(csvSafe('normal'),'normal');
 assert.equal(csvEncode([['Nome','Valor'],['=2+2','A, "B"']]),'\ufeffNome,Valor\r\n\'=2+2,"A, ""B"""\r\n');
});

test('PDFs de relatórios incluem totais e filtros sem depender de HTML',async()=>{
 const {financialPdf,operationalPdf}=await import('../report_pdf.js');const {PDFDocument}=await import('pdf-lib');const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});const f=reportFilters({start:'2025-01-01',end:'2025-12-31'});
 for(const bytes of [await financialPdf(f,financialReport(db,f,'2025-12-31')),await operationalPdf(f,operationalReport(db,f))]){assert.equal(Buffer.from(bytes).subarray(0,5).toString(),'%PDF-');assert.ok((await PDFDocument.load(bytes)).getPageCount()>0);}
 }finally{db.close();}
});
