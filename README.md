# HeisusCode Gestão

Sistema interno da Heisus Code para clientes, diagnósticos, projetos, cobranças, contratos, custos e lucro, em Flask e SQLite, executado localmente. O servidor embutido escuta só em `127.0.0.1`; para expor na rede são necessários servidor WSGI apropriado, HTTPS, backups testados e revisão de segurança.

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

Autenticação local com senha em hash, sessão, proteção CSRF e rotas protegidas; cadastro e busca de clientes; registro de diagnósticos; projetos e cinco etapas; planos de referência editáveis; registro e encerramento manual de cancelamentos; entrada editável com padrão de 50%; pagamento parcial; entrega gera restante e 12 mensalidades para aluguel; cálculo de juros simples sobre saldos por período, com registro opcional de juros efetivamente recebidos; versões de minuta e PDF; links externos para assinatura e validação; CSV de cobranças. Valores são armazenados em centavos. Sem envio automático. As migrações versionadas `001`–`013` de `migrations/` são aplicadas uma vez na inicialização; faça backup antes de atualizar.

O relatório financeiro oferece filtros por período, cliente, projeto e forma de pagamento, além de exportações CSV e PDF. O período seleciona cobranças pelo vencimento e recebimentos pela data de pagamento: são conjuntos diferentes e seus totais não precisam conciliar entre si. Previsto é o principal das cobranças não canceladas selecionadas; pendente é seu saldo atual após todos os pagamentos de principal, inclusive fora do período. Recebido inclui principal e juros recebidos no período, inclusive pagamentos de cobranças posteriormente canceladas. Juros sugeridos não integram previsto ou pendente. Com filtro de forma, apenas os recebimentos são apresentados: previsto e pendente ficam indisponíveis porque a forma pertence ao pagamento, não à cobrança. CSV apresenta valores em centavos e protege células de texto contra fórmulas.

Os relatórios também filtram pelo plano atualmente vinculado ao projeto, modelo comercial e situação atual do projeto. O financeiro permite situação atual da cobrança: vencida com saldo é atrasada mesmo parcialmente paga; canceladas aparecem apenas quando selecionadas e não integram previsto ou pendente. Esse filtro também seleciona recebimentos conforme a situação atual da cobrança, não a situação na data do pagamento. A consulta usa a data local do servidor.

Relatórios operacionais mostram clientes ativos/inativos, diagnósticos realizados e pendentes/em análise e contagens de projetos distintos por etapa e situação, com CSV e PDF. O período usa a data de cadastro do cliente, a data de solicitação do diagnóstico e a data de início da etapa; quando filtrado, registros sem a data correspondente ficam fora. Os filtros de projeto, plano, modelo e situação do projeto selecionam clientes e diagnósticos quando o cliente tem um projeto correspondente: diagnósticos não têm vínculo próprio com projeto. A situação do cliente afeta os três grupos; situação do diagnóstico ou da etapa afeta apenas seu grupo. As contagens são de estado atual, não reconstruções históricas.

O painel oferece listas consultáveis, valores previstos por vencimento no mês, recebimentos registrados no mês, saldo principal aberto em todos os vencimentos, soma das mensalidades dos aluguéis entregues e não cancelados e gráfico dos últimos seis meses. O mês é inteiro: pagamentos registrados com data futura no mesmo mês também entram. O saldo aberto considera todos os pagamentos registrados, inclusive aqueles com data futura; cobranças de projetos cancelados continuam abertas até tratamento financeiro. Valores previstos e pendentes não incluem juros sugeridos. Alertas internos mostram diagnósticos pendentes, entradas, entregas previstas, restante de projetos entregues, cobranças próximas ou atrasadas, contratos enviados ou aguardando assinatura e cancelamentos em aberto. O administrador configura antecedência de 0 a 90 dias para vencimentos próximos e entregas previstas. A data usada é a data local do servidor, e não há envio automático.

As cinco etapas permitem situação, início e conclusão, checklist e observações, além de aprovação do cliente como não informada, não aplicável, pendente, aprovada ou rejeitada. Para aprovação ou rejeição, registre responsável e data; a informação é manual e não constitui verificação externa. Edições exigem motivo e guardam valores anteriores e novos com o usuário no histórico. Datas futuras e cronologia incompatível são recusadas. Registros antigos são preservados com aprovação não informada e sua anotação livre original; se seus campos não atenderem às regras atuais, corrija-os ao editar. Membros e administradores autenticados podem alterar etapas; não há permissões individuais por projeto.

Cada projeto aceita domínio, provedor de hospedagem e datas de renovação, editados com motivo e histórico junto aos demais dados do projeto. O domínio deve ser informado sem protocolo ou caminho; a validação confere formato, não propriedade nem existência. Uma data de renovação exige o domínio ou provedor correspondente. O painel mostra renovações atrasadas ou dentro da antecedência configurada, com base na data local do servidor, excluindo projetos cancelados. Não há consulta a registradores, alteração externa nem envio de mensagens.

