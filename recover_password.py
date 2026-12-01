"""Reset one active account from an interactive, trusted local console."""
import getpass
import json
import os
import sys
from pathlib import Path

from werkzeug.security import generate_password_hash
from app import app, audit, db, init_db


def reset_local_password(email, password, confirmation):
    email = email.strip().lower()
    if not email or not 12 <= len(password) <= 1024 or password != confirmation:
        raise ValueError('Dados inválidos ou senhas diferentes.')
    db().execute('BEGIN IMMEDIATE')
    user = db().execute('SELECT id FROM users WHERE email=? AND active=1', (email,)).fetchone()
    if user is None:
        db().rollback()
        raise ValueError('Conta ativa não encontrada.')
    db().execute('UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?', (generate_password_hash(password), user['id']))
    audit('senha recuperada localmente', json.dumps({'usuario_id': user['id'], 'origem': 'console local'}))
    db().commit()


def main():
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        sys.exit('Use um terminal local interativo confiável.')
    if not os.environ.get('HEISUS_SECRET') or len(os.environ['HEISUS_SECRET']) < 32:
        sys.exit('Defina HEISUS_SECRET com pelo menos 32 caracteres.')
    if not Path(app.config['DATABASE']).is_file():
        sys.exit('Banco não encontrado; confira HEISUS_DB.')
    with app.app_context():
        init_db()
        email = input('E-mail da conta ativa: ').strip().lower()
        print('A senha será redefinida e todas as sessões da conta serão revogadas.')
        if input('Digite REDEFINIR para confirmar: ') != 'REDEFINIR':
            sys.exit('Operação cancelada.')
        password = getpass.getpass('Nova senha (mínimo 12 caracteres): ')
        confirmation = getpass.getpass('Confirme a senha: ')
        try:
            reset_local_password(email, password, confirmation)
        except ValueError as error:
            sys.exit(str(error))
        print('Senha redefinida. A conta deve entrar novamente.')


if __name__ == '__main__':
    main()
