import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getConfiguredApp} from './app.js';

const envPath=join(fileURLToPath(new URL('.',import.meta.url)),'.env');
if(existsSync(envPath)&&typeof process.loadEnvFile==='function')process.loadEnvFile(envPath);

const port=Number(process.env.PORT||5050);
const host=process.env.HOST||'127.0.0.1';

const {app,isLocal}=await getConfiguredApp(process.env);
app.listen(port,host,()=>{
  console.log(`Heisus Gestão (Node.js) em http://${host}:${port}/login (${isLocal?'SQLite local':'libSQL/Turso'})`);
});
