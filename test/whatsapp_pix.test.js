import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { createRemoteApp } from '../remote_server.js';

test('WhatsApp da cobrança: gera o Pix do saldo e um link só com o código', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-wpix-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    const hash = readFileSync(new URL('./reminders.test.js', import.meta.url), 'utf8').match(/'(scrypt:[^']+)'/)[1];
    await db.execute({ sql: 'INSERT INTO users(email,password_hash) VALUES (?,?)', args: ['teste@example.test', hash] });
    await db.execute("UPDATE company_settings SET name='Empresa',city_forum='Brasilia',pix_key='teste@example.test'");
    await db.execute("INSERT INTO clients(name,whatsapp) VALUES ('Cliente','(61) 90000-0000')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,32500,'entregue')");
    await db.execute("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'mensalidade',32500,'2030-01-06')");
    await db.execute("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method) VALUES (1,2500,0,'2026-01-01','Pix')");
    const agent = request.agent(createRemoteApp({ db, secret: 'a'.repeat(40) }));
    const csrf = (await agent.get('/login')).text.match(/name="csrf" value="([^"]+)"/)[1];
    await agent.post('/login').type('form').send({ csrf, email: 'teste@example.test', password: 'test-password-example' });
    const page = (await agent.get('/cobrancas/1/whatsapp')).text;
    assert.match(page, /5406300\.00/); // saldo, não o valor cheio
    const links = [...page.matchAll(/href="(https:\/\/wa\.me\/5561900000000\?text=[^"]+)"/g)].map(m => decodeURIComponent(m[1].split('text=')[1]));
    assert.equal(links.length, 2, page.slice(page.indexOf('Atualizar links') - 900, page.indexOf('Atualizar links') + 500));
    assert.match(links[1], /^000201.*6304[0-9A-F]{4}$/);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
