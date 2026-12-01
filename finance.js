import Decimal from 'decimal.js';

const cents = value => new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const date = value => new Date(`${value}T00:00:00Z`);
const days = (a, b) => Math.round((date(a) - date(b)) / 86400000);

export function entry(total) {
  const amount = cents(total);
  const first = amount.div(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return [first.toFixed(2), amount.minus(first).toFixed(2)];
}

export function installmentDay(first, n) {
  const [year, month, day] = first.split('-').map(Number);
  const index = year * 12 + month - 1 + n;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function interest(principal, due, payments, through, rate = '0.05') {
  let balance = cents(principal), cursor = due, total = new Decimal(0);
  for (const [paidOn, amount] of [...payments].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (paidOn > through) break;
    total = total.plus(balance.times(rate).times(Math.max(0, days(paidOn, cursor > due ? cursor : due))));
    balance = Decimal.max(0, balance.minus(cents(amount)));
    cursor = cursor > paidOn ? cursor : paidOn;
  }
  total = total.plus(balance.times(rate).times(Math.max(0, days(through, cursor > due ? cursor : due))));
  return total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

const monthStart = d => `${d.slice(0, 7)}-01`;
function monthEnd(d) {
  const next = date(installmentDay(monthStart(d), 1));
  next.setUTCDate(next.getUTCDate() - 1);
  return next.toISOString().slice(0, 10);
}
function* months(first, last) {
  for (let m = monthStart(first); m <= last; m = installmentDay(m, 1)) yield m;
}
export function monthlyCents(cost) {
  if (cost.kind !== 'manutenção') return 0;
  return cost.period === 'mensal' ? cost.amount_cents : Math.floor((cost.amount_cents + 6) / 12);
}
export function activeIn(cost, month) {
  return cost.start_on <= monthEnd(month) && (!cost.end_on || cost.end_on >= monthStart(month));
}
export function costsBetween(costs, first, last) {
  let total = 0;
  for (const cost of costs) {
    if (cost.kind === 'criação') {
      if (first <= cost.start_on && cost.start_on <= last) total += cost.amount_cents;
    } else {
      for (const m of months(first, last)) if (activeIn(cost, m)) total += monthlyCents(cost);
    }
  }
  return total;
}
export function projectSummary(costs, payments, monthlyRevenue, today) {
  payments = payments.filter(([d]) => d <= today);
  const received = payments.reduce((sum, [,amount]) => sum + amount, 0);
  const first = [today, ...costs.map(c => c.start_on), ...payments.map(([d]) => d)].sort()[0];
  const creation = costs.filter(c => c.kind === 'criação').reduce((sum,c) => sum + c.amount_cents, 0);
  const maintenance = costs.filter(c => c.kind === 'manutenção');
  const monthlyCost = maintenance.filter(c => activeIn(c, today)).reduce((sum,c) => sum + monthlyCents(c), 0);
  const maintenanceToDate = costsBetween(maintenance, first, today);
  const spent = costsBetween(costs, first, today);
  const profit = received - spent, monthlyProfit = monthlyRevenue - monthlyCost;
  let payback = null, projected = false, balance = 0, spentSoFar = 0;
  for (const m of months(first, today)) {
    const last = monthEnd(m) < today ? monthEnd(m) : today;
    const monthCost = costsBetween(costs, m, last);
    spentSoFar += monthCost;
    balance += payments.filter(([d]) => m <= d && d <= last).reduce((sum,[,a]) => sum + a, 0) - monthCost;
    if (payback === null && spentSoFar > 0 && balance >= 0) payback = m;
  }
  if (payback === null && spent > 0 && monthlyProfit > 0) {
    payback = installmentDay(monthStart(today), -Math.floor(profit / monthlyProfit));
    projected = true;
  }
  const margin = received ? new Decimal(profit).times(100).div(received).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toNumber() : null;
  return {creation, monthly_cost:monthlyCost, maintenance_to_date:maintenanceToDate, spent, received, profit, monthly_revenue:monthlyRevenue, monthly_profit:monthlyProfit, margin, payback, payback_projected:projected};
}

