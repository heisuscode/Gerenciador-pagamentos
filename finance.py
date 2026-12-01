from calendar import monthrange
from datetime import date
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
