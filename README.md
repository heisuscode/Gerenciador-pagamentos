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

Testes: `python -m pytest -q` (banco temporário). Nunca coloque banco, segredos ou PDFs privados em repositório público. A migração inicial é `schema.sql`; as migrações versionadas em `migrations/` são aplicadas ao iniciar. Faça backup antes de atualizar.

## Usuários e acesso

Depois de entrar como administrador, use **Usuários** para criar contas de membro ou administrador com senha inicial de pelo menos 12 caracteres. Combine a senha por um canal seguro fora do sistema. Somente administradores gerenciam contas; membros acessam os dados operacionais. A desativação revoga sessões e o último administrador ativo é protegido. Não há cadastro público. Cinco falhas em até 15 minutos bloqueiam por 15 minutos a conta e a origem; no servidor local, várias pessoas podem compartilhar a mesma origem e ser bloqueadas juntas. Os limites persistem no banco. A auditoria registra eventos e identificadores, sem senhas. Desativação ou reativação não restaura sessões anteriores.

Em **Trocar senha**, informe a senha atual e confirme a nova; todas as sessões são encerradas. As tentativas erradas compartilham o limite de login. A recuperação por e-mail não está configurada nem implementada e nenhum envio é simulado.

Para recuperar uma conta ativa, uma pessoa com acesso confiável ao computador e ao banco pode executar no terminal local, com o ambiente virtual e o mesmo `HEISUS_SECRET` e `HEISUS_DB` usados pelo aplicativo:

```powershell
python recover_password.py
```

Informe o e-mail, confirme digitando `REDEFINIR` e digite a nova senha duas vezes no terminal; a entrada da senha fica oculta. O procedimento revoga todas as sessões da conta e registra a operação sem a senha. A recuperação não apaga bloqueios de tentativas: aguarde sua expiração. Proteja o acesso ao computador e aos arquivos do banco, pois esse acesso permite redefinir senhas. Não implante o aplicativo na internet.

## Implementado

Autenticação local com senha em hash, sessão, proteção CSRF e rotas protegidas; cadastro e busca de clientes; registro de diagnósticos; projetos e cinco etapas; planos de referência editáveis; registro e encerramento manual de cancelamentos; entrada editável com padrão de 50%; pagamento parcial; entrega gera restante e 12 mensalidades para aluguel; cálculo de juros simples sobre saldos por período, com registro opcional de juros efetivamente recebidos; versões de minuta e PDF; links externos para assinatura e validação; CSV de cobranças. Valores são armazenados em centavos. Sem envio automático. A migração `migrations/001_plans_cancellations.sql` é aplicada uma vez na inicialização; faça backup antes de atualizar.

O relatório financeiro oferece filtros por período, cliente, projeto e forma de pagamento, além de exportações CSV e PDF. O período seleciona cobranças pelo vencimento e recebimentos pela data de pagamento: são conjuntos diferentes e seus totais não precisam conciliar entre si. Previsto é o principal das cobranças não canceladas selecionadas; pendente é seu saldo atual após todos os pagamentos de principal, inclusive fora do período. Recebido inclui principal e juros recebidos no período, inclusive pagamentos de cobranças posteriormente canceladas. Juros sugeridos não integram previsto ou pendente. Com filtro de forma, apenas os recebimentos são apresentados: previsto e pendente ficam indisponíveis porque a forma pertence ao pagamento, não à cobrança. CSV apresenta valores em centavos e protege células de texto contra fórmulas.

Os relatórios também filtram pelo plano atualmente vinculado ao projeto, modelo comercial e situação atual do projeto. O financeiro permite situação atual da cobrança: vencida com saldo é atrasada mesmo parcialmente paga; canceladas aparecem apenas quando selecionadas e não integram previsto ou pendente. Esse filtro também seleciona recebimentos conforme a situação atual da cobrança, não a situação na data do pagamento. A consulta usa a data local do servidor.

Relatórios operacionais mostram clientes ativos/inativos, diagnósticos realizados e pendentes/em análise e contagens de projetos distintos por etapa e situação, com CSV e PDF. O período usa a data de cadastro do cliente, a data de solicitação do diagnóstico e a data de início da etapa; quando filtrado, registros sem a data correspondente ficam fora. Os filtros de projeto, plano, modelo e situação do projeto selecionam clientes e diagnósticos quando o cliente tem um projeto correspondente: diagnósticos não têm vínculo próprio com projeto. A situação do cliente afeta os três grupos; situação do diagnóstico ou da etapa afeta apenas seu grupo. As contagens são de estado atual, não reconstruções históricas.

O painel oferece listas consultáveis, valores previstos por vencimento no mês, recebimentos registrados no mês, saldo principal aberto em todos os vencimentos, soma das mensalidades dos aluguéis entregues e não cancelados e gráfico dos últimos seis meses. O mês é inteiro: pagamentos registrados com data futura no mesmo mês também entram. O saldo aberto considera todos os pagamentos registrados, inclusive aqueles com data futura; cobranças de projetos cancelados continuam abertas até tratamento financeiro. Valores previstos e pendentes não incluem juros sugeridos. Alertas internos mostram diagnósticos pendentes, entradas, entregas previstas, restante de projetos entregues, cobranças próximas ou atrasadas, contratos enviados ou aguardando assinatura e cancelamentos em aberto. O administrador configura antecedência de 0 a 90 dias para vencimentos próximos e entregas previstas. A data usada é a data local do servidor, e não há envio automático.

