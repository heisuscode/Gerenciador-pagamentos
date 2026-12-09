import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { receiptPdf } from '../receipt.js';

test('recibo: gera PDF do pagamento e recusa estornado ou inexistente', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-receipt-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    await db.execute("INSERT INTO users(email,password_hash) VALUES ('a@example.test','x')");
    await db.execute("INSERT INTO clients(name) VALUES ('Cliente')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,32500,'entregue')");
    await db.execute("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'mensalidade',32500,'2030-01-06')");
    for (let i = 0; i < 2; i++) await db.execute("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method) VALUES (1,10000,0,'2030-01-05','Pix')");
    await db.execute("INSERT INTO payment_voids(payment_id,reason,user_id) VALUES (2,'teste',1)");
    assert.equal((await receiptPdf(db, 1)).subarray(0, 5).toString(), '%PDF-');
    await assert.rejects(() => receiptPdf(db, 2), /estornado/);
    await assert.rejects(() => receiptPdf(db, 99), /Não encontrado/);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
