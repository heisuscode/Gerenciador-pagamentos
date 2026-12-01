CREATE TABLE alert_settings(id INTEGER PRIMARY KEY CHECK(id=1), advance_days INTEGER NOT NULL CHECK(advance_days BETWEEN 0 AND 90));
INSERT INTO alert_settings(id,advance_days) VALUES (1,7);
