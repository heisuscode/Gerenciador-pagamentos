import {checkedPhone,checkedUrl} from './clients.js';
import Decimal from 'decimal.js';
function bad(message){const e=new Error(message);e.status=400;throw e;}
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
export function updateRate(db,form,userId){
 const raw=String(form.daily_rate_pct ?? '').trim().replace(',','.');
 const match=raw.match(/^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
 if(!match)bad('Taxa inválida');
 const scale=(match[1] ?? match[2] ?? '').length-Number(match[3] || 0);let value;
 try{value=new Decimal(raw);}catch{bad('Taxa inválida');}
 if(!value.isFinite() || value.lt(0) || value.gt(100) || scale>4)bad('Taxa inválida');
 const reason=String(form.reason ?? '').trim();if(!reason)bad('Motivo obrigatório');
 transaction(db,()=>{const previous=db.prepare('SELECT daily_rate_pct FROM finance_settings WHERE id=1').get().daily_rate_pct;
  const rate=raw.includes('e') || raw.includes('E')?value.toFixed(Math.max(0,scale)):raw.replace(/^\+/,'');
  db.prepare('UPDATE finance_settings SET daily_rate_pct=? WHERE id=1').run(rate);
  db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('taxa de juros alterada',JSON.stringify({usuario_id:userId,anterior:String(previous),nova:rate,motivo:reason}));
 });
}
export function updateAlerts(db,form,userId){
 const raw=String(form.advance_days ?? ''),reason=String(form.reason ?? '').trim();
 if(!/^\d{1,2}$/.test(raw) || Number(raw)>90 || !reason)bad('Antecedência ou motivo inválido');
 transaction(db,()=>{const previous=db.prepare('SELECT advance_days FROM alert_settings WHERE id=1').get().advance_days;
 db.prepare('UPDATE alert_settings SET advance_days=? WHERE id=1').run(Number(raw));
 db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('antecedência de alertas alterada',JSON.stringify({usuario_id:userId,anterior:previous,nova:Number(raw),motivo:reason}));});
}

export const companyFields={name:'Nome ou razão social',document:'CPF/CNPJ',responsible:'Responsável',address:'Endereço',city_forum:'Cidade/foro',email:'E-mail',phone:'WhatsApp/telefone',pix_key:'Chave Pix (CPF/CNPJ só números, e-mail, +55 DDD número ou aleatória)',website:'Site',payment_instructions:'Instruções de pagamento'};
export function updateCompany(db,form,userId,sessionVersion){
 const values={};
 for(const key of Object.keys(companyFields)){
  const value=String(form[key] ?? '').trim(),limit=key==='payment_instructions'?2000:key==='address'?1000:254;
  if(Array.from(value).length>limit || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))bad('Campo inválido ou muito longo');
  values[key]=value;
 }
 if(values.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(values.email))bad('E-mail inválido');
 values.phone=checkedPhone(values.phone);values.website=checkedUrl(values.website);
 if(values.website && !/^https:/i.test(values.website))bad('Site deve usar HTTPS');
 transaction(db,()=>{
  const actor=db.prepare("SELECT id FROM users WHERE id=? AND active=1 AND role='admin' AND session_version=?").get(userId,sessionVersion);
  if(!actor){const e=new Error('Acesso negado');e.status=403;throw e;}
  const old=db.prepare('SELECT * FROM company_settings WHERE id=1').get(),keys=Object.keys(companyFields);
  const changed=keys.filter(k=>old[k]!==values[k]);
  db.prepare(`UPDATE company_settings SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=1`).run(...keys.map(k=>values[k]));
  if(changed.length)db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('configuração da empresa alterada',JSON.stringify({usuario_id:userId,campos:changed}));
 });
}
