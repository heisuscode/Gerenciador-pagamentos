import test from 'node:test';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';
import { overdueReminders, dailyDigest, receiptPath } from '../remote_tasks.js';

test('atraso, resumo do dia, recibo por e-mail e link, e backup sem usuários', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-tasks-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    await db.execute("UPDATE company_settings SET name='Empresa Teste',city_forum='Cidade/GO',pix_key='teste@example.test'");
    await db.execute("INSERT INTO clients(name,email,whatsapp) VALUES ('Cliente','cliente@example.test','(61) 90000-0000')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,5000,'entregue')");
    // atrasada há 5 dias, atrasada há 1 dia (cedo demais), vence hoje
    for (const due of ['2030-01-05', '2030-01-09', '2030-01-10']) await db.execute({ sql: "INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'entrada',5000,?)", args: [due] });
    const late = await overdueReminders(db, '2030-01-10');
    assert.deepEqual(late.map(l => l.confirmar), ['/api/tarefas/atraso/1']);
    assert.match(late[0].html, /Venceu em 05\/01\/2030/);
    const digest = await dailyDigest(db, '2030-01-10');
    assert.match(digest.whatsapp, /1 vence\(m\) hoje.*2 atrasada/);
    assert.doesNotMatch(digest.whatsapp, /Cliente|Loja/);

    await db.execute("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method) VALUES (1,5000,0,'2026-01-01','Pix')");
    const hash = readFileSync(new URL('./reminders.test.js', import.meta.url), 'utf8').match(/'(scrypt:[^']+)'/)[1];
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    const token = 't'.repeat(40), secret = 'a'.repeat(40);
    const app = createRemoteApp({ db, secret, apiToken: token });
    const auth = path => request(app).get(path).set('Authorization', 'Bearer ' + token);
    const agent = request.agent(app);
    let csrf = (await agent.get('/login')).text.match(/name="csrf" value="([^"]+)"/)[1];
    await agent.post('/login').type('form').send({ csrf, email: 'teste@example.test', password: 'test-password-example' });
    csrf = (await agent.get('/cobrancas/1')).text.match(/name="csrf" value="([^"]+)"/)[1];

    assert.equal((await agent.post('/pagamentos/1/recibo/email').type('form').send({ csrf })).status, 303);
    assert.match((await agent.get('/cobrancas/1')).text, /Recibo na fila/);
    const queued = (await auth('/api/tarefas?so=recibos')).body.emails;
    assert.equal(Buffer.from(queued[0].anexo.base64, 'base64').toString('latin1', 0, 5), '%PDF-');
    await request(app).post(queued[0].confirmar).set('Authorization', 'Bearer ' + token);
    assert.deepEqual((await auth('/api/tarefas?so=recibos')).body.emails, []);

    const zap = (await agent.get('/pagamentos/1/recibo/whatsapp')).headers.location;
    assert.match(zap, /^https:\/\/wa\.me\/5561900000000\?text=/);
    const link = new URL(decodeURIComponent(zap).match(/http\S+\/r\/\S+/)[0]).pathname;
    assert.equal((await request(app).get(link)).headers['content-type'], 'application/pdf');
    assert.equal((await request(app).get(link.slice(0, -2) + 'xx')).status, 404);
    assert.equal((await request(app).get(receiptPath(secret, 1, Date.now() - 31 * 86400e3))).status, 404);

    assert.equal((await request(app).get('/api/backup')).status, 401);
    await db.execute("INSERT INTO attachments(client_id,name,mime,data) VALUES (1,'doc.pdf','application/pdf',x'25504446')");
    const backup = (await auth('/api/backup')).body;
    assert.equal(backup.dados.users, undefined);
    assert.equal(backup.dados.attachments[0].data, undefined);
    assert.equal(backup.dados.clients[0].name, 'Cliente');
    assert.equal((await auth('/api/backup/' + backup.arquivos[0].caminho)).body.toString(), '%PDF');
    assert.equal((await auth('/api/backup/users/1')).status, 404);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
