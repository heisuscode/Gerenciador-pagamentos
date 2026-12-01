import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../database.js';
import { authenticate, verifyPassword } from '../auth.js';
const hash = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';
test('verifica hash scrypt criado pelo Werkzeug', async () => {
  assert.equal(await verifyPassword(hash,'test-password-example'), true);
  assert.equal(await verifyPassword(hash,'senha errada'), false);
  assert.equal(await verifyPassword('hash inválido','x'), false);
  assert.equal(await verifyPassword('pbkdf2:sha256:600000$3ucTgHXT39DQRMC8$0620adad5ff74d2ec3e09f6fd453f5dafcc13bb2fbf9fe601a25d0f472d07668','test-password-example'), true);
});
test('login aplica limite persistente e não autentica conta inativa', async () => {
  const db = openDatabase(':memory:');
  try {
    db.prepare('INSERT INTO users(email,password_hash) VALUES (?,?)').run('teste@example.test', hash);
    const opts = {db, secret:'a'.repeat(40), address:'127.0.0.1', now:1000};
    assert.equal((await authenticate({...opts,email:' TESTE@example.test ',password:'test-password-example'})).status,'ok');
    for (let i=0; i<5; i++) assert.equal((await authenticate({...opts,email:'teste@example.test',password:'errada'})).status,'invalid');
    assert.equal((await authenticate({...opts,email:'teste@example.test',password:'test-password-example'})).status,'locked');
    assert.equal((await authenticate({...opts,now:1901,email:'teste@example.test',password:'test-password-example'})).status,'ok');
    db.prepare('UPDATE users SET active=0').run();
    assert.equal((await authenticate({...opts,now:1902,email:'teste@example.test',password:'test-password-example'})).status,'invalid');
  } finally { db.close(); }
});

