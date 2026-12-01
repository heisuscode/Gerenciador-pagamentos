import test from 'node:test';import assert from 'node:assert/strict';import {openDatabase} from '../database.js';import {verifyPassword} from '../auth.js';import {createUser,setUserStatus,changePassword} from '../users.js';
test('usuários e troca de senha protegem o último administrador e revogam sessões',async()=>{const db=openDatabase(':memory:');try{
 const id=await createUser(db,{email:'admin@example.test',password:'senha inicial segura',password_confirm:'senha inicial segura',role:'admin'},1);
 const user=db.prepare('SELECT * FROM users WHERE id=?').get(id);assert.equal(await verifyPassword(user.password_hash,'senha inicial segura'),true);
 assert.throws(()=>setUserStatus(db,id,{active:'0',reason:'teste',confirm:'sim'},id),/último administrador/);
 const member=await createUser(db,{email:'membro@example.test',password:'senha inicial segura',password_confirm:'senha inicial segura',role:'membro'},id);
 setUserStatus(db,member,{active:'0',reason:'teste',confirm:'sim'},id);assert.equal(db.prepare('SELECT session_version FROM users WHERE id=?').get(member).session_version,1);
 const result=await changePassword({db,userId:id,version:0,secret:'a'.repeat(40),address:'127.0.0.1',now:1000,form:{current_password:'senha inicial segura',new_password:'nova senha bem segura',password_confirm:'nova senha bem segura'}});
 assert.equal(result,'ok');const updated=db.prepare('SELECT * FROM users WHERE id=?').get(id);assert.equal(updated.session_version,1);assert.equal(await verifyPassword(updated.password_hash,'nova senha bem segura'),true);
 }finally{db.close();}});

test('hash criado em Node é verificado corretamente',async()=>{const {verifyPassword}=await import('../auth.js');const db=openDatabase(':memory:');try{const id=await createUser(db,{email:'a@example.test',password:'senha inicial segura',password_confirm:'senha inicial segura',role:'admin'},1),hash=db.prepare('SELECT password_hash FROM users WHERE id=?').get(id).password_hash;assert.equal(await verifyPassword(hash,'senha inicial segura'),true);assert.equal(await verifyPassword(hash,'senha errada'),false);}finally{db.close();}});
