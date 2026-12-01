import {checkedPhone,checkedUrl} from './clients.js';import {companyFields} from './settings.js';
import Decimal from 'decimal.js';import {withTransaction} from './remote_database.js';
function fail(message='Dados inválidos'){const e=new Error(message);e.status=400;throw e;}
export async function updateRemoteRate(db,form,userId){const raw=String(form.daily_rate_pct??'').trim().replace(',','.'),m=raw.match(/^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);if(!m)fail('Taxa inválida');const scale=(m[1]??m[2]??'').length-Number(m[3]||0);let value;try{value=new Decimal(raw);}catch{fail('Taxa inválida');}if(!value.isFinite()||value.lt(0)||value.gt(100)||scale>4)fail('Taxa inválida');const reason=String(form.reason??'').trim();if(!reason)fail('Motivo obrigatório');const rate=raw.includes('e')||raw.includes('E')?value.toFixed(Math.max(0,scale)):raw.replace(/^\+/,'');return withTransaction(db,async tx=>{const previous=(await tx.execute('SELECT daily_rate_pct FROM finance_settings WHERE id=1')).rows[0].daily_rate_pct;await tx.execute({sql:'UPDATE finance_settings SET daily_rate_pct=? WHERE id=1',args:[rate]});await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['taxa de juros alterada',JSON.stringify({usuario_id:userId,anterior:String(previous),nova:rate,motivo:reason})]});});}
export async function updateRemoteAlerts(db,form,userId){const raw=String(form.advance_days??''),reason=String(form.reason??'').trim();if(!/^\d{1,2}$/.test(raw)||Number(raw)>90||!reason)fail('Antecedência ou motivo inválido');return withTransaction(db,async tx=>{const previous=(await tx.execute('SELECT advance_days FROM alert_settings WHERE id=1')).rows[0].advance_days;await tx.execute({sql:'UPDATE alert_settings SET advance_days=? WHERE id=1',args:[Number(raw)]});await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['antecedência de alertas alterada',JSON.stringify({usuario_id:userId,anterior:previous,nova:Number(raw),motivo:reason})]});});}

export async function updateRemoteCompany(db,form,userId,sessionVersion){
 const values={};
 for(const key of Object.keys(companyFields)){
  const value=String(form[key] ?? '').trim(),limit=key==='payment_instructions'?2000:key==='address'?1000:254;
  if(Array.from(value).length>limit || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))fail('Campo inválido ou muito longo');
  values[key]=value;
 }
 if(values.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(values.email))fail('E-mail inválido');
 values.phone=checkedPhone(values.phone);values.website=checkedUrl(values.website);
 if(values.website && !/^https:/i.test(values.website))fail('Site deve usar HTTPS');
 return withTransaction(db,async tx=>{
 const actor=await tx.execute({sql:"SELECT id FROM users WHERE id=? AND active=1 AND role='admin' AND session_version=?",args:[userId,sessionVersion]});if(!actor.rows.length){const e=new Error('Forbidden');e.status=403;throw e;}
 const old=(await tx.execute('SELECT * FROM company_settings WHERE id=1')).rows[0],keys=Object.keys(companyFields),changed=keys.filter(k=>old[k]!==values[k]);
 await tx.execute({sql:`UPDATE company_settings SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=1`,args:keys.map(k=>values[k])});
 if(changed.length)await tx.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['configura\u00e7\u00e3o da empresa alterada',JSON.stringify({usuario_id:userId,campos:changed})]});
 });}
