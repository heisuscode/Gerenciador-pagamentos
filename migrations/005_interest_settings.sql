CREATE TABLE finance_settings(id INTEGER PRIMARY KEY CHECK(id=1), daily_rate_pct TEXT NOT NULL);
INSERT INTO finance_settings(id,daily_rate_pct) VALUES (1,'5');
ALTER TABLE payments ADD COLUMN interest_rate_pct TEXT;
ALTER TABLE payments ADD COLUMN interest_calculated_on TEXT;
ALTER TABLE payments ADD COLUMN interest_through_date TEXT;
ALTER TABLE payments ADD COLUMN interest_suggested_cents INTEGER;
ALTER TABLE payments ADD COLUMN interest_applied INTEGER CHECK(interest_applied IN (0,1));
