import {mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {openRemoteDatabase,initializeRemoteDatabase} from './remote_database.js';
import {createRemoteApp} from './remote_server.js';

const here=fileURLToPath(new URL('.',import.meta.url));

export function resolveDbConfig(env=process.env){
  // HEISUS_DB_URL vem primeiro: a integração Turso da Vercel reescreve TURSO_DATABASE_URL a cada deploy,
  // apontando para um banco novo e deixando os dados do anterior para trás.
  const rawUrl=env.HEISUS_DB_URL||env.TURSO_DATABASE_URL||env.LIBSQL_URL||env.DATABASE_URL||'';
  const authToken=env.TURSO_AUTH_TOKEN||env.TURSO_DATABASE_TURSO_AUTH_TOKEN||env.LIBSQL_AUTH_TOKEN||'';
  if(rawUrl){
    return {url:rawUrl,authToken:authToken||undefined,isLocal:rawUrl.startsWith('file:')};
  }
  const dbPath=join(here,'instance','heisus_node.sqlite');
  mkdirSync(dirname(dbPath),{recursive:true});
  return {url:pathToFileURL(dbPath).href,authToken:undefined,isLocal:true};
}

let cachedPromise=null;

export async function getConfiguredApp(env=process.env){
  const secret=env.HEISUS_SECRET||'';
  if(secret.length<32){
    throw new Error('Defina HEISUS_SECRET com pelo menos 32 caracteres.');
  }
  const {url,authToken,isLocal}=resolveDbConfig(env);
  const db=openRemoteDatabase({url,authToken});
  await initializeRemoteDatabase(db).catch(err=>{
    // Só o endereço, nunca o token: diz qual banco a função tentou abrir.
    console.error('Falha ao abrir o banco:',url.startsWith('libsql://')?JSON.stringify(url):'endereço fora do formato libsql://');
    throw err;
  });
  const secure=env.VERCEL==='1'||env.NODE_ENV==='production'||env.COOKIE_SECURE==='1';
  const signedStorageAllowed=env.SIGNED_STORAGE_ALLOWED==='1'||env.SIGNED_STORAGE_ALLOWED==='true'||isLocal;
  return {app:createRemoteApp({db,secret,secure,signedStorageAllowed,apiToken:env.HEISUS_API_TOKEN||''}),db,isLocal};
}

export function getAppLazy(env=process.env){
  if(!cachedPromise){
    cachedPromise=getConfiguredApp(env).catch(err=>{
      cachedPromise=null;
      throw err;
    });
  }
  return cachedPromise;
}
