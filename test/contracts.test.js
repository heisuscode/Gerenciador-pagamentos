import test from 'node:test';import assert from 'node:assert/strict';import {openDatabase} from '../database.js';import {createProject} from '../projects.js';import {createContract,contractDraft,updateContractStatus,contractInfo,validateContract} from '../contracts.js';
test('contratos criam versões e registram situação preservando histórico',()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const id=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 assert.match(contractDraft(db,id,'2025-01-01').body,/MINUTA OPERACIONAL/);assert.throws(()=>createContract(db,id,''));
 const first=createContract(db,id,'Minuta original');const second=createContract(db,id,'Nova minuta');assert.equal(second,2);assert.equal(contractDraft(db,id,'2025-01-01',first).body,'Minuta original');
 updateContractStatus(db,first,{status:'enviado',event_date:'2025-01-01',reason:'Envio'},1,'2025-01-02');const c=contractInfo(db,first,'2025-01-02');assert.equal(c.c.status,'enviado');assert.equal(c.history[0].motivo,'Envio');
 assert.throws(()=>updateContractStatus(db,first,{status:'gerado',event_date:'2025-01-03',reason:'x'},1,'2025-01-02'));
 assert.throws(()=>validateContract(db,first,{checked_on:'2025-01-02',result:'válido',confirm:'sim'},1,'2025-01-02'));
 }finally{db.close();}});

test('PDF informado como assinado é preservado e verificado sem validar assinaturas',async()=>{const db=openDatabase(':memory:');try{
 db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test','hash');const {PDFDocument}=await import('pdf-lib');const {registerSignedPdf,readSignedPdf,generateContractPdf}=await import('../contracts.js');
 db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const id=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});const contractId=createContract(db,id,'Texto da minuta');
 const draft=await generateContractPdf(db,contractId);assert.equal(Buffer.from(draft).subarray(0,5).toString(),'%PDF-');
 const doc=await PDFDocument.create();doc.addPage();const data=Buffer.from(await doc.save({useObjectStreams:false}));
 await assert.rejects(()=>registerSignedPdf(db,contractId,{confirm:'sim',signed_on:'2025-01-01'}, {originalname:'x.pdf',mimetype:'application/pdf',buffer:Buffer.from('invalido')},1,'2025-01-02',true));
 await registerSignedPdf(db,contractId,{confirm:'sim',signed_on:'2025-01-01'},{originalname:'x.pdf',mimetype:'application/pdf',buffer:data},1,'2025-01-02',true);
 assert.deepEqual(readSignedPdf(db,contractId),data);await assert.rejects(()=>registerSignedPdf(db,contractId,{confirm:'sim',signed_on:'2025-01-01'},{originalname:'x.pdf',mimetype:'application/pdf',buffer:data},1,'2025-01-02',true));
 assert.throws(()=>updateContractStatus(db,contractId,{status:'cancelado',event_date:'2025-01-02',reason:'x'},1,'2025-01-02'));
 validateContract(db,contractId,{checked_on:'2025-01-02',result:'válido',confirm:'sim'},1,'2025-01-02');
 }finally{db.close();}});


test('validação de PDF aceita amostra válida e rejeita amostras truncadas ou inválidas',async()=>{
 const {PDFDocument}=await import('pdf-lib');const {registerSignedPdf}=await import('../contracts.js');
 const doc=await PDFDocument.create();doc.addPage();const valid=Buffer.from(await doc.save({useObjectStreams:false}));
 const samples=[[valid,true],[Buffer.from('%PDF-1.7\n%%EOF'),false],[valid.subarray(0,valid.length-8),false],[Buffer.from('arquivo inválido'),false]];
 for(const [sample,expected] of samples){
  const db=openDatabase(':memory:');try{db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const p=createProject(db,{client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'}),id=createContract(db,p,'Teste');let accepted=true;try{await registerSignedPdf(db,id,{confirm:'sim',signed_on:'2025-01-01'},{originalname:'a.pdf',mimetype:'application/pdf',buffer:sample},1,'2025-01-02',true);}catch{accepted=false;}assert.equal(accepted,expected);}finally{db.close();}
 }
});
