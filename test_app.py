from datetime import date
from decimal import Decimal
import pytest
from werkzeug.security import generate_password_hash
from app import app, db, init_db
from finance import entry, installment_day, interest

@pytest.fixture
def client(tmp_path):
    app.config.update(TESTING=True, SECRET_KEY='x'*40, DATABASE=str(tmp_path/'test.sqlite'))
    with app.app_context():
        init_db()
        db().execute('INSERT INTO users(email,password_hash) VALUES (?,?)',('admin@example.test',generate_password_hash('uma senha longa de teste')))
        db().commit()
    yield app.test_client()

def token(client):
    with client.session_transaction() as session:
        return session['csrf']

def post(client, url, **values):
    values['csrf'] = token(client)
    return client.post(url, data=values)

def test_calculos():
    assert entry('200') == (Decimal('100.00'),Decimal('100.00'))
    assert entry('199.99') == (Decimal('100.00'),Decimal('99.99'))
    assert installment_day(date(2024,1,31),1) == date(2024,2,29)
    assert installment_day(date(2024,1,31),2) == date(2024,3,31)
    assert interest(150,date(2025,1,1),[],date(2025,1,4)) == Decimal('22.50')
    assert interest(150,date(2025,1,1),[(date(2025,1,3),50)],date(2025,1,5)) == Decimal('25.00')

def test_access_control(client):
    assert client.get('/').status_code == 302
    assert client.post('/clientes',data={'name':'X'}).status_code == 403
    client.get('/login')
    assert post(client,'/login',email='wrong@example.test',password='wrong').status_code == 200
    assert client.get('/').status_code == 302

def test_full_scenario(client):
    client.get('/login')
    assert post(client,'/login',email='admin@example.test',password='uma senha longa de teste').status_code == 302
    client.get('/')
    assert post(client,'/clientes',name='Cliente',company='Empresa').status_code == 302
    assert post(client,'/diagnosticos',client_id='1',status='concluído',realized='sim').status_code == 302
    assert post(client,'/projetos',client_id='1',name='Site',model='aluguel',total='200',monthly='150',entry_due='2025-01-01').status_code == 302
    assert post(client,'/cobrancas/1',principal='100',paid_on='2025-01-01',method='Pix').status_code == 302
    assert post(client,'/etapas/1',status='concluída', started='2025-01-01', completed='2025-01-02', approval_state='não aplicável', reason='Registro').status_code == 302
    assert post(client,'/projetos/1/contrato',body='Minuta revisável').status_code == 302
    assert client.get('/contratos/1/pdf').data.startswith(b'%PDF')
    assert post(client,'/projetos/1/entrega',delivered='2025-01-31',first_due='2025-02-28').status_code == 302
    assert post(client,'/cobrancas/2',principal='100',paid_on='2025-01-31',method='Pix').status_code == 302
    assert post(client,'/cobrancas/3',principal='100',paid_on='2025-03-03',method='Pix',charge_interest='on',interest='22.50').status_code == 302
    with app.app_context():
        assert db().execute("SELECT count(*) FROM charges WHERE kind='mensalidade'").fetchone()[0] == 12
        assert db().execute('SELECT interest_cents FROM payments WHERE charge_id=3').fetchone()[0] == 2250

