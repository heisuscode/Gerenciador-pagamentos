import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { openDatabase } from '../database.js';
import { createApp } from '../server.js';
const hash = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
test('busca encontra cliente, projeto e cobrança sem aceitar curingas como texto genérico',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  db.prepare("INSERT INTO clients(name) VALUES ('Pessoa Exemplo')").run();
  db.prepare("INSERT INTO projects(client_id,name,model,status,total_cents,entry_cents) VALUES (1,'Site Exemplo','venda','aguardando entrada',10000,5000)").run();
  db.prepare("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'entrada',5000,'2026-01-01')").run();
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');const csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/buscar?q=Exemplo');assert.equal(page.status,200);assert.match(page.text,/Pessoa Exemplo/);assert.match(page.text,/Site Exemplo/);assert.match(page.text,/\/cobrancas\/1/);
  page=await agent.get('/buscar?q=%25');assert.equal(page.status,200);assert.doesNotMatch(page.text,/Pessoa Exemplo/);
 }finally{db.close();}
});
test('cadastro inválido explica o erro e oferece retorno',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/clientes');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  const response=await agent.post('/clientes').type('form').send({csrf,name:'Teste',whatsapp:'123'});
  assert.equal(response.status,400);assert.match(response.text,/WhatsApp inválido/);assert.match(response.text,/Voltar e corrigir/);
 }finally{db.close();}
});
test('cadastro concluído abre a lista e confirma que o cliente foi salvo',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});page=await agent.get('/clientes');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  const response=await agent.post('/clientes').type('form').send({csrf,name:'Cliente exemplo'});
  assert.equal(response.headers.location,'/clientes#lista');page=await agent.get('/clientes');assert.match(page.text,/Cliente cadastrado/);assert.match(page.text,/Cliente exemplo/);
 }finally{db.close();}
});
test('dados documentais informados no contrato entram na minuta sem alterar o cliente', async () => {
 const db=openDatabase(':memory:'); try {
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  db.prepare('INSERT INTO clients(name,document,address) VALUES (?,?,?)').run('Pessoa','documento antigo','endereço antigo');
  db.prepare("INSERT INTO projects(client_id,name,model,status,total_cents,entry_cents) VALUES (1,'Projeto','venda','aguardando entrada',10000,5000)").run();
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));
  let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos/1/contrato');assert.match(page.text,/name="contract_document"/);csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  page=await agent.post('/projetos/1/contrato').type('form').send({csrf,action:'preparar',contract_document:'123.456',contract_address:'Rua Exemplo',contract_phone:'1234567890'});
  assert.equal(page.status,200);assert.match(page.text,/CPF\/CNPJ: 123\.456/);assert.match(page.text,/endereço: Rua Exemplo/);
  assert.equal(db.prepare('SELECT document FROM clients WHERE id=1').get().document,'documento antigo');
  assert.equal(db.prepare('SELECT count(*) n FROM contracts').get().n,0);
  assert.equal((await agent.post('/projetos/1/contrato').type('form').send({csrf,body:'Minuta revisada 123.456'})).status,302);
  assert.equal(db.prepare('SELECT body FROM contracts').get().body,'Minuta revisada 123.456');
 } finally {db.close();}
});
test('login usa a tela original, exige CSRF e protege as rotas', async () => {
  const db = openDatabase(':memory:');
  try {
    db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
    const agent = request.agent(createApp({db,secret:'a'.repeat(40)}));
    assert.equal((await agent.get('/clientes')).status,302);
    assert.equal((await agent.post('/login').type('form').send({email:'teste@example.test',password:'test-password-example'})).status,403);
    const page = await agent.get('/login');
    assert.equal(page.status,200);
    assert.match(page.text,/Bem-vindo de volta/);
    const csrf = page.text.match(/name="csrf" value="([^"]+)"/)[1];
    const response = await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
    assert.equal(response.status,302);
    assert.equal(response.headers.location,'/');
    const list = await agent.get('/clientes');
    assert.equal(list.status,200);
    assert.match(list.text,/Cadastrar cliente/);
    const clientCsrf = list.text.match(/name="csrf" value="([^"]+)"/)[1];
    assert.equal((await agent.post('/clientes').type('form').send({csrf:clientCsrf,name:'Cliente teste'})).status,302);
    assert.match((await agent.get('/clientes')).text,/Cliente teste/);
  } finally {db.close();}
});


