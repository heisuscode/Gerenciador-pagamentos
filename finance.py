from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

CENT = Decimal('0.01')

def money(value):
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)

def installment_day(first, n):
    month_index = first.year * 12 + first.month - 1 + n
    year, month0 = divmod(month_index, 12)
    month = month0 + 1
    return date(year, month, min(first.day, monthrange(year, month)[1]))

def entry(total):
    first = (money(total) / 2).quantize(CENT, rounding=ROUND_HALF_UP)
    return first, money(total) - first

def interest(principal, due, payments, through, rate=Decimal('0.05')):
    """Simple daily interest on principal, with reductions on payment dates."""
    balance = money(principal)
    cursor = due
    total = Decimal('0')
    for paid_on, amount in sorted(payments, key=lambda item: item[0]):
        if paid_on > through:
            break
        days = max(0, (paid_on - max(cursor, due)).days)
        total += balance * rate * days
        balance = max(Decimal('0'), balance - money(amount))
        cursor = max(cursor, paid_on)
    total += balance * rate * max(0, (through - max(cursor, due)).days)
    return total.quantize(CENT, rounding=ROUND_HALF_UP)


# --- Custos e lucro -------------------------------------------------------
# Um custo é um dict/Row com: kind ('criação' | 'manutenção'), amount_cents,
# period ('único' | 'mensal' | 'anual'), start_on (ISO) e end_on (ISO ou None).
# A manutenção é contada por mês civil inteiro em que está ativa.

def month_start(d):
    return d.replace(day=1)

def month_end(d):
    return installment_day(month_start(d), 1) - timedelta(days=1)

def months(first, last):
    m = month_start(first)
    while m <= last:
        yield m
        m = installment_day(m, 1)

def monthly_cents(cost):
    """Custo mensal equivalente; anual é dividido por 12 (arredondado). Criação conta 0."""
    if cost['kind'] != 'manutenção':
        return 0
    return cost['amount_cents'] if cost['period'] == 'mensal' else (cost['amount_cents'] + 6) // 12

def active_in(cost, month):
    start = date.fromisoformat(cost['start_on'])
    stop = date.fromisoformat(cost['end_on']) if cost['end_on'] else None
    return start <= month_end(month) and (stop is None or stop >= month_start(month))

def costs_between(costs, first, last):
    """Criação com data no intervalo + manutenção de cada mês do intervalo em que está ativa."""
    total = 0
    for c in costs:
        if c['kind'] == 'criação':
            if first <= date.fromisoformat(c['start_on']) <= last:
                total += c['amount_cents']
        else:
            total += sum(monthly_cents(c) for m in months(first, last) if active_in(c, m))
    return total

def project_summary(costs, payments, monthly_revenue, today):
    """Resumo de custos e lucro de um projeto até `today`.

    payments: lista de (date, centavos recebidos, principal + juros).
    monthly_revenue: mensalidade vigente (0 se não houver).
    """
    payments = [(d, a) for d, a in payments if d <= today]
    received = sum(a for _, a in payments)
    starts = [date.fromisoformat(c['start_on']) for c in costs] + [d for d, _ in payments]
    first = min(starts + [today])
    creation = sum(c['amount_cents'] for c in costs if c['kind'] == 'criação')
    maintenance = [c for c in costs if c['kind'] == 'manutenção']
    monthly_cost = sum(monthly_cents(c) for c in maintenance if active_in(c, today))
    maintenance_to_date = costs_between(maintenance, first, today)
    spent = costs_between(costs, first, today)
    profit = received - spent
    monthly_profit = monthly_revenue - monthly_cost
    payback, projected, balance, spent_so_far = None, False, 0, 0
    for m in months(first, today):
        last = min(month_end(m), today)
        month_cost = costs_between(costs, m, last)
        spent_so_far += month_cost
        balance += sum(a for d, a in payments if m <= d <= last) - month_cost
        if payback is None and spent_so_far > 0 and balance >= 0:
            payback = m
    if payback is None and spent > 0 and monthly_profit > 0:
        payback = installment_day(month_start(today), -(profit // monthly_profit))  # ceil(-profit / lucro mensal)
        projected = True
    return {'creation': creation, 'monthly_cost': monthly_cost, 'maintenance_to_date': maintenance_to_date,
            'spent': spent, 'received': received, 'profit': profit, 'monthly_revenue': monthly_revenue,
            'monthly_profit': monthly_profit, 'margin': round(profit * 100 / received, 1) if received else None,
            'payback': payback, 'payback_projected': projected}