As cinco etapas permitem situação, início e conclusão, checklist e observações, além de aprovação do cliente como não informada, não aplicável, pendente, aprovada ou rejeitada. Para aprovação ou rejeição, registre responsável e data; a informação é manual e não constitui verificação externa. Edições exigem motivo e guardam valores anteriores e novos com o usuário no histórico. Datas futuras e cronologia incompatível são recusadas. Registros antigos são preservados com aprovação não informada e sua anotação livre original; se seus campos não atenderem às regras atuais, corrija-os ao editar. Membros e administradores autenticados podem alterar etapas; não há permissões individuais por projeto.

## Limitações e trabalho pendente

- Não há recuperação de senha por e-mail, segundo fator ou auditoria de segurança completa. Não implantar na internet.
- Clientes podem ser editados e arquivados. Projetos permitem corrigir dados descritivos, previsão e links; diagnósticos permitem corrigir seus campos. As correções exigem motivo e são registradas; projeto e diagnóstico mostram histórico com valores anteriores e novos. Não há correção de valores, modelo, cliente, entrega ou pagamentos; o histórico não substitui uma trilha de auditoria completa. Status dos projetos não é atualizado automaticamente por pagamentos ou etapas.
- O primeiro vencimento padrão é um mês após a entrega, mas a interface não o pré-visualiza; pode ser informado manualmente. Gera apenas 12 cobranças, sem renovação automática ou correção futura. O dia original é o do primeiro vencimento informado. O cancelamento é manual: não altera nem cancela as cobranças existentes, inclusive futuras, que continuam aparecendo como abertas e exigem tratamento financeiro posterior. Não há execução automática no agendamento.
- A taxa padrão de juros simples é configurável por administrador e começa em 5% ao dia. A taxa vigente é aplicada a todo o período em aberto na sugestão, considerando o saldo por período e descontando juros já recebidos até a data calculada; alteração da taxa pode mudar sugestões de valores ainda abertos. Ao registrar pagamento, a taxa informada, data do cálculo, data-base, sugestão, opção de cobrar e valor efetivamente recebido ficam no histórico; o valor é informado manualmente e não comprova que corresponde matematicamente à taxa. Pagamentos anteriores à migração preservam os valores existentes e mostram taxa/data como não registradas. Não usar sugestões como valor definitivo sem conferência. A taxa e as cláusulas precisam de revisão jurídica antes de qualquer cobrança ou contrato; nenhuma cobrança é enviada automaticamente.
- Contratos são minutas básicas, sem preenchimento completo nem validação de dados obrigatórios. É possível registrar situação e datas, anexar uma vez um PDF declarado assinado de até 1 MiB e registrar conferências manuais. O PDF fica no banco privado (por padrão `instance/`, ignorado pelo Git); se usar `HEISUS_DB`, mantenha o arquivo fora de qualquer repositório e proteja-o e seus backups. Arquivos protegidos por senha não são aceitos. Após registrar assinatura, a versão e o PDF ficam imutáveis; crie outra versão para alterações. O sistema verifica estrutura e hash do arquivo, não a assinatura digital nem o resultado do validador oficial. Confira manualmente no portal oficial; a declaração e o resultado registrados são apenas informados pelo usuário. O PDF da minuta é gerado da versão de texto; verifique a apresentação de caracteres.
- Planos podem ser vinculados a projetos novos ou existentes; o projeto captura nome, preços de referência, prazo e serviços, e a minuta utiliza essa captura e os valores individuais. Os valores individuais são informados manualmente e só podem ser corrigidos antes de pagamentos, entrega ou cancelamento; correções financeiras posteriores ainda não foram implementadas. Os relatórios não reconstroem estados históricos nem vinculam diagnósticos diretamente a projetos. Configurações completas, logo, tema claro, gráficos, notificações, WhatsApp, anexos gerais e importação de projetos existentes não estão implementados. Não há integração com formulário, GOV.BR ou e-mail.
- Datas aparecem no formato ISO e usam a data local do servidor, não fuso configurado. Falta verificação visual responsiva e de acessibilidade. Há funcionalidades e campos das seções 1–20 ainda ausentes.
- O painel usa estados registrados manualmente; o status do projeto não muda automaticamente após pagamentos ou etapas. Não há alertas de renovação de domínio ou hospedagem porque essas datas ainda não estão no modelo. A soma de aluguéis ativos é uma estimativa baseada nos projetos entregues e não cancelados, sem calendário automático de renovação de cobranças.
- Sem roteiro de deploy nem dados demonstrativos; uso em Vercel não é compatível com este SQLite local. Proteja e faça backup do banco local com mecanismo apropriado, incluindo dados pessoais.
