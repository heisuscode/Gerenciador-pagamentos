import test from 'node:test';
import assert from 'node:assert/strict';
import { cents } from '../plans.js';

test('valores aceitam o formato brasileiro com pontos de milhar e vírgula', () => {
  assert.equal(cents('1.234,56'), 123456);
  assert.equal(cents('R$ 10.000,00'), 1000000);
  assert.equal(cents('0,05'), 5);
  assert.equal(cents('1234.56'), 123456);
  assert.equal(cents('0'), 0);
  assert.throws(() => cents('1.234,5,6'));
  assert.throws(() => cents(''));
});