def test_default_schedule_at_month_end(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa')
    post(client, '/projetos', client_id='1', name='Site', model='aluguel', total='200', monthly='150', entry_due='2024-01-01')
    assert post(client, '/projetos/1/entrega', delivered='2024-01-31').status_code == 302
    with app.app_context():
        dues = [r[0] for r in db().execute("SELECT due FROM charges WHERE kind='mensalidade' ORDER BY due LIMIT 3")]
        assert dues == ['2024-02-29','2024-03-31','2024-04-30']

def test_client_edit_archive_and_audit(client):
    assert client.get('/clientes/1/editar').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Original', company='Empresa')
    assert post(client, '/clientes/1/editar', name='Alterado', reason='', active='0').status_code == 400
    assert post(client, '/clientes/1/editar', name='Alterado', reason='Correção', active='0').status_code == 302
    with app.app_context():
        c = db().execute('SELECT * FROM clients WHERE id=1').fetchone()
        assert c['name'] == 'Alterado' and c['active'] == 0
        audit_row = db().execute("SELECT details FROM audit WHERE event='cliente corrigido'").fetchone()
        assert 'Original' in audit_row['details'] and 'Correção' in audit_row['details']
    assert b'arquivado' in client.get('/clientes').data

def test_project_and_diagnostic_corrections(client):
    import json
    assert client.get('/projetos/1/editar').status_code == 302
    assert client.get('/diagnosticos/1/editar').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa')
    post(client, '/diagnosticos', client_id='1', status='pendente', mobile='Antes')
    post(client, '/projetos', client_id='1', name='Antes', model='aluguel', total='200', monthly='150', entry_due='2025-01-01')
    assert client.post('/projetos/1/editar', data={'name': 'X', 'reason': 'X'}).status_code == 403
    assert post(client, '/projetos/1/editar', name='Novo', reason='', site='https://example.test').status_code == 400
    assert post(client, '/projetos/1/editar', name='Novo', reason='Correção', site='javascript:alert(1)').status_code == 400
    assert post(client, '/projetos/1/editar', name='Novo', reason='Correção', site='https://example.test', total='999', model='venda').status_code == 302
    assert post(client, '/diagnosticos/1/editar', reason='Correção', status='inválido', realized='sim').status_code == 400
    assert post(client, '/diagnosticos/1/editar', reason='Correção', status='concluído', realized='sim', completed='2025-99-01').status_code == 400
    assert post(client, '/diagnosticos/1/editar', reason='Correção', status='concluído', realized='sim', completed='2025-01-01', mobile='Depois').status_code == 302
    assert b'Corre' in client.get('/projetos/1/editar').data
    assert b'Depois' in client.get('/diagnosticos/1/editar').data
    assert client.get('/projetos/999/editar').status_code == 404
    with app.app_context():
        p = db().execute('SELECT * FROM projects WHERE id=1').fetchone()
        assert (p['name'], p['model'], p['total_cents'], p['monthly_cents']) == ('Novo', 'aluguel', 20000, 15000)
        assert db().execute('SELECT amount_cents FROM charges WHERE project_id=1').fetchone()[0] == 10000
        history = [json.loads(r['details']) for r in db().execute("SELECT details FROM audit WHERE event IN ('projeto corrigido','diagnóstico corrigido') ORDER BY id")]
        assert len(history) == 2
        assert history[0]['anterior']['name'] == 'Antes' and history[0]['novo']['name'] == 'Novo'
        assert history[1]['anterior']['mobile'] == 'Antes' and history[1]['novo']['mobile'] == 'Depois'
        assert all(h['motivo'] == 'Correção' and h['usuario_id'] == 1 for h in history)

def test_plans_migration_and_edit(client):
    assert client.get('/planos').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/planos')
    assert post(client, '/planos/1/editar', name='Vitrine', initial='200', monthly='150', deadline='5 dias', active='1', reason='').status_code == 400
    assert post(client, '/planos/1/editar', name='Vitrine novo', initial='200', monthly='150', deadline='5 dias', active='0', reason='Revisão').status_code == 302
    assert post(client, '/planos/2/excluir', reason='Retirado').status_code == 400
    assert post(client, '/planos/2/excluir', reason='Retirado', confirm='sim').status_code == 302
    assert post(client, '/planos', name='Novo', initial='500', monthly='50', deadline='7 dias').status_code == 302
    with app.app_context():
        init_db()
        assert db().execute('SELECT count(*) FROM plans').fetchone()[0] == 4
        assert db().execute('SELECT name,active FROM plans WHERE id=1').fetchone()[:] == ('Vitrine novo', 0)
        assert db().execute('SELECT deleted FROM plans WHERE id=2').fetchone()[0] == 1

def test_cancellation_preserves_financial_history(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa')
    post(client, '/projetos', client_id='1', name='Site', model='aluguel', total='200', monthly='150', entry_due='2025-01-01')
    post(client, '/projetos/1/contrato', body='Contrato preservado')
    post(client, '/projetos/1/entrega', delivered='2025-01-01')
    post(client, '/cobrancas/3', principal='25', paid_on='2025-02-01', method='Pix')
    assert post(client, '/projetos/1/cancelamento', notice_date='2025-01-10', desired_date='2025-01-09', treatment='Acordado').status_code == 400
    assert post(client, '/projetos/1/cancelamento', notice_date='2025-01-10', desired_date='2025-01-15', treatment='Acordado').status_code == 302
    assert 'inferior a sete dias' in client.get('/projetos/1/cancelamento').get_data(as_text=True)
    assert post(client, '/projetos/1/cancelamento', notice_date='2025-01-10', desired_date='2025-01-20', treatment='Acordado').status_code == 409
    assert post(client, '/cancelamentos/1/situacao', status='agendado', reason='Agendamento').status_code == 302
    assert post(client, '/cancelamentos/1/encerrar', effective_date='2025-01-15', reason='Fim').status_code == 400
    assert post(client, '/cancelamentos/1/encerrar', effective_date='2999-01-01', reason='Fim', confirm='sim').status_code == 400
    assert post(client, '/cancelamentos/1/encerrar', effective_date='2025-01-15', reason='Fim', confirm='sim').status_code == 302
    assert post(client, '/cancelamentos/1/encerrar', effective_date='2025-01-15', reason='Fim', confirm='sim').status_code == 409
    with app.app_context():
        assert db().execute('SELECT count(*) FROM charges').fetchone()[0] == 14
        assert db().execute('SELECT sum(cancelled) FROM charges').fetchone()[0] == 0
        assert db().execute('SELECT principal_cents FROM payments').fetchone()[0] == 2500
        assert db().execute('SELECT body FROM contracts').fetchone()[0] == 'Contrato preservado'
        assert db().execute('SELECT status FROM projects').fetchone()[0] == 'cancelado'

def test_upgrade_existing_database(tmp_path):
    import sqlite3
    from pathlib import Path
    path = tmp_path / 'old.sqlite'
    with sqlite3.connect(path) as old:
        old.executescript(Path('schema.sql').read_text(encoding='utf-8'))
        old.execute("INSERT INTO clients(name) VALUES ('Cliente anterior')")
        old.execute("INSERT INTO diagnostics(client_id,status,realized) VALUES (1,'pendente',0)")
        old.execute("INSERT INTO audit(event,details) VALUES ('cliente corrigido','{\"id\":1,\"motivo\":\"Legado\",\"anterior\":{\"name\":\"Antigo\"}}')")
        old.execute("INSERT INTO projects(client_id,name,model,status,total_cents,entry_cents) VALUES (1,'Antigo','venda','entregue',10000,5000)")
        old.execute("INSERT INTO stages(project_id,name,status,started,approval,checklist) VALUES (1,'Design','em andamento','2025-01-01','Anotação antiga','Item antigo')")
        old.execute("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'entrada',5000,'2025-01-01')")
        old.execute("INSERT INTO payments(charge_id,principal_cents,interest_cents,paid_on,method) VALUES (1,5000,100,'2025-01-01','Pix')")
    app.config.update(TESTING=True, SECRET_KEY='x'*40, DATABASE=str(path))
    with app.app_context():
        init_db()
        init_db()
        assert db().execute('SELECT name FROM clients').fetchone()[0] == 'Cliente anterior'
        assert db().execute('SELECT whatsapp,address,instagram,website,business_area FROM clients').fetchone()[:] == (None, None, None, None, None)
        assert db().execute('SELECT status,responsible,whatsapp,analyzed_url FROM diagnostics').fetchone()[:] == ('pendente', None, None, None)
        assert db().execute('SELECT count(*) FROM plans').fetchone()[0] == 3
        assert db().execute('SELECT count(*) FROM schema_migrations').fetchone()[0] == 13
        old_payment = db().execute('SELECT interest_cents,interest_rate_pct,interest_calculated_on FROM payments').fetchone()
        assert old_payment[:] == (100, None, None)
        assert db().execute('SELECT imported,import_key FROM projects').fetchone()[:] == (0, None)
        assert db().execute('SELECT domain_name,domain_renewal,hosting_provider,hosting_renewal FROM projects').fetchone()[:] == (None, None, None, None)
        assert db().execute('SELECT count(*) FROM active_payments').fetchone()[0] == 1
        assert db().execute('SELECT daily_rate_pct FROM finance_settings').fetchone()[0] == '5'
        legacy = db().execute('SELECT approval,checklist,approval_state,approval_date,approval_by FROM stages').fetchone()
        assert legacy[:] == ('Anotação antiga', 'Item antigo', 'não informado', None, None)

def test_plan_snapshot_individual_values_and_contract_versions(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente')
    assert post(client, '/projetos', client_id='1', name='Projeto', model='aluguel', total='250', entry='125', monthly='100', entry_due='2025-01-01', plan_id='999').status_code == 400
    assert post(client, '/projetos', client_id='1', name='Projeto', model='aluguel', total='250', entry='125', monthly='100', entry_due='2025-01-01', plan_id='1', contracted_services='Serviço acordado').status_code == 302
    assert 'Serviço acordado' in client.get('/projetos/1/contrato').get_data(as_text=True)
    post(client, '/projetos/1/contrato', body='Versão anterior')
    post(client, '/planos/1/editar', name='Renomeado', initial='500', monthly='300', deadline='20 dias', services='Mudou', active='1', reason='Revisão')
    with app.app_context():
        p = db().execute('SELECT * FROM projects').fetchone()
        assert (p['plan_name'], p['plan_initial_cents'], p['plan_monthly_cents'], p['contracted_services']) == ('Vitrine', 19990, 14990, 'Serviço acordado')
    assert 'Vitrine' in client.get('/projetos/1').get_data(as_text=True)
    assert 'Serviço acordado' in client.get('/projetos/1/contrato').get_data(as_text=True)
    assert post(client, '/projetos/1/plano', action='valores', total='300', entry='301', monthly='110', reason='Acordo').status_code == 400
    assert post(client, '/projetos/1/plano', action='valores', total='300', entry='150', monthly='110', reason='Acordo').status_code == 302
    assert post(client, '/projetos/1/plano', action='servicos', contracted_services='Serviço novo', reason='Aditivo').status_code == 302
    with app.app_context():
        assert db().execute('SELECT amount_cents FROM charges').fetchone()[0] == 15000
        assert db().execute('SELECT body FROM contracts').fetchone()[0] == 'Versão anterior'
    post(client, '/cobrancas/1', principal='10', paid_on='2025-01-01', method='Pix')
    assert post(client, '/projetos/1/plano', action='valores', total='400', entry='200', monthly='110', reason='Acordo').status_code == 409
    assert post(client, '/projetos/1/plano', action='vincular', plan_id='1', reason='Atualização').status_code == 302
    with app.app_context():
        p = db().execute('SELECT * FROM projects').fetchone()
        assert (p['plan_name'], p['plan_initial_cents'], p['total_cents']) == ('Renomeado', 50000, 30000)
        assert db().execute('SELECT body FROM contracts').fetchone()[0] == 'Versão anterior'

def test_attach_plan_to_existing_project(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa')
    post(client, '/projetos', client_id='1', name='Existente', model='venda', total='700', monthly='0', entry_due='2025-01-01')
    assert post(client, '/projetos/1/plano', action='vincular', plan_id='1', reason='').status_code == 400
    post(client, '/planos/1/editar', name='Vitrine', initial='199.90', monthly='149.90', deadline='5 dias', active='0', reason='Pausa')
    assert post(client, '/projetos/1/plano', action='vincular', plan_id='1', reason='Escolha').status_code == 400
    assert post(client, '/projetos/1/plano', action='vincular', plan_id='2', reason='Escolha').status_code == 302
    with app.app_context():
        p = db().execute('SELECT * FROM projects').fetchone()
        assert p['plan_name'] == 'Negócio' and p['total_cents'] == 70000

def test_user_administration_and_session_revocation(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/usuarios')
    assert client.post('/usuarios', data={'email': 'membro@example.test'}).status_code == 403
    assert post(client, '/usuarios', email='membro@example.test', password='senha longa de membro', password_confirm='senha longa de membro', role='membro').status_code == 302
    assert post(client, '/usuarios/1/situacao', active='0', reason='Teste', confirm='sim').status_code == 409
    assert post(client, '/usuarios', email='outro@example.test', password='senha longa de outro', password_confirm='senha longa de outro', role='admin').status_code == 302
    member = app.test_client()
    member.get('/login')
    post(member, '/login', email='membro@example.test', password='senha longa de membro')
    old_cookie = member.get_cookie('session').value
    assert member.get('/').status_code == 200
    assert member.get('/usuarios').status_code == 403
    assert member.get('/configuracoes/juros').status_code == 403
    assert member.get('/configuracoes/alertas').status_code == 403
    assert post(member, '/configuracoes/alertas', advance_days='1', reason='Teste').status_code == 403
    assert post(member, '/configuracoes/juros', daily_rate_pct='20', reason='Teste').status_code == 403
    assert post(member, '/usuarios/1/situacao', active='0', reason='Teste', confirm='sim').status_code == 403
    assert post(client, '/usuarios/2/situacao', active='0', reason='Teste').status_code == 400
    assert post(client, '/usuarios/2/situacao', active='0', reason='Teste', confirm='sim').status_code == 302
    assert member.get('/').status_code == 302
    assert post(client, '/usuarios/2/situacao', active='1', reason='Retorno', confirm='sim').status_code == 302
    member.set_cookie('session', old_cookie)
    assert member.get('/').status_code == 302
    assert post(client, '/usuarios/1/situacao', active='0', reason='Troca', confirm='sim').status_code == 302
    assert client.get('/').status_code == 302
    with app.app_context():
        logs = ' '.join(r[0] or '' for r in db().execute('SELECT details FROM audit'))
        assert 'senha longa' not in logs
        assert db().execute("SELECT count(*) FROM users WHERE role='admin' AND active=1").fetchone()[0] == 1

def test_login_limits_survive_sessions_and_expire(client, monkeypatch):
    import app as module
    clock = [1000000]
    monkeypatch.setattr(module.time, 'time', lambda: clock[0])
    client.get('/login')
    for _ in range(5):
        assert post(client, '/login', email='admin@example.test', password='errada').status_code == 200
    assert post(client, '/login', email='admin@example.test', password='uma senha longa de teste').status_code == 429
    with app.test_client() as another:
        another.get('/login')
        assert post(another, '/login', email='desconhecido@example.test', password='qualquer').status_code == 429
    clock[0] += 901
    assert post(client, '/login', email='admin@example.test', password='uma senha longa de teste').status_code == 302
    with app.app_context():
        values = ' '.join(str(tuple(r)) for r in db().execute('SELECT * FROM login_limits'))
        assert 'admin@example.test' not in values and 'errada' not in values

def test_password_change_csrf_limit_and_revocation(client, monkeypatch):
    import app as module
    clock = [1000000]
    monkeypatch.setattr(module.time, 'time', lambda: clock[0])
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/minha-senha')
    old_cookie = client.get_cookie('session').value
    assert client.post('/minha-senha', data={'current_password': 'x'}).status_code == 403
    for _ in range(5):
        assert post(client, '/minha-senha', current_password='senha errada', new_password='nova senha segura', password_confirm='nova senha segura').status_code == 400
    assert post(client, '/minha-senha', current_password='uma senha longa de teste', new_password='nova senha segura', password_confirm='nova senha segura').status_code == 429
    clock[0] += 901
    assert post(client, '/minha-senha', current_password='uma senha longa de teste', new_password='curta', password_confirm='curta').status_code == 400
    assert post(client, '/minha-senha', current_password='uma senha longa de teste', new_password='nova senha segura', password_confirm='diferente').status_code == 400
    assert post(client, '/minha-senha', current_password='uma senha longa de teste', new_password='nova senha segura', password_confirm='nova senha segura').status_code == 302
    client.set_cookie('session', old_cookie)
    assert client.get('/').status_code == 302
    client.get('/login')
    assert post(client, '/login', email='admin@example.test', password='uma senha longa de teste').status_code == 200
    assert post(client, '/login', email='admin@example.test', password='nova senha segura').status_code == 302
    with app.app_context():
        details = ' '.join(r[0] or '' for r in db().execute('SELECT details FROM audit'))
        assert 'nova senha segura' not in details and 'senha errada' not in details

def test_local_password_recovery(client):
    from recover_password import reset_local_password
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    with app.app_context():
        with pytest.raises(ValueError):
            reset_local_password('missing@example.test', 'nova senha segura', 'nova senha segura')
        with pytest.raises(ValueError):
            reset_local_password('admin@example.test', 'nova senha segura', 'não confere')
        reset_local_password('admin@example.test', 'recuperação segura', 'recuperação segura')
        audit_entry = db().execute("SELECT details FROM audit WHERE event='senha recuperada localmente'").fetchone()[0]
        assert 'recuperação segura' not in audit_entry
    assert client.get('/').status_code == 302
    client.get('/login')
    assert post(client, '/login', email='admin@example.test', password='uma senha longa de teste').status_code == 200
    assert post(client, '/login', email='admin@example.test', password='recuperação segura').status_code == 302

def test_contract_signed_file_and_manual_verification(client):
    import io
    import sqlite3
    from reportlab.pdfgen import canvas
    from werkzeug.datastructures import FileStorage
    assert client.get('/contratos/1/assinado.pdf').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa')
    post(client, '/projetos', client_id='1', name='Site', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    post(client, '/projetos/1/contrato', body='Minuta original')
    assert post(client, '/contratos/1/situacao', status='assinado pelas partes', reason='Teste', event_date='2025-01-01').status_code == 400
    assert post(client, '/contratos/1/situacao', status='enviado', reason='Envio manual', event_date='2025-01-02').status_code == 302
    assert '2025-01-02' in client.get('/contratos/1').get_data(as_text=True)
    assert post(client, '/contratos/1/conferencia', checked_on='2025-01-03', result='válido', confirm='sim').status_code == 400
    assert client.post('/contratos/1/assinado', data={'signed_on': '2025-01-02'}).status_code == 403
    assert post(client, '/contratos/1/assinado', signed_on='2025-01-02', confirm='sim', pdf=FileStorage(stream=io.BytesIO(b'%PDF-falso\n%%EOF'), filename='falso.pdf', content_type='application/pdf')).status_code == 400
    assert post(client, '/contratos/1/assinado', signed_on='2025-01-02', confirm='sim', pdf=FileStorage(stream=io.BytesIO(b'x' * (1024 * 1024 + 1)), filename='grande.pdf', content_type='application/pdf')).status_code == 413
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf)
    pdf.drawString(10, 10, 'Teste')
    pdf.save()
    content = buf.getvalue()
    assert post(client, '/contratos/1/assinado', signed_on='2025-01-02', pdf=FileStorage(stream=io.BytesIO(content), filename='arquivo.pdf', content_type='application/pdf')).status_code == 400
    assert post(client, '/contratos/1/assinado', signed_on='2025-01-02', confirm='sim', pdf=FileStorage(stream=io.BytesIO(content), filename='arquivo.pdf', content_type='application/pdf')).status_code == 302
    assert client.get('/contratos/1/assinado.pdf').data == content
    assert post(client, '/contratos/1/situacao', status='rascunho', reason='Teste', event_date='2025-01-03').status_code == 409
    assert post(client, '/contratos/1/assinado', signed_on='2025-01-02', confirm='sim', pdf=FileStorage(stream=io.BytesIO(content), filename='arquivo.pdf', content_type='application/pdf')).status_code == 409
    assert post(client, '/contratos/1/conferencia', checked_on='2025-01-01', result='válido', confirm='sim').status_code == 400
    assert post(client, '/contratos/1/conferencia', checked_on='2025-01-03', result='válido').status_code == 400
    assert post(client, '/contratos/1/conferencia', checked_on='2025-01-03', result='válido', confirm='sim').status_code == 302
    assert 'válido' in client.get('/contratos/1').get_data(as_text=True)
    assert 'Minuta original' in client.get('/projetos/1/contrato?copiar=1').get_data(as_text=True)
    post(client, '/projetos/1/contrato', body='Nova versão')
    with app.app_context():
        assert db().execute('SELECT body,signed_pdf FROM contracts WHERE id=1').fetchone()[:] == ('Minuta original', content)
        assert db().execute('SELECT body FROM contracts WHERE id=2').fetchone()[0] == 'Nova versão'
        with pytest.raises(sqlite3.IntegrityError):
            db().execute("UPDATE contracts SET body='modificado' WHERE id=1")

def test_configurable_interest_partial_payments_and_history(client):
    assert client.get('/configuracoes/juros').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    assert client.post('/configuracoes/juros', data={'daily_rate_pct': '2'}).status_code == 403
    assert post(client, '/configuracoes/juros', daily_rate_pct='-1', reason='Teste').status_code == 400
    assert post(client, '/configuracoes/juros', daily_rate_pct='NaN', reason='Teste').status_code == 400
    post(client, '/clientes', name='Cliente')
    post(client, '/projetos', client_id='1', name='Aluguel', model='aluguel', total='200', monthly='150', entry_due='2024-01-01')
    post(client, '/projetos/1/entrega', delivered='2024-12-01', first_due='2025-01-01')
    assert post(client, '/cobrancas/3', principal='50', paid_on='2025-01-03', method='Pix', charge_interest='on', interest='5', interest_rate_pct='5').status_code == 302
    assert post(client, '/configuracoes/juros', daily_rate_pct='2', reason='Novo acordo').status_code == 302
    assert post(client, '/cobrancas/3', principal='50', paid_on='2025-01-05', method='Pix', charge_interest='on', interest='3', interest_rate_pct='2').status_code == 302
    assert post(client, '/configuracoes/juros', daily_rate_pct='1', reason='Revisão').status_code == 302
    with app.app_context():
        payments = db().execute('SELECT * FROM payments ORDER BY id').fetchall()
        assert [(x['interest_cents'], x['interest_rate_pct'], x['interest_suggested_cents'], x['interest_through_date'], x['interest_applied']) for x in payments] == [(500, '5', 1500, '2025-01-03', 1), (300, '2', 500, '2025-01-05', 1)]
        assert all(x['interest_calculated_on'] == date.today().isoformat() for x in payments)
        assert db().execute('SELECT daily_rate_pct FROM finance_settings').fetchone()[0] == '1'
    assert 'sugerido R$ 5,00' in client.get('/cobrancas/3').get_data(as_text=True)

def test_financial_reports_filters_partial_and_exports(client):
    import csv
    import io
    from pypdf import PdfReader
    assert client.get('/relatorios').status_code == 302
    assert client.get('/relatorios.csv').status_code == 302
    assert client.get('/relatorios.pdf').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name=' =1+1')
    post(client, '/projetos', client_id='1', name='@Projeto', model='aluguel', total='200', monthly='150', entry_due='2024-01-01')
    post(client, '/projetos/1/entrega', delivered='2024-12-01', first_due='2025-01-01')
    post(client, '/cobrancas/3', principal='30', paid_on='2025-01-03', method='Pix', charge_interest='on', interest='3')
    post(client, '/cobrancas/3', principal='30', paid_on='2025-02-03', method='dinheiro')
    query = '?start=2025-01-01&end=2025-01-31&client_id=1&project_id=1'
    page = client.get('/relatorios' + query)
    assert page.status_code == 200
    text = page.get_data(as_text=True)
    assert 'R$ 150,00' in text and 'R$ 33,00' in text and 'R$ 90,00' in text
    csv_response = client.get('/relatorios.csv' + query)
    rows = list(csv.reader(io.StringIO(csv_response.data.decode('utf-8-sig'))))
    assert ['Previsto', '15000'] in rows and ['Recebido', '3300'] in rows and ['Pendente', '9000'] in rows
    assert any(r[0] == "'=1+1" and r[1] == "'@Projeto" for r in rows if len(r) > 1)
    from app import csv_safe
    assert csv_safe('  =1+1') == "'  =1+1"
    pdf_response = client.get('/relatorios.pdf' + query)
    assert pdf_response.status_code == 200 and pdf_response.data.startswith(b'%PDF')
    pdf_text = ''.join(p.extract_text() for p in PdfReader(io.BytesIO(pdf_response.data)).pages)
    assert '150,00' in pdf_text and '33,00' in pdf_text and '90,00' in pdf_text
    method = client.get('/relatorios.csv' + query + '&method=Pix').data.decode('utf-8-sig')
    method_rows = list(csv.reader(io.StringIO(method)))
    assert ['Previsto', 'não aplicável'] in method_rows and ['Pendente', 'não aplicável'] in method_rows and ['Recebido', '3300'] in method_rows
    assert client.get('/relatorios?start=2025-02-01&end=2025-01-01').status_code == 400
    assert client.get('/relatorios?method=inválido').status_code == 400
    assert client.get('/relatorios?client_id=1%20OR%201=1').status_code == 400
    assert client.get('/relatorios?client_id=999').status_code == 200

def test_operational_and_financial_status_plan_filters(client):
    import csv
    import io
    from pypdf import PdfReader
    assert client.get('/relatorios/operacionais.csv').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='=Cliente A')
    post(client, '/clientes', name='Cliente B')
    post(client, '/diagnosticos', client_id='1', status='concluído', realized='sim', requested='2025-01-02')
    post(client, '/diagnosticos', client_id='2', status='pendente', realized='não', requested='2025-01-02')
    post(client, '/projetos', client_id='1', name='Projeto A', model='aluguel', total='200', monthly='150', entry_due='2025-01-01', plan_id='1')
    post(client, '/projetos', client_id='2', name='Projeto B', model='venda', total='200', monthly='0', entry_due='2025-01-01', plan_id='2')
    post(client, '/etapas/1', status='em andamento', started='2025-01-03', approval_state='pendente', reason='Registro')
    post(client, '/etapas/6', status='concluída', started='2025-01-03', completed='2025-01-04', approval_state='não aplicável', reason='Registro')
    with app.app_context():
        db().execute("UPDATE clients SET created_at='2025-01-01 12:00:00'")
        db().commit()
    query = '?start=2025-01-01&end=2025-01-31&plan_id=1&model=aluguel&project_status=aguardando%20entrada'
    page = client.get('/relatorios/operacionais' + query)
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert '=Cliente A' in html and '<td>Cliente B</td>' not in html and 'Realizados: 1' in html and 'Briefing' in html
    rows = list(csv.reader(io.StringIO(client.get('/relatorios/operacionais.csv' + query).data.decode('utf-8-sig'))))
    assert any(r[:2] == ['Cliente', "'=Cliente A"] for r in rows)
    assert ['Contagem', 'Briefing', 'em andamento', '1'] in rows
    pdf = client.get('/relatorios/operacionais.pdf' + query)
    assert pdf.status_code == 200 and 'Projeto A' in ''.join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.data)).pages)
    assert 'Nenhum diagnóstico' in client.get('/relatorios/operacionais' + query + '&diagnostic_status=pendente').get_data(as_text=True)
    assert 'Nenhuma etapa' in client.get('/relatorios/operacionais' + query + '&stage_status=concluída').get_data(as_text=True)
    assert 'Ativos: 0 · Inativos: 0' in client.get('/relatorios/operacionais' + query + '&client_status=inativo').get_data(as_text=True)
    filtered = client.get('/relatorios.csv' + query + '&charge_status=atrasada').data.decode('utf-8-sig')
    assert 'Projeto A' in filtered and 'Projeto B' not in filtered and 'atrasada' in filtered
    with app.app_context():
        db().execute('UPDATE charges SET cancelled=1 WHERE project_id=1')
        db().commit()
    cancelled = list(csv.reader(io.StringIO(client.get('/relatorios.csv' + query + '&charge_status=cancelada').data.decode('utf-8-sig'))))
    assert ['Previsto', '0'] in cancelled and ['Pendente', '0'] in cancelled
    assert any('cancelada' in r and 'Projeto A' in r for r in cancelled)
    assert client.get('/relatorios?model=ilegítimo').status_code == 400
    assert client.get('/relatorios/operacionais?stage_status=inexistente').status_code == 400
    assert client.get('/relatorios/operacionais?method=Pix').status_code == 400

