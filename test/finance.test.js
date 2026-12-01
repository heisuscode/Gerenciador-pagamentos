import test from 'node:test';
import assert from 'node:assert/strict';
import { entry, installmentDay, interest } from '../finance.js';

test('divide entrada em centavos com arredondamento igual ao original', () => {
  assert.deepEqual(entry('199.99'), ['100.00', '99.99']);
  assert.deepEqual(entry('200'), ['100.00', '100.00']);
});
test('preserva dia original e limita ao fim do mês', () => {
  assert.equal(installmentDay('2024-01-31', 1), '2024-02-29');
  assert.equal(installmentDay('2024-01-31', 2), '2024-03-31');
  assert.equal(installmentDay('2025-01-31', -1), '2024-12-31');
});
test('calcula juros simples, descontando pagamentos nas datas corretas', () => {
  assert.equal(interest('150', '2025-01-01', [], '2025-01-04'), '22.50');
  assert.equal(interest('150', '2025-01-01', [['2025-01-03', '50']], '2025-01-05'), '25.00');
  assert.equal(interest('150', '2025-01-01', [['2025-01-08', '50']], '2025-01-04'), '22.50');
});

import { monthlyCents, costsBetween, projectSummary } from '../finance.js';
const build = {kind:'criação', amount_cents:30000, period:'único', start_on:'2025-01-10', end_on:null};
const host = {kind:'manutenção', amount_cents:5000, period:'mensal', start_on:'2025-01-15', end_on:null};
const domain = {kind:'manutenção', amount_cents:4000, period:'anual', start_on:'2025-01-01', end_on:'2025-02-28'};
test('custos respeitam meses ativos e divisão anual', () => {
  assert.equal(monthlyCents(build), 0);
  assert.equal(monthlyCents(host), 5000);
  assert.equal(monthlyCents(domain), 333);
  assert.equal(costsBetween([build,host,domain], '2025-01-01', '2025-03-31'), 45666);
  assert.equal(costsBetween([build], '2025-02-01', '2025-02-28'), 0);
});
test('lucro e retorno seguem pagamentos efetivos e custos por mês', () => {
  const pays = [['2025-01-20',20000],['2025-02-05',15000],['2025-03-05',15000],['2025-04-05',15000]];
  const result = projectSummary([build,host], pays, 15000, '2025-03-20');
  assert.deepEqual(result, {creation:30000,monthly_cost:5000,maintenance_to_date:15000,spent:45000,received:50000,profit:5000,monthly_revenue:15000,monthly_profit:10000,margin:10,payback:'2025-03-01',payback_projected:false});
  const projection = projectSummary([build,host], [['2025-01-20',20000]], 15000, '2025-01-31');
  assert.equal(projection.profit, -15000);
  assert.equal(projection.payback, '2025-03-01');
  assert.equal(projection.payback_projected, true);
  assert.equal(projectSummary([build], [], 0, '2025-01-31').payback, null);
  assert.equal(projectSummary([], [['2025-01-02',100]], 0, '2025-01-31').margin, 100);
});
