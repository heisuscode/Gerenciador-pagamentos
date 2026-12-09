import test from 'node:test';
import assert from 'node:assert/strict';
import { lateCharge, lateTerms } from '../late_fee.js';
import { with9, prepareWhatsapp } from '../clients.js';

test('multa e juros como no contrato, e o 9 do celular', async () => {
  const c = { amount_cents: 32500, due: '2030-01-10' };
  const terms = { fine: '2', monthly: '1' };
  const pay = (paid_on, principal_cents, interest_cents = 0) => ({ paid_on, principal_cents, interest_cents, void_id: null });
  assert.equal(lateCharge(c, [], '2030-01-10', terms), 0);
  assert.equal(lateCharge(c, [], '2030-02-09', terms), 650 + 325); // 30 dias: 2% + 1%
  assert.equal(lateCharge(c, [pay('2030-01-05', 32500)], '2030-02-09', terms), 0);
  assert.equal(lateCharge(c, [pay('2030-01-05', 22500)], '2030-02-09', terms), 200 + 100); // só sobre o que faltou
  assert.equal(lateCharge(c, [pay('2030-01-15', 0, 650)], '2030-02-09', terms), 325); // não cobra a multa duas vezes

  const db = body => ({ execute: async () => ({ rows: body ? [{ body }] : [] }) });
  assert.deepEqual(await lateTerms(db(), 1), terms);
  assert.deepEqual(await lateTerms(db('Em caso de atraso: multa de 5% e juros de 0,5% ao mês, proporcionais aos dias.'), 1), { fine: '5', monthly: '0.5' });

  assert.equal(with9('556185986304'), '5561985986304');
  assert.equal(with9('5561985986304'), '5561985986304');
  assert.equal(with9('556133334444'), '556133334444'); // fixo
  assert.match(prepareWhatsapp({ number: '+55 (61) 8598-6304', message: 'oi' }).link, /wa\.me\/5561985986304\?/);
});
