import { createHmac, scrypt as rawScrypt, pbkdf2 as rawPbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(rawScrypt), pbkdf2 = promisify(rawPbkdf2);
const dummy = 'scrypt:32768:8:1$iURpz2YebQaFOWnG$5aedf5bf2d203095e31a1311f71ac1067ff96b8315b16611a59a48ef7ccfc5c2a06babfbb074a00de143e207d5d4076083349909b6a540707e6a8885ac083ee4';

export async function verifyPassword(stored, password) {
  try {
    const [method, salt, hex, extra] = stored.split('$');
    if (extra !== undefined || !salt || !/^(?:[a-f0-9]{64}|[a-f0-9]{128})$/i.test(hex || '')) return false;
    const fields = method.split(':');
    let derived;
    if (fields[0] === 'scrypt' && fields.length === 4) {
      const [N, r, p] = fields.slice(1).map(Number);
      if (N !== 32768 || r !== 8 || p !== 1 || hex.length !== 128) return false;
      derived = await scrypt(password, salt, 64, {N,r,p,maxmem: 64*1024*1024});
    } else if (fields[0] === 'pbkdf2' && fields.length === 3 && fields[1] === 'sha256') {
      const iterations = Number(fields[2]);
      if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 10000000 || hex.length !== 64) return false;
      derived = await pbkdf2(password, salt, iterations, 32, 'sha256');
    } else return false;
    return timingSafeEqual(derived, Buffer.from(hex, 'hex'));
  } catch { return false; }
}

function bucket(secret, kind, value) {
  return kind + ':' + createHmac('sha256', secret).update(`${kind}:${value}`).digest('hex');
}
export async function authenticate({db, secret, address, now, email, password}) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('Segredo de sessão inválido.');
  email = Array.from(String(email).trim().toLowerCase()).slice(0, 254).join('');
  password = String(password);
  const passwordChars = Array.from(password);
  const found = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  const valid = await verifyPassword(found?.password_hash || dummy, passwordChars.slice(0,1024).join('')) && passwordChars.length <= 1024;
  const keys = [bucket(secret, 'conta', email), bucket(secret, 'origem', address || 'desconhecida')];
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM login_limits WHERE expires_at<=? AND locked_until<=?').run(now,now);
    if (db.prepare('SELECT 1 FROM login_limits WHERE bucket IN (?,?) AND locked_until>?').get(...keys,now)) {
      db.exec('COMMIT'); return {status:'locked'};
    }
    const current = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (current && current.active && valid && current.password_hash === found?.password_hash) {
      for (const key of keys) db.prepare('DELETE FROM login_limits WHERE bucket=?').run(key);
      db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('login realizado', JSON.stringify({usuario_id:current.id}));
      db.exec('COMMIT'); return {status:'ok',user:{id:current.id,session_version:current.session_version}};
    }
    const failure = db.prepare('INSERT INTO login_limits(bucket,failures,expires_at,locked_until) VALUES (?,1,?,0) ON CONFLICT(bucket) DO UPDATE SET failures=failures+1,locked_until=CASE WHEN failures+1>=5 THEN ? ELSE locked_until END');
    for (const key of keys) failure.run(key,now+900,now+900);
    db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('login recusado', '{}');
    db.exec('COMMIT'); return {status:'invalid'};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

