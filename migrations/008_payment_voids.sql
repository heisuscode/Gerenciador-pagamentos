CREATE TABLE payment_voids(id INTEGER PRIMARY KEY, payment_id INTEGER NOT NULL UNIQUE REFERENCES payments(id), reason TEXT NOT NULL CHECK(length(trim(reason))>0), user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE VIEW active_payments AS SELECT p.* FROM payments p WHERE NOT EXISTS (SELECT 1 FROM payment_voids v WHERE v.payment_id=p.id);
CREATE TRIGGER protect_payment_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT, 'payment immutable'); END;
CREATE TRIGGER protect_payment_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT, 'payment immutable'); END;
CREATE TRIGGER protect_void_update BEFORE UPDATE ON payment_voids BEGIN SELECT RAISE(ABORT, 'reversal immutable'); END;
CREATE TRIGGER protect_void_delete BEFORE DELETE ON payment_voids BEGIN SELECT RAISE(ABORT, 'reversal immutable'); END;
