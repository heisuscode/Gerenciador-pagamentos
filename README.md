# HeisusCode Gestão — versão inicial local

Aplicação local em Flask e SQLite. A versão entregue é parcial e **não está pronta para produção nem publicação**. Use somente dados de teste até revisão de segurança, backups e funcionalidades pendentes.

## Iniciar

Python 3.11+; recomenda-se ambiente virtual. No PowerShell, dentro desta pasta:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
$env:HEISUS_SECRET = 'substitua-por-segredo-aleatorio-com-32-caracteres-ou-mais'
python admin.py
python app.py
```

Gere um segredo único e aleatório fora do código (por exemplo `python -c "import secrets; print(secrets.token_urlsafe(48))"`), mantenha-o privado e configure-o sempre que iniciar. Crie o primeiro administrador interativamente; não há cadastro público nem credencial padrão. O servidor escuta somente em `127.0.0.1:5050`. O banco fica em `instance/gestao.sqlite3` ou em `HEISUS_DB`. Não exponha o servidor de desenvolvimento à rede. Para produção são necessários servidor apropriado, HTTPS, armazenamento e gestão de segredos, controle de acesso, backups testados e avaliação de segurança. HTTPS exige `HEISUS_HTTPS=1` para cookies seguros.

Testes: `python -m pytest -q` (banco temporário). Nunca coloque banco, segredos ou PDFs privados em repositório público. A migração inicial é `schema.sql`; alterações futuras de esquema precisam de migrações versionadas.

## Implementado

Autenticação local com senha em hash, sessão, proteção CSRF e rotas protegidas; cadastro e busca de clientes; registro de diagnósticos; projetos e cinco etapas; planos de referência editáveis; registro e encerramento manual de cancelamentos; entrada editável com padrão de 50%; pagamento parcial; entrega gera restante e 12 mensalidades para aluguel; cálculo de juros simples sobre saldos por período, com registro opcional de juros efetivamente recebidos; versões de minuta e PDF; links externos para assinatura e validação; CSV de cobranças. Valores são armazenados em centavos. Sem envio automático. A migração `migrations/001_plans_cancellations.sql` é aplicada uma vez na inicialização; faça backup antes de atualizar.

## Limitações e trabalho pendente

- Não há recuperação de senha por e-mail, gestão de outros usuários, limitação de tentativas, segundo fator ou auditoria de segurança completa. Não implantar na internet.
- Clientes podem ser editados e arquivados. Projetos permitem corrigir dados descritivos, previsão e links; diagnósticos permitem corrigir seus campos. As correções exigem motivo e são registradas; projeto e diagnóstico mostram histórico com valores anteriores e novos. Não há correção de valores, modelo, cliente, entrega ou pagamentos; o histórico não substitui uma trilha de auditoria completa. Status dos projetos não é atualizado automaticamente por pagamentos ou etapas.
- O primeiro vencimento padrão é um mês após a entrega, mas a interface não o pré-visualiza; pode ser informado manualmente. Gera apenas 12 cobranças, sem renovação automática ou correção futura. O dia original é o do primeiro vencimento informado. O cancelamento é manual: não altera nem cancela as cobranças existentes, inclusive futuras, que continuam aparecendo como abertas e exigem tratamento financeiro posterior. Não há execução automática no agendamento.
- Juros sugeridos usam 5% fixos ao dia até a data atual. O cálculo acompanha principal parcial e desconta juros registrados como recebidos; não usar como valor definitivo sem conferência. A taxa de 5% ao dia e demais cláusulas precisam de revisão jurídica antes de qualquer cobrança ou contrato.
- Contratos são minutas básicas, sem preenchimento completo, validação de dados obrigatórios, anexo de PDF assinado, registro de status de assinatura, confirmação oficial ou conservação binária do PDF. O PDF é gerado da versão de texto; verifique a apresentação de caracteres.
- Planos podem ser vinculados a projetos novos ou existentes; o projeto captura nome, preços de referência, prazo e serviços, e a minuta utiliza essa captura e os valores individuais. Os valores individuais são informados manualmente e só podem ser corrigidos antes de pagamentos, entrega ou cancelamento; correções financeiras posteriores ainda não foram implementadas. Configurações, logo, tema claro, relatórios completos, filtros, gráficos, notificações, WhatsApp, anexos e importação de projetos existentes não estão implementados. Não há integração com formulário, GOV.BR ou e-mail.
- Datas aparecem no formato ISO e usam a data local do servidor, não fuso configurado. Falta verificação visual responsiva e de acessibilidade. Há funcionalidades e campos das seções 1–20 ainda ausentes.
- Sem roteiro de deploy nem dados demonstrativos; uso em Vercel não é compatível com este SQLite local. Proteja e faça backup do banco local com mecanismo apropriado, incluindo dados pessoais.
