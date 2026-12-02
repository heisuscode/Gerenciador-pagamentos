import express from 'express';
import cookieSession from 'cookie-session';
import multer from 'multer';
import nunjucks from 'nunjucks';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { authenticate } from './auth.js';
import { createClient, editClient, listClients, getClientDetails, prepareWhatsapp } from './clients.js';
import { listPlans, getPlan, createPlan, editPlan, deletePlan } from './plans.js';
import {listDiagnostics,getDiagnostic,createDiagnostic,editDiagnostic} from './diagnostics.js';
import {updateRate,updateAlerts,updateCompany,companyFields} from './settings.js';
import {listProjects,createProject,projectDetails,getProjectEdit,editProject,getProjectPlan,changeProjectPlan} from './projects.js';
import {monthlyCents} from './finance.js';
import {deliverProject,updateStage,addCost,editCost,deleteCost,getStageHistory} from './project_actions.js';
import {getCharge,recordPayment,voidPayment,cancelCharge,chargeWhatsappData} from './charges.js';
import {contractDraft,createContract,contractInfo,updateContractStatus,validateContract,generateContractPdf,registerSignedPdf,readSignedPdf} from './contracts.js';
import {reportFilters,financialReport,operationalReport,reportOptions,csvEncode,financialRows,operationalCsvRows,chargesCsvRows} from './reports.js';
import {financialPdf,operationalPdf} from './report_pdf.js';
import {createUser,setUserStatus,changePassword} from './users.js';
import {cancellationContext,requestCancellation,updateCancellation,closeCancellation} from './cancellations.js';
import {importProject,conditionsContext,changeConditions} from './project_import.js';
import {dashboardData,dashboardView} from './dashboard.js';
import {localSearch} from './search.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const template = new nunjucks.Environment(new nunjucks.FileSystemLoader([join(root,'templates')]), {autoescape:true});

template.addFilter('tojson', value => JSON.stringify(value));
template.addFilter('abs', value => Math.abs(value));
template.addFilter('round', (value,digits=0) => Number(Number(value).toFixed(digits)));
template.addFilter('brl_short', value => {const v=Number(value||0)/100;return Math.abs(v)>=1000?'R$ '+(v/1000).toFixed(1).replace('.',',')+' mil':'R$ '+Math.round(v);});
template.addFilter('monthly', monthlyCents);
template.addFilter('string', value => String(value));
template.addFilter('money_input', cents => (Number(cents || 0)/100).toFixed(2));
template.addFilter('brl', cents => 'R$ ' + (Number(cents || 0)/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}));

