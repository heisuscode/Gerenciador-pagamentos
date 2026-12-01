import {checkedPhone,checkedUrl} from './clients.js';
const statuses=['não solicitado','pendente','em análise','concluído','enviado'];
const longFields=['mobile','speed','google_presence','contact','positives','problems','suggestions','responsible'];
const bad=message=>{const e=new Error(message);e.status=400;throw e;};
const length=s=>Array.from(s).length;
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function itemFor(db,id){const x=db.prepare('SELECT * FROM diagnostics WHERE id=?').get(id);if(!x){const e=new Error('Não encontrado');e.status=404;throw e;}return x;}
export function dateValue(s){if(!s)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(s))bad('Data inválida');const d=new Date(`${s}T00:00:00Z`);if(!Number.isFinite(d.valueOf()) || d.toISOString().slice(0,10)!==s)bad('Data inválida');return s;}
export function diagnosticValues(form,previous=null){
 const field=k=>String(form[k] ?? previous?.[k] ?? '').trim();
 const status=field('status') || (previous ? '' : 'pendente');
 const realized=String(form.realized ?? (previous?.realized ? 'sim':'não'));
 if(!statuses.includes(status) || !['sim','não'].includes(realized))bad('Dados inválidos');
 const result={status,realized:Number(realized==='sim')};
 for(const k of ['requested','completed','sent']) result[k]=dateValue(field(k));
 for(const [a,b] of [['requested','completed'],['requested','sent'],['completed','sent']]) if(result[a] && result[b] && result[a]>result[b])bad('Datas de diagnóstico inconsistentes');
 for(const k of longFields){result[k]=field(k);if(length(result[k])>10000)bad('Campo muito longo');}
 if(length(result.responsible)>200)bad('Campo muito longo');
 result.whatsapp=checkedPhone(field('whatsapp'));result.link=checkedUrl(field('link'));result.analyzed_url=checkedUrl(field('analyzed_url'));
 return result;
}
export function createDiagnostic(db,form,userId){
 const id=Number(form.client_id);if(!Number.isSafeInteger(id) || id<=0)bad('Cliente obrigatório');
 return transaction(db,()=>{const client=db.prepare('SELECT id,active FROM clients WHERE id=?').get(id);if(!client){const e=new Error('Cliente não encontrado');e.status=404;throw e;}if(!client.active)bad('Cliente arquivado');
 const fields={...diagnosticValues(form),client_id:id},keys=Object.keys(fields);
 const result=Number(db.prepare(`INSERT INTO diagnostics(${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>fields[k])).lastInsertRowid);
 db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('diagnóstico criado',JSON.stringify({id:result,cliente_id:id,usuario_id:userId}));return result;});
}
export function editDiagnostic(db,id,form,userId){return transaction(db,()=>{const old=itemFor(db,id),reason=String(form.reason ?? '').trim();if(!reason || length(reason)>2000)bad('Motivo obrigatório');const changes=diagnosticValues(form,old),keys=Object.keys(changes);db.prepare(`UPDATE diagnostics SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...keys.map(k=>changes[k]),id);const anterior=Object.fromEntries(keys.map(k=>[k,old[k]]));db.prepare('INSERT INTO audit(event,details) VALUES (?,?)').run('diagnóstico corrigido',JSON.stringify({id,usuario_id:userId,motivo:reason,anterior,novo:changes}));});}
export function listDiagnostics(db,{status='',realized='',q=''}={}){
 status=String(status);realized=String(realized);q=String(q).trim();if(status && !statuses.includes(status) || !['','sim','não'].includes(realized) || length(q)>200)bad('Dados inválidos');const where=[],args=[];
 if(status){where.push('d.status=?');args.push(status);}if(realized){where.push('d.realized=?');args.push(Number(realized==='sim'));}
 if(q){const cols=['c.name','c.company','d.responsible','d.whatsapp','d.analyzed_url','d.link'];where.push('('+cols.map(c=>`coalesce(${c},'') LIKE ? ESCAPE '\\'`).join(' OR ')+')');args.push(...cols.map(()=>`%${q.replace(/[\\%_]/g,'\\$&')}%`));}
 return db.prepare(`SELECT d.*,c.name,c.company FROM diagnostics d JOIN clients c ON c.id=d.client_id WHERE ${where.join(' AND ') || '1=1'} ORDER BY d.id DESC`).all(...args);
}
export function getDiagnostic(db,id){const item=itemFor(db,id),client=db.prepare('SELECT id,name,company FROM clients WHERE id=?').get(item.client_id),history=[];for(const row of db.prepare('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC').all('diagnóstico corrigido')){try{const data=JSON.parse(row.details);if(data && data.id===id)history.push({created_at:row.created_at,...data});}catch{}}return {item,client,history};}


