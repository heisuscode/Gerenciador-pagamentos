// Esboço que você mostra ao cliente antes de criar o site: link, situação, data da apresentação e retorno do cliente.
import {dateValue} from './diagnostics.js';
import {whatsappUrl} from './remote_tasks.js';
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
export const sketchStatuses=['em criação','apresentado','ajustes pedidos','aprovado'];

export async function getSketch(db,projectId){
 return (await db.execute({sql:'SELECT * FROM sketches WHERE project_id=?',args:[projectId]})).rows[0]??{project_id:projectId,url:'',status:'em criação',presented_on:null,note:''};
}
export async function saveSketch(db,projectId,form,today){
 if(!(await db.execute({sql:'SELECT 1 FROM projects WHERE id=?',args:[projectId]})).rows.length)fail('Não encontrado',404);
 const url=String(form.url??'').trim(),status=String(form.status??''),note=String(form.note??'').trim();
 if(url&&!/^https?:\/\/\S+$/.test(url))fail('Informe o link completo do esboço, começando com https://');
 if(!sketchStatuses.includes(status)||Array.from(note).length>2000)fail();
 let presented=String(form.presented_on??'').trim()?dateValue(String(form.presented_on)):null;
 if(presented&&presented>today)fail('A data da apresentação não pode ser futura.');
 if(status!=='em criação'&&!presented)presented=today;
 await db.execute({sql:'INSERT INTO sketches(project_id,url,status,presented_on,note) VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET url=excluded.url,status=excluded.status,presented_on=excluded.presented_on,note=excluded.note,updated_at=CURRENT_TIMESTAMP',args:[projectId,url,status,presented,note]});
 await db.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['esboço atualizado',`projeto ${projectId}: ${status}`]});
}
export async function sketchWhatsapp(db,projectId){
 const row=(await db.execute({sql:'SELECT s.url,p.name project,k.name client,k.whatsapp,k.phone FROM projects p JOIN clients k ON k.id=p.client_id LEFT JOIN sketches s ON s.project_id=p.id WHERE p.id=?',args:[projectId]})).rows[0];
 if(!row)fail('Não encontrado',404);
 if(!row.url)fail('Cadastre o link do esboço primeiro');
 return whatsappUrl(row,`Olá, ${row.client}! Preparei um esboço do seu site (${row.project}) para você ver:\n${row.url}\n\nMe conta o que achou e se quer algum ajuste.`);
}