export function createApp({db, secret, secure = false, signedStorageAllowed = false}) {
  if (!db || typeof secret !== 'string' || secret.length < 32) throw new Error('Banco e segredo de pelo menos 32 caracteres são obrigatórios.');
  const app = express();
  app.disable('x-powered-by');
  app.use((req,res,next) => {
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'"}); next();
  });
  app.use('/static', express.static(join(root,'static'),{fallthrough:false}));
  app.use(express.urlencoded({extended:false,limit:'2mb'}));
  app.use(cookieSession({name:'session',keys:[secret],httpOnly:true,sameSite:'strict',secure}));
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:1048576,files:1,fields:10,fieldSize:8192}}).single('pdf');
  app.use((req,res,next)=>{if(req.method==='POST' && /^\/contratos\/\d+\/assinado$/.test(req.path) && req.is('multipart/form-data'))return upload(req,res,error=>{if(error){error.status=error.code==='LIMIT_FILE_SIZE'?413:400;return next(error);}next();});next();});
  app.use((req,res,next) => {
    if (req.method === 'POST') {
      const a = Buffer.from(req.session.csrf || ''), b = Buffer.from(typeof req.body.csrf === 'string' ? req.body.csrf : '');
      if (!a.length || a.length !== b.length || !timingSafeEqual(a,b)) return res.sendStatus(403);
    }
    if (req.session.user_id) {
      const user = db.prepare('SELECT id,email,role,active,session_version FROM users WHERE id=?').get(req.session.user_id);
      if (!user || !user.active || user.session_version !== req.session.session_version) req.session = null;
      else req.user = user;
    }
    if (req.path !== '/login' && !req.user) return res.redirect('/login');
    next();
  });
  const renderLogin = (req,res,message='',status=200) => {
    req.session.csrf ||= randomBytes(32).toString('base64url');
    const html = template.render('login.html', {
      csrf: () => req.session.csrf,
      get_flashed_messages: () => {const messages=message?[message]:(req.session.flash || []);delete req.session.flash;return messages;},
      url_for: (name,options) => name === 'static' ? `/static/${options.filename}` : '/login'
    });
    res.status(status).type('html').send(html);
  };
  app.get('/login',(req,res) => renderLogin(req,res));
  app.post('/login',async (req,res,next) => {
    try {
      const result = await authenticate({db,secret,address:req.ip,now:Math.floor(Date.now()/1000),email:req.body.email || '',password:req.body.password || ''});
      if (result.status === 'locked') return renderLogin(req,res,'Muitas tentativas. Aguarde 15 minutos e tente novamente.',429);
      if (result.status === 'invalid') return renderLogin(req,res,'E-mail ou senha inválidos.');
      req.session = {user_id:result.user.id,session_version:result.user.session_version};
      res.redirect('/');
    } catch (error) { next(error); }
  });
  app.post('/logout',(req,res) => { req.session = null; res.redirect('/login'); });
  function renderPage(req,res,name,locals={}) {
    req.session.csrf ||= randomBytes(32).toString('base64url');
    const d=new Date(); const today=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const overdue=db.prepare("SELECT count(*) AS n FROM charges c WHERE c.cancelled=0 AND c.due<? AND c.amount_cents>coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)").get(today).n;
    const diagnoses=db.prepare("SELECT count(*) AS n FROM diagnostics WHERE status IN ('pendente','em análise')").get().n;
    const routes={operational_csv:'/relatorios/operacionais.csv',operational_pdf:'/relatorios/operacionais.pdf',operational_reports:'/relatorios/operacionais',reports_csv:'/relatorios.csv',reports_pdf:'/relatorios.pdf',import_project:'/projetos/existentes',interest_settings:'/configuracoes/juros',alert_settings:'/configuracoes/alertas',users:'/usuarios',diagnostics:'/diagnosticos',clients:'/clientes',reports:'/relatorios',company_settings:'/configuracoes/empresa',change_password:'/minha-senha',search:'/buscar',dashboard_list:'/painel/pendentes',edit_client:`/clientes/${locals.client_id || 0}/editar`,client_whatsapp:`/clientes/${locals.client_id || 0}/whatsapp`};
    const args={get:(key, fallback='') => req.query[key] ?? fallback};
    const html=template.render(name,{...locals,operation_links:[['clientes','Clientes ativos','clientes'],['projetos','Projetos','projetos'],['desenvolvimento','Em desenvolvimento','desenvolvimento'],['entregues','Entregues','entregues'],['cancelados','Cancelados',null],['alugueis','Aluguéis ativos','alugueis'],['vendas','Vendas','vendas'],['diagnosticos','Diagnósticos pendentes','diagnosticos-pendentes']],has_query:Object.keys(req.query).length>0,request:{path:req.path,args,endpoint:req.path==='/usuarios'?'users':req.path==='/configuracoes/empresa'?'company_settings':req.path==='/configuracoes/juros'?'interest_settings':req.path==='/configuracoes/alertas'?'alert_settings':''},g:{user:req.user},nav_counts:{atrasadas:overdue,diagnosticos:diagnoses},csrf:()=>req.session.csrf,get_flashed_messages:()=>{const messages=req.session.flash || [];delete req.session.flash;return messages;},max_value:(a,b)=>Math.max(a,b),format_month:value=>value?value.slice(5,7)+'/'+value.slice(0,4):'',valid_link:value=>typeof value==='string' && (value.startsWith('http://') || value.startsWith('https://')),is_active:(path,prefixes)=>prefixes.some(x=>path.startsWith(x)),url_for:(name,options={})=>name==='static'?`/static/${options.filename}`:name==='edit_client'?`/clientes/${options.client_id}/editar`:name==='client_whatsapp'?`/clientes/${options.client_id}/whatsapp`:['reports','reports_csv','reports_pdf','operational_csv','operational_pdf'].includes(name)?routes[name]+'?'+new URLSearchParams(Object.entries(options).filter(([k,v])=>k!=='__keywords' && v)).toString():name==='cancellation_status'?`/cancelamentos/${options.cancellation_id}/situacao`:name==='close_cancellation'?`/cancelamentos/${options.cancellation_id}/encerrar`:name==='dashboard_list'?`/painel/${options.group}`:name==='dashboard'?'/'+(options.periodo?'?periodo='+encodeURIComponent(options.periodo):''):name==='projects'?'/projetos':name==='user_status'?`/usuarios/${options.user_id}/situacao`:name==='contract'?`/projetos/${options.project_id}/contrato`+(options.copiar?`?copiar=${options.copiar}`:''):name==='contract_pdf'?`/contratos/${options.contract_id}/pdf`:name==='contract_status'?`/contratos/${options.contract_id}/situacao`:name==='upload_signed_contract'?`/contratos/${options.contract_id}/assinado`:name==='download_signed_contract'?`/contratos/${options.contract_id}/assinado.pdf`:name==='contract_validation'?`/contratos/${options.contract_id}/conferencia`:name==='charge_whatsapp'?`/cobrancas/${options.charge_id}/whatsapp`:name==='cancel_charge'?`/cobrancas/${options.charge_id}/cancelar`:name==='void_payment'?`/pagamentos/${options.payment_id}/estornar`:name==='edit_project'?`/projetos/${options.project_id}/editar`:name==='project_plan'?`/projetos/${options.project_id}/plano`:name==='project_conditions'?`/projetos/${options.project_id}/condicoes`:name==='cancellation'?`/projetos/${options.project_id}/cancelamento`:name==='stage_history'?`/etapas/${options.stage_id}/historico`:name==='add_cost'?`/projetos/${options.project_id}/custos`:name==='edit_cost'?`/custos/${options.cost_id}/editar`:name==='delete_cost'?`/custos/${options.cost_id}/excluir`:name==='edit_plan'?`/planos/${options.plan_id}/editar`:name==='delete_plan'?`/planos/${options.plan_id}/excluir`:name==='project'?`/projetos/${options.project_id}`:name==='edit_diagnostic'?`/diagnosticos/${options.diagnostic_id}/editar`:name==='charge'?`/cobrancas/${options.charge_id}`:name==='contract_detail'?`/contratos/${options.contract_id}`:routes[name]||'#'});
    res.type('html').send(html);
  }
  function admin(req,res,next){if(req.user.role!=='admin')return res.sendStatus(403);next();}
  app.get('/configuracoes',admin,(req,res)=>res.redirect('/configuracoes/empresa'));
  app.get('/configuracoes/empresa',admin,(req,res,next)=>{try{renderPage(req,res,'company_settings.html',{company:db.prepare('SELECT * FROM company_settings WHERE id=1').get(),fields:companyFields});}catch(error){next(error);}});
  app.post('/configuracoes/empresa',admin,(req,res,next)=>{try{updateCompany(db,req.body,req.user.id,req.session.session_version);res.redirect('/configuracoes/empresa');}catch(error){next(error);}});
  app.get('/configuracoes/juros',admin,(req,res,next)=>{try{const rate=db.prepare('SELECT daily_rate_pct FROM finance_settings WHERE id=1').get().daily_rate_pct;const history=db.prepare("SELECT details,created_at FROM audit WHERE event='taxa de juros alterada' ORDER BY id DESC").all();renderPage(req,res,'interest_settings.html',{rate,history});}catch(error){next(error);}});
  app.post('/configuracoes/juros',admin,(req,res,next)=>{try{updateRate(db,req.body,req.user.id);res.redirect('/configuracoes/juros');}catch(error){next(error);}});
  app.get('/configuracoes/alertas',admin,(req,res,next)=>{try{renderPage(req,res,'alert_settings.html',{days:db.prepare('SELECT advance_days FROM alert_settings WHERE id=1').get().advance_days});}catch(error){next(error);}});
  app.post('/configuracoes/alertas',admin,(req,res,next)=>{try{updateAlerts(db,req.body,req.user.id);res.redirect('/configuracoes/alertas');}catch(error){next(error);}});
  app.get('/planos',admin,(req,res,next)=>{try{renderPage(req,res,'plans.html',{plans:listPlans(db)});}catch(error){next(error);}});
  app.post('/planos',admin,(req,res,next)=>{try{createPlan(db,req.body,req.user.id);req.session.flash=['Plano cadastrado.'];res.redirect('/planos#lista');}catch(error){next(error);}});
  app.get('/planos/:id/editar',admin,(req,res,next)=>{try{renderPage(req,res,'edit_plan.html',getPlan(db,clientId(req)));}catch(error){next(error);}});
  app.post('/planos/:id/editar',admin,(req,res,next)=>{try{const id=clientId(req);editPlan(db,id,req.body,req.user.id);res.redirect(`/planos/${id}/editar`);}catch(error){next(error);}});
  app.post('/planos/:id/excluir',admin,(req,res,next)=>{try{deletePlan(db,clientId(req),req.body,req.user.id);res.redirect('/planos');}catch(error){next(error);}});
  app.get('/diagnosticos',(req,res,next)=>{try{renderPage(req,res,'diagnostics.html',{rows:listDiagnostics(db,req.query),clients:db.prepare('SELECT * FROM clients WHERE active=1 ORDER BY name').all()});}catch(error){next(error);}});
  app.post('/diagnosticos',(req,res,next)=>{try{createDiagnostic(db,req.body,req.user.id);req.session.flash=['Diagnóstico cadastrado.'];res.redirect('/diagnosticos#registros');}catch(error){next(error);}});
  app.get('/diagnosticos/:id/editar',(req,res,next)=>{try{renderPage(req,res,'edit_diagnostic.html',getDiagnostic(db,clientId(req)));}catch(error){next(error);}});
  app.post('/diagnosticos/:id/editar',(req,res,next)=>{try{const id=clientId(req);editDiagnostic(db,id,req.body,req.user.id);res.redirect(`/diagnosticos/${id}/editar`);}catch(error){next(error);}});
  app.get('/buscar',(req,res,next)=>{try{renderPage(req,res,'search.html',localSearch(db,req.query.q));}catch(error){next(error);}});
  app.get('/projetos',(req,res,next)=>{try{renderPage(req,res,'projects.html',{rows:listProjects(db,localToday()),clients:db.prepare('SELECT * FROM clients WHERE active=1 ORDER BY name').all(),plans:db.prepare('SELECT * FROM plans WHERE active=1 AND deleted=0 ORDER BY name').all()});}catch(error){next(error);}});
  app.post('/projetos',(req,res,next)=>{try{const id=createProject(db,req.body);res.redirect(`/projetos/${id}`);}catch(error){next(error);}});
  app.get('/clientes',(req,res,next)=>{try {renderPage(req,res,'clients.html',{rows:listClients(db,req.query)});} catch(error){next(error);}});
  app.post('/clientes',(req,res,next)=>{try {createClient(db,req.body,req.user.id);req.session.flash=['Cliente cadastrado.'];res.redirect('/clientes#lista');} catch(error){next(error);}});
  function clientId(req) { if (!/^\d+$/.test(req.params.id)) {const e=new Error('Não encontrado');e.status=404;throw e;} return Number(req.params.id); }
  app.get('/clientes/:id/editar',(req,res,next)=>{try {const id=clientId(req);renderPage(req,res,'edit_client.html',getClientDetails(db,id));}catch(error){next(error);}});
  app.post('/clientes/:id/editar',(req,res,next)=>{try {editClient(db,clientId(req),req.body,req.user.id);res.redirect('/clientes');}catch(error){next(error);}});
  app.get('/clientes/:id/whatsapp',(req,res,next)=>{try {const {client}=getClientDetails(db,clientId(req));renderPage(req,res,'client_whatsapp.html',{client,number:client.whatsapp || client.phone || '',message:`Olá, ${client.name}!`,link:null});}catch(error){next(error);}});
  app.post('/clientes/:id/whatsapp',(req,res,next)=>{try {const {client}=getClientDetails(db,clientId(req));renderPage(req,res,'client_whatsapp.html',{client,...prepareWhatsapp(req.body)});}catch(error){next(error);}});
  app.get('/projetos/existentes',admin,(req,res,next)=>{try{renderPage(req,res,'import_project.html',{clients:db.prepare('SELECT id,name FROM clients WHERE active=1 ORDER BY name').all(),import_key:randomBytes(32).toString('base64url'),today:localToday()});}catch(error){next(error);}});
  app.post('/projetos/existentes',admin,(req,res,next)=>{try{const id=importProject(db,req.body,req.user.id,localToday());res.redirect(`/projetos/${id}`);}catch(error){next(error);}});
  app.get('/projetos/:id/condicoes',admin,(req,res,next)=>{try{renderPage(req,res,'project_conditions.html',conditionsContext(db,clientId(req),localToday()));}catch(error){next(error);}});
  app.post('/projetos/:id/condicoes',admin,(req,res,next)=>{try{const id=clientId(req),result=changeConditions(db,id,req.body,req.user.id,localToday());if(result==='same_delivery')req.session.flash=['Data já registrada; nada foi alterado.'];if(result==='same_terms')req.session.flash=['Condições já aplicadas; nada foi alterado.'];res.redirect(`/projetos/${id}/condicoes`);}catch(error){next(error);}});
  app.get('/projetos/:id',(req,res,next)=>{try{const d=new Date(),today=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;renderPage(req,res,'project.html',projectDetails(db,clientId(req),today));}catch(error){next(error);}});
  app.post('/projetos/:id/entrega',(req,res,next)=>{try{const id=clientId(req);deliverProject(db,id,req.body);res.redirect(`/projetos/${id}`);}catch(error){next(error);}});
  app.post('/etapas/:id',(req,res,next)=>{try{const d=new Date(),today=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;const id=updateStage(db,clientId(req),req.body,req.user.id,today);res.redirect(`/projetos/${id}`);}catch(error){next(error);}});
  app.get('/etapas/:id/historico',(req,res,next)=>{try{renderPage(req,res,'stage_history.html',getStageHistory(db,clientId(req)));}catch(error){next(error);}});
  app.post('/projetos/:id/custos',(req,res,next)=>{try{const id=clientId(req);addCost(db,id,req.body,req.user.id);req.session.flash=['Custo registrado.'];res.redirect(`/projetos/${id}#custos`);}catch(error){next(error);}});
  app.post('/custos/:id/editar',(req,res,next)=>{try{const result=editCost(db,clientId(req),req.body,req.user.id);if(result.changed)req.session.flash=['Custo atualizado.'];res.redirect(`/projetos/${result.project_id}#custos`);}catch(error){next(error);}});
  app.post('/custos/:id/excluir',(req,res,next)=>{try{const project=deleteCost(db,clientId(req),req.body,req.user.id);req.session.flash=['Custo excluído (o registro fica no histórico).'];res.redirect(`/projetos/${project}#custos`);}catch(error){next(error);}});
  function localToday(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
  app.get('/cobrancas/:id',(req,res,next)=>{try{renderPage(req,res,'charge.html',getCharge(db,clientId(req),localToday()));}catch(error){next(error);}});
  app.post('/cobrancas/:id',(req,res,next)=>{try{const id=clientId(req);recordPayment(db,id,req.body,localToday());res.redirect(`/cobrancas/${id}`);}catch(error){next(error);}});
  app.post('/cobrancas/:id/cancelar',admin,(req,res,next)=>{try{const id=clientId(req);cancelCharge(db,id,req.body,req.user.id,req.session.session_version);res.redirect(`/cobrancas/${id}`);}catch(error){next(error);}});
  app.post('/pagamentos/:id/estornar',admin,(req,res,next)=>{try{const id=voidPayment(db,clientId(req),req.body,req.user.id,req.session.session_version);res.redirect(`/cobrancas/${id}`);}catch(error){next(error);}});
  app.get('/cobrancas/:id/whatsapp',(req,res,next)=>{try{renderPage(req,res,'charge_whatsapp.html',chargeWhatsappData(db,clientId(req)));}catch(error){next(error);}});
  app.post('/cobrancas/:id/whatsapp',(req,res,next)=>{try{renderPage(req,res,'charge_whatsapp.html',{...chargeWhatsappData(db,clientId(req)),...prepareWhatsapp(req.body)});}catch(error){next(error);}});
  app.get('/projetos/:id/contrato',(req,res,next)=>{try{const copy=/^\d+$/.test(String(req.query.copiar ?? ''))?Number(req.query.copiar):null;renderPage(req,res,'contract.html',contractDraft(db,clientId(req),localToday(),copy));}catch(error){next(error);}});
  app.post('/projetos/:id/contrato',(req,res,next)=>{try{const id=clientId(req);if(req.body.action==='preparar')return renderPage(req,res,'contract.html',contractDraft(db,id,localToday(),null,req.body));createContract(db,id,req.body.body);res.redirect(`/projetos/${id}`);}catch(error){next(error);}});
  app.get('/contratos/:id',(req,res,next)=>{try{renderPage(req,res,'contract_detail.html',contractInfo(db,clientId(req),localToday()));}catch(error){next(error);}});
  app.post('/contratos/:id/situacao',(req,res,next)=>{try{const id=clientId(req);updateContractStatus(db,id,req.body,req.user.id,localToday());res.redirect(`/contratos/${id}`);}catch(error){next(error);}});
  app.post('/contratos/:id/conferencia',(req,res,next)=>{try{const id=clientId(req);validateContract(db,id,req.body,req.user.id,localToday());res.redirect(`/contratos/${id}`);}catch(error){next(error);}});
  app.get('/contratos/:id/pdf',async(req,res,next)=>{try{const id=clientId(req),pdf=await generateContractPdf(db,id);res.type('application/pdf').attachment(`contrato-${id}.pdf`).send(pdf);}catch(error){next(error);}});
  app.post('/contratos/:id/assinado',async(req,res,next)=>{try{const id=clientId(req);await registerSignedPdf(db,id,req.body,req.file,req.user.id,localToday(),signedStorageAllowed);res.redirect(`/contratos/${id}`);}catch(error){next(error);}});
  app.get('/contratos/:id/assinado.pdf',(req,res,next)=>{try{const id=clientId(req),pdf=readSignedPdf(db,id);res.type('application/pdf').attachment(`contrato-assinado-${id}.pdf`).send(pdf);}catch(error){next(error);}});
  app.get('/relatorios',(req,res,next)=>{try{const filters=reportFilters(req.query),data=financialReport(db,filters,localToday());renderPage(req,res,'reports.html',{filters,data,...reportOptions(db)});}catch(error){next(error);}});
  app.get('/relatorios/operacionais',(req,res,next)=>{try{const filters=reportFilters(req.query),data=operationalReport(db,filters);renderPage(req,res,'operational_reports.html',{filters,data,...reportOptions(db)});}catch(error){next(error);}});
  app.get('/relatorios.csv',(req,res,next)=>{try{const filters=reportFilters(req.query),data=financialReport(db,filters,localToday());res.type('text/csv').attachment('relatorio-financeiro.csv').send(Buffer.from(csvEncode(financialRows(filters,data))));}catch(error){next(error);}});
  app.get('/relatorios/operacionais.csv',(req,res,next)=>{try{const filters=reportFilters(req.query),data=operationalReport(db,filters);res.type('text/csv').attachment('relatorio-operacional.csv').send(Buffer.from(csvEncode(operationalCsvRows(filters,data))));}catch(error){next(error);}});
  app.get('/exportar.csv',(req,res,next)=>{try{res.type('text/csv').attachment('cobrancas.csv').send(Buffer.from(csvEncode(chargesCsvRows(db))));}catch(error){next(error);}});
  app.get('/relatorios.pdf',async(req,res,next)=>{try{const filters=reportFilters(req.query),data=financialReport(db,filters,localToday());res.type('application/pdf').attachment('relatorio-financeiro.pdf').send(await financialPdf(filters,data));}catch(error){next(error);}});
  app.get('/relatorios/operacionais.pdf',async(req,res,next)=>{try{const filters=reportFilters(req.query),data=operationalReport(db,filters);res.type('application/pdf').attachment('relatorio-operacional.pdf').send(await operationalPdf(filters,data));}catch(error){next(error);}});
  app.get('/usuarios',admin,(req,res,next)=>{try{renderPage(req,res,'users.html',{users:db.prepare('SELECT id,email,role,active FROM users ORDER BY email').all()});}catch(error){next(error);}});
  app.post('/usuarios',admin,async(req,res,next)=>{try{await createUser(db,req.body,req.user.id);res.redirect('/usuarios');}catch(error){next(error);}});
  app.post('/usuarios/:id/situacao',admin,(req,res,next)=>{try{setUserStatus(db,clientId(req),req.body,req.user.id);res.redirect('/usuarios');}catch(error){next(error);}});
  app.get('/minha-senha',(req,res,next)=>{try{renderPage(req,res,'change_password.html');}catch(error){next(error);}});
  app.post('/minha-senha',async(req,res,next)=>{try{const result=await changePassword({db,userId:req.user.id,version:req.session.session_version,secret,address:req.ip,now:Math.floor(Date.now()/1000),form:req.body});
   if(result==='stale'){req.session=null;return res.redirect('/login');}
   if(result==='ok'){req.session=null;req.session={flash:['Senha alterada. Entre novamente em todos os dispositivos.']};return res.redirect('/login');}
   req.session.flash=[result==='locked'?'Muitas tentativas. Aguarde 15 minutos e tente novamente.':result==='invalid_current'?'Não foi possível confirmar a senha atual.':'Informe uma nova senha diferente, com 12 a 1024 caracteres, e confirme-a.'];res.status(result==='locked'?429:400);renderPage(req,res,'change_password.html');
  }catch(error){next(error);}});
  app.get('/projetos/:id/editar',(req,res,next)=>{try{renderPage(req,res,'edit_project.html',getProjectEdit(db,clientId(req)));}catch(error){next(error);}});
  app.post('/projetos/:id/editar',(req,res,next)=>{try{const id=clientId(req);editProject(db,id,req.body,req.user.id);res.redirect(`/projetos/${id}/editar`);}catch(error){next(error);}});
  app.get('/projetos/:id/plano',admin,(req,res,next)=>{try{renderPage(req,res,'project_plan.html',getProjectPlan(db,clientId(req)));}catch(error){next(error);}});
  app.post('/projetos/:id/plano',admin,(req,res,next)=>{try{const id=clientId(req);changeProjectPlan(db,id,req.body,req.user.id);res.redirect(`/projetos/${id}/plano`);}catch(error){next(error);}});
  app.get('/projetos/:id/cancelamento',(req,res,next)=>{try{renderPage(req,res,'cancellation.html',{...cancellationContext(db,clientId(req)),today:localToday()});}catch(error){next(error);}});
  app.post('/projetos/:id/cancelamento',(req,res,next)=>{try{const id=clientId(req);requestCancellation(db,id,req.body,req.user.id);res.redirect(`/projetos/${id}/cancelamento`);}catch(error){next(error);}});
  app.post('/cancelamentos/:id/situacao',(req,res,next)=>{try{const id=updateCancellation(db,clientId(req),req.body,req.user.id);res.redirect(`/projetos/${id}/cancelamento`);}catch(error){next(error);}});
  app.post('/cancelamentos/:id/encerrar',admin,(req,res,next)=>{try{const id=closeCancellation(db,clientId(req),req.body,req.user.id,localToday());res.redirect(`/projetos/${id}/cancelamento`);}catch(error){next(error);}});
  app.get('/',(req,res,next)=>{try{renderPage(req,res,'dashboard.html',dashboardView(db,req.query,localToday()));}catch(error){next(error);}});
  app.get('/painel/:group',(req,res,next)=>{try{const data=dashboardData(db,localToday()),group=data.groups[req.params.group];if(!group){const e=new Error('Não encontrado');e.status=404;throw e;}renderPage(req,res,'dashboard_list.html',{title:group[0],items:group[1]});}catch(error){next(error);}});
  app.use((req,res) => res.status(501).type('text').send('Funcionalidade ainda não migrada. Use a aplicação original.'));
  app.use((error,req,res,next) => { if (res.headersSent) return next(error); const status=error.status || 500; const message=[400,409].includes(status) && typeof error.message==='string' && error.message.length<250 ? error.message : 'Não foi possível concluir. Volte e tente novamente.'; res.status(status).type('html').send(template.render('error.html',{message})); });
  return app;
}




