test('edição mantém histórico e WhatsApp prepara somente o link', async () => {
 const db=openDatabase(':memory:');
 try {
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));
  let page=await agent.get('/login'); let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/clientes'); csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/clientes').type('form').send({csrf,name:'Pessoa'});
  page=await agent.get('/clientes/1/editar'); assert.equal(page.status,200);
  assert.match(page.text,/Editar cliente/);
  assert.equal((await agent.post('/clientes/1/editar').type('form').send({csrf,name:'Alterado',reason:'Correção',active:'0'})).status,302);
  page=await agent.get('/clientes/1/editar'); assert.match(page.text,/Correção/); assert.match(page.text,/Alterado/);
  page=await agent.get('/clientes/1/whatsapp'); assert.equal(page.status,200);
  page=await agent.post('/clientes/1/whatsapp').type('form').send({csrf,number:'5511999999999',message:'Olá, Alterado!'});
  assert.equal(page.status,200); assert.match(page.text,/https:\/\/wa\.me\/5511999999999\?text=/);
  assert.equal((await agent.post('/clientes/1/whatsapp').type('form').send({csrf,number:'123',message:'Oi'})).status,400);
 } finally {db.close();}
});

test('planos são acessíveis apenas a administradores e mantêm a confirmação de exclusão',async()=>{
 const db=openDatabase(':memory:');
 try {
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));
  let page=await agent.get('/login'); let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/planos'); assert.equal(page.status,200); assert.match(page.text,/Planos de referência/);
  csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await agent.post('/planos').type('form').send({csrf,name:'Plano teste',initial:'100',monthly:'10',deadline:'7 dias'})).status,302);
  const id=db.prepare("SELECT id FROM plans WHERE name='Plano teste'").get().id;
  page=await agent.get(`/planos/${id}/editar`); assert.equal(page.status,200); assert.match(page.text,/Plano teste/);
  assert.equal((await agent.post(`/planos/${id}/editar`).type('form').send({csrf,name:'Alterado',initial:'100',monthly:'10',deadline:'7 dias',active:'1',reason:'Atualização'})).status,302);
  assert.equal((await agent.post(`/planos/${id}/excluir`).type('form').send({csrf,reason:'Retirado'})).status,400);
  assert.equal((await agent.post(`/planos/${id}/excluir`).type('form').send({csrf,reason:'Retirado',confirm:'sim'})).status,302);
  db.prepare("UPDATE users SET role='membro'").run();
  assert.equal((await agent.get('/planos')).status,403);
 }finally{db.close();}
});

test('diagnósticos preservam cadastro e edição nas telas',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));
  let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/diagnosticos');assert.equal(page.status,200);assert.match(page.text,/Registrar diagnóstico/);assert.match(page.text,/name="requested"/);
  csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await agent.post('/diagnosticos').type('form').send({csrf,client_id:'1',status:'pendente',realized:'não'})).status,302);
  page=await agent.get('/diagnosticos/1/editar');assert.equal(page.status,200);assert.match(page.text,/Editar diagnóstico/);
  assert.equal((await agent.post('/diagnosticos/1/editar').type('form').send({csrf,status:'concluído',realized:'sim',reason:'Correção'})).status,302);
  assert.match((await agent.get('/diagnosticos/1/editar')).text,/Correção/);
 }finally{db.close();}
});

test('configurações de juros e alertas exigem administrador',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));
  let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/configuracoes/juros');assert.equal(page.status,200);assert.match(page.text,/Taxa padrão de juros/);
  csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await agent.post('/configuracoes/juros').type('form').send({csrf,daily_rate_pct:'2',reason:'Revisão'})).status,302);
  assert.equal((await agent.get('/configuracoes/alertas')).status,200);
  assert.equal((await agent.post('/configuracoes/alertas').type('form').send({csrf,advance_days:'90',reason:'Revisão'})).status,302);
  db.prepare("UPDATE users SET role='membro'").run();
  assert.equal((await agent.get('/configuracoes/juros')).status,403);
  assert.equal((await agent.get('/configuracoes/alertas')).status,403);
 }finally{db.close();}
});

