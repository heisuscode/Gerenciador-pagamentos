import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveDbConfig} from '../app.js';

test('HEISUS_DB_URL tem prioridade sobre o banco injetado pela integração',()=>{
  const c=resolveDbConfig({HEISUS_DB_URL:'libsql://meu.turso.io',TURSO_DATABASE_URL:'libsql://dpl-injetado.turso.io',TURSO_AUTH_TOKEN:'t'});
  assert.equal(c.url,'libsql://meu.turso.io');
  assert.equal(c.authToken,'t');
});
