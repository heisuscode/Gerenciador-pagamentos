import {getAppLazy} from '../app.js';

export default async function handler(req,res){
  const {app}=await getAppLazy(process.env);
  return app(req,res);
}
