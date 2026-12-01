ALTER TABLE projects ADD COLUMN plan_id INTEGER REFERENCES plans(id);
ALTER TABLE projects ADD COLUMN plan_name TEXT;
ALTER TABLE projects ADD COLUMN plan_initial_cents INTEGER;
ALTER TABLE projects ADD COLUMN plan_monthly_cents INTEGER;
ALTER TABLE projects ADD COLUMN plan_deadline TEXT;
ALTER TABLE projects ADD COLUMN contracted_services TEXT;
