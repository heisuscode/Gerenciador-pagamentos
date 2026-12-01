import csv
import io
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from xml.sax.saxutils import escape
from datetime import date, timedelta
from calendar import monthrange
from decimal import Decimal, InvalidOperation
from functools import wraps
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit

from flask import Flask, abort, flash, g, redirect, render_template, request, send_file, session, url_for
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
from pypdf import PdfReader
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash
from finance import active_in, costs_between, entry, installment_day, interest, money, month_end, month_start, monthly_cents, project_summary

ROOT = Path(__file__).resolve().parent
DEFAULT_DB = str(ROOT / 'instance' / 'gestao.sqlite3')
app = Flask(__name__)
app.config.update(SECRET_KEY=os.environ.get('HEISUS_SECRET'), DATABASE=os.environ.get('HEISUS_DB', DEFAULT_DB), SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE='Strict', SESSION_COOKIE_SECURE=os.environ.get('HEISUS_HTTPS') == '1', MAX_CONTENT_LENGTH=2 * 1024 * 1024)
DUMMY_PASSWORD_HASH = generate_password_hash(secrets.token_urlsafe(32))

def db():
    if 'db' not in g:
        g.db = sqlite3.connect(app.config['DATABASE'])
        g.db.row_factory = sqlite3.Row
        g.db.execute('PRAGMA foreign_keys=ON')
    return g.db

@app.teardown_appcontext
def close_db(_error):
    connection = g.pop('db', None)
    if connection is not None:
        connection.close()