Na página da cobrança, somente administradores podem estornar logicamente um recebimento lançado incorretamente, com confirmação e motivo. O registro original e o estorno permanecem imutáveis no banco e aparecem no histórico; se necessário, registre depois o recebimento correto separadamente. O estorno não faz devolução de dinheiro nem altera contas externas. Ele retira o lançamento integralmente e retroativamente dos saldos, juros, indicadores e relatórios, como correção de erro; não representa um reembolso real por período. Sugestões e taxas já gravadas em outros pagamentos históricos permanecem como foram registradas. Há proteção transacional contra estorno duplicado e atualização concorrente do saldo. Não há ajuste parcial de um lançamento nem fluxo de reembolso real.

Administradores podem cadastrar projetos existentes com estado e data de entrega, sem criar cobranças nem pagamentos automaticamente. Para importar cobranças uma a uma, confira antes os registros externos: a confirmação não verifica duplicidades fora do sistema. O sistema impede duplicar entrada ou restante e mensalidades no mesmo mês, inclusive canceladas. A entrega pode ser corrigida quando a cobrança restante não possui nenhum pagamento registrado; sua data é ajustada com histórico. Condições futuras de aluguel reprogramam somente mensalidades não canceladas já cadastradas, a partir de hoje ou de uma data futura, sem criar ou apagar cobranças. O dia de vencimento de 1 a 31 é limitado ao último dia dos meses mais curtos. A alteração exige motivo e confirmação e preserva o valor vigente até a data efetiva. O histórico anterior e posterior fica no banco; minutas já salvas não mudam. Cobranças com qualquer histórico de pagamento, mesmo estornado, colisões de datas, condições posteriores já registradas, projetos cancelados e correções envolvendo registros externos exigem revisão manual. Não há ajuste em lote de cobranças antigas, importação automática de histórico financeiro nem renovação automática das mensalidades.

O cadastro de clientes inclui WhatsApp, endereço, Instagram, site atual, área de atuação, situação e data de cadastro, com busca por texto e situação (com escape de curingas) e ficha exibindo projetos, diagnósticos, cobranças, contratos e histórico de edições (com fallback para registros anteriores). Os diagnósticos registram responsável, WhatsApp, Instagram ou site analisado, datas com validação cronológica, busca e filtros por situação e realização, além de histórico de edições. Links informados nesses cadastros exigem formato `http://` ou `https://` sem credenciais ou espaços, e a página de WhatsApp do cliente apenas prepara o link `wa.me` com mensagem editável para envio manual pelo usuário, sem envio automático.

## Custos e lucro

Cada projeto tem a aba **Custos e lucro**. Lance:

- **Custos de criação** — gastos únicos (template, plugins, freelancer, imagens, horas terceirizadas), com data, categoria, valor e observação.
- **Custos de manutenção** — recorrentes (hospedagem, domínio, e-mail, APIs, ferramentas, suporte), mensais ou anuais, com início e fim opcional. Custos anuais entram como 1/12 por mês.

Incluir, editar e excluir exige motivo e fica no histórico; a exclusão é lógica (o registro permanece no banco). A aba mostra custo de criação, custo mensal atual, receita recebida, mensalidade, **lucro até hoje** (recebido − criação − manutenção acumulada), **lucro mensal** (mensalidade − custo mensal), margem e **payback** (mês em que o projeto se pagou, ou previsão pelo lucro mensal). Previsto (cobranças não canceladas) e realizado (recebido de fato, sem estornos) aparecem separados; o lucro sempre usa o realizado. A manutenção conta cada mês civil em que o custo está ativo.

O **Painel** é um dashboard financeiro com filtro de período (mês atual, 3, 6 ou 12 meses, ano ou personalizado): faturamento, lucro, margem, custos, receita recorrente (MRR), custo mensal de manutenção, a receber e atrasado, com variação em relação ao período anterior de mesmo tamanho; gráficos de receita × custos × lucro e MRR dos últimos 12 meses, receita por cliente e por forma de pagamento; ranking de projetos mais lucrativos e alertas de prejuízo ou de custo mensal acima da mensalidade. O MRR histórico usa a situação atual dos projetos. O relatório financeiro e suas exportações CSV/PDF incluem custos por projeto e lucro (indisponível com filtro por forma ou situação da cobrança).

A busca no topo (atalho `Ctrl+K` ou `/`) encontra clientes, projetos, cobranças e contratos. Configurações de Empresa, Usuários, Juros e Alertas ficam numa única área com abas.

### Atualizar um banco existente

A migração `013_project_costs` cria a tabela `project_costs` e é aplicada automaticamente na próxima inicialização, sem alterar dados existentes. **Antes de atualizar, pare o aplicativo e copie o arquivo do banco** (por padrão `instance/gestao.sqlite3`, ou o caminho em `HEISUS_DB`), por exemplo:

```powershell
Copy-Item instance\gestao.sqlite3 instance\gestao-backup-$(Get-Date -Format yyyyMMdd-HHmm).sqlite3
```

## Limitações e trabalho pendente