def test_dashboard_metrics_alerts_and_settings(client, monkeypatch):
    import app as module
    class FixedDate(date):
        @classmethod
        def today(cls): return cls(2025, 1, 15)
    monkeypatch.setattr(module, 'date', FixedDate)
    assert client.get('/painel/pendentes').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    assert client.post('/configuracoes/alertas', data={'advance_days': '5'}).status_code == 403
    assert post(client, '/configuracoes/alertas', advance_days='91', reason='Teste').status_code == 400
    post(client, '/clientes', name='Cliente teste')
    post(client, '/diagnosticos', client_id='1', status='pendente', realized='não')
    post(client, '/projetos', client_id='1', name='Aluguel', model='aluguel', total='200', monthly='150', entry_due='2025-01-10')
    post(client, '/projetos/1/contrato', body='Minuta de teste')
    post(client, '/contratos/1/situacao', status='enviado', reason='Teste', event_date='2025-01-10')
    post(client, '/projetos/1/entrega', delivered='2024-12-15', first_due='2025-01-15')
    post(client, '/cobrancas/1', principal='40', paid_on='2025-01-10', method='Pix')
    post(client, '/cobrancas/3', principal='20', paid_on='2025-01-14', method='Pix', charge_interest='on', interest='3')
    with app.test_request_context('/'):
        data = module.dashboard_data()
        assert data['predicted'] == 25000 and data['received'] == 6300 and data['pending'] == 194000
        assert data['rental_monthly'] == 15000
        assert len(data['groups']['diagnosticos-pendentes'][1]) == 1
        assert len(data['groups']['contratos'][1]) == 1
        assert len(data['groups']['atrasadas'][1]) == 2
        assert len(data['groups']['proximas'][1]) == 1
        assert data['revenue_months'][-1]['amount'] == 6300
    assert client.get('/painel/pendentes').status_code == 200
    assert client.get('/painel/desconhecido').status_code == 404
    assert post(client, '/configuracoes/alertas', advance_days='0', reason='Teste').status_code == 302
    assert 'Alertas próximos: 0 dia(s)' in client.get('/').get_data(as_text=True)
    with app.app_context():
        assert db().execute('SELECT advance_days FROM alert_settings').fetchone()[0] == 0

