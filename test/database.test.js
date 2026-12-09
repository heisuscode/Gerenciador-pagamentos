import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('inicializa todas as migrações e preserva registros ao reiniciar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heisus-db-'));
  const file = join(dir, 'app.sqlite');
  const dbMod = new URL('../database.js', import.meta.url).href;
  const root = fileURLToPath(new URL('..', import.meta.url));
  const source = `
    import assert from 'node:assert/strict';
    import { openDatabase } from ${JSON.stringify(dbMod)};
    const file = process.argv[1];
    let db = openDatabase(file);
    assert.equal(db.prepare('SELECT count(*) n FROM schema_migrations').get().n, 15);
    assert.equal(db.prepare('SELECT daily_rate_pct FROM finance_settings WHERE id=1').get().daily_rate_pct, '5');
    db.prepare('INSERT INTO clients(name) VALUES (?)').run('Empresa Teste');
    db.close();
    db = openDatabase(file);
    assert.equal(db.prepare('SELECT count(*) n FROM clients').get().n, 1);
    assert.equal(db.prepare('SELECT name FROM clients').get().name, 'Empresa Teste');
    db.close();
  `;
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', source, file], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