test('configurações da empresa preservam formulário e autorização',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/configuracoes/empresa');assert.equal(page.status,200);assert.match(page.text,/Dados da contratada/);assert.match(page.text,/name="payment_instructions"/);
  csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await agent.post('/configuracoes/empresa').type('form').send({csrf,name:'Empresa',website:'https://example.com'})).status,302);
  assert.match((await agent.get('/configuracoes/empresa')).text,/Empresa/);
  db.prepare("UPDATE users SET role='membro'").run();assert.equal((await agent.get('/configuracoes/empresa')).status,403);
 }finally{db.close();}
});

test('listagem e cadastro de projetos geram entrada e etapas',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');assert.equal(page.status,200);assert.match(page.text,/Novo projeto/);assert.match(page.text,/data-filter="aluguel"/);
  csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  const r=await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'aluguel',total:'199.99',monthly:'50',entry_due:'2025-01-31'});
  assert.equal(r.status,302);assert.equal(r.headers.location,'/projetos/1');
  assert.equal(db.prepare('SELECT count(*) n FROM stages').get().n,5);
 }finally{db.close();}
});

test('detalhes de projeto exibem abas, etapas e cobrança criada',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'aluguel',total:'200',entry_due:'2025-01-01'});
  page=await agent.get('/projetos/1');assert.equal(page.status,200);assert.match(page.text,/Custos e lucro/);assert.match(page.text,/Briefing/);assert.match(page.text,/entrada/);
 }finally{db.close();}
});

test('operações do projeto respondem nos formulários correspondentes',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'aluguel',total:'200',entry_due:'2024-01-01',monthly:'50'});
  assert.equal((await agent.post('/etapas/1').type('form').send({csrf,status:'concluída',approval_state:'não aplicável',started:'2024-01-01',completed:'2024-01-02',reason:'Registro'})).status,302);
  assert.match((await agent.get('/etapas/1/historico')).text,/Registro/);
  assert.equal((await agent.post('/projetos/1/custos').type('form').send({csrf,kind:'criação',description:'Tema',amount:'100',start_on:'2024-01-01',reason:'Registro'})).status,302);
  assert.equal((await agent.post('/custos/1/editar').type('form').send({csrf,kind:'criação',description:'Tema novo',amount:'150',start_on:'2024-01-01',reason:'Correção'})).status,302);
  assert.equal((await agent.post('/custos/1/excluir').type('form').send({csrf,reason:'Retirado',confirm:'sim'})).status,302);
  assert.equal((await agent.post('/projetos/1/entrega').type('form').send({csrf,delivered:'2024-01-31'})).status,302);
  assert.equal((await agent.post('/projetos/1/entrega').type('form').send({csrf,delivered:'2024-01-31'})).status,409);
 }finally{db.close();}
});

test('tela de cobrança registra e estorna recebimento',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
  page=await agent.get('/cobrancas/1');assert.equal(page.status,200);assert.match(page.text,/Registrar recebimento/);
  assert.equal((await agent.post('/cobrancas/1').type('form').send({csrf,paid_on:'2025-01-01',principal:'50',method:'Pix',interest_rate_pct:'5'})).status,302);
  page=await agent.get('/cobrancas/1');assert.match(page.text,/Estornar registro/);
  assert.equal((await agent.post('/pagamentos/1/estornar').type('form').send({csrf,reason:'Erro',confirm:'sim'})).status,302);
  assert.match((await agent.get('/cobrancas/1')).text,/Estornado/);
  page=await agent.get('/cobrancas/1/whatsapp');assert.equal(page.status,200);assert.match(page.text,/Preparar cobrança/);
 }finally{db.close();}
});

test('minutas permitem criar versões e registrar situação',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
  page=await agent.get('/projetos/1/contrato');assert.equal(page.status,200);assert.match(page.text,/Minuta de contrato/);
  assert.equal((await agent.post('/projetos/1/contrato').type('form').send({csrf,body:'Minuta teste'})).status,302);
  page=await agent.get('/contratos/1');assert.equal(page.status,200);assert.match(page.text,/versão 1/);assert.match(page.text,/contrato\?copiar=1/);
  assert.equal((await agent.post('/contratos/1/situacao').type('form').send({csrf,status:'gerado',event_date:'2025-01-01',reason:'Registro'})).status,302);
  assert.match((await agent.get('/contratos/1')).text,/Registro/);
  assert.match((await agent.get('/projetos/1/contrato?copiar=1')).text,/Minuta teste/);
 }finally{db.close();}
});