def test_stage_validation_history_and_access(client):
    import json
    assert client.get('/etapas/1/historico').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente de teste')
    post(client, '/projetos', client_id='1', name='Projeto de teste', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    base = dict(status='concluída', started='2025-01-02', completed='2025-01-03', approval_state='aprovado', approval_by='Responsável', approval_date='2025-01-03', reason='Aprovação registrada', checklist='Revisar; publicar', notes='Teste', approval='Por escrito')
    assert client.post('/etapas/1', data=base).status_code == 403
    assert post(client, '/etapas/1', **{**base, 'reason': ''}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'completed': '2025-01-01'}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'approval_date': '2025-01-01'}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'approval_by': ''}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'started': 'inválido'}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'completed': '2999-01-01'}).status_code == 400
    assert post(client, '/etapas/1', **{**base, 'status': 'aguardando aprovação'}).status_code == 400
    assert post(client, '/etapas/1', **base).status_code == 302
    assert post(client, '/etapas/999', **base).status_code == 404
    history = client.get('/etapas/1/historico').get_data(as_text=True)
    assert 'Aprovação registrada' in history and 'Responsável' in history
    with app.app_context():
        s = db().execute('SELECT * FROM stages WHERE id=1').fetchone()
        assert (s['status'], s['approval_state'], s['approval_by'], s['approval_date'], s['checklist']) == ('concluída', 'aprovado', 'Responsável', '2025-01-03', 'Revisar; publicar')
        h = json.loads(db().execute("SELECT details FROM audit WHERE event='etapa corrigida'").fetchone()[0])
        assert h['usuario_id'] == 1 and h['motivo'] == 'Aprovação registrada'
        assert h['anterior']['status'] == 'não iniciada' and h['novo']['approval_state'] == 'aprovado'
    post(client, '/usuarios', email='membro-etapa@example.test', password='senha longa de teste', password_confirm='senha longa de teste', role='membro')
    member = app.test_client()
    member.get('/login')
    post(member, '/login', email='membro-etapa@example.test', password='senha longa de teste')
    member.get('/')
    assert post(member, '/etapas/1', **{**base, 'reason': 'Correção do membro', 'notes': 'Atualizado'}).status_code == 302
    with app.app_context():
        h = json.loads(db().execute("SELECT details FROM audit WHERE event='etapa corrigida' ORDER BY id DESC").fetchone()[0])
        assert h['usuario_id'] == 2 and h['anterior']['notes'] == 'Teste' and h['novo']['notes'] == 'Atualizado'

