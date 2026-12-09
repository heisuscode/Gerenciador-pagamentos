// Atraso como no contrato: multa uma vez sobre o que não foi pago até o vencimento, mais juros ao mês cobrados por dia (mês de 30 dias).
// ponytail: a correção pelo IPCA de contratos feitos fora do sistema não entra; somar índice do Banco Central se um atraso longo justificar.
import Decimal from 'decimal.js';
import {interest} from './finance.js';

// Percentuais escritos no contrato mais recente do projeto; sem contrato no sistema, 2% e 1%.
export async function lateTerms(db,projectId){
 const row=(await db.execute({sql:"SELECT body FROM contracts WHERE project_id=? AND status<>'cancelado' ORDER BY version DESC LIMIT 1",args:[projectId]})).rows[0];
 const found=String(row?.body??'').match(/multa de ([0-9]+(?:[.,][0-9]+)?)% e juros de ([0-9]+(?:[.,][0-9]+)?)% ao mês/);
 const number=text=>text.replace(',','.');
 return found?{fine:number(found[1]),monthly:number(found[2])}:{fine:'2',monthly:'1'};
}

export function lateCharge(c,pays,through,{fine,monthly}){
 const prior=pays.filter(p=>p.void_id===null&&p.paid_on<=through);
 const base=c.amount_cents-prior.filter(p=>p.paid_on<=c.due).reduce((a,p)=>a+p.principal_cents,0);
 if(through<=c.due||base<=0)return 0;
 const reais=cents=>new Decimal(cents).div(100).toString();
 const juros=interest(reais(c.amount_cents),c.due,prior.map(p=>[p.paid_on,reais(p.principal_cents)]),through,new Decimal(monthly).div(100).div(30).toString());
 const total=new Decimal(base).times(fine).div(100).toDecimalPlaces(0,Decimal.ROUND_HALF_UP).plus(new Decimal(juros).times(100));
 return Math.max(0,total.minus(prior.reduce((a,p)=>a+p.interest_cents,0)).toNumber());
}
