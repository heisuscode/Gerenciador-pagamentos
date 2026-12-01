ALTER TABLE contracts ADD COLUMN generated_on TEXT;
ALTER TABLE contracts ADD COLUMN sent_on TEXT;
ALTER TABLE contracts ADD COLUMN signed_on TEXT;
ALTER TABLE contracts ADD COLUMN signed_pdf BLOB;
ALTER TABLE contracts ADD COLUMN signed_sha256 TEXT;
CREATE TABLE contract_validations(id INTEGER PRIMARY KEY, contract_id INTEGER NOT NULL REFERENCES contracts(id), checked_on TEXT NOT NULL, result TEXT NOT NULL CHECK(result IN ('válido','inválido','inconclusivo')), note TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER protect_signed_contract BEFORE UPDATE OF body,signed_on,signed_pdf,signed_sha256,project_id,version ON contracts WHEN OLD.signed_on IS NOT NULL BEGIN SELECT RAISE(ABORT, 'signed contract immutable'); END;
CREATE TRIGGER protect_signed_contract_status BEFORE UPDATE OF status,generated_on,sent_on ON contracts WHEN OLD.signed_on IS NOT NULL BEGIN SELECT RAISE(ABORT, 'signed contract immutable'); END;
CREATE TRIGGER protect_signed_contract_delete BEFORE DELETE ON contracts WHEN OLD.signed_on IS NOT NULL BEGIN SELECT RAISE(ABORT, 'signed contract immutable'); END;