def init_db():
    Path(app.config['DATABASE']).parent.mkdir(parents=True, exist_ok=True)
    db().executescript((ROOT / 'schema.sql').read_text(encoding='utf-8'))
    db().execute('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY)')
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('001_plans_cancellations',)).fetchone():
        migration = (ROOT / 'migrations' / '001_plans_cancellations.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('001_plans_cancellations');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('002_project_plan_snapshot',)).fetchone():
        migration = (ROOT / 'migrations' / '002_project_plan_snapshot.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('002_project_plan_snapshot');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('003_auth_security',)).fetchone():
        migration = (ROOT / 'migrations' / '003_auth_security.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('003_auth_security');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('004_contract_signatures',)).fetchone():
        migration = (ROOT / 'migrations' / '004_contract_signatures.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('004_contract_signatures');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('005_interest_settings',)).fetchone():
        migration = (ROOT / 'migrations' / '005_interest_settings.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('005_interest_settings');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('006_alert_settings',)).fetchone():
        migration = (ROOT / 'migrations' / '006_alert_settings.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('006_alert_settings');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('007_stage_approval',)).fetchone():
        migration = (ROOT / 'migrations' / '007_stage_approval.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('007_stage_approval');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('008_payment_voids',)).fetchone():
        migration = (ROOT / 'migrations' / '008_payment_voids.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('008_payment_voids');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('009_existing_projects',)).fetchone():
        migration = (ROOT / 'migrations' / '009_existing_projects.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('009_existing_projects');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('010_project_hosting',)).fetchone():
        migration = (ROOT / 'migrations' / '010_project_hosting.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('010_project_hosting');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('011_clients_diagnostics',)).fetchone():
        migration = (ROOT / 'migrations' / '011_clients_diagnostics.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('011_clients_diagnostics');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('012_company_settings',)).fetchone():
        migration = (ROOT / 'migrations' / '012_company_settings.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('012_company_settings');\nCOMMIT;")
    if not db().execute('SELECT 1 FROM schema_migrations WHERE version=?', ('013_project_costs',)).fetchone():
        migration = (ROOT / 'migrations' / '013_project_costs.sql').read_text(encoding='utf-8')
        db().executescript('BEGIN IMMEDIATE;\n' + migration + "\nINSERT INTO schema_migrations(version) VALUES ('013_project_costs');\nCOMMIT;")
    db().commit()

def csrf():
    return session.setdefault('csrf', secrets.token_urlsafe(32))

app.jinja_env.globals['csrf'] = csrf
app.jinja_env.filters['monthly'] = lambda cost: monthly_cents(cost)
def brl_short(cents):
    v = (cents or 0) / 100
    if abs(v) >= 1000: return ('R$ %.1f mil' % (v / 1000)).replace('.', ',')
    return 'R$ %d' % round(v)
app.jinja_env.filters['brl_short'] = brl_short
app.jinja_env.filters['brl'] = lambda cents: f'R$ {int(cents or 0)/100:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')

@app.before_request
def security():
    if not app.config['SECRET_KEY'] or (not app.config.get('TESTING') and len(app.config['SECRET_KEY']) < 32):
        abort(503, 'Configure HEISUS_SECRET com pelo menos 32 caracteres antes de iniciar.')
    if request.method == 'POST':
        if not secrets.compare_digest(session.get('csrf', ''), request.form.get('csrf', '')) or not session.get('csrf'):
            abort(403)
    g.user = None
    if session.get('user_id'):
        g.user = db().execute('SELECT id,email,role,active,session_version FROM users WHERE id=?', (session['user_id'],)).fetchone()
        if not g.user or not g.user['active'] or session.get('session_version') != g.user['session_version']:
            session.clear()
            g.user = None
    if request.endpoint not in ('login', 'static') and not g.user:
        return redirect(url_for('login'))

@app.after_request
def headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Content-Security-Policy'] = "default-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'"
    return response

def cents(raw):
    try:
        value = money(raw.replace(',', '.'))
        if not value.is_finite() or value < 0 or value > Decimal('100000000'):
            raise ValueError()
        return int(value * 100)
    except (InvalidOperation, ValueError, AttributeError):
        abort(400, 'Valor inválido')

def daily_rate(raw):
    try:
        value = Decimal(raw.strip().replace(',', '.'))
        if not value.is_finite() or value < 0 or value > 100 or value.as_tuple().exponent < -4:
            raise ValueError()
        return value
    except (InvalidOperation, ValueError, AttributeError):
        abort(400, 'Taxa inválida')

def current_daily_rate():
    return daily_rate(db().execute('SELECT daily_rate_pct FROM finance_settings WHERE id=1').fetchone()[0])


def iso(value):
    try:
        return date.fromisoformat(value).isoformat()
    except (ValueError, TypeError):
        abort(400, 'Data inválida')

def row(sql, args=()):
    result = db().execute(sql, args).fetchone()
    if result is None:
        abort(404)
    return result

def audit(event, details=''):
    db().execute('INSERT INTO audit(event,details) VALUES (?,?)', (event, details))

def admin_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not g.user or g.user['role'] != 'admin':
            abort(403)
        return view(*args, **kwargs)
    return wrapped

@app.route('/configuracoes/juros', methods=['GET', 'POST'])
@admin_required
def interest_settings():
    if request.method == 'POST':
        rate = daily_rate(request.form.get('daily_rate_pct', ''))
        reason = request.form.get('reason', '').strip()
        if not reason: abort(400, 'Motivo obrigatório')
        db().execute('BEGIN IMMEDIATE')
        old_rate = str(current_daily_rate())
        db().execute('UPDATE finance_settings SET daily_rate_pct=? WHERE id=1', (str(rate),))
        audit('taxa de juros alterada', json.dumps({'usuario_id': g.user['id'], 'anterior': old_rate, 'nova': str(rate), 'motivo': reason}, ensure_ascii=False))
        db().commit()
        return redirect(url_for('interest_settings'))
    history = db().execute("SELECT details,created_at FROM audit WHERE event='taxa de juros alterada' ORDER BY id DESC").fetchall()
    return render_template('interest_settings.html', rate=current_daily_rate(), history=history)

@app.route('/configuracoes/alertas', methods=['GET', 'POST'])
@admin_required
def alert_settings():
    if request.method == 'POST':
        raw = request.form.get('advance_days', '')
        reason = request.form.get('reason', '').strip()
        if not raw.isascii() or not raw.isdigit() or len(raw) > 2 or int(raw) > 90 or not reason:
            abort(400, 'Antecedência ou motivo inválido')
        db().execute('BEGIN IMMEDIATE')
        old = db().execute('SELECT advance_days FROM alert_settings WHERE id=1').fetchone()[0]
        db().execute('UPDATE alert_settings SET advance_days=? WHERE id=1', (int(raw),))
        audit('antecedência de alertas alterada', json.dumps({'usuario_id': g.user['id'], 'anterior': old, 'nova': int(raw), 'motivo': reason}, ensure_ascii=False))
        db().commit()
        return redirect(url_for('alert_settings'))
    days = db().execute('SELECT advance_days FROM alert_settings WHERE id=1').fetchone()[0]
    return render_template('alert_settings.html', days=days)


def login_bucket(kind, value):
    secret = str(app.config['SECRET_KEY']).encode('utf-8')
    digest = hmac.new(secret, (kind + ':' + value).encode('utf-8'), hashlib.sha256).hexdigest()
    return kind + ':' + digest

def auth_limit_locked(buckets, now):
    db().execute('DELETE FROM login_limits WHERE expires_at<=? AND locked_until<=?', (now, now))
    return db().execute('SELECT 1 FROM login_limits WHERE bucket IN (?,?) AND locked_until>?', (*buckets, now)).fetchone() is not None

def auth_limit_failure(buckets, now):
    for bucket in buckets:
        db().execute('INSERT INTO login_limits(bucket,failures,expires_at,locked_until) VALUES (?,1,?,0) ON CONFLICT(bucket) DO UPDATE SET failures=failures+1,locked_until=CASE WHEN failures+1>=5 THEN ? ELSE locked_until END', (bucket, now+900, now+900))

@app.route('/login', methods=['GET','POST'])
def login():
    if request.method == 'POST':
        email = request.form.get('email', '').strip().lower()[:254]
        password = request.form.get('password', '')
        now = int(time.time())
        buckets = (login_bucket('conta', email), login_bucket('origem', request.remote_addr or 'desconhecida'))
        db().execute('BEGIN IMMEDIATE')
        if auth_limit_locked(buckets, now):
            db().commit()
            flash('Muitas tentativas. Aguarde 15 minutos e tente novamente.')
            return render_template('login.html'), 429
        user = db().execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
        valid = check_password_hash(user['password_hash'] if user else DUMMY_PASSWORD_HASH, password[:1024]) and len(password) <= 1024
        if user and user['active'] and valid:
            db().executemany('DELETE FROM login_limits WHERE bucket=?', [(bucket,) for bucket in buckets])
            audit('login realizado', json.dumps({'usuario_id': user['id']}))
            db().commit()
            session.clear()
            session['user_id'] = user['id']
            session['session_version'] = user['session_version']
            return redirect(url_for('dashboard'))
        auth_limit_failure(buckets, now)
        audit('login recusado', '{}')
        db().commit()
        flash('E-mail ou senha inválidos.')
    return render_template('login.html')

@app.post('/logout')
def logout():
    session.clear()
    return redirect(url_for('login'))

@app.route('/minha-senha', methods=['GET', 'POST'])
def change_password():
    if request.method == 'POST':
        current = request.form.get('current_password', '')
        new = request.form.get('new_password', '')
        confirmation = request.form.get('password_confirm', '')
        now = int(time.time())
        buckets = (login_bucket('conta', g.user['email']), login_bucket('origem', request.remote_addr or 'desconhecida'))
        db().execute('BEGIN IMMEDIATE')
        item = row('SELECT * FROM users WHERE id=?', (g.user['id'],))
        if not item['active'] or session.get('session_version') != item['session_version']:
            db().rollback()
            session.clear()
            return redirect(url_for('login'))
        if auth_limit_locked(buckets, now):
            db().commit()
            flash('Muitas tentativas. Aguarde 15 minutos e tente novamente.')
            return render_template('change_password.html'), 429
        if len(current) > 1024 or not check_password_hash(item['password_hash'], current):
            auth_limit_failure(buckets, now)
            audit('troca de senha recusada', json.dumps({'usuario_id': item['id']}))
            db().commit()
            flash('Não foi possível confirmar a senha atual.')
            return render_template('change_password.html'), 400
        if len(new) < 12 or len(new) > 1024 or new != confirmation or new == current:
            db().rollback()
            flash('Informe uma nova senha diferente, com 12 a 1024 caracteres, e confirme-a.')
            return render_template('change_password.html'), 400
        db().execute('UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?', (generate_password_hash(new), item['id']))
        db().executemany('DELETE FROM login_limits WHERE bucket=?', [(bucket,) for bucket in buckets])
        audit('senha alterada', json.dumps({'usuario_id': item['id']}))
        db().commit()
        session.clear()
        flash('Senha alterada. Entre novamente em todos os dispositivos.')
        return redirect(url_for('login'))
    return render_template('change_password.html')

@app.route('/usuarios', methods=['GET', 'POST'])
@admin_required
def users():
    if request.method == 'POST':
        email = request.form.get('email', '').strip().lower()
        password = request.form.get('password', '')
        role = request.form.get('role', '')
        if len(email) > 254 or email.count('@') != 1 or any(ch.isspace() for ch in email) or not all(email.split('@')) or role not in ('admin', 'membro') or len(password) < 12 or len(password) > 1024 or password != request.form.get('password_confirm', ''):
            abort(400, 'Dados inválidos')
        try:
            cur = db().execute('INSERT INTO users(email,password_hash,role) VALUES (?,?,?)', (email, generate_password_hash(password), role))
            audit('usuário criado', json.dumps({'usuario_id': cur.lastrowid, 'administrador_id': g.user['id'], 'perfil': role}, ensure_ascii=False))
            db().commit()
        except sqlite3.IntegrityError:
            db().rollback()
            abort(409, 'Usuário já cadastrado')
        return redirect(url_for('users'))
    return render_template('users.html', users=db().execute('SELECT id,email,role,active FROM users ORDER BY email').fetchall())

@app.post('/usuarios/<int:user_id>/situacao')
@admin_required
def user_status(user_id):
    state = request.form.get('active')
    reason = request.form.get('reason', '').strip()
    if state not in ('0', '1') or not reason or request.form.get('confirm') != 'sim':
        abort(400, 'Confirmação e motivo obrigatórios')
    db().execute('BEGIN IMMEDIATE')
    item = row('SELECT id,email,role,active FROM users WHERE id=?', (user_id,))
    if int(state) == item['active']:
        abort(409, 'Situação já definida')
    if state == '0' and item['role'] == 'admin' and db().execute("SELECT count(*) FROM users WHERE role='admin' AND active=1").fetchone()[0] <= 1:
        abort(409, 'O último administrador ativo não pode ser desativado')
    db().execute('UPDATE users SET active=?,session_version=session_version+1 WHERE id=?', (int(state), user_id))
    audit('usuário alterado', json.dumps({'usuario_id': user_id, 'administrador_id': g.user['id'], 'ativo': int(state)}, ensure_ascii=False))
    db().commit()
    return redirect(url_for('users'))

COMPANY_FIELDS = {'name': 'Nome ou razão social', 'document': 'CPF/CNPJ', 'responsible': 'Responsável', 'address': 'Endereço', 'city_forum': 'Cidade/foro', 'email': 'E-mail', 'phone': 'WhatsApp/telefone', 'website': 'Site', 'payment_instructions': 'Instruções de pagamento'}

@app.route('/configuracoes/empresa', methods=['GET', 'POST'])
@admin_required
def company_settings():
    company = row('SELECT * FROM company_settings WHERE id=1')
    if request.method == 'POST':
        values = {k: request.form.get(k, '').strip() for k in COMPANY_FIELDS}
        for key, value in values.items():
            limit = 2000 if key == 'payment_instructions' else 1000 if key == 'address' else 254
            if len(value) > limit or any(ord(ch) < 32 and ch not in '\n\r\t' for ch in value): abort(400, 'Campo inválido ou muito longo')
        if values['email'] and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', values['email']): abort(400, 'E-mail inválido')
        values['phone'] = checked_phone(values['phone'])
        values['website'] = checked_url(values['website'])
        if values['website'] and urlsplit(values['website']).scheme != 'https': abort(400, 'Site deve usar HTTPS')
        db().execute('BEGIN IMMEDIATE')
        actor = db().execute("SELECT id FROM users WHERE id=? AND active=1 AND role='admin' AND session_version=?", (g.user['id'], session.get('session_version'))).fetchone()
        if not actor: abort(403)
        old = row('SELECT * FROM company_settings WHERE id=1')
        changed = [k for k in COMPANY_FIELDS if old[k] != values[k]]
        db().execute('UPDATE company_settings SET ' + ','.join(k+'=:'+k for k in COMPANY_FIELDS) + ' WHERE id=1', values)
        if changed: audit('configuração da empresa alterada', json.dumps({'usuario_id': actor['id'], 'campos': changed}, ensure_ascii=False))
        db().commit()
        return redirect(url_for('company_settings'))
    return render_template('company_settings.html', company=company, fields=COMPANY_FIELDS)

PERIODS = {'mes': 'Mês atual', '3m': 'Últimos 3 meses', '6m': 'Últimos 6 meses', '12m': 'Últimos 12 meses', 'ano': 'Este ano', 'personalizado': 'Personalizado'}

def dashboard_period(args, today):
    """Período escolhido e o período anterior de mesmo tamanho, para a variação dos KPIs."""
    key = args.get('periodo', 'mes')
    if key not in PERIODS: abort(400, 'Período inválido')
    if key == 'personalizado':
        start, end = date.fromisoformat(iso(args.get('inicio', ''))), date.fromisoformat(iso(args.get('fim', '')))
        if start > end: abort(400, 'Período inválido')
        days = (end - start).days + 1
        return key, start, end, start - timedelta(days=days), start - timedelta(days=1)
    if key == 'ano':
        return key, date(today.year, 1, 1), date(today.year, 12, 31), date(today.year - 1, 1, 1), date(today.year - 1, 12, 31)
    n = {'mes': 1, '3m': 3, '6m': 6, '12m': 12}[key]
    start = installment_day(month_start(today), -(n - 1))
    return key, start, month_end(today), installment_day(start, -n), start - timedelta(days=1)

def revenue_between(start, end):
    return db().execute('SELECT coalesce(sum(principal_cents+interest_cents),0) FROM active_payments WHERE paid_on>=? AND paid_on<=?', (start.isoformat(), end.isoformat())).fetchone()[0]

def mrr_at(projects, terms, d):
    """Soma das mensalidades vigentes em `d` dos aluguéis entregues até `d` e não cancelados (situação atual)."""
    total = 0
    for p in projects:
        if p['model'] == 'aluguel' and p['delivered'] and p['delivered'] <= d.isoformat() and p['status'] != 'cancelado':
            monthly = p['monthly_cents']
            for t in terms:
                if t['project_id'] == p['id'] and t['effective_on'] <= d.isoformat(): monthly = t['monthly_cents']
            total += monthly
    return total

def delta(current, previous):
    return None if not previous else round((current - previous) * 100 / abs(previous), 1)

def bar_geometry(months, width=720, height=220, left=64, bottom=26):
    """Barras agrupadas (receita, custos, lucro) num único eixo em R$; lucro negativo desce do zero."""
    values = [v for m in months for v in (m['revenue'], m['costs'], m['profit'])]
    top, low = max(values + [1]), min(values + [0])
    span = top - low
    plot_h, plot_w = height - bottom - 8, width - left - 8
    y = lambda v: 8 + (top - v) * plot_h / span
    slot = plot_w / len(months)
    bar = max(3, slot / 4 - 2)
    bars = []
    for i, m in enumerate(months):
        for j, (key, label) in enumerate((('revenue', 'Receita'), ('costs', 'Custos'), ('profit', 'Lucro'))):
            v = m[key]
            y0, y1 = sorted((y(0), y(v)))
            bars.append({'x': round(left + i * slot + slot / 2 - 1.5 * bar - 2 + j * (bar + 2), 1), 'y': round(y0, 1), 'w': round(bar, 1), 'h': round(max(1, y1 - y0), 1), 'cls': key, 'title': f"{label} {m['label']}: " + app.jinja_env.filters['brl'](v)})
    ticks = [{'y': round(y(low + span * k / 4), 1), 'value': low + span * k / 4} for k in range(5)]
    labels = [{'x': round(left + i * slot + slot / 2, 1), 'text': m['short']} for i, m in enumerate(months)]
    return {'w': width, 'h': height, 'left': left, 'zero': round(y(0), 1), 'bars': bars, 'ticks': ticks, 'labels': labels}

def line_geometry(points, width=720, height=160, left=64, bottom=26):
    top = max([p['value'] for p in points] + [1])
    plot_h, plot_w = height - bottom - 12, width - left - 12
    step = plot_w / max(1, len(points) - 1)
    pts = [{'x': round(left + i * step, 1), 'y': round(12 + (top - p['value']) * plot_h / top, 1), **p} for i, p in enumerate(points)]
    return {'w': width, 'h': height, 'left': left, 'points': pts, 'path': ' '.join(f"{q['x']},{q['y']}" for q in pts), 'ticks': [{'y': round(12 + plot_h * (1 - k / 2), 1), 'value': top * k / 2} for k in range(3)], 'base': height - bottom}

@app.get('/')
def dashboard():
    data = dashboard_data()
    today = date.today()
    key, start, end, prev_start, prev_end = dashboard_period(request.args, today)
    costs, projects = data['all_costs'], data['projects']
    terms = db().execute('SELECT project_id, effective_on, monthly_cents FROM rental_term_changes ORDER BY effective_on, id').fetchall()
    revenue, prev_revenue = revenue_between(start, end), revenue_between(prev_start, prev_end)
    spent, prev_spent = costs_between(costs, start, end), costs_between(costs, prev_start, prev_end)
    profit, prev_profit = revenue - spent, prev_revenue - prev_spent
    margin = round(profit * 100 / revenue, 1) if revenue else None
    prev_margin = round(prev_profit * 100 / prev_revenue, 1) if prev_revenue else None
    upto = min(end, today)
    mrr, prev_mrr = mrr_at(projects, terms, upto), mrr_at(projects, terms, prev_end)
    upkeep = sum(monthly_cents(c) for c in costs if c['kind'] == 'manutenção' and active_in(c, upto))
    prev_upkeep = sum(monthly_cents(c) for c in costs if c['kind'] == 'manutenção' and active_in(c, prev_end))
    kpis = [
        {'label': 'Faturamento', 'hint': 'recebido no período', 'value': revenue, 'delta': delta(revenue, prev_revenue), 'good_up': True, 'url': url_for('reports', start=start.isoformat(), end=end.isoformat()) + '#recebimentos'},
        {'label': 'Lucro', 'hint': 'faturamento − custos', 'value': profit, 'delta': delta(profit, prev_profit), 'good_up': True, 'signed': True, 'url': url_for('reports', start=start.isoformat(), end=end.isoformat()) + '#custos'},
        {'label': 'Margem', 'hint': 'lucro ÷ faturamento', 'pct': margin, 'delta': None if margin is None or prev_margin is None else round(margin - prev_margin, 1), 'pp': True, 'good_up': True, 'url': url_for('reports', start=start.isoformat(), end=end.isoformat())},
        {'label': 'Custos', 'hint': 'criação + manutenção no período', 'value': spent, 'delta': delta(spent, prev_spent), 'good_up': False, 'url': url_for('reports', start=start.isoformat(), end=end.isoformat()) + '#custos'},
        {'label': 'Receita recorrente (MRR)', 'hint': 'mensalidades dos aluguéis ativos', 'value': mrr, 'delta': delta(mrr, prev_mrr), 'good_up': True, 'url': url_for('dashboard_list', group='alugueis')},
        {'label': 'Custo mensal de manutenção', 'hint': 'todos os projetos, hoje', 'value': upkeep, 'delta': delta(upkeep, prev_upkeep), 'good_up': False, 'url': url_for('dashboard_list', group='custo-maior')},
    ]
    months_series = []
    for i in range(-11, 1):
        m = installment_day(month_start(today), i)
        rev, cst = revenue_between(m, month_end(m)), costs_between(costs, m, month_end(m))
        months_series.append({'label': m.strftime('%m/%Y'), 'short': m.strftime('%m/%y'), 'start': m.isoformat(), 'end': month_end(m).isoformat(), 'revenue': rev, 'costs': cst, 'profit': rev - cst, 'mrr': mrr_at(projects, terms, min(month_end(m), today))})
    rng = (start.isoformat(), end.isoformat())
    top_clients = db().execute('SELECT cl.id, cl.name, sum(pay.principal_cents+pay.interest_cents) total FROM active_payments pay JOIN charges c ON c.id=pay.charge_id JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE pay.paid_on>=? AND pay.paid_on<=? GROUP BY cl.id ORDER BY total DESC LIMIT 5', rng).fetchall()
    methods = db().execute('SELECT method, sum(principal_cents+interest_cents) total, count(*) n FROM active_payments WHERE paid_on>=? AND paid_on<=? GROUP BY method ORDER BY total DESC', rng).fetchall()
    ranked = sorted((p for p in projects if data['summaries'][p['id']]['received'] or data['summaries'][p['id']]['spent']), key=lambda p: data['summaries'][p['id']]['profit'], reverse=True)
    counts = {'clientes': data['clients_count'], 'projetos': len(projects), 'desenvolvimento': sum(p['status'] == 'em desenvolvimento' for p in projects), 'entregues': sum(bool(p['delivered']) for p in projects), 'cancelados': sum(p['status'] == 'cancelado' for p in projects), 'alugueis': len(data['groups']['alugueis'][1]), 'vendas': sum(p['model'] == 'venda' for p in projects), 'diagnosticos': len(data['groups']['diagnosticos-pendentes'][1])}
    return render_template('dashboard.html', **data, periods=PERIODS, period=key, p_start=start.isoformat(), p_end=end.isoformat(), prev_label=prev_start.strftime('%d/%m/%Y') + ' a ' + prev_end.strftime('%d/%m/%Y'),
                           kpis=kpis, counts=counts, months_series=months_series, bars=bar_geometry(months_series), mrr_line=line_geometry([{'label': m['label'], 'value': m['mrr']} for m in months_series]),
                           top_clients=top_clients, top_max=max([c['total'] for c in top_clients] + [1]), methods=methods, methods_max=max([m['total'] for m in methods] + [1]),
                           best=ranked[:5], worst=[p for p in reversed(ranked) if data['summaries'][p['id']]['profit'] < 0][:5])

def dashboard_data():
    today = date.today()
    start = today.replace(day=1)
    end = installment_day(start, 1) - timedelta(days=1)
    advance = db().execute('SELECT advance_days FROM alert_settings WHERE id=1').fetchone()[0]
    cutoff = (today + timedelta(days=advance)).isoformat()
    now = today.isoformat()
    charges = db().execute("SELECT c.*,p.name project,cl.name client,c.amount_cents-coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) balance FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE c.cancelled=0 ORDER BY c.due,c.id").fetchall()
    projects = db().execute("SELECT p.*,cl.name client,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly,coalesce((SELECT sum(pay.principal_cents) FROM active_payments pay JOIN charges c ON c.id=pay.charge_id WHERE c.project_id=p.id AND c.kind='entrada' AND c.cancelled=0),0) entry_paid,(SELECT count(*) FROM stages s WHERE s.project_id=p.id AND s.status='concluída') done_stages,(SELECT count(*) FROM stages s WHERE s.project_id=p.id) total_stages,(SELECT count(*) FROM stages s WHERE s.project_id=p.id AND (s.started IS NOT NULL OR s.status!='não iniciada')) started_stages FROM projects p JOIN clients cl ON cl.id=p.client_id ORDER BY p.id DESC", (now,)).fetchall()
    diagnoses = db().execute('SELECT d.*,cl.name client FROM diagnostics d JOIN clients cl ON cl.id=d.client_id ORDER BY d.id DESC').fetchall()
    clients = db().execute('SELECT * FROM clients WHERE active=1 ORDER BY name').fetchall()
    contracts = db().execute("SELECT c.id,c.version,c.status,p.name project,cl.name client FROM contracts c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE c.status IN ('enviado','aguardando assinatura') ORDER BY c.id DESC").fetchall()
    cancellations = db().execute("SELECT x.id,x.status,x.desired_date,p.name project,p.id project_id FROM cancellations x JOIN projects p ON p.id=x.project_id WHERE x.status!='encerrado' ORDER BY x.desired_date").fetchall()
    payments = db().execute('SELECT pay.paid_on,pay.method,pay.principal_cents,pay.interest_cents,c.id charge_id,c.kind,p.name project,cl.name client FROM active_payments pay JOIN charges c ON c.id=pay.charge_id JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id ORDER BY pay.paid_on DESC,pay.id DESC LIMIT 5').fetchall()
    received = db().execute('SELECT coalesce(sum(principal_cents+interest_cents),0) FROM active_payments WHERE paid_on>=? AND paid_on<=?', (start.isoformat(),end.isoformat())).fetchone()[0]
    open_charges = [c for c in charges if c['balance'] > 0]
    def charge_item(c):
        return {'label': c['client'] + ' · ' + c['project'] + ' · ' + c['kind'], 'detail': c['due'] + ' · ' + app.jinja_env.filters['brl'](c['balance']), 'url': url_for('charge', charge_id=c['id']), 'whatsapp_url': url_for('charge_whatsapp', charge_id=c['id'])}
    def project_item(p):
        return {'label': p['client'] + ' · ' + p['name'], 'detail': p['status'] + ' · etapas concluídas: ' + str(p['done_stages']) + '/' + str(p['total_stages']), 'url': url_for('project', project_id=p['id'])}
    def diagnosis_item(d):
        return {'label': d['client'], 'detail': d['status'], 'url': url_for('edit_diagnostic', diagnostic_id=d['id'])}
    active_rentals = [p for p in projects if p['model']=='aluguel' and p['delivered'] and p['status']!='cancelado']
    all_costs = db().execute('SELECT * FROM project_costs WHERE deleted=0').fetchall()
    pays = db().execute('SELECT c.project_id, pay.paid_on, pay.principal_cents+pay.interest_cents amount FROM active_payments pay JOIN charges c ON c.id=pay.charge_id').fetchall()
    summaries = {}
    for p in projects:
        monthly = p['effective_monthly'] if p['model'] == 'aluguel' and p['delivered'] and p['status'] != 'cancelado' else 0
        summaries[p['id']] = project_summary([c for c in all_costs if c['project_id'] == p['id']], [(date.fromisoformat(x['paid_on']), x['amount']) for x in pays if x['project_id'] == p['id']], monthly, today)
    def profit_item(p):
        sm = summaries[p['id']]
        return {'label': p['client'] + ' · ' + p['name'], 'detail': 'lucro ' + app.jinja_env.filters['brl'](sm['profit']) + (' · margem ' + str(sm['margin']) + '%' if sm['margin'] is not None else ''), 'url': url_for('project', project_id=p['id']) + '#custos'}
    entry_paid = [p for p in projects if p['entry_cents'] > 0 and p['entry_paid'] >= p['entry_cents']]
    upcoming = [c for c in open_charges if now <= c['due'] <= cutoff]
    overdue = [c for c in open_charges if c['due'] < now]
    pending_diagnoses = [d for d in diagnoses if d['status'] in ('pendente','em análise')]
    done_diagnoses = [d for d in diagnoses if d['realized'] == 1]
    groups = {
        'clientes': ('Clientes ativos', [{'label': c['name'], 'detail': c['company'] or '', 'url': url_for('edit_client', client_id=c['id'])} for c in clients]),
        'projetos': ('Todos os projetos', [project_item(p) for p in projects]),
        'desenvolvimento': ('Projetos em desenvolvimento', [project_item(p) for p in projects if p['status']=='em desenvolvimento']),
        'entregues': ('Projetos entregues', [project_item(p) for p in projects if p['delivered']]),
        'alugueis': ('Aluguéis entregues não cancelados', [project_item(p) for p in active_rentals]),
        'vendas': ('Projetos de venda cadastrados', [project_item(p) for p in projects if p['model']=='venda']),
        'entradas-pagas': ('Entradas acordadas pagas', [project_item(p) for p in entry_paid]),
        'diagnosticos-pendentes': ('Diagnósticos pendentes ou em análise', [diagnosis_item(d) for d in pending_diagnoses]),
        'diagnosticos-realizados': ('Diagnósticos marcados como realizados', [diagnosis_item(d) for d in done_diagnoses]),
        'pendentes': ('Cobranças em aberto', [charge_item(c) for c in open_charges]),
        'proximas': ('Cobranças próximas do vencimento', [charge_item(c) for c in upcoming]),
        'atrasadas': ('Cobranças atrasadas', [charge_item(c) for c in overdue]),
        'mensalidades-atrasadas': ('Mensalidades atrasadas', [charge_item(c) for c in overdue if c['kind']=='mensalidade']),
        'entrada-pendente': ('Entradas pendentes', [charge_item(c) for c in open_charges if c['kind']=='entrada']),
        'entrada-aguarda-inicio': ('Entrada paga sem etapa iniciada', [project_item(p) for p in entry_paid if not p['delivered'] and p['status']!='cancelado' and p['started_stages']==0]),
        'restante-pendente': ('Restante em aberto em projeto entregue', [charge_item(c) for c in open_charges if c['kind']=='restante' and any(p['id']==c['project_id'] and p['delivered'] for p in projects)]),
        'entregas-proximas': ('Entregas previstas próximas ou atrasadas', [project_item(p) | {'detail': 'Previsão: ' + p['expected']} for p in projects if p['expected'] and p['expected']<=cutoff and not p['delivered'] and p['status']!='cancelado']),
        'renovacoes-dominio': ('Renovações de domínio próximas ou atrasadas', [project_item(p) | {'detail': p['domain_name'] + ' · renovação: ' + p['domain_renewal'] + (' · atrasada' if p['domain_renewal'] < now else ' · próxima')} for p in sorted(projects, key=lambda p: p['domain_renewal'] or '9999-12-31') if p['domain_name'] and p['domain_renewal'] and p['domain_renewal']<=cutoff and p['status']!='cancelado']),
        'renovacoes-hospedagem': ('Renovações de hospedagem próximas ou atrasadas', [project_item(p) | {'detail': p['hosting_provider'] + ' · renovação: ' + p['hosting_renewal'] + (' · atrasada' if p['hosting_renewal'] < now else ' · próxima')} for p in sorted(projects, key=lambda p: p['hosting_renewal'] or '9999-12-31') if p['hosting_provider'] and p['hosting_renewal'] and p['hosting_renewal']<=cutoff and p['status']!='cancelado']),
        'contratos': ('Contratos enviados ou aguardando assinatura', [{'label': c['client'] + ' · ' + c['project'], 'detail': c['status'] + ' · versão ' + str(c['version']), 'url': url_for('contract_detail', contract_id=c['id'])} for c in contracts]),
        'prejuizo': ('Projetos no prejuízo ou com margem baixa', [profit_item(p) for p in projects if p['status'] != 'cancelado' and summaries[p['id']]['spent'] and (summaries[p['id']]['profit'] < 0 or (summaries[p['id']]['margin'] is not None and summaries[p['id']]['margin'] < 20))]),
        'custo-maior': ('Custo mensal maior que a mensalidade', [profit_item(p) | {'detail': 'custo ' + app.jinja_env.filters['brl'](summaries[p['id']]['monthly_cost']) + '/mês · mensalidade ' + app.jinja_env.filters['brl'](summaries[p['id']]['monthly_revenue'])} for p in projects if p['status'] != 'cancelado' and summaries[p['id']]['monthly_cost'] > summaries[p['id']]['monthly_revenue']]),
        'cancelamentos': ('Cancelamentos em aberto', [{'label': c['project'], 'detail': c['status'] + ' · data desejada: ' + c['desired_date'], 'url': url_for('cancellation', project_id=c['project_id'])} for c in cancellations]),
    }
    revenue_months = []
    for offset in range(-5, 1):
        month_start = installment_day(start, offset)
        month_end = installment_day(month_start, 1) - timedelta(days=1)
        total = db().execute('SELECT coalesce(sum(principal_cents+interest_cents),0) FROM active_payments WHERE paid_on>=? AND paid_on<=?', (month_start.isoformat(), month_end.isoformat())).fetchone()[0]
        revenue_months.append({'label': month_start.strftime('%m/%Y'), 'start': month_start.isoformat(), 'end': month_end.isoformat(), 'amount': total})
    return {'projects': projects, 'summaries': summaries, 'all_costs': all_costs, 'clients_count': len(clients), 'groups': groups, 'today': now, 'advance': advance, 'start': start.isoformat(), 'end': end.isoformat(), 'predicted': sum(c['amount_cents'] for c in charges if start.isoformat() <= c['due'] <= end.isoformat()), 'received': received, 'pending': sum(c['balance'] for c in open_charges), 'overdue_total': sum(c['balance'] for c in overdue), 'rental_monthly': sum(p['effective_monthly'] for p in active_rentals), 'payments': payments, 'revenue_months': revenue_months, 'revenue_max': max([m['amount'] for m in revenue_months] + [1])}

@app.get('/painel/<group>')
def dashboard_list(group):
    groups = dashboard_data()['groups']
    if group not in groups: abort(404)
    title, items = groups[group]
    return render_template('dashboard_list.html', title=title, items=items)

@app.context_processor
def nav_counts():
    """Pendências mostradas no menu lateral (somente para quem está logado)."""
    if not g.get('user'): return {}
    today = date.today().isoformat()
    overdue = db().execute("SELECT count(*) FROM charges c WHERE c.cancelled=0 AND c.due<? AND c.amount_cents>coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)", (today,)).fetchone()[0]
    diagnostics = db().execute("SELECT count(*) FROM diagnostics WHERE status IN ('pendente','em análise')").fetchone()[0]
    return {'nav_counts': {'atrasadas': overdue, 'diagnosticos': diagnostics}}

@app.get('/buscar')
def search():
    q = request.args.get('q', '').strip()
    if len(q) > 200: abort(400, 'Busca muito longa')
    results = {}
    if q:
        like = '%' + q.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        def find(sql, columns, args=()):
            cond = ' OR '.join("coalesce(" + col + ",'') LIKE ? ESCAPE '\\'" for col in columns)
            return db().execute(sql.format(cond=cond), (*args, *[like] * len(columns))).fetchall()
        results = {
            'Clientes': [{'label': r['name'], 'detail': ' · '.join(x for x in (r['company'], r['email'], r['whatsapp']) if x), 'url': url_for('edit_client', client_id=r['id'])}
                         for r in find('SELECT * FROM clients WHERE {cond} ORDER BY name LIMIT 20', ('name', 'company', 'email', 'whatsapp', 'phone', 'document'))],
            'Projetos': [{'label': r['name'], 'detail': r['client'] + ' · ' + r['status'], 'url': url_for('project', project_id=r['id'])}
                         for r in find('SELECT p.*, cl.name client FROM projects p JOIN clients cl ON cl.id=p.client_id WHERE {cond} ORDER BY p.name LIMIT 20', ('p.name', 'p.kind', 'p.domain_name', 'cl.name'))],
            'Cobranças': [{'label': r['client'] + ' · ' + r['project'] + ' · ' + r['kind'], 'detail': 'vencimento ' + r['due'] + ' · ' + app.jinja_env.filters['brl'](r['amount_cents']) + (' · cancelada' if r['cancelled'] else ''), 'url': url_for('charge', charge_id=r['id'])}
                          for r in find('SELECT c.*, p.name project, cl.name client FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE {cond} ORDER BY c.due DESC LIMIT 20', ('p.name', 'cl.name', 'c.kind', 'c.due'))],
            'Contratos': [{'label': r['client'] + ' · ' + r['project'] + ' · versão ' + str(r['version']), 'detail': r['status'], 'url': url_for('contract_detail', contract_id=r['id'])}
                          for r in find('SELECT k.*, p.name project, cl.name client FROM contracts k JOIN projects p ON p.id=k.project_id JOIN clients cl ON cl.id=p.client_id WHERE {cond} ORDER BY k.id DESC LIMIT 20', ('p.name', 'cl.name', 'k.status'))],
        }
    return render_template('search.html', q=q, results=results, total=sum(len(v) for v in results.values()))

@app.get('/configuracoes')
@admin_required
def settings():
    return redirect(url_for('company_settings'))

@app.route('/clientes', methods=['GET','POST'])
def clients():
    if request.method == 'POST':
        fields = client_values(request.form)
        cur = db().execute('INSERT INTO clients(name,company,document,phone,email,notes,whatsapp,address,instagram,website,business_area) VALUES (:name,:company,:document,:phone,:email,:notes,:whatsapp,:address,:instagram,:website,:business_area)', fields)
        audit('cliente criado', json.dumps({'id': cur.lastrowid, 'usuario_id': g.user['id']}, ensure_ascii=False)); db().commit()
        return redirect(url_for('clients'))
    search = request.args.get('q','').strip()
    status = request.args.get('status','').strip()
    if len(search) > 200: abort(400, 'Busca muito longa')
    if status not in ('', 'ativo', 'inativo'): abort(400, 'Situação inválida')
    where_parts, args = [], []
    if search:
        q = '%' + search.replace('\\','\\\\').replace('%','\\%').replace('_','\\_') + '%'
        columns = ('name','company','phone','whatsapp','document','email','instagram','website','business_area')
        where_parts.append('(' + ' OR '.join("coalesce(" + col + ",'') LIKE ? ESCAPE '\\'" for col in columns) + ')')
        args.extend([q] * len(columns))
    if status:
        where_parts.append('active=?')
        args.append(1 if status == 'ativo' else 0)
    rows = db().execute('SELECT * FROM clients WHERE ' + (' AND '.join(where_parts) or '1=1') + ' ORDER BY name', args).fetchall()
    return render_template('clients.html', rows=rows)

def checked_phone(value):
    value = value.strip()
    if not value: return ''
    if len(value) > 40 or any(ch not in '0123456789+()- ./' for ch in value): abort(400, 'WhatsApp inválido')
    if '+' in value and (value.count('+') > 1 or not value.startswith('+')): abort(400, 'WhatsApp inválido')
    digits = ''.join(ch for ch in value if ch in '0123456789')
    if not 10 <= len(digits) <= 15: abort(400, 'WhatsApp inválido')
    return value

def client_values(form, previous=None):
    fields = {}
    for key in ('name','company','document','phone','email','notes','whatsapp','address','instagram','website','business_area'):
        fields[key] = form.get(key, (previous[key] or '') if previous else '').strip()
    if not fields['name'] or len(fields['name']) > 200: abort(400, 'Nome obrigatório')
    for key in ('company','document','phone','email','business_area'):
        if len(fields[key]) > 254: abort(400, 'Campo muito longo')
    if len(fields['address']) > 1000 or len(fields['notes']) > 10000: abort(400, 'Campo muito longo')
    if fields['email'] and (len(fields['email']) > 254 or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', fields['email'])): abort(400, 'E-mail inválido')
    fields['whatsapp'] = checked_phone(fields['whatsapp'])
    fields['instagram'] = checked_url(fields['instagram'])
    fields['website'] = checked_url(fields['website'])
    return fields

@app.route('/clientes/<int:client_id>/editar', methods=['GET', 'POST'])
def edit_client(client_id):
    if request.method == 'POST': db().execute('BEGIN IMMEDIATE')
    client = row('SELECT * FROM clients WHERE id=?', (client_id,))
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        fields = client_values(request.form, client)
        if not reason or len(reason) > 2000:
            abort(400, 'Nome e motivo são obrigatórios')
        active = request.form.get('active', str(client['active']))
        if active not in ('0','1'): abort(400, 'Situação inválida')
        fields['active'] = int(active)
        db().execute('UPDATE clients SET name=:name,company=:company,document=:document,phone=:phone,email=:email,notes=:notes,whatsapp=:whatsapp,address=:address,instagram=:instagram,website=:website,business_area=:business_area,active=:active WHERE id=:id', {**fields, 'id': client_id})
        record_change('cliente corrigido', client, reason, fields)
        db().commit()
        return redirect(url_for('clients'))
    history = change_history('cliente corrigido', client_id)
    for entry in history:
        entry.setdefault('usuario_id', 'não registrado')
        entry.setdefault('anterior', {})
        entry.setdefault('novo', {})
    projects = db().execute('SELECT id,name,status FROM projects WHERE client_id=? ORDER BY id DESC', (client_id,)).fetchall()
    diagnostics_list = db().execute('SELECT id,status,realized FROM diagnostics WHERE client_id=? ORDER BY id DESC', (client_id,)).fetchall()
    charges = db().execute('SELECT c.id,c.kind,c.due,c.amount_cents,c.cancelled,p.name project,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c JOIN projects p ON p.id=c.project_id WHERE p.client_id=? ORDER BY c.due DESC', (client_id,)).fetchall()
    contracts = db().execute('SELECT c.id,c.version,c.status,p.name project FROM contracts c JOIN projects p ON p.id=c.project_id WHERE p.client_id=? ORDER BY c.id DESC', (client_id,)).fetchall()
    return render_template('edit_client.html', client=client, history=history, projects=projects, diagnostics_list=diagnostics_list, charges=charges, contracts=contracts)

@app.route('/clientes/<int:client_id>/whatsapp', methods=['GET','POST'])
def client_whatsapp(client_id):
    client = row('SELECT id,name,phone,whatsapp FROM clients WHERE id=?', (client_id,))
    number = client['whatsapp'] or client['phone'] or ''
    message = 'Olá, ' + client['name'] + '!'
    link = None
    if request.method == 'POST':
        number = checked_phone(request.form.get('number', ''))
        digits = ''.join(ch for ch in number if ch in '0123456789')
        message = request.form.get('message', '').strip()
        if not 12 <= len(digits) <= 15 or digits.startswith('0') or not message or len(message) > 2000 or any(ord(ch) < 32 and ch not in '\r\n\t' for ch in message):
            abort(400, 'Informe número internacional sem zeros à esquerda e mensagem válida')
        link = 'https://wa.me/' + digits + '?' + urlencode({'text': message}, quote_via=quote)
    return render_template('client_whatsapp.html', client=client, number=number, message=message, link=link)

@app.route('/diagnosticos', methods=['GET','POST'])
def diagnostics():
    if request.method == 'POST':
        client_id = request.form.get('client_id', type=int)
        if not client_id: abort(400, 'Cliente obrigatório')
        client_row = row('SELECT id,active FROM clients WHERE id=?', (client_id,))
        if not client_row['active']: abort(400, 'Cliente arquivado')
        fields = diagnostic_values(request.form)
        cur = db().execute('INSERT INTO diagnostics(client_id,status,realized,requested,completed,mobile,speed,google_presence,contact,positives,problems,suggestions,link,sent,responsible,whatsapp,analyzed_url) VALUES (:client_id,:status,:realized,:requested,:completed,:mobile,:speed,:google_presence,:contact,:positives,:problems,:suggestions,:link,:sent,:responsible,:whatsapp,:analyzed_url)', {**fields, 'client_id': client_id})
        audit('diagnóstico criado', json.dumps({'id': cur.lastrowid, 'cliente_id': client_id, 'usuario_id': g.user['id']}, ensure_ascii=False)); db().commit(); return redirect(url_for('diagnostics'))
    status = request.args.get('status', '')
    realized = request.args.get('realized', '')
    search = request.args.get('q', '').strip()
    if status and status not in ('não solicitado','pendente','em análise','concluído','enviado'): abort(400)
    if realized not in ('','sim','não') or len(search) > 200: abort(400)
    where, args = [], []
    if status: where.append('d.status=?'); args.append(status)
    if realized: where.append('d.realized=?'); args.append(int(realized == 'sim'))
    if search:
        q = '%' + search.replace('\\','\\\\').replace('%','\\%').replace('_','\\_') + '%'
        search_cols = ('c.name','c.company','d.responsible','d.whatsapp','d.analyzed_url','d.link')
        where.append('(' + ' OR '.join("coalesce(" + col + ",'') LIKE ? ESCAPE '\\'" for col in search_cols) + ')')
        args.extend([q] * len(search_cols))
    rows = db().execute('SELECT d.*,c.name,c.company FROM diagnostics d JOIN clients c ON c.id=d.client_id WHERE ' + (' AND '.join(where) or '1=1') + ' ORDER BY d.id DESC', args).fetchall()
    return render_template('diagnostics.html', clients=db().execute('SELECT * FROM clients WHERE active=1 ORDER BY name').fetchall(), rows=rows)

def diagnostic_values(form, previous=None):
    def field(key): return form.get(key, (previous[key] or '') if previous else '').strip()
    status = field('status') or ('pendente' if previous is None else '')
    realized = form.get('realized', 'sim' if previous and previous['realized'] else 'não')
    if status not in ('não solicitado','pendente','em análise','concluído','enviado') or realized not in ('sim','não'): abort(400, 'Dados inválidos')
    values = {'status': status, 'realized': int(realized == 'sim')}
    for key in ('requested','completed','sent'):
        value = field(key)
        values[key] = iso(value) if value else None
    for earlier, later in (('requested','completed'), ('requested','sent'), ('completed','sent')):
        if values[earlier] and values[later] and values[earlier] > values[later]: abort(400, 'Datas de diagnóstico inconsistentes')
    for key in ('mobile','speed','google_presence','contact','positives','problems','suggestions','responsible'):
        values[key] = field(key)
        if len(values[key]) > 10000: abort(400, 'Campo muito longo')
    if len(values['responsible']) > 200: abort(400, 'Campo muito longo')
    values['whatsapp'] = checked_phone(field('whatsapp'))
    values['link'] = checked_url(field('link'))
    values['analyzed_url'] = checked_url(field('analyzed_url'))
    return values

def checked_url(value):
    value = value.strip()
    if value:
        try:
            if len(value)>2048 or any(ch.isspace() or ord(ch)<32 or ord(ch)==127 or ch=='\\' for ch in value): abort(400, 'Link inválido')
            parsed = urlsplit(value)
            if parsed.scheme not in ('http', 'https') or not parsed.hostname or '.' not in parsed.hostname or parsed.hostname.startswith('.') or parsed.hostname.endswith('.') or '@' in parsed.netloc or parsed.username is not None or parsed.password is not None or parsed.port == 0:
                abort(400, 'Link inválido')
        except ValueError:
            abort(400, 'Link inválido')
    return value

def checked_domain(value):
    value = value.strip().rstrip('.')
    if not value: return ''
    try:
        domain = value.encode('idna').decode('ascii').lower()
    except UnicodeError:
        abort(400, 'Domínio inválido')
    labels = domain.split('.')
    if len(domain) > 253 or len(labels) < 2 or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels):
        abort(400, 'Informe apenas um domínio válido, sem protocolo ou caminho')
    return domain

def record_change(kind, item, reason, changes):
    audit(kind, json.dumps({'id': item['id'], 'usuario_id': session['user_id'], 'motivo': reason,
                            'anterior': {key: item[key] for key in changes}, 'novo': changes}, ensure_ascii=False))

def change_history(kind, item_id):
    entries = db().execute('SELECT details,created_at FROM audit WHERE event=? ORDER BY id DESC', (kind,)).fetchall()
    result = []
    for entry in entries:
        try:
            details = json.loads(entry['details'])
            if isinstance(details, dict) and details.get('id') == item_id:
                result.append({'created_at': entry['created_at'], **details})
        except (TypeError, ValueError):
            continue
    return result

@app.route('/planos', methods=['GET', 'POST'])
@admin_required
def plans():
    if request.method == 'POST':
        name = request.form.get('name', '').strip()
        deadline = request.form.get('deadline', '').strip()
        if not name or not deadline:
            abort(400, 'Nome e prazo são obrigatórios')
        values = (name, cents(request.form.get('initial', '')), cents(request.form.get('monthly', '')), deadline, request.form.get('services', '').strip())
        cur = db().execute('INSERT INTO plans(name,initial_cents,monthly_cents,deadline,services) VALUES (?,?,?,?,?)', values)
        audit('plano criado', json.dumps({'id': cur.lastrowid, 'usuario_id': session['user_id']}, ensure_ascii=False))
        db().commit()
        return redirect(url_for('plans'))
    return render_template('plans.html', plans=db().execute('SELECT * FROM plans WHERE deleted=0 ORDER BY id').fetchall())

@app.route('/planos/<int:plan_id>/editar', methods=['GET', 'POST'])
@admin_required
def edit_plan(plan_id):
    item = row('SELECT * FROM plans WHERE id=? AND deleted=0', (plan_id,))
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        name = request.form.get('name', '').strip()
        deadline = request.form.get('deadline', '').strip()
        active = request.form.get('active')
        if not reason or not name or not deadline or active not in ('0', '1'):
            abort(400, 'Dados inválidos')
        changes = {'name': name, 'initial_cents': cents(request.form.get('initial', '')), 'monthly_cents': cents(request.form.get('monthly', '')), 'deadline': deadline, 'services': request.form.get('services', '').strip(), 'active': int(active)}
        db().execute('UPDATE plans SET name=:name,initial_cents=:initial_cents,monthly_cents=:monthly_cents,deadline=:deadline,services=:services,active=:active WHERE id=:id', {**changes, 'id': plan_id})
        record_change('plano alterado', item, reason, changes)
        db().commit()
        return redirect(url_for('edit_plan', plan_id=plan_id))
    return render_template('edit_plan.html', item=item, history=change_history('plano alterado', plan_id))

@app.post('/planos/<int:plan_id>/excluir')
@admin_required
def delete_plan(plan_id):
    item = row('SELECT * FROM plans WHERE id=? AND deleted=0', (plan_id,))
    reason = request.form.get('reason', '').strip()
    if not reason or request.form.get('confirm') != 'sim':
        abort(400, 'Confirmação e motivo obrigatórios')
    db().execute('UPDATE plans SET deleted=1,active=0 WHERE id=?', (plan_id,))
    record_change('plano excluído', item, reason, {'deleted': 1, 'active': 0})
    db().commit()
    return redirect(url_for('plans'))

def cancellation_context(project_id):
    project = row('SELECT p.*,c.name client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?', (project_id,))
    if project['model'] != 'aluguel':
        abort(400, 'Cancelamento disponível somente para aluguel')
    charges = db().execute("SELECT c.*, c.amount_cents-coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) balance FROM charges c WHERE c.project_id=? AND c.kind='mensalidade' AND c.cancelled=0 ORDER BY c.due", (project_id,)).fetchall()
    cancellations = db().execute('SELECT * FROM cancellations WHERE project_id=? ORDER BY id DESC', (project_id,)).fetchall()
    return project, charges, cancellations

@app.route('/projetos/<int:project_id>/cancelamento', methods=['GET', 'POST'])
def cancellation(project_id):
    project, charges, cancellations = cancellation_context(project_id)
    if request.method == 'POST':
        notice = iso(request.form.get('notice_date'))
        desired = iso(request.form.get('desired_date'))
        if desired < notice or not request.form.get('treatment', '').strip():
            abort(400, 'Datas ou tratamento inválidos')
        if any(c['status'] != 'encerrado' for c in cancellations) or project['status'] == 'cancelado':
            abort(409, 'Já existe cancelamento para este projeto')
        try:
            cur = db().execute("INSERT INTO cancellations(project_id,notice_date,desired_date,status,notes,treatment) VALUES (?,?,?,'solicitado',?,?)", (project_id, notice, desired, request.form.get('notes', '').strip(), request.form['treatment'].strip()))
            audit('cancelamento solicitado', json.dumps({'id': cur.lastrowid, 'projeto_id': project_id, 'usuario_id': session['user_id']}, ensure_ascii=False))
            db().commit()
        except sqlite3.IntegrityError:
            db().rollback()
            abort(409, 'Já existe cancelamento em aberto')
        return redirect(url_for('cancellation', project_id=project_id))
    histories = {c['id']: change_history('cancelamento alterado', c['id']) + change_history('cancelamento encerrado', c['id']) for c in cancellations}
    return render_template('cancellation.html', project=project, charges=charges, cancellations=cancellations, histories=histories, date=date, today=date.today().isoformat())

@app.post('/cancelamentos/<int:cancellation_id>/situacao')
def cancellation_status(cancellation_id):
    item = row('SELECT * FROM cancellations WHERE id=?', (cancellation_id,))
    status = request.form.get('status')
    reason = request.form.get('reason', '').strip()
    if not reason or status not in ('solicitado', 'em análise', 'agendado') or item['status'] == 'encerrado':
        abort(400, 'Situação ou motivo inválido')
    db().execute('UPDATE cancellations SET status=? WHERE id=? AND status != ?', (status, cancellation_id, 'encerrado'))
    record_change('cancelamento alterado', item, reason, {'status': status})
    db().commit()
    return redirect(url_for('cancellation', project_id=item['project_id']))

@app.post('/cancelamentos/<int:cancellation_id>/encerrar')
@admin_required
def close_cancellation(cancellation_id):
    item = row('SELECT * FROM cancellations WHERE id=?', (cancellation_id,))
    reason = request.form.get('reason', '').strip()
    effective = iso(request.form.get('effective_date'))
    if not reason or request.form.get('confirm') != 'sim' or effective < item['notice_date'] or effective > date.today().isoformat():
        abort(400, 'Confirmação, motivo ou data inválidos')
    cur = db().execute("UPDATE cancellations SET status='encerrado',effective_date=?,closing_reason=? WHERE id=? AND status!='encerrado'", (effective, reason, cancellation_id))
    if cur.rowcount != 1:
        abort(409, 'Cancelamento já encerrado')
    db().execute("UPDATE projects SET status='cancelado' WHERE id=?", (item['project_id'],))
    record_change('cancelamento encerrado', item, reason, {'status': 'encerrado', 'effective_date': effective, 'closing_reason': reason})
    db().commit()
    return redirect(url_for('cancellation', project_id=item['project_id']))

@app.route('/diagnosticos/<int:diagnostic_id>/editar', methods=['GET', 'POST'])
def edit_diagnostic(diagnostic_id):
    if request.method == 'POST': db().execute('BEGIN IMMEDIATE')
    item = row('SELECT * FROM diagnostics WHERE id=?', (diagnostic_id,))
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        if not reason or len(reason) > 2000: abort(400, 'Motivo obrigatório')
        changes = diagnostic_values(request.form, item)
        db().execute('UPDATE diagnostics SET status=:status,realized=:realized,requested=:requested,completed=:completed,sent=:sent,mobile=:mobile,speed=:speed,google_presence=:google_presence,contact=:contact,positives=:positives,problems=:problems,suggestions=:suggestions,link=:link,responsible=:responsible,whatsapp=:whatsapp,analyzed_url=:analyzed_url WHERE id=:id', {**changes, 'id': diagnostic_id})
        record_change('diagnóstico corrigido', item, reason, changes)
        db().commit()
        return redirect(url_for('edit_diagnostic', diagnostic_id=diagnostic_id))
    client = row('SELECT id,name,company FROM clients WHERE id=?', (item['client_id'],))
    return render_template('edit_diagnostic.html', item=item, client=client, history=change_history('diagnóstico corrigido', diagnostic_id))

@app.route('/projetos', methods=['GET','POST'])
def projects():
    if request.method == 'POST':
        client = request.form.get('client_id', type=int)
        if not client or not db().execute('SELECT 1 FROM clients WHERE id=? AND active=1', (client,)).fetchone(): abort(400, 'Cliente ativo obrigatório')
        name = request.form.get('name','').strip(); model = request.form.get('model')
        if not name or model not in ('aluguel','venda'): abort(400)
        total = cents(request.form['total']); default_entry = int(entry(Decimal(total)/100)[0]*100)
        down = cents(request.form['entry']) if request.form.get('entry','').strip() else default_entry
        if down > total: abort(400)
        due = iso(request.form.get('entry_due'))
        monthly = cents(request.form.get('monthly','0') or '0')
        if model == 'venda' and monthly: abort(400, 'Venda não pode ter mensalidade')
        expected_raw = request.form.get('expected', '').strip()
        expected = iso(expected_raw) if expected_raw else None
        site = checked_url(request.form.get('site', ''))
        repo = checked_url(request.form.get('repo', ''))
        cur = db().execute('INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,expected,site,repo,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', (client,name,request.form.get('description',''),request.form.get('kind',''),model,'aguardando entrada',total,down,monthly,expected,site,repo,request.form.get('notes','')))
        project = cur.lastrowid
        plan_id = request.form.get('plan_id', '').strip()
        if plan_id:
            plan = db().execute('SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0', (plan_id,)).fetchone()
            if not plan:
                abort(400, 'Plano indisponível')
            services = request.form.get('contracted_services', '').strip() or plan['services']
            db().execute('UPDATE projects SET plan_id=?,plan_name=?,plan_initial_cents=?,plan_monthly_cents=?,plan_deadline=?,contracted_services=? WHERE id=?', (plan['id'],plan['name'],plan['initial_cents'],plan['monthly_cents'],plan['deadline'],services,project))
        db().executemany('INSERT INTO stages(project_id,name) VALUES (?,?)', [(project,s) for s in ('Briefing','Design','Desenvolvimento','Testes','Entrega')])
        db().execute('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)', (project,'entrada',down,due))
        audit('projeto criado', str(project)); db().commit(); return redirect(url_for('project', project_id=project))
    return render_template('projects.html', clients=db().execute('SELECT * FROM clients WHERE active=1 ORDER BY name').fetchall(), plans=db().execute('SELECT * FROM plans WHERE active=1 AND deleted=0 ORDER BY name').fetchall(), rows=db().execute('SELECT p.*, c.name client FROM projects p JOIN clients c ON c.id=p.client_id ORDER BY p.id DESC').fetchall())

@app.get('/projetos/<int:project_id>')
def project(project_id):
    p = row("SELECT p.*,c.name client,c.company,c.document,c.phone,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?", (date.today().isoformat(),project_id))
    safe_links = {}
    for key in ('site', 'repo'):
        try: safe_links[key] = checked_url(p[key] or '')
        except HTTPException: safe_links[key] = ''
    costs = project_costs(project_id)
    summary = summarize_project(p, costs)
    return render_template('project.html', p=p, safe_links=safe_links, costs=costs, summary=summary, cost_history=change_history('custo do projeto', project_id), cost_categories=COST_CATEGORIES, stages=db().execute('SELECT * FROM stages WHERE project_id=?', (project_id,)).fetchall(), charges=db().execute('SELECT c.*,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c WHERE project_id=? ORDER BY due', (project_id,)).fetchall(), contracts=db().execute('SELECT * FROM contracts WHERE project_id=? ORDER BY version DESC', (project_id,)).fetchall(), today=date.today().isoformat())

COST_CATEGORIES = {'criação': ['Template ou tema', 'Plugins e licenças', 'Freelancer', 'Banco de imagens', 'Horas terceirizadas', 'Outros'],
                   'manutenção': ['Hospedagem', 'Domínio', 'E-mail', 'APIs', 'Ferramentas SaaS', 'Suporte', 'Outros']}
COST_FIELDS = ('kind', 'description', 'category', 'amount_cents', 'period', 'start_on', 'end_on', 'notes')

def project_costs(project_id):
    return db().execute('SELECT * FROM project_costs WHERE project_id=? AND deleted=0 ORDER BY kind, start_on, id', (project_id,)).fetchall()

def project_payments(project_id):
    rows = db().execute('SELECT pay.paid_on, pay.principal_cents+pay.interest_cents amount FROM active_payments pay JOIN charges c ON c.id=pay.charge_id WHERE c.project_id=?', (project_id,)).fetchall()
    return [(date.fromisoformat(r['paid_on']), r['amount']) for r in rows]

def summarize_project(p, costs, today=None):
    """Resumo realizado (finance.project_summary) + previsto pelas cobranças não canceladas."""
    today = today or date.today()
    monthly = p['effective_monthly'] if p['model'] == 'aluguel' and p['delivered'] and p['status'] != 'cancelado' else 0
    summary = project_summary(costs, project_payments(p['id']), monthly, today)
    charges = db().execute('SELECT amount_cents, due FROM charges WHERE project_id=? AND cancelled=0', (p['id'],)).fetchall()
    summary['forecast_revenue'] = sum(c['amount_cents'] for c in charges)
    last_due = max([date.fromisoformat(c['due']) for c in charges] + [today])
    first = min([date.fromisoformat(c['start_on']) for c in costs] + [today])
    summary['forecast_costs'] = costs_between(costs, first, last_due)
    summary['forecast_profit'] = summary['forecast_revenue'] - summary['forecast_costs']
    summary['forecast_until'] = last_due.isoformat()
    return summary

def cost_values(form):
    kind = form.get('kind', '')
    if kind not in COST_CATEGORIES: abort(400, 'Tipo de custo inválido')
    period = 'único' if kind == 'criação' else form.get('period', '')
    if period not in ('único', 'mensal', 'anual') or (kind == 'manutenção' and period == 'único'): abort(400, 'Periodicidade inválida')
    description = form.get('description', '').strip()
    if not description or len(description) > 200: abort(400, 'Descrição obrigatória (até 200 caracteres)')
    category = form.get('category', '').strip()[:80]
    start_on = iso(form.get('start_on', ''))
    end_on = iso(form['end_on']) if kind == 'manutenção' and form.get('end_on') else None
    if end_on and end_on < start_on: abort(400, 'O fim deve ser igual ou posterior ao início')
    notes = form.get('notes', '').strip()
    if len(notes) > 2000: abort(400, 'Observação muito longa')
    return {'kind': kind, 'description': description, 'category': category, 'amount_cents': cents(form.get('amount', '')),
            'period': period, 'start_on': start_on, 'end_on': end_on, 'notes': notes}

def required_reason():
    reason = request.form.get('reason', '').strip()
    if not reason or len(reason) > 2000: abort(400, 'Motivo obrigatório')
    return reason

def cost_audit(project_id, reason, before, after):
    audit('custo do projeto', json.dumps({'id': project_id, 'usuario_id': g.user['id'], 'motivo': reason, 'anterior': before, 'novo': after}, ensure_ascii=False))

@app.post('/projetos/<int:project_id>/custos')
def add_cost(project_id):
    row('SELECT id FROM projects WHERE id=?', (project_id,))
    values, reason = cost_values(request.form), required_reason()
    cur = db().execute('INSERT INTO project_costs(project_id,kind,description,category,amount_cents,period,start_on,end_on,notes) VALUES (?,?,?,?,?,?,?,?,?)', (project_id, *[values[k] for k in COST_FIELDS]))
    cost_audit(project_id, reason, {}, {'custo': cur.lastrowid, **values})
    db().commit()
    flash('Custo registrado.')
    return redirect(url_for('project', project_id=project_id) + '#custos')

@app.post('/custos/<int:cost_id>/editar')
def edit_cost(cost_id):
    item = row('SELECT * FROM project_costs WHERE id=? AND deleted=0', (cost_id,))
    values, reason = cost_values(request.form), required_reason()
    changes = {k: v for k, v in values.items() if item[k] != v}
    if changes:
        db().execute('UPDATE project_costs SET ' + ','.join(k + '=?' for k in changes) + ' WHERE id=?', (*changes.values(), cost_id))
        cost_audit(item['project_id'], reason, {'custo': cost_id, **{k: item[k] for k in changes}}, {'custo': cost_id, **changes})
        db().commit()
        flash('Custo atualizado.')
    return redirect(url_for('project', project_id=item['project_id']) + '#custos')

@app.post('/custos/<int:cost_id>/excluir')
def delete_cost(cost_id):
    item = row('SELECT * FROM project_costs WHERE id=? AND deleted=0', (cost_id,))
    reason = required_reason()
    if request.form.get('confirm') != 'sim': abort(400, 'Confirme a exclusão')
    db().execute('UPDATE project_costs SET deleted=1 WHERE id=?', (cost_id,))
    cost_audit(item['project_id'], reason, {'custo': cost_id, 'situação': 'ativo', **{k: item[k] for k in COST_FIELDS}}, {'custo': cost_id, 'situação': 'excluído'})
    db().commit()
    flash('Custo excluído (o registro fica no histórico).')
    return redirect(url_for('project', project_id=item['project_id']) + '#custos')

def financial_change(project_id, action, reason, before, after):
    db().execute('INSERT INTO project_financial_changes(project_id,action,reason,user_id,before_json,after_json) VALUES (?,?,?,?,?,?)', (project_id,action,reason,g.user['id'],json.dumps(before,ensure_ascii=False),json.dumps(after,ensure_ascii=False)))

@app.route('/projetos/existentes', methods=['GET', 'POST'])
@admin_required
def import_project():
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        name = request.form.get('name', '').strip()
        model = request.form.get('model', '')
        status = request.form.get('status', '')
        token = request.form.get('import_key', '')
        if not reason or not name or model not in ('aluguel','venda') or status not in ('em negociação','em desenvolvimento','pausado','entregue') or request.form.get('confirm') != 'sim' or not 32 <= len(token) <= 80 or not all(ch.isascii() and (ch.isalnum() or ch in '_-') for ch in token): abort(400, 'Dados inválidos')
        client_id = request.form.get('client_id', type=int)
        total = cents(request.form.get('total', ''))
        down = cents(request.form.get('entry', ''))
        monthly = cents(request.form.get('monthly', ''))
        if down > total or (model == 'venda' and monthly != 0): abort(400, 'Valores inválidos')
        delivered = request.form.get('delivered', '').strip()
        first_due = request.form.get('first_due', '').strip()
        delivered = iso(delivered) if delivered else None
        first_due = iso(first_due) if first_due else None
        if (status == 'entregue' and not delivered) or (status in ('em negociação','em desenvolvimento') and delivered) or (delivered and delivered > date.today().isoformat()) or (first_due and (not delivered or model != 'aluguel' or first_due < delivered)): abort(400, 'Datas incompatíveis')
        db().execute('BEGIN IMMEDIATE')
        row('SELECT id FROM clients WHERE id=? AND active=1', (client_id,))
        if db().execute('SELECT 1 FROM projects WHERE import_key=?', (token,)).fetchone(): abort(409, 'Este cadastro já foi recebido')
        cur = db().execute('INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,delivered,first_due,imported,import_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)', (client_id,name,request.form.get('description','').strip(),request.form.get('kind','').strip(),model,status,total,down,monthly,delivered,first_due,token))
        project_id = cur.lastrowid
        db().executemany('INSERT INTO stages(project_id,name) VALUES (?,?)', [(project_id,s) for s in ('Briefing','Design','Desenvolvimento','Testes','Entrega')])
        financial_change(project_id,'projeto existente cadastrado',reason,{}, {'status': status, 'model': model, 'total_cents': total, 'entry_cents': down, 'monthly_cents': monthly, 'delivered': delivered, 'first_due': first_due})
        db().commit()
        return redirect(url_for('project', project_id=project_id))
    return render_template('import_project.html', clients=db().execute('SELECT id,name FROM clients WHERE active=1 ORDER BY name').fetchall(), import_key=secrets.token_urlsafe(32), today=date.today().isoformat())

@app.route('/projetos/<int:project_id>/condicoes', methods=['GET','POST'])
@admin_required
def project_conditions(project_id):
    if request.method == 'POST':
        action = request.form.get('action', '')
        reason = request.form.get('reason', '').strip()
        if not reason or len(reason)>2000 or request.form.get('confirm') != 'sim' or action not in ('entrega','futuro','cobranca'):
            abort(400, 'Ação, confirmação e motivo são obrigatórios')
        db().execute('BEGIN IMMEDIATE')
        p = row('SELECT * FROM projects WHERE id=?', (project_id,))
        if p['status'] == 'cancelado': abort(409, 'Projeto cancelado exige revisão manual')
        if action == 'entrega':
            delivered = iso(request.form.get('delivered'))
            if not p['delivered'] or delivered > date.today().isoformat(): abort(400, 'Data de entrega inválida')
            if delivered == p['delivered']:
                db().rollback()
                flash('Data já registrada; nada foi alterado.')
                return redirect(url_for('project_conditions', project_id=project_id))
            if p['first_due'] and delivered > p['first_due']: abort(409, 'A entrega não pode superar o primeiro vencimento registrado')
            earliest = db().execute("SELECT min(due) FROM charges WHERE project_id=? AND kind='mensalidade'", (project_id,)).fetchone()[0]
            if earliest and delivered > earliest: abort(409, 'A entrega não pode superar uma mensalidade registrada')
            rem = db().execute("SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? AND c.kind='restante'", (project_id,)).fetchall()
            if len(rem)>1 or any(c['payment_count'] or c['cancelled'] for c in rem): abort(409, 'Cobrança restante com histórico exige intervenção manual')
            before = {'delivered': p['delivered'], 'restante': [dict(c) for c in rem]}
            if rem:
                db().execute('UPDATE charges SET due=? WHERE id=?', (delivered,rem[0]['id']))
            db().execute('UPDATE projects SET delivered=? WHERE id=?', (delivered,project_id))
            financial_change(project_id,'correção de entrega',reason,before,{'delivered': delivered,'restante_id': rem[0]['id'] if rem else None})
        elif action == 'cobranca':
            if not p['imported']: abort(409, 'Disponível apenas para projetos existentes importados')
            kind = request.form.get('kind', '')
            due = iso(request.form.get('due'))
            amount = cents(request.form.get('amount',''))
            if kind not in ('entrada','restante','mensalidade','parcela','outros') or amount <= 0 or (kind in ('restante','mensalidade') and (not p['delivered'] or due < p['delivered'])) or (kind == 'mensalidade' and p['model'] != 'aluguel'): abort(400, 'Cobrança inválida')
            if kind in ('entrada','restante') and db().execute('SELECT 1 FROM charges WHERE project_id=? AND kind=?', (project_id,kind)).fetchone(): abort(409, 'Cobrança desse tipo já existe')
            if kind == 'mensalidade' and db().execute("SELECT 1 FROM charges WHERE project_id=? AND kind='mensalidade' AND substr(due,1,7)=?", (project_id,due[:7])).fetchone(): abort(409, 'Já existe mensalidade nesse mês')
            if db().execute('SELECT 1 FROM charges WHERE project_id=? AND kind=? AND due=?', (project_id,kind,due)).fetchone(): abort(409, 'Cobrança duplicada')
            cur = db().execute('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)', (project_id,kind,amount,due))
            financial_change(project_id,'cobrança importada',reason,{}, {'charge_id': cur.lastrowid,'kind': kind,'amount_cents': amount,'due': due})
        else:
            if p['model'] != 'aluguel' or not p['delivered']: abort(409, 'Aluguel deve estar entregue')
            effective = iso(request.form.get('effective_on'))
            first = date.fromisoformat(iso(request.form.get('first_due')))
            raw_day = request.form.get('anchor_day','')
            if not raw_day.isascii() or not raw_day.isdigit() or len(raw_day)>2 or not 1<=int(raw_day)<=31: abort(400, 'Dia inválido')
            day = int(raw_day)
            amount = cents(request.form.get('monthly',''))
            if effective < date.today().isoformat() or first.isoformat() < effective or first.isoformat() < p['delivered'] or first.day != min(day,monthrange(first.year,first.month)[1]): abort(400, 'Datas ou dia de vencimento inválidos')
            if db().execute('SELECT 1 FROM rental_term_changes WHERE project_id=? AND effective_on>=?', (project_id,effective)).fetchone(): abort(409, 'Já há condições na mesma data ou posteriores; revisão manual necessária')
            candidates = db().execute("SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? AND c.kind='mensalidade' AND c.cancelled=0 AND c.due>=? ORDER BY c.due,c.id", (project_id,effective)).fetchall()
            if not candidates or any(c['payment_count'] for c in candidates): abort(409, 'Sem mensalidades futuras ou alguma tem pagamentos; revisão manual necessária')
            targets = []
            for n,c in enumerate(candidates):
                month = installment_day(first.replace(day=1),n)
                target = month.replace(day=min(day,monthrange(month.year,month.month)[1])).isoformat()
                conflict = db().execute("SELECT id FROM charges WHERE project_id=? AND kind='mensalidade' AND substr(due,1,7)=? AND id!=?", (project_id,target[:7],c['id'])).fetchone()
                if conflict: abort(409, 'Vencimento conflitante; revisão manual necessária')
                targets.append({'id': c['id'], 'due': target, 'amount_cents': amount})
            prior = db().execute('SELECT monthly_cents FROM rental_term_changes WHERE project_id=? AND effective_on<? ORDER BY effective_on DESC,id DESC LIMIT 1', (project_id,effective)).fetchone()
            prevailing = prior['monthly_cents'] if prior else p['monthly_cents']
            if prevailing == amount and all(c['due']==t['due'] and c['amount_cents']==amount for c,t in zip(candidates,targets)):
                db().rollback()
                flash('Condições já aplicadas; nada foi alterado.')
                return redirect(url_for('project_conditions', project_id=project_id))
            for target in targets:
                db().execute('UPDATE charges SET due=?,amount_cents=? WHERE id=?', (target['due'],target['amount_cents'],target['id']))
            db().execute('INSERT INTO rental_term_changes(project_id,effective_on,first_due,anchor_day,monthly_cents,reason,user_id) VALUES (?,?,?,?,?,?,?)', (project_id,effective,first.isoformat(),day,amount,reason,g.user['id']))
            financial_change(project_id,'condições futuras alteradas',reason,{'charges': [dict(c) for c in candidates]}, {'effective_on': effective,'first_due': first.isoformat(),'anchor_day': day,'monthly_cents': amount,'charges': targets})
        db().commit()
        return redirect(url_for('project_conditions', project_id=project_id))
    p = row('SELECT * FROM projects WHERE id=?', (project_id,))
    history = db().execute('SELECT * FROM project_financial_changes WHERE project_id=? ORDER BY id DESC', (project_id,)).fetchall()
    terms = db().execute('SELECT * FROM rental_term_changes WHERE project_id=? ORDER BY effective_on DESC', (project_id,)).fetchall()
    charges = db().execute('SELECT c.*,(SELECT count(*) FROM payments pay WHERE pay.charge_id=c.id) payment_count FROM charges c WHERE c.project_id=? ORDER BY c.due,c.id', (project_id,)).fetchall()
    return render_template('project_conditions.html', p=p, history=history, terms=terms, charges=charges, today=date.today().isoformat())

@app.route('/projetos/<int:project_id>/editar', methods=['GET', 'POST'])
def edit_project(project_id):
    if request.method == 'POST':
        db().execute('BEGIN IMMEDIATE')
    item = row('SELECT * FROM projects WHERE id=?', (project_id,))
    if request.method == 'POST':
        name = request.form.get('name', '').strip()
        reason = request.form.get('reason', '').strip()
        if not name or not reason:
            abort(400, 'Nome e motivo são obrigatórios')
        expected = request.form.get('expected', '').strip()
        status = request.form.get('status', item['status'])
        if status not in ('aguardando entrada', 'em negociação', 'em desenvolvimento', 'pausado', 'entregue', 'cancelado'): abort(400, 'Situação inválida')
        changes = {'name': name, 'expected': iso(expected) if expected else None, 'status': status}
        for key in ('description', 'kind', 'notes'):
            changes[key] = request.form.get(key, '').strip()
        for key in ('site', 'repo'):
            changes[key] = checked_url(request.form.get(key, ''))
        domain = checked_domain(request.form.get('domain_name', item['domain_name'] or ''))
        provider = request.form.get('hosting_provider', item['hosting_provider'] or '').strip()
        if len(provider) > 200: abort(400, 'Nome de hospedagem muito longo')
        changes['domain_name'] = domain or None
        changes['hosting_provider'] = provider or None
        for key in ('domain_renewal', 'hosting_renewal'):
            raw = request.form.get(key, item[key] or '').strip()
            changes[key] = iso(raw) if raw else None
        if changes['domain_renewal'] and not domain: abort(400, 'Informe o domínio para registrar a renovação')
        if changes['hosting_renewal'] and not provider: abort(400, 'Informe a hospedagem para registrar a renovação')
        db().execute('UPDATE projects SET name=:name,status=:status,expected=:expected,description=:description,kind=:kind,notes=:notes,site=:site,repo=:repo,domain_name=:domain_name,domain_renewal=:domain_renewal,hosting_provider=:hosting_provider,hosting_renewal=:hosting_renewal WHERE id=:id', {**changes, 'id': project_id})
        record_change('projeto corrigido', item, reason, changes)
        db().commit()
        return redirect(url_for('edit_project', project_id=project_id))
    return render_template('edit_project.html', item=item, history=change_history('projeto corrigido', project_id))

@app.route('/projetos/<int:project_id>/plano', methods=['GET', 'POST'])
@admin_required
def project_plan(project_id):
    item = row('SELECT * FROM projects WHERE id=?', (project_id,))
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        action = request.form.get('action', '')
        if not reason or action not in ('vincular', 'servicos', 'valores'):
            abort(400, 'Ação e motivo obrigatórios')
        if action == 'vincular':
            plan = db().execute('SELECT * FROM plans WHERE id=? AND active=1 AND deleted=0', (request.form.get('plan_id', ''),)).fetchone()
            if not plan:
                abort(400, 'Plano indisponível')
            changes = {'plan_id': plan['id'], 'plan_name': plan['name'], 'plan_initial_cents': plan['initial_cents'], 'plan_monthly_cents': plan['monthly_cents'], 'plan_deadline': plan['deadline'], 'contracted_services': plan['services']}
            db().execute('UPDATE projects SET plan_id=:plan_id,plan_name=:plan_name,plan_initial_cents=:plan_initial_cents,plan_monthly_cents=:plan_monthly_cents,plan_deadline=:plan_deadline,contracted_services=:contracted_services WHERE id=:id', {**changes, 'id': project_id})
        elif action == 'servicos':
            if item['plan_id'] is None:
                abort(400, 'Vincule um plano antes de editar serviços')
            changes = {'contracted_services': request.form.get('contracted_services', '').strip()}
            db().execute('UPDATE projects SET contracted_services=? WHERE id=?', (changes['contracted_services'], project_id))
        else:
            total = cents(request.form.get('total', ''))
            entry_value = cents(request.form.get('entry', ''))
            monthly = cents(request.form.get('monthly', ''))
            if entry_value > total:
                abort(400, 'Entrada superior ao investimento')
            db().execute('BEGIN IMMEDIATE')
            fresh = row('SELECT * FROM projects WHERE id=?', (project_id,))
            paid = db().execute('SELECT 1 FROM payments p JOIN charges c ON c.id=p.charge_id WHERE c.project_id=? LIMIT 1', (project_id,)).fetchone()
            charge = db().execute("SELECT id FROM charges WHERE project_id=? AND kind='entrada' AND cancelled=0", (project_id,)).fetchall()
            if fresh['delivered'] or fresh['status'] == 'cancelado' or paid or len(charge) != 1:
                abort(409, 'Valores só podem ser alterados antes de pagamentos, entrega ou cancelamento')
            item = fresh
            changes = {'total_cents': total, 'entry_cents': entry_value, 'monthly_cents': monthly}
            db().execute('UPDATE projects SET total_cents=?,entry_cents=?,monthly_cents=? WHERE id=?', (total,entry_value,monthly,project_id))
            db().execute('UPDATE charges SET amount_cents=? WHERE id=?', (entry_value, charge[0]['id']))
        record_change('plano do projeto alterado', item, reason, changes)
        db().commit()
        return redirect(url_for('project_plan', project_id=project_id))
    plans_list = db().execute('SELECT * FROM plans WHERE active=1 AND deleted=0 ORDER BY name').fetchall()
    return render_template('project_plan.html', item=item, plans=plans_list, history=change_history('plano do projeto alterado', project_id))

@app.post('/etapas/<int:stage_id>')
def stage(stage_id):
    status = request.form.get('status', '')
    state = request.form.get('approval_state', '')
    reason = request.form.get('reason', '').strip()
    if status not in ('não iniciada','em andamento','aguardando aprovação','concluída') or state not in ('não informado','não aplicável','pendente','aprovado','rejeitado') or not reason:
        abort(400, 'Situação, aprovação e motivo são obrigatórios')
    dates = {}
    for key in ('started', 'completed', 'approval_date'):
        raw = request.form.get(key, '').strip()
        dates[key] = iso(raw) if raw else None
        if dates[key] and dates[key] > date.today().isoformat(): abort(400, 'Datas futuras não são permitidas')
    started, completed, approved = dates['started'], dates['completed'], dates['approval_date']
    approver = request.form.get('approval_by', '').strip()
    if status == 'não iniciada' and (started or completed or approved or state in ('aprovado','rejeitado')): abort(400, 'Etapa não iniciada não pode ter datas ou decisão')
    if status != 'não iniciada' and not started: abort(400, 'Informe o início da etapa')
    if status == 'concluída' and not completed: abort(400, 'Informe a conclusão da etapa')
    if status != 'concluída' and completed: abort(400, 'Conclusão exige etapa concluída')
    if started and completed and completed < started: abort(400, 'Conclusão anterior ao início')
    if state in ('aprovado','rejeitado'):
        if not approved or not approver or (started and approved < started): abort(400, 'Informe responsável e data válida da decisão')
    elif approved or approver:
        abort(400, 'Data e responsável só se aplicam a aprovação ou rejeição')
    if status == 'aguardando aprovação' and state != 'pendente': abort(400, 'A aprovação deve estar pendente')
    changes = {'status': status, 'notes': request.form.get('notes', '').strip(), 'started': started, 'completed': completed, 'approval': request.form.get('approval', '').strip(), 'checklist': request.form.get('checklist', '').strip(), 'approval_state': state, 'approval_date': approved, 'approval_by': approver or None}
    db().execute('BEGIN IMMEDIATE')
    stage_row = row('SELECT * FROM stages WHERE id=?', (stage_id,))
    db().execute('UPDATE stages SET status=:status,notes=:notes,started=:started,completed=:completed,approval=:approval,checklist=:checklist,approval_state=:approval_state,approval_date=:approval_date,approval_by=:approval_by WHERE id=:id', {**changes, 'id': stage_id})
    record_change('etapa corrigida', stage_row, reason, changes)
    db().commit()
    return redirect(url_for('project', project_id=stage_row['project_id']))

@app.get('/etapas/<int:stage_id>/historico')
def stage_history(stage_id):
    item = row('SELECT s.*,p.name project FROM stages s JOIN projects p ON p.id=s.project_id WHERE s.id=?', (stage_id,))
    return render_template('stage_history.html', item=item, history=change_history('etapa corrigida', stage_id))

@app.post('/projetos/<int:project_id>/entrega')
def deliver(project_id):
    db().execute('BEGIN IMMEDIATE')
    p = row('SELECT * FROM projects WHERE id=?', (project_id,))
    if p['status'] == 'cancelado': abort(409, 'Projeto cancelado.')
    if p['delivered']: abort(409, 'Entrega já registrada; use Entrega e condições financeiras para solicitar correção quando permitida.')
    if db().execute("SELECT 1 FROM charges WHERE project_id=? AND kind IN ('restante','mensalidade') LIMIT 1", (project_id,)).fetchone():
        abort(409, 'Já existem cobranças de entrega ou mensalidades; é necessária revisão manual.')
    delivery = date.fromisoformat(iso(request.form.get('delivered')))
    first_value = request.form.get('first_due')
    first = (date.fromisoformat(iso(first_value)) if first_value else installment_day(delivery, 1)) if p['model']=='aluguel' else None
    if first and first < delivery: abort(400, 'Vencimento anterior à entrega')
    db().execute('UPDATE projects SET delivered=?,first_due=?,status=? WHERE id=?', (delivery.isoformat(),first.isoformat() if first else None,'entregue',project_id))
    db().execute('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)', (project_id,'restante',p['total_cents']-p['entry_cents'],delivery.isoformat()))
    if first:
        for n in range(12):
            due_date = installment_day(first, n) if first_value else installment_day(delivery, n + 1)
            db().execute('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)', (project_id,'mensalidade',p['monthly_cents'],due_date.isoformat()))
    audit('entrega registrada', str(project_id)); db().commit(); return redirect(url_for('project',project_id=project_id))

@app.route('/cobrancas/<int:charge_id>/whatsapp', methods=['GET', 'POST'])
def charge_whatsapp(charge_id):
    c = row("SELECT c.*,p.name project,cl.id client_id,cl.name client,cl.whatsapp,cl.phone,c.amount_cents-coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) balance FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE c.id=?", (charge_id,))
    if c['cancelled'] or c['balance'] <= 0: abort(409, 'Cobrança sem saldo em aberto')
    number = c['whatsapp'] or c['phone'] or ''
    message = f"Olá, {c['client']}! Referente ao projeto {c['project']}, cobrança {c['kind']}, vencimento {c['due']}, saldo principal em aberto: {app.jinja_env.filters['brl'](c['balance'])}."
    link = None
    if request.method == 'POST':
        number = checked_phone(request.form.get('number', ''))
        digits = ''.join(ch for ch in number if ch in '0123456789')
        message = request.form.get('message', '').strip()
        if not 12 <= len(digits) <= 15 or digits.startswith('0') or not message or len(message) > 2000 or any(ord(ch) < 32 and ch not in '\r\n\t' for ch in message):
            abort(400, 'Informe número internacional sem zeros à esquerda e mensagem válida')
        link = 'https://wa.me/' + digits + '?' + urlencode({'text': message}, quote_via=quote)
    return render_template('charge_whatsapp.html', c=c, number=number, message=message, link=link)

@app.post('/cobrancas/<int:charge_id>/cancelar')
@admin_required
def cancel_charge(charge_id):
    reason = request.form.get('reason', '').strip()
    if not reason or len(reason) > 2000 or request.form.get('confirm') != 'sim': abort(400, 'Confirmação e motivo obrigatórios')
    db().execute('BEGIN IMMEDIATE')
    actor = db().execute("SELECT id FROM users WHERE id=? AND active=1 AND role='admin' AND session_version=?", (g.user['id'], session.get('session_version'))).fetchone()
    if not actor: abort(403)
    c = row('SELECT c.*,p.status project_status FROM charges c JOIN projects p ON p.id=c.project_id WHERE c.id=?', (charge_id,))
    if c['project_status'] != 'cancelado' or c['cancelled'] or c['amount_cents'] <= 0: abort(409, 'Cobrança não elegível para cancelamento')
    if db().execute('SELECT 1 FROM payments WHERE charge_id=?', (charge_id,)).fetchone(): abort(409, 'Há pagamento registrado, inclusive estornado; tratamento manual necessário')
    db().execute('UPDATE charges SET cancelled=1 WHERE id=?', (charge_id,))
    audit('cobrança cancelada', json.dumps({'cobranca_id': charge_id, 'usuario_id': actor['id'], 'motivo': reason}, ensure_ascii=False))
    db().commit()
    return redirect(url_for('charge', charge_id=charge_id))

@app.route('/cobrancas/<int:charge_id>', methods=['GET','POST'])
def charge(charge_id):
    if request.method == 'POST':
        db().execute('BEGIN IMMEDIATE')
    c = row('SELECT c.*,p.name project,p.status project_status FROM charges c JOIN projects p ON p.id=c.project_id WHERE c.id=?', (charge_id,))
    pays = db().execute('SELECT p.*,v.id void_id,v.reason void_reason,v.user_id void_user_id,v.created_at void_created_at FROM payments p LEFT JOIN payment_voids v ON v.payment_id=p.id WHERE p.charge_id=? ORDER BY p.paid_on,p.id', (charge_id,)).fetchall()
    active_pays = [p for p in pays if p['void_id'] is None]
    balance = c['amount_cents'] - sum(x['principal_cents'] for x in active_pays)
    today = date.today(); due = date.fromisoformat(c['due'])
    rate = current_daily_rate()
    def suggestion(through, rate_pct):
        prior = [x for x in active_pays if date.fromisoformat(x['paid_on']) <= through]
        accrued = interest(Decimal(c['amount_cents'])/100, due, [(date.fromisoformat(x['paid_on']),Decimal(x['principal_cents'])/100) for x in prior], through, rate_pct/100) if c['kind']=='mensalidade' else Decimal(0)
        return max(Decimal(0), accrued - Decimal(sum(x['interest_cents'] for x in prior))/100)
    suggested = suggestion(today, rate)
    if request.method == 'POST':
        paid_on = iso(request.form.get('paid_on')); principal = cents(request.form.get('principal','0'))
        interest_cents = cents(request.form.get('interest','0')) if request.form.get('charge_interest') else 0
        applied_rate = daily_rate(request.form.get('interest_rate_pct', str(rate)))
        method = request.form.get('method','')
        if c['cancelled'] or principal > balance or principal+interest_cents <= 0 or (interest_cents and c['kind'] != 'mensalidade') or method not in ('Pix','dinheiro','transferência','cartão de crédito','cartão de débito','boleto','outra'): abort(400)
        suggested_at_payment = suggestion(date.fromisoformat(paid_on), applied_rate)
        db().execute('INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method,note,interest_rate_pct,interest_calculated_on,interest_through_date,interest_suggested_cents,interest_applied) VALUES (?,?,?,?,?,?,?,?,?,?,?)', (charge_id,principal,interest_cents,paid_on,method,request.form.get('note',''),str(applied_rate),today.isoformat(),paid_on,int(suggested_at_payment*100),int(bool(request.form.get('charge_interest')))))
        audit('pagamento registrado', str(charge_id)); db().commit(); return redirect(url_for('charge', charge_id=charge_id))
    return render_template('charge.html', c=c, pays=pays, balance=balance, suggested_cents=int(suggested * 100), rate=rate, today=today.isoformat())

@app.post('/pagamentos/<int:payment_id>/estornar')
@admin_required
def void_payment(payment_id):
    reason = request.form.get('reason', '').strip()
    if not reason or len(reason) > 2000 or request.form.get('confirm') != 'sim':
        abort(400, 'Confirmação e motivo são obrigatórios')
    db().execute('BEGIN IMMEDIATE')
    actor = db().execute("SELECT id FROM users WHERE id=? AND active=1 AND role='admin' AND session_version=?", (g.user['id'], session.get('session_version'))).fetchone()
    if not actor: abort(403)
    payment = row('SELECT * FROM payments WHERE id=?', (payment_id,))
    if db().execute('SELECT 1 FROM payment_voids WHERE payment_id=?', (payment_id,)).fetchone():
        abort(409, 'Recebimento já estornado')
    db().execute('INSERT INTO payment_voids(payment_id,reason,user_id) VALUES (?,?,?)', (payment_id, reason, actor['id']))
    audit('recebimento estornado', json.dumps({'pagamento_id': payment_id, 'cobranca_id': payment['charge_id'], 'usuario_id': actor['id'], 'motivo': reason}, ensure_ascii=False))
    db().commit()
    return redirect(url_for('charge', charge_id=payment['charge_id']))

@app.route('/projetos/<int:project_id>/contrato', methods=['GET','POST'])
def contract(project_id):
    p = row('SELECT p.*,c.name client,c.company,c.document,c.address client_address,c.email client_email,c.phone client_phone,c.whatsapp client_whatsapp,coalesce((SELECT t.monthly_cents FROM rental_term_changes t WHERE t.project_id=p.id AND t.effective_on<=? ORDER BY t.effective_on DESC,t.id DESC LIMIT 1),p.monthly_cents) effective_monthly FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?', (date.today().isoformat(),project_id))
    if request.method == 'POST':
        body=request.form.get('body','').strip()
        if not body: abort(400)
        version=db().execute('SELECT coalesce(max(version),0)+1 FROM contracts WHERE project_id=?',(project_id,)).fetchone()[0]
        db().execute('INSERT INTO contracts(project_id,version,body) VALUES (?,?,?)',(project_id,version,body)); audit('contrato criado',str(project_id)); db().commit(); return redirect(url_for('project',project_id=project_id))
    company = row('SELECT * FROM company_settings WHERE id=1')
    missing = ['Empresa: ' + label for key, label in COMPANY_FIELDS.items() if not company[key]]
    client_labels = {'client':'nome', 'company':'empresa', 'document':'CPF/CNPJ', 'client_address':'endereço', 'client_email':'e-mail', 'client_phone':'telefone', 'client_whatsapp':'WhatsApp'}
    missing += ['Cliente: ' + label for key, label in client_labels.items() if not p[key]]
    def value(v): return str(v) if v else '[preencher]'
    template = f"""MINUTA OPERACIONAL — REVISÃO JURÍDICA NECESSÁRIA

CONTRATANTE: {value(p['client'])}; empresa: {value(p['company'])}; CPF/CNPJ: {value(p['document'])}; endereço: {value(p['client_address'])}; e-mail: {value(p['client_email'])}; telefone: {value(p['client_phone'])}; WhatsApp: {value(p['client_whatsapp'])}.
CONTRATADA: {value(company['name'])}; CPF/CNPJ: {value(company['document'])}; responsável: {value(company['responsible'])}; endereço: {value(company['address'])}; cidade/foro: {value(company['city_forum'])}; e-mail: {value(company['email'])}; telefone/WhatsApp: {value(company['phone'])}; site: {value(company['website'])}.

OBJETO: {p['name']} — {value(p['description'])}. Tipo: {value(p['kind'])}. Modelo: {p['model']}. Previsão de entrega: {value(p['expected'])}; entrega registrada: {value(p['delivered'])}; primeiro vencimento: {value(p['first_due'])}.
Plano contratado: {value(p['plan_name'])}; prazo de referência: {value(p['plan_deadline'])}; serviços contratados: {value(p['contracted_services'])}; valor inicial de referência: {app.jinja_env.filters['brl'](p['plan_initial_cents']) if p['plan_initial_cents'] is not None else '[preencher]'}; mensalidade de referência: {app.jinja_env.filters['brl'](p['plan_monthly_cents']) if p['plan_monthly_cents'] is not None else '[preencher]'}.
Investimento: {app.jinja_env.filters['brl'](p['total_cents'])}; entrada: {app.jinja_env.filters['brl'](p['entry_cents'])}; restante: {app.jinja_env.filters['brl'](p['total_cents']-p['entry_cents'])}; mensalidade acordada atual: {app.jinja_env.filters['brl'](p['effective_monthly'])}. Taxa de juros configurada: {current_daily_rate()}% ao dia, sujeita a revisão jurídica e confirmação das condições contratuais.
Instruções de pagamento informativas: {value(company['payment_instructions'])}.

[Revisar prazo, serviços, vencimentos, responsabilidades, domínio, hospedagem, suporte, direitos, cancelamento e condições acordadas.]
[Local, data e assinaturas]"""
    copy_id = request.args.get('copiar', type=int)
    if copy_id:
        previous = row('SELECT body FROM contracts WHERE id=? AND project_id=?', (copy_id, project_id))
        template = previous['body']
    return render_template('contract.html', p=p, body=template, missing=missing, copying=bool(copy_id))

@app.get('/contratos/<int:contract_id>/pdf')
def contract_pdf(contract_id):
    c = row('SELECT * FROM contracts WHERE id=?', (contract_id,))
    buf=io.BytesIO(); pdf=canvas.Canvas(buf,pagesize=A4); width,height=A4
    pdf.setTitle('Minuta HeisusCode'); y=height-50
    import textwrap
    for paragraph in c['body'].splitlines():
        for line in textwrap.wrap(paragraph, 95, replace_whitespace=False) or ['']:
            if y < 50: pdf.showPage(); y=height-50
            pdf.drawString(45,y,line); y-=15
    pdf.save(); buf.seek(0)
    return send_file(buf, mimetype='application/pdf', as_attachment=True, download_name=f'contrato-{contract_id}.pdf')

@app.get('/contratos/<int:contract_id>')
def contract_detail(contract_id):
    c = row('SELECT c.id,c.project_id,c.version,c.status,c.created_at,c.generated_on,c.sent_on,c.signed_on,c.signed_sha256,p.name project FROM contracts c JOIN projects p ON p.id=c.project_id WHERE c.id=?', (contract_id,))
    validations = db().execute('SELECT * FROM contract_validations WHERE contract_id=? ORDER BY id DESC', (contract_id,)).fetchall()
    history = change_history('contrato alterado', contract_id)
    return render_template('contract_detail.html', c=c, validations=validations, history=history, today=date.today().isoformat())

@app.post('/contratos/<int:contract_id>/situacao')
def contract_status(contract_id):
    status = request.form.get('status', '')
    reason = request.form.get('reason', '').strip()
    event_date = iso(request.form.get('event_date'))
    if status not in ('rascunho', 'gerado', 'enviado', 'aguardando assinatura', 'cancelado') or not reason or event_date > date.today().isoformat():
        abort(400, 'Situação, data ou motivo inválido')
    db().execute('BEGIN IMMEDIATE')
    c = row('SELECT * FROM contracts WHERE id=?', (contract_id,))
    if c['signed_on']:
        abort(409, 'Versão assinada é imutável')
    changes = {'status': status}
    if status == 'gerado': changes['generated_on'] = event_date
    if status == 'enviado': changes['sent_on'] = event_date
    db().execute('UPDATE contracts SET status=?,generated_on=?,sent_on=? WHERE id=?', (status, changes.get('generated_on', c['generated_on']), changes.get('sent_on', c['sent_on']), contract_id))
    audit('contrato alterado', json.dumps({'id': contract_id, 'usuario_id': g.user['id'], 'motivo': reason, 'data_evento': event_date, 'anterior': {key: c[key] for key in changes}, 'novo': changes}, ensure_ascii=False))
    db().commit()
    return redirect(url_for('contract_detail', contract_id=contract_id))

@app.post('/contratos/<int:contract_id>/assinado')
def upload_signed_contract(contract_id):
    if request.form.get('confirm') != 'sim': abort(400, 'Confirme a assinatura informada')
    signed_on = iso(request.form.get('signed_on'))
    if signed_on > date.today().isoformat(): abort(400, 'Data futura inválida')
    upload = request.files.get('pdf')
    if not upload or not upload.filename or not upload.filename.lower().endswith('.pdf') or upload.mimetype != 'application/pdf':
        abort(400, 'Informe um PDF')
    data = upload.stream.read(1024 * 1024 + 1)
    if len(data) > 1024 * 1024: abort(413)
    if not data.startswith(b'%PDF-') or b'%%EOF' not in data[-1024:]: abort(400, 'PDF inválido')
    try:
        reader = PdfReader(io.BytesIO(data), strict=True)
        valid_pdf = not reader.is_encrypted and 1 <= len(reader.pages) <= 200
    except Exception:
        abort(400, 'PDF inválido')
    if not valid_pdf: abort(400, 'PDF inválido ou protegido')
    database = Path(app.config['DATABASE']).resolve()
    if database.is_relative_to(ROOT.resolve()) and not database.is_relative_to((ROOT / 'instance').resolve()):
        abort(503, 'Configure o banco fora do repositório ou na pasta privada instance')
    db().execute('BEGIN IMMEDIATE')
    c = row('SELECT * FROM contracts WHERE id=?', (contract_id,))
    if c['signed_on'] or c['status'] == 'cancelado': abort(409, 'Versão indisponível para assinatura')
    digest = hashlib.sha256(data).hexdigest()
    db().execute("UPDATE contracts SET status='assinado pelas partes',signed_on=?,signed_pdf=?,signed_sha256=? WHERE id=?", (signed_on, data, digest, contract_id))
    audit('contrato assinado informado', json.dumps({'contrato_id': contract_id, 'usuario_id': g.user['id'], 'data': signed_on, 'sha256': digest}))
    db().commit()
    return redirect(url_for('contract_detail', contract_id=contract_id))

@app.get('/contratos/<int:contract_id>/assinado.pdf')
def download_signed_contract(contract_id):
    c = row('SELECT signed_pdf,signed_sha256 FROM contracts WHERE id=?', (contract_id,))
    if c['signed_pdf'] is None: abort(404)
    if not hmac.compare_digest(hashlib.sha256(c['signed_pdf']).hexdigest(), c['signed_sha256'] or ''): abort(409, 'Integridade do arquivo não confere')
    return send_file(io.BytesIO(c['signed_pdf']), mimetype='application/pdf', as_attachment=True, download_name=f'contrato-assinado-{contract_id}.pdf')

@app.post('/contratos/<int:contract_id>/conferencia')
def contract_validation(contract_id):
    checked_on = iso(request.form.get('checked_on'))
    result = request.form.get('result', '')
    if request.form.get('confirm') != 'sim' or result not in ('válido', 'inválido', 'inconclusivo') or checked_on > date.today().isoformat():
        abort(400, 'Conferência inválida')
    c = row('SELECT signed_on FROM contracts WHERE id=?', (contract_id,))
    if not c['signed_on'] or checked_on < c['signed_on']: abort(400, 'Conferência anterior à assinatura')
    db().execute('INSERT INTO contract_validations(contract_id,checked_on,result,note,user_id) VALUES (?,?,?,?,?)', (contract_id, checked_on, result, request.form.get('note', '').strip(), g.user['id']))
    audit('conferência de contrato informada', json.dumps({'contrato_id': contract_id, 'usuario_id': g.user['id'], 'data': checked_on, 'resultado': result}, ensure_ascii=False))
    db().commit()
    return redirect(url_for('contract_detail', contract_id=contract_id))

PAYMENT_METHODS = ('Pix', 'dinheiro', 'transferência', 'cartão de crédito', 'cartão de débito', 'boleto', 'outra')

def csv_safe(value):
    if not isinstance(value, str):
        return value
    if value and (value[0].isspace() or ord(value[0]) < 32 or value[0] in ('\ufeff', '\u200b') or value.lstrip().startswith(('=', '+', '-', '@'))):
        return "'" + value
    return value

def report_filters(args):
    result = {}
    for key in ('start', 'end'):
        value = args.get(key, '').strip()
        result[key] = iso(value) if value else ''
    if result['start'] and result['end'] and result['start'] > result['end']:
        abort(400, 'Período inválido')
    for key in ('client_id', 'project_id', 'plan_id'):
        value = args.get(key, '').strip()
        if value and (not value.isascii() or not value.isdigit() or int(value) < 1 or len(value) > 18):
            abort(400, 'Filtro inválido')
        result[key] = value
    method = args.get('method', '').strip()
    if method and method not in PAYMENT_METHODS:
        abort(400, 'Forma de pagamento inválida')
    result['method'] = method
    allowed = {'model': ('aluguel', 'venda'), 'charge_status': ('pendente', 'parcialmente paga', 'paga', 'atrasada', 'cancelada'), 'client_status': ('ativo', 'inativo'), 'diagnostic_status': ('não solicitado', 'pendente', 'em análise', 'concluído', 'enviado'), 'stage_status': ('não iniciada', 'em andamento', 'aguardando aprovação', 'concluída')}
    for key, options in allowed.items():
        value = args.get(key, '').strip()
        if value and value not in options: abort(400, 'Filtro inválido')
        result[key] = value
    result['project_status'] = args.get('project_status', '').strip()
    if len(result['project_status']) > 100: abort(400, 'Filtro inválido')
    return result

CHARGE_STATUS = "CASE WHEN c.cancelled=1 THEN 'cancelada' WHEN coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)>=c.amount_cents THEN 'paga' WHEN c.due<date('now','localtime') THEN 'atrasada' WHEN coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0)>0 THEN 'parcialmente paga' ELSE 'pendente' END"

def report_project_conditions(filters):
    where, params = [], []
    for key, column in (('project_id', 'p.id'), ('plan_id', 'p.plan_id'), ('model', 'p.model'), ('project_status', 'p.status')):
        if filters[key]:
            where.append(column + '=?')
            params.append(filters[key])
    return where, params

def financial_report(filters):
    if any(filters[k] for k in ('client_status', 'diagnostic_status', 'stage_status')):
        abort(400, 'Filtro operacional não se aplica ao relatório financeiro')
    where, params = report_project_conditions(filters)
    if filters['client_id']:
        where.append('cl.id=?')
        params.append(filters['client_id'])
    if filters['charge_status']:
        where.append('(' + CHARGE_STATUS + ')=?')
        params.append(filters['charge_status'])
    base = ' AND '.join(where) or '1=1'
    charges = []
    if not filters['method']:
        charge_where = [base]
        if filters['charge_status'] != 'cancelada': charge_where.append('c.cancelled=0')
        charge_args = list(params)
        for key, op in (('start', '>='), ('end', '<=')):
            if filters[key]:
                charge_where.append('c.due' + op + '?')
                charge_args.append(filters[key])
        charges = db().execute('SELECT c.id,c.kind,c.due,c.amount_cents,c.cancelled,' + CHARGE_STATUS + ' charge_status,cl.name client,p.name project,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE ' + ' AND '.join(charge_where) + ' ORDER BY c.due,c.id', charge_args).fetchall()
    payment_where = [base]
    payment_args = list(params)
    for key, op in (('start', '>='), ('end', '<=')):
        if filters[key]:
            payment_where.append('pay.paid_on' + op + '?')
            payment_args.append(filters[key])
    if filters['method']:
        payment_where.append('pay.method=?')
        payment_args.append(filters['method'])
    payments = db().execute('SELECT pay.paid_on,pay.method,pay.principal_cents,pay.interest_cents,cl.name client,p.name project,c.kind FROM active_payments pay JOIN charges c ON c.id=pay.charge_id JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE ' + ' AND '.join(payment_where) + ' ORDER BY pay.paid_on,pay.id', payment_args).fetchall()
    # Custos: filtrados por cliente/projeto/plano/modelo/situação do projeto; sem relação com forma ou situação da cobrança.
    cost_where, cost_args = report_project_conditions(filters)
    if filters['client_id']:
        cost_where.append('p.client_id=?'); cost_args.append(filters['client_id'])
    cost_rows = db().execute('SELECT pc.*, p.name project, cl.name client FROM project_costs pc JOIN projects p ON p.id=pc.project_id JOIN clients cl ON cl.id=p.client_id WHERE pc.deleted=0 AND ' + (' AND '.join(cost_where) or '1=1') + ' ORDER BY cl.name, p.name, pc.start_on', cost_args).fetchall()
    first = date.fromisoformat(filters['start']) if filters['start'] else min([date.fromisoformat(c['start_on']) for c in cost_rows] + [date.today()])
    last = date.fromisoformat(filters['end']) if filters['end'] else date.today()
    by_project = {}
    for c in cost_rows:
        item = by_project.setdefault(c['project_id'], {'client': c['client'], 'project': c['project'], 'creation': 0, 'maintenance': 0})
        item['creation' if c['kind'] == 'criação' else 'maintenance'] += costs_between([c], first, last)
    costs_total = sum(i['creation'] + i['maintenance'] for i in by_project.values())
    received = sum(p['principal_cents']+p['interest_cents'] for p in payments)
    comparable = not filters['method'] and not filters['charge_status']
    return {'charges': charges, 'payments': payments, 'costs': list(by_project.values()), 'costs_total': costs_total,
            'cost_period': (first.isoformat(), last.isoformat()), 'profit': received - costs_total if comparable else None,
            'forecast': sum(c['amount_cents'] for c in charges if not c['cancelled']) if not filters['method'] else None,
            'pending': sum(max(0, c['amount_cents']-c['paid']) for c in charges if not c['cancelled']) if not filters['method'] else None,
            'received': sum(p['principal_cents']+p['interest_cents'] for p in payments)}

@app.get('/relatorios')
def reports():
    filters = report_filters(request.args)
    data = financial_report(filters)
    return render_template('reports.html', filters=filters, data=data, **report_options())

def report_options():
    return {'clients': db().execute('SELECT id,name FROM clients ORDER BY name').fetchall(), 'projects': db().execute('SELECT id,name FROM projects ORDER BY name').fetchall(), 'plans': db().execute('SELECT id,name,deleted FROM plans ORDER BY name').fetchall(), 'project_statuses': [r[0] for r in db().execute('SELECT DISTINCT status FROM projects ORDER BY status')], 'methods': PAYMENT_METHODS}

@app.get('/relatorios.csv')
def reports_csv():
    filters = report_filters(request.args)
    data = financial_report(filters)
    out = io.StringIO(newline='')
    writer = csv.writer(out)
    def write(values): writer.writerow([csv_safe(value) for value in values])
    write(['Relatório financeiro', 'Centavos', 'Período de vencimento para cobranças; de pagamento para recebimentos'])
    write(['Início', filters['start'], 'Fim', filters['end'], 'Cliente ID', filters['client_id'], 'Projeto ID', filters['project_id'], 'Forma', filters['method']])
    write(['Plano ID', filters['plan_id'], 'Modelo', filters['model'], 'Situação do projeto', filters['project_status'], 'Situação da cobrança atual', filters['charge_status']])
    write(['Pendente é o saldo atual; estornos lógicos são excluídos retroativamente. Valores de cobrança são indisponíveis ao filtrar por forma.'])
    write(['Previsto', data['forecast'] if data['forecast'] is not None else 'não aplicável'])
    write(['Recebido', data['received']])
    write(['Pendente', data['pending'] if data['pending'] is not None else 'não aplicável'])
    write(['Custos', data['costs_total'], 'de', data['cost_period'][0], 'a', data['cost_period'][1]])
    write(['Lucro', data['profit'] if data['profit'] is not None else 'não aplicável (filtro por forma ou situação da cobrança)'])
    write(['Cobranças: cliente', 'projeto', 'tipo', 'vencimento', 'previsto_centavos', 'principal_pago_total_centavos', 'pendente_centavos', 'situação atual'])
    for c in data['charges']:
        write([c['client'], c['project'], c['kind'], c['due'], c['amount_cents'], c['paid'], 0 if c['cancelled'] else max(0, c['amount_cents']-c['paid']), c['charge_status']])
    write(['Custos: cliente', 'projeto', 'criação_centavos', 'manutenção_centavos', 'total_centavos'])
    for c in data['costs']:
        write([c['client'], c['project'], c['creation'], c['maintenance'], c['creation'] + c['maintenance']])
    write(['Recebimentos: cliente', 'projeto', 'tipo', 'data', 'forma', 'principal_centavos', 'juros_centavos'])
    for p in data['payments']:
        write([p['client'], p['project'], p['kind'], p['paid_on'], p['method'], p['principal_cents'], p['interest_cents']])
    return send_file(io.BytesIO(out.getvalue().encode('utf-8-sig')), mimetype='text/csv', as_attachment=True, download_name='relatorio-financeiro.csv')

@app.get('/relatorios.pdf')
def reports_pdf():
    filters = report_filters(request.args)
    data = financial_report(filters)
    styles = getSampleStyleSheet()
    body = styles['BodyText']
    def text(value):
        cleaned = ''.join(ch for ch in str(value) if ch in '\n\t' or ord(ch) >= 32)
        return Paragraph(escape(cleaned).replace('\n', '<br/>'), body)
    def money_text(value): return app.jinja_env.filters['brl'](value) if value is not None else 'não aplicável'
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=30, rightMargin=30, topMargin=30, bottomMargin=30)
    elements = [Paragraph('Relatório financeiro', styles['Title']), text('Cobranças por vencimento; recebimentos por data de pagamento. Pendente é o saldo atual das cobranças selecionadas. Estornos lógicos são excluídos retroativamente. Sem juros sugeridos. Valores de cobrança não se aplicam ao filtro por forma. Recebimentos incluem pagamentos de cobranças canceladas.'), text('Filtros: início ' + (filters['start'] or 'todos') + ', fim ' + (filters['end'] or 'todos') + ', cliente ID ' + (filters['client_id'] or 'todos') + ', projeto ID ' + (filters['project_id'] or 'todos') + ', forma ' + (filters['method'] or 'todas')), Spacer(1, 8), text('Previsto: ' + money_text(data['forecast']) + ' | Recebido: ' + money_text(data['received']) + ' | Pendente: ' + money_text(data['pending'])), Spacer(1, 8)]
    elements.insert(2, text('Plano ID: ' + (filters['plan_id'] or 'todos') + ' · Modelo: ' + (filters['model'] or 'todos') + ' · Situação do projeto: ' + (filters['project_status'] or 'todas') + ' · Situação atual da cobrança: ' + (filters['charge_status'] or 'todas')))
    elements.append(Paragraph('Cobranças', styles['Heading2']))
    for c in data['charges']:
        elements.append(text(f"{c['client']} · {c['project']} · {c['kind']} · {c['due']} · {c['charge_status']} · valor {money_text(c['amount_cents'])} · pago {money_text(c['paid'])} · pendente {money_text(0 if c['cancelled'] else max(0,c['amount_cents']-c['paid']))}"))
    if not data['charges']: elements.append(text('Nenhuma cobrança selecionada ou valores não aplicáveis ao filtro de forma.'))
    elements.append(Paragraph('Custos e lucro', styles['Heading2']))
    elements.append(text('Custos de ' + data['cost_period'][0] + ' a ' + data['cost_period'][1] + ': ' + money_text(data['costs_total']) + ' | Lucro (recebido − custos): ' + money_text(data['profit'])))
    for c in data['costs']:
        elements.append(text(f"{c['client']} · {c['project']} · criação {money_text(c['creation'])} · manutenção {money_text(c['maintenance'])}"))
    elements.append(Paragraph('Recebimentos', styles['Heading2']))
    for p in data['payments']:
        elements.append(text(f"{p['client']} · {p['project']} · {p['kind']} · {p['paid_on']} · {p['method']} · principal {money_text(p['principal_cents'])} · juros {money_text(p['interest_cents'])}"))
    if not data['payments']: elements.append(text('Nenhum recebimento selecionado.'))
    doc.build(elements)
    buf.seek(0)
    return send_file(buf, mimetype='application/pdf', as_attachment=True, download_name='relatorio-financeiro.pdf')

def operational_report(filters):
    if filters['method'] or filters['charge_status']:
        abort(400, 'Filtro financeiro não se aplica ao relatório operacional')
    project_where, project_args = report_project_conditions(filters)
    client_where, client_args = [], []
    if filters['client_id']:
        client_where.append('cl.id=?')
        client_args.append(filters['client_id'])
    if project_where:
        client_where.append('EXISTS (SELECT 1 FROM projects p WHERE p.client_id=cl.id AND ' + ' AND '.join(project_where) + ')')
        client_args.extend(project_args)
    if filters['client_status']:
        client_where.append('cl.active=?')
        client_args.append(1 if filters['client_status'] == 'ativo' else 0)
    def period(where, args, column):
        for key, op in (('start', '>='), ('end', '<=')):
            if filters[key]:
                where.append(column + op + '?')
                args.append(filters[key])
    cw, ca = list(client_where), list(client_args)
    period(cw, ca, 'substr(cl.created_at,1,10)')
    clients = db().execute('SELECT cl.id,cl.name,cl.company,cl.active,cl.created_at FROM clients cl WHERE ' + (' AND '.join(cw) or '1=1') + ' ORDER BY cl.name,cl.id', ca).fetchall()
    dw, da = list(client_where), list(client_args)
    if filters['diagnostic_status']:
        dw.append('d.status=?')
        da.append(filters['diagnostic_status'])
    period(dw, da, 'd.requested')
    diagnostics = db().execute('SELECT d.id,d.status,d.realized,d.requested,d.completed,d.sent,cl.name client FROM diagnostics d JOIN clients cl ON cl.id=d.client_id WHERE ' + (' AND '.join(dw) or '1=1') + ' ORDER BY d.id', da).fetchall()
    sw, sa = list(client_where), list(client_args)
    if project_where:
        sw.extend(project_where)
        sa.extend(project_args)
    if filters['stage_status']:
        sw.append('s.status=?')
        sa.append(filters['stage_status'])
    period(sw, sa, 's.started')
    stages = db().execute('SELECT p.id project_id,p.name project,p.model,p.status project_status,cl.name client,s.name stage,s.status stage_status,s.started,s.completed FROM stages s JOIN projects p ON p.id=s.project_id JOIN clients cl ON cl.id=p.client_id WHERE ' + (' AND '.join(sw) or '1=1') + ' ORDER BY p.id,s.id', sa).fetchall()
    grouped = {}
    for s in stages:
        grouped.setdefault((s['stage'], s['stage_status']), set()).add(s['project_id'])
    return {'clients': clients, 'diagnostics': diagnostics, 'stages': stages, 'stage_counts': [(stage, status, len(ids)) for (stage, status), ids in sorted(grouped.items())], 'active': sum(c['active'] == 1 for c in clients), 'inactive': sum(c['active'] == 0 for c in clients), 'realized': sum(d['realized'] == 1 for d in diagnostics), 'pending_diagnostics': sum(d['status'] in ('pendente','em análise') for d in diagnostics)}

@app.get('/relatorios/operacionais')
def operational_reports():
    filters = report_filters(request.args)
    return render_template('operational_reports.html', filters=filters, data=operational_report(filters), **report_options())

def operational_rows(data):
    rows = [['Clientes', 'Nome', 'Empresa', 'Situação', 'Cadastro']]
    rows += [['Cliente', c['name'], c['company'] or '', 'ativo' if c['active'] else 'inativo', c['created_at']] for c in data['clients']]
    rows.append(['Diagnósticos', 'Cliente', 'Situação', 'Realizado', 'Solicitação', 'Conclusão', 'Envio'])
    rows += [['Diagnóstico', d['client'], d['status'], 'sim' if d['realized'] else 'não', d['requested'] or '', d['completed'] or '', d['sent'] or ''] for d in data['diagnostics']]
    rows.append(['Contagem de projetos por etapa e situação', 'Etapa', 'Situação', 'Projetos distintos'])
    rows += [['Contagem', stage, status, count] for stage, status, count in data['stage_counts']]
    rows.append(['Etapas', 'Cliente', 'Projeto', 'Modelo', 'Situação do projeto', 'Etapa', 'Situação da etapa', 'Início', 'Conclusão'])
    rows += [['Etapa', s['client'], s['project'], s['model'], s['project_status'], s['stage'], s['stage_status'], s['started'] or '', s['completed'] or ''] for s in data['stages']]
    return rows

@app.get('/relatorios/operacionais.csv')
def operational_csv():
    filters = report_filters(request.args)
    data = operational_report(filters)
    out = io.StringIO(newline='')
    writer = csv.writer(out)
    rows = [['Relatório operacional', 'Datas: cadastro do cliente, solicitação do diagnóstico e início da etapa; registros sem data são excluídos ao filtrar período.'], ['Filtros de projeto, plano, modelo e situação selecionam clientes e diagnósticos pelo cliente vinculado; diagnóstico não está vinculado ao projeto. Situação de cliente afeta todos; situação de diagnóstico ou etapa só afeta o respectivo grupo.'], ['Filtros'] + [f'{key}: {value or "todos"}' for key, value in filters.items()], ['Clientes ativos', data['active'], 'inativos', data['inactive'], 'Diagnósticos realizados', data['realized'], 'pendentes/em análise', data['pending_diagnostics'], 'Etapas', len(data['stages'])]] + operational_rows(data)
    for values in rows: writer.writerow([csv_safe(value) for value in values])
    return send_file(io.BytesIO(out.getvalue().encode('utf-8-sig')), mimetype='text/csv', as_attachment=True, download_name='relatorio-operacional.csv')

@app.get('/relatorios/operacionais.pdf')
def operational_pdf():
    filters = report_filters(request.args)
    data = operational_report(filters)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=30, rightMargin=30, topMargin=30, bottomMargin=30)
    styles = getSampleStyleSheet()
    def text(value):
        cleaned = ''.join(ch for ch in str(value) if ch in '\n\t' or ord(ch) >= 32)
        return Paragraph(escape(cleaned).replace('\n', '<br/>'), styles['BodyText'])
    elements = [Paragraph('Relatório operacional', styles['Title']), text('Período: cadastro do cliente, solicitação do diagnóstico e início da etapa. Registros sem data são excluídos quando há período.'), text('Filtros de projeto, plano, modelo e situação selecionam clientes e diagnósticos pelo cliente vinculado; diagnóstico não está vinculado ao projeto. Situação de cliente afeta todos; situação de diagnóstico ou etapa só afeta o respectivo grupo.'), text('Filtros: ' + ' · '.join(f'{key}: {value or "todos"}' for key, value in filters.items())), text(f"Clientes ativos: {data['active']} · inativos: {data['inactive']} · diagnósticos realizados: {data['realized']} · pendentes/em análise: {data['pending_diagnostics']} · etapas: {len(data['stages'])}"), Spacer(1, 8)]
    elements.extend(text(' · '.join(str(v) for v in values)) for values in operational_rows(data))
    doc.build(elements)
    buf.seek(0)
    return send_file(buf, mimetype='application/pdf', as_attachment=True, download_name='relatorio-operacional.pdf')

@app.get('/exportar.csv')
def export_csv():
    out=io.StringIO(newline=''); writer=csv.writer(out)
    writer.writerow(['cliente','projeto','tipo','vencimento','valor_centavos','pago_centavos','cancelada','saldo_centavos'])
    for item in db().execute('SELECT cl.name,p.name,c.kind,c.due,c.amount_cents,coalesce((SELECT sum(principal_cents) FROM active_payments WHERE charge_id=c.id),0) paid,c.cancelled FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id'):
        writer.writerow([csv_safe(v) for v in (*item[:6], 'sim' if item['cancelled'] else 'não', 0 if item['cancelled'] else max(0,item['amount_cents']-item['paid']))])
    return send_file(io.BytesIO(out.getvalue().encode('utf-8-sig')),mimetype='text/csv',as_attachment=True,download_name='cobrancas.csv')

if __name__ == '__main__':
    if not app.config['SECRET_KEY'] or len(app.config['SECRET_KEY']) < 32:
        raise SystemExit('Defina HEISUS_SECRET aleatório com pelo menos 32 caracteres.')
    with app.app_context(): init_db()
    app.run(host='127.0.0.1', port=5050, debug=False)