def test_void_payment_recalculates_and_preserves_history(client, monkeypatch):
    import app as module
    import sqlite3
    class FixedDate(date):
        @classmethod
        def today(cls): return cls(2025, 1, 5)
    monkeypatch.setattr(module, 'date', FixedDate)
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente teste')
    post(client, '/projetos', client_id='1', name='Aluguel', model='aluguel', total='200', monthly='150', entry_due='2024-01-01')
    post(client, '/projetos/1/entrega', delivered='2024-12-01', first_due='2025-01-01')
    post(client, '/cobrancas/3', principal='50', paid_on='2025-01-02', method='Pix', charge_interest='on', interest='5')
    post(client, '/cobrancas/3', principal='25', paid_on='2025-01-03', method='Pix')
    assert client.post('/pagamentos/1/estornar', data={'reason': 'Erro', 'confirm': 'sim'}).status_code == 403
    assert post(client, '/pagamentos/1/estornar', reason='', confirm='sim').status_code == 400
    assert post(client, '/pagamentos/1/estornar', reason='Erro').status_code == 400
    assert post(client, '/pagamentos/1/estornar', reason='Lançamento incorreto', confirm='sim').status_code == 302
    assert post(client, '/pagamentos/1/estornar', reason='Repetido', confirm='sim').status_code == 409
    page = client.get('/cobrancas/3').get_data(as_text=True)
    assert 'R$ 125,00' in page and 'R$ 27,50' in page and 'Lançamento incorreto' in page
    report = client.get('/relatorios.csv?start=2025-01-01&end=2025-01-31').get_data(as_text=True)
    assert 'Recebido,2500' in report
    with app.test_request_context('/'):
        data = module.dashboard_data()
        assert data['received'] == 2500
        assert data['revenue_months'][-1]['amount'] == 2500
    with app.app_context():
        assert db().execute('SELECT count(*) FROM payments').fetchone()[0] == 2
        assert db().execute('SELECT count(*) FROM active_payments').fetchone()[0] == 1
        void = db().execute('SELECT * FROM payment_voids').fetchone()
        assert void['payment_id'] == 1 and void['user_id'] == 1 and void['reason'] == 'Lançamento incorreto'
        with pytest.raises(sqlite3.IntegrityError): db().execute('DELETE FROM payments WHERE id=1')
        with pytest.raises(sqlite3.IntegrityError): db().execute('UPDATE payments SET principal_cents=0 WHERE id=1')
        with pytest.raises(sqlite3.IntegrityError): db().execute('DELETE FROM payment_voids WHERE id=1')
    assert post(client, '/cobrancas/3', principal='126', paid_on='2025-01-05', method='Pix').status_code == 400
    assert post(client, '/cobrancas/3', principal='30', paid_on='2025-01-05', method='Pix').status_code == 302
    assert 'R$ 95,00' in client.get('/cobrancas/3').get_data(as_text=True)
    post(client, '/usuarios', email='membro-void@example.test', password='senha longa de teste', password_confirm='senha longa de teste', role='membro')
    member = app.test_client()
    member.get('/login')
    post(member, '/login', email='membro-void@example.test', password='senha longa de teste')
    member.get('/')
    assert post(member, '/pagamentos/2/estornar', reason='Teste', confirm='sim').status_code == 403

def test_concurrent_void_only_once(client):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente teste')
    post(client, '/projetos', client_id='1', name='Projeto', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    post(client, '/cobrancas/1', principal='50', paid_on='2025-01-01', method='Pix')
    clients = [app.test_client(), app.test_client()]
    for c in clients:
        c.get('/login')
        post(c, '/login', email='admin@example.test', password='uma senha longa de teste')
        c.get('/')
    barrier = Barrier(2)
    def attempt(c):
        barrier.wait(timeout=5)
        return post(c, '/pagamentos/1/estornar', reason='Correção', confirm='sim').status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(attempt, clients)) == [302, 409]
    with app.app_context():
        assert db().execute('SELECT count(*) FROM payment_voids').fetchone()[0] == 1

def test_import_existing_and_future_conditions(client, monkeypatch):
    import re
    import app as module
    import sqlite3
    class FixedDate(date):
        @classmethod
        def today(cls): return cls(2024, 2, 1)
    monkeypatch.setattr(module, 'date', FixedDate)
    assert client.get('/projetos/existentes').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente teste')
    form = client.get('/projetos/existentes').get_data(as_text=True)
    key = re.search(r'name="import_key" value="([^"]+)"', form).group(1)
    values = dict(client_id='1', name='Existente', model='aluguel', status='entregue', total='200', entry='100', monthly='150', delivered='2024-01-31', first_due='2024-02-29', reason='Cadastro anterior', confirm='sim', import_key=key)
    assert post(client, '/projetos/existentes', **values).status_code == 302
    assert post(client, '/projetos/existentes', **values).status_code == 409
    assert client.get('/projetos/1/condicoes').status_code == 200
    assert client.post('/projetos/1/condicoes', data={'action': 'entrega'}).status_code == 403
    with app.app_context():
        assert db().execute('SELECT count(*) FROM charges').fetchone()[0] == 0
        assert db().execute('SELECT count(*) FROM payments').fetchone()[0] == 0
    for due in ('2024-02-29','2024-03-31','2024-04-30'):
        assert post(client, '/projetos/1/condicoes', action='cobranca', kind='mensalidade', due=due, amount='150', reason='Importação', confirm='sim').status_code == 302
    assert post(client, '/projetos/1/condicoes', action='cobranca', kind='mensalidade', due='2024-02-28', amount='150', reason='Repetida', confirm='sim').status_code == 409
    assert post(client, '/projetos/1/condicoes', action='cobranca', kind='restante', due='2024-01-31', amount='100', reason='Importação', confirm='sim').status_code == 302
    assert post(client, '/projetos/1/condicoes', action='entrega', delivered='2024-01-30', reason='Data correta', confirm='sim').status_code == 302
    assert post(client, '/projetos/1/condicoes', action='entrega', delivered='2024-01-30', reason='Repetir', confirm='sim').status_code == 302
    future = dict(action='futuro', effective_on='2024-02-02', first_due='2024-02-29', anchor_day='31', monthly='160', reason='Novo acordo', confirm='sim')
    assert post(client, '/projetos/1/condicoes', **future).status_code == 302
    assert post(client, '/projetos/1/condicoes', **future).status_code == 409
    with app.app_context():
        dues = [(r['due'],r['amount_cents']) for r in db().execute("SELECT due,amount_cents FROM charges WHERE kind='mensalidade' ORDER BY due")]
        assert dues == [('2024-02-29',16000),('2024-03-31',16000),('2024-04-30',16000)]
        assert db().execute("SELECT due FROM charges WHERE kind='restante'").fetchone()[0] == '2024-01-30'
        assert db().execute('SELECT count(*) FROM rental_term_changes').fetchone()[0] == 1
        assert db().execute('SELECT count(*) FROM project_financial_changes').fetchone()[0] == 7
        with pytest.raises(sqlite3.IntegrityError): db().execute('DELETE FROM project_financial_changes')
    assert 'Mensal R$ 150,00' in client.get('/projetos/1').get_data(as_text=True)
    class LaterDate(date):
        @classmethod
        def today(cls): return cls(2024, 3, 1)
    monkeypatch.setattr(module, 'date', LaterDate)
    assert 'Mensal R$ 160,00' in client.get('/projetos/1').get_data(as_text=True)
    with app.test_request_context('/'):
        assert module.dashboard_data()['rental_monthly'] == 16000
    monkeypatch.setattr(module, 'date', FixedDate)
    assert post(client, '/cobrancas/4', principal='10', paid_on='2024-02-01', method='Pix').status_code == 302
    assert post(client, '/projetos/1/condicoes', action='entrega', delivered='2024-01-29', reason='Correção', confirm='sim').status_code == 409
    assert post(client, '/cobrancas/2', principal='10', paid_on='2024-02-01', method='Pix').status_code == 302
    later = {**future, 'effective_on': '2024-02-03', 'monthly': '170'}
    assert post(client, '/projetos/1/condicoes', **later).status_code == 409
    with app.app_context():
        assert db().execute("SELECT amount_cents FROM charges WHERE id=2").fetchone()[0] == 16000

