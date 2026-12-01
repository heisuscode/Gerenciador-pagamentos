import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

test('app.js, admin.js e api/index.js inicializam e autenticam localmente',()=>{
  const dir=mkdtempSync(join(tmpdir(),'heisus-entry-'));
  try{
    const appUrl=new URL('../app.js',import.meta.url).href;
    const adminUrl=new URL('../admin.js',import.meta.url).href;
    const apiUrl=new URL('../api/index.js',import.meta.url).href;
    const dbUrl=pathToFileURL(join(dir,'test.sqlite')).href;
    const root=fileURLToPath(new URL('..',import.meta.url));
    const source=`
      import assert from 'node:assert/strict';
      import request from 'supertest';
      import {getConfiguredApp} from ${JSON.stringify(appUrl)};
      import {ensureAdminUser} from ${JSON.stringify(adminUrl)};
      import handler from ${JSON.stringify(apiUrl)};
      const {app,db,isLocal}=await getConfiguredApp({HEISUS_SECRET:'s'.repeat(40),TURSO_DATABASE_URL:process.argv[1],NODE_ENV:'test'});
      try{
        assert.equal(isLocal,true);
        const created=await ensureAdminUser(db,'admin@example.test','senha-forte-1234');
        assert.equal(created.created,true);
        const agent=request.agent(app);
        const loginPage=await agent.get('/login');
        assert.equal(loginPage.status,200);
        assert.match(loginPage.text,/\\/static\\/style\\.css/);
        const css=await agent.get('/static/style.css');
        assert.equal(css.status,200);
        const csrf=loginPage.text.match(/name="csrf" value="([^"]+)"/)[1];
        const postLogin=await agent.post('/login').type('form').send({csrf,email:'admin@example.test',password:'senha-forte-1234'});
        assert.equal(postLogin.status,303);
        assert.equal(postLogin.headers.location,'/');
        const dash=await agent.get('/');
        assert.equal(dash.status,200);
        assert.match(dash.text,/Painel/);
        assert.equal(typeof handler,'function');
      }finally{
        db.close();
      }
    `;
    const r=spawnSync(process.execPath,['--input-type=module','-e',source,dbUrl],{cwd:root,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
  }finally{
    rmSync(dir,{recursive:true,force:true});
  }
});
