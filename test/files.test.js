import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';

test('documentos e comprovantes: anexa, baixa igual, recusa tipo errado e exclui', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-files-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    const hash = readFileSync(new URL('./reminders.test.js', import.meta.url), 'utf8').match(/'(scrypt:[^']+)'/)[1];
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    await db.execute("INSERT INTO clients(name) VALUES ('Cliente')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,9990,'entregue')");
    await db.execute("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'mensalidade',9990,'2030-01-06')");
    const agent = request.agent(createRemoteApp({ db, secret: 'a'.repeat(40), signedStorageAllowed: true }));
    const token = async path => { const r = await agent.get(path); const m = r.text.match(/name="csrf" value="([^"]+)"/); assert.ok(m, path + ' ' + r.status + ' ' + r.text.slice(0, 600)); return m[1]; };
    const loginToken = await token('/login');
    await agent.post('/login').type('form').send({ csrf: loginToken, email: 'teste@example.test', password: 'test-password-example' });
    const csrf = await token('/clientes/1/editar');
    const send = (path, data, filename) => agent.post(path).field('csrf', csrf).attach('pdf', data, { filename });
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2 * 1048576)]);

    assert.equal((await send('/cobrancas/1/comprovante', png, 'comprovação março.png')).status, 303);
    assert.equal((await send('/clientes/1/arquivos', Buffer.from('%PDF-1.4 doc'), 'cartão CNPJ.pdf')).status, 303);
    assert.equal((await send('/clientes/1/arquivos', Buffer.from('<script>'), 'x.pdf')).status, 400);
    assert.equal((await send('/clientes/1/arquivos', Buffer.alloc(5 * 1048576), 'grande.pdf')).status, 413);

    assert.match((await agent.get('/cobrancas/1')).text, /comprovação março\.png/);
    const page = (await agent.get('/clientes/1/editar')).text;
    assert.match(page, /cartão CNPJ\.pdf/);
    assert.match(page, /comprovação março\.png/);
    const file = await agent.get('/arquivos/1').buffer(true);
    assert.equal(file.headers['content-type'], 'image/png');
    assert.match(file.headers['content-disposition'], /^attachment/);
    assert.deepEqual(file.body, png);

    assert.equal((await agent.post('/arquivos/1/excluir').type('form').send({ csrf })).status, 400);
    assert.equal((await agent.post('/arquivos/1/excluir').type('form').send({ csrf, confirm: 'sim' })).status, 303);
    assert.equal((await agent.get('/arquivos/1')).status, 404);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
