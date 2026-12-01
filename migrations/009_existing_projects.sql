ALTER TABLE projects ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK(imported IN (0,1));
ALTER TABLE projects ADD COLUMN import_key TEXT;
CREATE UNIQUE INDEX project_import_key ON projects(import_key) WHERE import_key IS NOT NULL;
CREATE TABLE project_financial_changes(id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id),action TEXT NOT NULL,reason TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id),before_json TEXT NOT NULL,after_json TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER project_financial_changes_no_update BEFORE UPDATE ON project_financial_changes BEGIN SELECT RAISE(ABORT, 'history immutable'); END;
CREATE TRIGGER project_financial_changes_no_delete BEFORE DELETE ON project_financial_changes BEGIN SELECT RAISE(ABORT, 'history immutable'); END;
CREATE TABLE rental_term_changes(id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id),effective_on TEXT NOT NULL,first_due TEXT NOT NULL,anchor_day INTEGER NOT NULL CHECK(anchor_day BETWEEN 1 AND 31),monthly_cents INTEGER NOT NULL CHECK(monthly_cents>=0),reason TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(project_id,effective_on));
CREATE TRIGGER rental_term_changes_no_update BEFORE UPDATE ON rental_term_changes BEGIN SELECT RAISE(ABORT, 'terms immutable'); END;
CREATE TRIGGER rental_term_changes_no_delete BEFORE DELETE ON rental_term_changes BEGIN SELECT RAISE(ABORT, 'terms immutable'); END;
