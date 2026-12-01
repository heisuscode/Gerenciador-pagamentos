CREATE TABLE plans(id INTEGER PRIMARY KEY, name TEXT NOT NULL, initial_cents INTEGER NOT NULL CHECK(initial_cents>=0), monthly_cents INTEGER NOT NULL CHECK(monthly_cents>=0), deadline TEXT NOT NULL, services TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)));
INSERT INTO plans(name,initial_cents,monthly_cents,deadline,services) VALUES
('Vitrine',19990,14990,'3 a 5 dias','Landing page; design responsivo; WhatsApp; redes sociais; SEO básico; hospedagem; SSL; suporte e manutenção'),
('Negócio',29990,24990,'10 a 15 dias','Vitrine; até cinco páginas; design exclusivo; formulários; SEO aprimorado; monitoramento; atualizações; suporte prioritário'),
('Sistema',79990,39990,'15 a 30 dias','Solução sob medida; painel; banco de dados; login; permissões; automações; relatórios; integrações; IA quando contratada');
CREATE TABLE cancellations(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), notice_date TEXT NOT NULL, desired_date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('solicitado','em análise','agendado','encerrado')), notes TEXT NOT NULL, treatment TEXT NOT NULL, effective_date TEXT, closing_reason TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX one_open_cancellation_per_project ON cancellations(project_id) WHERE status != 'encerrado';
