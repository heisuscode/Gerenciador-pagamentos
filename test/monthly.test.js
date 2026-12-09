import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { changeRemoteMonthly } from '../remote_project_edit.js';

test('mensalidade muda a qualquer momento só no que vai vencer sem pagamento', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-monthly-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  const one = async sql => (await db.execute(sql)).rows;
  try {
    await initializeRemoteDatabase(db);
    await db.execute("INSERT INTO users(email,password_hash) VALUES ('a@example.test','x')");
    await db.execute("INSERT INTO clients(name) VALUES ('Cliente')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status,delivered) VALUES (1,'Loja','aluguel',0,0,10000,'entregue','2030-01-01')");
    for (const due of ['2030-02-01', '2030-03-01', '2030-04-01']) await db.execute({ sql: "INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'mensalidade',10000,?)", args: [due] });
    await db.execute("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method) VALUES (2,5000,0,'2030-02-10','Pix')");
    await db.execute('INSERT INTO charge_reminders(charge_id) VALUES (3)');

    // 01/02 está atrasada e 01/03 tem pagamento: ficam como estavam.
    assert.equal(await changeRemoteMonthly(db, 1, { monthly: '150' }, 1, '2030-02-15'), 1);
    assert.equal(await changeRemoteMonthly(db, 1, { monthly: '200' }, 1, '2030-02-15'), 1); // duas vezes no mesmo dia
    assert.deepEqual((await one('SELECT amount_cents a FROM charges ORDER BY id')).map(r => r.a), [10000, 10000, 20000]);
    assert.equal((await one('SELECT * FROM charge_reminders')).length, 0);
    assert.equal((await one('SELECT monthly_cents m FROM rental_term_changes ORDER BY effective_on DESC,id DESC'))[0].m, 20000);
    await assert.rejects(() => changeRemoteMonthly(db, 1, { monthly: '0' }, 1, '2030-02-15'), /maior que zero/);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
