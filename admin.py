"""Create the first administrator locally; no public registration endpoint."""
import getpass
import os
import sys
from werkzeug.security import generate_password_hash
from app import app, db, init_db

if __name__ == '__main__':
    if not os.environ.get('HEISUS_SECRET') or len(os.environ['HEISUS_SECRET']) < 32:
        sys.exit('Defina HEISUS_SECRET com pelo menos 32 caracteres.')
    with app.app_context():
        init_db()
        if db().execute('SELECT count(*) FROM users').fetchone()[0]:
            sys.exit('Administrador já existe; criação adicional ainda não implementada.')
        email = input('E-mail do administrador: ').strip().lower()
        password = getpass.getpass('Senha (mínimo 12 caracteres): ')
        confirm = getpass.getpass('Confirme a senha: ')
        if '@' not in email or len(password) < 12 or password != confirm:
            sys.exit('Dados inválidos ou senhas diferentes.')
        db().execute('INSERT INTO users(email,password_hash) VALUES (?,?)',(email,generate_password_hash(password)))
        db().commit()
        print('Administrador criado.')
