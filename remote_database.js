import {createClient} from '@libsql/client';import {existsSync} from 'node:fs';import {readFile,readdir} from 'node:fs/promises';import {join} from 'node:path';import {fileURLToPath} from 'node:url';
const here=fileURLToPath(new URL('.',import.meta.url)),parent=fileURLToPath(new URL('..',import.meta.url)),root=existsSync(join(here,'schema.sql'))?here:parent;
export function openRemoteDatabase({url,authToken}={}){if(!url)throw new Error('Informe a URL do banco.');if(!url.startsWith('file:') && !authToken)throw new Error('Token do banco é obrigatório.');return createClient({url,authToken,intMode:'number'});}
export async function withTransaction(client,fn){const tx=await client.transaction('write');try{const result=await fn(tx);await tx.commit();return result;}catch(error){try{await tx.rollback();}catch{}throw error;}finally{tx.close();}}
export async function initializeRemoteDatabase(client){
 const schema=(await readFile(join(root,'schema.sql'),'utf8')).replace(/^PRAGMA foreign_keys=ON;\s*/i,'');const files=(await readdir(join(root,'migrations'))).filter(n=>/^\d{3}_[a-z0-9_]+\.sql$/.test(n)).sort();
 await withTransaction(client,async tx=>{await tx.executeMultiple(schema);await tx.execute('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY)');});
 for(const file of files){const version=file.slice(0,-4),sql=await readFile(join(root,'migrations',file),'utf8');await withTransaction(client,async tx=>{const result=await tx.execute({sql:'SELECT 1 FROM schema_migrations WHERE version=?',args:[version]});if(!result.rows.length){await tx.executeMultiple(sql);await tx.execute({sql:'INSERT INTO schema_migrations(version) VALUES (?)',args:[version]});}});}
}
