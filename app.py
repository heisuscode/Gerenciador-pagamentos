import csv
import io
import json
import os
import secrets
import sqlite3
from datetime import date
from decimal import Decimal, InvalidOperation
from functools import wraps
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, abort, flash, g, redirect, render_template, request, send_file, session, url_for
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from werkzeug.security import check_password_hash, generate_password_hash
from finance import entry, installment_day, interest, money

ROOT = Path(__file__).resolve().parent
app = Flask(__name__)
app.config.update(SECRET_KEY=os.environ.get('HEISUS_SECRET'), DATABASE=os.environ.get('HEISUS_DB', str(ROOT / 'instance' / 'gestao.sqlite3')), SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE='Strict', SESSION_COOKIE_SECURE=os.environ.get('HEISUS_HTTPS') == '1', MAX_CONTENT_LENGTH=2 * 1024 * 1024)

def db():
    if 'db' not in g:
        g.db = sqlite3.connect(app.config['DATABASE'])
        g.db.row_factory = sqlite3.Row
        g.db.execute('PRAGMA foreign_keys=ON')
    return g.db

@app.teardown_appcontext
def close_db(_error):
    if 'db' in g:
        g.db.close()

def init_db():
    Path(app.config['DATABASE']).parent.mkdir(parents=True, exist_ok=True)
    db().executescript((ROOT / 'schema.sql').read_text(encoding='utf-8'))
    db().commit()

def csrf():
    return session.setdefault('csrf', secrets.token_urlsafe(32))

app.jinja_env.globals['csrf'] = csrf
app.jinja_env.filters['brl'] = lambda cents: f'R$ {int(cents or 0)/100:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')

@app.before_request
def security():
    if not app.config['SECRET_KEY']:
        abort(503, 'Configure HEISUS_SECRET antes de iniciar.')
    if request.method == 'POST':
        if not secrets.compare_digest(session.get('csrf', ''), request.form.get('csrf', '')) or not session.get('csrf'):
            abort(403)
    if request.endpoint not in ('login', 'static') and not session.get('user_id'):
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

@app.route('/login', methods=['GET','POST'])
def login():
    if request.method == 'POST':
        user = db().execute('SELECT * FROM users WHERE email=?', (request.form.get('email','').strip().lower(),)).fetchone()
        if user and check_password_hash(user['password_hash'], request.form.get('password','')):
            session.clear()
            session['user_id'] = user['id']
            return redirect(url_for('dashboard'))
        flash('E-mail ou senha inválidos.')
    return render_template('login.html')

@app.post('/logout')
def logout():
    session.clear()
    return redirect(url_for('login'))

@app.get('/')
def dashboard():
    metrics = {name: db().execute(query).fetchone()[0] for name, query in {
        'Clientes': 'SELECT count(*) FROM clients WHERE active=1',
        'Projetos': 'SELECT count(*) FROM projects',
        'Em desenvolvimento': "SELECT count(*) FROM projects WHERE status='em desenvolvimento'",
        'Entregues': 'SELECT count(*) FROM projects WHERE delivered IS NOT NULL',
        'Diagnósticos pendentes': "SELECT count(*) FROM diagnostics WHERE status IN ('pendente','em análise')",
        'Cobranças abertas': 'SELECT count(*) FROM charges c WHERE cancelled=0 AND amount_cents > coalesce((SELECT sum(principal_cents) FROM payments WHERE charge_id=c.id),0)',
    }.items()}
    upcoming = db().execute('SELECT c.*,p.name project, cl.name client, c.amount_cents-coalesce((SELECT sum(principal_cents) FROM payments WHERE charge_id=c.id),0) balance FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id WHERE c.cancelled=0 AND balance>0 ORDER BY due LIMIT 10').fetchall()
    return render_template('dashboard.html', metrics=metrics, upcoming=upcoming, today=date.today().isoformat())

@app.route('/clientes', methods=['GET','POST'])
def clients():
    if request.method == 'POST':
        name = request.form.get('name','').strip()
        if not name: abort(400, 'Nome obrigatório')
        db().execute('INSERT INTO clients(name,company,document,phone,email,notes) VALUES (?,?,?,?,?,?)', tuple([name] + [request.form.get(k,'').strip() for k in ('company','document','phone','email','notes')]))
        audit('cliente criado', name); db().commit()
        return redirect(url_for('clients'))
    q = '%' + request.args.get('q','').strip() + '%'
    rows = db().execute('SELECT * FROM clients WHERE name LIKE ? OR company LIKE ? OR phone LIKE ? OR document LIKE ? ORDER BY name', (q,q,q,q)).fetchall()
    return render_template('clients.html', rows=rows)