def test_project_hosting_renewal_alerts_and_report_function(client, monkeypatch):
    import app as module
    import json
    class FixedDate(date):
        @classmethod
        def today(cls): return cls(2025, 1, 15)
    monkeypatch.setattr(module, 'date', FixedDate)
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente teste')
    post(client, '/projetos', client_id='1', name='Projeto', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    assert client.post('/projetos/1/editar', data={'name': 'Projeto', 'reason': 'Teste'}).status_code == 403
    assert post(client, '/projetos/1/editar', name='Projeto', reason='Teste', domain_name='https://exemplo.com/caminho').status_code == 400
    assert post(client, '/projetos/1/editar', name='Projeto', reason='Teste', domain_name='exemplo.com', domain_renewal='2025-02-30').status_code == 400
    assert post(client, '/projetos/1/editar', name='Projeto', reason='Teste', hosting_renewal='2025-01-20').status_code == 400
    assert post(client, '/projetos/1/editar', name='Projeto', reason='', domain_name='exemplo.com').status_code == 400
    values = dict(name='Projeto', reason='Cadastro de serviço', domain_name='EXEMPLO.com.br', domain_renewal='2025-01-10', hosting_provider='Provedor teste', hosting_renewal='2025-01-22')
    assert post(client, '/projetos/1/editar', **values).status_code == 302
    assert 'exemplo.com.br' in client.get('/projetos/1').get_data(as_text=True)
    assert 'Cadastro de serviço' in client.get('/projetos/1/editar').get_data(as_text=True)
    with app.app_context():
        p = db().execute('SELECT * FROM projects WHERE id=1').fetchone()
        assert (p['domain_name'], p['domain_renewal'], p['hosting_provider'], p['hosting_renewal']) == ('exemplo.com.br', '2025-01-10', 'Provedor teste', '2025-01-22')
        history = json.loads(db().execute("SELECT details FROM audit WHERE event='projeto corrigido' ORDER BY id DESC").fetchone()[0])
        assert history['anterior']['domain_name'] is None and history['novo']['domain_name'] == 'exemplo.com.br'
    with app.test_request_context('/'):
        groups = module.dashboard_data()['groups']
        assert len(groups['renovacoes-dominio'][1]) == 1 and 'atrasada' in groups['renovacoes-dominio'][1][0]['detail']
        assert len(groups['renovacoes-hospedagem'][1]) == 1 and 'próxima' in groups['renovacoes-hospedagem'][1][0]['detail']
    assert client.get('/painel/renovacoes-dominio').status_code == 200
    assert client.get('/projetos/1/condicoes').status_code == 200
    assert client.get('/relatorios').status_code == 200
    assert client.get('/relatorios/operacionais').status_code == 200
    assert post(client, '/configuracoes/alertas', advance_days='0', reason='Teste').status_code == 302
    with app.test_request_context('/'):
        groups = module.dashboard_data()['groups']
        assert len(groups['renovacoes-dominio'][1]) == 1 and len(groups['renovacoes-hospedagem'][1]) == 0
    assert post(client, '/projetos/1/editar', name='Projeto', reason='Outro dado').status_code == 302
    with app.app_context():
        assert db().execute('SELECT domain_name FROM projects').fetchone()[0] == 'exemplo.com.br'
        db().execute("UPDATE projects SET status='cancelado' WHERE id=1")
        db().commit()
    with app.test_request_context('/'):
        assert not module.dashboard_data()['groups']['renovacoes-dominio'][1]
    assert module.project_conditions is not module.report_project_conditions

def test_clients_fields_search_history_and_whatsapp(client):
    import json
    assert client.get('/clientes/1/whatsapp').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/clientes')
    assert post(client, '/clientes', name='Cliente', email='invalido').status_code == 400
    for bad_phone in ('abc', '12345', '55+11900000001'):
        assert post(client, '/clientes', name='Cliente', whatsapp=bad_phone).status_code == 400
    for bad_url in ('javascript:alert(1)', 'data:text/html,x', 'https://user:pass@example.test', 'https://@example.test', 'https://semponto', 'https://example.test\\x', 'https://example.test:0/'):
        assert post(client, '/clientes', name='Cliente', instagram=bad_url).status_code == 400
        assert post(client, '/clientes', name='Cliente', website=bad_url).status_code == 400
    assert post(client, '/clientes', name='Cliente Teste', company='Empresa Teste', document='00.000.000/0001-00', phone='(11) 3000-0000', whatsapp='+55 (11) 90000-0001', email='contato@example.test', address='Rua Exemplo, 100', instagram='https://instagram.com/exemplo-teste', website='https://site.example.test', business_area='Comércio', notes='Observação inicial').status_code == 302
    assert post(client, '/clientes', name='Outro Cliente', company='Outra Empresa', business_area='Serviços').status_code == 302
    for term in ('%2B55%20(11)%2090000-0001', 'instagram.com/exemplo-teste', 'site.example.test', 'Comércio', '00.000.000/0001-00'):
        page = client.get('/clientes?q=' + term).get_data(as_text=True)
        assert 'Cliente Teste' in page and 'Outro Cliente' not in page
    for wildcard in ('%25', '_'):
        page = client.get('/clientes?q=' + wildcard).get_data(as_text=True)
        assert 'Cliente Teste' not in page and 'Outro Cliente' not in page
    assert client.get('/clientes?q=' + ('a' * 201)).status_code == 400
    assert 'Cliente Teste' not in client.get('/clientes?status=inativo').get_data(as_text=True)
    assert client.get('/clientes?status=x').status_code == 400
    assert client.post('/clientes/1/editar', data={'name': 'Cliente Teste', 'reason': 'Teste'}).status_code == 403
    assert client.post('/clientes/1/whatsapp', data={'number': '+5511900000001', 'message': 'Oi'}).status_code == 403
    post(client, '/projetos', client_id='1', name='Projeto Vínculo', model='venda', total='200', monthly='0', entry_due='2025-02-01')
    post(client, '/diagnosticos', client_id='1', status='pendente', realized='não')
    post(client, '/projetos/1/contrato', body='Minuta de vínculo')
    with app.app_context():
        db().execute("INSERT INTO audit(event,details) VALUES ('cliente corrigido','{\"id\":1,\"motivo\":\"Legado\",\"anterior\":{\"name\":\"Antigo\"}}')")
        db().commit()
    assert post(client, '/clientes/1/editar', name='Cliente Teste', reason='', active='1').status_code == 400
    assert post(client, '/clientes/1/editar', name='Cliente Teste', reason='Teste', active='2').status_code == 400
    assert post(client, '/clientes/1/editar', name='Cliente Teste', company='Empresa Teste', document='00.000.000/0001-00', phone='(11) 3000-0000', whatsapp='+55 (11) 90000-0001', email='contato@example.test', address='Rua Nova, 200', instagram='https://instagram.com/atualizado_teste', website='https://novo.example.test', business_area='Tecnologia', notes='Atualizado', active='0', reason='Atualização cadastral').status_code == 302
    archived = client.get('/clientes?status=inativo').get_data(as_text=True)
    assert 'Cliente Teste' in archived and 'Outro Cliente' not in archived
    active_list = client.get('/clientes?status=ativo').get_data(as_text=True)
    assert 'Outro Cliente' in active_list and 'Cliente Teste' not in active_list
    detail = client.get('/clientes/1/editar').get_data(as_text=True)
    for expected in ('Cadastro:', 'Rua Nova, 200', 'https://instagram.com/atualizado_teste', 'https://novo.example.test', 'Tecnologia', 'Projeto Vínculo', 'Diagnóstico 1', 'entrada', 'versão 1', 'Atualização cadastral', 'Legado', 'não registrado'):
        assert expected in detail
    with app.app_context():
        entries = [json.loads(r[0]) for r in db().execute("SELECT details FROM audit WHERE event='cliente corrigido' ORDER BY id DESC")]
        assert entries[0]['usuario_id'] == 1 and entries[0]['motivo'] == 'Atualização cadastral'
        assert entries[0]['anterior']['address'] == 'Rua Exemplo, 100' and entries[0]['novo']['address'] == 'Rua Nova, 200'
    wa_get = client.get('/clientes/1/whatsapp').get_data(as_text=True)
    assert '+55 (11) 90000-0001' in wa_get and 'Olá, Cliente Teste!' in wa_get and 'https://wa.me/' not in wa_get
    assert post(client, '/clientes/1/whatsapp', number='11900000001', message='Oi').status_code == 400
    assert post(client, '/clientes/1/whatsapp', number='05511900000001', message='Oi').status_code == 400
    assert post(client, '/clientes/1/whatsapp', number='+5511900000001', message='   ').status_code == 400
    assert post(client, '/clientes/1/whatsapp', number='+5511900000001', message='x' * 2001).status_code == 400
    wa_post = post(client, '/clientes/1/whatsapp', number='+55 (11) 90000-0001', message='Olá, tudo bem? Teste 100%')
    assert wa_post.status_code == 200
    wa_html = wa_post.get_data(as_text=True)
    assert 'https://wa.me/5511900000001?text=Ol%C3%A1%2C%20tudo%20bem%3F%20Teste%20100%25' in wa_html
    assert 'rel="noopener noreferrer"' in wa_html

def test_diagnostics_fields_validation_search_and_history(client):
    import json
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente Diag', company='Empresa Alfa')
    post(client, '/clientes', name='Cliente Arquivado', company='Empresa Arquivada')
    post(client, '/clientes/2/editar', name='Cliente Arquivado', active='0', reason='Arquivamento')
    assert post(client, '/diagnosticos', status='pendente', realized='não').status_code == 400
    assert post(client, '/diagnosticos', client_id='999', status='pendente', realized='não').status_code == 404
    assert post(client, '/diagnosticos', client_id='2', status='pendente', realized='não').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', analyzed_url='javascript:alert(1)').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', link='ftp://example.test/doc').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', whatsapp='abc').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', requested='2025-02-10', completed='2025-02-05').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', completed='2025-02-10', sent='2025-02-09').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', requested='2025-02-10', sent='2025-02-01').status_code == 400
    assert post(client, '/diagnosticos', client_id='1', responsible='Resp Alfa', whatsapp='+55 11 90000-0002', analyzed_url='https://analise.example.test', link='https://diag.example.test/1', status='em análise', realized='não', requested='2025-02-01').status_code == 302
    post(client, '/clientes', name='Cliente Beta', company='Empresa Beta')
    assert post(client, '/diagnosticos', client_id='3', responsible='Resp Beta', whatsapp='+55 11 90000-0003', analyzed_url='https://beta.example.test', link='https://diag.example.test/2', status='enviado', realized='sim', requested='2025-02-01', completed='2025-02-02', sent='2025-02-03').status_code == 302
    assert client.post('/diagnosticos/1/editar', data={'status': 'concluído', 'realized': 'sim', 'reason': 'Teste'}).status_code == 403
    assert post(client, '/diagnosticos/1/editar', responsible='Resp Atualizado', whatsapp='+55 11 90000-0004', analyzed_url='https://novo.analise.example.test', link='https://diag.example.test/1-v2', status='concluído', realized='sim', requested='2025-02-01', completed='2025-02-04', reason='Conclusão da análise').status_code == 302
    with app.app_context():
        h = json.loads(db().execute("SELECT details FROM audit WHERE event='diagnóstico corrigido'").fetchone()[0])
        assert h['usuario_id'] == 1 and h['motivo'] == 'Conclusão da análise'
        assert h['anterior']['responsible'] == 'Resp Alfa' and h['novo']['responsible'] == 'Resp Atualizado'
        assert h['anterior']['analyzed_url'] == 'https://analise.example.test' and h['novo']['analyzed_url'] == 'https://novo.analise.example.test'
        assert h['anterior']['whatsapp'] == '+55 11 90000-0002' and h['novo']['whatsapp'] == '+55 11 90000-0004'
    detail = client.get('/diagnosticos/1/editar').get_data(as_text=True)
    for expected in ('Conclusão da análise', 'Resp Alfa', 'Resp Atualizado', '/clientes/1/editar', 'Cliente Diag', 'Empresa Alfa', 'https://novo.analise.example.test', 'https://diag.example.test/1-v2', 'rel="noopener noreferrer"'):
        assert expected in detail
    def table_part(query):
        return client.get('/diagnosticos' + query).get_data(as_text=True).split('<h2>Registros</h2>', 1)[1]
    assert '/diagnosticos/1/editar' in table_part('?status=concluído') and '/diagnosticos/2/editar' not in table_part('?status=concluído')
    assert '/diagnosticos/1/editar' in table_part('?realized=sim') and '/diagnosticos/2/editar' in table_part('?realized=sim')
    assert 'Nenhum diagnóstico encontrado' in table_part('?realized=não')
    assert '/diagnosticos/1/editar' in table_part('?q=Resp%20Atualizado') and '/diagnosticos/2/editar' not in table_part('?q=Resp%20Atualizado')
    assert '/diagnosticos/2/editar' in table_part('?q=90000-0003') and '/diagnosticos/1/editar' not in table_part('?q=90000-0003')
    assert '/diagnosticos/1/editar' in table_part('?q=novo.analise.example.test') and '/diagnosticos/2/editar' not in table_part('?q=novo.analise.example.test')
    assert '/diagnosticos/2/editar' in table_part('?q=Empresa%20Beta') and '/diagnosticos/1/editar' not in table_part('?q=Empresa%20Beta')
    assert 'Nenhum diagnóstico encontrado' in table_part('?q=%25')
    assert client.get('/diagnosticos?status=x').status_code == 400
    assert client.get('/diagnosticos?realized=x').status_code == 400
    assert client.get('/diagnosticos?q=' + ('a' * 201)).status_code == 400


