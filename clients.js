const keys = ['name','company','document','phone','email','notes','whatsapp','address','instagram','website','business_area'];
const length = value => Array.from(value).length;
function invalid(message) { const error = new Error(message); error.status = 400; throw error; }
export function checkedUrl(input) {
  const value = input.trim();
  if (!value) return '';
  if (length(value)>2048 || /[\s\x00-\x1f\x7f\\]/u.test(value)) invalid('Link inválido');
  try {
    const parsed = new URL(value);
    const authority = value.match(/^https?:\/\/([^/?#]*)/i)?.[1] || '';
    if (!['http:','https:'].includes(parsed.protocol) || !parsed.hostname.includes('.') || parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.') || authority.includes('@') || parsed.port === '0') invalid('Link inválido');
  } catch { invalid('Link inválido'); }
  return value;
}
export function checkedPhone(value) {
  value = value.trim();
  if (!value) return '';
  const digits = value.replace(/[^0-9]/g,'');
  if (length(value)>40 || /[^0-9+() .\/-]/.test(value) || (value.includes('+') && (!value.startsWith('+') || value.indexOf('+',1)!==-1)) || digits.length<10 || digits.length>15) invalid('WhatsApp inválido');
  return value;
}
export function clientValues(form,previous={}) {
  const fields = Object.fromEntries(keys.map(key => [key,String(form[key] ?? previous[key] ?? '').trim()]));
  if (!fields.name || length(fields.name)>200) invalid('Nome obrigatório');
  if (['company','document','phone','email','business_area'].some(k=>length(fields[k])>254) || length(fields.address)>1000 || length(fields.notes)>10000) invalid('Campo muito longo');
  if (fields.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(fields.email)) invalid('E-mail inválido');
  fields.whatsapp=checkedPhone(fields.whatsapp); fields.instagram=checkedUrl(fields.instagram); fields.website=checkedUrl(fields.website);
  return fields;
}
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export function createClient(db,form,userId) {
  const fields=clientValues(form);
  return transaction(db,()=>{
    const id=Number(db.prepare(`INSERT INTO clients(${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>fields[k])).lastInsertRowid);
    db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('cliente criado',JSON.stringify({id,usuario_id:userId}));
    return id;
  });
}
export function editClient(db,id,form,userId) {
 return transaction(db,()=>{
  const previous=db.prepare('SELECT * FROM clients WHERE id=?').get(id);
  if (!previous) { const error=new Error('Cliente não encontrado'); error.status=404; throw error; }
  const reason=String(form.reason ?? '').trim(), fields=clientValues(form,previous);
  if (!reason || length(reason)>2000) invalid('Nome e motivo são obrigatórios');
  const active=String(form.active ?? previous.active);
  if (!['0','1'].includes(active)) invalid('Situação inválida');
  fields.active=Number(active);
  const changed=[...keys,'active'];
  db.prepare(`UPDATE clients SET ${changed.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...changed.map(k=>fields[k]),id);
  const anterior=Object.fromEntries(changed.map(k=>[k,previous[k]]));
  db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('cliente corrigido',JSON.stringify({id,usuario_id:userId,motivo:reason,anterior,novo:fields}));
 });
}
export function listClients(db,{q='',status=''}={}) {
 q=String(q).trim(); status=String(status).trim();
 if (length(q)>200) invalid('Busca muito longa');
 if (!['','ativo','inativo'].includes(status)) invalid('Situação inválida');
 const where=[], args=[];
 if(q) {
  const columns=['name','company','phone','whatsapp','document','email','instagram','website','business_area'];
  where.push('('+columns.map(c=>`coalesce(${c},'') LIKE ? ESCAPE '\\'`).join(' OR ')+')');
  args.push(...columns.map(()=>`%${q.replace(/[\\%_]/g,'\\$&')}%`));
 }
 if(status) { where.push('active=?'); args.push(status==='ativo'?1:0); }
 return db.prepare(`SELECT * FROM clients WHERE ${where.join(' AND ') || '1=1'} ORDER BY name`).all(...args);
}
export function getClientDetails(db,id) {
  const client=db.prepare('SELECT * FROM clients WHERE id=?').get(id);
  if (!client) {const e=new Error('Cliente não encontrado');e.status=404;throw e;}
  const history=[];
  for (const row of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('cliente corrigido')) {
    try {const entry=JSON.parse(row.details);if(entry && entry.id===id) history.push({created_at:row.created_at,usuario_id:'não registrado',anterior:{},novo:{},...entry});} catch {}
  }
  return {client,history,
    projects:db.prepare('SELECT id,name,status FROM projects WHERE client_id=? ORDER BY id DESC').all(id),
    diagnostics_list:db.prepare('SELECT id,status,realized FROM diagnostics WHERE client_id=? ORDER BY id DESC').all(id),
    charges:db.prepare('SELECT c.id,c.kind,c.due,c.amount_cents,c.cancelled,p.name project,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c JOIN projects p ON p.id=c.project_id WHERE p.client_id=? ORDER BY c.due DESC').all(id),
    contracts:db.prepare('SELECT c.id,c.version,c.status,p.name project FROM contracts c JOIN projects p ON p.id=c.project_id WHERE p.client_id=? ORDER BY c.id DESC').all(id)};
}
// Celular brasileiro escrito sem o 9 (8 dígitos começando em 6 a 9) ganha o 9; telefone fixo fica como está.
export const with9=digits=>digits.replace(/^(55[0-9]{2})([6-9][0-9]{7})$/,(_,ddd,rest)=>ddd+'9'+rest);
export function prepareWhatsapp(form) {
  const number=checkedPhone(String(form.number ?? ''));
  const digits=with9(number.replace(/[^0-9]/g,''));
  const message=String(form.message ?? '').trim();
  if (digits.length<12 || digits.length>15 || digits.startsWith('0') || !message || length(message)>2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(message)) invalid('Informe número internacional sem zeros à esquerda e mensagem válida');
  return {number,message,link:`https://wa.me/${digits}?text=${encodeURIComponent(message).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`};
}