@app.route('/clientes/<int:client_id>/editar', methods=['GET', 'POST'])
def edit_client(client_id):
    client = row('SELECT * FROM clients WHERE id=?', (client_id,))
    if request.method == 'POST':
        name = request.form.get('name', '').strip()
        reason = request.form.get('reason', '').strip()
        if not name or not reason:
            abort(400, 'Nome e motivo são obrigatórios')
        fields = [request.form.get(k, '').strip() for k in ('company', 'document', 'phone', 'email', 'notes')]
        active = int(request.form.get('active') == '1')
        before = dict(client)
        db().execute('UPDATE clients SET name=?,company=?,document=?,phone=?,email=?,notes=?,active=? WHERE id=?', [name] + fields + [active, client_id])
        audit('cliente corrigido', json.dumps({'id': client_id, 'motivo': reason, 'anterior': before}, ensure_ascii=False))
        db().commit()
        return redirect(url_for('clients'))
    return render_template('edit_client.html', client=client)

@app.route('/diagnosticos', methods=['GET','POST'])
def diagnostics():
    if request.method == 'POST':
        client_id = int(request.form['client_id']); row('SELECT id FROM clients WHERE id=?', (client_id,))
        status = request.form.get('status','pendente')
        if status not in ('não solicitado','pendente','em análise','concluído','enviado'): abort(400)
        fields = [request.form.get(k,'').strip() for k in ('requested','completed','mobile','speed','google_presence','contact','positives','problems','suggestions','link','sent')]
        db().execute('INSERT INTO diagnostics(client_id,status,realized,requested,completed,mobile,speed,google_presence,contact,positives,problems,suggestions,link,sent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [client_id,status,int(request.form.get('realized') == 'sim')] + fields)
        audit('diagnóstico criado', str(client_id)); db().commit(); return redirect(url_for('diagnostics'))
    return render_template('diagnostics.html', clients=db().execute('SELECT * FROM clients WHERE active=1 ORDER BY name').fetchall(), rows=db().execute('SELECT d.*,c.name FROM diagnostics d JOIN clients c ON c.id=d.client_id ORDER BY d.id DESC').fetchall())

def checked_url(value):
    value = value.strip()
    if value:
        try:
            parsed = urlsplit(value)
            if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
                abort(400, 'Link inválido')
        except ValueError:
            abort(400, 'Link inválido')
    return value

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

@app.route('/diagnosticos/<int:diagnostic_id>/editar', methods=['GET', 'POST'])
def edit_diagnostic(diagnostic_id):
    item = row('SELECT * FROM diagnostics WHERE id=?', (diagnostic_id,))
    if request.method == 'POST':
        reason = request.form.get('reason', '').strip()
        status = request.form.get('status', '')
        realized = request.form.get('realized', '')
        if not reason or status not in ('não solicitado', 'pendente', 'em análise', 'concluído', 'enviado') or realized not in ('sim', 'não'):
            abort(400, 'Dados inválidos')
        changes = {'status': status, 'realized': int(realized == 'sim')}
        for key in ('requested', 'completed', 'sent'):
            value = request.form.get(key, '').strip()
            changes[key] = iso(value) if value else None
        for key in ('mobile', 'speed', 'google_presence', 'contact', 'positives', 'problems', 'suggestions'):
            changes[key] = request.form.get(key, '').strip()
        changes['link'] = checked_url(request.form.get('link', ''))
        db().execute('UPDATE diagnostics SET status=:status,realized=:realized,requested=:requested,completed=:completed,sent=:sent,mobile=:mobile,speed=:speed,google_presence=:google_presence,contact=:contact,positives=:positives,problems=:problems,suggestions=:suggestions,link=:link WHERE id=:id', {**changes, 'id': diagnostic_id})
        record_change('diagnóstico corrigido', item, reason, changes)
        db().commit()
        return redirect(url_for('edit_diagnostic', diagnostic_id=diagnostic_id))
    return render_template('edit_diagnostic.html', item=item, history=change_history('diagnóstico corrigido', diagnostic_id))

@app.route('/projetos', methods=['GET','POST'])
def projects():
    if request.method == 'POST':
        client = int(request.form['client_id']); row('SELECT id FROM clients WHERE id=?', (client,))
        name = request.form.get('name','').strip(); model = request.form.get('model')
        if not name or model not in ('aluguel','venda'): abort(400)
        total = cents(request.form['total']); default_entry = int(entry(Decimal(total)/100)[0]*100)
        down = cents(request.form['entry']) if request.form.get('entry','').strip() else default_entry
        if down > total: abort(400)
        due = iso(request.form['entry_due'])
        cur = db().execute('INSERT INTO projects(client_id,name,description,kind,model,status,total_cents,entry_cents,monthly_cents,expected,site,repo,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', (client,name,request.form.get('description',''),request.form.get('kind',''),model,'aguardando entrada',total,down,cents(request.form.get('monthly','0') or '0'),request.form.get('expected') or None,request.form.get('site',''),request.form.get('repo',''),request.form.get('notes','')))
        project = cur.lastrowid
        db().executemany('INSERT INTO stages(project_id,name) VALUES (?,?)', [(project,s) for s in ('Briefing','Design','Desenvolvimento','Testes','Entrega')])
        db().execute('INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (?,?,?,?)', (project,'entrada',down,due))
        audit('projeto criado', str(project)); db().commit(); return redirect(url_for('project', project_id=project))
    return render_template('projects.html', clients=db().execute('SELECT * FROM clients WHERE active=1 ORDER BY name').fetchall(), rows=db().execute('SELECT p.*, c.name client FROM projects p JOIN clients c ON c.id=p.client_id ORDER BY p.id DESC').fetchall())

@app.get('/projetos/<int:project_id>')
def project(project_id):
    p = row('SELECT p.*,c.name client,c.company,c.document,c.phone FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?', (project_id,))
    return render_template('project.html', p=p, stages=db().execute('SELECT * FROM stages WHERE project_id=?', (project_id,)).fetchall(), charges=db().execute('SELECT c.*,coalesce((SELECT sum(principal_cents) FROM payments WHERE charge_id=c.id),0) paid FROM charges c WHERE project_id=? ORDER BY due', (project_id,)).fetchall(), contracts=db().execute('SELECT * FROM contracts WHERE project_id=? ORDER BY version DESC', (project_id,)).fetchall(), today=date.today().isoformat())

@app.route('/projetos/<int:project_id>/editar', methods=['GET', 'POST'])
def edit_project(project_id):
    item = row('SELECT * FROM projects WHERE id=?', (project_id,))
    if request.method == 'POST':
        name = request.form.get('name', '').strip()
        reason = request.form.get('reason', '').strip()
        if not name or not reason:
            abort(400, 'Nome e motivo são obrigatórios')
        expected = request.form.get('expected', '').strip()
        changes = {'name': name, 'expected': iso(expected) if expected else None}
        for key in ('description', 'kind', 'notes'):
            changes[key] = request.form.get(key, '').strip()
        for key in ('site', 'repo'):
            changes[key] = checked_url(request.form.get(key, ''))
        db().execute('UPDATE projects SET name=:name,expected=:expected,description=:description,kind=:kind,notes=:notes,site=:site,repo=:repo WHERE id=:id', {**changes, 'id': project_id})
        record_change('projeto corrigido', item, reason, changes)
        db().commit()
        return redirect(url_for('edit_project', project_id=project_id))
    return render_template('edit_project.html', item=item, history=change_history('projeto corrigido', project_id))

@app.post('/etapas/<int:stage_id>')
def stage(stage_id):
    stage_row = row('SELECT * FROM stages WHERE id=?', (stage_id,))
    status = request.form.get('status')
    if status not in ('não iniciada','em andamento','aguardando aprovação','concluída'): abort(400)
    db().execute('UPDATE stages SET status=?,notes=?,started=?,completed=?,approval=?,checklist=? WHERE id=?', (status,request.form.get('notes',''),request.form.get('started') or None,request.form.get('completed') or None,request.form.get('approval',''),request.form.get('checklist',''),stage_id))
    audit('etapa alterada', str(stage_id)); db().commit(); return redirect(url_for('project', project_id=stage_row['project_id']))

@app.post('/projetos/<int:project_id>/entrega')
def deliver(project_id):
    p = row('SELECT * FROM projects WHERE id=?', (project_id,))
    if p['delivered']: abort(409, 'Entrega já registrada; correção ainda não implementada.')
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

@app.route('/cobrancas/<int:charge_id>', methods=['GET','POST'])
def charge(charge_id):
    c = row('SELECT c.*,p.name project FROM charges c JOIN projects p ON p.id=c.project_id WHERE c.id=?', (charge_id,))
    pays = db().execute('SELECT * FROM payments WHERE charge_id=? ORDER BY paid_on,id', (charge_id,)).fetchall()
    balance = c['amount_cents'] - sum(x['principal_cents'] for x in pays)
    today = date.today(); due = date.fromisoformat(c['due'])
    accrued = interest(Decimal(c['amount_cents'])/100, due, [(date.fromisoformat(x['paid_on']),Decimal(x['principal_cents'])/100) for x in pays], today) if c['kind']=='mensalidade' else Decimal(0)
    suggested = max(Decimal(0), accrued - Decimal(sum(x['interest_cents'] for x in pays))/100)
    if request.method == 'POST':
        paid_on = iso(request.form.get('paid_on')); principal = cents(request.form.get('principal','0'))
        interest_cents = cents(request.form.get('interest','0')) if request.form.get('charge_interest') else 0
        method = request.form.get('method','')
        if c['cancelled'] or principal > balance or principal+interest_cents <= 0 or method not in ('Pix','dinheiro','transferência','cartão de crédito','cartão de débito','boleto','outra'): abort(400)
        db().execute('INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method,note) VALUES (?,?,?,?,?,?)', (charge_id,principal,interest_cents,paid_on,method,request.form.get('note','')))
        audit('pagamento registrado', str(charge_id)); db().commit(); return redirect(url_for('charge', charge_id=charge_id))
    return render_template('charge.html', c=c, pays=pays, balance=balance, suggested=suggested, today=today.isoformat())

@app.route('/projetos/<int:project_id>/contrato', methods=['GET','POST'])
def contract(project_id):
    p = row('SELECT p.*,c.name client,c.company,c.document FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?', (project_id,))
    if request.method == 'POST':
        body=request.form.get('body','').strip()
        if not body: abort(400)
        version=db().execute('SELECT coalesce(max(version),0)+1 FROM contracts WHERE project_id=?',(project_id,)).fetchone()[0]
        db().execute('INSERT INTO contracts(project_id,version,body) VALUES (?,?,?)',(project_id,version,body)); audit('contrato criado',str(project_id)); db().commit(); return redirect(url_for('project',project_id=project_id))
    template = f"MINUTA PARA REVISÃO JURÍDICA\n\nCONTRATANTE: {p['client']}, {p['company'] or ''}, CPF/CNPJ: {p['document'] or '[preencher]'}\nCONTRATADA: HeisusCode, [preencher identificação e endereço]\n\nOBJETO: {p['name']} — {p['description'] or '[detalhar entregas]'}\nModelo: {p['model']}. Investimento: R$ {p['total_cents']/100:.2f}. Entrada: R$ {p['entry_cents']/100:.2f}. Restante: R$ {(p['total_cents']-p['entry_cents'])/100:.2f}.\nMensalidade acordada: R$ {p['monthly_cents']/100:.2f}. O período mensal começa na entrega.\n\n[Preencher prazo, serviços, vencimento, responsabilidades, domínio, hospedagem, suporte, direitos, cancelamento e condições acordadas.]\n\n[Local, data e assinaturas]"
    return render_template('contract.html', p=p, body=template)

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

@app.get('/exportar.csv')
def export_csv():
    out=io.StringIO(newline=''); writer=csv.writer(out)
    writer.writerow(['cliente','projeto','tipo','vencimento','valor_centavos','pago_centavos'])
    for item in db().execute('SELECT cl.name,p.name,c.kind,c.due,c.amount_cents,coalesce((SELECT sum(principal_cents) FROM payments WHERE charge_id=c.id),0) FROM charges c JOIN projects p ON p.id=c.project_id JOIN clients cl ON cl.id=p.client_id'):
        writer.writerow(["'"+str(v) if isinstance(v,str) and v.startswith(('=','+','-','@','\t','\r')) else v for v in item])
    return send_file(io.BytesIO(out.getvalue().encode('utf-8-sig')),mimetype='text/csv',as_attachment=True,download_name='cobrancas.csv')

if __name__ == '__main__':
    if not app.config['SECRET_KEY'] or len(app.config['SECRET_KEY']) < 32:
        raise SystemExit('Defina HEISUS_SECRET aleatório com pelo menos 32 caracteres.')
    with app.app_context(): init_db()
    app.run(host='127.0.0.1', port=5050, debug=False)