def test_charge_whatsapp_and_explicit_cancellation(client):
    assert client.get('/cobrancas/1/whatsapp').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Pessoa teste', whatsapp='+5511999999999')
    post(client, '/projetos', client_id='1', name='Projeto teste', model='venda', total='200', monthly='0', entry_due='2020-01-01')
    page = client.get('/cobrancas/1/whatsapp')
    assert page.status_code == 200 and b'Projeto teste' in page.data and b'2020-01-01' in page.data
    assert client.post('/cobrancas/1/whatsapp', data={'number':'5511999999999','message':'teste'}).status_code == 403
    assert post(client, '/cobrancas/1/whatsapp', number='123', message='teste').status_code == 400
    response = post(client, '/cobrancas/1/whatsapp', number='+5511999999999', message='Olá & teste')
    assert b'https://wa.me/5511999999999?text=Ol%C3%A1%20%26%20teste' in response.data
    assert b'/cobrancas/1/whatsapp' in client.get('/painel/atrasadas').data
    assert post(client, '/cobrancas/1/cancelar', reason='teste', confirm='sim').status_code == 409
    with app.app_context():
        db().execute("UPDATE projects SET status='cancelado' WHERE id=1")
        db().commit()
    assert client.post('/cobrancas/1/cancelar', data={'reason':'teste','confirm':'sim'}).status_code == 403
    assert post(client, '/cobrancas/1/cancelar', reason='', confirm='sim').status_code == 400
    assert post(client, '/usuarios', email='member2@example.test', password='senha longa de membro', password_confirm='senha longa de membro', role='membro').status_code == 302
    member = app.test_client()
    member.get('/login')
    post(member, '/login', email='member2@example.test', password='senha longa de membro')
    member.get('/')
    assert post(member, '/cobrancas/1/cancelar', reason='teste', confirm='sim').status_code == 403
    assert b'entrada' in client.get('/relatorios.csv').data
    assert post(client, '/cobrancas/1/cancelar', reason='fim do projeto', confirm='sim').status_code == 302
    assert b'entrada' not in client.get('/relatorios.csv').data
    assert b'entrada' in client.get('/relatorios.csv?charge_status=cancelada').data
    assert b'/cobrancas/1/whatsapp' not in client.get('/painel/atrasadas').data
    assert client.get('/cobrancas/1/whatsapp').status_code == 409
    with app.app_context():
        assert db().execute('SELECT cancelled FROM charges WHERE id=1').fetchone()[0] == 1
        assert db().execute("SELECT count(*) FROM audit WHERE event='cobrança cancelada'").fetchone()[0] == 1
        db().execute("INSERT INTO charges(project_id,kind,amount_cents,due) VALUES (1,'restante',10000,'2020-01-02')")
        db().execute("INSERT INTO payments(charge_id,principal_cents,paid_on,method) VALUES (2,100,'2020-01-03','Pix')")
        db().execute("INSERT INTO payment_voids(payment_id,reason,user_id) VALUES (1,'correção',1)")
        db().commit()
    assert post(client, '/cobrancas/2/cancelar', reason='teste', confirm='sim').status_code == 409
    with app.app_context():
        assert db().execute('SELECT cancelled FROM charges WHERE id=2').fetchone()[0] == 0


