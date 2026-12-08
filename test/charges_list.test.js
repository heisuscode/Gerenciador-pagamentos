import test from 'node:test';import assert from 'node:assert/strict';
import {filterCharges} from '../remote_charges.js';
const base={project:'Site',client:'Ana',client_id:1,kind:'entrada',cancelled:0};
const all=[
  {...base,id:1,due:'2026-12-01',amount_cents:1000,paid:0},
  {...base,id:2,due:'2026-12-10',amount_cents:1000,paid:400},
  {...base,id:3,due:'2027-01-30',amount_cents:1000,paid:0,client:'Bruno',client_id:2},
  {...base,id:4,due:'2026-11-01',amount_cents:1000,paid:1000},
  {...base,id:5,due:'2026-11-01',amount_cents:1000,paid:0,cancelled:1},
];
test('lista de cobranças separa situação, conta abas e soma saldo',()=>{
  const r=filterCharges(all,{},'2026-12-08');
  assert.deepEqual(r.counts,{aberto:3,atrasadas:1,semana:1,pagas:1,canceladas:1,todas:5});
  assert.deepEqual(r.items.map(c=>c.id),[1,2,3]);
  assert.equal(r.total_balance,1000+600+1000);
  assert.deepEqual(r.items.map(c=>c.status),['atrasada','semana','aberta']);
});
test('lista de cobranças filtra por cliente e busca sem acento',()=>{
  assert.deepEqual(filterCharges(all,{tab:'todas',client:'2'},'2026-12-08').items.map(c=>c.id),[3]);
  assert.deepEqual(filterCharges(all,{tab:'aberto',q:'brúno'},'2026-12-08').items.map(c=>c.id),[3]);
  assert.equal(filterCharges(all,{tab:'xyz'},'2026-12-08').tab,'aberto');
});
