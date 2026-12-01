import {randomBytes,scrypt as rawScrypt} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import readline from 'node:readline/promises';
import {stdin as input,stdout as output} from 'node:process';
import {openRemoteDatabase,initializeRemoteDatabase} from './remote_database.js';
import {resolveDbConfig} from './app.js';

const scrypt=promisify(rawScrypt);

export async function hashPasswordScrypt(password){
  const salt=randomBytes(16).toString('base64url').slice(0,16);
  const derived=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
  return `scrypt:32768:8:1$${salt}$${derived.toString('hex')}`;
}

export async function ensureAdminUser(db,email,password){
  const cleanEmail=String(email||'').trim().toLowerCase();
  if(!cleanEmail||!cleanEmail.includes('@')||cleanEmail.length>254)throw new Error('E-mail inválido.');
  if(typeof password!=='string'||password.length<12||password.length>1024)throw new Error('A senha deve ter entre 12 e 1024 caracteres.');
  const hash=await hashPasswordScrypt(password);
  const existing=await db.execute({sql:'SELECT id FROM users WHERE email=?',args:[cleanEmail]});
  if(existing.rows.length){
    await db.execute({
      sql:"UPDATE users SET password_hash=?,role='admin',active=1,session_version=session_version+1 WHERE id=?",
      args:[hash,existing.rows[0].id]
    });
    return {created:false,email:cleanEmail};
  }
  await db.execute({
    sql:"INSERT INTO users(email,password_hash,role,active) VALUES (?,?,'admin',1)",
    args:[cleanEmail,hash]
  });
  return {created:true,email:cleanEmail};
}

const isMain=process.argv[1]&&import.meta.url.endsWith(process.argv[1].replace(/\\/g,'/').split('/').pop());
if(isMain){
  const envPath=join(fileURLToPath(new URL('.',import.meta.url)),'.env');
  if(existsSync(envPath)&&typeof process.loadEnvFile==='function')process.loadEnvFile(envPath);
  const {url,authToken}=resolveDbConfig(process.env);
  const db=openRemoteDatabase({url,authToken});
  try{
    await initializeRemoteDatabase(db);
    let email=process.env.ADMIN_EMAIL||'';
    let password=process.env.ADMIN_PASSWORD||'';
    if(!email||!password){
      const rl=readline.createInterface({input,output});
      try{
        if(!email)email=await rl.question('E-mail do administrador: ');
        if(!password)password=await rl.question('Senha (mínimo 12 caracteres): ');
      }finally{
        rl.close();
      }
    }
    const res=await ensureAdminUser(db,email,password);
    console.log(res.created?`Administrador criado: ${res.email}`:`Administrador atualizado: ${res.email}`);
  }finally{
    db.close();
  }
}