test('registro e download de PDF exigem CSRF e preservam o arquivo',async()=>{
 const db=openDatabase(':memory:');try{const {PDFDocument}=await import('pdf-lib');const doc=await PDFDocument.create();doc.addPage();const pdf=Buffer.from(await doc.save({useObjectStreams:false}));
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40),signedStorageAllowed:true}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});await agent.post('/projetos/1/contrato').type('form').send({csrf,body:'Minuta'});
  const draft=await agent.get('/contratos/1/pdf');assert.equal(draft.status,200);assert.equal(draft.headers['content-type'],'application/pdf');
  assert.equal((await agent.post('/contratos/1/assinado').field('signed_on','2025-01-01').field('confirm','sim').attach('pdf',pdf,{filename:'assinado.pdf',contentType:'application/pdf'})).status,403);
  assert.equal((await agent.post('/contratos/1/assinado').field('csrf',csrf).field('signed_on','2025-01-01').field('confirm','sim').attach('pdf',pdf,{filename:'assinado.pdf',contentType:'application/pdf'})).status,302);
  const downloaded=await agent.get('/contratos/1/assinado.pdf');assert.equal(downloaded.status,200);assert.deepEqual(downloaded.body,pdf);
 }finally{db.close();}
});

test('relatório financeiro apresenta os totais e filtros de forma',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
  const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
  page=await agent.get('/relatorios');assert.equal(page.status,200);assert.match(page.text,/Relatório financeiro/);assert.match(page.text,/R\$ 100,00/);
  page=await agent.get('/relatorios?method=Pix');assert.equal(page.status,200);assert.match(page.text,/Não aplicável/);
 }finally{db.close();}
});

test('relatórios operacionais e CSV mostram dados filtrados',async()=>{
 const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');
 const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
 page=await agent.get('/relatorios/operacionais');assert.equal(page.status,200);assert.match(page.text,/Relatórios operacionais/);assert.match(page.text,/Pessoa/);
 for(const path of ['/relatorios.csv','/relatorios/operacionais.csv','/exportar.csv']){const response=await agent.get(path);assert.equal(response.status,200);assert.match(response.headers['content-type'],/text\/csv/);}
 }finally{db.close();}
});

test('exportações PDF dos relatórios respondem com documentos legíveis',async()=>{
 const db=openDatabase(':memory:');try{const {PDFDocument}=await import('pdf-lib');db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);
 const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));const page=await agent.get('/login'),csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
 for(const path of ['/relatorios.pdf','/relatorios/operacionais.pdf']){const r=await agent.get(path);assert.equal(r.status,200);assert.match(r.headers['content-type'],/application\/pdf/);assert.ok((await PDFDocument.load(r.body)).getPageCount()>0);}
 }finally{db.close();}
});

test('gestão de usuários e troca de senha revogam a sessão',async()=>{
 const db=openDatabase(':memory:');try{
  db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
  page=await agent.get('/usuarios');assert.equal(page.status,200);assert.match(page.text,/Usuários autorizados/);csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await agent.post('/usuarios').type('form').send({csrf,email:'membro@example.test',password:'senha inicial segura',password_confirm:'senha inicial segura',role:'membro'})).status,302);
  assert.equal((await agent.post('/usuarios/1/situacao').type('form').send({csrf,active:'0',reason:'teste',confirm:'sim'})).status,409);
  page=await agent.get('/minha-senha');assert.equal(page.status,200);
  assert.equal((await agent.post('/minha-senha').type('form').send({csrf,current_password:'test-password-example',new_password:'nova senha bem segura',password_confirm:'nova senha bem segura'})).status,302);
  assert.equal((await agent.get('/usuarios')).headers.location,'/login');
 }finally{db.close();}
});

