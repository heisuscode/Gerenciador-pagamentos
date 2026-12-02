import Decimal from 'decimal.js';
const invalid = message => {const e=new Error(message);e.status=400;throw e;};
export function cents(input) {
 try {
  let s=String(input ?? '').trim().replace(/^R\$\s*/i,'').replace(/\s+/g,'');
  // Aceita o formato brasileiro (1.234,56) além do decimal simples (1234.56).
  if (s.includes(',')) s=s.replace(/\./g,'').replace(',','.');
  if (!s || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) throw Error();
  const value=new Decimal(s).toDecimalPlaces(2,Decimal.ROUND_HALF_UP);
  if (!value.isFinite() || value.isNegative() && !value.isZero() || value.gt(100000000)) throw Error();
  return value.times(100).toNumber();
 } catch { invalid('Valor inválido'); }
}
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
function itemFor(db,id){const item=db.prepare('SELECT * FROM plans WHERE id=? AND deleted=0').get(id);if(!item){const e=new Error('Não encontrado');e.status=404;throw e;}return item;}
function record(db,event,item,reason,changes,userId){
 const anterior=Object.fromEntries(Object.keys(changes).map(k=>[k,item[k]]));
 db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run(event,JSON.stringify({id:item.id,usuario_id:userId,motivo:reason,anterior,novo:changes}));
}
export function listPlans(db){return db.prepare('SELECT * FROM plans WHERE deleted=0 ORDER BY id').all();}
export function getPlan(db,id){
 const item=itemFor(db,id),history=[];
 for(const r of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('plano alterado')){
  try{const v=JSON.parse(r.details);if(v && v.id===id)history.push({created_at:r.created_at,...v});}catch{}
 }
 return {item,history};
}
export function createPlan(db,form,userId){
 const name=String(form.name ?? '').trim(),deadline=String(form.deadline ?? '').trim();
 if(!name || !deadline) invalid('Nome e prazo são obrigatórios');
 const initial=cents(form.initial),monthly=cents(form.monthly),services=String(form.services ?? '').trim();
 return transaction(db,()=>{const id=Number(db.prepare('INSERT INTO plans(name,initial_cents,monthly_cents,deadline,services) VALUES (?,?,?,?,?)').run(name,initial,monthly,deadline,services).lastInsertRowid);db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('plano criado',JSON.stringify({id,usuario_id:userId}));return id;});
}
export function editPlan(db,id,form,userId){
 return transaction(db,()=>{const item=itemFor(db,id),reason=String(form.reason ?? '').trim(),name=String(form.name ?? '').trim(),deadline=String(form.deadline ?? '').trim(),active=String(form.active ?? '');
  if(!reason || !name || !deadline || !['0','1'].includes(active)) invalid('Dados inválidos');
  const changes={name,initial_cents:cents(form.initial),monthly_cents:cents(form.monthly),deadline,services:String(form.services ?? '').trim(),active:Number(active)};
  const keys=Object.keys(changes);db.prepare(`UPDATE plans SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...keys.map(k=>changes[k]),id);record(db,'plano alterado',item,reason,changes,userId);
 });
}
export function deletePlan(db,id,form,userId){return transaction(db,()=>{const item=itemFor(db,id),reason=String(form.reason ?? '').trim();if(!reason || form.confirm!=='sim')invalid('Confirmação e motivo obrigatórios');db.prepare('UPDATE plans SET deleted=1,active=0 WHERE id=?').run(id);record(db,'plano excluído',item,reason,{deleted:1,active:0},userId);});}

