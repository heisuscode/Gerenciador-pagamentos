import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

// Local development only. Never open the original application's database implicitly.
export function openDatabase(filename) {
  if (!filename) throw new Error('Informe um caminho explícito para o banco local.');
  if (filename !== ':memory:') mkdirSync(dirname(filename), {recursive:true});
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA foreign_keys=ON');
    db.exec(readFileSync(join(root, 'schema.sql'), 'utf8'));
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY)');
    const files = readdirSync(join(root, 'migrations')).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
    for (const file of files) {
      const version = file.slice(0, -4);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(version)) {
          db.exec(readFileSync(join(root, 'migrations', file), 'utf8'));
          db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(version);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
    return db;
  } catch (error) { db.close(); throw error; }
}
