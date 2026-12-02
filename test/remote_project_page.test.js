import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';

test('página do projeto renderiza custo cadastrado e formata valores', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-project-page-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    const hash = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    const agent = request.agent(createRemoteApp({ db, secret: 'a'.repeat(40) }));

    let page = await agent.get('/login');
    let csrf = page.text.match(/name="csrf" value="([^"]+)"/)[1];
    const login = await agent.post('/login').type('form').send({ csrf, email: 'teste@example.test', password: 'test-password-example' });
    assert.equal(login.status, 303);
    page = await agent.get('/clientes');
    csrf = page.text.match(/name="csrf" value="([^"]+)"/)[1];

    assert.equal((await agent.post('/clientes').type('form').send({ csrf, name: 'Pessoa' })).status, 303);
    const project = await agent.post('/projetos').type('form').send({
      csrf, client_id: '1', name: 'Projeto', model: 'aluguel',
      total: '10000.00', entry: '5000.00', monthly: '250.00',
      entry_due: '2026-12-05', rest_due: '2027-01-05'
    });
    assert.equal(project.status, 303);

    const cost = await agent.post('/projetos/1/custos').type('form').send({
      csrf, kind: 'criação', description: 'Custo com máscara', amount: '1234.56',
      start_on: '2026-12-02', reason: 'Teste'
    });
    assert.equal(cost.status, 303);

    page = await agent.get('/projetos/1');
    assert.equal(page.status, 200);
    assert.match(page.text, /Custo com máscara/);
    assert.match(page.text, /R\$ 1\.234,56/);
  } finally {
    db.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch { /* O Windows pode manter o arquivo aberto por alguns instantes. */ }
  }
});
