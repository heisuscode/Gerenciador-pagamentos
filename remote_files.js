// Documentos do cliente e comprovantes de pagamento guardados no banco. charge_id preenchido = comprovante.
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
// O tipo vem do conteúdo do arquivo, nunca do que o navegador declarou.
const types=[['application/pdf','pdf','25504446'],['image/jpeg','jpg','ffd8ff'],['image/png','png','89504e470d0a1a0a']];

async function save(db,clientId,chargeId,file,storageAllowed){
 const type=file&&types.find(([,,magic])=>file.buffer.toString('hex',0,magic.length/2)===magic);
 if(!type)fail('Envie um arquivo PDF, JPG ou PNG');
 if(!storageAllowed)fail('Configure o banco em armazenamento privado',503);
 const base=String(file.originalname).replace(/\.[^.]*$/,'').replace(/[^\p{L}\p{N} _.-]/gu,'').trim().slice(0,100)||'arquivo';
 await db.execute({sql:'INSERT INTO attachments(client_id,charge_id,name,mime,data) VALUES (?,?,?,?,?)',args:[clientId,chargeId,`${base}.${type[1]}`,type[0],file.buffer]});
 await db.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['arquivo anexado',`cliente ${clientId}`]});
}
export async function saveDocument(db,clientId,file,storageAllowed){
 if(!(await db.execute({sql:'SELECT 1 FROM clients WHERE id=?',args:[clientId]})).rows.length)fail('Não encontrado',404);
 await save(db,clientId,null,file,storageAllowed);
}
export async function saveReceipt(db,chargeId,file,storageAllowed){
 const row=(await db.execute({sql:'SELECT p.client_id FROM charges c JOIN projects p ON p.id=c.project_id WHERE c.id=?',args:[chargeId]})).rows[0];
 if(!row)fail('Não encontrado',404);
 await save(db,row.client_id,chargeId,file,storageAllowed);
}
const columns='SELECT id,client_id,charge_id,name,uploaded_at FROM attachments';
export async function chargeReceipts(db,chargeId){return (await db.execute({sql:columns+' WHERE charge_id=? ORDER BY id DESC',args:[chargeId]})).rows;}
export async function clientFiles(db,clientId){
 const files=(await db.execute({sql:columns+' WHERE client_id=? ORDER BY id DESC',args:[clientId]})).rows;
 const invoices=(await db.execute({sql:'SELECT i.charge_id,i.uploaded_at,c.due,p.name project FROM charge_invoices i JOIN charges c ON c.id=i.charge_id JOIN projects p ON p.id=c.project_id WHERE p.client_id=? ORDER BY c.due DESC',args:[clientId]})).rows;
 return {files,invoices};
}
export async function readAttachment(db,id){
 const row=(await db.execute({sql:'SELECT name,mime,data FROM attachments WHERE id=?',args:[id]})).rows[0];
 if(!row)fail('Não encontrado',404);
 return {name:row.name,mime:row.mime,data:Buffer.from(row.data)};
}
export async function deleteAttachment(db,id,form,userId){
 if(form.confirm!=='sim')fail('Confirme a exclusão');
 const row=(await db.execute({sql:'SELECT client_id,charge_id,name FROM attachments WHERE id=?',args:[id]})).rows[0];
 if(!row)fail('Não encontrado',404);
 await db.execute({sql:'DELETE FROM attachments WHERE id=?',args:[id]});
 await db.execute({sql:'INSERT INTO audit(event,details) VALUES (?,?)',args:['arquivo excluído',`${row.name} (usuário ${userId})`]});
 return row.charge_id?`/cobrancas/${row.charge_id}`:`/clientes/${row.client_id}/editar#documentos`;
}
