ALTER TABLE stages ADD COLUMN approval_state TEXT NOT NULL DEFAULT 'não informado' CHECK(approval_state IN ('não informado','não aplicável','pendente','aprovado','rejeitado'));
ALTER TABLE stages ADD COLUMN approval_date TEXT;
ALTER TABLE stages ADD COLUMN approval_by TEXT;
