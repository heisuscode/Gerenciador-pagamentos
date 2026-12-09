import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';

test('formulário gera o contrato, o PDF e guarda os dados no cadastro', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-contract-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    const hash = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    await db.execute("INSERT INTO clients(name) VALUES ('Cliente Teste')");
    const agent = request.agent(createRemoteApp({ db, secret: 'a'.repeat(40) }));
    let csrf = (await agent.get('/login')).text.match(/name="csrf" value="([^"]+)"/)[1];
    await agent.post('/login').type('form').send({ csrf, email: 'teste@example.test', password: 'test-password-example' });
    csrf = (await agent.get('/projetos')).text.match(/name="csrf" value="([^"]+)"/)[1];
    await agent.post('/projetos').type('form').send({ csrf, client_id: '1', name: 'Loja', model: 'venda', total: '1000', entry: '300', entry_due: '2025-01-10' });

    const page = await agent.get('/projetos/1/contrato');
    assert.equal(page.status, 200);
    assert.match(page.text, /name="client_document"/);

    const data = { csrf, action: 'gerar', client_name: 'Cliente Teste', client_document: '000.000.000-00', client_address: 'Rua A, 1', company_name: 'Empresa Teste', company_document: '00.000.000/0001-00', company_address: 'Rua B, 2', city_forum: 'Brasília/DF', scope: 'Loja virtual', deadline_days: '20' };
    assert.equal((await agent.post('/projetos/1/contrato').type('form').send({ ...data, scope: '' })).status, 400);
    const created = await agent.post('/projetos/1/contrato').type('form').send(data);
    assert.equal(created.headers.location, '/contratos/1');

    const body = (await db.execute('SELECT body FROM contracts WHERE id=1')).rows[0].body;
    assert.match(body, /000\.000\.000-00/);
    assert.match(body, /R\$ 1\.000,00/);
    assert.doesNotMatch(body, /\[preencher\]/);
    assert.match(body, /multa de 2% e juros de 1%/);
    assert.match(body, /Saldo de R\$ 700,00: a pagar na entrega/);
    assert.equal((await db.execute('SELECT document FROM clients WHERE id=1')).rows[0].document, '000.000.000-00');
    assert.equal((await db.execute('SELECT name FROM company_settings WHERE id=1')).rows[0].name, 'Empresa Teste');
    const pdf = await agent.get('/contratos/1/pdf');
    assert.equal(pdf.headers['content-type'], 'application/pdf');
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
