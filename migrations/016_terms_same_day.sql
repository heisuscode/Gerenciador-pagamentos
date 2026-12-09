-- Permite mais de uma alteração de mensalidade na mesma data (vale a mais recente, pelo id).
CREATE TABLE rental_term_changes_new(id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id),effective_on TEXT NOT NULL,first_due TEXT NOT NULL,anchor_day INTEGER NOT NULL CHECK(anchor_day BETWEEN 1 AND 31),monthly_cents INTEGER NOT NULL CHECK(monthly_cents>=0),reason TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO rental_term_changes_new SELECT * FROM rental_term_changes;
DROP TABLE rental_term_changes;
ALTER TABLE rental_term_changes_new RENAME TO rental_term_changes;
CREATE TRIGGER rental_term_changes_no_update BEFORE UPDATE ON rental_term_changes BEGIN SELECT RAISE(ABORT, 'terms immutable'); END;
CREATE TRIGGER rental_term_changes_no_delete BEFORE DELETE ON rental_term_changes BEGIN SELECT RAISE(ABORT, 'terms immutable'); END;
