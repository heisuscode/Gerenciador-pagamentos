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
    with app.test_client() as client:
        yield client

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
    assert post(client,'/etapas/1',status='concluída').status_code == 302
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