test('edição de projeto usa formulário e histórico originais',async()=>{
 const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login');let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 page=await agent.get('/projetos/1/editar');assert.equal(page.status,200);assert.match(page.text,/Editar projeto/);
 assert.equal((await agent.post('/projetos/1/editar').type('form').send({csrf,name:'Novo',status:'em desenvolvimento',reason:'Correção',domain_name:'example.com'})).status,302);
 assert.match((await agent.get('/projetos/1/editar')).text,/Correção/);
 }finally{db.close();}
});

test('plano do projeto exige administrador e captura valores',async()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login'),csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'venda',total:'200',entry_due:'2025-01-01'});
 page=await agent.get('/projetos/1/plano');assert.equal(page.status,200);assert.match(page.text,/Plano e condições/);assert.equal((await agent.post('/projetos/1/plano').type('form').send({csrf,action:'vincular',plan_id:'1',reason:'Contrato'})).status,302);assert.match((await agent.get('/projetos/1/plano')).text,/Contrato/);db.prepare("UPDATE users SET role='membro'").run();assert.equal((await agent.get('/projetos/1/plano')).status,403);
 }finally{db.close();}});

test('cancelamento pelo formulário mantém cobranças após encerramento',async()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login'),csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});page=await agent.get('/projetos');csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/projetos').type('form').send({csrf,client_id:'1',name:'Site',model:'aluguel',total:'200',monthly:'50',entry_due:'2025-01-01'});
 page=await agent.get('/projetos/1/cancelamento');assert.equal(page.status,200);assert.match(page.text,/Cancelar|Cancelamento/);
 assert.equal((await agent.post('/projetos/1/cancelamento').type('form').send({csrf,notice_date:'2025-01-01',desired_date:'2025-01-15',treatment:'Acordado'})).status,302);
 assert.equal((await agent.post('/cancelamentos/1/situacao').type('form').send({csrf,status:'agendado',reason:'Acordado'})).status,302);
 assert.equal((await agent.post('/cancelamentos/1/encerrar').type('form').send({csrf,effective_date:'2025-01-15',reason:'Concluído',confirm:'sim'})).status,302);
 page=await agent.get('/projetos/1/cancelamento');assert.equal(page.status,200);assert.match(page.text,/Concluído/);assert.equal(db.prepare('SELECT cancelled FROM charges').get().cancelled,0);
 }finally{db.close();}});

test('importação e condições financeiras preservam cobrança existente',async()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login'),csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});
 page=await agent.get('/projetos/existentes');assert.equal(page.status,200);csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];const key=page.text.match(/name="import_key" value="([^"]+)"/)[1];
 assert.equal((await agent.post('/projetos/existentes').type('form').send({csrf,client_id:'1',name:'Site',model:'aluguel',status:'entregue',total:'200',entry:'100',monthly:'50',delivered:'2025-01-01',reason:'Importação',confirm:'sim',import_key:key})).status,302);
 page=await agent.get('/projetos/1/condicoes');assert.equal(page.status,200);assert.match(page.text,/Adicionar cobrança existente/);
 assert.equal((await agent.post('/projetos/1/condicoes').type('form').send({csrf,action:'cobranca',kind:'entrada',due:'2025-01-01',amount:'100',reason:'Registro',confirm:'sim'})).status,302);
 assert.equal((await agent.post('/projetos/1/condicoes').type('form').send({csrf,action:'cobranca',kind:'entrada',due:'2025-01-01',amount:'100',reason:'Registro',confirm:'sim'})).status,409);
 }finally{db.close();}});

test('painel exibe indicadores e listas navegáveis',async()=>{const db=openDatabase(':memory:');try{db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test',hash);db.prepare('INSERT INTO clients(name) VALUES (?)').run('Pessoa');const agent=request.agent(createApp({db,secret:'a'.repeat(40)}));let page=await agent.get('/login'),csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});page=await agent.get('/');assert.equal(page.status,200);assert.match(page.text,/Visão geral/);assert.match(page.text,/Faturamento/);assert.match(page.text,/\/painel\/atrasadas/);assert.match(page.text,/relatorios\?start=/);page=await agent.get('/painel/clientes');assert.equal(page.status,200);assert.match(page.text,/Pessoa/);assert.equal((await agent.get('/painel/inexistente')).status,404);}finally{db.close();}});

