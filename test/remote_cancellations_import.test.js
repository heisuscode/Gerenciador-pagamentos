import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

test('cancelamentos, importação e condições funcionam no servidor remoto',()=>{
  const dir=mkdtempSync(join(tmpdir(),'heisus-remote-cancel-import-'));
  try{
    const database=new URL('../remote_database.js',import.meta.url).href;
    const server=new URL('../remote_server.js',import.meta.url).href;
    const url=pathToFileURL(join(dir,'db.sqlite')).href;
    const root=fileURLToPath(new URL('..',import.meta.url));
    const source=`
      import assert from 'node:assert/strict';
      import request from 'supertest';
      import {openRemoteDatabase,initializeRemoteDatabase} from ${JSON.stringify(database)};
      import {createRemoteApp} from ${JSON.stringify(server)};
      const db=openRemoteDatabase({url:process.argv[1]});
      try{
        await initializeRemoteDatabase(db);
        const hash='scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
        await db.execute({sql:"INSERT INTO users(email,password_hash,role) VALUES (?,?,'admin')",args:['teste@example.test',hash]});
        await db.execute("INSERT INTO clients(name) VALUES ('Pessoa')");
        const agent=request.agent(createRemoteApp({db,secret:'a'.repeat(40)}));
        let page=await agent.get('/login');
        let csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
        await agent.post('/login').type('form').send({csrf,email:'teste@example.test',password:'test-password-example'});

        page=await agent.get('/projetos/existentes');
        assert.equal(page.status,200);
        csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
        const key=page.text.match(/name="import_key" value="([^"]+)"/)[1];
        let r=await agent.post('/projetos/existentes').type('form').send({
          csrf,import_key:key,client_id:'1',name:'Aluguel Legado',model:'aluguel',status:'entregue',
          total:'100',entry:'0',monthly:'100',delivered:'2025-01-01',first_due:'2025-02-01',reason:'Migração',confirm:'sim'
        });
        assert.equal(r.status,302);
        assert.equal(r.headers.location,'/projetos/1');

        r=await agent.post('/projetos/existentes').type('form').send({
          csrf,import_key:key,client_id:'1',name:'Duplicado',model:'aluguel',status:'entregue',
          total:'100',entry:'0',monthly:'100',delivered:'2025-01-01',first_due:'2025-02-01',reason:'Migração',confirm:'sim'
        });
        assert.equal(r.status,409);

        page=await agent.get('/projetos/1/condicoes');
        assert.equal(page.status,200);
        assert.match(page.text,/Aluguel Legado/);
        r=await agent.post('/projetos/1/condicoes').type('form').send({
          csrf,action:'cobranca',kind:'mensalidade',due:'2099-03-05',amount:'100.00',reason:'Importar',confirm:'sim'
        });
        assert.equal(r.status,302);
        assert.equal((await db.execute('SELECT count(*) n FROM charges')).rows[0].n,1);

        r=await agent.post('/projetos/1/condicoes').type('form').send({
          csrf,action:'futuro',effective_on:'2099-03-01',first_due:'2099-03-10',anchor_day:'10',monthly:'150.00',reason:'Reajuste',confirm:'sim'
        });
        assert.equal(r.status,302);
        assert.equal((await db.execute('SELECT amount_cents,due FROM charges WHERE id=1')).rows[0].amount_cents,15000);
        assert.equal((await db.execute('SELECT due FROM charges WHERE id=1')).rows[0].due,'2099-03-10');

        page=await agent.get('/projetos/1/cancelamento');
        assert.equal(page.status,200);
        r=await agent.post('/projetos/1/cancelamento').type('form').send({
          csrf,notice_date:'2025-01-10',desired_date:'2025-02-15',treatment:'Acordado',notes:'Obs'
        });
        assert.equal(r.status,302);
        r=await agent.post('/cancelamentos/1/situacao').type('form').send({csrf,status:'agendado',reason:'Revisão'});
        assert.equal(r.status,302);
        r=await agent.post('/cancelamentos/1/encerrar').type('form').send({csrf,effective_date:'2025-02-15',reason:'Fim',confirm:'sim'});
        assert.equal(r.status,302);
        assert.equal((await db.execute('SELECT status FROM projects WHERE id=1')).rows[0].status,'cancelado');
        assert.equal((await db.execute('SELECT count(*) n FROM charges WHERE cancelled=0')).rows[0].n,1);
      }finally{
        db.close();
      }
    `;
    const r=spawnSync(process.execPath,['--input-type=module','-e',source,url],{cwd:root,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
  }finally{
    rmSync(dir,{recursive:true,force:true});
  }
});