- Não há recuperação de senha por e-mail, segundo fator ou auditoria de segurança completa. Não implantar na internet.
- Clientes podem ser editados e arquivados. Projetos permitem corrigir dados descritivos, previsão e links; diagnósticos permitem corrigir seus campos. As correções exigem motivo e são registradas; cliente, projeto e diagnóstico mostram histórico com valores anteriores e novos. Pagamentos incorretos podem ser estornados logicamente; a correção de entrega está sujeita às restrições acima; não há ajuste parcial de pagamento. Não há trilha imutável para a tabela `audit`, e o histórico não substitui uma trilha de auditoria completa. Status dos projetos não é atualizado automaticamente por pagamentos ou etapas.
- O primeiro vencimento padrão é um mês após a entrega, mas a interface não o pré-visualiza; pode ser informado manualmente. Gera apenas 12 cobranças, sem renovação automática. O cancelamento é manual e não cancela cobranças automaticamente; administradores podem cancelar explicitamente cobranças sem histórico de pagamentos, e as demais exigem tratamento financeiro posterior. Não há execução automática no agendamento.
- A taxa padrão de juros simples é configurável por administrador e começa em 5% ao dia. A taxa vigente é aplicada a todo o período em aberto na sugestão, considerando o saldo por período e descontando juros já recebidos até a data calculada; alteração da taxa pode mudar sugestões de valores ainda abertos. Ao registrar pagamento, a taxa informada, data do cálculo, data-base, sugestão, opção de cobrar e valor efetivamente recebido ficam no histórico; o valor é informado manualmente e não comprova que corresponde matematicamente à taxa. Pagamentos anteriores à migração preservam os valores existentes e mostram taxa/data como não registradas. Não usar sugestões como valor definitivo sem conferência. A taxa e as cláusulas precisam de revisão jurídica antes de qualquer cobrança ou contrato; nenhuma cobrança é enviada automaticamente.
- Contratos são minutas editáveis com preenchimento cadastral e avisos de campos recomendados ausentes, sujeitos a revisão jurídica. É possível registrar situação e datas, anexar uma vez um PDF declarado assinado de até 1 MiB e registrar conferências manuais. O PDF fica no banco privado (por padrão `instance/`, ignorado pelo Git); se usar `HEISUS_DB`, mantenha o arquivo fora de qualquer repositório e proteja-o e seus backups. Arquivos protegidos por senha não são aceitos. Após registrar assinatura, a versão e o PDF ficam imutáveis; crie outra versão para alterações. O sistema verifica estrutura e hash do arquivo, não a assinatura digital nem o resultado do validador oficial. Confira manualmente no portal oficial; a declaração e o resultado registrados são apenas informados pelo usuário. O PDF da minuta é gerado da versão de texto; verifique a apresentação de caracteres.
- Planos podem ser vinculados a projetos novos ou existentes; o projeto captura nome, preços de referência, prazo e serviços, e a minuta utiliza essa captura e os valores individuais. Investimento e entrada só podem ser corrigidos antes de pagamentos, entrega ou cancelamento; há reprogramação de mensalidades futuras sob as restrições descritas acima. Os relatórios não reconstroem estados históricos nem vinculam diagnósticos diretamente a projetos. Configurações completas, logo, tema claro, notificações e anexos gerais (inclusive upload de anexos em diagnósticos) não estão implementados. No WhatsApp, links editáveis de cliente e cobrança são preparados para abertura manual, inclusive nos alertas, sem envio automático. Instagram, site atual e link analisado exigem URL completa (`http://`/`https://`) e não verificam existência externa nem validam CPF/CNPJ matematicamente. Não há integração com formulário do site, GOV.BR ou e-mail.
- Datas aparecem no formato ISO e usam a data local do servidor, não fuso configurado. Falta verificação visual responsiva e de acessibilidade. Há funcionalidades e campos das seções 1–20 ainda ausentes.
- O painel usa estados registrados manualmente; o status do projeto não muda automaticamente após pagamentos ou etapas. Alertas de renovação dependem de datas informadas manualmente. A soma de aluguéis ativos é uma estimativa baseada nos projetos entregues e não cancelados, sem calendário automático de renovação de cobranças.
- Sem roteiro de deploy; a persistência depende do arquivo SQLite local. Proteja e faça backup do banco com mecanismo apropriado, pois ele contém dados pessoais e financeiros.


Cobranças em aberto oferecem preparo de mensagem editável para WhatsApp, inclusive nos alertas. O saldo informado é apenas principal; juros são revisados manualmente. O link não envia mensagens. Administradores podem cancelar explicitamente cobranças sem pagamentos de projetos cancelados, com confirmação e motivo auditado; qualquer pagamento, mesmo estornado, exige tratamento manual. A cobrança permanece no histórico e não integra valores pendentes.


Administradores podem configurar dados cadastrais da contratada e instruções informativas de pagamento em Empresa. Não inclua senhas, tokens ou segredos. Alterações registram usuário e nomes dos campos alterados, sem valores. Novas minutas sugerem dados atuais da empresa, cliente e projeto, plano capturado e taxa de juros configurada; avisos identificam dados cadastrais vazios. Versões anteriores não são alteradas. A minuta é editável e exige revisão jurídica; a taxa configurada não comprova sua legalidade ou que foi contratada. Uma cópia de versão anterior conserva seu texto.
