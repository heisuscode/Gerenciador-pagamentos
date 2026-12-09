import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';
import { crc16, listReminders } from '../remote_reminders.js';

test('lembretes: só mensalidade a vencer em 5 dias, com Pix, uma vez só, e API com token', async () => {
  assert.equal(crc16('123456789'), '29B1');
  const dir = mkdtempSync(join(tmpdir(), 'heisus-reminder-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    await db.execute("UPDATE company_settings SET name='Empresa Teste',city_forum='Brasília/DF',pix_key='teste@example.test'");
    await db.execute("INSERT INTO clients(name,email) VALUES ('Cliente','cliente@example.test')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,9990,'entregue')");
    for (const [kind, due] of [['mensalidade', '2030-01-06'], ['mensalidade', '2030-01-07'], ['entrada', '2030-01-03']]) {
      await db.execute({ sql: 'INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,?,9990,?)', args: [kind, due] });
    }
    const list = await listReminders(db, '2030-01-01');
    assert.deepEqual(list.map(r => r.charge_id), [1]);
    assert.match(list[0].pix, /br\.gov\.bcb\.pix.*540599\.90.*BRASILIA/i);
    assert.equal(list[0].pix.slice(-4), crc16(list[0].pix.slice(0, -4)));

    assert.match(list[0].html, /HEISUS[\s\S]*R\$ 99,90[\s\S]*Heisus Code - Empresa Teste/);
    await db.execute("UPDATE clients SET name='<script>x'");
    assert.doesNotMatch((await listReminders(db, '2030-01-01'))[0].html, /<script>/);
    const token = 't'.repeat(40);
    const app = createRemoteApp({ db, secret: 'a'.repeat(40), apiToken: token });
    assert.equal((await request(app).get('/api/lembretes')).status, 401);
    assert.equal((await request(createRemoteApp({ db, secret: 'a'.repeat(40) })).get('/api/lembretes')).status, 404);
    assert.equal((await request(app).post('/api/lembretes/1/enviado').set('Authorization', 'Bearer ' + token)).status, 200);
    assert.deepEqual(await listReminders(db, '2030-01-01'), []);

    // Nota fiscal anexada à cobrança.
    const hash = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    const agent = request.agent(createRemoteApp({ db, secret: 'a'.repeat(40), signedStorageAllowed: true }));
    let csrf = (await agent.get('/login')).text.match(/name="csrf" value="([^"]+)"/)[1];
    await agent.post('/login').type('form').send({ csrf, email: 'teste@example.test', password: 'test-password-example' });
    csrf = (await agent.get('/cobrancas/1')).text.match(/name="csrf" value="([^"]+)"/)[1];
    assert.match((await agent.get('/cobrancas/1')).text, /Abrir Emissor Nacional/);
    const pdf = Buffer.from('%PDF-1.4 teste %%EOF');
    const sent = await agent.post('/cobrancas/1/nota').field('csrf', csrf).attach('pdf', pdf, { filename: 'nota.pdf', contentType: 'application/pdf' });
    assert.equal(sent.status, 303);
    assert.match((await agent.get('/cobrancas/1')).text, /Baixar nota fiscal/);
    assert.deepEqual(Buffer.from((await agent.get('/cobrancas/1/nota.pdf')).body), pdf);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('script do Google: envia, só confirma o que foi enviado, e o WhatsApp é só para o dono', () => {
  const enviados = [], confirmados = [], chamadas = [];
  const props = { HEISUS_API_TOKEN: 'token', CALLMEBOT_NUMERO: '5500000000000', CALLMEBOT_APIKEY: 'chave-teste' };
  const sandbox = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: nome => props[nome] }) },
    UrlFetchApp: { fetch: (url, o) => { chamadas.push(url); if (o?.method === 'post') confirmados.push(url.split('/').at(-1)); return { getContentText: () => JSON.stringify({ emails: [{ email: 'ruim', confirmar: '/api/tarefas/atraso/1' }, { email: 'bom@example.test', confirmar: '/api/tarefas/atraso/2' }], aviso: { assunto: 'Resumo', texto: 'Maria deve', whatsapp: '1 atrasada' } }) }; } },
    MailApp: { sendEmail: to => { if (to === 'ruim') throw new Error('endereço inválido'); enviados.push(to); } },
  };
  runInNewContext(readFileSync(new URL('../docs/lembretes.gs', import.meta.url), 'utf8'), sandbox);
  assert.throws(() => sandbox.enviarLembretes(), /atraso\/1/);
  assert.deepEqual(enviados, ['bom@example.test', 'voce@example.com']);
  assert.deepEqual(confirmados, ['2']);
  const zap = chamadas.find(url => url.includes('callmebot'));
  assert.match(zap, /text=1%20atrasada$/);
  assert.doesNotMatch(zap, /Maria/);
});
