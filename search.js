export function searchQueries(raw) {
 const q=typeof raw==='string'?raw.trim():'';
 if (q.length>200) {const e=new Error('A busca deve ter até 200 caracteres.');e.status=400;throw e;}
 if (!q) return {q,queries:[]};
 const value='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
 return {q,queries:[
  {key:'clients',sql:"SELECT id,name,company FROM clients WHERE name LIKE ? ESCAPE '\\' OR coalesce(company,'') LIKE ? ESCAPE '\\' ORDER BY name LIMIT 20",args:[value,value]},
  {key:'projects',sql:"SELECT p.id,p.name,c.name client,p.status FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' ORDER BY p.id DESC LIMIT 20",args:[value,value]},
  {key:'charges',sql:"SELECT ch.id,ch.kind,ch.due,ch.amount_cents,p.name project,c.name client FROM charges ch JOIN projects p ON p.id=ch.project_id JOIN clients c ON c.id=p.client_id WHERE ch.kind LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' ORDER BY ch.due DESC LIMIT 20",args:[value,value,value]}
 ]};
}
export function localSearch(db,raw){const {q,queries}=searchQueries(raw),results={clients:[],projects:[],charges:[]};for(const item of queries)results[item.key]=db.prepare(item.sql).all(...item.args);return {q,...results};}
export async function remoteSearch(db,raw){const {q,queries}=searchQueries(raw),results={clients:[],projects:[],charges:[]};for(const item of queries)results[item.key]=(await db.execute({sql:item.sql,args:item.args})).rows.map(row=>({...row}));return {q,...results};}
