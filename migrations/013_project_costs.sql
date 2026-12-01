CREATE TABLE project_costs(
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK(kind IN ('criação','manutenção')),
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  period TEXT NOT NULL CHECK(period IN ('único','mensal','anual')),
  start_on TEXT NOT NULL,
  end_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK((kind='criação' AND period='único') OR (kind='manutenção' AND period IN ('mensal','anual'))),
  CHECK(end_on IS NULL OR end_on >= start_on)
);
CREATE INDEX project_costs_project ON project_costs(project_id);