def test_company_settings_and_new_contract_snapshot(client):
    assert client.get('/configuracoes/empresa').status_code == 302
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    assert client.post('/configuracoes/empresa', data={'name': 'Teste'}).status_code == 403
    assert post(client, '/configuracoes/empresa', email='errado').status_code == 400
    assert post(client, '/configuracoes/empresa', website='http://example.test').status_code == 400
    assert post(client, '/configuracoes/empresa', phone='123').status_code == 400
    fields = dict(name='Empresa Exemplo', document='123', responsible='Responsável Exemplo', address='Rua Exemplo', city_forum='Cidade Exemplo', email='empresa@example.test', phone='+5511999999999', website='https://example.test', payment_instructions='Pix: confira dados')
    assert post(client, '/configuracoes/empresa', **fields).status_code == 302
    with app.app_context():
        details = db().execute("SELECT details FROM audit WHERE event='configuração da empresa alterada'").fetchone()[0]
        assert 'payment_instructions' in details and 'Pix: confira dados' not in details
    post(client, '/clientes', name='Cliente Exemplo')
    post(client, '/projetos', client_id='1', name='Projeto Exemplo', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    page = client.get('/projetos/1/contrato')
    assert b'Empresa Exemplo' in page.data and b'Pix: confira dados' in page.data
    assert b'Cliente: CPF/CNPJ' in page.data and b'Cliente: endere' in page.data
    assert b'5% ao dia' in page.data and b'REVIS' in page.data
    assert post(client, '/projetos/1/contrato', body='Minuta anterior imutável').status_code == 302
    fields['name'] = 'Empresa Alterada'
    assert post(client, '/configuracoes/empresa', **fields).status_code == 302
    assert b'Empresa Alterada' in client.get('/projetos/1/contrato').data
    assert 'Minuta anterior imutável' in client.get('/projetos/1/contrato?copiar=1').get_data(as_text=True)
    with app.app_context():
        assert db().execute('SELECT body FROM contracts WHERE id=1').fetchone()[0] == 'Minuta anterior imutável'
    assert post(client, '/usuarios', email='member3@example.test', password='senha longa de membro', password_confirm='senha longa de membro', role='membro').status_code == 302
    member = app.test_client()
    member.get('/login')
    post(member, '/login', email='member3@example.test', password='senha longa de membro')
    member.get('/')
    assert member.get('/configuracoes/empresa').status_code == 403
    assert post(member, '/configuracoes/empresa', **fields).status_code == 403


def test_project_validation_status_and_cancelled_display(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/clientes', name='Cliente fictício')
    data = dict(client_id='1', name='Venda teste', model='venda', total='200', monthly='0', entry_due='2025-01-01')
    for change in ({'client_id':''}, {'client_id':'abc'}, {'client_id':'999'}, {'monthly':'5'}, {'site':'javascript:alert(1)'}, {'repo':'https://example.test@evil.test'}, {'expected':'2025-02-30'}):
        assert post(client, '/projetos', **(data | change)).status_code == 400
    with app.app_context():
        db().execute('UPDATE clients SET active=0 WHERE id=1'); db().commit()
    assert post(client, '/projetos', **data).status_code == 400
    with app.app_context():
        db().execute('UPDATE clients SET active=1 WHERE id=1'); db().commit()
    assert post(client, '/projetos', **(data | {'site':'https://example.test', 'repo':'https://code.example.test'})).status_code == 302
    html = client.get('/projetos/1').get_data(as_text=True)
    assert 'https://example.test' in html and 'https://code.example.test' in html and '/clientes/1/whatsapp' in html
    assert post(client, '/projetos/1/editar', name='Venda teste', reason='Inválido', status='aleatório').status_code == 400
    assert post(client, '/projetos/1/editar', name='Venda teste', reason='A pedido', status='cancelado').status_code == 302
    with app.app_context():
        assert db().execute('SELECT status FROM projects WHERE id=1').fetchone()[0] == 'cancelado'
        assert db().execute('SELECT cancelled FROM charges WHERE id=1').fetchone()[0] == 0
        assert 'A pedido' in db().execute("SELECT details FROM audit WHERE event='projeto corrigido'").fetchone()[0]
    assert post(client, '/cobrancas/1/cancelar', reason='Cancelamento', confirm='sim').status_code == 302
    project = client.get('/projetos/1').get_data(as_text=True)
    charge = client.get('/cobrancas/1').get_data(as_text=True)
    assert 'Cancelada' in project and 'R$ 0,00' in project
    assert 'Saldo R$ 0,00' in charge and 'Registrar recebimento' not in charge
    import csv, io
    records = list(csv.DictReader(io.StringIO(client.get('/exportar.csv').get_data(as_text=True).lstrip('\ufeff'))))
    assert records[0]['cancelada'] == 'sim' and records[0]['saldo_centavos'] == '0'


def test_admin_rbac_and_secret_length(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')
    post(client, '/usuarios', email='membro-rbac@example.test', password='senha longa de membro', password_confirm='senha longa de membro', role='membro')
    member = app.test_client(); member.get('/login')
    post(member, '/login', email='membro-rbac@example.test', password='senha longa de membro')
    member.get('/')
    assert member.get('/planos').status_code == 403
    for url in ('/planos', '/planos/1/editar', '/planos/1/excluir', '/projetos/1/plano', '/cancelamentos/1/encerrar'):
        assert post(member, url).status_code == 403
    previous = dict(app.config)
    try:
        app.config.update(TESTING=False, SECRET_KEY='curto')
        assert app.test_client().get('/login').status_code == 503
    finally:
        app.config.update(previous)


def test_no_demo_mode(client):
    login_html = client.get('/login').get_data(as_text=True)
    assert 'PRÉVIA' not in login_html and '/demo-entrar' not in login_html
    post(client,'/login',email='admin@example.test',password='uma senha longa de teste')
    assert 'PRÉVIA' not in client.get('/').get_data(as_text=True)
    assert post(client, '/demo-entrar').status_code == 404


def test_costs_and_profit_calculations():
    from finance import monthly_cents, costs_between, project_summary
    build = {'kind': 'criação', 'amount_cents': 30000, 'period': 'único', 'start_on': '2025-01-10', 'end_on': None}
    host = {'kind': 'manutenção', 'amount_cents': 5000, 'period': 'mensal', 'start_on': '2025-01-15', 'end_on': None}
    domain = {'kind': 'manutenção', 'amount_cents': 4000, 'period': 'anual', 'start_on': '2025-01-01', 'end_on': '2025-02-28'}
    assert monthly_cents(build) == 0 and monthly_cents(host) == 5000 and monthly_cents(domain) == 333
    # jan: 30000 + 5000 + 333; fev: 5000 + 333; mar: 5000 (domínio encerrado)
    assert costs_between([build, host, domain], date(2025, 1, 1), date(2025, 3, 31)) == 30000 + 15000 + 666
    assert costs_between([build], date(2025, 2, 1), date(2025, 2, 28)) == 0
    # recebe 20000 em jan e 15000/mês a partir de fev; custos: 35000 jan, 5000/mês depois
    pays = [(date(2025, 1, 20), 20000), (date(2025, 2, 5), 15000), (date(2025, 3, 5), 15000), (date(2025, 4, 5), 15000)]
    s = project_summary([build, host], pays, 15000, date(2025, 3, 20))
    assert s['creation'] == 30000 and s['monthly_cost'] == 5000 and s['maintenance_to_date'] == 15000
    assert s['received'] == 50000 and s['spent'] == 45000 and s['profit'] == 5000  # pagamento de abril ainda não conta
    assert s['monthly_profit'] == 10000 and s['margin'] == 10.0
    assert s['payback'] == date(2025, 3, 1) and not s['payback_projected']
    # ainda sem retorno: projeta pelo lucro mensal
    s = project_summary([build, host], [(date(2025, 1, 20), 20000)], 15000, date(2025, 1, 31))
    assert s['profit'] == -15000 and s['payback'] == date(2025, 3, 1) and s['payback_projected']
    # sem lucro mensal não há previsão; sem custos não há payback
    assert project_summary([build], [], 0, date(2025, 1, 31))['payback'] is None
    assert project_summary([], [(date(2025, 1, 2), 100)], 0, date(2025, 1, 31))['margin'] == 100.0


def login_admin(client):
    client.get('/login')
    post(client, '/login', email='admin@example.test', password='uma senha longa de teste')
    client.get('/')

def test_project_costs_routes_and_dashboard(client):
    login_admin(client)
    post(client, '/clientes', name='Cliente Custos', company='Empresa')
    post(client, '/projetos', client_id='1', name='Site Custos', model='aluguel', total='1000', entry='500', monthly='200', entry_due=date.today().isoformat())
    today = date.today().isoformat()
    assert post(client, '/projetos/1/custos', kind='criação', description='Template', category='Template ou tema', amount='300', start_on=today, reason='Compra').status_code == 302
    assert post(client, '/projetos/1/custos', kind='manutenção', description='Hospedagem', amount='50', period='mensal', start_on=today, reason='Contrato').status_code == 302
    assert post(client, '/projetos/1/custos', kind='manutenção', description='Sem motivo', amount='1', period='mensal', start_on=today, reason='').status_code == 400
    assert post(client, '/projetos/1/custos', kind='manutenção', description='Fim antes', amount='1', period='mensal', start_on=today, end_on='2000-01-01', reason='x').status_code == 400
    assert post(client, '/projetos/1/custos', kind='outro', description='X', amount='1', start_on=today, reason='x').status_code == 400
    post(client, '/cobrancas/1', principal='500', paid_on=today, method='Pix')
    page = client.get('/projetos/1').get_data(as_text=True)
    assert 'Custos e lucro' in page and 'R$ 300,00' in page and 'R$ 150,00' in page  # lucro = 500 - 300 - 50
    assert post(client, '/custos/2/editar', kind='manutenção', description='Hospedagem', amount='60', period='anual', start_on=today, reason='Mudou para anual').status_code == 302
    assert post(client, '/custos/1/excluir', reason='Lançado errado').status_code == 400  # sem confirmação
    assert post(client, '/custos/1/excluir', reason='Lançado errado', confirm='sim').status_code == 302
    with app.app_context():
        assert db().execute('SELECT period, amount_cents FROM project_costs WHERE id=2').fetchone()[:] == ('anual', 6000)
        assert db().execute('SELECT deleted FROM project_costs WHERE id=1').fetchone()[0] == 1
        assert db().execute("SELECT count(*) FROM audit WHERE event='custo do projeto'").fetchone()[0] == 4
    page = client.get('/projetos/1').get_data(as_text=True)
    assert 'Lançado errado' in page and 'Mudou para anual' in page
    dash = client.get('/').get_data(as_text=True)
    assert 'Faturamento' in dash and 'Lucro' in dash and 'R$ 500,00' in dash
    for periodo in ('mes', '3m', '6m', '12m', 'ano'):
        assert client.get('/?periodo=' + periodo).status_code == 200
    assert client.get('/?periodo=personalizado&inicio=2025-01-01&fim=2025-03-31').status_code == 200
    assert client.get('/?periodo=personalizado&inicio=2025-03-01&fim=2025-01-01').status_code == 400
    report = client.get('/relatorios').get_data(as_text=True)
    assert 'Custos' in report and 'Lucro' in report
    assert 'Custos' in client.get('/relatorios.csv').get_data(as_text=True)
    found = client.get('/buscar?q=Custos').get_data(as_text=True)
    assert 'Cliente Custos' in found and 'Site Custos' in found
