import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openRemoteDatabase, initializeRemoteDatabase } from '../remote_database.js';
import { getSketch, saveSketch, sketchWhatsapp } from '../remote_sketch.js';

test('esboço: salva link e situação, valida e monta o WhatsApp', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-sketch-'));
  const db = openRemoteDatabase({ url: pathToFileURL(join(dir, 'db.sqlite')).href });
  try {
    await initializeRemoteDatabase(db);
    await db.execute("INSERT INTO clients(name,whatsapp) VALUES ('Cliente','(61) 8598-6304')");
    await db.execute("INSERT INTO projects(client_id,name,model,total_cents,entry_cents,monthly_cents,status) VALUES (1,'Loja','aluguel',0,0,5000,'em desenvolvimento')");
    assert.equal((await getSketch(db, 1)).status, 'em criação');
    await assert.rejects(() => sketchWhatsapp(db, 1), /link do esboço/);
    await assert.rejects(() => saveSketch(db, 1, { url: 'javascript:alert(1)', status: 'em criação' }, '2030-01-10'), /link completo/);
    await assert.rejects(() => saveSketch(db, 1, { url: '', status: 'qualquer' }, '2030-01-10'));
    await saveSketch(db, 1, { url: 'https://exemplo.test/esboco', status: 'apresentado', note: 'Gostou das cores' }, '2030-01-10');
    const sketch = await getSketch(db, 1);
    assert.equal(sketch.presented_on, '2030-01-10'); // sem data informada, usa hoje
    assert.equal(sketch.note, 'Gostou das cores');
    const link = await sketchWhatsapp(db, 1);
    assert.match(link, /^https:\/\/wa\.me\/5561985986304\?text=.*esbo.*exemplo\.test/s);
    await assert.rejects(() => saveSketch(db, 9, { url: '', status: 'em criação' }, '2030-01-10'), /Não encontrado/);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
